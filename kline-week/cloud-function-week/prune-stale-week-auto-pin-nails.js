'use strict';

/**
 * 自然周自动盯过期清退：
 * 本周 4h 窗中，若 auto-week pinnedAt 落在最旧前 1/3，
 * 则从 week-nails 移除，并清掉对应 week-auto-pins。
 *
 * 置顶保护：
 * - pinnedSource==='auto'：过期可整条退出
 * - 无标记 / 非 auto：手置顶，跳过
 */

const { loadJson, saveJson } = require('./github');
const { fetchSpotKlines } = require('./binance-spot');
const {
  normalizePinList,
  startOfBeijingWeekMs,
} = require('./auto-pin');

const NAILS_PATH = process.env.WEEK_NAILS_PATH || 'kline-week/week-nails.json';
const PINS_PATH = process.env.WEEK_PINS_PATH || 'kline-week/week-auto-pins.json';
const INTERVAL = process.env.WEEK_STALE_NAIL_INTERVAL || '4h';
const CONCURRENCY = Math.max(
  1,
  Number(process.env.WEEK_STALE_NAIL_CONCURRENCY || 4),
);
const CHECK_MAX = Math.max(
  0,
  Number(
    process.env.WEEK_STALE_NAIL_CHECK_MAX === undefined ||
      process.env.WEEK_STALE_NAIL_CHECK_MAX === ''
      ? 12
      : process.env.WEEK_STALE_NAIL_CHECK_MAX,
  ),
);
const AUTO_SOURCES = new Set(['auto-week']);

function enabled() {
  return (
    String(
      process.env.WEEK_STALE_AUTO_PIN_NAILS === undefined
        ? '1'
        : process.env.WEEK_STALE_AUTO_PIN_NAILS,
    ) !== '0'
  );
}

function findCandleIndexAt(candles, timestamp) {
  const at = Number(timestamp);
  if (!Array.isArray(candles) || !candles.length) return -1;
  if (!Number.isFinite(at) || at <= 0) return -1;
  if (at < candles[0].time) return 0;
  if (at >= candles[candles.length - 1].time) return candles.length - 1;
  for (let i = 0; i < candles.length; i += 1) {
    const start = candles[i].time;
    const end =
      i + 1 < candles.length
        ? candles[i + 1].time
        : Number.POSITIVE_INFINITY;
    if (at >= start && at < end) return i;
  }
  return -1;
}

function isAutoPinSource(source) {
  return AUTO_SOURCES.has(String(source || '').trim());
}

function isUserPinnedNail(nail) {
  return !!(nail && (nail.pinned === true || Number(nail.pinnedAt) > 0));
}

function isAutoPinnedSource(nail) {
  return String((nail && nail.pinnedSource) || '').trim() === 'auto';
}

function shouldSkipPinnedNail(nail) {
  if (!isUserPinnedNail(nail)) return false;
  return !isAutoPinnedSource(nail);
}

function isPinInOldestThird(candles, pinnedAt) {
  if (!Array.isArray(candles) || !candles.length) return false;
  const pinnedAtMs = Number(pinnedAt) || 0;
  if (!(pinnedAtMs > 0)) return false;
  const pinIdx = findCandleIndexAt(candles, pinnedAtMs);
  if (pinIdx < 0) return false;
  const cutoff = Math.floor(candles.length / 3);
  return pinIdx < cutoff;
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

/** 本周 4h 窗根数（周一至今，上限 42）。 */
function weekWindowLimit(now) {
  const weekStart = startOfBeijingWeekMs(now);
  const barMs = 4 * 60 * 60 * 1000;
  const bars = Math.ceil((Number(now) - weekStart) / barMs) + 1;
  return Math.max(6, Math.min(42, bars));
}

async function pruneStaleWeekAutoPinNails(options) {
  const opts = options || {};
  const now = Number(opts.now) || Date.now();
  const nailsPath = String(opts.nailsPath || NAILS_PATH).trim() || NAILS_PATH;
  const pinsPath = String(opts.pinsPath || PINS_PATH).trim() || PINS_PATH;
  const weekStart = startOfBeijingWeekMs(now);
  const limit = weekWindowLimit(now);
  const result = {
    skipped: false,
    reason: null,
    checked: 0,
    removed: [],
    errors: [],
    pins: null,
    weekStartMs: weekStart,
    limit,
  };

  if (!enabled()) {
    result.skipped = true;
    result.reason = 'disabled';
    return result;
  }

  let pins = normalizePinList(
    Array.isArray(opts.pins)
      ? opts.pins
      : (opts.pinsFile &&
          opts.pinsFile.data &&
          (opts.pinsFile.data.pins || opts.pinsFile.data)) ||
          [],
  );
  let pinsFile = opts.pinsFile || null;
  if (!Array.isArray(opts.pins) && !pinsFile) {
    pinsFile = await loadJson(pinsPath);
    pins = normalizePinList(
      (pinsFile.data && pinsFile.data.pins) ||
        (Array.isArray(pinsFile.data) ? pinsFile.data : []),
    );
  }

  const autoPinBySymbol = new Map();
  pins.forEach((row) => {
    if (!row || !isAutoPinSource(row.source)) return;
    const key = String(row.symbol || '')
      .trim()
      .toUpperCase();
    if (!key) return;
    autoPinBySymbol.set(key, row);
  });
  if (!autoPinBySymbol.size) {
    result.skipped = true;
    result.reason = 'no-auto-pins';
    result.pins = pins;
    return result;
  }

  const nailsFile = await loadJson(nailsPath);
  const nails = Array.isArray(nailsFile.data && nailsFile.data.nails)
    ? nailsFile.data.nails
    : [];
  if (!nails.length) {
    result.skipped = true;
    result.reason = 'no-nails';
    result.pins = pins;
    return result;
  }

  const candidates = [];
  nails.forEach((nail) => {
    if (!nail) return;
    if (shouldSkipPinnedNail(nail)) return;
    const key = String(nail.symbol || '')
      .trim()
      .toUpperCase();
    if (!key || !autoPinBySymbol.has(key)) return;
    candidates.push({ nail, pin: autoPinBySymbol.get(key), symbol: key });
  });
  if (!candidates.length) {
    result.skipped = true;
    result.reason = 'no-candidates';
    result.pins = pins;
    return result;
  }

  candidates.sort(
    (a, b) => (Number(a.pin.pinnedAt) || 0) - (Number(b.pin.pinnedAt) || 0),
  );
  const toCheck =
    CHECK_MAX > 0 && candidates.length > CHECK_MAX
      ? candidates.slice(0, CHECK_MAX)
      : candidates;
  result.checked = toCheck.length;
  result.candidate = candidates.length;

  const evaluated = await mapPool(toCheck, CONCURRENCY, async (row) => {
    try {
      const candles = await fetchSpotKlines(row.symbol, INTERVAL, limit, {
        startTime: weekStart,
      });
      const inWeek = (candles || []).filter(
        (c) => Number(c.time) >= weekStart - 60 * 1000,
      );
      if (!isPinInOldestThird(inWeek.length ? inWeek : candles, row.pin.pinnedAt)) {
        return null;
      }
      return row.symbol;
    } catch (error) {
      result.errors.push(
        `${row.symbol}:${error && error.message ? error.message : error}`,
      );
      return null;
    }
  });

  const stale = new Set(evaluated.filter(Boolean));
  if (!stale.size) {
    result.reason = 'none-stale';
    result.pins = pins;
    return result;
  }

  const nextNails = nails.filter((nail) => {
    const key = String((nail && nail.symbol) || '')
      .trim()
      .toUpperCase();
    return !stale.has(key);
  });
  const nextPins = pins.filter((row) => {
    const key = String((row && row.symbol) || '')
      .trim()
      .toUpperCase();
    if (!stale.has(key)) return true;
    return !isAutoPinSource(row && row.source);
  });

  const dismissed = new Set(
    (Array.isArray(nailsFile.data && nailsFile.data.dismissedNails)
      ? nailsFile.data.dismissedNails
      : []
    )
      .map((symbol) => String(symbol || '').trim().toUpperCase())
      .filter(Boolean),
  );
  const alwaysWatch = Array.isArray(nailsFile.data && nailsFile.data.alwaysWatch)
    ? nailsFile.data.alwaysWatch
    : [];

  await saveJson(
    nailsPath,
    {
      nails: nextNails.map((item, order) => ({ ...item, order })),
      alwaysWatch,
      alwaysWatchAt: Number(nailsFile.data && nailsFile.data.alwaysWatchAt) || 0,
      dismissedNails: [...dismissed],
      updatedAt: Date.now(),
      nailsUpdatedAt: now,
      market: 'spot-week',
    },
    nailsFile.sha,
    `Week prune stale auto-pin nails -${stale.size}`,
  );

  if (!pinsFile || !pinsFile.sha) {
    pinsFile = await loadJson(pinsPath);
  }
  await saveJson(
    pinsPath,
    {
      pins: normalizePinList(nextPins),
      pinsUpdatedAt: Date.now(),
      market: 'spot-week',
      updatedAt: Date.now(),
    },
    pinsFile && pinsFile.sha,
    `Week prune stale auto-pin pins -${stale.size}`,
  );

  result.removed = [...stale];
  result.pins = nextPins;
  return result;
}

module.exports = {
  pruneStaleWeekAutoPinNails,
  isPinInOldestThird,
  isAutoPinnedSource,
  shouldSkipPinnedNail,
  findCandleIndexAt,
  weekWindowLimit,
};
