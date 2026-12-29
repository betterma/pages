(function (global, factory) {
  const api = factory();
  const root =
    typeof globalThis !== "undefined"
      ? globalThis
      : typeof window !== "undefined"
        ? window
        : global;
  if (root) root.WatchFavorites = api;
  if (typeof module === "object" && module != null) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_REPO = "betterma/pages";
  // Personal favorites / blacklist live in small dedicated files so browser
  // writes do not depend on the multi‑MB watch-data.json Contents API limit.
  const FAVORITES_PATH = "watch-favorites.json";
  const BLACKLIST_PATH = "watch-blacklist.json";
  const PINS_PATH = "watch-pins.json";
  const MOM_NOTES_PATH = "watch-mom-notes.json";
  const ACTION_LOG_PATH = "watch-action-log.json";
  const TRADE_PNL_PATH = "watch-trade-pnl.json";
  const CARD_EGGS_PATH = "watch-card-eggs.json";
  const BREAK_HIGH_PATH = "watch-break-high.json";
  /** 一键平简后的观察区：≥4.5% 进池 + 15m 签幅采样。 */
  const FLAT_OBSERVE_PATH = "watch-flat-observe.json";
  /** 每轮一键平简前归档「签幅较好」曲线，供后续 AI 样本分析。 */
  const FLAT_OBSERVE_ARCHIVE_PATH = "watch-flat-observe-archive.json";
  const FLAT_OBSERVE_ARCHIVE_MIN_GAIN = 0.15;
  const FLAT_OBSERVE_ARCHIVE_MAX_SESSIONS = 30;
  const FLAT_OBSERVE_ARCHIVE_MAX_ENTRIES = 40;
  const FLAT_OBSERVE_ENTER_GAIN = 0.045;
  const FLAT_OBSERVE_SAMPLES_MAX = 96;
  /** 观察区自动交易：额度 / 开关 / 当前唯一仓位。成交由腾讯云函数写入。 */
  const FLAT_TRADE_PATH = "watch-flat-trade.json";
  const HOLDINGS_PATH = "watch-holdings.json";
  const SELL_TASKS_PATH = "watch-sell-tasks.json";
  const BUY_TASKS_PATH = "watch-buy-tasks.json";
  const NAILS_PATH = "watch-nails.json";
  /** 自动盯：上次「记录」时展示的普通卡片币种快照（网页覆盖写入，diff NEW 角标用）。 */
  const AUTOPIN_SNAPSHOT_PATH = "watch-autopin-snapshot.json";
  const NAIL_GREEN_NOTICES_PATH = "watch-nail-green-notices.json";
  const NAIL_GREEN_NOTICES_TTL_MS = 24 * 60 * 60 * 1000;
  /** 天平 / 直拉通知页列表（云函数命中写入）。 */
  const BALANCE_NOTICES_PATH = "watch-balance-notices.json";
  const BALANCE_NOTICES_TTL_MS = 24 * 60 * 60 * 1000;
  /** 俯瞰类自动盯（云函数分类；网页置顶摘要条消费）。 */
  const OVERLOOK_PATH = "watch-overlook.json";
  const OVERLOOK_TTL_MS = 24 * 60 * 60 * 1000;
  const OVERLOOK_STRONG_PCT = 5;
  const NAIL_DAILY_RESET_PATH = "watch-nail-daily-reset.json";
  const NAIL_DAILY_RESET_PROMPT_MS = 2 * 60 * 60 * 1000;
  const NOTES_RANK_SNAPS_PATH = "watch-notes-rank-snaps.json";
  const NOTES_RANK_PREFS_PATH = "watch-notes-rank-prefs.json";
  const HOME_PREFS_PATH = "watch-home-prefs.json";
  /** 观察池 / 自动盯：24h 涨幅前 N（默认 30，页面与云函数共用）。 */
  const WATCH_POOL_RANK_DEFAULT = 30;
  const WATCH_POOL_RANK_MIN = 10;
  const WATCH_POOL_RANK_MAX = 100;
  const HOME_PREFS_DEFAULT = {
    home: "market",
    watchPoolRank: WATCH_POOL_RANK_DEFAULT,
    /** 是否显示模拟盘浮窗（默认开）。 */
    simFloatVisible: true,
    updatedAt: 0,
  };
  const SIM_HOLDINGS_PATH = "watch-sim-holdings.json";
  const SIM_SELL_TASKS_PATH = "watch-sim-sell-tasks.json";
  const SIM_STARTING_CASH_DEFAULT = 10000;
  /** 模拟单向手续费（与 trade-sim 一致）。 */
  const SIM_FEE_RATE = 0.001;
  const PRICE_ALERTS_PATH = "watch-price-alerts.json";
  /**
   * 跨端「已读基线」独立文件：只有网页读写，云函数不碰。
   * 不能塞进 watch-balance-notices.json —— 云函数每次命中会重建该对象，
   * 只保留 readAt，额外字段会被抹掉。
   */
  const UI_READ_STATE_PATH = "watch-ui-read-state.json";
  const LEGACY_DATA_PATH = "watch-data.json";
  const PIN_TTL_MS = 12 * 60 * 60 * 1000;
  // 暂时关闭盯一下过期；改 true 可恢复 12h TTL。
  const PIN_EXPIRY_ENABLED = false;
  const MOM_NOTES_MAX = 200;
  /** 动作日志 / 战绩统一保留近 7 天；条数上限只做安全阀。 */
  const ACTION_LOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const ACTION_LOG_MAX = 10000;
  /** 排序动态日志单独保留 1 天。 */
  const ACTION_LOG_RANK_TTL_MS = 24 * 60 * 60 * 1000;
  const ACTION_LOG_RANK_KINDS = new Set(["rank-new", "rank-up"]);
  /** 裁满上限时优先留买卖与记一笔，避免被 zone-drop 挤掉战绩。 */
  const ACTION_LOG_PRIORITY_KINDS = new Set([
    "buy",
    "sell",
    "sell-stop",
    "sim-buy",
    "sim-sell",
    "sim-sell-stop",
    "mom-note",
    "period-low-exit",
  ]);
  /** 钉子数量不设上限（历史曾为 80）。 */
  const NAILS_MAX = Infinity;
  const NOTES_RANK_SNAPS_TTL_MS = 24 * 60 * 60 * 1000;
  const NOTES_RANK_SNAPS_MAX = 48;
  /** Cloud + browser share this sort for 排序动态 snaps. */
  const NOTES_RANK_PREFS_DEFAULT = {
    keys: ["change2h", "noteAt", "change1h"],
    last: "change2h",
  };
  const NOTES_RANK_SORT_KEYS = new Set([
    "change2h",
    "change1h",
    "change24h",
    "noteAt",
    "gain",
  ]);
  const PRICE_ALERTS_MAX = 40;
  const PRICE_ALERT_SEND_MAX = 10;
  const PRICE_ALERT_SEND_GAP_MS = 60 * 1000;

  function getGithubToken() {
    const vault =
      (typeof globalThis !== "undefined" && globalThis.GithubTokenVault) ||
      (typeof window !== "undefined" && window.GithubTokenVault) ||
      null;
    if (!vault || typeof vault.getToken !== "function") {
      throw new Error(
        "GithubTokenVault 未加载：请先引入 github-token-vault.js 并解锁",
      );
    }
    return vault.getToken();
  }

  function normalizeFavoriteItem(item) {
    if (typeof item === "string" && item.trim()) {
      return {
        symbol: item.trim().toUpperCase(),
        addedAt: 0,
        source: "legacy",
      };
    }
    if (item && typeof item === "object" && item.symbol) {
      const symbol = String(item.symbol).trim().toUpperCase();
      if (!symbol) return null;
      return {
        symbol,
        addedAt: Number.isFinite(Number(item.addedAt))
          ? Number(item.addedAt)
          : 0,
        source: item.source ? String(item.source) : "legacy",
      };
    }
    return null;
  }

  function normalizeFavorites(raw) {
    if (!Array.isArray(raw)) return [];
    const map = new Map();
    raw.forEach((item) => {
      const normalized = normalizeFavoriteItem(item);
      if (!normalized) return;
      const prev = map.get(normalized.symbol);
      if (!prev || normalized.addedAt >= prev.addedAt) {
        map.set(normalized.symbol, normalized);
      }
    });
    return [...map.values()].sort((a, b) => {
      if (b.addedAt !== a.addedAt) return b.addedAt - a.addedAt;
      return a.symbol.localeCompare(b.symbol);
    });
  }

  function serializeFavorites(list) {
    return normalizeFavorites(list).map((item) => ({
      symbol: item.symbol,
      addedAt: item.addedAt,
      source: item.source || "legacy",
    }));
  }

  function favoritesToSymbolSet(list) {
    return new Set(normalizeFavorites(list).map((item) => item.symbol));
  }

  function hasFavorite(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizeFavorites(list).some((item) => item.symbol === key);
  }

  function addFavorite(list, symbol, source) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    if (!key) return normalizeFavorites(list);
    const next = normalizeFavorites(list).filter((item) => item.symbol !== key);
    next.unshift({
      symbol: key,
      addedAt: Date.now(),
      source: source || "manual",
    });
    return next;
  }

  function removeFavorite(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizeFavorites(list).filter((item) => item.symbol !== key);
  }

  function toggleFavorite(list, symbol, source) {
    if (hasFavorite(list, symbol)) {
      return { list: removeFavorite(list, symbol), added: false };
    }
    return { list: addFavorite(list, symbol, source), added: true };
  }

  function encodeBase64Utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode.apply(
        null,
        bytes.subarray(index, index + chunk),
      );
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(content) {
    const binary = atob(String(content || "").replace(/\n/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  }

  async function fetchJsonFile(options) {
    const repo = options.repo || DEFAULT_REPO;
    const path = options.path;
    const token = options.token || getGithubToken();
    const ref = options.ref ? String(options.ref) : "main";
    // 不要加 Cache-Control/Pragma 请求头：跨域会触发 CORS 预检，GitHub 未必放行。
    // 防缓存靠 cache:'no-store' + t= 时间戳。
    const response = await fetch(
      `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${encodeURIComponent(ref)}&t=${Date.now()}`,
      {
        cache: "no-store",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
    );
    if (response.status === 404) {
      return { data: null, sha: null };
    }
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `读取 ${path} 失败: ${response.status} ${text.slice(0, 180)}`,
      );
    }
    const file = await response.json();
    let raw = "";
    if (file.content) {
      raw = decodeBase64Utf8(file.content);
    } else if (file.sha) {
      const blobResponse = await fetch(
        `https://api.github.com/repos/${repo}/git/blobs/${file.sha}?t=${Date.now()}`,
        {
          cache: "no-store",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${token}`,
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
      );
      if (!blobResponse.ok) {
        throw new Error(`读取 ${path} blob 失败: ${blobResponse.status}`);
      }
      const blob = await blobResponse.json();
      raw = decodeBase64Utf8(blob.content || "");
    }
    if (!raw.trim()) {
      throw new Error(`${path} 内容为空`);
    }
    return {
      data: JSON.parse(raw),
      sha: file.sha,
    };
  }

  async function writeJsonFile(options) {
    const repo = options.repo || DEFAULT_REPO;
    const path = options.path;
    const token = options.token || getGithubToken();
    const payload = {
      message: options.message || `Update ${path}`,
      content: encodeBase64Utf8(JSON.stringify(options.data, null, 2)),
    };
    if (options.sha) payload.sha = options.sha;

    const response = await fetch(
      `https://api.github.com/repos/${repo}/contents/${path}`,
      {
        method: "PUT",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify(payload),
      },
    );
    if (response.status === 409) {
      const error = new Error("GitHub 写入冲突");
      error.code = "conflict";
      throw error;
    }
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `写入 ${path} 失败: ${response.status} ${text.slice(0, 220)}`,
      );
    }
    return response.json();
  }

  async function getMainCommitSha(options) {
    const repo = options.repo || DEFAULT_REPO;
    const token = options.token || getGithubToken();
    const response = await fetch(
      `https://api.github.com/repos/${repo}/commits/main?per_page=1&t=${Date.now()}`,
      {
        cache: "no-store",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
    );
    if (!response.ok) {
      throw new Error(`读取 main commit 失败: ${response.status}`);
    }
    const data = await response.json();
    if (!data.sha) throw new Error("main commit sha 为空");
    return data.sha;
  }

  async function fetchRawJsonByCommit(options) {
    const repo = options.repo || DEFAULT_REPO;
    const path = options.path;
    const commitSha = options.commitSha;
    // Pin to commit sha so CDN key is unique per revision (avoids stale /main cache).
    const url = `https://raw.githubusercontent.com/${repo}/${commitSha}/${path}?t=${Date.now()}`;
    const response = await fetch(url, {
      cache: "no-store",
    });
    return response;
  }

  async function loadFavoritesRaw(options) {
    const repo = options.repo || DEFAULT_REPO;
    const path = options.path || FAVORITES_PATH;

    // 1) Prefer Contents API — same channel as writes, no raw CDN.
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options.token,
      });
      if (current.data) {
        return {
          favorites: normalizeFavorites(current.data.favorites),
          favoritesUpdatedAt: Number.isFinite(
            Number(current.data.favoritesUpdatedAt),
          )
            ? Number(current.data.favoritesUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadFavorites via API failed, trying raw", error);
    }

    // 2) Raw with commit pin: ?t= cannot disable GitHub CDN, but
    //    /{commitSha}/path is a new URL per push → no stale /main blob.
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        const favorites = normalizeFavorites(data.favorites);
        if (favorites.length) {
          return {
            favorites,
            favoritesUpdatedAt: Number.isFinite(Number(data.favoritesUpdatedAt))
              ? Number(data.favoritesUpdatedAt)
              : null,
            source: "raw-commit",
          };
        }
      } else if (response.status !== 404) {
        console.warn(`读取收藏 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadFavorites via commit-raw failed", error);
    }

    // 3) Migrate legacy favorites embedded in watch-data.json.
    try {
      const legacy = await fetchJsonFile({
        repo,
        path: LEGACY_DATA_PATH,
        token: options.token,
      });
      if (legacy.data) {
        return {
          favorites: normalizeFavorites(legacy.data.favorites),
          favoritesUpdatedAt: Number.isFinite(
            Number(legacy.data.favoritesUpdatedAt),
          )
            ? Number(legacy.data.favoritesUpdatedAt)
            : null,
          source: "legacy-api",
        };
      }
    } catch (error) {
      console.warn("legacy favorites via API failed", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options.token,
      });
      const legacyResponse = await fetchRawJsonByCommit({
        repo,
        path: LEGACY_DATA_PATH,
        commitSha,
      });
      if (legacyResponse.ok) {
        const legacy = await legacyResponse.json();
        return {
          favorites: normalizeFavorites(legacy.favorites),
          favoritesUpdatedAt: Number.isFinite(Number(legacy.favoritesUpdatedAt))
            ? Number(legacy.favoritesUpdatedAt)
            : null,
          source: "legacy-raw-commit",
        };
      }
    } catch (error) {
      console.warn("legacy favorites via commit-raw failed", error);
    }

    return { favorites: [], favoritesUpdatedAt: null, source: "empty" };
  }

  async function patchFavorites(options) {
    const repo = options.repo || DEFAULT_REPO;
    const path = options.path || FAVORITES_PATH;
    const maxAttempts = options.maxAttempts || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options.token,
        });
        const base = current.data || {
          favorites: [],
          favoritesUpdatedAt: null,
        };
        const favorites = normalizeFavorites(base.favorites);
        const result = options.mutate(favorites.slice());
        const nextFavorites = serializeFavorites(
          result && result.list ? result.list : result,
        );
        const nextData = {
          favorites: nextFavorites,
          favoritesUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || `Update ${path}`,
        });
        return {
          favorites: nextFavorites,
          favoritesUpdatedAt: nextData.favoritesUpdatedAt,
          meta: result && typeof result === "object" ? result : null,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存收藏失败");
  }

  // Blacklist reuses the same item shape as favorites.
  const normalizeBlacklist = normalizeFavorites;
  const serializeBlacklist = serializeFavorites;
  const blacklistToSymbolSet = favoritesToSymbolSet;
  const hasBlacklist = hasFavorite;
  const addBlacklist = addFavorite;
  const removeBlacklist = removeFavorite;
  const toggleBlacklist = toggleFavorite;

  async function loadBlacklistRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BLACKLIST_PATH;

    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          blacklist: normalizeBlacklist(current.data.blacklist),
          blacklistUpdatedAt: Number.isFinite(
            Number(current.data.blacklistUpdatedAt),
          )
            ? Number(current.data.blacklistUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadBlacklist via API failed, trying raw", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          blacklist: normalizeBlacklist(data.blacklist),
          blacklistUpdatedAt: Number.isFinite(Number(data.blacklistUpdatedAt))
            ? Number(data.blacklistUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取黑名单 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadBlacklist via commit-raw failed", error);
    }

    return { blacklist: [], blacklistUpdatedAt: null, source: "empty" };
  }

  async function patchBlacklist(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BLACKLIST_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          blacklist: [],
          blacklistUpdatedAt: null,
        };
        const blacklist = normalizeBlacklist(base.blacklist);
        let result;
        if (typeof options.mutate === "function") {
          result = options.mutate(blacklist.slice());
        } else {
          result = toggleBlacklist(
            blacklist,
            options.symbol,
            options.source || "manual",
          );
        }
        const nextBlacklist = serializeBlacklist(
          result && result.list ? result.list : result,
        );
        const nextData = {
          blacklist: nextBlacklist,
          blacklistUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message:
            options.message ||
            `Update blacklist ${options.symbol || ""}`.trim(),
        });
        return {
          blacklist: nextBlacklist,
          blacklistUpdatedAt: nextData.blacklistUpdatedAt,
          meta: result && typeof result === "object" ? result : null,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存黑名单失败");
  }

  // Shared quote suffixes for rejecting fake *USDT (ADAGBPUSDT) and bare→USDT normalize.
  const NAIL_NON_USDT_QUOTES = [
    "USDC",
    "BUSD",
    "FDUSD",
    "TUSD",
    "BTC",
    "ETH",
    "BNB",
    "EUR",
    "GBP",
    "TRY",
    "BRL",
    "RUB",
  ];

  // Temporary pins / 盯一下 — optional 12h TTL (PIN_EXPIRY_ENABLED).
  function isUsdtSpotSymbol(raw) {
    const symbol = String(raw || "")
      .trim()
      .toUpperCase();
    if (!symbol || !symbol.endsWith("USDT")) return false;
    // 拒假双报价：ADAGBPUSDT / HYPERFDUSDUSDT
    const base = symbol.slice(0, -4);
    for (let i = 0; i < NAIL_NON_USDT_QUOTES.length; i += 1) {
      const q = NAIL_NON_USDT_QUOTES[i];
      if (base.endsWith(q) && base.length > q.length + 1) return false;
    }
    return true;
  }

  function normalizePinItem(item) {
    if (!item || typeof item !== "object" || !item.symbol) return null;
    const symbol = String(item.symbol).trim().toUpperCase();
    if (!isUsdtSpotSymbol(symbol)) return null;
    const pinnedAt = Number.isFinite(Number(item.pinnedAt))
      ? Number(item.pinnedAt)
      : 0;
    const pinPrice = Number(item.pinPrice);
    let expiresAt = 0;
    if (PIN_EXPIRY_ENABLED) {
      expiresAt = Number.isFinite(Number(item.expiresAt))
        ? Number(item.expiresAt)
        : pinnedAt > 0
          ? pinnedAt + PIN_TTL_MS
          : 0;
    }
    return {
      symbol,
      pinnedAt,
      expiresAt,
      pinPrice: Number.isFinite(pinPrice) ? pinPrice : null,
      source: item.source ? String(item.source) : "legacy",
    };
  }

  function normalizePins(raw) {
    if (!Array.isArray(raw)) return [];
    const map = new Map();
    raw.forEach((item) => {
      const normalized = normalizePinItem(item);
      if (!normalized) return;
      const prev = map.get(normalized.symbol);
      if (!prev || normalized.pinnedAt >= prev.pinnedAt) {
        map.set(normalized.symbol, normalized);
      }
    });
    return [...map.values()].sort((a, b) => {
      if (b.pinnedAt !== a.pinnedAt) return b.pinnedAt - a.pinnedAt;
      return a.symbol.localeCompare(b.symbol);
    });
  }

  function serializePins(list) {
    return normalizePins(list).map((item) => ({
      symbol: item.symbol,
      pinnedAt: item.pinnedAt,
      expiresAt: item.expiresAt,
      pinPrice: item.pinPrice,
      source: item.source || "legacy",
    }));
  }

  function pinsToSymbolSet(list) {
    return new Set(normalizePins(list).map((item) => item.symbol));
  }

  function hasPin(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizePins(list).some((item) => item.symbol === key);
  }

  function isPinExpired(item, now) {
    if (!PIN_EXPIRY_ENABLED) return false;
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const expiresAt = Number(item && item.expiresAt);
    return Number.isFinite(expiresAt) && expiresAt > 0 && ts >= expiresAt;
  }

  function addPin(list, symbol, pinPrice, source, ttlMs) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    if (!isUsdtSpotSymbol(key)) return normalizePins(list);
    const now = Date.now();
    const ttl =
      Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
        ? Number(ttlMs)
        : PIN_TTL_MS;
    const price = Number(pinPrice);
    const next = normalizePins(list).filter((item) => item.symbol !== key);
    next.unshift({
      symbol: key,
      pinnedAt: now,
      expiresAt: PIN_EXPIRY_ENABLED ? now + ttl : 0,
      pinPrice: Number.isFinite(price) ? price : null,
      source: source || "manual",
    });
    return next;
  }

  function removePin(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizePins(list).filter((item) => item.symbol !== key);
  }

  function removeExpiredPins(list, now) {
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    return normalizePins(list).filter((item) => !isPinExpired(item, ts));
  }

  function togglePin(list, symbol, pinPrice, source, ttlMs) {
    if (hasPin(list, symbol)) {
      return { list: removePin(list, symbol), added: false };
    }
    return {
      list: addPin(list, symbol, pinPrice, source, ttlMs),
      added: true,
    };
  }

  async function loadPinsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || PINS_PATH;

    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          pins: normalizePins(current.data.pins),
          pinsUpdatedAt: Number.isFinite(Number(current.data.pinsUpdatedAt))
            ? Number(current.data.pinsUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadPins via API failed, trying raw", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          pins: normalizePins(data.pins),
          pinsUpdatedAt: Number.isFinite(Number(data.pinsUpdatedAt))
            ? Number(data.pinsUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取盯一下 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadPins via commit-raw failed", error);
    }

    return { pins: [], pinsUpdatedAt: null, source: "empty" };
  }

  function normalizeMomNote(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = String(item.symbol || "")
      .trim()
      .toUpperCase();
    if (!symbol) return null;
    const at = Number(item.at);
    const price = Number(item.price);
    return {
      id: item.id ? String(item.id) : `${Date.now().toString(36)}`,
      at: Number.isFinite(at) ? at : Date.now(),
      symbol,
      label: item.label
        ? String(item.label)
        : symbol.replace(/USDT$/i, ""),
      status: item.status ? String(item.status) : null,
      statusLabel: item.statusLabel ? String(item.statusLabel) : null,
      change2h: Number.isFinite(Number(item.change2h))
        ? Number(item.change2h)
        : null,
      change1h: Number.isFinite(Number(item.change1h))
        ? Number(item.change1h)
        : null,
      delta: Number.isFinite(Number(item.delta)) ? Number(item.delta) : null,
      price: Number.isFinite(price) && price > 0 ? price : null,
    };
  }

  function normalizeMomNotes(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map(normalizeMomNote)
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)
      .slice(0, MOM_NOTES_MAX);
  }

  function serializeMomNotes(list) {
    return normalizeMomNotes(list).map((item) => ({
      id: item.id,
      at: item.at,
      symbol: item.symbol,
      label: item.label,
      status: item.status,
      statusLabel: item.statusLabel,
      change2h: item.change2h,
      change1h: item.change1h,
      delta: item.delta,
      price: item.price,
    }));
  }

  async function loadMomNotesRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || MOM_NOTES_PATH;

    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          notes: normalizeMomNotes(current.data.notes),
          notesUpdatedAt: Number.isFinite(Number(current.data.notesUpdatedAt))
            ? Number(current.data.notesUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadMomNotes via API failed, trying raw", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          notes: normalizeMomNotes(data.notes),
          notesUpdatedAt: Number.isFinite(Number(data.notesUpdatedAt))
            ? Number(data.notesUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取记一笔 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadMomNotes via commit-raw failed", error);
    }

    return { notes: [], notesUpdatedAt: null, source: "empty" };
  }

  async function patchMomNotes(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || MOM_NOTES_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          notes: [],
          notesUpdatedAt: null,
        };
        const notes = normalizeMomNotes(base.notes);
        let nextList = notes;
        if (typeof options.mutate === "function") {
          const result = options.mutate(notes.slice());
          nextList = Array.isArray(result)
            ? result
            : result && result.list
              ? result.list
              : notes;
        }
        const nextNotes = serializeMomNotes(nextList).slice(0, MOM_NOTES_MAX);
        const nextData = {
          notes: nextNotes,
          notesUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update momentum notes",
        });
        return {
          notes: nextNotes,
          notesUpdatedAt: nextData.notesUpdatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存记一笔失败");
  }

  // Bare base → USDT; already *USDT → keep; other quote pairs (ADAGBP…) → reject (do not invent *USDT).
  function nailSymbolKey(raw) {
    let key = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    if (!key) return "";
    if (/USDT$/.test(key)) return key;
    for (let i = 0; i < NAIL_NON_USDT_QUOTES.length; i += 1) {
      const q = NAIL_NON_USDT_QUOTES[i];
      if (key.endsWith(q) && key.length > q.length + 1) return "";
    }
    return key + "USDT";
  }

  function normalizePinnedSource(raw) {
    const s = String(raw || "")
      .trim()
      .toLowerCase();
    // 方案 A：置顶一律归 auto；历史 user/空标记在此归一为空，由调用处兜底 auto。
    return s === "auto" ? "auto" : "";
  }

  function normalizeNail(item, index) {
    if (!item || typeof item !== "object") return null;
    const symbol = nailSymbolKey(item.symbol || item.label || item.name);
    if (!symbol) return null;
    const at = Number(item.at);
    const exitedAt = Number(item.exitedAt);
    const pinnedAt = Number(item.pinnedAt);
    const noteAt = Number(item.noteAt);
    const order = Number(item.order);
    const note = String(item.note || item.remark || "").trim();
    const pinned = !!item.pinned;
    // 方案 A：置顶钉子一律归为 auto（无历史标记也兜底 auto），不再留空按手置顶保护。
    const pinnedSource = pinned ? normalizePinnedSource(item.pinnedSource) || 'auto' : "";
    const row = {
      id: item.id ? String(item.id) : `${Date.now().toString(36)}`,
      at: Number.isFinite(at) ? at : Date.now(),
      symbol,
      label: item.label
        ? String(item.label).trim()
        : symbol.replace(/USDT$/i, ""),
      note,
      noteAt: note && Number.isFinite(noteAt) && noteAt > 0 ? noteAt : 0,
      exitedAt: Number.isFinite(exitedAt) && exitedAt > 0 ? exitedAt : 0,
      pinned,
      pinnedAt: Number.isFinite(pinnedAt) && pinnedAt > 0 ? pinnedAt : 0,
      order: Number.isFinite(order) ? order : Number.isFinite(index) ? index : 0,
    };
    if (pinnedSource) row.pinnedSource = pinnedSource;
    return row;
  }

  function reindexNails(list) {
    return (Array.isArray(list) ? list : []).map((item, order) => ({
      ...item,
      order,
    }));
  }

  function normalizeNails(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const list = [];
    raw.forEach((item, index) => {
      const nail = normalizeNail(item, index);
      if (!nail || seen.has(nail.symbol)) return;
      seen.add(nail.symbol);
      list.push(nail);
    });
    list.sort((a, b) => {
      const ap = a.pinned ? 0 : 1;
      const bp = b.pinned ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (a.order !== b.order) return a.order - b.order;
      if ((b.pinnedAt || 0) !== (a.pinnedAt || 0)) {
        return (b.pinnedAt || 0) - (a.pinnedAt || 0);
      }
      return (b.at || 0) - (a.at || 0);
    });
    return reindexNails(list);
  }

  function serializeNails(list) {
    return normalizeNails(list).map((item, order) => {
      const row = {
        id: item.id,
        at: item.at,
        symbol: item.symbol,
        label: item.label,
        note: item.note,
        noteAt: item.noteAt || 0,
        exitedAt: item.exitedAt || 0,
        pinned: !!item.pinned,
        pinnedAt: item.pinnedAt || 0,
        order,
      };
      const pinnedSource = normalizePinnedSource(item.pinnedSource);
      if (row.pinned) row.pinnedSource = pinnedSource || 'auto';
      return row;
    });
  }

  function upsertNail(list, symbol, note) {
    const key = nailSymbolKey(symbol);
    if (!key) return normalizeNails(list);
    const prev = normalizeNails(list);
    const existing = prev.find((item) => item.symbol === key) || null;
    const next = prev.filter((item) => item.symbol !== key);
    const text = String(note || "").trim();
    const now = Date.now();
    let noteAt = (existing && existing.noteAt) || 0;
    if (text !== String((existing && existing.note) || "").trim()) {
      noteAt = text ? now : 0;
    }
    const pinned = !!(existing && existing.pinned);
    const row = {
      id: (existing && existing.id) || `${now.toString(36)}`,
      at: now,
      symbol: key,
      label: key.replace(/USDT$/i, ""),
      note: text,
      noteAt,
      exitedAt: 0,
      pinned,
      pinnedAt: (existing && existing.pinnedAt) || 0,
      order: 0,
    };
    const pinnedSource = pinned
      ? normalizePinnedSource(existing && existing.pinnedSource) || 'auto'
      : "";
    if (pinnedSource) row.pinnedSource = pinnedSource;
    next.unshift(row);
    return reindexNails(next);
  }

  function removeNail(list, symbol) {
    const key = nailSymbolKey(symbol);
    return reindexNails(
      normalizeNails(list).filter((item) => item.symbol !== key),
    );
  }

  function upsertNailsBatch(list, symbols, notesBySymbol) {
    const keys = [
      ...new Set(
        (symbols || [])
          .map((symbol) => nailSymbolKey(symbol))
          .filter(Boolean),
      ),
    ];
    if (!keys.length) return normalizeNails(list);
    const prev = normalizeNails(list);
    const existingMap = new Map(prev.map((item) => [item.symbol, item]));
    const rest = prev.filter((item) => !keys.includes(item.symbol));
    const now = Date.now();
    const notes =
      notesBySymbol && typeof notesBySymbol === "object" ? notesBySymbol : null;
    const added = keys.map((key, index) => {
      const existing = existingMap.get(key) || null;
      const hasMapped =
        !!notes && Object.prototype.hasOwnProperty.call(notes, key);
      const mappedNote = hasMapped ? String(notes[key] || "").trim() : null;
      const prevNote = (existing && existing.note) || "";
      const note = mappedNote != null ? mappedNote : prevNote;
      let noteAt = (existing && existing.noteAt) || 0;
      if (mappedNote != null && mappedNote !== prevNote) {
        noteAt = mappedNote ? now : 0;
      }
      const pinned = !!(existing && existing.pinned);
      const row = {
        id: (existing && existing.id) || `${now.toString(36)}-${index}`,
        at: now,
        symbol: key,
        label: key.replace(/USDT$/i, ""),
        note,
        noteAt,
        exitedAt: 0,
        pinned,
        pinnedAt: (existing && existing.pinnedAt) || 0,
        order: 0,
      };
      const pinnedSource = pinned
        ? normalizePinnedSource(existing && existing.pinnedSource) || 'auto'
        : "";
      if (pinnedSource) row.pinnedSource = pinnedSource;
      return row;
    });
    return reindexNails([...added, ...rest]);
  }

  function removeNailsBatch(list, symbols) {
    const keys = new Set(
      (symbols || [])
        .map((symbol) => nailSymbolKey(symbol))
        .filter(Boolean),
    );
    if (!keys.size) return normalizeNails(list);
    return reindexNails(
      normalizeNails(list).filter((item) => !keys.has(item.symbol)),
    );
  }

  function setNailPinned(list, symbol, pinned) {
    const key = nailSymbolKey(symbol);
    if (!key) return normalizeNails(list);
    const want = !!pinned;
    let next = normalizeNails(list);
    const item = next.find((row) => row.symbol === key);
    if (!item) return next;
    next = next.filter((row) => row.symbol !== key);
    const updated = {
      ...item,
      pinned: want,
      pinnedAt: want ? Date.now() : 0,
    };
    // 方案 A：置顶一律标 auto（手动置顶也不留保护标记）；取消置顶清掉标记。
    if (want) {
      updated.pinnedSource = 'auto';
    } else {
      delete updated.pinnedSource;
    }
    if (want) {
      next.unshift(updated);
    } else {
      const firstUnpinned = next.findIndex((row) => !row.pinned);
      if (firstUnpinned < 0) next.push(updated);
      else next.splice(firstUnpinned, 0, updated);
    }
    return reindexNails(next);
  }

  function setNailsPinnedBatch(list, symbols, pinned) {
    const keys = [
      ...new Set(
        (symbols || [])
          .map((symbol) => nailSymbolKey(symbol))
          .filter(Boolean),
      ),
    ];
    if (!keys.length) return normalizeNails(list);
    let next = normalizeNails(list);
    for (const key of keys) {
      next = setNailPinned(next, key, pinned);
    }
    return next;
  }

  function reorderNails(list, fromSymbol, toSymbol) {
    const fromKey = nailSymbolKey(fromSymbol);
    const toKey = nailSymbolKey(toSymbol);
    if (!fromKey || !toKey || fromKey === toKey) return normalizeNails(list);
    const next = normalizeNails(list);
    const from = next.findIndex((item) => item.symbol === fromKey);
    const to = next.findIndex((item) => item.symbol === toKey);
    if (from < 0 || to < 0) return next;
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return reindexNails(next);
  }

  function markNailsExited(list, symbols) {
    const keys = new Set(
      (symbols || []).map((symbol) => nailSymbolKey(symbol)).filter(Boolean),
    );
    if (!keys.size) return normalizeNails(list);
    const now = Date.now();
    return normalizeNails(list).map((item) =>
      keys.has(item.symbol) ? { ...item, exitedAt: now } : item,
    );
  }

  function setNailNote(list, symbol, note, options = {}) {
    const key = nailSymbolKey(symbol);
    if (!key) return normalizeNails(list);
    const text = String(note || "")
      .trim()
      .slice(0, 40);
    const next = normalizeNails(list);
    const item = next.find((row) => row.symbol === key);
    if (!item) return next;
    const requestedNoteAt = Number(options.noteAt);
    const hasExplicitNoteAt =
      !!options &&
      Object.prototype.hasOwnProperty.call(options, "noteAt") &&
      Number.isFinite(requestedNoteAt) &&
      requestedNoteAt >= 0;
    const noteAt = text
      ? hasExplicitNoteAt
        ? requestedNoteAt
        : Date.now()
      : 0;
    // 允许「同文案、刷新 noteAt」（自动便签现价 / 重开观察）。
    if (
      item.note === text &&
      (!hasExplicitNoteAt || Number(item.noteAt) === noteAt)
    ) {
      return next;
    }
    return next.map((row) =>
      row.symbol === key ? { ...row, note: text, noteAt } : row,
    );
  }

  function normalizeBrowseMaskAt(raw) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function normalizeBrowseRevealed(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const seen = new Set();
    const out = [];
    list.forEach((item) => {
      const key = nailSymbolKey(item);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(key);
    });
    return out;
  }

  /** 用户手动删除的钉子：云函数补钉时跳过，直到再次手动钉入或新自动盯。 */
  function normalizeDismissedNails(raw) {
    return normalizeBrowseRevealed(raw);
  }

  function addDismissedNails(list, symbols) {
    const next = new Set(normalizeDismissedNails(list));
    (symbols || []).forEach((symbol) => {
      const key = nailSymbolKey(symbol);
      if (key) next.add(key);
    });
    return [...next];
  }

  function removeDismissedNails(list, symbols) {
    const drop = new Set(
      (symbols || []).map((symbol) => nailSymbolKey(symbol)).filter(Boolean),
    );
    if (!drop.size) return normalizeDismissedNails(list);
    return normalizeDismissedNails(list).filter((symbol) => !drop.has(symbol));
  }

  async function loadNailsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAILS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          nails: normalizeNails(current.data.nails),
          nailsUpdatedAt: Number.isFinite(Number(current.data.nailsUpdatedAt))
            ? Number(current.data.nailsUpdatedAt)
            : null,
          browseMaskAt: normalizeBrowseMaskAt(current.data.browseMaskAt),
          browseRevealed: normalizeBrowseRevealed(current.data.browseRevealed),
          dismissedNails: normalizeDismissedNails(current.data.dismissedNails),
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadNails via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          nails: normalizeNails(data.nails),
          nailsUpdatedAt: Number.isFinite(Number(data.nailsUpdatedAt))
            ? Number(data.nailsUpdatedAt)
            : null,
          browseMaskAt: normalizeBrowseMaskAt(data.browseMaskAt),
          browseRevealed: normalizeBrowseRevealed(data.browseRevealed),
          dismissedNails: normalizeDismissedNails(data.dismissedNails),
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadNails via commit-raw failed", error);
    }
    return {
      nails: [],
      nailsUpdatedAt: null,
      browseMaskAt: 0,
      browseRevealed: [],
      dismissedNails: [],
      source: "empty",
    };
  }

  async function patchNails(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAILS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          nails: [],
          nailsUpdatedAt: null,
          browseMaskAt: 0,
          browseRevealed: [],
          dismissedNails: [],
        };
        const nails = normalizeNails(base.nails);
        let nextList = nails;
        let nextBrowseMaskAt = normalizeBrowseMaskAt(base.browseMaskAt);
        let nextBrowseRevealed = normalizeBrowseRevealed(base.browseRevealed);
        let nextDismissedNails = normalizeDismissedNails(base.dismissedNails);
        if (typeof options.mutate === "function") {
          const result = options.mutate(nails.slice(), {
            browseMaskAt: nextBrowseMaskAt,
            browseRevealed: nextBrowseRevealed.slice(),
            dismissedNails: nextDismissedNails.slice(),
          });
          nextList = Array.isArray(result)
            ? result
            : result && result.list
              ? result.list
              : nails;
          if (result && !Array.isArray(result)) {
            if (result.browseMaskAt != null) {
              nextBrowseMaskAt = normalizeBrowseMaskAt(result.browseMaskAt);
            }
            if (result.browseRevealed != null) {
              nextBrowseRevealed = normalizeBrowseRevealed(
                result.browseRevealed,
              );
            }
            if (result.dismissedNails != null) {
              nextDismissedNails = normalizeDismissedNails(
                result.dismissedNails,
              );
            }
          }
        }
        if (
          options.browseMaskAt != null &&
          Number.isFinite(Number(options.browseMaskAt))
        ) {
          nextBrowseMaskAt = normalizeBrowseMaskAt(options.browseMaskAt);
        }
        if (options.browseRevealed != null) {
          nextBrowseRevealed = normalizeBrowseRevealed(options.browseRevealed);
        }
        if (options.dismissedNails != null) {
          nextDismissedNails = normalizeDismissedNails(options.dismissedNails);
        }
        const nextNails = serializeNails(nextList);
        const nextData = {
          nails: nextNails,
          nailsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
          browseMaskAt: nextBrowseMaskAt,
          browseRevealed: nextBrowseRevealed,
          dismissedNails: nextDismissedNails,
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update nails",
        });
        return {
          nails: nextNails,
          nailsUpdatedAt: nextData.nailsUpdatedAt,
          browseMaskAt: nextBrowseMaskAt,
          browseRevealed: nextBrowseRevealed,
          dismissedNails: nextDismissedNails,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存钉子失败");
  }

  function nailGreenNoticeId(item) {
    const symbol = nailSymbolKey(item && (item.symbol || item.id));
    const openTime = Number(item && item.openTime) || 0;
    const at = Number(item && item.at) || 0;
    if (!symbol || !openTime) return "";
    return `${symbol}:${openTime}:${at || openTime}`;
  }

  function normalizeNailGreenNotice(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = nailSymbolKey(item.symbol);
    if (!symbol) return null;
    const at = Number(item.at) || 0;
    const openTime = Number(item.openTime) || 0;
    const alertPrice = Number(item.alertPrice);
    if (!at || !openTime || !Number.isFinite(alertPrice) || alertPrice <= 0) {
      return null;
    }
    const label = item.label
      ? String(item.label).trim().slice(0, 32)
      : symbol.replace(/USDT$/i, "");
    const notifyPrice = Number(item.notifyPrice);
    return {
      id: item.id ? String(item.id) : nailGreenNoticeId({ symbol, openTime, at }),
      symbol,
      label,
      at,
      openTime,
      alertPrice,
      notifyPrice:
        Number.isFinite(notifyPrice) && notifyPrice > 0 ? notifyPrice : 0,
      noteAt: Number(item.noteAt) || 0,
      interval: item.interval ? String(item.interval) : "4h",
    };
  }

  function normalizeNailGreenNotices(raw) {
    const cutoff = Date.now() - NAIL_GREEN_NOTICES_TTL_MS;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw && raw.items)
        ? raw.items
        : [];
    const seen = new Set();
    const out = [];
    list
      .map(normalizeNailGreenNotice)
      .filter((item) => item && item.at >= cutoff)
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .forEach((item) => {
        // 同一币只留最新一条（已按 at 降序）。
        const key = String(item.symbol || "").toUpperCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(item);
      });
    return out;
  }

  function serializeNailGreenNotices(list, readAt) {
    return {
      updatedAt: Date.now(),
      readAt: Number.isFinite(Number(readAt)) && Number(readAt) > 0
        ? Number(readAt)
        : 0,
      items: normalizeNailGreenNotices(list),
    };
  }

  function countUnreadNailGreenNotices(list, readAt) {
    const read = Number(readAt) || 0;
    return normalizeNailGreenNotices(list).filter((item) => item.at > read)
      .length;
  }

  async function loadNailGreenNoticesRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path =
      (options && options.path) || NAIL_GREEN_NOTICES_PATH;
    const force = !!(options && options.force);
    // 强制刷新：先钉最新 commit 再读，避开 Contents /main 偶发旧副本。
    if (force) {
      try {
        const commitSha = await getMainCommitSha({
          repo,
          token: options && options.token,
        });
        try {
          const current = await fetchJsonFile({
            repo,
            path,
            token: options && options.token,
            ref: commitSha,
          });
          if (current.data) {
            return {
              items: normalizeNailGreenNotices(
                current.data.items || current.data,
              ),
              readAt: Number(current.data.readAt) || 0,
              updatedAt: Number(current.data.updatedAt) || null,
              sha: current.sha,
              source: "api-commit",
              commitSha,
            };
          }
        } catch (error) {
          console.warn(
            "loadNailGreenNotices force api-commit failed, trying raw",
            error,
          );
        }
        const response = await fetchRawJsonByCommit({
          repo,
          path,
          commitSha,
        });
        if (response.ok) {
          const data = await response.json();
          return {
            items: normalizeNailGreenNotices(data.items || data),
            readAt: Number(data.readAt) || 0,
            updatedAt: Number(data.updatedAt) || null,
            sha: null,
            source: "raw-commit",
            commitSha,
          };
        }
      } catch (error) {
        console.warn("loadNailGreenNotices force path failed", error);
      }
    }
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          items: normalizeNailGreenNotices(current.data.items || current.data),
          readAt: Number(current.data.readAt) || 0,
          updatedAt: Number(current.data.updatedAt) || null,
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadNailGreenNotices via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          items: normalizeNailGreenNotices(data.items || data),
          readAt: Number(data.readAt) || 0,
          updatedAt: Number(data.updatedAt) || null,
          sha: null,
          source: "raw-commit",
          commitSha,
        };
      }
    } catch (error) {
      console.warn("loadNailGreenNotices via commit-raw failed", error);
    }
    return {
      items: [],
      readAt: 0,
      updatedAt: null,
      sha: null,
      source: "empty",
    };
  }

  function balanceNoticeId(item) {
    const symbol = nailSymbolKey(item && (item.symbol || item.id));
    const openTime = Number(item && item.openTime) || 0;
    const at = Number(item && item.at) || 0;
    if (!symbol || !at) return "";
    return `${symbol}:${openTime || at}:${at}`;
  }

  function normalizeBalanceNotice(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = nailSymbolKey(item.symbol);
    if (!symbol) return null;
    const at = Number(item.at) || 0;
    const pinPrice = Number(item.pinPrice);
    if (!(at > 0) || !(Number.isFinite(pinPrice) && pinPrice > 0)) return null;
    const kinds = Array.isArray(item.kinds)
      ? item.kinds.map(String).filter(Boolean)
      : [];
    const openTime = Number(item.openTime) || at;
    const alertPrice = Number(item.alertPrice);
    const notifyPrice = Number(item.notifyPrice);
    const firstRaw = Number(item.firstSeenAt);
    const firstSeenAt =
      Number.isFinite(firstRaw) && firstRaw > 0 ? firstRaw : at;
    const batchAt = Number(item.batchAt) || 0;
    const label = item.label
      ? String(item.label).trim().slice(0, 32)
      : symbol.replace(/USDT$/i, "");
    return {
      id: item.id ? String(item.id) : balanceNoticeId({ symbol, openTime, at }),
      symbol,
      label,
      kinds: kinds.length ? kinds : ["天平"],
      at,
      firstSeenAt,
      batchAt: batchAt > 0 ? batchAt : 0,
      openTime,
      pinPrice,
      pinnedAt: Number(item.pinnedAt) || 0,
      // 便签水位；无便签时为 0。
      alertPrice:
        Number.isFinite(alertPrice) && alertPrice > 0 ? alertPrice : 0,
      notifyPrice:
        Number.isFinite(notifyPrice) && notifyPrice > 0 ? notifyPrice : 0,
      noteAt: Number(item.noteAt) || 0,
      interval: item.interval ? String(item.interval) : "4h",
    };
  }

  function rebuildBalanceNoticeBatches(items) {
    const cutoff = Date.now() - BALANCE_NOTICES_TTL_MS;
    const byAt = {};
    (Array.isArray(items) ? items : []).forEach((item) => {
      if (!item || !item.symbol) return;
      const bat = Number(item.batchAt) || 0;
      if (!(bat >= cutoff)) return;
      const symbol = String(item.symbol).trim().toUpperCase();
      if (!symbol) return;
      if (!byAt[bat]) byAt[bat] = [];
      if (!byAt[bat].includes(symbol)) byAt[bat].push(symbol);
    });
    return Object.keys(byAt)
      .map((key) => Number(key))
      .filter((at) => at > 0)
      .sort((a, b) => b - a)
      .map((at) => ({
        at,
        count: byAt[at].length,
        symbols: byAt[at].slice().sort(),
      }))
      .filter((row) => row.count > 0);
  }

  function normalizeBalanceNotices(raw) {
    const cutoff = Date.now() - BALANCE_NOTICES_TTL_MS;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw && raw.items)
        ? raw.items
        : [];
    const normalized = list
      .map(normalizeBalanceNotice)
      .filter((item) => item && item.at >= cutoff);
    // 同币取最早 firstSeenAt；保留较大 batchAt（最新企微批次）。
    const firstBySymbol = {};
    const batchBySymbol = {};
    normalized.forEach((item) => {
      const key = String(item.symbol || "").toUpperCase();
      if (!key) return;
      const first = Number(item.firstSeenAt) || Number(item.at) || 0;
      if (first > 0 && (!firstBySymbol[key] || first < firstBySymbol[key])) {
        firstBySymbol[key] = first;
      }
      const bat = Number(item.batchAt) || 0;
      if (bat > 0 && (!batchBySymbol[key] || bat > batchBySymbol[key])) {
        batchBySymbol[key] = bat;
      }
    });
    const kindsBySymbol = {};
    normalized.forEach((item) => {
      const key = String(item.symbol || "").toUpperCase();
      if (!key) return;
      if (!kindsBySymbol[key]) kindsBySymbol[key] = [];
      (Array.isArray(item.kinds) ? item.kinds : []).forEach((k) => {
        const kind = String(k || "").trim();
        if (kind && !kindsBySymbol[key].includes(kind)) {
          kindsBySymbol[key].push(kind);
        }
      });
    });
    const seen = new Set();
    const out = [];
    normalized
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .forEach((item) => {
        const key = String(item.symbol || "").toUpperCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push({
          ...item,
          kinds:
            kindsBySymbol[key] && kindsBySymbol[key].length
              ? kindsBySymbol[key]
              : item.kinds,
          firstSeenAt: firstBySymbol[key] || item.firstSeenAt || item.at,
          batchAt: batchBySymbol[key] || item.batchAt || 0,
        });
      });
    return out;
  }

  function serializeBalanceNotices(list, readAt) {
    const items = normalizeBalanceNotices(list);
    return {
      updatedAt: Date.now(),
      readAt:
        Number.isFinite(Number(readAt)) && Number(readAt) > 0
          ? Number(readAt)
          : 0,
      items,
      batches: rebuildBalanceNoticeBatches(items),
    };
  }

  function countUnreadBalanceNotices(list, readAt) {
    const read = Number(readAt) || 0;
    return normalizeBalanceNotices(list).filter((item) => item.at > read)
      .length;
  }

  async function loadBalanceNoticesRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BALANCE_NOTICES_PATH;
    const force = !!(options && options.force);
    const pack = (data, sha, source, commitSha) => ({
      items: normalizeBalanceNotices(data && (data.items || data)),
      readAt: Number(data && data.readAt) || 0,
      updatedAt: Number(data && data.updatedAt) || null,
      sha: sha || null,
      source,
      commitSha: commitSha || null,
    });
    if (force) {
      try {
        const commitSha = await getMainCommitSha({
          repo,
          token: options && options.token,
        });
        try {
          const current = await fetchJsonFile({
            repo,
            path,
            token: options && options.token,
            ref: commitSha,
          });
          if (current.data) {
            return pack(current.data, current.sha, "api-commit", commitSha);
          }
        } catch (error) {
          console.warn(
            "loadBalanceNotices force api-commit failed, trying raw",
            error,
          );
        }
        const response = await fetchRawJsonByCommit({
          repo,
          path,
          commitSha,
        });
        if (response.ok) {
          return pack(await response.json(), null, "raw-commit", commitSha);
        }
      } catch (error) {
        console.warn("loadBalanceNotices force path failed", error);
      }
    }
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return pack(current.data, current.sha, "api");
      }
    } catch (error) {
      console.warn("loadBalanceNotices via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        return pack(await response.json(), null, "raw-commit", commitSha);
      }
    } catch (error) {
      console.warn("loadBalanceNotices via commit-raw failed", error);
    }
    return {
      items: [],
      readAt: 0,
      updatedAt: null,
      sha: null,
      source: "empty",
    };
  }

  async function patchBalanceNotices(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BALANCE_NOTICES_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || { items: [], readAt: 0 };
        const items = normalizeBalanceNotices(base.items || base);
        const readAt = Number(base.readAt) || 0;
        const mutated =
          typeof options.mutate === "function"
            ? options.mutate(items, { readAt })
            : null;
        const nextItems = normalizeBalanceNotices(
          mutated && mutated.items != null ? mutated.items : items,
        );
        const nextReadAt =
          mutated && mutated.readAt != null
            ? Number(mutated.readAt) || 0
            : readAt;
        const nextData = serializeBalanceNotices(nextItems, nextReadAt);
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message:
            (options && options.message) || "Update balance/straight notices",
        });
        return {
          items: nextItems,
          readAt: nextReadAt,
          updatedAt: nextData.updatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error && error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存天平/直拉通知失败");
  }

  function emptyOverlookState() {
    return { updatedAt: 0, items: [] };
  }

  function normalizeOverlookItem(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = String(item.symbol || "")
      .trim()
      .toUpperCase();
    const pinnedAt = Number(item.pinnedAt) || 0;
    const pinPrice = Number(item.pinPrice);
    if (!symbol || !(pinnedAt > 0)) return null;
    if (!Number.isFinite(pinPrice) || !(pinPrice > 0)) return null;
    const overPct = Number(item.overPct);
    const tier =
      item.tier === "strong" || item.tier === "weak"
        ? item.tier
        : Number.isFinite(overPct) && overPct >= OVERLOOK_STRONG_PCT
          ? "strong"
          : "weak";
    return {
      symbol,
      class: "overlook",
      tier,
      pinnedAt,
      pinPrice,
      priorHigh: Number(item.priorHigh) || 0,
      overPct: Number.isFinite(overPct) ? overPct : 0,
      openVsPriorPct: Number(item.openVsPriorPct),
      pinVsOpenPct: Number(item.pinVsOpenPct),
      detectedAt: Number(item.detectedAt) || pinnedAt,
    };
  }

  function normalizeOverlookState(raw) {
    const empty = emptyOverlookState();
    if (!raw || typeof raw !== "object") return empty;
    const cutoff = Date.now() - OVERLOOK_TTL_MS;
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .map(normalizeOverlookItem)
      .filter(Boolean)
      .filter((row) => (Number(row.detectedAt) || 0) >= cutoff)
      .sort((a, b) => (b.detectedAt || 0) - (a.detectedAt || 0));
    return {
      updatedAt: Number(raw.updatedAt) || 0,
      items,
    };
  }

  function countUnreadOverlook(items, seenAt, opts) {
    const read = Number(seenAt) || 0;
    const strongOnly = !!(opts && opts.strongOnly);
    return (Array.isArray(items) ? items : []).filter((row) => {
      if (!row) return false;
      if (strongOnly && row.tier !== "strong") return false;
      return (Number(row.detectedAt) || 0) > read;
    }).length;
  }

  async function loadOverlookRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || OVERLOOK_PATH;
    const force = !!(options && options.force);
    const pack = (data, sha, source, commitSha) => ({
      state: normalizeOverlookState(data),
      sha: sha || null,
      source,
      commitSha: commitSha || null,
    });
    if (force) {
      try {
        const commitSha = await getMainCommitSha({
          repo,
          token: options && options.token,
        });
        try {
          const current = await fetchJsonFile({
            repo,
            path,
            token: options && options.token,
            ref: commitSha,
          });
          if (current.data) {
            return pack(current.data, current.sha, "api-commit", commitSha);
          }
        } catch (error) {
          console.warn(
            "loadOverlook force api-commit failed, trying raw",
            error,
          );
        }
        const response = await fetchRawJsonByCommit({
          repo,
          path,
          commitSha,
        });
        if (response.ok) {
          return pack(await response.json(), null, "raw-commit", commitSha);
        }
      } catch (error) {
        console.warn("loadOverlook force path failed", error);
      }
    }
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return pack(current.data, current.sha, "api");
      }
    } catch (error) {
      console.warn("loadOverlook via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        return pack(await response.json(), null, "raw-commit", commitSha);
      }
    } catch (error) {
      console.warn("loadOverlook via commit-raw failed", error);
    }
    return {
      state: emptyOverlookState(),
      sha: null,
      source: "empty",
    };
  }

  async function patchNailGreenNotices(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path =
      (options && options.path) || NAIL_GREEN_NOTICES_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || { items: [], readAt: 0 };
        const items = normalizeNailGreenNotices(base.items || base);
        const readAt = Number(base.readAt) || 0;
        const mutated =
          typeof options.mutate === "function"
            ? options.mutate(items, { readAt })
            : null;
        const nextItems = normalizeNailGreenNotices(
          mutated && mutated.items != null ? mutated.items : items,
        );
        const nextReadAt =
          mutated && mutated.readAt != null
            ? Number(mutated.readAt) || 0
            : readAt;
        const nextData = serializeNailGreenNotices(nextItems, nextReadAt);
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update nail green notices",
        });
        return {
          items: nextData.items,
          readAt: nextData.readAt,
          updatedAt: nextData.updatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存钉子通知失败");
  }

  function nailDailyResetZonedParts(ms, timeZone) {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = {};
    for (const part of dtf.formatToParts(new Date(ms))) {
      if (part.type !== "literal") parts[part.type] = part.value;
    }
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour: Number(parts.hour),
      minute: Number(parts.minute),
      second: Number(parts.second),
    };
  }

  function nailDailyResetDayKey(ms, timeZone) {
    const p = nailDailyResetZonedParts(ms, timeZone);
    const pad = (n) => String(n).padStart(2, "0");
    return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  }

  function nailDailyResetStartOfDayMs(dayKey, timeZone) {
    const match = String(dayKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return 0;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    let utc = Date.UTC(year, month - 1, day, 0, 0, 0);
    for (let i = 0; i < 4; i += 1) {
      const asZone = nailDailyResetZonedParts(utc, timeZone);
      const asUtc = Date.UTC(
        asZone.year,
        asZone.month - 1,
        asZone.day,
        asZone.hour,
        asZone.minute,
        asZone.second,
      );
      const wanted = Date.UTC(year, month - 1, day, 0, 0, 0);
      utc += wanted - asUtc;
    }
    return utc;
  }

  /** 下一次北京时间 0:00（Asia/Shanghai）重置时刻。 */
  function nextNailDailyResetAt(nowMs, timeZone) {
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const tz = timeZone || "Asia/Shanghai";
    const todayStart = nailDailyResetStartOfDayMs(
      nailDailyResetDayKey(now, tz),
      tz,
    );
    if (!(todayStart > 0)) return 0;
    if (now < todayStart) return todayStart;
    return todayStart + 24 * 60 * 60 * 1000;
  }

  function normalizeNailDailyReset(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const postDismissed =
      Number(data.postPromptDismissedAt) ||
      Number(data.promptDismissedAt) ||
      0;
    return {
      resetDay: String(data.resetDay || "").trim(),
      resetAt: Number(data.resetAt) || 0,
      updatedCount: Number(data.updatedCount) || 0,
      skippedPinned: Number(data.skippedPinned) || 0,
      skippedNoPrice: Number(data.skippedNoPrice) || 0,
      prePromptDismissedAt: Number(data.prePromptDismissedAt) || 0,
      postPromptDismissedAt: postDismissed,
      promptWindowMs:
        Number(data.promptWindowMs) > 0
          ? Number(data.promptWindowMs)
          : NAIL_DAILY_RESET_PROMPT_MS,
      tz: String(data.tz || "Asia/Shanghai"),
      updatedAt: Number(data.updatedAt) || 0,
    };
  }

  function serializeNailDailyReset(state) {
    const next = normalizeNailDailyReset(state);
    return {
      ...next,
      updatedAt: Date.now(),
    };
  }

  /**
   * 重置前 2h（北京时间 22:00–0:00）：提醒置顶。
   * 返回 'pre' | 'post' | null。
   */
  function nailDailyResetPromptKind(state, nowMs) {
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const data = normalizeNailDailyReset(state);
    const windowMs =
      Number(data.promptWindowMs) > 0
        ? Number(data.promptWindowMs)
        : NAIL_DAILY_RESET_PROMPT_MS;
    const upcoming = nextNailDailyResetAt(now, data.tz);
    if (
      upcoming > 0 &&
      now >= upcoming - windowMs &&
      now < upcoming &&
      Number(data.prePromptDismissedAt) < upcoming
    ) {
      return "pre";
    }
    const resetAt = Number(data.resetAt) || 0;
    if (
      resetAt > 0 &&
      now >= resetAt &&
      Number(data.postPromptDismissedAt) < resetAt
    ) {
      return "post";
    }
    return null;
  }

  function shouldShowNailDailyResetPrompt(state, nowMs) {
    return !!nailDailyResetPromptKind(state, nowMs);
  }

  async function loadNailDailyResetRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAIL_DAILY_RESET_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          ...normalizeNailDailyReset(current.data),
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadNailDailyReset via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          ...normalizeNailDailyReset(data),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadNailDailyReset via commit-raw failed", error);
    }
    return {
      ...normalizeNailDailyReset(null),
      sha: null,
      source: "empty",
    };
  }

  async function patchNailDailyReset(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAIL_DAILY_RESET_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeNailDailyReset(current.data);
        const mutated =
          typeof options.mutate === "function"
            ? options.mutate({ ...base })
            : null;
        const nextData = serializeNailDailyReset(
          mutated && typeof mutated === "object" ? mutated : base,
        );
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update nail daily reset",
        });
        return nextData;
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存钉子每日重置状态失败");
  }

  function normalizeNotesRankSnap(item) {
    if (!item || typeof item !== "object") return null;
    const at = Number(item.at) || 0;
    const symbols = [
      ...new Set(
        (Array.isArray(item.symbols) ? item.symbols : [])
          .map((symbol) => String(symbol || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (!at || !symbols.length) return null;
    return { at, symbols };
  }

  function normalizeNotesRankSnaps(raw) {
    const cutoff = Date.now() - NOTES_RANK_SNAPS_TTL_MS;
    if (!Array.isArray(raw)) return [];
    return raw
      .map(normalizeNotesRankSnap)
      .filter((item) => item && item.at >= cutoff)
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, NOTES_RANK_SNAPS_MAX);
  }

  function serializeNotesRankSnaps(list) {
    return normalizeNotesRankSnaps(list).map((item) => ({
      at: item.at,
      symbols: item.symbols.slice(),
    }));
  }

  function appendNotesRankSnap(list, symbols, at) {
    const ts = Number(at) || Date.now();
    const nextSymbols = [
      ...new Set(
        (symbols || [])
          .map((symbol) => String(symbol || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (!nextSymbols.length) return normalizeNotesRankSnaps(list);
    return normalizeNotesRankSnaps([
      { at: ts, symbols: nextSymbols },
      ...(list || []),
    ]);
  }

  function compareNotesRankSnaps(prev, curr) {
    const prevSymbols = Array.isArray(prev && prev.symbols) ? prev.symbols : [];
    const currSymbols = Array.isArray(curr && curr.symbols) ? curr.symbols : [];
    const prevRank = new Map();
    prevSymbols.forEach((symbol, index) => {
      const key = String(symbol || "")
        .trim()
        .toUpperCase();
      if (key && !prevRank.has(key)) prevRank.set(key, index + 1);
    });
    const currRank = new Map();
    currSymbols.forEach((symbol, index) => {
      const key = String(symbol || "")
        .trim()
        .toUpperCase();
      if (key && !currRank.has(key)) currRank.set(key, index + 1);
    });
    const added = [];
    const advanced = [];
    for (const [symbol, rank] of currRank) {
      if (!prevRank.has(symbol)) {
        added.push(symbol);
        continue;
      }
      const before = prevRank.get(symbol);
      if (Number.isFinite(before) && rank < before) advanced.push(symbol);
    }
    return { added, advanced };
  }

  async function loadNotesRankSnapsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NOTES_RANK_SNAPS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          snaps: normalizeNotesRankSnaps(current.data.snaps),
          snapsUpdatedAt: Number.isFinite(Number(current.data.snapsUpdatedAt))
            ? Number(current.data.snapsUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadNotesRankSnaps via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          snaps: normalizeNotesRankSnaps(data.snaps),
          snapsUpdatedAt: Number.isFinite(Number(data.snapsUpdatedAt))
            ? Number(data.snapsUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取排序快照 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadNotesRankSnaps via commit-raw failed", error);
    }
    return { snaps: [], snapsUpdatedAt: null, source: "empty" };
  }

  async function patchNotesRankSnaps(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NOTES_RANK_SNAPS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || { snaps: [], snapsUpdatedAt: null };
        const snaps = normalizeNotesRankSnaps(base.snaps);
        let nextList = snaps;
        if (typeof options.mutate === "function") {
          const result = options.mutate(snaps.slice());
          nextList = Array.isArray(result)
            ? result
            : result && result.list
              ? result.list
              : snaps;
        }
        const nextSnaps = serializeNotesRankSnaps(nextList);
        const nextData = {
          snaps: nextSnaps,
          snapsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update notes-rank snaps",
        });
        return {
          snaps: nextSnaps,
          snapsUpdatedAt: nextData.snapsUpdatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存排序快照失败");
  }

  function normalizeNotesRankSortKey(key) {
    const raw = String(key || "").trim();
    return NOTES_RANK_SORT_KEYS.has(raw)
      ? raw
      : NOTES_RANK_PREFS_DEFAULT.last;
  }

  function uniqueNotesRankSortKeys(keys) {
    const seen = new Set();
    const list = [];
    for (const raw of keys || []) {
      const key = normalizeNotesRankSortKey(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(key);
    }
    return list.length ? list : NOTES_RANK_PREFS_DEFAULT.keys.slice();
  }

  function normalizeNotesRankPrefs(raw) {
    const base =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const keys = uniqueNotesRankSortKeys(
      Array.isArray(base.keys) ? base.keys : NOTES_RANK_PREFS_DEFAULT.keys,
    );
    let last = normalizeNotesRankSortKey(
      base.last || NOTES_RANK_PREFS_DEFAULT.last,
    );
    if (!keys.includes(last)) last = keys[keys.length - 1];
    return {
      keys,
      last,
      updatedAt: Number.isFinite(Number(base.updatedAt))
        ? Number(base.updatedAt)
        : 0,
    };
  }

  function serializeNotesRankPrefs(prefs) {
    const next = normalizeNotesRankPrefs(prefs);
    return {
      keys: next.keys.slice(),
      last: next.last,
      updatedAt: next.updatedAt || Date.now(),
    };
  }

  async function loadNotesRankPrefsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NOTES_RANK_PREFS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          prefs: normalizeNotesRankPrefs(current.data),
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadNotesRankPrefs via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          prefs: normalizeNotesRankPrefs(data),
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取排序偏好 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadNotesRankPrefs via commit-raw failed", error);
    }
    return {
      prefs: normalizeNotesRankPrefs(NOTES_RANK_PREFS_DEFAULT),
      source: "default",
    };
  }

  async function patchNotesRankPrefs(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NOTES_RANK_PREFS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeNotesRankPrefs(
          current.data || NOTES_RANK_PREFS_DEFAULT,
        );
        let nextPrefs = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base, keys: base.keys.slice() });
          nextPrefs = normalizeNotesRankPrefs(result || base);
        }
        const nextData = serializeNotesRankPrefs({
          ...nextPrefs,
          updatedAt: Date.now(),
        });
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update notes-rank prefs",
        });
        return { prefs: nextData };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存排序偏好失败");
  }

  const FOCUS_PREFS_PATH = "watch-focus-prefs.json";
  const FOCUS_PREFS_DEFAULT = { rising: false, abovePin: false, updatedAt: 0 };

  function normalizeFocusPrefs(raw) {
    const d = { rising: false, abovePin: false, updatedAt: 0 };
    if (!raw || typeof raw !== "object") return d;
    d.rising = raw.rising === true;
    d.abovePin = raw.abovePin === true;
    d.updatedAt = Number(raw.updatedAt) || 0;
    return d;
  }

  async function loadFocusPrefsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FOCUS_PREFS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return { prefs: normalizeFocusPrefs(current.data), source: "api" };
      }
    } catch (error) {
      console.warn("loadFocusPrefs via API failed", error);
    }
    return { prefs: normalizeFocusPrefs(FOCUS_PREFS_DEFAULT), source: "default" };
  }

  async function patchFocusPrefs(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FOCUS_PREFS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeFocusPrefs(current.data || FOCUS_PREFS_DEFAULT);
        let nextPrefs = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base });
          nextPrefs = normalizeFocusPrefs(result || base);
        }
        const nextData = { ...nextPrefs, updatedAt: Date.now() };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update focus-zone prefs",
        });
        return { prefs: nextData };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存重点区偏好失败");
  }

  // —— 钉子分栏布局（显隐 + 顺序），跨设备共享 ——
  const NAIL_LAYOUT_PATH = "watch-nail-layout.json";
  const NAIL_SEGMENT_IDS = ["pinned", "focus", "autopin", "notice", "radar"];

  function normalizeNailLayout(raw) {
    const d = { order: [], hidden: [], updatedAt: 0 };
    if (!raw || typeof raw !== "object") {
      d.order = NAIL_SEGMENT_IDS.slice();
      return d;
    }
    const ids = new Set(NAIL_SEGMENT_IDS);
    const order = Array.isArray(raw.order) ? raw.order : [];
    const seen = new Set();
    order.forEach((id) => {
      const key = String(id || "").trim();
      if (ids.has(key) && !seen.has(key)) {
        seen.add(key);
        d.order.push(key);
      }
    });
    // 补齐缺失的分栏（按默认顺序追加）
    NAIL_SEGMENT_IDS.forEach((id) => {
      if (!seen.has(id)) d.order.push(id);
    });
    const hidden = Array.isArray(raw.hidden) ? raw.hidden : [];
    const hiddenSet = new Set();
    hidden.forEach((id) => {
      const key = String(id || "").trim();
      if (ids.has(key)) hiddenSet.add(key);
    });
    d.hidden = [...hiddenSet];
    d.updatedAt = Number(raw.updatedAt) || 0;
    return d;
  }

  async function loadNailLayoutRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAIL_LAYOUT_PATH;
    try {
      const current = await fetchJsonFile({ repo, path, token: options && options.token });
      if (current.data) {
        return { layout: normalizeNailLayout(current.data), source: "api" };
      }
    } catch (error) {
      console.warn("load nail layout via API failed", error);
    }
    return { layout: normalizeNailLayout(null), source: "default" };
  }

  async function patchNailLayout(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || NAIL_LAYOUT_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({ repo, path, token: options && options.token });
        const base = normalizeNailLayout(current.data);
        let next = base;
        if (typeof options.mutate === "function") {
          next = normalizeNailLayout(options.mutate({ ...base }) || base);
        }
        const nextData = { ...next, updatedAt: Date.now() };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update nail segment layout",
        });
        return { layout: nextData };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存分栏布局失败");
  }

  function normalizeAutopinSnapshot(raw) {
    const base = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const list = Array.isArray(base.symbols) ? base.symbols : [];
    const symbols = [
      ...new Set(
        list.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean),
      ),
    ];
    return { at: Number(base.at) || 0, symbols };
  }

  async function loadAutopinSnapshotRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || AUTOPIN_SNAPSHOT_PATH;
    // 404 由 fetchJsonFile 自然返回 { data: null, sha: null }；网络/服务端错误向上抛出。
    const current = await fetchJsonFile({
      repo,
      path,
      token: options && options.token,
    });
    return { data: normalizeAutopinSnapshot(current.data), sha: current.sha };
  }

  async function patchAutopinSnapshot(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || AUTOPIN_SNAPSHOT_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    const symbols = Array.isArray(options && options.symbols)
      ? [
          ...new Set(
            options.symbols.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean),
          ),
        ]
      : [];
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        let current = { data: normalizeAutopinSnapshot(null), sha: null };
        try {
          current = await fetchJsonFile({ repo, path, token: options && options.token });
        } catch (_) {
          current = { data: normalizeAutopinSnapshot(null), sha: null };
        }
        const nextData = { at: Date.now(), symbols };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "记录自动盯当前展示币种快照",
        });
        return { snapshot: nextData };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存自动盯快照失败");
  }

  function normalizeHomePref(value) {
    return String(value || "").trim().toLowerCase() === "nails"
      ? "nails"
      : "market";
  }

  function normalizeWatchPoolRank(raw) {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n)) return WATCH_POOL_RANK_DEFAULT;
    return Math.min(
      WATCH_POOL_RANK_MAX,
      Math.max(WATCH_POOL_RANK_MIN, n),
    );
  }

  function normalizeHomePrefs(raw) {
    const base =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return {
      home: normalizeHomePref(base.home),
      watchPoolRank: normalizeWatchPoolRank(
        base.watchPoolRank != null
          ? base.watchPoolRank
          : HOME_PREFS_DEFAULT.watchPoolRank,
      ),
      simFloatVisible:
        base.simFloatVisible === undefined
          ? HOME_PREFS_DEFAULT.simFloatVisible !== false
          : base.simFloatVisible !== false,
      updatedAt: Number.isFinite(Number(base.updatedAt))
        ? Number(base.updatedAt)
        : 0,
    };
  }

  function serializeHomePrefs(prefs) {
    const next = normalizeHomePrefs(prefs);
    return {
      home: next.home,
      watchPoolRank: next.watchPoolRank,
      simFloatVisible: next.simFloatVisible !== false,
      updatedAt: next.updatedAt || Date.now(),
    };
  }

  async function loadHomePrefsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || HOME_PREFS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          prefs: normalizeHomePrefs(current.data),
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadHomePrefs via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          prefs: normalizeHomePrefs(data),
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取首页偏好 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadHomePrefs via commit-raw failed", error);
    }
    return {
      prefs: normalizeHomePrefs(HOME_PREFS_DEFAULT),
      source: "default",
    };
  }

  async function patchHomePrefs(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || HOME_PREFS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeHomePrefs(current.data || HOME_PREFS_DEFAULT);
        let nextPrefs = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base });
          nextPrefs = normalizeHomePrefs(result || base);
        }
        const nextData = serializeHomePrefs({
          ...nextPrefs,
          updatedAt: Date.now(),
        });
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update home prefs",
        });
        return { prefs: nextData };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存首页偏好失败");
  }

  function normalizeActionLogEntry(item) {
    if (!item || typeof item !== "object") return null;
    const kind = String(item.kind || "").trim();
    const at = Number(item.at) || 0;
    const symbols = [
      ...new Set(
        (Array.isArray(item.symbols) ? item.symbols : [])
          .map((symbol) => String(symbol || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    ].sort();
    if (!kind || !symbols.length) return null;
    const entry = { at: at || Date.now(), kind, symbols };
    const price = Number(item.price);
    if (Number.isFinite(price) && price > 0) entry.price = price;
    return entry;
  }

  function actionLogIdentityKey(entry) {
    if (!entry) return "";
    const symbols = (Array.isArray(entry.symbols) ? entry.symbols : [])
      .map((symbol) => String(symbol || "").trim().toUpperCase())
      .filter(Boolean)
      .sort()
      .join(",");
    if (!symbols) return "";
    return `${Number(entry.at) || 0}|${String(entry.kind || "").trim()}|${symbols}`;
  }

  function actionLogEntryKey(entry) {
    if (!entry) return "";
    const base = actionLogIdentityKey(entry);
    if (!base) return "";
    const price =
      Number.isFinite(entry.price) && entry.price > 0
        ? String(entry.price)
        : "";
    return `${base}|${price}`;
  }

  function updateActionLogEntryPrice(list, identityKey, price) {
    const key = String(identityKey || "");
    const nextPrice = Number(price);
    if (!key || !Number.isFinite(nextPrice) || nextPrice <= 0) {
      return normalizeActionLog(list);
    }
    return normalizeActionLog(
      (list || []).map((entry) => {
        if (actionLogIdentityKey(entry) !== key) return entry;
        return { ...entry, price: nextPrice };
      }),
    );
  }

  function actionLogEntryTtlMs(kind, fallbackTtl) {
    const k = String(kind || "");
    if (ACTION_LOG_RANK_KINDS.has(k)) return ACTION_LOG_RANK_TTL_MS;
    return fallbackTtl;
  }

  function trimActionLogEntries(list, options) {
    const ttlMs =
      options && Number(options.ttlMs) > 0
        ? Number(options.ttlMs)
        : ACTION_LOG_TTL_MS;
    const max =
      options && Number(options.max) > 0 ? Number(options.max) : ACTION_LOG_MAX;
    const now = Date.now();
    const fresh = (Array.isArray(list) ? list : [])
      .filter((entry) => {
        const at = Number(entry && entry.at) || 0;
        const keepMs = actionLogEntryTtlMs(entry && entry.kind, ttlMs);
        return at >= now - keepMs;
      })
      .sort((a, b) => (b.at || 0) - (a.at || 0));
    if (fresh.length <= max) return fresh;
    const priority = [];
    const rest = [];
    for (const entry of fresh) {
      if (ACTION_LOG_PRIORITY_KINDS.has(String(entry.kind || ""))) {
        priority.push(entry);
      } else {
        rest.push(entry);
      }
    }
    if (priority.length >= max) return priority.slice(0, max);
    return [...priority, ...rest.slice(0, max - priority.length)].sort(
      (a, b) => (b.at || 0) - (a.at || 0),
    );
  }

  function normalizeActionLog(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const entry = normalizeActionLogEntry(item);
      if (!entry) continue;
      const key = actionLogEntryKey(entry);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return trimActionLogEntries(out);
  }

  function serializeActionLog(list) {
    return normalizeActionLog(list).map((item) => {
      const entry = {
        at: item.at,
        kind: item.kind,
        symbols: item.symbols.slice(),
      };
      if (Number.isFinite(item.price) && item.price > 0) {
        entry.price = item.price;
      }
      return entry;
    });
  }

  function mergeActionLogs(a, b) {
    return normalizeActionLog([...(a || []), ...(b || [])]);
  }

  /** True when local has at least one entry fingerprint not present remotely. */
  function hasLocalOnlyActionLogEntries(remote, local) {
    const seen = new Set();
    for (const item of remote || []) {
      const entry = normalizeActionLogEntry(item);
      if (!entry) continue;
      const key = actionLogEntryKey(entry);
      if (key) seen.add(key);
    }
    for (const item of local || []) {
      const entry = normalizeActionLogEntry(item);
      if (!entry) continue;
      const key = actionLogEntryKey(entry);
      if (key && !seen.has(key)) return true;
    }
    return false;
  }

  async function loadActionLogRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || ACTION_LOG_PATH;

    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          entries: normalizeActionLog(current.data.entries),
          entriesUpdatedAt: Number.isFinite(Number(current.data.entriesUpdatedAt))
            ? Number(current.data.entriesUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadActionLog via API failed, trying raw", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          entries: normalizeActionLog(data.entries),
          entriesUpdatedAt: Number.isFinite(Number(data.entriesUpdatedAt))
            ? Number(data.entriesUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取动作日志 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadActionLog via commit-raw failed", error);
    }

    return { entries: [], entriesUpdatedAt: null, source: "empty" };
  }

  async function patchActionLog(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || ACTION_LOG_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          entries: [],
          entriesUpdatedAt: null,
        };
        const entries = normalizeActionLog(base.entries);
        let nextList = entries;
        if (typeof options.mutate === "function") {
          const result = options.mutate(entries.slice());
          nextList = Array.isArray(result)
            ? result
            : result && result.list
              ? result.list
              : entries;
        }
        const nextEntries = trimActionLogEntries(serializeActionLog(nextList));
        const nextData = {
          entries: nextEntries,
          entriesUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update action log",
        });
        return {
          entries: nextEntries,
          entriesUpdatedAt: nextData.entriesUpdatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存动作日志失败");
  }

  function emptyTradePnl() {
    return { entries: [], pending: [], updatedAt: 0 };
  }

  function normalizeTradePnlRow(row) {
    if (!row || typeof row !== "object") return null;
    const symbol = normalizeHoldingsSymbol(row.symbol);
    if (!symbol || symbol === "USDT") return null;
    const pnl = Number(row.pnl);
    if (!Number.isFinite(pnl)) return null;
    const at = Number(row.at);
    const id = String(row.id || `${symbol}:${at}:${pnl}`);
    return {
      id,
      symbol,
      label: String(row.label || symbol.replace(/USDT$/i, "")),
      side: String(row.side || "sell"),
      quantity: Number(row.quantity) || 0,
      buyPrice: Number(row.buyPrice) || 0,
      sellPrice: Number(row.sellPrice) || 0,
      fee: Number(row.fee) || 0,
      pnl,
      at: Number.isFinite(at) && at > 0 ? at : 0,
      source: String(row.source || "manual"),
      ...(row.lotId ? { lotId: String(row.lotId) } : {}),
    };
  }

  function normalizeTradePnl(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const seen = new Set();
    const entries = [];
    (Array.isArray(data.entries) ? data.entries : []).forEach((row) => {
      const next = normalizeTradePnlRow(row);
      if (!next || seen.has(next.id)) return;
      seen.add(next.id);
      entries.push(next);
    });
    entries.sort((a, b) => b.at - a.at);
    const pending = [];
    const pendingSeen = new Set();
    (Array.isArray(data.pending) ? data.pending : []).forEach((row) => {
      const next = normalizeTradePnlRow(row);
      if (!next || pendingSeen.has(next.id) || seen.has(next.id)) return;
      pendingSeen.add(next.id);
      pending.push({
        ...next,
        pendingAt: Number(row.pendingAt) || next.at || Date.now(),
        pendingReason: String(row.pendingReason || "pnl-save-failed"),
      });
    });
    pending.sort((a, b) => b.pendingAt - a.pendingAt);
    return { entries, pending, updatedAt: Number(data.updatedAt) || 0 };
  }

  async function loadTradePnlRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || TRADE_PNL_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      return {
        state: normalizeTradePnl(current.data || emptyTradePnl()),
        sha: current.sha,
      };
    } catch (error) {
      return { state: emptyTradePnl(), sha: "", error };
    }
  }

  async function patchTradePnl(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || TRADE_PNL_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeTradePnl(current.data || emptyTradePnl());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate(base.entries.slice(), base);
          const list = Array.isArray(result)
            ? result
            : result && Array.isArray(result.entries)
              ? result.entries
              : result && result.skipWrite
                ? null
                : base.entries;
          if (!list) return { state: base, skipped: true };
          const pending =
            result && Array.isArray(result.pending)
              ? result.pending
              : base.pending;
          next = normalizeTradePnl({
            entries: list,
            pending,
            updatedAt: Date.now(),
          });
        }
        const nextData = { ...next, updatedAt: Date.now() };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update trade realized PnL",
        });
        return { state: normalizeTradePnl(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存交易盈亏记录失败");
  }

  function emptyCardEggs() {
    return {
      periodHigh: {},
      periodHighDismiss: {},
      fromHidden: {},
      fromHiddenDismiss: {},
      hiddenSnap: [],
      hiddenSnapSeeded: false,
    };
  }

  function normalizeCardEggs(raw) {
    const base = emptyCardEggs();
    if (!raw || typeof raw !== "object") return base;
    const asMap = (value) =>
      value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      periodHigh: asMap(raw.periodHigh),
      periodHighDismiss: asMap(raw.periodHighDismiss),
      fromHidden: asMap(raw.fromHidden),
      fromHiddenDismiss: asMap(raw.fromHiddenDismiss),
      hiddenSnap: Array.isArray(raw.hiddenSnap)
        ? raw.hiddenSnap.map(String)
        : [],
      hiddenSnapSeeded: !!raw.hiddenSnapSeeded,
    };
  }

  async function loadCardEggsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || CARD_EGGS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          eggs: normalizeCardEggs(current.data),
          eggsUpdatedAt: Number.isFinite(Number(current.data.eggsUpdatedAt))
            ? Number(current.data.eggsUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadCardEggs via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          eggs: normalizeCardEggs(data),
          eggsUpdatedAt: Number.isFinite(Number(data.eggsUpdatedAt))
            ? Number(data.eggsUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取卡片彩蛋 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadCardEggs via commit-raw failed", error);
    }
    return { eggs: emptyCardEggs(), eggsUpdatedAt: null, source: "empty" };
  }

  async function patchCardEggs(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || CARD_EGGS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeCardEggs(current.data || emptyCardEggs());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base });
          next = normalizeCardEggs(
            result && result.eggs ? result.eggs : result || base,
          );
        }
        const nextData = {
          ...next,
          eggsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update card eggs",
        });
        return {
          eggs: normalizeCardEggs(nextData),
          eggsUpdatedAt: nextData.eggsUpdatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存卡片彩蛋失败");
  }

  function emptyBreakHigh() {
    return {
      bases: {},
      lastCheckAt: 0,
      hits: [],
    };
  }

  function normalizeBreakHighHit(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = String(item.symbol || "")
      .trim()
      .toUpperCase();
    if (!symbol) return null;
    const base = Number(item.base);
    const price = Number(item.price);
    const at = Number(item.at) || 0;
    if (!Number.isFinite(base) || base <= 0) return null;
    if (!Number.isFinite(price) || price <= 0) return null;
    return {
      symbol,
      label: item.label
        ? String(item.label)
        : symbol.replace(/USDT$/i, ""),
      base,
      price,
      at,
      source: item.source ? String(item.source) : null,
    };
  }

  function normalizeBreakHighBase(item) {
    if (!item || typeof item !== "object") return null;
    const base = Number(item.base);
    if (!Number.isFinite(base) || base <= 0) return null;
    return {
      base,
      at: Number(item.at) || 0,
      noteAt: Number(item.noteAt) || 0,
      pinAt: Number(item.pinAt) || 0,
    };
  }

  function normalizeBreakHigh(raw) {
    const empty = emptyBreakHigh();
    if (!raw || typeof raw !== "object") return empty;
    const bases = {};
    const rawBases =
      raw.bases && typeof raw.bases === "object" && !Array.isArray(raw.bases)
        ? raw.bases
        : {};
    for (const [key, value] of Object.entries(rawBases)) {
      const symbol = String(key || "")
        .trim()
        .toUpperCase();
      const normalized = normalizeBreakHighBase(value);
      if (!symbol || !normalized) continue;
      bases[symbol] = normalized;
    }
    const hits = Array.isArray(raw.hits)
      ? raw.hits.map(normalizeBreakHighHit).filter(Boolean)
      : [];
    return {
      bases,
      lastCheckAt: Number(raw.lastCheckAt) || 0,
      hits,
    };
  }

  async function loadBreakHighRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BREAK_HIGH_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeBreakHigh(current.data),
          updatedAt: Number.isFinite(Number(current.data.updatedAt))
            ? Number(current.data.updatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadBreakHigh via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          state: normalizeBreakHigh(data),
          updatedAt: Number.isFinite(Number(data.updatedAt))
            ? Number(data.updatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取破点高 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadBreakHigh via commit-raw failed", error);
    }
    return { state: emptyBreakHigh(), updatedAt: null, source: "empty" };
  }

  async function patchBreakHigh(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BREAK_HIGH_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeBreakHigh(current.data || emptyBreakHigh());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base, bases: { ...base.bases } });
          if (result && result.skipWrite) {
            return {
              state: normalizeBreakHigh(result.state || base),
              updatedAt: Number(current.data && current.data.updatedAt) || null,
              skipped: true,
            };
          }
          next = normalizeBreakHigh(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update break-high",
        });
        return {
          state: normalizeBreakHigh(nextData),
          updatedAt: nextData.updatedAt,
          skipped: false,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存破点高失败");
  }

  function emptyFlatObserveInsights() {
    return {
      scoredAt: 0,
      potentialN: 0,
      trapN: 0,
      bySymbol: {},
    };
  }

  function emptyFlatObserve() {
    return {
      sessionAt: 0,
      lastSampleAt: 0,
      updatedAt: 0,
      entries: {},
      insights: emptyFlatObserveInsights(),
    };
  }

  function normalizeFlatObserveInsightRow(raw, symbolHint) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = nailSymbolKey(raw.symbol || symbolHint);
    if (!symbol) return null;
    const tag = String(raw.tag || "");
    if (!["potential", "trap", "thin", "neutral"].includes(tag)) return null;
    const reasons = Array.isArray(raw.reasons)
      ? raw.reasons
          .map((x) => String(x || "").trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];
    return {
      symbol,
      tag,
      reasons,
      enterGain: Number.isFinite(Number(raw.enterGain))
        ? Number(raw.enterGain)
        : null,
      lastGain: Number.isFinite(Number(raw.lastGain))
        ? Number(raw.lastGain)
        : null,
      maxGain: Number.isFinite(Number(raw.maxGain))
        ? Number(raw.maxGain)
        : null,
      earlyHH: Number.isFinite(Number(raw.earlyHH))
        ? Number(raw.earlyHH)
        : null,
      earlyPull: Number.isFinite(Number(raw.earlyPull))
        ? Number(raw.earlyPull)
        : null,
      retain: Number.isFinite(Number(raw.retain)) ? Number(raw.retain) : null,
      dumpRepaired: raw.dumpRepaired === true,
      delayedLift: raw.delayedLift === true,
      lateLift: raw.lateLift === true,
    };
  }

  function normalizeFlatObserveInsights(raw) {
    const empty = emptyFlatObserveInsights();
    if (!raw || typeof raw !== "object") return empty;
    const bySymbol = {};
    const src =
      raw.bySymbol &&
      typeof raw.bySymbol === "object" &&
      !Array.isArray(raw.bySymbol)
        ? raw.bySymbol
        : {};
    Object.keys(src).forEach((key) => {
      const row = normalizeFlatObserveInsightRow(src[key], key);
      if (row) bySymbol[row.symbol] = row;
    });
    let potentialN = 0;
    let trapN = 0;
    Object.keys(bySymbol).forEach((key) => {
      if (bySymbol[key].tag === "potential") potentialN += 1;
      else if (bySymbol[key].tag === "trap") trapN += 1;
    });
    return {
      scoredAt: Number(raw.scoredAt) || 0,
      potentialN,
      trapN,
      bySymbol,
    };
  }

  function normalizeFlatObserveSample(raw) {
    if (!raw || typeof raw !== "object") return null;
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

  function normalizeFlatObserveEntry(raw, symbolHint) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = nailSymbolKey(raw.symbol || symbolHint);
    if (!symbol) return null;
    const enteredAt = Number(raw.enteredAt) || 0;
    if (!(enteredAt > 0)) return null;
    const samples = (Array.isArray(raw.samples) ? raw.samples : [])
      .map(normalizeFlatObserveSample)
      .filter(Boolean)
      .sort((a, b) => a.at - b.at)
      .slice(-FLAT_OBSERVE_SAMPLES_MAX);
    const note = Number(raw.note);
    return {
      symbol,
      enteredAt,
      enterGain: Number.isFinite(Number(raw.enterGain))
        ? Number(raw.enterGain)
        : null,
      note: Number.isFinite(note) && note > 0 ? note : null,
      noteAt: Number(raw.noteAt) || 0,
      samples,
    };
  }

  function normalizeFlatObserve(raw) {
    const empty = emptyFlatObserve();
    if (!raw || typeof raw !== "object") return empty;
    const entries = {};
    const src =
      raw.entries &&
      typeof raw.entries === "object" &&
      !Array.isArray(raw.entries)
        ? raw.entries
        : {};
    Object.keys(src).forEach((key) => {
      const row = normalizeFlatObserveEntry(src[key], key);
      if (row) entries[row.symbol] = row;
    });
    return {
      sessionAt: Number(raw.sessionAt) || 0,
      lastSampleAt: Number(raw.lastSampleAt) || 0,
      updatedAt: Number(raw.updatedAt) || 0,
      entries,
      insights: normalizeFlatObserveInsights(raw.insights),
    };
  }

  async function loadFlatObserveRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_OBSERVE_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeFlatObserve(current.data),
          sha: current.sha || null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadFlatObserve via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        return {
          state: normalizeFlatObserve(await response.json()),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadFlatObserve via commit-raw failed", error);
    }
    return { state: emptyFlatObserve(), sha: null, source: "empty" };
  }

  async function patchFlatObserve(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_OBSERVE_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeFlatObserve(
          current.data || emptyFlatObserve(),
        );
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            entries: { ...base.entries },
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeFlatObserve(result.state || base),
              skipped: true,
            };
          }
          next = normalizeFlatObserve(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update flat observe",
        });
        return { state: normalizeFlatObserve(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存平简观察区失败");
  }

  function emptyFlatObserveArchive() {
    return {
      updatedAt: 0,
      minGain: FLAT_OBSERVE_ARCHIVE_MIN_GAIN,
      maxSessions: FLAT_OBSERVE_ARCHIVE_MAX_SESSIONS,
      sessions: [],
    };
  }

  function normalizeFlatObserveArchiveEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = nailSymbolKey(raw.symbol);
    if (!symbol) return null;
    const samples = (Array.isArray(raw.samples) ? raw.samples : [])
      .map(normalizeFlatObserveSample)
      .filter(Boolean)
      .sort((a, b) => a.at - b.at)
      .slice(-FLAT_OBSERVE_SAMPLES_MAX);
    if (!samples.length) return null;
    const gains = samples.map((s) => Number(s.gain)).filter(Number.isFinite);
    if (!gains.length) return null;
    let peakI = 0;
    for (let i = 1; i < gains.length; i += 1) {
      if (gains[i] > gains[peakI]) peakI = i;
    }
    const firstGain = gains[0];
    const lastGain = gains[gains.length - 1];
    const maxGain = gains[peakI];
    const earlyN = Math.min(4, gains.length);
    const earlyGains = gains.slice(0, earlyN);
    let earlyHigherHighs = 0;
    let prev = -Infinity;
    for (let i = 0; i < earlyN; i += 1) {
      if (gains[i] > prev) {
        earlyHigherHighs += 1;
        prev = gains[i];
      } else break;
    }
    const t0 = samples[0].at;
    let minutesTo15 = null;
    for (let i = 0; i < gains.length; i += 1) {
      if (gains[i] >= 0.15) {
        minutesTo15 = Math.round(((samples[i].at - t0) / 60000) * 10) / 10;
        break;
      }
    }
    const enterGain = Number(raw.enterGain);
    const note = Number(raw.note);
    return {
      symbol,
      enteredAt: Number(raw.enteredAt) || samples[0].at || 0,
      enterGain: Number.isFinite(enterGain) ? enterGain : null,
      note: Number.isFinite(note) && note > 0 ? note : null,
      noteAt: Number(raw.noteAt) || 0,
      sampleN: samples.length,
      firstGain,
      lastGain,
      maxGain,
      maxAt: samples[peakI].at,
      minutesTo15,
      earlyGains,
      earlyHigherHighs,
      retainFromPeak: maxGain > 0 ? lastGain / maxGain : 0,
      samples,
    };
  }

  function normalizeFlatObserveArchiveSession(raw) {
    if (!raw || typeof raw !== "object") return null;
    const sessionAt = Number(raw.sessionAt) || 0;
    if (!(sessionAt > 0)) return null;
    const entries = (Array.isArray(raw.entries) ? raw.entries : [])
      .map(normalizeFlatObserveArchiveEntry)
      .filter(Boolean)
      .sort((a, b) => b.maxGain - a.maxGain)
      .slice(0, FLAT_OBSERVE_ARCHIVE_MAX_ENTRIES);
    return {
      sessionAt,
      closedAt: Number(raw.closedAt) || 0,
      source: String(raw.source || "flat-simplify"),
      entryCount: Number(raw.entryCount) || 0,
      kept: entries.length,
      entries,
    };
  }

  function normalizeFlatObserveArchive(raw) {
    const empty = emptyFlatObserveArchive();
    if (!raw || typeof raw !== "object") return empty;
    const minGain = Number(raw.minGain);
    const maxSessions = Number(raw.maxSessions);
    const sessions = (Array.isArray(raw.sessions) ? raw.sessions : [])
      .map(normalizeFlatObserveArchiveSession)
      .filter(Boolean)
      .sort((a, b) => b.sessionAt - a.sessionAt)
      .slice(
        0,
        Number.isFinite(maxSessions) && maxSessions > 0
          ? Math.floor(maxSessions)
          : FLAT_OBSERVE_ARCHIVE_MAX_SESSIONS,
      );
    return {
      updatedAt: Number(raw.updatedAt) || 0,
      minGain:
        Number.isFinite(minGain) && minGain > 0 ? minGain : empty.minGain,
      maxSessions:
        Number.isFinite(maxSessions) && maxSessions > 0
          ? Math.floor(maxSessions)
          : empty.maxSessions,
      sessions,
    };
  }

  /**
   * 从一轮观察区状态抽出签幅较好的币（默认 max/last ≥ 15%）+ 曲线特征字段。
   */
  function buildFlatObserveArchiveSession(observeState, options) {
    const opts = options || {};
    const state = normalizeFlatObserve(observeState);
    const minGain =
      Number.isFinite(Number(opts.minGain)) && Number(opts.minGain) > 0
        ? Number(opts.minGain)
        : FLAT_OBSERVE_ARCHIVE_MIN_GAIN;
    if (!(state.sessionAt > 0)) return null;
    const entries = [];
    Object.keys(state.entries || {}).forEach((key) => {
      const row = state.entries[key];
      if (!row) return;
      const packed = normalizeFlatObserveArchiveEntry(row);
      if (!packed) return;
      if (!(packed.maxGain >= minGain || packed.lastGain >= minGain)) return;
      entries.push(packed);
    });
    entries.sort((a, b) => b.maxGain - a.maxGain);
    const kept = entries.slice(0, FLAT_OBSERVE_ARCHIVE_MAX_ENTRIES);
    if (!kept.length) {
      return {
        sessionAt: state.sessionAt,
        closedAt: Number(opts.closedAt) || Date.now(),
        source: String(opts.source || "flat-simplify"),
        entryCount: Object.keys(state.entries || {}).length,
        kept: 0,
        entries: [],
      };
    }
    return {
      sessionAt: state.sessionAt,
      closedAt: Number(opts.closedAt) || Date.now(),
      source: String(opts.source || "flat-simplify"),
      entryCount: Object.keys(state.entries || {}).length,
      kept: kept.length,
      entries: kept,
    };
  }

  async function loadFlatObserveArchiveRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_OBSERVE_ARCHIVE_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeFlatObserveArchive(current.data),
          sha: current.sha || null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadFlatObserveArchive via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        return {
          state: normalizeFlatObserveArchive(await response.json()),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadFlatObserveArchive via commit-raw failed", error);
    }
    return { state: emptyFlatObserveArchive(), sha: null, source: "empty" };
  }

  async function patchFlatObserveArchive(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_OBSERVE_ARCHIVE_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeFlatObserveArchive(
          current.data || emptyFlatObserveArchive(),
        );
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            sessions: Array.isArray(base.sessions) ? [...base.sessions] : [],
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeFlatObserveArchive(result.state || base),
              skipped: true,
            };
          }
          next = normalizeFlatObserveArchive(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update flat observe archive",
        });
        return { state: normalizeFlatObserveArchive(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存平简观察归档失败");
  }

  /** 追加一轮会话；同 sessionAt 覆盖；保留最近 maxSessions 轮。 */
  async function appendFlatObserveArchiveSession(session, options) {
    const packed = normalizeFlatObserveArchiveSession(session);
    if (!packed) {
      return { state: emptyFlatObserveArchive(), skipped: true, kept: 0 };
    }
    const result = await patchFlatObserveArchive({
      ...(options || {}),
      message:
        (options && options.message) ||
        `Flat observe archive session ${packed.sessionAt}`,
      mutate: (state) => {
        const maxSessions =
          Number(state.maxSessions) > 0
            ? Number(state.maxSessions)
            : FLAT_OBSERVE_ARCHIVE_MAX_SESSIONS;
        const rest = (state.sessions || []).filter(
          (row) => Number(row.sessionAt) !== packed.sessionAt,
        );
        const sessions = [packed, ...rest]
          .sort((a, b) => b.sessionAt - a.sessionAt)
          .slice(0, maxSessions);
        return {
          ...state,
          minGain:
            Number(state.minGain) > 0
              ? Number(state.minGain)
              : FLAT_OBSERVE_ARCHIVE_MIN_GAIN,
          maxSessions,
          sessions,
        };
      },
    });
    return { ...result, kept: packed.kept };
  }

  function emptyFlatTrade() {
    return {
      quoteUsdt: 30,
      maxGain: 0.1,
      autoBuy: false,
      autoSell: false,
      position: null,
      pendingLedger: null,
      lastRunAt: 0,
      lastAction: "",
      lastError: "",
      lockUntil: 0,
      updatedAt: 0,
    };
  }

  function normalizeFlatTradePosition(raw) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = normalizeHoldingsSymbol(raw.symbol);
    const qty = Number(raw.qty);
    const costPrice = Number(raw.costPrice);
    if (!symbol || symbol === "USDT" || !(qty > 0) || !(costPrice > 0)) return null;
    return {
      symbol,
      qty,
      costPrice,
      quote: Number(raw.quote) > 0 ? Number(raw.quote) : 0,
      at: Number(raw.at) || 0,
      orderId: raw.orderId != null ? String(raw.orderId) : "",
      lotId: raw.lotId != null ? String(raw.lotId) : "",
      closing: raw.closing === true,
    };
  }

  function normalizeFlatTrade(raw) {
    const base = emptyFlatTrade();
    const data = raw && typeof raw === "object" ? raw : {};
    const quote = Number(data.quoteUsdt);
    const maxGain = Number(data.maxGain);
    return {
      quoteUsdt:
        Number.isFinite(quote) && quote >= 5 && quote <= 100000
          ? Math.round(quote * 100) / 100
          : base.quoteUsdt,
      maxGain:
        Number.isFinite(maxGain) && maxGain > 0 && maxGain <= 5
          ? maxGain
          : base.maxGain,
      autoBuy: data.autoBuy === true,
      autoSell: data.autoSell === true,
      position: normalizeFlatTradePosition(data.position),
      pendingLedger:
        data.pendingLedger && typeof data.pendingLedger === "object"
          ? data.pendingLedger
          : null,
      lastRunAt: Number(data.lastRunAt) || 0,
      lastAction: String(data.lastAction || ""),
      lastError: String(data.lastError || ""),
      lockUntil: Number(data.lockUntil) || 0,
      updatedAt: Number(data.updatedAt) || 0,
    };
  }

  async function loadFlatTradeRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_TRADE_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeFlatTrade(current.data),
          sha: current.sha || null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadFlatTrade via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        return {
          state: normalizeFlatTrade(await response.json()),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadFlatTrade via commit-raw failed", error);
    }
    return { state: emptyFlatTrade(), sha: null, source: "empty" };
  }

  async function patchFlatTrade(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || FLAT_TRADE_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeFlatTrade(current.data || emptyFlatTrade());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({ ...base });
          if (result && result.skipWrite) {
            return { state: normalizeFlatTrade(result.state || base), skipped: true };
          }
          next = normalizeFlatTrade(result && result.state ? result.state : result || base);
        }
        const nextData = { ...next, updatedAt: Date.now() };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update flat trade settings",
        });
        return { state: normalizeFlatTrade(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存自动交易设置失败");
  }

  function emptyHoldings() {
    return {
      updatedAt: 0,
      symbols: [],
      balances: {},
      entryPrices: {},
      entryLots: {},
      stopCancel: {},
      lastError: null,
    };
  }

  function normalizeHoldingsSymbol(raw) {
    let symbol = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    if (!symbol) return "";
    // 允许直接关注 USDT 余额（不是交易对）。
    if (symbol === "USDT") return "USDT";
    if (!symbol.endsWith("USDT")) symbol += "USDT";
    return symbol;
  }

  function newHoldingsLotId(symbol, at) {
    const ts = Number(at) || Date.now();
    return `${symbol}:${ts}:${Math.random().toString(36).slice(2, 8)}`;
  }

  function normalizeHoldingsEntryLots(raw) {
    const out = {};
    const src = raw && typeof raw === "object" ? raw : {};
    Object.keys(src).forEach((key) => {
      const symbol = normalizeHoldingsSymbol(key);
      if (!symbol || symbol === "USDT") return;
      const list = Array.isArray(src[key]) ? src[key] : [];
      const lots = [];
      list.forEach((row) => {
        if (!row || typeof row !== "object") return;
        const qty = Number(row.qty);
        const price = Number(row.price);
        if (!(qty > 0) || !(price > 0)) return;
        lots.push({
          id: String(row.id || newHoldingsLotId(symbol, row.at)),
          qty,
          price,
          at: Number(row.at) || 0,
          source: String(row.source || "manual"),
        });
      });
      lots.sort((a, b) => (a.at || 0) - (b.at || 0));
      if (lots.length) out[symbol] = lots;
    });
    return out;
  }

  function lotsVwapOf(lots) {
    let qty = 0;
    let cost = 0;
    (Array.isArray(lots) ? lots : []).forEach((lot) => {
      const q = Number(lot && lot.qty);
      const p = Number(lot && lot.price);
      if (!(q > 0) || !(p > 0)) return;
      qty += q;
      cost += q * p;
    });
    if (!(qty > 0)) return null;
    return cost / qty;
  }

  function lotsTotalQtyOf(lots) {
    return (Array.isArray(lots) ? lots : []).reduce((sum, lot) => {
      const q = Number(lot && lot.qty);
      return sum + (q > 0 ? q : 0);
    }, 0);
  }

  function unrealizedPnlOfLots(lots, spot) {
    const px = Number(spot);
    if (!(px > 0)) return null;
    let usdt = 0;
    let cost = 0;
    let any = false;
    (Array.isArray(lots) ? lots : []).forEach((lot) => {
      const q = Number(lot && lot.qty);
      const p = Number(lot && lot.price);
      if (!(q > 0) || !(p > 0)) return;
      any = true;
      usdt += (px - p) * q;
      cost += p * q;
    });
    if (!any) return null;
    const pct = cost > 0 ? (usdt / cost) * 100 : null;
    return { usdt, pct };
  }

  function migrateEntryLotsFromPrices(entryLots, entryPrices, balances) {
    const next = { ...(entryLots || {}) };
    const prices = entryPrices && typeof entryPrices === "object" ? entryPrices : {};
    const bals = balances && typeof balances === "object" ? balances : {};
    Object.keys(prices).forEach((key) => {
      const symbol = normalizeHoldingsSymbol(key);
      if (!symbol || symbol === "USDT") return;
      if (next[symbol] && next[symbol].length) return;
      const row = prices[key];
      const price =
        row && typeof row === "object" ? Number(row.price) : Number(row);
      if (!(price > 0)) return;
      const asset = symbol.replace(/USDT$/i, "");
      const bal = bals[asset] || {};
      const qty = (Number(bal.free) || 0) + (Number(bal.locked) || 0);
      if (!(qty > 0)) return;
      const at =
        row && typeof row === "object" && Number(row.at) > 0
          ? Number(row.at)
          : Date.now();
      next[symbol] = [
        {
          id: newHoldingsLotId(symbol, at),
          qty,
          price,
          at,
          source:
            row && typeof row === "object" && row.source
              ? String(row.source)
              : "migrate",
        },
      ];
    });
    return next;
  }

  function syncEntryPriceFromLotsMap(entryPrices, symbol, lots, at, source) {
    const next = { ...(entryPrices || {}) };
    const vwap = lotsVwapOf(lots);
    if (!(vwap > 0)) {
      delete next[symbol];
      return next;
    }
    next[symbol] = {
      price: vwap,
      at: Number(at) || Date.now(),
      source: String(source || "lots-vwap"),
    };
    return next;
  }

  /**
   * lots 数量大于真实余额时，按 FIFO 从最旧 lot 裁掉多余量（只裁不补）。
   * 避免「账上有、钱包没有」的幽灵数量把浮盈抬高。
   * 阈值：超额 > 0.5% 或超额名义 > 1 USDT。
   *
   * 买入后余额常滞后数秒：lot.at >= balances[asset].at 的新 lot 视为 pending，
   * 不计入 excess、也不被裁。无 bal.at 时整币跳过，避免首次建仓被抹掉。
   */
  function reconcileLotsToBalance(entryLots, balances, entryPrices) {
    const bals = balances && typeof balances === "object" ? balances : {};
    let prices =
      entryPrices && typeof entryPrices === "object" ? { ...entryPrices } : {};
    const next = { ...(entryLots || {}) };
    const EXCESS_PCT = 0.005;
    const EXCESS_NOTIONAL_USDT = 1;
    Object.keys(next).forEach((symbol) => {
      const key = normalizeHoldingsSymbol(symbol);
      if (!key || key === "USDT") return;
      const list = Array.isArray(next[symbol])
        ? next[symbol].map((lot) => ({ ...lot }))
        : [];
      const lotsQty = lotsTotalQtyOf(list);
      if (!(lotsQty > 0)) {
        delete next[symbol];
        prices = syncEntryPriceFromLotsMap(
          prices,
          key,
          [],
          Date.now(),
          "lots-reconcile",
        );
        return;
      }
      const asset = key.replace(/USDT$/i, "");
      const bal = bals[asset] || {};
      const balAt = Number(bal.at) || 0;
      // 余额从未打过时间戳：无法区分「幽灵」与「刚买入未 sync」，跳过
      if (!(balAt > 0)) return;
      const balanceQty =
        (Number(bal.free) || 0) + (Number(bal.locked) || 0);
      const aged = [];
      list.forEach((lot) => {
        const lotAt = Number(lot && lot.at) || 0;
        const q = Number(lot && lot.qty) || 0;
        if (!(q > 0)) return;
        if (lotAt >= balAt) return;
        aged.push(lot);
      });
      const agedQty = lotsTotalQtyOf(aged);
      // excess 只看「余额快照已覆盖」的旧 lot；pending 新买不参与
      const excess = agedQty - Math.max(0, balanceQty);
      if (!(excess > 0)) return;
      const vwap =
        lotsVwapOf(list) ||
        (prices[key] && Number(prices[key].price)) ||
        0;
      const excessPct = excess / Math.max(agedQty, 1e-12);
      const excessNotional = vwap > 0 ? excess * vwap : Infinity;
      if (excessPct <= EXCESS_PCT && !(excessNotional > EXCESS_NOTIONAL_USDT)) {
        return;
      }
      let remain = excess;
      const trimmedAged = [];
      for (let i = 0; i < aged.length; i += 1) {
        const lot = aged[i];
        const q = Number(lot && lot.qty) || 0;
        if (!(q > 0)) continue;
        if (!(remain > 0)) {
          trimmedAged.push(lot);
          continue;
        }
        if (q <= remain + 1e-12) {
          remain -= q;
          continue;
        }
        trimmedAged.push({ ...lot, qty: q - remain });
        remain = 0;
      }
      const pendingLots = list.filter(
        (lot) => (Number(lot && lot.at) || 0) >= balAt,
      );
      const trimmed = trimmedAged.concat(pendingLots);
      trimmed.sort((a, b) => (a.at || 0) - (b.at || 0));
      if (trimmed.length) next[symbol] = trimmed;
      else delete next[symbol];
      prices = syncEntryPriceFromLotsMap(
        prices,
        key,
        trimmed,
        Date.now(),
        "lots-reconcile",
      );
    });
    return { entryLots: next, entryPrices: prices };
  }

  /** 买入加一笔 open lot，并回写 VWAP 到 entryPrices。 */
  function addBuyLotToHoldings(holdings, options) {
    const opts = options || {};
    const symbol = normalizeHoldingsSymbol(opts.symbol);
    const qty = Number(opts.qty);
    const price = Number(opts.price);
    const at = Number(opts.at) || Date.now();
    const source = String(opts.source || "buy");
    if (!symbol || symbol === "USDT" || !(qty > 0) || !(price > 0)) {
      return { holdings, lot: null, error: "bad-args" };
    }
    const base = holdings && typeof holdings === "object" ? { ...holdings } : emptyHoldings();
    const entryLots = normalizeHoldingsEntryLots(base.entryLots);
    const list = Array.isArray(entryLots[symbol])
      ? entryLots[symbol].slice()
      : [];
    const lot = {
      id: String(opts.id || newHoldingsLotId(symbol, at)),
      qty,
      price,
      at,
      source,
    };
    list.push(lot);
    list.sort((a, b) => (a.at || 0) - (b.at || 0));
    entryLots[symbol] = list;
    const entryPrices = syncEntryPriceFromLotsMap(
      base.entryPrices,
      symbol,
      list,
      at,
      source,
    );
    const symbols = Array.isArray(base.symbols) ? base.symbols.slice() : [];
    if (!symbols.includes(symbol)) symbols.push(symbol);
    const stopCancel =
      base.stopCancel && typeof base.stopCancel === "object"
        ? { ...base.stopCancel }
        : {};
    if (stopCancel[symbol]) delete stopCancel[symbol];
    return {
      holdings: {
        ...base,
        symbols,
        entryLots,
        entryPrices,
        stopCancel,
        updatedAt: at,
      },
      lot,
      error: null,
    };
  }

  /** FIFO 卖出；返回 realizedEntries 供 patchTradePnl。 */
  function consumeSellFifoFromHoldings(holdings, options) {
    const opts = options || {};
    const symbol = normalizeHoldingsSymbol(opts.symbol);
    let remain = Number(opts.qty);
    const sellPrice = Number(opts.sellPrice);
    const feeTotal = Number(opts.fee) || 0;
    const at = Number(opts.at) || Date.now();
    const source = String(opts.source || "sell");
    if (!symbol || symbol === "USDT" || !(remain > 0) || !(sellPrice > 0)) {
      return {
        holdings,
        realizedEntries: [],
        vwap: null,
        error: "bad-args",
      };
    }
    const base = holdings && typeof holdings === "object" ? { ...holdings } : emptyHoldings();
    const entryLots = normalizeHoldingsEntryLots(base.entryLots);
    let list = Array.isArray(entryLots[symbol])
      ? entryLots[symbol].slice()
      : [];
    if (!list.length) {
      const row =
        base.entryPrices && typeof base.entryPrices === "object"
          ? base.entryPrices[symbol]
          : null;
      const price = row && Number(row.price);
      if (price > 0) {
        list = [
          {
            id: newHoldingsLotId(symbol, row.at || at),
            qty: remain,
            price,
            at: Number(row.at) || at,
            source: String((row && row.source) || "entry"),
          },
        ];
      }
    }
    const sellQtyTotal = remain;
    const realizedEntries = [];
    const nextLots = [];
    for (let i = 0; i < list.length; i += 1) {
      const lot = list[i];
      if (!(remain > 0)) {
        nextLots.push(lot);
        continue;
      }
      const lotQty = Number(lot.qty);
      if (!(lotQty > 0)) continue;
      const take = Math.min(lotQty, remain);
      const feeSlice = sellQtyTotal > 0 ? (feeTotal * take) / sellQtyTotal : 0;
      const pnl = (sellPrice - lot.price) * take - feeSlice;
      realizedEntries.push({
        id: `${symbol}:${at}:${lot.id}:${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        label: symbol.replace(/USDT$/i, ""),
        side: "sell",
        quantity: take,
        buyPrice: lot.price,
        sellPrice,
        fee: feeSlice,
        pnl,
        at,
        source,
        lotId: lot.id,
      });
      remain -= take;
      const left = lotQty - take;
      if (left > 1e-12) nextLots.push({ ...lot, qty: left });
    }
    if (nextLots.length) entryLots[symbol] = nextLots;
    else delete entryLots[symbol];
    const entryPrices = syncEntryPriceFromLotsMap(
      base.entryPrices,
      symbol,
      nextLots,
      at,
      "lots-vwap",
    );
    return {
      holdings: {
        ...base,
        entryLots,
        entryPrices,
        updatedAt: at,
      },
      realizedEntries,
      vwap: lotsVwapOf(nextLots),
      error: null,
    };
  }

  /** 手填成本：该币收成单笔 lot。 */
  function replaceLotsWithSingleInHoldings(holdings, options) {
    const opts = options || {};
    const symbol = normalizeHoldingsSymbol(opts.symbol);
    const price = Number(opts.price);
    const at = Number(opts.at) || Date.now();
    const source = String(opts.source || "manual");
    if (!symbol || symbol === "USDT" || !(price > 0)) {
      return { holdings, error: "bad-args" };
    }
    const base = holdings && typeof holdings === "object" ? { ...holdings } : emptyHoldings();
    const entryLots = normalizeHoldingsEntryLots(base.entryLots);
    const asset = symbol.replace(/USDT$/i, "");
    const bal =
      base.balances && typeof base.balances === "object"
        ? base.balances[asset]
        : null;
    let qty = Number(opts.qty);
    if (!(qty > 0)) {
      qty = (Number(bal && bal.free) || 0) + (Number(bal && bal.locked) || 0);
    }
    const stopCancel = { ...(base.stopCancel || {}) };
    if (stopCancel[symbol]) delete stopCancel[symbol];
    const symbols = Array.isArray(base.symbols) ? base.symbols.slice() : [];
    if (!symbols.includes(symbol)) symbols.push(symbol);
    if (!(qty > 0)) {
      delete entryLots[symbol];
      const entryPrices = { ...(base.entryPrices || {}) };
      entryPrices[symbol] = { price, at, source };
      return {
        holdings: {
          ...base,
          symbols,
          entryLots,
          entryPrices,
          stopCancel,
          updatedAt: at,
        },
        error: null,
      };
    }
    entryLots[symbol] = [
      {
        id: newHoldingsLotId(symbol, at),
        qty,
        price,
        at,
        source,
      },
    ];
    const entryPrices = syncEntryPriceFromLotsMap(
      base.entryPrices,
      symbol,
      entryLots[symbol],
      at,
      source,
    );
    return {
      holdings: {
        ...base,
        symbols,
        entryLots,
        entryPrices,
        stopCancel,
        updatedAt: at,
      },
      error: null,
    };
  }

  function clearSymbolLotsInHoldings(holdings, symbol) {
    const key = normalizeHoldingsSymbol(symbol);
    if (!key) return holdings;
    const base = holdings && typeof holdings === "object" ? { ...holdings } : emptyHoldings();
    const entryLots = normalizeHoldingsEntryLots(base.entryLots);
    delete entryLots[key];
    const entryPrices = { ...(base.entryPrices || {}) };
    delete entryPrices[key];
    return { ...base, entryLots, entryPrices };
  }

  function normalizeHoldingsEntryPrices(raw) {
    const out = {};
    const src = raw && typeof raw === "object" ? raw : {};
    Object.keys(src).forEach((key) => {
      const symbol = normalizeHoldingsSymbol(key);
      if (!symbol || symbol === "USDT") return;
      const row = src[key];
      const price =
        row && typeof row === "object" ? Number(row.price) : Number(row);
      if (!(Number.isFinite(price) && price > 0)) return;
      out[symbol] = {
        price,
        at:
          row && typeof row === "object" && Number.isFinite(Number(row.at))
            ? Number(row.at)
            : 0,
        source:
          row && typeof row === "object" && row.source
            ? String(row.source)
            : "manual",
      };
    });
    return out;
  }

  function normalizeHoldingsStopCancel(raw) {
    const out = {};
    const src = raw && typeof raw === "object" ? raw : {};
    Object.keys(src).forEach((key) => {
      const symbol = normalizeHoldingsSymbol(key);
      if (!symbol || symbol === "USDT") return;
      const row = src[key];
      if (!row || typeof row !== "object") return;
      const next = {};
      if (row.stop3) next.stop3 = true;
      if (row.stop5) next.stop5 = true;
      if (Object.keys(next).length) out[symbol] = next;
    });
    return out;
  }

  function normalizeHoldings(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const seen = new Set();
    const symbols = [];
    (Array.isArray(data.symbols) ? data.symbols : []).forEach((item) => {
      const symbol = normalizeHoldingsSymbol(item);
      if (!symbol || seen.has(symbol)) return;
      seen.add(symbol);
      symbols.push(symbol);
    });
    const balances = {};
    const rawBal =
      data.balances && typeof data.balances === "object" ? data.balances : {};
    Object.keys(rawBal).forEach((asset) => {
      const row = rawBal[asset];
      if (!row || typeof row !== "object") return;
      const key = String(asset || "").toUpperCase();
      if (!key) return;
      balances[key] = {
        free: Number(row.free) || 0,
        locked: Number(row.locked) || 0,
        at: Number(row.at) || 0,
      };
    });
    let entryPrices = normalizeHoldingsEntryPrices(data.entryPrices);
    let entryLots = normalizeHoldingsEntryLots(data.entryLots);
    entryLots = migrateEntryLotsFromPrices(entryLots, entryPrices, balances);
    // lots 多于余额：FIFO 裁幽灵数量（只裁不补），再回写 VWAP
    const reconciled = reconcileLotsToBalance(
      entryLots,
      balances,
      entryPrices,
    );
    entryLots = reconciled.entryLots;
    entryPrices = reconciled.entryPrices;
    // 有 lots 时用 VWAP 回写 entryPrices（供止损 / 展示）
    Object.keys(entryLots).forEach((symbol) => {
      const vwap = lotsVwapOf(entryLots[symbol]);
      if (!(vwap > 0)) return;
      const prev = entryPrices[symbol];
      entryPrices[symbol] = {
        price: vwap,
        at: (prev && prev.at) || Date.now(),
        source: (prev && prev.source) || "lots-vwap",
      };
    });
    return {
      updatedAt: Number(data.updatedAt) || 0,
      symbols,
      balances,
      entryPrices,
      entryLots,
      stopCancel: normalizeHoldingsStopCancel(data.stopCancel),
      lastError: data.lastError ? String(data.lastError) : null,
    };
  }

  async function loadHoldingsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || HOLDINGS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeHoldings(current.data),
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadHoldings via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          state: normalizeHoldings(data),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadHoldings via commit-raw failed", error);
    }
    return { state: emptyHoldings(), sha: null, source: "empty" };
  }

  async function patchHoldings(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || HOLDINGS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeHoldings(current.data || emptyHoldings());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            symbols: base.symbols.slice(),
            balances: { ...base.balances },
            entryPrices: { ...(base.entryPrices || {}) },
            stopCancel: { ...(base.stopCancel || {}) },
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeHoldings(result.state || base),
              skipped: true,
            };
          }
          next = normalizeHoldings(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update holdings watchlist",
        });
        return { state: normalizeHoldings(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存持有列表失败");
  }

  function emptySimHoldings() {
    const cash = SIM_STARTING_CASH_DEFAULT;
    return {
      updatedAt: 0,
      startingCash: cash,
      symbols: ["USDT"],
      balances: {
        USDT: { free: cash, locked: 0, at: 0 },
      },
      entryPrices: {},
      stopCancel: {},
      lastError: null,
    };
  }

  function normalizeSimHoldings(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const base = normalizeHoldings(data);
    let startingCash = Number(data.startingCash);
    if (!(Number.isFinite(startingCash) && startingCash > 0)) {
      startingCash = SIM_STARTING_CASH_DEFAULT;
    }
    const symbols = Array.isArray(base.symbols) ? base.symbols.slice() : [];
    if (!symbols.includes("USDT")) symbols.unshift("USDT");
    const balances =
      base.balances && typeof base.balances === "object"
        ? { ...base.balances }
        : {};
    // 缺 USDT 键时补 0，避免误把 startingCash 当可用余额灌回去。
    if (!balances.USDT) {
      balances.USDT = { free: 0, locked: 0, at: 0 };
    }
    return {
      ...base,
      startingCash,
      symbols,
      balances,
    };
  }

  function simBaseAsset(symbol) {
    const key = normalizeHoldingsSymbol(symbol);
    if (!key || key === "USDT") return "USDT";
    return key.endsWith("USDT") ? key.slice(0, -4) : key;
  }

  function cloneSimBalances(balances) {
    const out = {};
    const src = balances && typeof balances === "object" ? balances : {};
    Object.keys(src).forEach((asset) => {
      const row = src[asset];
      out[asset] = {
        free: Number(row && row.free) || 0,
        locked: Number(row && row.locked) || 0,
        at: Number(row && row.at) || 0,
      };
    });
    return out;
  }

  /**
   * 模拟市价买入：按 USDT 比例扣款，按现价计入币数量，写成本并清 stopCancel。
   * 不改真实 holdings。
   */
  function applySimMarketBuy(state, options) {
    const opts = options || {};
    const symbol = normalizeHoldingsSymbol(opts.symbol);
    const spot = Number(opts.spot);
    const now = Number(opts.now) || Date.now();
    const feeRate =
      Number.isFinite(Number(opts.feeRate)) && Number(opts.feeRate) >= 0
        ? Number(opts.feeRate)
        : SIM_FEE_RATE;
    let buyPercent = Number(opts.buyPercent);
    if (!Number.isFinite(buyPercent) || buyPercent <= 0) buyPercent = 100;
    if (buyPercent > 100) buyPercent = 100;
    if (!symbol || symbol === "USDT") {
      return { ok: false, reason: "bad-symbol" };
    }
    if (!(spot > 0)) return { ok: false, reason: "bad-spot" };
    const base = normalizeSimHoldings(state);
    const balances = cloneSimBalances(base.balances);
    const usdtFree = Number(balances.USDT && balances.USDT.free) || 0;
    const spendGross = usdtFree * (buyPercent / 100);
    if (!(spendGross > 0)) return { ok: false, reason: "no-usdt" };
    const fee = spendGross * feeRate;
    const spendNet = spendGross - fee;
    if (!(spendNet > 0)) return { ok: false, reason: "fee-too-high" };
    const qty = spendNet / spot;
    if (!(qty > 0)) return { ok: false, reason: "qty-too-small" };
    const asset = simBaseAsset(symbol);
    balances.USDT = {
      free: Math.max(0, usdtFree - spendGross),
      locked: Number(balances.USDT && balances.USDT.locked) || 0,
      at: now,
    };
    const prev = balances[asset] || { free: 0, locked: 0, at: 0 };
    balances[asset] = {
      free: (Number(prev.free) || 0) + qty,
      locked: Number(prev.locked) || 0,
      at: now,
    };
    const symbols = Array.isArray(base.symbols) ? base.symbols.slice() : [];
    if (!symbols.includes(symbol)) symbols.push(symbol);
    if (!symbols.includes("USDT")) symbols.unshift("USDT");
    const entryPrices = { ...(base.entryPrices || {}) };
    const stopCancel = { ...(base.stopCancel || {}) };
    entryPrices[symbol] = { price: spot, at: now, source: "sim-buy" };
    if (stopCancel[symbol]) delete stopCancel[symbol];
    return {
      ok: true,
      fill: {
        symbol,
        side: "buy",
        price: spot,
        qty,
        spend: spendGross,
        fee,
        buyPercent,
        at: now,
      },
      state: normalizeSimHoldings({
        ...base,
        symbols,
        balances,
        entryPrices,
        stopCancel,
        updatedAt: now,
      }),
    };
  }

  /**
   * 模拟市价卖出：按持仓比例卖出，回笼 USDT；卖光则清成本。
   */
  function applySimMarketSell(state, options) {
    const opts = options || {};
    const symbol = normalizeHoldingsSymbol(opts.symbol);
    const spot = Number(opts.spot);
    const now = Number(opts.now) || Date.now();
    const feeRate =
      Number.isFinite(Number(opts.feeRate)) && Number(opts.feeRate) >= 0
        ? Number(opts.feeRate)
        : SIM_FEE_RATE;
    let sellPercent = Number(opts.sellPercent);
    if (!Number.isFinite(sellPercent) || sellPercent <= 0) sellPercent = 100;
    if (sellPercent > 100) sellPercent = 100;
    if (!symbol || symbol === "USDT") {
      return { ok: false, reason: "bad-symbol" };
    }
    if (!(spot > 0)) return { ok: false, reason: "bad-spot" };
    const base = normalizeSimHoldings(state);
    const balances = cloneSimBalances(base.balances);
    const asset = simBaseAsset(symbol);
    const free = Number(balances[asset] && balances[asset].free) || 0;
    const qty = free * (sellPercent / 100);
    if (!(qty > 0)) return { ok: false, reason: "no-qty" };
    const gross = qty * spot;
    const fee = gross * feeRate;
    const proceeds = gross - fee;
    balances[asset] = {
      free: Math.max(0, free - qty),
      locked: Number(balances[asset] && balances[asset].locked) || 0,
      at: now,
    };
    const usdtPrev = balances.USDT || { free: 0, locked: 0, at: 0 };
    balances.USDT = {
      free: (Number(usdtPrev.free) || 0) + proceeds,
      locked: Number(usdtPrev.locked) || 0,
      at: now,
    };
    const entryPrices = { ...(base.entryPrices || {}) };
    const stopCancel = { ...(base.stopCancel || {}) };
    const remain = Number(balances[asset].free) || 0;
    if (remain * spot < 0.01) {
      balances[asset] = { free: 0, locked: 0, at: now };
      delete entryPrices[symbol];
      delete stopCancel[symbol];
    }
    const symbols = Array.isArray(base.symbols) ? base.symbols.slice() : [];
    if (!symbols.includes(symbol)) symbols.push(symbol);
    if (!symbols.includes("USDT")) symbols.unshift("USDT");
    return {
      ok: true,
      fill: {
        symbol,
        side: "sell",
        price: spot,
        qty,
        proceeds,
        fee,
        sellPercent,
        at: now,
      },
      state: normalizeSimHoldings({
        ...base,
        symbols,
        balances,
        entryPrices,
        stopCancel,
        updatedAt: now,
      }),
    };
  }

  function resetSimHoldingsState(state, options) {
    const opts = options || {};
    const base = normalizeSimHoldings(state);
    let cash = Number(opts.startingCash);
    if (!(Number.isFinite(cash) && cash > 0)) cash = base.startingCash;
    if (!(Number.isFinite(cash) && cash > 0)) cash = SIM_STARTING_CASH_DEFAULT;
    const now = Number(opts.now) || Date.now();
    return normalizeSimHoldings({
      startingCash: cash,
      symbols: ["USDT"],
      balances: { USDT: { free: cash, locked: 0, at: now } },
      entryPrices: {},
      stopCancel: {},
      lastError: null,
      updatedAt: now,
    });
  }

  async function loadSimHoldingsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || SIM_HOLDINGS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeSimHoldings(current.data),
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadSimHoldings via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          state: normalizeSimHoldings(data),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadSimHoldings via commit-raw failed", error);
    }
    return { state: emptySimHoldings(), sha: null, source: "empty" };
  }

  async function patchSimHoldings(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || SIM_HOLDINGS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeSimHoldings(
          current.data || emptySimHoldings(),
        );
        let next = base;
        let fillOut = null;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            symbols: base.symbols.slice(),
            balances: cloneSimBalances(base.balances),
            entryPrices: { ...(base.entryPrices || {}) },
            stopCancel: { ...(base.stopCancel || {}) },
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeSimHoldings(result.state || base),
              skipped: true,
              fill: result.fill || null,
            };
          }
          next = normalizeSimHoldings(
            result && result.state ? result.state : result || base,
          );
          fillOut = result && result.fill ? result.fill : null;
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update sim holdings",
        });
        return {
          state: normalizeSimHoldings(nextData),
          skipped: false,
          fill: fillOut,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存模拟盘失败");
  }

  async function loadSimSellTasksRaw(options) {
    return loadSellTasksRaw({
      ...(options || {}),
      path: (options && options.path) || SIM_SELL_TASKS_PATH,
    });
  }

  async function patchSimSellTasks(options) {
    return patchSellTasks({
      ...(options || {}),
      path: (options && options.path) || SIM_SELL_TASKS_PATH,
      message: (options && options.message) || "Update sim sell tasks",
    });
  }

  function emptySellTasks() {
    return { updatedAt: 0, live: false, tasks: [] };
  }

  function normalizeSellTaskSymbol(raw) {
    let symbol = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    if (!symbol || symbol === "USDT") return "";
    if (!symbol.endsWith("USDT")) symbol += "USDT";
    return symbol;
  }

  function normalizeSellTask(raw) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = normalizeSellTaskSymbol(raw.symbol);
    if (!symbol) return null;
    const kind =
      String(raw.kind || "").trim().toLowerCase() === "stop" ? "stop" : "limit";
    const stopKeyRaw = String(raw.stopKey || "").trim().toLowerCase();
    const stopKey =
      kind === "stop" && (stopKeyRaw === "stop3" || stopKeyRaw === "stop5")
        ? stopKeyRaw
        : kind === "stop"
          ? "stop3"
          : null;
    const id =
      String(raw.id || "").trim() ||
      (kind === "stop" && stopKey
        ? `${symbol}-${stopKey}`
        : `${symbol}-${Number(raw.createdAt) || Date.now()}`);
    let sellPercent = Number(raw.sellPercent);
    if (!Number.isFinite(sellPercent) || sellPercent <= 0) sellPercent = 100;
    if (sellPercent > 100) sellPercent = 100;
    const minSell = Number(raw.minSell);
    const triggerPrice = Number(raw.triggerPrice);
    const entryPrice = Number(raw.entryPrice);
    const orderType =
      kind === "stop" ||
      String(raw.orderType || "")
        .trim()
        .toUpperCase() === "MARKET"
        ? "MARKET"
        : "LIMIT";
    return {
      id,
      symbol,
      kind,
      stopKey,
      orderType,
      sellPercent,
      minSell:
        kind === "stop"
          ? 0
          : Number.isFinite(minSell) && minSell > 0
            ? minSell
            : 0,
      triggerPrice:
        kind === "stop" && Number.isFinite(triggerPrice) && triggerPrice > 0
          ? triggerPrice
          : null,
      entryPrice:
        Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null,
      enabled: raw.enabled !== false,
      status: String(raw.status || "paused"),
      openOrderId: raw.openOrderId != null ? String(raw.openOrderId) : null,
      lastPrice: Number(raw.lastPrice) || null,
      lastQty: Number(raw.lastQty) || null,
      wouldSell:
        raw.wouldSell && typeof raw.wouldSell === "object"
          ? raw.wouldSell
          : null,
      skipReason: raw.skipReason ? String(raw.skipReason) : null,
      lastError: raw.lastError ? String(raw.lastError).slice(0, 240) : null,
      createdAt: Number(raw.createdAt) || 0,
      updatedAt: Number(raw.updatedAt) || 0,
    };
  }

  function normalizeSellTasks(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const seen = new Set();
    const tasks = [];
    (Array.isArray(data.tasks) ? data.tasks : []).forEach((item) => {
      const task = normalizeSellTask(item);
      if (!task || seen.has(task.id)) return;
      seen.add(task.id);
      tasks.push(task);
    });
    return {
      updatedAt: Number(data.updatedAt) || 0,
      live: data.live === true,
      tasks,
    };
  }

  async function loadSellTasksRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || SELL_TASKS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeSellTasks(current.data),
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadSellTasks via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          state: normalizeSellTasks(data),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadSellTasks via commit-raw failed", error);
    }
    return { state: emptySellTasks(), sha: null, source: "empty" };
  }

  async function patchSellTasks(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || SELL_TASKS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeSellTasks(current.data || emptySellTasks());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            tasks: base.tasks.slice(),
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeSellTasks(result.state || base),
              skipped: true,
            };
          }
          next = normalizeSellTasks(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update sell tasks",
        });
        return { state: normalizeSellTasks(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存卖出任务失败");
  }

  function emptyBuyTasks() {
    return { updatedAt: 0, live: false, tasks: [] };
  }

  function normalizeBuyTaskSymbol(raw) {
    let symbol = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    if (!symbol || symbol === "USDT") return "";
    if (!symbol.endsWith("USDT")) symbol += "USDT";
    return symbol;
  }

  function normalizeBuyTask(raw) {
    if (!raw || typeof raw !== "object") return null;
    const symbol = normalizeBuyTaskSymbol(raw.symbol);
    if (!symbol) return null;
    const id =
      String(raw.id || "").trim() ||
      `${symbol}-${Number(raw.createdAt) || Date.now()}`;
    let buyPercent = Number(raw.buyPercent);
    if (!Number.isFinite(buyPercent) || buyPercent <= 0) buyPercent = 100;
    if (buyPercent > 100) buyPercent = 100;
    const maxBuy = Number(raw.maxBuy);
    return {
      id,
      symbol,
      buyPercent,
      maxBuy: Number.isFinite(maxBuy) && maxBuy > 0 ? maxBuy : 0,
      enabled: raw.enabled !== false,
      status: String(raw.status || "paused"),
      openOrderId: raw.openOrderId != null ? String(raw.openOrderId) : null,
      lastPrice: Number(raw.lastPrice) || null,
      lastQty: Number(raw.lastQty) || null,
      wouldBuy:
        raw.wouldBuy && typeof raw.wouldBuy === "object" ? raw.wouldBuy : null,
      skipReason: raw.skipReason ? String(raw.skipReason) : null,
      lastError: raw.lastError ? String(raw.lastError).slice(0, 240) : null,
      createdAt: Number(raw.createdAt) || 0,
      updatedAt: Number(raw.updatedAt) || 0,
    };
  }

  function normalizeBuyTasks(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const seen = new Set();
    const tasks = [];
    (Array.isArray(data.tasks) ? data.tasks : []).forEach((item) => {
      const task = normalizeBuyTask(item);
      if (!task || seen.has(task.id)) return;
      seen.add(task.id);
      tasks.push(task);
    });
    return {
      updatedAt: Number(data.updatedAt) || 0,
      live: data.live === true,
      tasks,
    };
  }

  async function loadBuyTasksRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BUY_TASKS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          state: normalizeBuyTasks(current.data),
          sha: current.sha,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadBuyTasks via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          state: normalizeBuyTasks(data),
          sha: null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadBuyTasks via commit-raw failed", error);
    }
    return { state: emptyBuyTasks(), sha: null, source: "empty" };
  }

  async function patchBuyTasks(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || BUY_TASKS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = normalizeBuyTasks(current.data || emptyBuyTasks());
        let next = base;
        if (typeof options.mutate === "function") {
          const result = options.mutate({
            ...base,
            tasks: base.tasks.slice(),
          });
          if (result && result.skipWrite) {
            return {
              state: normalizeBuyTasks(result.state || base),
              skipped: true,
            };
          }
          next = normalizeBuyTasks(
            result && result.state ? result.state : result || base,
          );
        }
        const nextData = {
          ...next,
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update buy tasks",
        });
        return { state: normalizeBuyTasks(nextData), skipped: false };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存买入任务失败");
  }

  async function patchPins(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || PINS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          pins: [],
          pinsUpdatedAt: null,
        };
        const pins = normalizePins(base.pins);
        let result;
        if (typeof options.mutate === "function") {
          result = options.mutate(pins.slice());
        } else {
          result = togglePin(
            pins,
            options.symbol,
            options.pinPrice,
            options.source || "manual",
            options.ttlMs,
          );
        }
        const nextPins = serializePins(
          result && result.list ? result.list : result,
        );
        const nextData = {
          pins: nextPins,
          pinsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message:
            options.message ||
            `Update pins ${options.symbol || ""}`.trim(),
        });
        return {
          pins: nextPins,
          pinsUpdatedAt: nextData.pinsUpdatedAt,
          meta: result && typeof result === "object" ? result : null,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存盯一下失败");
  }

  // Positions / 已购入 — buy price tracking for WeCom alerts.
  const POSITIONS_PATH = "watch-positions.json";

  function normalizePositionItem(item) {
    if (!item || typeof item !== "object" || !item.symbol) return null;
    const symbol = String(item.symbol).trim().toUpperCase();
    if (!symbol) return null;
    const buyPrice = Number(item.buyPrice);
    if (!Number.isFinite(buyPrice) || buyPrice <= 0) return null;
    return {
      symbol,
      buyPrice,
      boughtAt: Number.isFinite(Number(item.boughtAt))
        ? Number(item.boughtAt)
        : 0,
      source: item.source ? String(item.source) : "legacy",
    };
  }

  function normalizePositions(raw) {
    if (!Array.isArray(raw)) return [];
    const map = new Map();
    raw.forEach((item) => {
      const normalized = normalizePositionItem(item);
      if (!normalized) return;
      const prev = map.get(normalized.symbol);
      if (!prev || normalized.boughtAt >= prev.boughtAt) {
        map.set(normalized.symbol, normalized);
      }
    });
    return [...map.values()].sort((a, b) => {
      if (b.boughtAt !== a.boughtAt) return b.boughtAt - a.boughtAt;
      return a.symbol.localeCompare(b.symbol);
    });
  }

  function serializePositions(list) {
    return normalizePositions(list).map((item) => ({
      symbol: item.symbol,
      buyPrice: item.buyPrice,
      boughtAt: item.boughtAt,
      source: item.source || "legacy",
    }));
  }

  function positionsToSymbolSet(list) {
    return new Set(normalizePositions(list).map((item) => item.symbol));
  }

  function hasPosition(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizePositions(list).some((item) => item.symbol === key);
  }

  function upsertPosition(list, symbol, buyPrice, source) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    const price = Number(buyPrice);
    if (!key || !Number.isFinite(price) || price <= 0) {
      return normalizePositions(list);
    }
    const next = normalizePositions(list).filter((item) => item.symbol !== key);
    next.unshift({
      symbol: key,
      buyPrice: price,
      boughtAt: Date.now(),
      source: source || "manual",
    });
    return next;
  }

  function removePosition(list, symbol) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    return normalizePositions(list).filter((item) => item.symbol !== key);
  }

  async function loadPositionsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || POSITIONS_PATH;

    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          positions: normalizePositions(current.data.positions),
          positionsUpdatedAt: Number.isFinite(
            Number(current.data.positionsUpdatedAt),
          )
            ? Number(current.data.positionsUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadPositions via API failed, trying raw", error);
    }

    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          positions: normalizePositions(data.positions),
          positionsUpdatedAt: Number.isFinite(Number(data.positionsUpdatedAt))
            ? Number(data.positionsUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
      if (response.status !== 404) {
        console.warn(`读取持仓 raw 失败: ${response.status}`);
      }
    } catch (error) {
      console.warn("loadPositions via commit-raw failed", error);
    }

    return { positions: [], positionsUpdatedAt: null, source: "empty" };
  }

  async function patchPositions(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || POSITIONS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || {
          positions: [],
          positionsUpdatedAt: null,
        };
        const positions = normalizePositions(base.positions);
        let result;
        if (typeof options.mutate === "function") {
          result = options.mutate(positions.slice());
        } else {
          result = {
            list: upsertPosition(
              positions,
              options.symbol,
              options.buyPrice,
              options.source || "manual",
            ),
            added: true,
          };
        }
        const nextPositions = serializePositions(
          result && result.list ? result.list : result,
        );
        const nextData = {
          positions: nextPositions,
          positionsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message:
            options.message ||
            `Update positions ${options.symbol || ""}`.trim(),
        });
        return {
          positions: nextPositions,
          positionsUpdatedAt: nextData.positionsUpdatedAt,
          meta: result && typeof result === "object" ? result : null,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存持仓失败");
  }

  function normalizePriceAlertItem(item) {
    if (!item || typeof item !== "object") return null;
    const symbol = String(item.symbol || "")
      .trim()
      .toUpperCase();
    const target = Number(item.target);
    if (!symbol || !Number.isFinite(target) || target <= 0) return null;
    const direction =
      item.direction === "below" || item.direction === "above"
        ? item.direction
        : "above";
    const id =
      String(item.id || "").trim() ||
      `${symbol}-${direction}-${Math.round(target * 1e8)}-${Number(item.createdAt) || 0}`;
    const sentCount = Math.max(0, Math.floor(Number(item.sentCount) || 0));
    return {
      id,
      symbol,
      target,
      direction,
      createdAt: Number.isFinite(Number(item.createdAt))
        ? Number(item.createdAt)
        : Date.now(),
      hitAt:
        Number.isFinite(Number(item.hitAt)) && Number(item.hitAt) > 0
          ? Number(item.hitAt)
          : null,
      sentCount,
      lastSentAt:
        Number.isFinite(Number(item.lastSentAt)) && Number(item.lastSentAt) > 0
          ? Number(item.lastSentAt)
          : 0,
      active: item.active === false ? false : sentCount < PRICE_ALERT_SEND_MAX,
    };
  }

  function normalizePriceAlerts(raw) {
    if (!Array.isArray(raw)) return [];
    const map = new Map();
    for (const item of raw) {
      const normalized = normalizePriceAlertItem(item);
      if (!normalized) continue;
      map.set(normalized.id, normalized);
    }
    return [...map.values()]
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, PRICE_ALERTS_MAX);
  }

  function serializePriceAlerts(list) {
    return normalizePriceAlerts(list).map((item) => ({
      id: item.id,
      symbol: item.symbol,
      target: item.target,
      direction: item.direction,
      createdAt: item.createdAt,
      hitAt: item.hitAt,
      sentCount: item.sentCount,
      lastSentAt: item.lastSentAt,
      active: !!item.active,
    }));
  }

  function upsertPriceAlert(list, symbol, target, direction, sourcePrice) {
    const key = String(symbol || "")
      .trim()
      .toUpperCase();
    const price = Number(target);
    if (!key || !Number.isFinite(price) || price <= 0) {
      return normalizePriceAlerts(list);
    }
    let dir = direction === "below" || direction === "above" ? direction : "";
    const spot = Number(sourcePrice);
    if (!dir) {
      dir = Number.isFinite(spot) && spot > price ? "below" : "above";
    }
    const now = Date.now();
    const next = normalizePriceAlerts(list).filter(
      (item) => !(item.symbol === key && item.active),
    );
    next.unshift({
      id: `${key}-${dir}-${Math.round(price * 1e8)}-${now}`,
      symbol: key,
      target: price,
      direction: dir,
      createdAt: now,
      hitAt: null,
      sentCount: 0,
      lastSentAt: 0,
      active: true,
    });
    return normalizePriceAlerts(next);
  }

  function removePriceAlert(list, idOrSymbol) {
    const key = String(idOrSymbol || "").trim();
    if (!key) return normalizePriceAlerts(list);
    const upper = key.toUpperCase();
    return normalizePriceAlerts(list).filter(
      (item) => item.id !== key && item.symbol !== upper,
    );
  }

  async function loadPriceAlertsRaw(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || PRICE_ALERTS_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: options && options.token,
      });
      if (current.data) {
        return {
          alerts: normalizePriceAlerts(current.data.alerts),
          alertsUpdatedAt: Number.isFinite(Number(current.data.alertsUpdatedAt))
            ? Number(current.data.alertsUpdatedAt)
            : null,
          source: "api",
        };
      }
    } catch (error) {
      console.warn("loadPriceAlerts via API failed, trying raw", error);
    }
    try {
      const commitSha = await getMainCommitSha({
        repo,
        token: options && options.token,
      });
      const response = await fetchRawJsonByCommit({
        repo,
        path,
        commitSha,
      });
      if (response.ok) {
        const data = await response.json();
        return {
          alerts: normalizePriceAlerts(data.alerts),
          alertsUpdatedAt: Number.isFinite(Number(data.alertsUpdatedAt))
            ? Number(data.alertsUpdatedAt)
            : null,
          source: "raw-commit",
        };
      }
    } catch (error) {
      console.warn("loadPriceAlerts via commit-raw failed", error);
    }
    return { alerts: [], alertsUpdatedAt: null, source: "empty" };
  }

  function normalizeUiReadSymbols(raw) {
    return [
      ...new Set(
        (Array.isArray(raw) ? raw : [])
          .map((item) => String(item || "").trim().toUpperCase())
          .filter(Boolean),
      ),
    ].slice(0, 50);
  }

  /** symbol -> 移出命中水位；跨端按 key 取 Math.max。 */
  function normalizeDismissMap(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach((key) => {
      const sym = String(key || "")
        .trim()
        .toUpperCase();
      const at = Number(raw[key]) || 0;
      if (sym && at > 0) out[sym] = at;
    });
    return out;
  }

  function mergeDismissMaps(a, b) {
    const out = { ...normalizeDismissMap(a) };
    const right = normalizeDismissMap(b);
    Object.keys(right).forEach((key) => {
      out[key] = Math.max(Number(out[key]) || 0, Number(right[key]) || 0);
    });
    return out;
  }

  function dismissMapsEqual(a, b) {
    const left = normalizeDismissMap(a);
    const right = normalizeDismissMap(b);
    const lk = Object.keys(left);
    const rk = Object.keys(right);
    if (lk.length !== rk.length) return false;
    for (let i = 0; i < lk.length; i += 1) {
      const key = lk[i];
      if (Number(left[key]) !== Number(right[key])) return false;
    }
    return true;
  }

  function normalizeOverlookFocusRows(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((row) => {
        if (!row || typeof row !== "object") return null;
        const symbol = String(row.symbol || "")
          .trim()
          .toUpperCase();
        if (!symbol) return null;
        return {
          symbol,
          at: Number(row.at) || 0,
          overPct: Number(row.overPct),
          tier: row.tier === "strong" ? "strong" : "weak",
        };
      })
      .filter(Boolean)
      .slice(0, 80);
  }

  function normalizePullbackFocusRows(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((row) => {
        if (!row || typeof row !== "object") return null;
        const symbol = String(row.symbol || "")
          .trim()
          .toUpperCase();
        if (!symbol) return null;
        const kinds = Array.isArray(row.kinds)
          ? row.kinds.map(String).filter(Boolean).slice(0, 6)
          : [];
        return {
          symbol,
          label: String(row.label || symbol.replace(/USDT$/i, "")),
          at: Number(row.at) || 0,
          tier: row.tier === "watch" ? "watch" : "confirm",
          kinds,
        };
      })
      .filter(Boolean)
      .slice(0, 80);
  }

  function focusRowsEqual(a, b, kind) {
    const left =
      kind === "pullback"
        ? normalizePullbackFocusRows(a)
        : normalizeOverlookFocusRows(a);
    const right =
      kind === "pullback"
        ? normalizePullbackFocusRows(b)
        : normalizeOverlookFocusRows(b);
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
      const x = left[i];
      const y = right[i];
      if (x.symbol !== y.symbol || Number(x.at) !== Number(y.at)) return false;
      if (kind === "overlook") {
        if (x.tier !== y.tier || Number(x.overPct) !== Number(y.overPct)) {
          return false;
        }
      } else if (x.tier !== y.tier || String(x.label) !== String(y.label)) {
        return false;
      }
    }
    return true;
  }

  /** 移出水位已覆盖的命中从置顶快照里裁掉（写入前统一做，避免云端残留）。 */
  function filterFocusRowsByDismiss(rows, dismissMap, kind) {
    const list =
      kind === "pullback"
        ? normalizePullbackFocusRows(rows)
        : normalizeOverlookFocusRows(rows);
    const dismiss = normalizeDismissMap(dismissMap);
    return list.filter((row) => {
      const watermark = Number(dismiss[row.symbol]) || 0;
      if (!(watermark > 0)) return true;
      return (Number(row.at) || 0) > watermark;
    });
  }

  function normalizeUiReadState(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    const num = (v) => (Number(v) > 0 ? Number(v) : 0);
    return {
      priceAlertReadAt: num(data.priceAlertReadAt),
      autoPinSeenAt: num(data.autoPinSeenAt),
      overlookSeenAt: num(data.overlookSeenAt),
      pullbackSeenAt: num(data.pullbackSeenAt),
      overlookFocusDismissed: normalizeDismissMap(data.overlookFocusDismissed),
      pullbackFocusDismissed: normalizeDismissMap(data.pullbackFocusDismissed),
      overlookFocusRows: normalizeOverlookFocusRows(data.overlookFocusRows),
      overlookFocusAt: num(data.overlookFocusAt),
      pullbackFocusRows: normalizePullbackFocusRows(data.pullbackFocusRows),
      pullbackFocusAt: num(data.pullbackFocusAt),
      radarFixedSymbols: normalizeUiReadSymbols(data.radarFixedSymbols),
      radarFixedAt: num(data.radarFixedAt),
      alwaysWatchSymbols: normalizeUiReadSymbols(data.alwaysWatchSymbols),
      alwaysWatchAt: num(data.alwaysWatchAt),
      updatedAt: num(data.updatedAt),
    };
  }

  /** 业务字段是否一致（忽略 updatedAt）；用于跳过无意义 PUT，少撞 409。 */
  function uiReadStateEqual(a, b) {
    const left = normalizeUiReadState(a);
    const right = normalizeUiReadState(b);
    if (left.priceAlertReadAt !== right.priceAlertReadAt) return false;
    if (left.autoPinSeenAt !== right.autoPinSeenAt) return false;
    if (left.overlookSeenAt !== right.overlookSeenAt) return false;
    if (left.pullbackSeenAt !== right.pullbackSeenAt) return false;
    if (left.overlookFocusAt !== right.overlookFocusAt) return false;
    if (left.pullbackFocusAt !== right.pullbackFocusAt) return false;
    if (left.radarFixedAt !== right.radarFixedAt) return false;
    if (left.alwaysWatchAt !== right.alwaysWatchAt) return false;
    if (!dismissMapsEqual(left.overlookFocusDismissed, right.overlookFocusDismissed)) {
      return false;
    }
    if (!dismissMapsEqual(left.pullbackFocusDismissed, right.pullbackFocusDismissed)) {
      return false;
    }
    if (!focusRowsEqual(left.overlookFocusRows, right.overlookFocusRows, "overlook")) {
      return false;
    }
    if (!focusRowsEqual(left.pullbackFocusRows, right.pullbackFocusRows, "pullback")) {
      return false;
    }
    const ls = left.radarFixedSymbols;
    const rs = right.radarFixedSymbols;
    if (ls.length !== rs.length) return false;
    for (let i = 0; i < ls.length; i += 1) {
      if (ls[i] !== rs[i]) return false;
    }
    const law = left.alwaysWatchSymbols;
    const raw = right.alwaysWatchSymbols;
    if (law.length !== raw.length) return false;
    for (let i = 0; i < law.length; i += 1) {
      if (law[i] !== raw[i]) return false;
    }
    return true;
  }

  /**
   * 读跨端已读基线。优先 Contents API（与写入同通道、无 CDN 缓存）；
   * 没配 PAT 的设备回落到 raw 匿名读，至少能看到别的设备的已读结果。
   */
  async function loadUiReadState(options) {
    const opts = options || {};
    const repo = opts.repo || DEFAULT_REPO;
    const path = opts.path || UI_READ_STATE_PATH;
    try {
      const current = await fetchJsonFile({
        repo,
        path,
        token: opts.token,
      });
      return { state: normalizeUiReadState(current.data), source: "api" };
    } catch (error) {
      // 没配 PAT 时 fetchJsonFile 会抛错，属预期降级，不打日志避免每轮刷屏。
      if (error && !/GithubTokenVault/i.test(String(error.message || ""))) {
        console.warn("load ui read state via API failed, trying raw", error);
      }
    }
    try {
      const url = `https://raw.githubusercontent.com/${repo}/main/${path}?t=${Date.now()}`;
      const response = await fetch(url, { cache: "no-store" });
      if (response.status === 404) {
        return { state: normalizeUiReadState(null), source: "empty" };
      }
      if (!response.ok) throw new Error(`raw ${response.status}`);
      const data = await response.json();
      return { state: normalizeUiReadState(data), source: "raw" };
    } catch (error) {
      console.warn("load ui read state via raw failed", error);
      return { state: normalizeUiReadState(null), source: "none" };
    }
  }

  /** 写跨端已读基线：字段只增不减（Math.max），幂等且多端并发可收敛。 */
  async function patchUiReadState(options) {
    const opts = options || {};
    const repo = opts.repo || DEFAULT_REPO;
    const path = opts.path || UI_READ_STATE_PATH;
    const maxAttempts = opts.maxAttempts || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: opts.token,
        });
        const base = normalizeUiReadState(current.data);
        const patchRaw =
          opts.patch && typeof opts.patch === "object" ? opts.patch : {};
        const wanted = normalizeUiReadState(patchRaw);
        // 仅当 patch 显式带 focus 字段才整表替换；纯 dismiss/已读补丁不得用 at=0 清空快照。
        const wantedHasOverlookFocus =
          Object.prototype.hasOwnProperty.call(patchRaw, "overlookFocusAt") ||
          Object.prototype.hasOwnProperty.call(patchRaw, "overlookFocusRows");
        const wantedHasPullbackFocus =
          Object.prototype.hasOwnProperty.call(patchRaw, "pullbackFocusAt") ||
          Object.prototype.hasOwnProperty.call(patchRaw, "pullbackFocusRows");
        const nextOverlookFocusDismissed = mergeDismissMaps(
          base.overlookFocusDismissed,
          wanted.overlookFocusDismissed,
        );
        const nextPullbackFocusDismissed = mergeDismissMaps(
          base.pullbackFocusDismissed,
          wanted.pullbackFocusDismissed,
        );
        const nextOverlookFocusRows = filterFocusRowsByDismiss(
          wantedHasOverlookFocus &&
            wanted.overlookFocusAt >= base.overlookFocusAt
            ? wanted.overlookFocusRows
            : base.overlookFocusRows,
          nextOverlookFocusDismissed,
          "overlook",
        );
        const nextPullbackFocusRows = filterFocusRowsByDismiss(
          wantedHasPullbackFocus &&
            wanted.pullbackFocusAt >= base.pullbackFocusAt
            ? wanted.pullbackFocusRows
            : base.pullbackFocusRows,
          nextPullbackFocusDismissed,
          "pullback",
        );
        let state = {
          priceAlertReadAt: Math.max(
            base.priceAlertReadAt,
            wanted.priceAlertReadAt,
          ),
          autoPinSeenAt: Math.max(base.autoPinSeenAt, wanted.autoPinSeenAt),
          overlookSeenAt: Math.max(
            base.overlookSeenAt,
            wanted.overlookSeenAt,
          ),
          pullbackSeenAt: Math.max(
            base.pullbackSeenAt,
            wanted.pullbackSeenAt,
          ),
          overlookFocusDismissed: nextOverlookFocusDismissed,
          pullbackFocusDismissed: nextPullbackFocusDismissed,
          // 置顶快照按时间戳取较新整表（移出/并入都靠整表替换收敛）。
          overlookFocusAt: wantedHasOverlookFocus
            ? Math.max(base.overlookFocusAt, wanted.overlookFocusAt)
            : base.overlookFocusAt,
          overlookFocusRows: nextOverlookFocusRows,
          pullbackFocusAt: wantedHasPullbackFocus
            ? Math.max(base.pullbackFocusAt, wanted.pullbackFocusAt)
            : base.pullbackFocusAt,
          pullbackFocusRows: nextPullbackFocusRows,
          radarFixedSymbols: base.radarFixedSymbols.slice(),
          radarFixedAt: base.radarFixedAt,
          alwaysWatchSymbols: base.alwaysWatchSymbols.slice(),
          alwaysWatchAt: base.alwaysWatchAt,
          updatedAt: base.updatedAt,
        };
        // 数组类状态（雷达固定 / 常看）由回调基于云端最新值原子改写，
        // 避免多端各自拿旧数组整表覆盖、互相清掉对方的修改。
        if (typeof opts.mutate === "function") {
          const result = opts.mutate(state) || state;
          state = {
            ...state,
            ...result,
            overlookFocusDismissed: normalizeDismissMap(
              result.overlookFocusDismissed === undefined
                ? state.overlookFocusDismissed
                : result.overlookFocusDismissed,
            ),
            pullbackFocusDismissed: normalizeDismissMap(
              result.pullbackFocusDismissed === undefined
                ? state.pullbackFocusDismissed
                : result.pullbackFocusDismissed,
            ),
            overlookFocusRows: filterFocusRowsByDismiss(
              result.overlookFocusRows === undefined
                ? state.overlookFocusRows
                : result.overlookFocusRows,
              result.overlookFocusDismissed === undefined
                ? state.overlookFocusDismissed
                : result.overlookFocusDismissed,
              "overlook",
            ),
            overlookFocusAt:
              Number(result.overlookFocusAt) > 0
                ? Number(result.overlookFocusAt)
                : state.overlookFocusAt,
            pullbackFocusRows: filterFocusRowsByDismiss(
              result.pullbackFocusRows === undefined
                ? state.pullbackFocusRows
                : result.pullbackFocusRows,
              result.pullbackFocusDismissed === undefined
                ? state.pullbackFocusDismissed
                : result.pullbackFocusDismissed,
              "pullback",
            ),
            pullbackFocusAt:
              Number(result.pullbackFocusAt) > 0
                ? Number(result.pullbackFocusAt)
                : state.pullbackFocusAt,
            radarFixedSymbols:
              result.radarFixedSymbols === undefined
                ? state.radarFixedSymbols
                : normalizeUiReadSymbols(result.radarFixedSymbols),
            radarFixedAt:
              Number(result.radarFixedAt) > 0
                ? Number(result.radarFixedAt)
                : state.radarFixedAt,
            alwaysWatchSymbols:
              result.alwaysWatchSymbols === undefined
                ? state.alwaysWatchSymbols
                : normalizeUiReadSymbols(result.alwaysWatchSymbols),
            alwaysWatchAt:
              Number(result.alwaysWatchAt) > 0
                ? Number(result.alwaysWatchAt)
                : state.alwaysWatchAt,
          };
        }
        // 合并 / mutate 后与云端一致：不 PUT，避免空写撞 409。
        // 本机已读早已写进 localStorage，跨端也无需再推相同值。
        if (uiReadStateEqual(state, base)) {
          return { state: base, source: "unchanged" };
        }
        state.updatedAt = Date.now();
        await writeJsonFile({
          repo,
          path,
          token: opts.token,
          data: state,
          sha: current.sha,
          message: opts.message || "Sync notice read state across devices",
        });
        return { state, source: "api" };
      } catch (error) {
        lastError = error;
        if (!error || error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存跨端已读基线失败");
  }

  async function patchPriceAlerts(options) {
    const repo = (options && options.repo) || DEFAULT_REPO;
    const path = (options && options.path) || PRICE_ALERTS_PATH;
    const maxAttempts = (options && options.maxAttempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const current = await fetchJsonFile({
          repo,
          path,
          token: options && options.token,
        });
        const base = current.data || { alerts: [], alertsUpdatedAt: null };
        const alerts = normalizePriceAlerts(base.alerts);
        let nextList = alerts;
        if (typeof options.mutate === "function") {
          const result = options.mutate(alerts.slice());
          nextList = Array.isArray(result)
            ? result
            : result && result.list
              ? result.list
              : alerts;
        }
        const nextAlerts = serializePriceAlerts(nextList).slice(
          0,
          PRICE_ALERTS_MAX,
        );
        const nextData = {
          alerts: nextAlerts,
          alertsUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await writeJsonFile({
          repo,
          path,
          token: options && options.token,
          data: nextData,
          sha: current.sha,
          message: options.message || "Update price alerts",
        });
        return {
          alerts: nextAlerts,
          alertsUpdatedAt: nextData.alertsUpdatedAt,
        };
      } catch (error) {
        lastError = error;
        if (error.code !== "conflict") throw error;
      }
    }
    throw lastError || new Error("保存价格预警失败");
  }

  return {
    DEFAULT_REPO,
    FAVORITES_PATH,
    BLACKLIST_PATH,
    PINS_PATH,
    POSITIONS_PATH,
    PIN_TTL_MS,
    PIN_EXPIRY_ENABLED,
    LEGACY_DATA_PATH,
    getGithubToken,
    normalizeFavorites,
    serializeFavorites,
    favoritesToSymbolSet,
    hasFavorite,
    addFavorite,
    removeFavorite,
    toggleFavorite,
    loadFavoritesRaw,
    patchFavorites,
    normalizeBlacklist,
    serializeBlacklist,
    blacklistToSymbolSet,
    hasBlacklist,
    addBlacklist,
    removeBlacklist,
    toggleBlacklist,
    loadBlacklistRaw,
    patchBlacklist,
    isUsdtSpotSymbol,
    normalizePins,
    serializePins,
    pinsToSymbolSet,
    hasPin,
    isPinExpired,
    addPin,
    removePin,
    removeExpiredPins,
    togglePin,
    loadPinsRaw,
    patchPins,
    MOM_NOTES_PATH,
    MOM_NOTES_MAX,
    normalizeMomNotes,
    serializeMomNotes,
    loadMomNotesRaw,
    patchMomNotes,
    ACTION_LOG_PATH,
    TRADE_PNL_PATH,
    normalizeTradePnl,
    loadTradePnlRaw,
    patchTradePnl,
    ACTION_LOG_MAX,
    ACTION_LOG_TTL_MS,
    ACTION_LOG_RANK_TTL_MS,
    ACTION_LOG_RANK_KINDS,
    trimActionLogEntries,
    normalizeActionLog,
    serializeActionLog,
    mergeActionLogs,
    actionLogEntryKey,
    hasLocalOnlyActionLogEntries,
    loadActionLogRaw,
    patchActionLog,
    CARD_EGGS_PATH,
    emptyCardEggs,
    normalizeCardEggs,
    loadCardEggsRaw,
    patchCardEggs,
    BREAK_HIGH_PATH,
    emptyBreakHigh,
    normalizeBreakHigh,
    loadBreakHighRaw,
    patchBreakHigh,
    FLAT_OBSERVE_PATH,
    FLAT_OBSERVE_ENTER_GAIN,
    FLAT_OBSERVE_SAMPLES_MAX,
    emptyFlatObserve,
    normalizeFlatObserve,
    loadFlatObserveRaw,
    patchFlatObserve,
    FLAT_OBSERVE_ARCHIVE_PATH,
    FLAT_OBSERVE_ARCHIVE_MIN_GAIN,
    FLAT_OBSERVE_ARCHIVE_MAX_SESSIONS,
    FLAT_OBSERVE_ARCHIVE_MAX_ENTRIES,
    emptyFlatObserveArchive,
    normalizeFlatObserveArchive,
    buildFlatObserveArchiveSession,
    loadFlatObserveArchiveRaw,
    patchFlatObserveArchive,
    appendFlatObserveArchiveSession,
    FLAT_TRADE_PATH,
    emptyFlatTrade,
    normalizeFlatTrade,
    loadFlatTradeRaw,
    patchFlatTrade,
    HOLDINGS_PATH,
    emptyHoldings,
    normalizeHoldings,
    normalizeHoldingsEntryLots,
    lotsVwapOf,
    lotsTotalQtyOf,
    reconcileLotsToBalance,
    unrealizedPnlOfLots,
    addBuyLotToHoldings,
    consumeSellFifoFromHoldings,
    replaceLotsWithSingleInHoldings,
    clearSymbolLotsInHoldings,
    loadHoldingsRaw,
    patchHoldings,
    SIM_HOLDINGS_PATH,
    SIM_SELL_TASKS_PATH,
    SIM_STARTING_CASH_DEFAULT,
    SIM_FEE_RATE,
    emptySimHoldings,
    normalizeSimHoldings,
    applySimMarketBuy,
    applySimMarketSell,
    resetSimHoldingsState,
    loadSimHoldingsRaw,
    patchSimHoldings,
    loadSimSellTasksRaw,
    patchSimSellTasks,
    SELL_TASKS_PATH,
    emptySellTasks,
    normalizeSellTasks,
    loadSellTasksRaw,
    patchSellTasks,
    BUY_TASKS_PATH,
    emptyBuyTasks,
    normalizeBuyTasks,
    loadBuyTasksRaw,
    patchBuyTasks,
    NAILS_PATH,
    NAILS_MAX,
    nailSymbolKey,
    normalizeNails,
    serializeNails,
    upsertNail,
    removeNail,
    upsertNailsBatch,
    removeNailsBatch,
    setNailPinned,
    setNailsPinnedBatch,
    reorderNails,
    markNailsExited,
    setNailNote,
    normalizeDismissedNails,
    addDismissedNails,
    removeDismissedNails,
    loadNailsRaw,
    patchNails,
    NAIL_GREEN_NOTICES_PATH,
    NAIL_GREEN_NOTICES_TTL_MS,
    normalizeNailGreenNotices,
    serializeNailGreenNotices,
    countUnreadNailGreenNotices,
    loadNailGreenNoticesRaw,
    patchNailGreenNotices,
    BALANCE_NOTICES_PATH,
    BALANCE_NOTICES_TTL_MS,
    normalizeBalanceNotices,
    serializeBalanceNotices,
    countUnreadBalanceNotices,
    loadBalanceNoticesRaw,
    patchBalanceNotices,
    OVERLOOK_PATH,
    OVERLOOK_TTL_MS,
    OVERLOOK_STRONG_PCT,
    emptyOverlookState,
    normalizeOverlookState,
    normalizeOverlookItem,
    countUnreadOverlook,
    loadOverlookRaw,
    NAIL_DAILY_RESET_PATH,
    NAIL_DAILY_RESET_PROMPT_MS,
    normalizeNailDailyReset,
    nextNailDailyResetAt,
    nailDailyResetPromptKind,
    shouldShowNailDailyResetPrompt,
    loadNailDailyResetRaw,
    patchNailDailyReset,
    NOTES_RANK_SNAPS_PATH,
    NOTES_RANK_SNAPS_TTL_MS,
    NOTES_RANK_SNAPS_MAX,
    normalizeNotesRankSnaps,
    serializeNotesRankSnaps,
    appendNotesRankSnap,
    compareNotesRankSnaps,
    loadNotesRankSnapsRaw,
    patchNotesRankSnaps,
    FOCUS_PREFS_PATH,
    normalizeFocusPrefs,
    loadFocusPrefsRaw,
    patchFocusPrefs,
    NAIL_LAYOUT_PATH,
    AUTOPIN_SNAPSHOT_PATH,
    NAIL_SEGMENT_IDS,
    normalizeNailLayout,
    loadNailLayoutRaw,
    patchNailLayout,
    normalizeAutopinSnapshot,
    loadAutopinSnapshotRaw,
    patchAutopinSnapshot,
    NOTES_RANK_PREFS_PATH,
    NOTES_RANK_PREFS_DEFAULT,
    normalizeNotesRankPrefs,
    serializeNotesRankPrefs,
    loadNotesRankPrefsRaw,
    patchNotesRankPrefs,
    HOME_PREFS_PATH,
    HOME_PREFS_DEFAULT,
    WATCH_POOL_RANK_DEFAULT,
    WATCH_POOL_RANK_MIN,
    WATCH_POOL_RANK_MAX,
    normalizeWatchPoolRank,
    normalizeHomePref,
    normalizeHomePrefs,
    serializeHomePrefs,
    loadHomePrefsRaw,
    patchHomePrefs,
    normalizePositions,
    serializePositions,
    positionsToSymbolSet,
    hasPosition,
    upsertPosition,
    removePosition,
    loadPositionsRaw,
    patchPositions,
    PRICE_ALERTS_PATH,
    PRICE_ALERTS_MAX,
    PRICE_ALERT_SEND_MAX,
    PRICE_ALERT_SEND_GAP_MS,
    normalizePriceAlerts,
    serializePriceAlerts,
    upsertPriceAlert,
    removePriceAlert,
    loadPriceAlertsRaw,
    patchPriceAlerts,
    UI_READ_STATE_PATH,
    normalizeUiReadState,
    normalizeUiReadSymbols,
    normalizeDismissMap,
    mergeDismissMaps,
    normalizeOverlookFocusRows,
    normalizePullbackFocusRows,
    uiReadStateEqual,
    loadUiReadState,
    patchUiReadState,
    actionLogIdentityKey,
    updateActionLogEntryPrice,
    hydrateWatchSnap,
    hydrateWatchHistory,
    hydrateWatchData,
    fetchJsonFile,
    getMainCommitSha,
    fetchRawJsonByCommit,
  };

  /** 紧凑名次 r[] → ranks 对象，页面/冲榜雷达无感使用。 */
  function hydrateWatchSnap(snap) {
    if (!snap || typeof snap !== "object") return snap;
    const hasRanks =
      snap.ranks &&
      typeof snap.ranks === "object" &&
      Object.keys(snap.ranks).length > 0;
    if (hasRanks) return snap;
    const list = Array.isArray(snap.r)
      ? snap.r
      : Array.isArray(snap.rankList)
        ? snap.rankList
        : null;
    if (!list || !list.length) return snap;
    const ranks = {};
    list.forEach((symbol, index) => {
      const key = String(symbol || "")
        .trim()
        .toUpperCase();
      if (key) ranks[key] = index + 1;
    });
    return { ...snap, ranks };
  }

  function hydrateWatchHistory(history) {
    return (Array.isArray(history) ? history : []).map(hydrateWatchSnap);
  }

  function hydrateWatchData(data) {
    if (!data || typeof data !== "object") return data;
    return {
      ...data,
      history: hydrateWatchHistory(data.history),
    };
  }
});
