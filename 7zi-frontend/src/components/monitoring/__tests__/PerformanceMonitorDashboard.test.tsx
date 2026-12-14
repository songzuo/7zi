/**
 * PerformanceMonitorDashboard Component Tests
 * 性能监控仪表板组件单元测试
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PerformanceMonitorDashboard } from '../PerformanceMonitorDashboard'

// Mock the monitoring module
// vi.mock 的工厂函数会被提升到文件顶部，因此不能直接引用模块级 const（TDZ 报错
// "Cannot access 'mockAggregatedMetrics' before initialization"）。
// 依据：vitest 官方文档 https://vitest.dev/api/vi.html#vi-mock —— 工厂内不得引用
// 顶层变量；用 vi.hoisted 把常量提升到 mock 工厂之前声明。
const { mockAggregatedMetrics, mockAlarms } = vi.hoisted(() => {
  const mockAggregatedMetrics = {
    apiMetrics: {
      totalRequests: 1250,
      averageResponseTime: 450,
      successRate: 0.98,
      errorCount: 25,
      errorRate: 0.02,
    },
    operationMetrics: {
      totalOperations: 890,
      averageDuration: 1200,
      successRate: 0.97,
    },
    errorMetrics: {
      totalErrors: 25,
      errorsByType: {
        network: 10,
        timeout: 8,
        server: 7,
      },
    },
    timeWindow: {
      start: Date.now() - 300000,
      end: Date.now(),
    },
  }

  const mockAlarms = [
    {
      id: 'alarm-1',
      timestamp: Date.now() - 60000,
      type: 'errorRate',
      currentValue: 0.15,
      threshold: 0.1,
      message: 'Error rate exceeds threshold',
      severity: 'high' as const,
    },
    {
      id: 'alarm-2',
      timestamp: Date.now() - 120000,
      type: 'responseTime',
      currentValue: 5500,
      threshold: 5000,
      message: 'Response time exceeds threshold',
      severity: 'medium' as const,
    },
  ]

  return { mockAggregatedMetrics, mockAlarms }
})

vi.mock('@/lib/monitoring', () => ({
  monitor: {
    getAggregatedMetrics: vi.fn().mockResolvedValue(mockAggregatedMetrics),
    getAlarms: vi.fn().mockResolvedValue(mockAlarms),
    updateConfig: vi.fn(),
  },
}))

describe('PerformanceMonitorDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 依据：组件通过 monitor.getAggregatedMetrics() 的 Promise 拉数据，
    // 渲染后需要真实的微任务/定时器推进才能 setState 完成渲染。
    // 原先在 beforeEach 里全局 vi.useFakeTimers() 会让 testing-library 的
    // waitFor 永远等不到 Promise resolve（实测全部 TestTimeoutError 12000ms），
    // 因此本文件不再全局使用假定时器，需要推进时间的用例单独在用例内开启。
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('renders dashboard with title', () => {
    render(<PerformanceMonitorDashboard />)
    expect(screen.getByText('性能监控仪表板')).toBeInTheDocument()
  })

  it('renders subtitle', () => {
    render(<PerformanceMonitorDashboard />)
    expect(screen.getByText('实时监控系统性能指标和资源使用情况')).toBeInTheDocument()
  })

  it('renders refresh button', () => {
    render(<PerformanceMonitorDashboard />)
    expect(screen.getByText('刷新')).toBeInTheDocument()
  })

  it('renders tabs', () => {
    render(<PerformanceMonitorDashboard />)
    expect(screen.getByText('实时监控')).toBeInTheDocument()
    expect(screen.getByText('图表分析')).toBeInTheDocument()
    expect(screen.getByText('告警配置')).toBeInTheDocument()
  })

  it('renders time range selector', () => {
    render(<PerformanceMonitorDashboard />)
    // 依据实现（PerformanceMonitorDashboard.tsx:481-482）：<Select value={selectedTimeRange}>
    // 是受控用法，SelectValue 只有在 value 为空串时才渲染 placeholder="选择时间范围"。
    // 默认 selectedTimeRange = '30m'，所以触发器上显示的是当前值 '30m'，
    // placeholder 不会出现在 DOM 中 —— 断言当前选中值才是正确契约。
    expect(screen.getByText('30m')).toBeInTheDocument()
    expect(screen.queryByText('选择时间范围')).not.toBeInTheDocument()
  })

  it('renders performance metric cards', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
      expect(screen.getByText('内存使用率')).toBeInTheDocument()
      expect(screen.getByText('网络使用率')).toBeInTheDocument()
      expect(screen.getByText('磁盘使用率')).toBeInTheDocument()
    })
  })

  it('renders API metrics cards', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText('API 请求总数')).toBeInTheDocument()
      expect(screen.getByText('平均响应时间')).toBeInTheDocument()
      expect(screen.getByText('成功率')).toBeInTheDocument()
      expect(screen.getByText('错误率')).toBeInTheDocument()
    })
  })

  it('renders operation metrics cards', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText('操作总数')).toBeInTheDocument()
      expect(screen.getByText('平均持续时间')).toBeInTheDocument()
      expect(screen.getByText('操作成功率')).toBeInTheDocument()
    })
  })

  it('switches between tabs', async () => {
    const user = userEvent.setup()
    render(<PerformanceMonitorDashboard />)

    // Click on charts tab
    await user.click(screen.getByText('图表分析'))
    expect(screen.getByText('资源使用趋势')).toBeInTheDocument()

    // Click on alarms tab
    await user.click(screen.getByText('告警配置'))
    expect(screen.getByText('Alarm Rules')).toBeInTheDocument()

    // Click back to realtime tab
    await user.click(screen.getByText('实时监控'))
    expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
  })

  it('changes time range', async () => {
    const user = userEvent.setup()
    render(<PerformanceMonitorDashboard />)

    // 依据实现：受控 Select，触发器显示当前值 '30m'（见上一用例的注释依据）。
    const timeRangeSelector = screen.getByText('30m')
    await user.click(timeRangeSelector)

    // Select a different time range
    const option = screen.getByText('1 小时')
    await user.click(option)

    // 选中后触发器应显示新值 '1h'（TIME_RANGE_OPTIONS 中 value 为 '1h'）
    expect(screen.getByText('1h')).toBeInTheDocument()
    expect(timeRangeSelector).toBeInTheDocument()
  })

  it('shows last update time', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText(/最后更新:/)).toBeInTheDocument()
    })
  })

  it('renders recent alarms section', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText('最近告警')).toBeInTheDocument()
    })
  })

  it('renders alarm details', async () => {
    render(<PerformanceMonitorDashboard />)

    await waitFor(() => {
      expect(screen.getByText('errorRate')).toBeInTheDocument()
      expect(screen.getByText('responseTime')).toBeInTheDocument()
    })
  })

  it('handles manual refresh', async () => {
    const user = userEvent.setup()
    const { monitor } = await import('@/lib/monitoring')

    render(<PerformanceMonitorDashboard />)

    const refreshButton = screen.getByText('刷新')
    await user.click(refreshButton)

    await waitFor(() => {
      expect(monitor.getAggregatedMetrics).toHaveBeenCalled()
    })
  })

  it('auto-refreshes when enabled', async () => {
    // 依据实现（PerformanceMonitorDashboard.tsx:398-403）：autoRefresh=true 时用
    // setInterval(fetchData, refreshInterval) 轮询。推进定时器需要假定时器，
    // 但组件首次取数依赖 Promise resolve，故用 shouldAdvanceTime 让真实时间
    // 同时推进，waitFor 才能观察到渲染结果。
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { monitor } = await import('@/lib/monitoring')

    render(<PerformanceMonitorDashboard autoRefresh={true} refreshInterval={30000} />)

    await waitFor(() => {
      expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
    })

    const callsBefore = vi.mocked(monitor.getAggregatedMetrics).mock.calls.length

    // Fast-forward time
    await vi.advanceTimersByTimeAsync(30000)

    await waitFor(() => {
      expect(vi.mocked(monitor.getAggregatedMetrics).mock.calls.length).toBeGreaterThan(
        callsBefore
      )
    })
  })

  it('does not auto-refresh when disabled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { monitor } = await import('@/lib/monitoring')

    render(<PerformanceMonitorDashboard autoRefresh={false} />)

    await waitFor(() => {
      expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
    })

    const callsBefore = vi.mocked(monitor.getAggregatedMetrics).mock.calls.length

    // Fast-forward time
    await vi.advanceTimersByTimeAsync(30000)

    // 依据实现（PerformanceMonitorDashboard.tsx:398-401）：autoRefresh=false 时
    // 直接 return，不注册 setInterval —— 取数次数不应增加。
    expect(vi.mocked(monitor.getAggregatedMetrics).mock.calls.length).toBe(callsBefore)
    expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
  })

  it('renders resource usage chart in charts tab', async () => {
    const user = userEvent.setup()
    render(<PerformanceMonitorDashboard />)

    await user.click(screen.getByText('图表分析'))

    await waitFor(() => {
      expect(screen.getByText('资源使用趋势')).toBeInTheDocument()
    })
  })

  it('renders performance charts in charts tab', async () => {
    const user = userEvent.setup()
    render(<PerformanceMonitorDashboard />)

    await user.click(screen.getByText('图表分析'))

    await waitFor(() => {
      expect(screen.getByText('API 响应时间')).toBeInTheDocument()
      expect(screen.getByText('操作持续时间')).toBeInTheDocument()
    })
  })

  it('renders alarm config panel in alarms tab', async () => {
    const user = userEvent.setup()
    render(<PerformanceMonitorDashboard />)

    await user.click(screen.getByText('告警配置'))

    await waitFor(() => {
      expect(screen.getByText('Alarm Rules')).toBeInTheDocument()
    })
  })

  it('applies custom className', () => {
    const { container } = render(<PerformanceMonitorDashboard className="custom-class" />)
    expect(container.firstChild).toHaveClass('custom-class')
  })

  it('handles loading state', async () => {
    // 依据实现（PerformanceMonitorDashboard.tsx:171-176）：aggregatedData 为 null 时
    // RealtimeMetricsSection 渲染 DashboardSkeleton（骨架屏），指标卡片文案不出现。
    // 之前这里用 require('@/lib/monitoring') 取 mock 对象，在 ESM 环境下直接抛
    // "Cannot find module '@/lib/monitoring'"，改用静态 import。
    const { monitor } = await import('@/lib/monitoring')
    let resolveMetrics: ((v: typeof mockAggregatedMetrics) => void) | undefined
    vi.mocked(monitor.getAggregatedMetrics).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveMetrics = resolve
        })
    )

    render(<PerformanceMonitorDashboard />)

    // 加载中：骨架屏占位，真实指标尚未渲染
    expect(screen.queryByText('CPU 使用率')).not.toBeInTheDocument()

    resolveMetrics?.(mockAggregatedMetrics)

    // 取数完成后指标卡片出现
    await waitFor(() => {
      expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
    })
  })

  it('handles error state gracefully', async () => {
    // 依据实现（PerformanceMonitorDashboard.tsx:388-390）：fetchData 用 try/catch
    // 包裹，取数失败只 console.error，页面骨架屏继续渲染，不崩溃。
    const { monitor } = await import('@/lib/monitoring')
    vi.mocked(monitor.getAggregatedMetrics).mockRejectedValue(new Error('Failed to fetch'))

    render(<PerformanceMonitorDashboard />)

    // Should not crash, just log error
    await waitFor(() => {
      expect(screen.getByText('性能监控仪表板')).toBeInTheDocument()
    })
    // 取数失败后指标卡片不会出现（仍是骨架屏）
    expect(screen.queryByText('CPU 使用率')).not.toBeInTheDocument()
  })
})
