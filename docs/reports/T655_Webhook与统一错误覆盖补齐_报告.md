# T655 Webhook 与统一错误覆盖补齐报告

- 任务：T655-webhook-errors-coverage（R105）
- 独占域：`src/lib/webhook/**`、`src/lib/errors/**`（webhook 实现本体在 `src/lib/plugins/builtin/plugins/WebhookPlugin.ts`，经 `src/lib/webhook/index.ts` 再导出；本任务只通过再导出面测试，不改插件实现）
- 目标：补齐零/弱覆盖 ≥28 条；域内实跑 failed=0；反向验证；报告双写。

## 基线（实跑）
命令：`npx vitest run src/lib/webhook src/lib/errors --reporter=json --outputFile=/tmp/t655-base.json`
- numTotalTests=48, numPassedTests=47, numFailedTests=1, numTotalTestSuites=12
- 失败：`src/lib/errors/__tests__/unified-error.test.ts` > `parseUnifiedResponse 解析成功与失败两种 envelope`（301 行 expect success=true 失败）
- 根因（预判，待修复验证）：`unified-response.ts` 中 `parseUnifiedResponse` 未 await `clone().json()` 的 Promise，直接对其判形状，恒走解析失败兜底。属真实实现 bug，在独占域内，拟修复实现 + 新增回归用例（不改既有测试断言）。
- 注：域内匹配还含 `src/lib/errors.test.ts`（vitest 路径前缀匹配副作用），计入域内总数如实报告。

## 计划
1. 修复 `parseUnifiedResponse` 的 await bug（独占域内实现文件）。
2. 新增 webhook 测试（经 `src/lib/webhook/index.ts` 再导出面）：端点 CRUD、trigger 匹配/通配/禁用跳过、listDeliveries 过滤、retryDelivery、stats、未知 action、签名头、成功/失败/重试状态机、healthCheck/getMetrics、registerHooks 分发、init/start/stop/destroy。fetch 与定时器为允许 mock 的外部边界，队列处理用 fake timers/直接驱动。
3. 新增 errors 补充测试：`index.ts` 再导出别名、`createRegistrationFailed/WeakPassword` 响应、工厂默认消息细节、toUnifiedError 数字码推断顺序、timestamp/name/stack、withUnifiedErrorHandling 非 Error 抛错、parseUnifiedResponse 回归（含此次 bug）。
4. 反向验证：改坏实现→新增用例变红→恢复→贴实跑。

## 结果
- 新增测试（54 条，均真实引用生产实现；仅 mock 允许的外部边界 fetch / 定时器）：
  - `src/lib/webhook/__tests__/webhook-plugin.test.ts`（469 行，28 条）：端点 CRUD（create/get/update 部分更新/delete/list/未知 action 抛错）、事件分发（匹配/不匹配/通配 `*`/禁用跳过/多端点）、投递成功（POST、事件头、自定义头、响应记录、stats.sent）、HMAC-SHA256 签名头正确性与无密钥不签名、HTTP 失败重试至 maxRetries→failed（retrying 状态机、nextRetry、stats.retried/failed）、网络抛错重试、端点被删→failed、retryDelivery 成功重投与未知 id、listDeliveries 按 endpointId/status/limit 过滤、healthCheck、getMetrics、registerHooks 注册与分发（含 onEvent 无 event 不触发）、init 定时处理/stop/destroy 清理、metadata、再导出单例。
  - `src/lib/errors/__tests__/unified-supplement.test.ts`（293 行，26 条）：index 再导出与别名（AppError/legacyErrorCodes/ErrorType 同一对象）、工厂全参/details 透传/默认消息/retryable 矩阵、isRetryableErrorType 枚举全核对、toJSON 结构、toUnifiedError 数字码推断（401/403/404/429）与 null/number/对象/空串兜底、createRegistrationFailed/WeakPassword 快捷响应、错误响应 Content-Type/Retry-After 头、withUnifiedErrorHandling 保留 UnifiedAppError 类型与状态码/非 Error 抛错/429 推断/透传 request、parseUnifiedResponse 三条回归（含 clone 不消费原 body）。
- 真实 bug 修复：`src/lib/errors/unified-response.ts` `parseUnifiedResponse` 未 await `response.clone().json()` 的 Promise（`json()` 返回 Promise 却直接判形状），恒走解析失败兜底 → 改为 async 并 await。既有测试断言未改动、未放宽。`git diff` 该文件 3 insertions/3 deletions。WebhookPlugin 实现零改动（反向验证时临时改坏后已从备份完整恢复，git 状态干净）。
- 最终域内实跑：`npx vitest run src/lib/webhook src/lib/errors --reporter=json --outputFile=/tmp/t655-final.json` → suites=24, total=102, passed=102, failed=0。
  - 分布：`src/lib/errors.test.ts` 17（域外被路径前缀匹配带入，基线已有）+ `errors/__tests__/unified-error.test.ts` 31（既有，基线 1 红已随 bug 修复转绿）+ `errors/__tests__/unified-supplement.test.ts` 26（新增）+ `webhook/__tests__/webhook-plugin.test.ts` 28（新增）。
  - 对比基线 48 total / 47 pass / 1 fail → 102 total / 102 pass / 0 fail。新增 54 条 ≥ 要求 28 条。
- 反向验证（改坏实现→仅跑 2 个新文件 54 条，实跑 /tmp/t655-rev.json：50 pass / 4 fail）：
  - 把 `await clonedResponse.json()` 改回不 await → 新增 3 条 parseUnifiedResponse 回归全红。
  - 把 WebhookPlugin 签名 `createHmac('sha256', ...)` 改为 md5 → HMAC 签名头用例红。
  - 恢复后全域 102/102 全绿（见上）。

## 遗留项 / 技术债
- `parseUnifiedResponse` 现为 async（返回 Promise）：其既有调用方若按同步返回值使用需同步改为 await——全仓调用面未在本任务域内核查，建议主管另派核查/收敛调用方（域内既有 31 条测试均为 await 形式，本就按 async 契约编写）。
- 错误信封（UnifiedErrorResponse.error）不含 statusCode 字段，而 UnifiedErrorInfo.statusCode 为必填——parseUnifiedResponse 解析错误信封时 statusCode 为 undefined；类型契约与信封形状不一致，待统一（本任务仅按实现如实断言，未改契约）。
- WebhookPlugin 本体位于独占域外（`src/lib/plugins/...`），本任务仅经 `src/lib/webhook/index.ts` 再导出面测试，未改其实现。`listDeliveries` 的 event 过滤参数在实现中未被使用（仅 endpointId/status/limit 生效），本任务未对未生效分支断言，建议后续单独修复并补测。
- `init` 的 setInterval 未保存句柄、stop 无法清除，属实现技术债（本任务用 fake timers 驱动，未做真实等待验证）。
