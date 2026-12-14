'use client'

/**
 * LazyChart - 动态导入的图表包装器
 *
 * 使用 next/dynamic 实现 recharts 的懒加载，减少初始 bundle 大小
 */

import dynamic from 'next/dynamic'
import { cn } from '@/lib/utils'

// Loading skeleton
function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('bg-muted/20 animate-pulse rounded-lg', className)}>
      <div className="flex h-full min-h-[200px] items-center justify-center">
        <div className="border-primary/30 border-t-primary h-8 w-8 animate-spin rounded-full border-4" />
      </div>
    </div>
  )
}

// Dynamic imports for each chart component
export const LazyMetricChart = dynamic(
  () => import('@/features/dashboard/components/MetricChart').then(mod => mod.MetricChart),
  {
    ssr: false,
    loading: ({ error }) => {
      if (error) return <div className="p-4 text-red-500">图表加载失败</div>
      return <ChartSkeleton className="h-[300px]" />
    },
  }
)

export const LazyExecutionTrendChart = dynamic(
  () =>
    import('../ExecutionTrendChart').then(mod => ({
      default: mod.ExecutionTrendChart,
    })),
  {
    ssr: false,
    loading: ({ error }) => {
      if (error) return <div className="p-4 text-red-500">图表加载失败</div>
      return <ChartSkeleton className="h-[300px]" />
    },
  }
)

export const LazyResourceUsageChart = dynamic(
  () =>
    import('./ResourceUsageChart').then(mod => ({
      default: mod.ResourceUsageChart,
    })),
  {
    ssr: false,
    loading: ({ error }) => {
      if (error) return <div className="p-4 text-red-500">图表加载失败</div>
      return <ChartSkeleton className="h-[300px]" />
    },
  }
)

export const LazyNodePerformanceChart = dynamic(
  () =>
    import('./NodePerformanceChart').then(mod => ({
      default: mod.NodePerformanceChart,
    })),
  {
    ssr: false,
    loading: ({ error }) => {
      if (error) return <div className="p-4 text-red-500">图表加载失败</div>
      return <ChartSkeleton className="h-[300px]" />
    },
  }
)

// Re-export types
export type { TrendData } from '@/lib/analytics/service'
export type { ResourceUsageData, NodePerformanceData } from '@/lib/analytics/types'
