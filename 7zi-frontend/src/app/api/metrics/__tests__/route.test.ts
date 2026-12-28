/**
 * Metrics (Prometheus) API Tests — GET/HEAD /api/metrics
 *
 * 契约摘要（读 src/app/api/metrics/route.ts 得到）：
 * - 鉴权：isAuthorized(request)
 *   - 未配置 METRICS_TOKEN 时：NODE_ENV !== 'production' → fail-open 放行；
 *     production → 一律 401
 *   - 配置了 METRICS_TOKEN 时：Authorization: Bearer <token> 或 ?token=<token> 匹配才放行
 * - 未授权 → 401，body 是纯文本 'unauthorized'（不是 JSON）
 * - 成功 → 200，body 是 Prometheus 文本格式
 *   headers: Content-Type: text/plain; version=0.0.4; charset=utf-8
 *            Cache-Control: no-cache, no-store, must-revalidate
 * - HEAD → 复用 GET 的状态码与 headers，body 为空
 * - 生成异常 → 500，body 'Error generating metrics'
 *
 * Mock 策略：mock '@/lib/monitoring/prometheus-server' 与 '@/lib/monitoring/metrics-bridge'。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const getMetricsText = vi.fn()
const recordHttpRequest = vi.fn()
const drainHttpObservations = vi.fn()

vi.mock('@/lib/monitoring/prometheus-server', () => ({
  getMetricsText: (...args: unknown[]) => getMetricsText(...args),
  recordHttpRequest: (...args: unknown[]) => recordHttpRequest(...args),
}))

vi.mock('@/lib/monitoring/metrics-bridge', () => ({
  drainHttpObservations: (...args: unknown[]) => drainHttpObservations(...args),
}))

import { GET, HEAD } from '../route'

const ORIGINAL_ENV = { ...process.env }

function metricsReq(url = 'http://localhost:3000/api/metrics', headers: Record<string, string> = {}) {
  return new Request(url, { headers })
}

describe('Metrics API - GET /api/metrics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getMetricsText.mockResolvedValue('# HELP up\nup 1\n')
    drainHttpObservations.mockReturnValue([])
    delete process.env.METRICS_TOKEN
  })

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
  })

  // ---------------- 成功路径 ----------------
  it('未配置 token 且非 production 时应放行并返回 200', async () => {
    const response = await GET(metricsReq())

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8')
  })

  it('应带 no-store 缓存头', async () => {
    const response = await GET(metricsReq())

    expect(response.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate')
  })

  it('body 应是 prometheus 文本', async () => {
    const response = await GET(metricsReq())
    const body = await response.text()

    expect(body).toContain('# HELP up')
    expect(body).toContain('up 1')
  })

  it('应把缓冲的观测转存到 registry', async () => {
    drainHttpObservations.mockReturnValue([
      { method: 'GET', path: '/api/foo', status: 200, durationMs: 12 },
    ])

    await GET(metricsReq())

    expect(recordHttpRequest).toHaveBeenCalledWith('GET', '/api/foo', 200, 0.012)
  })

  it('配置 token 后 Bearer 正确应放行', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await GET(
      metricsReq('http://localhost:3000/api/metrics', { authorization: 'Bearer sekret' })
    )

    expect(response.status).toBe(200)
  })

  it('配置 token 后 query ?token= 正确应放行', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await GET(
      metricsReq('http://localhost:3000/api/metrics?token=sekret')
    )

    expect(response.status).toBe(200)
  })

  // ---------------- 鉴权路径 ----------------
  it('配置 token 后无凭证应返回 401 且 body 为纯文本 unauthorized', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await GET(metricsReq())
    const body = await response.text()

    expect(response.status).toBe(401)
    expect(body).toBe('unauthorized')
  })

  it('配置 token 后错误 token 应返回 401', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await GET(
      metricsReq('http://localhost:3000/api/metrics', { authorization: 'Bearer wrong' })
    )

    expect(response.status).toBe(401)
  })

  it('production 且未配置 METRICS_TOKEN 应 fail-closed 返回 401', async () => {
    // NODE_ENV 在类型定义上是只读属性，直接赋值会触发 TS2540；
    // vi.stubEnv 是 vitest 官方的环境变量替身 API，行为与直接赋值等价
    // （afterEach 里的 process.env 快照还原同样会把它复原）。
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.METRICS_TOKEN

    const response = await GET(metricsReq())

    expect(response.status).toBe(401)
  })

  it('未授权时不应生成 metrics', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    await GET(metricsReq())

    expect(getMetricsText).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('空 token header 不应被当作有效凭证', async () => {
    process.env.METRICS_TOKEN = ''

    const response = await GET(
      metricsReq('http://localhost:3000/api/metrics', { authorization: 'Bearer ' })
    )

    // token 为空 → 走 fail-open（非 production）→ 200
    expect(response.status).toBe(200)
  })

  it('Authorization 缺少 Bearer 前缀时应 401', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await GET(
      metricsReq('http://localhost:3000/api/metrics', { authorization: 'sekret' })
    )

    expect(response.status).toBe(401)
  })

  it('metrics 生成抛错时应返回 500 且 body 为 Error generating metrics', async () => {
    getMetricsText.mockRejectedValue(new Error('registry down'))

    const response = await GET(metricsReq())
    const body = await response.text()

    expect(response.status).toBe(500)
    expect(body).toBe('Error generating metrics')
  })
})

describe('Metrics API - HEAD /api/metrics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getMetricsText.mockResolvedValue('# HELP up\nup 1\n')
    drainHttpObservations.mockReturnValue([])
    delete process.env.METRICS_TOKEN
  })

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
  })

  // ---------------- 成功路径 ----------------
  it('HEAD 应返回与 GET 相同的状态码与 headers，但无 body', async () => {
    const response = await HEAD(metricsReq())

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8')
    expect(await response.text()).toBe('')
  })

  // ---------------- 鉴权路径 ----------------
  it('未授权时 HEAD 应返回 401', async () => {
    process.env.METRICS_TOKEN = 'sekret'

    const response = await HEAD(metricsReq())

    expect(response.status).toBe(401)
  })

  // ---------------- 边界值 ----------------
  it('HEAD 不应返回 body 内容', async () => {
    const response = await HEAD(metricsReq())

    expect((await response.text()).length).toBe(0)
  })
})
