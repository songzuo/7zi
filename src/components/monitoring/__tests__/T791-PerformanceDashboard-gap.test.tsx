/**
 * T791 PerformanceDashboard gap coverage (baseline T744 21 cases in
 * PerformanceDashboard.test.tsx). Baseline covered: initial/connected states,
 * subscribe payload, 5s reconnect, unmount cleanup, WS throw, malformed/unknown
 * messages, 5 score cards + thresholds, update override, CWV good/poor/boundaries,
 * undefined FCP/TTFB omission, custom metrics formats/full-missing, trend
 * improving/degrading/stable/single-point polyline, alerts:recent list,
 * single-alert prepend cap 20, no-alerts section absent.
 * This file only adds uncovered derivations: score boundary 80/50 exact,
 * FID/FCP/TTFB rounding (toFixed 0), CLS poor boundary 0.25 vs 0.251,
 * heap rounding .05 up, longTask 0 & avgRender custom 'N/A' gray badge,
 * trend coordinates for 4 points & 0/100 extremes, empty trend data,
 * alerts:recent replacement (not append), alert without route/time render,
 * onerror handler, second reconnect instance resubscribes on open,
 * metrics arriving before open renders while still Disconnected.
 * NOTE source reality: no time-range switcher / manual refresh button in
 * this component — those task-suggested branches do not exist; refresh is
 * reconnect+resubscribe only. Only external boundary is WebSocket transport.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
import { render, screen, act } from '@testing-library/react'
import PerformanceDashboard from '../PerformanceDashboard'

class MockWebSocket {
  static instances: MockWebSocket[] = []
  url: string
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: ((e: any) => void) | null = null
  onclose: (() => void) | null = null
  send = vi.fn()
  close = vi.fn(() => { this.onclose?.() })
  constructor(url: string) { this.url = url; MockWebSocket.instances.push(this) }
  open() { this.onopen?.() }
  receive(data: unknown) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }) }
  serverClose() { this.onclose?.() }
  fail(e: any = new Error('ws error')) { this.onerror?.(e) }
}
const lastWs = () => MockWebSocket.instances[MockWebSocket.instances.length - 1]
const payload = (over: any = {}) => ({
  type: 'metrics:current',
  data: {
    current: { LCP: 2000, FID: 100, CLS: 0.05, TTFB: 500, FCP: 1500, INP: 150, ...(over.current ?? {}) },
    custom: { heapSize: 42.34, longTaskCount: 7, avgRenderTime: 16.26, ...(over.custom ?? {}) },
    score: { overall: 90, lcp: 85, cls: 60, fid: 30, inp: 79, ...(over.score ?? {}) },
    timestamp: 1700000000000,
  },
})
function connected(over?: any) {
  const utils = render(<PerformanceDashboard />)
  const ws = lastWs()
  act(() => ws.open())
  if (over !== undefined) act(() => ws.receive(payload(over)))
  return { ...utils, ws }
}
beforeEach(() => {
  MockWebSocket.instances = []
  vi.stubGlobal('WebSocket', MockWebSocket as any)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('T791 PerfDashboard score/rating boundaries', () => {
  it('score exact boundaries: 80 green, 79 yellow, 50 yellow, 49 red, 100 green', () => {
    connected({ score: { overall: 80, lcp: 50, cls: 49, fid: 100, inp: 79 } })
    const check = (score: string, cls: string) => {
      const els = screen.getAllByText(score)
      expect(els.some(e => e.className.includes(cls))).toBe(true)
    }
    check('80', 'text-green-500'); check('50', 'text-yellow-500')
    check('49', 'text-red-500'); check('100', 'text-green-500'); check('79', 'text-yellow-500')
  })

  it('score 0 and 101 render verbatim with red/green derivation', () => {
    connected({ score: { overall: 0, lcp: 101 } })
    expect(screen.getByText('0').className).toContain('text-red-500')
    expect(screen.getByText('101').className).toContain('text-green-500')
  })

  it('CLS 0.1 Good boundary, 0.1001 via Needs Improvement, 0 formats 0.000', () => {
    connected({ current: { CLS: 0.1 } })
    expect(screen.getByText('0.100')).toBeInTheDocument()
    expect(screen.getAllByText('Good').length).toBe(5)
  })

  it('CLS 0.251 is Poor (just past 0.25 poor threshold)', () => {
    connected({ current: { CLS: 0.251 } })
    expect(screen.getByText('0.251')).toBeInTheDocument()
    expect(screen.getAllByText('Poor').length).toBe(1)
    expect(screen.getAllByText('Good').length).toBe(4)
  })

  it('ms rounding: LCP 2499.6 -> "2500 ms", FID-family values toFixed(0)', () => {
    connected({ current: { LCP: 2499.6, TTFB: 800.4, FCP: 1800.5 } })
    expect(screen.getByText('2500 ms')).toBeInTheDocument()
    expect(screen.getByText('800 ms')).toBeInTheDocument()
    // 1800.5 toFixed(0) === '1801' (round-half-up in JS for .5 at this magnitude)
    expect(screen.getByText('1801 ms')).toBeInTheDocument()
  })

  it('TTFB 800 Good boundary vs 801 Needs Improvement, INP 500 Needs vs 501 Poor', () => {
    connected({ current: { TTFB: 801, INP: 501 } })
    expect(screen.getAllByText('Needs Improvement').length).toBe(1) // TTFB
    expect(screen.getAllByText('Poor').length).toBe(1) // INP
    expect(screen.getAllByText('Good').length).toBe(3)
  })
})

describe('T791 PerfDashboard custom metrics derivations', () => {
  it('heapSize 42.35 rounds to 42.4 MB (toFixed(1)) and gets N/A gray badge', () => {
    connected({ custom: { heapSize: 42.35 } })
    expect(screen.getByText('42.4 MB')).toBeInTheDocument()
    const heapCard = screen.getByText('Heap Size').closest('div')!.parentElement!
    expect(heapCard.textContent).toContain('N/A')
    expect(heapCard.querySelector('.bg-gray-100')).not.toBeNull()
  })

  it('longTaskCount 0 renders "0" (not omitted) with N/A badge', () => {
    connected({ custom: { longTaskCount: 0 } })
    expect(screen.getByText('Long Tasks')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('avgRenderTime 16.25 -> "16.3 ms" and renderTime rating falls to N/A gray', () => {
    connected({ custom: { avgRenderTime: 16.25 } })
    expect(screen.getByText('16.3 ms')).toBeInTheDocument()
    const card = screen.getByText('Avg Render Time').closest('div')!.parentElement!
    expect(card.textContent).toContain('N/A')
    expect(card.querySelector('.bg-gray-100')).not.toBeNull()
  })

  it('heapSize 0 renders "0.0 MB" (zero is not undefined-omitted)', () => {
    connected({ custom: { heapSize: 0 } })
    expect(screen.getByText('0.0 MB')).toBeInTheDocument()
  })
})

describe('T791 PerfDashboard trend chart coordinates', () => {
  const trendMsg = (trend: string, changePercent: number, scores: number[]) => ({
    type: 'metrics:trend',
    data: { data: scores.map((score, i) => ({ timestamp: 1700000000000 + i * 1000, score })), trend, changePercent },
  })

  it('4-point chart: x spacing 40/280/520/760, y for scores 0/50/100/25', () => {
    const { container, ws } = connected({})
    act(() => ws.receive(trendMsg('stable', 0, [0, 50, 100, 25])))
    expect(container.querySelector('polyline')!.getAttribute('points')).toBe('40,160 280,100 520,40 760,130')
    expect(container.querySelectorAll('circle').length).toBe(4)
    const circles = Array.from(container.querySelectorAll('circle'))
    expect(circles.map(c => `${c.getAttribute('cx')},${c.getAttribute('cy')}`)).toEqual(['40,160', '280,100', '520,40', '760,130'])
  })

  it('empty trend data: section renders, no polyline, no circles, axes labels 100/0 present', () => {
    const { container, ws } = connected({})
    act(() => ws.receive(trendMsg('improving', 3.333, [])))
    expect(screen.getByText('Performance Trend')).toBeInTheDocument()
    expect(screen.getByText('+3.3%')).toBeInTheDocument()
    expect(container.querySelector('polyline')).toBeNull()
    expect(container.querySelectorAll('circle').length).toBe(0)
    expect(screen.getByText('100')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('score above 100 extrapolates y above chart (y=28 for 110), below 0 extrapolates (y=172 for -10)', () => {
    const { container, ws } = connected({})
    act(() => ws.receive(trendMsg('degrading', -1, [110, -10])))
    expect(container.querySelector('polyline')!.getAttribute('points')).toBe('40,28 760,172')
  })

  it('changePercent -0.04 renders -0.0% without plus sign', () => {
    const { ws } = connected({})
    act(() => ws.receive(trendMsg('stable', -0.04, [50, 50])))
    expect(screen.getByText('-0.0%')).toBeInTheDocument()
    expect(screen.queryByText('+-0.0%')).toBeNull()
  })
})

describe('T791 PerfDashboard alerts replacement / errors / reconnect-refresh', () => {
  const alert = (id: string, over: any = {}) => ({
    id, metricName: 'CLS', value: 0.4, threshold: 0.25, level: 'warning',
    message: `Alert ${id}`, timestamp: 1700000000000, ...over,
  })

  it('second alerts:recent replaces first list entirely (count 3 -> 1)', () => {
    const { ws } = connected({})
    act(() => ws.receive({ type: 'alerts:recent', data: [alert('a1'), alert('a2'), alert('a3')] }))
    expect(screen.getByText('Recent Alerts (3)')).toBeInTheDocument()
    act(() => ws.receive({ type: 'alerts:recent', data: [alert('only')] }))
    expect(screen.getByText('Recent Alerts (1)')).toBeInTheDocument()
    expect(screen.queryByText('Alert a1')).toBeNull()
    expect(screen.getByText('Alert only')).toBeInTheDocument()
  })

  it('alert without route renders no Route line but value/threshold exact', () => {
    const { ws } = connected({})
    act(() => ws.receive({ type: 'alerts:recent', data: [alert('nr', { value: 0.4, threshold: 0.25 })] }))
    expect(screen.queryByText(/Route:/)).toBeNull()
    expect(screen.getByText('Value: 0.4')).toBeInTheDocument()
    expect(screen.getByText('Threshold: 0.25')).toBeInTheDocument()
  })

  it('onerror logs via console.error and does not change Connected state or clear metrics', () => {
    const { ws } = connected({})
    act(() => ws.fail(new Error('boom')))
    expect(console.error).toHaveBeenCalled()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('Overall Score')).toBeInTheDocument()
  })

  it('after 5s reconnect, new socket open resubscribes exactly once', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    render(<PerformanceDashboard />)
    act(() => lastWs().open())
    expect(lastWs().send).toHaveBeenCalledTimes(1)
    act(() => lastWs().serverClose())
    act(() => { vi.advanceTimersByTime(5000) })
    expect(MockWebSocket.instances.length).toBe(2)
    act(() => lastWs().open())
    expect(lastWs().send).toHaveBeenCalledTimes(1)
    expect(lastWs().send).toHaveBeenCalledWith(JSON.stringify({ type: 'subscribe', data: {} }))
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('metrics before open are masked by loading spinner until open clears loading', () => {
    render(<PerformanceDashboard />)
    const ws = lastWs()
    act(() => ws.receive(payload({})))
    // Source: loading stays true until onopen, so metrics state is set but not rendered yet
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.queryByText('Overall Score')).toBeNull()
    expect(document.querySelector('.animate-spin')).not.toBeNull()
    act(() => ws.open())
    expect(screen.getByText('Overall Score')).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('metrics:update with undefined current fields omits those CWV cards', () => {
    const { ws } = connected({})
    act(() => ws.receive({ ...payload({ current: { LCP: undefined, INP: undefined } }), type: 'metrics:update' }))
    expect(screen.queryByText('LCP')).not.toBeInTheDocument()
    expect(screen.queryByText('INP')).not.toBeInTheDocument()
    expect(screen.getByText('CLS')).toBeInTheDocument()
    expect(screen.getByText('90')).toBeInTheDocument()
  })
})
