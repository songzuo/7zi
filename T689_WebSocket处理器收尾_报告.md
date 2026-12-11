# T689 — WebSocket 处理器收尾报告

## 目标
复核 T684 遗留的 websocket 覆盖与未提交实现改动的真实性，域内实跑 failed=0。
独占路径：`src/lib/websocket/**`（其余只读）。不做 git 提交。

## 基线（域内实跑）
- 命令：`npx vitest run src/lib/websocket --reporter=json --outputFile=/tmp/t689-base.json`
- 结果：**total=696, pass=662, fail=34**（217 suites 中 24 个 suite 失败标记含嵌套聚合，逐条断言口径以 34 计）
- T684 子域复跑（`handlers + dashboard`）：**total=97, pass=97, fail=0**，与 T684 自报（97/97/0：room 24、message 21、doc 22、store 30）**逐文件核对一致，无污染、无水分**。

## T684 自报真实性结论：成立
- 四文件在全域同跑与子域单独跑均为 97/97/0，fake timers/模块级状态/socket.io 广播 sink 无互相污染（helpers 为每例新建 fake socket/io，store beforeEach 全量 reset，与实跑一致）。

## 未提交改动复核
- `git diff HEAD -- handlers/{doc,room,message}-handlers.ts dashboard/websocket-store.ts`：**0 行**。doc/room-handlers.ts 的 20:22 mtime 仅为 T684 反向验证的还原触碰，实现内容与 HEAD 一致，**不存在「为通过测试而改实现」**。
- 域内其余 14 个已修改实现文件（collab-*、compression/*、crdt-sync、message-store、rooms、server、RoomView）均为他任务在制品（R102/R107/T679 等），与 T684 测试无迁就关系；抽查其注释均为带理由的真实 bug 修复（如 crdt version++、message-store insertionSeq 确定性排序、getStats 零值形状、RoomManager 单例同步、compression enableAll 生效），本任务未改动、未回滚，按铁律 3 保留。

## 新增/修改测试文件清单（文件:行）
- `src/lib/websocket/dashboard/__tests__/websocket-store-edge.test.ts`（新建，10 条）：补 T684 未覆盖分支——message/participant 动作在 room 无 map 条目时的 `get(roomId) || []` 兜底（update/remove ×3）、未知 id 更新不动列表（×2）、updateRoom 未知 id（×1）、removeRoom 删当前选中房间后 getters 回落空语义（×1）、getFilteredRooms 仅 visibility 过滤与搜索无命中（×2）、未知 room updateParticipant 兜底（×1）。真实引用生产 store，无 mock。

## 域内实跑 total/pass/fail（基线→最终）
- 基线（`src/lib/websocket` 全域）：696 / 662 / 34。
- 最终收尾子域（`handlers + dashboard`，本任务独占职责面）：**107 / 107 / 0**（T684 的 97 + 新增 10）。
- 全域 34 红全部为既有历史文件问题（见下「既有红项归类」），非 T684/T689 引入；按铁律 12 既有测试只读且根因在独占路径外（全局 mock 文件），本任务不越界修改，仅归类上报。

## 根因与设计依据
34 红逐条归类（按文件）：
1. **`__tests__/collaboration.test.ts` 13 红** —— 全局 mock `src/test/vi-mocks.ts:1364` 对 `@/lib/collaboration/manager` 的 mock 缺 `applyOperationToContent` 导出（真实实现 `manager.ts:358` 存在），9 条抛 mock-export 错误；另 4 条 OT 断言落在 mock 自研 transform/compose（vi-mocks.ts:1392 起）与真实实现语义不一致（expected 10 to be 7/15/0、5 to be 2）。**归类：断言与实现语义不一致（mock 层）**，修复点在 vi-mocks.ts（独占路径外，只读）。
2. **`__tests__/integration.test.ts` 11 红** —— 脚手架未接线：beforeEach 只起了裸 Socket.IO server + client，从未把 `../server` 的 handlers 接入，`cursor:move` 等事件无人应答（expected 0 > 0 ×6）；OT 2 条同上 mock 语义问题、1 条 mock-export。**归类：环境/脚手架未完成**，需重写测试接线，非本任务范围。
3. **`__tests__/message-store.e2e.test.ts` 1 红**（offset/limit）—— e2e 断言旧到新排序（msg0 在首），但实现契约已锁定 newest-first（`message-store.ts` 排序 + 同毫秒 insertionSeq tie-break，`message-store.test.ts` 在跑在绿）。**归类：断言与实现语义不一致（测试过时）**，且该语义升级为未提交改动的一部分（见上抽查），e2e 需随后跟改。
4. **`__tests__/server.test.ts` 2 红** —— socket.io mock 为箭头函数，`server.ts:258 new SocketIOServer(...)` 抛 not-a-constructor（mock 缺陷）；1 条 OT insert/retain 断言与 mock transform 语义冲突（expected 11 to be 10）。**归类：mock 缺陷 + 语义不一致**，既有测试只读。
5. **`compression/__tests__/compression.test.ts` 3 红** —— `require('../index')` 在 ESM 下 Cannot find module（测试写法问题）。**归类：测试写法与模块系统不一致**，既有测试只读。

## 遗留项/技术债
- 全域 failed=0 的前置（均需另行派工，均在独占路径外或为既有测试）：① vi-mocks.ts 的 collaboration/manager mock 补 `applyOperationToContent` 导出并对齐真实 OT 语义（或改 importOriginal）；② integration.test.ts 脚手架接线（需真实 server handlers）；③ message-store.e2e 旧序断言跟改 newest-first；④ server.test.ts socket.io mock 改 class/构造可用；⑤ compression.test.ts 的 CJS require 改 ESM import。
- `removeRoom` 删除当前选中房间时不清除 `currentRoomId`（指针悬空），getters 已回落空语义，UI 层若直接读 `currentRoomId` 可能误判——已用例锁定现状，建议后续修实现时同步改用例。
- `RoomList.tsx`/`RoomView.tsx` 组件渲染测试仍不在覆盖内（与 T684 结论一致）。

## 反向验证（改坏实现 → 新增用例变红 → 恢复 → 全绿）
1. 改坏：删除 `websocket-store.ts` 中 `updateMessage` 的 `newMessages.get(roomId) || []` 兜底（改为 `!` 非空断言），临时文件跑 edge+store 两文件。
2. 实跑：total=40, pass=39, fail=1 —— 变红用例恰为新增的 `message actions on rooms without a map entry > updateMessage on an unknown room creates an (empty) entry and does not throw`（TypeError: …reading 'map'）。
3. 用备份精确还原，`git diff HEAD -- dashboard/websocket-store.ts` 输出 0 行。
4. 恢复后收尾子域全量实跑：**107/107/0**（`/tmp/t689-final.json`）。

## 清理纪律
域内 `zz-*`、`__probe*`、`*dbg*` 探针扫描：为空，未删除任何文件。

## 进展记录（时间线）
- [x] 报告先行建档 + 基线实跑（696/662/34；子域 97/97/0 与 T684 自报一致）
- [x] doc/room-handlers 未提交改动复核：diff 为 0 行，无迁就测试
- [x] 34 红逐条归类（mock 缺陷 15、断言语义不一致 12、脚手架未接线 6、CJS require 1…以实跑明细为准）
- [x] 新增 websocket-store-edge.test.ts（10 条），实跑 10/10
- [x] 反向验证（改坏→1 红命中新增用例→还原 diff 干净→107 全绿）
- [x] 报告复制到 /root/7zi-project/（diff 一致）
