/**
 * T1126 — EscalationPolicyManager 深水分支补测（新文件）
 *
 * 针对既有 escalation-policy.test.ts 未覆盖的分支：
 * - step.repeat / repeatInterval 重复执行通道（计数未满时再调度）
 * - step 条件在**调度时**不满足 → 直接跳步到下一步（递归 scheduleNextStep）
 * - increase_severity 缺 targetSeverity → 告警日志且不修改等级
 * - trigger_incident 未配置 incidentTrigger → 告警日志
 * - change_channel 动作无专门 case → 走 default 分支告警日志
 * - stopEscalation 对不存在告警的安全性、pause 的定时器清理语义
 * - 条件中的 status 数组/单值、level 数组、custom 谓词
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EscalationPolicyManager } from '../escalation-policy'
import type { PerformanceAlert } from '../alerter'

const NOW = 1700000000000

const makeAlert = (overrides: Partial<PerformanceAlert> = {}): PerformanceAlert => ({
  id: 'alert-1',
  title: 'High CPU usage',
  message: 'CPU above threshold',
  level: 'critical',
  category: 'performance',
  status: 'active',
  source: 'metrics',
  createdAt: NOW,
  updatedAt: NOW,
  occurrenceCount: 1,
  ...overrides,
})

const FIRST_DELAY = 60000

const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await Promise.resolve()
  await Promise.resolve()
}

/** 默认策略（Critical/Error/Warning）会拦截匹配测试，本组用例先全部停用只测自加策略 */
const disableDefaults = (m: EscalationPolicyManager) => {
  for (const pol of m.getPolicies()) m.updatePolicy(pol.id, { active: false })
}

describe('T1126 EscalationPolicyManager 深水分支', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('QUIRK LOCK: 单步 repeat 被 isComplete 守卫挡住，重复执行永不触发', async () => {
    const manager = new EscalationPolicyManager()
    disableDefaults(manager)
    const sent: string[] = []
    manager.setChannelSender(async channel => {
      sent.push(channel)
    })
    manager.addPolicy({
      name: 'Repeater',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [
        {
          id: 'rep',
          name: 'rep',
          delay: 0,
          action: 'notify',
          channels: ['slack'],
          repeat: 3,
          repeatInterval: 30000,
        },
      ],
    })

    manager.startEscalation(makeAlert())
    await advance(FIRST_DELAY)
    expect(sent).toEqual(['slack'])

    // 现状：executeStep 末尾 currentStep++ 后 scheduleNextStep 因无下一步把
    // isComplete 置 true；repeat 回调的守卫 !isComplete 挡住重复执行。
    // 即使推进多个 repeatInterval 也只发一次。锁定此怪癖（只锁不改）。
    await advance(30000)
    await advance(60000)
    expect(sent).toEqual(['slack'])

    const state = manager.getEscalationState('alert-1')!
    expect(state.isComplete).toBe(true)
    expect(state.actions.filter(a => a.stepId === 'rep' && a.result === 'success')).toHaveLength(1)
  })

  it('调度时步骤条件不满足则直接跳步到下一步执行', async () => {
    const manager = new EscalationPolicyManager()
    const sent: string[] = []
    manager.setChannelSender(async channel => {
      sent.push(channel)
    })
    manager.addPolicy({
      name: 'SkipAtSchedule',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [
        {
          id: 'never',
          name: 'never',
          delay: 0,
          action: 'notify',
          channels: ['never-channel'],
          condition: { minOccurrences: 99 },
        },
        {
          id: 'real',
          name: 'real',
          delay: 0,
          action: 'notify',
          channels: ['real-channel'],
        },
      ],
    })

    manager.startEscalation(makeAlert({ occurrenceCount: 1 }))
    await advance(FIRST_DELAY)

    // 第一步在调度阶段被跳过，未产生动作记录；直接执行第二步
    expect(sent).toEqual(['real-channel'])
    const state = manager.getEscalationState('alert-1')!
    expect(state.actions.map(a => a.stepId)).toEqual(['real'])
  })

  it('increase_severity 缺 targetSeverity 时仅告警日志、不修改等级', async () => {
    const manager = new EscalationPolicyManager()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    manager.addPolicy({
      name: 'NoTarget',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [{ id: 'bump', name: 'bump', delay: 0, action: 'increase_severity' }],
    })

    const alert = makeAlert()
    manager.startEscalation(alert)
    await advance(FIRST_DELAY)

    expect(alert.level).toBe('critical')
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('targetSeverity'))
  })

  it('trigger_incident 未配置触发器时仅告警日志', async () => {
    const manager = new EscalationPolicyManager()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    manager.addPolicy({
      name: 'NoTrigger',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [{ id: 'trig', name: 'trig', delay: 0, action: 'trigger_incident' }],
    })

    manager.setChannelSender(async () => {})
    manager.startEscalation(makeAlert())
    await advance(FIRST_DELAY)

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('No incident trigger configured'))
  })

  it('change_channel 动作无专门执行器，走 default 分支告警日志', async () => {
    const manager = new EscalationPolicyManager()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    manager.addPolicy({
      name: 'ChangeChannel',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [{ id: 'cc', name: 'cc', delay: 0, action: 'change_channel' }],
    })

    manager.setChannelSender(async () => {})
    manager.startEscalation(makeAlert())
    await advance(FIRST_DELAY)

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unknown action'))
    const state = manager.getEscalationState('alert-1')!
    // default 分支仅 warn，动作仍记为 success 并推进
    expect(state.actions[0].result).toBe('success')
  })

  it('stopEscalation 对不存在的告警安全无操作', () => {
    const manager = new EscalationPolicyManager()
    expect(() => manager.stopEscalation('does-not-exist')).not.toThrow()
  })

  it('重复 startEscalation 返回同一状态对象且不重置步骤', async () => {
    const manager = new EscalationPolicyManager()
    manager.setChannelSender(async () => {})

    const first = manager.startEscalation(makeAlert())
    const second = manager.startEscalation(makeAlert())
    expect(second).toBe(first)

    await advance(FIRST_DELAY)
    expect(first!.actions).toHaveLength(1)
  })

  it('条件匹配：level 数组与 status 数组多值任一命中即匹配', () => {
    const manager = new EscalationPolicyManager()
    disableDefaults(manager)
    manager.addPolicy({
      name: 'Multi',
      active: true,
      priority: 600,
      matchConditions: [
        { level: ['error', 'warning'], status: ['active', 'acknowledged'] },
      ],
      steps: [{ id: 's', name: 's', delay: 0, action: 'notify', channels: ['slack'] }],
    })

    expect(manager.startEscalation(makeAlert({ level: 'error', status: 'active' }))).not.toBeNull()
    expect(
      manager.startEscalation(makeAlert({ id: 'a2', level: 'critical', status: 'active' }))
    ).toBeNull()
  })

  it('条件匹配：custom 谓词为 false 时不匹配', () => {
    const manager = new EscalationPolicyManager()
    disableDefaults(manager)
    manager.addPolicy({
      name: 'Custom',
      active: true,
      priority: 600,
      matchConditions: [{ level: 'critical', custom: a => a.title.includes('Memory') }],
      steps: [{ id: 's', name: 's', delay: 0, action: 'notify', channels: ['slack'] }],
    })

    expect(manager.startEscalation(makeAlert())).toBeNull()
    expect(
      manager.startEscalation(makeAlert({ id: 'a2', title: 'Memory leak detected' }))
    ).not.toBeNull()
  })

  it('notify 未显式给 channels 时回退到 defaultChannels', async () => {
    const manager = new EscalationPolicyManager()
    const sent: string[] = []
    manager.setChannelSender(async channel => {
      sent.push(channel)
    })
    manager.addPolicy({
      name: 'DefaultChan',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [{ id: 'n', name: 'n', delay: 0, action: 'notify' }],
    })

    manager.startEscalation(makeAlert())
    await advance(FIRST_DELAY)

    expect(sent).toEqual(['dashboard'])
  })

  it('send_reminder 未给 message 时使用默认提醒文案（含告警标题）', async () => {
    const manager = new EscalationPolicyManager()
    const sent: Array<{ channel: string; message?: string }> = []
    manager.setChannelSender(async (channel, _alert, message) => {
      sent.push({ channel, message })
    })
    manager.addPolicy({
      name: 'Reminder',
      active: true,
      priority: 500,
      matchConditions: [{ level: 'critical' }],
      steps: [{ id: 'r', name: 'r', delay: 0, action: 'send_reminder' }],
    })

    manager.startEscalation(makeAlert())
    await advance(FIRST_DELAY)

    expect(sent[0].channel).toBe('dashboard')
    expect(sent[0].message).toContain('High CPU usage')
  })
})
