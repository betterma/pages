# 葫芦宝 · 晚间年龄推送

定时读取 `baby/baby-data.json` 的生日，推送年龄到企业微信，并写入 `evening.summaries`。

## 部署

1. 事件函数 + 定时触发（建议每天 22:00～23:00 多触发几次，或每 5～10 分钟）
2. **整包上传**本目录全部 `.js`（替换原 `cloud-function-baby-chat`）
3. Handler：`index.handler`，超时 ≥ 30s

## 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `GITHUB_TOKEN` | 是 | 读写 `betterma/pages` |
| `WECOM_WEBHOOK_URL` | 否 | 企微机器人；未设则用代码内默认群 |
| `BABY_SUMMARY_HOUR` | 否 | 默认 **22**（北京时间） |
| `BABY_DATA_PATH` | 否 | 默认 `baby/baby-data.json` |

## 推送内容

仅年龄字符串，例如：`5月12天` / `5月整` / `出生当天`。
