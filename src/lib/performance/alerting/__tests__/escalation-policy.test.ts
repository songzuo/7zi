/**
 * T522-performance-rootcause
 * EscalationPolicyManager 单元测试 —— 覆盖策略增删改查、条件匹配、等级推进、终止条件与统计。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  EscalationPolicyManager,
  type EscalationPolicy,
} from '../escalation-policy'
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

/**
 * 首个步骤 delay 字段为 0，实现里是 `step.delay || options.defaultDelay`，
 * 0 属于 falsy，因此实际按 defaultDelay(60s) 调度。测试按真实行为推进时钟。
 */
const FIRST_DELAY = 60000

/** 推进假时钟并冲刷微任务，让 async 的 executeStep 走完 */
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await Promise.resolve()
  await Promise.resolve()
}

describe('EscalationPolicyManager', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ==========================================================================
  // 策略管理
  // ==========================================================================
  describe('策略管理', () => {
    it('构造时注册 critical / error / warning 三条默认策略', () => {
      const manager = new EscalationPolicyManager()
      const policies = manager.getPolicies()

      expect(policies).toHaveLength(3)
      expect(policies.map(p => p.name)).toEqual([
        'Critical Alert Escalation',
        'Error Alert Escalation',
        'Warning Alert Escalation',
      ])
    })

    it('getPolicies 按 priority 降序返回', () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Highest',
        active: true,
        priority: 999,
        matchConditions: [{ level: 'critical' }],
        steps: [],
      })

      const priorities = manager.getPolicies().map(p => p.priority)
      expect(priorities).toEqual([...priorities].sort((a, b) => b - a))
      expect(manager.getPolicies()[0].name).toBe('Highest')
    })

    it('addPolicy 生成唯一 id 并记录创建/更新时间', () => {
      const manager = new EscalationPolicyManager()
      const policy = manager.addPolicy({
        name: 'Custom',
        active: true,
        priority: 10,
        matchConditions: [{ level: 'info' }],
        steps: [],
      })

      expect(policy.id).toMatch(/^policy-/)
      expect(policy.createdAt).toBe(NOW)
      expect(policy.updatedAt).toBe(NOW)
      expect(manager.getPolicy(policy.id)).toBeDefined()
    })

    it('updatePolicy 更新字段并刷新 updatedAt', () => {
      const manager = new EscalationPolicyManager()
      const policy = manager.addPolicy({
        name: 'Custom',
        active: true,
        priority: 10,
        matchConditions: [{ level: 'info' }],
        steps: [],
      })

      vi.setSystemTime(NOW + 5000)
      const updated = manager.updatePolicy(policy.id, { priority: 50, active: false })

      expect(updated!.priority).toBe(50)
      expect(updated!.active).toBe(false)
      expect(updated!.updatedAt).toBe(NOW + 5000)
      expect(manager.getPolicy(policy.id)!.priority).toBe(50)
    })

    it('updatePolicy 对不存在的策略返回 null', () => {
      const manager = new EscalationPolicyManager()
      expect(manager.updatePolicy('nope', { priority: 1 })).toBeNull()
    })

    it('removePolicy 返回删除结果并真正移除策略', () => {
      const manager = new EscalationPolicyManager()
      const policy = manager.addPolicy({
        name: 'Temp',
        active: true,
        priority: 10,
        matchConditions: [{ level: 'info' }],
        steps: [],
      })

      expect(manager.removePolicy(policy.id)).toBe(true)
      expect(manager.getPolicy(policy.id)).toBeUndefined()
      expect(manager.removePolicy(policy.id)).toBe(false)
    })
  })

  // ==========================================================================
  // 条件匹配
  // ==========================================================================
  describe('条件匹配', () => {
    it('无匹配策略时 startEscalation 返回 null', () => {
      const manager = new EscalationPolicyManager()
      const state = manager.startEscalation(makeAlert({ level: 'info' }))

      expect(state).toBeNull()
      expect(manager.getEscalationState('alert-1')).toBeUndefined()
    })

    it('inactive 的策略不参与匹配', () => {
      const manager = new EscalationPolicyManager()
      manager.updatePolicy(
        manager.getPolicies().find(p => p.name === 'Critical Alert Escalation')!.id,
        { active: false }
      )

      expect(manager.startEscalation(makeAlert({ level: 'critical' }))).toBeNull()
    })

    it('category / source / status 条件不匹配时不升级', () => {
      const manager = new EscalationPolicyManager()
      const policy = manager.addPolicy({
        name: 'Only availability from db',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'info', category: 'availability', source: 'db' }],
        steps: [],
      })
      expect(policy).toBeDefined()

      expect(
        manager.startEscalation(makeAlert({ level: 'info', category: 'performance', source: 'metrics' }))
      ).toBeNull()
      expect(
        manager.startEscalation(
          makeAlert({ id: 'alert-2', level: 'info', category: 'availability', source: 'db' })
        )
      ).not.toBeNull()
    })

    it('minOccurrences / maxOccurrences 条件生效', () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Frequent only',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'info', minOccurrences: 3 }],
        steps: [],
      })

      expect(manager.startEscalation(makeAlert({ level: 'info', occurrenceCount: 2 }))).toBeNull()
      expect(
        manager.startEscalation(makeAlert({ id: 'alert-2', level: 'info', occurrenceCount: 3 }))
      ).not.toBeNull()
    })

    it('maxOccurrences 超限时不再匹配', () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Rare only',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'info', maxOccurrences: 2 }],
        steps: [],
      })

      expect(manager.startEscalation(makeAlert({ level: 'info', occurrenceCount: 5 }))).toBeNull()
    })

    it('custom 谓词为假时不匹配', () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Custom predicate',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'info', custom: a => a.occurrenceCount > 10 }],
        steps: [],
      })

      expect(manager.startEscalation(makeAlert({ level: 'info', occurrenceCount: 1 }))).toBeNull()
      expect(
        manager.startEscalation(makeAlert({ id: 'alert-2', level: 'info', occurrenceCount: 11 }))
      ).not.toBeNull()
    })

    it('重复 startEscalation 返回同一状态不重复创建', () => {
      const manager = new EscalationPolicyManager()
      const first = manager.startEscalation(makeAlert())
      const second = manager.startEscalation(makeAlert())

      expect(first).toBe(second)
      expect(manager.getEscalationStats().totalEscalations).toBe(1)
    })
  })

  // ==========================================================================
  // 等级推进
  // ==========================================================================
  describe('等级推进', () => {
    it('首个步骤在 defaultDelay 后执行 notify 并推送到多个渠道', async () => {
      const manager = new EscalationPolicyManager()
      const sent: Array<{ channel: string; message?: string }> = []
      manager.setChannelSender(async (channel, _alert, message) => {
        sent.push({ channel, message })
      })

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)

      expect(sent.map(s => s.channel)).toEqual(['dashboard', 'slack'])
      const state = manager.getEscalationState('alert-1')!
      expect(state.actions).toHaveLength(1)
      expect(state.actions[0].result).toBe('success')
      expect(state.actions[0].stepId).toBe('critical-step-1')
      expect(state.currentStep).toBe(1)
    })

    it('到达 5 分钟延迟后推进到第二步并发送带消息的提醒', async () => {
      const manager = new EscalationPolicyManager()
      const sent: Array<{ channel: string; message?: string }> = []
      manager.setChannelSender(async (channel, _alert, message) => {
        sent.push({ channel, message })
      })

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)
      expect(sent).toHaveLength(2)

      await advance(300000)
      expect(sent.map(s => s.channel)).toEqual(['dashboard', 'slack', 'email', 'slack'])
      expect(sent[2].message).toContain('not acknowledged within 5 minutes')

      const state = manager.getEscalationState('alert-1')!
      expect(state.currentStep).toBe(2)
      expect(state.actions).toHaveLength(2)
    })

    it('推进到第三步时触发 incident', async () => {
      const manager = new EscalationPolicyManager()
      const triggered: string[] = []
      manager.setChannelSender(async () => {})
      manager.setIncidentTrigger(async alert => {
        triggered.push(alert.id)
      })

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)
      await advance(300000)
      await advance(900000)

      expect(triggered).toEqual(['alert-1'])
      const state = manager.getEscalationState('alert-1')!
      expect(state.actions.some(a => a.action === 'trigger_incident')).toBe(true)
    })

    it('步骤未到时间不推进', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {})

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)
      await advance(299999)

      const state = manager.getEscalationState('alert-1')!
      expect(state.currentStep).toBe(1)
      expect(state.actions).toHaveLength(1)
    })

    it('increase_severity 步骤提升告警等级', async () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Severity bump',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'warning' }],
        steps: [
          {
            id: 'bump',
            name: 'bump',
            delay: 0,
            action: 'increase_severity',
            targetSeverity: 'critical',
          },
        ],
      })
      manager.setChannelSender(async () => {})

      const alert = makeAlert({ level: 'warning' })
      manager.startEscalation(alert)
      await advance(FIRST_DELAY)

      expect(alert.level).toBe('critical')
      expect(alert.updatedAt).toBe(NOW + FIRST_DELAY)
    })

    it('send_reminder 步骤向 dashboard 发送提醒消息', async () => {
      const manager = new EscalationPolicyManager()
      const sent: Array<{ channel: string; message?: string }> = []
      manager.setChannelSender(async (channel, _alert, message) => {
        sent.push({ channel, message })
      })

      manager.startEscalation(makeAlert({ level: 'error' }))
      await advance(FIRST_DELAY)
      await advance(900000)

      expect(sent.some(s => s.message === 'Error alert not acknowledged. Please review.')).toBe(true)
    })

    it('autoEscalate 为 false 时不自动执行任何步骤', async () => {
      const manager = new EscalationPolicyManager({ autoEscalate: false })
      const send = vi.fn(async () => {})
      manager.setChannelSender(send)

      const state = manager.startEscalation(makeAlert())
      await advance(600000)

      expect(state).not.toBeNull()
      expect(state!.actions).toHaveLength(0)
      expect(send).not.toHaveBeenCalled()
    })
  })

  // ==========================================================================
  // 终止条件
  // ==========================================================================
  describe('终止条件', () => {
    it('告警已被处理时跳过步骤并结束升级', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {})
      manager.setOnAlertUpdate(async () => makeAlert({ status: 'acknowledged' }))

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)

      const state = manager.getEscalationState('alert-1')!
      expect(state.actions[0].result).toBe('skipped')
      expect(state.actions[0].message).toContain('acknowledged')
      expect(state.isComplete).toBe(true)
    })

    it('步骤条件在执行时不满足则跳过该步并继续下一步', async () => {
      const manager = new EscalationPolicyManager()
      const sent: string[] = []
      manager.setChannelSender(async channel => {
        sent.push(channel)
      })
      // 调度时 occurrenceCount=5 满足条件；执行时 onAlertUpdate 把它降到 1，条件不再满足
      manager.setOnAlertUpdate(async () => makeAlert({ status: 'active', occurrenceCount: 1 }))

      manager.addPolicy({
        name: 'Conditional',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 'cond-step',
            name: 'cond',
            delay: 0,
            action: 'notify',
            channels: ['slack'],
            condition: { minOccurrences: 5 },
          },
        ],
      })

      manager.startEscalation(makeAlert({ occurrenceCount: 5 }))
      await advance(FIRST_DELAY)

      const state = manager.getEscalationState('alert-1')!
      expect(state.actions[0].result).toBe('skipped')
      expect(state.actions[0].message).toBe('Condition not met')
      expect(sent).toEqual([])
    })

    it('步骤链走完后标记为 isComplete', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {})
      manager.addPolicy({
        name: 'Single step',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'only', name: 'only', delay: 0, action: 'notify', channels: ['slack'] }],
      })

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)

      const state = manager.getEscalationState('alert-1')!
      expect(state.isComplete).toBe(true)
      expect(state.currentStep).toBe(1)
    })

    it('auto_acknowledge 将告警置为 acknowledged 并暂停升级', async () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Auto ack',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'ack', name: 'ack', delay: 0, action: 'auto_acknowledge' }],
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await advance(FIRST_DELAY)

      expect(alert.status).toBe('acknowledged')
      expect(alert.acknowledgedBy).toBe('system')
      const state = manager.getEscalationState('alert-1')!
      expect(state.isPaused).toBe(true)
      expect(state.pauseReason).toBe('Auto-acknowledged')
    })

    it('auto_resolve 将告警置为 resolved 并移除升级状态', async () => {
      const manager = new EscalationPolicyManager()
      manager.addPolicy({
        name: 'Auto resolve',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'res', name: 'res', delay: 0, action: 'auto_resolve' }],
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await advance(FIRST_DELAY)

      expect(alert.status).toBe('resolved')
      expect(alert.resolvedAt).toBe(NOW + FIRST_DELAY)
      expect(manager.getEscalationState('alert-1')).toBeUndefined()
    })

    it('超过 maxEscalationTime 后结束升级，不再排后续步骤', async () => {
      const manager = new EscalationPolicyManager({ maxEscalationTime: 1000 })
      const sent: string[] = []
      manager.setChannelSender(async channel => {
        sent.push(channel)
      })
      manager.addPolicy({
        name: 'Slow',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [
          { id: 's1', name: 's1', delay: 5000, action: 'notify', channels: ['slack'] },
          { id: 's2', name: 's2', delay: 5000, action: 'notify', channels: ['email'] },
        ],
      })

      manager.startEscalation(makeAlert())
      // 第一步在 5s 执行；此时 elapsed=5000 已超过 maxEscalationTime=1000 → 结束
      await advance(6000)

      const state = manager.getEscalationState('alert-1')!
      expect(state.isComplete).toBe(true)
      expect(state.actions).toHaveLength(1)
      expect(sent).toEqual(['slack'])

      // 第二步不应再被调度
      await advance(10000)
      expect(sent).toEqual(['slack'])
      expect(state.actions).toHaveLength(1)
    })

    it('stopEscalation 清除状态与定时器', async () => {
      const manager = new EscalationPolicyManager()
      const send = vi.fn(async () => {})
      manager.setChannelSender(send)

      manager.startEscalation(makeAlert())
      manager.stopEscalation('alert-1')
      await advance(600000)

      expect(manager.getEscalationState('alert-1')).toBeUndefined()
      expect(send).not.toHaveBeenCalled()
    })

    it('pauseEscalation 暂停后不再触发任何步骤', async () => {
      const manager = new EscalationPolicyManager()
      const send = vi.fn(async () => {})
      manager.setChannelSender(send)

      manager.startEscalation(makeAlert())
      expect(manager.pauseEscalation('alert-1', 'manual')).toBe(true)
      await advance(600000)

      const state = manager.getEscalationState('alert-1')!
      expect(state.isPaused).toBe(true)
      expect(state.pauseReason).toBe('manual')
      expect(state.actions).toHaveLength(0)
    })

    it('pauseEscalation / resumeEscalation 对未知告警返回 false', () => {
      const manager = new EscalationPolicyManager()
      expect(manager.pauseEscalation('missing')).toBe(false)
      expect(manager.resumeEscalation('missing')).toBe(false)
    })

    it('resumeEscalation 恢复后清除暂停标记', () => {
      const manager = new EscalationPolicyManager()
      manager.startEscalation(makeAlert())
      manager.pauseEscalation('alert-1', 'manual')

      expect(manager.resumeEscalation('alert-1')).toBe(true)
      const state = manager.getEscalationState('alert-1')!
      expect(state.isPaused).toBe(false)
      expect(state.pauseReason).toBeUndefined()
    })

    it('渠道发送失败时动作记为 failed 且不抛出', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {
        throw new Error('channel down')
      })
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      manager.startEscalation(makeAlert())
      await advance(FIRST_DELAY)

      const state = manager.getEscalationState('alert-1')!
      expect(state.actions[0].result).toBe('failed')
      expect(state.actions[0].message).toContain('channel down')
      expect(errorSpy).toHaveBeenCalled()
    })
  })

  // ==========================================================================
  // 统计
  // ==========================================================================
  describe('统计', () => {
    it('无升级时统计全为 0', () => {
      const manager = new EscalationPolicyManager()
      const stats = manager.getEscalationStats()

      expect(stats.totalEscalations).toBe(0)
      expect(stats.activeEscalations).toBe(0)
      expect(stats.completedEscalations).toBe(0)
      expect(stats.pausedEscalations).toBe(0)
      expect(stats.avgStepsPerEscalation).toBe(0)
    })

    it('统计按策略分组并计算平均步数', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {})

      manager.startEscalation(makeAlert({ id: 'a1' }))
      await advance(FIRST_DELAY)
      manager.startEscalation(makeAlert({ id: 'a2' }))
      await advance(FIRST_DELAY)

      const stats = manager.getEscalationStats()
      expect(stats.totalEscalations).toBe(2)
      expect(stats.avgStepsPerEscalation).toBe(1)
      const policyCounts = Object.values(stats.byPolicy)
      expect(policyCounts.reduce((a, b) => a + b, 0)).toBe(2)
    })

    it('统计区分完成与暂停的升级', async () => {
      const manager = new EscalationPolicyManager()
      manager.setChannelSender(async () => {})

      manager.startEscalation(makeAlert({ id: 'a1' }))
      await advance(FIRST_DELAY)
      manager.pauseEscalation('a1', 'manual')
      manager.startEscalation(makeAlert({ id: 'a2' }))
      await advance(FIRST_DELAY)

      const stats = manager.getEscalationStats()
      expect(stats.pausedEscalations).toBe(1)
      expect(stats.activeEscalations).toBe(1)
      expect(stats.totalEscalations).toBe(2)
    })
  })
})
