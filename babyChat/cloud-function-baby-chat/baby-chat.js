'use strict';

/**
 * 每晚按生日推送年龄到企业微信，并写入 summaries。
 * 网页只展示年龄与推送状态，不再录入日记。
 */
const { getUserData, diagSources } = require('./runtime-env');
const { loadJson, saveJson, sendWecomMarkdown } = require('./github');

const DATA_PATH =
  process.env.BABY_CHAT_DATA_PATH || 'babyChat/baby-chat-data.json';

function emptyData() {
  return {
    config: {
      name: '葫芦宝',
      birthDate: '2026-06-26',
    },
    queue: [],
    entries: [],
    summaries: {},
    state: {
      lastRunAt: null,
      lastSummaryDate: null,
    },
    updatedAt: null,
  };
}

function shanghaiParts(nowMs) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(nowMs));
  const map = {};
  parts.forEach((p) => {
    if (p.type !== 'literal') map[p.type] = p.value;
  });
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
  };
}

function parseBirthDate(value) {
  const m = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || !mo || !d) return null;
  return { y, mo, d };
}

function ageDaysOn(birthDate, onDate) {
  const birth = parseBirthDate(birthDate);
  const on = parseBirthDate(onDate);
  if (!birth || !on) return null;
  const a = Date.UTC(birth.y, birth.mo - 1, birth.d);
  const b = Date.UTC(on.y, on.mo - 1, on.d);
  const days = Math.floor((b - a) / 86400000);
  return Number.isFinite(days) ? days : null;
}

function ageLabel(days) {
  if (days == null) return '月龄未知';
  if (days < 0) return '未出生';
  if (days === 0) return '出生当天';
  const months = Math.floor(days / 30);
  const rem = days % 30;
  if (months <= 0) return `${days}天`;
  if (rem === 0) return `${months}月整`;
  return `${months}月${rem}天`;
}

function normalizeData(raw) {
  const base = emptyData();
  if (!raw || typeof raw !== 'object') return base;
  const cfg = raw.config && typeof raw.config === 'object' ? raw.config : {};
  base.config = {
    name: cfg.name ? String(cfg.name) : base.config.name,
    birthDate: cfg.birthDate
      ? String(cfg.birthDate)
      : base.config.birthDate,
  };
  base.queue = Array.isArray(raw.queue) ? raw.queue : [];
  base.entries = Array.isArray(raw.entries) ? raw.entries : [];
  base.summaries =
    raw.summaries && typeof raw.summaries === 'object' ? raw.summaries : {};
  const st = raw.state && typeof raw.state === 'object' ? raw.state : {};
  base.state = {
    lastRunAt: st.lastRunAt || null,
    lastSummaryDate: st.lastSummaryDate || null,
  };
  base.updatedAt = raw.updatedAt || null;
  return base;
}

function trimStore(data) {
  const maxEntries = Number(process.env.BABY_ENTRY_KEEP || 400);
  if (data.entries.length > maxEntries) {
    data.entries = data.entries.slice(data.entries.length - maxEntries);
  }
  const summaryKeys = Object.keys(data.summaries || {}).sort();
  const keepSummaries = Number(process.env.BABY_SUMMARY_KEEP || 60);
  if (summaryKeys.length > keepSummaries) {
    summaryKeys
      .slice(0, summaryKeys.length - keepSummaries)
      .forEach((key) => {
        delete data.summaries[key];
      });
  }
  // 网页已不走 queue；清理残留避免 JSON 膨胀
  if (Array.isArray(data.queue) && data.queue.length) {
    data.queue = [];
  }
}

async function saveWithRetry(path, mutator, message) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const file = await loadJson(path);
    const data = normalizeData(file.data);
    const next = await mutator(data);
    if (!next) return data;
    trimStore(next);
    next.updatedAt = Date.now();
    try {
      await saveJson(path, next, file.sha, message);
      return next;
    } catch (error) {
      lastError = error;
      if (error && error.code === 'conflict') continue;
      throw error;
    }
  }
  throw lastError || new Error('saveWithRetry failed');
}

async function maybePushDailySummary(data, nowMs) {
  const summaryHour = Number(process.env.BABY_SUMMARY_HOUR || 22);
  const parts = shanghaiParts(nowMs);
  if (parts.hour < summaryHour) {
    return { skipped: true, reason: `before ${summaryHour}:00` };
  }
  const existing = data.summaries[parts.date];
  if (existing && existing.pushedAt) {
    return { skipped: true, reason: 'already pushed' };
  }

  const days = ageDaysOn(data.config.birthDate, parts.date);
  const label = ageLabel(days);
  // WeCom 只推年龄，不再推喂养/叙述。
  const markdown = label;
  const summary = {
    date: parts.date,
    ageLabel: label,
    ageDays: days,
    feedCount: 0,
    mlTotal: 0,
    peeCount: 0,
    poopCount: 0,
    sleepMinutes: 0,
    milestones: [],
    narrative: label,
    content: markdown,
    pushedAt: null,
    pushError: null,
    createdAt: Date.now(),
  };

  try {
    await sendWecomMarkdown(markdown);
    summary.pushedAt = Date.now();
    data.state.lastSummaryDate = parts.date;
    data.summaries[parts.date] = summary;
    return { skipped: false, pushed: true, summary };
  } catch (error) {
    summary.pushError = error && error.message ? error.message : String(error);
    data.summaries[parts.date] = summary;
    console.warn('WeCom failed', summary.pushError);
    return { skipped: false, pushed: false, summary };
  }
}

async function main(event, context) {
  const token = getUserData(context, 'GITHUB_TOKEN') || getUserData(context, 'GH_TOKEN');
  if (token) process.env.GITHUB_TOKEN = token;

  const wecom =
    getUserData(context, 'WECOM_WEBHOOK_URL') ||
    getUserData(context, 'WECOM_WEBHOOK');
  if (wecom) process.env.WECOM_WEBHOOK_URL = wecom;

  const summaryHour = getUserData(context, 'BABY_SUMMARY_HOUR');
  if (summaryHour) process.env.BABY_SUMMARY_HOUR = summaryHour;

  console.log(
    'baby-chat env',
    JSON.stringify(
      diagSources(context, [
        'GITHUB_TOKEN',
        'WECOM_WEBHOOK_URL',
        'BABY_SUMMARY_HOUR',
      ]),
    ),
  );

  if (!process.env.GITHUB_TOKEN) {
    throw new Error('Missing GITHUB_TOKEN');
  }

  const nowMs = Date.now();
  const result = { summary: null };

  // saveWithRetry：mutator 返回 null 则不写 GitHub。
  // 跳过推送时禁止只为 lastRunAt 心跳提交，否则会每几分钟刷一次 Pages 部署。
  await saveWithRetry(
    DATA_PATH,
    async (data) => {
      const summaryResult = await maybePushDailySummary(data, nowMs);
      result.summary = summaryResult;
      if (summaryResult && summaryResult.skipped) {
        return null;
      }
      data.state.lastRunAt = nowMs;
      return data;
    },
    'baby-chat: push age only',
  );

  console.log('baby-chat done', JSON.stringify(result));
  return result;
}

module.exports = {
  main,
  emptyData,
  normalizeData,
  ageDaysOn,
  ageLabel,
  shanghaiParts,
};
