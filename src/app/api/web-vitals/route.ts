/**
 * Web Vitals Reporting API
 * 接收并存储 Core Web Vitals 性能指标
 *
 * 功能：
 * - 接收客户端上报的 Web Vitals 数据
 * - 验证数据格式
 * - 存储到数据库（可选）
 * - 转发到分析平台（Sentry, Google Analytics, etc.）
 */

import { NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import { logger } from '@/lib/logger'
import { parseBoundedIntParam, API_MIN_TREND_DAYS, API_MAX_TREND_DAYS } from '@/lib/api/pagination'
import { getWebVitalsDB } from '@/lib/web-vitals-db'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { readJsonBody } from '@/lib/api/read-json-body'

// ============================================
// 类型定义
// ============================================

interface WebVitalMetric {
  id: string
  name: 'LCP' | 'FID' | 'CLS' | 'TTFB' | 'FCP' | 'INP'
  value: number
  rating: 'good' | 'needs-improvement' | 'poor'
  delta: number
  navigationType?: string
  timestamp: number
  route: string
  userAgent?: string
  sessionId?: string
}

interface WebVitalsReport {
  metrics: WebVitalMetric[]
  metadata: {
    url: string
    referrer?: string
    viewportWidth: number
    viewportHeight: number
    deviceType: 'mobile' | 'tablet' | 'desktop'
    connectionType?: string
  }
}

// ============================================
// 辅助函数
// ============================================

/**
 * 检测设备类型
 */
function getDeviceType(userAgent: string): 'mobile' | 'tablet' | 'desktop' {
  const ua = userAgent.toLowerCase()

  if (/tablet|ipad|playbook|silk|kindle|android(?!.*mobi)/i.test(ua)) {
    return 'tablet'
  }

  if (/mobile|android|iphone|ipod|blackberry|opera mini|iemobile|wpdesktop/i.test(ua)) {
    return 'mobile'
  }

  return 'desktop'
}

/**
 * 验证 Web Vitals 数据
 */
function validateMetric(metric: WebVitalMetric): boolean {
  if (!metric.id || !metric.name || typeof metric.value !== 'number') {
    return false
  }

  if (!['LCP', 'FID', 'CLS', 'TTFB', 'FCP', 'INP'].includes(metric.name)) {
    return false
  }

  if (!['good', 'needs-improvement', 'poor'].includes(metric.rating)) {
    return false
  }

  // 验证数值范围
  const validRanges: Record<string, { min: number; max: number }> = {
    LCP: { min: 0, max: 30000 }, // 0-30s
    FID: { min: 0, max: 5000 }, // 0-5s
    CLS: { min: 0, max: 10 }, // 0-10
    TTFB: { min: 0, max: 10000 }, // 0-10s
    FCP: { min: 0, max: 20000 }, // 0-20s
    INP: { min: 0, max: 10000 }, // 0-10s
  }

  const range = validRanges[metric.name]
  if (range && (metric.value < range.min || metric.value > range.max)) {
    return false
  }

  return true
}

/**
 * 发送到 Sentry
 */
function sendToSentry(metrics: WebVitalMetric[]) {
  metrics.forEach(metric => {
    // 发送性能指标到 Sentry
    try {
      Sentry.setMeasurement?.(
        `web_vitals.${metric.name.toLowerCase()}`,
        metric.value,
        'millisecond'
      )

      // 对于 poor 评级，发送事件
      if (metric.rating === 'poor') {
        Sentry.captureMessage(`Poor ${metric.name}: ${metric.value}ms`, {
          level: 'warning',
          tags: {
            metric: metric.name,
            rating: metric.rating,
            route: metric.route,
          },
          extra: {
            value: metric.value,
            delta: metric.delta,
            timestamp: metric.timestamp,
          },
        })
      }
    } catch (error) {
      logger.error(
        '[Web Vitals] Failed to send to Sentry:',
        error instanceof Error ? error : new Error(String(error)),
        { category: 'web-vitals' }
      )
    }
  })
}

/**
 * 计算性能评分
 */
function calculatePerformanceScore(metrics: WebVitalMetric[]): number {
  if (metrics.length === 0) return 0

  const weights: Record<string, number> = {
    LCP: 0.25,
    INP: 0.25,
    CLS: 0.25,
    FCP: 0.15,
    TTFB: 0.1,
  }

  let totalScore = 0
  let totalWeight = 0

  metrics.forEach(metric => {
    const weight = weights[metric.name] || 0
    if (weight === 0) return

    let score = 0
    if (metric.rating === 'good') score = 100
    else if (metric.rating === 'needs-improvement') score = 50
    else score = 0

    totalScore += score * weight
    totalWeight += weight
  })

  return totalWeight > 0 ? Math.round(totalScore / totalWeight) : 0
}

// ============================================
// API Route Handler
// ============================================

export async function POST(request: NextRequest) {
  try {
    // 解析请求体
    const parsed = await readJsonBody<WebVitalsReport>(request)
    if (!parsed.ok) {
      return createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // 验证数据
    if (!body.metrics || !Array.isArray(body.metrics)) {
      return createValidationError('Invalid metrics data')
    }

    if (!body.metadata || !body.metadata.url) {
      return createValidationError('Invalid metadata')
    }

    // 验证每个指标
    const validMetrics = body.metrics.filter(validateMetric)

    if (validMetrics.length === 0) {
      return createValidationError('No valid metrics')
    }

    // 添加元数据
    const userAgent = request.headers.get('user-agent') || ''
    const deviceType = getDeviceType(userAgent)

    const enrichedMetrics: WebVitalMetric[] = validMetrics.map(metric => ({
      ...metric,
      userAgent,
      route: body.metadata.url,
    }))

    // 发送到 Sentry
    sendToSentry(enrichedMetrics)

    // 计算性能评分
    const performanceScore = calculatePerformanceScore(enrichedMetrics)

    // 存储到数据库
    try {
      const db = getWebVitalsDB()
      db.insertMany(
        enrichedMetrics.map(metric => ({
          name: metric.name,
          value: metric.value,
          rating: metric.rating,
          route: metric.route,
          deviceType,
          userAgent: metric.userAgent,
          sessionId: metric.sessionId,
          timestamp: new Date(metric.timestamp),
        }))
      )

      logger.info('[Web Vitals] Metrics stored to database', {
        count: enrichedMetrics.length,
        score: performanceScore,
      })
    } catch (dbError) {
      // Log database error but don't fail the request
      logger.error(
        '[Web Vitals] Failed to store metrics in database:',
        dbError instanceof Error ? dbError : new Error(String(dbError)),
        { category: 'web-vitals' }
      )
    }

    // 返回成功响应
    return createSuccessResponse({
      received: enrichedMetrics.length,
      score: performanceScore,
      timestamp: Date.now(),
    })
  } catch (error) {
    logger.error(
      '[Web Vitals API] Error:',
      error instanceof Error ? error : new Error(String(error)),
      { category: 'web-vitals' }
    )

    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}

/**
 * GET 请求 - 返回 Web Vitals 统计摘要（可选）
 */
export async function GET(request: NextRequest) {
  // 统计摘要是读面：路由级再守一道（即使 proxy 白名单变更也不会裸奔）。
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url)
    const route = searchParams.get('route') || undefined
    // T988：迁移到 src/lib/api/pagination.ts。
    // hours 是「最近 N 小时」窗口，原实现 parseInt("abc") -> NaN 会让
    // getStats 的 startTime 变成 Invalid Date -> 查询结果全空。
    // 新语义：非法/缺失 -> 默认 24 小时；钳制到 [API_MIN_TREND_DAYS, API_MAX_TREND_DAYS]。
    // 注意：该常量以「天」为单位命名，此处按任务单要求用于 hours 窗口上界。
    const hours = parseBoundedIntParam(searchParams.get('hours'), {
      defaultValue: 24,
      min: API_MIN_TREND_DAYS,
      max: API_MAX_TREND_DAYS,
    })

    // 从数据库查询统计数据
    const db = getWebVitalsDB()
    const stats = db.getStats({ route, hours })

    return createSuccessResponse({
      route,
      hours,
      ...stats,
    })
  } catch (error) {
    logger.error(
      '[Web Vitals API] GET Error:',
      error instanceof Error ? error : new Error(String(error)),
      { category: 'web-vitals' }
    )

    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}
