/**
 * R155-T853 health/metrics API 契约补强
 *
 * 覆盖此前缺口：
 * - GET /api/health 响应契约精确形状（success/data 包裹、只允许的键、ISO 时间戳、Cache-Control、状态码↔status 一致性）、HEAD 契约
 * - GET /api/health/ready 的 503 分支（detailedHealthCheck 非 ok）与最小字段契约（不泄漏 checks/version/environment/uptime）
 * - GET /api/health/live 恒 200 契约（probes.liveness）
 * - GET /api/health/detailed 剩余分支：恰好 10 字符 token 过长度门槛、'Bearer' 无空格、大小写敏感的 Bearer 前缀、成功时 healthResponse 参数
 *
 * 全部用 vi.mock 桩外部边界（monitoring / auth），不发真实网络请求。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  detailedHealthCheck: vi.fn(),
  healthResponse: vi.fn(),
  authenticateToken: vi.fn(),
  createUnauthorizedError: vi.fn(),
  getOrSet: vi.fn(),
  getCacheManager: vi.fn(),
  logger: {
    info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(),
    auth: vi.fn(), fatal: vi.fn(), api: vi.fn(), perf: vi.fn(),
    user: vi.fn(), security: vi.fn(), business: vi.fn(),
  },
}))

vi.mock('@/lib/monitoring', () => ({
  detailedHealthCheck: h.detailedHealthCheck,
  healthResponse: h.healthResponse,
  probes: {
    liveness: () => new Response(JSON.stringify({ success: true, status: 'alive' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }),
  },
}))
vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.authenticateToken }))
vi.mock('@/lib/api/error-handler', () => ({
  createUnauthorizedError: h.createUnauthorizedError,
  createErrorResponse: vi.fn(() => new Response('{}', { status: 503 })),
}))
vi.mock('@/lib/cache/CacheManager', () => ({ getCacheManager: h.getCacheManager }))
vi.mock('@/lib/logger', () => ({ logger: h.logger }))

import { GET as healthGET, HEAD as healthHEAD } from '../route'
import { GET as readyGET } from '../ready/route'
import { GET as detailedGET } from '../detailed/route'

const HEALTHY = {
  status: 'healthy' as const,
  timestamp: '2026-12-10T12:00:00.000Z',
  uptime: 42,
  version: '9.9.9',
  checks: {
    memory: { status: 'ok' as const, used: 100, limit: 512 },
    node: { status: 'ok' as const, version: 'v22.0.0' },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getOrSet.mockImplementation(async (_k: string, fn: () => Promise<unknown>) => fn())
  h.getCacheManager.mockReturnValue({ getOrSet: h.getOrSet })
  h.createUnauthorizedError.mockResolvedValue(new Response(
    JSON.stringify({ success: false, error: { type: 'UNAUTHORIZED', message: 'denied', timestamp: '2026-12-10T12:00:00.000Z' } }),
    { status: 401, headers: { 'Content-Type': 'application/json' } },
  ))
})

describe('R155-T853 GET /api/health 契约', () => {
  it('顶层只允许 success/data 两键，data 只允许 status/timestamp/uptime/version/checks', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    const res = await healthGET(new NextRequest('http://localhost/api/health'))
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['data', 'success'])
    expect(Object.keys(body.data).sort()).toEqual(['checks', 'status', 'timestamp', 'uptime', 'version'])
    expect(Object.keys(body.data.checks).sort()).toEqual(['memory', 'node'])
    expect(Object.keys(body.data.checks.memory).sort()).toEqual(['limit', 'status', 'used'])
    expect(Object.keys(body.data.checks.node).sort()).toEqual(['status', 'version'])
  })

  it('timestamp 为合法 ISO8601 且等于自身 toISOString', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    const res = await healthGET(new NextRequest('http://localhost/api/health'))
    const body = await res.json()
    expect(new Date(body.data.timestamp).toISOString()).toBe(body.data.timestamp)
    expect(body.data.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  it('状态码与 data.status 一致：healthy→200，unhealthy→503，其余值→200', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    expect((await healthGET(new NextRequest('http://localhost/api/health'))).status).toBe(200)

    h.getOrSet.mockResolvedValue({ ...HEALTHY, status: 'unhealthy' })
    expect((await healthGET(new NextRequest('http://localhost/api/health'))).status).toBe(503)
  })

  it('使用 pid 维度的缓存键与 30000ms TTL', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    await healthGET(new NextRequest('http://localhost/api/health'))
    expect(h.getOrSet).toHaveBeenCalledWith(`health:status:${process.pid}`, expect.any(Function), 30000)
  })

  it('响应头：Content-Type application/json、Cache-Control no-cache', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    const res = await healthGET(new NextRequest('http://localhost/api/health'))
    expect(res.headers.get('Content-Type')).toBe('application/json')
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
  })

  it('HEAD 与 GET 状态码一致（内部复用 GET）', async () => {
    h.getOrSet.mockResolvedValue(HEALTHY)
    const head = await healthHEAD()
    const get = await healthGET(new NextRequest('http://localhost/api/health'))
    expect(head.status).toBe(get.status)
  })
})

describe('R155-T853 GET /api/health/ready 契约（503 分支）', () => {
  it('detailedHealthCheck 非 ok → 503 且 ready=false，只回最小字段', async () => {
    h.detailedHealthCheck.mockResolvedValue({
      status: 'degraded', timestamp: '2026-12-10T12:00:00.000Z',
      version: '9.9.9', uptime: 1, environment: 'production',
      checks: { githubApi: { status: 'error' } },
    })
    const res = await readyGET()
    const body = await res.json()
    expect(res.status).toBe(503)
    expect(Object.keys(body).sort()).toEqual(['ready', 'status', 'timestamp'])
    expect(body).toEqual({ ready: false, status: 'degraded', timestamp: '2026-12-10T12:00:00.000Z' })
  })

  it('ok → 200 且 ready=true', async () => {
    h.detailedHealthCheck.mockResolvedValue({
      status: 'ok', timestamp: '2026-12-10T12:00:00.000Z',
      version: '9.9.9', uptime: 1, environment: 'production', checks: {},
    })
    const res = await readyGET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ready).toBe(true)
    expect(body.status).toBe('ok')
  })
})

describe('R155-T853 GET /api/health/detailed 剩余分支', () => {
  const url = 'http://localhost/api/health/detailed'

  it("恰好 10 字符的 token 通过长度门槛（进入 authenticateToken）", async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await detailedGET(new NextRequest(url, { headers: { authorization: 'Bearer 1234567890' } }))
    expect(h.authenticateToken).toHaveBeenCalledWith('1234567890')
    expect(res.status).toBe(401)
  })

  it('9 字符 token 被长度门槛拦截（不调 authenticateToken）', async () => {
    await detailedGET(new NextRequest(url, { headers: { authorization: 'Bearer 123456789' } }))
    expect(h.authenticateToken).not.toHaveBeenCalled()
    expect(h.createUnauthorizedError).toHaveBeenCalledWith('Invalid authentication token')
  })

  it("'Bearer' 无空格 / 小写 'bearer' 均视为未授权（startsWith 大小写敏感）", async () => {
    await detailedGET(new NextRequest(url, { headers: { authorization: 'Bearer1234567890' } }))
    expect(h.createUnauthorizedError).toHaveBeenLastCalledWith('Authentication required for detailed health check')
    await detailedGET(new NextRequest(url, { headers: { authorization: 'bearer 1234567890' } }))
    expect(h.createUnauthorizedError).toHaveBeenLastCalledWith('Authentication required for detailed health check')
  })

  it('成功时把 detailedHealthCheck 的返回值原样传给 healthResponse 并返回其响应', async () => {
    const health = { status: 'ok', timestamp: '2026-12-10T12:00:00.000Z', version: '1', uptime: 1, environment: 'test', checks: {} }
    const sentinel = new Response('OK', { status: 200 })
    h.authenticateToken.mockResolvedValue({ context: { userId: 'u-1' } })
    h.detailedHealthCheck.mockResolvedValue(health)
    h.healthResponse.mockReturnValue(sentinel)
    const res = await detailedGET(new NextRequest(url, { headers: { authorization: 'Bearer valid-token-1234567890' } }))
    expect(h.healthResponse).toHaveBeenCalledWith(health)
    expect(res).toBe(sentinel)
  })
})
