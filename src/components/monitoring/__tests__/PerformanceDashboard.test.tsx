/**
 * PerformanceDashboard — 覆盖率测试（T744）
 * 外部边界仅桩 WebSocket 传输层（构造/收发/关闭/重连计时器）；
 * 指标派生（评分色、阈值评级、格式化、趋势图标、告警列表裁剪）全部真实执行。
 * SVG TrendChart 是组件内真实绘制，只断言 polyline 坐标/圆点数，不桩。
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

import { render, screen, act, waitFor } from '@testing-library/react'
import PerformanceDashboard from '../PerformanceDashboard'

// ---------------------------------------------------------------------------
// Mock WebSocket
// ---------------------------------------------------------------------------
class MockWebSocket {
  static instances: MockWebSocket[] = []
  static throwOnConstruct = false
  url: string
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: ((e: any) => void) | null = null
  onclose: (() => void) | null = null
  send = vi.fn()
  close = vi.fn(() => { this.onclose?.() })
  constructor(url: string) {
    if (MockWebSocket.throwOnConstruct) throw new Error('ws construct failed')
    this.url = url
    MockWebSocket.instances.push(this)
  }
  open() { this.onopen?.() }
  receive(data: unknown) {
    const raw = typeof data === 'string' ? data : JSON.stringify(data)
    this.onmessage?.({ data: raw })
  }
  serverClose() { this.onclose?.() }
}
const lastWs = () => MockWebSocket.instances[MockWebSocket.instances.length - 1]

const metricsPayload = (over: any = {}) => ({
  type: 'metrics:current',
  data: {
    current: { LCP: 2000, FID: 100, CLS: 0.05, TTFB: 500, FCP: 1500, INP: 150, ...(over.current ?? {}) },
    custom: { heapSize: 42.34, longTaskCount: 7, avgRenderTime: 16.26, ...(over.custom ?? {}) },
    score: { overall: 90, lcp: 85, cls: 60, fid: 30, inp: 79, ...(over.score ?? {}) },
    timestamp: 1700000000000,
  },
})

function renderConnected(payload?: any) {
  const utils = render(<PerformanceDashboard />)
  const ws = lastWs()
  act(() => ws.open())
  if (payload) act(() => ws.receive(payload))
  return { ...utils, ws }
}

beforeEach(() => {
  MockWebSocket.instances = []
  MockWebSocket.throwOnConstruct = false
  vi.stubGlobal('WebSocket', MockWebSocket as any)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PerformanceDashboard 连接与生命周期', () => {
  it('初始加载态：spinner + Disconnected，且用 ws/wss 拼对端点', () => {
    render(<PerformanceDashboard />)
    expect(screen.getByText('Performance Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.queryByText('No metrics available')).not.toBeInTheDocument()
    expect(document.querySelector('.animate-spin')).not.toBeNull()
    expect(lastWs().url).toMatch(/\/api\/monitoring\/ws$/)
    expect(lastWs().url.startsWith('ws://') || lastWs().url.startsWith('wss://')).toBe(true)
  })

  it('onopen 后显示 Connected、发送 subscribe、空态文案', () => {
    render(<PerformanceDashboard />)
    const ws = lastWs()
    act(() => ws.open())
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'subscribe', data: {} }))
    expect(screen.getByText('No metrics available')).toBeInTheDocument()
    expect(document.querySelector('.animate-spin')).toBeNull()
  })

  it('服务端关闭后 5s 重连新建 WebSocket', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    render(<PerformanceDashboard />)
    act(() => lastWs().open())
    expect(screen.getByText('Connected')).toBeInTheDocument()
    act(() => lastWs().serverClose())
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    const before = MockWebSocket.instances.length
    act(() => { vi.advanceTimersByTime(4999) })
    expect(MockWebSocket.instances.length).toBe(before)
    act(() => { vi.advanceTimersByTime(1) })
    expect(MockWebSocket.instances.length).toBe(before + 1)
  })

  it('卸载时关闭 socket 并清掉 pending 重连定时器', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { unmount } = render(<PerformanceDashboard />)
    const ws = lastWs()
    act(() => ws.open())
    unmount()
    expect(ws.close).toHaveBeenCalled()
    const n = MockWebSocket.instances.length
    act(() => { vi.advanceTimersByTime(10000) })
    expect(MockWebSocket.instances.length).toBe(n)
  })

  it('WebSocket 构造抛错：loading 结束并显示 No metrics available', () => {
    MockWebSocket.throwOnConstruct = true
    render(<PerformanceDashboard />)
    expect(screen.getByText('No metrics available')).toBeInTheDocument()
    expect(console.error).toHaveBeenCalled()
  })

  it('畸形 JSON 消息被吞掉且状态不变', () => {
    const { ws } = renderConnected(metricsPayload())
    act(() => ws.receive('{not json'))
    expect(screen.getByText('Overall Score')).toBeInTheDocument()
    expect(console.error).toHaveBeenCalled()
  })

  it('未知消息类型被忽略', () => {
    const { ws } = renderConnected()
    act(() => ws.receive({ type: 'something:else', data: { x: 1 } }))
    expect(screen.getByText('No metrics available')).toBeInTheDocument()
  })
})

describe('PerformanceDashboard 指标卡与评分色', () => {
  it('渲染 5 张评分卡且数值/颜色按阈值派生（≥80 绿 / 50–79 黄 / <50 红）', () => {
    renderConnected(metricsPayload())
    const cases: Array<[string, string, string]> = [
      ['Overall Score', '90', 'text-green-500'],
      ['LCP Score', '85', 'text-green-500'],
      ['CLS Score', '60', 'text-yellow-500'],
      ['INP Score', '79', 'text-yellow-500'],
      ['FID Score', '30', 'text-red-500'],
    ]
    for (const [title, score, cls] of cases) {
      expect(screen.getByText(title)).toBeInTheDocument()
      const el = screen.getByText(score)
      expect(el.className).toContain(cls)
    }
  })

  it('metrics:update 覆盖 metrics:current 的派生结果', () => {
    const { ws } = renderConnected(metricsPayload())
    expect(screen.getByText('90')).toBeInTheDocument()
    act(() => ws.receive({ ...metricsPayload({ score: { overall: 10 } }), type: 'metrics:update' }))
    const el = screen.getByText('10')
    expect(el).toBeInTheDocument()
    expect(el.className).toContain('text-red-500')
    expect(screen.queryByText('90')).not.toBeInTheDocument()
  })

  it('Core Web Vitals：Good 评级 + ms/三位小数格式化', () => {
    renderConnected(metricsPayload())
    expect(screen.getByText('Core Web Vitals')).toBeInTheDocument()
    expect(screen.getByText('2000 ms')).toBeInTheDocument() // LCP
    expect(screen.getByText('0.050')).toBeInTheDocument() // CLS toFixed(3)
    expect(screen.getByText('150 ms')).toBeInTheDocument() // INP
    expect(screen.getAllByText('Good').length).toBe(5)
    expect(screen.getAllByText('Good')[0].className).toContain('bg-green-100')
  })

  it('Needs Improvement（黄）与 Poor（红）阈值分支', () => {
    renderConnected(metricsPayload({ current: { LCP: 3000, CLS: 0.3, INP: 600, FCP: 4000, TTFB: 900 } }))
    expect(screen.getAllByText('Needs Improvement').length).toBe(2) // LCP/TTFB
    expect(screen.getAllByText('Needs Improvement')[0].className).toContain('bg-yellow-100')
    expect(screen.getAllByText('Poor').length).toBe(3) // CLS / INP / FCP
    expect(screen.getAllByText('Poor')[0].className).toContain('bg-red-100')
  })

  it('阈值边界：等于 good 上限仍 Good，等于 poor 上限仍 Needs Improvement', () => {
    renderConnected(metricsPayload({ current: { LCP: 2500, CLS: 0.25, INP: 200, FCP: 3000, TTFB: 1800 } }))
    expect(screen.getAllByText('Good').length).toBe(2) // LCP=2500, INP=200
    expect(screen.getAllByText('Needs Improvement').length).toBe(3)
    expect(screen.queryByText('Poor')).not.toBeInTheDocument()
  })

  it('undefined 指标卡不渲染（MetricCard 返回 null）', () => {
    renderConnected(metricsPayload({ current: { FCP: undefined, TTFB: undefined } }))
    // FCP/TTFB 标题仅出现在被省略的卡片里；评分卡标题是 "… Score"
    expect(screen.queryByText('FCP')).not.toBeInTheDocument()
    expect(screen.queryByText('TTFB')).not.toBeInTheDocument()
    expect(screen.getByText('LCP')).toBeInTheDocument()
  })

  it('Custom Metrics：堆格式化 MB、长任务原样、平均渲染 1 位小数 ms', () => {
    renderConnected(metricsPayload())
    expect(screen.getByText('Custom Metrics')).toBeInTheDocument()
    expect(screen.getByText('Heap Size')).toBeInTheDocument()
    expect(screen.getByText('42.3 MB')).toBeInTheDocument()
    expect(screen.getByText('Long Tasks')).toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
    expect(screen.getByText('Avg Render Time')).toBeInTheDocument()
    expect(screen.getByText('16.3 ms')).toBeInTheDocument()
  })

  it('custom 全缺省时区块标题在但无卡片', () => {
    renderConnected(metricsPayload({ custom: { heapSize: undefined, longTaskCount: undefined, avgRenderTime: undefined } }))
    expect(screen.getByText('Custom Metrics')).toBeInTheDocument()
    expect(screen.queryByText('Heap Size')).not.toBeInTheDocument()
    expect(screen.queryByText('Long Tasks')).not.toBeInTheDocument()
    expect(screen.queryByText('Avg Render Time')).not.toBeInTheDocument()
  })
})

describe('PerformanceDashboard 趋势与告警', () => {
  const trendPayload = (trend: string, changePercent: number, scores: number[]) => ({
    type: 'metrics:trend',
    data: {
      data: scores.map((score, i) => ({ timestamp: 1700000000000 + i * 1000, score })),
      trend, changePercent,
    },
  })

  it('improving 趋势：+12.3%、绿 polyline 与每点一圆', () => {
    const { container, ws } = renderConnected(metricsPayload())
    act(() => ws.receive(trendPayload('improving', 12.34, [50, 75, 100])))
    expect(screen.getByText('Performance Trend')).toBeInTheDocument()
    expect(screen.getByText('+12.3%')).toBeInTheDocument()
    const line = container.querySelector('polyline')
    expect(line).not.toBeNull()
    expect(line!.getAttribute('points')).toBe('40,100 400,70 760,40')
    expect(container.querySelectorAll('circle').length).toBe(3)
    expect(container.querySelector('.text-green-500')).not.toBeNull()
  })

  it('degrading 趋势：负百分比无加号、红图标；stable 为灰 Minus', () => {
    const { container, ws } = renderConnected(metricsPayload())
    act(() => ws.receive(trendPayload('degrading', -5.26, [80, 60])))
    expect(screen.getByText('-5.3%')).toBeInTheDocument()
    expect(container.querySelector('.text-red-500')).not.toBeNull()
    act(() => ws.receive(trendPayload('stable', 0, [60, 60])))
    expect(screen.getByText('0.0%')).toBeInTheDocument()
    expect(container.querySelector('.text-gray-500')).not.toBeNull()
  })

  it('单数据点趋势不画 polyline 只画 1 圆', () => {
    const { container, ws } = renderConnected(metricsPayload())
    act(() => ws.receive(trendPayload('stable', 0, [42])))
    expect(container.querySelector('polyline')).toBeNull()
    expect(container.querySelectorAll('circle').length).toBe(1)
  })

  const alert = (id: string, over: any = {}) => ({
    id, metricName: 'LCP', value: 5000, threshold: 4000, level: 'critical',
    message: `Alert ${id}`, timestamp: 1700000000000, ...over,
  })

  it('alerts:recent 渲染列表：计数、值/阈值、路由、级别边框色', () => {
    const { container, ws } = renderConnected(metricsPayload())
    act(() => ws.receive({
      type: 'alerts:recent',
      data: [
        alert('a1', { route: '/home' }),
        alert('a2', { level: 'warning', message: 'Warn msg' }),
        alert('a3', { level: 'info', message: 'Info msg' }),
      ],
    }))
    expect(screen.getByText('Recent Alerts (3)')).toBeInTheDocument()
    expect(screen.getByText('Alert a1')).toBeInTheDocument()
    expect(screen.getByText('Route: /home')).toBeInTheDocument()
    expect(screen.getByText('Warn msg')).toBeInTheDocument()
    expect(screen.getAllByText(/Value:/).length).toBe(3)
    expect(container.querySelector('.border-l-red-500')).not.toBeNull()
    expect(container.querySelector('.border-l-yellow-500')).not.toBeNull()
    expect(container.querySelector('.border-l-blue-500')).not.toBeNull()
  })

  it('单条 alert 前置插入且总数裁剪到 20', async () => {
    const { ws } = renderConnected(metricsPayload())
    const many = Array.from({ length: 20 }, (_, i) => alert(`id${i}`))
    act(() => ws.receive({ type: 'alerts:recent', data: many }))
    expect(screen.getByText('Recent Alerts (20)')).toBeInTheDocument()
    act(() => ws.receive({ type: 'alert', data: alert('newest', { message: 'Newest!' }) }))
    expect(screen.getByText('Recent Alerts (20)')).toBeInTheDocument()
    expect(screen.getByText('Newest!')).toBeInTheDocument()
    // 末尾最旧的一条被裁掉
    await waitFor(() => expect(screen.queryByText('Alert id19')).not.toBeInTheDocument())
    expect(screen.getByText('Alert id0')).toBeInTheDocument()
  })

  it('无告警时不渲染告警区块', () => {
    renderConnected(metricsPayload())
    expect(screen.queryByText(/Recent Alerts/)).not.toBeInTheDocument()
  })
})
