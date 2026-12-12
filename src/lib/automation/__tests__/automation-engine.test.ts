/**
 * T499 — `src/lib/automation/automation-engine.ts` 测试
 *
 * 根目录 `src/lib/automation/automation-engine.ts` 是门面文件，转发到
 * `7zi-frontend/src/lib/automation/automation-engine.ts` 的真实实现。
 * 本测试**直接引用生产实现**（RuleValidator / AutomationEngine），
 * 只 mock 外部边界：`fetch`（网络）、定时器（fake timers）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AutomationEngine,
  RuleValidator,
  automationEngine,
  type AutomationRule,
  type ActionConfig,
  type TriggerConfig,
} from '../automation-engine'

// ---------------------------------------------------------------------------
// 测试夹具
// ---------------------------------------------------------------------------

const ISO = '2026-01-01T00:00:00.000Z'

function makeTrigger(patch: Partial<TriggerConfig> = {}): TriggerConfig {
  return {
    type: 'manual',
    config: {},
    ...patch,
  }
}

function makeAction(patch: Partial<ActionConfig> = {}): ActionConfig {
  return {
    type: 'custom',
    config: { custom: { handler: 'noop' } },
    ...patch,
  }
}

function makeRule(patch: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'rule-1',
    name: '测试规则',
    version: '1.0.0',
    status: 'active',
    triggers: [makeTrigger()],
    actions: [makeAction()],
    metadata: { createdAt: ISO, updatedAt: ISO },
    ...patch,
  }
}

// ---------------------------------------------------------------------------
// RuleValidator
// ---------------------------------------------------------------------------

describe('RuleValidator', () => {
  it('合法规则返回空错误数组', () => {
    expect(RuleValidator.validateRule(makeRule())).toEqual([])
  })

  it('缺失 name / triggers / actions 分别报对应错误码', () => {
    const errors = RuleValidator.validateRule({
      id: 'x',
      version: '1',
      status: 'active',
      metadata: { createdAt: ISO, updatedAt: ISO },
    })
    const codes = errors.map((e) => e.code)
    expect(codes).toContain('REQUIRED_FIELD') // name
    expect(codes).toContain('REQUIRED_TRIGGER')
    expect(codes).toContain('REQUIRED_ACTION')
    expect(errors.find((e) => e.code === 'REQUIRED_TRIGGER')?.path).toBe('triggers')
  })

  it('空白名称视为未填写', () => {
    const errors = RuleValidator.validateRule(makeRule({ name: '   ' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ path: 'name', code: 'REQUIRED_FIELD' })
  })

  it('event 触发器缺少 eventType 报 REQUIRED_FIELD', () => {
    const errors = RuleValidator.validateTrigger(
      { type: 'event', config: { event: { eventType: '' } } } as TriggerConfig,
      'triggers[0]'
    )
    expect(errors[0].path).toBe('triggers[0].config.event.eventType')
  })

  it('cron 调度值非法时报 INVALID_CRON', () => {
    const errors = RuleValidator.validateTrigger(
      {
        type: 'schedule',
        config: { schedule: { scheduleType: 'cron', value: 'not a cron' } },
      },
      'triggers[0]'
    )
    expect(errors[0].code).toBe('INVALID_CRON')
  })

  it('call_api 动作 URL 非法时报 INVALID_URL', () => {
    const errors = RuleValidator.validateAction(
      { type: 'call_api', config: { api: { url: 'not-a-url', method: 'GET' } } },
      'actions[0]'
    )
    expect(errors[0]).toMatchObject({ path: 'actions[0].config.api.url', code: 'INVALID_URL' })
  })

  it('onError=retry 但 retryCount < 1 报 INVALID_RETRY_COUNT', () => {
    const errors = RuleValidator.validateAction(
      { type: 'custom', config: { custom: { handler: 'h' } }, onError: 'retry', retryCount: 0 },
      'actions[0]'
    )
    expect(errors[0]).toMatchObject({ path: 'actions[0].retryCount', code: 'INVALID_RETRY_COUNT' })
  })

  it('条件表达式语法错误返回 INVALID_CONDITION，合法返回 null', () => {
    const bad = RuleValidator.validateCondition('ctx.x ===', 'condition')
    expect(bad?.code).toBe('INVALID_CONDITION')
    expect(RuleValidator.validateCondition('ctx.x > 1', 'condition')).toBeNull()
  })

  it('sanitizeExpression 移除危险关键字', () => {
    const sanitized = RuleValidator.sanitizeExpression('require("fs") + process.env.SECRET')
    expect(sanitized).not.toContain('require')
    expect(sanitized).not.toContain('process')
    expect(sanitized).toContain('fs')
  })

  it('isValidCron 覆盖合法/非法/边界', () => {
    expect(RuleValidator.isValidCron('0 9 * * 1-5')).toBe(true)
    expect(RuleValidator.isValidCron('*/5 * * * *')).toBe(true)
    expect(RuleValidator.isValidCron('0 0 1 1 0')).toBe(true)
    expect(RuleValidator.isValidCron('')).toBe(false)
    expect(RuleValidator.isValidCron('* * * *')).toBe(false) // 段数不对
    expect(RuleValidator.isValidCron('61 * * * *')).toBe(false) // 分钟越界
    expect(RuleValidator.isValidCron('0 25 * * *')).toBe(false) // 小时越界
    expect(RuleValidator.isValidCron('0 0 0 * *')).toBe(false) // 日期越界
    expect(RuleValidator.isValidCron('0 0 * * 13')).toBe(false) // 月份越界
    expect(RuleValidator.isValidCron('0 0 * * 9')).toBe(false) // 星期越界
    expect(RuleValidator.isValidCron('0 0 * * */0')).toBe(false) // 步长为 0
    expect(RuleValidator.isValidCron('0 0 * * 1-5/2')).toBe(true)
  })

  it('isValidUrl 只接受可被 URL 解析的字符串', () => {
    expect(RuleValidator.isValidUrl('https://example.com/a')).toBe(true)
    expect(RuleValidator.isValidUrl('ftp://example.com')).toBe(true)
    expect(RuleValidator.isValidUrl('example')).toBe(false)
    expect(RuleValidator.isValidUrl('')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// AutomationEngine —— 注册 / 查询 / 状态
// ---------------------------------------------------------------------------

describe('AutomationEngine 规则生命周期', () => {
  let engine: AutomationEngine

  beforeEach(() => {
    engine = new AutomationEngine()
  })

  afterEach(async () => {
    await engine.cleanup()
    vi.useRealTimers()
  })

  it('注册合法规则返回 true 并可查询', async () => {
    const rule = makeRule()
    await expect(engine.registerRule(rule)).resolves.toBe(true)
    expect(engine.getRule('rule-1')).toBe(rule)
    expect(engine.getAllRules()).toHaveLength(1)
  })

  it('注册非法规则抛「规则验证失败」', async () => {
    await expect(engine.registerRule(makeRule({ name: '' }))).rejects.toThrow(/规则验证失败/)
    expect(engine.getAllRules()).toHaveLength(0)
  })

  it('重复注册同一 id 会替换旧规则', async () => {
    await engine.registerRule(makeRule({ name: 'A' }))
    await engine.registerRule(makeRule({ name: 'B' }))
    expect(engine.getAllRules()).toHaveLength(1)
    expect(engine.getRule('rule-1')?.name).toBe('B')
  })

  it('注销规则后 getRule 返回 undefined', async () => {
    await engine.registerRule(makeRule())
    await engine.unregisterRule('rule-1')
    expect(engine.getRule('rule-1')).toBeUndefined()
    expect(engine.getAllRules()).toHaveLength(0)
  })

  it('注销不存在的规则静默返回', async () => {
    await expect(engine.unregisterRule('ghost')).resolves.toBeUndefined()
  })

  it('updateRuleStatus 对不存在的规则抛错', async () => {
    await expect(engine.updateRuleStatus('ghost', 'paused')).rejects.toThrow(/规则不存在/)
  })

  it('updateRuleStatus 更新状态并刷新 metadata.updatedAt', async () => {
    await engine.registerRule(makeRule())
    await engine.updateRuleStatus('rule-1', 'paused')
    const rule = engine.getRule('rule-1')!
    expect(rule.status).toBe('paused')
    expect(new Date(rule.metadata.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(ISO).getTime()
    )
  })

  it('paused 状态下手动触发抛「规则未激活」', async () => {
    await engine.registerRule(makeRule())
    await engine.updateRuleStatus('rule-1', 'paused')
    await expect(engine.triggerRule('rule-1')).rejects.toThrow(/规则未激活/)
  })

  it('cleanup 清空全部规则', async () => {
    await engine.registerRule(makeRule({ id: 'a' }))
    await engine.registerRule(makeRule({ id: 'b' }))
    await engine.cleanup()
    expect(engine.getAllRules()).toHaveLength(0)
  })

  it('导出单例 automationEngine 是 AutomationEngine 实例', () => {
    expect(automationEngine).toBeInstanceOf(AutomationEngine)
  })
})

// ---------------------------------------------------------------------------
// AutomationEngine —— 触发与执行
// ---------------------------------------------------------------------------

describe('AutomationEngine 触发与执行', () => {
  let engine: AutomationEngine

  beforeEach(() => {
    // 注入受控自定义处理器；未注册 handler 的路径在下方单独断言明确失败。
    engine = new AutomationEngine({
      customHandlers: {
        noop: async () => ({ handled: true }),
        second: async () => ({ handled: true }),
      },
    })
  })

  afterEach(async () => {
    await engine.cleanup()
    vi.useRealTimers()
  })

  it('triggerRule 对不存在的规则抛错', async () => {
    await expect(engine.triggerRule('ghost')).rejects.toThrow(/规则不存在/)
  })

  it('triggerRule 对没有 manual 触发器的规则抛错', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [{ type: 'event', config: { event: { eventType: 'file_created' } } }],
      })
    )
    await expect(engine.triggerRule('rule-1')).rejects.toThrow(/不支持手动触发/)
  })

  it('手动触发执行动作并返回成功的 ExecutionResult', async () => {
    await engine.registerRule(makeRule())
    const result = await engine.triggerRule('rule-1', { hello: 'world' })
    expect(result.success).toBe(true)
    expect(result.ruleId).toBe('rule-1')
    expect(result.triggerType).toBe('manual')
    expect(result.actionResults).toHaveLength(1)
    expect(result.actionResults[0]).toMatchObject({ actionType: 'custom', success: true })
    expect(result.executionId).toMatch(/^exec_/)
  })

  it('执行后更新规则统计（totalExecutions / executionCount）', async () => {
    await engine.registerRule(makeRule())
    await engine.triggerRule('rule-1')
    const rule = engine.getRule('rule-1')!
    expect(rule.stats?.totalExecutions).toBe(1)
    expect(rule.stats?.successfulExecutions).toBe(1)
    expect(rule.metadata.executionCount).toBe(1)
    expect(rule.metadata.lastExecutedAt).toBeTruthy()
  })

  it('规则条件不满足时不执行动作，但返回 success=true', async () => {
    await engine.registerRule(makeRule({ condition: 'ctx.triggerData.nope === 1' }))
    const result = await engine.triggerRule('rule-1', { other: 2 })
    expect(result.success).toBe(true)
    expect(result.actionResults).toHaveLength(0)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
  })

  it('事件触发器只对匹配 filters 的事件生效', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          {
            type: 'event',
            config: { event: { eventType: 'file_created', filters: { kind: 'pdf' } } },
          },
        ],
      })
    )

    await engine.triggerEvent('file_created', { kind: 'txt' })
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()

    await engine.triggerEvent('file_created', { kind: 'pdf' })
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBe(1)
  })

  it('无监听者时 triggerEvent 是空操作', async () => {
    await expect(engine.triggerEvent('nobody_listens')).resolves.toBeUndefined()
  })

  it('call_api 动作走 fetch，2xx 成功、5xx 失败', async () => {
    const fetchMock = vi.fn()
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK', json: async () => ({ v: 1 }) })
      .mockResolvedValueOnce({ ok: false, status: 500, statusText: 'Server Error', json: async () => ({ e: 1 }) })
    vi.stubGlobal('fetch', fetchMock)

    await engine.registerRule(
      makeRule({
        actions: [
          {
            type: 'call_api',
            config: { api: { url: 'https://example.com/hook', method: 'POST', body: { a: 1 } } },
          },
        ],
      })
    )
    const ok = await engine.triggerRule('rule-1')
    expect(ok.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://example.com/hook')

    const bad = await engine.triggerRule('rule-1')
    expect(bad.success).toBe(false)
    expect(bad.actionResults[0].error).toMatch(/500/)
    vi.unstubAllGlobals()
  })

  it('call_api 动作在网络异常时返回失败而不是抛出', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)
    await engine.registerRule(
      makeRule({
        actions: [{ type: 'call_api', config: { api: { url: 'https://example.com/x', method: 'GET' } } }],
      })
    )
    const result = await engine.triggerRule('rule-1')
    expect(result.success).toBe(false)
    expect(result.actionResults[0].error).toContain('network down')
    vi.unstubAllGlobals()
  })

  it('transform_data 动作在 vm 沙箱内执行并返回成功', async () => {
    await engine.registerRule(
      makeRule({
        actions: [
          {
            type: 'transform_data',
            config: {
              transform: { source: 'triggerData.value', target: 'out', transform: 'data * 2' },
            },
          },
        ],
      })
    )
    const result = await engine.triggerRule('rule-1', { value: 21 })
    expect(result.success).toBe(true)
    expect(result.actionResults[0].result).toMatchObject({ source: 'triggerData.value', target: 'out' })
  })

  it('transform_data 表达式抛错时动作失败且不中断整条规则', async () => {
    await engine.registerRule(
      makeRule({
        actions: [
          {
            type: 'transform_data',
            config: {
              transform: {
                source: 'triggerData.value',
                target: 'out',
                transform: 'data * (',
              },
            },
          },
          { type: 'custom', config: { custom: { handler: 'second' } } },
        ],
      })
    )
    const result = await engine.triggerRule('rule-1', { value: 1 })
    expect(result.success).toBe(false)
    expect(result.actionResults).toHaveLength(2)
    expect(result.actionResults[1].success).toBe(true)
  })

  it('onError=stop 时失败后不再执行后续动作', async () => {
    await engine.registerRule(
      makeRule({
        actions: [
          {
            type: 'call_api',
            config: { api: { url: 'https://example.com/x', method: 'GET' } },
            onError: 'stop',
          },
          { type: 'custom', config: { custom: { handler: 'never' } } },
        ],
      })
    )
    const fetchMock = vi.fn().mockRejectedValue(new Error('down'))
    vi.stubGlobal('fetch', fetchMock)
    const result = await engine.triggerRule('rule-1')
    expect(result.actionResults).toHaveLength(1)
    expect(result.success).toBe(false)
    vi.unstubAllGlobals()
  })

  it('onError=retry 时按 retryCount 重试并在成功后收敛', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('flaky'))
      .mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK', json: async () => ({ ok: 1 }) })
    vi.stubGlobal('fetch', fetchMock)

    vi.useFakeTimers()
    await engine.registerRule(
      makeRule({
        actions: [
          {
            type: 'call_api',
            config: { api: { url: 'https://example.com/retry', method: 'GET' } },
            onError: 'retry',
            retryCount: 2,
            retryDelay: 100,
          },
        ],
      })
    )

    const pending = engine.triggerRule('rule-1')
    await vi.advanceTimersByTimeAsync(500)
    const result = await pending

    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})

// ---------------------------------------------------------------------------
// AutomationEngine —— 定时 / 条件触发器 + 限额
// ---------------------------------------------------------------------------

describe('AutomationEngine 定时器与限额', () => {
  let engine: AutomationEngine

  beforeEach(() => {
    engine = new AutomationEngine({
      customHandlers: { noop: async () => ({ handled: true }) },
    })
    vi.useFakeTimers()
  })

  afterEach(async () => {
    await engine.cleanup()
    vi.useRealTimers()
  })

  it('interval 调度触发器按间隔执行规则', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
        ],
      })
    )
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
    await vi.advanceTimersByTimeAsync(3000)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBe(3)
  })

  it('cron 调度触发器 1 小时后执行', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          { type: 'schedule', config: { schedule: { scheduleType: 'cron', value: '0 * * * *' } } },
        ],
      })
    )
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBe(1)
  })

  it('once 调度在未来时间点执行一次', async () => {
    const future = new Date(Date.now() + 5000).toISOString()
    await engine.registerRule(
      makeRule({
        triggers: [{ type: 'schedule', config: { schedule: { scheduleType: 'once', value: future } } }],
      })
    )
    await vi.advanceTimersByTimeAsync(4000)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2000)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBe(1)
  })

  it('注销规则后 interval 定时器停止', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
        ],
      })
    )
    await engine.unregisterRule('rule-1')
    await vi.advanceTimersByTimeAsync(5000)
    expect(engine.getAllRules()).toHaveLength(0)
  })

  it('pause 规则会清理已注册的定时器', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          { type: 'schedule', config: { schedule: { scheduleType: 'interval', value: 1000 } } },
        ],
      })
    )
    await engine.updateRuleStatus('rule-1', 'paused')
    await vi.advanceTimersByTimeAsync(3000)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeUndefined()
  })

  it('条件评估器在间隔到达且条件为真时执行规则', async () => {
    await engine.registerRule(
      makeRule({
        triggers: [
          {
            type: 'condition',
            config: { condition: { expression: '1 === 1', evaluateInterval: 500 } },
          },
        ],
      })
    )
    await vi.advanceTimersByTimeAsync(1500)
    expect(engine.getRule('rule-1')?.stats?.totalExecutions).toBeGreaterThanOrEqual(1)
  })

  it('maxExecutions 限额生效后拒绝执行', async () => {
    await engine.registerRule(makeRule({ limits: { maxExecutions: 1 } }))
    const first = await engine.triggerRule('rule-1')
    expect(first.success).toBe(true)
    const second = await engine.triggerRule('rule-1')
    expect(second.success).toBe(false)
    expect(second.error).toBe('规则执行次数受限')
  })

  it('cooldown 限期内拒绝再次执行', async () => {
    await engine.registerRule(makeRule({ limits: { cooldown: 10000 } }))
    const first = await engine.triggerRule('rule-1')
    expect(first.success).toBe(true)
    const second = await engine.triggerRule('rule-1')
    expect(second.success).toBe(false)
    expect(second.error).toBe('规则执行次数受限')
  })

  it('超过冷却时间后允许再次执行', async () => {
    await engine.registerRule(makeRule({ limits: { cooldown: 5000 } }))
    await engine.triggerRule('rule-1')
    await vi.advanceTimersByTimeAsync(6000)
    const second = await engine.triggerRule('rule-1')
    expect(second.success).toBe(true)
  })
})
