/**
 * T1021 — src/lib/performance/alerting/alerter.ts 直接测试
 *
 * 契约以真实实现为准（不改生产代码、不改断言迎合实现）。
 * 已知怪癖（详见报告）：
 * - 窗口抑制（suppressionWindow）先于「活跃告警去重（occurrenceCount 自增）」判定，
 *   因此在默认 5 分钟窗口内重复告警拿到的是 status='suppressed' 的新告警，
 *   而不是把 occurrenceCount 自增到原活跃告警上。
 * - shouldSuppress 的 maxAlerts 判定基于 allAlerts.length（含被抑制告警），
 *   达到上限后所有新告警一律被抑制。
 * - 抑制规则过期时把 rule.active 置为 false（副作用：规则一次性失效）。
 * - 聚合分组以 deduplicationKey 为键；只有当原活跃告警已 resolved（从 activeAlerts 移除）
 *   时，重复告警才会走到 tryAggregate 分支并返回「代表告警」。
 * - getStats 由 alertHistory 逐条累加，byStatus 用的是告警当前状态。
 * - alerter.ts 本身不 import 任何外部依赖，通道由调用方注入，
 *   因此这里用文件内自建 fake channel（vi.fn），无需 vi.mock 第三方模块。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  PerformanceAlerter,
  DashboardChannel,
  DEFAULT_ALERTING_CONFIG,
  generateAlertId,
  getLevelPriority,
  compareLevels,
  meetsMinLevel,
  getLevelDisplay,
  defaultDeduplicationKey,
  createPerformanceAlert,
  formatAlertForLog,
  filterAlerts,
  type AlertChannel,
  type AlertLevel,
  type PerformanceAlert,
  type SuppressionRule,
} from '../alerter'

const NOW = 1700000000000

interface AlertInput {
  title: string
  message: string
  level: AlertLevel
  category?: PerformanceAlert['category']
  source?: string
  metric?: string
  currentValue?: number
  threshold?: number
  metadata?: Record<string, unknown>
  tags?: string[]
}

function alertInput(overrides: Partial<AlertInput> = {}) {
  return {
    title: 'High CPU usage',
    message: 'CPU above threshold',
    level: 'warning' as AlertLevel,
    category: 'performance' as PerformanceAlert['category'],
    source: 'metrics',
    ...overrides,
  }
}

function fakeChannel(name: string, sendImpl?: (alert: PerformanceAlert) => Promise<void>): AlertChannel {
  return {
    name,
    send: vi.fn(sendImpl ?? (async () => undefined)),
  }
}

describe('T1021 alerter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ---------------------------------------------------------------------
  describe('工具函数', () => {
    it('等级优先级与比较', () => {
      expect(getLevelPriority('info')).toBe(0)
      expect(getLevelPriority('warning')).toBe(1)
      expect(getLevelPriority('error')).toBe(2)
      expect(getLevelPriority('critical')).toBe(3)
      expect(compareLevels('info', 'critical')).toBeLessThan(0)
      expect(compareLevels('critical', 'info')).toBeGreaterThan(0)
      expect(compareLevels('error', 'error')).toBe(0)
      expect(meetsMinLevel('error', 'warning')).toBe(true)
      expect(meetsMinLevel('info', 'warning')).toBe(false)
    })

    it('getLevelDisplay 返回图标与配色', () => {
      expect(getLevelDisplay('critical').icon).toBe('🚨')
      expect(getLevelDisplay('critical').color).toBe('#dc2626')
      expect(getLevelDisplay('info').bgColor).toBe('#eff6ff')
    })

    it('generateAlertId 唯一且带前缀', () => {
      const a = generateAlertId()
      const b = generateAlertId()
      expect(a).not.toBe(b)
      expect(a.startsWith('alert-')).toBe(true)
    })

    it('defaultDeduplicationKey 由标题/等级/分类/来源/指标拼成并小写化', () => {
      const key = defaultDeduplicationKey(
        alertInput({ title: 'CPU', level: 'Error', category: 'performance', source: 'Metrics', metric: 'cpu' })
      )
      expect(key).toBe('cpu::error::performance::metrics::cpu')
      expect(defaultDeduplicationKey(alertInput({ title: 'X', level: 'info' }))).toContain('::none')
    })

    it('createPerformanceAlert 填入默认分类与来源', () => {
      const created = createPerformanceAlert('T', 'M', 'info')
      expect(created.category).toBe('performance')
      expect(created.source).toBe('system')
      expect(created.level).toBe('info')
    })

    it('formatAlertForLog 输出可读日志', () => {
      const text = formatAlertForLog({
        id: 'a1',
        title: 'T',
        message: 'M',
        level: 'error',
        category: 'performance',
        status: 'active',
        source: 's',
        createdAt: NOW,
        updatedAt: NOW,
        occurrenceCount: 1,
      })
      expect(text).toContain('[ERROR] T: M')
      expect(text).toContain(new Date(NOW).toISOString())
    })

    it('filterAlerts 支持多维度过滤', () => {
      const base = {
        id: 'a',
        title: 'T',
        message: 'M',
        level: 'error' as AlertLevel,
        category: 'performance' as const,
        status: 'active' as const,
        source: 's1',
        createdAt: NOW,
        updatedAt: NOW,
        occurrenceCount: 1,
      }
      const alerts: PerformanceAlert[] = [
        { ...base, id: 'a1', tags: ['x', 'y'] },
        { ...base, id: 'a2', level: 'info', source: 's2', tags: ['x'] },
      ]

      expect(filterAlerts(alerts, { level: 'error' })).toHaveLength(1)
      expect(filterAlerts(alerts, { level: ['error', 'info'] })).toHaveLength(2)
      expect(filterAlerts(alerts, { source: 's2' })).toHaveLength(1)
      expect(filterAlerts(alerts, { category: 'performance' })).toHaveLength(2)
      expect(filterAlerts(alerts, { tags: ['x', 'y'] })).toHaveLength(1)
      expect(filterAlerts(alerts, { customFn: a => a.id === 'a2' })).toHaveLength(1)
      expect(filterAlerts(alerts, { metric: 'nope' })).toHaveLength(0)
    })

    it('DEFAULT_ALERTING_CONFIG 的默认窗口值', () => {
      expect(DEFAULT_ALERTING_CONFIG.minLevel).toBe('info')
      expect(DEFAULT_ALERTING_CONFIG.suppressionWindow).toBe(300000)
      expect(DEFAULT_ALERTING_CONFIG.aggregationWindow).toBe(60000)
      expect(DEFAULT_ALERTING_CONFIG.enableAggregation).toBe(true)
    })
  })

  // ---------------------------------------------------------------------
  describe('配置', () => {
    it('构造函数接受部分配置并可通过 getConfig 读取', () => {
      const alerter = new PerformanceAlerter({ minLevel: 'error', enabled: true })
      expect(alerter.getConfig().minLevel).toBe('error')
      expect(alerter.isEnabled()).toBe(true)
    })

    it('setEnabled 可以关闭告警', () => {
      const alerter = new PerformanceAlerter()
      alerter.setEnabled(false)
      expect(alerter.isEnabled()).toBe(false)
    })

    it('updateConfig 可更新基础配置', () => {
      const alerter = new PerformanceAlerter()
      alerter.updateConfig({ minLevel: 'critical' })
      expect(alerter.getConfig().minLevel).toBe('critical')
    })
  })

  // ---------------------------------------------------------------------
  describe('告警创建与多通道派发', () => {
    it('创建告警并派发到所有已注册通道', async () => {
      const alerter = new PerformanceAlerter()
      const ch1 = fakeChannel('ch1')
      const ch2 = fakeChannel('ch2')
      alerter.registerChannel(ch1)
      alerter.registerChannel(ch2)

      const alert = await alerter.createAlert(alertInput())

      expect(alert.status).toBe('active')
      expect(alert.occurrenceCount).toBe(1)
      expect(alert.createdAt).toBe(NOW)
      expect(alert.updatedAt).toBe(NOW)
      expect(ch1.send).toHaveBeenCalledTimes(1)
      expect(ch2.send).toHaveBeenCalledTimes(1)
      expect(vi.mocked(ch1.send).mock.calls[0][0].id).toBe(alert.id)
      expect(alerter.getActiveAlerts()).toHaveLength(1)
      expect(alerter.getAlert(alert.id)).toBe(alert)
    })

    it('同名通道只注册一次', async () => {
      const alerter = new PerformanceAlerter()
      alerter.registerChannel(fakeChannel('dup'))
      alerter.registerChannel(fakeChannel('dup'))
      expect(alerter.getChannels()).toHaveLength(1)
    })

    it('unregisterChannel 移除通道', () => {
      const alerter = new PerformanceAlerter()
      alerter.registerChannel(fakeChannel('ch1'))
      alerter.unregisterChannel('ch1')
      expect(alerter.getChannels()).toHaveLength(0)
    })

    it('通道抛错不会中断 createAlert', async () => {
      const alerter = new PerformanceAlerter()
      alerter.registerChannel(
        fakeChannel('bad', async () => {
          throw new Error('channel down')
        })
      )
      const good = fakeChannel('good')
      alerter.registerChannel(good)

      const alert = await alerter.createAlert(alertInput())

      expect(alert.status).toBe('active')
      expect(good.send).toHaveBeenCalledTimes(1)
      expect(console.error).toHaveBeenCalled()
    })

    it('派发后触发 metricsCallback', async () => {
      const alerter = new PerformanceAlerter()
      const callback = vi.fn()
      alerter.setMetricsCallback(callback)
      await alerter.createAlert(alertInput())

      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback.mock.calls[0][0].byLevel.warning).toBe(1)
    })

    it('禁用告警时 createAlert 抛错', async () => {
      const alerter = new PerformanceAlerter({ enabled: false })
      await expect(alerter.createAlert(alertInput())).rejects.toThrow('Alerting is disabled')
    })

    it('等级低于 minLevel 时 createAlert 抛错', async () => {
      const alerter = new PerformanceAlerter({ minLevel: 'error' })
      await expect(alerter.createAlert(alertInput({ level: 'warning' }))).rejects.toThrow(
        'Alert level warning is below minimum level error'
      )
    })

    it('等级缺失时 createAlert 抛错', async () => {
      const alerter = new PerformanceAlerter()
      const bad = { ...alertInput() } as Partial<AlertInput>
      delete bad.level
      await expect(
        alerter.createAlert(bad as Parameters<PerformanceAlerter['createAlert']>[0])
      ).rejects.toThrow('is below minimum level')
    })
  })

  // ---------------------------------------------------------------------
  describe('去重与抑制', () => {
    it('默认窗口内相同签名的新告警被抑制（不是自增 occurrenceCount）', async () => {
      const alerter = new PerformanceAlerter()
      const ch = fakeChannel('ch')
      alerter.registerChannel(ch)

      const first = await alerter.createAlert(alertInput())
      const second = await alerter.createAlert(alertInput())

      expect(first.status).toBe('active')
      expect(second.status).toBe('suppressed')
      expect(second.id).not.toBe(first.id)
      expect(first.occurrenceCount).toBe(1)
      expect(ch.send).toHaveBeenCalledTimes(1)
      expect(alerter.getActiveAlerts()).toHaveLength(1)
      expect(alerter.getAlerts()).toHaveLength(2)
    })

    it('窗口过期后不再被抑制，但仍然命中活跃告警去重（复用同一条告警并自增）', async () => {
      const alerter = new PerformanceAlerter()
      const first = await alerter.createAlert(alertInput())

      vi.advanceTimersByTime(300001)
      const second = await alerter.createAlert(alertInput())

      expect(second.status).toBe('active')
      expect(second.id).toBe(first.id)
      expect(second.occurrenceCount).toBe(2)
      expect(alerter.getActiveAlerts()).toHaveLength(1)
    })

    it('关闭抑制窗口（windowMs=0）后重复告警自增 occurrenceCount 并复用同一条告警', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      const ch = fakeChannel('ch')
      alerter.registerChannel(ch)

      const first = await alerter.createAlert(alertInput())
      const second = await alerter.createAlert(alertInput({ currentValue: 99 }))

      expect(second.id).toBe(first.id)
      expect(second.occurrenceCount).toBe(2)
      expect(second.currentValue).toBe(99)
      expect(ch.send).toHaveBeenCalledTimes(1)
    })

    it('自定义 deduplicationKeyFn 决定去重键', async () => {
      const alerter = new PerformanceAlerter({
        suppression: { windowMs: 0 },
        deduplicationKeyFn: a => a.metric ?? 'none',
      })
      const first = await alerter.createAlert(alertInput({ title: 'A', metric: 'm1' }))
      const second = await alerter.createAlert(alertInput({ title: 'B', metric: 'm1' }))
      expect(second.id).toBe(first.id)
      expect(second.occurrenceCount).toBe(2)
    })

    it('maxAlerts 达到上限后所有新告警被抑制', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0, maxAlerts: 2 } })
      const a = await alerter.createAlert(alertInput({ title: 'A' }))
      const b = await alerter.createAlert(alertInput({ title: 'B' }))
      const c = await alerter.createAlert(alertInput({ title: 'C' }))

      expect(a.status).toBe('active')
      expect(b.status).toBe('active')
      expect(c.status).toBe('suppressed')
    })

    it('deduplicateBy: [] 只关闭字段级抑制，活跃告警去重仍然生效', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 300000, deduplicateBy: [] } })
      const first = await alerter.createAlert(alertInput())
      const second = await alerter.createAlert(alertInput())
      expect(second.status).toBe('active')
      // 仍然复用同一条活跃告警并自增 occurrenceCount
      expect(second.id).toBe(first.id)
      expect(second.occurrenceCount).toBe(2)
      expect(alerter.getAlerts()).toHaveLength(1)
    })

    it('deduplicateBy 指定字段时只按该字段判重', async () => {
      const alerter = new PerformanceAlerter({
        suppression: { windowMs: 300000, deduplicateBy: ['metric'] },
      })
      const first = await alerter.createAlert(alertInput({ title: 'A', metric: 'cpu' }))
      const second = await alerter.createAlert(alertInput({ title: 'B', metric: 'cpu' }))
      expect(second.status).toBe('suppressed')
      expect(second.id).not.toBe(first.id)
      expect(first.status).toBe('active')
    })

    it('抑制规则命中时告警被抑制，规则到期后自动失效', async () => {
      const alerter = new PerformanceAlerter()
      const rule = alerter.addSuppressionRule({
        name: 'cpu 噪声',
        filter: { source: 'metrics' },
        duration: 1000,
        active: true,
        reason: '已知噪声',
      })
      expect(rule.id.startsWith('suppression-')).toBe(true)
      expect(rule.createdAt).toBe(NOW)
      expect(alerter.getSuppressionRules()).toHaveLength(1)

      const suppressed = await alerter.createAlert(alertInput({ title: 'unique-1' }))
      expect(suppressed.status).toBe('suppressed')

      vi.advanceTimersByTime(1001)
      const after = await alerter.createAlert(alertInput({ title: 'unique-2' }))
      expect(after.status).toBe('active')
      expect(alerter.getSuppressionRules()[0].active).toBe(false)
    })

    it('非 active 的抑制规则不生效', async () => {
      const alerter = new PerformanceAlerter()
      alerter.addSuppressionRule({
        name: 'inactive',
        filter: { source: 'metrics' },
        duration: 1000,
        active: false,
        reason: '',
      })
      const alert = await alerter.createAlert(alertInput({ title: 'unique-3' }))
      expect(alert.status).toBe('active')
    })

    it('removeSuppressionRule 删除规则', async () => {
      const alerter = new PerformanceAlerter()
      const rule = alerter.addSuppressionRule({
        name: 'r',
        filter: { source: 'metrics' },
        duration: 1000,
        active: true,
        reason: '',
      })
      expect(alerter.removeSuppressionRule(rule.id)).toBe(true)
      expect(alerter.removeSuppressionRule('missing')).toBe(false)
      expect(alerter.getSuppressionRules()).toHaveLength(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('告警生命周期', () => {
    it('acknowledgeAlert 更新状态并记录操作人', async () => {
      const alerter = new PerformanceAlerter()
      const alert = await alerter.createAlert(alertInput())

      const acked = alerter.acknowledgeAlert(alert.id, 'alice')
      expect(acked?.status).toBe('acknowledged')
      expect(acked?.acknowledgedBy).toBe('alice')
      expect(acked?.acknowledgedAt).toBe(NOW)
      expect(alerter.getActiveAlerts()).toHaveLength(1)
    })

    it('acknowledgeAlert 对未知 ID 返回 null', async () => {
      const alerter = new PerformanceAlerter()
      expect(alerter.acknowledgeAlert('nope')).toBeNull()
    })

    it('resolveAlert 标记已解决并移出活跃列表', async () => {
      const alerter = new PerformanceAlerter()
      const alert = await alerter.createAlert(alertInput())

      const resolved = alerter.resolveAlert(alert.id)
      expect(resolved?.status).toBe('resolved')
      expect(resolved?.resolvedAt).toBe(NOW)
      expect(alerter.getActiveAlerts()).toHaveLength(0)
      expect(alerter.resolveAlert(alert.id)).toBeNull()
    })

    it('clearAllAlerts 清空活跃告警并返回数量', async () => {
      const alerter = new PerformanceAlerter()
      await alerter.createAlert(alertInput({ title: 'A' }))
      await alerter.createAlert(alertInput({ title: 'B' }))
      expect(alerter.clearAllAlerts()).toBe(2)
      expect(alerter.getActiveAlerts()).toHaveLength(0)
    })

    it('reset 清空告警与历史，但保留规则', async () => {
      const alerter = new PerformanceAlerter()
      alerter.addSuppressionRule({
        name: 'r',
        filter: { source: 'metrics' },
        duration: 1000,
        active: true,
        reason: '',
      })
      await alerter.createAlert(alertInput())

      alerter.reset()

      expect(alerter.getActiveAlerts()).toHaveLength(0)
      expect(alerter.getAlerts()).toHaveLength(0)
      expect(alerter.getHistory()).toHaveLength(0)
      expect(alerter.getSuppressionRules()).toHaveLength(1)
    })
  })

  // ---------------------------------------------------------------------
  describe('聚合', () => {
    it('原活跃告警被解决后，窗口内的同签名告警走聚合并返回代表告警', async () => {
      const alerter = new PerformanceAlerter()
      const first = await alerter.createAlert(alertInput())
      const key = defaultDeduplicationKey(alertInput())
      alerter.resolveAlert(first.id)

      const second = await alerter.createAlert(alertInput())

      // 聚合返回的是分组代表告警（第一条）
      expect(second.id).toBe(first.id)
      const groups = alerter.getAggregationGroups()
      expect(groups).toHaveLength(1)
      expect(groups[0].key).toBe(key)
      expect(groups[0].totalOccurrences).toBe(2)
      expect(groups[0].alerts).toHaveLength(2)
      expect(groups[0].alerts[0].id).toBe(first.id)
      expect(groups[0].alerts[1].id).not.toBe(first.id)
      // aggregatedIds 列出组内两条告警的 id
      expect(second.aggregatedIds).toEqual([first.id, groups[0].alerts[1].id])
      expect(second.occurrenceCount).toBe(2)
    })

    it('聚合窗口过期后清除分组', async () => {
      const alerter = new PerformanceAlerter()
      const first = await alerter.createAlert(alertInput())
      alerter.resolveAlert(first.id)
      await alerter.createAlert(alertInput())

      expect(alerter.getAggregationGroups()).toHaveLength(1)
      vi.advanceTimersByTime(60001)
      expect(alerter.clearExpiredAggregationGroups()).toBe(1)
      expect(alerter.getAggregationGroups()).toHaveLength(0)
    })

    it('禁用聚合后不再产生分组', async () => {
      const alerter = new PerformanceAlerter({ enableAggregation: false })
      const first = await alerter.createAlert(alertInput())
      alerter.resolveAlert(first.id)
      await alerter.createAlert(alertInput())

      expect(alerter.getAggregationGroups()).toHaveLength(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('规则引擎', () => {
    const rule = {
      id: 'rule-1',
      name: 'CPU 超限',
      description: 'CPU 超过 80',
      enabled: true,
      metric: 'cpu',
      condition: { operator: '>' as const, value: 80 },
      level: 'critical' as AlertLevel,
      channels: ['dashboard'],
      cooldown: 60,
      aggregation: { enabled: true, window: 60, maxAlerts: 10 },
    }

    it('条件命中时创建告警', async () => {
      const alerter = new PerformanceAlerter({ rules: [rule] })
      const alerts = await alerter.checkRules('cpu', 90)

      expect(alerts).toHaveLength(1)
      expect(alerts[0].level).toBe('critical')
      expect(alerts[0].title).toBe('CPU 超限')
      expect(alerts[0].currentValue).toBe(90)
      expect(alerts[0].threshold).toBe(80)
      expect(alerts[0].metric).toBe('cpu')
      expect(alerts[0].source).toBe('rule-engine')
      expect(alerts[0].status).toBe('active')
    })

    it('条件未命中 / 指标不匹配 / 规则禁用时不创建告警', async () => {
      const alerter = new PerformanceAlerter({ rules: [rule] })
      expect(await alerter.checkRules('cpu', 50)).toHaveLength(0)
      expect(await alerter.checkRules('memory', 90)).toHaveLength(0)

      const disabled = new PerformanceAlerter({ rules: [{ ...rule, enabled: false }] })
      expect(await disabled.checkRules('cpu', 90)).toHaveLength(0)
    })

    it('窗口内重复触发同一规则会被抑制', async () => {
      const alerter = new PerformanceAlerter({ rules: [rule] })
      const first = await alerter.checkRules('cpu', 90)
      const second = await alerter.checkRules('cpu', 95)

      expect(first[0].status).toBe('active')
      expect(second[0].status).toBe('suppressed')
    })

    it('支持全部比较运算符', async () => {
      const ops: Array<[AlertRuleOperator, number, number, boolean]> = [
        ['>', 80, 90, true],
        ['>', 80, 70, false],
        ['>=', 80, 80, true],
        ['<', 80, 70, true],
        ['<=', 80, 80, true],
        ['==', 80, 80, true],
        ['!=', 80, 81, true],
        ['!=', 80, 80, false],
      ]

      for (const [operator, threshold, value, expected] of ops) {
        const alerter = new PerformanceAlerter({
          rules: [{ ...rule, condition: { operator, value: threshold } }],
          suppression: { windowMs: 0 },
        })
        const alerts = await alerter.checkRules('cpu', value)
        expect(alerts.length, `operator=${operator} value=${value}`).toBe(expected ? 1 : 0)
      }
    })

    it('未知运算符不触发', async () => {
      const alerter = new PerformanceAlerter({
        rules: [{ ...rule, condition: { operator: '~=' as never, value: 80 } }],
      })
      expect(await alerter.checkRules('cpu', 90)).toHaveLength(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('历史与统计', () => {
    it('历史记录动作类型', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      const alert = await alerter.createAlert(alertInput())
      alerter.acknowledgeAlert(alert.id, 'bob')
      alerter.resolveAlert(alert.id)

      const history = alerter.getHistory()
      expect(history).toHaveLength(1)
      expect(history[0].actions.map(a => a.type)).toEqual(['created', 'acknowledged', 'resolved'])
      // 怪癖：确认人写在 details.user 上，action.user 始终为 undefined
      expect(history[0].actions[1].user).toBeUndefined()
      expect(history[0].actions[1].details?.user).toBe('bob')
    })

    it('getHistory 支持过滤与排序', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      await alerter.createAlert(alertInput({ title: 'A', level: 'info' }))
      vi.advanceTimersByTime(1000)
      await alerter.createAlert(alertInput({ title: 'B', level: 'critical', category: 'security' }))

      const history = alerter.getHistory()
      expect(history[0].alert.title).toBe('B')
      expect(alerter.getHistory({ level: 'info' })).toHaveLength(1)
      expect(alerter.getHistory({ category: 'security' })).toHaveLength(1)
      expect(alerter.getHistory({ since: NOW + 500 })).toHaveLength(1)
      expect(alerter.getHistory({ limit: 1 })).toHaveLength(1)
    })

    it('clearHistory 清空历史', async () => {
      const alerter = new PerformanceAlerter()
      await alerter.createAlert(alertInput())
      alerter.clearHistory()
      expect(alerter.getHistory()).toHaveLength(0)
    })

    it('getStats 汇总等级/分类/状态与时间窗', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      const a = await alerter.createAlert(alertInput({ title: 'A', level: 'warning' }))
      await alerter.createAlert(alertInput({ title: 'B', level: 'critical', category: 'security' }))
      alerter.resolveAlert(a.id)

      const stats = alerter.getStats()
      expect(stats.byLevel.warning).toBe(1)
      expect(stats.byLevel.critical).toBe(1)
      expect(stats.byCategory.security).toBe(1)
      expect(stats.byStatus.resolved).toBe(1)
      expect(stats.byStatus.active).toBe(1)
      expect(stats.last24Hours).toBe(2)
      expect(stats.last7Days).toBe(2)
      expect(stats.avgResolutionTime).toBe(0)
      expect(stats.activeSuppressions).toBe(0)
    })

    it('avgResolutionTime 计算平均解决耗时', async () => {
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      const a = await alerter.createAlert(alertInput({ title: 'A' }))
      vi.advanceTimersByTime(5000)
      alerter.resolveAlert(a.id)

      expect(alerter.getStats().avgResolutionTime).toBe(5000)
    })

    it('activeSuppressions 统计生效中的抑制规则', async () => {
      const alerter = new PerformanceAlerter()
      alerter.addSuppressionRule({
        name: 'r',
        filter: { source: 'metrics' },
        duration: 10000,
        active: true,
        reason: '',
      })
      expect(alerter.getStats().activeSuppressions).toBe(1)

      vi.advanceTimersByTime(10001)
      expect(alerter.getStats().activeSuppressions).toBe(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('DashboardChannel', () => {
    it('发送后记录历史并通知订阅者', async () => {
      const channel = new DashboardChannel()
      const received: unknown[] = []
      const unsubscribe = channel.subscribe(m => received.push(m))

      const alerter = new PerformanceAlerter()
      alerter.registerChannel(channel)
      const alert = await alerter.createAlert(alertInput({ level: 'critical' }))

      expect(received).toHaveLength(1)
      const message = channel.getHistory()[0]
      expect(message.id).toBe(alert.id)
      expect(message.level).toBe('critical')
      expect(message.requiresAcknowledgment).toBe(true)
      expect(message.actions.acknowledge).toBe(true)
      expect(message.data?.occurrenceCount).toBe(1)

      unsubscribe()
      await alerter.createAlert(alertInput({ title: 'second', level: 'info' }))
      expect(received).toHaveLength(1)
    })

    it('历史支持 limit / level 过滤与清空', async () => {
      const channel = new DashboardChannel({ maxHistorySize: 2 })
      const alerter = new PerformanceAlerter({ suppression: { windowMs: 0 } })
      alerter.registerChannel(channel)

      await alerter.createAlert(alertInput({ title: 'A', level: 'info' }))
      await alerter.createAlert(alertInput({ title: 'B', level: 'error' }))
      await alerter.createAlert(alertInput({ title: 'C', level: 'error' }))

      expect(channel.getHistory()).toHaveLength(2)
      expect(channel.getHistory({ level: 'info' })).toHaveLength(0)
      expect(channel.getHistory({ limit: 1 })).toHaveLength(1)

      channel.clearHistory()
      expect(channel.getHistory()).toHaveLength(0)
    })

    it('订阅者抛错不会影响发送', async () => {
      const channel = new DashboardChannel()
      channel.subscribe(() => {
        throw new Error('boom')
      })
      const alerter = new PerformanceAlerter()
      alerter.registerChannel(channel)

      await expect(alerter.createAlert(alertInput())).resolves.toBeTruthy()
      expect(console.error).toHaveBeenCalled()
    })

    it('test 返回 true', async () => {
      const channel = new DashboardChannel()
      expect(await channel.test()).toBe(true)
    })
  })

  // ---------------------------------------------------------------------
  describe('toDashboardMessage', () => {
    it('映射等级图标与可执行动作', async () => {
      const alerter = new PerformanceAlerter()
      const alert = await alerter.createAlert(alertInput({ level: 'error' }))
      const message = alerter.toDashboardMessage(alert)

      expect(message.id).toBe(alert.id)
      expect(message.level).toBe('error')
      expect(message.icon).toBe('❌')
      expect(message.color).toBe('#ef4444')
      expect(message.requiresAcknowledgment).toBe(true)
      expect(message.actions).toEqual({ acknowledge: true, resolve: true, suppress: true })
      expect(message.timestamp).toBe(NOW)
      expect(message.data?.category).toBe('performance')
    })

    it('已确认后 acknowledge 动作关闭', async () => {
      const alerter = new PerformanceAlerter()
      const alert = await alerter.createAlert(alertInput())
      alerter.acknowledgeAlert(alert.id)
      const message = alerter.toDashboardMessage(alert)
      expect(message.actions.acknowledge).toBe(false)
      expect(message.actions.resolve).toBe(true)
      expect(message.actions.suppress).toBe(false)
    })
  })
})

type AlertRuleOperator = '>' | '>=' | '<' | '<=' | '==' | '!='
