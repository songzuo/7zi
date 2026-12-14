# R270-B 报告 — `src/lib/websocket` 协同/OT 19 例失败定性与修复（2026-12-15）

## 声明（按主管 06:28 变更指令）

- **本轮只改了测试基础设施 1 个文件：`src/test/vi-mocks.ts`（全局 mock 透传真实实现）**；**未修改任何生产代码**（`collab-doc-sync.ts`/`crdt-sync.ts`/`collaboration-manager.ts`/`message-store.ts`/`collaboration/manager.ts` 均无 diff），**未修改 3 个失败测试文件的任何断言/期望**，未碰 R269-A 在改的 7 个文件，未碰 `src/lib/websocket/types.ts`。
- 验收命令真实数字（`npx vitest run src/lib/websocket --retry=0`）：**`3 failed | 24 passed (27 文件)`；`Tests 15 failed | 1011 passed (1026)`**（基线 19 failed → 15 failed，本轮修复 4 例：collaboration.test.ts 2 例 + integration.test.ts 2 例）。剩余 15 例红均已逐一定性（见下），**未为了凑绿删/弱化任何断言**。
- `git diff --stat`（本轮归属核对）：`src/test/vi-mocks.ts | 79 ++++++++++------------------------------------------  1 file changed, 15 insertions(+), 64 deletions(-)`（工作区其余 diff 为 7zi-frontend / HEARTBEAT / PerformanceDashboard 等他路在制品，非本轮所触）。

## 根因（19 例中 4 例已修）

- 全局 setup（`tests/setup.ts` → `src/test/vi-mocks.ts:1364` 的 `vi.mock('../lib/collaboration/manager')`）把 `transform`/`composeOperations`/`applyOperationToContent` 替换为手写的简化桩：桩的 `transform` 只处理 insert/retain 分支，delete/delete 与 insert/delete 一律落到 no-op 分支原样返回；桩的 `composeOperations` 仅 ±2 例。websocket 三文件实际跑的不是生产 OT 实现。
- 修复：该 mock 对三个纯函数改为 `importOriginal` 透传真实实现（`src/test/vi-mocks.ts:1405-1407`，附 R270-B 注释）。有状态桩（`applyOperation`/`getCollaborationManager`）保留不动。

## 逐例表

| # | 用例 | 根因 → 依据（生产代码） | 改动 | 结果 |
|---|---|---|---|---|
| 1 | collaboration「transform concurrent delete」 | mock no-op；真实 `transformDeleteDelete`（`collaboration/manager.ts:176+`）op2 后移 `10-3=7` ✓ | mock 透传 | ✅ 绿（原红） |
| 2 | collaboration「transform insert and delete」 | mock no-op；真实 `transformInsertDelete`（`collaboration/manager.ts:252+`，`delPos=10 >= insPos+insLen=10` → `10+5=15`）✓ | mock 透传 | ✅ 绿（原红） |
| 3 | collaboration「compose two operations」 | 期望合并 insert（pos 0/「Hello world」）；生产锁定语义为「op2 位置 += op1 内容长、内容保持 op2」（`manager.ts:composeActualOps`；`manager.test.ts` compose 用例与 edge 边界用例锁定） | 无（期望冲突，见专章） | ❌ 红（保留） |
| 4 | collaboration「compose operations with proper position adjustment」 | 期望 position 2；生产语义 `3+2=5`（`manager.ts` composeActualOps）；期望 2 与自身注释「op1 shifts by op2's length」互斥（3+2=5≠2） | 无（见专章） | ❌ 红（保留） |
| 5 | collaboration「two users editing same document」 | 期望「Hello beautiful amazing world」；真实 transform+apply 结果「Hello beautiful worl amazingd」（op2@10 插于 'd' 前） | 无（见专章） | ❌ 红（保留） |
| 6 | collaboration「three users editing concurrently」 | 期望「AXY ZBC」含空格（输入无空格字符）；真实结果「AXBYCZ」 | 无（见专章） | ❌ 红（保留） |
| 7 | collaboration「conflicting deletions」 | op1 删「Hello」留「 world」，op2 删 pos6 len5 → 真实 transformDeleteDelete 后 op2' pos 1/len 5 实际只删至串尾，余 1 空格；期望 '' 需 op2 或 apply 再删空格 | 无（见专章） | ❌ 红（保留） |
| 8 | integration「transform concurrent delete」 | 同 #1 | mock 透传 | ✅ 绿（原红） |
| 9 | integration「transform insert and delete」 | 同 #2 | mock 透传 | ✅ 绿（原红） |
| 10 | integration「should apply operations correctly」 | 期望「Helloworld」；`applyOperationToContent`（`manager.ts:355+`）slice 语义：删 pos5 len10 于 'Hello world'(11) → 'Hello'+'' = 'Hello'（本仓 collaboration.test 同类用例「apply delete … Hello world」亦为此语义） | 无（见专章） | ❌ 红（保留） |
| 11-18 | integration Cursor/Selection/Document/Presence/Multi-User 8 例（broadcast cursor/selection/doc op/revision/typing/multi-user/多用户同改/加入离开） | 测试自建裸 `SocketIOServer` 未注册任何 handler（`integration.test.ts:beforeEach`），且客户端 token 为桩值 'token-1'；生产 handlers 齐全（`handlers/doc-handlers.ts:setupDocumentHandlers` 含 cursor/selection/operation/typing；`server.ts:setupServer` 挂 `authenticateSocket`+`setIO`+`setupSocketHandlers`）。无 handler → 永不广播 | 无（见专章：需改测试 harness 或导出 setupSocketHandlers，禁止动本轮三文件） | ❌ 红（保留） |
| 19 | message-store.e2e「正确应用offset和limit」 | 测试要求 oldest-first（page1[0]='msg0'）；生产契约 newest-first 已锁（`message-store.ts:getHistory` 排序注释 + `message-store.test.ts:335`「Newest first」断言 msg9）；且 before/after 过滤均按 timestamp，翻转排序会破坏游标分页语义 | 无（见专章） | ❌ 红（保留） |

## 测试期望过时但本轮不改（与 R269-A 冲突风险）

按主管 06:28 指令 #2：以下均**只报告、不改测试断言**。建议由持有该三文件的一方（R269-A 或后续统一收口）在其任务内修正，依据如下：

1. **compose 两例（#3/#4）**：与 `src/lib/collaboration/manager.test.ts`、`manager.edge.test.ts` 及 `__tests__/server.test.ts:560-583`（R269-A 文件，期望 compose=position 10/「 World」）双向锁定冲突。若按 collaboration.test 期望改生产 compose → 立刻打红 R269-A 文件。建议：统一收口时先裁决 compose 语义（二选一：a. 位置调整型——改 collaboration.test 两例；b. 内容合并型——同步改 manager.test/edge/server.test 三处锁定用例）。本轮风险高，不动生产。
2. **双人/三人/冲突删除（#5/#6/#7）**：真实结果分别为「Hello beautiful worl amazingd」「AXBYCZ」「 」（空格）。建议收口时逐例改期望（#6 的「AXY ZBC」空格疑为录入错误）。
3. **integration apply（#10）**：建议改期望为 'Hello'（`manager.ts` applyOperationToContent slice 语义）。
4. **integration 8 例 socket（#11-18）**：建议改测试 harness——复用 `server.ts` 的 `setupServer`/`setupSocketHandlers`（当前未导出，需生产侧导出或在测试内挂 `setupDocumentHandlers`+`setIO`+桩 auth）。本轮禁止动该测试文件，故保留红。
5. **message-store 分页（#19）**：生产 newest-first 为已锁契约（`message-store.ts:getHistory` + `message-store.test.ts:335`）。建议改测试为 newest-first 期望（page 以 insertSeq 倒序：offset0 首元素 msg19、offset5 首元素 msg14）。

## 回归护栏（真实跑过）

- `src/lib/websocket/__tests__/server.test.ts`（R269-A 文件）：**42/42 全绿**（mock 透传未打红）。
- `src/lib/collaboration`：**166/166 全绿**（4 文件）。
- `src/lib/websocket` 全量：**15 failed | 1011 passed (1026)**，27 文件中 3 红（即本单三文件），24 全绿；与基线 19 failed 相比净修复 4 例（#1/#2/#8/#9）。

## 与 R269-A 交集风险

- 本轮唯一改动文件 `src/test/vi-mocks.ts` 不在 R269-A 的 7 个文件清单内；未触 `server.ts`/`types.ts`。mock 透传已实测 server.test.ts 42/42、collaboration 166/166 无回归。若 R269-A 后续也改 vi-mocks.ts，请以本 diff 为准合并。
