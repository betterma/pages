#!/usr/bin/env node
'use strict';

/**
 * OKX Onchain OS Key 探针（本地跑，不进部署包）。
 * 目的：把「Key / 套餐 / 地区问题」和「云函数部署 / 出口问题」分开。
 *
 * 用法（在本仓库目录下，Node 18+）：
 *   OKX_API_KEY=xxx OKX_SECRET_KEY=xxx OKX_PASSPHRASE=xxx node debug/okx-probe.js
 *
 * 可选环境变量：
 *   OKX_PROBE_CHAIN  默认 501（Solana）
 *   OKX_PROBE_ADDR    默认 LUNC（仓库首个 Solana 自选）
 *   OKX_PROBE_BAR     默认 4H
 *
 * 判读：
 *   - 本地返回 200 + K 线数组  → Key/套餐/地区在本机出口是通的，问题在云函数环境变量或出口地区。
 *   - 本地仍 401 / 50125       → Key 本身、套餐权限或出口地区被拦，跟云函数无关。
 *   - 402 / x402               → 额度用尽，不是权限问题。
 *   - 429 / 50011              → 限流，退避后重试即可。
 */

const https = require('https');
const crypto = require('crypto');

const API_KEY = process.env.OKX_API_KEY || '';
const SECRET_KEY = process.env.OKX_SECRET_KEY || '';
const PASSPHRASE = process.env.OKX_PASSPHRASE || '';
const BASE = process.env.OKX_WEB3_BASE || 'https://web3.okx.com';

const CHAIN = process.env.OKX_PROBE_CHAIN || '501';
const ADDR =
  process.env.OKX_PROBE_ADDR ||
  '3UM7eZC2D9KstnygZVvJWbXxCx4Hc5MTb1wLX7f7j6F9'; // LUNC (Solana)
const BAR = process.env.OKX_PROBE_BAR || '4H';

function sign(timestamp, method, requestPath, body, secret) {
  const prehash = `${timestamp}${method.toUpperCase()}${requestPath}${body || ''}`;
  return crypto.createHmac('sha256', secret).update(prehash).digest('base64');
}

function main() {
  if (!API_KEY || !SECRET_KEY || !PASSPHRASE) {
    console.error('缺少环境变量：OKX_API_KEY / OKX_SECRET_KEY / OKX_PASSPHRASE');
    process.exit(2);
  }

  const query = new URLSearchParams({
    chainIndex: CHAIN,
    tokenContractAddress: ADDR,
    bar: BAR,
    limit: '10',
  });
  const requestPath = `/api/v6/dex/market/candles?${query.toString()}`;
  const timestamp = new Date().toISOString();
  const body = '';
  const headers = {
    'OK-ACCESS-KEY': API_KEY,
    'OK-ACCESS-SIGN': sign(timestamp, 'GET', requestPath, body, SECRET_KEY),
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': PASSPHRASE,
    'Content-Type': 'application/json',
  };

  const url = new URL(`${BASE}${requestPath}`);
  console.log('GET', url.href);

  const req = https.request(
    {
      method: 'GET',
      hostname: url.hostname,
      path: url.pathname + url.search,
      headers,
      timeout: 25000,
    },
    (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        console.log('HTTP', res.statusCode);
        console.log('Body:', text.slice(0, 500));
        try {
          const data = JSON.parse(text);
          const candles = Array.isArray(data && data.data) ? data.data : [];
          if (candles.length) {
            console.log(`\n结论：通了，返回 ${candles.length} 根 K 线；最后一根时间 ${candles[candles.length - 1][0]}`);
          }
        } catch (_) {
          /* ignore */
        }
      });
    },
  );
  req.on('error', (e) => console.error('请求失败：', e.message));
  req.on('timeout', () => {
    req.destroy();
    console.error('请求超时');
  });
  req.end();
}

main();
