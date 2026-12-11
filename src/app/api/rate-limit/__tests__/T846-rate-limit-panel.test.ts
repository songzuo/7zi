/**
 * T846 安全契约测试 — /api/rate-limit（管理面板路由）
 *
 * 真跑：路由的 path 子路由分发（health/stats/keys/status/adjust/reset）、
 * 未知端点 404、adjust 缺参 400、状态码与响应体。
 * 只桩外部边界：createRateLimitingGateway（Redis 存储网关）。
 * 本路由无登录态校验（源码未接 auth 中间件），401/403 分支记为 N/A。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockIsConnected: vi.fn(),
  mockGetType: vi.fn(),
  mockCreateGateway: vi.fn(),
}))

vi.mock('@/lib/rate-limiting-gateway', () => ({
  createRateLimitingGateway: h.mockCreateGateway,
}))

import { GET, POST } from '../route'

function req(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockIsConnected.mockResolvedValue(true)
  h.mockGetType.mockReturnValue('memory')
  h.mockCreateGateway.mockReturnValue({
    storage: { isConnected: h.mockIsConnected, getType: h.mockGetType },
  })
})

describe('GET /api/rate-limit/* — 安全契约 (T846)', () => {
  it('200：/health 返回 healthy 与存储类型', async () => {
    const res = await GET(req('/api/rate-limit/health'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.status).toBe('healthy')
    expect(body.data.storage.type).toBe('memory')
    expect(body.data.storage.connected).toBe(true)
  })

  it('200：存储未连接时 status=unhealthy（仍 200，探针语义）', async () => {
    h.mockIsConnected.mockResolvedValue(false)
    const res = await GET(req('/api/rate-limit/health'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.status).toBe('unhealthy')
  })

  it('200：/stats 返回统计与存储信息', async () => {
    const res = await GET(req('/api/rate-limit/stats'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.totalRequests).toBeGreaterThan(0)
    expect(body.data.storage.type).toBe('memory')
  })

  it('200：/keys 返回键列表', async () => {
    const res = await GET(req('/api/rate-limit/keys'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.data.keys)).toBe(true)
    expect(body.data.count).toBe(body.data.keys.length)
  })

  it('200：/status/:layer/:id 返回配额信息', async () => {
    const res = await GET(req('/api/rate-limit/status/ip/1.2.3.4'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.key).toBe('ip:1.2.3.4')
    expect(body.data.limit).toBe(100)
  })

  it('404：未知子端点', async () => {
    const res = await GET(req('/api/rate-limit/nope'))
    expect(res.status).toBe(404)
  })

  it('500：网关抛异常', async () => {
    h.mockCreateGateway.mockImplementation(() => { throw new Error('redis down') })
    const res = await GET(req('/api/rate-limit/health'))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/rate-limit/* — 安全契约 (T846)', () => {
  it('400：adjust 缺 key/layer', async () => {
    const res = await POST(req('/api/rate-limit/adjust', 'POST', {}))
    expect(res.status).toBe(400)
  })

  it('200：adjust 成功', async () => {
    const res = await POST(
      req('/api/rate-limit/adjust', 'POST', { key: 'ip:1.2.3.4', layer: 'ip', newLimit: 200 })
    )
    expect(res.status).toBe(200)
    expect((await res.json()).data.message).toMatch(/adjusted/)
  })

  it('200：reset/:layer/:id 成功', async () => {
    const res = await POST(req('/api/rate-limit/reset/ip/1.2.3.4', 'POST', {}))
    expect(res.status).toBe(200)
    expect((await res.json()).data.data.key).toBe('ip:1.2.3.4')
  })

  it('404：未知 POST 子端点', async () => {
    const res = await POST(req('/api/rate-limit/nope', 'POST', {}))
    expect(res.status).toBe(404)
  })
})
