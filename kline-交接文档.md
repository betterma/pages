# kline 盯盘系统 · 交接文档

> 交接范围：`kline.html` 钉子页分栏功能、数据链路、云函数部署、GitHub 提交与密钥交接。
> 校对基准：`betterma/pages` main（2026-12-20，`274983e76`）。代码与本文冲突时，**以代码为准**；行号会随改版漂移，定位以函数名/常量名为准。
> 配套速查：仓库内 `KLINE-现状地图.md`（改代码前先看）、`KLINE-SYSTEM.md`（历史版本，多处已过时）。

---

## 1. 系统架构总览

```
浏览器（唯一交互入口 kline.html）
   │  读：GitHub raw / Contents API 拉 watch-*.json
   │  写：GET(带 sha) → 改 → PUT，409 重试（SDK 封装在 watch-favorites.js）
   ▼
GitHub 仓库内的 watch-*.json（跨设备持久化状态，高频读写）
   ▲
   │  定时大脑：每 5 分钟（notify）/ 15 分钟（monitor）等
云函数（华为云 / 腾讯云）：拉行情、判定信号、写状态、下单、推送
```

- **页面不存业务状态**：跨设备状态只写 GitHub JSON；`localStorage` 只放排序偏好、浮窗关闭、当前停留分栏、一次性 toast。
- **云函数是大脑，页面是手脚**：信号判定、买卖任务、持仓对账都在云函数；页面只负责展示和手动操作。
- **部署两层**：页面代码改了走 GitHub Pages 构建；`watch-*.json` 高频数据改动**不触发** Pages 构建。

---

## 2. 仓库与线上地址

| 仓库 | 远端 | 作用 | 线上地址 |
|---|---|---|---|
| `betterma/pages` | `https://github.com/betterma/pages.git` | 主站：kline 盯盘页 + 全部云函数源码 + 业务 JSON | `https://www.zhangyixuan.space/pages/kline.html` |
| `betterma/betterma.github.io` | `https://github.com/betterma/betterma.github.io.git` | 组织根站点（CNAME `www.zhangyixuan.space`），放独立工具页（如 AI 提示词生成器） | `https://www.zhangyixuan.space/` |

> 两仓都由同一个 GitHub 账号 `betterma` 管理；页面写 GitHub 用的是同一枚 PAT（classic `ghp_` 开头，scope `repo`）。

### 云函数源码目录（都在 pages 仓库内）

| 目录 | 平台 | 频率 | 主线职责 |
|---|---|---|---|
| `cloud-function-notify/` | 华为云 | 5 分钟（另有 30–60s 买轮询触发器） | 主循环：自动盯边沿 → 俯瞰 → 天平/直拉 → 首绿 → 平简进池采样 → 回踩 → 持仓对账 → 买卖任务 → FIFO 盈亏 → 健康心跳 |
| `cloud-function-monitor/` | 华为云 | 15 分钟 | 币安 24h 榜 → OBS 全档 + GitHub 瘦身档（紧凑名次 `r[]`） |
| `cloud-function-flat-trade/` | 腾讯云（新加坡） | 5 分钟 | 实盘自动买卖：签幅买最弱一只，扣费后高出成本 0.3% 自动卖 |
| `cloud-function-manual-tencent/` | 腾讯云 | 按调用 | 函数 URL：`/ping` `/balances` `/buy` `/sell`，只下单不碰状态 |
| `cloud-function-okx/` | 华为云 | 5–15 分钟 | OKX 链上自选 K 线缓存 |
| `cloud-function-sim/` | 华为云 | 1–5 分钟 | 模拟盘止损（`watch-sim-*.json`，与真仓隔离） |
| `cloud-function-trade/` | 华为云 | 30 分钟 | 纸面交易（`TRADE_MODE=paper`） |

---

## 3. kline.html 五大分栏（钉子页）

钉子页主体分栏定义在 `kline.html` 内：

```js
const NAIL_SEGMENTS = ["pinned", "focus", "autopin", "notice", "radar"];
const NAIL_SEG_LABELS = {
  pinned: "置顶", focus: "重点", autopin: "自动盯", notice: "通知", radar: "雷达",
};
```

> 代码里实际是 **5 个分栏**（早期文档写 4 个，已过时）。分栏按钮在页面底部 `.nail-segments`，当前分栏记忆在 `localStorage`（`kline-nail-segment-v1`），刷新后回到上次停留的分栏；分栏的显隐/顺序另存云端偏好（`watch-nail-layout.json`，跨设备同步）。

### 3.1 置顶 `pinned`（主榜）

**显示内容**：手动置顶的钉子 + 持仓 + 常看，是日常盯盘主界面。按签幅（现价/便签价 − 1）排序。

段内再分三组（渲染见 `nailDrawerSectionParts` / 段标题 `.nail-section-label`）：

| 段 | 标识 | 含义 |
|---|---|---|
| 持有 | `is-held` | 云端持仓账本 `watch-holdings.json` 里名义额 > 灰尘门槛（`HOLDINGS_DUST_USDT = 0.1 USDT`）的币，带浮盈/已实现盈亏、持有时长 |
| 钉子 | `is-pin` | 手动钉入的便签币；`pinned` 为置顶，`order` 为拖拽序 |
| 常看 | `is-always` | 离场/卖出后自动加入的常看名单（`watch-ui-read-state.json` 的 `alwaysWatchSymbols`）；按最新离场时间倒序，可再卖出时置顶 |

**交互**：双击刷新、长按开操作浮层（置顶/取消/买入/放大/筛选）、拖拽排序、多选移出；顶部工具条有「只看置顶区」开关、手动刷新。

**关键数据**：`watch-nails.json`（钉子/便签/拖序/过期清退）、`watch-pins.json`（盯价）、`watch-holdings.json`（真实余额 + 成本 lot）、`watch-trade-pnl.json`（FIFO 盈亏）、`watch-ui-read-state.json`（已读基线/常看名单）。

### 3.2 重点 `focus`（重点观察区）

**显示内容**：`A 潜力 ∪ B 自动盯`，新进优先；徽章区分来源（`A潜力` / `B自动盯` / 双标 `A潜力·B自动盯`）。

| 来源 | 口径 |
|---|---|
| A 潜力 | 平简观察池内后端打标 `potential` 的钉子（`watch-flat-observe.json` 的 insights）；bStock（代币化美股）服务端排除 |
| B 自动盯 | 自动盯来源（`auto-cloud` / `auto-rising` 等）的钉子 |

- **后端**：`cloud-function-notify/focus-zone.js` 计算成员与快照，写 `watch-focus-zone.json`；前端对齐置顶/倒序/A-B 徽章。
- **交互**：双击刷新、放大、长按定位；A 潜力行带签幅淡背景水印；顶部有 A/B 筛选 tab。

### 3.3 自动盯 `autopin`（自动盯记录）

**显示内容**：近 8 小时自动盯钉入的记录，带迷你 K 线。

- **口径**：云端对比 `risingZoneSnap` 边沿，新进区才钉；掉出区只记日志、**不取消**；已取消回暖——再次进区不改钉价、不写回暖日志。
- **过期清退**：自动盯钉子落在 18 根 4h 最旧前 1/3 则移除；豁免仅限「置顶且非 auto 来源」的钉子，`pinnedSource=auto` 的置顶钉仍会被清退；持仓币另受保护不清退（`prune-stale-auto-pin-nails.js` 的 `shouldSkipPinnedNail`）。
- **数据**：`watch-notify-state.json`（`autoPinEvents` / `risingZoneSnap`）、`watch-pins.json`（`source` 区分 manual/auto-cloud/auto-rising/buy/renew）。
- **交互**：双击刷新、长按买入；卡片只给「置顶/取消置顶」，不提供移出常看。

### 3.4 通知 `notice`（天平·直拉命中 + 俯瞰）

**显示内容**：近 24h 天平/直拉命中通知；俯瞰块整行跨满、可折叠。

| 信号 | 口径 |
|---|---|
| 天平 | 盯后曾 `low < pinPrice`，现价 > 跌破 K 线最低收盘，且现价 ≥ 盯价 |
| 直拉 | 盯后实体从未跌破钉价（下影不算），现价 > 盯价 |
| 回踩放量 | 大实体 → 回踩 → 缩量 → 放量收阳；分「回踩观察（预警）」「回踩放量（确认）」 |
| 首绿 | 便签后有水位，4h 当前根染绿 → 通知，仅当前窗口有效 |
| 俯瞰 | 只写 `watch-overlook.json` 供置顶摘要条，不推企微 |

- **数据**：`watch-balance-notices.json`（天平/直拉/回踩，按 `batchAt` 分批）、`watch-balance-alert.json`（冷却）、`watch-pullback-volume.json`（回踩状态/冷却 4h）、`watch-nail-green-notices.json` / `watch-nail-green-alert.json`（首绿）、`watch-overlook.json`。

### 3.5 雷达 `radar`（冲榜雷达）

**显示内容**：24h 排名榜 + OBS 历史；榜单外已置顶的币单独成组列出。只读 monitor 写出的名次快照。

- **数据**：`watch-data.json`（含紧凑名次 `r[]`，前端展开为 ranks）、monitor 瘦身档。

### 3.6 分栏通用机制

- **徽章计数**：重点/自动盯/通知各有未读/命中数徽章（`nailSegFocusBadge` 等），读云端已读基线刷新。
- **跨栏跳转**：从摘要条/其它栏点币名临时露出目标币（`nailJumpReveal`），不改筛选开关。
- **布局同步**：分栏显隐与顺序 = 本地镜像 + GitHub `watch-nail-layout.json` 云端偏好；保存有防抖（`nailLayoutSaveTimer`）。
- **行情/并发**：卡片 K 线并发上限、动量并发上限在前端 `CONFIG`；新增批量请求前先看现有常量与分批逻辑。

---

## 4. 关键业务口径（改判定前先对齐）

| 概念 | 口径 |
|---|---|
| 钉子 | 一个币 + 一个便签价；`pinned` 置顶，`order` 拖拽序 |
| 签幅 | `现价 / 便签价 − 1`，整页第一排序口径 |
| 日切 | 北京时间 0:00，notify 给**非置顶**钉子刷成现价；重置前 2 小时页面提示「先置顶」 |
| 一键平简 | 置顶栏全部钉子写现价便签 + 开新一轮 `flat-observe` 会话 |
| 平简观察区 | 便签后涨幅 ≥ **4.5%** 进池（粘性，跌回只隐藏）；云端每 15 分钟记签幅点 |
| flat-trade | 同一时刻只持一只；`[4.5%, maxGain)` 内买签幅最低；扣费后高出成本 **0.3%** 才卖；尘埃当空仓 |
| 强制止损 | 相对买入 ≤ −5% 全屏锁，确认后只删持仓记录 |
| 卖出离场 | 成交后无条件加入常看名单（独立于 FIFO/盈亏是否落账成功） |
| 灰尘判定 | 持仓名义额 < `HOLDINGS_DUST_USDT`（0.1 USDT）视为空仓，清 lot/成本价并移出持仓名单 |
| 止损档位 | `stop3`（−3%）卖 50%；`stop5`（−5%）清剩余全部（`entry-stop.js` 的 `sellPercent`） |

> 观察池阈值已统一：由云端 `watch-home-prefs.json` 的 `watchPoolRank` 双端共用（范围 10–100）。页面 `getWatchPoolRank()` 与 `auto-pin.js` 的 `loadWatchPoolRankFromPrefs()` 读同一份偏好，代码默认 30；`kline.html` 的 `CONFIG.WATCH_POOL_RANK = 35` 为初始回退值。最新 main（`274983e76`）云端偏好为 35。

---

## 5. 核心数据文件（精选）

| 文件 | 写入方 | 关键字段 |
|---|---|---|
| `watch-nails.json` | 页面 + notify | `nails[]`：`symbol` `note` `noteAt` `pinned` `pinnedAt` `order` `exitedAt`；`browseMaskAt` `dismissedNails` |
| `watch-pins.json` | 页面 + notify | `pins[]`：`symbol` `pinPrice` `pinnedAt` `source` |
| `watch-holdings.json` | notify 对账 | `balances`（真实余额）`entryPrices` `entryLots` `stopCancel` |
| `watch-sell-tasks.json` | notify/页面 | 限价/止损卖出；`live: true` 才真下单；数量 = 可用 × `sellPercent` |
| `watch-buy-tasks.json` | notify/页面 | 限价买入；价 = `min(最高价, 卖一)` |
| `watch-flat-trade.json` | flat-trade | `quoteUsdt` `maxGain` `autoBuy` `autoSell` `position` `lockUntil` |
| `watch-trade-pnl.json` | notify | 分笔成本 / FIFO 已实现盈亏 |
| `watch-flat-observe.json` | 页面 + notify | `entries`：`enterGain` `note` `samples[]`；`insights`（含 potential 标签） |
| `watch-focus-zone.json` | focus-zone | 重点区成员快照 + A/B 来源 |
| `watch-notify-state.json` | notify（页面只读） | `lastPinNotify` `lastPositionNotify` `risingZoneSnap(Seeded)` `autoPinEvents` `dropAlerts` |
| `watch-ui-read-state.json` | 页面 | 已读基线、俯瞰/回踩置顶快照、常看 `alwaysWatchSymbols` |
| `watch-notify-health.json` | notify | 心跳：上次跑到何时、是否扫完、错误；>15 分钟偏慢、12 小时标红 |
| `watch-action-log.json` | 页面 + notify | 动作日志，保留 7 天，合并云端 `autoPinEvents` |

> 完整清单见 `KLINE-现状地图.md` 第 4 节。所有 `watch-*.json` 都是高频数据，**不要**为它们单独触发构建。

---

## 6. 云函数部署要点

### 6.1 整包上传（硬要求）

- `cloud-function-notify/` 漏传任意模块会**静默降级**：`overlook-pin.js`、`pullback-volume.js`、`flat-observe.js` 等是软加载；只更新 `index.js` 会报 `main is not a function`。
- 改完后端必须**整包重传**，并核对新增模块是否已在部署清单里。
- 本地打包参考：`deploy-zips/` 下历史 `notify-*.zip`（23 个 js 平铺在根目录）。

### 6.2 触发器

| 函数 | 触发器 | 说明 |
|---|---|---|
| notify | `0 */5 * * * *`（5 分钟） | 主循环 |
| notify（第二触发器） | 30–60 秒 | 仅触发器名含 `buy-open` 时跑买轮询 `runBuyOpenPoll`，只轮询挂单成交，不下新单 |
| monitor | 15 分钟 | 榜单快照 |
| flat-trade | 5 分钟 | 实盘自动买卖 |
| manual-tencent | 按调用 | Bearer 鉴权的下单/余额接口 |

### 6.3 健康排查

看 `watch-notify-health.json`：上次运行时间、本轮应查/已查、命中/推送、错误信息。>15 分钟未更新偏慢，2 小时告警，12 小时标红——用来发现云函数停摆。

---

## 7. GitHub 提交与 Pages 部署流程

### 7.1 哪些提交会触发部署

工作流：`.github/workflows/deploy-pages.yml`。

- **触发**：push 到 `main`，且改动不在 `paths-ignore` 列表里。
- **不触发**（`paths-ignore`）：`watch-*.json`、`futures/*.json`、`kline-week/*.json`、`okx/favorites.json`、`okx/candles-cache.json`、`babyChat/**/*.json`、`sim/**/*.json`、`**/node_modules/**`、`**/*.log`。
- 页面仍通过 GitHub API / raw 读最新 JSON，不依赖这次静态构建。

### 7.2 提交约定

1. **只提交代码/文档文件**；`watch-*.json` 是线上函数每 5–10 分钟重写的数据，不要 `git add` 进提交。
2. 提交信息写清改动模块，例如「后端: 重点区快照与 A/B 成员重算」「前端: 重点分栏 A/B 筛选 tab」。
3. 老功能用 `FEATURE_*` / `*_ENABLED` 开关关闭，**不删代码**；改 `true` 可恢复。
4. 推送前先 `git fetch origin main`，变基到最新 `main`，避免非快进被拒。

### 7.3 推送通道（当前环境约束）

- 页面/CLI 的 GitHub OAuth 在当前环境 401；可用通道是 `git` CLI + 仓库 PAT 拼一次性 push URL（token 不写进 git config、不写进仓库文件、不在日志回显）。
- 数据文件与代码解耦：变基前本地 `watch-*.json` 如有脏改动，先 stash/reset 回 `origin/main`，只保留代码改动。
- 推送后核验：`git show origin/main:<file> | grep -c "<标记串>"` 确认远端已含改动。

### 7.4 部署后验证

- Pages 构建有几分钟延迟；线上仍旧版先强刷（Ctrl+F5）排除 CDN/浏览器缓存。
- 工具页在 gh-io 仓库，改完同样推 `main`，核验远端文件哈希/标题。

---

## 8. 密钥与 Token 交接

> **红线：任何 API Key / Secret / Token 都不进仓库文件、不进 URL query、不写进提交。** 实盘链路密钥只存在于云函数环境变量；前端 token 以 AES-GCM 密文存本机保险库。

### 8.1 前端 GitHub Token（页面写 GitHub）

- 文件：`github-token-vault.js`（加密内嵌 `EMBEDDED_BLOB`）+ `vault-seal.html`（生成密文的工具页）。
- 机制：PAT 用密码做口令派生密钥加密；`ensureUnlocked()` 解锁后明文只存内存；可选「记住密码」写 `localStorage`。
- 换新 token：打开 `vault-seal.html` 生成新密文 → 粘回 `github-token-vault.js` 的 `EMBEDDED_BLOB` → 提交页面代码。
- 指引页：`keys-guide.html`（线上 `keys-guide.html`，含续期步骤对照表）。

### 8.2 云函数环境变量（不在仓库内）

| 用途 | 变量名 | 备注 |
|---|---|---|
| GitHub 写状态 | `GITHUB_TOKEN`（别名 `GH_TOKEN`） | PAT，scope `repo`；monitor/notify/okx/trade 等函数都要配 |
| 币安现货 | `BINANCE_API_KEY` / `BINANCE_API_SECRET`（别名 `BN_API_KEY` / `BN_API_SECRET`） | HMAC 签名；也可放 `RUNTIME_USERDATA`(JSON) |
| 企微机器人 | `WECOM_WEBHOOK_PINS` / `WECOM_WEBHOOK_POSITIONS`（旧总开关 `WECOM_WEBHOOK_URL`） | 推送开关 `AUTO_PIN_WECOM` |
| PushPlus | `PUSHPLUS_TOKEN` | 开关 `AUTO_PIN_PUSHPLUS`（默认 0，缺 token 会报错） |
| OKX 链上 | `OKX_API_KEY` / `OKX_SECRET_KEY` / `OKX_PASSPHRASE` | okx 函数 |
| 运行时加密包 | `RUNTIME_USERDATA` | JSON，可放上述敏感变量 |

### 8.3 续期注意事项

- 换 GitHub PAT 要**同时**改前端保险库密文 + 四个云函数环境变量，漏一个会半边能用半边挂。
- 旧 token 在 GitHub `Settings → Tokens` 里 Revoke。
- 换币安/OKX Key 后，对应云函数保存并**手动触发一次**验证。
- 不使用的推送渠道保持开关为 0（如 `AUTO_PIN_PUSHPLUS=0`），避免函数因缺 token 报错。

### 8.4 密钥存放现状

- 仓库内**不得**出现明文 Key / Secret；交接时不要在聊天/文档里贴明文，只给「去哪里后台查、变量名是什么」。
- 云函数环境变量在对应平台控制台（华为云/腾讯云函数 → 配置 → 环境变量）查看/轮换。

---

## 9. 接手 Checklist 与已知待办

### 接手第一步

1. 读 `KLINE-现状地图.md` 第 2–4 节，建立模块地图和数据契约。
2. 本地拉 `betterma/pages`，确认 `kline.html` 能打开（vault 密码门按本地记忆/询问原持有人）。
3. 看 `watch-notify-health.json` 判断 notify 函数是否在正常心跳。
4. 对照第 8 节确认云函数环境变量齐全；缺哪个先补哪个。

### 已知待办 / 风险

- [x] ~~观察池阈值双端不一致：前端 35 vs 云函数 30~~ —— 已收敛：双端共用云端 `watch-home-prefs.json` 的 `watchPoolRank`（最新 main `274983e76` 当前值 35，代码默认 30，范围 10–100），不再是双端各算各的。
- [ ] OKX 模块报 `HTTP 401 / code 50125`（Key 或地区无权限），行情停在 2026-12-03；需在 Onchain OS 后台修 Key 并整包重传 `cloud-function-okx`。
- [ ] notify 函数存在启动异常/摘要全 `--` 的排查项（健康心跳可先定位是否停摆）。
- [ ] `watch-balance-notices.json` 曾出现 409 写入冲突（balance-alert 线）；SDK 已封装 409 重试，若复现按文件查写入方。
- [ ] `KLINE-SYSTEM.md` 内容偏旧，以 `KLINE-现状地图.md` + 代码为准。

---

*本文档基于 2026-12-20 `betterma/pages` main（`274983e76`）梳理；后续改版请同步更新本文件对应小节。*

*2026-12-20 复核：对照 main `274983e76` 逐条核对；观察池阈值已改为双端共用云端偏好（当前 35），自动盯清退豁免口径按源码精确化（置顶且非 auto 来源才豁免），其余口径与代码一致。*
