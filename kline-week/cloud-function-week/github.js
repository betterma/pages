'use strict';

/**
 * GitHub JSON 读写（本包自用副本）。
 * 业务写入默认在 kline-week/；可读 watch-nails.json 作宇宙。
 */

const https = require('https');

const DEFAULT_REPO = process.env.GITHUB_REPO || 'betterma/pages';

function getToken() {
  return process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
}

function requestRaw(url, options = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };
    const target = new URL(url);
    const request = https.request(
      target,
      {
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          finish(null, {
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            buffer: Buffer.concat(chunks),
            text: () => Buffer.concat(chunks).toString('utf8'),
          });
        });
        response.on('error', (error) => finish(error));
      },
    );
    request.on('error', (error) => finish(error));
    request.setTimeout(options.timeout || 20000, () => {
      request.destroy();
      finish(new Error(`GitHub timeout: ${url}`));
    });
    if (options.body) request.write(options.body);
    request.end();
  });
}

function encodeBase64Utf8(text) {
  return Buffer.from(text, 'utf8').toString('base64');
}

function decodeBase64Utf8(content) {
  return Buffer.from(String(content || '').replace(/\n/g, ''), 'base64').toString(
    'utf8',
  );
}

/** 去掉 UTF-8 BOM（Windows PowerShell Set-Content utf8 常见），避免 JSON.parse 炸。 */
function stripBom(text) {
  const raw = String(text || '');
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

function parseJsonText(text, label) {
  const raw = stripBom(text).trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    const msg = error && error.message ? error.message : String(error);
    throw new Error(`JSON parse failed${label ? ` (${label})` : ''}: ${msg}`);
  }
}

async function loadJson(path) {
  const token = getToken();
  if (!token) throw new Error('Missing GITHUB_TOKEN');
  const response = await requestRaw(
    `https://api.github.com/repos/${DEFAULT_REPO}/contents/${path}?t=${Date.now()}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'kline-week-cf',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  );
  if (response.status === 404) {
    return { data: null, sha: null };
  }
  if (!response.ok) {
    throw new Error(
      `GitHub GET ${path} failed: ${response.status} ${response.text().slice(0, 200)}`,
    );
  }
  const file = parseJsonText(response.text(), `meta ${path}`);
  const raw = decodeBase64Utf8(file.content || '');
  return {
    data: parseJsonText(raw, path),
    sha: file.sha,
  };
}

async function saveJson(path, data, sha, message) {
  const token = getToken();
  if (!token) throw new Error('Missing GITHUB_TOKEN');
  const payload = {
    message: message || `Update ${path}`,
    content: encodeBase64Utf8(JSON.stringify(data, null, 2)),
  };
  if (sha) payload.sha = sha;
  const response = await requestRaw(
    `https://api.github.com/repos/${DEFAULT_REPO}/contents/${path}`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'kline-week-cf',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify(payload),
    },
  );
  if (response.status === 409) {
    const error = new Error('GitHub conflict');
    error.code = 'conflict';
    throw error;
  }
  if (!response.ok) {
    throw new Error(
      `GitHub PUT ${path} failed: ${response.status} ${response.text().slice(0, 220)}`,
    );
  }
  return JSON.parse(response.text());
}

module.exports = {
  DEFAULT_REPO,
  loadJson,
  saveJson,
};
