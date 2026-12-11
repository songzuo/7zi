import { NextRequest, NextResponse } from 'next/server'
/**
 * API Metrics Performance Endpoint
 * 统一的性能指标端点
 *
 * GET /api/metrics/performance - Get all performance metrics (API + rate limits + system)
 */

import { getApiPerformanceReport } from '@/lib/middleware/api-performance'
import { getRateLimitStats } from '@/lib/middleware/rate-limit'
import { logger } from '@/lib/logger'
import { formatFileSize } from '@/lib/utils/format'

interface PerformanceMetricsResponse {
  success: true
  data: {
    apiPerformance?: {
      summary: unknown
      topSlowRequests: unknown[]
      routeCount: number
    }
    rateLimiting?: {
      totalEntries: number
      trackedPaths: string[]
      totalRequestsTracked: number
      pathsCount: number
    }
    system?: {
      uptime: {
        seconds: number
        formatted: string
      }
      memory: {
        heapUsed: string
        heapTotal: string
        external: string
        rss: string
        heapUsedPercent: string
      }
      nodeVersion: string
      platform: string
      arch: string
    }
  }
  timestamp: string
}

/**
 * 该端点暴露内部路由清单、速率限制统计与系统内存/版本，属于运维侦察面，
 * 必须鉴权。方式与 metrics/prometheus 及 7zi-frontend 的 /api/metrics 一致：
 * 共享密钥 METRICS_TOKEN（Authorization: Bearer）；未配置时非生产放行、
 * 生产 fail-closed 返回 401。运维须在 .env.production 双写 METRICS_TOKEN。
 */
function isAuthorized(request: NextRequest): boolean {
  const token = process.env.METRICS_TOKEN
  if (!token) {
    return process.env.NODE_ENV !== 'production'
  }
  const auth = request.headers.get('authorization') || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  return bearer === token
}

const VALID_CATEGORIES = new Set(['all', 'api', 'ratelimit', 'system'])

/**
 * GET /api/metrics/performance
 * 获取综合性能指标（包括API性能、速率限制、系统指标）
 *
 * Query Parameters:
 * - category: "all" | "api" | "ratelimit" | "system" - Filter metrics category (default: "all")
 * - period: "1h" | "24h" | "7d" | "30d" - Time period for historical data (default: "24h")
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ success: false, error: 'unauthorized' }, { status: 401 })
  }

  try {
    const { searchParams } = new URL(request.url)
    const categoryParam = searchParams.get('category') || 'all'
    const category = VALID_CATEGORIES.has(categoryParam) ? categoryParam : 'all'

    const response: PerformanceMetricsResponse = {
      success: true,
      data: {},
      timestamp: new Date().toISOString(),
    }

    // API Performance Metrics
    if (category === 'all' || category === 'api') {
      const apiReport = getApiPerformanceReport()
      response.data.apiPerformance = {
        summary: apiReport.summary,
        topSlowRequests: apiReport.slowRequests.slice(0, 10), // Top 10 slowest
        routeCount: Object.keys(apiReport.routes).length,
      }
    }

    // Rate Limit Metrics
    if (category === 'all' || category === 'ratelimit') {
      const rateLimitStats = getRateLimitStats()
      response.data.rateLimiting = {
        totalEntries: rateLimitStats.totalEntries,
        trackedPaths: rateLimitStats.trackedPaths,
        totalRequestsTracked: rateLimitStats.totalRequests,
        pathsCount: rateLimitStats.trackedPaths.length,
      }
    }

    // System Metrics
    if (category === 'all' || category === 'system') {
      const memUsage = process.memoryUsage()
      const uptime = process.uptime()

      response.data.system = {
        uptime: {
          seconds: uptime,
          formatted: formatUptime(uptime),
        },
        memory: {
          heapUsed: formatBytes(memUsage.heapUsed),
          heapTotal: formatBytes(memUsage.heapTotal),
          external: formatBytes(memUsage.external),
          rss: formatBytes(memUsage.rss),
          heapUsedPercent: ((memUsage.heapUsed / memUsage.heapTotal) * 100).toFixed(2),
        },
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
      }
    }

    logger.debug('[Metrics API] Performance metrics retrieved', {
      category,
      responseSize: JSON.stringify(response.data).length,
    })

    return NextResponse.json(response)
  } catch (error) {
    logger.error('[Metrics API] Failed to retrieve performance metrics', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    })

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to retrieve performance metrics',
      },
      { status: 500 }
    )
  }
}

/**
 * Format bytes to human-readable string
 */
function formatBytes(bytes: number): string {
  // 收敛至 utils/format.ts:formatFileSize。注意输出形态变化（见 T895 报告）：
  // 旧：'0 Bytes'/'1 KB'/'1.5 KB'（去尾随零、Bytes 后缀、单位上限 TB），新：'0.00 B'/'1.00 KB'/'1.50 KB'。
  // 数值与量级一致；>=1PB 旧输出 'NaN/1 undefined' 型错误值，新输出正确 '1.00 PB'。
  return formatFileSize(bytes, 2)
}

/**
 * Format uptime to human-readable string
 */
function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)

  const parts = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0) parts.push(`${hours}h`)
  if (minutes > 0) parts.push(`${minutes}m`)
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`)

  return parts.join(' ')
}
