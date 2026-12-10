/**
 * T846 安全契约测试 — GET/HEAD /api/health（公开探针）
 *
 * 真跑：真实 withPublicSecurity 链（限流 100/min、CORS、安全头）、
 * 路由的缓存健康数据组装、200/503 分支。
 * 只桩外部边界：getCacheManager（缓存层）。
 * 本端点为公开探针，无 401/403/400 分支（源码无对应判定）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ mockGetOrSet: vi.fn(), mockGetCacheManager: vi.fn() }))

vi.mock('@/lib/cache/CacheManager', () => ({ getCacheManager: h.mockGetCacheManager }))
vi.mock('@/lib/logger', () => {
  const logger: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const k of ['auth', 'debug', 'info', 'warn', 'error', 'fatal', 'api', 'perf', 'user', 'security', 'business']) {
    logger[k] = vi.fn()
  }
  return { logger, log: logger }
})

import { GET, HEAD } from '../route'

const URL = 'http://localhost/api/health'

function req(ip?: string, headers: Record<string, string> = {}) {
  return new NextRequest(URL, {
    method: 'GET',
    headers: { ...(ip ? { 'x-forwarded-for': ip } : {}), ...headers },
  })
}

const HEALTHY = {
  status: 'healthy',
  timestamp: new Date().toISOString(),
  uptime: 12,
  version: '1.0.6',
  checks: {
    memory: { status: 'ok', used: 100, limit: 512 },
    node: { status: 'ok', version: 'v22.0.0' },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockGetOrSet.mockImplementation(async (_k: string, factory: () => Promise<unknown>) => factory())
  h.mockGetCacheManager.mockReturnValue({ getOrSet: h.mockGetOrSet })
})

describe('GET /api/health — 安全契约 (T846)', () => {
  it('200：健康状态', async () => {
    const res = await GET(req('11.0.0.1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.status).toBe('healthy')
    expect(body.data.checks.memory).toBeDefined()
  })

  it('503：缓存层抛异常 → createErrorResponse(_, 503)', async () => {
    h.mockGetOrSet.mockRejectedValue(new Error('cache down'))
    const res = await GET(req('11.0.0.2'))
    expect(res.status).toBe(503)
  })

  it('503：内存告警状态 unhealthy（collectHealthMetrics 返回 warning 分支经 factory 注入）', async () => {
    h.mockGetOrSet.mockResolvedValue({
      ...HEALTHY,
      status: 'unhealthy',
      checks: { ...HEALTHY.checks, memory: { status: 'warning', used: 500, limit: 512 } },
    })
    const res = await GET(req('11.0.0.3'))
    expect(res.status).toBe(503)
    expect((await res.json()).data.status).toBe('unhealthy')
  })

  it('429：同一 IP 超过 100/min 被限流（SecurityConfigs.public）', async () => {
    const ip = '11.9.9.9'
    let res: Response | undefined
    for (let i = 0; i < 101; i += 1) {
      res = await GET(req(ip))
    }
    expect(res!.status).toBe(429)
    expect((await res!.json()).error.type).toBe('RATE_LIMIT_EXCEEDED')
  })

  it('403：CORS 禁止的 Origin 被拒', async () => {
    const banned = new NextRequest(URL, {
      method: 'GET',
      headers: { origin: 'https://evil.example.com', 'x-forwarded-for': '11.0.0.4' },
    })
    const res = await GET(banned)
    expect(res.status).toBe(403)
    expect((await res.json()).error.type).toBe('CORS_ERROR')
  })

  it('HEAD：与 GET 一致的状态码（源码 HEAD() 无参，内部新建 GET 请求）', async () => {
    h.mockGetOrSet.mockImplementation(async (_k: string, factory: () => Promise<unknown>) => factory())
    const res = await HEAD()
    expect(res.status).toBe(200)
  })
})
