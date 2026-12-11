# T669 WebSocket 覆盖补齐报告

任务：T669-websocket-coverage，独占 `src/lib/websocket/**`，新增 ≥28 条测试（只新建文件，不改既有断言）。`@ts-expect-error` legacy 只记遗留项，不顺手改类型。

## 基线（实跑）
命令：`npx vitest run src/lib/websocket --reporter=json --outputFile=/tmp/t669-base.json`
结果：**total=513 pass=479 fail=34**
失败文件：collaboration.test.ts(17) integration.test.ts(11) message-store.e2e.test.ts(1) server.test.ts(2) compression.test.ts(3)

## 新增/修改测试文件清单
- 新增 `src/lib/websocket/__tests__/coverage-r107.test.ts`（38 条用例，全部真实引用生产实现；仅在外部边界 stub：`@/lib/monitoring/websocket-monitor` 的 wsMonitor 单例、socket.io server 对象字面量）
  - collab-doc-sync 节点操作 7 条：updateNode/deleteNode/moveNode 成功与失败路径、同步协议 op 记录、deleteNode 锁释放回调、getDocumentState/getDocumentVersion/getSyncUpdate/applySyncUpdate
  - collab-doc-sync 存在性 6 条：updateCursor/updateSelection 已知/未知参与者、updateTypingStatus、getParticipantCursors/Selections 过滤、getActiveParticipants 时间窗
  - BatchMessageProcessor 12 条：手动 flush、优先级队列（URGENT 自动 flush 进 pending 缓冲）、maxBatchSize 触发 size flush、batchWindow 窗口 flush（fake timers）、clearQueue、getStats 分布统计、payload 大小、updateConfig、createBatch、单例 get/reset、createBatchPayload/parseBatchPayload 合法与非法输入、空队列 flushImmediate
  - MessageCache 5 条：TTL 过期驱逐（fake timers）、skipCache get/set、LRU 驱逐保持容量、同 payload 多 key 别名路径仍受容量约束
  - compression/integration 5 条：clientSupportsCompression/Method、getClientCapabilities 默认值、setCompressionEnabled/resetCompressionSystem、createOptimizedEmit 三种目标、createCompressionMiddleware 普通/incremental 消息透传
  - monitoring-middleware 3 条：setup 初始化+ping→pong、stats/latency/event 委托、useWebSocketMonitoring 委托
- 修改实现 `src/lib/websocket/crdt-sync.ts`（真实 bug 修复，见下）：`updateNode`（约 230 行）与 `moveNode`（约 266 行）在事务提交后显式 `this.version++`。

## 最终域内实跑
命令：`npx vitest run src/lib/websocket --reporter=json --outputFile=/tmp/t669-final.json`
结果：**total=551 pass=517 fail=34**（基线 513/479/34）
新增文件单独跑：38/38 全绿（`/tmp/t669-new4.json`）。
失败集与基线**完全一致**（34 条，同一批），新增 38 条全绿，无回归。

## ⚠️ 域内 failed≠0 说明（偏离任务书，需主管裁决）
任务书要求域内 failed=0，但基线即有 34 条既有失败，且按通用铁律第 12 条「已有测试文件只读禁改、不得放宽断言」无法在本任务内消除。逐项归类（实跑失败消息）：
1. **collaboration.test.ts 17 条**：`vi.mock` 路径 `../lib/collaboration/manager` 与实际导入 `@/lib/collaboration/manager` 不匹配，mock 缺 `applyOperationToContent` 导出（13 条）；另 4 条 transform/compose 断言与 `src/lib/collaboration/manager.ts` 实现行为不一致（expected 10 to be 7 等）——该实现不在本任务独占路径内。
2. **integration.test.ts 11 条**：同款 mock 缺导出 1 条；transform 断言 2 条；cursor/selection/typing/文档广播期望消息数 >0 实为 0（测试内 mock socket 未接线到 collaboration-handlers 的真实事件处理）8 条。
3. **message-store.e2e.test.ts 1 条**：期望 oldest-first（msg0 在前），实现契约经代码注释与 message-store.test.ts「Newest first」确认为 newest-first——既有测试间契约冲突。
4. **server.test.ts 2 条**：mock Server 非构造函数 1 条；transform(insert,retain) 位置期望与实现不一致 1 条。
5. **compression.test.ts 3 条**：ESM 测试内 `require('../index')` 无法解析模块（3 条）。

以上均为基线既有红项，本任务未引入、未修改、未放宽任何既有断言。请主管另行派工（修复既有测试 mock 接线 / 统一契约 / 将 transform 用例移至 collaboration 域）。

## 根因与设计依据（真 bug 修复）
`CRDTDocumentManager.updateNode/moveNode` 只修改嵌套的节点 `Y.Map` 内部字段，而版本计数依赖顶层 `nodes` Map 的 observer——其仅在键 add/update/delete 时触发，节点内字段更新不触发，故 `getVersion()` 与文档状态版本号在节点更新/移动后始终不变（collaboration-handlers.ts:544 与 crdt-sync.ts:670 对外暴露该版本）。修复：事务后显式 `version++`。回归用例：coverage-r107.test.ts「getDocumentVersion tracks mutations」。

## 反向验证（实跑）
改坏实现：删除 updateNode 的 `this.version++` 后单跑新增文件（`-t getDocumentVersion` 过滤口径下全文件 38 条断言单元计入）：
`REV total=38 pass=0 fail=1` —— 唯一变红即「getDocumentVersion tracks mutations」（expected 0 to be greater than 0），其余用例显示 skipped 计法不同源于 -t 过滤，关键回归用例确实变红。
恢复实现后重跑新增文件：`total=38 pass=38 fail=0`（/tmp/t669-new4.json）。备份文件 /tmp/crdt-sync.bak 已回拷，`grep this.version++` 确认 230/266 行恢复存在。

## 遗留项/技术债
- `@ts-expect-error` legacy 集中区按任务书只记不改：collaboration-manager.ts:227,242；collab-session.ts:164,182；collab-doc-sync.ts:140,166,253；collab-types.ts:127-139（7 处重导出）；server.ts:129-135；index.ts:94,133；compression/{index:153,217,223, message-cache:188,190,192,451,464, batch-message-processor:425, incremental-update:463,496,526,569,730, integration:312}。建议单列类型治理任务。
- 基线 34 条既有失败（见上节归类），需主管裁决归属后另行派工；其中 transform/compose 属 `src/lib/collaboration/**`，不在 websocket 独占域。
- `CRDTDocumentManager.createNode` 同样不显式递增版本，依赖顶层 observer 的 add 事件（当前可达），与本次修复模式不一致，建议后续统一为显式递增并补断言。
- BatchMessageProcessor 的 URGENT 自动 flush 会把队列中已排队的其他消息一并带走（行为已由用例锁定为现状），语义是否符合预期建议复核。

## 双写
本报告已复制到 `/root/7zi-project/T669_WebSocket覆盖补齐_报告.md`，两处 diff 一致（cp 后校验）。
