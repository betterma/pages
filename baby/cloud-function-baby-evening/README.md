# 葫芦宝 · 晚间年龄推送（可选新包）

**默认请继续用已部署的 `cloud-function-baby-chat`，不必改云函数、不必上传本目录。**

手册页已适配：晚间摘要 / 推送状态从 `babyChat/baby-chat-data.json` 读取（原云函数写入路径）。

仅在你主动迁移云函数时，才整包上传本目录，并改为写 `baby/baby-data.json` 的 `evening.summaries`。

## 现网（推荐 · 不动云）

- 云函数：原 `cloud-function-baby-chat`
- 数据：`babyChat/baby-chat-data.json`（`summaries` + `state`）
- 网页：`baby/` 晚间卡读上述 JSON

## 本目录（仅迁移时）

1. 事件函数 + 定时触发（建议每天 22:00～23:00 多触发几次，或每 5～10 分钟）
2. 整包上传本目录全部 `.js`
3. Handler：`index.handler`，超时 ≥ 30s

| 变量 | 必填 | 说明 |
|------|------|------|
| `GITHUB_TOKEN` | 是 | 读写 `betterma/pages` |
| `WECOM_WEBHOOK_URL` | 否 | 企微机器人；未设则用代码内默认群 |
| `BABY_SUMMARY_HOUR` | 否 | 默认 **22**（北京时间） |
| `BABY_DATA_PATH` | 否 | 默认 `baby/baby-data.json` |

推送内容仍为年龄字符串，例如：`5月12天` / `5月整` / `出生当天`。
