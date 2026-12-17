'use strict';

/**
 * 重点观察区（A 潜力 ∪ B 自动盯 ∪ C 回踩续涨）：
 * - A：平简观察池内后端弱规则打标 potential 的钉子（watch-flat-observe.json insights）。
 * - B：自动盯来源（auto-rising / auto-cloud / auto-rewarm）池，按云端偏好两个开关筛选：
 *   rising=开 → 当前 4h 窗上涨；abovePin=开 → 现价 > 盯价；开关关则该条件放行。
 * - C：盯后回踩续涨（4h，锚盯点）。盯点所在根 c0 拉起阳 → c1 回踩不破位 → c2 抬升，
 *   c2/c3 或现价站回 c0 收盘；独立于 B 的两个开关，允许与 A/B 双标。
 * - 非粘性：掉出当前集合即从快照删除，再次进入按新进处理。
 * - 新进逐币一条 markdown 文字 + 一张 4h K 线图，推 PINS 群 webhook。
 *
 * 快照 watch-focus-zone.json：
 *   { updatedAt, prefs:{rising,abovePin,updatedAt}, members:{ SYMBOL:{sources,enteredAt,lastSeenAt,notifyAt,price,change24h,enterPrice,pinPrice,windowUp,cPattern} } }
 * 偏好 watch-focus-prefs.json（前端两开关变更时上云）：
 *   { rising:boolean, abovePin:boolean, updatedAt }
 */

const {
  loadJson: loadJsonDep,
  saveJson: saveJsonDep,
  fetchBinanceTickers,
  sendWecomMarkdown,
  sendWecomImage,
} = require('./github-wecom');
const { fetchKlines, buildSymbolChart } = require('./kline-chart');

const ZONE_PATH = process.env.FOCUS_ZONE_PATH || 'watch-focus-zone.json';
const PREFS_PATH = process.env.FOCUS_PREFS_PATH || 'watch-focus-prefs.json';
const FLAT_OBSERVE_PATH =
  process.env.FLAT_OBSERVE_PATH || 'watch-flat-observe.json';
const INTERVAL = process.env.FOCUS_ZONE_INTERVAL || '4h';
const LIMIT = Math.max(12, Number(process.env.FOCUS_ZONE_LIMIT || 18));
const CONCURRENCY = Math.max(
  1,
  Number(process.env.FOCUS_ZONE_CONCURRENCY || 6),
);
// B 池回溯窗口：与前端自动盯 3 天口径一致；超窗的陈旧盯价不进重点区快照。
const LOOKBACK_MS = Math.max(
  0,
  Number(process.env.FOCUS_ZONE_LOOKBACK_MS || 3 * 24 * 3600 * 1000),
);
const AUTO_PIN_SOURCES = new Set([
  'auto-rising',
  'auto-cloud',
  'auto-rewarm',
]);

// —— C 类：盯后回踩续涨（4h，锚盯点）——
// 盯点所在根 c0（拉起阳）→ 次根 c1 回踩（不破位）→ 再次根 c2 抬升，c2/c3 或现价站回 c0 收盘。
const C_TRIGGER_MIN = Number(process.env.FOCUS_C_TRIGGER_MIN || 0.08); // 拉起根实体涨幅下限
const C_PULLBACK_MIN = Number(process.env.FOCUS_C_PULLBACK_MIN || 0.03); // 回踩幅度下限
const C_PULLBACK_MAX = Number(process.env.FOCUS_C_PULLBACK_MAX || 0.22); // 回踩幅度上限
const C_BREAK_TOL = Number(process.env.FOCUS_C_BREAK_TOL || 0.02); // 不破位容差
const C_MAX_AGE_BARS = Number(process.env.FOCUS_C_MAX_AGE_BARS || 4); // 盯点根距当前 ≤4 根 4h

function labelOf(symbol) {
  return String(symbol || '').replace(/USDT$/i, '');
}

function normalizeSymbol(raw) {
  let key = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!key || key === 'USDT') return '';
  if (!key.endsWith('USDT')) key += 'USDT';
  return key;
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return '--';
  if (value >= 1000) return value.toFixed(2);
  if (value >= 1) return value.toFixed(4);
  if (value >= 0.01) return value.toFixed(5);
  return Number(value).toPrecision(4);
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return '--';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** 现价相对正在形成的 4h 窗开盘是否上涨（与 balance-alert 口径一致）。 */
function isCurrentWindowUp(candles, livePrice) {
  if (!Array.isArray(candles) || !candles.length) return false;
  const forming = candles[candles.length - 1];
  const open = Number(forming && forming.open);
  if (!(Number.isFinite(open) && open > 0)) return false;
  const lastClose = Number(forming && forming.close);
  const live = Number(livePrice);
  const px =
    Number.isFinite(live) && live > 0
      ? live
      : Number.isFinite(lastClose) && lastClose > 0
        ? lastClose
        : NaN;
  if (!(Number.isFinite(px) && px > 0)) return false;
  return px > open;
}

/**
 * C 类：盯后回踩续涨（口径甲，4h 锚盯点）。
 * 以盯点时间 pinnedAt 落在的那根 c0 为拉起根：
 *   c0 阳且实体 ≥ C_TRIGGER_MIN；c1 回踩（收低于 c0 收盘、幅度在区间内、不破 c0 低点/开盘）；
 *   c2 抬升（收盘 > c1 收盘）；c2/c3 或现价站回 c0 收盘之上。
 * 命中返回描述，否则 null。
 */
function detectPinPullbackRebound(candles, pinnedAt, livePrice, now) {
  if (!Array.isArray(candles) || candles.length < 3) return null;
  const t = Number(pinnedAt);
  if (!(t > 0)) return null;
  const refNow = Number(now) > 0 ? Number(now) : Date.now();
  // 只取已收盘的蜡烛：最后一根仍在形成的 K 线不能作为 c1/c2 参与形态判定。
  const closed = candles.filter((c) => Number(c.closeTime) <= refNow);
  if (closed.length < 3) return null;
  let i = closed.findIndex(
    (c) => Number(c.time) <= t && t < Number(c.closeTime),
  );
  if (i < 0) {
    const next = closed.findIndex((c) => Number(c.time) > t);
    i = next < 0 ? closed.length - 1 : next - 1;
  }
  if (i < 0 || i + 2 >= closed.length) return null;
  if (closed.length - 1 - i > C_MAX_AGE_BARS) return null;

  const num = (v) => Number(v);
  const c0 = closed[i];
  const c1 = closed[i + 1];
  const c2 = closed[i + 2];
  const c3 = i + 3 < closed.length ? closed[i + 3] : null;
  const o0 = num(c0.open);
  const l0 = num(c0.low);
  const c0c = num(c0.close);
  const o1 = num(c1.open);
  const l1 = num(c1.low);
  const c1c = num(c1.close);
  const c2c = num(c2.close);
  const c3c = c3 ? num(c3.close) : NaN;
  if (![o0, l0, c0c, o1, l1, c1c, c2c].every(Number.isFinite)) return null;

  // 拉起根：阳线且实体够强
  if (!(c0c >= o0 && c0c / o0 - 1 >= C_TRIGGER_MIN)) return null;
  // c1 回踩：收盘低于 c0 收盘，幅度落在区间内
  const pullback = c0c > 0 ? (c0c - c1c) / c0c : 0;
  if (!(c1c < c0c && pullback >= C_PULLBACK_MIN && pullback <= C_PULLBACK_MAX)) {
    return null;
  }
  // 不破位：低点不击穿 c0 低点，收盘不跌回 c0 开盘下方
  if (!(l1 >= l0 * (1 - C_BREAK_TOL))) return null;
  if (!(c1c >= o0 * (1 - C_BREAK_TOL))) return null;
  // c2 抬升：收盘高于 c1 收盘
  if (!(c2c > c1c)) return null;
  // 站回拉起位：c2/c3 收盘或现价 ≥ c0 收盘
  const reclaimed =
    c2c >= c0c ||
    (Number.isFinite(c3c) && c3c >= c0c) ||
    (Number.isFinite(Number(livePrice)) && Number(livePrice) > 0 && Number(livePrice) >= c0c);
  if (!reclaimed) return null;

  return {
    triggerAt: Number(c0.time) || null,
    triggerClose: c0c,
    pullbackPct: pullback,
    reboundPct: c2c > c1c ? c2c / c1c - 1 : null,
  };
}

async function mapPool(list, concurrency, fn) {
  const out = new Array(list.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, list.length)) },
    async () => {
      while (cursor < list.length) {
        const idx = cursor;
        cursor += 1;
        out[idx] = await fn(list[idx], idx);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

function normalizePrefs(raw) {
  const prefs = { rising: false, abovePin: false, updatedAt: 0 };
  if (!raw || typeof raw !== 'object') return prefs;
  prefs.rising = raw.rising === true;
  prefs.abovePin = raw.abovePin === true;
  prefs.updatedAt = Number(raw.updatedAt) || 0;
  return prefs;
}

function normalizeMembers(raw) {
  const out = {};
  const src =
    raw && raw.members && typeof raw.members === 'object' ? raw.members : {};
  Object.keys(src).forEach((key) => {
    const symbol = normalizeSymbol(key);
    const row = src[key];
    if (!symbol || !row || typeof row !== 'object') return;
    const sources = Array.isArray(row.sources)
      ? row.sources.filter((s) => s === 'A' || s === 'B' || s === 'C')
      : row.source === 'A' || row.source === 'B' || row.source === 'C'
        ? [row.source]
        : [];
    out[symbol] = {
      sources,
      enteredAt: Number(row.enteredAt) || 0,
      lastSeenAt: Number(row.lastSeenAt) || 0,
      notifyAt: Number(row.notifyAt) || 0,
      price: Number(row.price) || null,
      change24h: Number.isFinite(Number(row.change24h))
        ? Number(row.change24h)
        : null,
      enterPrice: Number.isFinite(Number(row.enterPrice))
        ? Number(row.enterPrice)
        : null,
      pinPrice: Number.isFinite(Number(row.pinPrice))
        ? Number(row.pinPrice)
        : null,
      windowUp: !!row.windowUp,
      cPattern: row.cPattern && typeof row.cPattern === 'object' ? row.cPattern : null,
    };
  });
  return out;
}

async function runFocusZone(opts) {
  const options = opts || {};
  const now = Number(options.now) || Date.now();
  const loadJson = options.loadJson || loadJsonDep;
  const saveJson = options.saveJson || saveJsonDep;
  const webhook = options.webhook || '';
  const result = {
    skipped: false,
    reason: null,
    members: 0,
    aCount: 0,
    bCount: 0,
    bStale: 0,
    bBstock: 0,
    newcomers: [],
    sent: 0,
    errors: [],
  };

  let prefsFile;
  let flatFile;
  let zoneFile;
  try {
    [prefsFile, flatFile, zoneFile] = await Promise.all([
      loadJson(PREFS_PATH).catch(() => ({ data: null, sha: null })),
      loadJson(FLAT_OBSERVE_PATH).catch(() => ({ data: null, sha: null })),
      loadJson(ZONE_PATH).catch(() => ({ data: null, sha: null })),
    ]);
  } catch (error) {
    result.skipped = true;
    result.reason = 'load-failed';
    result.errors.push(error && error.message ? error.message : String(error));
    return result;
  }

  const prefs = normalizePrefs(prefsFile && prefsFile.data);
  const oldMembers = normalizeMembers(zoneFile && zoneFile.data);

  // —— A：平简池内 potential 标签 ——
  const bstockSet =
    options.bstockSet instanceof Set ? options.bstockSet : null;
  const aSymbols = new Set();
  const insights =
    flatFile && flatFile.data && flatFile.data.insights;
  const bySymbol =
    insights && insights.bySymbol && typeof insights.bySymbol === 'object'
      ? insights.bySymbol
      : {};
  Object.keys(bySymbol).forEach((key) => {
    const row = bySymbol[key];
    const symbol = normalizeSymbol((row && row.symbol) || key);
    if (!symbol || !row || row.tag !== 'potential') return;
    // bStock（代币化美股）服务端排除，与 B 池口径一致，避免 A 潜力池漏网。
    if (bstockSet && bstockSet.has(symbol)) return;
    aSymbols.add(symbol);
  });

  // —— B：自动盯来源池，按偏好开关筛选 ——
  const pinList = Array.isArray(options.pins) ? options.pins : [];
  const pinBySymbol = new Map();
  const autoPins = [];
  let bStale = 0;
  let bBstock = 0;
  pinList.forEach((pin) => {
    if (!pin || !pin.symbol) return;
    const symbol = normalizeSymbol(pin.symbol);
    if (!symbol) return;
    pinBySymbol.set(symbol, pin);
    // bStock（代币化美股）服务端排除，与前端开关口径对齐。
    if (bstockSet && bstockSet.has(symbol)) {
      bBstock += 1;
      return;
    }
    // 超 3 天回溯窗口的陈旧盯价不进重点区；缺时间戳的旧记录保留兜底。
    const pinnedAt = Number(pin.pinnedAt || pin.at) || 0;
    if (
      LOOKBACK_MS > 0 &&
      pinnedAt > 0 &&
      now - pinnedAt > LOOKBACK_MS
    ) {
      bStale += 1;
      return;
    }
    if (AUTO_PIN_SOURCES.has(String(pin.source || ''))) autoPins.push(pin);
  });

  const tickerSymbols = [
    ...new Set([...autoPins.map((p) => normalizeSymbol(p.symbol)), ...aSymbols]),
  ];
  let tickers = {};
  if (tickerSymbols.length) {
    try {
      tickers = await fetchBinanceTickers(tickerSymbols);
    } catch (error) {
      result.errors.push(
        `tickers:${error && error.message ? error.message : String(error)}`,
      );
      tickers = {};
    }
  }

  const evaluatedB = await mapPool(autoPins, CONCURRENCY, async (pin) => {
    const symbol = normalizeSymbol(pin.symbol);
    const ticker = tickers[symbol] || {};
    const price = Number(ticker.price);
    const pinPrice = Number(pin.pinPrice);
    const finitePin = Number.isFinite(pinPrice) && pinPrice > 0 ? pinPrice : null;

    // 高于盯住水平：开关开才套用；关则放行。
    if (prefs.abovePin) {
      if (finitePin == null) return null;
      if (!(Number.isFinite(price) && price > 0) || !(price > finitePin)) {
        return null;
      }
    }

    // 当前窗上涨：开关开才拉 K 线判定；关则放行。
    let windowUp = false;
    if (prefs.rising) {
      let candles = [];
      try {
        candles = await fetchKlines(symbol, INTERVAL, LIMIT);
      } catch (error) {
        result.errors.push(
          `klines:${symbol}:${error && error.message ? error.message : String(error)}`,
        );
        return null;
      }
      windowUp = isCurrentWindowUp(candles, price);
      if (!windowUp) return null;
    }

    return {
      symbol,
      price: Number.isFinite(price) && price > 0 ? price : null,
      change24h: Number.isFinite(Number(ticker.change24h))
        ? Number(ticker.change24h)
        : null,
      pinPrice: finitePin,
      windowUp,
    };
  });
  const bRows = evaluatedB.filter(Boolean);
  const bMap = new Map(bRows.map((row) => [row.symbol, row]));

  // —— C：盯后回踩续涨（4h 锚盯点，独立于 B 的两个偏好开关；允许与 A/B 双标） ——
  const cKlineCache = new Map();
  const evaluatedC = await mapPool(autoPins, CONCURRENCY, async (pin) => {
    const symbol = normalizeSymbol(pin.symbol);
    const ticker = tickers[symbol] || {};
    const livePrice = Number(ticker.price);
    let candles;
    if (cKlineCache.has(symbol)) {
      candles = cKlineCache.get(symbol);
    } else {
      try {
        candles = await fetchKlines(symbol, INTERVAL, LIMIT);
      } catch (error) {
        result.errors.push(
          `c-klines:${symbol}:${error && error.message ? error.message : String(error)}`,
        );
        return null;
      }
      cKlineCache.set(symbol, candles);
    }
    const hit = detectPinPullbackRebound(
      candles,
      Number(pin.pinnedAt || pin.at) || 0,
      livePrice,
      now,
    );
    if (!hit) return null;
    const pinPrice = Number(pin.pinPrice);
    return {
      symbol,
      price: Number.isFinite(livePrice) && livePrice > 0 ? livePrice : null,
      change24h: Number.isFinite(Number(ticker.change24h))
        ? Number(ticker.change24h)
        : null,
      pinPrice:
        Number.isFinite(pinPrice) && pinPrice > 0 ? pinPrice : null,
      cPattern: hit,
    };
  });
  const cRows = evaluatedC.filter(Boolean);

  // —— 合并当前成员（非粘性：只保留本轮在区的） ——
  const current = {};
  const addMember = (symbol, source, extra) => {
    if (!symbol) return;
    if (!current[symbol]) {
      current[symbol] = {
        sources: [],
        enteredAt: 0,
        lastSeenAt: now,
        price: null,
        change24h: null,
        enterPrice: null,
        pinPrice: null,
        windowUp: false,
        cPattern: null,
      };
    }
    const cur = current[symbol];
    // 双标时把后一类的独有字段（如 C 的 cPattern）合并进来；undefined 不覆盖已有值。
    if (extra && typeof extra === 'object') {
      Object.keys(extra).forEach((k) => {
        if (extra[k] !== undefined) cur[k] = extra[k];
      });
    }
    if (!cur.sources.includes(source)) {
      cur.sources.push(source);
    }
  };

  aSymbols.forEach((symbol) => {
    const ticker = tickers[symbol] || {};
    const pin = pinBySymbol.get(symbol);
    const pinPrice =
      pin && Number.isFinite(Number(pin.pinPrice)) && Number(pin.pinPrice) > 0
        ? Number(pin.pinPrice)
        : null;
    addMember(symbol, 'A', {
      price: Number(ticker.price) || null,
      change24h: Number.isFinite(Number(ticker.change24h))
        ? Number(ticker.change24h)
        : null,
      pinPrice,
    });
  });

  bRows.forEach((row) => {
    addMember(row.symbol, 'B', {
      price: row.price,
      change24h: row.change24h,
      pinPrice: row.pinPrice,
      windowUp: row.windowUp,
    });
  });

  cRows.forEach((row) => {
    addMember(row.symbol, 'C', {
      price: row.price,
      change24h: row.change24h,
      pinPrice: row.pinPrice,
      cPattern: row.cPattern,
    });
  });

  // —— diff：新进 = 本轮在区、旧快照没有；掉出即不保留 ——
  const newcomers = [];
  Object.keys(current).forEach((symbol) => {
    const cur = current[symbol];
    const old = oldMembers[symbol];
    if (old) {
      cur.enteredAt = old.enteredAt || now;
      cur.notifyAt = old.notifyAt || 0;
      // 进区价沿用首次进区快照；旧数据缺字段时保持 null，不用现价兜底。
      cur.enterPrice =
        Number.isFinite(Number(old.enterPrice)) && Number(old.enterPrice) > 0
          ? Number(old.enterPrice)
          : null;
    } else {
      cur.enteredAt = now;
      cur.notifyAt = now;
      cur.enterPrice =
        Number.isFinite(Number(cur.price)) && Number(cur.price) > 0
          ? Number(cur.price)
          : null;
      newcomers.push(symbol);
    }
  });

  result.members = Object.keys(current).length;
  result.aCount = aSymbols.size;
  result.bCount = bRows.length;
  result.cCount = cRows.length;
  result.bStale = bStale;
  result.bBstock = bBstock;
  result.newcomers = newcomers.slice();

  // 先落快照再推送，避免企微失败导致下一轮重复新进刷屏。
  const body = {
    updatedAt: now,
    prefs,
    members: current,
  };
  // 409 sha 冲突：函数执行较长（拉行情/K线），可能与上一轮重叠写入；
  // 重试时重新拉取最新 sha 再 PUT，口径对齐 flat-observe / entry-stop。
  let zoneSha = zoneFile && zoneFile.sha;
  let saveError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await saveJson(
        ZONE_PATH,
        body,
        zoneSha,
        `Focus zone: ${result.members} members, +${newcomers.length}`,
      );
      saveError = null;
      break;
    } catch (error) {
      saveError = error;
      const message = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(message) || attempt >= 2) break;
      try {
        const latest = await loadJson(ZONE_PATH);
        zoneSha = latest && latest.sha;
      } catch (_) {
        zoneSha = null;
      }
    }
  }
  if (saveError) {
    result.errors.push(
      `save:${saveError && saveError.message ? saveError.message : String(saveError)}`,
    );
  }

  // —— 新进逐币：markdown 文字 + K 线图 ——
  if (webhook && newcomers.length) {
    for (const symbol of newcomers) {
      const row = current[symbol];
      const label = labelOf(symbol);
      const labels = { A: 'A潜力', B: 'B自动盯', C: 'C回踩续涨' };
      const sourceText = row.sources.map((s) => labels[s] || s).join('·');
      const lines = [`**【重点观察区 · ${sourceText}】${label}**`];
      const priceText =
        row.price != null ? formatPrice(row.price) : '--';
      const changeText =
        row.change24h != null ? ` · 24h ${formatPercent(row.change24h)}` : '';
      lines.push(`现价 ${priceText}${changeText}`);
      if (row.pinPrice != null) lines.push(`盯价 ${formatPrice(row.pinPrice)}`);
      if (row.windowUp) lines.push('当前窗上涨');
      if (row.cPattern && Number.isFinite(Number(row.cPattern.pullbackPct))) {
        const rb = Number(row.cPattern.reboundPct);
        const pb = Number(row.cPattern.pullbackPct) * 100;
        lines.push(
          `回踩续涨：回踩 ${pb.toFixed(2)}%` +
            (Number.isFinite(rb) ? ` · 反弹 ${formatPercent(rb)}` : ''),
        );
      }
      try {
        await sendWecomMarkdown(lines.join('\n'), webhook);
        const chart = await buildSymbolChart(symbol, {
          pinPrice: row.pinPrice,
          change: row.change24h,
          autoPin: row.sources.includes('B'),
        });
        if (chart) await sendWecomImage(chart, webhook);
        result.sent += 1;
      } catch (error) {
        result.errors.push(
          `send:${symbol}:${error && error.message ? error.message : String(error)}`,
        );
      }
    }
  }

  return result;
}

module.exports = {
  runFocusZone,
  normalizePrefs,
  normalizeMembers,
  isCurrentWindowUp,
  detectPinPullbackRebound,
};
