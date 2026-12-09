# OKX DEX K 线缓存（定时事件函数）

**只需要定时触发器**，不需要 HTTP。

| 数据 | 存哪 |
|------|------|
| 自选名单 `okx/favorites.json` | GitHub（页面增删） |
| K 线索引 `okx/candles-cache.json` | **GitHub**（只存元数据，不含 K 线） |
| 周期缓存 `okx/candles-<bar>.json` | **GitHub**（4H / 1D / 1W 各自独立文件，紧凑数组） |

定时：读 GitHub 自选 → 调 OKX → 写 GitHub 索引 + 各周期拆分文件。页面先读索引，切周期时再拉对应拆分文件。

## 部署

1. **整包上传**本目录（至少 `index.js` + `github.js` + `okx-client.js`），Handler：`index.handler`，Node.js 18+
2. 建议超时 **≥180s**、内存 **≥512MB**（约 30 自选 × 3 周期串行，耗时较长）
3. 添加**定时触发器**（建议 5～15 分钟）
4. 环境变量：

| 变量 | 说明 |
|------|------|
| `OKX_API_KEY` / `OKX_SECRET_KEY` / `OKX_PASSPHRASE` | Onchain OS |
| `GITHUB_TOKEN` | 读写 `okx/favorites.json` 与周期缓存文件（必填） |
| `GITHUB_REPO` | 默认 `betterma/pages` |
| `OKX_CANDLES_PATH` | 可选，默认 `okx/candles-cache.json`（索引） |
| `GH_MAX_BYTES` | 可选，默认 900KB；单个周期文件各自裁剪，不整周期丢弃 |
| `OKX_CANDLE_BARS` | 可选，默认 `4H,1D,1W` |
| `OKX_LIMIT_4H` / `OKX_LIMIT_1D` / `OKX_LIMIT_1W` | 可选，覆盖各周期根数上限 |

> 不再需要 OBS 密钥。云函数包里的 `obs-client.js` 可忽略不部署。

## 缓存格式

每根 K 线存为紧凑数组：`[time, open, high, low, close, volume]`（页面读入时展开为对象）。不再写重复的 `candles` 字段。

索引文件 `candles-cache.json` 的 `tokens` 里只留符号 / 名称 / 头像 / 市值等元数据，不含 `candlesByBar`；周期数据在 `candles-<bar>.json` 的 `tokens: { key: candle[] }` 里。

顶层状态字段（页面靠它们判断是否过期 / 失效）：

| 字段 | 含义 |
|------|------|
| `updatedAt` / `fetchedAt` | **函数写入时间**，只代表这一轮什么时候跑的 |
| `dataAt` | **最后一根 K 线的真实时间**，页面拿它算「行情多久没更新」 |
| `authFailed` / `authError` / `authAt` | OKX Key 或地区无权限（401 / code 50125）。命中后本轮立刻停手，只保留旧缓存 |
| `quotaExhausted` / `quotaAt` | 月免费额度用尽（HTTP 402 x402） |

3D 周期**不再落盘**：页面用 `1D` 现算（`synthesize3DFromDaily`）。15m / 2H 已停用，后端不拉不存。

## 错误分类

- `429` / `code 50011`：限流，退避重试
- `402` / `x402`：月额度用尽，立刻停拉，保留旧缓存
- `401` / `code 50125`（no access to current services）：Key 或地区无权限，**不重试**，立刻停手并写 `authFailed`，页面顶部会直接显示「OKX Key 失效(50125)」

## 说明

- 行情走 Basic：`GET /api/v6/dex/market/candles`（月免费约 100K），不再用 Premium 的 `historical-candles`
- 每轮额外：`POST …/token/basic-info`（图标/名称）+ `POST …/price-info`（市值）
- 额度用尽后接口返回 **HTTP 402 + x402**。函数会立刻停拉、保留上一份 GitHub 缓存
- 约 20 个自选 × 3 个周期、5 分钟一轮，几天就能打满 10 万次。可把定时拉长，或减少 `OKX_CANDLE_BARS`
- 新加自选后，等下一次定时才有 K 线
- 近 3 天 / 近 10 天在前端截取
- 多周期**串行**请求，避免 OKX 429；失败会尽量沿用上一轮缓存
