/**
 * Feedback Summary API Routes
 * 反馈统计摘要 API
 *
 * GET /api/v1/feedback/summary
 * 返回按类型分组的反馈计数、最近7天趋势、平均评分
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
import { FeedbackType, FeedbackStatus, FeedbackPriority } from '@/types/feedback'

/**
 * GET /api/v1/feedback/summary
 * 获取反馈统计摘要
 *
 * 返回:
 * - by_type: 按类型分组的反馈计数
 * - by_status: 按状态分组的反馈计数
 * - by_priority: 按优先级分组的反馈计数
 * - average_rating: 平均评分 (1-5)
 * - rating_distribution: 评分分布 (1-5 的计数)
 * - recent_trend: 最近7天每日反馈计数
 */
export async function GET(request: NextRequest) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const db = await getDatabaseAsync()

    // Single optimized query for all statistics
    const result = db.queryRows(`
      SELECT
        COUNT(*) as total,
        AVG(rating) as avg_rating,
        -- Type counts
        SUM(CASE WHEN type = 'general' THEN 1 ELSE 0 END) as type_general,
        SUM(CASE WHEN type = 'bug' THEN 1 ELSE 0 END) as type_bug,
        SUM(CASE WHEN type = 'feature' THEN 1 ELSE 0 END) as type_feature,
        SUM(CASE WHEN type = 'suggestion' THEN 1 ELSE 0 END) as type_suggestion,
        SUM(CASE WHEN type = 'complaint' THEN 1 ELSE 0 END) as type_complaint,
        SUM(CASE WHEN type = 'compliment' THEN 1 ELSE 0 END) as type_compliment,
        SUM(CASE WHEN type = 'other' THEN 1 ELSE 0 END) as type_other,
        -- Status counts
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as status_pending,
        SUM(CASE WHEN status = 'reviewed' THEN 1 ELSE 0 END) as status_reviewed,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as status_approved,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as status_rejected,
        SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) as status_resolved,
        -- Priority counts
        SUM(CASE WHEN priority = 'low' THEN 1 ELSE 0 END) as priority_low,
        SUM(CASE WHEN priority = 'medium' THEN 1 ELSE 0 END) as priority_medium,
        SUM(CASE WHEN priority = 'high' THEN 1 ELSE 0 END) as priority_high,
        SUM(CASE WHEN priority = 'urgent' THEN 1 ELSE 0 END) as priority_urgent,
        -- Rating distribution
        SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END) as rating_1,
        SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END) as rating_2,
        SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END) as rating_3,
        SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END) as rating_4,
        SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END) as rating_5
      FROM feedbacks
    `)[0] as {
      total: number
      avg_rating: number | null
      type_general: number
      type_bug: number
      type_feature: number
      type_suggestion: number
      type_complaint: number
      type_compliment: number
      type_other: number
      status_pending: number
      status_reviewed: number
      status_approved: number
      status_rejected: number
      status_resolved: number
      priority_low: number
      priority_medium: number
      priority_high: number
      priority_urgent: number
      rating_1: number
      rating_2: number
      rating_3: number
      rating_4: number
      rating_5: number
    }

    // Build by_type using the FeedbackType enum values
    const by_type: Record<FeedbackType, number> = {
      general: result.type_general,
      bug: result.type_bug,
      feature: result.type_feature,
      suggestion: result.type_suggestion,
      complaint: result.type_complaint,
      compliment: result.type_compliment,
      other: result.type_other,
    }

    // Build by_status using the FeedbackStatus enum values
    const by_status: Record<FeedbackStatus, number> = {
      pending: result.status_pending,
      reviewed: result.status_reviewed,
      approved: result.status_approved,
      rejected: result.status_rejected,
      resolved: result.status_resolved,
    }

    // Build by_priority using the FeedbackPriority enum values
    const by_priority: Record<FeedbackPriority, number> = {
      low: result.priority_low,
      medium: result.priority_medium,
      high: result.priority_high,
      urgent: result.priority_urgent,
    }

    // Build rating_distribution
    const rating_distribution: Record<number, number> = {
      1: result.rating_1,
      2: result.rating_2,
      3: result.rating_3,
      4: result.rating_4,
      5: result.rating_5,
    }

    // Calculate average rating (round to 1 decimal place)
    const average_rating = result.avg_rating !== null ? Math.round(result.avg_rating * 10) / 10 : 0

    // Fetch recent 7-day trend (daily counts)
    const sevenDaysAgo = new Date()
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

    const dailyTrendResult = db.queryRows(`
      SELECT
        DATE(created_at) as date,
        COUNT(*) as count
      FROM feedbacks
      GROUP BY DATE(created_at)
      ORDER BY date DESC
      LIMIT 7
    `, [])

    // Build a 7-day trend array (most recent first, then reverse to chronological)
    const dailyCounts: Record<string, number> = {}
    dailyTrendResult.forEach((row) => {
      const rowData = row as { date: string; count: number }
      dailyCounts[rowData.date] = rowData.count
    })

    // Create a 7-day array starting from 7 days ago to today
    const trend: Array<{ date: string; count: number }> = []
    for (let i = 6; i >= 0; i--) {
      const date = new Date()
      date.setDate(date.getDate() - i)
      const dateStr = date.toISOString().split('T')[0]
      trend.push({
        date: dateStr,
        count: dailyCounts[dateStr] || 0,
      })
    }

    const summary = {
      total: result.total,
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
