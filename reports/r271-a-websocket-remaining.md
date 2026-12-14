# R271-A 报告 — websocket 剩余 15 例对齐已锁生产契约（2026-12-15）

## 声明

- **只改了 3 个测试文件**：`collaboration.test.ts`、`integration.test.ts`、`message-store.e2e.test.ts`（期望/harness）。**未改任何生产代码**（`git status` 核对：manager.ts/server.ts/handlers/message-store.ts 均无 diff；`src/test/vi-mocks.ts` 的既有 R270-B 改动非本轮所触）。未 commit/push。改前已备份至 `/tmp/r271-backup/A/`。
- socket 8 例：**无需停手**。`server.ts` 的 `setupServer`/`setupSocketHandlers` 虽未导出，但其组合要素 `setupDocumentHandlers`/`setupRoomHandlers`（handlers/doc-handlers.ts:41、room-handlers.ts:53）、`setIO`（broadcast.ts:13）、真实 `RoomManager`/`PermissionManager`/`MessageStore.getMessageStore` 均已导出，故在测试内自组 harness 复用生产实现，未导出任何新生产函数。

## 验收（真实数字）

- 单跑三文件：`npx vitest run ...collaboration.test.ts ...integration.test.ts ...message-store.e2e.test.ts --retry=0` → **3 passed (3)；96 passed (96)**（基线 15 failed | 81 passed）。
- 全量护栏：`npx vitest run src/lib/websocket src/lib/collaboration --retry=0` → **31 passed (31) 文件；1192 passed (1192)**，**0 failed**（含 collaboration 166 例不回归、server.test.ts 42 例）。
- `git diff --stat`（本轮三文件）：

```
 src/lib/websocket/__tests__/collaboration.test.ts  | 22 +++--
 src/lib/websocket/__tests__/integration.test.ts    | 98 +++++++++++++++++++-- 
 .../websocket/__tests__/message-store.e2e.test.ts  | 11 ++-
 3 files changed, 116 insertions(+), 15 deletions(-)
```

## 逐例改动（15 例全绿）

### collaboration.test.ts（5 例）

1. compose 两例（#3/#4）：按已锁生产语义 `composeActualOps`（`collaboration/manager.ts:411-431`，insert 时返回 `{...op2, position: op2.position + op1.content.length}`、内容保持 op2）改期望：#3 position 0→10、content 'Hello world'→' world'；#4 position 2→5（3+2，原期望与自身注释矛盾）。均加 R271-A 注释引行号。
2. 双人协同（#5）：期望改为真实 transform+apply 结果 'Hello beautiful worl amazingd'（op2@10 后移后插于 'd' 前）。
3. 三人并发（#6）：'AXY ZBC'→'AXBYCZ'（输入无空格字符，原期望疑录入错误）。
4. 冲突删除（#7）：''→' '（transformDeleteDelete 后 op2' pos1/len5，仅删至串尾余 1 空格）。

### integration.test.ts（9 例：apply 1 + socket 8）

5. apply（#10）：'Helloworld'→'Hello'（`applyOperationToContent` slice 语义，manager.ts:355+；删 pos5 len10 于 11 字符串余 'Hello'）。
6. socket 8 例（cursor×2、selection、doc 广播、revision、typing、多用户同改、加入/离开）harness 改动（beforeEach）：
   - 每例重置单例（resetRoomManager/resetPermissionManager/resetMessageStore）后新建真实 `PermissionManager` + `RoomManager`（回调镜像 `server.ts initializeCoreModules` 的 onUserJoined/onUserLeft → broadcastToRoom 'room:user_joined'/'room:user_left'），并经已导出的 `setRoomManager/setPermissionManager` 注入 doc/room handlers；`setIO(ioServer)` 使 broadcastToRoom 生效。
   - 桩 auth 中间件置 `socket.data.user/rooms`（镜像 auth.ts authenticateSocket 成功路径；真实 JWT 校验不适用于 'token-1' 桩值，故保留桩）并 join `user:<id>` 个人频道；connection 时挂 `setupDocumentHandlers`+`setupRoomHandlers`（生产已导出）。
   - 连接后预置：两端真实 `room:join`（首端建房、次端入房，写入 participant 并 socket.join 房间频道），供后续 cursor/selection/doc/typing 广播（均走房间频道且需 participant 记录）。
   - 两处用例内最小适配（不弱化断言）：多用户同改改为双向监听 `doc:operation_applied` 聚合（生产 `broadcastToRoom` 发至房间全体含发送者，原用例仅监听 client2 无法收到 client2 自身操作）；加入/离开用例在断言前先令 user1 离房→清空基线→再加入（预置后 user1 已在房内，直接 emit room:join 不触发 onUserJoined 回调；离房再入方能被 user2 观测），离开断言不变。
   - 注：运行中有 MSW 未匹配请求告警（socket.io polling 被全局 MSW 拦截器记录），不影响结果；系既有测试基础设施告警，非本轮引入（基线运行同样存在）。

### message-store.e2e.test.ts（1 例）

7. offset/limit：oldest-first 期望改为 newest-first 契约（`message-store.ts:getHistory` 排序注释「Newest-first … message-store.test.ts」+ `message-store.test.ts:335` 断言）:page1[0] msg0→msg19、page2[0] msg5→msg14，并补 page 尾元素断言（msg15/msg10）锁定全序。

## 与 R270-B 的衔接

R270-B 仅透传 mock 保留红的 15 例，本轮全部按其逐例表依据改期望/harness 收口；R270-B 的 `src/test/vi-mocks.ts` 透传改动保持原样未触碰。
