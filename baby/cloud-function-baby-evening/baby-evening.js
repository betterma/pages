'use strict';

/**
 * 每晚按 baby/baby-data.json 的生日推送年龄到企业微信，
 * 并写入 data.evening.summaries。
 */
const { getUserData, diagSources } = require('./runtime-env');
const { loadJson, saveJson, sendWecomMarkdown } = require('./github');

const DATA_PATH = process.env.BABY_DATA_PATH || 'baby/baby-data.json';
const KEEP_SUMMARIES = Number(process.env.BABY_SUMMARY_KEEP || 90);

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
  const m = String(value || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})$/);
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

function ensureEvening(data) {
  if (!data.evening || typeof data.evening !== 'object') {
    data.evening = { summaries: {}, lastSummaryDate: null, lastRunAt: null };
  }
  if (!data.evening.summaries || typeof data.evening.summaries !== 'object') {
    data.evening.summaries = {};
  }
  return data.evening;
}

function trimEveningSummaries(data) {
  const evening = ensureEvening(data);
  const keys = Object.keys(evening.summaries || {}).sort();
  if (keys.length <= KEEP_SUMMARIES) return;
  keys.slice(0, keys.length - KEEP_SUMMARIES).forEach((key) => {
    delete evening.summaries[key];
  });
}

async function saveWithRetry(path, mutator, message) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const file = await loadJson(path);
    const data =
      file.data && typeof file.data === 'object' ? file.data : { profile: {} };
    const next = await mutator(data);
    if (!next) return data;
    trimEveningSummaries(next);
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

async function maybePushAge(data, nowMs) {
  const summaryHour = Number(process.env.BABY_SUMMARY_HOUR || 22);
  const parts = shanghaiParts(nowMs);
  if (parts.hour < summaryHour) {
    return { skipped: true, reason: `before ${summaryHour}:00` };
  }

  const evening = ensureEvening(data);
  const existing = evening.summaries[parts.date];
  if (existing && existing.pushedAt) {
    return { skipped: true, reason: 'already pushed' };
  }

  const birthDate =
    (data.profile && data.profile.birthDate) ||
    (data.config && data.config.birthDate) ||
    '';
  const days = ageDaysOn(birthDate, parts.date);
  const label = ageLabel(days);
  const markdown = label;
  const summary = {
    date: parts.date,
    ageLabel: label,
    ageDays: days,
    content: markdown,
    narrative: label,
    pushedAt: null,
    pushError: null,
    createdAt: Date.now(),
  };

  try {
    await sendWecomMarkdown(markdown);
    summary.pushedAt = Date.now();
    evening.lastSummaryDate = parts.date;
    evening.summaries[parts.date] = summary;
    return { skipped: false, pushed: true, summary };
  } catch (error) {
    summary.pushError = error && error.message ? error.message : String(error);
    evening.summaries[parts.date] = summary;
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
    'baby-evening env',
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

  await saveWithRetry(
    DATA_PATH,
    async (data) => {
      const summaryResult = await maybePushAge(data, nowMs);
      result.summary = summaryResult;
      if (summaryResult && summaryResult.skipped) {
        return null;
      }
      ensureEvening(data).lastRunAt = nowMs;
      return data;
    },
    'baby: evening age push',
  );

  console.log('baby-evening done', JSON.stringify(result));
  return result;
}

module.exports = {
  main,
  ageDaysOn,
  ageLabel,
  shanghaiParts,
};
