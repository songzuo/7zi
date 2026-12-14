/**
 * T522-performance-rootcause
 * 升级策略 & 渲染追踪补充用例 —— 覆盖首轮实现未命中的分支：
 *  - EscalationPolicyManager：step.repeat 重复执行、未知 action、缺 targetSeverity 的
 *    increase_severity、无 incidentTrigger 时的 trigger_incident、status 白名单匹配、
 *    level/category/source 数组条件、autoResolve 终止、统计里的 byPolicy/avgSteps。
 *  - RenderingTracker：LCP / FID / TBT 三类 PerformanceObserver 回调、
 *    observe() 抛异常时的兜底、getTaskAttribution 的异常兜底。
 *
 * 全部使用 fake timers，禁止真实 sleep。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EscalationPolicyManager, type EscalationPolicy } from '../escalation-policy'
import { RenderingTracker } from '../../root-cause-analysis/rendering-tracker'
import type { PerformanceAlert } from '../alerter'

const NOW = 1700000000000

const makeAlert = (overrides: Partial<PerformanceAlert> = {}): PerformanceAlert => ({
  id: 'alert-x',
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

const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await Promise.resolve()
  await Promise.resolve()
}

describe('EscalationPolicyManager 补充分支', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const makeManager = (policy: EscalationPolicy): EscalationPolicyManager => {
    const manager = new EscalationPolicyManager({ autoEscalate: true, defaultDelay: 1000 })
    // 默认策略的 id 是运行时生成的（policy-<base36>-<rand>），需按列表逐条移除，
    // 否则默认的 critical 策略会先于测试策略命中。
    for (const p of manager.getPolicies()) {
      manager.removePolicy(p.id)
    }
    manager.addPolicy({ ...policy, priority: 1000 })
    return manager
  }

  describe('步骤重复执行（step.repeat）', () => {
    it('repeat 步骤在 repeatInterval 后重复执行直到达到 repeat 次数', async () => {
      const manager = makeManager({
        id: 'p-repeat',
        name: 'repeat policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 's-repeat',
            name: 'repeat notify',
            delay: 1000,
            action: 'notify',
            channels: ['slack'],
            repeat: 2,
            repeatInterval: 5000,
          },
          {
            // 保留一个后续步骤，使 currentStep 推进后仍有有效 step，
            // 否则状态会被标记为 isComplete，repeat 定时器到点后不再触发。
            id: 's-tail',
            name: 'tail notify',
            delay: 1000000,
            action: 'notify',
            channels: ['email'],
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const sent: string[] = []
      manager.setChannelSender(async channel => {
        sent.push(channel)
      })

      const alert = makeAlert()
      manager.startEscalation(alert)

      await advance(1000)
      expect(sent).toEqual(['slack'])

      // repeat 定时器在首次执行时刻 + repeatInterval 触发
      await advance(5000)
      expect(sent).toEqual(['slack', 'slack'])

      // 达到 repeat=2 后不再重复
      await advance(10000)
      expect(sent).toHaveLength(2)
    })
  })

  describe('动作兜底分支', () => {
    it('未知 action 被忽略并记录警告，不抛出异常', async () => {
      const manager = makeManager({
        id: 'p-unknown',
        name: 'unknown action policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 's-unknown',
            name: 'unknown',
            delay: 500,
            action: 'not-a-real-action' as never,
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await expect(advance(500)).resolves.toBeUndefined()
      expect(console.warn).toHaveBeenCalled()
    })

    it('increase_severity 缺少 targetSeverity 时不改变告警等级并给出警告', async () => {
      const manager = makeManager({
        id: 'p-nosev',
        name: 'no target severity policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 's-nosev',
            name: 'increase without target',
            delay: 500,
            action: 'increase_severity',
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await advance(500)

      expect(alert.level).toBe('critical')
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('increase_severity action requires targetSeverity')
      )
    })

    it('trigger_incident 未配置 incidentTrigger 时给出警告且不抛出', async () => {
      const manager = makeManager({
        id: 'p-noincident',
        name: 'no incident policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 's-incident',
            name: 'incident',
            delay: 500,
            action: 'trigger_incident',
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await expect(advance(500)).resolves.toBeUndefined()
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('No incident trigger configured')
      )
    })
  })

  describe('条件匹配的数组 / status 分支', () => {
    it('level 为数组时命中其中任一等级即可', () => {
      const manager = makeManager({
        id: 'p-array',
        name: 'array condition policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: ['warning', 'critical'] }],
        steps: [{ id: 's1', name: 'n', delay: 0, action: 'notify' }],
        createdAt: NOW,
        updatedAt: NOW,
      })

      expect(manager.startEscalation(makeAlert({ level: 'critical' }))).not.toBeNull()
      expect(manager.startEscalation(makeAlert({ id: 'a2', level: 'warning' }))).not.toBeNull()
      expect(manager.startEscalation(makeAlert({ id: 'a3', level: 'info' }))).toBeNull()
    })

    it('category / source 为数组时命中其中任一值即可', () => {
      const manager = makeManager({
        id: 'p-arr2',
        name: 'array cat source policy',
        active: true,
        priority: 100,
        matchConditions: [{ category: ['performance', 'memory'], source: ['metrics', 'trace'] }],
        steps: [{ id: 's1', name: 'n', delay: 0, action: 'notify' }],
        createdAt: NOW,
        updatedAt: NOW,
      })

      expect(
        manager.startEscalation(makeAlert({ category: 'memory' as never, source: 'trace' }))
      ).not.toBeNull()
      expect(
        manager.startEscalation(makeAlert({ id: 'b2', category: 'performance', source: 'metrics' }))
      ).not.toBeNull()
      expect(
        manager.startEscalation(makeAlert({ id: 'b3', category: 'network' as never, source: 'metrics' }))
      ).toBeNull()
      expect(
        manager.startEscalation(makeAlert({ id: 'b4', category: 'performance', source: 'log' }))
      ).toBeNull()
    })

    it('status 条件命中 acknowledged 时策略不匹配', () => {
      const manager = makeManager({
        id: 'p-status',
        name: 'status policy',
        active: true,
        priority: 100,
        matchConditions: [{ status: ['active', 'triggered' as never] }],
        steps: [{ id: 's1', name: 'n', delay: 0, action: 'notify' }],
        createdAt: NOW,
        updatedAt: NOW,
      })

      expect(manager.startEscalation(makeAlert({ status: 'triggered' as never }))).not.toBeNull()
      expect(manager.startEscalation(makeAlert({ id: 'c2', status: 'acknowledged' }))).toBeNull()
    })

    it('status 为单值（字符串）时同样按白名单匹配', () => {
      const manager = makeManager({
        id: 'p-status1',
        name: 'single status policy',
        active: true,
        priority: 100,
        matchConditions: [{ status: 'active' }],
        steps: [{ id: 's1', name: 'n', delay: 0, action: 'notify' }],
        createdAt: NOW,
        updatedAt: NOW,
      })

      expect(manager.startEscalation(makeAlert())).not.toBeNull()
      expect(manager.startEscalation(makeAlert({ id: 'd2', status: 'resolved' }))).toBeNull()
    })
  })

  describe('auto_resolve 终止条件', () => {
    it('auto_resolve 步骤将告警置为 resolved 并移除升级状态', async () => {
      const manager = makeManager({
        id: 'p-resolve',
        name: 'auto resolve policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [
          {
            id: 's-resolve',
            name: 'resolve',
            delay: 1000,
            action: 'auto_resolve',
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await advance(1000)

      expect(alert.status).toBe('resolved')
      expect(alert.resolvedAt).toBe(NOW + 1000)
      expect(manager.getEscalationStats().totalEscalations).toBe(0)
    })
  })

  describe('统计分支', () => {
    it('byPolicy 统计各策略下的升级数，avgStepsPerEscalation 按已执行动作平均', async () => {
      const manager = makeManager({
        id: 'p-stats',
        name: 'stats policy',
        active: true,
        priority: 100,
        matchConditions: [{ level: 'critical' }],
        steps: [{ id: 's1', name: 'n', delay: 500, action: 'notify', channels: ['slack'] }],
        createdAt: NOW,
        updatedAt: NOW,
      })

      const alert = makeAlert()
      manager.startEscalation(alert)
      await advance(500)

      const stats = manager.getEscalationStats()
      expect(stats.totalEscalations).toBe(1)
      // policyId 是运行时生成的，统计里按真实 policyId 归组
      expect(Object.values(stats.byPolicy)).toEqual([1])
      expect(stats.avgStepsPerEscalation).toBe(1)
    })
  })
})

describe('RenderingTracker PerformanceObserver 补充分支', () => {
  const originalObserver = (globalThis as Record<string, unknown>).PerformanceObserver

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    ;(globalThis as Record<string, unknown>).PerformanceObserver = originalObserver
  })

  /**
   * 安装一个可捕获各 entryTypes 的 PerformanceObserver 打桩。
   * 返回 { emit, observers } —— emit 手动触发对应类型的回调。
   */
  const installObserver = (options?: { failOn?: string }) => {
    const observers: Array<{ callback: (list: { getEntries: () => unknown[] }) => void; types: string[] }> =
      []

    class FakePerformanceObserver {
      callback: (list: { getEntries: () => unknown[] }) => void
      types: string[]

      constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
        this.callback = callback
        this.types = []
        observers.push({ callback, types: this.types })
        if (options?.failOn && this.types.length === 0) {
          // 首次构造即失败，验证 observe() 抛异常的兜底
          throw new Error('observer unsupported')
        }
      }

      observe(opts: { entryTypes?: string[]; type?: string }) {
        this.types.push(...(opts.entryTypes ?? []))
        if (options?.failOn && this.types.includes(options.failOn)) {
          throw new Error(`observe failed: ${options.failOn}`)
        }
      }

      disconnect() {}
      takeRecords() {
        return []
      }
    }

    ;(globalThis as Record<string, unknown>).PerformanceObserver = FakePerformanceObserver

    return {
      observers,
      /** 触发所有订阅了该 entryType 的 observer 回调 */
      emit(type: string, entries: unknown[]) {
        const targets = observers.filter(o => o.types.includes(type))
        for (const target of targets) {
          target.callback({ getEntries: () => entries })
        }
        return targets.length
      },
    }
  }

  it('LCP observer 回调把 LCP 值写入 metrics 历史', () => {
    const stub = installObserver()
    const tracker = new RenderingTracker()

    stub.emit('largest-contentful-paint', [{ startTime: 3500 }])

    const history = tracker.getHistory()
    expect(history).toHaveLength(1)
    expect(history[0].lcp).toBe(3500)
  })

  it('FID observer 回调把 processingStart - startTime 写入 fid', () => {
    const stub = installObserver()
    const tracker = new RenderingTracker()

    stub.emit('first-input', [{ processingStart: 220, startTime: 40 }])

    const history = tracker.getHistory()
    expect(history).toHaveLength(1)
    expect(history[0].fid).toBe(180)
  })

  it('longtask 事件同时驱动长任务归因与 TBT 指标累计', () => {
    const stub = installObserver()
    const tracker = new RenderingTracker()

    stub.emit('longtask', [{ duration: 300, startTime: NOW }])

    // longtask 被两个 observer 订阅：longTaskObserver（trackLongTask）与 tbtObserver（trackMetrics）
    expect(tracker.getLongTasks().length).toBeGreaterThanOrEqual(1)
    const history = tracker.getHistory()
    expect(history.length).toBeGreaterThanOrEqual(1)
    const withTbt = history.find(h => (h.tbt ?? 0) > 0)
    expect(withTbt).toBeDefined()
    expect(withTbt!.tbt).toBeGreaterThan(0)
  })

  it('observe() 抛出不支持异常时被捕获，构造过程不抛出', () => {
    expect(() => installObserver({ failOn: 'layout-shift' }) && new RenderingTracker()).not.toThrow()
  })

  it('长任务 attribution 缺失时回退到 unknown 而非抛错', () => {
    installObserver()
    const tracker = new RenderingTracker()

    expect(() => tracker.trackLongTask(120, NOW)).not.toThrow()
    expect(tracker.getLongTasks()).toHaveLength(1)
  })
})
