'use strict';

/**
 * 自然周自动盯：只读现货 watch-nails 宇宙 → 北京周一 00:00 至今涨幅前 N
 * → 观察池 → 边沿新进写入 week-auto-pins / week-nails（置顶 + auto + 现价便签）。
 * 不写任何根目录 watch-*；不调用现货 notify 模块。
 */

const { loadJson, saveJson } = require('./github');
const { fetchSpotTickers, fetchSpotKlines } = require('./binance-spot');

const CONFIG = {
  SPOT_NAILS_PATH: process.env.WEEK_SPOT_NAILS_PATH || 'watch-nails.json',
  PINS_PATH: process.env.WEEK_PINS_PATH || 'kline-week/week-auto-pins.json',
  POOL_PATH: process.env.WEEK_POOL_PATH || 'kline-week/week-watch-pool.json',
  STATE_PATH: process.env.WEEK_STATE_PATH || 'kline-week/week-notify-state.json',
  NAILS_PATH: process.env.WEEK_NAILS_PATH || 'kline-week/week-nails.json',
  BLACKLIST_PATH:
    process.env.WEEK_BLACKLIST_PATH || 'kline-week/week-blacklist.json',
  PREFS_PATH: process.env.WEEK_PREFS_PATH || 'kline-week/week-prefs.json',
  WATCH_POOL_RANK_DEFAULT: 10,
  WATCH_POOL_RANK_MIN: 5,
  WATCH_POOL_RANK_MAX: 30,
  WATCH_POOL_RANK: Number(process.env.WEEK_WATCH_POOL_RANK || 10),
  AUTO_PIN_EVENTS_MAX: Number(process.env.WEEK_AUTO_PIN_EVENTS_MAX || 40),
  WEEK_OPEN_CONCURRENCY: Math.max(
    1,
    Number(process.env.WEEK_OPEN_CONCURRENCY || 4),
  ),
  ENABLED:
    String(
      process.env.WEEK_AUTO_PIN_ENABLED === undefined
        ? '1'
        : process.env.WEEK_AUTO_PIN_ENABLED,
    ) !== '0',
  NAILS_WRITE_ENABLED:
    String(
      process.env.WEEK_AUTO_PIN_NAILS_ENABLED === undefined
        ? '1'
        : process.env.WEEK_AUTO_PIN_NAILS_ENABLED,
    ) !== '0',
};

const AUTO_PIN_NAIL_SOURCES = new Set(['auto-week']);

function normalizeWatchPoolRank(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return CONFIG.WATCH_POOL_RANK_DEFAULT;
  return Math.min(
    CONFIG.WATCH_POOL_RANK_MAX,
    Math.max(CONFIG.WATCH_POOL_RANK_MIN, n),
  );
}

/**
 * 北京时间本周一 00:00 的 epoch ms。
 * 用 UTC+8 日历日推周一，再减 8h 得到真实 UTC 时刻。
 */
function startOfBeijingWeekMs(now) {
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const bjOffset = 8 * 60 * 60 * 1000;
  const bj = new Date(ts + bjOffset);
  const day = bj.getUTCDay();
  const daysFromMon = day === 0 ? 6 : day - 1;
  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate() - daysFromMon;
  return Date.UTC(y, m, d) - bjOffset;
}

/** 如 2026-W48（ISO 周，按北京周一锚定） */
function beijingWeekKey(now) {
  const weekStart = startOfBeijingWeekMs(now);
  const bj = new Date(weekStart + 8 * 60 * 60 * 1000);
  const y = bj.getUTCFullYear();
  const oneJan = Date.UTC(y, 0, 1);
  const dayOfYear =
    Math.floor((Date.UTC(y, bj.getUTCMonth(), bj.getUTCDate()) - oneJan) /
      86400000) + 1;
  const week = Math.floor((dayOfYear + 6) / 7);
  return `${y}-W${String(week).padStart(2, '0')}`;
}

function normalizePinList(raw) {
  if (!Array.isArray(raw)) return [];
  const map = new Map();
  raw.forEach((item) => {
    if (!item || !item.symbol) return;
    const symbol = String(item.symbol).trim().toUpperCase();
    if (!symbol.endsWith('USDT')) return;
    const pinnedAt = Number(item.pinnedAt) || 0;
    const pinPrice = Number(item.pinPrice);
    const source = item.source ? String(item.source) : 'auto-week';
    const changeWeek = Number(
      item.changeWeek != null ? item.changeWeek : item.change24h,
    );
    const weekOpen = Number(item.weekOpen);
    const prev = map.get(symbol);
    if (!prev || pinnedAt >= prev.pinnedAt) {
      map.set(symbol, {
        symbol,
        pinnedAt,
        pinPrice: Number.isFinite(pinPrice) ? pinPrice : null,
        changeWeek: Number.isFinite(changeWeek) ? changeWeek : null,
        weekOpen: Number.isFinite(weekOpen) && weekOpen > 0 ? weekOpen : null,
        source,
        market: 'spot-week',
      });
    }
  });
  return [...map.values()].sort((a, b) => {
    if (b.pinnedAt !== a.pinnedAt) return b.pinnedAt - a.pinnedAt;
    return a.symbol.localeCompare(b.symbol);
  });
}

function hasPin(list, symbol) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  return normalizePinList(list).some((item) => item.symbol === key);
}

function isAutoPinSource(source) {
  return AUTO_PIN_NAIL_SOURCES.has(String(source || '').trim());
}

function labelOf(symbol) {
  return String(symbol || '').replace(/USDT$/i, '');
}

function formatNailNotePrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !(n > 0)) return '';
  if (n >= 1000) return n.toFixed(2);
  if (n >= 1) return n.toFixed(4);
  if (n >= 0.01) return n.toFixed(5);
  return n.toPrecision(4);
}

function pinPriceOf(pins, symbol) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  const row = normalizePinList(pins).find((item) => item.symbol === key);
  const price = row && Number(row.pinPrice);
  return Number.isFinite(price) && price > 0 ? price : null;
}

async function mapPool(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.min(concurrency, Math.max(1, list.length)) },
    async () => {
      while (cursor < list.length) {
        const i = cursor;
        cursor += 1;
        out[i] = await worker(list[i], i);
      }
    },
  );
  await Promise.all(runners);
  return out;
}

async function loadBlacklistSet() {
  try {
    const file = await loadJson(CONFIG.BLACKLIST_PATH);
    const list = Array.isArray(file.data && file.data.blacklist)
      ? file.data.blacklist
      : Array.isArray(file.data)
        ? file.data
        : [];
    return new Set(
      list
        .map((s) => String(s || '').trim().toUpperCase())
        .filter((s) => s.endsWith('USDT')),
    );
  } catch (error) {
    console.warn(
      'week blacklist load failed',
      error && error.message ? error.message : error,
    );
    return new Set();
  }
}

async function loadWatchPoolRankFromPrefs() {
  try {
    const file = await loadJson(CONFIG.PREFS_PATH);
    if (file && file.data && file.data.watchPoolRank != null) {
      return normalizeWatchPoolRank(file.data.watchPoolRank);
    }
  } catch (error) {
    console.warn(
      'week prefs load failed',
      error && error.message ? error.message : error,
    );
  }
  return normalizeWatchPoolRank(CONFIG.WATCH_POOL_RANK);
}

/** 只读现货钉子名单 → symbol[] */
async function loadSpotNailUniverse() {
  const file = await loadJson(CONFIG.SPOT_NAILS_PATH);
  const nails = Array.isArray(file.data && file.data.nails)
    ? file.data.nails
    : [];
  const set = new Set();
  nails.forEach((item) => {
    const key = String((item && item.symbol) || '')
      .trim()
      .toUpperCase();
    if (key.endsWith('USDT')) set.add(key);
  });
  return [...set].sort();
}

/**
 * 拉周一 1d open 作参考价；失败返回 null（本轮跳过该币）。
 */
async function fetchWeekOpenPrice(symbol, weekStartMs) {
  const candles = await fetchSpotKlines(symbol, '1d', 3, {
    startTime: weekStartMs,
  });
  if (!Array.isArray(candles) || !candles.length) return null;
  let best = null;
  for (const c of candles) {
    const t = Number(c.time);
    const o = Number(c.open);
    if (!Number.isFinite(t) || !Number.isFinite(o) || !(o > 0)) continue;
    if (t + 24 * 60 * 60 * 1000 <= weekStartMs) continue;
    if (!best || t < best.time) best = { time: t, open: o };
  }
  return best ? best.open : null;
}

/**
 * 在钉子宇宙内算自然周涨幅 → marketMap + 排序后的 symbol 列表。
 */
async function buildWeekMarketMap(universe, blacklist, weekStartMs) {
  const symbols = (universe || []).filter(
    (s) => s && !blacklist.has(s) && String(s).endsWith('USDT'),
  );
  if (!symbols.length) return { marketMap: {}, ranked: [] };

  const tickers = await fetchSpotTickers(symbols);
  const opens = await mapPool(
    symbols,
    CONFIG.WEEK_OPEN_CONCURRENCY,
    async (symbol) => {
      try {
        const open = await fetchWeekOpenPrice(symbol, weekStartMs);
        return { symbol, open };
      } catch (error) {
        console.warn(
          'week open failed',
          symbol,
          error && error.message ? error.message : error,
        );
        return { symbol, open: null };
      }
    },
  );

  const marketMap = {};
  for (const row of opens) {
    const symbol = row.symbol;
    const open = Number(row.open);
    const live = tickers[symbol];
    const price = live && Number(live.price);
    if (!(Number.isFinite(open) && open > 0)) continue;
    if (!(Number.isFinite(price) && price > 0)) continue;
    const changeWeek = (price / open - 1) * 100;
    marketMap[symbol] = {
      price,
      weekOpen: open,
      changeWeek,
      // 页面/旧字段兼容：雷达排序仍可读 change24h 槽位
      change24h: changeWeek,
    };
  }

  const ranked = Object.keys(marketMap).sort((a, b) => {
    const ca = Number(marketMap[a].changeWeek) || 0;
    const cb = Number(marketMap[b].changeWeek) || 0;
    if (cb !== ca) return cb - ca;
    return a.localeCompare(b);
  });
  return { marketMap, ranked };
}

async function withConflictRetry(path, mutate, message) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const current = await loadJson(path);
      const base =
        current.data && typeof current.data === 'object' ? current.data : {};
      const next = mutate({ ...base });
      if (next && next.skipWrite) {
        return { data: next.data || base, skipped: true };
      }
      const data = next && next.data != null ? next.data : next;
      await saveJson(path, data, current.sha, message);
      return { data, skipped: false };
    } catch (error) {
      lastError = error;
      if (!error || error.code !== 'conflict') throw error;
    }
  }
  throw lastError || new Error(`patch ${path} failed`);
}

function sameSymbolList(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameSymbolSet(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  const left = a
    .map((s) =>
      String(s || '')
        .trim()
        .toUpperCase(),
    )
    .filter(Boolean)
    .sort();
  const right = b
    .map((s) =>
      String(s || '')
        .trim()
        .toUpperCase(),
    )
    .filter(Boolean)
    .sort();
  return sameSymbolList(left, right);
}

function eventsFingerprint(list) {
  return JSON.stringify(
    (Array.isArray(list) ? list : []).map((entry) => ({
      at: Number(entry && entry.at) || 0,
      kind: String((entry && entry.kind) || ''),
      source: String((entry && entry.source) || ''),
      symbols: (Array.isArray(entry && entry.symbols)
        ? entry.symbols
        : []
      ).map((s) =>
        String(s || '')
          .trim()
          .toUpperCase(),
      ),
    })),
  );
}

function addPin(list, symbol, price, changeWeek, weekOpen, source, now) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  if (!key.endsWith('USDT')) return normalizePinList(list);
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const next = normalizePinList(list).filter((item) => item.symbol !== key);
  next.unshift({
    symbol: key,
    pinnedAt: ts,
    pinPrice: Number.isFinite(Number(price)) ? Number(price) : null,
    changeWeek: Number.isFinite(Number(changeWeek)) ? Number(changeWeek) : null,
    weekOpen: Number.isFinite(Number(weekOpen)) ? Number(weekOpen) : null,
    source: source || 'auto-week',
    market: 'spot-week',
  });
  return next;
}

/**
 * 新自动盯 → week-nails 置顶 + pinnedSource:auto + 现价便签（对齐现货/合约一步到位）。
 */
async function saveWeekAutoPinNails(now, newcomers, pins, priceBySymbol) {
  if (!CONFIG.NAILS_WRITE_ENABLED) {
    return { skipped: true, reason: 'disabled', added: 0, updated: 0 };
  }
  const forceSet = new Set(
    (newcomers || [])
      .map((symbol) => String(symbol || '').trim().toUpperCase())
      .filter(Boolean),
  );
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const file = await loadJson(CONFIG.NAILS_PATH);
    const prev = Array.isArray(file.data && file.data.nails)
      ? file.data.nails
      : [];
    const bySymbol = new Map();
    prev.forEach((item) => {
      const key = String((item && item.symbol) || '')
        .trim()
        .toUpperCase();
      if (key) bySymbol.set(key, item);
    });
    const dismissed = new Set(
      (Array.isArray(file.data && file.data.dismissedNails)
        ? file.data.dismissedNails
        : []
      )
        .map((symbol) => String(symbol || '').trim().toUpperCase())
        .filter(Boolean),
    );
    const backfillSet = new Set();
    (pins || []).forEach((row) => {
      if (!row || !isAutoPinSource(row.source)) return;
      const key = String(row.symbol || '')
        .trim()
        .toUpperCase();
      if (!key || bySymbol.has(key) || dismissed.has(key)) return;
      backfillSet.add(key);
    });
    const symbols = [...new Set([...forceSet, ...backfillSet])];
    if (!symbols.length) {
      return { skipped: false, added: 0, updated: 0, backfill: 0 };
    }

    const prices =
      priceBySymbol && typeof priceBySymbol === 'object' ? priceBySymbol : {};
    const added = [];
    const updated = [];
    const bumpPinKeys = new Set();
    for (const symbol of symbols) {
      const force = forceSet.has(symbol);
      if (force) {
        dismissed.delete(symbol);
      } else if (dismissed.has(symbol) || bySymbol.has(symbol)) {
        continue;
      }
      const live = prices[symbol] && Number(prices[symbol].price);
      const price =
        Number.isFinite(live) && live > 0 ? live : pinPriceOf(pins, symbol);
      const note = formatNailNotePrice(price);
      const existing = bySymbol.get(symbol) || null;
      if (existing) {
        if (!force) continue;
        const wasPinned = !!(
          existing.pinned === true || Number(existing.pinnedAt) > 0
        );
        const prevSource = String(existing.pinnedSource || '').trim();
        const row = {
          ...existing,
          symbol,
          label: existing.label || labelOf(symbol),
          note,
          noteAt: note ? now : 0,
          at: now,
        };
        if (!wasPinned) {
          row.pinned = true;
          row.pinnedAt = now;
          row.pinnedSource = 'auto';
          bumpPinKeys.add(symbol);
        } else {
          row.pinned = true;
          row.pinnedAt = Number(existing.pinnedAt) || now;
          if (prevSource) row.pinnedSource = prevSource;
          else delete row.pinnedSource;
        }
        updated.push(row);
      } else {
        added.push({
          id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          at: now,
          symbol,
          label: labelOf(symbol),
          note,
          noteAt: note ? now : 0,
          pinned: true,
          pinnedAt: now,
          pinnedSource: 'auto',
          order: 0,
        });
        bumpPinKeys.add(symbol);
      }
    }
    if (!added.length && !updated.length) {
      return { skipped: false, added: 0, updated: 0, backfill: 0 };
    }
    const updatedMap = new Map(updated.map((item) => [item.symbol, item]));
    const rest = prev.map((item) => {
      const key = String((item && item.symbol) || '')
        .trim()
        .toUpperCase();
      return updatedMap.get(key) || item;
    });
    const addedKeys = new Set(added.map((row) => row.symbol));
    const restWithoutDup = rest.filter((item) => {
      const key = String((item && item.symbol) || '')
        .trim()
        .toUpperCase();
      return !addedKeys.has(key);
    });
    let merged = [...added, ...restWithoutDup];
    if (bumpPinKeys.size) {
      const bumped = [];
      const others = [];
      merged.forEach((item) => {
        const key = String((item && item.symbol) || '')
          .trim()
          .toUpperCase();
        if (bumpPinKeys.has(key)) bumped.push(item);
        else others.push(item);
      });
      merged = [...bumped, ...others];
    }
    const nails = merged.map((item, order) => ({
      ...item,
      order,
    }));
    const backfillCount = added.filter((row) => !forceSet.has(row.symbol))
      .length;
    const alwaysWatch = Array.isArray(file.data && file.data.alwaysWatch)
      ? file.data.alwaysWatch
      : [];
    try {
      await saveJson(
        CONFIG.NAILS_PATH,
        {
          nails,
          alwaysWatch,
          alwaysWatchAt: Number(file.data && file.data.alwaysWatchAt) || 0,
          dismissedNails: [...dismissed],
          updatedAt: Date.now(),
          market: 'spot-week',
        },
        file.sha,
        `Week auto-pin nails +${added.length} ~${updated.length}` +
          (backfillCount ? ` backfill ${backfillCount}` : '') +
          ' top',
      );
      return {
        skipped: false,
        added: added.length,
        updated: updated.length,
        backfill: backfillCount,
      };
    } catch (error) {
      lastError = error;
      const message = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(message)) break;
    }
  }
  console.warn(
    'save week auto-pin nails failed',
    lastError && lastError.message ? lastError.message : lastError,
  );
  return {
    skipped: true,
    reason: 'save-failed',
    added: 0,
    updated: 0,
    error: lastError && lastError.message,
  };
}

/**
 * 一轮自然周自动盯。
 */
async function runWeekAutoPin(options) {
  const now = Number(options && options.now) || Date.now();
  const weekStartMs = startOfBeijingWeekMs(now);
  const weekKey = beijingWeekKey(now);

  if (!CONFIG.ENABLED) {
    return { skipped: true, reason: 'disabled' };
  }

  const [universe, blacklist, prefRank, pinsFile, stateFile] =
    await Promise.all([
      loadSpotNailUniverse(),
      loadBlacklistSet(),
      loadWatchPoolRankFromPrefs(),
      loadJson(CONFIG.PINS_PATH),
      loadJson(CONFIG.STATE_PATH),
    ]);
  const rank = normalizeWatchPoolRank(
    (options && options.watchPoolRank) || prefRank || CONFIG.WATCH_POOL_RANK,
  );
  CONFIG.WATCH_POOL_RANK = rank;

  const { marketMap, ranked } = await buildWeekMarketMap(
    universe,
    blacklist,
    weekStartMs,
  );
  const pool = ranked.slice(0, rank);
  const poolSet = new Set(pool);
  /** 全宇宙已打分榜（雷达用）；watchPool 仍是前 N */
  const rankingRows = ranked.map((symbol) => {
    const row = marketMap[symbol] || {};
    return {
      symbol,
      changeWeek: Number(row.changeWeek),
      price: Number(row.price),
      weekOpen: Number(row.weekOpen),
    };
  });

  console.log(
    'week-auto-pin pool',
    JSON.stringify({
      rank,
      pool: pool.length,
      universe: universe.length,
      scored: ranked.length,
      weekKey,
      weekStartMs,
    }),
  );

  let pins = normalizePinList(pinsFile.data && pinsFile.data.pins);
  const prevState =
    stateFile.data && typeof stateFile.data === 'object' ? stateFile.data : {};
  const prevWeekKey = String(prevState.weekKey || '');
  const weekRolled = prevWeekKey && prevWeekKey !== weekKey;
  let seeded = !!prevState.risingZoneSnapSeeded && !weekRolled;
  const prevSnap = Array.isArray(prevState.risingZoneSnap)
    ? prevState.risingZoneSnap.map(String)
    : [];
  let events = Array.isArray(prevState.autoPinEvents)
    ? prevState.autoPinEvents.slice()
    : [];

  // 首次部署或跨自然周：只播种快照，避免整池一次性钉满。
  if (!seeded) {
    const seedState = {
      risingZoneSnap: pool.slice(),
      risingZoneSnapSeeded: true,
      weekKey,
      autoPinEvents: weekRolled ? [] : events,
      updatedAt: now,
    };
    const poolFile = await loadJson(CONFIG.POOL_PATH);
    await Promise.all([
      saveJson(
        CONFIG.STATE_PATH,
        seedState,
        stateFile.sha,
        `Week seed zone snap ${pool.length} ${weekKey}`,
      ),
      saveJson(
        CONFIG.POOL_PATH,
        {
          watchPool: pool.slice(),
          ranking: rankingRows,
          rank,
          weekKey,
          weekStartMs,
          updatedAt: now,
          market: 'spot-week',
        },
        poolFile.sha,
        `Week watch pool ${pool.length}`,
      ),
    ]);
    return {
      skipped: false,
      seeded: true,
      weekRolled: !!weekRolled,
      weekKey,
      pool: pool.length,
      newcomers: [],
      pins: pins.length,
      universe: universe.length,
    };
  }

  const prevSet = new Set(prevSnap);
  const newcomers = pool.filter((symbol) => !hasPin(pins, symbol));
  const edgeNew = newcomers.filter((symbol) => !prevSet.has(symbol));
  const catchUp = newcomers.filter((symbol) => prevSet.has(symbol));
  const dropped = prevSnap.filter(
    (symbol) => symbol && !poolSet.has(symbol) && hasPin(pins, symbol),
  );

  let pinsChanged = false;
  if (newcomers.length) {
    for (const symbol of newcomers) {
      const row = marketMap[symbol] || {};
      pins = addPin(
        pins,
        symbol,
        row.price,
        row.changeWeek,
        row.weekOpen,
        'auto-week',
        now,
      );
    }
    pinsChanged = true;
  }

  if (newcomers.length || dropped.length) {
    const nextEvents = [];
    if (edgeNew.length) {
      nextEvents.push({
        at: now,
        symbols: edgeNew.slice(),
        source: 'auto-week',
        kind: 'new',
      });
    }
    if (catchUp.length) {
      nextEvents.push({
        at: now,
        symbols: catchUp.slice(),
        source: 'auto-week',
        kind: 'catch-up',
      });
    }
    if (dropped.length) {
      nextEvents.push({
        at: now,
        symbols: dropped.slice(),
        source: 'zone-drop',
        kind: 'zone-drop',
      });
    }
    events = [...nextEvents, ...events].slice(0, CONFIG.AUTO_PIN_EVENTS_MAX);
    console.log(
      'week-auto-pin edges',
      JSON.stringify({
        newcomers: newcomers.length,
        edgeNew: edgeNew.length,
        catchUp: catchUp.length,
        dropped: dropped.length,
        newSymbols: newcomers,
      }),
    );
  }

  if (pinsChanged) {
    await withConflictRetry(
      CONFIG.PINS_PATH,
      () => ({
        data: {
          pins: normalizePinList(pins),
          pinsUpdatedAt: now,
          market: 'spot-week',
          weekKey,
          updatedAt: now,
        },
      }),
      `Week auto-pin ${pins.length} (+${newcomers.length})`,
    );
  }

  const idleBackfill = /^(1|true|yes)$/i.test(
    String(process.env.WEEK_NAILS_IDLE_BACKFILL || ''),
  );
  let nailsWrite = { skipped: true, reason: 'not-run', added: 0, updated: 0 };
  if (newcomers.length || idleBackfill) {
    try {
      nailsWrite = await saveWeekAutoPinNails(
        now,
        newcomers,
        normalizePinList(pins),
        marketMap,
      );
      console.log('week-auto-pin nails', JSON.stringify(nailsWrite));
    } catch (error) {
      console.warn(
        'week-auto-pin nails failed',
        error && error.message ? error.message : error,
      );
      nailsWrite = {
        skipped: true,
        reason: 'exception',
        added: 0,
        updated: 0,
        error: error && error.message,
      };
    }
  } else {
    nailsWrite = {
      skipped: true,
      reason: 'no-newcomers',
      added: 0,
      updated: 0,
      backfill: 0,
    };
    console.log('week-auto-pin nails', JSON.stringify(nailsWrite));
  }

  const [poolWrite, stateWrite] = await Promise.all([
    withConflictRetry(
      CONFIG.POOL_PATH,
      (prev) => {
        const prevPool = Array.isArray(prev && prev.watchPool)
          ? prev.watchPool
          : [];
        const prevRank = Number(prev && prev.rank);
        // 集合+rank 未变则跳过（周涨幅数字抖动不刷 commit）；页面用 weekOpen+现价自算
        if (sameSymbolSet(prevPool, pool) && prevRank === rank) {
          return {
            skipWrite: true,
            data: prev || {
              watchPool: pool.slice(),
              ranking: rankingRows,
              rank,
              weekKey,
              weekStartMs,
              updatedAt: now,
              market: 'spot-week',
            },
          };
        }
        return {
          data: {
            watchPool: pool.slice(),
            ranking: rankingRows,
            rank,
            weekKey,
            weekStartMs,
            updatedAt: now,
            market: 'spot-week',
          },
        };
      },
      `Week watch pool ${pool.length}`,
    ),
    withConflictRetry(
      CONFIG.STATE_PATH,
      (prev) => {
        const prevData = prev && typeof prev === 'object' ? prev : {};
        const prevSnapRows = Array.isArray(prevData.risingZoneSnap)
          ? prevData.risingZoneSnap
          : [];
        const prevEvents = Array.isArray(prevData.autoPinEvents)
          ? prevData.autoPinEvents
          : [];
        const snapSame = sameSymbolSet(prevSnapRows, pool);
        const eventsSame =
          eventsFingerprint(prevEvents) === eventsFingerprint(events);
        if (
          snapSame &&
          eventsSame &&
          prevData.risingZoneSnapSeeded &&
          String(prevData.weekKey || '') === weekKey
        ) {
          return { skipWrite: true, data: prevData };
        }
        return {
          data: {
            risingZoneSnap: pool.slice(),
            risingZoneSnapSeeded: true,
            weekKey,
            autoPinEvents: events,
            updatedAt: now,
          },
        };
      },
      `Week notify state zone=${pool.length}`,
    ),
  ]);

  return {
    skipped: false,
    seeded: false,
    weekKey,
    weekStartMs,
    pool: pool.length,
    rank,
    universe: universe.length,
    scored: ranked.length,
    newcomers: newcomers.length,
    edgeNew: edgeNew.length,
    catchUp: catchUp.length,
    dropped: dropped.length,
    pins: normalizePinList(pins).length,
    pinsChanged,
    poolSkipped: !!(poolWrite && poolWrite.skipped),
    stateSkipped: !!(stateWrite && stateWrite.skipped),
    nailsAdded: nailsWrite.added || 0,
    nailsUpdated: nailsWrite.updated || 0,
    nailsBackfill: nailsWrite.backfill || 0,
    nailsWrite,
  };
}

module.exports = {
  runWeekAutoPin,
  saveWeekAutoPinNails,
  normalizePinList,
  startOfBeijingWeekMs,
  beijingWeekKey,
  CONFIG,
};
