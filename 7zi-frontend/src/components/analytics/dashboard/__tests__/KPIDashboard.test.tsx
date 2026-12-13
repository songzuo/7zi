/**
 * KPIDashboard 组件单元测试
 *
 * 覆盖：五个 KPI 卡的标题与数值格式（formatNumber / formatPercentage / formatDuration）、
 *       trend 文案与正负号、variant 边界（successRate / avgExecutionTime / failedCount）、
 *       CompactKPICard 变体。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { KPIDashboard, CompactKPICard } from '../KPIDashboard'
import type { OverviewMetrics } from '@/lib/analytics/types'
import { Activity } from 'lucide-react'

const metrics: OverviewMetrics = {
  totalExecutions: 1234567,
  successRate: 95.5,
  avgExecutionTime: 3000,
  activeWorkflows: 8,
  failedCount: 5,
  todayExecutions: 42,
  lastUpdated: '2026-01-01T00:00:00.000Z',
}

describe('KPIDashboard', () => {
  it('渲染五个 KPI 标题', () => {
    render(<KPIDashboard metrics={metrics} />)

    expect(screen.getByText('总执行次数')).toBeInTheDocument()
    expect(screen.getByText('成功率')).toBeInTheDocument()
    expect(screen.getByText('平均执行时间')).toBeInTheDocument()
    expect(screen.getByText('失败次数')).toBeInTheDocument()
    expect(screen.getByText('活跃工作流')).toBeInTheDocument()
  })

  it('总执行次数使用千分位格式化，副标题为今日执行数', () => {
    render(<KPIDashboard metrics={metrics} />)

    expect(screen.getByText('1,234,567')).toBeInTheDocument()
    expect(screen.getByText('今日: 42')).toBeInTheDocument()
  })

  it('成功率使用百分比格式（一位小数）', () => {
    render(<KPIDashboard metrics={metrics} />)
    expect(screen.getByText('95.5%')).toBeInTheDocument()
  })

  it('平均执行时间使用 formatDuration（毫秒→秒）', () => {
    render(<KPIDashboard metrics={metrics} />)
    // formatDuration(3000) => '3s'
    expect(screen.getByText('3s')).toBeInTheDocument()
    expect(screen.getByText('毫秒')).toBeInTheDocument()
  })

  it('失败次数与活跃工作流渲染正确', () => {
    render(<KPIDashboard metrics={metrics} />)

    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('需要关注')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    expect(screen.getByText('运行中')).toBeInTheDocument()
  })

  it('展示各 KPI 的 trend 百分比（含正负号）', () => {
    render(<KPIDashboard metrics={metrics} />)

    expect(screen.getByText('+12.5%')).toBeInTheDocument()
    expect(screen.getByText('+2.3%')).toBeInTheDocument()
    expect(screen.getByText('-5.2%')).toBeInTheDocument()
    expect(screen.getByText('-8.1%')).toBeInTheDocument()
    expect(screen.getByText('+3.2%')).toBeInTheDocument()
  })

  it('成功率低于阈值时 variant 走 warning/danger 分支（不影响文本渲染）', () => {
    render(
      <KPIDashboard
        metrics={{ ...metrics, successRate: 75, avgExecutionTime: 20000, failedCount: 99 }}
      />
    )

    expect(screen.getByText('75.0%')).toBeInTheDocument()
    expect(screen.getByText('99')).toBeInTheDocument()
  })

  it('className 透传到根节点', () => {
    const { container } = render(
      <KPIDashboard metrics={metrics} className="kpi-custom" />
    )
    expect(container.querySelector('.kpi-custom')).not.toBeNull()
  })
})

describe('CompactKPICard', () => {
  it('渲染标题与数值', () => {
    render(<CompactKPICard title="CPU" value="42%" icon={Activity} />)

    expect(screen.getByText('CPU')).toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
  })

  it('数值为数字时也能渲染', () => {
    render(<CompactKPICard title="任务数" value={17} icon={Activity} />)
    expect(screen.getByText('17')).toBeInTheDocument()
  })
})
