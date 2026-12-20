/**
 * @fileoverview /api/database/health CORS 行为测试（R292-A）
 *
 * 背景：修复前该路由用 withCors(handler) 未传 origin，导致生产环境只允许
 * localhost 来源，真实跨域调用（监控/探针/外部看板）直接 403。
 *
 * 修复后：origin 由 getEnvironmentOrigins() 提供 —— 生产读 CORS_ALLOWED_ORIGINS
 * （未配置 → fail-closed），开发/测试读 CORS_DEV_ORIGINS 或 localhost 列表。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---- 数据库相关依赖 mock（与 route.test.ts 保持一致）----
vi.mock('@/lib/db', () => ({
  getDatabaseAsync: vi.fn(),
  getDatabaseStats: vi.fn(),
}))

vi.mock('@/lib/db/migrations', () => ({
  getDatabaseHealth: vi.fn(),
}))

vi.mock('@/lib/db/performance-analyzer', () => ({
  generatePerformanceReport: vi.fn(),
}))

vi.mock('@/lib/db/cache', () => ({
  getCacheStats: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    api: vi.fn(),
    auth: vi.fn(),
    perf: vi.fn(),
    user: vi.fn(),
    security: vi.fn(),
    business: vi.fn(),
    setContext: vi.fn(),
    clearContext: vi.fn(),
    child: vi.fn(),
    updateConfig: vi.fn(),
  },
}))

import { GET, OPTIONS } from '../route'
import { getDatabaseAsync, getDatabaseStats } from '@/lib/db'
import { getDatabaseHealth } from '@/lib/db/migrations'
import { generatePerformanceReport } from '@/lib/db/performance-analyzer'
import { getCacheStats } from '@/lib/db/cache'

const HEALTH_URL = 'http://localhost:3000/api/database/health'

let ipCounter = 0

/**
 * 构造一个带 origin 的请求；每个用例用独立 IP，避免共享限流配额互相干扰。
 */
function makeRequest(options: { origin?: string | null; method?: string; ip?: string } = {}) {
  const headers = new Headers()
  if (options.origin) headers.set('origin', options.origin)
  headers.set('x-forwarded-for', options.ip || `10.0.0.${(ipCounter++ % 250) + 1}`)
  if (options.method === 'OPTIONS') {
    headers.set('access-control-request-method', 'GET')
  }
  return new Request(HEALTH_URL, {
    method: options.method || 'GET',
    headers,
  }) as never
}

describe('/api/database/health CORS (R292-A)', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalAllowed = process.env.CORS_ALLOWED_ORIGINS
  const originalDev = process.env.CORS_DEV_ORIGINS

  beforeEach(() => {
    vi.clearAllMocks()
    ;(getDatabaseAsync as any).mockResolvedValue({ open: true })
    ;(getDatabaseStats as any).mockReturnValue({
      isOpen: true,
      connectionCount: 1,
      isMemoryDatabase: false,
    })
    ;(getDatabaseHealth as any).mockResolvedValue({
      size: { pageCount: 1000, freePages: 50, sizeInMB: 10, fragmentationPercent: 5 },
      migrationVersion: 1,
      latestMigration: 1,
      needsMigration: false,
    })
    ;(generatePerformanceReport as any).mockResolvedValue({
      slowQueries: [],
      missingIndexes: [],
      databaseSize: { sizeInMB: 10 },
      tableAnalyses: [],
    })
    ;(getCacheStats as any).mockReturnValue({ hitRate: 0.9, totalSize: 0, hits: 9, misses: 1, entries: 1 })
  })

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
    if (originalAllowed === undefined) delete process.env.CORS_ALLOWED_ORIGINS
    else process.env.CORS_ALLOWED_ORIGINS = originalAllowed
    if (originalDev === undefined) delete process.env.CORS_DEV_ORIGINS
    else process.env.CORS_DEV_ORIGINS = originalDev
  })

  describe('生产环境（NODE_ENV=production）', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production'
      process.env.CORS_ALLOWED_ORIGINS = 'https://7zi.com,https://monitor.7zi.com'
    })

    it('白名单内 origin → 200 且带 access-control-allow-origin', async () => {
      const response = await GET(makeRequest({ origin: 'https://7zi.com' }))

      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe('https://7zi.com')
    })

    it('白名单内第二个 origin 也放行', async () => {
      const response = await GET(makeRequest({ origin: 'https://monitor.7zi.com' }))

      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe('https://monitor.7zi.com')
    })

    it('白名单外 origin → 403 且不返回健康数据', async () => {
      const response = await GET(makeRequest({ origin: 'https://evil.example.com' }))

      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('CORS_ERROR')
      expect(body.error.reason).toBe('ORIGIN_NOT_ALLOWED')
    })

    it('白名单外 origin 的 403 响应不含 access-control-allow-origin', async () => {
      const response = await GET(makeRequest({ origin: 'https://evil.example.com' }))

      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('未配置 CORS_ALLOWED_ORIGINS → fail-closed（带 Origin 头被拒）', async () => {
      delete process.env.CORS_ALLOWED_ORIGINS

      const response = await GET(makeRequest({ origin: 'https://7zi.com' }))

      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body.error.reason).toBe('CORS_ALLOWED_ORIGINS_NOT_CONFIGURED')
    })

    it('未配置白名单时 403 响应带可诊断信息（allowedOrigins 为空数组）', async () => {
      delete process.env.CORS_ALLOWED_ORIGINS

      const response = await GET(makeRequest({ origin: 'https://7zi.com' }))
      const body = await response.json()

      expect(body.error.allowedOrigins).toEqual([])
      expect(body.error.message).toContain('CORS_ALLOWED_ORIGINS')
    })

    it('无 Origin 头（服务端探针/curl）→ 不被 CORS 拦截', async () => {
      const response = await GET(makeRequest({ origin: null }))

      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('限流响应头 X-RateLimit-* 仍暴露', async () => {
      const response = await GET(makeRequest({ origin: 'https://7zi.com' }))

      expect(response.headers.get('x-ratelimit-limit')).toBe('50')
      expect(response.headers.get('x-ratelimit-remaining')).not.toBeNull()
      expect(response.headers.get('x-ratelimit-reset')).not.toBeNull()
      expect(response.headers.get('access-control-expose-headers')).toContain('X-RateLimit-Remaining')
    })

    it('预检 OPTIONS → 204 且带 CORS 头', async () => {
      const response = await OPTIONS(makeRequest({ origin: 'https://7zi.com', method: 'OPTIONS' }))

      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-origin')).toBe('https://7zi.com')
      expect(response.headers.get('access-control-allow-methods')).toContain('GET')
    })

    it('预检 OPTIONS 白名单外 origin → 403', async () => {
      const response = await OPTIONS(
        makeRequest({ origin: 'https://evil.example.com', method: 'OPTIONS' })
      )

      expect(response.status).toBe(403)
    })
  })

  describe('开发环境（NODE_ENV=development）', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'development'
      delete process.env.CORS_ALLOWED_ORIGINS
      delete process.env.CORS_DEV_ORIGINS
    })

    it('localhost origin → 放行（200）', async () => {
      const response = await GET(makeRequest({ origin: 'http://localhost:3000' }))

      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')
    })

    it('127.0.0.1 origin → 放行', async () => {
      const response = await GET(makeRequest({ origin: 'http://127.0.0.1:3000' }))

      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:3000')
    })

    it('CORS_DEV_ORIGINS 覆盖默认 localhost 列表', async () => {
      process.env.CORS_DEV_ORIGINS = 'http://localhost:4000'

      const allowed = await GET(makeRequest({ origin: 'http://localhost:4000' }))
      expect(allowed.status).toBe(200)
      expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:4000')

      const blocked = await GET(makeRequest({ origin: 'http://localhost:3000' }))
      expect(blocked.status).toBe(403)
    })

    it('开发环境非本地 origin → 403', async () => {
      const response = await GET(makeRequest({ origin: 'https://evil.example.com' }))

      expect(response.status).toBe(403)
    })

    it('开发环境限流头仍暴露', async () => {
      const response = await GET(makeRequest({ origin: 'http://localhost:3000' }))

      expect(response.headers.get('x-ratelimit-limit')).toBe('50')
    })

    it('开发环境预检 OPTIONS → 204 且带 CORS 头', async () => {
      const response = await OPTIONS(
        makeRequest({ origin: 'http://localhost:3000', method: 'OPTIONS' })
      )

      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')
    })
  })
})
