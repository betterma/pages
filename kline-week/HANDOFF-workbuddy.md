# 交接文 · kline-week 自然周自动盯（给 WorkBuddy 复验）

> 作者：Cursor Agent（Composer）  
> 日期：2026-11-30  
> 仓库：`pages` · **全新目录** `kline-week/`（未提交）  
> 对照：合约 `futures/` 精简三栏 + 现货 `cloud-function-notify` 写钉/清退一步到位逻辑  
> **读者请注意：照旧不采信自述；请直接读真实文件 + 跑运行时断言。**

---

## 1. 产品定稿（验收口径）

| 项 | 定稿 |
|---|---|
| 宇宙 | **只读** `watch-nails.json` 的 `nails[].symbol`；不是全市场 |
| 涨幅 | **自然周**：北京周一 00:00 参考 open → 现价；`(now/open - 1)*100` |
| 前 N | 默认 **10**；prefs 5–30 |
| UI | 对齐合约精简三栏：置顶 / 自动盯 / 雷达（周榜）；**无**买卖、俯瞰、天平 |
| K 线 | 固定本周窗：`4h` + `startTime=weekStart`（≤42 根） |
| 写钉 | 新进 → 本目录钉子 **置顶** + `pinnedSource:'auto'` + 现价便签；重进覆盖便签；手置顶不改身份/`pinnedAt` |
| 清退 | `pinnedSource==='auto'` 且盯点落在本周窗最旧 1/3 → 可退；手置顶跳过 |
| 跨周 | `weekKey` 变化 → **当轮**只播种 zone snap（不写钉）；下一轮 catch-up 会把空 pins 补齐进钉（与合约同款，延迟一轮） |
| 隔离 | **不写**任何根目录 `watch-*`；不改 `kline.html` / `cloud-function-notify` / `futures/` |

雷达语义：**现货钉子里本周涨最猛的**，不是全市场周冠军。

---

## 2. 文件清单（全部在 `kline-week/`）

### 页面

| 文件 | 角色 |
|------|------|
| `index.html` | 三栏壳（自 futures 改） |
| `week-app.js` | 交互 / 现货 ticker / 周窗 K / 周涨幅叠加 |
| `week-store.js` | 只读写 `kline-week/*`；vault 同现货 |
| `week-config.js` | repo / 可选 token 覆盖 |

### JSON（起步空壳）

`week-nails.json` · `week-auto-pins.json` · `week-watch-pool.json`（含 `ranking`）· `week-notify-state.json` · `week-prefs.json` · `week-blacklist.json`

### 云函数 `cloud-function-week/`

| 文件 | 角色 |
|------|------|
| `index.js` | handler：`runWeekAutoPin` → `pruneStaleWeekAutoPinNails` |
| `auto-pin.js` | 读钉子宇宙 → 周涨幅 → 池/边沿/写钉 |
| `prune-stale-week-auto-pin-nails.js` | 周窗 4h 最旧 1/3 清退 |
| `binance-spot.js` | 现货 ticker + klines（vision 优先） |
| `github.js` | GitHub JSON 读写 |
| `README.md` | 部署说明 |

入口：`kline-week/index.html`（**没有**根级 `kline-week.html`）。

---

## 3. Cursor 自述已做（请用代码/运行时否证）

1. `loadSpotNailUniverse` 只读 `watch-nails.json`，写路径全在 `kline-week/`。  
2. `startOfBeijingWeekMs` / `beijingWeekKey`；跨周 `weekRolled` → seeded 播种。  
3. `saveWeekAutoPinNails` 对齐现货/合约：新钉/未置顶 → 置顶+auto+便签；已手置顶只改便签。  
4. `shouldSkipPinnedNail`：手置顶跳过；`auto` 可清退。  
5. 页面 `buildRadarRows` 用 `weekMetaMap` 宇宙，不用全市场 24h。  
6. 页面 K：`/api/v3/klines` + `startTime=weekStart`；涨幅用 `weekOpen` 叠现价。  
7. `pinFirst` / 取消置顶会 `delete pinnedSource`（手置顶保护）。  
8. 日切弹窗：`dailyResetPromptKind` 恒 `null`（本页不做每日便签重置）。

**未做 / 已知边界**

- 未 commit、未 push、未部署云函数。  
- 本机无 Node，Cursor **未**跑运行时断言（请 WB 补）。  
- 取不到周一 open 的币本轮跳过排名（不拖垮整轮）。  
- `week-watch-pool` 集合未变时 skipWrite（涨幅数字抖动不刷 commit）；页面靠 `weekOpen`+现价自算。

---

## 4. 请 WB 必查（P0）

### A. 隔离

- [ ] `git status` / ripgrep：`kline.html`、`cloud-function-notify/`、`futures/`、根 `watch-*.json` **无**本轮写入或业务改动（允许只读 `watch-nails.json`）。  
- [ ] 云函数 `saveJson` 路径前缀仅为 `kline-week/`（除读 `watch-nails.json`）。

### B. 自然周排名（建议桩 + require）

- [ ] `startOfBeijingWeekMs`：固定几个 UTC 时刻，断言落在北京周一 00:00。  
- [ ] 宇宙 = 钉子名单 ∩ 非黑名单；**不得**扫全市场 exchangeInfo 做排名。  
- [ ] 涨幅公式用周 open，不是 ticker `priceChangePercent`（24h）。  
- [ ] 首次 / `weekKey` 变化：只 seed，`newcomers=[]`，不写满钉。

### C. 写钉（对齐刚过的现货/合约验收）

用桩替换 `github.loadJson/saveJson`，实跑 `saveWeekAutoPinNails`：

- [ ] 新进：`pinned:true` + `pinnedSource:'auto'` + 现价便签 + 列表前部 bump。  
- [ ] 已手置顶重进：便签覆盖；`pinnedAt` / `pinnedSource` 不变。  
- [ ] 改一名便签再整理名单：其它 auto 手环还在（防总闸门抹标记）。  
- [ ] `dismissedNails`：补漏尊重；强制新进可清 dismissed。  
- [ ] `alwaysWatch` 原样写回。

### D. 清退

- [ ] `shouldSkipPinnedNail`：无 source / `user` 跳过；`auto` 可进。  
- [ ] K 线窗 = 本周 `startTime` + 4h，不是滚动 18 根 3 日窗。  
- [ ] 清退后不写入 dismissed（回池可再进）。

### E. 页面

- [ ] `PATHS` / `REL` 全是 `kline-week/week-*`。  
- [ ] ticker 走现货 `/api/v3`，不是 fapi。  
- [ ] 雷达条目来自钉子宇宙周涨幅，不是全市场 24h 前 80。  
- [ ] K 线请求带本周 `startTime`；limit ≈ 周一至今 4h 根数。  
- [ ] 设置 N 范围 5–30；写 `week-prefs.json`。  
- [ ] 无买卖/俯瞰/天平入口。

### F. 部署文档

- [ ] `cloud-function-week/README.md`：整包 5 文件、handler、超时≥60s、环境变量默认开。

---

## 5. 建议运行时脚本思路（Windows 注意路径键）

上次合约复验踩过坑：**桩替换模块缓存 / Windows 路径键不匹配** → 应在脚本顶部先拦截 `Module._load` / `require.cache`，再 `require('./auto-pin')`。

建议断言数量级：周起始计算、宇宙过滤、seed/跨周、写钉 若干路径、清退 skip/remove、页面抽离的 `startOfBeijingWeekMs` / `clampPoolRank` / `normalizePinnedSource`（可从 `week-app.js` 抽或复制测）。

**不要**只靠正则「有没有写 `pinnedSource =`」误杀 `...prev` 展开保标记（上回合约 1 FAIL 先例）。

---

## 6. 回执请写明

1. PASS/FAIL 计数 + 失败项原文。  
2. 是否批准 commit（仍建议：整目录一次提交；**勿**动现货/合约）。  
3. 部署前提醒：华为云另建函数、核 `WEEK_AUTO_PIN_*` / `WEEK_STALE_AUTO_PIN_NAILS` 勿为 `0`。  
4. 若有行为变化 Cursor 交付说明漏写，请补一句。

回执文件名建议：`wb-approval-kline-week-2026-11-30.md`（可放 `.workbuddy/` 或仓库根，方便主人转 Cursor）。

---

## 7. 回滚

未入 main。否决则删 `kline-week/` 即可；现货/合约零影响。
