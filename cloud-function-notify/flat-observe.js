'use strict';

/**
 * 平简观察区：
 * - 一键平简后 sessionAt>0 才开始
 * - 每轮（约 5m）扫置顶分栏钉子：便签涨幅 ≥4.5% 进池（粘性）
 * - 每 15m 给池内币记一个简幅点（连曲线）
 */

const { loadJson, saveJson, fetchBinancePrices } = require('./github-wecom');

const FLAT_OBSERVE_PATH =
  process.env.FLAT_OBSERVE_PATH || 'watch-flat-observe.json';
const NAILS_PATH = process.env.NAILS_PATH || 'watch-nails.json';
const ENTER_GAIN = Number(process.env.FLAT_OBSERVE_ENTER_GAIN || 0.045);
const SAMPLE_MS = Math.max(
  60 * 1000,
  Number(process.env.FLAT_OBSERVE_SAMPLE_MS || 15 * 60 * 1000),
);
const SAMPLES_MAX = Math.max(
  24,
  Number(process.env.FLAT_OBSERVE_SAMPLES_MAX || 96),
);
const ENABLED = !/^(0|false|off|no)$/i.test(
  String(process.env.FLAT_OBSERVE_ENABLED || '1'),
);

function emptyState() {
  return {
    sessionAt: 0,
    lastSampleAt: 0,
    updatedAt: 0,
    entries: {},
  };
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

function parseNotePrice(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  const text = String(raw)
    .trim()
    .replace(/,/g, '');
  const m = text.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeSample(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const at = Number(raw.at) || 0;
  const gain = Number(raw.gain);
  const price = Number(raw.price);
  if (!(at > 0) || !Number.isFinite(gain)) return null;
  return {
    at,
    gain,
    price: Number.isFinite(price) && price > 0 ? price : null,
  };
}

function normalizeEntry(raw, symbolHint) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = normalizeSymbol(raw.symbol || symbolHint);
  if (!symbol) return null;
  const enteredAt = Number(raw.enteredAt) || 0;
  if (!(enteredAt > 0)) return null;
  const samples = (Array.isArray(raw.samples) ? raw.samples : [])
    .map(normalizeSample)
    .filter(Boolean)
    .sort((a, b) => a.at - b.at)
    .slice(-SAMPLES_MAX);
  const note = parseNotePrice(raw.note);
  return {
    symbol,
    enteredAt,
    enterGain: Number.isFinite(Number(raw.enterGain))
      ? Number(raw.enterGain)
      : null,
    note: note,
    noteAt: Number(raw.noteAt) || 0,
    samples,
  };
}

function normalizeState(raw) {
  const empty = emptyState();
  if (!raw || typeof raw !== 'object') return empty;
  const entries = {};
  const src =
    raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)
      ? raw.entries
      : {};
  Object.keys(src).forEach((key) => {
    const row = normalizeEntry(src[key], key);
    if (row) entries[row.symbol] = row;
  });
  return {
    sessionAt: Number(raw.sessionAt) || 0,
    lastSampleAt: Number(raw.lastSampleAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
    entries,
  };
}

function noteGain(spot, note) {
  const s = Number(spot);
  const n = Number(note);
  if (!(s > 0) || !(n > 0)) return null;
  return s / n - 1;
}

/**
 * @param {{ now?: number }} [options]
 */
async function runFlatObserve(options) {
  const opts = options || {};
  const now = Number(opts.now) || Date.now();
  const result = {
    skipped: false,
    reason: 'ok',
    entered: 0,
    sampled: 0,
    entryCount: 0,
    sessionAt: 0,
  };
  if (!ENABLED) {
    result.skipped = true;
    result.reason = 'disabled';
    return result;
  }

  let file;
  try {
    file = await loadJson(FLAT_OBSERVE_PATH);
  } catch (error) {
    result.skipped = true;
    result.reason = `load:${error && error.message ? error.message : error}`;
    return result;
  }
  const state = normalizeState(file && file.data);
  result.sessionAt = state.sessionAt;
  result.entryCount = Object.keys(state.entries).length;
  if (!(state.sessionAt > 0)) {
    result.skipped = true;
    result.reason = 'no-session';
    return result;
  }

  let nailsFile;
  try {
    nailsFile = await loadJson(NAILS_PATH);
  } catch (error) {
    result.skipped = true;
    result.reason = `nails:${error && error.message ? error.message : error}`;
    return result;
  }
  const nails = Array.isArray(nailsFile.data && nailsFile.data.nails)
    ? nailsFile.data.nails
    : [];
  const nailBySymbol = new Map();
  nails.forEach((item) => {
    const key = normalizeSymbol(item && item.symbol);
    if (!key) return;
    nailBySymbol.set(key, item);
  });
  if (!nailBySymbol.size) {
    result.skipped = true;
    result.reason = 'no-nails';
    return result;
  }

  const symbols = [...nailBySymbol.keys()];
  let prices = {};
  try {
    prices = await fetchBinancePrices(symbols);
  } catch (error) {
    result.skipped = true;
    result.reason = `price:${error && error.message ? error.message : error}`;
    return result;
  }

  const sessionAt = state.sessionAt;
  const entries = { ...state.entries };
  let dirty = false;

  // 每轮进池：置顶分栏钉子；须为本轮平简后的便签（noteAt≥sessionAt），涨幅 ≥ ENTER_GAIN
  for (const symbol of symbols) {
    if (entries[symbol]) continue;
    const nail = nailBySymbol.get(symbol);
    const noteAt = Number(nail && nail.noteAt) || 0;
    // 「从这个时间算起」：只用本轮平简之后写入/刷新过的便签做水位
    if (!(noteAt >= sessionAt)) continue;
    const note = parseNotePrice(nail && nail.note);
    if (!(note > 0)) continue;
    const spot = Number(prices[symbol]);
    const gain = noteGain(spot, note);
    if (!(gain != null && gain >= ENTER_GAIN)) continue;
    entries[symbol] = {
      symbol,
      enteredAt: now,
      enterGain: gain,
      note,
      noteAt,
      samples: [
        {
          at: now,
          gain,
          price: spot > 0 ? spot : null,
        },
      ],
    };
    result.entered += 1;
    dirty = true;
  }

  // 每 15m 记点：池内全部币记当时简幅（时钟从 session / lastSample 起算）
  const sampleAnchor =
    state.lastSampleAt > 0 ? state.lastSampleAt : sessionAt;
  const dueSample = now - sampleAnchor >= SAMPLE_MS;
  let lastSampleAt = state.lastSampleAt > 0 ? state.lastSampleAt : 0;
  if (dueSample && Object.keys(entries).length) {
    Object.keys(entries).forEach((symbol) => {
      const row = entries[symbol];
      if (!row) return;
      const nail = nailBySymbol.get(symbol);
      const note =
        parseNotePrice(nail && nail.note) ||
        (row.note > 0 ? row.note : null);
      const spot = Number(prices[symbol]);
      const gain = noteGain(spot, note);
      if (gain == null) return;
      const samples = Array.isArray(row.samples) ? row.samples.slice() : [];
      const last = samples[samples.length - 1];
      // 刚进池同轮已有首点：跳过重复同刻
      if (last && Math.abs((Number(last.at) || 0) - now) < 30 * 1000) {
        return;
      }
      samples.push({
        at: now,
        gain,
        price: spot > 0 ? spot : null,
      });
      entries[symbol] = {
        ...row,
        note: note > 0 ? note : row.note,
        noteAt: Number(nail && nail.noteAt) || row.noteAt || 0,
        samples: samples.slice(-SAMPLES_MAX),
      };
      result.sampled += 1;
      dirty = true;
    });
    lastSampleAt = now;
    dirty = true;
  }

  result.entryCount = Object.keys(entries).length;
  if (!dirty) {
    result.skipped = true;
    result.reason = 'no-change';
    return result;
  }

  const next = {
    sessionAt,
    lastSampleAt,
    updatedAt: Date.now(),
    entries,
  };
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const latest =
        attempt === 0 ? file : await loadJson(FLAT_OBSERVE_PATH);
      const latestState = normalizeState(latest && latest.data);
      // 页面若已开启更新一轮 session，丢弃本轮基于旧 session 的写入
      if (
        latestState.sessionAt > 0 &&
        latestState.sessionAt !== sessionAt
      ) {
        result.skipped = true;
        result.reason = 'session-changed';
        result.sessionAt = latestState.sessionAt;
        result.entryCount = Object.keys(latestState.entries || {}).length;
        return result;
      }
      await saveJson(
        FLAT_OBSERVE_PATH,
        next,
        latest.sha,
        `Flat observe +${result.entered} ~${result.sampled}`,
      );
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      const message = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(message) || attempt >= 2) break;
    }
  }
  if (lastError) {
    result.skipped = true;
    result.reason = `save:${lastError && lastError.message ? lastError.message : lastError}`;
    return result;
  }
  return result;
}

module.exports = {
  FLAT_OBSERVE_PATH,
  ENTER_GAIN,
  SAMPLE_MS,
  emptyState,
  normalizeState,
  runFlatObserve,
};
