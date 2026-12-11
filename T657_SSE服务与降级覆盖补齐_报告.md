# T657 — SSE / Services / Fallback 覆盖补齐报告

- 任务书：DEV_TASKS_20261209_1604_R105.md T657
- 独占：`src/lib/sse/**`、`src/lib/services/**`、`src/lib/fallback/**`
- 门禁口径：根树 `vitest.config.ts`
- 已有测试只读，未修改既有测试断言；新增用例均为新文件。
- 结论：域内实跑 **310 total / 310 pass / 0 fail**；新增 **60** 条用例（≥28）。

## 基线与最终（域内实跑）

命令：`npx vitest run src/lib/sse src/lib/services src/lib/fallback --reporter=json --outputFile=/tmp/t657-*.json`

| 阶段 | total | pass | fail |
|---|---:|---:|---:|
| 基线 `/tmp/t657-base.json` | 250 | 238 | 12 |
| 最终 `/tmp/t657-final3.json` | 310 | 310 | 0 |

基线 12 红全在 fallback 熔断器（`circuit-breaker.test.ts` 5 条、`fallback-prefetch-regression.test.ts` 7 条），根因见下。

## 新增文件清单（文件:行范围为文件总行数）

| 文件 | 行数 | 用例数 | 覆盖点 |
|---|---:|---:|---|
| `src/lib/sse/__tests__/sse-stream-extra.test.ts` | 179 | 16 | `formatSSEEvent/parseSSEMessage/isValidSSEConnection/getClientIP` 边界；`SSEStreamManager` sendToClient 不存在/抛错剔除、broadcast 坏客户端剔除、sendKeepAlive 单播/广播、removeClient close 抛错、cleanup 5 分钟 stale、clearEventHistory/getAllClients |
| `src/lib/sse/__tests__/sse-hooks.test.tsx` | 154 | 8 | `useSSE` connecting→connected、JSON/非 JSON onmessage、onerror、enabled=false 不建连、disconnect 关闭 ES；`useHealthSSE` 固定端点与 health 回填（FakeEventSource 仅 mock 浏览器边界） |
| `src/lib/services/__tests__/notification-service-core.test.ts` | 156 | 10 | `NotificationService` 无 IO 路径：notify 默认值、type/priority/user/team/task/since 过滤、未读计数、markAsRead/markAllAsRead、删除不存在不抛错、history 逆序+limit、cleanupExpired、createdAt 倒序、显式 read=true、getIO=null |
| `src/lib/services/__tests__/email-service.test.ts` | 156 | 9 | `EmailService`：未初始化/无 apiKey 禁用、收件人/subject/正文校验、收件人姓名格式化、cc/bcc/tags 非空才写、Resend 非 2xx 透传、fetch 抛错捕获、sendNotificationEmail 模板（仅 mock fetch/logger） |
| `src/lib/fallback/__tests__/t657-circuit-degradation-extra.test.ts` | 271 | 17 | 熔断修复回归（手动 open 窗口、50% 阈值边界、HALF_OPEN 失败刷新窗口、stats 副本、withCircuitBreaker、Registry.resetAll、错误类型字段）+ FeatureFlags/DegradationManager 边界 + NetworkCondition 2g/节流 |
| **合计** | 916 | **60** | |

注：`git status` 中 `src/lib/sse/hooks.ts`、`src/lib/services/notification*.ts`、`notification-service.test.ts` 等既有修改非本任务产生（开工前工作树已有），本任务未触碰。

## 生产修复（真实 bug，独占路径内）

文件：`src/lib/fallback/circuit-breaker.ts`（+6/-2 行）

1. **`open()` 未记录恢复窗口起点**（约 L165）：手动 `open()` 只设状态不设 `lastFailureTime`；`lastFailureTime` 为空时 `Date.now() - 0 >= recoveryTimeout` 恒成立，`getState()` 立刻把 OPEN 推到 HALF_OPEN → 手动熔断形同虚设，`execute()` 不拒绝。这解释基线 12 红中的 10 条。
   修复：`open()` 内先 `this.stats.lastFailureTime = Date.now()`。
2. **失败率阈值边界 `>=` 改 `>`**（约 L240-243）：`failurePercentage >= threshold` 使 1 成功 + 1 失败（50%）即开路，与既有回归预期（`total=2/failures=1` 应保持 CLOSED、连续 2 次失败 100% 应 OPEN）冲突。改为严格大于，恰等不熔断、高于熔断。

## 设计依据

- 按任务书「先改后读、单模块闭环」逐个读取实现后写测试；只 mock 外部边界（`fetch`、logger sink、ReadableStream controller、FakeEventSource、fake timers 推进 `Date.now`），被测逻辑全部真实引用，未 mock 被测对象本身。
- 时间相关全部用 `vi.useFakeTimers/setSystemTime/advanceTimersByTime`，无真实 sleep。
- 首轮实跑 310 条 8 红，逐项修正：(1) 百分比编辑首次未落盘（`git diff` 核对发现）后补改；(2) `navigator.connection` 在 jsdom 为只读 getter，改用 `Object.defineProperty` 设定/恢复；(3) email text 断言与模板实际输出对齐（`Action: View Details\nURL`）；(4) hooks 用例在触发事件前先 flush effect 内的 `queueMicrotask(setState connecting)`，避免其在 onerror/disconnect 后落地覆盖状态。

## 反向验证

将两处生产修复回退（备份至 `/tmp/t657-circuit-breaker.bak`，脚本还原 `open()` 不写时间戳 + `>=` 阈值），单跑新增文件 `t657-circuit-degradation-extra.test.ts`：

- 结果：**17 total / 12 pass / 5 fail**（`/tmp/t657-reverse.json`）
- 变红用例：
  1. 手动 open() 后立刻 getState 仍为 OPEN
  2. 手动 open() 后 execute 立即拒绝且不调用目标函数
  3. 手动 open() 只在 recoveryTimeout 之后转 HALF_OPEN
  4. 失败率恰等于阈值（50%）不熔断；高于阈值熔断
  5. Registry.resetAll 把已 open 的 breaker 复位为 CLOSED

恢复备份后单跑同文件：**17 total / 17 pass / 0 fail**（`/tmp/t657-restored.json`）；再域内全量复跑即最终表 310/310/0（`/tmp/t657-final3.json`）。

## 遗留项 / 技术债

- `NotificationService.initialize()`（Socket.IO 真实建连、subscribe/mark_read 等 socket 事件处理）未覆盖：需真实 http server + socket.io-client 集成环境，超出本轮单元范围；
- `EnhancedNotificationService`、`NotificationStorage` 已有较多既有用例，本轮未重复扩写；
- `SSEStreamManager.getGlobalStreamManager()` 的 60s `setInterval` 清理在测试中未做定时触发验证（实现每次调用新建 interval，reset 后旧 interval 仍存活——潜在泄漏，建议后续修复，本轮不改以免扩大范围）；
- 工作树存在非本任务的既有未提交修改（见新增文件清单注），需由其所属任务收口，本任务未处理。
