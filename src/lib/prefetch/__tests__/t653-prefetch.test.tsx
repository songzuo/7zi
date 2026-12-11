// @vitest-environment jsdom
/**
 * T653 — prefetch hooks / provider / barrel + predictive sequence confidence.
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, renderHook, act } from '@testing-library/react'
import { usePrefetch, useBatchPrefetch } from '../hooks/use-prefetch'
import {
  useResourceHint,
  useBatchResourceHints,
  useDnsPrefetch,
  usePreconnect,
  usePrefetchImages,
  usePreloadFonts,
  useAllResourceHints,
  useSmartResourceHints,
} from '../hooks/use-resource-hint'
import { usePredictivePrefetch } from '../hooks/use-predictive-prefetch'
import { PrefetchProvider, usePrefetchContext } from '../prefetch-provider'
import { PredictivePrefetcher, globalPrefetcher } from '../predictive-prefetcher'
import * as prefetchBarrel from '../index'

const BASE = new Date('2026-12-09T15:36:00').getTime()
let prefetchSpy: ReturnType<typeof vi.spyOn>
let fetchSpy: ReturnType<typeof vi.spyOn>

function mockPrefetchSuccess() {
  return prefetchSpy.mockResolvedValue([{ path: '/x', success: true, duration: 1, timestamp: Date.now() }])
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(BASE)
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
  prefetchSpy = vi.spyOn(globalPrefetcher, 'prefetch')
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('T653 usePrefetch', () => {
  it('manual: prefetch success sets isPrefetched, second call no-op', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => usePrefetch('/x'))
    let r: any
    await act(async () => { r = await result.current.prefetch() })
    expect(r.success).toBe(true)
    expect(result.current.isPrefetched).toBe(true)
    await act(async () => { r = await result.current.prefetch() })
    expect(r).toBeUndefined()
    expect(prefetchSpy).toHaveBeenCalledTimes(1)
  })

  it('immediate trigger respects delay; unmount cancels pending', async () => {
    mockPrefetchSuccess()
    const { result, unmount } = renderHook(() => usePrefetch('/x', { trigger: 'immediate', delay: 100 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    expect(prefetchSpy).not.toHaveBeenCalled()
    unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(prefetchSpy).not.toHaveBeenCalled()
    expect(result.current).toBeDefined()
  })

  it('immediate trigger fires after delay', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => usePrefetch('/x', { trigger: 'immediate', delay: 10 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(prefetchSpy).toHaveBeenCalledWith(['/x'])
    expect(result.current.isPrefetched).toBe(true)
  })

  it('on-hover: mouseover schedules, mouseout cancels', async () => {
    mockPrefetchSuccess()
    const a = document.createElement('a'); a.href = '/hover1'; a.setAttribute('href', '/hover1'); document.body.appendChild(a)
    renderHook(() => usePrefetch('/hover1', { trigger: 'on-hover', delay: 50 }))
    a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    a.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(prefetchSpy).not.toHaveBeenCalled()
  })

  it('on-hover: fires after delay', async () => {
    mockPrefetchSuccess()
    const a = document.createElement('a'); a.setAttribute('href', '/hover2'); document.body.appendChild(a)
    const { result } = renderHook(() => usePrefetch('/hover2', { trigger: 'on-hover', delay: 20 }))
    a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(20) })
    expect(result.current.isPrefetched).toBe(true)
  })

  it('on-focus: fires after delay', async () => {
    mockPrefetchSuccess()
    const a = document.createElement('a'); a.setAttribute('href', '/focus1'); document.body.appendChild(a)
    const { result } = renderHook(() => usePrefetch('/focus1', { trigger: 'on-focus', delay: 5 }))
    a.dispatchEvent(new FocusEvent('focus', { bubbles: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(5) })
    expect(result.current.isPrefetched).toBe(true)
  })

  it('error path: prefetcher throws -> success:false + onComplete false', async () => {
    prefetchSpy.mockRejectedValue(new Error('boom'))
    const onComplete = vi.fn()
    const { result } = renderHook(() => usePrefetch('/err', { onComplete }))
    let r: any
    await act(async () => { r = await result.current.prefetch() })
    expect(r.success).toBe(false)
    expect(r.error).toBe('boom')
    expect(onComplete).toHaveBeenCalledWith('/err', false, expect.any(Number))
    expect(result.current.isPrefetched).toBe(false)
  })

  it('prefetchData:false skips fetch; prefetchResources:false skips link', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => usePrefetch('/dashboard', { prefetchData: false, prefetchResources: false }))
    await act(async () => { await result.current.prefetch() })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(document.head.querySelectorAll('link[rel="prefetch"]').length).toBe(0)
  })

  it('prefetchData/resources enabled for /dashboard', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => usePrefetch('/dashboard'))
    await act(async () => { await result.current.prefetch() })
    expect(fetchSpy).toHaveBeenCalled()
    expect(document.head.innerHTML).toContain('/images/dashboard-bg.webp')
  })

  it('useBatchPrefetch: dedupes paths and tracks prefetchedPaths', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => useBatchPrefetch(['/a', '/b', '/a']))
    let r: any
    await act(async () => { r = await result.current.prefetch() })
    expect(r.length).toBe(2) // duplicate '/a' is skipped via prefetchedRef
    expect(result.current.prefetchedPaths.sort()).toEqual(['/a', '/b'])
    expect(result.current.isPrefetching).toBe(false)
    await act(async () => { await result.current.prefetch() })
    expect(prefetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('T653 resource hint hooks', () => {
  it('useResourceHint builds full html, dynamic inserts after delay', async () => {
    const { result } = renderHook(() => useResourceHint({ url: '/a.js', type: 'preload', as: 'script', crossorigin: true, media: '(min-width:1px)', sizes: '1px', typeAttr: 'text/javascript', dynamic: true, insertDelay: 30 }))
    expect(result.current.html).toContain('rel="preload"')
    expect(result.current.html).toContain('as="script"')
    expect(result.current.html).toContain('crossorigin')
    expect(document.head.querySelectorAll('link').length).toBe(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(30) })
    const l = document.head.querySelector('link') as HTMLLinkElement
    expect(l).not.toBeNull()
    expect(l.rel + l.href).toContain('preload')
  })

  it('useResourceHint non-dynamic does not insert', async () => {
    renderHook(() => useResourceHint({ url: '/b.css', type: 'prefetch', dynamic: false }))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    expect(document.head.querySelectorAll('link').length).toBe(0)
  })

  it('useBatchResourceHints html/insertAll/removeAll/insertedCount', async () => {
    const { result } = renderHook(() => useBatchResourceHints([
      { url: '/c1', type: 'prefetch', dynamic: true, insertDelay: 0 },
      { url: '/c2', type: 'preload', as: 'style', dynamic: false },
    ]))
    expect(result.current.html).toContain('/c1')
    await act(async () => { result.current.insertAll(); await vi.advanceTimersByTimeAsync(10) })
    const links = document.head.querySelectorAll('link')
    expect(links.length).toBe(1)
    act(() => result.current.removeAll())
    expect(document.head.querySelectorAll('link').length).toBe(0)
  })

  it('useDnsPrefetch enabled inserts, disabled skips, delay respected', async () => {
    const { unmount } = renderHook(() => useDnsPrefetch(['//a.com', '//b.com'], { delay: 100 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    expect(document.head.querySelectorAll('link[rel="dns-prefetch"]').length).toBe(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    expect(document.head.querySelectorAll('link[rel="dns-prefetch"]').length).toBe(2)
    unmount()
    renderHook(() => useDnsPrefetch(['//x.com'], { enabled: false }))
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(document.head.querySelectorAll('link[rel="dns-prefetch"]').length).toBe(2)
  })

  it('usePreconnect inserts with and without crossorigin', async () => {
    const { unmount } = renderHook(() => usePreconnect(['https://a.com'], { crossorigin: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(document.head.querySelectorAll('link[rel="preconnect"]').length).toBe(1)
    unmount()
    document.head.innerHTML = ''
    renderHook(() => usePreconnect(['https://b.com']))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(document.head.querySelectorAll('link[rel="preconnect"]').length).toBe(1)
  })

  it('usePrefetchImages non-lazy inserts immediately; lazy via IO mock', async () => {
    renderHook(() => usePrefetchImages(['/i1.png', '/i2.png']))
    let links = document.head.querySelectorAll('link[rel="prefetch"]')
    expect(links.length).toBe(2)
    document.head.innerHTML = ''
    const { unmount } = renderHook(() => usePrefetchImages(['/lazy.png'], { lazy: true }))
    // global mock IO fires via setTimeout(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(5) })
    expect(document.head.innerHTML).toContain('/lazy.png')
    unmount()
  })

  it('usePreloadFonts inserts preload links with family/weight attrs', () => {
    renderHook(() => usePreloadFonts([{ url: '/f.woff2', family: 'Inter', weight: '400' }, { url: '/g.woff2', family: '', weight: '' }]))
    const links = document.head.querySelectorAll('link[rel="preload"]')
    expect(links.length).toBe(2)
    expect((links[0] as any).getAttribute('data-font-family')).toBe('Inter')
    expect((links[0] as any).getAttribute('data-font-weight')).toBe('400')
  })

  it('useAllResourceHints groups by rel; empty initially', () => {
    const l = document.createElement('link'); l.rel = 'prefetch'; l.href = '/z'; document.head.appendChild(l)
    const { result } = renderHook(() => useAllResourceHints())
    expect(result.current.prefetch.length).toBe(1)
    expect(result.current.preload.length).toBe(0)
    expect(result.current.dnsPrefetch.length).toBe(0)
  })

  it('useSmartResourceHints per pageType', () => {
    const home = renderHook(() => useSmartResourceHints('home'))
    expect(home.result.current.length).toBe(5)
    expect(home.result.current.some((h: any) => h.url === '/fonts/inter-var.woff2')).toBe(true)
    home.unmount()
    const dash = renderHook(() => useSmartResourceHints('dashboard'))
    expect(dash.result.current.some((h: any) => h.url === '/api/dashboard/stats')).toBe(true)
    dash.unmount()
    const other = renderHook(() => useSmartResourceHints('other'))
    expect(other.result.current.length).toBe(3)
    expect(other.result.current.some((h: any) => h.type === 'dns-prefetch')).toBe(true)
  })
})

describe('T653 usePredictivePrefetch', () => {
  it('recordPageVisit updates currentPath; manualPrefetch delegates; getPredictionsForPath filters', async () => {
    mockPrefetchSuccess()
    vi.spyOn(globalPrefetcher, 'predictNextPages').mockReturnValue([
      { path: '/n1', confidence: 0.9, reason: 'historical', priority: 'high' },
      { path: '/n2', confidence: 0.1, reason: 'historical', priority: 'low' },
    ])
    const { result } = renderHook(() => usePredictivePrefetch({ enabled: false }))
    act(() => result.current.recordPageVisit('/tasks/42'))
    expect(result.current.currentPath).toBe('/tasks/42')
    const preds = result.current.getPredictionsForPath('/x')
    expect(preds.length).toBe(1)
    expect(preds[0].path).toBe('/n1')
    await act(async () => { await result.current.manualPrefetch(['/m']) })
    expect(result.current.isPrefetching).toBe(false)
  })

  it('trackBehavior=false: recordPageVisit is no-op for path store', async () => {
    mockPrefetchSuccess()
    const { result } = renderHook(() => usePredictivePrefetch({ enabled: false, trackBehavior: false }))
    act(() => result.current.recordPageVisit('/nope'))
    expect(result.current.currentPath).toBe('')
  })
})

describe('T653 PrefetchProvider', () => {
  it('usePrefetchContext throws outside provider', () => {
    const Bad = () => { usePrefetchContext(); return null }
    expect(() => render(<Bad />)).toThrow(/PrefetchProvider/)
  })

  it('provider initializes, exposes prefetch/recordVisit/getPredictions', async () => {
    mockPrefetchSuccess()
    vi.spyOn(globalPrefetcher, 'predictNextPages').mockReturnValue([])
    let ctx: any
    function Probe() { ctx = usePrefetchContext(); return null }
    render(<PrefetchProvider enableBehaviorAnalysis={false} autoPrefetchConfig={{ onHover: false, inViewport: false }}><Probe /></PrefetchProvider>)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(ctx.isInitialized).toBe(true)
    await act(async () => { await ctx.prefetch('/p1') })
    expect(prefetchSpy).toHaveBeenCalled()
    act(() => ctx.recordVisit('/v1', 10))
    act(() => ctx.recordNavigation('/v1', '/v2'))
    const predictions = ctx.getPredictions('/v1')
    expect(predictions.some((p: any) => p.path === '/v2')).toBe(true)
    expect(predictions.every((p: any) => p.confidence <= 1)).toBe(true)
    const hints = ctx.getResourceHints([{ url: '/r', type: 'script', priority: 'high' }])
    expect(hints[0]).toContain('/r')
  })

  it('metrics interval calls onPerformanceMetrics', async () => {
    const cb = vi.fn()
    function Probe() { usePrefetchContext(); return null }
    render(<PrefetchProvider enablePredictive={false} enableBehaviorAnalysis={false} autoPrefetchConfig={{ onHover: false, inViewport: false }} onPerformanceMetrics={cb}><Probe /></PrefetchProvider>)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(cb).toHaveBeenCalled()
  })
})

describe('T653 predictive sequence confidence (regression)', () => {
  it('repeated-only navigations keep confidence <=1', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0, maxPrefetches: 10 })
    for (let i = 0; i < 3; i++) { p.recordNavigation('/a', '/b'); p.recordNavigation('/b', '/c') }
    const preds = p.predictNextPages({ currentPath: '/b', previousPath: '/a', sessionDuration: 0 })
    for (const pr of preds) expect(pr.confidence).toBeLessThanOrEqual(1)
    expect(preds.some((x: any) => x.path === '/c')).toBe(true)
    // Sequential probabilities are merged with historical predictions during
    // deduplication; the merged /c confidence must remain a probability.
    const c = preds.find((x: any) => x.path === '/c')!
    expect(c.confidence).toBeLessThanOrEqual(1)
  })

  it('prefetch cache hit within cacheTimeout returns same object', async () => {
    const p = new PredictivePrefetcher({ cacheTimeout: 60000 })
    const r1 = await p.prefetch(['/cached'])
    const r2 = await p.prefetch(['/cached'])
    expect(r2[0]).toBe(r1[0])
  })

  it('barrel index exports core symbols', () => {
    expect(typeof prefetchBarrel.PredictivePrefetcher).toBe('function')
    expect(typeof prefetchBarrel.ResourcePrefetcher).toBe('function')
    expect(typeof prefetchBarrel.RoutePrefetcher).toBe('function')
    expect(typeof prefetchBarrel.PrefetchProvider).toBe('function')
    expect(typeof prefetchBarrel.usePrefetch).toBe('function')
    expect(typeof prefetchBarrel.useResourceHint).toBe('function')
    expect(prefetchBarrel.PREFETCH_PRESETS.critical.fonts.length).toBeGreaterThan(0)
    expect(prefetchBarrel.ROUTE_PREFETCH_CONFIGS.length).toBeGreaterThan(0)
  })
})
