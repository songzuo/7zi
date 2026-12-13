/**
 * AnomalyChart 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 统计徽标）、严重级别徽标计数、按时间倒序排序与 maxItems 截断、
 *       空态「未检测到异常」、AnomalySummary 紧凑视图。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AnomalyChart, AnomalySummary } from '../AnomalyChart'
import type { AnomalyData } from '@/lib/analytics/types'

const now = new Date()
const minutesAgo = (n: number) =>
  new Date(now.getTime() - n * 60 * 1000).toISOString()
const daysAgo = (n: number) =>
  new Date(now.getTime() - n * 24 * 60 * 60 * 1000).toISOString()

const anomalies: AnomalyData[] = [
  {
    timestamp: daysAgo(1),
    type: 'performance',
    severity: 'critical',
    message: '响应时间严重超标',
    value: 1234.567,
    threshold: 100,
  },
  {
    timestamp: minutesAgo(30),
    type: 'error',
    severity: 'high',
    message: '错误率异常升高',
    value: 55.5,
    threshold: 20,
  },
  {
    timestamp: minutesAgo(5),
    type: 'resource',
    severity: 'low',
    message: '磁盘使用率偏高',
    value: 80,
    threshold: 70,
  },
]

afterEach(() => {
  vi.useRealTimers()
})

describe('AnomalyChart', () => {
  it('渲染默认标题与总数徽标', () => {
    render(<AnomalyChart data={anomalies} />)

    expect(screen.getByText('异常检测')).toBeInTheDocument()
    expect(screen.getByText('共 3')).toBeInTheDocument()
  })

  it('统计并展示严重 / 高危徽标', () => {
    render(<AnomalyChart data={anomalies} />)

    expect(screen.getByText('1 严重')).toBeInTheDocument()
    expect(screen.getByText('1 高')).toBeInTheDocument()
  })

  it('无 critical / high 时不展示对应徽标', () => {
    render(
      <AnomalyChart
        data={[
          {
            timestamp: daysAgo(1),
            type: 'resource',
            severity: 'low',
            message: '仅低级异常',
            value: 1,
            threshold: 2,
          },
        ]}
      />
    )

    expect(screen.queryByText('1 严重')).not.toBeInTheDocument()
    expect(screen.queryByText('1 高')).not.toBeInTheDocument()
    expect(screen.getByText('共 1')).toBeInTheDocument()
  })

  it('渲染每条异常的消息、类型徽标与值/阈值', () => {
    render(<AnomalyChart data={anomalies} />)

    expect(screen.getByText('响应时间严重超标')).toBeInTheDocument()
    expect(screen.getByText('错误率异常升高')).toBeInTheDocument()
    expect(screen.getByText('磁盘使用率偏高')).toBeInTheDocument()

    expect(screen.getByText('performance')).toBeInTheDocument()
    expect(screen.getByText('error')).toBeInTheDocument()
    expect(screen.getByText('resource')).toBeInTheDocument()

    expect(screen.getByText('值: 1234.57 / 阈值: 100.00')).toBeInTheDocument()
    expect(screen.getByText('值: 55.50 / 阈值: 20.00')).toBeInTheDocument()
  })

  it('相对时间按分钟/小时/天格式化', () => {
    render(<AnomalyChart data={anomalies} />)

    expect(screen.getByText('30分钟前')).toBeInTheDocument()
    expect(screen.getByText('5分钟前')).toBeInTheDocument()
    expect(screen.getByText('1天前')).toBeInTheDocument()
  })

  it('按时间戳倒序排列（最新在前）', () => {
    const { container } = render(<AnomalyChart data={anomalies} />)

    const messages = Array.from(container.querySelectorAll('p.truncate')).map(
      el => el.textContent
    )
    expect(messages).toEqual(['磁盘使用率偏高', '错误率异常升高', '响应时间严重超标'])
  })

  it('maxItems 截断展示条数', () => {
    const { container } = render(<AnomalyChart data={anomalies} maxItems={2} />)

    const messages = Array.from(container.querySelectorAll('p.truncate')).map(
      el => el.textContent
    )
    expect(messages).toHaveLength(2)
    expect(messages).toEqual(['磁盘使用率偏高', '错误率异常升高'])
    // 总数徽标仍按全量统计
    expect(screen.getByText('共 3')).toBeInTheDocument()
  })

  it('数据为空时展示「未检测到异常」空态', () => {
    const { container } = render(<AnomalyChart data={[]} />)

    expect(screen.getByText('未检测到异常')).toBeInTheDocument()
    expect(screen.getByText('共 0')).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('支持自定义标题', () => {
    render(<AnomalyChart data={anomalies} title="自定义异常面板" />)
    expect(screen.getByText('自定义异常面板')).toBeInTheDocument()
  })
})

describe('AnomalySummary', () => {
  it('空数据时展示「系统正常」', () => {
    render(<AnomalySummary data={[]} />)
    expect(screen.getByText('系统正常')).toBeInTheDocument()
  })

  it('有数据时展示计数徽标', () => {
    render(<AnomalySummary data={anomalies} />)

    expect(screen.getByText('1 严重')).toBeInTheDocument()
    expect(screen.getByText('1 高')).toBeInTheDocument()
    expect(screen.getByText('共 3')).toBeInTheDocument()
    expect(screen.queryByText('系统正常')).not.toBeInTheDocument()
  })
})
