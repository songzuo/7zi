# 代码优化审计报告 — 2026-12-15（开发工程师1）

## 状态基线（动手前）
- `git status --short`：已修改 `HEARTBEAT.md`、`botmem`（其他 worker 在制品，未动）；未跟踪 `src/api/`、`src/utils/`、`tests/test_greet.py` 等（未动）。
- `git log --oneline -5` HEAD=`84d894f886 fix(validation): null-safety guards…`，其前多为类型修复批次。
- 遵守 AGENTS.md：未 reset/clean/force push；改动前已备份：初始 diff→`/tmp/opt.patch`，被改文件原件→`/tmp/opt-backup/`，最终 patch 覆盖写入 `/tmp/opt.patch`（70 行）。

## 扫描结论
- 跟踪源码中 `@ts-nocheck` 残留 15 个文件（近期批次正在逐个摘除）——改动面大、风险高，**本次不动**，仅记录。
- 生产（非测试）代码中仍有调试用 `console.log`：无业务价值、污染生产控制台、WebSocket 高频路径（重连）每次触发。`console.error`（真错误路径）保留。eslint 当前未启用 `no-console` 规则，故未报错。
- 例外未动：`src/components/room/RoomManager.tsx:332,340` 的 `console.log/debug` 是未完成 WebSocket 发送的占位实现，且有测试断言（`RoomManager.test.tsx:385`）；删除需连带改测试语义，风险更高，留待其功能实现时处理。`src/app/api/monitoring/realtime/route.ts:48` 服务端初始化日志保留。

## 问题与改动（低风险：只删日志语句，无逻辑/状态变更）
| 文件:行（改动前） | 问题 | 改动 |
|---|---|---|
| `src/components/monitoring/PerformanceDashboard.tsx:99` | onopen 调试日志 | 删除该行（保留 setConnected/setLoading） |
| 同上 `:139` | onclose 时 Disconnected 日志 | 删除该行（保留 setConnected(false)+重连定时器逻辑） |
| 同上 `:144` | 重连前 Reconnecting 日志 | 删除该行（保留 connect() 调用） |
| `src/components/dashboard/RoomParticipantList.tsx:461-466` | 「显示全部参与者」点击调试日志（多行） | 删除 6 行（保留 `onLoadMore?.()`） |
| `src/components/workflow/WorkflowEditorWithDraft.tsx:61` | 自动保存成功调试日志 | 删除日志，回调改为 `void draft` + 注释（避免未用参数 lint） |
| `src/components/workflow/__tests__/WorkflowEditorWithDraft.test.tsx:82` | 测试断言旧日志被调用 | 改为断言 `console.log` **未**被调用（正常路径新行为），`console.error` 断言保留 |

净 diff：4 files changed, 4 insertions(+), 11 deletions(-)。

## 验证结果
- ESLint（改后 4 文件，`--no-cache`）：通过（exit 0，无输出）。
- `tsc --noEmit --skipLibCheck` 全量：过滤三个被改源文件无报错（全量输出未在限时内完整收齐，故以 eslint + vitest + 文件级过滤三重确认；未跑完整 `pnpm build`，避免与并行 worker 冲突/耗时）。
- Vitest 定向（5 文件 104 用例）：**全部通过**
  - `PerformanceDashboard.test.tsx`（21）、`T791-PerformanceDashboard-gap.test.tsx`（20）
  - `WorkflowEditorWithDraft.test.tsx`（含修正后的断言）
  - `T758RoomParticipantList.test.tsx`（15）、`T786RoomParticipantList.test.tsx`（27）
  - 注：首跑曾因测试仍断言旧 `console.log` 失败 1 例，已同步修正测试后复跑全绿。

## 建议后续（本次未做）
1. `RoomManager.tsx` 的发送/反应占位日志随 WebSocket 功能落地时一并去除并改测试。
2. eslint 增加 `no-console`（allow: warn/error）规则可防止调试日志回流，需先清存量。
3. `@ts-nocheck` 15 文件继续按既有批次逐个摘除。
