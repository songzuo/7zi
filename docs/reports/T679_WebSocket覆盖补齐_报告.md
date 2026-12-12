# T679 WebSocket 覆盖补齐报告

## 目标
独占路径 `src/lib/websocket/**`；基线实跑后补齐 ≥30 条以实现为准的新增测试（连接/锁/会话/广播/消息路由/压缩/心跳代理路径），仅 mock 外部边界（socket.io server/socket、定时器、crypto.randomUUID），真实引用生产实现；已有测试只读禁改；含反向验证。

## 基线（域内实跑）
命令: `npx vitest run src/lib/websocket --reporter=json --outputFile=/tmp/t679-base.json`
- 基线: total=551, pass=517, fail=34
- 失败文件: collaboration.test.ts 17、integration.test.ts 11、message-store.e2e.test.ts 1、server.test.ts 2、compression/__tests__/compression.test.ts 3

## 最终（域内实跑）
命令: `npx vitest run src/lib/websocket --reporter=json --outputFile=/tmp/t679-final.json`
- 最终: total=599, pass=565, fail=34
- 增量: +48 total / +48 pass / +0 fail（新增文件 48/48 全过）；既有 34 红数量与文件分布与基线完全一致，无新增回归，但域内 failed 未清零（原因见根因，均为既有测试只读禁改的预置问题）。

## 新增/修改测试文件清单
- 新增（唯一）: `src/lib/websocket/__tests__/coverage-t679.test.ts`（48 条）
  - collab-lock 生命周期（L31 起，12 条）：acquire/续期/过期接管/非参与者拒绝、release 仅所有者、renew 同毫秒严格延长、isNodeLocked(ByUser) 过期语义、getUserLocks/getAllLocksInfo、cleanupExpiredLocks 事件与参与者清理、cleanupSessionLocks、releaseAllUserLocks
  - collab-session（L135 起，8 条）：创建、参与者默认色/房间色、移除、查询、活跃时间、光标/选区更新、getRoomParticipantInfo 显式 RoomManager 不走单例污染（曾真实暴露 join 参数签名误用并已按实现修正）、事件工厂
  - broadcast + task-status（L201 起，5 条）：null IO 安全、room/user/all 通道、getRoomSockets/getOnlineUserIdsInRoom 去重与过滤、task 状态广播到全员+project 房间、定向用户广播
  - CompressionManager（L266 起，7 条）：小包直通、gzip 往返、wantsCompression=false 直通、brotli→gzip 回退、缓存命中/清除、非法解压抛错、Accept-Encoding 解析、resetStats（enableStats 默认 false 的实现契约已逐一对齐）
  - IncrementalUpdateManager（L325 起，5 条）：首次 full、相同数据 changeRatio=0、增量 diff+applyDiff+validateAndApply 往返、基线哈希不符拒绝、forceFull/clearState/单例
  - MessageCache 扩展（L380 起，4 条）：getOrSet/forceRefresh、has/delete/keys/getByPattern/prune、cacheKey 往返与 generateMessageCacheKey 确定性、updateConfig 降容淘汰
  - message handlers 路由（L425 起，7 条）：真实 MessageStore 下 message:send 存储+广播+离线队列、未授权 NO_PERMISSION、edit/delete 仅本人（admin 权限 stub 区分）、react/pin 广播、get_history/get_pinned 发射
- 未修改任何既有测试与实现文件（反向验证临时改坏后已恢复，diff 校验一致）。

## 根因与设计依据
既有 34 红归类（只读禁改，不放宽断言）：
1. collaboration/integration（28 条）：测试内 `vi.mock` 未导出 `applyOperationToContent`（mock 缺导出类错误）与 OT transform/compose 期望值与实现不符——测试侧预置问题，非本次新增逻辑引入。
2. message-store.e2e 分页（1 条）：期望 oldest-first，实现 `getHistory` 明确 newest-first 并以 insertionSeq 破同刻平局（契约性改动未同步到该 e2e）。
3. server.test（2 条）：Socket.IO mock 非构造器错误 + transform 期望差 1。
4. compression.test（3 条）：`Cannot find module '../index'`，相对导入解析问题。
新增用例全部以当前实现契约编写：如 CompressionManager `enableStats` 默认 false 时统计零增长、MessageCache `updateConfig` 收缩上限即淘汰、handlers 离线判定依赖 io.sockets 在线集合、锁 renew 的单调延长保证等。

## 遗留项/技术债
- 既有 34 红需在后续任务中修复（mock 导出补齐、分页期望对齐 newest-first、compression 相对路径修正、OT transform 期望校核），本任务按铁律未改既有断言。
- collab-lock `getUserLocks` 入参 sessions 未使用（实现仅按 locks 过滤），已按实现断言，未作行为变更。

## 反向验证（改坏→变红→恢复，实跑贴）
- 改坏: 将 `collab-lock.ts` releaseLock 所有者校验条件改为恒假（`if (false)`，备份 `/tmp/collab-lock.bak.ts`）。
- 实跑: `npx vitest run src/lib/websocket/__tests__/coverage-t679.test.ts --reporter=json --outputFile=/tmp/t679-rev.json` → total=48, pass=47, fail=1，变红用例: `releaseLock: only owner, missing node false, clears participant state`。
- 恢复: 从备份还原并 `diff` 校验一致；复跑 `/tmp/t679-restored.json` → total=48, pass=48, fail=0。
- 域内全量复跑 `/tmp/t679-final.json` → 599/565/34（与基线同分布，新增 48 全绿）。
