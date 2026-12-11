/**
 * T522-performance-rootcause
 * APITracker 单元测试 —— 覆盖接口请求追踪、慢响应/超时/错误归因、错误率趋势与统计聚合。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { APITracker } from '../api-tracker'

const NOW = 1700000000000

const baseRequest = {
  endpoint: '/api/users',
  method: 'GET' as const,
  duration: 100,
  statusCode: 200,
}

describe('APITracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ==========================================================================
  // 正常路径
  // ==========================================================================
  describe('正常路径', () => {
    it('trackRequest 生成唯一 id 并记录时间戳', () => {
      const tracker = new APITracker()
      const a = tracker.trackRequest({ ...baseRequest })
      const b = tracker.trackRequest({ ...baseRequest })

      expect(a.id).toMatch(/^req-/)
      expect(b.id).not.toBe(a.id)
      expect(a.timestamp).toBe(NOW)
      expect(tracker.getHistory()).toHaveLength(2)
    })

    it('正常请求不产生任何 issue', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest })

      expect(req.issues).toEqual([])
    })

    it('trackRequests 批量追踪返回等长数组', () => {
      const tracker = new APITracker()
      const result = tracker.trackRequests([
        { ...baseRequest, endpoint: '/a' },
        { ...baseRequest, endpoint: '/b' },
        { ...baseRequest, endpoint: '/c' },
      ])

      expect(result).toHaveLength(3)
      expect(result.map(r => r.endpoint)).toEqual(['/a', '/b', '/c'])
      expect(tracker.getHistory()).toHaveLength(3)
    })

    it('analyze 对健康数据返回零错误率与空 issue 列表', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest })
      tracker.trackRequest({ ...baseRequest, duration: 300 })

      const analysis = tracker.analyze()
      expect(analysis.requestStatistics.totalRequests).toBe(2)
      expect(analysis.requestStatistics.averageDuration).toBe(200)
      expect(analysis.requestStatistics.errorRate).toBe(0)
      expect(analysis.criticalIssues).toHaveLength(0)
      expect(analysis.slowRequests).toHaveLength(0)
    })

    it('getHistory 返回副本，外部修改不影响内部状态', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest })

      const history = tracker.getHistory()
      history.pop()
      expect(tracker.getHistory()).toHaveLength(1)
    })

    it('clearHistory 同时清空请求与错误历史', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest })

      tracker.clearHistory()

      expect(tracker.getHistory()).toHaveLength(0)
      expect(tracker.analyze().errorRateAnalysis.overallErrorRate).toBe(0)
    })

    it('getRequestsByEndpoint / ByStatusCode / ByIssueType 精确过滤', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, endpoint: '/a', statusCode: 200 })
      tracker.trackRequest({ ...baseRequest, endpoint: '/a', statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, endpoint: '/b', statusCode: 500 })

      expect(tracker.getRequestsByEndpoint('/a')).toHaveLength(2)
      expect(tracker.getRequestsByStatusCode(500)).toHaveLength(2)
      expect(tracker.getRequestsByIssueType('server-error')).toHaveLength(2)
      expect(tracker.getRequestsByIssueType('timeout')).toHaveLength(0)
    })
  })

  // ==========================================================================
  // 边界路径
  // ==========================================================================
  describe('边界路径', () => {
    it('耗时恰好等于慢请求阈值时不标记 slow-response', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, duration: 2000 })

      expect(req.issues).not.toContain('slow-response')
      expect(tracker.getSlowRequests()).toHaveLength(0)
    })

    it('耗时超过慢请求阈值时标记 slow-response 并进入慢请求列表', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, duration: 2001 })

      expect(req.issues).toContain('slow-response')
      expect(tracker.getSlowRequests()).toHaveLength(1)
    })

    it('耗时恰好等于超时阈值时不标记 timeout', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, duration: 30000 })

      expect(req.issues).not.toContain('timeout')
    })

    it('payload 恰好等于上限时不标记 large-payload', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, payloadSize: 1024 * 1024 })

      expect(req.issues).not.toContain('large-payload')
    })

    it('历史长度超过 maxEntries 时只保留最新条目', () => {
      const tracker = new APITracker({ history: { maxEntries: 2, retentionDays: 30 } })
      tracker.trackRequest({ ...baseRequest, endpoint: '/1' })
      tracker.trackRequest({ ...baseRequest, endpoint: '/2' })
      tracker.trackRequest({ ...baseRequest, endpoint: '/3' })

      const history = tracker.getHistory()
      expect(history).toHaveLength(2)
      expect(history.map(r => r.endpoint)).toEqual(['/2', '/3'])
    })

    it('updateConfig 生效且 getConfig 返回顶层副本', () => {
      const tracker = new APITracker()
      tracker.updateConfig({ api: { ...tracker.getConfig().api, slowRequestThreshold: 500 } })

      expect(tracker.getConfig().api.slowRequestThreshold).toBe(500)
      expect(tracker.getConfig()).not.toBe(tracker.getConfig())
    })

    it('cacheStatus 为 hit / stale 时不标记 caching-miss', () => {
      const tracker = new APITracker()
      const hit = tracker.trackRequest({ ...baseRequest, cacheStatus: 'hit' })
      const stale = tracker.trackRequest({ ...baseRequest, cacheStatus: 'stale' })

      expect(hit.issues).not.toContain('caching-miss')
      expect(stale.issues).not.toContain('caching-miss')
    })
  })

  // ==========================================================================
  // 异常 / 归因路径
  // ==========================================================================
  describe('异常归因', () => {
    it('超时请求同时标记 timeout 与 slow-response', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, duration: 35000 })

      expect(req.issues).toContain('timeout')
      expect(req.issues).toContain('slow-response')
    })

    it('5xx 标记 server-error，4xx 标记 client-error', () => {
      const tracker = new APITracker()
      const server = tracker.trackRequest({ ...baseRequest, statusCode: 503 })
      const client = tracker.trackRequest({ ...baseRequest, statusCode: 404 })

      expect(server.issues).toContain('server-error')
      expect(client.issues).toContain('client-error')
      expect(client.issues).not.toContain('server-error')
    })

    it('429 同时标记 client-error 与 rate-limit', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, statusCode: 429 })

      expect(req.issues).toContain('rate-limit')
      expect(req.issues).toContain('client-error')
    })

    it('耗时为 0 时标记 connection-error', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, duration: 0 })

      expect(req.issues).toContain('connection-error')
    })

    it('响应体超过上限时标记 large-payload', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, responseSize: 1024 * 1024 + 1 })

      expect(req.issues).toContain('large-payload')
    })

    it('cacheStatus 为 miss 时标记 caching-miss', () => {
      const tracker = new APITracker()
      const req = tracker.trackRequest({ ...baseRequest, cacheStatus: 'miss' })

      expect(req.issues).toContain('caching-miss')
    })

    it('analyze 归因严重度最高的 issue 并给出描述与影响', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })

      const analysis = tracker.analyze()
      const issue = analysis.criticalIssues.find(i => i.type === 'server-error')!
      expect(issue).toBeDefined()
      expect(issue.severity.level).toBe('critical')
      expect(issue.description).toBe('2 server errors (5xx) detected')
      expect(issue.affectedRequests).toHaveLength(2)
      expect(issue.endpoint).toBe('/api/users')
      expect(issue.impact).toContain('2 failures')
    })

    it('analyze 计算按端点/状态码的错误率', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, endpoint: '/a', statusCode: 200 })
      tracker.trackRequest({ ...baseRequest, endpoint: '/a', statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, endpoint: '/b', statusCode: 200 })

      const analysis = tracker.analyze()
      expect(analysis.errorRateAnalysis.overallErrorRate).toBeCloseTo(1 / 3, 5)
      expect(analysis.errorRateAnalysis.errorRateByEndpoint.get('/a')).toBe(0.5)
      expect(analysis.errorRateAnalysis.errorRateByEndpoint.get('/b')).toBe(0)
      expect(analysis.errorRateAnalysis.errorRateByStatus.get(500)).toBeCloseTo(1 / 3, 5)
    })

    it('错误集中爆发时判定为 increasing 趋势并检出 spike', () => {
      const tracker = new APITracker()
      // 5~10 分钟前：2 个错误
      vi.setSystemTime(NOW - 400000)
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      // 现在：4 个错误
      vi.setSystemTime(NOW)
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })

      const analysis = tracker.analyze()
      expect(analysis.errorRateAnalysis.trend).toBe('increasing')
      expect(analysis.errorRateAnalysis.spikeDetected).toBe(true)
    })

    it('错误不再新增时判定为 decreasing 趋势', () => {
      const tracker = new APITracker()
      vi.setSystemTime(NOW - 400000)
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      vi.setSystemTime(NOW)
      tracker.trackRequest({ ...baseRequest, statusCode: 200 })

      const analysis = tracker.analyze()
      expect(analysis.errorRateAnalysis.trend).toBe('decreasing')
      expect(analysis.errorRateAnalysis.spikeDetected).toBe(false)
    })

    it('analyze 聚合出按端点分组的 topSlowEndpoints', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, endpoint: '/slow', duration: 3000 })
      tracker.trackRequest({ ...baseRequest, endpoint: '/slow', duration: 5000 })

      const analysis = tracker.analyze()
      const top = analysis.requestStatistics.topSlowEndpoints[0]
      expect(top.endpoint).toBe('/slow')
      expect(top.duration).toBe(4000)
    })

    it('analyze 为慢响应生成优化建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, duration: 5000 })

      const analysis = tracker.analyze()
      const rec = analysis.recommendations.find(r => r.type === 'slow-response')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Optimize Slow Endpoints')
      expect(rec.actionItems.length).toBeGreaterThan(0)
    })

    it('analyze 在错误率尖峰时追加 critical 级建议', () => {
      const tracker = new APITracker()
      vi.setSystemTime(NOW - 400000)
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      vi.setSystemTime(NOW)
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })
      tracker.trackRequest({ ...baseRequest, statusCode: 500 })

      const analysis = tracker.analyze()
      const spikeRec = analysis.recommendations.find(r => r.title === 'Address Error Rate Spike')!
      expect(spikeRec).toBeDefined()
      expect(spikeRec.severity.level).toBe('critical')
    })

    it('analyze 统计平均响应体大小', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...baseRequest, payloadSize: 1000 })
      tracker.trackRequest({ ...baseRequest, payloadSize: 3000 })

      expect(tracker.analyze().requestStatistics.averagePayloadSize).toBe(2000)
    })
  })
})
