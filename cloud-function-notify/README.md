# 自动盯 · 天平企微

定时事件函数：默认每 5 分钟读取 GitHub 盯一下、记住、持仓，拉币安现价。  
观察池 `watch-data`：只读 **GitHub 热库**（含紧凑名次 `r[]`，读入展开为 ranks）。

## 自动盯（默认不推送）

未盯币进入（或已在）24h 前 30 / 观察池时写入盯一下、`watch-action-log.json`、记一笔与钉子；**默认不发微信/企微**。  
含两类：边沿**新进**，以及 **在池却未盯**的补漏（`catch-up`）。  
已盯币**掉出前 30 / 观察池**只写捕捉日志（`掉出窗口`）。  
**已取消回暖**：已盯币再次进区不会改钉价、不写回暖日志、不推送。

盯一下离开方式：

1. **触底退出**（周期低点自动清钉）
2. **用户手动取消盯一下**
3. **过期清退**（见下：自动盯钉子落在 18 根 4h 最旧前 1/3）

- `AUTO_PIN_PUSHPLUS`：默认 `0`；`1` 才发 PushPlus（需 `PUSHPLUS_TOKEN`）。
- `AUTO_PIN_WECOM`：默认 `0`；`1` 才发企微（需 `WECOM_WEBHOOK_POSITIONS`）。

网页刷新不再单独自动盯。

## 自动盯钉子过期清退

定时里在写完自动盯钉子之后：对「钉子页有钉、且对应 pin 为自动盯」的标的拉 **18 根 4h**；若 `pinnedAt` 落在最旧前 1/3（含已滚出左缘 → index 0），则从 `watch-nails.json` 移除该钉，并清掉对应自动盯 pin。  
**置顶钉子除外**（`pinned` / `pinnedAt`）。不写入 `dismissedNails`，以便回前 30 时再自动盯可重新钉入。

- `STALE_AUTO_PIN_NAILS`：默认 `1`；`0` 关闭
- `STALE_NAIL_LIMIT`：默认 `18`；`STALE_NAIL_CHECK_MAX` 默认 `12`（防与天平/染绿叠超时；`0`=全查）；并发 `STALE_NAIL_CONCURRENCY`（默认 4）
- 剩余时间不足 25s 时本轮跳过清退
## 检测健康度（网页入口）

每轮定时在天平 / 荧光绿跑完后写入 `watch-notify-health.json`（与业务状态分离，避免 `notify-state` 条件保存漏心跳）。  
网页通知页标题旁「健康」可读：上次跑到何时、本轮应查/已查、是否全量扫完、游标（`CHECK_MAX>0` 时）、命中/推送、错误。  
超过约 15 分钟未更新视为偏慢，2 小时告警，**12 小时（半天）标红**——用来发现云函数停摆。

- 路径：`NOTIFY_HEALTH_PATH`（默认 `watch-notify-health.json`）

## 天平 / 直拉（企微文字 + K 线）

对自动盯（`auto-rising` / `auto-cloud` / `auto-rewarm`）每轮检查（默认**全查**冷却到期的）：

1. **天平**：盯后曾 `low < pinPrice`（影线算跌破），现价 **>** 跌破 K 最低收盘，且现价 **>=** 盯价（含等于；盯价与当前窗方向无关）  
2. **直拉**：盯后实体从未跌破 pin（`min(open,close)`；下影不算），现价 **>** 盯价  

形态命中后：
1. **网页** `watch-balance-notices.json`：落盘（近 24h，同币只留最新）——**不要求**当前 4h 窗上涨；按企微批次 `batchAt` 分组展示  
2. **企微**：仅窗上涨时发一条摘要：`======20.27======` + 换行 + `N个`（不再逐币发图）；详情看网页  

冷却拆开（默认各 30 分钟）：网页用 `lastNoticeAt`，企微用 `lastSentAt`。未窗上涨时不写企微冷却。币被新批次带走后，旧批次若空则网页不再显示该时段。

- 去重状态：`watch-balance-alert.json`
- 网页列表：`watch-balance-notices.json`（`BALANCE_NOTICES_PATH`）
- `BALANCE_ALERT`：默认 `1`；`0` 关闭
- `BALANCE_ALERT_COOLDOWN_MS`：默认 `1800000`（30 分钟）
- Webhook：`WECOM_WEBHOOK_PINS` → 否则 `WECOM_WEBHOOK_POSITIONS` / `WECOM_WEBHOOK_URL`
- `BALANCE_ALERT_SEND_MAX`：默认 `0`=窗上涨命中全部计入本批摘要；设为正数可限制单批个数
- 若设置了限推：优先从未发过企微的，再按冷却更久 / 首次进通知更早
- 企微每批仅 1 条文本摘要（时间戳 + 数量）
- 企微推送失败**不写**企微冷却与 `batchAt`，下轮再发
- `BALANCE_ALERT_CHECK_MAX`：默认 `0`=**企微冷却到期全查**；设为正数则单轮限量并用 `checkCursor` 轮询
- 并发 `BALANCE_ALERT_CONCURRENCY`（默认 8）；全查时建议函数超时 ≥ 120s

## 回踩观察 / 回踩放量（仅网页，不发企微）

仅扫描**自动盯池** 4h K（含成交量）：启动大实体 → 回踩 → 缩量观察 → 放量收阳确认。

- `kinds`：`回踩观察`（预警）/ `回踩放量`（执行确认），写入同一 `watch-balance-notices.json`（与天平/直拉并集；同币 kinds 合并）
- 网页筛选芯片：**回踩**（观察 + 放量）；独立摘要条；点摘要进通知分栏「回踩置顶」区（置顶/刷新/移出；移出后本命中不再进摘要，直到再次命中）
- 回踩置顶快照 + 移出水位：`watch-ui-read-state.json` 的 `pullbackFocusRows` / `pullbackFocusAt` / `pullbackFocusDismissed`（与俯瞰 `overlookFocus*` 同模式，电脑/手机一致）
- 状态：`watch-pullback-volume.json`；同币同 tier 默认冷却 4h
- `PULLBACK_VOLUME`：默认 `1`；`0` 关闭
- `PULLBACK_VOLUME_CHECK_MAX`：默认 `24`；并发 `PULLBACK_VOLUME_CONCURRENCY`（默认 6）

## 排序动态（notes-rank 快照）

云函数在 **5 分钟定时**里检查：距上一帧 ≥ **约 30 分钟** 则对「记一笔 ∪ 盯一下」（去拉黑）按共享排序维度算分，**只对网页 K 线视图那一批**（各维度 Top10 命中并集，`hitCount>0`）拍快照，写入 `watch-notes-rank-snaps.json`；与上一帧对比后写动作日志 `rank-new` / `rank-up`（「排序动态」，保留 1 天）。**不对比列表里的全部币。不依赖网页打开。**

排序维度读 `watch-notes-rank-prefs.json`（网页改 notes-rank 表头多选时写入；与页面同一套 hitCount + 主序逻辑）。默认：`keys=["change2h","noteAt","change1h"]`，`last="change2h"`（近2h + 记时 + 近1h，优先近2h）。需要 1h/2h 时拉 15m K 线计算。

- `NOTES_RANK_SNAP_ENABLED`：默认 `0`（记一笔旁路已减负关闭）；`1` 可临时恢复。
- `MOM_NOTES_AUTO_WRITE`：默认 `0`；`1` 时自动盯仍会写 `watch-mom-notes.json`。
- `NOTES_RANK_SNAP_INTERVAL_MS`：默认 `1800000`（30 分钟）。

## 钉子荧光绿（仅网页，不发企微）

定时里读取 `watch-nails.json`：有便签水位的钉子，拉 **4h** K 线，站在当前时刻回看 `noteAt` 之后的窗口。  
当**当前根已染绿**（首绿 / 续绿），且该根 `openTime` 尚未记过 → **只写**页面通知列表，**不再发企微**。  
通知列表只保留**当前 4h 窗**；进入新窗时自动清掉旧窗通知。

- 去重状态：`watch-nail-green-alert.json`（按 openTime 同根只记一次）
- 页面通知列表：`watch-nail-green-notices.json`（仅当前窗，含 `readAt`；网页可重画近似图）
- `NAIL_GREEN_ALERT`：默认 `1`；`0` 关闭
- `NAIL_GREEN_CHECK_MAX` 默认 `0`=每轮全查；并发 `NAIL_GREEN_CONCURRENCY`（默认 8）

## 平简观察区

网页「一键平简」会：给置顶分栏全部钉子写现价便签，并清空开启一轮 `watch-flat-observe.json`（`sessionAt` / `lastSampleAt`）。此后主定时（约 5 分钟）：

1. **进池**：扫 `watch-nails.json`；仅 `noteAt ≥ sessionAt`（本轮平简后的便签），涨幅 `(现价/便签价 - 1) ≥ 4.5%` → 进观察区（粘性，跌回不踢，云端继续 15m 记点）
2. **记点**：距 `lastSampleAt`（开局=平简时刻）≥ 15 分钟时，给池内每币记一个简幅点（曲线用）；进池当刻先记首点
3. **页面**：观察列表只显示当前签幅 ≥ 4.5% 的，按签幅从高到低；跌破门槛仅隐藏，不清池

- `FLAT_OBSERVE_ENABLED`：默认 `1`；`0` 关闭
- `FLAT_OBSERVE_ENTER_GAIN`：默认 `0.045`
- `FLAT_OBSERVE_SAMPLE_MS`：默认 `900000`（15 分钟）

## 钉子每日便签现价（北京时间 0:00）

定时里按 **Asia/Shanghai（北京时间）** 日历日：若今日尚未跑过，则对 `watch-nails.json` 里**非置顶**钉子写入当前现价便签（刷新 `noteAt`）；置顶不动。  
状态写入 `watch-nail-daily-reset.json`。

网页提示（进入钉子页）：

1. **重置前 2 小时**（约 22:00–0:00）：提醒先置顶，并显示距 0:00 还有多少分钟；点确定本轮不再提示  
2. **重置完成后**：提示「便签已重置」；点确定本轮不再提示  

- `NAIL_DAILY_RESET_ENABLED`：默认 `1`；`0` 关闭
- `NAIL_DAILY_RESET_TZ`：默认 `Asia/Shanghai`
- `NAIL_DAILY_RESET_PROMPT_MS`：默认 `7200000`（重置前预警窗口）

## 仅网页、不推微信

1. **持仓** → `lastPositionNotify`（企微浮窗右侧）
2. **盯一下上涨文案** → `lastPinNotify`（企微浮窗左侧）
4. **排序动态** → 读 `watch-action-log.json`（由云函数写入）

## 部署

1. **整包上传**本目录全部 `.js`（至少 `index.js` + `notify.js` + `auto-pin.js` + `github-wecom.js` + `kline-chart.js` + `mom-notes-shared.js` + `notes-rank-snap.js` + `nail-green-alert.js` + `balance-alert.js` + `overlook-pin.js` + `pullback-volume.js` + `prune-stale-auto-pin-nails.js` + `nail-daily-reset.js` + `flat-observe.js` + `holdings.js` + `runtime-env.js` + `binance-spot.js` + `sell-tasks.js` + `buy-tasks.js` + `entry-stop.js` + `trade-pnl.js` + `trade-action-log.js`）。只更新 `index.js` 会出现 `main is not a function`。漏传 `overlook-pin.js` / `pullback-volume.js` 时定时任务仍能跑，但俯瞰/回踩会静默跳过；漏传 `flat-observe.js` 时平简观察区静默跳过；漏传 `mom-notes-shared.js` 时记一笔/排行会降级（见 `notify.js` 软加载）。
2. Handler：`index.handler`，Node.js 18+
3. **超时建议 ≥ 60～120 秒**
4. 定时触发器（主任务）：`0 */5 * * * *`（约每 5 分钟：盯价 / 俯瞰 / 买卖任务全量等）
5. **可选第二定时器（买入挂单快轮询）**：同一函数再加一个触发器，建议 `0/30 * * * * *` 或 `0 * * * * *`（30–60 秒）。触发器名称含 `buy-open`（或 Message/`mode`=`buy-open-poll`），则**只**跑 `runBuyOpenPoll`：轮询已有 `openOrderId` → FILLED 立刻 seed 分笔/止损，**不下新单**。无挂单时零 Binance 调用。主 5 分钟任务仍会兜底。
6. 环境变量：

| 变量 | 必填 | 说明 |
|------|------|------|
| `GITHUB_TOKEN` | 是 | 读写 GitHub JSON |
| `WECOM_WEBHOOK_PINS` | 天平推送建议 | 天平企微 webhook（可回落到 POSITIONS/URL） |
| `AUTO_PIN_PUSHPLUS` | 否 | 默认 `0` |
| `AUTO_PIN_WECOM` | 否 | 默认 `0` |
| `PUSHPLUS_TOKEN` | 否* | 仅当 `AUTO_PIN_PUSHPLUS=1` |
| `BALANCE_ALERT` | 否 | 默认 `1` |
| `PRICE_ALERTS_PUSH` | 否 | 默认 `false`：价格提醒**仅页面提醒**（只写 `hitAt` 给网页，不推企微/微信）。设为 `true` 才恢复企微/PushPlus 连推 |
| `NOTES_RANK_SNAP_ENABLED` | 否 | 默认 `0`（记一笔排序快照关闭） |
| `MOM_NOTES_AUTO_WRITE` | 否 | 默认 `0`；`1` 时自动盯写 mom-notes |
| `BINANCE_API_KEY` / `BINANCE_API_SECRET` | 持有/卖出 | 现货 Key（可读账户；真下单还需交易权限）。支持 HMAC 或 Ed25519 PEM |

\* 默认不推自动盯时可不配 PushPlus。

## 持有余额

- 配置：`watch-holdings.json`（钉子屏「持有」浮窗指定关注币种）
- 每轮拉账户，回填关注列表里的 `free` / `locked`

## 限价卖出 / 买入任务

- 卖出：`watch-sell-tasks.json` — 数量 = 币可用 × 卖%；价格 = `max(最低价, 买一)`；买一 &lt; 最低价则跳过
- 买入：`watch-buy-tasks.json` — 花费 = USDT 可用 × 买%；价格 = `min(最高价||卖一, 卖一)`；卖一 &gt; 最高价则跳过
- 均为 LIMIT GTC；**默认 dry-run**（`wouldSell` / `wouldBuy`）
- 真下单：钉子页「持有」里打开 **卖出实盘 / 买入实盘**（写入 JSON 的 `live: true`）；成交后写动作日志 `buy`/`sell`，并从任务列表移除
