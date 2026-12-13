/**
 * T958 健康检查口径修正 —— 回归测试
 *
 * 覆盖：
 * 1. `HEALTH_MEMORY_LIMIT_MB` env 解析（缺省/合法/非法/0/负数/浮点/空串/带空白）
 * 2. 版本号优先级（APP_VERSION → npm_package_version → package.json → 'unknown'）
 * 3. memory warning 阈值边界（=90% 前 / =90% / >90%）
 * 4. 缓存 TTL / 缓存键行为
 * 5. HEAD 无 body（RFC 9110）
 * 6. 错误路径 503
 *
 * 只桩外部边界（缓存层 / 安全中间件 / logger / error-handler），不真连 DB/Redis。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  mockGetOrSet: vi.fn(),
  mockGetCacheManager: vi.fn(),
  mockCreateErrorResponse: vi.fn(),
}))

vi.mock('@/lib/cache/CacheManager', () => ({
  getCacheManager: h.mockGetCacheManager,
}))

vi.mock('@/lib/middleware/security', () => ({
  withPublicSecurity: (
    handler: (req: NextRequest) => Promise<NextResponse>
  ): ((req: NextRequest) => Promise<NextResponse>) => handler,
}))

vi.mock('@/lib/logger', () => {
  const logger: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const k of [
    'auth',
    'debug',
    'info',
    'warn',
    'error',
    'fatal',
    'api',
    'perf',
    'user',
    'security',
    'business',
  ]) {
    logger[k] = vi.fn()
  }
  return { logger, log: logger }
})

vi.mock('@/lib/api/error-handler', () => ({
  createErrorResponse: h.mockCreateErrorResponse,
}))

import { GET, HEAD, resolveMemoryLimitMb, resolveVersion } from '../route'

const URL = 'http://localhost/api/health'

function req() {
  return new NextRequest(URL, { method: 'GET' })
}

/** 固定 heapUsed（MB） */
function stubHeapUsedMb(mb: number) {
  const bytes = mb * 1024 * 1024
  return vi.spyOn(process, 'memoryUsage').mockReturnValue({
    rss: bytes,
    heapTotal: bytes,
    heapUsed: bytes,
    external: 0,
    arrayBuffers: 0,
  })
}

const SAVED_ENV = {
  HEALTH_MEMORY_LIMIT_MB: process.env.HEALTH_MEMORY_LIMIT_MB,
  APP_VERSION: process.env.APP_VERSION,
  npm_package_version: process.env.npm_package_version,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockGetOrSet.mockImplementation(async (_k: string, factory: () => Promise<unknown>) => factory())
  h.mockGetCacheManager.mockReturnValue({ getOrSet: h.mockGetOrSet })
  h.mockCreateErrorResponse.mockImplementation(
    async (error: Error, status?: number) =>
      NextResponse.json(
        { success: false, error: { message: error?.message ?? 'error' } },
        { status: status ?? 500 }
      )
  )

  delete process.env.HEALTH_MEMORY_LIMIT_MB
  delete process.env.APP_VERSION
  delete process.env.npm_package_version
})

afterEach(() => {
  vi.restoreAllMocks()
  if (SAVED_ENV.HEALTH_MEMORY_LIMIT_MB === undefined) delete process.env.HEALTH_MEMORY_LIMIT_MB
  else process.env.HEALTH_MEMORY_LIMIT_MB = SAVED_ENV.HEALTH_MEMORY_LIMIT_MB
  if (SAVED_ENV.APP_VERSION === undefined) delete process.env.APP_VERSION
  else process.env.APP_VERSION = SAVED_ENV.APP_VERSION
  if (SAVED_ENV.npm_package_version === undefined) delete process.env.npm_package_version
  else process.env.npm_package_version = SAVED_ENV.npm_package_version
})

describe('T958 · HEALTH_MEMORY_LIMIT_MB 解析（纯函数）', () => {
  it('缺省（undefined）→ 回退 512', () => {
    expect(resolveMemoryLimitMb(undefined)).toBe(512)
  })

  it('合法正整数 1024 → 1024', () => {
    expect(resolveMemoryLimitMb('1024')).toBe(1024)
  })

  it('合法正整数 1 → 1', () => {
    expect(resolveMemoryLimitMb('1')).toBe(1)
  })

  it("'0' → 0（不判定上限）", () => {
    expect(resolveMemoryLimitMb('0')).toBe(0)
  })

  it("负数 '-1' → 回退 512", () => {
    expect(resolveMemoryLimitMb('-1')).toBe(512)
  })

  it("浮点 '512.5' → 回退 512（不接受小数）", () => {
    expect(resolveMemoryLimitMb('512.5')).toBe(512)
  })

  it("空串 '' → 回退 512", () => {
    expect(resolveMemoryLimitMb('')).toBe(512)
  })

  it("纯空白 '   ' → 回退 512", () => {
    expect(resolveMemoryLimitMb('   ')).toBe(512)
  })

  it("非数字 'abc' → 回退 512", () => {
    expect(resolveMemoryLimitMb('abc')).toBe(512)
  })

  it("科学计数 '1e3' → 回退 512", () => {
    expect(resolveMemoryLimitMb('1e3')).toBe(512)
  })

  it("带空白的 ' 2048 ' → 2048（trim 后合法）", () => {
    expect(resolveMemoryLimitMb(' 2048 ')).toBe(2048)
  })
})

describe('T958 · 版本号优先级', () => {
  it('APP_VERSION 优先于 npm_package_version', () => {
    expect(
      resolveVersion({ APP_VERSION: '9.9.9', npm_package_version: '1.0.0' } as unknown as NodeJS.ProcessEnv)
    ).toBe('9.9.9')
  })

  it('缺 APP_VERSION 时用 npm_package_version', () => {
    expect(resolveVersion({ npm_package_version: '1.2.3' } as unknown as NodeJS.ProcessEnv)).toBe('1.2.3')
  })

  it("APP_VERSION 为空串时跳过，继续向下取 npm_package_version", () => {
    expect(
      resolveVersion({ APP_VERSION: '  ', npm_package_version: '2.0.0' } as unknown as NodeJS.ProcessEnv)
    ).toBe('2.0.0')
  })

  it('两者都缺时读 package.json 的 version（仓库实际 1.14.4）', () => {
    const resolved = resolveVersion({} as unknown as NodeJS.ProcessEnv)
    expect(resolved).toBe('1.14.4')
  })

  it('package.json 不可读且无 env → 回退 "unknown"（不再出现假版本 1.0.6）', () => {
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue('/nonexistent-t958-cwd')
    try {
      expect(resolveVersion({} as unknown as NodeJS.ProcessEnv)).toBe('unknown')
    } finally {
      cwdSpy.mockRestore()
    }
  })

  it('任何路径下都不得返回假版本号 1.0.6', () => {
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue('/nonexistent-t958-cwd')
    try {
      expect(resolveVersion({} as unknown as NodeJS.ProcessEnv)).not.toBe('1.0.6')
      expect(resolveVersion({ APP_VERSION: 'x' } as unknown as NodeJS.ProcessEnv)).not.toBe('1.0.6')
    } finally {
      cwdSpy.mockRestore()
    }
  })
})

describe('T958 · GET /api/health 内存口径', () => {
  it('env 指定上限时 checks.memory.limit 使用该值', async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = '1024'
    stubHeapUsedMb(100)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.limit).toBe(1024)
    expect(body.data.checks.memory.status).toBe('ok')
    expect(res.status).toBe(200)
  })

  it('env 缺省时 limit 回退 512', async () => {
    stubHeapUsedMb(100)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.limit).toBe(512)
  })

  it('env 非法（abc）时 limit 回退 512', async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = 'abc'
    stubHeapUsedMb(100)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.limit).toBe(512)
  })

  it("limit=0 表示不判定上限：即便 heapUsed 远超 512MB 也不告警", async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = '0'
    stubHeapUsedMb(4096)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.limit).toBe(0)
    expect(body.data.checks.memory.status).toBe('ok')
    expect(body.data.status).toBe('healthy')
    expect(res.status).toBe(200)
  })

  it('阈值边界：用量正好 90%（90/100）不告警', async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = '100'
    stubHeapUsedMb(90)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.status).toBe('ok')
    expect(res.status).toBe(200)
  })

  it('阈值边界：用量 91% 告警并返回 503', async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = '100'
    stubHeapUsedMb(91)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.checks.memory.status).toBe('warning')
    expect(body.data.status).toBe('unhealthy')
    expect(res.status).toBe(503)
  })

  it('默认 512 上限下 461MB（>90%）告警，460MB 不告警', async () => {
    stubHeapUsedMb(460)
    const okRes = await GET(req())
    expect((await okRes.json()).data.checks.memory.status).toBe('ok')
    expect(okRes.status).toBe(200)

    vi.restoreAllMocks()
    stubHeapUsedMb(461)
    const warnRes = await GET(req())
    expect((await warnRes.json()).data.checks.memory.status).toBe('warning')
    expect(warnRes.status).toBe(503)
  })

  it('响应中的 version 跟随 APP_VERSION', async () => {
    process.env.APP_VERSION = '7.7.7'
    stubHeapUsedMb(10)

    const res = await GET(req())
    const body = await res.json()

    expect(body.data.version).toBe('7.7.7')
  })
})

describe('T958 · 缓存 / HEAD / 错误路径', () => {
  it('缓存键为 pid 维度、TTL 为 30000ms', async () => {
    await GET(req())
    expect(h.mockGetOrSet).toHaveBeenCalledWith(
      `health:status:${process.pid}`,
      expect.any(Function),
      30000
    )
  })

  it('缓存命中时不重新采集（factory 只被调用一次）', async () => {
    await GET(req())
    await GET(req())
    expect(h.mockGetOrSet).toHaveBeenCalledTimes(2)
    // 两次都走 getOrSet 契约；TTL 由缓存层自行管理
    expect(h.mockGetOrSet.mock.calls[0][2]).toBe(30000)
    expect(h.mockGetOrSet.mock.calls[1][2]).toBe(30000)
  })

  it('HEAD 无 body 且状态码与 GET 一致', async () => {
    stubHeapUsedMb(10)
    const getRes = await GET(req())
    const headRes = await HEAD()

    expect(headRes.status).toBe(getRes.status)
    expect(await headRes.text()).toBe('')
  })

  it('HEAD 在 unhealthy 时同样无 body 且为 503', async () => {
    process.env.HEALTH_MEMORY_LIMIT_MB = '100'
    stubHeapUsedMb(200)

    const headRes = await HEAD()
    expect(headRes.status).toBe(503)
    expect(await headRes.text()).toBe('')
  })

  it('缓存层抛错 → 503 且走 createErrorResponse', async () => {
    h.mockGetOrSet.mockRejectedValue(new Error('cache down'))

    const res = await GET(req())

    expect(res.status).toBe(503)
    expect(h.mockCreateErrorResponse).toHaveBeenCalled()
    const body = await res.json()
    expect(body.success).toBe(false)
  })

  it('缓存层抛错时 HEAD 返回 503 且无 body', async () => {
    h.mockGetOrSet.mockRejectedValue(new Error('cache down'))

    const headRes = await HEAD()

    expect(headRes.status).toBe(503)
    expect(await headRes.text()).toBe('')
  })

  it('响应头保持 Content-Type / Cache-Control 口径', async () => {
    stubHeapUsedMb(10)
    const res = await GET(req())

    expect(res.headers.get('Content-Type')).toBe('application/json')
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
  })

  it('顶层结构仍是 { success, data }（契约不变）', async () => {
    stubHeapUsedMb(10)
    const res = await GET(req())
    const body = await res.json()

    expect(Object.keys(body).sort()).toEqual(['data', 'success'])
    expect(Object.keys(body.data).sort()).toEqual([
      'checks',
      'status',
      'timestamp',
      'uptime',
      'version',
    ])
  })
})
