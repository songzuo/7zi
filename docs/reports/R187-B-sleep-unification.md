# R187-B — 第一批 sleep 实现统一转发到 `@/lib/utils/async`

- **日期**：2026-12-12
- **分支**：`main`（工作副本 `/root/.openclaw/workspace`）
- **上游依据**：`docs/audit-2026-12-12-code-optimization.md` §扫描发现但未改动的项 第 1 条
  （"重复的 `sleep/delay` 私有方法遍布业务代码（约 20+ 处 `new Promise(resolve => setTimeout(...))`），
  而 `src/lib/utils/async.ts` 已有公共 `sleep()` 导出"）
- **公共实现**：`src/lib/utils/async.ts:336` `export function sleep(ms: number): Promise<void>`
  （内部即 `new Promise(resolve => setTimeout(resolve, ms))`，**毫秒**、**无抖动**、单次 setTimeout）
- **本轮授权范围**（严格限定，越界即事故）：
  - `src/lib/alerting/**`
  - `src/lib/email/**` → 该目录**不存在**；按任务书 fallback 选取 `src/lib/emailjs.ts`
    与 `src/lib/notification/**` 二者之一。`src/lib/notification/**` 亦不存在，
    实际存在的是 `src/lib/notifications/**`（复数，React hook store，非邮件/通知投递层）。
    **本轮选定替代目录：`src/lib/emailjs.ts`（单文件）**。
  - `src/lib/backup/**`
- **明确排除**：`src/lib/plugins/**`（对外暴露 `sleep(ms)` 契约，见 `src/lib/plugins/types.ts:875`）

---

## 1. 全量扫描清单

扫描命令：

```bash
cd /root/.openclaw/workspace
grep -rnE "setTimeout\(\s*resolve|new Promise[^)]*setTimeout" src/lib \
  --include=*.ts --include=*.tsx | grep -vE "__tests__|/tests/|\.test\.ts|\.spec\.ts|examples/"
```

命中 **43 条清单条目**（不含测试文件、示例文件、注释与代码模板字符串）。
下表为全量清单，「可安全替换」列按任务书条件判定：
① 位于**类私有方法**内；② 该方法**不是**对外接口契约的一部分（不改 public/protected 成员签名）；
③ 不涉及插件 SDK 对外暴露的 sleep 契约。

| # | 文件:行 | 所属目录 | 形态 | 抖动 | 可安全替换 | 可见性约束 / 跳过原因 |
|---|---|---|---|---|---|---|
| 1 | `src/lib/agents/MultiAgentOrchestrator.ts:1123` | agents | `private sleep(ms)` | 无 | ✅ 是 | private，非接口契约 |
| 2 | `src/lib/agents/a2a/jsonrpc-handler.ts:396` | agents/a2a | 内联 `await` | 无 | ⚠️ 需谨慎 | 轮询间隔硬编码 100ms，A2A 协议节拍，**本轮越界** |
| 3 | `src/lib/ai/code/task-parser-integration.ts:258` | ai/code | `execute()` 内联 | 无 | ❌ 否 | `execute()` 是**public** 契约方法；且延时值来自 `convertToMs()` 单位换算，语义耦合 |
| 4 | `src/lib/ai/fallback.ts:318` | ai | `private delay(ms)` | 无 | ✅ 是 | private，非接口契约 |
| 5 | `src/lib/ai/providers/BaseProvider.ts:175` | ai/providers | `protected delay(ms)` | 无 | ❌ 否 | **protected** —— 子类可见、属继承契约，签名不可改（本轮不动） |
| 6 | `src/lib/ai/smart-service.ts:316` | ai | `private delay(ms)` | 无 | ✅ 是 | private，非接口契约 |
| 7 | **`src/lib/alerting/EmailAlertService.ts:369`** | **alerting** | **`private sleep(ms)`** | **无** | **✅ 是 → 本轮迁移** | private，非接口契约 |
| 8 | **`src/lib/alerting/SlackAlertService.ts:480`** | **alerting** | **`private sleep(ms)`** | **无** | **✅ 是 → 本轮迁移** | private，非接口契约 |
| 9 | `src/lib/api/retry-decorator.ts:217` | api | 内联 `await` | 无 | ❌ 否 | 装饰器函数体内，`delay` 由 `calculateDelay()` 决定，含 backoff 语义 |
| 10 | `src/lib/cache/distributed/DistributedCacheManager.ts:405` | cache/distributed | `sync()` 内联 | 无 | ❌ 否 | `sync()` 是 **public** 契约方法 |
| 11 | `src/lib/db/connection-pool.ts:585` | db | `waitForConnection()` 内联 | 无 | ❌ 否 | private，但轮询 100ms 是连接池探活节拍；替换收益低、语义风险高于收益 |
| 12 | `src/lib/export/queue/export-queue.ts:447` | export/queue | 内联（模拟导出） | 无 | ❌ 否 | 私有方法内的**模拟进度**延时，非真实等待，替换无收益 |
| 13 | `src/lib/health-monitor/HealthChecker.ts:684` | health-monitor | `private delay(ms)` | **上游带抖动** | ❌ 否 | `delay()` 本身无抖动，但**调用点** `calculateBackoff()` 返回 `delay + delay*jitterFactor*Math.random()`，抖动在**入参**里 → 迁到公共 sleep 需在报告显式说明差异，本轮保留 |
| 14 | `src/lib/inp-optimization.ts:100` | 根 | 顶层函数内联 | 无 | ❌ 否 | 浏览器主线程让路（`delay` 可为 0），属 UI 调度而非业务 sleep |
| 15 | `src/lib/log-aggregator/collector/LogCollector.ts:395` | log-aggregator | 内联 | 无 | ❌ 否 | 采集轮询节拍（1000ms），与日志缓冲刷盘节奏耦合 |
| 16 | `src/lib/log-aggregator/collector/LogCollector.ts:519` | log-aggregator | 内联 | 无 | ❌ 否 | 同上 |
| 17 | `src/lib/log-aggregator/collector/LogCollector.ts:599` | log-aggregator | 内联 | 无 | ❌ 否 | 同上 |
| 18 | `src/lib/log-aggregator/utils/helpers.ts:356` | log-aggregator | `retry()` 内联 | 无 | ❌ 否 | 导出的 **public** `retry()`，且延时为 `delay * (i + 1)` 线性退避，非固定值 |
| 19 | `src/lib/message-queue/consumers/consumer.ts:328` | message-queue | `protected sleep(ms)` | 无 | ❌ 否 | **protected** 继承契约（`consumer-group.ts` 依赖），签名不可改 |
| 20 | `src/lib/message-queue/storage/file-storage.ts:321` | message-queue | 内联 | 无 | ❌ 否 | `flushWriteQueue()` 内 10ms 轮询，是写队列排空条件，非固定延时 |
| 21 | `src/lib/monitoring/web-vitals.ts:172` | monitoring | `setTimeout(resolve, 0)` 内联 | 无 | ❌ 否 | **0ms 主线程让路**（配合 requestIdleCallback），语义 ≠ 业务 sleep |
| 22 | `src/lib/multi-agent/message-bus.ts:571` | multi-agent | `retryMessage()` 内联 | 无 | ❌ 否 | private，但延时取自 `this.retryDelay` 实例配置，字段级语义 |
| 23 | `src/lib/multi-agent/task-decomposer.ts:97` | multi-agent | **可注入** `sleep` | **调用侧带抖动** | ❌ 否 | `sleep` 是**构造参数注入点**（测试用 `vi.fn()` mock），是显式 DI 契约，不可替换；抖动在 `delay = backoff + jitter` 入参里 |
| 24 | `src/lib/offline/sync-manager.ts:94` | offline | 内联 | **随机 100~300ms** | ❌ 否 | 延时值本身随机 `100 + Math.random()*200`，含随机语义 |
| 25 | `src/lib/performance-monitor.ts:77` | 根 | 内联 | 无 | ❌ 否 | 顶层 await，浏览器端采集等待 100ms |
| 26 | `src/lib/performance/alerting/channels/slack-enhanced.ts:229` | performance/alerting | `private sleep(ms)` | 无 | ✅ 是 | private，非接口契约（**但不在本轮授权目录**） |
| 27 | `src/lib/plugins/PluginSDK.ts:472` | **plugins** | `async sleep(ms)` **public** | 无 | ❌ 否 | **插件 SDK 对外契约**（`types.ts:875` 声明 `sleep(ms: number): Promise<void>`），本轮禁入 |
| 28 | `src/lib/plugins/builtin/plugins/WebhookPlugin.ts:213` | **plugins** | 内联 | 无 | ❌ 否 | 插件目录，本轮禁入 |
| 29 | `src/lib/prefetch/hooks/use-predictive-prefetch.ts:113` | prefetch | 内联 | 无 | ⚠️ 需谨慎 | React hook 内异步延时，**并发/卸载竞态**敏感（无 AbortSignal），替换不改变语义但收益为零 |
| 30 | `src/lib/prefetch/resource-prefetcher.ts:456` | prefetch | `private delay(ms)` | 无 | ✅ 是 | private，非接口契约（**不在本轮授权目录**） |
| 31 | `src/lib/react-compiler/dashboard/CompilerDashboard.tsx:107` | react-compiler | 内联（模拟） | 无 | ❌ 否 | UI 演示用假扫描延迟 |
| 32 | `src/lib/workflow/VisualWorkflowOrchestrator.ts:273` | workflow | `private delay(ms)` | 无 | ✅ 是 | private，非接口契约（**不在本轮授权目录**） |
| 33 | `src/lib/workflow/engine.ts:452` | workflow | **deadline 补偿循环** | 无 | ❌ 否 | **语义不同**：循环补偿保证 `elapsed >= ms`（单次 setTimeout 可能提前数毫秒），公共 sleep 无此保证 |
| 34 | `src/lib/workflow/executors/agent-executor.ts:157` | workflow | `private simulateDelay(ms)` | 无 | ✅ 是 | private，非接口契约（**不在本轮授权目录**） |
| 35 | `src/lib/workflow/executors/human-input-executor.ts:310` | workflow | 内联 | 无 | ❌ 否 | 轮询等待人工输入（100ms），与超时窗口 `maxWait` 耦合 |
| 36 | `src/lib/workflow/executors/loop-executor.ts:572` | workflow | 内联（模拟） | 无 | ❌ 否 | 模拟迭代耗时，非真实等待 |
| 37 | `src/lib/workflow/executors/wait-executor.ts:110` | workflow | **deadline 补偿循环** | 无 | ❌ 否 | 同 #33，循环补偿语义 |
| 38 | `src/lib/workflow/executors/wait-executor.ts:123` | workflow | 内联 | 无 | ❌ 否 | 模拟事件等待（1000ms） |
| 39 | `src/lib/utils/async.ts:337` | utils | **公共实现本体** | 无 | — | 唯一真源，本轮不改 |
| 40 | `src/lib/debug/FixSuggester.ts:278` | debug | 代码模板字符串 | 无 | — | **字符串字面量**（`codeTemplate` 内的示例代码），非真实执行路径，不迁 |
| 41 | `src/lib/api/timeout-wrapper.ts:51` | api | 注释示例 | 无 | — | **注释**，不迁 |
| 42 | `src/lib/workflow/examples.ts:601` | workflow | 示例 | 无 | — | 示例文件，不迁 |
| 43 | `src/lib/performance-optimization.ts:175` | 根 | `setTimeout(() => resolve(), 0)` | 无 | ❌ 否 | 主线程让路（配合 requestIdleCallback / setImmediate 多路 fallback） |

> 补充：`src/lib/websocket/useCollaboration.ts:382` 存在 **±20% 抖动**（`delay * 0.2 * (Math.random()*2-1)`，
> 下限 500ms），但它走的是 `setTimeout(callback, finalDelay)` 形式而非 Promise 包装，
> 不在 `setTimeout(resolve` 命中集内；列此仅为说明本轮**确无抖动语义命中点**。

### 本轮授权目录的独立扫描结论

```bash
grep -rnE "setTimeout|new Promise|sleep|delay" src/lib/alerting src/lib/backup \
  src/lib/notifications src/lib/emailjs.ts --include=*.ts
```

| 授权目标 | 文件数 | sleep/delay 命中 | 说明 |
|---|---|---|---|
| `src/lib/alerting/**` | 6（+4 测试） | **2** | `EmailAlertService.ts:369`、`SlackAlertService.ts:480` |
| `src/lib/backup/**` | 10（+9 测试） | **0** | 全目录**无任何** `setTimeout`/`sleep`/`delay`；`compression.ts` 的 6 处 `new Promise((resolve, reject) => …)` 均为流管道事件包装，**非延时语义**，不适用 |
| `src/lib/emailjs.ts`（email 替代） | 1 | **0** | 纯配置常量 + i18n 模板参数，无异步逻辑 |
| `src/lib/notifications/**`（notification 替代，本轮未选） | 4 | **0** | React hook store，无延时逻辑 |

**结论：本轮授权目录内共 2 个命中点，均在 `src/lib/alerting/**`，且均满足全部安全条件。**

---

## 2. 本轮迁移清单

| 文件 | 删除的私有方法 | 改动的调用点 | 新增 import |
|---|---|---|---|
| `src/lib/alerting/EmailAlertService.ts` | `private sleep(ms): Promise<void>`（原 366-370 行） | `sendAlertEmail()` 重试循环 `await this.sleep(delay)` → `await sleep(delay)` | `import { sleep } from '@/lib/utils/async'` |
| `src/lib/alerting/SlackAlertService.ts` | `private sleep(ms): Promise<void>`（原 477-481 行） | `sendAlert()` 重试循环 `await this.sleep(delay)` → `await sleep(delay)` | `import { sleep } from '@/lib/utils/async'` |

改动总量：**2 文件 / 2 处调用点 / 删除 2 个私有方法（12 行）**。

### import 风格依据

仓库内既有先例（grep 确认）：

- `src/lib/__tests__/t412-boundary.test.ts:11` — `import { throttle, debounce, memoize, sleep } from '@/lib/utils/async'`
- `src/lib/utils/index.ts:18` — `export { debounce, throttle, memoize, sleep, retry } from './async'`
- `src/lib/monitoring/websocket-monitor.ts:34` — `import { debounce, throttle } from '../utils/async'`

`tsconfig.json:25` 定义 `"@/*": ["./src/*"]`，`vitest.config.mts` 亦有同名 alias。
**结论：`@/lib/utils/async` 别名形式可用**，与 `src/lib/alerting/**` 内既有 `@/config/email`、
`@/lib/performance/alerting/alerter` 的写法一致。

### 循环依赖检查

`src/lib/utils/async.ts` 仅有两个 import：`./cache`（→ `@/lib/cache/lru-cache`）与 `./retry`。
两者均**无 import**，是叶子模块，不存在回指 `src/lib/alerting/**` 的路径 → **无循环依赖风险**。

---

## 3. 语义对照（旧实现 vs 新实现）

### 3.1 `src/lib/alerting/EmailAlertService.ts`

**旧实现**

```ts
/**
 * Sleep utility for retry delays
 */
private sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
```

**新实现**

```ts
// src/lib/utils/async.ts:336
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
```

**调用点**

```ts
// 旧
await this.sleep(delay)
// 新
await sleep(delay)
```

**语义对照表**

| 维度 | 旧实现 | 新实现 | 是否等价 |
|---|---|---|---|
| 入参类型/含义 | `ms: number`，毫秒 | `ms: number`，毫秒 | ✅ 完全一致 |
| 单位 | 毫秒（`setTimeout` 原生） | 毫秒（`setTimeout` 原生） | ✅ 一致，无秒/毫秒换算 |
| 抖动（jitter） | **无** | **无** | ✅ 一致 |
| 底层机制 | `new Promise` + 单次 `setTimeout` | `new Promise` + 单次 `setTimeout` | ✅ 逐字符等价 |
| 提前触发 | 可能提前 <1ms | 可能提前 <1ms | ✅ 同样行为 |
| 取消/中断 | 无（不可取消） | 无（不可取消） | ✅ 一致 |
| 返回值 | `Promise<void>` | `Promise<void>` | ✅ 一致 |
| `this` 绑定 | 依赖实例（`this.sleep`） | 模块级函数，无 `this` 依赖 | ✅ 无副作用差异（方法体内不引用 `this`） |
| 延时值计算 | `baseDelay * Math.pow(backoff, attempts - 1)`，调用点**未改动** | 同左 | ✅ 退避曲线完全未变 |

> `baseDelay = this.config.retry?.delayMs ?? 1000`，`backoff = this.config.retry?.backoffMultiplier ?? 2`，
> `maxAttempts = this.config.retry?.maxAttempts ?? 3` —— 三个参数均在**调用点**计算，**未被触碰**。
> 退避序列 1000ms / 2000ms（默认配置）保持不变。

### 3.2 `src/lib/alerting/SlackAlertService.ts`

与 Email 完全同构：`private sleep(ms)` → 公共 `sleep(ms)`，调用点 `await this.sleep(delay)` → `await sleep(delay)`，
`delay = baseDelay * Math.pow(backoff, attempts - 1)` 未改动。**语义对照表同上，逐项等价。**

### 3.3 抖动差异声明

**本轮迁移的 2 处，旧实现与公共 `sleep` 均不带抖动，语义零差异。**

对比那些**带抖动因而被跳过**的实现，供后续批次参照：

| 实现 | 抖动位置 | 抖动公式 | 若迁到公共 sleep 的差异 |
|---|---|---|---|
| `health-monitor/HealthChecker.ts` | **入参**（`calculateBackoff()`） | `delay + delay * jitterFactor * Math.random()`（`jitterFactor` 默认 0.1） | 公共 sleep 无抖动 → 抖动仍由入参携带，**等价**；但需在报告中显式声明 |
| `multi-agent/task-decomposer.ts` | **入参** | `backoff + Math.random() * retryJitterMs` | 抖动在入参 → 等价；且 `sleep` 是 DI 注入点，**不可替换** |
| `websocket/useCollaboration.ts` | **延时值** | `delay + delay*0.2*(Math.random()*2-1)`，下限 500ms | 抖动在值里 → 换用公共 sleep 等价 |
| `offline/sync-manager.ts` | **延时值** | `100 + Math.random()*200` | 抖动在值里 → 换用公共 sleep 等价 |

结论：**本仓所有抖动都发生在"延时值计算"侧，而非"等待实现"侧**，
即公共 `sleep(ms)`（无抖动）在语义上可无损承载这些调用点 —— 这是后续批次可放心推进的关键前提。

---

## 4. 被跳过的条目及原因

### 4.1 本轮授权目录内被跳过（0 处）

`src/lib/alerting/**` 的 2 个命中点**全部迁移**，无跳过。
`src/lib/backup/**`、`src/lib/emailjs.ts`、`src/lib/notifications/**` 命中数为 0，无需跳过。

### 4.2 授权目录外被跳过（含原因分类）

| 原因分类 | 条目 | 数量 |
|---|---|---|
| **插件 SDK 对外契约**（任务书明令禁入） | #27 `plugins/PluginSDK.ts:472`（public `sleep`，声明于 `plugins/types.ts:875`）、#28 `plugins/builtin/plugins/WebhookPlugin.ts:213` | 2 |
| **protected 成员，签名属继承契约** | #5 `ai/providers/BaseProvider.ts:175`、#19 `message-queue/consumers/consumer.ts:328` | 2 |
| **public 方法 / 导出的公共函数，签名属接口契约** | #3 `ai/code/task-parser-integration.ts:258`（`execute()`）、#10 `cache/distributed/DistributedCacheManager.ts:405`（`sync()`）、#18 `log-aggregator/utils/helpers.ts:356`（导出的 `retry()`） | 3 |
| **语义等价物不同，替换会改行为** | #33 `workflow/engine.ts:452`、#37 `workflow/executors/wait-executor.ts:110`（**deadline 补偿循环**，保证 `elapsed >= ms`） | 2 |
| **延时值本身含随机/动态语义，需谨慎** | #13 `HealthChecker.ts`（调用点带 jitter）、#22 `multi-agent/message-bus.ts`（`this.retryDelay`）、#23 `multi-agent/task-decomposer.ts`（**DI 注入点**，测试 mock 契约）、#24 `offline/sync-manager.ts`（`100 + rand*200`） | 4 |
| **轮询/心跳节拍，替换收益低风险高** | #2 `agents/a2a/jsonrpc-handler.ts`、#9 `api/retry-decorator.ts`、#11 `db/connection-pool.ts`、#15-17 `log-aggregator/collector/LogCollector.ts`、#20 `message-queue/storage/file-storage.ts`、#35 `workflow/executors/human-input-executor.ts` | 8 |
| **主线程让路（0ms / 调度语义）** | #14 `inp-optimization.ts`、#21 `monitoring/web-vitals.ts`、#43 `performance-optimization.ts` | 3 |
| **模拟/演示用假延时** | #12 `export/queue/export-queue.ts`、#31 `react-compiler/dashboard/CompilerDashboard.tsx`、#36 `workflow/executors/loop-executor.ts`、#38 `workflow/executors/wait-executor.ts:123` | 4 |
| **浏览器端 await，替换无收益** | #25 `performance-monitor.ts`、#29 `prefetch/hooks/use-predictive-prefetch.ts` | 2 |
| **private 且语义等价，仅因不在本轮授权目录**（留待后续批次） | #1 `agents/MultiAgentOrchestrator.ts`、#4 `ai/fallback.ts`、#6 `ai/smart-service.ts`、#26 `performance/alerting/channels/slack-enhanced.ts`、#30 `prefetch/resource-prefetcher.ts`、#32 `workflow/VisualWorkflowOrchestrator.ts`、#34 `workflow/executors/agent-executor.ts` | 7 |
| **非代码路径（不适用）** | #39 `utils/async.ts`（公共实现本体）、#40 `debug/FixSuggester.ts`（模板字符串）、#41 `api/timeout-wrapper.ts`（注释）、#42 `workflow/examples.ts`（示例文件） | 4 |

**统计口径（合计 43 条清单条目）**：

- 本轮**迁移**：**2** 处（#7、#8，均在 `src/lib/alerting/**`）
- **跳过**：**37** 处（上表前 10 类求和 = 2+2+3+2+4+8+3+4+2+7），**授权目录内跳过 0 处**
- **不适用**（非代码路径 / 公共实现本体）：**4** 处

其中"private 且语义等价、仅因不在授权目录而留待后续批次"的共 **7 处**（见上表末类）。

---

## 5. 验证

### 5.1 类型检查

```bash
cd /root/.openclaw/workspace && npx tsc --noEmit
```

**输出**：无任何输出，退出码 **0**。

### 5.2 单元测试 — 被改文件所在目录

测试文件真实存在（`ls src/lib/alerting/__tests__/` 确认 5 个）：
`EmailAlertService.test.ts`、`SlackAlertService.test.ts`、
`alerting-channels.coverage.test.ts`、`alerting-routing-retry.coverage.test.ts`、`alert-template.coverage.test.ts`

```bash
cd /root/.openclaw/workspace && npx vitest run src/lib/alerting/__tests__
```

**输出**：

```
 Test Files  5 passed (5)
      Tests  170 passed (170)
   Start at  15:17:41
   Duration  22.52s (transform 5.54s, setup 14.84s, import 3.05s, tests 1.41s, environment 31.62s)
```

重试路径日志可见延时值未变（`retrying in 10ms` / `retrying in 20ms`），证明退避计算与等待时长保持原样。

### 5.3 公共 sleep 所在模块回归

```bash
cd /root/.openclaw/workspace && npx vitest run src/lib/utils/__tests__
```

**输出**：

```
 Test Files  20 passed (20)
      Tests  464 passed (464)
   Duration  42.83s
```

### 5.4 ESLint（被改 2 文件）

```bash
cd /root/.openclaw/workspace && npx eslint src/lib/alerting/EmailAlertService.ts src/lib/alerting/SlackAlertService.ts
```

**输出**：无告警，退出码 0。

### 5.5 残留引用检查

```bash
grep -rn "this.sleep" src/lib/alerting          # → 无输出（私有方法已彻底移除）
grep -rn "\.sleep(" src app --include=*.ts | grep -iE "emailAlert|slackAlert"   # → 无输出（无外部调用者）
```

两个类的 `private sleep` 本就不可外部访问（TS 私有 + 无运行时外部调用），
删除后 `git grep` 全仓无任何残留引用。

---

## 6. 后续批次建议

按目录分批，建议优先级如下（每批仍需逐文件跑同目录单测 + `tsc --noEmit`）：

### 批次 2（推荐先做：同为 private、语义完全等价、同属告警/通知域）

| 文件:行 | 方法 | 备注 |
|---|---|---|
| `src/lib/performance/alerting/channels/slack-enhanced.ts:229` | `private sleep` | 与本轮同构，迁移风险极低 |
| `src/lib/prefetch/resource-prefetcher.ts:456` | `private delay` | 同上 |
| `src/lib/workflow/VisualWorkflowOrchestrator.ts:273` | `private delay` | 同上 |
| `src/lib/workflow/executors/agent-executor.ts:157` | `private simulateDelay` | 同上（注意方法名非 sleep/delay） |
| `src/lib/agents/MultiAgentOrchestrator.ts:1123` | `private sleep` | 同上 |
| `src/lib/ai/fallback.ts:318` | `private delay` | 同上 |
| `src/lib/ai/smart-service.ts:316` | `private delay` | 同上 |

这 7 处与本轮 2 处形态完全一致（private + 单次 setTimeout + 无抖动 + 毫秒），
是下一批最安全的靶子。

### 批次 3（需先做"是否属接口契约"的判定调研）

- `src/lib/ai/providers/BaseProvider.ts:175`（`protected delay`）——需确认是否所有子类都继承使用；
- `src/lib/message-queue/consumers/consumer.ts:328`（`protected sleep`）——同上。
  若确认无外部子类依赖，可**保留方法签名**、仅把方法体改为 `return sleep(ms)` 转发（不删签名），风险可控。

### 批次 4（内联 `await new Promise(...)` 替换为公共 sleep）

优先挑"延时值确定且无动态语义"的：
`api/retry-decorator.ts`、`cache/distributed/DistributedCacheManager.ts`、
`log-aggregator/collector/LogCollector.ts`×3、`db/connection-pool.ts`、
`message-queue/storage/file-storage.ts`、`workflow/executors/human-input-executor.ts`、
`workflow/executors/loop-executor.ts`、`agents/a2a/jsonrpc-handler.ts`。

### 永久不迁清单（建议写入代码规范）

- `src/lib/plugins/**` 全部 —— 插件 SDK 对外 `sleep` 契约；
- `workflow/engine.ts:452`、`workflow/executors/wait-executor.ts:110` —— deadline 补偿循环，语义更强；
- `monitoring/web-vitals.ts:172`、`inp-optimization.ts:100`、`performance-optimization.ts:175` —— 0ms 主线程让路；
- `offline/sync-manager.ts:94`、`multi-agent/task-decomposer.ts:97` —— 延时值/注入点自带随机或 DI 契约；
- 测试文件与示例文件 —— 保持原样，避免掩盖测试意图。

### 建议沉淀的仓库规范

在 `src/lib/utils/async.ts` 的 `sleep` JSDoc 中补一行约定：

> 约定：业务代码中的"纯等待"统一使用本模块导出的 `sleep(ms)`（毫秒、无抖动）；
> 需抖动请在**调用点**计算好延时值再传入；需 deadline 精确保证请自行实现补偿循环。

---

## 7. 提交

- **commit message**：`refactor(R187-B): 第一批 sleep 实现统一转发到 utils/async`
- **提交文件**（仅本 worker 自己的改动）：
  - `src/lib/alerting/EmailAlertService.ts`
  - `src/lib/alerting/SlackAlertService.ts`
  - `docs/reports/R187-B-sleep-unification.md`
- **未 push**（按任务书要求）。
- 提交后 `git status` 中其余条目（`README.md`、`docs/INDEX.md` 的修改、
  `docs/reports/README.md` 未跟踪文件）属**其他 worker 的在制品**，保持原样不动。
