/**
 * T962 — /api/health/detailed 依赖探针（DB / Redis）测试
 *
 * 覆盖：
 * - env 缺省（未配置 → not_configured，不判失败）
 * - DB up / DB down
 * - Redis up / Redis down
 * - 探测超时
 * - 探测抛错被 catch
 * - 整体状态三态映射（healthy / degraded / unhealthy）
 * - 敏感信息不外泄（连接串 / 密码 / 主机名不出现在响应里）
 * - 既有 detailed 响应结构兼容
 *
 * 铁律：不真连数据库 / 不真连 Redis —— 连接层全部 mock。
 * 不用 sleep —— 超时场景用 vi.useFakeTimers() + advanceTimersByTimeAsync()。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// ---------------------------------------------------------------------------
// 连接层 mock（必须在被测模块 import 之前注册）
// ---------------------------------------------------------------------------
vi.mock('@/lib/db/connection', () => ({
  getDatabase: vi.fn(),
}))

vi.mock('@/lib/redis/client', () => ({
  getRedisClient: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}))

import { getDatabase } from '@/lib/db/connection'
import { getRedisClient } from '@/lib/redis/client'
import {
  checkDependencies,
  probeDatabase,
  probeRedis,
  classifyDependencyError,
  resolveProbeTimeoutMs,
  type DependencyCheck,
} from '@/lib/monitoring/dependency-health'
import { detailedHealthCheck, healthResponse, type HealthStatus } from '@/lib/monitoring/health'

const mockGetDatabase = getDatabase as unknown as ReturnType<typeof vi.fn>
const mockGetRedisClient = getRedisClient as unknown as ReturnType<typeof vi.fn>

const mockFetch = vi.fn()
global.fetch = mockFetch

/** 环境变量原始快照（用于逐用例还原） */
const ENV_KEYS = [
  'HEALTH_PROBE_DB',
  'HEALTH_PROBE_REDIS',
  'HEALTH_PROBE_TIMEOUT_MS',
  'REDIS_URL',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_PASSWORD',
  'REDIS_DB',
  'DATABASE_PATH',
  'NEXT_PUBLIC_SENTRY_RELEASE',
] as const

let envSnapshot: Record<string, string | undefined> = {}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockReset()
  mockFetch.mockResolvedValue({ ok: true, status: 200 })

  envSnapshot = {}
  for (const key of ENV_KEYS) {
    envSnapshot[key] = process.env[key]
    delete process.env[key]
  }
  // 探测默认开启（测试环境下需显式 opt-in）
  process.env.HEALTH_PROBE_DB = 'true'
  process.env.HEALTH_PROBE_REDIS = 'true'
})

afterEach(() => {
  vi.useRealTimers()
  for (const key of ENV_KEYS) {
    if (envSnapshot[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = envSnapshot[key]
    }
  }
})

/** 构造一个「DB 查询成功」的 mock 连接 */
function okDatabase() {
  return { query: vi.fn(() => [{ '1': 1 }]) }
}

/** 构造一个「DB 查询抛错」的 mock 连接 */
function failingDatabase(error: unknown) {
  return { query: vi.fn(() => { throw error }) }
}

/** 构造一个「Redis PING 成功」的 mock 客户端 */
function okRedis() {
  return { ping: vi.fn(async () => 'PONG') }
}

describe('T962 依赖探针 —— 基础契约', () => {
  it('依赖维度固定包含 database 与 redis 两个检查项', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()

    expect(Object.keys(report.checks).sort()).toEqual(['database', 'redis'])
  })

  it('每个依赖都输出 status / latencyMs 两个必填字段', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()

    for (const check of Object.values(report.checks)) {
      expect(['up', 'down', 'not_configured']).toContain(check.status)
      expect(typeof check.latencyMs).toBe('number')
      expect(check.latencyMs).toBeGreaterThanOrEqual(0)
    }
  })

  it('error 字段只允许出现脱敏后的分类标签', async () => {
    mockGetDatabase.mockReturnValue(failingDatabase(new Error('boom')))
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()

    const dbError = report.checks.database.error
    expect(typeof dbError).toBe('string')
    expect(dbError).not.toContain('boom')
    expect(dbError).toMatch(/^[a-z_]+$/)
  })
})

describe('T962 依赖探针 —— DB 维度', () => {
  it('DB 查询成功 → status=up 且无 error', async () => {
    const conn = okDatabase()
    mockGetDatabase.mockReturnValue(conn)

    const result = await probeDatabase()

    expect(result.status).toBe('up')
    expect(result.error).toBeUndefined()
    expect(conn.query).toHaveBeenCalled()
  })

  it('DB 查询抛错 → status=down 且带脱敏分类', async () => {
    mockGetDatabase.mockReturnValue(failingDatabase(new Error('SQLITE_CANTOPEN: /secret/path.db')))

    const result = await probeDatabase()

    expect(result.status).toBe('down')
    expect(result.error).toBe('database_unavailable')
  })

  it('DB 客户端模块不可用 → not_configured（不判失败）', async () => {
    mockGetDatabase.mockImplementation(() => {
      throw Object.assign(new Error('Cannot find module'), { code: 'ERR_MODULE_NOT_FOUND' })
    })

    const result = await probeDatabase()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('client_unavailable')
  })

  it('DB 打开时抛出真实故障 → down（不是 not_configured）', async () => {
    mockGetDatabase.mockImplementation(() => {
      throw Object.assign(new Error('db locked'), { code: 'SQLITE_BUSY' })
    })

    const result = await probeDatabase()

    expect(result.status).toBe('down')
    expect(result.error).toBe('database_locked')
  })

  it('DB 查询被卡住（永不 resolve）→ 超时判 down 且 error=timeout', async () => {
    vi.useFakeTimers()
    mockGetDatabase.mockReturnValue({ query: vi.fn(() => new Promise(() => {})) })

    const pending = probeDatabase(500)

    await vi.advanceTimersByTimeAsync(500)
    const result = await pending

    expect(result.status).toBe('down')
    expect(result.error).toBe('timeout')
  })

  it('DB 探测超时时长可配置（HEALTH_PROBE_TIMEOUT_MS）', () => {
    process.env.HEALTH_PROBE_TIMEOUT_MS = '750'
    expect(resolveProbeTimeoutMs()).toBe(750)
  })

  it('HEALTH_PROBE_TIMEOUT_MS 非法值回落默认 2000ms', () => {
    process.env.HEALTH_PROBE_TIMEOUT_MS = 'abc'
    expect(resolveProbeTimeoutMs()).toBe(2000)
  })

  it('HEALTH_PROBE_TIMEOUT_MS 越界值被夹到上限 10000ms', () => {
    process.env.HEALTH_PROBE_TIMEOUT_MS = '999999'
    expect(resolveProbeTimeoutMs()).toBe(10000)
  })

  it('HEALTH_PROBE_DB=false → DB 记为 not_configured 且不碰连接层', async () => {
    process.env.HEALTH_PROBE_DB = 'false'
    const conn = okDatabase()
    mockGetDatabase.mockReturnValue(conn)

    const result = await probeDatabase()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('probe_disabled')
    expect(conn.query).not.toHaveBeenCalled()
  })
})

describe('T962 依赖探针 —— Redis 维度', () => {
  it('未配置 REDIS_URL / REDIS_HOST → not_configured（不判失败）', async () => {
    const result = await probeRedis()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('env_missing')
    expect(mockGetRedisClient).not.toHaveBeenCalled()
  })

  it('配置了 REDIS_URL 且 PING 成功 → status=up', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    const client = okRedis()
    mockGetRedisClient.mockReturnValue(client)

    const result = await probeRedis()

    expect(result.status).toBe('up')
    expect(result.error).toBeUndefined()
    expect(client.ping).toHaveBeenCalled()
  })

  it('PING 抛 ECONNREFUSED → down 且 error=connection_refused', async () => {
    process.env.REDIS_HOST = '127.0.0.1'
    mockGetRedisClient.mockReturnValue({
      ping: vi.fn(async () => {
        throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6379'), {
          code: 'ECONNREFUSED',
        })
      }),
    })

    const result = await probeRedis()

    expect(result.status).toBe('down')
    expect(result.error).toBe('connection_refused')
  })

  it('Redis 认证失败 → error=auth_failed', async () => {
    process.env.REDIS_URL = 'redis://:secret@127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue({
      ping: vi.fn(async () => {
        throw Object.assign(new Error('NOAUTH'), { code: 'NOAUTH' })
      }),
    })

    const result = await probeRedis()

    expect(result.status).toBe('down')
    expect(result.error).toBe('auth_failed')
  })

  it('Redis PING 永不 settle → 超时判 down 且 error=timeout', async () => {
    vi.useFakeTimers()
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue({ ping: vi.fn(() => new Promise(() => {})) })

    const pending = probeRedis(300)

    await vi.advanceTimersByTimeAsync(300)
    const result = await pending

    expect(result.status).toBe('down')
    expect(result.error).toBe('timeout')
  })

  it('HEALTH_PROBE_REDIS=false → Redis 记为 not_configured', async () => {
    process.env.REDIS_REDIS_PLACEHOLDER = ''
    process.env.HEALTH_PROBE_REDIS = 'false'
    mockGetRedisClient.mockReturnValue(okRedis())

    const result = await probeRedis()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('probe_disabled')
    expect(mockGetRedisClient).not.toHaveBeenCalled()
  })

  it('Redis 客户端模块不可用 → not_configured（不判失败）', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockImplementation(() => {
      throw Object.assign(new Error('Cannot find module'), { code: 'ERR_MODULE_NOT_FOUND' })
    })

    const result = await probeRedis()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('client_unavailable')
  })

  it('getRedisClient 返回 undefined（未配置）→ not_configured', async () => {
    process.env.REDIS_HOST = '127.0.0.1'
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await probeRedis()

    expect(result.status).toBe('not_configured')
    expect(result.reason).toBe('client_unavailable')
  })
})

describe('T962 依赖探针 —— 整体状态三态映射', () => {
  it('两个依赖都 up → 依赖维度 status=healthy', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue(okRedis())

    const report = await checkDependencies()

    expect(report.status).toBe('healthy')
  })

  it('DB down → 依赖维度 status=unhealthy', async () => {
    mockGetDatabase.mockReturnValue(failingDatabase(new Error('nope')))
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue(okRedis())

    const report = await checkDependencies()

    expect(report.status).toBe('unhealthy')
  })

  it('Redis down → 依赖维度 status=unhealthy', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue({
      ping: vi.fn(async () => {
        throw new Error('down')
      }),
    })

    const report = await checkDependencies()

    expect(report.status).toBe('unhealthy')
  })

  it('有未配置但无 down → 依赖维度 status=degraded', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()

    expect(report.status).toBe('degraded')
    expect(report.checks.database.status).toBe('up')
    expect(report.checks.redis.status).toBe('not_configured')
  })

  it('两个依赖都未配置 → 依赖维度 status=degraded（不判 unhealthy）', async () => {
    mockGetDatabase.mockReturnValue(undefined)
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()

    expect(report.status).toBe('degraded')
  })
})

describe('T962 detailedHealthCheck —— 集成与状态提升', () => {
  it('依赖全 up 时顶层 status 保持既有判定（ok）', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockReturnValue(okRedis())

    const result = await detailedHealthCheck()

    expect(result.status).toBe('ok')
    expect(result.dependencies?.status).toBe('healthy')
  })

  it('DB down → 顶层 status 升级为 error（HTTP 503）', async () => {
    mockGetDatabase.mockReturnValue(failingDatabase(new Error('SQLITE_CANTOPEN')))
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await detailedHealthCheck()

    expect(result.status).toBe('error')
    expect(result.dependencies?.checks.database.status).toBe('down')
  })

  it('依赖未配置不会把顶层 status 拉成 degraded（避免假红）', async () => {
    mockGetDatabase.mockReturnValue(undefined)
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await detailedHealthCheck()

    expect(result.status).toBe('ok')
    expect(result.dependencies?.status).toBe('degraded')
  })

  it('DB 客户端抛出真实故障时不会被异常抛出中断（记为 down）', async () => {
    mockGetDatabase.mockImplementation(() => {
      throw Object.assign(new Error('unexpected'), { code: 'SQLITE_CANTOPEN' })
    })
    mockGetRedisClient.mockImplementation(() => {
      throw new Error('unexpected')
    })

    const result = await detailedHealthCheck()

    expect(result.dependencies).toBeTruthy()
    expect(result.dependencies?.checks.database.status).toBe('down')
    expect(result.dependencies?.checks.database.error).toBe('database_unavailable')
  })

  it('Redis 客户端抛出真实故障时不会被异常抛出中断（记为 down）', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    process.env.REDIS_URL = 'redis://127.0.0.1:6379'
    mockGetRedisClient.mockImplementation(() => {
      throw Object.assign(new Error('boom'), { code: 'ECONNREFUSED' })
    })

    const result = await detailedHealthCheck()

    expect(result.dependencies?.checks.redis.status).toBe('down')
    expect(result.dependencies?.checks.redis.error).toBe('connection_refused')
  })
})

describe('T962 响应结构兼容与敏感信息', () => {
  it('既有字段（status/timestamp/version/uptime/environment/checks）全部保留', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await detailedHealthCheck()

    expect(result).toHaveProperty('status')
    expect(result).toHaveProperty('timestamp')
    expect(result).toHaveProperty('version')
    expect(result).toHaveProperty('uptime')
    expect(result).toHaveProperty('environment')
    expect(result).toHaveProperty('checks')
    expect(result.checks?.githubApi).toBeTruthy()
    expect(result.checks?.emailService).toBeTruthy()
  })

  it('新增 dependencies 字段不破坏既有 checks 结构（CheckResult 语义不变）', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await detailedHealthCheck()

    const checkValues = Object.values(result.checks ?? {})
    for (const check of checkValues) {
      expect(['ok', 'error']).toContain(check.status)
    }
  })

  it('healthResponse 对 error 状态返回 503，对 ok/degraded 返回 200', async () => {
    const okStatus: HealthStatus = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      uptime: 1,
      environment: 'test',
    }
    const errorStatus: HealthStatus = { ...okStatus, status: 'error' }
    const degradedStatus: HealthStatus = { ...okStatus, status: 'degraded' }

    expect((await healthResponse(okStatus)).status).toBe(200)
    expect((await healthResponse(degradedStatus)).status).toBe(200)
    expect((await healthResponse(errorStatus)).status).toBe(503)
  })

  it('DB 连接串/密码/主机名不会出现在响应里', async () => {
    process.env.DATABASE_PATH = '/srv/secret/app.sqlite'
    mockGetDatabase.mockReturnValue(
      failingDatabase(new Error('SQLITE_CANTOPEN: /srv/secret/app.sqlite (password=hunter2)'))
    )
    mockGetRedisClient.mockReturnValue(undefined)

    const result = await detailedHealthCheck()
    const serialized = JSON.stringify(result)

    expect(serialized).not.toContain('hunter2')
    expect(serialized).not.toContain('/srv/secret')
    expect(serialized).not.toContain('password')
  })

  it('Redis 连接串/密码不会出现在响应里', async () => {
    process.env.REDIS_URL = 'redis://:supersecret@10.0.0.5:6379'
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue({
      ping: vi.fn(async () => {
        throw Object.assign(new Error('NOAUTH Authentication required for redis://:supersecret@10.0.0.5'), {
          code: 'NOAUTH',
        })
      }),
    })

    const result = await detailedHealthCheck()
    const serialized = JSON.stringify(result)

    expect(serialized).not.toContain('supersecret')
    expect(serialized).not.toContain('10.0.0.5')
    expect(serialized).not.toContain('redis://')
  })

  it('脱敏分类器把常见错误码映射为固定枚举', () => {
    expect(classifyDependencyError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe(
      'connection_refused'
    )
    expect(classifyDependencyError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))).toBe(
      'timeout'
    )
    expect(classifyDependencyError(Object.assign(new Error('x'), { code: 'ENOTFOUND' }))).toBe(
      'dns_resolution_failed'
    )
    expect(classifyDependencyError(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }))).toBe(
      'network_unreachable'
    )
    expect(classifyDependencyError(new Error('whatever'))).toBe('unknown_error')
    expect(classifyDependencyError(undefined)).toBe('unknown_error')
  })

  it('脱敏分类器对 AbortError / TimeoutError 归为 timeout', () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    expect(classifyDependencyError(abort)).toBe('timeout')

    const timeout = new Error('slow')
    timeout.name = 'TimeoutError'
    expect(classifyDependencyError(timeout)).toBe('timeout')
  })

  it('not_configured 的依赖不携带 error 字段（避免被误读为故障）', async () => {
    mockGetDatabase.mockReturnValue(okDatabase())
    mockGetRedisClient.mockReturnValue(undefined)

    const report = await checkDependencies()
    const redisCheck: DependencyCheck = report.checks.redis

    expect(redisCheck.status).toBe('not_configured')
    expect(redisCheck.error).toBeUndefined()
    expect(redisCheck.reason).toBeTruthy()
  })
})
