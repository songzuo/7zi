# 调度器状态（第76轮派活，2026-11-05 10:38）

## 上一轮遗留
- 第73轮 T440–T444：T443/T444 有报告；**T440/T441/T442 报告文件不存在**（worker 被限流/超时打断）
- 第75轮 T445–T447：T445 有报告；**T446/T447 报告文件不存在**
- 根因仍是 MiniMax Token Plan 429 限流（cron 状态：记忆推送 17、botmem 15、工作区 15、日报 17、会议 11，全是 rate_limit）

## 本轮动作（主管实跑基线后派发 5 个）
主管亲手跑了 4 组 vitest 基线，不是历史快照：

| 范围 | files | tests | failed |
|---|---|---|---|
| src/lib/middleware + src/lib/websocket + src/app/api/multimodal | 28 | 680 | **45** |
| src/lib/{db,cache,redis,security,tenant,workflow,plugins,search,validation,export,import} | 99 | 2890 | 0 |
| src/app/api/{admin,audit,rbac,workflow,tasks,status,monitoring,rate-limit,rca,reports} | 28 | — | 0 |
| src/lib/{billing,errors,error} | 5 | 94 | 0（覆盖缺口） |

csrf + multi-agent registry（T445 已修）实跑确认 0 failed，不再派。

## 已派出（5 个并行，路径两两互斥）
| 任务 | 独占路径 | 基线 failed | 状态 |
|---|---|---|---|
| T448-middleware-security | src/lib/middleware/** | 10 + 1 文件级 | running |
| T449-websocket-collab | src/lib/websocket/** | 17 | running |
| T450-multimodal-api | src/app/api/multimodal/** | 18 | running |
| T451-billing-errors-tests | src/lib/{billing,errors,error}/** | 0（补覆盖） | running |
| T452-docs-sync | docs/**/*.md | — | running |

任务书：DEV_TASKS_20261105_1038_R76.md

## 待办（给主人）
- 7 个 cron job 连续 rate_limit 报错（记忆推送/工作区推送/botmem/日报/会议），需要人工补推一次记忆与工作区文件，否则 11/05 的同步会漏。
- 「开发任务生成器」cron `de175e7e` 连续 5 次 timeout（1500s 超时），它和本调度器有重叠派活风险，建议合并或错峰。
