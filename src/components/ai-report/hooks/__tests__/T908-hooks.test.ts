import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  useQueryState,
  useReportConfig,
  useDataFetch,
  useChartConfig,
  useDebounce,
  useLocalStorage,
} from '..'
import type { ParsedQuery, QueryResult, ReportConfig, ChartConfig } from '../../types'

function makeQuery(partial: Partial<ParsedQuery> = {}): ParsedQuery {
  return {
    intent: 'aggregation',
    metrics: ['value'],
    dimensions: ['category'],
    filters: [],
    aggregations: [],
    confidence: 0.9,
    ...partial,
  }
}

function makeResult(data: Record<string, unknown>[]): QueryResult {
  return { data, fields: [], totalCount: data.length, executionTime: 12, cached: false }
}

function makeConfig(id: string): ReportConfig {
  const now = new Date('2026-01-01T00:00:00.000Z')
  return {
    id,
    name: `report-${id}`,
    query: 'sales',
    parsedQuery: makeQuery(),
    sql: { sql: 'SELECT 1', params: {}, explanation: '' },
    chartConfig: { type: 'bar', title: 't', series: [], responsive: true },
    result: makeResult([]),
    createdAt: now,
    updatedAt: now,
    createdBy: 'tester',
    isPublic: false,
    tags: [],
  }
}

describe('useQueryState', () => {
  it('starts idle with no error and no flags', () => {
    const { result } = renderHook(() => useQueryState())
    expect(result.current.status).toBe('idle')
    expect(result.current.error).toBeNull()
    expect(result.current.isProcessing).toBe(false)
    expect(result.current.isSuccess).toBe(false)
    expect(result.current.isError).toBe(false)
  })

  it.each(['parsing', 'generating', 'rendering'] as const)(
    'status %s sets isProcessing',
    (status) => {
      const { result } = renderHook(() => useQueryState())
      act(() => result.current.setStatus(status))
      expect(result.current.status).toBe(status)
      expect(result.current.isProcessing).toBe(true)
      expect(result.current.isSuccess).toBe(false)
    },
  )

  it('success sets isSuccess only', () => {
    const { result } = renderHook(() => useQueryState())
    act(() => result.current.setStatus('success'))
    expect(result.current.isSuccess).toBe(true)
    expect(result.current.isProcessing).toBe(false)
  })

  it('setError with string wraps into Error and sets error status', () => {
    const { result } = renderHook(() => useQueryState())
    act(() => result.current.setError('boom'))
    expect(result.current.status).toBe('error')
    expect(result.current.isError).toBe(true)
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.error?.message).toBe('boom')
  })

  it('setError with Error preserves instance', () => {
    const { result } = renderHook(() => useQueryState())
    const err = new TypeError('bad type')
    act(() => result.current.setError(err))
    expect(result.current.error).toBe(err)
  })

  it('setStatus idle clears prior error (quirk lock)', () => {
    const { result } = renderHook(() => useQueryState())
    act(() => result.current.setError('x'))
    expect(result.current.error).not.toBeNull()
    act(() => result.current.setStatus('idle'))
    expect(result.current.error).toBeNull()
    expect(result.current.status).toBe('idle')
  })

  it('setStatus non-idle does not clear error', () => {
    const { result } = renderHook(() => useQueryState())
    act(() => result.current.setError('keep'))
    act(() => result.current.setStatus('parsing'))
    expect(result.current.error?.message).toBe('keep')
    expect(result.current.isError).toBe(false)
  })
})

describe('useDebounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('returns initial value immediately', () => {
    const { result } = renderHook(() => useDebounce('a', 200))
    expect(result.current).toBe('a')
  })

  it('updates only after delay elapses', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 200), {
      initialProps: { v: 'a' },
    })
    rerender({ v: 'b' })
    expect(result.current).toBe('a')
    act(() => { vi.advanceTimersByTime(199) })
    expect(result.current).toBe('a')
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current).toBe('b')
  })

  it('rapid changes coalesce to latest value', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 100), {
      initialProps: { v: 1 },
    })
    rerender({ v: 2 })
    act(() => { vi.advanceTimersByTime(50) })
    rerender({ v: 3 })
    act(() => { vi.advanceTimersByTime(100) })
    expect(result.current).toBe(3)
  })

  it('unmount clears pending timer without error', () => {
    const { rerender, unmount } = renderHook(({ v }) => useDebounce(v, 100), {
      initialProps: { v: 'x' },
    })
    rerender({ v: 'y' })
    unmount()
    act(() => { vi.advanceTimersByTime(500) })
    expect(true).toBe(true)
  })
})

describe('useLocalStorage', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('uses initial value when key absent', () => {
    const { result } = renderHook(() => useLocalStorage('k1', 42))
    expect(result.current[0]).toBe(42)
  })

  it('reads existing stored JSON', () => {
    window.localStorage.setItem('k2', JSON.stringify({ a: 1 }))
    const { result } = renderHook(() => useLocalStorage('k2', { a: 0 }))
    expect(result.current[0]).toEqual({ a: 1 })
  })

  it('falls back to initial on corrupt JSON and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    window.localStorage.setItem('k3', '{bad')
    const { result } = renderHook(() => useLocalStorage('k3', 'init'))
    expect(result.current[0]).toBe('init')
    expect(warn).toHaveBeenCalled()
  })

  it('setValue with plain value persists JSON', () => {
    const { result } = renderHook(() => useLocalStorage('k4', ''))
    act(() => { result.current[1]('hello') })
    expect(result.current[0]).toBe('hello')
    expect(window.localStorage.getItem('k4')).toBe(JSON.stringify('hello'))
  })

  it('setValue with updater function uses current value', () => {
    const { result } = renderHook(() => useLocalStorage('k5', 10))
    act(() => { result.current[1]((v) => v + 5) })
    expect(result.current[0]).toBe(15)
    expect(window.localStorage.getItem('k5')).toBe('15')
  })

  it('different keys are independent', () => {
    const a = renderHook(() => useLocalStorage('ka', 1))
    const b = renderHook(() => useLocalStorage('kb', 2))
    act(() => { a.result.current[1](99) })
    expect(a.result.current[0]).toBe(99)
    expect(b.result.current[0]).toBe(2)
  })
})

describe('useReportConfig', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('starts empty', async () => {
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    expect(result.current.config).toBeNull()
    expect(result.current.history).toEqual([])
  })

  it('saveConfig sets config and prepends to history and storage', async () => {
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    const cfg = makeConfig('1')
    act(() => result.current.saveConfig(cfg))
    expect(result.current.config?.id).toBe('1')
    expect(result.current.history.map((c) => c.id)).toEqual(['1'])
    const stored = JSON.parse(window.localStorage.getItem('report-history') || '[]') as ReportConfig[]
    expect(stored.map((c) => c.id)).toEqual(['1'])
  })

  it('history is capped at 10 entries, newest first', async () => {
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    act(() => {
      for (let i = 1; i <= 12; i += 1) result.current.saveConfig(makeConfig(String(i)))
    })
    expect(result.current.history).toHaveLength(10)
    expect(result.current.history[0]?.id).toBe('12')
    expect(result.current.history[9]?.id).toBe('3')
  })

  it('loadHistory reads storage written externally', async () => {
    window.localStorage.setItem('report-history', JSON.stringify([makeConfig('ext')]))
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    expect(result.current.history.map((c) => c.id)).toEqual(['ext'])
  })

  it('loadHistory with corrupt storage keeps state and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    window.localStorage.setItem('report-history', 'not-json')
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    expect(result.current.history).toEqual([])
    expect(warn).toHaveBeenCalled()
  })

  it('clearHistory empties state and removes storage key', async () => {
    const { result } = renderHook(() => useReportConfig())
    await act(async () => { await Promise.resolve() })
    act(() => result.current.saveConfig(makeConfig('9')))
    act(() => result.current.clearHistory())
    expect(result.current.history).toEqual([])
    expect(window.localStorage.getItem('report-history')).toBeNull()
  })
})

describe('useDataFetch', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts idle: no data, not loading, no error', () => {
    const { result } = renderHook(() => useDataFetch())
    expect(result.current.data).toBeNull()
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('fetchData resolves mock rows honoring dimensions/metrics names', async () => {
    const { result } = renderHook(() => useDataFetch())
    let returned: QueryResult | undefined
    let promise!: Promise<void>
    act(() => { promise = (async () => {
      returned = await result.current.fetchData(makeQuery({ dimensions: ['month'], metrics: ['sales'] }), 'src')
    })() })
    expect(result.current.loading).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    await promise
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(returned?.totalCount).toBe(6)
    expect(returned?.data).toHaveLength(6)
    expect(returned?.fields).toEqual([
      { name: 'month', type: 'string' },
      { name: 'sales', type: 'number' },
    ])
    expect(returned?.cached).toBe(false)
    const first = returned?.data[0] as Record<string, unknown>
    expect(typeof first['month']).toBe('string')
    expect(typeof first['sales']).toBe('number')
    expect(result.current.data).toBe(returned)
  })

  it('empty dimensions/metrics fall back to category/value', async () => {
    const { result } = renderHook(() => useDataFetch())
    let promise!: Promise<QueryResult>
    act(() => { promise = result.current.fetchData(makeQuery({ dimensions: [], metrics: [] }), 'src') })
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    const data = await promise
    expect(data.fields.map((f) => f.name)).toEqual(['category', 'value'])
  })

  it('malformed query (null) rejects, sets error, clears loading', async () => {
    const { result } = renderHook(() => useDataFetch())
    const bad = null as unknown as ParsedQuery
    let promise!: Promise<QueryResult>
    act(() => { promise = result.current.fetchData(bad, 'src') })
    const rejection = expect(promise).rejects.toBeInstanceOf(Error)
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    await rejection
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBeNull()
  })
})

describe('useChartConfig', () => {
  function gen(result: ReturnType<typeof renderHook<typeof useChartConfig>>['result'], data: QueryResult, q: ParsedQuery, title: string) {
    let cfg: ChartConfig | undefined
    act(() => { cfg = result.current.generateConfig(data, q, title) })
    if (!cfg) throw new Error('generateConfig returned nothing')
    return cfg
  }

  it('starts with null config', () => {
    const { result } = renderHook(() => useChartConfig())
    expect(result.current.config).toBeNull()
  })

  it('trend intent maps to line chart and line series', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([{ category: 'a', value: 1 }]), makeQuery({ intent: 'trend' }), 'Trend')
    expect(cfg.type).toBe('line')
    expect(cfg.series[0]?.type).toBe('line')
    expect(result.current.config).toBe(cfg)
    expect(cfg.title).toBe('Trend')
    expect(cfg.responsive).toBe(true)
    expect(cfg.height).toBe(400)
  })

  it('comparison intent maps to bar', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([{ category: 'a', value: 1 }]), makeQuery({ intent: 'comparison' }), 'Cmp')
    expect(cfg.type).toBe('bar')
    expect(cfg.series[0]?.type).toBe('bar')
  })

  it('distribution with >5 rows maps to pie but series stays bar (quirk lock)', () => {
    const { result } = renderHook(() => useChartConfig())
    const rows = Array.from({ length: 6 }, (_, i) => ({ category: `c${i}`, value: i }))
    const cfg = gen(result, makeResult(rows), makeQuery({ intent: 'distribution' }), 'D')
    expect(cfg.type).toBe('pie')
    expect(cfg.series[0]?.type).toBe('bar')
  })

  it('distribution with <=5 rows maps to bar', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([{ category: 'a', value: 1 }]), makeQuery({ intent: 'distribution' }), 'D')
    expect(cfg.type).toBe('bar')
  })

  it('empty data returns base config with no axes and empty series', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([]), makeQuery(), 'Empty')
    expect(cfg.series).toEqual([])
    expect(cfg.xAxis).toBeUndefined()
    expect(cfg.yAxis).toBeUndefined()
    expect(cfg.colors).toHaveLength(7)
    expect(cfg.legend).toEqual({ show: true, position: 'bottom' })
  })

  it('date-named dimension field yields time xAxis', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([{ date: '2026-01', value: 3 }]), makeQuery(), 'T')
    expect(cfg.xAxis).toEqual({ field: 'date', type: 'time' })
    expect(cfg.yAxis).toEqual({ field: 'value', type: 'value' })
  })

  it('non-date dimension yields category xAxis and smooth series named by metric', () => {
    const { result } = renderHook(() => useChartConfig())
    const cfg = gen(result, makeResult([{ region: 'east', amount: 3 }]), makeQuery(), 'T')
    expect(cfg.xAxis?.type).toBe('category')
    expect(cfg.series[0]).toMatchObject({ name: 'amount', field: 'amount', smooth: true })
  })
})
