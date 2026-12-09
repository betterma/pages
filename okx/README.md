# OKX 自选 K 线

对标币安 `kline.html` 的「收藏区」：名单自建，**上涨在上、下跌在下**。

## 页面

- 打开：`okx/kline.html`
- 链：Solana (`501`) · Robinhood (`4663`)
- 自选：`okx/favorites.json`（GitHub，页面可写）
- K 线：`okx/candles-cache.json`（GitHub，定时云函数写，紧凑格式）

## 状态栏口径（重要）

- 「最新 K 线 X 前」用的是缓存里的 `dataAt`（最后一根 K 线的时间戳），**不是** `updatedAt`（函数写入时间）。旧版直接把写入时间当 K 线时间，会把 5 天前的图说成「19 分钟前」。
- 最新 K 线超过 **2 小时**没更新：状态点变暗＋「⚠ K 线停在 12-03 20:00（约 5.0 天前）」，卡片上打「停更」标签。
- 缓存里有 `authFailed`：状态栏追加「OKX Key 失效(50125)」，图表位置显示「OKX Key 失效，K 线停更」。
- 缓存里有 `droppedBars`：状态栏追加「2H/1W 周期已裁剪」，说明是体积超限被动删的。
- 3D 周期不落盘，由 1D 现算；2 小时 / 1 周 只要能拉到数据就会正常显示。

## UI 规范：异步操作要有 loading

- 刷新 / 添加 / 批量添加 / 移出 / 改评分等网络写入或读取，必须用全屏 `busyGate`（`setPageBusy`）提示「处理中」，并禁用相关按钮，防止连点。
- 保存后再刷新列表时复用同一层 loading（内层 `quiet`），只更新文案。
- Cursor 规则：`.cursor/rules/okx-loading.mdc`

## 部署（仅定时触发器）

1. 申请 [OKX Onchain OS](https://web3.okx.com/onchain-os/dev-portal) API Key  
2. 部署 `cloud-function-okx` + 定时触发器  
3. 环境变量：OKX 三件套 + `GITHUB_TOKEN`（读写 favorites + candles-cache）  

详见 `cloud-function-okx/README.md`。
