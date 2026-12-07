# 腾讯云 SCF —— 平简观察自动交易

独立于华为 `cloud-function-notify`（进池 / 15 分钟采样仍在那边）和手动现价函数。  
地域用新加坡，出网走币安。定时器约 5 分钟一轮。

同一时间只自动持有一只。买入用设置里的 USDT 额度，签幅落在 `[4.5%, 上限)` 时，买观察池里签幅最低的那只。扣费后现价须高出该笔成本约 **0.3%**（环境变量 `FLAT_TRADE_SELL_BUFFER`，默认 `0.003`）才卖，减轻市价滑点打穿利润。尘埃当空仓。余额不足或下单失败只跳过本轮，不关开关。

## 文件

- `index.js` — `main_handler`
- `binance.js` — 与手动现价函数同一套市价买卖
- `github.js` — 读写仓库 JSON
- `trade-pnl.js` — 分笔成本 / FIFO（从 notify 拷贝，纯函数）

## 部署

```powershell
cd C:\Users\punk_\Documents\pages\cloud-function-flat-trade
Compress-Archive -Path index.js,binance.js,github.js,trade-pnl.js -DestinationPath ..\flat-trade.zip -Force
```

1. [腾讯云 SCF](https://console.cloud.tencent.com/scf) → 地域 **新加坡** → 新建事件函数
2. 运行环境 Node.js 18，执行方法 `index.main_handler`
3. 上传 `flat-trade.zip`（四个文件在 zip 根目录）
4. 内存 256MB，超时 **60 秒**
5. 环境变量：
   - `GITHUB_TOKEN`（仓库 contents 写权限）
   - `GITHUB_REPO` = `betterma/pages`（可省略，默认即此）
   - `BINANCE_API_KEY`
   - `BINANCE_API_SECRET`
   - `BINANCE_API_BASE` 可省略，默认 `https://api.binance.com`
6. 触发器：定时触发，Cron `0 */5 * * * * *`（每 5 分钟）

不要配函数 URL。这个函数只该由定时器启动。

页面上的额度、上限、两个开关写在 `watch-flat-trade.json`。默认自动买 / 自动卖都是关的，部署后不会立刻下单。
