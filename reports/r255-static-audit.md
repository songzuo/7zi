# R255 静态隐患审计（子代理 D）

- 范围：`src/**` 共 2802 个 ts/tsx/js/jsx/mjs/cjs 文件（排除 node_modules/.next）。
- 方法：正则/AST-free 静态扫描（python 正则计数）；空 catch = `catch{}`（含纯注释体）；Promise 未处理 = `.then(` 同语句内无 `.catch` 且行首无 await/return 的粗筛（需人工复核，非确诊）；敏感信息 = 关键词赋值字面量，**只报位置**，占位符/mock/类型枚举已过滤。
- 铁律：未 commit/push/reset/clean。

## 量化总览

| 类别 | 全部 | 排除 test/manual/example/demo 后 |
|---|---|---|
| console.* | 1618 (log 871 / error 492 / warn 187 / debug 36 / info 31 / trace 1) | 709 (log 213 / error 349 / warn 123 / debug 13) |
| 空 catch | 164 | 96 |
| catch 总数 | 1957 | — |
| .catch( | 207 | — |
| await | 34199 | — |
| void promise 显式标记 | 636 | — |
| Promise.all/allSettled/race/any | 196 | — |
| `.then` 无 `.catch` 粗筛 | 53（需人工复核） | — |
| 敏感信息字面量（过滤后） | 600 | 3（多为 mock 值，见下） |

## 1. 空 catch（非测试 96 处，节选前 25）

- `src/lib/performance-monitor.ts:170`
- `src/lib/db/connection.ts:153`
- `src/lib/db/connection.ts:176`
- `src/lib/prefetch/predictive-prefetcher.ts:416`
- `src/lib/prefetch/hooks/use-predictive-prefetch.ts:316`
- `src/lib/prefetch/hooks/use-predictive-prefetch.ts:348`
- `src/lib/prefetch/hooks/use-prefetch.ts:308`
- `src/lib/backup/scheduler.ts:134`
- `src/lib/backup/backup-core.ts:64`
- `src/lib/backup/backup-core.ts:140`
- `src/lib/backup/backup-core.ts:455`
- `src/lib/backup/backup-core.ts:481`
- `src/lib/plugins/PluginLoader.ts:359`
- `src/lib/plugins/marketplace/PluginInstaller.ts:357`
- `src/lib/permissions/v2/middleware.ts:159`
- `src/lib/realtime/notification-hooks.ts:116`
- `src/lib/realtime/notification-hooks.ts:127`
- `src/lib/realtime/notification-hooks.ts:268`
- `src/lib/realtime/notification-hooks.ts:314`
- `src/lib/realtime/notification-hooks.ts:327`
- `src/lib/performance/root-cause-analysis/rendering-tracker.ts:119`
- `src/lib/performance/root-cause-analysis/rendering-tracker.ts:144`
- `src/lib/performance/root-cause-analysis/rendering-tracker.ts:161`
- `src/lib/performance/root-cause-analysis/rendering-tracker.ts:182`
- `src/lib/performance/root-cause-analysis/rendering-tracker.ts:206`

说明：抽查 `src/lib/performance-monitor.ts:170`、`src/lib/db/connection.ts:153,176` 均为「不支持/已关闭则忽略」的有意静默（带注释），风险低；但无注释者（如部分 PluginLoader/backup 路径）会吞真实错误，建议后续逐个补 `logger.warn` 或注释。**本轮未批量修改**（风险高于本次授权的最低风险项）。

## 2. 未处理 Promise rejection（粗筛）

- `.then` 无 `.catch` 且无 await/return 粗筛 53 处，非测试节选：
- `src/lib/prefetch/hooks/use-predictive-prefetch.ts:223`
- `src/lib/backup/scheduler.ts:37`
- `src/lib/backup/scheduler.ts:39`
- `src/lib/plugins/PluginHooks.ts:146`
- `src/lib/plugins/PluginSDK.ts:460`
- `src/lib/websocket/collaboration-handlers.ts:42`
- `src/lib/websocket/collaboration-handlers.ts:89`
- `src/lib/websocket/collaboration-handlers.ts:139`
- `src/lib/realtime/useWebSocket.ts:375`
- `src/lib/realtime/notification-provider.tsx:383`
- `src/lib/export/formats/pdf-exporter.ts:13`
- `src/lib/keyboard-shortcuts/shortcut-config.ts:57`
- `src/lib/keyboard-shortcuts/shortcut-config.ts:384`
- `src/lib/keyboard-shortcuts/shortcut-config.ts:417`
- `src/lib/undo-redo/middleware.ts:399`
- `src/lib/ai/integration.ts:342`
- `src/lib/economy/concurrency.ts:25`
- `src/lib/economy/concurrency.ts:31`
- `src/lib/billing/service.ts:277`
- `src/lib/billing/service.ts:279`
- 正面信号：`await` 34199、`void` 显式 636、`.catch(` 207、`Promise.all*` 196，说明主流路径有显式处理；上述 53 处含链式中间 `.then` 误报（如 `wrapper.execute().then(console.log)` 前后另有 catch），须人工逐个确认后再修，本轮不盲修。

## 3. 敏感信息硬编码（只报位置，不输出值）

非测试 3 处，逐个核查后均为误报/mocking，非真实密钥：
- `src/lib/permissions/v2/types.ts:56` 字段=API_KEY —— 假阳性:枚举值/mock模板/运行时生成
- `src/lib/economy/payment.ts:84` 字段=clientSecret —— 假阳性:枚举值/mock模板/运行时生成
- `src/lib/security/csrf.ts:51` 字段=token —— 假阳性:枚举值/mock模板/运行时生成
- `src/lib/permissions/v2/types.ts:56`：枚举成员 `API_KEY`（非密钥）。
- `src/lib/economy/payment.ts:84`：mock 支付模板字符串（`mock_secret_${paymentId}`，函数即 mock）。
- `src/lib/security/csrf.ts:51`：`randomBytes` 运行时生成 token。
其余测试内 590 处为测试夹具假密钥。结论：**无真实硬编码密钥**；建议 CI 加 gitleaks 类扫描防回归。

## 4. console 残留

非测试 console.log 共 213 处，Top 文件：
- `src/lib/utils.deepClone.test-light.ts` ×22
- `src/lib/performance/budget-control/budget-linter.ts` ×22
- `src/lib/ai/integration.ts` ×16
- `src/fix-i18n.js` ×15
- `src/tools/agent-cli.ts` ×10
- `src/lib/logger/T929-logger.ts` ×8
- `src/lib/debug/DiagnosticEngine.ts` ×8
- `src/lib/keyboard-shortcuts/shortcut-manager.ts` ×6
- `src/lib/debug/AlertIntegration.ts` ×6
- `src/lib/prefetch/prefetch-provider.tsx` ×5
- `src/lib/prefetch/hooks/use-predictive-prefetch.ts` ×4
- `src/lib/collab/client/client.ts` ×4
说明：examples/demo/manual/tools(was CLI 输出属正当用途)/logger 实现本身占比高；生产逻辑里的无条件 log（如 R255 前 `performanceMeasure`）为优先清理对象。

## 5. 本轮已修（最低风险项）

- `src/lib/performance-optimization.ts` `performanceMeasure()`：删除无条件 `console.log('[Performance] ...')`（每次测量刷生产控制台；measure 仍写入 Performance timeline，`getEntriesByName` 读取路径不受影响）。
- `src/lib/__tests__/performance-optimization.test.ts`：用例 `should log measurement duration` → `should not log measurement duration to console (R255)`，断言不再以 `[Performance]` 调用 console.log。
- 验证：`npx vitest run src/lib/performance-optimization.test.ts src/lib/__tests__/performance-optimization.test.ts` → **2 files / 91 tests passed**；`tsc --noEmit --skipLibCheck` 过滤该文件无报错。

## 6. 建议优先级（未做，待主代理派单）

1. 空 catch 97 非测试处：先给无注释的补 warn+上下文（PluginLoader/backup/a2a 优先）。
2. `.then` 无 catch 粗筛 53 处人工确认后补 `.catch`/await。
3. 生产路径 console.log 191 处按文件迁移 logger（先 ai/integration、budget-linter 的非 CLI 部分）。
