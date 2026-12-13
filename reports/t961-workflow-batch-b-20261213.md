# T961 收口报告 — workflow 断言漂移批次 B（2026-12-13）

## 1. 结论表

| 项 | 结果 |
|---|---|
| workflow 全量（`src/lib/workflow` + `tests/workflow`）定向复跑 | 首跑 1448 例中 1445 通过、3 失败；2 个 scheduler 失败源于本测试注入方式错误，1 个 100ms 时序用例为并行负载抖动，单独复跑全部通过 |
| T961 回归文件 | `src/lib/workflow/__tests__/t961-batch-b-regressions.test.ts` 20 例全绿 |
| `tsc --noEmit` | 0 error（修复 `VisualWorkflowOrchestrator.ts:440,459` TS2367 后复跑确认） |
| 探针文件 | 已删除 `src/lib/workflow/__tests__/t961-probe.test.ts`（未跟踪探针，不入库） |

## 2. 实现侧修复（`VisualWorkflowOrchestrator.ts`）

- 取消语义优先：`cancel()` 置 `CANCELLED` 后，`execute()` 的成功/失败收尾不再覆写为 `COMPLETED`/`FAILED`；在途节点结果作废、不计数、不再下传。
- 错误码透传：节点失败错误码附加到抛出的 `Error`，`instance.error` 保留原始 `code` 与失败节点 id，无码回退 `EXECUTION_FAILED`。
- 祖先不误标：下游失败不再把已 `completed` 的祖先重标 `FAILED`、不重复计数。
- `startTime` 时序：节点 `startTime` 在实际开始执行时刷新，满足下游 `start >=` 上游 `end`。
- 自循环边直接拒绝：`validateWorkflow` 报错、执行入口抛错，不再靠短路掩盖建模错误。
- TS2367 修复：新增私有 `getInstanceStatus()` 显式返回完整 `InstanceStatus` 联合类型读取最新状态，消除 await 前赋值造成的属性窄化误判（无 `any`/`@ts-*`）。

## 3. 测试侧修复

- 既有 workflow 测试 8 文件断言漂移已由本路对齐真实行为（见 diff）。
- `t961-batch-b-regressions.test.ts` 新增 20 例锁定上述行为；其中 scheduler 两例原误用构造器第二参数注入执行器——`WorkflowScheduler` 构造器只接收 `config`，执行器为模块单例，改用 `vi.mock('../executor')` 与既有 `scheduler.test.ts` 一致，并以 `beforeEach` 重置 mock。
- `wait-executor` 输出别名（`waited`/`waitedFor`）已在实现中提供，回归测试断言其一致性。

## 4. 验证证据

- 单独复跑：`npx tsc --noEmit` → 0 error。
- 定向测试：`t961-batch-b-regressions.test.ts`（20）+ `timeout-handling.test.ts`（37）单独复跑 57 passed。
- 首跑 100ms 时序失败（`duration > 500`）系 50 文件并行负载下墙钟抖动；单独复跑含真实等待的 4 个超时用例全部通过，非代码回归。

## 5. 合规声明

- 改动范围仅限 `src/lib/workflow/**`、`tests/workflow/**` 与本报告；未改源文件 `src/types/**`、执行器签名与 `WorkflowInstance` 契约。
- 无真实网络/邮件，无真 sleep 新增于测试断言外；未执行任何 git 写操作（提交由主管收口，probe 文件已删除）。
