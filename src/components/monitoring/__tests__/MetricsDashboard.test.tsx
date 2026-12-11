/**
 * MetricsDashboard — 覆盖率测试（T744）
 * 外部边界仅桩 fetch（/api/metrics/performance 与 /api/health 两端点）与 30s 定时器；
 * 派生逻辑（成功率、千分位、uptime 格式化、健康/内存阈值色、告警条件）全部真实执行。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
// lucide-react 本地真桩：两树 tests/setup.ts 的全局 mock 图标清单不一致
// （7zi 树缺 Activity/Database 等导出，缺失图标为 undefined 会让渲染抛错），
// 故在本域内自给口径与 setup 一致的 span 桩，不依赖域外 setup 清单。
vi.mock('lucide-react', () => {
  const icon = (name: string) =>
    vi.fn(({ className }: { className?: string }) =>
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('react').createElement('span', { 'data-lucide': name, className }),
    )
  return {
    Activity: icon('Activity'), AlertCircle: icon('AlertCircle'), AlertTriangle: icon('AlertTriangle'),
    CheckCircle: icon('CheckCircle'), Clock: icon('Clock'), Database: icon('Database'),
    Minus: icon('Minus'), Server: icon('Server'), TrendingDown: icon('TrendingDown'),
    TrendingUp: icon('TrendingUp'), XCircle: icon('XCircle'), Zap: icon('Zap'),
  }
})

import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { MetricsDashboard } from '../MetricsDashboard'

const healthOk = { status: 'ok', healthScore: 95, timestamp: '2026-12-10T00:00:00.000Z' }

function metricsBody(over: any = {}) {
  return {
    success: true,
    timestamp: '2026-12-10T01:02:03.000Z',
    data: {
      system: {
        uptime: 90061, // 1d 1h 1m
        memory: { used: '512MB', total: '1GB', percent: '50', ...(over.memory ?? {}) },
        nodeVersion: 'v22.22.1',
        ...(over.system ?? {}),
      },
      apiPerformance: {
        summary: {
          totalRequests: 1234567, successfulRequests: 1230000, failedRequests: 4567,
          averageDuration: 123.456, slowRequests: 0, maxDuration: 999.6,
          ...(over.summary ?? {}),
        },
      },
    },
  }
}

function mockFetch(opts: { status?: number; body?: any; health?: any; healthStatus?: number; reject?: Error } = {}) {
  const fn = vi.fn(async (url: string) => {
    if (String(url).includes('/api/health')) {
      return { ok: (opts.healthStatus ?? 200) < 400, status: opts.healthStatus ?? 200, json: async () => opts.health ?? healthOk }
    }
    if (opts.reject) throw opts.reject
    const status = opts.status ?? 200
    return { ok: status < 400, status, json: async () => opts.body ?? metricsBody() }
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function renderLoaded(opts: Parameters<typeof mockFetch>[0] = {}) {
  const fetchMock = mockFetch(opts)
  const utils = render(<MetricsDashboard />)
  await screen.findByText('System Monitoring')
  return { ...utils, fetchMock }
}

describe('MetricsDashboard 加载/错误/空态', () => {
  it('首屏 Loading metrics... 后渲染标题', async () => {
    mockFetch()
    render(<MetricsDashboard />)
    expect(screen.getByText('Loading metrics...')).toBeInTheDocument()
    expect(await screen.findByText('System Monitoring')).toBeInTheDocument()
    expect(screen.queryByText('Loading metrics...')).not.toBeInTheDocument()
  })

  it('依次请求 performance?category=all 与 /api/health', async () => {
    const { fetchMock } = await renderLoaded()
    const urls = fetchMock.mock.calls.map(c => String(c[0]))
    expect(urls[0]).toBe('/api/metrics/performance?category=all')
    expect(urls[1]).toBe('/api/health')
  })

  it('HTTP 500 → 错误卡显示 Failed to fetch metrics: 500', async () => {
    mockFetch({ status: 500 })
    render(<MetricsDashboard />)
    expect(await screen.findByText('Failed to fetch metrics: 500')).toBeInTheDocument()
    expect(document.querySelector('.border-destructive')).not.toBeNull()
  })

  it('success:false → Invalid response format', async () => {
    mockFetch({ body: { success: false, data: null } })
    render(<MetricsDashboard />)
    expect(await screen.findByText('Invalid response format')).toBeInTheDocument()
  })

  it('fetch 抛错 → 错误信息透传到错误卡', async () => {
    mockFetch({ reject: new Error('network down') })
    render(<MetricsDashboard />)
    expect(await screen.findByText('network down')).toBeInTheDocument()
  })

  it('非 Error 抛错 → Unknown error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw 'boom' }))
    render(<MetricsDashboard />)
    expect(await screen.findByText('Unknown error')).toBeInTheDocument()
  })

  it('全部零值：成功率 100%、0ms、uptime < 1m、不显示告警卡', async () => {
    await renderLoaded({
      body: metricsBody({
        system: { uptime: 30, memory: { percent: '0' } },
        summary: { totalRequests: 0, successfulRequests: 0, failedRequests: 0, averageDuration: 0, slowRequests: 0, maxDuration: 0 },
      }),
    })
    expect(screen.getByText('100.0%')).toBeInTheDocument()
    expect(screen.getAllByText('0ms').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('< 1m')).toBeInTheDocument()
    expect(screen.queryByText('Active Alerts')).not.toBeInTheDocument()
  })
})

describe('MetricsDashboard 派生渲染', () => {
  it('四张关键卡：千分位总数、带 1 位小数的成功率、取整平均耗时、慢请求数', async () => {
    await renderLoaded()
    expect(screen.getByText('Total Requests')).toBeInTheDocument()
    expect(screen.getByText('1,234,567')).toBeInTheDocument()
    expect(screen.getByText('Success Rate')).toBeInTheDocument()
    // 1230000/1234567*100 = 99.630... → 99.6%
    expect(screen.getByText('99.6%')).toBeInTheDocument()
    expect(screen.getByText('Avg Response Time')).toBeInTheDocument()
    expect(screen.getByText('123ms')).toBeInTheDocument()
    expect(screen.getByText('Slow Requests')).toBeInTheDocument()
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1)
  })

  it('API Performance 明细：成功/失败千分位、Max 取整、Average 保留 2 位', async () => {
    await renderLoaded()
    expect(screen.getByText('API Performance')).toBeInTheDocument()
    expect(screen.getByText('Successful Requests')).toBeInTheDocument()
    expect(screen.getByText('1,230,000')).toBeInTheDocument()
    expect(screen.getByText('Failed Requests')).toBeInTheDocument()
    expect(screen.getByText('Max Response Time')).toBeInTheDocument()
    expect(screen.getByText('1000ms')).toBeInTheDocument() // 999.6 → toFixed(0)
    expect(screen.getByText('Average Latency')).toBeInTheDocument()
    expect(screen.getByText('123.46ms')).toBeInTheDocument()
  })

  it('System Health：uptime 1d 1h 1m、内存 used/total、Node 版本、健康分', async () => {
    await renderLoaded()
    expect(screen.getByText('System Health')).toBeInTheDocument()
    expect(screen.getByText('Uptime')).toBeInTheDocument()
    expect(screen.getByText('1d 1h 1m')).toBeInTheDocument()
    expect(screen.getByText('Memory Usage')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('512MB / 1GB')).toBeInTheDocument()
    expect(screen.getByText('Node Version')).toBeInTheDocument()
    expect(screen.getByText('v22.22.1')).toBeInTheDocument()
    expect(screen.getByText('Health Score')).toBeInTheDocument()
    expect(screen.getAllByText('95/100').length).toBeGreaterThanOrEqual(1)
  })

  it('页眉健康徽章 OK (95/100) 与 Last updated、页脚文案', async () => {
    await renderLoaded()
    expect(screen.getByText(/OK \(95\/100\)/)).toBeInTheDocument()
    expect(screen.getByText(/Last updated:/)).toBeInTheDocument()
    expect(screen.getByText('Monitoring powered by 7zi Monitoring System')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument()
  })

  it('uptime 仅小时/仅分钟分支', async () => {
    await renderLoaded({ body: metricsBody({ system: { uptime: 3661 } }) })
    expect(screen.getByText('1h 1m')).toBeInTheDocument()
  })

  it('apiPerformance 缺失 → 全部回退 0', async () => {
    const body = metricsBody()
    delete (body.data as any).apiPerformance
    await renderLoaded({ body })
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('100.0%')).toBeInTheDocument()
  })
})

describe('MetricsDashboard 健康与阈值色', () => {
  it('degraded 健康：徽章文案 DEGRADED、健康分变黄（<80）', async () => {
    const { container } = await renderLoaded({ health: { status: 'degraded', healthScore: 70, timestamp: healthOk.timestamp } })
    expect(screen.getByText(/DEGRADED \(70\/100\)/)).toBeInTheDocument()
    // Health Score 行黄色
    const row = screen.getByText('70/100')
    expect(row.className).toContain('text-yellow-500')
    expect(container).toBeTruthy()
  })

  it('error 健康 + 低分：徽章 ERROR、健康分变红（<60）', async () => {
    await renderLoaded({ health: { status: 'error', healthScore: 42, timestamp: healthOk.timestamp } })
    expect(screen.getByText(/ERROR \(42\/100\)/)).toBeInTheDocument()
    expect(screen.getByText('42/100').className).toContain('text-red-500')
  })

  it('内存 >80% 红、>60% 黄、其余绿（内存行数值样式）', async () => {
    const { unmount } = await renderLoaded({ body: metricsBody({ memory: { percent: '85' } }) })
    expect(screen.getByText('85%').className).toContain('text-red-500')
    unmount()
    const r2 = await renderLoaded({ body: metricsBody({ memory: { percent: '70' } }) })
    expect(screen.getByText('70%').className).toContain('text-yellow-500')
    r2.unmount()
    await renderLoaded({ body: metricsBody({ memory: { percent: '30' } }) })
    expect(screen.getByText('30%').className).toContain('text-green-500')
  })

  it('健康分边界：80 绿、60 黄（<60 才红，<80 才黄）', async () => {
    const a = await renderLoaded({ health: { status: 'ok', healthScore: 80, timestamp: healthOk.timestamp } })
    expect(screen.getByText('80/100').className).toContain('text-green-500')
    a.unmount()
    await renderLoaded({ health: { status: 'ok', healthScore: 60, timestamp: healthOk.timestamp } })
    expect(screen.getByText('60/100').className).toContain('text-yellow-500')
  })
})

describe('MetricsDashboard 告警区、刷新与手动刷新', () => {
  it('failed>0 显示告警卡：High Error Rate 文案带失败数', async () => {
    await renderLoaded()
    expect(screen.getByText('Active Alerts')).toBeInTheDocument()
    expect(screen.getByText('High Error Rate')).toBeInTheDocument()
    expect(screen.getByText('4567 failed requests detected')).toBeInTheDocument()
    // slowRequests=0 时不显示慢请求告警
    expect(screen.queryByText('Slow Requests Detected')).not.toBeInTheDocument()
  })

  it('慢请求与高内存告警同时出现（含阈值文案）', async () => {
    await renderLoaded({
      body: metricsBody({ memory: { percent: '92' }, summary: { failedRequests: 3, slowRequests: 12 } }),
    })
    expect(screen.getByText('Slow Requests Detected')).toBeInTheDocument()
    expect(screen.getByText('12 requests exceeded 500ms threshold')).toBeInTheDocument()
    expect(screen.getByText('High Memory Usage')).toBeInTheDocument()
    expect(screen.getByText('Memory usage at 92%')).toBeInTheDocument()
  })

  it('failed=0 时即使内存高也不显示告警卡（告警区总开关）', async () => {
    await renderLoaded({ body: metricsBody({ memory: { percent: '99' }, summary: { failedRequests: 0, slowRequests: 5 } }) })
    expect(screen.queryByText('Active Alerts')).not.toBeInTheDocument()
    expect(screen.queryByText('High Memory Usage')).not.toBeInTheDocument()
  })

  it('Refresh 按钮重新拉取两端点', async () => {
    const { fetchMock } = await renderLoaded()
    const before = fetchMock.mock.calls.length
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })) })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    expect(screen.getByText('System Monitoring')).toBeInTheDocument()
  })

  it('30s 定时刷新：fake timers 下推进触发再次请求，卸载后停', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = mockFetch()
    const { unmount } = render(<MetricsDashboard />)
    // 初次（queueMicrotask）执行
    await act(async () => { await Promise.resolve() })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2))
    const before = fetchMock.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(30000) })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
    unmount()
    const after = fetchMock.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(60000) })
    expect(fetchMock.mock.calls.length).toBe(after)
  })
})
