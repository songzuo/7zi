# T684 — WebSocket 处理器覆盖补齐报告

## 目标
为 `src/lib/websocket/handlers/`（doc-handlers / message-handlers / room-handlers）与 `src/lib/websocket/dashboard/websocket-store.ts` 新建真实引用生产实现的测试文件，补齐 ≥28 条用例，覆盖：房间加入/离开、消息路由与广播、文档同步、仪表盘 store 状态更新。域内 failed=0。

## 基线（域内实跑）
- 命令：`npx vitest run src/lib/websocket/handlers src/lib/websocket/dashboard --reporter=json --outputFile=/tmp/t684-base.json`
- 结果：total=0, pass=0, fail=0（该目录域内此前无任何测试用例，基线为 0，如实记录）

## 新增/修改测试文件清单（文件:行）
- `src/lib/websocket/handlers/__tests__/helpers.ts`（65 行，非用例）：fake authenticated socket（捕获 on/emit/join/leave/to）+ fake Socket.IO server（捕获 io.to().emit/io.emit 广播），仅外部边界。
- `src/lib/websocket/handlers/__tests__/room-handlers.test.ts`（296 行，24 条）：room:create（成功/已存在 ROOM_EXISTS/管理器未初始化）、room:join（已有房间/自动创建/owner vs member 角色/BANNED 拒绝/JOIN_FAILED/离线消息回放）、room:leave、room:get_users、room:get_info（含 participantCount、缺失房间）、room:delete（owner/无权限 admin:manage_rooms/有权限非 owner/ROOM_NOT_FOUND）、room:kick（成功通知+失败报错+管理器抛错吞错）、ban/unban/invite（inviterName）、change_role（oldRole/newRole 广播）。
- `src/lib/websocket/handlers/__tests__/message-handlers.test.ts`（291 行，21 条）：message:send（存储+广播 message:new+离线参与者入队、权限拒绝 NO_PERMISSION、管理器未初始化、replyTo/metadata/type 透传）、message:edit（作者自改/他人无 admin 禁改/admin 可改/消息缺失/无权限）、message:delete（自删广播/他人禁删/缺失）、message:react（广播带 reactions、缺失不广播）、message:pin（广播 pinnedBy、缺失不广播）、message:get_history（includeDeleted=false 选项、权限拒绝）、message:get_pinned（权限拒绝）、store 抛错吞错路径。
- `src/lib/websocket/handlers/__tests__/doc-handlers.test.ts`（265 行，22 条）：doc:open（权限/存在/缺失/未初始化）、doc:operation 文档同步（insert 中间插入、delete 按长度删除、position 0 前插、retain 不变内容仍 bump revision、insert 无 content、权限拒绝、房间缺失、连续两次操作累积 content+revision）、doc:sync（快照一致性、缺失、未初始化）、cursor:move（updateCursor + 广播含 color、缺失房间静默 no-op、抛错吞错）、selection:update（保留当前光标位、非参与者不广播）、presence:typing（updateTyping + socket.to(room) 排除发送者广播、缺失房间 no-op）。
- `src/lib/websocket/dashboard/__tests__/websocket-store.test.ts`（318 行，30 条）：初始状态、房间 CRUD（setRooms 清 flag、addRoom 追加、updateRoom 合并、removeRoom 级联清 messages/participants Map）、setCurrentRoom、setRoomsError/setRoomsLoading 语义；消息 set/add（不修改旧数组引用、自动建列表）/update/remove（未知 id 不动列表）/loading/error；参与者 set/add（按 id 去重）/remove/update；setCurrentUser、toggleRoomSettings/toggleMemberPanel（翻转+显式值）、search/filter setters；getCurrentRoom/getCurrentMessages/getCurrentParticipants（含无选中返回 []）、getFilteredRooms（name 大小写不敏感搜索、id 匹配、type+visibility 组合、全开返回全部）、导出的 selectors。

合計 97 条真实用例（≥28 目标的 3.4 倍）。

## 域内实跑 total/pass/fail（最终）
- 命令：`npx vitest run src/lib/websocket/handlers src/lib/websocket/dashboard --reporter=json --outputFile=/tmp/t684-restored.json`
- 结果：total=97, pass=97, fail=0（基线 0/0/0 → 新增 97 条，域内 failed=0）
- 分文件：room-handlers 24/24、message-handlers 21/21、doc-handlers 22/22、websocket-store 30/30

## 根因与设计依据
- 四个实现此前无任何直接测试引用（基线实跑 0 条）。
- Handler 设计：socket 事件回调 + 模块级 setter 注入 managers/io + broadcast.ts 的 setIO。测试以真实 `setup*Handlers(socket)` 注册回调、真实触发事件、断言 emit/broadcastToRoom/broadcastToUser 落点；只 mock 外部边界（fake socket、fake io、logger sink、内存态 manager/store stub），被测 handler 逻辑本身未被 mock。
- manager stub 采用内存态实现（create 后 get 返回同一房间），与真实 RoomManager 契约一致——无状态 stub 会让 room:join 的 create→get 路径假失败（实测 1 红后修正 stub 而非放宽断言）。
- doc:operation 的 insert/delete/retain 纯逻辑直接在回调内对 room.data.content 做 slice 运算并 bump revision，测试以 updateData 入参 + 广播 payload + doc:sync 快照三路断言。
- websocket-store 为 zustand + devtools 中间件，jsdom 下直接 import 使用 `useWebSocketStore.getState()/setState` 操作真实 store，无需 React 渲染；beforeEach 全量 reset 状态保证隔离。

## 实现修改
- 无。四个实现文件未做任何改动（反向验证临时改动已精确还原，`git diff` 对 room-handlers.ts/doc-handlers.ts 为 0 行）。
- 未发现需要修复的生产 bug；所有拒绝/错误路径均与实现现有语义一致并已用例锁定。

## 既有红项归类
无：本域此前无既有测试文件，域内 failed=0。

## 遗留项/技术债
- `room:leave`、`cursor:*`、`presence:typing`、`selection:update` 只记 logger 不 emit 错误（实现现状），用例已锁定为「静默吞错」语义；如后续要求前端感知失败需改实现并同步用例。
- `message:send` 的离线判定依赖 `io.sockets.sockets` 现场扫描——真实 Socket.IO 下 `socket.data.rooms` 为 Set，用例已按此形状构造 fake；生产若 rooms 语义变化需回归。
- dashboard 的 `RoomList.tsx`/`RoomView.tsx` 组件不在本任务范围（store 状态更新已全覆盖），组件渲染测试可另行派工。
- devtools 中间件在测试环境会向 console 输出少量日志（无害噪声）。

## 反向验证（改坏实现 → 新增用例变红 → 恢复 → 全绿）
1. 改坏：删除 `room-handlers.ts` 中 `socket.emit('room:left', ...)`（含 socket.leave 行），删除 `doc-handlers.ts` 中 `revision++`。
2. 实跑（room+doc 两文件）：total=46, pass=38, fail=8 —— 变红用例：
   - `room:leave removes the user from the room and emits room:left`
   - `doc:operation insert splices content at position, bumps revision and broadcasts`
   - `doc:operation delete removes length chars at position`
   - `doc:operation insert at position 0 prepends`
   - `doc:operation retain operation leaves content unchanged but still bumps revision`
   - `doc:operation insert without content leaves content unchanged (still broadcasts + bumps revision)`
   - `doc:operation two sequential operations accumulate: content and revision both advance`
   - `doc:sync emits the latest document snapshot for the room`
3. 两处改动经 edit 精确还原；`git diff src/lib/websocket/handlers/room-handlers.ts src/lib/websocket/handlers/doc-handlers.ts` 输出 0 行（还原干净，无残留）。
4. 恢复后域内全量实跑：total=97, pass=97, fail=0（`/tmp/t684-restored.json`）。

## 进展记录（时间线）
- [x] 基线实跑确认：0 条用例
- [x] doc-handlers 测试（22 条）
- [x] message-handlers 测试（21 条）
- [x] room-handlers 测试（24 条）
- [x] dashboard/websocket-store 测试（30 条）
- [x] 反向验证（改坏→8 红→恢复→97 全绿，git diff 还原干净）
- [x] 报告复制到 /root/7zi-project/（diff 一致）
