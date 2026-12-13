/**
 * WorkflowStatsCard 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 指标标签 / 数值格式化）、loading 态、timeRange 展示、
 *       WorkflowStatsMiniCard 变体。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { WorkflowStatsCard, WorkflowStatsMiniCard } from '../WorkflowStatsCard'

describe('WorkflowStatsCard', () => {
  it('渲染标题与三个指标标签', () => {
    render(
      <WorkflowStatsCard
        totalExecutions={1234}
        successRate={92.5}
        avgDuration={1500}
      />
    )

    expect(screen.getByText('工作流统计')).toBeInTheDocument()
    expect(screen.getByText('总执行次数')).toBeInTheDocument()
    expect(screen.getByText('成功率')).toBeInTheDocument()
    expect(screen.getByText('平均执行时间')).toBeInTheDocument()
  })

  it('按 formatNumber 规则格式化总执行次数（>=1000 用 K）', () => {
    render(
      <WorkflowStatsCard
        totalExecutions={1234}
        successRate={92.5}
        avgDuration={1500}
      />
    )
    expect(screen.getByText('1.2K')).toBeInTheDocument()
  })

  it('总执行次数 < 1000 时原样显示', () => {
    render(
      <WorkflowStatsCard totalExecutions={42} successRate={50} avgDuration={800} />
    )
    expect(screen.getByText('42')).toBeInTheDocument()
  })

  it('总执行次数 >= 1000000 时用 M 表示', () => {
    render(
      <WorkflowStatsCard
        totalExecutions={2500000}
        successRate={50}
        avgDuration={800}
      />
    )
    expect(screen.getByText('2.5M')).toBeInTheDocument()
  })

  it('成功率保留一位小数并展示百分号单位', () => {
    render(
      <WorkflowStatsCard totalExecutions={10} successRate={92.53} avgDuration={800} />
    )
    expect(screen.getByText('92.5')).toBeInTheDocument()
    expect(screen.getByText('%')).toBeInTheDocument()
  })

  it('成功率 >= 90 时展示正向趋势 +5%', () => {
    render(
      <WorkflowStatsCard totalExecutions={10} successRate={95} avgDuration={800} />
    )
    expect(screen.getByText('+5%')).toBeInTheDocument()
  })

  it('成功率 < 90 时展示负向趋势 -3%', () => {
    render(
      <WorkflowStatsCard totalExecutions={10} successRate={70} avgDuration={800} />
    )
    expect(screen.getByText('-3%')).toBeInTheDocument()
  })

  it('avgDuration 按 ms / s / m s 分级格式化', () => {
    const { unmount } = render(
      <WorkflowStatsCard totalExecutions={10} successRate={70} avgDuration={800} />
    )
    expect(screen.getByText('800ms')).toBeInTheDocument()
    unmount()

    render(
      <WorkflowStatsCard totalExecutions={10} successRate={70} avgDuration={1500} />
    )
    expect(screen.getByText('1.5s')).toBeInTheDocument()
  })

  it('timeRange 传入时在标题区展示', () => {
    render(
      <WorkflowStatsCard
        totalExecutions={10}
        successRate={70}
        avgDuration={800}
        timeRange="最近 7 天"
      />
    )
    expect(screen.getByText('最近 7 天')).toBeInTheDocument()
  })

  it('loading 时数值位置显示占位 "-" 且不展示趋势', () => {
    render(
      <WorkflowStatsCard
        totalExecutions={10}
        successRate={95}
        avgDuration={800}
        loading
      />
    )

    const placeholders = screen.getAllByText('-')
    expect(placeholders.length).toBe(3)
    expect(screen.queryByText('+5%')).not.toBeInTheDocument()
    expect(screen.queryByText('10')).not.toBeInTheDocument()
  })

  it('className 透传到根节点', () => {
    const { container } = render(
      <WorkflowStatsCard
        totalExecutions={10}
        successRate={70}
        avgDuration={800}
        className="stats-custom"
      />
    )
    expect(container.querySelector('.stats-custom')).not.toBeNull()
  })
})

describe('WorkflowStatsMiniCard', () => {
  it('渲染三列紧凑指标', () => {
    render(
      <WorkflowStatsMiniCard totalExecutions={1234} successRate={92.5} avgDuration={1500} />
    )

    expect(screen.getByText('执行次数')).toBeInTheDocument()
    expect(screen.getByText('成功率')).toBeInTheDocument()
    expect(screen.getByText('平均耗时')).toBeInTheDocument()
    expect(screen.getByText('1.2K')).toBeInTheDocument()
    // 紧凑版成功率取整
    expect(screen.getByText('93%')).toBeInTheDocument()
    expect(screen.getByText('1.5s')).toBeInTheDocument()
  })

  it('loading 时三列数值均为 "-"', () => {
    render(
      <WorkflowStatsMiniCard
        totalExecutions={1234}
        successRate={92.5}
        avgDuration={1500}
        loading
      />
    )
    expect(screen.getAllByText('-')).toHaveLength(3)
  })
})
