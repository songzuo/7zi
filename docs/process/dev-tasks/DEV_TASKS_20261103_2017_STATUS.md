# 调度器巡检状态（2026-11-03 20:17 起，cron 2a4c61fb）

## 现状
- 第一轮 5 个 worker（T382/T383/T384/T385/T386/T387）全部被 **MiniMax 429 速率限制**打断，无一交报告。
- 已改派 coze 供应商模型重开（当前 5 路并发）：
  - T382-websocket-v2 — coze/claude-3-opus — src/lib/websocket/** + 根级散件
  - T383-multimodal-workflow-v2 — coze/grok-4.1 — src/lib/multimodal|workflow|search|ai/code
  - T384-middleware-v2 — coze/glm-5 — src/lib/middleware/** + 根级性能散件
  - T385-misc-quality — minimax/MiniMax-M2.7 — performance/alerting|anomaly-detection、permissions/v2、monitoring、timing
  - T386-frontend-api-v2 — coze/grok-4 — 前端 tests/api-integration、validation、webhook、pwa、alerting、services
  - T387-frontend-components-v2 — 排队（第 6 路，受 5 并发上限限制，等任一路结束即派）
- 全部不 commit 不 push，由主管统一提交；工作区 120 项在制品一份不许丢。

## 主管实测基线（本轮亲自跑）
- 根仓 src/lib：2300 + 5076 + 1936 + 1090 条，剩余失败集中在 9 个文件，根因已写进各任务书。
- 7zi-frontend：5831 条，160 failed，集中在 api-integration / 组件 / 校验三块。
