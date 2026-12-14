/**
 * HistoryDataPanel Component Tests
 * 历史数据面板组件单元测试
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HistoryDataPanel } from '../HistoryDataPanel'

// Mock the monitoring module
vi.mock('@/lib/monitoring', () => ({
  monitor: {
    getMetrics: vi.fn().mockResolvedValue([]),
    getAggregatedMetrics: vi.fn().mockResolvedValue({
      apiMetrics: {
        totalRequests: 100,
        averageResponseTime: 500,
        successRate: 0.95,
        errorCount: 5,
        errorRate: 0.05,
      },
      operationMetrics: {
        totalOperations: 50,
        averageDuration: 1000,
        successRate: 0.98,
      },
      errorMetrics: {
        totalErrors: 5,
        errorsByType: {
          NetworkError: 3,
          TimeoutError: 2,
        },
      },
      timeWindow: {
        start: Date.now() - 3600000,
        end: Date.now(),
      },
    }),
    getAlarms: vi.fn().mockResolvedValue([]),
  },
}))

describe('HistoryDataPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('renders history data panel', () => {
    render(<HistoryDataPanel />)
    expect(screen.getByText('History Data')).toBeInTheDocument()
  })

  it('renders time range selector', () => {
    render(<HistoryDataPanel />)
    expect(screen.getByText('Time Range')).toBeInTheDocument()
  })

  it('renders metric type selector', () => {
    render(<HistoryDataPanel />)
    expect(screen.getByText('Metric Type')).toBeInTheDocument()
  })

  it('renders refresh button', () => {
    render(<HistoryDataPanel />)
    expect(screen.getByText('Refresh')).toBeInTheDocument()
  })

  it('renders export button', () => {
    render(<HistoryDataPanel />)
    expect(screen.getByText('Export')).toBeInTheDocument()
  })

  it('renders aggregated metrics cards', async () => {
    render(<HistoryDataPanel />)
    await waitFor(() => {
      expect(screen.getByText('API Requests')).toBeInTheDocument()
      expect(screen.getByText('Operations')).toBeInTheDocument()
      expect(screen.getByText('Errors')).toBeInTheDocument()
    })
  })

  it('renders chart tabs', async () => {
    render(<HistoryDataPanel />)
    await waitFor(() => {
      expect(screen.getByText('Response Time')).toBeInTheDocument()
      expect(screen.getByText('Operation Duration')).toBeInTheDocument()
      expect(screen.getByText('Error Rate')).toBeInTheDocument()
    })
  })

  it('renders raw metrics table', async () => {
    render(<HistoryDataPanel />)
    await waitFor(() => {
      expect(screen.getByText('Raw Metrics')).toBeInTheDocument()
    })
  })

  it('shows export panel when export button clicked', async () => {
    render(<HistoryDataPanel />)
    const exportButton = screen.getByText('Export')
    fireEvent.click(exportButton)

    await waitFor(() => {
      expect(screen.getByText('Export Data')).toBeInTheDocument()
    })
  })

  it('renders time range options', async () => {
    const user = userEvent.setup()
    render(<HistoryDataPanel />)

    // 依据实现（HistoryDataPanel.tsx:163-172）：TIME_RANGES 渲染在 SelectContent 里，
    // 而 SelectContent 只在 Select 打开时才渲染（Select.tsx:104-106）。
    // 所以必须先点开触发器才能看到选项文本。
    // 受控 Select 的触发器显示当前值（默认 TIME_RANGES[2] = 6 小时 → '21600000'）。
    await user.click(screen.getByRole('button', { name: '21600000' }))

    expect(screen.getByText('Last 15 minutes')).toBeInTheDocument()
    expect(screen.getByText('Last 1 hour')).toBeInTheDocument()
    expect(screen.getByText('Last 6 hours')).toBeInTheDocument()
    expect(screen.getByText('Last 24 hours')).toBeInTheDocument()
    expect(screen.getByText('Last 7 days')).toBeInTheDocument()
  })

  it('renders metric type options', async () => {
    const user = userEvent.setup()
    render(<HistoryDataPanel />)

    // 同上：Select 选项需要先展开 SelectContent 才能渲染。
    // Metric Type 的 Select 初始值是 'all'（HistoryDataPanel.tsx:56），
    // 受控触发器因此显示 'all'。
    await user.click(screen.getByRole('button', { name: 'all' }))

    // 'All Metrics' 与 'Custom' 只出现在 Select 选项里；
    // 'API Requests' / 'Operations' / 'Errors' 同时也是聚合指标卡片的标题，
    // 因此用 getAllByText 断言至少存在一处。
    expect(screen.getByText('All Metrics')).toBeInTheDocument()
    expect(screen.getByText('Custom')).toBeInTheDocument()
    expect(screen.getAllByText('API Requests').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Operations').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Errors').length).toBeGreaterThanOrEqual(1)
  })

  it('displays aggregated metrics values', async () => {
    render(<HistoryDataPanel />)
    await waitFor(() => {
      expect(screen.getByText('100')).toBeInTheDocument()
      expect(screen.getByText('50')).toBeInTheDocument()
      expect(screen.getByText('5')).toBeInTheDocument()
    })
  })

  it('displays error breakdown', async () => {
    render(<HistoryDataPanel />)
    await waitFor(() => {
      expect(screen.getByText('NetworkError')).toBeInTheDocument()
      expect(screen.getByText('TimeoutError')).toBeInTheDocument()
    })
  })
})
