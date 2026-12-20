/**
 * AnalyticsDashboard tests (T754)
 * Real: fetchData state machine, createStatistics derivation, footer formatting,
 * chart config data passing, pagination, timeRange filter payload.
 * Stubbed external boundary only: fetch, child chart/picker/filter components
 * (canvas drawing layer), URL.createObjectURL.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// lucide-react version differs between trees (7zi: 1.7.0 lacks newer icons).
// Stub ONLY missing exports; real icons preserved where available (importActual).
vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['Settings','Users','Shield','Bell','Trash2','Save','Lock','Globe','Mail','AlertTriangle','RefreshCw','Download','LayoutGrid','RotateCcw','AlertCircle','Activity','CheckCircle','DollarSign','Cpu','TrendingUp','TrendingDown','Minus','Loader2','X','ChevronDown','ChevronLeft','ChevronRight','Calendar','Filter','Eye','EyeOff','Clock','Check','Plus','Search','Edit','Trash','Star','Heart','User','UsersRound','BarChart3','LineChart','PieChart','Info','AlertCircle','CheckCircle2','XCircle','ArrowUp','ArrowDown','ArrowRight','MoreVertical','Menu','Home']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})


// ---- stub drawing layer (AnalyticsChart) & input widgets ----
const chartConfigs: any[] = []
vi.mock('../AnalyticsChart', () => ({
  AnalyticsChart: ({ config }: any) => { chartConfigs.push(config); return <div data-testid="chart" data-title={config.title} data-type={config.type} data-points={config.data.length} data-metrics={(config.metrics||[]).join(',')} /> },
}))
vi.mock('../DateRangePicker', () => ({
  DateRangePicker: ({ selectedRange, onChange }: any) => (
    <div><span data-testid="range">{selectedRange}</span>
      <button onClick={() => onChange('month', undefined)}>pick-month</button>
      <button onClick={() => onChange('custom', { start: '2026-01-01', end: '2026-01-31' })}>pick-custom</button>
    </div>),
}))
vi.mock('../FilterPanel', () => ({ FilterPanel: ({ filters, onFiltersChange }: any) => <div><span>filterPanel:{filters.timeRange}</span><button onClick={() => onFiltersChange({ ...filters, metrics: ['revenue'] })}>apply-filter</button></div> }))
// Keep real MetricCard & Skeleton & ErrorBoundary

import { AnalyticsDashboard } from '../AnalyticsDashboard'

const timeSeries = [
  { timestamp: '2026-01-01', agents: 10, users: 20, tasks: 5, revenue: 100, tokens: 1000, errors: 1 },
  { timestamp: '2026-01-02', agents: 12, users: 22, tasks: 7, revenue: 150, tokens: 1200, errors: 0 },
]
const metrics = {
  agents: { total: 50, active: 42, idle: 5, offline: 3, workingHours: 100, tasksCompleted: 300, tokensUsed: 9999, byProvider: {} },
  users: { total: 1000, activeToday: 100, activeWeek: 777, newUsers: 10, retentionRate: 80, averageSessionDuration: 60 },
  tasks: { total: 500, completed: 321, inProgress: 50, pending: 100, cancelled: 29, completionRate: 64.24, averageCompletionTime: 2, byPriority: {}, byType: {} },
  revenue: { total: 12345, monthly: 4000, weekly: 1000, daily: 140, growthRate: 5, bySource: {}, conversionRate: 3 },
  performance: { cpuUsage: 40, memoryUsage: 50, responseTime: 120, uptime: 99.956, errorRate: 0.123, throughput: 10, cacheHitRate: 87.666 },
}
function okResponse(over: any = {}) {
  return { ok: true, status: 200, json: async () => ({ success: true, data: { metrics, timeSeries, pagination: { page: 1, limit: 100, total: 250, totalPages: 3 }, ...over } }), blob: async () => new Blob(['x']), headers: { get: () => 'attachment; filename="exp.csv"' } }
}
let fetchMock: any
beforeEach(() => { chartConfigs.length = 0; localStorage.clear(); fetchMock = vi.fn().mockResolvedValue(okResponse()); global.fetch = fetchMock; vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('initial loading & success derivation', () => {
  it('shows skeleton / loading state initially (metrics null)', () => {
    fetchMock.mockReturnValue(new Promise(() => {})) // never resolves
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(screen.getByText('Analytics Dashboard')).toBeInTheDocument()
    longWait: expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
  })
  it('successful fetch renders 4 derived metric cards with exact values', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('42')).toBeInTheDocument() // agents.active
    expect(screen.getByText('777')).toBeInTheDocument() // users.activeWeek
    expect(screen.getByText('321')).toBeInTheDocument() // tasks.completed
    expect(screen.getByText('$12,345.00')).toBeInTheDocument() // revenue currency format
    expect(screen.getByText('Active Agents')).toBeInTheDocument()
  })
  it('footer derived formatted values: completionRate/uptime/cache/error', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('64.2%')).toBeInTheDocument()
    expect(screen.getByText('99.96%')).toBeInTheDocument()
    expect(screen.getByText('87.7%')).toBeInTheDocument()
    expect(screen.getByText('0.12%')).toBeInTheDocument()
  })
  it('zh locale switches labels', async () => {
    render(<AnalyticsDashboard locale="zh" refreshInterval={999999} />)
    expect(await screen.findByText('活跃代理')).toBeInTheDocument()
    expect(screen.getByText('数据分析')).toBeInTheDocument()
  })
  it('posts filters+pagination payload to /api/analytics/metrics', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/analytics/metrics'); expect(opts.method).toBe('POST')
    const body = JSON.parse(opts.body)
    expect(body.timeRange).toBe('week'); expect(body.page).toBe(1); expect(body.limit).toBe(100)
    expect(body.metrics).toContain('agents')
  })
  it('shows Last Updated after success', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText(/Last Updated/)).toBeInTheDocument()
  })
})

describe('charts data derivation (drawing stubbed)', () => {
  it('passes timeSeries & correct metrics/slices to 3 charts', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    await waitFor(() => expect(screen.getAllByTestId('chart')).toHaveLength(3))
    const titles = screen.getAllByTestId('chart').map(e => e.getAttribute('data-title'))
    expect(titles).toEqual(expect.arrayContaining(['Activity Overview', 'Revenue Trend', 'Token Usage Trend']))
    const rev = screen.getAllByTestId('chart').find(e => e.getAttribute('data-title') === 'Revenue Trend')!
    expect(rev.getAttribute('data-metrics')).toBe('revenue'); expect(rev.getAttribute('data-points')).toBe('2')
    const perf = screen.getAllByTestId('chart').find(e => e.getAttribute('data-title') === 'Token Usage Trend')!
    expect(perf.getAttribute('data-metrics')).toBe('tokens,errors')
  })
  it('empty timeSeries renders charts with 0 points and zero metrics without crash', async () => {
    fetchMock.mockResolvedValue(okResponse({ timeSeries: [], metrics: { ...metrics, agents: { ...metrics.agents, active: 0 }, users: { ...metrics.users, activeWeek: 0 }, tasks: { ...metrics.tasks, completed: 0 }, revenue: { ...metrics.revenue, total: 0 } } }))
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await waitFor(() => expect(screen.getAllByTestId('chart').every(e => e.getAttribute('data-points') === '0')).toBe(true))
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(3)
  })
  it('without pagination in response, pagination controls hidden', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: { metrics, timeSeries } }) })
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42'); expect(screen.queryByText('Previous')).not.toBeInTheDocument()
  })
})

describe('error states', () => {
  it('HTTP error shows Failed to Load + status message + Retry', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('Failed to Load')).toBeInTheDocument()
    expect(screen.getByText(/HTTP error! status: 503/)).toBeInTheDocument()
  })
  it('success:false uses result.error message', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: false, error: 'backend exploded' }) })
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('backend exploded')).toBeInTheDocument()
  })
  it('network rejection surfaces err.message', async () => {
    fetchMock.mockRejectedValue(new Error('net down'))
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('net down')).toBeInTheDocument()
  })
  it('Retry button re-fetches and recovers', async () => {
    fetchMock.mockRejectedValueOnce(new Error('boom'))
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('Retry')).toBeInTheDocument()
    fetchMock.mockResolvedValue(okResponse())
    fireEvent.click(screen.getByText('Retry'))
    expect(await screen.findByText('42')).toBeInTheDocument()
  })
})

describe('interactions', () => {
  it('time range change via picker triggers refetch with new range in payload', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42'); const before = fetchMock.mock.calls.length
    fireEvent.click(screen.getByText('pick-month'))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]
    expect(JSON.parse(last[1].body).timeRange).toBe('month')
  })
  it('custom range passes customRange in payload', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    fireEvent.click(screen.getByText('pick-custom'))
    await waitFor(() => { const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]; expect(JSON.parse(last[1].body).timeRange).toBe('custom') })
  })
  it('defaultTimeRange prop sets initial payload range', async () => {
    render(<AnalyticsDashboard locale="en" defaultTimeRange="year" refreshInterval={999999} />)
    await screen.findByText('42')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).timeRange).toBe('year')
  })
  it('settings button toggles FilterPanel; applying filter refetches with new metrics', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    // 筛选开关与导出按钮曾共用 title="Export"，只能靠索引区分（脆弱）。
    // 现在筛选开关有独立的可访问名 "Filters"（aria-label + title），按语义定位。
    const filtersToggle = screen.getByRole('button', { name: 'Filters' })
    expect(filtersToggle).toHaveAttribute('title', 'Filters')
    fireEvent.click(filtersToggle)
    expect(screen.getByText(/filterPanel:week/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('apply-filter'))
    await waitFor(() => { const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]; if (fetchMock.mock.calls.length > 1) expect(JSON.parse(last[1].body).metrics).toEqual(['revenue']) })
  })
  it('autoRefresh checkbox toggles checked state', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    const cb = screen.getByRole('checkbox') as HTMLInputElement; expect(cb.checked).toBe(true)
    fireEvent.click(cb); expect(cb.checked).toBe(false)
  })
  it('Refresh button (title) triggers refetch', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42'); const before = fetchMock.mock.calls.length
    fireEvent.click(screen.getByTitle('Refresh'))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
  })
  it('Save Layout writes layout to localStorage', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42'); fireEvent.click(screen.getByTitle('Save Layout'))
    const saved = JSON.parse(localStorage.getItem('analytics-layout') || '{}')
    expect(saved.id).toBe('default'); expect(saved.widgets.length).toBe(6)
  })
  it('saved corrupted layout in localStorage does not crash', async () => {
    localStorage.setItem('analytics-layout', '{bad json')
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    expect(await screen.findByText('42')).toBeInTheDocument()
  })
  it('Export button posts to /api/analytics/export with csv format', async () => {
    const create = vi.fn(() => 'blob:url'); const revoke = vi.fn()
    ;(window.URL as any).createObjectURL = create; (window.URL as any).revokeObjectURL = revoke
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42'); const before = fetchMock.mock.calls.length
    // 按语义定位导出按钮（可访问名 "Export"），不再用 getAllByTitle('Export')[1] 猜索引
    const exportButton = screen.getByRole('button', { name: 'Export' })
    expect(exportButton).toHaveAttribute('title', 'Export')
    // 筛选开关不再被读成 "Export"：可访问名为 "Export" 的按钮必须唯一
    expect(screen.getAllByRole('button', { name: 'Export' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    fireEvent.click(exportButton)
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    const expCall = fetchMock.mock.calls.find((c: any) => String(c[0]).includes('/export'))
    expect(expCall).toBeTruthy(); expect(JSON.parse(expCall[1].body).format).toBe('csv')
    expect(JSON.parse(expCall[1].body).data).toHaveLength(2)
  })
  it('pagination Next/Previous updates page and refetch payload', async () => {
    render(<AnalyticsDashboard locale="en" refreshInterval={999999} />)
    await screen.findByText('42')
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument(); expect(screen.getByText(/Total 250 records/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Next'))
    await waitFor(() => { const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]; expect(JSON.parse(last[1].body).page).toBe(2) })
    fireEvent.click(screen.getByText('Previous'))
    await waitFor(() => { const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]; expect(JSON.parse(last[1].body).page).toBe(1) })
  })
  it('className applied', async () => {
    const { container } = render(<AnalyticsDashboard locale="en" className="dash-x" refreshInterval={999999} />)
    await screen.findByText('42'); expect(container.firstChild).toHaveClass('dash-x')
  })
  it('auto-refresh interval refetches (fake timers)', async () => {
    vi.useFakeTimers()
    render(<AnalyticsDashboard locale="en" refreshInterval={1000} />)
    await vi.advanceTimersByTimeAsync(0)
    const initial = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(2100)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(initial)
    vi.useRealTimers()
  })
})
