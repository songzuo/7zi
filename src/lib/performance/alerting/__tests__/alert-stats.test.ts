/**
 * T522-performance-rootcause
 * AlertStatsCollector 单元测试 —— 覆盖告警统计的时间窗口聚合、去重计数、
 * 时间序列分桶、趋势分析、agent 维度与解决时长统计。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AlertStatsCollector } from '../alert-stats'
import type { PerformanceAlert } from '../alerter'

const NOW = 1700000000000
const HOUR = 3600000
const DAY = 86400000

let seq = 0
const makeAlert = (overrides: Partial<PerformanceAlert> = {}): PerformanceAlert => ({
  id: `alert-${++seq}`,
  title: 'High CPU usage',
  message: 'CPU above threshold',
  level: 'warning',
  category: 'performance',
  status: 'active',
  source: 'metrics-agent',
  metric: 'cpu_usage',
  createdAt: NOW,
  updatedAt: NOW,
  occurrenceCount: 1,
  ...overrides,
})

describe('AlertStatsCollector', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    seq = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ==========================================================================
  // 数据收集
  // ==========================================================================
  describe('数据收集', () => {
    it('recordAlert 记录告警，getAlerts 返回副本', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert())

      const alerts = collector.getAlerts()
      expect(alerts).toHaveLength(1)
      alerts.pop()
      expect(collector.getAlerts()).toHaveLength(1)
    })

    it('recordAlerts 批量记录', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlerts([makeAlert(), makeAlert(), makeAlert()])

      expect(collector.getAlerts()).toHaveLength(3)
    })

    it('clear 清空所有已记录告警', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert())
      collector.clear()

      expect(collector.getAlerts()).toHaveLength(0)
    })

    it('超过 maxAlerts 后只保留最新的告警', () => {
      const collector = new AlertStatsCollector({ maxAlerts: 2 })
      collector.recordAlert(makeAlert({ title: 'a' }))
      collector.recordAlert(makeAlert({ title: 'b' }))
      collector.recordAlert(makeAlert({ title: 'c' }))

      expect(collector.getAlerts().map(a => a.title)).toEqual(['b', 'c'])
    })

    it('批量记录超过 maxAlerts 时裁剪到最新', () => {
      const collector = new AlertStatsCollector({ maxAlerts: 2 })
      collector.recordAlerts([makeAlert({ title: 'a' }), makeAlert({ title: 'b' }), makeAlert({ title: 'c' })])

      expect(collector.getAlerts().map(a => a.title)).toEqual(['b', 'c'])
    })
  })

  // ==========================================================================
  // 时间窗口聚合
  // ==========================================================================
  describe('时间窗口聚合', () => {
    it('默认报告窗口为最近 24 小时', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 2 * DAY }))

      const report = collector.generateReport()
      expect(report.timeRange.start).toBe(NOW - DAY)
      expect(report.timeRange.end).toBe(NOW)
      expect(report.totalAlerts).toBe(1)
    })

    it('自定义 startTime / endTime 精确圈定窗口（闭区间）', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ createdAt: NOW - 3 * HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 10 * HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 20 * HOUR }))

      const report = collector.generateReport({ startTime: NOW - 12 * HOUR, endTime: NOW })
      expect(report.totalAlerts).toBe(2)
    })

    it('按 level / category / status / source 分组计数', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ level: 'critical', category: 'availability', status: 'active' }))
      collector.recordAlert(makeAlert({ level: 'critical', category: 'availability', status: 'resolved' }))
      collector.recordAlert(makeAlert({ level: 'info', category: 'security', status: 'suppressed', source: 'sentinel' }))

      const report = collector.generateReport()
      expect(report.byLevel.critical).toBe(2)
      expect(report.byLevel.info).toBe(1)
      expect(report.byLevel.warning).toBe(0)
      expect(report.byCategory.availability).toBe(2)
      expect(report.byCategory.security).toBe(1)
      expect(report.byStatus.active).toBe(1)
      expect(report.byStatus.resolved).toBe(1)
      expect(report.byStatus.suppressed).toBe(1)
      expect(report.bySource['metrics-agent']).toBe(2)
      expect(report.bySource['sentinel']).toBe(1)
    })

    it('uniqueAlerts 按 title-source-metric 去重', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ title: 'CPU', source: 'a', metric: 'cpu' }))
      collector.recordAlert(makeAlert({ title: 'CPU', source: 'a', metric: 'cpu' }))
      collector.recordAlert(makeAlert({ title: 'CPU', source: 'a', metric: 'mem' }))

      const report = collector.generateReport()
      expect(report.totalAlerts).toBe(3)
      expect(report.uniqueAlerts).toBe(2)
    })

    it('getCountByTimeRange 统计窗口内告警数', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 5 * HOUR }))

      expect(collector.getCountByTimeRange(NOW - 2 * HOUR, NOW)).toBe(1)
      expect(collector.getCountByTimeRange(NOW - 10 * HOUR, NOW)).toBe(2)
    })

    it('getQuickStats 只统计最近 24 小时并给出活跃数', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ status: 'active' }))
      collector.recordAlert(makeAlert({ status: 'resolved', resolvedAt: NOW, createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 2 * DAY }))

      const quick = collector.getQuickStats()
      expect(quick.totalAlerts).toBe(2)
      expect(quick.activeAlerts).toBe(1)
      expect(quick.byLevel.warning).toBe(2)
    })

    it('getTopSources 按数量降序并受 limit 限制', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ source: 'a' }))
      collector.recordAlert(makeAlert({ source: 'a' }))
      collector.recordAlert(makeAlert({ source: 'b' }))
      collector.recordAlert(makeAlert({ source: 'c' }))

      const top = collector.getTopSources(2)
      expect(top).toHaveLength(2)
      expect(top[0]).toEqual({ source: 'a', count: 2 })
      expect(top[1].count).toBe(1)
    })
  })

  // ==========================================================================
  // 时间序列分桶
  // ==========================================================================
  describe('时间序列分桶', () => {
    it('按 bucketSize 生成时间序列桶并统计每桶数量', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ createdAt: NOW - 30 * 60000 }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 90 * 60000 }))

      const report = collector.generateReport({
        startTime: NOW - 2 * HOUR,
        endTime: NOW,
        bucketSize: HOUR,
      })

      expect(report.timeSeries).toHaveLength(2)
      expect(report.timeSeries[0].count).toBe(1)
      expect(report.timeSeries[1].count).toBe(1)
      expect(report.timeSeries[0].byLevel.warning).toBe(1)
    })

    it('includeTimeSeries 为 false 时不生成时间序列', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert())

      const report = collector.generateReport({ includeTimeSeries: false })
      expect(report.timeSeries).toHaveLength(0)
    })

    it('时间序列按 level / category 细分每桶构成', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ level: 'error', category: 'error', createdAt: NOW - 30 * 60000 }))
      collector.recordAlert(makeAlert({ level: 'error', category: 'error', createdAt: NOW - 20 * 60000 }))

      const report = collector.generateReport({
        startTime: NOW - HOUR,
        endTime: NOW,
        bucketSize: HOUR,
      })
      expect(report.timeSeries[0].count).toBe(2)
      expect(report.timeSeries[0].byLevel.error).toBe(2)
      expect(report.timeSeries[0].byCategory.error).toBe(2)
    })
  })

  // ==========================================================================
  // 趋势分析
  // ==========================================================================
  describe('趋势分析', () => {
    it('与上一周期相比告警数上升时 direction 为 up', () => {
      const collector = new AlertStatsCollector()
      // 上一周期（24~48 小时前）1 条
      collector.recordAlert(makeAlert({ createdAt: NOW - 30 * HOUR }))
      // 当前周期 3 条
      collector.recordAlert(makeAlert({ createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 2 * HOUR }))
      collector.recordAlert(makeAlert({ createdAt: NOW - 3 * HOUR }))

      const report = collector.generateReport()
      const total = report.trends.find(t => t.metric === 'total_alerts')!
      expect(total.current).toBe(3)
      expect(total.previous).toBe(1)
      expect(total.changePercent).toBe(200)
      expect(total.direction).toBe('up')
    })

    it('上一周期为 0 而当前有告警时 changePercent 记为 100', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ createdAt: NOW - HOUR }))

      const report = collector.generateReport()
      const total = report.trends.find(t => t.metric === 'total_alerts')!
      expect(total.previous).toBe(0)
      expect(total.changePercent).toBe(100)
      expect(total.direction).toBe('up')
    })

    it('变化幅度在 5% 以内判定为 stable', () => {
      const collector = new AlertStatsCollector()
      for (let i = 0; i < 10; i++) {
        collector.recordAlert(makeAlert({ createdAt: NOW - 30 * HOUR }))
      }
      for (let i = 0; i < 10; i++) {
        collector.recordAlert(makeAlert({ createdAt: NOW - HOUR }))
      }

      const report = collector.generateReport()
      const total = report.trends.find(t => t.metric === 'total_alerts')!
      expect(total.changePercent).toBe(0)
      expect(total.direction).toBe('stable')
    })

    it('includeTrends 为 false 时不返回趋势', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert())

      const report = collector.generateReport({ includeTrends: false })
      expect(report.trends).toHaveLength(0)
    })

    it('getMetricTrend 按指标统计指定时间窗内的变化', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ metric: 'cpu', createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ metric: 'cpu', createdAt: NOW - 2 * HOUR }))
      collector.recordAlert(makeAlert({ metric: 'mem', createdAt: NOW - HOUR }))
      collector.recordAlert(makeAlert({ metric: 'cpu', createdAt: NOW - 30 * HOUR }))

      const trend = collector.getMetricTrend('cpu', 24)
      expect(trend.current).toBe(2)
      expect(trend.previous).toBe(1)
      expect(trend.direction).toBe('up')
    })
  })

  // ==========================================================================
  // agent 维度统计
  // ==========================================================================
  describe('agent 维度统计', () => {
    it('按 source 分组统计并按 totalAlerts 降序', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ source: 'a' }))
      collector.recordAlert(makeAlert({ source: 'b' }))
      collector.recordAlert(makeAlert({ source: 'b' }))

      const report = collector.generateReport()
      expect(report.agentStats).toHaveLength(2)
      expect(report.agentStats[0].agentId).toBe('b')
      expect(report.agentStats[0].totalAlerts).toBe(2)
      expect(report.agentStats[1].totalAlerts).toBe(1)
    })

    it('agentRegistry 提供展示名称', () => {
      const registry = new Map([['metrics-agent', '指标采集 Agent']])
      const collector = new AlertStatsCollector({ agentRegistry: registry })
      collector.recordAlert(makeAlert({ source: 'metrics-agent' }))

      const report = collector.generateReport()
      expect(report.agentStats[0].agentName).toBe('指标采集 Agent')
    })

    it('统计 agent 的平均解决时长', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ source: 'a', createdAt: NOW - HOUR, resolvedAt: NOW }))
      collector.recordAlert(makeAlert({ source: 'a', createdAt: NOW - 3 * HOUR, resolvedAt: NOW }))

      const report = collector.generateReport()
      const agent = report.agentStats.find(s => s.agentId === 'a')!
      expect(agent.avgResolutionTime).toBe(2 * HOUR)
    })

    it('includeAgents 为 false 时不返回 agent 统计', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert())

      const report = collector.generateReport({ includeAgents: false })
      expect(report.agentStats).toHaveLength(0)
    })
  })

  // ==========================================================================
  // 解决时长 / 抑制统计
  // ==========================================================================
  describe('解决时长与抑制统计', () => {
    it('计算平均 / 中位 / p95 解决时长', () => {
      const collector = new AlertStatsCollector()
      const times = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] // 分钟
      times.forEach(min => {
        collector.recordAlert(makeAlert({ createdAt: NOW - 10 * HOUR, resolvedAt: NOW - 10 * HOUR + min * 60000 }))
      })

      const stats = collector.generateReport().resolutionStats
      expect(stats.avgResolutionTime).toBeCloseTo((1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10) * 60000 / 10, 0)
      expect(stats.medianResolutionTime).toBe(6 * 60000)
      expect(stats.p95ResolutionTime).toBe(9 * 60000)
    })

    it('未解决的告警不计入解决时长统计', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ status: 'active' }))

      const stats = collector.generateReport().resolutionStats
      expect(stats.avgResolutionTime).toBe(0)
      expect(stats.medianResolutionTime).toBe(0)
      expect(stats.p95ResolutionTime).toBe(0)
    })

    it('统计抑制数量与抑制率', () => {
      const collector = new AlertStatsCollector()
      collector.recordAlert(makeAlert({ status: 'suppressed' }))
      collector.recordAlert(makeAlert({ status: 'active' }))
      collector.recordAlert(makeAlert({ status: 'active' }))
      collector.recordAlert(makeAlert({ status: 'active' }))

      const stats = collector.generateReport().suppressionStats
      expect(stats.totalSuppressions).toBe(1)
      expect(stats.suppressionRate).toBe(25)
      expect(stats.activeRules).toBe(0)
    })

    it('无告警时解决与抑制统计均为 0', () => {
      const collector = new AlertStatsCollector()
      const report = collector.generateReport()

      expect(report.totalAlerts).toBe(0)
      expect(report.resolutionStats.avgResolutionTime).toBe(0)
      expect(report.suppressionStats.suppressionRate).toBe(0)
    })
  })
})
