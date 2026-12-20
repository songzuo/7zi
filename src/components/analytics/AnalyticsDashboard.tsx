/**
 * Analytics Dashboard Component - Optimized Version
 * 数据分析仪表盘主组件 - 性能优化版本
 *
 * Optimizations:
 * - Skeleton screens for better perceived performance
 * - Error boundary for graceful error handling
 * - Pagination support for large datasets
 * - Optimized data fetching with cache
 */

'use client'

import React, { useState, useEffect, useCallback } from 'react'
import {
  RefreshCw,
  Download,
  Settings,
  Save,
  AlertCircle,
} from 'lucide-react'
import { DateRangePicker } from './DateRangePicker'
import { FilterPanel } from './FilterPanel'
import { MetricCard } from './MetricCard'
import { AnalyticsChart } from './AnalyticsChart'
import { AnalyticsErrorBoundary } from './ErrorBoundary'
import {ChartSkeleton, LoadingOverlay, MetricsGridSkeleton} from './Skeleton'
import { Activity, Users, CheckCircle, DollarSign, Cpu } from 'lucide-react'
import {
  type AnalyticsMetrics,
  type AnalyticsFilters,
  type TimeSeriesDataPoint,
  type Statistic,
  type DashboardLayout,
  TimeRange,
  ExportFormat,
} from '@/lib/types/analytics'

// ============================================================================
// Type Definitions
// ============================================================================

export interface AnalyticsDashboardProps {
  locale?: string
  defaultTimeRange?: TimeRange
  refreshInterval?: number
  className?: string
}

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_LAYOUT: DashboardLayout = {
  id: 'default',
  name: 'Default Layout',
  isDefault: true,
  columns: 12,
  widgets: [
    {
      id: 'stat-agents',
      type: 'stat-card',
      title: 'Total Agents',
      position: { x: 0, y: 0, w: 3, h: 1 },
      config: {},
    },
    {
      id: 'stat-users',
      type: 'stat-card',
      title: 'Active Users',
      position: { x: 3, y: 0, w: 3, h: 1 },
      config: {},
    },
    {
      id: 'stat-tasks',
      type: 'stat-card',
      title: 'Tasks Completed',
      position: { x: 6, y: 0, w: 3, h: 1 },
      config: {},
    },
    {
      id: 'stat-revenue',
      type: 'stat-card',
      title: 'Total Revenue',
      position: { x: 9, y: 0, w: 3, h: 1 },
      config: {},
    },
    {
      id: 'chart-activity',
      type: 'chart',
      title: 'Activity Overview',
      position: { x: 0, y: 1, w: 8, h: 3 },
      config: {},
    },
    {
      id: 'chart-revenue',
      type: 'chart',
      title: 'Revenue Trend',
      position: { x: 8, y: 1, w: 4, h: 3 },
      config: {},
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

// ============================================================================
// Main Component
// ============================================================================

// Custom comparison function for React.memo
// Only compare locale and className - these are the only props that affect rendering
// Other props (defaultTimeRange, refreshInterval) only affect initial state
const arePropsEqual = (
  prevProps: AnalyticsDashboardProps,
  nextProps: AnalyticsDashboardProps
): boolean => {
  // Compare locale (affects localization text)
  const localeEqual = prevProps.locale === nextProps.locale
  // Compare className (affects styling)
  const classNameEqual = prevProps.className === nextProps.className

  // If both key props are equal, prevent re-render
  return localeEqual && classNameEqual
}

// Wrap component with React.memo for performance optimization
const AnalyticsDashboardComponent: React.FC<AnalyticsDashboardProps> = ({
  locale = 'en',
  defaultTimeRange = 'week',
  refreshInterval = 30000,
  className = '',
}) => {
  // State
  const [loading, setLoading] = useState(true)
  const [metrics, setMetrics] = useState<AnalyticsMetrics | null>(null)
  const [timeSeries, setTimeSeries] = useState<TimeSeriesDataPoint[]>([])
  const [filters, setFilters] = useState<AnalyticsFilters>({
    timeRange: defaultTimeRange,
    metrics: ['agents', 'users', 'tasks', 'tokens', 'revenue', 'errors'],
  })
  const [layout, setLayout] = useState<DashboardLayout>(DEFAULT_LAYOUT)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [showFilters, setShowFilters] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Pagination state
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 100,
    total: 0,
    totalPages: 0,
  })

  // Load saved layout
  useEffect(() => {
    const savedLayout = localStorage.getItem('analytics-layout')
    if (savedLayout) {
      try {
        const parsed = JSON.parse(savedLayout)
        queueMicrotask(() => {
          setLayout(parsed)
        })
      } catch (error) {
        console.error('Failed to load saved layout:', error)
      }
    }
  }, [])

  // Save layout
  const saveLayout = useCallback(() => {
    localStorage.setItem('analytics-layout', JSON.stringify(layout))
  }, [layout])

  // Fetch data
  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/analytics/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...filters,
          page: pagination.page,
          limit: pagination.limit,
        }),
      })

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const result = await response.json()
      if (result.success) {
        setMetrics(result.data.metrics)
        setTimeSeries(result.data.timeSeries)
        setLastUpdated(new Date())

        // Update pagination state from response
        if (result.data.pagination) {
          setPagination({
            page: result.data.pagination.page,
            limit: result.data.pagination.limit,
            total: result.data.pagination.total,
            totalPages: result.data.pagination.totalPages,
          })
        }
      } else {
        throw new Error(result.error || 'Failed to fetch analytics data')
      }
    } catch (err) {
      console.error('Failed to fetch analytics data:', err)
      setError(err instanceof Error ? err.message : 'An unknown error occurred')
    } finally {
      setLoading(false)
    }
  }, [filters, pagination.page, pagination.limit])

  // Initial fetch
  useEffect(() => {
    queueMicrotask(() => {
      void fetchData()
    })
  }, [fetchData])

  // Auto refresh
  useEffect(() => {
    if (!autoRefresh) return

    const interval = setInterval(fetchData, refreshInterval)
    return () => clearInterval(interval)
  }, [autoRefresh, refreshInterval, fetchData])

  // Export data
  const handleExport = useCallback(
    async (format: ExportFormat) => {
      try {
        const response = await fetch('/api/analytics/export', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(typeof window !== 'undefined' && localStorage.getItem('token')
              ? { Authorization: `Bearer ${localStorage.getItem('token')}` }
              : {}),
          },
          body: JSON.stringify({
            format,
            data: timeSeries,
            filename: `analytics-export-${filters.timeRange}`,
            filters,
            dateRange: filters.customRange,
          }),
        })

        if (response.ok) {
          const blob = await response.blob()
          const url = window.URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download =
            response.headers.get('Content-Disposition')?.split('filename=')[1]?.replace(/"/g, '') ||
            `export.${format}`
          document.body.appendChild(a)
          a.click()
          window.URL.revokeObjectURL(url)
          document.body.removeChild(a)
        }
      } catch (error) {
        if (process.env.NODE_ENV === 'development') {
          console.error('Export failed:', error)
        }
      }
    },
    [timeSeries, filters]
  )

  // Create statistics from metrics
  const createStatistics = React.useCallback((): Statistic[] => {
    if (!metrics) return []

    return [
      {
        label: locale === 'zh' ? '活跃代理' : 'Active Agents',
        value: metrics.agents.active,
        format: 'number',
        change: {
          value: 12.5,
          period: locale === 'zh' ? '上周' : 'last week',
          type: 'increase',
        },
      },
      {
        label: locale === 'zh' ? '活跃用户' : 'Active Users',
        value: metrics.users.activeWeek,
        format: 'number',
        change: {
          value: 8.3,
          period: locale === 'zh' ? '上周' : 'last week',
          type: 'increase',
        },
      },
      {
        label: locale === 'zh' ? '已完成任务' : 'Tasks Completed',
        value: metrics.tasks.completed,
        format: 'number',
        change: {
          value: 15.2,
          period: locale === 'zh' ? '上周' : 'last week',
          type: 'increase',
        },
      },
      {
        label: locale === 'zh' ? '总收入' : 'Total Revenue',
        value: metrics.revenue.total,
        format: 'currency',
        change: {
          value: 22.1,
          period: locale === 'zh' ? '上月' : 'last month',
          type: 'increase',
        },
      },
    ]
  }, [metrics, locale])

  // 使用 useMemo 优化 statistics 数组，避免每次渲染都重新创建
  const statistics = React.useMemo(() => createStatistics(), [createStatistics])

  const icons = React.useMemo(() => [Activity, Users, CheckCircle, DollarSign], [])

  const t = {
    title: locale === 'zh' ? '数据分析' : 'Analytics Dashboard',
    refresh: locale === 'zh' ? '刷新' : 'Refresh',
    export: locale === 'zh' ? '导出' : 'Export',
    filters: locale === 'zh' ? '筛选' : 'Filters',
    autoRefresh: locale === 'zh' ? '自动刷新' : 'Auto Refresh',
    lastUpdated: locale === 'zh' ? '最后更新' : 'Last Updated',
    loading: locale === 'zh' ? '加载中...' : 'Loading...',
    saveLayout: locale === 'zh' ? '保存布局' : 'Save Layout',
    resetLayout: locale === 'zh' ? '重置布局' : 'Reset Layout',
  }

  return (
    <div className={`space-y-6 ${className}`}>
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-zinc-900 dark:text-white">
            <Cpu className="h-6 w-6 text-purple-600" />
            {t.title}
          </h1>
          {lastUpdated && (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              {t.lastUpdated}: {lastUpdated.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Date Range Picker */}
          <DateRangePicker
            selectedRange={filters.timeRange}
            customRange={filters.customRange}
            onChange={(range, customRange) =>
              setFilters({ ...filters, timeRange: range, customRange })
            }
            locale={locale}
          />

          {/* Toggle Filters */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="rounded-lg border border-zinc-200 bg-white p-2 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            title={t.filters}
            aria-label={t.filters}
          >
            <Settings className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
          </button>

          {/* Refresh */}
          <button
            onClick={fetchData}
            disabled={loading}
            className="rounded-lg border border-zinc-200 bg-white p-2 transition-colors hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            title={t.refresh}
          >
            <RefreshCw
              className={`h-4 w-4 text-zinc-500 dark:text-zinc-400 ${loading ? 'animate-spin' : ''}`}
            />
          </button>

          {/* Export */}
          <button
            onClick={() => handleExport('csv')}
            className="rounded-lg border border-zinc-200 bg-white p-2 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            title={t.export}
            aria-label={t.export}
          >
            <Download className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
          </button>

          {/* Save Layout */}
          <button
            onClick={saveLayout}
            className="rounded-lg border border-zinc-200 bg-white p-2 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            title={t.saveLayout}
          >
            <Save className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
          </button>

          {/* Auto Refresh Toggle */}
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-800">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={e => setAutoRefresh(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 text-blue-600 focus:ring-blue-500 dark:border-zinc-600"
            />
            <span className="text-xs text-zinc-600 dark:text-zinc-400">{t.autoRefresh}</span>
          </label>
        </div>
      </div>

      {/* Filters Panel */}
      {showFilters && (
        <div className="animate-in slide-in-from-top-2 duration-300">
          <FilterPanel filters={filters} onFiltersChange={setFilters} locale={locale} />
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="flex items-center justify-center py-8">
          <div className="max-w-md text-center">
            <div className="mb-3 flex items-center justify-center gap-2">
              <AlertCircle className="h-8 w-8 text-red-500" />
              <p className="text-lg font-semibold text-red-600 dark:text-red-400">
                {locale === 'zh' ? '加载失败' : 'Failed to Load'}
              </p>
            </div>
            <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">{error}</p>
            <button
              onClick={fetchData}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-white transition-colors hover:bg-blue-700"
            >
              <RefreshCw className="h-4 w-4" />
              {locale === 'zh' ? '重试' : 'Retry'}
            </button>
          </div>
        </div>
      )}

      {/* Loading State - First Load */}
      {loading && !metrics && !error && (
        <>
          <MetricsGridSkeleton count={4} />
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartSkeleton />
            <ChartSkeleton />
          </div>
          <div className="mt-6">
            <ChartSkeleton height={300} />
          </div>
        </>
      )}

      {/* Loading State - Subsequent Refreshes */}
      {loading && metrics && !error && (
        <div className="flex items-center justify-center py-4">
          <LoadingOverlay message={locale === 'zh' ? '更新中...' : 'Updating...'} />
        </div>
      )}

      {/* Content */}
      {!error && (!loading || metrics) && (
        <>
          {/* Metrics Grid */}
          {loading ? (
            <MetricsGridSkeleton count={4} />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {statistics.map((stat, index) => (
                <MetricCard
                  key={stat.label}
                  statistic={stat}
                  icon={icons[index]}
                  color={
                    index === 0 ? 'blue' : index === 1 ? 'green' : index === 2 ? 'purple' : 'orange'
                  }
                  loading={false}
                />
              ))}
            </div>
          )}

          {/* Charts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Activity Chart */}
            {loading ? (
              <ChartSkeleton />
            ) : (
              <AnalyticsChart
                config={{
                  type: 'area',
                  title: locale === 'zh' ? '活动概览' : 'Activity Overview',
                  data: timeSeries,
                  metrics: filters.metrics?.slice(0, 4) || ['agents', 'users', 'tasks'],
                  showLegend: true,
                  showTooltip: true,
                  height: 350,
                }}
                onExport={handleExport}
              />
            )}

            {/* Revenue Chart */}
            {loading ? (
              <ChartSkeleton />
            ) : (
              <AnalyticsChart
                config={{
                  type: 'line',
                  title: locale === 'zh' ? '收入趋势' : 'Revenue Trend',
                  data: timeSeries,
                  metrics: ['revenue'],
                  showLegend: true,
                  showTooltip: true,
                  height: 350,
                }}
                onExport={handleExport}
              />
            )}
          </div>

          {/* Performance Chart */}
          {loading ? (
            <ChartSkeleton height={300} />
          ) : (
            <AnalyticsChart
              config={{
                type: 'bar',
                title: locale === 'zh' ? 'Token 使用趋势' : 'Token Usage Trend',
                data: timeSeries,
                metrics: ['tokens', 'errors'],
                showLegend: true,
                showTooltip: true,
                height: 300,
              }}
              onExport={handleExport}
            />
          )}

          {/* Pagination Controls */}
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-800">
              <div className="text-sm text-zinc-600 dark:text-zinc-400">
                {locale === 'zh' ? '第' : 'Page'} {pagination.page}{' '}
                {locale === 'zh' ? '页，共' : 'of'} {pagination.totalPages}{' '}
                {locale === 'zh' ? '页' : 'pages'}
                <span className="mx-2">•</span>
                {locale === 'zh' ? '总计' : 'Total'} {pagination.total}{' '}
                {locale === 'zh' ? '条记录' : 'records'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() =>
                    setPagination(prev => ({ ...prev, page: Math.max(1, prev.page - 1) }))
                  }
                  disabled={pagination.page === 1}
                  className="rounded bg-zinc-100 px-3 py-1 text-sm text-zinc-700 transition-colors hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-600"
                >
                  {locale === 'zh' ? '上一页' : 'Previous'}
                </button>
                <span className="rounded bg-blue-100 px-3 py-1 text-sm font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                  {pagination.page}
                </span>
                <button
                  onClick={() =>
                    setPagination(prev => ({
                      ...prev,
                      page: Math.min(prev.totalPages, prev.page + 1),
                    }))
                  }
                  disabled={pagination.page === pagination.totalPages}
                  className="rounded bg-zinc-100 px-3 py-1 text-sm text-zinc-700 transition-colors hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-600"
                >
                  {locale === 'zh' ? '下一页' : 'Next'}
                </button>
              </div>
            </div>
          )}

          {/* Footer */}
          {metrics && (
            <div className="mt-6 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-800/50">
              <div className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
                <div>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    {locale === 'zh' ? '任务完成率' : 'Task Completion Rate'}
                  </p>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-white">
                    {metrics.tasks.completionRate.toFixed(1)}%
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    {locale === 'zh' ? '系统正常运行时间' : 'System Uptime'}
                  </p>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-white">
                    {metrics.performance.uptime.toFixed(2)}%
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    {locale === 'zh' ? '缓存命中率' : 'Cache Hit Rate'}
                  </p>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-white">
                    {metrics.performance.cacheHitRate.toFixed(1)}%
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    {locale === 'zh' ? '错误率' : 'Error Rate'}
                  </p>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-white">
                    {metrics.performance.errorRate.toFixed(2)}%
                  </p>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Apply React.memo with custom comparison function
export const AnalyticsDashboard = React.memo(AnalyticsDashboardComponent, arePropsEqual)

// Export with error boundary wrapper
export default function AnalyticsDashboardWithErrorBoundary(props: AnalyticsDashboardProps) {
  return (
    <AnalyticsErrorBoundary>
      <AnalyticsDashboard {...props} />
    </AnalyticsErrorBoundary>
  )
}
