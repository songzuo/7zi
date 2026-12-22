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
 *
 * 约定（R309-C 起与实现一致）：
 * - 所有计数字段为 **number**，无数据时为 `0`（不会输出 `null`）。
 *   路由侧由 SQL `COALESCE(SUM(...), 0)` + JS `?? 0` 双保险保证。
 * - `average_rating` 恒为有限数字（1-5 均值，保留 1 位小数；无评分时为 `0`）。
 * - `recent_trend` 固定 7 个点，日期为最近 7 个**自然日（UTC）**，升序，缺失日补 `0`。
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
  /** 平均评分（1-5 的平均值，保留 1 位小数；无评分时为 0；恒为有限数字） */
  average_rating: number
  /** 评分分布（键为 1-5，无评分时为 0） */
  rating_distribution: Record<number, number>
  /** 最近 7 个自然日（UTC）每日趋势，固定 7 点，按日期升序；缺失日补 0 */
  recent_trend: FeedbackTrendPoint[]
}

/**
 * 反馈统计摘要响应的 data 形状
 */
export interface FeedbackSummaryResponseData {
  summary: FeedbackSummary
}
