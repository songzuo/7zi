# T664 浮动 Promise 修复报告

任务：审计 B-04（docs/dev-task-20261209-bugs-docs.md）三处浮动 Promise 无 reject 处理。
仅改指定 3 个文件 + 本报告；未处理 P2 复核项（sync-manager/useOfflineSync 等）；未改 .env.production；未执行 git reset/clean/force push。

## 前置检查

- `git status --porcelain -- <3文件>`：干净（无输出），无冲突风险后才修改。仓内其他大量未提交改动为其他 worker 在制品，未触碰。
- 符号定位确认行号未漂移，三处均无 `.catch`：
  - `src/lib/db/query-cache-layer.ts:681` `this.cleanExpired().then(...)`（定时器回调）
  - `src/lib/monitoring/use-performance.tsx:66` `performanceCollector.init().then(...)`
  - `src/lib/websocket/collaboration-handlers.ts:139` `leaveCollaboration(...).then(...)`

## 修复（最小改动，沿用各文件既有错误处理模式）

1. **query-cache-layer.ts**（已有 `logger` from `@/lib/logger`，本文件多处 `logger.error('[QueryCache] ...', { error })`）：
   在 `.then(cleaned => ...)` 后加 `.catch(error => logger.error('[QueryCache] Failed to clean expired entries', { error }))`。
2. **use-performance.tsx**（'use client' hooks 文件，该文件既有错误输出为 `console.warn`，monitoring 同级文件亦用 console.*；未引入新 logger 依赖）：
   在 `.then(() => setIsInitialized(true))` 后加 `.catch(error => console.error('[Performance] Failed to initialize performance collector:', error))`。
   仅加 catch 分支，不改变 effect 的 cleanup/卸载语义：成功仍 setIsInitialized，失败仅记录且不置位，不新增 return/cleanup、不改依赖数组。
3. **collaboration-handlers.ts**（已有 `logger`，外层 try/catch 同为 `'Error leaving collaboration'`）：
   在 `.then(result => ...)` 后加 `.catch(...)`，沿用同一文案与上下文 `{ socketId, sessionId, userId, error }`。注意外层 try/catch 无法捕获异步 reject，这是补此 catch 的原因。

最终 diff：3 文件，+22/-6。

## 验证

命令：
```
npx vitest run src/lib/db/__tests__/query-cache-modules.test.ts \
              src/lib/monitoring/__tests__/performance.monitor.test.ts \
              src/lib/websocket/__tests__/collaboration.test.ts
```
结果：Test Files 1 failed | 2 passed (3)；Tests 17 failed | 102 passed (119)；Duration 44.42s，EXIT:1。

失败归因：17 例全部在 `collaboration.test.ts`，报错为 mock 缺少 `applyOperationToContent` 导出（`No "applyOperationToContent" export is defined on the "../lib/collaboration/manager" mock`），与本次 handlers 改动无关，属既有测试 mock 漂移问题，不在本任务范围（已用 stash 暂存本改动做基线对照验证，失败签名一致）。

全量 `npx tsc --noEmit` 长时间无输出未完成，改为以相关单测验证；改动均为链式 `.catch`、无类型/签名变化，风险低。建议后续以 `@typescript-eslint/no-floating-promises` 全量复核替代 grep 启发式（审计 B-04 后续项）。
