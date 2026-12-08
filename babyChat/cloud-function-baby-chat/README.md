# 宝宝日记 · 定时云函数（仅推年龄）

**仅定时触发**。到点后按生日算年龄，推企业微信，并写入 `summaries`。

## 部署

1. 事件函数 + 定时触发（建议每 5～10 分钟，或每天 22:00～23:00 多触发几次）
2. **整包上传**本目录全部 `.js`
3. Handler：`index.handler`，超时 ≥ 30s

## 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `GITHUB_TOKEN` | 是 | 读写 JSON |
| `WECOM_WEBHOOK_URL` | 否 | 企业微信机器人 Webhook；未设则用代码内默认群 |
| `BABY_SUMMARY_HOUR` | 否 | 默认 **22**（北京时间） |

不需要百炼 Key：推送内容只有年龄字符串。

## 数据

读 `babyChat/baby-chat-data.json` 的 `config.birthDate` / `config.name`，  
写 `summaries[YYYY-MM-DD]`（`ageLabel`、`ageDays`、`content`=年龄、`pushedAt`）。
