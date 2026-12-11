/**
 * T853 — bundle-optimizer.tsx 直测
 *
 * 桩点仅：importer 函数（返回已 resolve/reject 的 Promise 或手动 deferred）、
 * performance.getEntriesByType（外部投递/采集通道）、console.log（报告通道）、
 * requestIdleCallback / navigator.connection 浏览器全局（捕获回调手动触发，不用真实 sleep）。
 * DOM 操作（head 注入、React 渲染）在 jsdom 中真跑；每用例清理 head。
 *
 * 注意：模块级 loadedChunks/preloadedModules 状态在文件内跨用例保留，
 * 故每用例使用唯一 chunkId（uid 前缀）避免相互污染。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import {
  cachedDynamicImport,
  preloadModule,
  preloadModules,
  createLazyComponent,
  injectPreloadLink,
  injectDNSPrefetch,
  collectBundleMetrics,
  reportBundleMetrics,
  bundleOptimizer,
} from '../bundle-optimizer'

let counter = 0
const uid = (prefix = 'chunk') => `${prefix}-${++counter}`

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// jsdom 原生提供 requestIdleCallback（会自动回调），且 navigator.connection
// 是否存在取决于环境；故对这两处浏览器全局显式控制并逐用例还原。
const ORIGINAL_IDLE = (globalThis as Record<string, unknown>).requestIdleCallback
const ORIGINAL_CONNECTION = (navigator as unknown as Record<string, unknown>).connection

function clearIdleCallback() {
  vi.stubGlobal('requestIdleCallback', undefined)
}

function setConnection(value: unknown) {
  Object.defineProperty(navigator, 'connection', { value, configurable: true })
}

beforeEach(() => {
  document.head.innerHTML = ''
})

afterEach(() => {
  cleanup()
  document.head.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  ;(globalThis as Record<string, unknown>).requestIdleCallback = ORIGINAL_IDLE
  setConnection(ORIGINAL_CONNECTION)
})

// ============================================
// cachedDynamicImport
// ============================================

describe('cachedDynamicImport', () => {
  it('首次调用导入器并返回其结果', async () => {
    const importer = vi.fn().mockResolvedValue({ mod: 1 })
    const result = await cachedDynamicImport(uid(), importer)
    expect(result).toEqual({ mod: 1 })
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('缓存命中：同一 chunkId 第二次调用不再次运行导入器', async () => {
    const id = uid()
    const importer = vi.fn().mockResolvedValue('value')
    const otherImporter = vi.fn().mockResolvedValue('other')

    const first = cachedDynamicImport(id, importer)
    const second = cachedDynamicImport(id, otherImporter)

    expect(second).toBe(first) // 同一 Promise 引用
    await expect(first).resolves.toBe('value')
    expect(importer).toHaveBeenCalledTimes(1)
    expect(otherImporter).not.toHaveBeenCalled()
  })

  it('pending 期间并发调用同 chunkId 只导入一次', async () => {
    const id = uid()
    const d = deferred<string>()
    const importer = vi.fn().mockReturnValue(d.promise)

    const p1 = cachedDynamicImport(id, importer)
    const p2 = cachedDynamicImport(id, importer)
    d.resolve('done')

    await expect(p1).resolves.toBe('done')
    expect(p2).toBe(p1)
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('不同 chunkId 各自独立导入', async () => {
    const a = vi.fn().mockResolvedValue('a')
    const b = vi.fn().mockResolvedValue('b')
    await expect(cachedDynamicImport(uid('a'), a)).resolves.toBe('a')
    await expect(cachedDynamicImport(uid('b'), b)).resolves.toBe('b')
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('QUIRK: 失败的 Promise 被永久缓存，不重试、不驱逐', async () => {
    const id = uid()
    const failing = vi.fn().mockRejectedValue(new Error('load failed'))
    const retry = vi.fn().mockResolvedValue('ok')

    await expect(cachedDynamicImport(id, failing)).rejects.toThrow('load failed')
    // 第二次调用（哪怕换一个可用导入器）返回同一被拒 Promise
    await expect(cachedDynamicImport(id, retry)).rejects.toThrow('load failed')
    expect(failing).toHaveBeenCalledTimes(1)
    expect(retry).not.toHaveBeenCalled()
  })

  it('同步抛错的导入器：抛错立即传播且是否被尝试缓存以源码为准', () => {
    const id = uid()
    const throwing = vi.fn(() => {
      throw new Error('sync boom')
    })
    // importer() 在 set 之前求值；同步抛错直接从 cachedDynamicImport 抛出
    expect(() => cachedDynamicImport(id, throwing)).toThrow('sync boom')
    expect(throwing).toHaveBeenCalledTimes(1)
    // 因为赋值未发生，第二次调用会重新尝试导入器
    const ok = vi.fn().mockResolvedValue('recovered')
    return expect(cachedDynamicImport(id, ok)).resolves.toBe('recovered')
  })

  it('导入器返回的原始模块对象按引用透传', async () => {
    const mod = { default: () => null, named: 42 }
    const importer = vi.fn().mockResolvedValue(mod)
    await expect(cachedDynamicImport(uid(), importer)).resolves.toBe(mod)
  })
})

// ============================================
// preloadModule
// ============================================

describe('preloadModule', () => {
  it('high 优先级：立即调用导入器（无需等待）', async () => {
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'high' })
    expect(importer).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })

  it('去重：high 优先级第二次预加载同一 chunkId 不再调用导入器', () => {
    const id = uid()
    const importer = vi.fn().mockResolvedValue('m')
    const other = vi.fn().mockResolvedValue('o')
    preloadModule(id, importer, { priority: 'high' })
    preloadModule(id, other, { priority: 'high' })
    expect(importer).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
  })

  it('low 优先级（有 requestIdleCallback 时）：仅空闲回调触发后才加载（不同步）', () => {
    // jsdom 原生提供 requestIdleCallback；捕获其回调证明走 idle 分支：
    // 调用后导入器未同步执行，直到手动触发回调才执行。
    const callbacks: Array<{ cb: () => void; opts?: unknown }> = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void, opts?: unknown) => {
      callbacks.push({ cb, opts })
      return 1
    })
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'low' })
    expect(importer).not.toHaveBeenCalled()
    expect(callbacks).toHaveLength(1)
    callbacks[0].cb()
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('low 优先级（有 requestIdleCallback 时）：走空闲回调而非定时器，timeout 透传（源码 default 2000）', async () => {
    const callbacks: Array<{ cb: () => void; opts?: unknown }> = []
    ;(globalThis as Record<string, unknown>).requestIdleCallback = (
      cb: () => void,
      opts?: unknown,
    ) => {
      callbacks.push({ cb, opts })
      return 1
    }
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'low' })
    expect(importer).not.toHaveBeenCalled()
    expect(callbacks).toHaveLength(1)
    expect(callbacks[0].opts).toEqual({ timeout: 2000 })
    callbacks[0].cb()
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('low 优先级自定义 timeout 时透传该 timeout', () => {
    const optsSeen: unknown[] = []
    ;(globalThis as Record<string, unknown>).requestIdleCallback = (
      _cb: () => void,
      opts?: unknown,
    ) => {
      optsSeen.push(opts)
      return 1
    }
    preloadModule(uid(), vi.fn().mockResolvedValue('m'), { priority: 'low', timeout: 777 })
    expect(optsSeen).toEqual([{ timeout: 777 }])
  })

  it('QUIRK: low 优先级在实际加载前去重集合尚未登记记——重复调度两次，但导入器仍只跑一次', async () => {
    clearIdleCallback()
    vi.useFakeTimers()
    const id = uid()
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(id, importer, { priority: 'low' })
    preloadModule(id, importer, { priority: 'low' }) // 此时尚未 add 到 preloadedModules
    await vi.advanceTimersByTimeAsync(100)
    // 两次 doPreload 都调了 cachedDynamicImport，但第二次命中 Promise 缓存
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('low 优先级加载完成后，后续预加载被去重', async () => {
    clearIdleCallback()
    vi.useFakeTimers()
    const id = uid()
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(id, importer, { priority: 'low' })
    await vi.advanceTimersByTimeAsync(100)
    preloadModule(id, importer, { priority: 'low' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('auto 优先级 + navigator.connection.effectiveType=4g 时立即加载', () => {
    setConnection({ effectiveType: '4g' })
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'auto' })
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('auto 优先级 + 非 4g 网络：延迟 500ms 加载（fake timers）', async () => {
    setConnection({ effectiveType: '3g' })
    vi.useFakeTimers()
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'auto' })
    await vi.advanceTimersByTimeAsync(499)
    expect(importer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('auto 优先级 + 无 navigator.connection：延迟 500ms 加载', async () => {
    setConnection(undefined)
    vi.useFakeTimers()
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer, { priority: 'auto' })
    await vi.advanceTimersByTimeAsync(499)
    expect(importer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('默认 config 为 auto 优先级', async () => {
    setConnection(undefined)
    vi.useFakeTimers()
    const importer = vi.fn().mockResolvedValue('m')
    preloadModule(uid(), importer)
    // 无 connection（jsdom）→ auto 走 500ms 分支；若误走 low 应为 100ms，能据此区分
    await vi.advanceTimersByTimeAsync(100)
    expect(importer).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('预加载模块的结果进入 cachedDynamicImport 缓存（后续同 id 导入不重新跑）', async () => {
    const id = uid()
    const importer = vi.fn().mockResolvedValue('preloaded')
    preloadModule(id, importer, { priority: 'high' })
    const other = vi.fn().mockResolvedValue('other')
    await expect(cachedDynamicImport(id, other)).resolves.toBe('preloaded')
    expect(other).not.toHaveBeenCalled()
  })
})

// ============================================
// preloadModules
// ============================================

describe('preloadModules', () => {
  it('high 优先级批量预加载：全部立即导入', () => {
    const a = vi.fn().mockResolvedValue('a')
    const b = vi.fn().mockResolvedValue('b')
    preloadModules(
      [
        { chunkId: uid('bm-a'), importer: a },
        { chunkId: uid('bm-b'), importer: b },
      ],
      { priority: 'high' },
    )
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('默认 config 为 low 优先级：走 idle/setTimeout 延迟而非立即导入', () => {
    const callbacks: Array<() => void> = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      callbacks.push(cb)
      return 1
    })
    const a = vi.fn().mockResolvedValue('a')
    preloadModules([{ chunkId: uid('bm-def'), importer: a }])
    // 默认 low：不应立即导入（对照 high 的同步语义）
    expect(a).not.toHaveBeenCalled()
    expect(callbacks).toHaveLength(1)
    callbacks[0]()
    expect(a).toHaveBeenCalledTimes(1)
  })

  it('空数组不抛错', () => {
    expect(() => preloadModules([], { priority: 'high' })).not.toThrow()
  })

  it('批量内重复 chunkId 在 high 下只导入一次', () => {
    const id = uid('bm-dup')
    const a = vi.fn().mockResolvedValue('a')
    const b = vi.fn().mockResolvedValue('b')
    preloadModules(
      [
        { chunkId: id, importer: a },
        { chunkId: id, importer: b },
      ],
      { priority: 'high' },
    )
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })
})

// ============================================
// injectPreloadLink / injectDNSPrefetch
// ============================================

describe('injectPreloadLink / injectDNSPrefetch', () => {
  it('script 注入：rel=preload、href、as 逐项正确', () => {
    injectPreloadLink('/static/app.js', 'script')
    const link = document.head.querySelector('link')
    expect(link).not.toBeNull()
    expect(link!.getAttribute('rel')).toBe('preload')
    expect(link!.getAttribute('href')).toBe('/static/app.js')
    expect(link!.as).toBe('script')
  })

  it('style 注入：as=style', () => {
    injectPreloadLink('/static/app.css', 'style')
    const link = document.head.querySelector('link')
    expect(link!.as).toBe('style')
    expect(link!.getAttribute('rel')).toBe('preload')
  })

  it('image 注入：as=image 且不设 crossOrigin', () => {
    injectPreloadLink('/img/hero.png', 'image')
    const link = document.head.querySelector('link')!
    expect(link.as).toBe('image')
    expect(link.getAttribute('crossorigin')).toBeNull()
  })

  it('font 注入：额外设置 crossOrigin=anonymous', () => {
    injectPreloadLink('/fonts/inter.woff2', 'font')
    const link = document.head.querySelector('link')!
    expect(link.as).toBe('font')
    expect(link.crossOrigin).toBe('anonymous')
    expect(link.getAttribute('crossorigin')).toBe('anonymous')
  })

  it('非 font 类型 crossOrigin 属性为空（不设置）', () => {
    injectPreloadLink('/x.js', 'script')
    const link = document.head.querySelector('link')!
    expect(link.crossOrigin).toBeFalsy()
  })

  it('重复调用追加多个 link（源码无去重）', () => {
    injectPreloadLink('/dup.js', 'script')
    injectPreloadLink('/dup.js', 'script')
    expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(2)
  })

  it('injectDNSPrefetch：rel=dns-prefetch、href 为 //hostname', () => {
    injectDNSPrefetch('fonts.gstatic.com')
    const link = document.head.querySelector('link')!
    expect(link.getAttribute('rel')).toBe('dns-prefetch')
    expect(link.getAttribute('href')).toBe('//fonts.gstatic.com')
  })

  it('injectDNSPrefetch 不设置 as 属性', () => {
    injectDNSPrefetch('example.com')
    const link = document.head.querySelector('link')!
    expect((link as unknown as HTMLLinkElement).as).toBeFalsy()
  })

  it('两种注入共存于 head 且顺序为调用顺序', () => {
    injectDNSPrefetch('cdn.example.com')
    injectPreloadLink('/a.js', 'script')
    const links = document.head.querySelectorAll('link')
    expect(links).toHaveLength(2)
    expect(links[0].getAttribute('rel')).toBe('dns-prefetch')
    expect(links[1].getAttribute('rel')).toBe('preload')
  })
})

// ============================================
// createLazyComponent
// ============================================

describe('createLazyComponent', () => {
  it('模块就绪后渲染真实组件并透传 props', async () => {
    const Comp = ({ title }: { title: string }) => <h1>{title}</h1>
    const Wrapped = createLazyComponent<{ title: string }>(() =>
      Promise.resolve({ default: Comp }),
    )
    render(<Wrapped title="Hello Lazy" />)
    expect(await screen.findByText('Hello Lazy')).toBeTruthy()
  })

  it('pending 时显示默认 fallback（灰色脉冲占位 div）', () => {
    const d = deferred<{ default: React.ComponentType }>()
    const Wrapped = createLazyComponent(() => d.promise)
    const { container } = render(<Wrapped />)
    const fb = container.querySelector('div.h-32.animate-pulse')
    expect(fb).not.toBeNull()
    expect(screen.queryByText('loaded-content')).toBeNull()
  })

  it('pending 时显示自定义 fallback，resolve 后切换为真实内容', async () => {
    const d = deferred<{ default: React.ComponentType }>()
    const Wrapped = createLazyComponent(() => d.promise, {
      fallback: <span>加载中…</span>,
    })
    render(<Wrapped />)
    expect(screen.getByText('加载中…')).toBeTruthy()
    d.resolve({ default: () => <p>loaded-content</p> })
    expect(await screen.findByText('loaded-content')).toBeTruthy()
    expect(screen.queryByText('加载中…')).toBeNull()
  })

  it('QUIRK: fallback 为 falsy（null）时回落到默认占位（options.fallback || 默认）', () => {
    const d = deferred<{ default: React.ComponentType }>()
    const Wrapped = createLazyComponent(() => d.promise, { fallback: null as unknown as React.ReactNode })
    const { container } = render(<Wrapped />)
    expect(container.querySelector('div.h-32.animate-pulse')).not.toBeNull()
  })

  it('displayName 带 chunkName', () => {
    const Wrapped = createLazyComponent(() => Promise.resolve({ default: () => null }), {
      chunkName: 'Dashboard',
    })
    expect(Wrapped.displayName).toBe('LazyComponent(Dashboard)')
  })

  it('displayName 缺省 chunkName 时为 Unknown', () => {
    const Wrapped = createLazyComponent(() => Promise.resolve({ default: () => null }))
    expect(Wrapped.displayName).toBe('LazyComponent(Unknown)')
  })

  it('双次渲染同一包装组件只触发一次动态导入（React.lazy 语义）', async () => {
    const importer = vi.fn().mockResolvedValue({ default: () => <p>once-only</p> })
    const Wrapped = createLazyComponent(importer)
    const { rerender } = render(<Wrapped />)
    expect(await screen.findByText('once-only')).toBeTruthy()
    rerender(<Wrapped />)
    expect(await screen.findByText('once-only')).toBeTruthy()
    expect(importer).toHaveBeenCalledTimes(1)
  })
})

// ============================================
// collectBundleMetrics / reportBundleMetrics
// ============================================

function resEntry(name: string, duration: number, transferSize: number) {
  return { name, duration, transferSize }
}

describe('collectBundleMetrics', () => {
  it('无资源条目时全零', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([])
    expect(collectBundleMetrics()).toEqual({
      chunkLoadTime: 0,
      totalChunks: 0,
      cachedChunks: 0,
      failedChunks: 0,
    })
  })

  it('只统计 /_next/static/chunks/ 且以 .js 结尾的条目', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('https://x/_next/static/chunks/a.js', 100, 500),
      resEntry('https://x/_next/static/chunks/b.css', 999, 500), // 非 js，排除
      resEntry('https://x/static/c.js', 999, 500), // 路径不符，排除
      resEntry('https://x/_next/static/chunks/d.js?query=1', 999, 500), // 不以 .js 结尾，排除
    ] as never)
    const m = collectBundleMetrics()
    expect(m.totalChunks).toBe(1)
    expect(m.chunkLoadTime).toBe(100)
    expect(m.cachedChunks).toBe(0)
    expect(m.failedChunks).toBe(0)
  })

  it('chunkLoadTime 为各 chunk duration 之和并四舍五入', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('/_next/static/chunks/a.js', 10.4, 100),
      resEntry('/_next/static/chunks/b.js', 20.4, 100),
    ] as never)
    // 30.8 -> Math.round -> 31
    expect(collectBundleMetrics().chunkLoadTime).toBe(31)
  })

  it('cachedChunks 统计 transferSize===0 的 chunk', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('/_next/static/chunks/a.js', 10, 0),
      resEntry('/_next/static/chunks/b.js', 10, 123),
      resEntry('/_next/static/chunks/c.js', 10, 0),
    ] as never)
    const m = collectBundleMetrics()
    expect(m.totalChunks).toBe(3)
    expect(m.cachedChunks).toBe(2)
  })

  it('failedChunks 恒为 0（源码硬编码，无错误监听）', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('/_next/static/chunks/a.js', 10, 100),
    ] as never)
    expect(collectBundleMetrics().failedChunks).toBe(0)
  })

  it('以 resource 类型调 getEntriesByType', () => {
    const spy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([])
    collectBundleMetrics()
    expect(spy).toHaveBeenCalledWith('resource')
  })
})

describe('reportBundleMetrics', () => {
  it('向 console.log 投递 [Bundle Metrics] 及展开的指标与 avgChunkTime', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('/_next/static/chunks/a.js', 100, 0),
      resEntry('/_next/static/chunks/b.js', 60, 200),
    ] as never)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    reportBundleMetrics()
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('[Bundle Metrics]', {
      chunkLoadTime: 160,
      totalChunks: 2,
      cachedChunks: 1,
      failedChunks: 0,
      avgChunkTime: 80,
    })
  })

  it('无 chunk 时 avgChunkTime 为 0（不除零）', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([])
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    reportBundleMetrics()
    expect(log.mock.calls[0][1]).toMatchObject({ totalChunks: 0, avgChunkTime: 0 })
  })

  it('avgChunkTime 使用已舍入的 chunkLoadTime 再四舍五入', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      resEntry('/_next/static/chunks/a.js', 10.4, 1),
      resEntry('/_next/static/chunks/b.js', 20.4, 1),
      resEntry('/_next/static/chunks/c.js', 0, 1),
    ] as never)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    reportBundleMetrics()
    // chunkLoadTime=round(30.8)=31; avg=round(31/3)=10
    expect(log.mock.calls[0][1]).toMatchObject({ chunkLoadTime: 31, avgChunkTime: 10 })
  })
})

// ============================================
// bundleOptimizer 聚合导出
// ============================================

describe('bundleOptimizer', () => {
  it('聚合对象包含全部命名导出且为同一函数引用', () => {
    expect(bundleOptimizer.preloadModule).toBe(preloadModule)
    expect(bundleOptimizer.preloadModules).toBe(preloadModules)
    expect(bundleOptimizer.createLazyComponent).toBe(createLazyComponent)
    expect(bundleOptimizer.injectPreloadLink).toBe(injectPreloadLink)
    expect(bundleOptimizer.injectDNSPrefetch).toBe(injectDNSPrefetch)
    expect(bundleOptimizer.collectBundleMetrics).toBe(collectBundleMetrics)
    expect(bundleOptimizer.reportBundleMetrics).toBe(reportBundleMetrics)
  })

  it('默认导出即 bundleOptimizer 对象', async () => {
    const mod = await import('../bundle-optimizer')
    expect(mod.default).toBe(bundleOptimizer)
  })

  it('经聚合对象调用 injectDNSPrefetch 同样注入 head', () => {
    bundleOptimizer.injectDNSPrefetch('via-optimizer.example.com')
    const link = document.head.querySelector('link')!
    expect(link.getAttribute('href')).toBe('//via-optimizer.example.com')
  })
})
