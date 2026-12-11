/**
 * T522-performance-rootcause
 * 补充用例 —— 覆盖告警域剩余的「降级分支 / 缺省动作 / 未配置回调」路径，
 * 以及归因域剩余的严重度分级分支与未覆盖的建议模板。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EscalationPolicyManager } from '../escalation-policy'
import { APITracker } from '../../root-cause-analysis/api-tracker'
import { DatabaseTracker } from '../../root-cause-analysis/database-tracker'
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

describe('告警域补充用例', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('EscalationPolicyManager 降级与缺省路径', () => {
    it('未知 action 只打印告警不影响其它步骤', async () => {
      const manager = new EscalationPolicyManager()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      manager.addPolicy({
        name: 'Unknown action',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'weird', name: 'weird', delay: 0, action: 'not-a-real-action' as never }],
      })

      manager.startEscalation(makeAlert())
      await vi.advanceTimersByTimeAsync(60000)
      await Promise.resolve()

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Unknown action: not-a-real-action')
      )
      const state = manager.getEscalationState('alert-1')!
      expect(state.actions).toHaveLength(1)
      expect(state.actions[0].result).toBe('success')
    })

    it('increase_severity 缺少 targetSeverity 时不改变告警等级', async () => {
      const manager = new EscalationPolicyManager()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      manager.addPolicy({
        name: 'No target',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'bump', name: 'bump', delay: 0, action: 'increase_severity' }],
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await vi.advanceTimersByTimeAsync(60000)
      await Promise.resolve()

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('requires targetSeverity')
      )
      expect(alert.level).toBe('critical')
    })

    it('未配置 incidentTrigger 时触发 incident 只打印告警', async () => {
      const manager = new EscalationPolicyManager()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      manager.addPolicy({
        name: 'No trigger',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'inc', name: 'inc', delay: 0, action: 'trigger_incident' }],
      })

      manager.startEscalation(makeAlert())
      await vi.advanceTimersByTimeAsync(60000)
      await Promise.resolve()

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('No incident trigger configured')
      )
    })

    it('notify 步骤未指定 channels 时回落到默认渠道', async () => {
      const manager = new EscalationPolicyManager()
      const sent: string[] = []
      manager.setChannelSender(async channel => {
        sent.push(channel)
      })
      manager.addPolicy({
        name: 'Default channels',
        active: true,
        priority: 500,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 'n', name: 'n', delay: 0, action: 'notify' }],
      })

      manager.startEscalation(makeAlert())
      await vi.advanceTimersByTimeAsync(60000)
      await Promise.resolve()

      expect(sent).toEqual(['dashboard'])
    })
  })

  describe('APITracker 剩余分支', () => {
    const base = { endpoint: '/api/x', method: 'GET' as const, duration: 100, statusCode: 200 }

    it('请求体超过上限时标记 large-payload', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...base, payloadSize: 2 * 1024 * 1024 })

      expect(req.issues).toContain('large-payload')
    })

    it('平均请求体大小只统计 payloadSize（responseSize 不计入）', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, payloadSize: 1000 })
      tracker.trackRequest({ ...base, payloadSize: 3000 })
      tracker.trackRequest({ ...base, responseSize: 99999 })

      expect(tracker.analyze().requestStatistics.averagePayloadSize).toBe(2000)
    })
  })

  describe('DatabaseTracker 剩余分支', () => {
    const base = { query: 'SELECT id FROM users', duration: 50, operation: 'SELECT' as const, table: 'users' }

    it('慢查询的平均耗时超过 5s 时严重度分被追加提升', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...base, duration: 6000 })

      const issue = tracker.analyze().criticalIssues.find(i => i.type === 'slow-query')!
      expect(issue).toBeDefined()
      expect(issue.severity.level).toBe('medium')
      expect(issue.severity.score).toBeGreaterThan(50)
    })

    it('lock-wait 建议归到 lock-wait 类型的优化模板', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({
        ...base,
        duration: 6000,
        executionPlan: {
          scanType: 'range',
          scanCount: 1,
          filterCost: 0.1,
          estimatedRows: 10,
        },
      })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'lock-wait')!
      expect(rec).toBeDefined()
      expect(rec.title).toBeTypeOf('string')
    })
  })
})
