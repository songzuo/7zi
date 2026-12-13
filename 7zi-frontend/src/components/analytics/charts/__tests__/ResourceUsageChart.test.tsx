/**
 * ResourceUsageChart 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 图表容器）、空数据不崩、MiniResourceChart 变体。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ResourceUsageChart, MiniResourceChart } from '../ResourceUsageChart'
import type { ResourceUsageData } from '@/lib/analytics/types'

const usageData: ResourceUsageData[] = [
  {
    timestamp: '2026-01-01T10:00:00.000Z',
    cpuUsage: 45.5,
    memoryUsage: 60,
    diskUsage: 70.25,
    networkUsage: 12,
  },
  {
    timestamp: '2026-01-01T10:05:00.000Z',
    cpuUsage: 55,
    memoryUsage: 65,
    diskUsage: 71,
    networkUsage: 18,
  },
]

function hasChartContainer(container: HTMLElement): boolean {
  return container.querySelector('.recharts-responsive-container') !== null
}

describe('ResourceUsageChart', () => {
  it('渲染默认标题与图表容器', () => {
    const { container } = render(<ResourceUsageChart data={usageData} />)

    expect(screen.getByText('资源使用情况')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('支持自定义标题', () => {
    render(<ResourceUsageChart data={usageData} title="CPU 与内存" />)
    expect(screen.getByText('CPU 与内存')).toBeInTheDocument()
  })

  it('空数据时仍渲染标题与图表容器', () => {
    const { container } = render(<ResourceUsageChart data={[]} />)

    expect(screen.getByText('资源使用情况')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('className 透传到根节点', () => {
    const { container } = render(
      <ResourceUsageChart data={usageData} className="resource-chart" />
    )
    expect(container.querySelector('.resource-chart')).not.toBeNull()
  })
})

describe('MiniResourceChart', () => {
  it('渲染图表容器', () => {
    const { container } = render(
      <MiniResourceChart data={usageData} type="cpu" />
    )
    expect(hasChartContainer(container)).toBe(true)
  })

  it('四种资源类型均可渲染', () => {
    for (const type of ['cpu', 'memory', 'disk', 'network'] as const) {
      const { container, unmount } = render(
        <MiniResourceChart data={usageData} type={type} />
      )
      expect(hasChartContainer(container)).toBe(true)
      unmount()
    }
  })

  it('空数据时不抛错', () => {
    const { container } = render(<MiniResourceChart data={[]} type="memory" />)
    expect(hasChartContainer(container)).toBe(true)
  })
})
