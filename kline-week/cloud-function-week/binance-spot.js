'use strict';

/**
 * 币安现货公开接口（只读，无需 API Key）。
 * 优先 data-api.vision，失败回退 api.binance.com。
 */

const https = require('https');

const SPOT_ROOTS = (
  process.env.SPOT_BASE_URLS ||
  [
    'https://data-api.binance.vision',
    'https://api.binance.com',
  ].join(',')
)
  .split(',')
  .map((item) => String(item || '').trim().replace(/\/$/, ''))
  .filter(Boolean);

function requestJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };
    let target;
    try {
      target = new URL(url);
    } catch (error) {
      reject(error);
      return;
    }
    const request = https.request(
      target,
      { method: 'GET' },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch (error) {
            finish(
              new Error(
                `Spot JSON parse failed: ${response.statusCode} ${text.slice(0, 200)}`,
              ),
            );
            return;
          }
          finish(null, {
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            data,
          });
        });
        response.on('error', (error) => finish(error));
      },
    );
    request.on('error', (error) => finish(error));
    request.setTimeout(timeoutMs || 15000, () => {
      request.destroy();
      finish(new Error(`Spot timeout: ${url}`));
    });
    request.end();
  });
}

async function spotGet(path, timeoutMs) {
  const errors = [];
  for (const root of SPOT_ROOTS) {
    const url = `${root}${path}`;
    try {
      const response = await requestJson(url, timeoutMs);
      if (!response.ok) {
        errors.push(`${root} HTTP ${response.status}`);
        continue;
      }
      return response.data;
    } catch (error) {
      errors.push(error && error.message ? error.message : String(error));
    }
  }
  throw new Error(
    `All spot endpoints failed for ${path}: ${errors.slice(0, 4).join(' | ')}`,
  );
}

/**
 * 全市场 24hr ticker，可按 symbol 集合过滤。
 * @returns {Promise<Record<string, { price: number, change24h: number|null }>>}
 */
async function fetchSpotTickers(symbolFilter) {
  const filter =
    symbolFilter == null
      ? null
      : new Set(
          [...symbolFilter]
            .map((s) => String(s || '').trim().toUpperCase())
            .filter(Boolean),
        );
  if (filter && !filter.size) return {};
  const raw = await spotGet('/api/v3/ticker/24hr');
  const list = Array.isArray(raw) ? raw : [];
  const map = {};
  for (const item of list) {
    if (!item || !item.symbol) continue;
    const symbol = String(item.symbol).trim().toUpperCase();
    if (!symbol.endsWith('USDT')) continue;
    if (filter && !filter.has(symbol)) continue;
    const price = Number(item.lastPrice);
    const change24h = Number(item.priceChangePercent);
    if (!Number.isFinite(price) || price <= 0) continue;
    map[symbol] = {
      price,
      change24h: Number.isFinite(change24h) ? change24h : null,
    };
  }
  return map;
}

/**
 * 现货 K 线。返回 { time, open, high, low, close, closeTime }[]。
 * @param {string} symbol
 * @param {string} interval
 * @param {number} limit
 * @param {{ startTime?: number, endTime?: number }} [opts]
 */
async function fetchSpotKlines(symbol, interval, limit, opts) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  if (!key) throw new Error('fetchSpotKlines: empty symbol');
  const iv = String(interval || '4h').trim() || '4h';
  const lim = Math.max(1, Math.min(1500, Number(limit) || 42));
  const params = new URLSearchParams({
    symbol: key,
    interval: iv,
    limit: String(lim),
  });
  const start = Number(opts && opts.startTime);
  const end = Number(opts && opts.endTime);
  if (Number.isFinite(start) && start > 0) {
    params.set('startTime', String(Math.floor(start)));
  }
  if (Number.isFinite(end) && end > 0) {
    params.set('endTime', String(Math.floor(end)));
  }
  const raw = await spotGet(`/api/v3/klines?${params.toString()}`);
  if (!Array.isArray(raw)) {
    throw new Error(`fetchSpotKlines: unexpected payload for ${key}`);
  }
  return raw.map((item) => ({
    time: Number(item[0]),
    open: Number(item[1]),
    high: Number(item[2]),
    low: Number(item[3]),
    close: Number(item[4]),
    closeTime: Number(item[6]),
  }));
}

module.exports = {
  spotGet,
  fetchSpotTickers,
  fetchSpotKlines,
};
