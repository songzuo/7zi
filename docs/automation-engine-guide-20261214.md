# Automation 引擎使用指南

> 基于真实实现编写（2026-12-14）。实现文件：`src/lib/automation/automation-engine.impl.ts`（1358 行），
> 根门面 `src/lib/automation/automation-engine.ts` 仅做 re-export。
> 本文所有 API、行为、怪癖均以代码为准，并标注源码位置；未实现的推测性能力一律不写。

---

## 1. 概述

`AutomationEngine` 是一个「规则 → 触发器 → 动作」的自动化引擎：

- **规则（AutomationRule）**：一条自动化规则，含触发器、动作、条件、限流与统计。
- **触发器（TriggerType）**：`event` | `schedule` | `condition` | `manual` 四种。
- **动作（ActionType）**：`execute_workflow` | `send_notification` | `call_api` | `transform_data` | `custom` 五种。
- **规则状态（RuleStatus）**：`active` | `paused` | `disabled` | `error`。

引擎在 `src/lib/automation/automation-engine.impl.ts:594` 定义，文件末尾导出全局单例
`automationEngine`（`:1358`）。

### 依赖注入是硬要求

`AutomationEngine` 构造函数接收 `AutomationEngineDependencies`（`:236`），包含三个可选能力：

| 依赖 | 签名要点 | 未装配时的行为 |
|---|---|---|
| `executeWorkflow` | `({workflowId, version?, input, executionContext}) => {executionId, success, outputs?, error?}` | 动作**明确失败**，错误信息为「工作流执行器未装配：AutomationEngine 未注入 executeWorkflow 依赖，无法执行工作流」（`:1063`） |
| `sendNotification` | `({channels, template?, data, priority?, executionContext}) => {success, notificationId?, error?}` | 动作失败，提示未装配（`:1103`） |
| `customHandlers` | `Record<string, ({params?, executionContext}) => unknown>` | 找不到处理器即失败（`:1215`） |

这是 R202 起的设计：**不再返回模拟成功结果**。未装配依赖 ≠ 动作通过。

---

## 2. 最小可运行示例

```ts
import { AutomationEngine, type AutomationRule } from '@/lib/automation/automation-engine'

const engine = new AutomationEngine({
  executeWorkflow: async ({ workflowId, input }) => {
    // 真实接入工作流执行器；返回 success 决定动作成败
    return { executionId: `wf-${Date.now()}`, success: true, outputs: { workflowId, input } }
  },
})

const rule: AutomationRule = {
  id: 'rule-1',
  name: '手动触发执行工作流',
  version: '1.0.0',
  status: 'active',
  triggers: [{ type: 'manual', config: { manual: { allowedUsers: ['u1'] } } }],
  actions: [
    {
      type: 'execute_workflow',
      config: { workflow: { workflowId: 'wf-alpha', input: { src: 'manual' } } },
      onError: 'stop',
    },
  ],
  metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
}

await engine.registerRule(rule)          // 校验失败会 throw
const result = await engine.triggerRule('rule-1', { some: 'payload' })
// result: { success, executionId, timestamp, ruleId, triggerType, actionResults[], error?, duration }

await engine.cleanup()                    // 释放全部定时器与监听器
```

### 事件触发

```ts
const eventRule: AutomationRule = {
  ...rule,
  id: 'rule-event',
  triggers: [
    {
      type: 'event',
      config: {
        event: {
          eventType: 'workflow.completed',
          filters: { status: 'success' },   // 严格相等匹配
        },
      },
    },
  ],
}
await engine.registerRule(eventRule)
await engine.triggerEvent('workflow.completed', { status: 'success' })
```

过滤器语义见 `matchFilters`（`:856`）：对 `filters` 的每个 key 做 **严格相等**（`!==`）比较，
不做嵌套路径、不做包含/正则；且 `eventData` 非对象时一律返回 `false`（即不触发）。

### 调度触发

```ts
{
  type: 'schedule',
  config: {
    schedule: {
      scheduleType: 'interval',        // 'interval' | 'cron' | 'once'
      value: 60_000,                   // interval: 毫秒数；once: ISO 时间字符串；cron: cron 表达式
      timezone: 'UTC',                 // 默认 'UTC'
    },
  },
}
```

---

## 3. 公开 API 一览

全部 public 成员（来自实现类 `:594`–`:1358`）：

| 方法 | 签名 | 说明 |
|---|---|---|
| `registerRule` | `(rule: AutomationRule) => Promise<boolean>` | 先 `RuleValidator.validateRule` 校验；**校验有错直接 throw** `规则验证失败: [...]`（`:609`）。同 id 规则会先 `unregisterRule` 再覆盖（`:617`） |
| `unregisterRule` | `(ruleId: string) => Promise<void>` | 清理 schedule/condition/event 三类资源并从 Map 删除；规则不存在时静默返回（`:635`） |
| `getRule` | `(ruleId: string) => AutomationRule \| undefined` | 返回内部对象**引用**（非副本），外部改动会直接影响引擎状态 |
| `getAllRules` | `() => AutomationRule[]` | 返回内部 Map 的浅拷贝数组，元素仍是引用 |
| `updateRuleStatus` | `(ruleId, status: RuleStatus) => Promise<void>` | 规则不存在时 throw `规则不存在: {id}`（`:662`）。`→ active` 时重建触发器；从 `active` 切走时清理定时器（`:668`–`:680`） |
| `triggerEvent` | `(eventType: EventType, eventData?: unknown) => Promise<void>` | 并发执行所有匹配的 active 规则（`Promise.all`，`:838`） |
| `triggerRule` | `(ruleId, triggerData?) => Promise<ExecutionResult>` | 手动触发。规则不存在 → throw；非 active → throw `规则未激活`；无 manual 触发器 → throw `规则不支持手动触发`（`:876`–`:884`） |
| `cleanup` | `() => Promise<void>` | 注销全部规则，释放所有定时器与监听（`:1344`） |

### 校验器（`RuleValidator`，`:269`）

| 静态方法 | 说明 |
|---|---|
| `validateRule(rule)` | 必填 `name`、至少 1 个触发器、至少 1 个动作；逐个校验触发器/动作；返回 `ValidationError[]`（`{path, message, code}`） |
| `validateTrigger(trigger, path)` | 按 `type` 校验对应 config 分支 |
| `validateAction(action, path)` | 按 `type` 校验 config；`onError: 'retry'` 时 `retryCount` 必须 ≥ 1（`:465`） |
| `validateCondition(expr, path)` | 先 `sanitizeExpression` 再 `vm.compileFunction` 做语法校验（不执行），返回 `ValidationError \| null` |
| `sanitizeExpression(expr)` | 移除危险关键字后的表达式 |
| `isValidCron(cron)` | 5~6 字段解析校验，支持 `*`/数字/`a-b`/`*/N`/`a-b,N` 组合（`:518`） |
| `isValidUrl(url)` | URL 合法性校验 |

---

## 4. 状态机与生命周期

### 规则状态流转

```
        registerRule(status=active)
                 │
                 ▼
          ┌─────────────┐  updateRuleStatus('paused'|'disabled'|'error')
          │   active    │ ──────────────────────────────────┐
          └─────────────┘ ◀───────────────────────────────┘
                 │  updateRuleStatus('active') 重建触发器
                 │
        unregisterRule / cleanup()
                 ▼
             （从 Map 移除，定时器与监听全部清理）
```

要点：
- 只有 `status === 'active'` 的规则才会真正执行（`executeRule` 首段检查 `:901`）。
- `active → 非 active` 会清理 schedule 与 condition 定时器，但**不会**从 `eventListeners` 中移除该规则 id
  （`cleanupEventListeners` 只在 `unregisterRule` 时调用，`:643`）。重新置为 `active` 时会**重复 add** 同一个
  ruleId 到 Set —— Set 天然去重，故不会重复执行，但语义上依赖 Set 特性。
- `status` 字段不参与 `checkLimits`；限流只看 `limits` 与 `stats`/`metadata`。

### 单次执行的内部流程（`executeRule`，`:893`）

```
checkLimits(rule)
  ├─ 超限 → 返回 { success:false, error:'规则执行次数受限', actionResults: [] }
  └─ 通过
evaluateCondition(rule.condition)   // vm.runInNewContext，超时 1000ms
  ├─ 不满足 → 返回 { success:true, actionResults: [] }   ← 注意：条件不满足算“成功”
  └─ 满足
构造 ExecutionContext
按 actions 顺序执行：
  ├─ 成功 → 追加 actionResults
  ├─ 失败 + onError='stop'    → 中断后续动作
  ├─ 失败 + onError='retry'   → 重试 retryCount 次（默认 3），间隔 retryDelay（默认 1000ms）
  │                            成功则把最后一条 actionResults 覆盖为成功
  └─ 失败 + onError='continue' / 未设置 → 继续下一个动作（默认行为）
updateRuleStats(rule, allSuccess, duration)
返回 ExecutionResult
```

### 条件评估语义

`evaluateCondition`（`:1264`）使用 Node `vm.runInNewContext` 沙箱，表达式经
`RuleValidator.sanitizeExpression` 处理，注入上下文 `{ ctx }`，`timeout: 1000`。

- 表达式内通过 `ctx.triggerData` / `ctx.variables` 访问数据。
- 表达式抛错被内部 try/catch 吞掉 → 返回 `false`（不抛给调用方）。
- **规则级 `rule.condition` 不满足时，`ExecutionResult.success` 为 `true`**（`:928`），
  但 `actionResults` 为空数组——调用方需靠 `actionResults.length === 0` 区分“被条件跳过”和“真的跑了但没动作”。
- 触发器级 `condition` 触发器走 `setupConditionEvaluator`（`:800`），默认每 **60000ms** 轮询一次，
  表达式中**没有** `ctx`（调用 `evaluateCondition(expression)` 未传 context），因此条件触发器的表达式
  不能引用触发数据。

---

## 5. 动作类型与外部调用

| 动作 | config | 依赖 | 失败情形 |
|---|---|---|---|
| `execute_workflow` | `workflow: {workflowId, version?, input?, async?}` | `executeWorkflow` | config 缺失；依赖未装配；依赖返回 `success:false`（错误取 `result.error`） |
| `send_notification` | `notification: {channels, template?, data, priority?}` | `sendNotification` | config 缺失；依赖未装配；依赖返回失败 |
| `call_api` | `api: {url, method, headers?, body?, timeout?}` | 无（直接 `fetch`） | config 缺失；网络异常；非 2xx（错误 `API 调用失败: {status} {statusText}`，响应体放入 `data`） |
| `transform_data` | `transform: {source, target, transform}` | 无 | config 缺失；路径解析失败；转换代码异常。**注意**：`transform` 字符串在 vm 内执行，可用 `sourceData`（源路径解析值）与 `context`（执行上下文）两个变量；`target` 写值目前**只打印日志不落值**（`:1256`） |
| `custom` | `custom: {handler, params?}` | `customHandlers[handler]` | config 缺失；handler 未注册（错误含「未注册」） |

`executeAction`（`:1018`）对所有动作统一包裹 try/catch，异常转为 `{success:false, error: message}`，**不会抛出**。
未知 action type 返回 `未知动作类型: X`（`:1041`）。

`call_api` 细节（`:1136`）：
- 自动加 `Content-Type: application/json`，可被 `headers` 覆盖。
- `body` 存在时 `JSON.stringify`。
- `timeout` 存在时使用 `AbortSignal.timeout(timeout)`。
- 响应按 `response.json()` 解析——**非 JSON 响应会抛错并被归为失败**。

---

## 6. 已知怪癖与边界（实测自实现代码）

以下均为当前实现的行为，**不是建议用法**；如需修复应另开任务。

| # | 现象 | 位置 | 影响 |
|---|---|---|---|
| 1 | **cron 表达式不生效**：`calculateNextCronDelay` 直接返回固定 1 小时，忽略传入的 cron 串 | `:779` | `scheduleType:'cron'` 实际等价于「每小时一次」。注释已声明为简化实现 |
| 2 | **cron 校验与执行脱节**：`isValidCron` 支持步长语法，但调度器不解析 | `:518` vs `:779` | 校验通过 ≠ 按 cron 执行 |
| 3 | **规则条件不满足被记为成功** | `:928` | 调用方需检查 `actionResults.length` |
| 4 | **规则级 condition 与触发器级 condition 语义不同**：前者有 `ctx`，后者无 | `:920` / `:800` | 条件触发器表达式无法引用触发数据 |
| 5 | **`onError: 'retry'` 的重试结果覆盖原结果**，`actionResults` 长度不增加 | `:975` | 丢失失败历史；且重试成功会把 `allSuccess` 置回 `true`，掩盖其他动作的失败 |
| 6 | **默认错误策略等同 `continue`**（未写 `onError` 时不中断） | `:963` | 动作链会继续跑完 |
| 7 | **`getRule` / `getAllRules` 返回内部引用** | `:647` / `:654` | 外部可直接改写引擎内部状态，绕过校验 |
| 8 | **`registerRule` 同 id 覆盖时先注销旧规则**，旧规则的定时器被清理 | `:617` | 幂等重注册是安全的；但旧统计随新规则对象一起被替换 |
| 9 | **统计字段双份**：`metadata.executionCount` 与 `stats.totalExecutions` 各自累加 | `:1317`–`:1330` | 两者数值可能不一致（外部若改过其一） |
| 10 | **`checkLimits` 的 `executionWindow` 与 `cooldown` 判定逻辑完全相同**（都是「距上次执行 < X 则拒绝」） | `:1284`–`:1310` | 语义上 `executionWindow` 应为窗口内次数上限 |
| 11 | **`maxExecutions` 依赖 `stats.totalExecutions`**，而统计只在执行**之后**更新 | `:1290` / `:1317` | 第 N 次执行时仍按 N-1 计数，允许再多执行一次 |
| 12 | **事件触发为并发执行**（`Promise.all`），无并发上限、无顺序保证 | `:838` | 大量事件同时到达会并发发起全部动作 |
| 13 | **过滤器为严格相等**且不支持嵌套路径 | `:856` | `filters: {'a.b': 1}` 永远不匹配 |
| 14 | **非 active 规则的事件监听不清理**，重新 activate 时靠 Set 去重 | `:668` / `:714` | 无重复执行，但 `eventListeners` 中会残留已注销规则 id（`unregisterRule` 才清理） |
| 15 | **`updateRuleStatus` 不校验状态值**，任意字符串都会被写入 | `:662` | `RuleStatus` 类型在 TS 层阻止，运行时（JSON 入库路径）不阻止 |
| 16 | **全局单例 `automationEngine` 共享状态** | `:1358` | 多租户/多实例场景需自行 new 实例隔离 |
| 17 | **`scheduleType:'once'` 的过期时间直接不注册定时器**（delay ≤ 0） | `:765` | 静默无执行、无提示 |
| 18 | **`transform_data` 的 `transform` 是原始字符串代码**，经 `vm.runInNewContext` 执行，但**未经过 `sanitizeExpression` 清洗**（与条件表达式不同） | `:1175`–`:1190` | 沙箱 + 1000ms 超时是唯一防线，危险关键字未被剔除 |
| 19 | **`setDataPath` 只写日志，不真正落值** | `:1256` | `transform_data` 的 `target` 实际不生效，返回仍是 `success:true` |
| 20 | **`resolveDataPath` 以 `ExecutionContext` 为根**（不是 `triggerData`） | `:1237` | `source` 路径需写 `triggerData.foo`，直接写 `foo` 得 `undefined` |
| 21 | **transform 沙箱内可直接使用 `sourceData` 与 `context` 两个全局变量** | `:1186` | 表达式体形如 `return sourceData.x * 2` |

---

## 7. 测试现状

- `src/lib/automation/__tests__/automation-engine.test.ts` —— 既有直测。
- `src/lib/automation/__tests__/T891-is-valid-cron.test.ts` —— cron 校验直测（含 `isValidCron` 步长语法边界）。
- `src/lib/automation/__tests__/t1026-automation-engine.test.ts` —— 引擎主路径直测（T1026 补齐）。

测试统一要求：外部依赖用 `vi.mock`，时间用 fake timers，禁止真实 sleep。
