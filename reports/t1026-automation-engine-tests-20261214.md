# T1026 — 主仓 `src/lib/automation/automation-engine.impl.ts` 直测补齐报告

日期：2026-12-14
执行人：7zi 开发 worker（subagent）
工作区：`/root/.openclaw/workspace`（7zi / Next.js v1.14.4 / vitest 4.1.12）

---

## 一、新增文件清单与用例数

| 文件 | 类型 | 用例数 |
|---|---|---|
| `src/lib/automation/__tests__/t1026-automation-engine.test.ts` | 新增（vitest 直测） | **103** |
| `reports/t1026-automation-engine-tests-20261214.md` | 新增（本报告） | — |

- 目标用例数 ≥40，实际 **103 例**（目标达成，超额 2.5 倍）。
- **未改动任何生产代码**；未触碰同目录既有 `automation-engine.test.ts`、`T891-is-valid-cron.test.ts`（两文件原样保留，仅在报告中引用其覆盖范围做互补说明）。
- 未使用 `any` / `@ts-ignore` / `@ts-expect-error`（`tsc --noEmit -p tsconfig.test.json` 对本文件零报错）。
- 全部时间相关用例使用 `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()`，**无任何 sleep**。
- 外部依赖：`vi.mock('@/lib/logger')`（避免 Sentry/控制台副作用并观察日志分支）、`vi.stubGlobal('fetch')`（网络边界）。

### 测试结构（describe 分组）

| 分组 | 说明 |
|---|---|
| 引擎初始化 | 无参构造、单例、实例隔离、依赖装配缺失时的明确失败 |
| 规则注册与注销 | 注册/校验失败/重复注册替换/注销/cleanup |
| 规则状态流转 | active↔paused↔disabled↔error、更新 `metadata.updatedAt`、触发器重装与清理 |
| 手动触发与执行结果 | ExecutionResult 骨架、triggerData 透传、统计更新、onError=stop/continue/retry |
| 规则级条件 | 条件真/假、运行期异常吞没、统计不更新 |
| 执行限额 | maxExecutions / executionWindow / cooldown |
| 事件触发 | 监听、filters 匹配/不匹配、并发多规则 |
| 动作错误处理 | execute_workflow / send_notification / custom / call_api / transform_data 的成功与失败路径 |
| 调度与条件评估器 | interval / cron / once、默认 60s 评估间隔、定时器清理与泄漏 |
| 并发与边界 | 并发触发、并发注册同 id、并发注销 |
| RuleValidator 补充 | 触发器/动作/条件/cron/URL 的补充校验与怪癖锁定 |

---

## 二、覆盖点与实测怪癖（附代码位置）

所有行号基于 `src/lib/automation/automation-engine.impl.ts`（1358 行，2026-12-14 工作区快照）。

### 2.1 依赖注入契约（`AutomationEngineDependencies`，L206-L233；`executeWorkflowAction` L1041-L1080；`sendNotificationAction` L1082-L1120；`executeCustomAction` L1170-L1195）

- 未装配 `executeWorkflow` / `sendNotification` / `customHandlers` 时，动作 **明确失败**（错误文案含「未装配」「未注册」），**绝不返回模拟成功**。已覆盖。
- `executeWorkflow` 回执 `success:false` 且无 `error` 时，兜底文案为 `工作流执行失败: <workflowId>`（L1063-L1069）。
- 依赖回执 `data` 会原样进入 `actionResults[i].result`（L1065 `data: result`），已断言。

### 2.2 怪癖：`isValidCron` 传 6 段表达式会 **抛 TypeError** 而不是返回 false（L528-L571）

```
validators = [field(0,59), field(0,23), field(1,31), field(1,12), field(0,7)]  // 只有 5 项
...
for (let i = 0; i < parts.length; i++) {
  if (!validators[i](parts[i])) { return false }   // i===5 → validators[5] 是 undefined → TypeError
}
```

实测：
- `isValidCron('0 0 1 1 1 0')` → **抛** `TypeError: validators[i] is not a function`（前 5 段全合法才会走到 index 5）。
- `isValidCron('0 0 0 1 1 0')` → 返回 `false`（日期段 0 越界，在 index 2 提前 return，走不到 index 5）。
- 连带效应：`RuleValidator.validateTrigger` / `validateRule` / `AutomationEngine.registerRule` 遇 6 段 cron 会 **抛 TypeError**，而不是返回 `INVALID_CRON` 错误或「规则验证失败」。已用 3 条用例分别锁定 `isValidCron` / `validateTrigger` / `registerRule` 三层表现。
- 这是真实缺陷（生产代码的 cron 允许 5~6 段，但校验器只准备了 5 个 validator），按纪律 **不改生产代码**，仅如实记录。

### 2.3 怪癖：规则级条件为假时 **返回 success=true** 但不执行任何动作（L935-L945）

```ts
if (!conditionMet) {
  return { success: true, ..., actionResults: [], duration: Date.now() - startTime }
}
```
调用方无法从 `success` 区分「执行成功」与「条件未命中被跳过」，只能看 `actionResults.length === 0`。已按真实行为断言。

### 2.4 怪癖：条件未命中时 **不更新规则统计**（L935 早于 `updateRuleStats` L1007）

`rule.stats` 保持 `undefined`、`metadata.executionCount` 保持 `undefined`。同理 `checkLimits` 拒绝时（L924）也在 `updateRuleStats` 之前返回，**被限额拒绝的执行不计入 `totalExecutions`**。两条路径均已断言。

### 2.5 怪癖：未传 triggerData 时退化为 `{ type: <triggerType> }`（L951）

```ts
triggerData: triggerData || { type: trigger.type, ...trigger.config }
```
`trigger.config` 是 `TriggerConfig['config']`（形如 `{ manual?: {...} }`），不是 `{ type, config }`，因此实际退化值是 `{"type":"manual"}`（不含 `config` 键）。已按实测值断言。

### 2.6 怪癖：`updateRuleStatus` 的分支不对称（L664-L690）

- `status === 'active' && rule.status !== 'active'` → 重装触发器；
- `status !== 'active' && rule.status === 'active'` → 只清 `scheduleTimers` 与 `conditionEvaluators`，**不清事件监听**（`cleanupEventListeners` 只在 `unregisterRule` 调用）。事件监听残留不会造成误执行，因为 `triggerEvent` 内会再检查 `rule.status !== 'active'`（L740）——已断言「paused 规则不会被事件触发」。
- `active → active` 走 else 分支，**不重建定时器**（避免重复 interval），已断言 timer 数量不变。

### 2.7 怪癖：注册非 active 状态的规则时 **不装配任何触发器**（`setupTrigger` L695-L699）

`setupTrigger` 首行 `if (!rule || rule.status !== 'active') return`。即 `status: 'paused'` 的规则注册后没有任何监听器，必须先 `updateRuleStatus(..., 'active')` 才会生效。已断言。

### 2.8 怪癖：同一规则挂多个 schedule 触发器会 **泄漏定时器**（`setupSchedule` L731-L771 + `cleanupSchedule` L783-L789）

`scheduleTimers` 是 `Map<ruleId, Timeout>`，同一 ruleId 多次写入只保留最后一个；前一个 `setInterval` 无法被 `clearInterval` 回收。实测：注册 2 个 interval 触发器 → `vi.getTimerCount() === 2`；`unregisterRule` 后 → `vi.getTimerCount() === 1`（泄漏 1 个）。已用 `vi.getTimerCount()` 断言。

### 2.9 怪癖：cron 调度固定 **1 小时** 后执行（`calculateNextCronDelay` L774-L778）

```ts
private calculateNextCronDelay(_cron: string, _timezone: string): number {
  return 60 * 60 * 1000   // 简化实现，忽略 cron 与 timezone
}
```
已断言 59 分钟不触发、61 分钟触发一次。

### 2.10 怪癖：`once` 调度时间已过则 **不安排定时器**（L763-L768）

`delay > 0` 才 `setTimeout`；过期时间静默忽略（无日志）。已用 `vi.getTimerCount() === 0` 断言。

### 2.11 怪癖：条件评估器 **默认间隔 60000ms**（`setupConditionEvaluator` L800）

`config.evaluateInterval || 60000`。已断言 59s 不触发、61s 触发一次。

### 2.12 怪癖：非法条件表达式在 **注册期** 就被拒绝，评估器永远见不到（L316-L330 + L604）

`validateTrigger` → `validateCondition` → `vm.compileFunction` 语法校验。`'(('` 这类语法错在 `registerRule` 阶段就抛「规则验证失败」，评估器里的 `try/catch`（L804-L812）只兜运行期异常（如 `ctx.triggerData.a.b` 访问 undefined）。两条路径分别用独立用例锁定。

### 2.13 怪癖：`sanitizeExpression` 用 `\b` 词边界抹除关键字，会 **连 `function` 一起吃掉**（L500-L511）

危险词表含 `'Function'`，正则 `/\bFunction\b/gi` 大小写不敏感 → `function` 也被替换为空串。
实测：`sanitizeExpression('typeof function(){}')` → `'typeof (){}'`（`function` 消失）。已断言。

同时 `evaluateCondition`（L1218-L1236）用 `vm.runInNewContext` 且内层 `try/catch` 兜底返回 false，因此运行期错误不会冒泡；已断言「条件表达式运行期抛错被吞没为 false」。

### 2.14 怪癖：`transform_data` 的 `setDataPath` **只写日志**，不落地（L1197-L1201）

```ts
private setDataPath(path: string, value: unknown): void {
  logger.debug(`设置数据路径: ${path} =`, { value })
}
```
转换结果无处可取；动作返回的 `data` 只有 `{ source, target }` 路径对。已断言返回值结构并断言 `logger.debug` 被调用。

### 2.15 怪癖：`transform_data` 死循环靠 vm `timeout: 1000` 兜底（L1141）

`vm.runInNewContext(wrappedTransform, { sourceData, context }, { timeout: 1000 })` → 超时抛 `Script execution timed out`，被 `executeAction` 的 try/catch 吞成动作失败。实测该用例耗时约 1.0s（真实等待，非 fake timer，因为是同步 vm 阻塞）。

### 2.16 怪癖：`call_api` 的 `body` 用 **真值判断**，假值 body 不发送（L1132）

```ts
body: apiConfig.body ? JSON.stringify(apiConfig.body) : undefined
```
`body: 0` / `''` / `false` → `undefined`。已断言。

### 2.17 怪癖：`call_api` 的 `response.json()` 解析失败会 **吞掉成功状态**（L1124-L1140）

`await response.json()` 在 `try` 块内；非 JSON 响应 → 动作失败，错误为解析器消息（如 `Unexpected token <`），即使 HTTP 200。已断言。

### 2.18 怪癖：`call_api` 失败时 `data` 仍带回响应体（L1130-L1135）

非 2xx 分支返回 `{ success:false, error:'API 调用失败: <status> <statusText>', data }`，`data` 是解析出的 JSON。已断言。

### 2.19 怪癖：`onError` 缺省等价于 `continue`（L985-L1010）

`executeRule` 循环中只有 `onError === 'stop'` 才 `break`，`onError === 'retry'` 才重试；**未定义 `onError` 时也会继续执行后续动作**，但 `allSuccess` 保持 `false`。已断言。

### 2.20 怪癖：`onError: 'retry'` 但 `retryCount` 缺失 → **注册即被拒**（L464-L470）

`validateAction` 要求 `onError === 'retry'` 时 `retryCount >= 1`，所以执行期 `action.retryCount || 3` 的兜底值 **在实践中不可达**（除非运行期直接改规则对象）。已断言「注册即被校验拒绝」。

### 2.21 怪癖：`retry` 的 `actionResults` 长度 **不随重试次数增长**（L996-L1004）

重试结果 **覆盖** `actionResults[actionResults.length - 1]`，所以重试 2 次后仍只有 1 条 actionResult。已断言 `actionResults.length === 1` 且 `attempts === 2`（首次 + 1 次成功重试）与 `attempts === 3`（首次 + 2 次全失败）。

### 2.22 怪癖：并发触发 **没有重入保护**，同一规则可同时执行多次（L889-L1005）

`executeRule` 无运行中标记。实测 3 次并发 `triggerRule` → 3 个不同 `executionId`、并发度 > 1、`stats.totalExecutions === 3`。已断言。

### 2.23 怪癖：`triggerEvent` 的 filters 在 **事件数据非对象** 时直接判不匹配（L772-L785）

```ts
if (!data || typeof data !== 'object') return false
```
`null` / 字符串等一律不触发（即使 filters 是空对象 `{}`，也返回 false）。已断言。

### 2.24 怪癖：`triggerEvent` 不传 `eventData` → `triggerData` 为 `undefined`（L790）

事件触发路径调用 `executeRule(ruleId, {...})` **不传 triggerData**，因此规则级条件里 `ctx.triggerData` 是 `undefined`，引用它会抛错并被吞成 false。已断言。

### 2.25 怪癖：`updateRuleStats` 在成功时清空 `metadata.lastError`，失败时 **不写** `lastError`（L1290-L1310）

`lastError` 只在成功分支被置 `undefined`，失败分支不会记录错误原因 —— 字段实际永远为 `undefined`（除非外部写入）。已断言（成功路径 `lastError` 为 `undefined`）。

---

## 三、实测怪癖汇总（清单速览）

| # | 怪癖 | 位置 | 严重度 |
|---|---|---|---|
| 1 | 6 段 cron 表达式 → 抛 TypeError 而非返回 false / INVALID_CRON | L528-L571 | **高（真实缺陷）** |
| 2 | 条件为假返回 success=true（调用方无法区分跳过 vs 成功） | L935-L945 | 中 |
| 3 | 条件未命中 / 被限额拒绝 → 不计入执行统计 | L924, L935 vs L1007 | 中 |
| 4 | 同一规则多 schedule 触发器 → 定时器泄漏 | L731-L789 | **高（内存/句柄泄漏）** |
| 5 | `sanitizeExpression` 把 `function` 一并抹除 | L500-L511 | 中 |
| 6 | `transform_data` 转换结果不落地，`setDataPath` 仅日志 | L1197-L1201 | 中 |
| 7 | `call_api` 的假值 body 不发送 | L1132 | 低 |
| 8 | `call_api` 200 + 非 JSON → 动作失败 | L1124-L1140 | 低 |
| 9 | `onError` 缺省 = continue，但整体 success=false | L985-L1010 | 低 |
| 10 | `retry` 的 `retryCount || 3` 兜底不可达（注册期已拦） | L464-L470 / L990 | 低 |
| 11 | `retry` 结果覆盖 actionResult，条数不增长 | L996-L1004 | 低 |
| 12 | 并发执行无重入保护 | L889-L1005 | 中 |
| 13 | 事件触发不带 eventData → `ctx.triggerData` 为 undefined | L790 | 中 |
| 14 | filters 在事件数据非对象时恒不匹配 | L772-L785 | 低 |
| 15 | cron 调度固定 1 小时，忽略表达式与时区 | L774-L778 | 中 |
| 16 | `once` 过期时间静默忽略 | L763-L768 | 低 |
| 17 | 条件评估器默认 60s 间隔 | L800 | 低 |
| 18 | 失败时不写 `metadata.lastError` | L1290-L1310 | 低 |
| 19 | 注册非 active 规则不装配触发器 | L695-L699 | 中 |
| 20 | pause 只清 schedule/condition 定时器，不清事件监听 | L664-L690 | 低 |

> 以上均为**实测行为**，未修改生产代码去迎合断言；T1027（代码优化）可优先评估 #1 与 #4。

---

## 四、实跑命令与真实输出

### 4.1 定向测试（交付命令）

```
$ cd /root/.openclaw/workspace
$ NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/automation/__tests__/t1026-automation-engine.test.ts

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/lib/automation/__tests__/t1026-automation-engine.test.ts (103 tests) 1687ms
       ✓ transform_data 死循环触发 vm 超时（1000ms）后动作失败 1032ms

 Test Files  1 passed (1)
      Tests  103 passed (103)
   Start at  06:46:11
   Duration  8.96s (transform 1.20s, setup 1.81s, import 648ms, tests 1.69s, environment 4.29s)
```

**结果：103 / 103 通过，0 失败，0 跳过。**

### 4.2 同目录全量（确认未干扰既有测试，未改动那两个文件）

```
$ NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/lib/automation/__tests__/

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/lib/automation/__tests__/T891-is-valid-cron.test.ts (6 tests) 28ms
 ✓ src/lib/automation/__tests__/automation-engine.test.ts (43 tests) 117ms
 ✓ src/lib/automation/__tests__/t1026-automation-engine.test.ts (103 tests) 1251ms
       ✓ transform_data 死循环触发 vm 超时（1000ms）后动作失败 1004ms

 Test Files  3 passed (3)
      Tests  152 passed (152)
   Start at  06:46:25
   Duration  5.18s (transform 2.29s, setup 3.94s, import 654ms, tests 1.40s, environment 5.76s)
```

### 4.3 类型检查（禁止 any / @ts-ignore 的自证）

```
$ NODE_OPTIONS='--max-old-space-size=6144' npx tsc --noEmit -p tsconfig.test.json 2>&1 | grep -i "t1026"
（无输出 —— 本文件零类型错误）
```

### 4.4 迭代过程中的真实失败记录（首次跑 4 失败 → 定位为断言臆测，已按实测修正）

首轮 `4 failed | 95 passed (99)`，4 条失败均为**我方断言写错**（不是生产代码缺陷）：

1. `未传 triggerData 时退化为触发器描述` —— 断言写成 `{ type:'manual', config:{} }`，实测是 `{ type:'manual' }`（见 2.5），已改为实测值。
2. `transform_data 死循环触发 vm 超时` —— 首次用 `as never` 构造了缺 `source/target` 的 transform 配置，被 `validateAction` 拦下（注册期报「数据源和目标不能为空」），已改为合法配置后实测超时失败。
3. `条件评估器表达式非法时只记 error 日志` —— 实测非法表达式在 **注册期** 就被 `validateCondition` 拒绝，评估器根本不会跑；已拆成两条用例分别锁定「注册期拒绝」与「运行期异常吞没」（见 2.12）。
4. `isValidCron 接受 6 段表达式` —— 断言写「返回 true」，实测 6 段表达式 **抛 TypeError**（见 2.2），已改为 3 条锁定真实表现的用例。

第二轮 `2 failed | 99 passed (101)`：仍是 6 段 cron 的两条断言写错（`0 0 0 1 1 0` 实测返回 `false` 而非抛错，因日期段 0 越界提前 return；`0 0 1 1 1 0` 才抛 TypeError），已按实测拆分为「抛 TypeError」与「前 5 段非法则返回 false」两条。

第三轮起全绿，并补充了 `registerRule` 层的 6 段 cron 抛错用例（103 例）。

### 4.5 工作区状态（未做任何 git 写操作）

```
$ git status --porcelain
 M src/config/__tests__/T934-email.test.ts                    ← 他人在制品，未触碰
 M src/hooks/__tests__/T847-useGitHubData.test.ts              ← 他人在制品，未触碰
 M src/hooks/useGitHubData.coverage2.test.ts                   ← 他人在制品，未触碰
?? docs/automation-engine-guide-20261214.md                   ← 他人在制品（T1028），未触碰
?? memory/2026-12-14-0545-bot6-patrol.md                      ← 他人在制品，未触碰
?? reports/t1028-docs-automation-20261214.md                  ← 他人在制品（T1028），未触碰
?? src/lib/automation/__tests__/t1026-automation-engine.test.ts ← ★ 本任务新增
```

未执行任何 `git add / commit / push / reset / clean / stash`；变更仅留在工作区待主管收口。未运行全量 vitest（仅定向与同目录范围）。
