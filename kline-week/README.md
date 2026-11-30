# 自然周钉子（现货钉子宇宙 · 独立目录）

与仓库根目录现货 kline / `watch-*.json` / `cloud-function-notify` **零写入共用**；只**只读** `watch-nails.json` 作为候选宇宙。合约 `futures/` 也不碰。

## 语义

雷达「周榜」= **现货钉子名单内**，北京时间本周一 00:00 → 现在的涨幅前 N；不是全市场周冠军。币若不在现货钉子里，本页不会出现。

### 跨周 / 首次播种（重要）

首次部署或 `weekKey` 变化那一轮：**只写**观察池 + zone snap，`newcomers=[]`、**不写钉**。  
下一轮（约 5 分钟后）因 pins 仍空，会对池内无 pin 的币做 catch-up **一次性补齐写钉**——与合约版同款。上线后若看到置顶一次进来最多 N 枚，属预期，不是故障。

## 分栏（对齐合约精简三栏）

| 分栏 | 做什么 |
|------|--------|
| **置顶** | 常看 + 置顶 + 其余；便签 / 刷新 / 常看开关；迷你 K（**一根一周**，默认近 26 根） |
| **自动盯** | 云函数写入的周榜边沿名单；可置顶进本目录钉子板 |
| **雷达** | 钉子宇宙周涨幅榜；置顶行默认画 K |

不要买卖、俯瞰、天平、持仓。

## 文件

| 路径 | 谁写 | 用途 |
|------|------|------|
| `index.html` + `week-*.js` | — | 页面 |
| `week-nails.json` | **页面**（置顶/便签/常看）+ 云（自动钉） | 置顶板 |
| `week-auto-pins.json` | 云函数 | 自动盯 |
| `week-watch-pool.json` | 云函数 | 观察池（周前 N）+ `ranking`（雷达周涨幅） |
| `week-notify-state.json` | 云函数 | 边沿事件 + weekKey |
| `week-blacklist.json` | 手改 | 黑名单 |
| `week-prefs.json` | 页面设置 | 观察池前 N 等（云函数会读） |
| `cloud-function-week/` | 华为云单独部署 | 周排名 / 写钉 / 清退 |

## 页面写 GitHub

与现货共用 `github-token-vault.js`：现货页若已记住密码，打开本页会静默解锁。业务 JSON 只读写 `kline-week/`，**不写** `watch-*`。

## 部署云函数

见 [`cloud-function-week/README.md`](./cloud-function-week/README.md)（华为云 FunctionGraph · `index.handler` · 约 5 分钟）。
