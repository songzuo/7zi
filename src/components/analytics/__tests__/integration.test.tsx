/**
 * @fileoverview analytics 集成测试
 * @description 测试完整的分析仪表盘功能，包括实时更新、数据筛选、导出等
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom'
import { AnalyticsDashboard } from '@/components/analytics/AnalyticsDashboard'
import { type AnalyticsMetrics, type TimeSeriesDataPoint } from '@/lib/types/analytics'

// ============================================================================
// Mock fetch API
// ============================================================================

const mockFetch = vi.fn()

/**
 * ResponseInit 在 lib.dom 里**没有** `ok` 字段（ok 由 status 派生），
 * 但 fetch 桩里经常要显式指定，这里扩展一个本地 init 类型。
 */
interface MockResponseInit extends ResponseInit {
  ok?: boolean
}

// Create a proper mock Response object
class MockResponse implements Response {
  ok: boolean
  status: number
  statusText: string
  headers: Headers
  body: Response['body'] = null
  bodyUsed = false
  redirected = false
  type: ResponseType = 'basic'
  url = ''
  private data: unknown

  constructor(data: unknown, init?: MockResponseInit) {
    this.data = data
    this.ok = init?.ok ?? (init?.status ?? 200) < 400
    this.status = init?.status ?? 200
    this.statusText = init?.statusText ?? 'OK'
    this.headers = init?.headers ? new Headers(init.headers) : new Headers()
  }

  async json(): Promise<any> {
    if (this.data instanceof Blob) {
      const text = await this.text()
      try {
        return JSON.parse(text)
      } catch (error) {
        // Return text directly if not valid JSON (e.g., CSV export)
        return { data: text }
      }
    }
    return this.data
  }

  async text(): Promise<string> {
    if (this.data instanceof Blob) {
      return this.data.text()
    }
    return typeof this.data === 'string' ? this.data : JSON.stringify(this.data)
  }

  async blob(): Promise<Blob> {
    if (this.data instanceof Blob) return this.data
    return new Blob([JSON.stringify(this.data)], { type: 'application/json' })
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    const text = await this.text()
    return new TextEncoder().encode(text).buffer
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new TextEncoder().encode(await this.text())
  }

  async formData(): Promise<FormData> {
    throw new Error('Not implemented')
  }

  clone(): Response {
    return new MockResponse(this.data, {
      status: this.status,
      statusText: this.statusText,
      headers: this.headers,
      ok: this.ok,
    })
  }
}

global.fetch = mockFetch

/**
 * 定位真正的「导出」按钮（表头那个，不是图表内部的小导出按钮）。
 *
 * 修复前：筛选面板开关（Settings 图标）和导出按钮（Download 图标）
 * **共用同一个 title={t.export}**（都是 "Export"），只能靠索引/图标区分。
 * 修复后：筛选开关有独立的可访问名 "Filters"，导出按钮是 "Export"，
 * 因此这里可以直接按语义（可访问名 + Download 图标）定位，
 * 不再依赖 DOM 顺序。
 *
 * 注意：图表内部的小导出按钮 aria-label 是 "导出数据 / Export data"，
 * 可访问名与 "Export" 不完全相等，所以不会误命中。
 */
function getExportButton(): HTMLElement {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button[title="Export"]')
  )
  const button = candidates.find(el => el.querySelector('[data-lucide="Download"]'))
  if (!button) {
    throw new Error('Export button (title="Export" + Download icon) not found')
  }
  return button
}

/** 筛选面板开关：可访问名 "Filters"，内含 Settings 图标。 */
function getFiltersToggle(): HTMLElement {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button[title="Filters"]')
  )
  const button = candidates.find(el => el.querySelector('[data-lucide="Settings"]'))
  if (!button) {
    throw new Error('Filters toggle (title="Filters" + Settings icon) not found')
  }
  return button
}

beforeEach(() => {
  mockFetch.mockClear()
  // Mock localStorage
  const localStorageMock = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    clear: vi.fn(),
    removeItem: vi.fn(),
    length: 0,
    key: vi.fn(),
  }
  Object.defineProperty(window, 'localStorage', {
    value: localStorageMock,
    writable: true,
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  // 兜底：任何用例如果在断言失败/抛错时提前退出，可能来不及调用
  // vi.useRealTimers()，把 fake timers 泄漏给后面的用例。
  // 泄漏的后果不是"慢"，而是**后面所有用例全部 timeout**：
  // RTL 的 waitFor 在检测到 fake timers 后会走 setInterval + MutationObserver 路径，
  // 而这两者都被 fake 掉了 → waitFor 的 60s 兜底定时器也永远不会触发 → 死等。
  vi.useRealTimers()
})

// ============================================================================
// Mock Data
// ============================================================================

const mockMetrics: AnalyticsMetrics = {
  agents: {
    total: 11,
    active: 7,
    idle: 2,
    offline: 2,
    workingHours: 1500,
    tasksCompleted: 500,
    tokensUsed: 5000000,
    byProvider: {
      minimax: {
        count: 4,
        tasksCompleted: 200,
        tokensUsed: 2000000,
        averageResponseTime: 1200,
      },
      'self-claude': {
        count: 3,
        tasksCompleted: 150,
        tokensUsed: 1500000,
        averageResponseTime: 1800,
      },
      volcengine: {
        count: 2,
        tasksCompleted: 100,
        tokensUsed: 1000000,
        averageResponseTime: 1500,
      },
      bailian: {
        count: 2,
        tasksCompleted: 50,
        tokensUsed: 500000,
        averageResponseTime: 1400,
      },
    },
  },
  users: {
    total: 1000,
    activeToday: 75,
    activeWeek: 300,
    newUsers: 50,
    retentionRate: 85,
    averageSessionDuration: 1800,
  },
  tasks: {
    total: 600,
    completed: 450,
    inProgress: 75,
    pending: 50,
    cancelled: 25,
    completionRate: 87.5,
    averageCompletionTime: 3600,
    byPriority: {
      high: 150,
      medium: 300,
      low: 150,
    },
    byType: {
      analysis: 150,
      implementation: 150,
      testing: 150,
      design: 150,
    },
  },
  revenue: {
    total: 25000,
    monthly: 2500,
    weekly: 600,
    daily: 100,
    growthRate: 18,
    bySource: {
      subscriptions: 15000,
      'one-time': 8000,
      enterprise: 2000,
    },
    conversionRate: 4.5,
  },
  performance: {
    cpuUsage: 55,
    memoryUsage: 65,
    responseTime: 150,
    uptime: 99.8,
    errorRate: 0.5,
    throughput: 1200,
    cacheHitRate: 85,
  },
}

const mockTimeSeries: TimeSeriesDataPoint[] = Array.from({ length: 30 }, (_, i) => ({
  timestamp: new Date(Date.now() - (29 - i) * 24 * 60 * 60 * 1000).toISOString(),
  date: new Date(Date.now() - (29 - i) * 24 * 60 * 60 * 1000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  }),
  agents: Math.floor(7 + Math.random() * 3),
  users: Math.floor(40 + Math.random() * 30),
  tasks: Math.floor(20 + Math.random() * 15),
  tokens: Math.floor(50000 + Math.random() * 50000),
  revenue: Math.floor(200 + Math.random() * 100),
  errors: Math.floor(Math.random() * 5),
}))

// ============================================================================
// Test Suite: AnalyticsDashboard Integration
// ============================================================================

describe('AnalyticsDashboard - Integration', () => {
  beforeEach(() => {
    mockFetch.mockClear()
    // Mock successful API response
    mockFetch.mockResolvedValue(
      new MockResponse({
        success: true,
        data: {
          metrics: mockMetrics,
          timeSeries: mockTimeSeries,
        },
        timestamp: new Date().toISOString(),
        filters: {
          timeRange: 'week',
          metrics: ['agents', 'users', 'tasks', 'tokens', 'revenue', 'errors'],
        },
      })
    )
  })

  it('should render dashboard with title', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      expect(screen.getByText(/Analytics Dashboard/i)).toBeInTheDocument()
    })
  })

  it('should render metric cards', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      expect(screen.getByText(/Active Agents/i)).toBeInTheDocument()
      expect(screen.getByText(/Active Users/i)).toBeInTheDocument()
      expect(screen.getByText(/Tasks Completed/i)).toBeInTheDocument()
      expect(screen.getByText(/Total Revenue/i)).toBeInTheDocument()
    })
  })

  it('should display loading state initially', async () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}))

    render(<AnalyticsDashboard locale="en" />)

    // Check for loading - using getAllByText to avoid multiple element error
    const loadingElements = screen.getAllByText(/Loading/i)
    expect(loadingElements.length).toBeGreaterThan(0)
  })

  it('should fetch data on mount', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/analytics/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: expect.stringContaining('timeRange'),
      })
    })
  })

  it('should display last updated time', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      expect(screen.getByText(/Last Updated:/i)).toBeInTheDocument()
    })
  })

  it('should handle refresh button click', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      const refreshButton = screen.getByTitle(/Refresh/i)
      fireEvent.click(refreshButton)
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })
  })

  it('should toggle auto-refresh', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      const autoRefreshToggle = screen.getByRole('checkbox')
      fireEvent.click(autoRefreshToggle)
    })

    // Toggle should be unchecked
    await waitFor(() => {
      const autoRefreshToggle = screen.getByRole('checkbox')
      expect(autoRefreshToggle).not.toBeChecked()
    })
  })

  it('should show and hide filter panel', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      // 筛选开关现在有独立的可访问名 "Filters"（不再复用 "Export"），
      // 按语义定位，不用 getAllByTitle 猜索引。
      const settingsButton = getFiltersToggle()
      expect(settingsButton).toBeInTheDocument()
      expect(settingsButton).toHaveAttribute('aria-label', 'Filters')
      fireEvent.click(settingsButton)
    })

    // FilterPanel should be shown (with Filters header)
    await waitFor(
      () => {
        expect(screen.queryByText(/Filters/i)).toBeInTheDocument()
      },
      { timeout: 5000 }
    )
  })

  it('should render Chinese text when locale is zh', async () => {
    render(<AnalyticsDashboard locale="zh" />)

    await waitFor(() => {
      expect(screen.getByText(/数据分析/i)).toBeInTheDocument()
      expect(screen.getByText(/活跃代理/i)).toBeInTheDocument()
      expect(screen.getByText(/活跃用户/i)).toBeInTheDocument()
    })
  })

  it('should handle API errors gracefully', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'))

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<AnalyticsDashboard locale="en" />)

    await waitFor(
      () => {
        expect(consoleErrorSpy).toHaveBeenCalled()
      },
      { timeout: 10000 }
    )

    consoleErrorSpy.mockRestore()
  })

  it('should auto-refresh at configured interval', async () => {
    vi.useFakeTimers()

    try {
      render(<AnalyticsDashboard locale="en" refreshInterval={5000} />)

      // 首屏请求由 queueMicrotask 触发（queueMicrotask 不在 vitest 默认
      // toFake 列表里 —— 它是真实微任务），所以这里只需要把微任务队列
      // 排空，不需要（也不能）用真实 setTimeout 去等。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      const callsAfterMount = mockFetch.mock.calls.length
      expect(callsAfterMount).toBeGreaterThan(0)

      // 推进到自动刷新间隔 —— interval 回调应当再打一次 /api/analytics/metrics
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000)
      })

      expect(mockFetch.mock.calls.length).toBeGreaterThan(callsAfterMount)
      const lastCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1]
      expect(lastCall?.[0]).toBe('/api/analytics/metrics')
    } finally {
      vi.useRealTimers()
    }
  })

  it('should stop auto-refresh when toggled off', async () => {
    vi.useFakeTimers()

    try {
      render(<AnalyticsDashboard locale="en" refreshInterval={5000} />)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      const callsAfterMount = mockFetch.mock.calls.length
      expect(callsAfterMount).toBeGreaterThan(0)

      // 关闭自动刷新 —— effect cleanup 会 clearInterval
      const autoRefreshToggle = screen.getByRole('checkbox')
      await act(async () => {
        fireEvent.click(autoRefreshToggle)
      })
      expect(autoRefreshToggle).not.toBeChecked()

      // 再推进一个完整间隔，不应产生新的请求
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000)
      })

      expect(mockFetch.mock.calls.length).toBe(callsAfterMount)
    } finally {
      vi.useRealTimers()
    }
  })
})

// ============================================================================
// Test Suite: Real-time Data Updates
// ============================================================================

describe('AnalyticsDashboard - Real-time Updates', () => {
  beforeEach(() => {
    mockFetch.mockClear()
    mockFetch.mockResolvedValue(
      new MockResponse({
        success: true,
        data: {
          metrics: mockMetrics,
          timeSeries: mockTimeSeries,
        },
        timestamp: new Date().toISOString(),
        filters: { timeRange: 'week' },
      })
    )
  })

  it('should update data when time range changes', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    const callsBeforeChange = mockFetch.mock.calls.length

    // 打开日期范围下拉（触发按钮上显示的是当前选中项 "Last 7 Days"）
    fireEvent.click(screen.getAllByText(/Last 7 Days/i)[0])

    await waitFor(() => {
      expect(screen.getAllByText(/Last 30 Days/i).length).toBeGreaterThan(0)
    })

    // 选中 "Last 30 Days" —— 这一步才会真正改 filters 并触发重新请求
    fireEvent.click(screen.getAllByText(/Last 30 Days/i)[0])

    // 断言确实重新发起了请求，且请求体里的 timeRange 变成了 month
    await waitFor(() => {
      expect(mockFetch.mock.calls.length).toBeGreaterThan(callsBeforeChange)
    })

    const lastCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1]
    expect(lastCall?.[0]).toBe('/api/analytics/metrics')
    const body = JSON.parse(String(lastCall?.[1]?.body)) as { timeRange?: string }
    expect(body.timeRange).toBe('month')

    // 触发按钮上的文案也随之更新
    expect(screen.getAllByText(/Last 30 Days/i).length).toBeGreaterThan(0)
  })
})

// ============================================================================
// Test Suite: Export Functionality
// ============================================================================

describe('AnalyticsDashboard - Export', () => {
  beforeEach(() => {
    mockFetch.mockClear()
    // Mock API response for initial load
    mockFetch.mockResolvedValue(
      new MockResponse({
        success: true,
        data: {
          metrics: mockMetrics,
          timeSeries: mockTimeSeries,
        },
        timestamp: new Date().toISOString(),
        filters: { timeRange: 'week' },
      })
    )
  })

  it('should show export button', async () => {
    render(<AnalyticsDashboard locale="en" />)

    await waitFor(() => {
      // 面板里的「筛选」开关按钮也用了 title="Export"（生产代码里两个按钮
      // 共用同一个 title），所以必须按 Download 图标定位真正的导出按钮。
      expect(getExportButton()).toBeInTheDocument()
    })
  })

  it('should trigger export on button click', async () => {
    // Mock URL.createObjectURL / revokeObjectURL（jsdom 不实现这两个 API）
    const mockCreateObjectURL = vi.fn((_obj: Blob | MediaSource): string => 'blob:mock-url')
    const originalCreateObjectURL = global.URL.createObjectURL
    global.URL.createObjectURL = mockCreateObjectURL as any

    const mockRevokeObjectURL = vi.fn()
    const originalRevokeObjectURL = global.URL.revokeObjectURL
    global.URL.revokeObjectURL = mockRevokeObjectURL as any

    // 导出接口返回 CSV Blob
    const csvData = 'export data'
    const blob = new Blob([csvData], { type: 'text/csv' })
    const mockBlobResponse = new MockResponse(blob, {
      ok: true,
      status: 200,
      headers: new Headers({
        'Content-Disposition': 'attachment; filename="analytics-export-week.csv"',
      }),
    })

    // 按 URL 分流：指标接口走 JSON，导出接口走 Blob。
    // 原实现用 mockImplementationOnce，被**首屏指标请求**先消费掉了，
    // 于是导出请求拿到的是指标 JSON，断言永远不成立。
    mockFetch.mockImplementation((input: RequestInfo | URL) => {
      if (String(input) === '/api/analytics/export') {
        return Promise.resolve(mockBlobResponse)
      }
      return Promise.resolve(
        new MockResponse({
          success: true,
          data: { metrics: mockMetrics, timeSeries: mockTimeSeries },
          timestamp: new Date().toISOString(),
          filters: { timeRange: 'week' },
        })
      )
    })

    // jsdom 里 <a download>.click() 会触发 "Not implemented: navigation" 噪音，
    // 所以桩掉 anchor.click —— 但**不能**桩 document.body.appendChild：
    // RTL 的 render() 自己要靠它把容器挂到 document.body 上，桩掉之后
    // screen.* 永远查不到任何节点（body 是空的）。
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      render(<AnalyticsDashboard locale="en" />)

      await waitFor(() => {
        expect(getExportButton()).toBeInTheDocument()
      })

      fireEvent.click(getExportButton())

      // 导出请求已发出
      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          '/api/analytics/export',
          expect.objectContaining({ method: 'POST' })
        )
      })

      // Blob 被转成 object URL，且触发了下载点击
      await waitFor(() => {
        expect(mockCreateObjectURL).toHaveBeenCalledTimes(1)
        expect(clickSpy).toHaveBeenCalledTimes(1)
      })
      const createdBlob = mockCreateObjectURL.mock.calls[0][0]
      expect(createdBlob).toBeInstanceOf(Blob)
      await expect((createdBlob as Blob).text()).resolves.toBe(csvData)

      // object URL 用完即回收
      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
    } finally {
      global.URL.createObjectURL = originalCreateObjectURL
      global.URL.revokeObjectURL = originalRevokeObjectURL
      clickSpy.mockRestore()
    }
  })
})

// ============================================================================
// Test Suite: Responsive Design
// ============================================================================

describe('AnalyticsDashboard - Responsive Design', () => {
  beforeEach(() => {
    // Completely reset mock to avoid state pollution from previous tests
    mockFetch.mockReset()
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new MockResponse({
          success: true,
          data: {
            metrics: mockMetrics,
            timeSeries: mockTimeSeries,
          },
          timestamp: new Date().toISOString(),
          filters: { timeRange: 'week' },
        })
      )
    )
  })

  afterEach(() => {
    cleanup()
  })

  it('should be accessible on mobile', () => {
    // Set mobile viewport
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 375,
    })
    Object.defineProperty(window, 'innerHeight', {
      writable: true,
      configurable: true,
      value: 667,
    })

    const { asFragment } = render(<AnalyticsDashboard locale="en" />)
    const fragment = asFragment()

    // 断言真实内容，而不是 expect(fragment).toBeTruthy() 这种恒真断言
    expect(fragment.textContent).toContain('Analytics Dashboard')
    expect(getExportButton()).toBeInTheDocument()
  })

  it('should handle tablet viewport', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 768,
    })
    Object.defineProperty(window, 'innerHeight', {
      writable: true,
      configurable: true,
      value: 1024,
    })

    const { asFragment } = render(<AnalyticsDashboard locale="en" />)
    const fragment = asFragment()

    expect(fragment.textContent).toContain('Analytics Dashboard')
    expect(getExportButton()).toBeInTheDocument()
  })

  it('should handle desktop viewport', () => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1920,
    })
    Object.defineProperty(window, 'innerHeight', {
      writable: true,
      configurable: true,
      value: 1080,
    })

    const { asFragment } = render(<AnalyticsDashboard locale="en" />)
    const fragment = asFragment()

    expect(fragment.textContent).toContain('Analytics Dashboard')
    expect(getExportButton()).toBeInTheDocument()
  })
})
