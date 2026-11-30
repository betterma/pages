# 自然周自动盯（华为云 FunctionGraph）

与现货 `cloud-function-notify`、合约 `cloud-function-fut` **完全隔离**：本目录单独上传、单独定时器。

- **只读** 仓库根 `watch-nails.json`（候选宇宙）
- **只写** `kline-week/*.json`
- 不碰其它 `watch-*`，不下单

## 行为

1. 读现货钉子名单 → 候选宇宙
2. 北京时间本周一 00:00 起，对每只拉 `1d` open + 现价 → 周涨幅；失败币跳过
3. 取前 N（默认 10，prefs 可调 5–30）→ `week-watch-pool.json`
4. 相对上轮 zone 快照的**新进**写入 `week-auto-pins.json`；跨自然周或首次只播种，不整池钉满
5. 新进 → `week-nails.json`：**置顶** + `pinnedSource:auto` + 现价便签
6. 过期清退：本周 4h 窗最旧 1/3 的自动置顶可退；手置顶跳过
7. 状态：`week-notify-state.json`（含 `weekKey`）

## 部署（华为云事件函数）

1. **整包上传**本目录（`index.js` + `auto-pin.js` + `prune-stale-week-auto-pin-nails.js` + `binance-spot.js` + `github.js`）
2. Handler：`index.handler`，Node.js 18+
3. **超时务必 ≥ 60s**（钉子宇宙虽小，仍有逐币日线请求）；内存 256MB 即可
4. 环境变量：

| 变量 | 说明 |
|------|------|
| `GITHUB_TOKEN` | 可读写本仓库 |
| `GITHUB_REPO` | 默认 `betterma/pages` |
| `WEEK_*_PATH` | 可覆盖各 JSON 路径；**切勿**设成根目录 `watch-*` 或 `futures/`，否则隔离被配置破坏 |
| `WEEK_WATCH_POOL_RANK` | 观察池前 N 默认 `10`；页面 `week-prefs.json` 优先 |
| `WEEK_AUTO_PIN_ENABLED` | 默认开；`0` 关闭 |
| `WEEK_AUTO_PIN_NAILS_ENABLED` | 默认开；`0` 关闭写钉 |
| `WEEK_STALE_AUTO_PIN_NAILS` | 默认开；`0` 关闭过期清退 |
| `WEEK_NAILS_IDLE_BACKFILL` | 默认关；`1` 时无 newcomers 也扫漏钉 |
| `WEEK_OPEN_CONCURRENCY` | 拉周开盘价并发，默认 `4` |
| `SPOT_BASE_URLS` | 可选，逗号分隔现货 API 根 |

5. **定时触发器**：建议 **5 分钟**（与现货/合约函数分开建）
6. 不需要 HTTP 触发器，不需要币安 API Key

## 区域注意

若大陆节点拉不到币安，把函数放到可访问 `data-api.binance.vision` / `api.binance.com` 的区域，或配 `SPOT_BASE_URLS`。
