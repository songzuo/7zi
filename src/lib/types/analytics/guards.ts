/**
 * Analytics Runtime Guards & Factories
 * 分析类型运行时守卫与工厂函数
 *
 * 背景：src/lib/types/analytics.ts 与 src/lib/types/analytics/realtime.ts
 * 是**纯类型声明**（interface / type alias），编译后运行时被完全擦除，
 * 无法直接产出可执行用例。TypeScript 的类型系统本身没有运行时表示，
 * 因此「类型正确性」只能靠编译期检查，而不是单元测试。
 *
 * 本模块把类型契约中**可运行时判定**的那部分显式化：
 * - 守卫函数（type guard）：把 `TimeRange` / `ChartType` / `ExportFormat`
 *   等联合类型变成真实的运行时校验，可用于 API 入参校验 / 报表配置解析。
 * - 工厂函数：为 `AnalyticsFilters` / `AnalyticsMetrics` 等结构提供
 *   带默认值的构造入口，避免各处手写不完整的对象字面量。
 *
 * 所有联合类型的取值都**从类型定义派生**（TS 编译期保证 `as const` 数组
 * 与联合类型一致），不会与 src/lib/types/analytics.ts 脱节。
 */

import type {
  AgentMetrics,
  AnalyticsFilters,
  AnalyticsMetrics,
  ChartType,
  ExportFormat,
  PerformanceMetrics,
  RevenueMetrics,
  Statistic,
  TaskMetrics,
  TimeRange,
  TrendAnalysis,
  UserMetrics,
} from '../analytics'
import type { RealtimeUpdateMessage, WebSocketStatus } from './realtime'

// ============================================================================
// 常量（运行时可用的联合类型取值表）
// ============================================================================

/** TimeRange 联合类型的全部合法取值 */
export const TIME_RANGES = ['today', 'week', 'month', 'quarter', 'year', 'custom'] as const satisfies readonly TimeRange[]

/** ChartType 联合类型的全部合法取值 */
export const CHART_TYPES = [
  'line',
  'area',
  'bar',
  'pie',
  'donut',
  'radar',
  'scatter',
  'heatmap',
] as const satisfies readonly ChartType[]

/**
 * ExportFormat 联合类型的全部合法取值。
 *
 * 注意：与 /api/analytics/export 的实现保持一致 —— 仅 csv/xlsx/json，
 * 不含 pdf（服务端尚未实现 PDF 导出，传入 pdf 会被拒绝并返回 400）。
 */
export const EXPORT_FORMATS = ['csv', 'xlsx', 'json'] as const satisfies readonly ExportFormat[]

/** WebSocketStatus 联合类型的全部合法取值 */
export const WEB_SOCKET_STATUSES = [
  'connecting',
  'connected',
  'disconnected',
  'error',
  'reconnecting',
] as const satisfies readonly WebSocketStatus[]

/** RealtimeUpdateMessage.type 的全部合法取值 */
export const REALTIME_MESSAGE_TYPES = [
  'metrics_update',
  'task_status_update',
  'performance_update',
  'efficiency_update',
] as const satisfies readonly RealtimeUpdateMessage['type'][]

// ============================================================================
// 类型守卫
// ============================================================================

/** 判断是否为合法的 TimeRange */
export function isTimeRange(value: unknown): value is TimeRange {
  return typeof value === 'string' && (TIME_RANGES as readonly string[]).includes(value)
}

/** 判断是否为合法的 ChartType */
export function isChartType(value: unknown): value is ChartType {
  return typeof value === 'string' && (CHART_TYPES as readonly string[]).includes(value)
}

/**
 * 判断是否为合法的 ExportFormat。
 *
 * 'pdf' 不在白名单内 —— 服务端未实现 PDF 导出，必须被拒绝。
 */
export function isExportFormat(value: unknown): value is ExportFormat {
  return typeof value === 'string' && (EXPORT_FORMATS as readonly string[]).includes(value)
}

/** 判断是否为合法的 WebSocketStatus */
export function isWebSocketStatus(value: unknown): value is WebSocketStatus {
  return typeof value === 'string' && (WEB_SOCKET_STATUSES as readonly string[]).includes(value)
}

/** 判断是否为合法的 RealtimeUpdateMessage.type */
export function isRealtimeMessageType(value: unknown): value is RealtimeUpdateMessage['type'] {
  return (
    typeof value === 'string' &&
    (REALTIME_MESSAGE_TYPES as readonly string[]).includes(value)
  )
}

/**
 * 判断是否为合法的 AnalyticsFilters（结构级守卫）。
 *
 * 只校验**契约必需字段**（timeRange），其余字段是可选的。
 */
export function isAnalyticsFilters(value: unknown): value is AnalyticsFilters {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return isTimeRange(candidate.timeRange)
}

// ============================================================================
// 工厂函数（默认值）
// ============================================================================

/**
 * 构造 AnalyticsFilters，缺省 timeRange = 'week'。
 * 传入的 overrides 会覆盖默认值。
 */
export function createDefaultAnalyticsFilters(
  overrides: Partial<AnalyticsFilters> = {}
): AnalyticsFilters {
  return {
    timeRange: 'week',
    ...overrides,
  }
}

/** 构造全零的 AgentMetrics */
export function createEmptyAgentMetrics(): AgentMetrics {
  return {
    total: 0,
    active: 0,
    idle: 0,
    offline: 0,
    workingHours: 0,
    tasksCompleted: 0,
    tokensUsed: 0,
    byProvider: {},
  }
}

/** 构造全零的 UserMetrics */
export function createEmptyUserMetrics(): UserMetrics {
  return {
    total: 0,
    activeToday: 0,
    activeWeek: 0,
    newUsers: 0,
    retentionRate: 0,
    averageSessionDuration: 0,
  }
}

/** 构造全零的 TaskMetrics */
export function createEmptyTaskMetrics(): TaskMetrics {
  return {
    total: 0,
    completed: 0,
    inProgress: 0,
    pending: 0,
    cancelled: 0,
    completionRate: 0,
    averageCompletionTime: 0,
    byPriority: {},
    byType: {},
  }
}

/** 构造全零的 RevenueMetrics */
export function createEmptyRevenueMetrics(): RevenueMetrics {
  return {
    total: 0,
    monthly: 0,
    weekly: 0,
    daily: 0,
    growthRate: 0,
    bySource: {},
    conversionRate: 0,
  }
}

/** 构造全零的 PerformanceMetrics */
export function createEmptyPerformanceMetrics(): PerformanceMetrics {
  return {
    cpuUsage: 0,
    memoryUsage: 0,
    responseTime: 0,
    uptime: 0,
    errorRate: 0,
    throughput: 0,
    cacheHitRate: 0,
  }
}

/** 构造全零的 AnalyticsMetrics（各子结构独立，不共享引用） */
export function createEmptyAnalyticsMetrics(): AnalyticsMetrics {
  return {
    agents: createEmptyAgentMetrics(),
    users: createEmptyUserMetrics(),
    tasks: createEmptyTaskMetrics(),
    revenue: createEmptyRevenueMetrics(),
    performance: createEmptyPerformanceMetrics(),
  }
}

/**
 * 构造 Statistic。
 *
 * change 缺省时不下发 change 字段（保持 optional 语义）。
 */
export function createStatistic(
  label: string,
  value: number | string,
  change?: Statistic['change']
): Statistic {
  const statistic: Statistic = { label, value }
  if (change) {
    statistic.change = change
  }
  return statistic
}

// ============================================================================
// 趋势计算
// ============================================================================

/**
 * 根据当前值与上一次值计算趋势。
 *
 * 约定（与前端图表一致）：
 * - 相等 → 'stable'，change = 0
 * - 变大 → 'up'
 * - 变小 → 'down'
 * - previousValue 为 0 时变化率按 0 处理（避免 Infinity/NaN）
 */
export function analyzeTrend(
  period: string,
  value: number,
  previousValue: number
): TrendAnalysis {
  const change = value - previousValue
  const changePercentage = previousValue === 0 ? 0 : (change / previousValue) * 100

  let trend: TrendAnalysis['trend']
  if (change > 0) {
    trend = 'up'
  } else if (change < 0) {
    trend = 'down'
  } else {
    trend = 'stable'
  }

  return {
    period,
    value,
    previousValue,
    change,
    changePercentage,
    trend,
  }
}

/** 趋势是否为上升 */
export function isImproving(trend: TrendAnalysis): boolean {
  return trend.trend === 'up'
}
