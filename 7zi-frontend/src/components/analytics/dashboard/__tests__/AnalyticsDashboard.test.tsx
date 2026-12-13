/**
 * AnalyticsDashboard 组件单元测试
 *
 * 覆盖：初始骨架屏、initialData 直渲染、接口成功后的图表标题、接口失败后的行为、
 *       autoRefresh 定时刷新、autoRefresh=false 时不渲染实时流。
 *
 * 实现怪癖（已在报告待决项记录）：fetchData 的 catch 分支不重置 loading，
 * 因此接口失败且无 initialData 时组件永远停留在骨架屏，
 * 「无法加载分析数据」分支实际不可达 —— 测试按真实行为断言。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import type { AnalyticsMetrics } from '@/lib/analytics/types'

const mocks = vi.hoisted(() => ({
  getAllMetrics: vi.fn(),
}))

vi.mock('@/lib/analytics/service', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/analytics/service')>()
  return {
    ...actual,
    analyticsService: {
      getAllMetrics: mocks.getAllMetrics,
    },
  }
})

import { AnalyticsDashboard } from '../AnalyticsDashboard'

const metrics: AnalyticsMetrics = {
  overview: {
    totalExecutions: 100,
    successRate: 90,
    avgExecutionTime: 1500,
    activeWorkflows: 3,
    failedCount: 2,
    todayExecutions: 10,
    lastUpdated: '2026-01-01T00:00:00.000Z',
  },
  workflowTrends: [
    { date: '2026-01-01', total: 10, success: 9, failed: 1, avgDuration: 100 },
    { date: '2026-01-02', total: 20, success: 18, failed: 2, avgDuration: 120 },
  ],
  nodePerformance: [
    {
      nodeType: 'http',
      avgExecutionTime: 100,
      successRate: 99,
      p50: 90,
      p95: 120,
      p99: 150,
      errorTypes: {},
    },
  ],
  resourceUsage: [
    {
      timestamp: '2026-01-01T10:00:00.000Z',
      cpuUsage: 10,
      memoryUsage: 20,
      diskUsage: 30,
      networkUsage: 40,
    },
  ],
  anomalies: [
    {
      timestamp: '2026-01-01T10:00:00.000Z',
      type: 'error',
      severity: 'high',
      message: '接口错误率升高',
      value: 30,
      threshold: 10,
    },
  ],
}

beforeEach(() => {
  mocks.getAllMetrics.mockReset()
  mocks.getAllMetrics.mockResolvedValue(metrics)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('AnalyticsDashboard', () => {
  it('无 initialData 时先渲染骨架屏，随后渲染各区块标题', async () => {
    let resolveFn: (value: AnalyticsMetrics) => void = () => {}
    mocks.getAllMetrics.mockImplementation(
      () =>
        new Promise<AnalyticsMetrics>(resolve => {
          resolveFn = resolve
        })
    )

    const { container } = render(<AnalyticsDashboard />)

    // 加载态：骨架屏
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)

    await act(async () => {
      resolveFn(metrics)
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('总执行次数')).toBeInTheDocument()
    })
    expect(screen.getByText('工作流执行趋势')).toBeInTheDocument()
    expect(screen.getByText('节点性能分析')).toBeInTheDocument()
    expect(screen.getByText('资源使用情况')).toBeInTheDocument()
    expect(screen.getByText('异常检测')).toBeInTheDocument()
    expect(screen.getByText('成功率趋势')).toBeInTheDocument()
  })

  it('传入 initialData 时直接渲染且不调用接口', () => {
    render(<AnalyticsDashboard initialData={metrics} />)

    expect(screen.getByText('总执行次数')).toBeInTheDocument()
    expect(screen.getByText('工作流执行趋势')).toBeInTheDocument()
    expect(mocks.getAllMetrics).not.toHaveBeenCalled()
  })

  it('接口失败时停留在骨架屏（loading 未被 catch 重置，错误分支不可达）', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.getAllMetrics.mockRejectedValue(new Error('boom'))

    const { container } = render(<AnalyticsDashboard />)

    await waitFor(() => {
      expect(mocks.getAllMetrics).toHaveBeenCalled()
    })

    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByText('无法加载分析数据')).not.toBeInTheDocument()
    expect(errorSpy).toHaveBeenCalled()

    errorSpy.mockRestore()
  })

  it('autoRefresh=false 时不渲染实时数据流区块', () => {
    render(<AnalyticsDashboard initialData={metrics} autoRefresh={false} />)

    expect(screen.queryByText('实时数据流')).not.toBeInTheDocument()
    expect(screen.getByText('总执行次数')).toBeInTheDocument()
  })

  it('autoRefresh=true 时渲染实时数据流区块', () => {
    render(<AnalyticsDashboard initialData={metrics} autoRefresh />)

    expect(screen.getByText('实时数据流')).toBeInTheDocument()
  })

  it('定时器按 refreshInterval 触发刷新', async () => {
    vi.useFakeTimers()
    const { unmount } = render(
      <AnalyticsDashboard
        initialData={metrics}
        autoRefresh
        refreshInterval={1000}
      />
    )

    expect(mocks.getAllMetrics).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })

    expect(mocks.getAllMetrics).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })

    expect(mocks.getAllMetrics).toHaveBeenCalledTimes(3)

    unmount()
  })
})
