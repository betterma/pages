# 现状地图（开发用，2026-12-09 校对）

> 这不是产品说明书，是**改代码前先看这一页**的速查。
> `KLINE-SYSTEM.md` 描述的是较早的「观察池 + 破点高」版本，多处已与线上代码不一致，
> 以本文件 + 代码为准。两者冲突时，**代码赢**。

---

## 1. 一句话定位

币安现货盯盘 + 半自动交易台：**每日便签 → 签幅筛选 → 平简观察 → 自动/手动下单 → 通知告警**。
所有跨设备状态存在 GitHub JSON，云函数是定时大脑，页面是唯一交互入口。

演进顺序（理解代码时按这个顺序看，别按旧文档）：

1. 观察池 + 窗口上涨 + 盯一下 + 记一笔 + 破点高
2. 改为「钉子」体系，观察池退成后台宇宙
3. 钉子五栏 + 平简观察 + 天平/直拉/回踩/首绿通知 + 实盘持仓与下单

---

## 2. 模块地图

| 模块 | 路径 | 职责 | 与其他模块关系 |
|---|---|---|---|
| 钉盘主界面 | `kline.html`（47.5k 行 / 1.7MB） | 全部业务 UI | 读写根目录 `watch-*.json` |
| 路径配置 | `kline-mode.js`（50 行） | 档案/路径集中定义，现只有 `crypto` | 被 kline.html 读取 |
| 共享状态 SDK | `watch-favorites.js`（6.6k 行） | GitHub Contents 读写 + 409 重试 | 所有页面共用 |
| 令牌保险库 | `github-token-vault.js` + `vault-seal.html` | 加密内嵌 token，用时解锁 | 页面写 GitHub 前必须先解锁 |
| 冲榜雷达 | `watch.html` | 24h 榜 + OBS 历史 | 只读 |
| OKX 链上自选 | `okx/` | Solana/Robinhood 自选 K 线 | 独立，仅共用 token vault |
| 合约只读版 | `futures/` | 三栏，无买卖账本 | 与现货零共用（`fut-*.json`） |
| 自然周钉子 | `kline-week/` | 钉子宇宙本周涨幅榜 | **只读** `watch-nails.json` |
| 链上打新 | `solana/`、`eth/`、`eth-index.html` | 发现/合约提取/url 归档 | 独立 |
| 宝宝记录 | `baby/` | 葫芦宝成长记录 | 完全独立 |
| 华为云 notify | `cloud-function-notify/`（24 个 js） | 5 分钟主循环 | 读写 `watch-*.json` |
| 华为云 monitor | `cloud-function-monitor/` | 币安 24h → OBS 全档 + GitHub 瘦身档 | 供页面/notify 读 |
| 腾讯云 flat-trade | `cloud-function-flat-trade/` | **实盘**自动买/卖 | 读 `watch-flat-observe.json` 写 `watch-holdings.json` |
| 腾讯云 manual | `cloud-function-manual-tencent/` | 函数 URL：`/ping` `/balances` `/buy` `/sell` | 只下单，不碰状态文件 |
| 模拟盘 | `cloud-function-sim/`、`trade.html`、`trade-sim.js` | 虚拟资金 | 与真仓隔离（`watch-sim-*.json`） |
| CI | `.github/workflows/deploy-pages.yml` | 只在页面代码变更时部署 | 忽略 `watch-*.json` 等高频写入 |

---

## 3. kline.html 内部结构

| 行段 | 内容 |
|---|---|
| 1 – ~12.7k | CSS（钉子护眼换肤、贴边面板、焦点栏、毛玻璃层级等） |
| ~12.7k | `KLINE_MODE` / `KLINE_PROFILE` / `KLINE_PATHS` |
| ~12.76k | **功能开关区**（见下） |
| ~12.76k – 12.9k | `CONFIG`（路径、并发、动量参数、止损阈值）+ `DURATION_MS` + `KLINE_VIEWS` |
| ~12.9k – 14.7k | 钉子分栏/排序/筛选/蒙蔽/换肤等 UI 常量与 setter |
| 14.7k – 34k | 渲染族：`renderNail*` / `refreshNail*` / `renderMomNotes*` / `renderBreakHigh*` |
| 34k – 43k | 图表族：`renderKlineCard` / `refreshSingleKlineCard` / `renderKlines` |
| 43k – 47k | `refreshAll`、事件绑定、启动 |

**功能开关（最容易踩坑）**

```js
const FEATURE_CAPTURE_PICK = false; // 捕捉精选下线
const FEATURE_BREAK_HIGH   = false; // 破点高整块下线（含 10 分钟检测 + GitHub 读写）
const MOM_NOTES_FEATURE    = false; // 记一笔下线（钉子便签不受影响）
const NAIL_BROWSE_MASK_ENABLED = false; // 钉子蒙蔽浏览关闭
```

代码没删，改 `true` 可恢复。**不要按旧文档去改一个根本没在跑的分支。**

**视图**：`body[data-active-view="nails"]` 时整页切到钉子抽屉；五栏固定
`["pinned", "focus", "autopin", "notice", "radar"]` = 置顶 / 重点 / 自动盯 / 通知 / 雷达。

---

## 4. 数据文件契约

### 4.1 钉子与便签

| 文件 | 写入方 | 关键字段 |
|---|---|---|
| `watch-nails.json` | 页面（钉/便签/置顶/拖序）、notify（日切、自动盯、过期清退） | `nails[]`：`symbol` `note` `noteAt` `pinned` `pinnedAt` `order` `exitedAt`；顶层 `browseMaskAt` `browseRevealed` `dismissedNails` |
| `watch-pins.json` | 页面 + notify | `pins[]`：`symbol` `pinPrice` `pinnedAt` `source`（`manual`/`auto-cloud`/`auto-rising`/`buy`/`renew`） |
| `watch-nail-green-notices.json` | notify | `items[]`：`kind`（首绿/续绿）`openTime` `alertPrice` `notifyPrice`；只保留当前 4h 窗 |
| `watch-nail-green-alert.json` | notify | `bySymbol`：同根 openTime 去重 |
| `watch-nail-daily-reset.json` | notify | 当日是否已执行日切 |
| `watch-bstock-nails.json` | 页面 | 代币化美股（B 股）独立钉子板 |

### 4.2 观察 / 通知

| 文件 | 写入方 | 说明 |
|---|---|---|
| `watch-flat-observe.json` | 页面（一键平简开一轮）+ notify（进池/15 分钟记点） | `entries`：`enterGain` `note` `samples[]`；`insights` |
| `watch-flat-observe-archive.json` | 页面 | 上一轮曲线归档 |
| `watch-balance-notices.json` | notify | 天平 / 直拉 / 回踩，按 `batchAt` 分批 |
| `watch-balance-alert.json` | notify | 网页冷却 `lastNoticeAt` + 企微冷却 `lastSentAt` |
| `watch-pullback-volume.json` | notify | 回踩观察/回踩放量状态，同币同档冷却 4h |
| `watch-overlook.json` | notify | 俯瞰名单 |
| `watch-notify-state.json` | notify（页面只读） | `lastPinNotify` `lastPositionNotify` `risingZoneSnap(Seeded)` `autoPinEvents` `dropAlerts` |
| `watch-notify-health.json` | notify | 心跳，>15 分钟偏慢、12 小时标红 |
| `watch-ui-read-state.json` | 页面 | 已读基线、俯瞰/回踩置顶快照、雷达归集 |

### 4.3 持仓与交易

| 文件 | 说明 |
|---|---|
| `watch-holdings.json` | **真实币安余额**（`balances`）+ `entryPrices` + `entryLots` + `stopCancel`；来源含 `flat-auto-buy`、`manual` |
| `watch-sell-tasks.json` | 限价卖出；`live: true` 才真下单；数量 = 可用 × `sellPercent`，价 = `max(最低价, 买一)` |
| `watch-buy-tasks.json` | 限价买入；价 = `min(最高价, 卖一)` |
| `watch-flat-trade.json` | 平简交易开关：`quoteUsdt` `maxGain` `autoBuy` `autoSell` `position` `lockUntil` |
| `watch-trade-pnl.json` | 分笔成本 / FIFO 盈亏 |
| `watch-positions.json` | 纸面持仓（旧，`positions` 现为空） |
| `watch-sim-holdings.json` / `watch-sim-sell-tasks.json` | 模拟盘，起始 10000 USDT |
| `watch-action-log.json` | 动作日志，页面合并云端 `autoPinEvents`，保留 7 天 |

---

## 5. 云函数与触发器

| 函数 | 平台 | 频率 | 主线职责 |
|---|---|---|---|
| `notify` | 华为云 | 5 分钟（`0 */5 * * * *`） | 自动盯边沿 → 天平/直拉 → 首绿 → 平简进池与采样 → 俯瞰 → 回踩 → 持有余额 → 买卖任务 → 盈亏 → 健康心跳 |
| `notify`（第二触发器） | 华为云 | 30–60 秒 | 只在触发器名含 `buy-open` 时跑 `runBuyOpenPoll`：轮询挂单成交，**不下新单** |
| `monitor` | 华为云 | 15 分钟 | 币安 24h → OBS 全档 + GitHub 瘦身档（含 `r[]` 紧凑名次） |
| `flat-trade` | 腾讯云（新加坡） | 5 分钟 | 签幅买最弱一只 → 赚 0.3% 自动卖 |
| `manual-tencent` | 腾讯云（函数 URL） | 按调用 | 现价市价买/卖、查余额，Bearer 鉴权 |
| `sim` | 华为云 | 1–5 分钟 | 模拟盘止损 |
| `trade` | 华为云 | 30 分钟 | 纸面交易（`TRADE_MODE=paper`） |
| `okx` | 华为云 | 5–15 分钟 | OKX 链上 K 线缓存 |
| `fut` / `week` / `baby-evening` | 华为云 | 各自 | 合约版 / 周线版 / 宝宝记录 |

**整包上传**是硬要求：`cloud-function-notify` 漏传任意模块会静默降级（`overlook-pin.js`、`pullback-volume.js`、`flat-observe.js` 都是软加载）。只更新 `index.js` 会报 `main is not a function`。

---

## 6. 关键业务口径

| 概念 | 口径 |
|---|---|
| 钉子 | 一个币 + 一个便签价；`pinned` 是置顶，`order` 是拖拽序 |
| 签幅 | `现价 / 便签价 - 1`，整页第一排序口径 |
| 日切 | 北京时间 0:00，notify 给**非置顶**钉子刷成现价；重置前 2 小时页面提示「先置顶」 |
| 一键平简 | 置顶栏全部钉子写现价便签 + 开新一轮 `flat-observe` 会话 |
| 平简观察区 | 便签后涨幅 ≥ **4.5%** 进池（粘性，跌回只隐藏）；云端每 15 分钟记签幅点 |
| flat-trade | 同一时刻只持一只；`[4.5%, maxGain)` 内买签幅最低；扣费后高出成本 **0.3%** 才卖；尘埃当空仓 |
| 天平 | 盯后曾 `low < pinPrice`，现价 > 跌破 K 最低收盘，且现价 ≥ 盯价 |
| 直拉 | 盯后实体从未跌破钉价（下影不算），现价 > 盯价 |
| 回踩放量 | 大实体 → 回踩 → 缩量 → 放量收阳；分「回踩观察（预警）」「回踩放量（确认）」 |
| 首绿 | 便签后有水位，4h 当前根染绿 → 写通知，仅当前窗口有效 |
| 自动盯 | 云端对比 `risingZoneSnap` 边沿：新进区才钉；掉出区只记日志，**不取消** |
| 自动盯过期清退 | 自动盯钉子落在 18 根 4h 最旧前 1/3 → 移除；豁免仅限「置顶且非 auto 来源」的钉子，`pinnedSource=auto` 的置顶钉仍会被清退；持仓币另受保护不清退 |
| 强制止损 | 相对买入 ≤ −5% → 全屏锁，确认后只删持仓记录 |

---

## 7. 与 `KLINE-SYSTEM.md` 的偏差（务必注意）

| 项 | 旧文档 | 代码实际 |
|---|---|---|
| 破点高 | 核心，10 分钟推企微 | `FEATURE_BREAK_HIGH = false`，已下线 |
| 记一笔 | 第二核心，200 条 | `MOM_NOTES_FEATURE = false`，已下线 |
| 观察池阈值 | 前 30 | 由云端 `watch-home-prefs.json` 的 `watchPoolRank` 双端共用（范围 10–100）；页面 `getWatchPoolRank()` 与 `auto-pin.js` 的 `loadWatchPoolRankFromPrefs()` 读同一份偏好。代码默认 30，`kline.html` 的 `CONFIG.WATCH_POOL_RANK = 35` 为初始回退值；当前云端偏好为 35 |
| 是否下单 | 「不会真实下单」 | 已有实盘：flat-trade 自动 + manual 手动，`live: true` 生效 |
| 主界面 | 观察池卡片墙 | 钉子五栏 + 平简观察，行情主页已减负下线 |

---

## 8. 开发约定

1. 跨设备持久化状态**只写 GitHub JSON**；`localStorage` 只放排序偏好、浮窗关闭、一次性 toast。
2. 写 JSON 一律 `GET(带 sha) → mutate → PUT`，遇 409 重试（SDK 已封装）。
3. 老功能用 `FEATURE_*` / `*_ENABLED` 开关关，**不删代码**。
4. 币安并发有上限：卡片 10、动量 12（`CONFIG`）。新增批量请求前先看现有常量与分批逻辑。
5. 页面写 GitHub 前必须先 `GithubTokenVault.ensureUnlocked()`；任何 token 不写进文件、不写进 `query`。
6. 高频 JSON 写入不会触发 Pages 构建；只有页面代码变更才部署。
7. 改云函数后必须整包重传，并核对新增模块是否已在部署清单里。

---

## 9. 已知问题 / 待办

- [x] ~~**观察池阈值双端不一致**：前端 35 vs 云函数 30。~~ 已收敛：双端共用云端 `watch-home-prefs.json` 的 `watchPoolRank`（当前 35，代码默认 30，范围 10–100），不再是双端各算各的。
- [ ] OKX 模块：接口返回 `HTTP 401 / code 50125`（Key 或地区无权限），行情停在 2026-12-03；需在 Onchain OS 后台修 Key，并整包重传 `cloud-function-okx`（`index.js` + `okx-client.js`）。
- [ ] `KLINE-SYSTEM.md` 需要按本文件更新一次（或直接标注「历史版本」）。
- [ ] 实盘链路的密钥只存在于云函数环境变量，仓库内不得出现 Key / token。

---

*最后校对：2026-12-09，基于 commit `a9226a4` 之后的 main。*