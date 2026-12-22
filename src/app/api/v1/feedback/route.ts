/**
 * Feedback Summary API Routes
 * 反馈统计摘要 API
 *
 * GET /api/v1/feedback
 * 返回按类型分组的反馈计数、最近 7 个自然日（UTC）趋势、平均评分
 *
 * 鉴权：路由层显式 `requireBearerAuth()`（与 `/api/search/**` 一致），
 * 与 `src/proxy.ts` 的全局兜底构成双保险 —— 即便该路径被绕过 proxy
 * 直接调用（如内部调用 / 单测 / 后续调整 matcher），也不会变成匿名可读。
 */

import { NextRequest } from 'next/server'
import { getDatabaseAsync } from '@/lib/db/index'
import {
  createSuccessResponse,
  createErrorResponse,
} from '@/lib/api/error-handler'
import {
  logRequestStart,
  logRequestComplete,
  logRequestError,
} from '@/lib/api/api-logger'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { FeedbackType, FeedbackStatus, FeedbackPriority } from '@/types/feedback'

/** 趋势窗口长度（自然日） */
const TREND_WINDOW_DAYS = 7

/**
 * 生成最近 N 个自然日（UTC）的日期字符串数组，升序（最早 → 今天）。
 *
 * 口径说明：SQL 侧 `DATE(created_at)` 得到的是 **UTC 日期**（`created_at` 由
 * `datetime('now')` 写入，同样是 UTC）。因此 JS 侧也必须用 UTC 计算窗口，
 * 否则在本地时区与 UTC 日期不一致的时段（本机 Asia/Shanghai 每天 00:00–08:00）
 * 窗口会整体错位一天。实现上以 `Date.UTC` 做纯数值偏移，不依赖本地时区。
 */
function buildUtcDateWindow(days: number): string[] {
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const window: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    window.push(new Date(todayUtc - i * 86400000).toISOString().split('T')[0])
  }
  return window
}

/**
 * GET /api/v1/feedback
 * 获取反馈统计摘要
 *
 * 返回:
 * - total: 反馈总数
 * - by_type: 按类型分组的反馈计数
 * - by_status: 按状态分组的反馈计数
 * - by_priority: 按优先级分组的反馈计数
 * - average_rating: 平均评分 (1-5，保留 1 位小数；无评分时为 0)
 * - rating_distribution: 评分分布 (1-5 的计数)
 * - recent_trend: 最近 7 个自然日（UTC）每日反馈计数，固定 7 点、日期升序
 *
 * 鉴权：Bearer token 缺失 / 无效 → 401（`requireBearerAuth`）。
 */
export async function GET(request: NextRequest) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    // 路由层鉴权（与 proxy 兜底构成双保险）
    const auth = await requireBearerAuth(request)
    if (!auth.ok) {
      logRequestError(metadata, new Error('Unauthorized'), startTime)
      return auth.response
    }

    const db = await getDatabaseAsync()

    // Single optimized query for all statistics
    // 说明：SUM(CASE ...) 在空表时返回 NULL，这里用 COALESCE(..., 0) 在 SQL 侧兜底，
    // 保证输出与 `src/types/feedback-summary.ts` 声明的 `number` 类型一致。
    const result = db.queryRows(`
      SELECT
        COUNT(*) as total,
        AVG(rating) as avg_rating,
        -- Type counts
        COALESCE(SUM(CASE WHEN type = 'general' THEN 1 ELSE 0 END), 0) as type_general,
        COALESCE(SUM(CASE WHEN type = 'bug' THEN 1 ELSE 0 END), 0) as type_bug,
        COALESCE(SUM(CASE WHEN type = 'feature' THEN 1 ELSE 0 END), 0) as type_feature,
        COALESCE(SUM(CASE WHEN type = 'suggestion' THEN 1 ELSE 0 END), 0) as type_suggestion,
        COALESCE(SUM(CASE WHEN type = 'complaint' THEN 1 ELSE 0 END), 0) as type_complaint,
        COALESCE(SUM(CASE WHEN type = 'compliment' THEN 1 ELSE 0 END), 0) as type_compliment,
        COALESCE(SUM(CASE WHEN type = 'other' THEN 1 ELSE 0 END), 0) as type_other,
        -- Status counts
        COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) as status_pending,
        COALESCE(SUM(CASE WHEN status = 'reviewed' THEN 1 ELSE 0 END), 0) as status_reviewed,
        COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) as status_approved,
        COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) as status_rejected,
        COALESCE(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END), 0) as status_resolved,
        -- Priority counts
        COALESCE(SUM(CASE WHEN priority = 'low' THEN 1 ELSE 0 END), 0) as priority_low,
        COALESCE(SUM(CASE WHEN priority = 'medium' THEN 1 ELSE 0 END), 0) as priority_medium,
        COALESCE(SUM(CASE WHEN priority = 'high' THEN 1 ELSE 0 END), 0) as priority_high,
        COALESCE(SUM(CASE WHEN priority = 'urgent' THEN 1 ELSE 0 END), 0) as priority_urgent,
        -- Rating distribution
        COALESCE(SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END), 0) as rating_1,
        COALESCE(SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END), 0) as rating_2,
        COALESCE(SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END), 0) as rating_3,
        COALESCE(SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END), 0) as rating_4,
        COALESCE(SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END), 0) as rating_5
      FROM feedbacks
    `)[0] as {
      total: number
      avg_rating: number | null
      type_general: number | null
      type_bug: number | null
      type_feature: number | null
      type_suggestion: number | null
      type_complaint: number | null
      type_compliment: number | null
      type_other: number | null
      status_pending: number | null
      status_reviewed: number | null
      status_approved: number | null
      status_rejected: number | null
      status_resolved: number | null
      priority_low: number | null
      priority_medium: number | null
      priority_high: number | null
      priority_urgent: number | null
      rating_1: number | null
      rating_2: number | null
      rating_3: number | null
      rating_4: number | null
      rating_5: number | null
    }

    // Build by_type using the FeedbackType enum values（JS 侧再兜一层 ?? 0）
    const by_type: Record<FeedbackType, number> = {
      general: result.type_general ?? 0,
      bug: result.type_bug ?? 0,
      feature: result.type_feature ?? 0,
      suggestion: result.type_suggestion ?? 0,
      complaint: result.type_complaint ?? 0,
      compliment: result.type_compliment ?? 0,
      other: result.type_other ?? 0,
    }

    // Build by_status using the FeedbackStatus enum values
    const by_status: Record<FeedbackStatus, number> = {
      pending: result.status_pending ?? 0,
      reviewed: result.status_reviewed ?? 0,
      approved: result.status_approved ?? 0,
      rejected: result.status_rejected ?? 0,
      resolved: result.status_resolved ?? 0,
    }

    // Build by_priority using the FeedbackPriority enum values
    const by_priority: Record<FeedbackPriority, number> = {
      low: result.priority_low ?? 0,
      medium: result.priority_medium ?? 0,
      high: result.priority_high ?? 0,
      urgent: result.priority_urgent ?? 0,
    }

    // Build rating_distribution
    const rating_distribution: Record<number, number> = {
      1: result.rating_1 ?? 0,
      2: result.rating_2 ?? 0,
      3: result.rating_3 ?? 0,
      4: result.rating_4 ?? 0,
      5: result.rating_5 ?? 0,
    }

    // Calculate average rating (round to 1 decimal place)
    // 类型防御：AVG() 在无行时返回 null；若驱动返回 undefined，
    // Math.round(undefined * 10) 会得到 NaN（JSON 序列化成 null），故用 isFinite 兜底。
    const average_rating =
      Number.isFinite(result.avg_rating) ? Math.round((result.avg_rating as number) * 10) / 10 : 0

    // 趋势窗口：最近 7 个自然日（UTC），与 SQL 的 DATE(created_at) 口径一致
    const trendDates = buildUtcDateWindow(TREND_WINDOW_DAYS)
    const windowStart = trendDates[0]

    // 只统计窗口内的日期（而不是"最近 7 个有数据的日期"）
    const dailyTrendResult = db.queryRows(`
      SELECT
        DATE(created_at) as date,
        COUNT(*) as count
      FROM feedbacks
      WHERE DATE(created_at) >= ?
      GROUP BY DATE(created_at)
      ORDER BY date DESC
      LIMIT ${TREND_WINDOW_DAYS}
    `, [windowStart])

    // Build a 7-day array (most recent first, then reverse to chronological)
    const dailyCounts: Record<string, number> = {}
    dailyTrendResult.forEach((row) => {
      const rowData = row as { date: string; count: number }
      dailyCounts[rowData.date] = rowData.count ?? 0
    })

    // Create a 7-day array starting from 7 days ago to today（UTC，升序）
    const trend: Array<{ date: string; count: number }> = trendDates.map((dateStr) => ({
      date: dateStr,
      count: dailyCounts[dateStr] ?? 0,
    }))

    const summary = {
      total: result.total ?? 0,
      by_type,
      by_status,
      by_priority,
      average_rating,
      rating_distribution,
      recent_trend: trend,
    }

    const response = createSuccessResponse({
      summary,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
