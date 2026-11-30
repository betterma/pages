# 合约只读自动盯（华为云 FunctionGraph）

与现货 `cloud-function-notify` / `kline.html` **完全隔离**：本目录单独上传、单独定时器；只读写仓库里 `futures/` 下的 JSON。

## 行为

1. 拉 U 本位 `exchangeInfo`（永续 + TRADING）+ `/fapi/v1/ticker/24hr`
2. 按 24h 涨幅取前 N（默认 35）→ `futures/fut-watch-pool.json`（集合+rank 未变则跳过写，避免刷 commit）
3. 相对上轮 zone 快照的**新进**写入 `futures/fut-auto-pins.json`（首次只播种，不整池钉满）；`fut-notify-state` 同理：snap 集合与 events 未变不写
4. **自动盯 → 写入 `futures/fut-nails.json`（置顶 + `pinnedSource:auto` + 现价便签）**；补齐历史漏钉；尊重 `dismissedNails`（对齐现货 `saveAutoPinNails`）
5. **每日便签重置（北京 0:00）**：**全部**钉子（含置顶）批量写便签现价 → `futures/fut-nails.json`；状态 `futures/fut-nail-daily-reset.json`（页面前后 2h 提示）
   - **口径（2026-11-30 主人确认 · 临时）**：仅合约这样；现货仍「非置顶才日切」、`kline-week` 仍无日切。置顶发令价每天 0:00 会被刷新——与现货「发令价固定」硬口径不同，勿当成串改去「修齐」。
6. **自动盯过期清退**：`pinnedSource==='auto'` 且盯点已滚到当前 18 根 4h 图最旧前 1/3 → 从 `fut-nails` / `fut-auto-pins` 去掉（**手置顶**保留；自动置顶可退）
7. 状态：`futures/fut-notify-state.json`；黑名单：`futures/fut-blacklist.json`
8. **不**下单、**不**读持仓、**不**写根目录 `watch-*.json`

## 部署（华为云事件函数）

1. **整包上传**本目录（`index.js` + `auto-pin.js` + `daily-reset.js` + `prune-stale-fut-auto-pin-nails.js` + `binance-fapi.js` + `github.js`）
2. Handler：`index.handler`，Node.js 18+
3. **超时务必 ≥ 60s**（华为云新建默认常是 3s，不够一轮 GitHub 读写；日志里 `invoke Timeout` / `call invoke timeout 3s` 就是这个）。内存 256MB 即可
4. 环境变量：

| 变量 | 说明 |
|------|------|
| `GITHUB_TOKEN` | 可读写本仓库 |
| `GITHUB_REPO` | 默认 `betterma/pages` |
| `FUT_WATCH_POOL_RANK` | 观察池前 N 默认值 `35`；页面写入的 `futures/fut-prefs.json` 优先 |
| `FUT_AUTO_PIN_ENABLED` | 默认开；`0` 关闭 |
| `FUT_AUTO_PIN_NAILS_ENABLED` | 默认开；`0` 关闭「自动盯→未置顶钉子」写入 |
| `FUT_NAILS_IDLE_BACKFILL` | 默认关；`1` 时无 newcomers 也扫一遍漏钉（更慢） |
| `FUT_NAILS_PATH` | 默认 `futures/fut-nails.json` |
| `FUT_NAIL_DAILY_RESET_ENABLED` | 默认开；`0` 关闭每日便签重置 |
| `FUT_NAIL_DAILY_RESET_PATH` | 默认 `futures/fut-nail-daily-reset.json` |
| `FUT_STALE_AUTO_PIN_NAILS` | 默认开；`0` 关闭过期清退 |
| `FUT_STALE_NAIL_CHECK_MAX` | 单轮最多检查几只，默认 `12`；`0`=候选全查 |
| `FAPI_BASE_URLS` | 可选，逗号分隔 fapi 根地址 |

5. **定时触发器**：建议 **5 分钟**（与现货那套分开建函数，不要挂到现货函数上）
6. 不需要 HTTP 触发器，不需要币安 API Key

## 区域注意

若函数部署在大陆节点拉不到币安，把函数放到可访问 `fapi.binance.com` 的区域，或用 `FAPI_BASE_URLS` 配可达镜像。

## 与页面分工

| 动作 | 谁做 |
|------|------|
| 扫市场 / 写池 / 写自动盯 / 写钉置顶+便签 / 每日便签重置 / 过期清退 | 本云函数 |
| 展示列表（置顶/其余/自动盯/雷达）/ 补拉现价 / 重置前后提示 | `futures/index.html` |
