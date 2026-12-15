'use strict';

/**
 * 腾讯云 SCF 定时器：平简观察区自动交易。
 * 不挂进华为 notify。页面只改开关和额度；成交由这里写入持仓 / 盈亏 / 操作日志。
 *
 * 规则：同一时间只持有一只。买入区间 [4.5%, 上限)；多只时买签幅最低的。
 * 尘埃视为空仓。余额不足或下单失败本轮跳过，不关开关。
 * 自动卖只卖这一笔的数量；扣费后现价须高出成本约 0.3%（可调 FLAT_TRADE_SELL_BUFFER）才卖。
 */

const { loadJson, saveJson } = require('./github');
const binance = require('./binance');
const tradePnl = require('./trade-pnl');

const TRADE_PATH = process.env.FLAT_TRADE_PATH || 'watch-flat-trade.json';
const OBSERVE_PATH = process.env.FLAT_OBSERVE_PATH || 'watch-flat-observe.json';
const NAILS_PATH = process.env.NAILS_PATH || 'watch-nails.json';
const HOLDINGS_PATH = process.env.HOLDINGS_PATH || 'watch-holdings.json';
const PNL_PATH = process.env.TRADE_PNL_PATH || 'watch-trade-pnl.json';
const ACTION_LOG_PATH = process.env.ACTION_LOG_PATH || 'watch-action-log.json';
const UI_READ_STATE_PATH = process.env.UI_READ_STATE_PATH || 'watch-ui-read-state.json';

const ENTER_GAIN = Number(process.env.FLAT_OBSERVE_ENTER_GAIN || 0.045);
const FEE_RATE = Number(process.env.TRADE_FEE_RATE || 0.001);
/** 卖出缓冲：扣费后现价须高出成本约 0.3%，降低市价滑点把利润打穿的概率。 */
const SELL_BUFFER = Number(process.env.FLAT_TRADE_SELL_BUFFER || 0.003);
const DUST_USDT = Number(process.env.HOLDINGS_DUST_USDT || 0.1);
const LOCK_MS = 3 * 60 * 1000;
const ACTION_LOG_MAX = 10000;
const ACTION_LOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeSymbol(raw) {
  let key = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!key || key === 'USDT') return '';
  if (!key.endsWith('USDT')) key += 'USDT';
  return key;
}

function baseAsset(symbol) {
  return String(symbol || '').replace(/USDT$/i, '');
}

function parseNotePrice(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const text = String(raw).trim().replace(/,/g, '');
  const matched = text.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i);
  if (!matched) return null;
  const n = Number(matched[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function emptyTrade() {
  return {
    quoteUsdt: 30,
    maxGain: 0.1,
    autoBuy: false,
    autoSell: false,
    position: null,
    pendingLedger: null,
    lastRunAt: 0,
    lastAction: '',
    lastError: '',
    lockUntil: 0,
    updatedAt: 0,
  };
}

function normalizePosition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = normalizeSymbol(raw.symbol);
  const qty = Number(raw.qty);
  const costPrice = Number(raw.costPrice);
  if (!symbol || !(qty > 0) || !(costPrice > 0)) return null;
  return {
    symbol,
    qty,
    costPrice,
    quote: Number(raw.quote) > 0 ? Number(raw.quote) : 0,
    at: Number(raw.at) || 0,
    orderId: raw.orderId != null ? String(raw.orderId) : '',
    lotId: raw.lotId != null ? String(raw.lotId) : '',
    closing: raw.closing === true,
  };
}

function normalizeLedger(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'sell' ? 'sell' : raw.kind === 'buy' ? 'buy' : '';
  const symbol = normalizeSymbol(raw.symbol);
  const qty = Number(raw.qty);
  const price = Number(raw.price);
  if (!kind || !symbol || !(qty > 0) || !(price > 0)) return null;
  const costPrice = Number(raw.costPrice);
  return {
    kind,
    symbol,
    qty,
    price,
    quote: Number(raw.quote) > 0 ? Number(raw.quote) : 0,
    fee: Number(raw.fee) > 0 ? Number(raw.fee) : 0,
    costPrice: costPrice > 0 ? costPrice : 0,
    at: Number(raw.at) || Date.now(),
    orderId: raw.orderId != null ? String(raw.orderId) : '',
    lotId: raw.lotId != null ? String(raw.lotId) : '',
  };
}

function normalizeTrade(raw) {
  const base = emptyTrade();
  const data = raw && typeof raw === 'object' ? raw : {};
  const quote = Number(data.quoteUsdt);
  const maxGain = Number(data.maxGain);
  return {
    quoteUsdt: quote >= 5 && quote <= 100000 ? Math.round(quote * 100) / 100 : base.quoteUsdt,
    maxGain:
      Number.isFinite(maxGain) && maxGain > 0 && maxGain <= 5
        ? maxGain
        : base.maxGain,
    autoBuy: data.autoBuy === true,
    autoSell: data.autoSell === true,
    position: normalizePosition(data.position),
    pendingLedger: normalizeLedger(data.pendingLedger),
    lastRunAt: Number(data.lastRunAt) || 0,
    lastAction: String(data.lastAction || ''),
    lastError: String(data.lastError || ''),
    lockUntil: Number(data.lockUntil) || 0,
    updatedAt: Number(data.updatedAt) || 0,
  };
}

function isConflict(error) {
  return /409|conflict/i.test(String((error && error.message) || error));
}

async function updateJson(path, message, mutate) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const file = await loadJson(path);
    const next = await mutate(file.data, file.sha);
    if (!next || next.skipWrite) return { data: file.data, skipped: true };
    try {
      await saveJson(path, next, file.sha, message);
      return { data: next, skipped: false };
    } catch (error) {
      lastError = error;
      if (!isConflict(error)) throw error;
    }
  }
  throw lastError || new Error(`保存 ${path} 冲突`);
}

async function updateTrade(mutate) {
  const saved = await updateJson(TRADE_PATH, 'Update flat trade', (data) => {
    const state = normalizeTrade(data);
    const next = mutate(state);
    if (!next) return { skipWrite: true };
    return normalizeTrade({ ...next, updatedAt: Date.now() });
  });
  return normalizeTrade(saved.data);
}

function clip(text, max) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max) : s;
}

async function loadPrices(symbols) {
  const out = {};
  const list = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  for (let i = 0; i < list.length; i += 8) {
    const chunk = list.slice(i, i + 8);
    const rows = await Promise.all(
      chunk.map(async (symbol) => {
        try {
          return [symbol, await binance.getPrice(symbol)];
        } catch (error) {
          console.warn('price failed', symbol, error && error.message);
          return [symbol, 0];
        }
      }),
    );
    rows.forEach(([symbol, price]) => {
      if (price > 0) out[symbol] = price;
    });
  }
  return out;
}

function nailNotes(data) {
  const map = new Map();
  const nails = Array.isArray(data && data.nails) ? data.nails : [];
  nails.forEach((item) => {
    const symbol = normalizeSymbol(item && item.symbol);
    const note = parseNotePrice(item && item.note);
    if (symbol && note) map.set(symbol, note);
  });
  return map;
}

function observeEntries(data) {
  const src = data && data.entries && typeof data.entries === 'object' ? data.entries : {};
  const sessionAt = Number(data && data.sessionAt) || 0;
  const entries = {};
  Object.keys(src).forEach((key) => {
    const row = src[key];
    const symbol = normalizeSymbol((row && row.symbol) || key);
    if (!symbol || !row) return;
    entries[symbol] = {
      symbol,
      note: parseNotePrice(row.note),
    };
  });
  return { sessionAt, entries };
}

function assetBalance(balances, asset) {
  const row = balances && balances[asset];
  return {
    free: Number(row && row.free) || 0,
    locked: Number(row && row.locked) || 0,
  };
}

function mergeBalances(holdings, live, assets) {
  const balances = { ...(holdings.balances || {}) };
  const now = Date.now();
  assets.forEach((asset) => {
    const row = live && live[asset];
    balances[asset] = {
      free: Number(row && row.free) || 0,
      locked: Number(row && row.locked) || 0,
      at: now,
    };
  });
  return { ...holdings, balances, updatedAt: now };
}

function withMigratedLots(holdings) {
  const base = holdings && typeof holdings === 'object' ? { ...holdings } : {};
  base.entryLots = tradePnl.migrateEntryLotsFromPrices(base);
  return base;
}

function lotExists(holdings, symbol, lotId) {
  const list =
    holdings.entryLots && Array.isArray(holdings.entryLots[symbol])
      ? holdings.entryLots[symbol]
      : [];
  return !!(lotId && list.some((lot) => lot && String(lot.id) === lotId));
}

function consumeLotById(holdings, row) {
  const symbol = row.symbol;
  const migrated = withMigratedLots(holdings);
  const entryLots = tradePnl.cloneLotsMap(migrated.entryLots);
  const list = Array.isArray(entryLots[symbol]) ? entryLots[symbol].slice() : [];
  const idx = list.findIndex((lot) => lot && String(lot.id) === row.lotId);
  if (idx < 0) return null;
  const lot = list[idx];
  const lotQty = Number(lot.qty) || 0;
  const take = Math.min(lotQty, row.qty);
  if (!(take > 0)) return null;
  const fee = row.fee > 0 ? row.fee : take * row.price * FEE_RATE;
  const left = lotQty - take;
  const nextLots = list.slice();
  if (left > 1e-12) nextLots[idx] = { ...lot, qty: left };
  else nextLots.splice(idx, 1);
  if (nextLots.length) entryLots[symbol] = nextLots;
  else delete entryLots[symbol];
  const entryPrices = tradePnl.syncEntryPriceFromLots(
    migrated.entryPrices,
    symbol,
    nextLots,
    row.at,
    'flat-auto-sell',
  );
  return {
    holdings: {
      ...migrated,
      entryLots,
      entryPrices,
      updatedAt: row.at,
    },
    realizedEntries: [
      {
        id: `${symbol}:${row.at}:${lot.id}:${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        label: baseAsset(symbol),
        side: 'sell',
        quantity: take,
        buyPrice: Number(lot.price),
        sellPrice: row.price,
        fee,
        pnl: (row.price - Number(lot.price)) * take - fee,
        at: row.at,
        source: 'flat-auto-sell',
        lotId: lot.id,
      },
    ],
  };
}

async function applyBuyLedger(row, liveBalances) {
  await updateJson(HOLDINGS_PATH, `Flat-trade buy ${row.symbol}`, (data) => {
    const holdings = data && typeof data === 'object' ? data : {};
    const migrated = withMigratedLots(holdings);
    let next = migrated;
    if (!lotExists(migrated, row.symbol, row.lotId)) {
      const added = tradePnl.addBuyLot(migrated, {
        symbol: row.symbol,
        qty: row.qty,
        price: row.price,
        at: row.at,
        source: 'flat-auto-buy',
        id: row.lotId,
      });
      if (!added.lot) throw new Error('买入记账失败');
      next = added.holdings;
    }
    return mergeBalances(next, liveBalances, ['USDT', baseAsset(row.symbol)]);
  });
  await appendActionLog('buy', row.symbol, row.price, row.qty, row.at);
}

async function applySellLedger(row, liveBalances) {
  // 成交即挂常看并置顶：先于持仓/盈亏落账，避免记账失败把离场币漏在旧位置。
  await addSymbolToAlwaysWatch(row.symbol);
  await updateJson(HOLDINGS_PATH, `Flat-trade sell ${row.symbol}`, (data) => {
    const holdings = data && typeof data === 'object' ? data : {};
    const migrated = withMigratedLots(holdings);
    if (row.lotId && !lotExists(migrated, row.symbol, row.lotId)) {
      return mergeBalances(migrated, liveBalances, ['USDT', baseAsset(row.symbol)]);
    }
    const consumed = consumeLotById(migrated, row);
    const next = consumed && consumed.holdings ? consumed.holdings : migrated;
    return mergeBalances(next, liveBalances, ['USDT', baseAsset(row.symbol)]);
  });
  const buyPrice = row.costPrice > 0 ? row.costPrice : row.price;
  const fee = row.fee > 0 ? row.fee : row.qty * row.price * FEE_RATE;
  await appendRealized([
    {
      id: `${row.symbol}:flat-sell:${row.orderId || row.at}:${row.lotId || 'lot'}`,
      symbol: row.symbol,
      label: baseAsset(row.symbol),
      side: 'sell',
      quantity: row.qty,
      buyPrice,
      sellPrice: row.price,
      fee,
      pnl: (row.price - buyPrice) * row.qty - fee,
      at: row.at,
      source: 'flat-auto-sell',
      lotId: row.lotId,
    },
  ]);
  await appendActionLog('sell', row.symbol, row.price, row.qty, row.at);
}

async function appendRealized(rows) {
  await updateJson(PNL_PATH, 'Flat-trade realized', (data) => {
    const base = tradePnl.normalizeTradePnlState(data);
    return {
      entries: base.entries.concat(rows),
      pending: Array.isArray(base.pending) ? base.pending : [],
      updatedAt: Date.now(),
    };
  });
}

/** 平简自动卖出离场后置顶加入常看名单（去重、最新在前）；失败只告警不影响主流程。 */
async function addSymbolToAlwaysWatch(symbol) {
  const key = String(symbol || '').trim().toUpperCase();
  if (!key || key === 'USDT') return;
  try {
    await updateJson(UI_READ_STATE_PATH, `Always-watch add ${key}`, (data) => {
      const state = data && typeof data === 'object' ? { ...data } : {};
      const list = Array.isArray(state.alwaysWatchSymbols)
        ? state.alwaysWatchSymbols
            .map((s) => String(s || '').trim().toUpperCase())
            .filter(Boolean)
        : [];
      state.alwaysWatchSymbols = [key, ...list.filter((s) => s !== key)];
      state.alwaysWatchAt = Date.now();
      return state;
    });
  } catch (error) {
    console.warn('always-watch add failed', error && error.message);
  }
}

function normalizeActionEntry(item) {
  if (!item || typeof item !== 'object') return null;
  const kind = String(item.kind || '').trim();
  const symbols = [
    ...new Set(
      (Array.isArray(item.symbols) ? item.symbols : [])
        .map((symbol) => normalizeSymbol(symbol))
        .filter(Boolean),
    ),
  ].sort();
  if (!kind || !symbols.length) return null;
  const entry = { at: Number(item.at) || Date.now(), kind, symbols };
  const price = Number(item.price);
  if (price > 0) entry.price = price;
  const qty = Number(item.qty);
  if (qty > 0) entry.qty = qty;
  return entry;
}

async function appendActionLog(kind, symbol, price, qty, at) {
  const incoming = normalizeActionEntry({
    at: at || Date.now(),
    kind,
    symbols: [symbol],
    price,
    qty,
  });
  if (!incoming) return;
  await updateJson(
    ACTION_LOG_PATH,
    `Flat-trade ${kind} ${baseAsset(symbol)}`,
    (data) => {
      const prev = Array.isArray(data && data.entries) ? data.entries : [];
      const now = Date.now();
      const entries = [];
      const seen = new Set();
      [incoming, ...prev].forEach((item) => {
        const entry = normalizeActionEntry(item);
        if (!entry) return;
        if (now - (Number(entry.at) || 0) > ACTION_LOG_TTL_MS) return;
        const key = `${entry.at}|${entry.kind}|${entry.symbols.join(',')}|${entry.price || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        entries.push(entry);
      });
      return { entries: entries.slice(0, ACTION_LOG_MAX), updatedAt: now };
    },
  );
}

async function refreshBalances() {
  const account = await binance.getAccountBalances();
  return account.balances || {};
}

function newLotId(symbol, at) {
  return tradePnl.newLotId(symbol, at);
}

async function runFlatTrade() {
  const now = Date.now();
  const result = {
    skipped: false,
    reason: 'ok',
    action: '',
  };
  let state = normalizeTrade((await loadJson(TRADE_PATH)).data);
  if (state.lockUntil > now) {
    result.skipped = true;
    result.reason = 'locked';
    return result;
  }
  try {
    state = await updateTrade((current) => {
      if (current.lockUntil > Date.now()) {
        const error = new Error('locked');
        error.code = 'locked';
        throw error;
      }
      return { ...current, lockUntil: Date.now() + LOCK_MS };
    });
  } catch (error) {
    if (error && error.code === 'locked') {
      result.skipped = true;
      result.reason = 'locked';
      return result;
    }
    throw error;
  }

  const draft = {
    position: state.position,
    pendingLedger: state.pendingLedger,
    lastAction: state.lastAction,
    lastError: '',
  };
  let skipBuy = false;

  const persist = async () => {
    state = await updateTrade((current) => ({
      ...current,
      position: draft.position,
      pendingLedger: draft.pendingLedger,
      lastAction: draft.lastAction,
      lastError: draft.lastError,
      lastRunAt: Date.now(),
      lockUntil: current.lockUntil,
    }));
  };

  try {
    if (draft.pendingLedger) {
      const live = await refreshBalances();
      if (draft.pendingLedger.kind === 'buy') {
        await applyBuyLedger(draft.pendingLedger, live);
      } else {
        await applySellLedger(draft.pendingLedger, live);
        draft.position = null;
        skipBuy = true;
      }
      draft.pendingLedger = null;
      draft.lastError = '';
      await persist();
    }

    if (draft.position && draft.position.closing) {
      draft.position = null;
      draft.lastAction = 'sell';
      skipBuy = true;
      await persist();
    }

    // 对账：外部止损 / 手动卖出已清掉对应分笔时，平简仓残留的仓位一并清掉。
    // 刚买入待记账（pendingLedger=buy）与平仓中（closing）的仓位不动。
    if (
      draft.position &&
      draft.position.lotId &&
      !draft.position.closing &&
      !(draft.pendingLedger && draft.pendingLedger.kind === 'buy')
    ) {
      try {
        const holdFile = await loadJson(HOLDINGS_PATH);
        const holdings = withMigratedLots(holdFile.data);
        if (!lotExists(holdings, draft.position.symbol, draft.position.lotId)) {
          draft.position = null;
          draft.lastAction = 'reconciled-flat';
          draft.lastError = '';
          skipBuy = true;
          await persist();
        }
      } catch (error) {
        console.warn('reconcile flat position failed', error && error.message);
      }
    }

    const observeFile = await loadJson(OBSERVE_PATH);
    const observe = observeEntries(observeFile.data);
    const nailsFile = await loadJson(NAILS_PATH);
    const notes = nailNotes(nailsFile.data);

    if (draft.position) {
      const position = draft.position;
      const prices = await loadPrices([position.symbol]);
      const spot = Number(prices[position.symbol]) || 0;
      const live = await refreshBalances();
      const bal = assetBalance(live, baseAsset(position.symbol));
      const notional = spot > 0 ? (bal.free + bal.locked) * spot : NaN;
      if (!(spot > 0)) {
        draft.lastAction = 'price-error';
        draft.lastError = '现价获取失败，本轮不动仓';
      } else if (!(notional >= DUST_USDT)) {
        draft.position = null;
        draft.lastAction = 'manual-flat';
        draft.lastError = '';
        skipBuy = true;
        await persist();
      } else if (state.autoSell) {
        if (!(bal.free > 0) || !(spot > 0)) {
          draft.lastAction = 'locked';
          draft.lastError = bal.free > 0 ? '' : '数量锁定，本轮不卖';
        } else if (
          !(
            spot * (1 - FEE_RATE) >
            position.costPrice * (1 + (Number.isFinite(SELL_BUFFER) ? SELL_BUFFER : 0.003))
          )
        ) {
          draft.lastAction = 'hold';
          draft.lastError = '';
        } else {
          try {
            const order = await binance.marketSellQty(
              position.symbol,
              Math.min(position.qty, bal.free),
            );
            const sold = binance.filledQtyFromOrder(order);
            const sellPrice = binance.avgPriceFromOrder(order) || spot;
            if (!(sold > 0) || !(sellPrice > 0)) {
              throw new Error('卖出回报无成交量');
            }
            const at = Date.now();
            draft.pendingLedger = {
              kind: 'sell',
              symbol: position.symbol,
              qty: sold,
              price: sellPrice,
              fee: sold * sellPrice * FEE_RATE,
              costPrice: position.costPrice,
              at,
              orderId: order.orderId != null ? String(order.orderId) : '',
              lotId: position.lotId,
            };
            draft.position = { ...position, closing: true };
            draft.lastAction = 'sell';
            draft.lastError = '';
            await persist();
            const after = await refreshBalances();
            await applySellLedger(draft.pendingLedger, after);
            draft.pendingLedger = null;
            draft.position = null;
            skipBuy = true;
            await persist();
          } catch (error) {
            draft.lastAction = 'sell-error';
            draft.lastError = clip(error && error.message ? error.message : error, 180);
            if (draft.position && draft.position.closing && draft.pendingLedger) {
              skipBuy = true;
            }
          }
        }
      } else {
        draft.lastAction = 'hold';
        draft.lastError = '';
      }
    }

    const slotOpen = !draft.position;
    if (skipBuy || !slotOpen || !state.autoBuy) {
      if (!draft.lastAction) draft.lastAction = slotOpen ? 'idle' : 'hold';
      return result;
    }
    if (!(observe.sessionAt > 0)) {
      draft.lastAction = 'no-session';
      draft.lastError = '';
      return result;
    }
    const quote = state.quoteUsdt;
    if (!(quote >= 5) || !(state.maxGain > ENTER_GAIN)) {
      draft.lastAction = 'bad-settings';
      draft.lastError = '额度需 ≥ 5，上限需大于 4.5%';
      return result;
    }

    const symbols = Object.keys(observe.entries);
    const prices = await loadPrices(symbols);
    const live = await refreshBalances();
    const usdtFree = assetBalance(live, 'USDT').free;
    if (!(usdtFree >= quote)) {
      draft.lastAction = 'skip-balance';
      draft.lastError = 'USDT 可用不足，本轮不买';
      return result;
    }

    const candidates = [];
    symbols.forEach((symbol) => {
      const row = observe.entries[symbol];
      const note = notes.get(symbol) || (row && row.note) || 0;
      const spot = Number(prices[symbol]) || 0;
      if (!(note > 0) || !(spot > 0)) return;
      const gain = spot / note - 1;
      if (!(gain >= ENTER_GAIN) || !(gain < state.maxGain)) return;
      const bal = assetBalance(live, baseAsset(symbol));
      const notional = (bal.free + bal.locked) * spot;
      if (notional >= DUST_USDT) return;
      candidates.push({ symbol, gain });
    });
    candidates.sort((a, b) => a.gain - b.gain || a.symbol.localeCompare(b.symbol));
    const pick = candidates[0];
    if (!pick) {
      draft.lastAction = 'skip-none';
      draft.lastError = '';
      return result;
    }

    try {
      const order = await binance.marketBuyQuote(pick.symbol, quote);
      const asset = baseAsset(pick.symbol);
      const net = binance.netFillQtyFromOrder(order, asset);
      const gross = binance.filledQtyFromOrder(order);
      const qty = net > 0 ? net : gross;
      const quoteSpent = Number(order.cummulativeQuoteQty) > 0
        ? Number(order.cummulativeQuoteQty)
        : quote;
      if (!(qty > 0)) throw new Error('买入回报无成交量');
      const costPrice = quoteSpent / qty;
      const at = Date.now();
      const lotId = newLotId(pick.symbol, at);
      draft.position = {
        symbol: pick.symbol,
        qty,
        costPrice,
        quote: quoteSpent,
        at,
        orderId: order.orderId != null ? String(order.orderId) : '',
        lotId,
        closing: false,
      };
      draft.pendingLedger = {
        kind: 'buy',
        symbol: pick.symbol,
        qty,
        price: costPrice,
        quote: quoteSpent,
        at,
        orderId: draft.position.orderId,
        lotId,
      };
      draft.lastAction = 'buy';
      draft.lastError = '';
      await persist();
      const after = await refreshBalances();
      await applyBuyLedger(draft.pendingLedger, after);
      draft.pendingLedger = null;
      await persist();
      result.action = `buy ${pick.symbol}`;
    } catch (error) {
      if (!draft.position) {
        draft.lastAction = 'buy-error';
        draft.lastError = clip(error && error.message ? error.message : error, 180);
      } else {
        draft.lastError = clip(
          `已买入，记账下轮补：${error && error.message ? error.message : error}`,
          180,
        );
      }
    }
    return result;
  } finally {
    try {
      await updateTrade((current) => ({
        ...current,
        position: draft.position,
        pendingLedger: draft.pendingLedger,
        lastAction: draft.lastAction,
        lastError: draft.lastError,
        lastRunAt: Date.now(),
        lockUntil: 0,
      }));
    } catch (error) {
      console.warn('flat trade unlock failed', error && error.message);
    }
  }
}

function isHttpEvent(event) {
  if (!event || typeof event !== 'object') return false;
  if (event.httpMethod || event.rawPath || event.path) return true;
  const rc = event.requestContext;
  return !!(rc && (rc.http || rc.path));
}

exports.main_handler = async (event) => {
  if (isHttpEvent(event)) {
    return {
      isBase64Encoded: false,
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        hint: '定时触发才会交易；请用腾讯云定时器，不要把函数 URL 当交易入口',
      }),
    };
  }
  try {
    const result = await runFlatTrade();
    console.log('flat-trade', JSON.stringify(result));
    return result;
  } catch (error) {
    console.error('flat-trade failed', error && error.stack ? error.stack : error);
    try {
      await updateTrade((current) => ({
        ...current,
        lastAction: 'error',
        lastError: clip(error && error.message ? error.message : error, 180),
        lastRunAt: Date.now(),
        lockUntil: 0,
      }));
    } catch (saveError) {
      console.warn('flat trade error save failed', saveError && saveError.message);
    }
    throw error;
  }
};
