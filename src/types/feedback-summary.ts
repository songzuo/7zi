/**
 * Feedback Summary API types
 * 反馈统计摘要 API 的类型定义
 *
 * 新增文件：仅定义反馈统计摘要响应的形状。
 * 依赖 @/types/feedback 中的枚举，不重复定义。
 */

import { FeedbackType, FeedbackStatus, FeedbackPriority } from './feedback'

/**
 * 单日趋势条目（日期为 YYYY-MM-DD UTC）
 */
export interface FeedbackTrendPoint {
  date: string
  count: number
}

/**
 * 反馈统计摘要
 */
export interface FeedbackSummary {
  /** 总反馈数 */
  total: number
  /** 按类型分组的反馈计数 */
  by_type: Record<FeedbackType, number>
  /** 按状态分组的反馈计数 */
  by_status: Record<FeedbackStatus, number>
  /** 按优先级分组的反馈计数 */
  by_priority: Record<FeedbackPriority, number>
  /** 平均评分（1-5 的平均值，保留 1 位小数；无评分时为 0） */
  average_rating: number
  /** 评分分布（键为 1-5） */
  rating_distribution: Record<number, number>
  /** 最近7天每日趋势（按时间升序排列） */
  recent_trend: FeedbackTrendPoint[]
}

/**
 * 反馈统计摘要响应的 data 形状
 */
export interface FeedbackSummaryResponseData {
  summary: FeedbackSummary
}
