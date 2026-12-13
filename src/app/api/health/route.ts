import { NextRequest, NextResponse } from 'next/server'
/**
 * Health Check API Routes
 *
 * Provides health check endpoints for monitoring and load balancers
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getCacheManager } from '@/lib/cache/CacheManager'
import { createErrorResponse } from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import { withPublicSecurity } from '@/lib/middleware/security'

/**
 * Health check data structure
 */
interface HealthCheckData {
  /** Overall health status */
  status: 'healthy' | 'unhealthy'
  /** Timestamp */
  timestamp: string
  /** Uptime in seconds */
  uptime: number
  /** Version */
  version: string
  /** Service checks */
  checks: {
    memory: {
      status: 'ok' | 'warning'
      used: number
      limit: number
    }
    node: {
      status: 'ok'
      version: string
    }
  }
}

/**
 * API response wrapper - matches test expectations
 */
interface ApiResponse<T> {
  success: boolean
  data: T
}

/**
 * 默认内存上限（MB）——当 HEALTH_MEMORY_LIMIT_MB 未配置或非法时回退。
 * 旧实现把 512 硬编码在函数体内，容器实际 limit 与之无关时会误报 unhealthy。
 */
const DEFAULT_MEMORY_LIMIT_MB = 512

/** 内存告警阈值（占比），保持既有 >90% 语义 */
const MEMORY_WARNING_RATIO = 0.9

/**
 * 解析内存上限（MB）
 *
 * - `HEALTH_MEMORY_LIMIT_MB` 为正整数 → 使用该值
 * - 为 `0` → 不判定上限（永不触发 warning），limit 记为 0
 * - 非法（负数 / 浮点 / 非数字 / 空串 / 缺省）→ 回退 512
 */
export function resolveMemoryLimitMb(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_MEMORY_LIMIT_MB
  const trimmed = raw.trim()
  if (trimmed === '') return DEFAULT_MEMORY_LIMIT_MB
  if (!/^\d+$/.test(trimmed)) return DEFAULT_MEMORY_LIMIT_MB
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0) return DEFAULT_MEMORY_LIMIT_MB
  return parsed
}

/**
 * 读取仓库根 package.json 的 version（失败返回 null）
 */
function readPackageJsonVersion(): string | null {
  try {
    const pkgPath = join(process.cwd(), 'package.json')
    const raw = readFileSync(pkgPath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof (parsed as { version: unknown }).version === 'string'
    ) {
      const value = (parsed as { version: string }).version.trim()
      return value === '' ? null : value
    }
    return null
  } catch {
    return null
  }
}

/**
 * 解析服务版本号
 *
 * 优先级：APP_VERSION → npm_package_version → package.json version → 'unknown'
 * （不再回退到假版本号 '1.0.6'）
 */
export function resolveVersion(env: NodeJS.ProcessEnv = process.env): string {
  const fromAppVersion = env.APP_VERSION?.trim()
  if (fromAppVersion) return fromAppVersion

  const fromNpm = env.npm_package_version?.trim()
  if (fromNpm) return fromNpm

  const fromPackageJson = readPackageJsonVersion()
  if (fromPackageJson) return fromPackageJson

  return 'unknown'
}

/**
 * Collect actual health metrics
 */
function collectHealthMetrics(): HealthCheckData {
  // Get memory usage in MB
  const usedMemory = Math.round(process.memoryUsage().heapUsed / 1024 / 1024)

  // Memory limit: configurable via HEALTH_MEMORY_LIMIT_MB (0 = no limit judgement)
  const memoryLimit = resolveMemoryLimitMb(process.env.HEALTH_MEMORY_LIMIT_MB)

  // Determine memory status — limit 0 means "do not judge", so never warn.
  const memoryStatus =
    memoryLimit > 0 && usedMemory > memoryLimit * MEMORY_WARNING_RATIO ? 'warning' : 'ok'

  // Get uptime in seconds
  const uptime = process.uptime()

  // Get version: APP_VERSION → npm_package_version → package.json → 'unknown'
  const version = resolveVersion(process.env)

  // Get Node.js version
  const nodeVersion = process.version

  return {
    status: memoryStatus === 'warning' ? 'unhealthy' : 'healthy',
    timestamp: new Date().toISOString(),
    uptime,
    version,
    checks: {
      memory: {
        status: memoryStatus,
        used: usedMemory,
        limit: memoryLimit,
      },
      node: {
        status: 'ok',
        version: nodeVersion,
      },
    },
  }
}

/**
 * GET /api/health
 * Basic health check endpoint
 */
export async function GET(request: NextRequest) {
  return withPublicSecurity(async (_req) => {
    try {
      const cacheManager = getCacheManager()

      // Use cache with 30 second TTL to avoid frequent health checks
      const cacheKey = `health:status:${process.pid}`

      const healthData = await cacheManager.getOrSet<HealthCheckData>(
        cacheKey,
        async () => collectHealthMetrics(),
        30000 // 30 seconds
      )

      // Wrap response in API format expected by tests
      const response: ApiResponse<HealthCheckData> = {
        success: true,
        data: healthData,
      }

      return NextResponse.json(response, {
        status: healthData.status === 'unhealthy' ? 503 : 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
        },
      })
    } catch (err) {
      logger.error('Health check failed', err as Error)
      return createErrorResponse(err as Error, 503)
    }
  })(request)
}

/**
 * HEAD /api/health
 * Lightweight health check (returns status code only)
 */
export async function HEAD() {
  try {
    const response = await GET(
      new NextRequest('http://localhost/api/health', {
        method: 'GET',
      })
    )

    // HEAD must not return a body (RFC 9110 §9.3.2). Directly returning the
    // GET response leaks the JSON body to HEAD callers/probes; strip it while
    // preserving status and headers from GET.
    return new NextResponse(null, {
      status: response.status,
      headers: response.headers,
    })
  } catch (_error) {
    return new NextResponse(null, { status: 503 })
  }
}
