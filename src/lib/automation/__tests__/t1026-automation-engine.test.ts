/**
 * T1026 — 主仓 `src/lib/automation/automation-engine.impl.ts` 直测
 *
 * 本文件**直接引用真实实现**（`../automation-engine.impl`），只 mock 外部边界：
 * - `@/lib/logger`：避免 Sentry / 控制台副作用，用 spy 观察日志分支；
 * - 全局 `fetch`：网络调用边界；
 * - 时间：`vi.useFakeTimers()`（禁止 sleep）。
 *
 * 与同目录既有测试（`automation-engine.test.ts`、`T891-is-valid-cron.test.ts`）
 * 互补：不重复其覆盖点，专注「注册/执行/取消、状态流转、限额、错误吞没、
 * 调度器生命周期、并发与并发边界」以及实现中的实测怪癖。
 *
 * 纪律：不修改生产代码；所有断言以真实实现行为为准（怪癖照实断言）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// ---------------------------------------------------------------------------
// 外部依赖 mock
// ---------------------------------------------------------------------------

const loggerDebug = vi.fn()
const loggerError = vi.fn()

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: (...args: unknown[]) => loggerDebug(...args),
    error: (...args: unknown[]) => loggerError(...args),
    info: vi.fn(),
    warn: vi.fn(),
  },
  default: {
    debug: (...args: unknown[]) => loggerDebug(...args),
    error: (...args: unknown[]) => loggerError(...args),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))

import {
  AutomationEngine,
  RuleValidator,
  automationEngine,
  type ActionConfig,
  type AutomationEngineDependencies,
  type AutomationRule,
  type TriggerConfig,
} from '../automation-engine.impl'

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

const ISO = '2026-01-01T00:00:00.000Z'

function manualTrigger(patch: Partial<TriggerConfig> = {}): TriggerConfig {
  return { type: 'manual', config: {}, ...patch }
}

function eventTrigger(eventType: string, filters?: Record<string, unknown>): TriggerConfig {
  return {
    type: 'event',
    config: { event: filters ? { eventType, filters } : { eventType } },
  }
}

function customAction(handler: string, patch: Partial<ActionConfig> = {}): ActionConfig {
  return { type: 'custom', config: { custom: { handler } }, ...patch }
}

function makeRule(patch: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'rule-1',
    name: 'T1026 规则',
    version: '1.0.0',
    status: 'active',
    triggers: [manualTrigger()],
    actions: [customAction('noop')],
    metadata: { createdAt: ISO, updatedAt: ISO },
    ...patch,
  }
}

/** 记录调用次数的自定义处理器 */
function makeCounter(): { calls: unknown[]; handler: NonNullable<AutomationEngineDependencies['customHandlers']>[string] } {
  const calls: unknown[] = []
  return {
    calls,
    handler: async (request) => {
      calls.push(request)
      return { ok: true }
    },
  }
}

describe('T1026 AutomationEngine 直测', () => {
  let engine: AutomationEngine

  beforeEach(() => {
    engine = new AutomationEngine()
    loggerDebug.mockClear()
    loggerError.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  // -------------------------------------------------------------------------
  // 1. 初始化与依赖装配
  // -------------------------------------------------------------------------

  describe('引擎初始化', () => {
    it('无参构造可用，初始无规则', () => {
      expect(engine.getAllRules()).toEqual([])
      expect(engine.getRule('nope')).toBeUndefined()
    })

    it('导出的单例 automationEngine 是 AutomationEngine 实例且初始无规则', () => {
      expect(automationEngine).toBeInstanceOf(AutomationEngine)
      expect(automationEngine.getAllRules()).toEqual([])
    })

    it('单例与新实例互相隔离', async () => {
      await engine.registerRule(makeRule({ id: 'only-in-engine' }))
      expect(engine.getAllRules()).toHaveLength(1)
      expect(automationEngine.getRule('only-in-engine')).toBeUndefined()
    })

    it('注入依赖后动作可执行（依赖由调用方显式装配）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule())
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(true)
      expect(counter.calls).toHaveLength(1)
    })

    it('未装配 executeWorkflow 依赖时明确失败而非模拟成功', async () => {
      await engine.registerRule(
        makeRule({
          actions: [{ type: 'execute_workflow', config: { workflow: { workflowId: 'wf-1' } } }],
        })
      )
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('未装配')
      expect(result.actionResults[0].error).toContain('executeWorkflow')
    })

    it('未装配 sendNotification 依赖时明确失败而非模拟成功', async () => {
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'send_notification',
              config: { notification: { channels: ['email'], data: {} } },
            },
          ],
        })
      )
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('sendNotification')
    })

    it('未注册的自定义处理器明确失败', async () => {
      await engine.registerRule(makeRule({ actions: [customAction('missing')] }))
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('自定义处理器未注册')
    })
  })

  // -------------------------------------------------------------------------
  // 2. 注册 / 注销 / 查询
  // -------------------------------------------------------------------------

  describe('规则注册与注销', () => {
    it('注册合法规则返回 true 并可按 id 查询', async () => {
      await expect(engine.registerRule(makeRule())).resolves.toBe(true)
      expect(engine.getRule('rule-1')?.name).toBe('T1026 规则')
    })

    it('注册非法规则抛「规则验证失败」并携带错误明细', async () => {
      const broken = makeRule({ name: '', actions: [] })
      await expect(engine.registerRule(broken)).rejects.toThrow(/规则验证失败/)
      expect(engine.getAllRules()).toHaveLength(0)
    })

    it('同 id 重复注册会替换旧规则并清理旧触发器', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ id: 'dup', triggers: [eventTrigger('old_event')] }))
      await dep.registerRule(
        makeRule({ id: 'dup', triggers: [eventTrigger('new_event')] })
      )
      expect(dep.getAllRules()).toHaveLength(1)
      await dep.triggerEvent('old_event')
      expect(counter.calls).toHaveLength(0)
      await dep.triggerEvent('new_event')
      expect(counter.calls).toHaveLength(1)
    })

    it('注销规则后 getRule 返回 undefined 且 getAllRules 同步移除', async () => {
      await engine.registerRule(makeRule())
      await engine.unregisterRule('rule-1')
      expect(engine.getRule('rule-1')).toBeUndefined()
      expect(engine.getAllRules()).toHaveLength(0)
    })

    it('注销不存在的规则静默返回（不抛错）', async () => {
      await expect(engine.unregisterRule('ghost')).resolves.toBeUndefined()
    })

    it('注销只移除自身，其它规则的事件监听不受影响', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ id: 'a', triggers: [eventTrigger('shared')] }))
      await dep.registerRule(makeRule({ id: 'b', triggers: [eventTrigger('shared')] }))
      await dep.unregisterRule('a')
      await dep.triggerEvent('shared')
      expect(counter.calls).toHaveLength(1)
      expect(dep.getRule('b')).toBeDefined()
    })

    it('cleanup 注销全部规则', async () => {
      await engine.registerRule(makeRule({ id: 'r1' }))
      await engine.registerRule(makeRule({ id: 'r2' }))
      await engine.cleanup()
      expect(engine.getAllRules()).toHaveLength(0)
    })

    it('注册非 active 状态的规则时只入库、不装配触发器（怪癖）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ status: 'paused', triggers: [eventTrigger('evt')] }))
      expect(dep.getRule('rule-1')).toBeDefined()
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(0)
    })
  })

  // -------------------------------------------------------------------------
  // 3. 状态流转
  // -------------------------------------------------------------------------

  describe('规则状态流转', () => {
    it('updateRuleStatus 对不存在的规则抛错', async () => {
      await expect(engine.updateRuleStatus('ghost', 'active')).rejects.toThrow(/规则不存在/)
    })

    it('切换状态会刷新 metadata.updatedAt', async () => {
      await engine.registerRule(makeRule())
      await engine.updateRuleStatus('rule-1', 'paused')
      expect(engine.getRule('rule-1')?.status).toBe('paused')
      expect(engine.getRule('rule-1')?.metadata.updatedAt).not.toBe(ISO)
    })

    it('paused 规则手动触发抛「规则未激活」', async () => {
      await engine.registerRule(makeRule())
      await engine.updateRuleStatus('rule-1', 'paused')
      await expect(engine.triggerRule('rule-1')).rejects.toThrow(/规则未激活/)
    })

    it('disabled 规则手动触发同样被拒', async () => {
      await engine.registerRule(makeRule())
      await engine.updateRuleStatus('rule-1', 'disabled')
      await expect(engine.triggerRule('rule-1')).rejects.toThrow(/规则未激活/)
    })

    it('paused → active 会重新装配事件监听并恢复触发', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ triggers: [eventTrigger('evt')] }))
      await dep.updateRuleStatus('rule-1', 'paused')
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(0)
      await dep.updateRuleStatus('rule-1', 'active')
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(1)
    })

    it('paused 会清理调度定时器（怪癖：只清 schedule/condition，不清事件监听）', async () => {
      vi.useFakeTimers()
      await engine.registerRule(
        makeRule({
          triggers: [
            {
              type: 'schedule',
              config: { schedule: { scheduleType: 'interval', value: 1000 } },
            },
          ],
        })
      )
      expect(vi.getTimerCount()).toBe(1)
      await engine.updateRuleStatus('rule-1', 'paused')
      expect(vi.getTimerCount()).toBe(0)
    })

    it('active → active 不重复装配定时器（else 分支不重建触发器）', async () => {
      vi.useFakeTimers()
      await engine.registerRule(
        makeRule({
          triggers: [
            {
              type: 'schedule',
              config: { schedule: { scheduleType: 'interval', value: 1000 } },
            },
          ],
        })
      )
      await engine.updateRuleStatus('rule-1', 'active')
      expect(vi.getTimerCount()).toBe(1)
    })

    it('error 状态也阻断手动触发', async () => {
      await engine.registerRule(makeRule())
      await engine.updateRuleStatus('rule-1', 'error')
      await expect(engine.triggerRule('rule-1')).rejects.toThrow(/规则未激活/)
    })
  })

  // -------------------------------------------------------------------------
  // 4. 手动触发与执行语义
  // -------------------------------------------------------------------------

  describe('手动触发与执行结果', () => {
    it('对不存在的规则手动触发抛错', async () => {
      await expect(engine.triggerRule('ghost')).rejects.toThrow(/规则不存在/)
    })

    it('对没有 manual 触发器的规则手动触发抛错', async () => {
      await engine.registerRule(makeRule({ triggers: [eventTrigger('evt')] }))
      await expect(engine.triggerRule('rule-1')).rejects.toThrow(/不支持手动触发/)
    })

    it('执行成功时返回完整 ExecutionResult 骨架', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule())
      const result = await dep.triggerRule('rule-1', { hello: 'world' })
      expect(result.success).toBe(true)
      expect(result.ruleId).toBe('rule-1')
      expect(result.triggerType).toBe('manual')
      expect(result.executionId.startsWith('exec_')).toBe(true)
      expect(result.actionResults).toHaveLength(1)
      expect(result.actionResults[0].actionType).toBe('custom')
      expect(result.actionResults[0].success).toBe(true)
      expect(typeof result.duration).toBe('number')
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp)
    })

    it('手动触发时 triggerData 透传给处理器', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule())
      await dep.triggerRule('rule-1', { hello: 'world' })
      const request = counter.calls[0] as {
        params?: unknown
        executionContext: { triggerData: unknown; ruleId: string }
      }
      expect(request.executionContext.triggerData).toEqual({ hello: 'world' })
      expect(request.executionContext.ruleId).toBe('rule-1')
    })

    it('未传 triggerData 时退化为触发器描述（怪癖）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule())
      await dep.triggerRule('rule-1')
      const request = counter.calls[0] as { executionContext: { triggerData: unknown } }
      // 实测：executeRule 用 `triggerData || { type: trigger.type, ...trigger.config }`，
      // manual 触发时 trigger.config 就是 TriggerConfig.config（此处为 {}），
      // 因此退化值是 `{ type: 'manual' }`（不含 config 键）。
      expect(request.executionContext.triggerData).toEqual({ type: 'manual' })
    })

    it('执行后更新规则统计与 metadata', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule())
      await dep.triggerRule('rule-1')
      const rule = dep.getRule('rule-1')!
      expect(rule.stats?.totalExecutions).toBe(1)
      expect(rule.stats?.successfulExecutions).toBe(1)
      expect(rule.stats?.failedExecutions).toBe(0)
      expect(rule.metadata.executionCount).toBe(1)
      expect(rule.metadata.lastExecutedAt).toBeDefined()
      expect(rule.metadata.lastError).toBeUndefined()
    })

    it('动作失败时统计记为失败且后续动作仍继续（onError 缺省 = continue）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({
        customHandlers: { noop: counter.handler, boom: async () => { throw new Error('boom!') } },
      })
      await dep.registerRule(
        makeRule({ actions: [customAction('boom'), customAction('noop')] })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults).toHaveLength(2)
      expect(result.actionResults[1].success).toBe(true)
      expect(counter.calls).toHaveLength(1)
      const rule = dep.getRule('rule-1')!
      expect(rule.stats?.failedExecutions).toBe(1)
      expect(rule.stats?.successfulExecutions).toBe(0)
    })

    it('onError=stop 时失败后中断后续动作', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({
        customHandlers: { noop: counter.handler, boom: async () => { throw new Error('boom!') } },
      })
      await dep.registerRule(
        makeRule({ actions: [customAction('boom', { onError: 'stop' }), customAction('noop')] })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.actionResults).toHaveLength(1)
      expect(result.success).toBe(false)
      expect(counter.calls).toHaveLength(0)
    })

    it('onError=retry 且 retryCount 缺失时注册即被校验拒绝（怪癖）', async () => {
      const rule = makeRule({ actions: [customAction('noop', { onError: 'retry' })] })
      await expect(engine.registerRule(rule)).rejects.toThrow(/规则验证失败/)
    })

    it('onError=retry 重试耗尽后仍为失败', async () => {
      vi.useFakeTimers()
      let attempts = 0
      const dep = new AutomationEngine({
        customHandlers: {
          noop: async () => {
            attempts += 1
            throw new Error('always fails')
          },
        },
      })
      await dep.registerRule(
        makeRule({
          actions: [customAction('noop', { onError: 'retry', retryCount: 2, retryDelay: 50 })],
        })
      )
      const pending = dep.triggerRule('rule-1')
      await vi.advanceTimersByTimeAsync(500)
      const result = await pending
      expect(result.success).toBe(false)
      expect(attempts).toBe(3) // 首次 + 2 次重试
    })

    it('onError=retry 第二次尝试成功时整体收敛为成功', async () => {
      vi.useFakeTimers()
      let attempts = 0
      const dep = new AutomationEngine({
        customHandlers: {
          noop: async () => {
            attempts += 1
            if (attempts === 1) throw new Error('flaky')
            return 'ok'
          },
        },
      })
      await dep.registerRule(
        makeRule({
          actions: [customAction('noop', { onError: 'retry', retryCount: 3, retryDelay: 10 })],
        })
      )
      const pending = dep.triggerRule('rule-1')
      await vi.advanceTimersByTimeAsync(200)
      const result = await pending
      expect(result.success).toBe(true)
      expect(attempts).toBe(2)
      expect(result.actionResults).toHaveLength(1)
    })
  })

  // -------------------------------------------------------------------------
  // 5. 规则条件
  // -------------------------------------------------------------------------

  describe('规则级条件', () => {
    it('条件为真时正常执行动作', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ condition: 'ctx.triggerData.ok === true' }))
      const result = await dep.triggerRule('rule-1', { ok: true })
      expect(result.success).toBe(true)
      expect(result.actionResults).toHaveLength(1)
    })

    it('条件为假时跳过动作但仍返回 success=true（怪癖）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ condition: 'ctx.triggerData.ok === true' }))
      const result = await dep.triggerRule('rule-1', { ok: false })
      expect(result.success).toBe(true)
      expect(result.actionResults).toHaveLength(0)
      expect(counter.calls).toHaveLength(0)
    })

    it('条件表达式抛错时被吞没为 false（不抛出）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ condition: 'ctx.triggerData.missing.deep === 1' }))
      const result = await dep.triggerRule('rule-1', {})
      expect(result.success).toBe(true)
      expect(result.actionResults).toHaveLength(0)
    })

    it('条件为假时规则统计不更新（未进入执行阶段）', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule({ condition: 'false' }))
      await dep.triggerRule('rule-1')
      const rule = dep.getRule('rule-1')!
      expect(rule.stats?.totalExecutions).toBeUndefined()
      expect(rule.metadata.executionCount).toBeUndefined()
    })
  })

  // -------------------------------------------------------------------------
  // 6. 限额（maxExecutions / executionWindow / cooldown）
  // -------------------------------------------------------------------------

  describe('执行限额', () => {
    it('maxExecutions 用尽后拒绝执行并返回「规则执行次数受限」', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule({ limits: { maxExecutions: 1 } }))
      const first = await dep.triggerRule('rule-1')
      expect(first.success).toBe(true)
      const second = await dep.triggerRule('rule-1')
      expect(second.success).toBe(false)
      expect(second.error).toContain('规则执行次数受限')
      expect(second.actionResults).toHaveLength(0)
    })

    it('cooldown 冷却期内拒绝执行', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule({ limits: { cooldown: 60_000 } }))
      await dep.triggerRule('rule-1')
      const second = await dep.triggerRule('rule-1')
      expect(second.success).toBe(false)
      expect(second.error).toContain('规则执行次数受限')
    })

    it('executionWindow 窗口期内拒绝执行', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule({ limits: { executionWindow: 30_000 } }))
      await dep.triggerRule('rule-1')
      const second = await dep.triggerRule('rule-1')
      expect(second.success).toBe(false)
    })

    it('限额拒绝时不更新统计（怪癖：checkLimits 早于 updateRuleStats）', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule({ limits: { maxExecutions: 1 } }))
      await dep.triggerRule('rule-1')
      await dep.triggerRule('rule-1')
      const rule = dep.getRule('rule-1')!
      expect(rule.stats?.totalExecutions).toBe(1)
    })

    it('无 limits 配置时不受限制', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(makeRule())
      for (let i = 0; i < 3; i += 1) {
        const r = await dep.triggerRule('rule-1')
        expect(r.success).toBe(true)
      }
      expect(dep.getRule('rule-1')?.stats?.totalExecutions).toBe(3)
    })
  })

  // -------------------------------------------------------------------------
  // 7. 事件触发与过滤器
  // -------------------------------------------------------------------------

  describe('事件触发', () => {
    it('无监听者时 triggerEvent 是空操作', async () => {
      await expect(engine.triggerEvent('nobody')).resolves.toBeUndefined()
    })

    it('事件触发执行对应规则', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ triggers: [eventTrigger('file_created')] }))
      await dep.triggerEvent('file_created', { path: '/tmp/a' })
      expect(counter.calls).toHaveLength(1)
    })

    it('filters 不匹配时不执行', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({ triggers: [eventTrigger('file_created', { kind: 'pdf' })] })
      )
      await dep.triggerEvent('file_created', { kind: 'txt' })
      expect(counter.calls).toHaveLength(0)
    })

    it('filters 匹配时执行', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({ triggers: [eventTrigger('file_created', { kind: 'pdf' })] })
      )
      await dep.triggerEvent('file_created', { kind: 'pdf' })
      expect(counter.calls).toHaveLength(1)
    })

    it('filters 存在但事件数据不是对象时不执行（怪癖）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({ triggers: [eventTrigger('file_created', { kind: 'pdf' })] })
      )
      await dep.triggerEvent('file_created', null)
      await dep.triggerEvent('file_created', 'not-an-object')
      expect(counter.calls).toHaveLength(0)
    })

    it('事件触发时 triggerData 为 undefined（条件依赖 ctx.triggerData 时被吞没）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [eventTrigger('evt')],
          condition: 'ctx.triggerData && ctx.triggerData.x === 1',
        })
      )
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(0)
    })

    it('同一事件可触发多条规则（并发汇总）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ id: 'a', triggers: [eventTrigger('evt')] }))
      await dep.registerRule(makeRule({ id: 'b', triggers: [eventTrigger('evt')] }))
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(2)
    })

    it('非 active 规则即使仍有监听残留也不会被事件触发（怪癖）', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ triggers: [eventTrigger('evt')] }))
      await dep.updateRuleStatus('rule-1', 'paused')
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(0)
    })
  })

  // -------------------------------------------------------------------------
  // 8. 各动作类型的错误处理
  // -------------------------------------------------------------------------

  describe('动作错误处理', () => {
    it('execute_workflow 依赖返回失败时动作失败并保留原始回执', async () => {
      const dep = new AutomationEngine({
        executeWorkflow: async () => ({ executionId: 'wf-exec-1', success: false, error: '工作流内部错误' }),
      })
      await dep.registerRule(
        makeRule({ actions: [{ type: 'execute_workflow', config: { workflow: { workflowId: 'wf-1' } } }] })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toBe('工作流内部错误')
      expect(result.actionResults[0].result).toMatchObject({ executionId: 'wf-exec-1' })
    })

    it('execute_workflow 依赖返回 success=false 且无 error 时使用兜底文案', async () => {
      const dep = new AutomationEngine({
        executeWorkflow: async () => ({ executionId: 'wf-exec-2', success: false }),
      })
      await dep.registerRule(
        makeRule({ actions: [{ type: 'execute_workflow', config: { workflow: { workflowId: 'wf-1' } } }] })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.actionResults[0].error).toContain('工作流执行失败')
    })

    it('execute_workflow 成功时把 outputs 透传给执行上下文', async () => {
      let seen: { input: Record<string, unknown> } | undefined
      const dep = new AutomationEngine({
        executeWorkflow: async (request) => {
          seen = { input: request.input }
          return { executionId: 'wf-exec-3', success: true, outputs: { a: 1 } }
        },
      })
      await dep.registerRule(
        makeRule({
          actions: [
            {
              type: 'execute_workflow',
              config: { workflow: { workflowId: 'wf-1', input: { seed: 7 } } },
            },
          ],
        })
      )
      const result = await dep.triggerRule('rule-1', { payload: true })
      expect(result.success).toBe(true)
      expect(result.actionResults[0].result).toMatchObject({
        workflowId: 'wf-1',
        executionId: 'wf-exec-3',
        outputs: { a: 1 },
      })
      expect(seen?.input).toMatchObject({ seed: 7, triggerData: { payload: true } })
    })

    it('send_notification 依赖失败时动作失败', async () => {
      const dep = new AutomationEngine({
        sendNotification: async () => ({ success: false, error: 'SMTP 拒绝' }),
      })
      await dep.registerRule(
        makeRule({
          actions: [
            {
              type: 'send_notification',
              config: { notification: { channels: ['email'], data: { subject: 'hi' } } },
            },
          ],
        })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toBe('SMTP 拒绝')
    })

    it('send_notification 成功时返回回执 id', async () => {
      const dep = new AutomationEngine({
        sendNotification: async () => ({ success: true, notificationId: 'ntf-1' }),
      })
      await dep.registerRule(
        makeRule({
          actions: [
            {
              type: 'send_notification',
              config: { notification: { channels: ['email'], data: {}, priority: 'high' } },
            },
          ],
        })
      )
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(true)
      expect(result.actionResults[0].result).toMatchObject({
        channels: ['email'],
        notificationId: 'ntf-1',
      })
    })

    it('custom 处理器抛错时错误被吞没为动作失败（不冒泡到调用方）', async () => {
      const dep = new AutomationEngine({
        customHandlers: {
          noop: async () => {
            throw new Error('handler exploded')
          },
        },
      })
      await dep.registerRule(makeRule())
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toBe('handler exploded')
    })

    it('custom 处理器可同步返回', async () => {
      const dep = new AutomationEngine({ customHandlers: { noop: () => 'sync-result' } })
      await dep.registerRule(makeRule())
      const result = await dep.triggerRule('rule-1')
      expect(result.success).toBe(true)
      expect(result.actionResults[0].result).toMatchObject({ handler: 'noop', result: 'sync-result' })
    })

    it('未知动作类型返回失败并给出类型名（default 分支）', async () => {
      const weird = { type: 'not_a_type', config: {} } as unknown as ActionConfig
      await engine.registerRule(makeRule({ actions: [weird] }))
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('未知动作类型')
    })

    it('call_api 非 2xx 返回失败并带上状态码', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({ error: 'down' }),
      })
      vi.stubGlobal('fetch', fetchMock)
      await engine.registerRule(
        makeRule({ actions: [{ type: 'call_api', config: { api: { url: 'https://example.com/x', method: 'GET' } } }] })
      )
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('503')
      expect(result.actionResults[0].result).toEqual({ error: 'down' })
    })

    it('call_api 请求头注入 Content-Type 并允许自定义覆盖', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ ok: 1 }),
      })
      vi.stubGlobal('fetch', fetchMock)
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'call_api',
              config: {
                api: {
                  url: 'https://example.com/y',
                  method: 'POST',
                  headers: { 'X-Token': 'abc', 'Content-Type': 'application/vnd+json' },
                  body: { a: 1 },
                },
              },
            },
          ],
        })
      )
      await engine.triggerRule('rule-1')
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(init.method).toBe('POST')
      expect(init.body).toBe(JSON.stringify({ a: 1 }))
      expect((init.headers as Record<string, string>)['X-Token']).toBe('abc')
      expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/vnd+json')
    })

    it('call_api body 为假值时不发送 body（怪癖）', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({}),
      })
      vi.stubGlobal('fetch', fetchMock)
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'call_api',
              config: { api: { url: 'https://example.com/z', method: 'POST', body: 0 } },
            },
          ],
        })
      )
      await engine.triggerRule('rule-1')
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(init.body).toBeUndefined()
    })

    it('call_api 配置 timeout 时附加 AbortSignal', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({}),
      })
      vi.stubGlobal('fetch', fetchMock)
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'call_api',
              config: { api: { url: 'https://example.com/t', method: 'GET', timeout: 5000 } },
            },
          ],
        })
      )
      await engine.triggerRule('rule-1')
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(init.signal).toBeDefined()
    })

    it('call_api 响应体不是 JSON 时失败并给出解析错误', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => {
          throw new Error('Unexpected token <')
        },
      })
      vi.stubGlobal('fetch', fetchMock)
      await engine.registerRule(
        makeRule({ actions: [{ type: 'call_api', config: { api: { url: 'https://example.com/bad', method: 'GET' } } }] })
      )
      const result = await engine.triggerRule('rule-1')
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toContain('Unexpected token')
    })

    it('transform_data 在 vm 沙箱内执行并写日志（setDataPath 仅日志）', async () => {
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'transform_data',
              config: { transform: { source: 'triggerData.value', target: 'out', transform: 'data * 2' } },
            },
          ],
        })
      )
      const result = await engine.triggerRule('rule-1', { value: 21 })
      expect(result.success).toBe(true)
      expect(result.actionResults[0].result).toMatchObject({ source: 'triggerData.value', target: 'out' })
      expect(loggerDebug).toHaveBeenCalled()
    })

    it('transform_data 表达式语法错误时动作失败但不影响其它动作', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          actions: [
            {
              type: 'transform_data',
              config: { transform: { source: 'triggerData.value', target: 'out', transform: 'data * (' } },
            },
            customAction('noop'),
          ],
        })
      )
      const result = await dep.triggerRule('rule-1', { value: 1 })
      expect(result.success).toBe(false)
      expect(result.actionResults).toHaveLength(2)
      expect(result.actionResults[1].success).toBe(true)
    })

    it('transform_data 源路径不存在时取到 undefined 仍不报错', async () => {
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'transform_data',
              config: { transform: { source: 'triggerData.nope.deep', target: 'out', transform: 'data' } },
            },
          ],
        })
      )
      const result = await engine.triggerRule('rule-1', {})
      expect(result.success).toBe(true)
    })

    it('transform_data 死循环触发 vm 超时（1000ms）后动作失败', async () => {
      await engine.registerRule(
        makeRule({
          actions: [
            {
              type: 'transform_data',
              config: {
                transform: { source: 'triggerData.value', target: 'out', transform: 'while(true){}' },
              },
            },
          ],
        })
      )
      const result = await engine.triggerRule('rule-1', { value: 1 })
      expect(result.success).toBe(false)
      expect(result.actionResults[0].error).toBeTruthy()
      expect(result.actionResults[0].error).toMatch(/timed out|Script execution/i)
    }, 20000)
  })

  // -------------------------------------------------------------------------
  // 9. 调度器与条件评估器生命周期
  // -------------------------------------------------------------------------

  describe('调度与条件评估器', () => {
    it('interval 调度按间隔重复触发', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(3000)
      expect(counter.calls).toHaveLength(3)
    })

    it('cron 调度固定 1 小时后执行（简化实现）', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'schedule',
              config: { schedule: { scheduleType: 'cron', value: '0 0 * * *' } },
            },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(59 * 60 * 1000)
      expect(counter.calls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000)
      expect(counter.calls).toHaveLength(1)
    })

    it('once 调度在未来时间点只执行一次', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'schedule',
              config: { schedule: { scheduleType: 'once', value: '2026-01-01T00:00:05.000Z' } },
            },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(10_000)
      expect(counter.calls).toHaveLength(1)
    })

    it('once 调度时间已过时不再安排定时器（怪癖）', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'schedule',
              config: { schedule: { scheduleType: 'once', value: '2025-01-01T00:00:00.000Z' } },
            },
          ],
        })
      )
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(counter.calls).toHaveLength(0)
    })

    it('注销规则会清理 interval 定时器', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
          ],
        })
      )
      await dep.unregisterRule('rule-1')
      await vi.advanceTimersByTimeAsync(5000)
      expect(counter.calls).toHaveLength(0)
    })

    it('同一规则多个 schedule 触发器时只保留最后一个定时器（怪癖：前一个泄漏）', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
            { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
          ],
        })
      )
      expect(vi.getTimerCount()).toBe(2)
      await dep.unregisterRule('rule-1')
      expect(vi.getTimerCount()).toBe(1) // 泄漏一个定时器（只清理了 map 里最后写入的那个）
    })

    it('条件评估器按 evaluateInterval 周期触发规则', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'condition',
              config: { condition: { expression: '1 === 1', evaluateInterval: 1000 } },
            },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(3000)
      expect(counter.calls).toHaveLength(3)
    })

    it('条件为假时评估器不执行规则', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'condition',
              config: { condition: { expression: '1 === 2', evaluateInterval: 1000 } },
            },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(3000)
      expect(counter.calls).toHaveLength(0)
    })

    it('条件评估器默认间隔为 60000ms', async () => {
      vi.useFakeTimers()
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await dep.registerRule(
        makeRule({
          triggers: [
            { type: 'condition', config: { condition: { expression: 'true' } } },
          ],
        })
      )
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(59_000)
      expect(dep.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(dep.getRule('rule-1')?.stats?.totalExecutions).toBe(1)
    })

    it('注销规则会清理条件评估器', async () => {
      vi.useFakeTimers()
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(
        makeRule({
          triggers: [
            { type: 'condition', config: { condition: { expression: 'true', evaluateInterval: 500 } } },
          ],
        })
      )
      await dep.unregisterRule('rule-1')
      await vi.advanceTimersByTimeAsync(2000)
      expect(counter.calls).toHaveLength(0)
    })

    it('非法条件表达式在注册期就被拒绝，评估器永远不会见到它（怪癖）', async () => {
      vi.useFakeTimers()
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      await expect(
        dep.registerRule(
          makeRule({
            triggers: [
              { type: 'condition', config: { condition: { expression: '((', evaluateInterval: 500 } } },
            ],
          })
        )
      ).rejects.toThrow(/规则验证失败/)
      expect(dep.getAllRules()).toHaveLength(0)
    })

    it('运行期条件表达式抛错被 evaluateCondition 吞没为 false，不抛出（怪癖）', async () => {
      vi.useFakeTimers()
      const dep = new AutomationEngine({ customHandlers: { noop: async () => undefined } })
      // 语法合法但运行期会抛（访问 null 的属性）
      await dep.registerRule(
        makeRule({
          triggers: [
            {
              type: 'condition',
              config: { condition: { expression: 'ctx.triggerData.a.b === 1', evaluateInterval: 500 } },
            },
          ],
        })
      )
      await vi.advanceTimersByTimeAsync(1000)
      expect(dep.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
    })
  })

  // -------------------------------------------------------------------------
  // 10. 并发与并发边界
  // -------------------------------------------------------------------------

  describe('并发与边界', () => {
    it('同一规则并发手动触发会各自执行一次（无重入保护，怪癖）', async () => {
      let running = 0
      let maxConcurrent = 0
      const dep = new AutomationEngine({
        customHandlers: {
          noop: async () => {
            running += 1
            maxConcurrent = Math.max(maxConcurrent, running)
            await Promise.resolve()
            running -= 1
            return 'ok'
          },
        },
      })
      await dep.registerRule(makeRule())
      const results = await Promise.all([
        dep.triggerRule('rule-1'),
        dep.triggerRule('rule-1'),
        dep.triggerRule('rule-1'),
      ])
      expect(results).toHaveLength(3)
      expect(results.every((r) => r.success)).toBe(true)
      expect(new Set(results.map((r) => r.executionId)).size).toBe(3)
      expect(dep.getRule('rule-1')?.stats?.totalExecutions).toBe(3)
      expect(maxConcurrent).toBeGreaterThan(1)
    })

    it('并发触发的事件会各自独立执行，不会互相取消', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ triggers: [eventTrigger('evt')] }))
      await Promise.all([
        dep.triggerEvent('evt', { i: 1 }),
        dep.triggerEvent('evt', { i: 2 }),
        dep.triggerEvent('evt', { i: 3 }),
      ])
      expect(counter.calls).toHaveLength(3)
    })

    it('并发注册同一 id 时最终只保留一条规则', async () => {
      await Promise.all([
        engine.registerRule(makeRule({ id: 'same', name: 'A' })),
        engine.registerRule(makeRule({ id: 'same', name: 'B' })),
      ])
      expect(engine.getAllRules().filter((r) => r.id === 'same')).toHaveLength(1)
    })

    it('并发注销与查询不会抛错', async () => {
      await engine.registerRule(makeRule({ id: 'x1' }))
      await engine.registerRule(makeRule({ id: 'x2' }))
      await expect(
        Promise.all([engine.unregisterRule('x1'), engine.unregisterRule('x2')])
      ).resolves.toBeDefined()
      expect(engine.getAllRules()).toHaveLength(0)
    })

    it('cleanup 后再触发事件不会执行任何规则', async () => {
      const counter = makeCounter()
      const dep = new AutomationEngine({ customHandlers: { noop: counter.handler } })
      await dep.registerRule(makeRule({ triggers: [eventTrigger('evt')] }))
      await dep.cleanup()
      await dep.triggerEvent('evt')
      expect(counter.calls).toHaveLength(0)
    })
  })

  // -------------------------------------------------------------------------
  // 11. RuleValidator 补充覆盖（与既有测试互补）
  // -------------------------------------------------------------------------

  describe('RuleValidator 补充', () => {
    it('schedule 触发器缺少 value 报 REQUIRED_FIELD', () => {
      const errors = RuleValidator.validateTrigger(
        { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: '' } } },
        'triggers[0]'
      )
      expect(errors[0].code).toBe('REQUIRED_FIELD')
    })

    it('condition 触发器缺少 expression 报 REQUIRED_FIELD', () => {
      const errors = RuleValidator.validateTrigger(
        { type: 'condition', config: { condition: { expression: '' } } },
        'triggers[0]'
      )
      expect(errors[0].code).toBe('REQUIRED_FIELD')
    })

    it('send_notification 动作缺少 channels 报 REQUIRED_FIELD', () => {
      const errors = RuleValidator.validateAction(
        { type: 'send_notification', config: { notification: { channels: [], data: {} } } },
        'actions[0]'
      )
      expect(errors[0].path).toBe('actions[0].config.notification.channels')
    })

    it('transform_data 动作缺少 source 报 REQUIRED_FIELD', () => {
      const errors = RuleValidator.validateAction(
        { type: 'transform_data', config: { transform: { source: '', target: 't', transform: 'x' } } },
        'actions[0]'
      )
      expect(errors[0].code).toBe('REQUIRED_FIELD')
    })

    it('custom 动作缺少 handler 报 REQUIRED_FIELD', () => {
      const errors = RuleValidator.validateAction(
        { type: 'custom', config: { custom: { handler: '' } } },
        'actions[0]'
      )
      expect(errors[0].path).toBe('actions[0].config.custom.handler')
    })

    it('未知动作类型不产生校验错误（由执行期兜底）', () => {
      const weird = { type: 'not_a_type', config: {} } as unknown as ActionConfig
      expect(RuleValidator.validateAction(weird, 'actions[0]')).toEqual([])
    })

    it('sanitizeExpression 大小写不敏感地移除 Function（怪癖：连 function 也被抹掉）', () => {
      expect(RuleValidator.sanitizeExpression('typeof function(){}')).toBe('typeof (){}')
    })

    it('sanitizeExpression 移除 import/require/eval/process 等关键字', () => {
      const out = RuleValidator.sanitizeExpression("require('x') + eval('1') + process.env")
      expect(out).not.toContain('require')
      expect(out).not.toContain('eval')
      expect(out).not.toContain('process')
    })

    it('validateCondition 对带 ctx 前缀的合法表达式返回 null', () => {
      expect(RuleValidator.validateCondition('ctx.triggerData.ok === true', 'condition')).toBeNull()
    })

    it('validateCondition 对语法错误返回 INVALID_CONDITION', () => {
      const error = RuleValidator.validateCondition('a +', 'condition')
      expect(error?.code).toBe('INVALID_CONDITION')
    })

    it('isValidCron 传 6 段表达式（前 5 段合法）会抛 TypeError 而非返回 false（怪癖）', () => {
      // 实测：validators 数组只有 5 项，前 5 段全部通过后
      // validators[5] 为 undefined → `validators[i] is not a function`。
      expect(() => RuleValidator.isValidCron('0 0 1 1 1 0')).toThrow(/validators\[i\] is not a function/)
      expect(() => RuleValidator.isValidCron('0 0 1 1 1 not-a-number')).toThrow(TypeError)
    })

    it('isValidCron 6 段表达式若在前 5 段就非法则正常返回 false（不抛）', () => {
      // 日期段 0 越界 → 在 index 2 就返回 false，走不到 validators[5]
      expect(RuleValidator.isValidCron('0 0 0 1 1 0')).toBe(false)
    })

    it('6 段 cron 表达式在规则校验期即抛 TypeError（而非返回 INVALID_CRON，怪癖）', () => {
      expect(() =>
        RuleValidator.validateTrigger(
          {
            type: 'schedule',
            config: { schedule: { scheduleType: 'cron', value: '0 0 1 1 1 0' } },
          },
          'triggers[0]'
        )
      ).toThrow(TypeError)
    })

    it('注册含 6 段 cron 的规则抛 TypeError 而非「规则验证失败」（怪癖）', async () => {
      const rule = makeRule({
        triggers: [
          {
            type: 'schedule',
            config: { schedule: { scheduleType: 'cron', value: '0 0 1 1 1 0' } },
          },
        ],
      })
      await expect(engine.registerRule(rule)).rejects.toThrow(TypeError)
      expect(engine.getAllRules()).toHaveLength(0)
    })

    it('isValidCron 拒绝越界字段', () => {
      expect(RuleValidator.isValidCron('60 * * * *')).toBe(false)
      expect(RuleValidator.isValidCron('* 24 * * *')).toBe(false)
      expect(RuleValidator.isValidCron('* * 0 * *')).toBe(false)
      expect(RuleValidator.isValidCron('* * * 13 *')).toBe(false)
      expect(RuleValidator.isValidCron('* * * * 8')).toBe(false)
    })

    it('isValidCron 拒绝步长为 0 与多段斜杠', () => {
      expect(RuleValidator.isValidCron('*/0 * * * *')).toBe(false)
      expect(RuleValidator.isValidCron('*/1/2 * * * *')).toBe(false)
    })

    it('isValidCron 字段数不在 5~6 之间时返回 false', () => {
      expect(RuleValidator.isValidCron('* * * *')).toBe(false)
      expect(RuleValidator.isValidCron('* * * * * * *')).toBe(false)
    })

    it('isValidUrl 只接受可被 URL 解析的绝对地址', () => {
      expect(RuleValidator.isValidUrl('https://example.com')).toBe(true)
      expect(RuleValidator.isValidUrl('/relative/path')).toBe(false)
      expect(RuleValidator.isValidUrl('')).toBe(false)
    })
  })
})
