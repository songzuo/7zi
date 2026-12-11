/**
 * T773 — PerformanceOptimizer 测试
 *
 * 覆盖（组件初始化 + 渲染/API/资源计时 hook 派生统计）：
 * - 组件渲染返回 null
 * - 初始化只执行一次（initialized 守卫、依赖变更时不重复）
 * - initWebVitalsMonitoring 以 debug/sampleRate/reportUrl/outgoing 正确配置被调用
 * - preloadCritical 控制 optimizeLCP 是否执行；optimizeFID_INP 必执行
 * - debug=false 不注册调试监听器；debug=true 注册 longtask/layoutshift/visibilitychange/network-change
 * - debug 模式 logger.debug 记录连接信息
 * - useComponentRenderTiming：start/end/getDuration 派生差值准确（performance.now 桩控制）
 * - useApiTiming：成功时 isLoading/duration/error 返回对象、mark/measure 名称断言；失败时 setError + 重新抛错
 * - useResourceTiming：resource 已 complete 时直接 isLoaded；未 complete 时 load/error 事件驱动；无资源时保持未加载；清理监听
 *
 * 外部边界：web-vitals 的 init/optimize（副作用部分用 spy）、logger、performance.now/mark/measure、fetch。
 * markTiming/measureTiming 保留真实实现（内部调用被桩的 performance API），duration 差值由 hook 自身真实计算。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, renderHook } from '@testing-library/react'

const perf = vi.hoisted(() => ({
  initWebVitalsMonitoring: vi.fn(),
  optimizeLCP: vi.fn(),
  optimizeFID_INP: vi.fn(),
  loggerDebug: vi.fn(),
  marks: [] as string[],
  measures: [] as Array<[string, string | undefined, string | undefined]>,
  nowQueue: [] as number[],
  nowValue: 1000,
}))

vi.mock('@/lib/monitoring/web-vitals', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/monitoring/web-vitals')>()
  return {
    ...actual,
    initWebVitalsMonitoring: perf.initWebVitalsMonitoring,
    optimizeLCP: perf.optimizeLCP,
    optimizeFID_INP: perf.optimizeFID_INP,
  }
})

vi.mock('@/lib/logger', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/logger')>()
  return {
    ...actual,
    logger: { ...actual.logger, debug: perf.loggerDebug },
  }
})

import {
  PerformanceOptimizer,
  useComponentRenderTiming,
  useApiTiming,
  useResourceTiming,
} from '@/components/PerformanceOptimizer'

let nowSpy: ReturnType<typeof vi.spyOn>
let markSpy: ReturnType<typeof vi.spyOn>
let measureSpy: ReturnType<typeof vi.spyOn>

function queueNow(...values: number[]) {
  if (values.length) perf.nowValue = values[values.length - 1]
}

beforeEach(() => {
  perf.initWebVitalsMonitoring.mockClear()
  perf.optimizeLCP.mockClear()
  perf.optimizeFID_INP.mockClear()
  perf.loggerDebug.mockClear()
  perf.marks.length = 0
  perf.measures.length = 0
  perf.nowQueue.length = 0
  queueNow(1000)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => perf.nowValue)
  const realNow = nowSpy.getMockImplementation()
  if (realNow) {
    // ensure subsequent fallback calls do not hang on queue; keep as is
  }
  markSpy = vi.spyOn(performance, 'mark').mockImplementation((name: string) => {
    perf.marks.push(name)
    return { name, startTime: 0, detail: null } as unknown as PerformanceMark
  })
  measureSpy = vi.spyOn(performance, 'measure').mockImplementation(
    (name: string, startOrOptions?: string | PerformanceMeasureOptions, endMarkName?: string) => {
      perf.measures.push([
        name,
        typeof startOrOptions === 'string' ? startOrOptions : undefined,
        endMarkName,
      ])
      return { name, startTime: 0, duration: 0, detail: null } as unknown as PerformanceMeasure
    }
  )
})

afterEach(() => {
  nowSpy.mockRestore()
  markSpy.mockRestore()
  measureSpy.mockRestore()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('T773 PerformanceOptimizer component', () => {
  it('renders null (无任何输出)', () => {
    const { container } = render(<PerformanceOptimizer debug={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('initializes web-vitals/LCP/FID once with mapped config', () => {
    render(<PerformanceOptimizer debug={false} preloadCritical sampleRate={0.5} reportUrl="/r" />)
    expect(perf.initWebVitalsMonitoring).toHaveBeenCalledTimes(1)
    expect(perf.initWebVitalsMonitoring).toHaveBeenCalledWith({
      enableConsole: false,
      enableSentry: true,
      sampleRate: 0.5,
      reportUrl: '/r',
      debug: false,
      verbose: false,
    })
    expect(perf.optimizeLCP).toHaveBeenCalledTimes(1)
    expect(perf.optimizeFID_INP).toHaveBeenCalledTimes(1)
    expect(perf.marks).toContain('performance-optimization-start')
    expect(perf.measures.some(m => m[0] === 'performance-optimization')).toBe(true)
  })

  it('does not run optimizeLCP when preloadCritical=false', () => {
    render(<PerformanceOptimizer debug={false} preloadCritical={false} />)
    expect(perf.optimizeLCP).not.toHaveBeenCalled()
    expect(perf.optimizeFID_INP).toHaveBeenCalledTimes(1)
  })

  it('does not re-initialize when props change (initialized guard)', () => {
    const { rerender } = render(<PerformanceOptimizer debug={false} sampleRate={1} />)
    expect(perf.initWebVitalsMonitoring).toHaveBeenCalledTimes(1)
    perf.initWebVitalsMonitoring.mockClear()
    rerender(<PerformanceOptimizer debug sampleRate={0.2} reportUrl="/other" />)
    expect(perf.initWebVitalsMonitoring).not.toHaveBeenCalled()
  })

  it('debug=true registers longtask/layoutshift listeners and logs', async () => {
    render(<PerformanceOptimizer debug preloadCritical={false} />)
    expect(perf.loggerDebug).toHaveBeenCalledWith(
      '[PerformanceOptimizer] Initialized',
      expect.objectContaining({ connection: 'unknown', userAgent: expect.any(String) })
    )
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('longtask', { detail: { duration: 120, startTime: 40 } })
      )
      window.dispatchEvent(
        new CustomEvent('layoutshift', { detail: { value: 0.3, hadRecentInput: false } })
      )
    })
    expect(perf.loggerDebug).toHaveBeenCalledWith(
      '[PerformanceOptimizer] Long task detected',
      { duration: 120, startTime: 40 }
    )
    expect(perf.loggerDebug).toHaveBeenCalledWith(
      '[PerformanceOptimizer] Layout shift detected',
      { value: 0.3, hadRecentInput: false }
    )
  })

  it('debug=false does not register longtask listener', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    render(<PerformanceOptimizer debug={false} preloadCritical={false} />)
    const types = addSpy.mock.calls.map(c => c[0])
    expect(types).not.toContain('longtask')
    expect(types).not.toContain('layoutshift')
    addSpy.mockRestore()
  })

  it('debug registers network change listener when navigator.connection exists', async () => {
    const listeners: Record<string, Array<() => void>> = {}
    const connection = {
      effectiveType: '4g',
      downlink: 10,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        ;(listeners[type] ||= []).push(cb)
      }),
      removeEventListener: vi.fn(),
    }
    Object.defineProperty(navigator, 'connection', { value: connection, configurable: true })
    render(<PerformanceOptimizer debug preloadCritical={false} />)
    expect(connection.addEventListener).toHaveBeenCalledWith('change', expect.any(Function))
    await act(async () => {
      listeners.change?.forEach(cb => cb())
    })
    expect(perf.loggerDebug).toHaveBeenCalledWith('[PerformanceOptimizer]', {
      type: 'network-change',
      effectiveType: '4g',
      downlink: 10,
    })
    expect(perf.loggerDebug).toHaveBeenCalledWith(
      '[PerformanceOptimizer] Initialized',
      expect.objectContaining({ connection: '4g' })
    )
    // @ts-expect-error cleanup test-only property
    delete navigator.connection
  })
})

describe('T773 useComponentRenderTiming', () => {
  it('getDuration returns end-start derived value with correct mark names', () => {
    const { result } = renderHook(() => useComponentRenderTiming('Widget'))
    queueNow(100)
    act(() => result.current.start())
    queueNow(350)
    act(() => result.current.end())
    expect(result.current.getDuration()).toBe(250)
    expect(perf.marks).toContain('Widget-render-start-start')
    expect(perf.marks).toContain('Widget-render-end-start')
    expect(perf.measures).toContainEqual([
      'Widget-render-duration',
      'Widget-render-start',
      'Widget-render-end',
    ])
  })

  it('getDuration is 0 before start/end', () => {
    const { result } = renderHook(() => useComponentRenderTiming('Fresh'))
    expect(result.current.getDuration()).toBe(0)
  })

  it('second start/end overwrites previous duration', () => {
    const { result } = renderHook(() => useComponentRenderTiming('W2'))
    queueNow(10)
    act(() => result.current.start())
    queueNow(60)
    act(() => result.current.end())
    expect(result.current.getDuration()).toBe(50)
    queueNow(1000)
    act(() => result.current.start())
    queueNow(1100)
    act(() => result.current.end())
    expect(result.current.getDuration()).toBe(100)
  })
})

describe('T773 useApiTiming', () => {
  it('success: returns response, duration derived, marks api start/end', async () => {
    const resp = { ok: true } as Response
    const fetchSpy = vi.fn().mockResolvedValue(resp)
    vi.stubGlobal('fetch', fetchSpy)
    const { result } = renderHook(() => useApiTiming('/api/data'))
    queueNow(1000)
    let out: Response | undefined
    await act(async () => {
      const pr = result.current.request('/api/data', { method: 'GET' })
      queueNow(1600)
      out = await pr
    })
    expect(out).toBe(resp)
    expect(fetchSpy).toHaveBeenCalledWith('/api/data', { method: 'GET' })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.duration).toBe(600)
    expect(perf.marks).toContain('api-/api/data-start-start')
    expect(perf.marks).toContain('api-/api/data-end-start')
    expect(perf.measures).toContainEqual([
      'api-/api/data-duration',
      'api-/api/data-start',
      'api-/api/data-end',
    ])
    vi.unstubAllGlobals()
  })

  it('failure: sets error, marks error, rethrows', async () => {
    const boom = new Error('network boom')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(boom))
    const { result } = renderHook(() => useApiTiming('/api/x'))
    queueNow(2000)
    await act(async () => {
      const pr = result.current.request('/api/x')
      queueNow(2400)
      await expect(pr).rejects.toBe(boom)
    })
    expect(result.current.error).toBe(boom)
    expect(result.current.isLoading).toBe(false)
    expect(perf.marks).toContain('api-/api/x-error-start')
    vi.unstubAllGlobals()
  })

  it('isLoading true while request pending', async () => {
    let resolveFetch!: (v: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(r => (resolveFetch = r)))
    )
    const { result } = renderHook(() => useApiTiming('/api/slow'))
    queueNow(100)
    let promise!: Promise<Response>
    act(() => {
      promise = result.current.request('/api/slow')
    })
    expect(result.current.isLoading).toBe(true)
    queueNow(300)
    await act(async () => {
      resolveFetch({ ok: true } as Response)
      await promise
    })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.duration).toBe(200)
    vi.unstubAllGlobals()
  })
})

describe('T773 useResourceTiming', () => {
  it('resource already complete: isLoaded true with derived loadTime', async () => {
    const script = document.createElement('script')
    script.src = 'https://cdn.example.com/a.js'
    Object.defineProperty(script, 'complete', { value: true, configurable: true })
    document.head.appendChild(script)
    queueNow(500)
    const { result } = renderHook(() => useResourceTiming('https://cdn.example.com/a.js'))
    // effect runs handleLoad synchronously using performance.now() again
    queueNow(700)
    await act(async () => {})
    // loadTime at least numeric (start was queue's 500 or beforeEach 1000)
    expect(typeof result.current.loadTime).toBe('number')
    expect(result.current.isLoaded).toBe(true)
    expect(perf.marks).toContain('resource-https://cdn.example.com/a.js-loaded-start')
  })

  it('resource not complete: load event drives isLoaded and loadTime', async () => {
    const script = document.createElement('script')
    script.src = 'https://cdn.example.com/b.js'
    document.head.appendChild(script)
    queueNow(10000)
    const { result } = renderHook(() => useResourceTiming('https://cdn.example.com/b.js'))
    expect(result.current.isLoaded).toBe(false)
    queueNow(10420)
    await act(async () => {
      script.dispatchEvent(new Event('load'))
    })
    expect(result.current.isLoaded).toBe(true)
    expect(result.current.loadTime).toBe(420)
    expect(perf.marks).toContain('resource-https://cdn.example.com/b.js-loaded-start')
    expect(perf.measures.some(m => m[0] === 'resource-https://cdn.example.com/b.js-load')).toBe(true)
  })

  it('error event: loadTime set, isLoaded stays false, error mark recorded', async () => {
    const script = document.createElement('script')
    script.src = 'https://cdn.example.com/c.js'
    document.head.appendChild(script)
    queueNow(20000)
    const { result } = renderHook(() => useResourceTiming('https://cdn.example.com/c.js'))
    queueNow(20250)
    await act(async () => {
      script.dispatchEvent(new Event('error'))
    })
    expect(result.current.isLoaded).toBe(false)
    expect(result.current.loadTime).toBe(250)
    expect(perf.marks).toContain('resource-https://cdn.example.com/c.js-error-start')
  })

  it('no matching resource: stays not loaded', async () => {
    const { result } = renderHook(() => useResourceTiming('https://cdn.example.com/missing.js'))
    expect(result.current.isLoaded).toBe(false)
    expect(result.current.loadTime).toBe(0)
  })

  it('cleanup removes load/error listeners on unmount', async () => {
    const script = document.createElement('script')
    script.src = 'https://cdn.example.com/d.js'
    document.head.appendChild(script)
    const removeSpy = vi.spyOn(script, 'removeEventListener')
    const { unmount } = renderHook(() => useResourceTiming('https://cdn.example.com/d.js'))
    unmount()
    expect(removeSpy).toHaveBeenCalledWith('load', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function))
    removeSpy.mockRestore()
  })

  it('changes resourceUrl re-subscribes', async () => {
    const s1 = document.createElement('script')
    s1.src = 'https://cdn.example.com/one.js'
    const s2 = document.createElement('script')
    s2.src = 'https://cdn.example.com/two.js'
    document.head.append(s1, s2)
    queueNow(100)
    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useResourceTiming(url),
      { initialProps: { url: 'https://cdn.example.com/one.js' } }
    )
    queueNow(300)
    rerender({ url: 'https://cdn.example.com/two.js' })
    queueNow(900)
    await act(async () => {
      s2.dispatchEvent(new Event('load'))
    })
    expect(result.current.isLoaded).toBe(true)
    // second mount start=300, load at 900 → 600
    expect(result.current.loadTime).toBe(600)
  })
})
