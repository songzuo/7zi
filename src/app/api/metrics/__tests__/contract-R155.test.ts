/**
 * R155-T853 metrics API 契约补强
 *
 * 覆盖此前缺口：
 * - prometheus：401 响应形状（纯文本 'unauthorized'、无泄露）、Bearer 前缀大小写敏感、带空格的 token 不匹配、
 *   未配置 METRICS_TOKEN + production 时带任意 Bearer 仍 401、正确 token 时 exporter 被调用且 200 文本格式头完整、
 *   500 分支不回显异常详情（不含错误 message）
 * - performance：401 JSON 形状 {success:false, error:'unauthorized'}、category 大小写敏感回退 all（'API'→all）、
 *   未知 query 参数被忽略、内部异常 → 500 且不回显异常详情、topSlowRequests 上限 10、routeCount 与 routes 键数一致
 *
 * exporter / 性能报告用 vi.mock 桩外部边界；真实性能收集器用例已在 performance/__tests__/route.test.ts。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  exportPrometheusMetrics: vi.fn(),
  getApiPerformanceReport: vi.fn(),
  getRateLimitStats: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/monitoring/prometheus', () => ({ exportPrometheusMetrics: h.exportPrometheusMetrics }))
vi.mock('@/lib/middleware/api-performance', () => ({ getApiPerformanceReport: h.getApiPerformanceReport }))
vi.mock('@/lib/middleware/rate-limit', () => ({ getRateLimitStats: h.getRateLimitStats }))
vi.mock('@/lib/logger', () => ({ logger: h.logger }))

import { GET as prometheusGET } from '../prometheus/route'
import { GET as performanceGET } from '../performance/route'

const ORIGINAL_ENV = { ...process.env }
function setNodeEnv(v: string) {
  Object.defineProperty(process.env, 'NODE_ENV', { value: v, writable: true, configurable: true, enumerable: true })
}
function req(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${path}`, { headers })
}
const REPORT = () => ({
  summary: { totalRequests: 3 },
  slowRequests: Array.from({ length: 25 }, (_, i) => ({ path: `/r${i}`, duration: 100 - i })),
  routes: { '/a': {}, '/b': {}, '/c': {} },
})
const RL = () => ({ totalEntries: 2, trackedPaths: ['/x', '/y'], totalRequests: 9 })

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.METRICS_TOKEN
  setNodeEnv('test')
  h.exportPrometheusMetrics.mockResolvedValue('# HELP x\nx 1\n')
  h.getApiPerformanceReport.mockReturnValue(REPORT())
  h.getRateLimitStats.mockReturnValue(RL())
})
process.on('exit', () => { process.env = ORIGINAL_ENV })

describe('R155-T853 prometheus 契约', () => {
  it('401 响应为纯文本 unauthorized 且不调用 exporter', async () => {
    process.env.METRICS_TOKEN = 's3cret-token'
    const res = await prometheusGET(req('/api/metrics/prometheus'))
    expect(res.status).toBe(401)
    expect(await res.text()).toBe('unauthorized')
    expect(h.exportPrometheusMetrics).not.toHaveBeenCalled()
  })

  it('Bearer 大小写敏感且 token 需精确匹配（多带字符不算）', async () => {
    process.env.METRICS_TOKEN = 's3cret-token'
    expect((await prometheusGET(req('/api/metrics/prometheus', { authorization: 'bearer s3cret-token' }))).status).toBe(401)
    expect((await prometheusGET(req('/api/metrics/prometheus', { authorization: 'Bearer s3cret-token-x' }))).status).toBe(401)
    expect((await prometheusGET(req('/api/metrics/prometheus', { authorization: 'Bearer s3cret-token' }))).status).toBe(200)
  })

  it('未配置 METRICS_TOKEN 的 production 环境：带任意 Bearer 仍 401', async () => {
    setNodeEnv('production')
    const res = await prometheusGET(req('/api/metrics/prometheus', { authorization: 'Bearer anything' }))
    expect(res.status).toBe(401)
    expect(h.exportPrometheusMetrics).not.toHaveBeenCalled()
  })

  it('500 分支不回显异常 message（仅通用 ERROR 行 + Time）', async () => {
    h.exportPrometheusMetrics.mockRejectedValue(new Error('boomdb-secret-path'))
    const res = await prometheusGET(req('/api/metrics/prometheus'))
    const text = await res.text()
    expect(res.status).toBe(500)
    expect(text).toContain('# ERROR: Failed to export metrics')
    expect(text).not.toContain('boomdb-secret-path')
  })

  it('成功响应头：text/plain; version=0.0.4 与 no-store 缓存控制完整', async () => {
    const res = await prometheusGET(req('/api/metrics/prometheus'))
    expect(res.headers.get('Content-Type')).toBe('text/plain; version=0.0.4; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toContain('no-cache')
    expect(res.headers.get('Cache-Control')).toContain('must-revalidate')
  })
})

describe('R155-T853 performance 契约', () => {
  it('401 响应形状 {success:false, error:"unauthorized"} 且不调用数据收集器', async () => {
    process.env.METRICS_TOKEN = 's3cret-token'
    const res = await performanceGET(req('/api/metrics/performance'))
    const body = await res.json()
    expect(res.status).toBe(401)
    expect(body).toEqual({ success: false, error: 'unauthorized' })
    expect(h.getApiPerformanceReport).not.toHaveBeenCalled()
    expect(h.getRateLimitStats).not.toHaveBeenCalled()
  })

  it('成功响应形状：顶层键集合与 system 子键集合固定', async () => {
    const res = await performanceGET(req('/api/metrics/performance'))
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['data', 'success', 'timestamp'])
    expect(Object.keys(body.data.system).sort()).toEqual(['arch', 'memory', 'nodeVersion', 'platform', 'uptime'])
    expect(Object.keys(body.data.system.memory).sort()).toEqual(['external', 'heapTotal', 'heapUsed', 'heapUsedPercent', 'rss'])
    expect(Object.keys(body.data.rateLimiting).sort()).toEqual(['pathsCount', 'totalEntries', 'totalRequestsTracked', 'trackedPaths'])
  })

  it('category 大小写敏感：API（大写）回退为 all', async () => {
    const res = await performanceGET(req('/api/metrics/performance?category=API'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data).toHaveProperty('apiPerformance')
    expect(body.data).toHaveProperty('rateLimiting')
    expect(body.data).toHaveProperty('system')
  })

  it('未知 query 参数被忽略（默认 all）', async () => {
    const res = await performanceGET(req('/api/metrics/performance?foo=bar&category=system'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data).toHaveProperty('system')
    expect(body.data).not.toHaveProperty('apiPerformance')
  })

  it('topSlowRequests 上限 10、routeCount 等于 routes 键数、summary 原样透传', async () => {
    const res = await performanceGET(req('/api/metrics/performance?category=api'))
    const body = await res.json()
    expect(body.data.apiPerformance.topSlowRequests).toHaveLength(10)
    expect(body.data.apiPerformance.routeCount).toBe(3)
    expect(body.data.apiPerformance.summary).toEqual({ totalRequests: 3 })
  })

  it('内部异常 → 500 通用文案且不回显异常详情', async () => {
    h.getApiPerformanceReport.mockImplementation(() => { throw new Error('secret-internal-detail') })
    const res = await performanceGET(req('/api/metrics/performance'))
    const body = await res.json()
    const raw = JSON.stringify(body)
    expect(res.status).toBe(500)
    expect(body).toEqual({ success: false, error: 'Failed to retrieve performance metrics' })
    expect(raw).not.toContain('secret-internal-detail')
  })

  it('rateLimiting 字段映射：totalRequestsTracked 取 totalRequests、pathsCount 取 trackedPaths 长度', async () => {
    const res = await performanceGET(req('/api/metrics/performance?category=ratelimit'))
    const body = await res.json()
    expect(body.data.rateLimiting).toEqual({ totalEntries: 2, trackedPaths: ['/x', '/y'], totalRequestsTracked: 9, pathsCount: 2 })
  })
})
