/**
 * Analytics Metric Card Component
 * 分析指标卡片组件
 */

'use client'

import React, { memo } from 'react'
import { LucideIcon, TrendingUp, TrendingDown, Minus } from 'lucide-react'
import { type Statistic } from '@/lib/types/analytics'
import type {FC} from 'react'

// ============================================================================
// Type Definitions
// ============================================================================

export interface MetricCardProps {
  statistic: Statistic
  icon?: LucideIcon
  color?: 'blue' | 'green' | 'purple' | 'orange' | 'pink' | 'cyan' | 'red'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  onClick?: () => void
  className?: string
}

// ============================================================================
// Color Configuration
// ============================================================================

const colorConfig = {
  blue: {
    bg: 'from-blue-50 to-blue-100 dark:from-blue-900/20 dark:to-blue-800/10',
    text: 'text-blue-600 dark:text-blue-400',
    icon: 'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400',
    border: 'border-blue-200 dark:border-blue-800/30',
  },
  green: {
    bg: 'from-green-50 to-green-100 dark:from-green-900/20 dark:to-green-800/10',
    text: 'text-green-600 dark:text-green-400',
    icon: 'bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400',
    border: 'border-green-200 dark:border-green-800/30',
  },
  purple: {
    bg: 'from-purple-50 to-purple-100 dark:from-purple-900/20 dark:to-purple-800/10',
    text: 'text-purple-600 dark:text-purple-400',
    icon: 'bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400',
    border: 'border-purple-200 dark:border-purple-800/30',
  },
  orange: {
    bg: 'from-orange-50 to-orange-100 dark:from-orange-900/20 dark:to-orange-800/10',
    text: 'text-orange-600 dark:text-orange-400',
    icon: 'bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400',
    border: 'border-orange-200 dark:border-orange-800/30',
  },
  pink: {
    bg: 'from-pink-50 to-pink-100 dark:from-pink-900/20 dark:to-pink-800/10',
    text: 'text-pink-600 dark:text-pink-400',
    icon: 'bg-pink-100 dark:bg-pink-900/30 text-pink-600 dark:text-pink-400',
    border: 'border-pink-200 dark:border-pink-800/30',
  },
  cyan: {
    bg: 'from-cyan-50 to-cyan-100 dark:from-cyan-900/20 dark:to-cyan-800/10',
    text: 'text-cyan-600 dark:text-cyan-400',
    icon: 'bg-cyan-100 dark:bg-cyan-900/30 text-cyan-600 dark:text-cyan-400',
    border: 'border-cyan-200 dark:border-cyan-800/30',
  },
  red: {
    bg: 'from-red-50 to-red-100 dark:from-red-900/20 dark:to-red-800/10',
    text: 'text-red-600 dark:text-red-400',
    icon: 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400',
    border: 'border-red-200 dark:border-red-800/30',
  },
}

const sizeConfig = {
  sm: { padding: 'p-3', title: 'text-xs', value: 'text-lg font-bold', icon: 'w-8 h-8' },
  md: { padding: 'p-4', title: 'text-sm', value: 'text-2xl font-bold', icon: 'w-10 h-10' },
  lg: { padding: 'p-6', title: 'text-base', value: 'text-3xl font-bold', icon: 'w-12 h-12' },
}

// ============================================================================
// Value Formatting
// ============================================================================

function formatValue(value: number | string, format?: Statistic['format']): string {
  if (typeof value === 'string') return value

  switch (format) {
    case 'currency':
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
      }).format(value)

    case 'percentage':
      return `${value.toFixed(1)}%`

    case 'bytes':
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let bytes = value
      let unitIndex = 0
      while (bytes >= 1024 && unitIndex < units.length - 1) {
        bytes /= 1024
        unitIndex++
      }
      return `${bytes.toFixed(1)} ${units[unitIndex]}`

    case 'duration':
      const hours = Math.floor(value / 3600)
      const minutes = Math.floor((value % 3600) / 60)
      const seconds = value % 60
      if (hours > 0) {
        return `${hours}h ${minutes}m`
      } else if (minutes > 0) {
        return `${minutes}m ${seconds}s`
      }
      return `${seconds}s`

    case 'number':
    default:
      return value.toLocaleString()
  }
}

// ============================================================================
// Main Component - 使用 React.memo 优化
// ============================================================================

const MetricCardBase: FC<MetricCardProps> = ({
  statistic,
  icon: Icon,
  color = 'blue',
  size = 'md',
  loading = false,
  onClick,
  className = '',
}) => {
  const config = colorConfig[color]
  const sizes = sizeConfig[size]

  if (loading) {
    return (
      <div
        className={`${sizes.padding} rounded-xl border border-zinc-200 bg-gradient-to-br from-gray-50 to-gray-100 dark:border-zinc-700 dark:from-gray-800/50 dark:to-gray-700/30 ${className}`}
      >
        <div className="animate-pulse space-y-2">
          <div className="h-4 w-1/2 rounded bg-zinc-200 dark:bg-zinc-700"></div>
          <div className="h-8 w-3/4 rounded bg-zinc-200 dark:bg-zinc-700"></div>
        </div>
      </div>
    )
  }

  const { label, value, change } = statistic
  const displayValue = formatValue(value, statistic.format)

  const changeValue = change?.value ?? 0
  const TrendIcon = changeValue > 0 ? TrendingUp : changeValue < 0 ? TrendingDown : Minus
  const trendColor =
    changeValue > 0
      ? 'text-green-600 dark:text-green-400'
      : changeValue < 0
        ? 'text-red-600 dark:text-red-400'
        : 'text-zinc-500'

  return (
    <div
      onClick={onClick}
      className={`relative overflow-hidden ${sizes.padding} bg-gradient-to-br ${config.bg} dark:bg-gradient-to-br ${config.bg.split(' ').slice(-2).join(' ')} rounded-xl border ${config.border} transition-all duration-300 hover:scale-[1.02] hover:shadow-lg active:scale-[0.98] ${onClick ? 'cursor-pointer' : 'cursor-default'} ${className} `}
    >
      {/* Decorative background */}
      <div className="absolute top-0 right-0 -mt-4 -mr-4 h-24 w-24 rounded-bl-full bg-gradient-to-br from-white/20 to-transparent" />

      <div className="relative">
        {/* Top: Title and Icon */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className={`${sizes.title} truncate font-medium text-zinc-600 dark:text-zinc-400`}>
              {label}
            </h3>
          </div>
          {Icon && (
            <div
              className={`${sizes.icon} rounded-xl ${config.icon} flex flex-shrink-0 items-center justify-center`}
            >
              <Icon className="h-5 w-5" />
            </div>
          )}
        </div>

        {/* Middle: Value */}
        <div className={`mt-3 ${sizes.value} ${config.text} truncate`}>{displayValue}</div>

        {/* Bottom: Trend */}
        {change && (
          <div className="mt-2 flex items-center gap-2">
            <TrendIcon className={`h-4 w-4 ${trendColor}`} />
            <span className={`text-xs font-medium ${trendColor}`}>
              {changeValue > 0 ? '+' : ''}
              {changeValue}%
            </span>
            {change.period && (
              <span className="text-xs text-zinc-500 dark:text-zinc-400">({change.period})</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// 使用 React.memo 优化 MetricCard，只在关键数据变化时重新渲染
export const MetricCard = memo(MetricCardBase, (prevProps, nextProps) => {
  // 比较 loading 状态
  if (prevProps.loading !== nextProps.loading) return false

  // 比较 props 的其他部分
  // 注意：prevRest 解构会漏掉 icon —— 组件按 icon 渲染图标，
  // 漏比较会导致图标变更时仍跳过渲染（显示陈旧图标）。此处显式补齐。
  const { statistic: prevStat, ...prevRest } = prevProps
  const { statistic: nextStat, ...nextRest } = nextProps

  if (
    prevRest.color !== nextRest.color ||
    prevRest.size !== nextRest.size ||
    prevRest.icon !== nextRest.icon ||
    prevRest.onClick !== nextRest.onClick ||
    prevRest.className !== nextRest.className
  ) {
    return false
  }

  // 比较 statistic 的关键字段（含 change.type：决定趋势文案/颜色倾向）
  if (
    prevStat.label !== nextStat.label ||
    prevStat.value !== nextStat.value ||
    prevStat.format !== nextStat.format ||
    prevStat.change?.value !== nextStat.change?.value ||
    prevStat.change?.period !== nextStat.change?.period ||
    prevStat.change?.type !== nextStat.change?.type
  ) {
    return false
  }

  return true
})

MetricCard.displayName = 'MetricCard'

export default MetricCard
