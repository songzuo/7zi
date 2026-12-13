/**
 * MobileChart 组件单元测试
 *
 * 覆盖：MobileChart（条形图 / 趋势百分比 / 汇总统计）、MobileLineChart（SVG 折线）、
 *       MobilePieChart（扇形与图例百分比）、MobileChartSkeleton（骨架屏）。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  MobileChart,
  MobileLineChart,
  MobilePieChart,
  MobileChartSkeleton,
} from '../MobileChart'

const barData = [
  { label: '一月', value: 10 },
  { label: '二月', value: 30 },
  { label: '三月', value: 20 },
]

describe('MobileChart', () => {
  it('渲染标题、每个数据标签与数值', () => {
    render(<MobileChart title="月度用量" data={barData} />)

    expect(screen.getByText('月度用量')).toBeInTheDocument()
    expect(screen.getByText('一月')).toBeInTheDocument()
    expect(screen.getByText('二月')).toBeInTheDocument()
    expect(screen.getByText('三月')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
    expect(screen.getByText('30')).toBeInTheDocument()
    expect(screen.getByText('20')).toBeInTheDocument()
  })

  it('计算并展示趋势百分比（(末-首)/首 * 100）', () => {
    render(<MobileChart title="月度用量" data={barData} />)
    // (20 - 10) / 10 * 100 = 100.0
    expect(screen.getByText('+100.0%')).toBeInTheDocument()
  })

  it('showTrend=false 时不展示趋势百分比', () => {
    render(<MobileChart title="月度用量" data={barData} showTrend={false} />)
    expect(screen.queryByText('+100.0%')).not.toBeInTheDocument()
  })

  it('只有一条数据时趋势为 0.0%', () => {
    render(<MobileChart title="单点" data={[{ label: '唯一', value: 5 }]} />)
    // 组件对非负趋势会加 "+" 前缀，实际文本为 "+0.0%"
    expect(screen.getByText('+0.0%')).toBeInTheDocument()
  })

  it('下降趋势展示负号且不加 "+"', () => {
    render(
      <MobileChart
        title="下降"
        data={[
          { label: 'A', value: 40 },
          { label: 'B', value: 10 },
        ]}
      />
    )
    expect(screen.getByText('-75.0%')).toBeInTheDocument()
  })

  it('展示汇总统计 Total 与 Avg', () => {
    render(<MobileChart title="月度用量" data={barData} />)
    // Total = 60
    expect(screen.getByText('Total: 60')).toBeInTheDocument()
    // Avg = 20.0
    expect(screen.getByText('Avg: 20.0')).toBeInTheDocument()
  })

  it('条形宽度按最大值归一化', () => {
    const { container } = render(<MobileChart title="月度用量" data={barData} />)
    const bars = container.querySelectorAll('.h-full.rounded-full')
    expect(bars.length).toBe(3)
    // 最大值 30 对应 100%
    const widths = Array.from(bars).map(b => (b as HTMLElement).style.width)
    expect(widths).toContain('100%')
    expect(widths).toContain('33.33333333333333%')
  })

  it('自定义 color 应用到条形背景', () => {
    const { container } = render(
      <MobileChart title="月度用量" data={barData} color="#ff0000" />
    )
    const bar = container.querySelector('.h-full.rounded-full') as HTMLElement
    expect(bar.style.backgroundColor).toBe('rgb(255, 0, 0)')
  })
})

describe('MobileLineChart', () => {
  it('渲染标题、首尾标签与 SVG 折线', () => {
    const { container } = render(<MobileLineChart title="趋势" data={barData} />)

    expect(screen.getByText('趋势')).toBeInTheDocument()
    expect(screen.getByText('一月')).toBeInTheDocument()
    expect(screen.getByText('三月')).toBeInTheDocument()

    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('viewBox')).toBe('0 0 100 100')

    const polyline = container.querySelector('polyline')
    expect(polyline).not.toBeNull()
    expect(polyline?.getAttribute('points')).toBeTruthy()

    // 每个数据点一个圆
    expect(container.querySelectorAll('circle')).toHaveLength(3)
  })
})

describe('MobilePieChart', () => {
  it('渲染标题、图例与百分比', () => {
    const { container } = render(<MobilePieChart title="分布" data={barData} />)

    expect(screen.getByText('分布')).toBeInTheDocument()
    expect(screen.getByText('一月')).toBeInTheDocument()
    // 10/60 = 17%, 30/60 = 50%, 20/60 = 33%
    expect(screen.getByText('17%')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('33%')).toBeInTheDocument()

    expect(container.querySelectorAll('path')).toHaveLength(3)
  })
})

describe('MobileChartSkeleton', () => {
  it('渲染骨架块而不抛错', () => {
    const { container } = render(<MobileChartSkeleton />)
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
  })
})
