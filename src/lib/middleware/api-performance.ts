/**
 * API Performance Middleware
 * API 性能追踪中间件
 *
 * 功能：
 * - 自动追踪 API 请求响应时间
 * - 慢查询告警（>500ms）
 * - 性能指标收集
 * - 错误率统计
 */

import { NextRequest, NextResponse } from 'next/server'
import { recordCustomMetric } from '@/lib/monitoring/performance.monitor'
import { logger } from '@/lib/logger'

// ============================================
// 类型定义
// ============================================

export interface ApiPerformanceData {
  requestId: string
  method: string
  path: string
  statusCode: number
  duration: number
  timestamp: number
  success: boolean
  errorMessage?: string
  /** Alias kept for consumers that read the recorded failure as `error`. */
  error?: string
}

export interface ApiPerformanceMetrics {
  totalRequests: number
  successfulRequests: number
  failedRequests: number
  averageDuration: number
  maxDuration: number
  minDuration: number
  slowRequests: number // >500ms
  errors: Map<number, number> // status code -> count
}

/**
 * Route-specific performance statistics
 */
export interface RoutePerformanceStats {
  count: number
  avgDuration: number
  maxDuration: number
  minDuration: number
  errors: number
  errorRate: number
  slowRequests: number
  slowRequestRate: number
}

export interface ApiMetricsSummary {
  total: number
  successRate: number
  averageDuration: number
  /** Alias of averageDuration kept for existing dashboard consumers. */
  avgDuration: number
  maxDuration: number
  minDuration: number
  /** Slowest requests (descending), capped at MAX_SLOW_REQUESTS_RETURNED. */
  slowRequests: ApiPerformanceData[]
  /** Number of slow requests, for consumers that only need the count. */
  slowRequestCount: number
  successfulRequests: number
  failedRequests: number
  byPath: Record<string, RoutePerformanceStats>
}

// ============================================
// 配置
// ============================================

const SLOW_REQUEST_THRESHOLD = 500 // 500ms
const CRITICAL_REQUEST_THRESHOLD = 2000 // 2000ms
const MAX_TOTAL_METRICS = 1000

// ============================================
// 性能指标存储（内存中）
// ============================================

export class ApiPerformanceCollector {
  private summary: ApiPerformanceMetrics = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    averageDuration: 0,
    maxDuration: 0,
    minDuration: Infinity,
    slowRequests: 0,
    errors: new Map(),
  }
  private maxRecordsPerRoute = 100
  /** Monotonic insertion sequence; timestamps alone cannot order records
   *  created within the same millisecond. */
  private sequence = 0
  private readonly sequences = new WeakMap<ApiPerformanceData, number>()

  // Public access to metrics for external functions
  public readonly metrics: Map<string, ApiPerformanceData[]> = new Map()

  /**
   * 记录 API 请求性能
   */
  record(data: ApiPerformanceData) {
    if (!this.sequences.has(data)) {
      this.sequences.set(data, this.sequence++)
    }
    const { path } = data

    // 存储到路由特定的列表
    if (!this.metrics.has(path)) {
      this.metrics.set(path, [])
    }

    const routeMetrics = this.metrics.get(path)!
    routeMetrics.push(data)

    // Per-route cap is a floor for pathological single-route floods, but the
    // global cap is the real retention contract (see below). Keep per-route
    // trimming only for extremely long lists so a single busy route can still
    // hold up to the global cap.
    if (routeMetrics.length > Math.max(this.maxRecordsPerRoute, MAX_TOTAL_METRICS)) {
      routeMetrics.shift()
    }

    // Enforce the global retention cap: evict the globally oldest record
    // (smallest timestamp, then earliest insertion) so getApiMetrics()
    // never holds more than MAX_TOTAL_METRICS entries. Timestamps are
    // millisecond-resolution, so a burst of 1001 records can share one
    // timestamp — the strict `<` scans below keep the FIRST such record as
    // victim (earliest insertion), which is exactly the record the cap
    // must drop. (An earlier `<=`-style scan evicted the newest record
    // instead, leaving the truly oldest one behind.)
    let total = 0
    this.metrics.forEach(metrics => {
      total += metrics.length
    })
    while (total > MAX_TOTAL_METRICS) {
      let oldestMetrics: ApiPerformanceData[] | null = null
      let oldestIndex = -1
      let oldestTimestamp = Infinity
      let oldestSequence = Infinity
      for (const metrics of this.metrics.values()) {
        for (let i = 0; i < metrics.length; i++) {
          const candidate = metrics[i]
          const candidateSequence = this.sequences.get(candidate) ?? Number.MAX_SAFE_INTEGER
          if (
            candidate.timestamp < oldestTimestamp ||
            (candidate.timestamp === oldestTimestamp && candidateSequence < oldestSequence)
          ) {
            oldestTimestamp = candidate.timestamp
            oldestSequence = candidateSequence
            oldestMetrics = metrics
            oldestIndex = i
          }
        }
      }
      if (!oldestMetrics || oldestIndex < 0) break
      oldestMetrics.splice(oldestIndex, 1)
      total--
    }

    // 更新汇总统计
    this.updateSummary(data)

    // 记录自定义指标
    recordCustomMetric(`api.${path}`, data.duration, 'api', {
      method: data.method,
      statusCode: data.statusCode,
      success: data.success,
    })

    // 检查慢查询告警
    this.checkSlowRequestAlert(data)
  }

  /**
   * 更新汇总统计
   */
  private updateSummary(data: ApiPerformanceData) {
    this.summary.totalRequests++

    if (data.success) {
      this.summary.successfulRequests++
    } else {
      this.summary.failedRequests++
    }

    // 更新响应时间统计
    if (data.duration > this.summary.maxDuration) {
      this.summary.maxDuration = data.duration
    }

    if (data.duration < this.summary.minDuration) {
      this.summary.minDuration = data.duration
    }

    // 计算平均响应时间
    const totalDuration =
      this.summary.averageDuration * (this.summary.totalRequests - 1) + data.duration
    this.summary.averageDuration = totalDuration / this.summary.totalRequests

    // 检查慢请求
    if (data.duration > SLOW_REQUEST_THRESHOLD) {
      this.summary.slowRequests++
    }

    // 统计错误状态码
    if (!data.success) {
      const errorCount = this.summary.errors.get(data.statusCode) || 0
      this.summary.errors.set(data.statusCode, errorCount + 1)
    }
  }

  /**
   * 检查慢查询告警
   */
  private checkSlowRequestAlert(data: ApiPerformanceData) {
    if (data.duration > CRITICAL_REQUEST_THRESHOLD) {
      logger.error('[API Performance] Critical slow request detected', {
        requestId: data.requestId,
        method: data.method,
        path: data.path,
        statusCode: data.statusCode,
        duration: data.duration,
        timestamp: new Date(data.timestamp).toISOString(),
      })
    } else if (data.duration > SLOW_REQUEST_THRESHOLD) {
      logger.warn('[API Performance] Slow request detected', {
        requestId: data.requestId,
        method: data.method,
        path: data.path,
        statusCode: data.statusCode,
        duration: data.duration,
        timestamp: new Date(data.timestamp).toISOString(),
      })
    }
  }

  /**
   * 获取所有指标
   */
  getAllMetrics(): Map<string, ApiPerformanceData[]> {
    return this.metrics
  }

  /**
   * 获取汇总统计
   */
  getSummary(): ApiPerformanceMetrics {
    return {
      ...this.summary,
      errors: new Map(this.summary.errors), // 返回副本
    }
  }

  /**
   * 获取特定路由的指标
   */
  getRouteMetrics(path: string): ApiPerformanceData[] {
    return this.metrics.get(path) || []
  }

  /**
   * 获取慢请求列表（>500ms）
   */
  getSlowRequests(): ApiPerformanceData[] {
    const slowRequests: ApiPerformanceData[] = []

    this.metrics.forEach(metrics => {
      metrics.filter(m => m.duration > SLOW_REQUEST_THRESHOLD).forEach(m => slowRequests.push(m))
    })

    // 按响应时间降序排序
    return slowRequests.sort((a, b) => b.duration - a.duration)
  }

  /**
   * 获取性能报告数据
   */
  getReportData(): {
    summary: Omit<ApiPerformanceMetrics, 'errors'> & { errors: Record<number, number> }
    slowRequests: ApiPerformanceData[]
    routes: Record<string, RoutePerformanceStats>
  } {
    // 转换 errors Map 为对象
    const errorsRecord: Record<number, number> = {}
    this.summary.errors.forEach((count, code) => {
      errorsRecord[code] = count
    })

    // 计算每个路由的统计
    const routes: Record<string, RoutePerformanceStats> = {}

    this.metrics.forEach((metrics, path) => {
      const durations = metrics.map(m => m.duration)
      const errors = metrics.filter(m => !m.success).length

      routes[path] = {
        count: metrics.length,
        avgDuration: durations.reduce((a, b) => a + b, 0) / durations.length,
        maxDuration: Math.max(...durations),
        minDuration: Math.min(...durations),
        errorRate: (errors / metrics.length) * 100,
        errors,
        slowRequests: metrics.filter(m => m.duration > SLOW_REQUEST_THRESHOLD).length,
        slowRequestRate:
          (metrics.filter(m => m.duration > SLOW_REQUEST_THRESHOLD).length / metrics.length) * 100,
      }
    })

    return {
      summary: {
        ...this.summary,
        errors: errorsRecord,
      },
      slowRequests: this.getSlowRequests(),
      routes,
    }
  }

  /**
   * 清除所有指标
   */
  clear() {
    this.metrics.clear()
    this.summary = {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      averageDuration: 0,
      maxDuration: 0,
      minDuration: Infinity,
      slowRequests: 0,
      errors: new Map(),
    }
  }
}

// ============================================
// 单例
// ============================================

export const apiPerformanceCollector = new ApiPerformanceCollector()

// ============================================
// 请求包装器
// ============================================

/**
 * 包装 API 请求处理器，自动记录性能
 */
export function withApiPerformanceTracking(
  handler: (request: NextRequest) => Promise<NextResponse>
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const startTime = Date.now()
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`

    // 添加 requestId 到请求头
    const requestWithId = new NextRequest(request, {
      headers: new Headers(request.headers),
    })
    requestWithId.headers.set('x-request-id', requestId)

    try {
      // 执行原始处理器
      const response = await handler(requestWithId)

      // 计算响应时间
      const duration = Date.now() - startTime
      const url = new URL(request.url)
      const path = url.pathname

      // 记录性能数据
      apiPerformanceCollector.record({
        requestId,
        method: request.method,
        path,
        statusCode: response.status,
        duration,
        timestamp: Date.now(),
        success: response.status >= 200 && response.status < 400,
      })

      // 添加性能响应头
      response.headers.set('x-request-id', requestId)
      response.headers.set('x-response-time', `${duration.toFixed(2)}ms`)

      return response
    } catch (error) {
      // 计算响应时间
      const duration = Date.now() - startTime
      const url = new URL(request.url)
      const path = url.pathname

      // 记录错误性能数据
      apiPerformanceCollector.record({
        requestId,
        method: request.method,
        path,
        statusCode: 500,
        duration,
        timestamp: Date.now(),
        success: false,
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
        error: error instanceof Error ? error.message : 'Unknown error',
      })

      // 重新抛出错误
      throw error
    }
  }
}

// ============================================
// 获取性能报告
// ============================================

export function getApiPerformanceReport() {
  return apiPerformanceCollector.getReportData()
}

export function clearApiPerformanceData() {
  apiPerformanceCollector.clear()
}

/**
 * 获取 API 指标汇总（面向仪表盘消费方）
 */
export function getApiMetricsSummary(): ApiMetricsSummary {
  const report = apiPerformanceCollector.getReportData()
  const summary = report.summary

  return {
    total: summary.totalRequests,
    successRate:
      summary.totalRequests > 0 ? (summary.successfulRequests / summary.totalRequests) * 100 : 0,
    averageDuration: summary.averageDuration,
    avgDuration: summary.averageDuration,
    maxDuration: summary.maxDuration,
    minDuration: summary.minDuration === Infinity ? 0 : summary.minDuration,
    slowRequests: report.slowRequests,
    slowRequestCount: summary.slowRequests,
    successfulRequests: summary.successfulRequests,
    failedRequests: summary.failedRequests,
    byPath: Object.entries(report.routes).reduce(
      (acc, [path, stats]) => {
        acc[path] = stats
        return acc
      },
      {} as Record<string, RoutePerformanceStats>
    ),
  }
}

/**
 * 获取全部 API 性能指标记录
 */
export function getApiMetrics(): ApiPerformanceData[] {
  const data: ApiPerformanceData[] = []
  apiPerformanceCollector.metrics.forEach(metrics => {
    data.push(...metrics)
  })
  return data
}

/**
 * 获取最近 N 分钟内的 API 性能指标记录
 */
export function getRecentMetrics(minutes: number = 5): ApiPerformanceData[] {
  const cutoff = Date.now() - minutes * 60 * 1000
  const recentMetrics: ApiPerformanceData[] = []

  apiPerformanceCollector.metrics.forEach(metrics => {
    metrics.filter(m => m.timestamp >= cutoff).forEach(m => recentMetrics.push(m))
  })

  return recentMetrics
}

/**
 * 清除性能数据
 */
export function clearApiMetrics() {
  apiPerformanceCollector.clear()
}

/**
 * Method decorator that times a call, records it under `label`, and
 * transparently returns/rejects with the original outcome.
 */
export function trackApiCall(label?: string) {
  return function (
    _target: unknown,
    propertyKey: string | symbol,
    descriptor: PropertyDescriptor
  ): PropertyDescriptor {
    const original = descriptor.value as (
      ...args: unknown[]
    ) => Promise<unknown> | unknown
    const metricLabel = label || String(propertyKey)

    descriptor.value = async function (this: unknown, ...args: unknown[]) {
      const startTime = Date.now()
      const requestId = `decorator_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
      try {
        const result = await original.apply(this, args)
        apiPerformanceCollector.record({
          requestId,
          method: metricLabel,
          path: metricLabel,
          statusCode: 200,
          duration: Date.now() - startTime,
          timestamp: Date.now(),
          success: true,
        })
        return result
      } catch (error) {
        apiPerformanceCollector.record({
          requestId,
          method: metricLabel,
          path: metricLabel,
          statusCode: 500,
          duration: Date.now() - startTime,
          timestamp: Date.now(),
          success: false,
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
          error: error instanceof Error ? error.message : 'Unknown error',
        })
        throw error
      }
    }

    return descriptor
  }
}
