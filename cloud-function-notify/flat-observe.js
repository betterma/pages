'use strict';

/**
 * 平简观察区：
 * - 一键平简后 sessionAt>0 才开始
 * - 每轮（约 5m）扫置顶分栏钉子：便签涨幅 ≥4.5% 进池（粘性）
 * - 每 15m 给池内币记一个签幅点（连曲线）
 * - 每轮按弱规则给池内币打 potential/trap/thin/neutral，写入 insights（页关也更新）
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

function emptyInsights() {
  return {
    scoredAt: 0,
    potentialN: 0,
    trapN: 0,
    bySymbol: {},
  };
}

function emptyState() {
  return {
    sessionAt: 0,
    lastSampleAt: 0,
    updatedAt: 0,
    entries: {},
    insights: emptyInsights(),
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
    insights: normalizeInsights(raw.insights),
  };
}

function normalizeInsightRow(raw, symbolHint) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = normalizeSymbol(raw.symbol || symbolHint);
  if (!symbol) return null;
  const tag = String(raw.tag || '');
  if (!['potential', 'trap', 'thin', 'neutral'].includes(tag)) return null;
  const reasons = Array.isArray(raw.reasons)
    ? raw.reasons.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
    : [];
  return {
    symbol,
    tag,
    reasons,
    enterGain: Number.isFinite(Number(raw.enterGain)) ? Number(raw.enterGain) : null,
    lastGain: Number.isFinite(Number(raw.lastGain)) ? Number(raw.lastGain) : null,
    maxGain: Number.isFinite(Number(raw.maxGain)) ? Number(raw.maxGain) : null,
    earlyHH: Number.isFinite(Number(raw.earlyHH)) ? Number(raw.earlyHH) : null,
    earlyPull: Number.isFinite(Number(raw.earlyPull)) ? Number(raw.earlyPull) : null,
    retain: Number.isFinite(Number(raw.retain)) ? Number(raw.retain) : null,
    dumpRepaired: raw.dumpRepaired === true,
    delayedLift: raw.delayedLift === true,
    lateLift: raw.lateLift === true,
  };
}

function normalizeInsights(raw) {
  const empty = emptyInsights();
  if (!raw || typeof raw !== 'object') return empty;
  const bySymbol = {};
  const src =
    raw.bySymbol && typeof raw.bySymbol === 'object' && !Array.isArray(raw.bySymbol)
      ? raw.bySymbol
      : {};
  Object.keys(src).forEach((key) => {
    const row = normalizeInsightRow(src[key], key);
    if (row) bySymbol[row.symbol] = row;
  });
  let potentialN = 0;
  let trapN = 0;
  Object.keys(bySymbol).forEach((key) => {
    if (bySymbol[key].tag === 'potential') potentialN += 1;
    else if (bySymbol[key].tag === 'trap') trapN += 1;
  });
  return {
    scoredAt: Number(raw.scoredAt) || 0,
    potentialN,
    trapN,
    bySymbol,
  };
}

function noteGain(spot, note) {
  const s = Number(spot);
  const n = Number(note);
  if (!(s > 0) || !(n > 0)) return null;
  return s / n - 1;
}

/** 进池超过此时长后，初段/延迟抬升失效，除非近窗仍在抬。 */
const INSIGHT_STALE_MS = 6 * 60 * 60 * 1000;
/** 晚段抬头：至少趴过此时长（或采样已过延迟窗）才认。 */
const INSIGHT_LATE_MS = 3.5 * 60 * 60 * 1000;
/** 现签幅至少维持在进池门槛附近，才允许标潜力。 */
const INSIGHT_LIVE_FLOOR = ENTER_GAIN;

/** 与页面弱规则对齐：急撤可修复 + 延迟抬升 + 现况/时效收紧。 */
function scoreEntryInsight(entry, liveGain, nowMs) {
  if (!entry || !entry.symbol) return null;
  const now = Number(nowMs) || Date.now();
  const samples = (Array.isArray(entry.samples) ? entry.samples : [])
    .map(normalizeSample)
    .filter(Boolean)
    .sort((a, b) => a.at - b.at);
  const gains = samples
    .map((s) => Number(s.gain))
    .filter((g) => Number.isFinite(g));
  if (Number.isFinite(liveGain)) {
    const last = gains[gains.length - 1];
    if (!(Number.isFinite(last) && Math.abs(liveGain - last) < 0.0005)) {
      gains.push(liveGain);
    }
  }
  const enterRaw = Number(entry.enterGain);
  const enter = Number.isFinite(enterRaw) ? enterRaw : gains[0];
  if (gains.length < 3) {
    return {
      symbol: entry.symbol,
      tag: 'thin',
      reasons: ['采样不足（需≥3个15m点）'],
      enterGain: Number.isFinite(enter) ? enter : null,
      lastGain: gains.length ? gains[gains.length - 1] : null,
      maxGain: gains.length ? Math.max(...gains) : null,
      earlyHH: null,
      earlyPull: null,
      retain: null,
      dumpRepaired: false,
      delayedLift: false,
      lateLift: false,
    };
  }
  const earlyN = Math.min(4, gains.length);
  const early = gains.slice(0, earlyN);
  let earlyHH = 0;
  let prev = -Infinity;
  for (let i = 0; i < early.length; i += 1) {
    if (early[i] > prev) {
      earlyHH += 1;
      prev = early[i];
    } else break;
  }
  const earlyMax = Math.max(...early);
  const earlyMin = Math.min(...early);
  const earlyEnd = early[early.length - 1];
  const earlyPull =
    earlyMax > 0 ? Math.max(0, (earlyMax - earlyEnd) / earlyMax) : 0;
  const maxGain = Math.max(...gains);
  const lastGain = gains[gains.length - 1];
  const retain = maxGain > 0 ? lastGain / maxGain : 0;
  const delayEnd = Math.min(12, gains.length);
  const delaySlice =
    gains.length > earlyN ? gains.slice(earlyN, delayEnd) : [];
  const delayMax = delaySlice.length ? Math.max(...delaySlice) : -Infinity;
  const delayLast = delaySlice.length
    ? delaySlice[delaySlice.length - 1]
    : null;
  let delayHH = 0;
  if (delaySlice.length) {
    let p = earlyEnd;
    for (let i = 0; i < delaySlice.length; i += 1) {
      if (delaySlice[i] > p) {
        delayHH += 1;
        p = delaySlice[i];
      } else if (delaySlice[i] < p * 0.98) {
        break;
      }
    }
  }
  const sharpDump = earlyPull >= 0.5 && earlyMax >= 0.1;
  let dumpRepaired = false;
  let dumpRepairing = false;
  if (sharpDump && Number.isFinite(enter)) {
    if (lastGain >= enter * 0.98 || lastGain >= earlyMax * 0.9) {
      dumpRepaired = true;
    } else if (
      lastGain > earlyEnd &&
      lastGain >= Math.max(enter * 0.55, earlyMin)
    ) {
      dumpRepairing = true;
    }
  }
  const earlyWeak =
    earlyHH <= 1 ||
    (earlyEnd < early[0] && earlyEnd <= earlyMax * 0.85);
  const delayedLift =
    delaySlice.length >= 2 &&
    Number.isFinite(enter) &&
    enter < 0.15 &&
    earlyWeak &&
    delayMax > earlyMax &&
    Number.isFinite(delayLast) &&
    delayLast >= enter &&
    (delayHH >= 2 || delayMax >= enter * 1.05);

  const enteredAt = Number(entry.enteredAt) || 0;
  const ageMs = enteredAt > 0 ? Math.max(0, now - enteredAt) : 0;
  const stale = ageMs >= INSIGHT_STALE_MS;
  const recent = gains.slice(-Math.min(4, gains.length));
  let recentHH = 0;
  let recentPrev = -Infinity;
  for (let i = 0; i < recent.length; i += 1) {
    if (recent[i] > recentPrev) {
      recentHH += 1;
      recentPrev = recent[i];
    } else break;
  }
  const recentLift =
    recentHH >= 3 ||
    (recent.length >= 2 &&
      recent[recent.length - 1] >
        Math.max(...recent.slice(0, -1)) + 0.005);
  const liveFloor = Math.max(
    INSIGHT_LIVE_FLOOR,
    Number.isFinite(enter) ? enter * 0.95 : INSIGHT_LIVE_FLOOR,
  );
  const liveOk = Number.isFinite(lastGain) && lastGain >= liveFloor;
  // 过期但仍守在成本线上方：视为持有中，不按信号失效处理
  const staleHolding = stale && !recentLift && liveOk;
  const earlySignalOk = !stale || recentLift || staleHolding;
  // 硬回吐需同时满足：峰值够高、保留率低、未修复、且现价跌回成本线下方
  const hardDump =
    maxGain >= 0.15 && retain < 0.35 && !dumpRepaired && !liveOk;
  // INIT 类：趴过延迟窗后，近窗抬头并站回进池、越过初段高点
  const lateEnough = ageMs >= INSIGHT_LATE_MS || gains.length > delayEnd;
  const midEnd = Math.max(earlyN, gains.length - recent.length);
  const midGains =
    midEnd > earlyN ? gains.slice(earlyN, midEnd) : [];
  const midMin = midGains.length ? Math.min(...midGains) : null;
  const hadMidDip =
    earlyWeak &&
    ((Number.isFinite(midMin) &&
      Number.isFinite(enter) &&
      midMin < enter * 0.85) ||
      (Number.isFinite(earlyEnd) &&
        Number.isFinite(enter) &&
        earlyEnd < enter * 0.85));
  const lateLift =
    lateEnough &&
    hadMidDip &&
    recentLift &&
    Number.isFinite(enter) &&
    enter < 0.15 &&
    Number.isFinite(lastGain) &&
    lastGain >= enter &&
    lastGain > earlyMax;

  const reasons = [];
  let trapScore = 0;
  let potScore = 0;
  if (Number.isFinite(enter) && enter >= 0.2) {
    trapScore += 3;
    reasons.push(`进池偏高 ${(enter * 100).toFixed(1)}%`);
  } else if (Number.isFinite(enter) && enter >= 0.15) {
    trapScore += 1;
    reasons.push(`进池偏冲 ${(enter * 100).toFixed(1)}%`);
  }
  if (sharpDump) {
    if (dumpRepaired) {
      if (earlySignalOk) {
        potScore += 2;
        reasons.push('急撤已修复');
      }
    } else if (dumpRepairing) {
      trapScore += 1;
      reasons.push(`急撤修复中 ${(earlyPull * 100).toFixed(0)}%`);
    } else {
      trapScore += 2;
      reasons.push(`初段急撤 ${(earlyPull * 100).toFixed(0)}%`);
    }
  }
  if (hardDump) {
    // 回吐优先：禁止再标潜力
    trapScore = Math.max(trapScore, 3);
    potScore = 0;
    reasons.push(`峰值回吐狠 retain=${retain.toFixed(2)}`);
  }
  if (earlySignalOk && !hardDump) {
    if (
      earlyHH >= 3 &&
      earlyPull <= 0.15 &&
      !(Number.isFinite(enter) && enter >= 0.15)
    ) {
      potScore += 3;
      reasons.push(`前${earlyN}点连高×${earlyHH}`);
    } else if (
      earlyHH >= 2 &&
      earlyPull <= 0.12 &&
      Number.isFinite(enter) &&
      enter < 0.12 &&
      lastGain >= enter
    ) {
      potScore += 2;
      reasons.push(`缓抬连高×${earlyHH}`);
    }
    if (delayedLift) {
      potScore += 2;
      reasons.push(
        `延迟抬升(${earlyN + 1}-${delayEnd}点)高=${(delayMax * 100).toFixed(1)}%`,
      );
    }
  } else if (stale && !recentLift && !liveOk && !hardDump) {
    reasons.push('进池过久且近窗未抬');
  }
  // 晚段抬头不依赖 earlySignalOk：本身要求 recentLift
  if (lateLift && !hardDump) {
    potScore += 2;
    reasons.push(`晚段抬头 现=${(lastGain * 100).toFixed(1)}%`);
  }
  if (
    potScore >= 2 &&
    !hardDump &&
    (earlyPull <= 0.1 || dumpRepaired || delayedLift || lateLift)
  ) {
    potScore += 1;
  }
  let tag = 'neutral';
  if (hardDump || (trapScore >= 3 && trapScore >= potScore)) tag = 'trap';
  else if (potScore >= 2 && potScore > trapScore) tag = 'potential';
  else if (trapScore >= 2 && potScore <= 1) tag = 'trap';
  else if (!reasons.length) reasons.push('信号不强');

  if (tag === 'potential' && !liveOk) {
    tag = 'neutral';
    reasons.unshift(
      `现签幅弱 ${(lastGain * 100).toFixed(1)}%(<${(liveFloor * 100).toFixed(1)}%)`,
    );
  }
  if (tag === 'potential' && stale && !recentLift && !liveOk) {
    tag = 'neutral';
    reasons.unshift('进池过久且近窗未抬，现价跌回成本线下方');
  }

  return {
    symbol: entry.symbol,
    tag,
    reasons: reasons.slice(0, 3),
    enterGain: Number.isFinite(enter) ? enter : null,
    lastGain,
    maxGain,
    earlyHH,
    earlyPull,
    retain,
    dumpRepaired,
    delayedLift,
    lateLift,
  };
}

function buildInsights(entries, prices, nailBySymbol) {
  const bySymbol = {};
  let potentialN = 0;
  let trapN = 0;
  Object.keys(entries || {}).forEach((symbol) => {
    const row = entries[symbol];
    if (!row) return;
    const nail = nailBySymbol && nailBySymbol.get(symbol);
    const note =
      parseNotePrice(nail && nail.note) ||
      (row.note > 0 ? row.note : null);
    const spot = Number(prices && prices[symbol]);
    const liveGain = noteGain(spot, note);
    const scored = scoreEntryInsight(row, liveGain, Date.now());
    if (!scored) return;
    bySymbol[symbol] = scored;
    if (scored.tag === 'potential') potentialN += 1;
    else if (scored.tag === 'trap') trapN += 1;
  });
  return {
    scoredAt: Date.now(),
    potentialN,
    trapN,
    bySymbol,
  };
}

function insightsSignature(pack) {
  const rows = [];
  const by = (pack && pack.bySymbol) || {};
  Object.keys(by)
    .sort()
    .forEach((key) => {
      const row = by[key];
      rows.push(
        `${key}:${row.tag}:${(row.reasons || []).join('|')}:${
          Number.isFinite(row.lastGain) ? row.lastGain.toFixed(4) : ''
        }`,
      );
    });
  return rows.join(';');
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

  // 每 15m 记点：池内全部币记当时签幅（时钟从 session / lastSample 起算）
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

  // 弱规则识别：每轮用现价末点打分（页关也写 JSON）
  const insights = buildInsights(entries, prices, nailBySymbol);
  result.potentialN = insights.potentialN;
  result.trapN = insights.trapN;
  const insightsChanged =
    insightsSignature(insights) !== insightsSignature(state.insights);
  if (insightsChanged) dirty = true;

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
    insights,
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
        `Flat observe +${result.entered} ~${result.sampled} pot=${insights.potentialN}`,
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
  normalizeInsights,
  scoreEntryInsight,
  buildInsights,
  runFlatObserve,
};
