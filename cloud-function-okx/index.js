'use strict';

/**
 * 事件函数入口（定时拉 OKX K 线缓存）
 * Handler: index.handler
 * 触发器：定时触发器（建议 5～15 分钟）
 * 不需要 HTTP 触发器
 *
 * 流程：
 *   读 GitHub okx/favorites.json
 *   拉 OKX market/candles（Basic，多周期）+ token basic-info + price-info（市值）
 *   写 GitHub okx/candles-cache.json（紧凑 K 线数组，含 marketCap / tokenLogoUrl）
 *   若补全了名字则回写 favorites.json
 */
const {
  fetchCandles,
  fetchTokenBasicInfo,
  fetchTokenPriceInfo,
  isPlaceholderSymbol,
  isRateLimitError,
  isQuotaExhaustedError,
  isAuthError,
} = require('./okx-client');
const {
  FAVORITES_PATH,
  CANDLES_PATH,
  loadJson,
  saveJson,
} = require('./github');

// OKX DEX /market/candles 不支持 3D；3D 由 1D 合成。1W 支持。
const RAW_BARS = String(process.env.OKX_CANDLE_BARS || '15m,2H,4H,1D,1W')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
const BARS = RAW_BARS.filter((bar) => bar !== '3D');
const OUTPUT_BARS = (() => {
  const out = BARS.slice();
  if (out.includes('1D') && !out.includes('3D')) {
    out.splice(out.indexOf('1D') + 1, 0, '3D');
  }
  return out;
})();

const BAR_LIMITS = {
  '15m': 192, // ~2 天
  '2H': 84, // ~7 天
  '4H': 72, // ~12 天
  '1D': 90,
  '3D': 60,
  '1W': 52,
};

/**
 * 体积超限时每个周期至少要保住的根数。
 * 旧逻辑是「先砍 15m，再整周期丢 2H / 1W」，导致切到 2 小时或 1 周时整页空白；
 * 现在改为先把各周期等比缩短到 MIN_BARS 附近，实在放不下才丢周期并记录 droppedBars。
 */
const MIN_BARS = {
  '15m': 24,
  '2H': 16,
  '4H': 24,
  '1D': 20,
  '3D': 8,
  '1W': 8,
};

const BAR_GAP_MS = Math.max(
  200,
  Number(process.env.OKX_BAR_GAP_MS) || 300,
);
const TOKEN_GAP_MS = Math.max(
  200,
  Number(process.env.OKX_TOKEN_GAP_MS) || 400,
);
const GH_MAX_BYTES = Number(process.env.GH_MAX_BYTES || 900 * 1024);
const ALLOWED_CHAINS = new Set(
  String(process.env.OKX_CHAINS || '501,4663')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

function limitForBar(bar) {
  const fromEnv = Number(process.env[`OKX_LIMIT_${bar}`]);
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    return Math.min(299, fromEnv);
  }
  return Math.min(299, BAR_LIMITS[bar] || 72);
}

function normalizeFavorites(data) {
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data && data.items)
      ? data.items
      : [];
  const map = new Map();
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const chainIndex = String(item.chainIndex || '').trim();
    if (!ALLOWED_CHAINS.has(chainIndex)) return;
    const tokenContractAddress = String(
      item.tokenContractAddress || item.address || '',
    ).trim();
    if (!tokenContractAddress) return;
    const address =
      chainIndex === '501'
        ? tokenContractAddress
        : tokenContractAddress.toLowerCase();
    const key = `${chainIndex}:${address}`;
    const newUntil = Number(item.newUntil);
    const dextScore = Number(item.dextScore != null ? item.dextScore : item.score);
    map.set(key, {
      chainIndex,
      tokenContractAddress: address,
      symbol: String(item.symbol || '').trim(),
      addedAt: Number.isFinite(Number(item.addedAt))
        ? Number(item.addedAt)
        : Date.now(),
      source: item.source ? String(item.source) : 'manual',
      newUntil:
        Number.isFinite(newUntil) && newUntil > Date.now() ? newUntil : 0,
      dextScore:
        Number.isFinite(dextScore) && dextScore >= 0 && dextScore <= 99
          ? Math.round(dextScore)
          : null,
    });
  });
  return [...map.values()];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function compactNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Number(Number(n).toPrecision(8));
}

/** 蜡烛 → [time, open, high, low, close, volume] */
function compactCandle(candle) {
  if (Array.isArray(candle) && candle.length >= 5) {
    return [
      Number(candle[0]) || 0,
      compactNum(candle[1]),
      compactNum(candle[2]),
      compactNum(candle[3]),
      compactNum(candle[4]),
      compactNum(candle[5] || 0),
    ];
  }
  if (!candle || typeof candle !== 'object') return null;
  const time = Number(candle.time) || 0;
  const close = Number(candle.close);
  if (!time || !Number.isFinite(close)) return null;
  return [
    time,
    compactNum(candle.open),
    compactNum(candle.high),
    compactNum(candle.low),
    compactNum(close),
    compactNum(candle.volume),
  ];
}

function hydrateCandle(candle) {
  if (Array.isArray(candle) && candle.length >= 5) {
    return {
      time: Number(candle[0]) || 0,
      open: Number(candle[1]),
      high: Number(candle[2]),
      low: Number(candle[3]),
      close: Number(candle[4]),
      volume: Number(candle[5]) || 0,
    };
  }
  if (candle && typeof candle === 'object' && Number.isFinite(Number(candle.close))) {
    return candle;
  }
  return null;
}

function hydrateCandleList(list) {
  return (Array.isArray(list) ? list : [])
    .map(hydrateCandle)
    .filter((item) => item && Number.isFinite(item.close));
}

function hydrateTokenRow(row) {
  if (!row || typeof row !== 'object') return row;
  const byBar = {};
  const src =
    row.candlesByBar && typeof row.candlesByBar === 'object'
      ? row.candlesByBar
      : {};
  Object.keys(src).forEach((bar) => {
    byBar[bar] = hydrateCandleList(src[bar]);
  });
  if (
    !Object.keys(byBar).length &&
    Array.isArray(row.candles) &&
    row.candles.length
  ) {
    byBar['4H'] = hydrateCandleList(row.candles);
  }
  return {
    ...row,
    candlesByBar: byBar,
  };
}

function compactTokenRow(row) {
  const byBar = {};
  const src =
    row && row.candlesByBar && typeof row.candlesByBar === 'object'
      ? row.candlesByBar
      : {};
  Object.keys(src).forEach((bar) => {
    byBar[bar] = (Array.isArray(src[bar]) ? src[bar] : [])
      .map(compactCandle)
      .filter(Boolean);
  });
  return {
    ok: !!(row && row.ok),
    chainIndex: row.chainIndex,
    tokenContractAddress: row.tokenContractAddress,
    symbol: (row && row.symbol) || '',
    tokenName: (row && row.tokenName) || '',
    tokenLogoUrl: (row && row.tokenLogoUrl) || '',
    marketCap: Number.isFinite(Number(row && row.marketCap))
      ? Number(row.marketCap)
      : null,
    candlesByBar: byBar,
    errors: row && row.errors ? row.errors : undefined,
    error: row && row.error ? row.error : undefined,
  };
}

function candleTimeOf(candle) {
  if (Array.isArray(candle)) return Number(candle[0]) || 0;
  if (candle && typeof candle === 'object') return Number(candle.time) || 0;
  return 0;
}

/**
 * 缓存里最后一根 K 线的时间 = 真正的行情时间。
 * 注意 updatedAt 只是「函数写入时间」，两者必须分开，否则页面会把 5 天前的行情说成「19 分钟前」。
 */
function latestCandleTime(tokens) {
  let max = 0;
  const now = Date.now();
  Object.values(tokens || {}).forEach((row) => {
    const byBar = row && row.candlesByBar;
    if (!byBar || typeof byBar !== 'object') return;
    Object.values(byBar).forEach((list) => {
      if (!Array.isArray(list) || !list.length) return;
      const time = candleTimeOf(list[list.length - 1]);
      if (Number.isFinite(time) && time > max && time <= now + 60 * 1000) {
        max = time;
      }
    });
  });
  return max;
}

function buildSlimPayload(raw) {
  const tokens = {};
  Object.keys((raw && raw.tokens) || {}).forEach((key) => {
    const row = compactTokenRow(raw.tokens[key]);
    // 3D 完全可由 1D 现算（页面 candlesForToken 里有 synthesize3DFromDaily），
    // 存下来纯属重复占位，直接不写，省约 10~15% 体积。
    if (row.candlesByBar) delete row.candlesByBar['3D'];
    tokens[key] = row;
  });
  return {
    updatedAt: Number(raw && raw.updatedAt) || Date.now(),
    fetchedAt: Number(raw && raw.fetchedAt) || Date.now(),
    dataAt: latestCandleTime(tokens),
    source: 'github-slim',
    bars: Array.isArray(raw && raw.bars) ? raw.bars.slice() : OUTPUT_BARS.slice(),
    barLimits:
      raw && raw.barLimits && typeof raw.barLimits === 'object'
        ? raw.barLimits
        : Object.fromEntries(
            OUTPUT_BARS.map((bar) => [bar, limitForBar(bar)]),
          ),
    tokenCount: Number(raw && raw.tokenCount) || Object.keys(tokens).length,
    okCount: Number(raw && raw.okCount) || 0,
    failCount: Number(raw && raw.failCount) || 0,
    tokens,
    quotaExhausted: raw && raw.quotaExhausted ? true : undefined,
    quotaAt: raw && raw.quotaAt ? Number(raw.quotaAt) : undefined,
    authFailed: raw && raw.authFailed ? true : undefined,
    authError: raw && raw.authError ? String(raw.authError).slice(0, 240) : undefined,
    authAt: raw && raw.authAt ? Number(raw.authAt) : undefined,
    droppedBars:
      raw && Array.isArray(raw.droppedBars) && raw.droppedBars.length
        ? raw.droppedBars.slice()
        : undefined,
  };
}

/** 用日线合成 3 日线（OKX API 无 3D）。 */
function synthesize3DFromDaily(daily) {
  const list = Array.isArray(daily) ? daily : [];
  if (!list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i += 3) {
    const chunk = list.slice(i, i + 3);
    if (!chunk.length) continue;
    const first = chunk[0];
    const last = chunk[chunk.length - 1];
    let high = Number(first.high);
    let low = Number(first.low);
    let volume = 0;
    chunk.forEach((c) => {
      const h = Number(c.high);
      const l = Number(c.low);
      if (Number.isFinite(h)) high = Number.isFinite(high) ? Math.max(high, h) : h;
      if (Number.isFinite(l)) low = Number.isFinite(low) ? Math.min(low, l) : l;
      volume += Number(c.volume) || 0;
    });
    out.push({
      time: Number(first.time) || 0,
      open: Number(first.open),
      high,
      low,
      close: Number(last.close),
      volume,
    });
  }
  return out;
}

function ensureSynthesized3D(byBar) {
  const bars =
    byBar && typeof byBar === 'object' ? byBar : {};
  const daily = Array.isArray(bars['1D']) ? bars['1D'] : [];
  if (daily.length) {
    bars['3D'] = synthesize3DFromDaily(daily);
  }
  return bars;
}

/**
 * 超限处理：先把各周期等比缩短（不低于 MIN_BARS），尽量保住 15m/2H/4H/1D/3D/1W 全周期；
 * 实在放不下才按 2H → 1W 顺序丢周期，并写入 droppedBars 让页面能提示。
 */
function shrinkSlimPayload(payload) {
  const next = JSON.parse(JSON.stringify(payload));
  const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
  let guard = 0;
  while (bytesOf(next) > GH_MAX_BYTES && guard < 60) {
    guard += 1;
    let trimmed = false;
    Object.values(next.tokens || {}).forEach((row) => {
      const byBar = (row && row.candlesByBar) || {};
      Object.keys(byBar).forEach((bar) => {
        const list = byBar[bar];
        if (!Array.isArray(list) || !list.length) return;
        const floor = MIN_BARS[bar] || 8;
        if (list.length <= floor) return;
        const keep = Math.max(floor, Math.floor(list.length * 0.85));
        if (keep < list.length) {
          byBar[bar] = list.slice(-keep);
          trimmed = true;
        }
      });
    });
    if (!trimmed) break;
  }
  if (guard >= 60) console.warn('candles slim trim guard hit');

  const droppedBars = [];
  ['2H', '1W'].forEach((bar) => {
    if (bytesOf(next) <= GH_MAX_BYTES) return;
    let touched = false;
    Object.values(next.tokens || {}).forEach((row) => {
      if (row && row.candlesByBar && row.candlesByBar[bar]) {
        delete row.candlesByBar[bar];
        touched = true;
      }
    });
    if (touched) {
      next.bars = (next.bars || []).filter((item) => item !== bar);
      droppedBars.push(bar);
      console.warn(`candles slim dropped bar ${bar} to fit GitHub limit`);
    }
  });

  Object.values(next.tokens || {}).forEach((row) => {
    if (row && row.candlesByBar) delete row.candlesByBar['3D'];
  });
  const bytes = bytesOf(next);
  if (bytes > GH_MAX_BYTES) {
    throw new Error(
      `okx candles-cache still too large: ${(bytes / 1024).toFixed(1)}KB ` +
        `(limit ~${(GH_MAX_BYTES / 1024).toFixed(0)}KB)`,
    );
  }
  next.droppedBars = droppedBars.length ? droppedBars : undefined;
  next.slim = { bytes, maxBytes: GH_MAX_BYTES, droppedBars };
  return next;
}

async function saveCandlesCache(rawPayload, message) {
  let slim = shrinkSlimPayload(buildSlimPayload(rawPayload));
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const current = await loadJson(CANDLES_PATH);
      await saveJson(
        CANDLES_PATH,
        slim,
        current.sha,
        message ||
          `Update OKX candles-cache (${((slim.slim && slim.slim.bytes) / 1024).toFixed(0)}KB)`,
      );
      return {
        path: CANDLES_PATH,
        bytes: slim.slim && slim.slim.bytes,
        bars: slim.bars,
        droppedBars: slim.droppedBars,
        dataAt: slim.dataAt,
      };
    } catch (error) {
      lastError = error;
      const text = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(text)) break;
      console.warn(`candles-cache write conflict, retry ${attempt + 1}`);
    }
  }
  throw lastError || new Error('candles-cache write failed');
}

/** 出错时保留上一轮 GitHub 缓存，只更新状态标记（updatedAt 是写入时间，dataAt 才是行情时间）。 */
async function keepPreviousCache(previous, options) {
  const opts = options || {};
  const errorText = String(
    (opts.error && opts.error.message) || opts.error || '',
  ).slice(0, 240);
  const isAuth = opts.reason === 'auth-failed';
  const kept = {
    ...previous,
    updatedAt: Date.now(),
    authFailed: isAuth ? true : undefined,
    authError: isAuth ? errorText : undefined,
    authAt: isAuth ? Date.now() : undefined,
    quotaExhausted: opts.reason === 'quota-exhausted' ? true : undefined,
    quotaAt: opts.reason === 'quota-exhausted' ? Date.now() : undefined,
  };
  const written = await saveCandlesCache(kept, opts.message);
  return {
    storage: 'github-slim',
    path: written.path,
    bytes: written.bytes,
    skipped: true,
    reason: opts.reason,
    authFailed: isAuth,
    authError: isAuth ? errorText.slice(0, 120) : undefined,
    tokenCount: Number(opts.tokenCount) || previous.tokenCount || 0,
    okCount: previous.okCount || 0,
    failCount: previous.failCount || 0,
    updatedAt: kept.updatedAt,
    dataAt: Number(kept.dataAt) || null,
  };
}

async function fetchBarsForToken(token, previous) {
  const hydrated = hydrateTokenRow(previous || {});
  const prevBars =
    hydrated.candlesByBar && typeof hydrated.candlesByBar === 'object'
      ? hydrated.candlesByBar
      : {};
  const byBar = {};
  const errors = {};
  let okBars = 0;
  let reused = 0;

  for (let index = 0; index < BARS.length; index += 1) {
    const bar = BARS[index];
    try {
      const row = await fetchCandles({
        chainIndex: token.chainIndex,
        tokenContractAddress: token.tokenContractAddress,
        bar,
        limit: limitForBar(bar),
      });
      byBar[bar] = row.candles;
      if (row.candles && row.candles.length) okBars += 1;
    } catch (error) {
      if (isQuotaExhaustedError(error) || isAuthError(error)) throw error;
      const prev =
        Array.isArray(prevBars[bar]) && prevBars[bar].length
          ? prevBars[bar]
          : [];
      byBar[bar] = prev;
      if (prev.length) {
        reused += 1;
        okBars += 1;
        errors[bar] = `reused previous · ${error.message || error}`;
      } else {
        errors[bar] = error.message || String(error);
      }
      if (isRateLimitError(error)) {
        await sleep(1200);
      }
    }
    if (index + 1 < BARS.length) await sleep(BAR_GAP_MS);
  }

  ensureSynthesized3D(byBar);
  if (Array.isArray(byBar['3D']) && byBar['3D'].length) {
    okBars += 1;
  } else if (errors['3D'] == null && !Array.isArray(byBar['1D'])) {
    errors['3D'] = 'no-1D-to-synthesize';
  }

  return { byBar, errors, okBars, reused };
}

function assertRuntimeEnv() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (!token) {
    throw new Error(
      'Missing GITHUB_TOKEN / GH_TOKEN（读写 okx/candles-cache.json 必填）',
    );
  }
  if (
    !process.env.OKX_API_KEY ||
    !process.env.OKX_SECRET_KEY ||
    !process.env.OKX_PASSPHRASE
  ) {
    throw new Error(
      'Missing OKX_API_KEY / OKX_SECRET_KEY / OKX_PASSPHRASE',
    );
  }
}

async function syncCandlesCache() {
  assertRuntimeEnv();
  const favoritesFile = await loadJson(FAVORITES_PATH);
  const tokens = normalizeFavorites(favoritesFile.data);
  console.log(
    `okx-candles favorites=${tokens.length} fetch=${BARS.join(',')} out=${OUTPUT_BARS.join(',')} path=${CANDLES_PATH}`,
  );

  let previous = null;
  let previousTokens = {};
  let candlesSha = null;
  try {
    const file = await loadJson(CANDLES_PATH);
    candlesSha = file.sha;
    previous = file.data;
    if (previous && previous.tokens && typeof previous.tokens === 'object') {
      previousTokens = previous.tokens;
    }
  } catch (error) {
    console.warn(`load previous GitHub candles failed: ${error.message}`);
  }

  let metaMap = new Map();
  try {
    metaMap = await fetchTokenBasicInfo(tokens);
    console.log(`okx-candles basic-info hit=${metaMap.size}`);
  } catch (error) {
    console.warn(`basic-info failed: ${error.message}`);
    if (isAuthError(error) && previous && previous.tokens) {
      console.warn(
        'OKX auth failed (401/50125) on basic-info; keep previous cache, skip this round',
      );
      return await keepPreviousCache(previous, {
        reason: 'auth-failed',
        error,
        message: 'Keep OKX candles (auth failed, basic-info)',
        tokenCount: tokens.length,
      });
    }
    if (isQuotaExhaustedError(error) && previous && previous.tokens) {
      console.warn(
        'OKX quota exhausted on basic-info; keep previous GitHub cache',
      );
      const kept = {
        ...previous,
        quotaExhausted: true,
        quotaAt: Date.now(),
      };
      const written = await saveCandlesCache(
        kept,
        'Keep OKX candles (quota basic-info)',
      );
      return {
        storage: 'github-slim',
        path: written.path,
        bytes: written.bytes,
        skipped: true,
        reason: 'quota-exhausted',
        tokenCount: tokens.length,
        okCount: previous.okCount || 0,
        failCount: previous.failCount || 0,
        updatedAt: previous.updatedAt,
      };
    }
  }

  let priceMap = new Map();
  try {
    priceMap = await fetchTokenPriceInfo(tokens);
    console.log(`okx-candles price-info hit=${priceMap.size}`);
  } catch (error) {
    console.warn(`price-info failed: ${error.message}`);
    if (isAuthError(error) && previous && previous.tokens) {
      console.warn(
        'OKX auth failed (401/50125) on price-info; keep previous cache, skip this round',
      );
      return await keepPreviousCache(previous, {
        reason: 'auth-failed',
        error,
        message: 'Keep OKX candles (auth failed, price-info)',
        tokenCount: tokens.length,
      });
    }
    if (isQuotaExhaustedError(error) && previous && previous.tokens) {
      console.warn(
        'OKX quota exhausted on price-info; keep previous GitHub cache',
      );
      const kept = {
        ...previous,
        quotaExhausted: true,
        quotaAt: Date.now(),
      };
      const written = await saveCandlesCache(
        kept,
        'Keep OKX candles (quota price-info)',
      );
      return {
        storage: 'github-slim',
        path: written.path,
        bytes: written.bytes,
        skipped: true,
        reason: 'quota-exhausted',
        tokenCount: tokens.length,
        okCount: previous.okCount || 0,
        failCount: previous.failCount || 0,
        updatedAt: previous.updatedAt,
      };
    }
  }

  const results = {};
  let okCount = 0;
  let failCount = 0;
  let renamed = 0;
  let quotaExhausted = false;
  let authFailed = false;
  let authError = '';
  const nextFavorites = [];

  for (let index = 0; index < tokens.length; index += 1) {
    if (quotaExhausted || authFailed) break;
    const token = tokens[index];
    const key = `${token.chainIndex}:${token.tokenContractAddress}`;
    const meta = metaMap.get(key);
    let symbol = token.symbol;
    if (
      meta &&
      meta.tokenSymbol &&
      isPlaceholderSymbol(symbol, token.tokenContractAddress)
    ) {
      symbol = String(meta.tokenSymbol).slice(0, 32);
      renamed += 1;
    }

    const favRow = {
      chainIndex: token.chainIndex,
      tokenContractAddress: token.tokenContractAddress,
      symbol:
        symbol ||
        (meta && meta.tokenSymbol) ||
        token.symbol ||
        '',
      addedAt: token.addedAt,
      source: token.source,
    };
    if (token.dextScore != null) favRow.dextScore = token.dextScore;
    if (Number(token.newUntil) > Date.now()) {
      favRow.newUntil = Number(token.newUntil);
    }
    nextFavorites.push(favRow);

    try {
      const { byBar, errors, okBars, reused } = await fetchBarsForToken(
        token,
        previousTokens[key],
      );
      const ok = okBars > 0;
      if (ok) okCount += 1;
      else failCount += 1;
      const prevRow = hydrateTokenRow(
        previousTokens[key] && typeof previousTokens[key] === 'object'
          ? previousTokens[key]
          : {},
      );
      const priceRow = priceMap.get(key);
      const marketCap =
        priceRow && Number.isFinite(priceRow.marketCap)
          ? priceRow.marketCap
          : Number.isFinite(Number(prevRow.marketCap))
            ? Number(prevRow.marketCap)
            : null;
      results[key] = {
        ok,
        chainIndex: token.chainIndex,
        tokenContractAddress: token.tokenContractAddress,
        symbol: nextFavorites[nextFavorites.length - 1].symbol,
        tokenName: (meta && meta.tokenName) || prevRow.tokenName || '',
        tokenLogoUrl:
          (meta && meta.tokenLogoUrl) || prevRow.tokenLogoUrl || '',
        marketCap,
        candlesByBar: byBar,
        errors: Object.keys(errors).length ? errors : undefined,
      };
      if (!ok) {
        console.warn(
          `candle fail ${key}: no bars`,
          JSON.stringify(errors).slice(0, 200),
        );
      } else if (reused) {
        console.warn(`candle reused ${reused} bars for ${key}`);
      }
    } catch (error) {
      if (isQuotaExhaustedError(error)) {
        quotaExhausted = true;
        console.warn(`OKX quota exhausted at ${key}; stop remaining calls`);
        break;
      }
      if (isAuthError(error)) {
        authFailed = true;
        authError = String(error.message || error).slice(0, 240);
        console.warn(
          `OKX auth failed (401/50125) at ${key}; stop remaining calls`,
        );
        const prevRow = hydrateTokenRow(
          previousTokens[key] && typeof previousTokens[key] === 'object'
            ? previousTokens[key]
            : {},
        );
        if (prevRow && prevRow.candlesByBar) {
          // 有旧缓存就继续展示，只标注权限失效，不计入失败数
          results[key] = {
            ...prevRow,
            ok: true,
            errors: { ...(prevRow.errors || {}), auth: authError },
          };
          if (prevRow.ok !== false) okCount += 1;
        }
        break;
      }
      failCount += 1;
      const prevRow = hydrateTokenRow(
        previousTokens[key] && typeof previousTokens[key] === 'object'
          ? previousTokens[key]
          : {},
      );
      const priceRow = priceMap.get(key);
      results[key] = {
        ok: false,
        chainIndex: token.chainIndex,
        tokenContractAddress: token.tokenContractAddress,
        symbol: nextFavorites[nextFavorites.length - 1].symbol,
        tokenName: (meta && meta.tokenName) || prevRow.tokenName || '',
        tokenLogoUrl:
          (meta && meta.tokenLogoUrl) || prevRow.tokenLogoUrl || '',
        marketCap:
          priceRow && Number.isFinite(priceRow.marketCap)
            ? priceRow.marketCap
            : Number.isFinite(Number(prevRow.marketCap))
              ? Number(prevRow.marketCap)
              : null,
        candlesByBar: {},
        error: error.message || String(error),
      };
      console.warn(`candle fail ${key}: ${error.message}`);
    }
    if (index + 1 < tokens.length) await sleep(TOKEN_GAP_MS);
  }

  const pulledCount = Object.keys(results).length;
  if (
    (quotaExhausted || authFailed) &&
    pulledCount === 0 &&
    previous &&
    previous.tokens
  ) {
    return await keepPreviousCache(previous, {
      reason: authFailed ? 'auth-failed' : 'quota-exhausted',
      error: authError,
      message: authFailed
        ? 'Keep OKX candles (auth failed)'
        : 'Keep OKX candles (quota exhausted)',
      tokenCount: tokens.length,
    });
  }

  if (quotaExhausted || authFailed) {
    tokens.forEach((token) => {
      const key = `${token.chainIndex}:${token.tokenContractAddress}`;
      if (results[key] || !previousTokens[key]) return;
      results[key] = hydrateTokenRow(previousTokens[key]);
      if (previousTokens[key].ok) okCount += 1;
    });
  }

  const payload = {
    updatedAt: Date.now(),
    fetchedAt: Date.now(),
    bars: OUTPUT_BARS.slice(),
    barLimits: Object.fromEntries(
      OUTPUT_BARS.map((bar) => [bar, limitForBar(bar)]),
    ),
    tokenCount: tokens.length,
    okCount,
    failCount,
    tokens: results,
    quotaExhausted: quotaExhausted || undefined,
    quotaAt: quotaExhausted ? Date.now() : undefined,
    authFailed: authFailed || undefined,
    authError: authFailed ? authError : undefined,
    authAt: authFailed ? Date.now() : undefined,
  };

  const written = await saveCandlesCache(payload);
  console.log(
    `Updated GitHub ${written.path} · ${(written.bytes / 1024).toFixed(1)}KB · ok=${okCount}`,
  );

  let favoritesUpdated = false;
  if (renamed > 0 && !quotaExhausted) {
    try {
      await saveJson(
        FAVORITES_PATH,
        { updatedAt: Date.now(), items: nextFavorites },
        favoritesFile.sha,
        `Fill OKX token symbols · ${renamed}`,
      );
      favoritesUpdated = true;
    } catch (error) {
      console.warn(`favorites symbol write failed: ${error.message}`);
    }
  }

  return {
    storage: 'github-slim',
    path: written.path,
    bytes: written.bytes,
    bars: written.bars || OUTPUT_BARS,
    tokenCount: tokens.length,
    okCount,
    failCount,
    renamed,
    favoritesUpdated,
    quotaExhausted: Boolean(quotaExhausted),
    authFailed: Boolean(authFailed),
    authError: authFailed ? authError : undefined,
    updatedAt: payload.updatedAt,
    dataAt: latestCandleTime(results),
    droppedBars: written.droppedBars,
    previousSha: candlesSha,
  };
}

exports.handler = async (event, context) => {
  const started = Date.now();
  console.log(
    'okx-candles-timer invoke',
    JSON.stringify({
      keys: event && typeof event === 'object' ? Object.keys(event) : [],
      requestId: context && context.requestId,
      remainingTime:
        context && typeof context.getRemainingTimeInMillis === 'function'
          ? context.getRemainingTimeInMillis()
          : null,
      node: process.version,
      hasGithubToken: Boolean(
        process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
      ),
      hasOkxKey: Boolean(process.env.OKX_API_KEY),
    }),
  );
  // 快速探活：测试事件里带 {"ping":true} 只验证包能否加载。
  if (event && event.ping) {
    return {
      ok: true,
      ping: true,
      path: CANDLES_PATH,
      bars: OUTPUT_BARS,
      node: process.version,
    };
  }
  try {
    const result = await syncCandlesCache();
    console.log(
      'okx-candles-timer done',
      JSON.stringify({ ...result, elapsedMs: Date.now() - started }),
    );
    return result;
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    const stack = error && error.stack ? String(error.stack).slice(0, 1500) : '';
    console.error('okx-candles-timer failed', message);
    if (stack) console.error(stack);
    // 返回 JSON 而不是裸 throw，避免控制台只显示「--」看不到原因。
    return {
      ok: false,
      error: message,
      errorType: (error && error.name) || 'Error',
      path: CANDLES_PATH,
      elapsedMs: Date.now() - started,
      hint:
        '请确认：1) 整包上传含 index.js/github.js/okx-client.js；2) GITHUB_TOKEN 有 repo 写权限；3) 超时≥180s、内存≥512MB',
    };
  }
};

exports.syncCandlesCache = syncCandlesCache;

// 仅用于本地自测（体积裁剪 / 行情时间），云函数不会用到。
exports.__test__ = {
  buildSlimPayload,
  shrinkSlimPayload,
  latestCandleTime,
  ensureSynthesized3D,
};
