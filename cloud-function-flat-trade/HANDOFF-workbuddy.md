# 交接文 · 平简观察自动交易（给 WorkBuddy 交叉验证）

> 作者：上一任 Cursor Agent（Composer）  
> 日期：2026-12-07  
> 仓库：`pages` · 新包 `cloud-function-flat-trade/` + 页面设置条 + `watch-flat-trade.json`  
> **读者请注意：照旧不采信自述；请直接读真实文件 + 静态断言 / 桩跑。未部署前禁止对真仓开自动买。**

---

## 0. 用户最怕什么（验收第一优先级）

**设定 30 USDT 时，绝对不能把账户全部 USDT 余额拿去买。**

同类事故还包括：

- 一轮买多只（应永远只占一个槽位）
- 持仓未平又买第二只
- 卖出时把该币全部余额卖掉（含手动仓），而不是只卖自动槽位记录的 `qty`
- 把 `usdtFree` 当成下单金额（余额只用于「够不够 30」的门槛）

请 WorkBuddy **把这条当 P0 安全门**，先否证再谈功能对不对。

---

## 1. 产品定稿（验收口径）

| 项 | 定稿 |
|---|---|
| 云 | **腾讯云新加坡** 独立定时函数 ≈5m；**不**挂进华为 `cloud-function-notify` |
| 进池 / 采样 | 仍由华为 notify 的 `flat-observe.js` 负责；本包**只读** `watch-flat-observe.json` |
| 设置 | USDT 额度 `quoteUsdt`、上限 `maxGain`(m%)、自动买、自动卖；共享 `watch-flat-trade.json`（**不是** localStorage） |
| 买入带 | 签幅 ∈ `[4.5%, m%)`；只从观察池选；多候选取**签幅最低**且 ≥4.5% |
| 槽位 | **同一时间只自动持有一只**；卖光 / 手动卖到尘埃后槽空，下一轮才可再买 |
| 已有手动仓 | 该 symbol 名义 ≥ 尘埃 → **跳过**，不自动买 |
| 余额不足 | 本轮 skip，**不关开关** |
| 下单失败 | 槽位保持空（买失败）或保持仓（卖失败），不关开关 |
| 卖出利润 | 扣费后现价相对**本笔成本**须再高出约 0.3%：`spot*(1-fee) > costPrice*(1+0.003)`（`FLAT_TRADE_SELL_BUFFER`） |
| 卖量 | `Math.min(position.qty, bal.free)`，不得默认卖 `bal.free` 全量 |
| 账本 | 买：`addBuyLot` source `flat-auto-buy`；卖：扣对应 lot + `watch-trade-pnl.json` + action log |
| UI | 观察模式 ·「平简观察」段标题**下方**设置条；持有段表现与手动买一致 |
| 默认 | `autoBuy=false` `autoSell=false` `quoteUsdt=30` `maxGain=0.1`（10%） |

尘埃：`HOLDINGS_DUST_USDT` 默认 `0.1`（名义）。

---

## 2. 文件清单

### 新包（待部署）

| 文件 | 角色 |
|------|------|
| `cloud-function-flat-trade/index.js` | `main_handler` + `runFlatTrade` |
| `cloud-function-flat-trade/binance.js` | 从 manual-tencent 拷贝；买用 `quoteOrderQty` |
| `cloud-function-flat-trade/github.js` | GitHub JSON 读写 |
| `cloud-function-flat-trade/trade-pnl.js` | 从 notify 拷贝；纯函数 |
| `cloud-function-flat-trade/README.md` | 部署步骤 |
| `watch-flat-trade.json` | 共享设置 + 槽位 |

### 页面 / 共享库（已改，未要求 commit）

| 文件 | 角色 |
|------|------|
| `watch-favorites.js` | `FLAT_TRADE_PATH` / load / patch / normalize |
| `kline.html` | 设置条 DOM/CSS、保存、轮询刷新状态 |

### 不应被本功能改写的

- `cloud-function-notify/notify.js` / `flat-observe.js`（进池逻辑）
- `cloud-function-manual-tencent/`（手动 HTTP 买卖仍独立）

---

## 3. Cursor 自述已做（请用代码否证）

1. 买入：`binance.marketBuyQuote(pick.symbol, quote)`，其中 `quote = state.quoteUsdt`（来自 JSON，经 `>=5 && <=100000` 规范化）。  
2. 买入前：`usdtFree >= quote` 才下单；否则 `skip-balance`。**没有**把 `usdtFree` 传给下单函数。  
3. `binance.marketBuyQuote` 内部：`quoteOrderQty: Number(quoteOrderQty).toFixed(2)`，市价买按**报价金额**，不是按全部余额。  
4. 有 `position`（非尘埃）时整轮不进买分支。  
5. 卖：`marketSellQty(symbol, Math.min(position.qty, bal.free))`。  
6. 重叠定时：`lockUntil` 约 3 分钟；失败在 `finally` 清锁。  
7. 成交先写 `pendingLedger` 再记账；失败下轮重试；卖成功后清空 `position`。  
8. 页面只 patch 设置字段（quote / maxGain / switches），**页面不自己下单**。

**未做 / 已知边界**

- 腾讯云函数**尚未部署**；开关开了也不会真下单，直到你部署并配好定时器 + API Key。  
- 本机无 Node，Cursor **未**跑运行时桩测。  
- 卖出「有利润」用现价估算，不是成交后再决定；成交后按真实均价记账。  
- 若币安把手续费从标的扣，成本用 `cumQuote/netQty`；与手动买路径对齐。  
- `maxGain` 默认 0.1；用户从未书面指定默认 m%，可改但需文档同步。  
- 重叠锁是软锁（靠 JSON）；极端双实例仍可能竞态——请 WB 评估是否要再加硬约束。

---

## 4. 请 WB 必查（P0 · 资金安全）

### A. 额度绝不能膨胀成「全仓」

请用 ripgrep + 读函数体确认，并建议桩测：

- [ ] `runFlatTrade` 买入调用**只有** `marketBuyQuote(symbol, quote)`，`quote` 来自 `state.quoteUsdt`。  
- [ ] **禁止**出现：`marketBuyQuote(symbol, usdtFree)`、`quoteOrderQty: balances.USDT.free`、按比例 `usdtFree * pct` 且 pct 可到 1 且未封顶为 `quoteUsdt`。  
- [ ] `binance.js` 的 BUY 订单字段必须是 `quoteOrderQty`，**不能**是无数量上限的 MARKET BUY 其它形态。  
- [ ] 桩：账户 USDT free=5000，`quoteUsdt=30` → 断言下单参数 `quoteOrderQty === "30.00"`（或数值 30），且**从未**出现 5000。  
- [ ] 桩：`quoteUsdt=30` 但 free=20 → **不下单**，`lastAction=skip-balance`。  
- [ ] 页面 `commitFlatTradeSettingsFromDom` 写入的 `quoteUsdt` 经同样上下限；非法输入不得 silent 变成「用全部余额」。

### B. 单槽位

- [ ] `position` 非空且名义 ≥ 尘埃 → 本轮零买入。  
- [ ] 一次 `runFlatTrade` 成功路径最多一笔 buy。  
- [ ] 候选多个时只 `candidates[0]`（签幅升序）。  
- [ ] 手动卖到尘埃：清 `position`，**同轮** `skipBuy=true`（避免立刻再买）。  
- [ ] 已有手动非尘埃仓的 symbol 不进候选。

### C. 卖出不误伤手动仓

- [ ] 卖量 = `min(position.qty, free)`，不是 `free` 全卖。  
- [ ] 记账优先按 `lotId` 扣自动买那一笔；不要 FIFO 误吃更早的手动 lot（若实现退回 FIFO，必须说明并标风险）。  
- [ ] 自动卖关着时：有仓也不下卖单。

### D. 开关与失败语义

- [ ] 余额不足 / 买失败 / 卖失败：**不**把 `autoBuy`/`autoSell` 写成 false。  
- [ ] 买失败后 `position` 仍为 null（除非订单其实已成交且进入 pendingLedger 补偿路径）。  
- [ ] 默认 JSON：`autoBuy`/`autoSell` 均为 false。

### E. 隔离

- [ ] 交易逻辑不在 `cloud-function-notify` 定时主路径里。  
- [ ] 本包不写 `watch-flat-observe.json` 的 entries（只读）。  
- [ ] 不把交易写进 manual-tencent HTTP（那是页面手动点买卖用的）。

---

## 5. 请 WB 必查（P1 · 规则正确性）

- [ ] 进场：`gain >= 0.045 && gain < maxGain`（注意是 **&lt; m**，不是 ≤）。  
- [ ] 无 `sessionAt` → 不买（`no-session`）。  
- [ ] 利润：`spot * (1 - FEE_RATE) > costPrice * (1 + SELL_BUFFER)`（FEE 默认 0.001，SELL_BUFFER 默认 0.003）。  
- [ ] 买成本：`cummulativeQuoteQty / netQty`（优先 net）。  
- [ ] `source`：`flat-auto-buy` / `flat-auto-sell`；action log kind 仍为 `buy`/`sell`（页面交易记录可识别）。  
- [ ] GitHub 409：读写有重试。  
- [ ] 页面设置条仅观察模式可见；状态文案「空仓」/「持有 XXX」。

---

## 6. 建议接手步骤

1. **先做 §4A 静态 + 桩**（不下真单）：mock `marketBuyQuote` / `getAccountBalances` / `loadJson`，跑一轮假账户。  
2. 再查单槽位与卖量（§4B/C）。  
3. 对照 `kline.html` 设置条：改 30 → 保存后读 `watch-flat-trade.json` 是否真是 30。  
4. 部署前：确认环境变量只有该函数用的 Key；定时器 5m；**不要**配函数 URL 当交易入口。  
5. 首次真仓：额度改成交易所最小名义附近（如 6–10U）、上限收紧、只开自动买一轮，盯 Binance 成交额是否 ≈ 设定值。  
6. 回执建议文件名：`wb-approval-flat-trade-YYYY-MM-DD.md`（可放本目录或 `.workbuddy/`）。

---

## 7. 用户原话摘要（需求来源）

- 不要腾讯 1 分钟扫进池；观察仍华为 5m。  
- 单独自动交易区；USDT 数量 + 自动买/卖开关 + 上限 m%。  
- 买：>4.5% 且 &lt; m%；卖：扣费后有利润就卖。  
- **不是**每个符合条件的都买 30U；同一时间只允许一个币。  
- 自动卖或手动卖清空后，若自动买仍开，再走买逻辑。  
- 余额不足跳过；手动卖后自动卖无事可做；尘埃=空仓。  
- 云函数另起，放腾讯；页面设置放观察区标题下。  
- 持有段展示与手动买一样。  
- **本次交接额外强调：交叉验证，千万别逻辑出错把整个余额都交易了。**

---

## 8. Cursor 自评风险（请 WB 重点打脸）

| 风险 | 说明 |
|------|------|
| 竞态双买 | 仅靠 `lockUntil` JSON；若定时重叠 + 写延迟，理论上可能双实例都见空仓（需评估） |
| 卖量 vs 余额 | 若自动买后又手动加仓同币，`min(position.qty, free)` 只卖自动数量，**残留手动仓**——符合「不误伤」但槽位清掉后可能再买同币 |
| pendingLedger | 买已成交记账失败时下轮补偿；若补偿与人工改 holdings 冲突，需看日志 |
| `migrateEntryLotsFromPrices` | 返回的是 lots map；包装函数 `withMigratedLots` 必须只赋 `entryLots`（曾写错过，请确认当前代码正确） |
| 未部署 | 代码在仓内 ≠ 线上已跑；验收时区分「读代码」与「已上线」 |

---

**回执请明确写一句：**  
`quoteUsdt=30 且余额远大于 30 时，下单 quoteOrderQty 仅为 30，从未使用全部可用 USDT。`  
证据：桩输出或代码行号 + 关键读结论。
