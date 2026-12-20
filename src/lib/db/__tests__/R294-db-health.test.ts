/**
 * R294-A: getDetailedHealth tests (src/lib/db/health.ts)
 * 直测补足：覆盖依赖状态 healthy/degraded/unhealthy、checkDependencies 抛错 → error、字段完整性
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/monitoring/dependency-health', () => ({
  probeDatabase: vi.fn(),
  probeRedis: vi.fn(),
  checkDependencies: vi.fn(),
}))

import { getDetailedHealth } from '@/lib/db/health'
import { checkDependencies } from '@/lib/monitoring/dependency-health'

const mockCheckDependencies = checkDependencies as ReturnType<typeof vi.fn>

const healthyReport = {
  status: 'healthy',
  checks: {
    database: { status: 'up', latencyMs: 10 },
    redis: { status: 'up', latencyMs: 5 },
  },
} as const

const degradedReport = {
  status: 'degraded',
  checks: {
    database: { status: 'up', latencyMs: 10 },
    redis: { status: 'not_configured', latencyMs: 0 },
  },
} as const

const unhealthyReport = {
  status: 'unhealthy',
  checks: {
    database: { status: 'down', latencyMs: 0, error: 'connection_refused' },
    redis: { status: 'up', latencyMs: 5 },
  },
} as const

beforeEach(() => {
  vi.clearAllMocks()
  mockCheckDependencies.mockResolvedValue(healthyReport)
})

describe('getDetailedHealth - 正常 ok 状态', () => {
  it('returns ok when all dependencies up', async () => {
    const result = await getDetailedHealth()
    expect(result.status).toBe('ok')
    expect(result.dependencies).toBe(healthyReport)
  })

  it.each([
    ['timestamp', (r: any) => typeof r.timestamp === 'string'],
    ['version', (r: any) => typeof r.version === 'string'],
    ['uptime', (r: any) => typeof r.uptime === 'number'],
    ['environment', (r: any) => typeof r.environment === 'string'],
  ] as const)('result includes %s field', async (_field, check) => {
    const result = await getDetailedHealth()
    expect(check(result)).toBe(true)
  })

  it('uptime is derived from process.uptime', async () => {
    const result = await getDetailedHealth()
    expect(result.uptime).toBeGreaterThanOrEqual(0)
  })

  it('environment reflects NODE_ENV', async () => {
    const result = await getDetailedHealth()
    expect(['test', 'development', 'production', 'unknown']).toContain(result.environment)
  })

  it('version defaults to unknown when env var missing', async () => {
    const result = await getDetailedHealth()
    expect(result.version).toBe('unknown')
  })
})

describe('getDetailedHealth - degraded 状态', () => {
  it('returns degraded when dependencies not_configured', async () => {
    mockCheckDependencies.mockResolvedValue(degradedReport)
    const result = await getDetailedHealth()
    expect(result.status).toBe('degraded')
    expect(result.dependencies).toBe(degradedReport)
  })
})

describe('getDetailedHealth - unhealthy → error 状态', () => {
  it('returns error when a dependency is down', async () => {
    mockCheckDependencies.mockResolvedValue(unhealthyReport)
    const result = await getDetailedHealth()
    expect(result.status).toBe('error')
    expect(result.dependencies).toBe(unhealthyReport)
  })

  it('returns error when checkDependencies itself throws', async () => {
    mockCheckDependencies.mockRejectedValue(new Error('probe module failure'))
    const result = await getDetailedHealth()
    expect(result.status).toBe('error')
    expect(result.dependencies).toBeUndefined()
  })

  it('returns error when checkDependencies rejects with non-Error value', async () => {
    mockCheckDependencies.mockRejectedValue('string failure')
    const result = await getDetailedHealth()
    expect(result.status).toBe('error')
  })
})

describe('getDetailedHealth - 调用与幂等', () => {
  it('calls checkDependencies exactly once per invocation', async () => {
    await getDetailedHealth()
    expect(mockCheckDependencies).toHaveBeenCalledTimes(1)
  })

  it('concurrent calls all resolve with status', async () => {
    const results = await Promise.all([getDetailedHealth(), getDetailedHealth(), getDetailedHealth()])
    expect(results).toHaveLength(3)
    results.forEach((r) => expect(['ok', 'degraded', 'error']).toContain(r.status))
  })

  it('status mapping rule: healthy→ok', async () => {
    mockCheckDependencies.mockResolvedValue(healthyReport)
    expect((await getDetailedHealth()).status).toBe('ok')
  })

  it('status mapping rule: degraded→degraded', async () => {
    mockCheckDependencies.mockResolvedValue(degradedReport)
    expect((await getDetailedHealth()).status).toBe('degraded')
  })

  it('status mapping rule: unhealthy→error', async () => {
    mockCheckDependencies.mockResolvedValue(unhealthyReport)
    expect((await getDetailedHealth()).status).toBe('error')
  })
})
