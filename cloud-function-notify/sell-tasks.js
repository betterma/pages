'use strict';

/**
 * 闄愪环鍗栧嚭浠诲姟锛氱綉椤靛啓鍏?watch-sell-tasks.json锛屾湰妯″潡鍦?notify 瀹氭椂閲屾墽琛屻€?
 * 榛樿 dry-run锛沗live: true`锛堥〉闈㈠紑鍏冲啓鍏?JSON锛夋墠鐪熶笅鍗曘€?
 * 鏁伴噺=鍙敤脳%锛屼环鏍?max(minSell, bid)銆?
 */

const { loadJson, saveJson } = require('./github-wecom');
const spot = require('./binance-spot');
const { appendTradeActionLog } = require('./trade-action-log');
const {
  TRADE_PNL_PATH,
  consumeSellFifo,
  migrateEntryLotsFromPrices,
  normalizeTradePnlState,
} = require('./trade-pnl');

const SELL_TASKS_PATH = process.env.SELL_TASKS_PATH || 'watch-sell-tasks.json';
const HOLDINGS_PATH = process.env.HOLDINGS_PATH || 'watch-holdings.json';
const UI_READ_STATE_PATH = process.env.UI_READ_STATE_PATH || 'watch-ui-read-state.json';

/**
 * 成交后先 FIFO 销账，再写 action-log。
 * 必须检查 recordSellFillFifo 返回值（失败用 return null，try/catch 接不住）。
 */
async function afterSellFilled(task) {
  let fifo = null;
  try {
    fifo = await recordSellFillFifo(task);
  } catch (error) {
    console.warn('sell fill fifo failed', error && error.message);
    fifo = null;
  }
  if (!fifo || !fifo.ok) {
    task.fifoFailed = true;
    task.fifoFailReason = (fifo && fifo.reason) || 'fifo-null';
    console.warn(
      'sell fifoFailed',
      JSON.stringify({
        symbol: task.symbol,
        reason: task.fifoFailReason,
        qty: task.lastQty,
        price: task.lastPrice,
      }),
    );
  } else {
    task.fifoFailed = false;
    task.fifoFailReason = null;
  }
  try {
    await appendTradeActionLog(
      'sell',
      task.symbol,
      task.lastPrice,
      task.lastQty,
    );
  } catch (error) {
    console.warn('sell fill log failed', error && error.message);
  }
  // 成交即挂常看并置顶到首位：独立于 FIFO / 盈亏落账是否成功，
  // 避免 no-realized、持仓落账失败等分支把离场币漏在旧位置。
  await addSymbolToAlwaysWatch(task.symbol);
  return fifo;
}

/**
 * 限价/止损成交后：FIFO 扣 lots，追加 watch-trade-pnl。
 */
async function recordSellFillFifo(task) {
  const symbol = normalizeSymbol(task && task.symbol);
  const qty = Number(task && task.lastQty);
  const sellPrice = Number(task && task.lastPrice);
  if (!symbol || !(qty > 0) || !(sellPrice > 0)) return { ok: false, reason: 'bad-args' };
  const isStop = String(task.kind || '') === 'stop';
  const source = isStop ? 'stop' : 'limit-sell';
  const at = Date.now();
  const feeGuess = qty * sellPrice * 0.001;

  let holdingsFile;
  try {
    holdingsFile = await loadJson(HOLDINGS_PATH);
  } catch (error) {
    console.warn('sell fifo holdings load failed', error && error.message);
    return { ok: false, reason: 'holdings-load' };
  }
  let holdings =
    holdingsFile.data && typeof holdingsFile.data === 'object'
      ? { ...holdingsFile.data }
      : {};
  holdings.entryLots = migrateEntryLotsFromPrices(holdings);
  // 不再用 task.entryPrice 写入 entryPrices：止损任务上的 entryPrice 是触发基准，
  // 不是真实买入成本；写成 task-entry 会污染已实现盈亏。无 lots / 无成本时如实漏记。
  const hasLots =
    Array.isArray(holdings.entryLots && holdings.entryLots[symbol]) &&
    holdings.entryLots[symbol].length > 0;
  const priced =
    holdings.entryPrices &&
    Number(holdings.entryPrices[symbol] && holdings.entryPrices[symbol].price) >
      0;
  if (!hasLots && !priced) {
    console.warn(
      'sell fifo skip inventing cost from task.entryPrice',
      JSON.stringify({
        symbol,
        kind: task && task.kind,
        taskEntry: Number(task && task.entryPrice) || null,
        qty,
        sellPrice,
      }),
    );
  }
  const applyFifo = (state) => {
    const migrated = migrateEntryLotsFromPrices(state);
    return consumeSellFifo(migrated, {
      symbol,
      qty,
      sellPrice,
      fee: feeGuess,
      source,
      at,
    });
  };
  let consumed = applyFifo(holdings);
  let realized = (consumed && consumed.realizedEntries) || [];
  if (!realized.length) return { ok: false, reason: 'no-realized' };
  // 409 sha 冲突：函数执行较长，可能与上一轮/持仓同步重叠写入；
  // 冲突时重新拉取最新持仓，在最新状态上重算 FIFO 再 PUT（口径对齐 focus-zone）。
  let holdingsSha = holdingsFile.sha;
  let holdingsSaveError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await saveJson(
        HOLDINGS_PATH,
        consumed.holdings,
        holdingsSha,
        `FIFO sell lots ${symbol}`,
      );
      holdingsSaveError = null;
      break;
    } catch (error) {
      holdingsSaveError = error;
      const message = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(message) || attempt >= 2) break;
      try {
        const latest = await loadJson(HOLDINGS_PATH);
        holdingsSha = latest && latest.sha;
        const fresh =
          latest && latest.data && typeof latest.data === 'object'
            ? { ...latest.data }
            : {};
        consumed = applyFifo(fresh);
        realized = (consumed && consumed.realizedEntries) || [];
        if (!realized.length) {
          return { ok: false, reason: 'no-realized-on-retry' };
        }
      } catch (_) {
        holdingsSha = null;
      }
    }
  }
  if (holdingsSaveError) {
    console.warn(
      'sell fifo holdings save failed',
      holdingsSaveError && holdingsSaveError.message,
    );
    return { ok: false, reason: 'holdings-save' };
  }

  let pnlFile;
  try {
    pnlFile = await loadJson(TRADE_PNL_PATH);
  } catch (error) {
    pnlFile = { data: { entries: [], updatedAt: 0 }, sha: null };
  }
  const base = normalizeTradePnlState(pnlFile.data);
  const nextEntries = base.entries.concat(realized);
  const nextState = {
    entries: nextEntries,
    pending: Array.isArray(base.pending) ? base.pending : [],
    updatedAt: at,
  };
  try {
    await saveJson(
      TRADE_PNL_PATH,
      nextState,
      pnlFile.sha,
      `Realized PnL ${symbol} ${source}`,
    );
  } catch (error) {
    console.warn('sell fifo trade-pnl save failed', error && error.message);
    // lots 已扣、流水未落：写入 pending 供重试/审计（不自动改历史 entries）
    let pendingFile;
    try {
      pendingFile = await loadJson(TRADE_PNL_PATH);
    } catch (_) {
      pendingFile = {
        data: { entries: [], pending: [], updatedAt: 0 },
        sha: null,
      };
    }
    try {
      const pendingBase = normalizeTradePnlState(pendingFile.data);
      const pendingRows = realized.map((row) => ({
        ...row,
        pendingAt: at,
        pendingReason: 'pnl-save-failed',
      }));
      const pendingState = {
        entries: pendingBase.entries,
        pending: (pendingBase.pending || []).concat(pendingRows),
        updatedAt: at,
      };
      await saveJson(
        TRADE_PNL_PATH,
        pendingState,
        pendingFile.sha,
        `Pending realized ${symbol}`,
      );
      return {
        ok: false,
        reason: 'pnl-save-failed-pending',
        pending: true,
        pieces: realized.length,
        source,
      };
    } catch (pendingErr) {
      console.warn(
        'sell fifo pending save failed',
        pendingErr && pendingErr.message,
      );
      return {
        ok: false,
        reason: 'pnl-save-failed',
        pieces: realized.length,
        source,
      };
    }
  }
  const total = realized.reduce((sum, row) => sum + Number(row.pnl), 0);
  console.log(
    'sell fifo pnl',
    JSON.stringify({ symbol, source, pieces: realized.length, total }),
  );
  // 挂常看已统一在 afterSellFilled 成交漏斗里做，这里不再重复置顶。
  return { ok: true, total, pieces: realized.length, source };
}

function baseAssetOf(symbol) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  if (!key) return '';
  if (key === 'USDT') return 'USDT';
  return key.endsWith('USDT') ? key.slice(0, -4) : key;
}

function normalizeSymbol(raw) {
  let key = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!key) return '';
  if (key === 'USDT') return '';
  if (!key.endsWith('USDT')) key += 'USDT';
  return key;
}

/** 把成交离场的币种置顶加入常看名单（去重、最新在前）；失败只告警不影响主流程。 */
async function addSymbolToAlwaysWatch(symbol) {
  const key = String(symbol || '').trim().toUpperCase();
  if (!key || key === 'USDT') return;
  let file;
  try {
    file = await loadJson(UI_READ_STATE_PATH);
  } catch (error) {
    console.warn('always-watch load failed', error && error.message);
    return;
  }
  const state = file.data && typeof file.data === 'object' ? { ...file.data } : {};
  const list = Array.isArray(state.alwaysWatchSymbols)
    ? state.alwaysWatchSymbols
        .map((s) => String(s || '').trim().toUpperCase())
        .filter(Boolean)
    : [];
  state.alwaysWatchSymbols = [key, ...list.filter((s) => s !== key)];
  state.alwaysWatchAt = Date.now();
  try {
    await saveJson(UI_READ_STATE_PATH, state, file.sha, `Always-watch add ${key}`);
  } catch (error) {
    console.warn('always-watch save failed', error && error.message);
  }
}

function emptyState() {
  return { updatedAt: 0, live: false, tasks: [] };
}

function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = normalizeSymbol(raw.symbol);
  if (!symbol) return null;
  const kind =
    String(raw.kind || '')
      .trim()
      .toLowerCase() === 'stop'
      ? 'stop'
      : 'limit';
  const stopKeyRaw = String(raw.stopKey || '')
    .trim()
    .toLowerCase();
  const stopKey =
    kind === 'stop' && (stopKeyRaw === 'stop3' || stopKeyRaw === 'stop5')
      ? stopKeyRaw
      : kind === 'stop'
        ? 'stop3'
        : null;
  const id =
    String(raw.id || '').trim() ||
    (kind === 'stop' && stopKey
      ? `${symbol}-${stopKey}`
      : `${symbol}-${Number(raw.createdAt) || 0}`);
  let sellPercent = Number(raw.sellPercent);
  if (!Number.isFinite(sellPercent) || sellPercent <= 0) sellPercent = 100;
  if (sellPercent > 100) sellPercent = 100;
  const minSell = Number(raw.minSell);
  const triggerPrice = Number(raw.triggerPrice);
  const entryPrice = Number(raw.entryPrice);
  const status = String(raw.status || 'paused').toLowerCase();
  const orderType =
    kind === 'stop' ||
    String(raw.orderType || '')
      .trim()
      .toUpperCase() === 'MARKET'
      ? 'MARKET'
      : 'LIMIT';
  return {
    id,
    symbol,
    kind,
    stopKey,
    orderType,
    sellPercent,
    minSell:
      kind === 'stop'
        ? 0
        : Number.isFinite(minSell) && minSell > 0
          ? minSell
          : 0,
    triggerPrice:
      kind === 'stop' && Number.isFinite(triggerPrice) && triggerPrice > 0
        ? triggerPrice
        : null,
    entryPrice:
      Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null,
    enabled: raw.enabled !== false,
    status,
    openOrderId: raw.openOrderId != null ? String(raw.openOrderId) : null,
    lastPrice: Number(raw.lastPrice) || null,
    lastQty: Number(raw.lastQty) || null,
    wouldSell: raw.wouldSell && typeof raw.wouldSell === 'object' ? raw.wouldSell : null,
    skipReason: raw.skipReason ? String(raw.skipReason) : null,
    lastError: raw.lastError ? String(raw.lastError).slice(0, 240) : null,
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

function normalizeState(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  const tasks = [];
  (Array.isArray(data.tasks) ? data.tasks : []).forEach((item) => {
    const task = normalizeTask(item);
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

async function pollOpenOrder(task, context) {
  const order = await spot.getOrder(task.symbol, task.openOrderId, context);
  const status = String(order.status || '').toUpperCase();
  task.updatedAt = Date.now();
  if (status === 'FILLED') {
    task.status = 'filled';
    task.enabled = false;
    task.openOrderId = null;
    task.skipReason = null;
    task.lastError = null;
    task.lastQty = Number(order.executedQty) || task.lastQty;
    task.lastPrice = spot.fillAvgPrice(order) || Number(order.price) || task.lastPrice;
    task._removeAfterFill = true;
    await afterSellFilled(task);
    return 'filled';
  }
  if (status === 'CANCELED' || status === 'REJECTED' || status === 'EXPIRED') {
    task.status = 'armed';
    task.openOrderId = null;
    task.skipReason = `order-${status.toLowerCase()}`;
    return 'rearmed';
  }
  if (status === 'PARTIALLY_FILLED') {
    task.status = 'partial';
    task.lastQty = Number(order.executedQty) || task.lastQty;
    return 'partial';
  }
  task.status = 'order_open';
  return 'open';
}

async function planAndMaybePlace(task, context, live) {
  // 只认 kind=stop；勿用 orderType 误伤其它任务
  const isStop = String(task.kind || '') === 'stop';
  const filters = await spot.getSymbolFilters(task.symbol, context);
  const asset = baseAssetOf(task.symbol);
  const free = await spot.getFreeBalance(asset, context);
  const rawQty = free * (task.sellPercent / 100);
  const qty = spot.floorToStep(rawQty, filters.stepSize);
  if (!(qty > 0) || (Number.isFinite(filters.minQty) && qty < filters.minQty)) {
    task.skipReason = 'qty-too-small';
    task.wouldSell = { free, qty: 0, sellPercent: task.sellPercent };
    task.updatedAt = Date.now();
    return 'skip';
  }

  const book = await spot.getBookTicker(task.symbol, context);
  const bid = Number(book.bidPrice);
  if (!Number.isFinite(bid) || bid <= 0) {
    task.skipReason = 'no-bid';
    task.updatedAt = Date.now();
    return 'skip';
  }

  if (isStop) {
    const trigger = Number(task.triggerPrice);
    if (!(Number.isFinite(trigger) && trigger > 0)) {
      task.skipReason = 'bad-trigger';
      task.updatedAt = Date.now();
      return 'skip';
    }
    if (bid > trigger) {
      task.skipReason = 'above-trigger';
      task.wouldSell = { free, qty, bid, triggerPrice: trigger, price: null };
      task.updatedAt = Date.now();
      return 'skip';
    }
    const stopNotional = qty * bid;
    if (
      Number.isFinite(filters.minNotional) &&
      filters.minNotional > 0 &&
      stopNotional < filters.minNotional
    ) {
      task.skipReason = 'below-minNotional';
      task.wouldSell = {
        free,
        qty,
        bid,
        triggerPrice: trigger,
        notional: stopNotional,
      };
      task.updatedAt = Date.now();
      return 'skip';
    }
    task.wouldSell = {
      free,
      qty,
      bid,
      triggerPrice: trigger,
      price: bid,
      notional: stopNotional,
      sellPercent: task.sellPercent,
      orderType: 'MARKET',
      live: !!live,
    };
    task.skipReason = null;
    task.lastError = null;
    task.lastQty = qty;
    task.lastPrice = bid;
    task.updatedAt = Date.now();
    if (!live) {
      task.status = 'armed';
      task.skipReason = 'dry-run';
      return 'dry-run';
    }
    const mkt = await spot.marketSell(task.symbol, qty, context);
    task.openOrderId = mkt.orderId != null ? String(mkt.orderId) : null;
    const mktStatus = String(mkt.status || '').toUpperCase();
    task.lastQty = Number(mkt.executedQty) || qty;
    task.lastPrice = spot.fillsAvgPrice(mkt) || Number(mkt.price) || bid;
    if (mktStatus === 'FILLED' || Number(mkt.executedQty) > 0) {
      task.status = 'filled';
      task.enabled = false;
      task.openOrderId = null;
      task.skipReason = null;
      task.lastError = null;
      task._removeAfterFill = true;
      await afterSellFilled(task);
      return 'filled';
    }
    task.status = 'order_open';
    return 'placed';
  }

  if (task.minSell > 0 && bid < task.minSell) {
    task.skipReason = 'below-minSell';
    task.wouldSell = {
      free,
      qty,
      bid,
      minSell: task.minSell,
      price: null,
    };
    task.updatedAt = Date.now();
    return 'skip';
  }

  let price = spot.alignPriceCeil(
    Math.max(task.minSell || 0, bid),
    filters.tickSize,
  );
  if (task.minSell > 0 && price + 1e-12 < task.minSell) {
    price = spot.alignPriceCeil(task.minSell, filters.tickSize);
  }
  if (!(price > 0)) {
    task.skipReason = 'bad-price';
    task.updatedAt = Date.now();
    return 'skip';
  }
  const notional = qty * price;
  if (
    Number.isFinite(filters.minNotional) &&
    filters.minNotional > 0 &&
    notional < filters.minNotional
  ) {
    task.skipReason = 'below-minNotional';
    task.wouldSell = { free, qty, bid, price, notional };
    task.updatedAt = Date.now();
    return 'skip';
  }

  task.wouldSell = {
    free,
    qty,
    bid,
    price,
    notional,
    sellPercent: task.sellPercent,
    live: !!live,
  };
  task.skipReason = null;
  task.lastError = null;
  task.lastQty = qty;
  task.lastPrice = price;
  task.updatedAt = Date.now();

  if (!live) {
    task.status = 'armed';
    task.skipReason = 'dry-run';
    return 'dry-run';
  }

  const order = await spot.limitSell(task.symbol, qty, price, context);
  task.openOrderId = order.orderId != null ? String(order.orderId) : null;
  const placeStatus = String(order.status || '').toUpperCase();
  if (placeStatus === 'FILLED') {
    task.status = 'filled';
    task.enabled = false;
    task.openOrderId = null;
    task.skipReason = null;
    task.lastError = null;
    task.lastQty = Number(order.executedQty) || qty;
    task.lastPrice = spot.fillAvgPrice(order) || price;
    task._removeAfterFill = true;
    await afterSellFilled(task);
    return 'filled';
  }
  task.status = 'order_open';
  return 'placed';
}

async function cancelAndDrop(task, context) {
  if (task.openOrderId) {
    try {
      await spot.cancelOrder(task.symbol, task.openOrderId, context);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      // 宸叉垚浜?宸叉挙閿€锛氫粛鍏佽浠庝换鍔″垪琛ㄧЩ闄?
      if (!/UNKNOWN_ORDER|does not exist|-2011|-2013/i.test(message)) {
        throw error;
      }
    }
  }
  task.openOrderId = null;
  task._removeAfterFill = true;
  task.status = 'canceled';
  task.enabled = false;
  task.updatedAt = Date.now();
  return 'canceled';
}

/**
 * @returns {Promise<object>}
 */
async function runSellTasks(options) {
  const opts = options || {};
  const now = Number(opts.now) || Date.now();
  const context = opts.context || null;
  const result = {
    skipped: false,
    reason: null,
    live: false,
    hasKeys: spot.hasKeys(context),
    checked: 0,
    dryRun: 0,
    placed: 0,
    filled: 0,
    canceled: 0,
    skippedTask: 0,
    errors: [],
  };

  if (!result.hasKeys) {
    result.skipped = true;
    result.reason = 'missing-api-keys';
    return result;
  }

  let file;
  try {
    file = await loadJson(SELL_TASKS_PATH);
  } catch (error) {
    result.skipped = true;
    result.reason = `load-failed:${error.message || error}`;
    return result;
  }

  const state = normalizeState(file.data);
  const live = !!state.live;
  result.live = live;
  if (!state.tasks.length) {
    result.skipped = true;
    result.reason = 'no-tasks';
    return result;
  }

  let changed = false;
  // 同币先跑 stop5 再 stop3，便于跳空时 -5% 成功后接管 -3%。
  const stopSkipIds = new Set();
  const orderedTasks = state.tasks.slice().sort((a, b) => {
    if (!a || !b) return 0;
    const aStop = a.kind === 'stop' ? 1 : 0;
    const bStop = b.kind === 'stop' ? 1 : 0;
    if (aStop !== bStop) return bStop - aStop;
    if (a.kind === 'stop' && b.kind === 'stop' && a.symbol === b.symbol) {
      const ar = a.stopKey === 'stop5' ? 0 : a.stopKey === 'stop3' ? 1 : 2;
      const br = b.stopKey === 'stop5' ? 0 : b.stopKey === 'stop3' ? 1 : 2;
      return ar - br;
    }
    return 0;
  });

  function supersedeStop3(symbol, permanent) {
    const key = String(symbol || '').toUpperCase();
    state.tasks.forEach((other) => {
      if (
        other &&
        String(other.symbol).toUpperCase() === key &&
        other.kind === 'stop' &&
        other.stopKey === 'stop3' &&
        !other.openOrderId
      ) {
        stopSkipIds.add(other.id);
        other.skipReason = 'superseded-by-stop5';
        other.updatedAt = now;
        // 仅真下单成交后才丢掉 -3%；dry-run 只本轮跳过，避免模拟把档位删光
        if (permanent) {
          other._removeAfterFill = true;
          other.status = 'canceled';
          other.enabled = false;
        }
      }
    });
  }

  for (const task of orderedTasks) {
    if (task.status === 'filled' || task.status === 'done') continue;
    result.checked += 1;
    try {
      if (task.status === 'cancel_requested') {
        await cancelAndDrop(task, context);
        changed = true;
        result.canceled += 1;
        continue;
      }
      if (!task.enabled) continue;
      if (task.status === 'paused') {
        if (task.openOrderId) {
          const poll = await pollOpenOrder(task, context);
          changed = true;
          if (poll === 'filled') {
            result.filled += 1;
            if (task.kind === 'stop' && task.stopKey === 'stop5') {
              supersedeStop3(task.symbol, true);
            }
          }
        }
        continue;
      }
      if (task.openOrderId) {
        const poll = await pollOpenOrder(task, context);
        changed = true;
        if (poll === 'filled') {
          result.filled += 1;
          if (task.kind === 'stop' && task.stopKey === 'stop5') {
            supersedeStop3(task.symbol, true);
          }
        }
        continue;
      }
      if (stopSkipIds.has(task.id)) {
        changed = true;
        result.skippedTask += 1;
        continue;
      }
      // -5% 已挂单未完结时，不要再打 -3%
      if (
        task.kind === 'stop' &&
        task.stopKey === 'stop3' &&
        state.tasks.some(
          (t) =>
            t &&
            t.kind === 'stop' &&
            t.stopKey === 'stop5' &&
            String(t.symbol).toUpperCase() ===
              String(task.symbol).toUpperCase() &&
            (t.openOrderId ||
              t.status === 'order_open' ||
              t.status === 'partial' ||
              t.status === 'cancel_requested'),
        )
      ) {
        task.skipReason = 'superseded-by-stop5';
        task.updatedAt = now;
        changed = true;
        result.skippedTask += 1;
        continue;
      }
      if (
        task.status === 'armed' ||
        task.status === 'error' ||
        task.status === 'partial'
      ) {
        const action = await planAndMaybePlace(task, context, live);
        changed = true;
        if (action === 'dry-run') {
          result.dryRun += 1;
          if (task.kind === 'stop' && task.stopKey === 'stop5') {
            supersedeStop3(task.symbol, false);
          }
        } else if (action === 'placed') {
          result.placed += 1;
          if (task.kind === 'stop' && task.stopKey === 'stop5') {
            supersedeStop3(task.symbol, false);
          }
        } else if (action === 'filled') {
          result.filled += 1;
          if (task.kind === 'stop' && task.stopKey === 'stop5') {
            supersedeStop3(task.symbol, true);
          }
        } else if (action === 'skip') result.skippedTask += 1;
      }
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      task.lastError = message.slice(0, 240);
      task.status = 'error';
      task.updatedAt = now;
      changed = true;
      result.errors.push(`${task.symbol}:${message.slice(0, 120)}`);
    }
  }

  const keptTasks = state.tasks.filter((task) => !task._removeAfterFill);
  if (keptTasks.length !== state.tasks.length) changed = true;

  if (!changed) {
    result.reason = 'no-change';
    return result;
  }

  const next = {
    updatedAt: now,
    live: !!state.live,
    tasks: keptTasks.map((task) => {
      const copy = { ...task };
      delete copy._removeAfterFill;
      return copy;
    }),
  };
  let listSha = file.sha;
  let listSaveError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await saveJson(
        SELL_TASKS_PATH,
        next,
        listSha,
        `Sell tasks sync live=${live ? 1 : 0} dry=${result.dryRun} place=${result.placed} fill=${result.filled} cancel=${result.canceled}`,
      );
      listSaveError = null;
      break;
    } catch (error) {
      listSaveError = error;
      const message = error && error.message ? error.message : String(error);
      if (!/409|conflict|sha/i.test(message) || attempt >= 2) break;
      try {
        const latest = await loadJson(SELL_TASKS_PATH);
        listSha = latest && latest.sha;
      } catch (_) {
        listSha = null;
      }
    }
  }
  if (listSaveError) {
    const message =
      listSaveError && listSaveError.message ? listSaveError.message : String(listSaveError);
    if (/409|conflict|sha/i.test(message)) {
      result.skipped = true;
      result.reason = 'conflict';
      return result;
    }
    throw listSaveError;
  }

  result.reason = 'ok';
  return result;
}

module.exports = {
  runSellTasks,
  normalizeState,
  normalizeTask,
  SELL_TASKS_PATH,
};
