// @ts-nocheck
/**
 * T543 新增覆盖：prefetch 四个模块（正常 / 边界 / 异常）
 *
 * 重点锁住 T543 修复后的契约：
 * - 跳转置信度/概率 = 某目标频次 / 该源路径全部离开次数，恒在 (0, 1]；
 * - 源路径尚无模式时，第一条跳转不能被丢弃；
 * - 资源/路由预取的并发上限、条件门控、失败不污染已预取集合。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PredictivePrefetcher } from '../predictive-prefetcher'
import { ResourcePrefetcher } from '../resource-prefetcher'
import { RoutePrefetcher, ResourcePriorityManager } from '../route-prefetcher'
import { UserBehaviorAnalyzer } from '../user-behavior'

describe('T543 PredictivePrefetcher 覆盖补齐', () => {
  afterEach(() => {
    delete (window as any).router
    vi.restoreAllMocks()
  })

  it('正常：历史置信度按总离开次数归一化并降序排列', () => {
    const prefetcher = new PredictivePrefetcher()
    prefetcher.recordNavigation('/a', '/b')
    prefetcher.recordNavigation('/a', '/b')
    prefetcher.recordNavigation('/a', '/c')

    const predictions = prefetcher.predictNextPages({ currentPath: '/a', sessionDuration: 0 })

    expect(predictions[0]).toMatchObject({ path: '/b', reason: 'historical' })
    expect(predictions[0].confidence).toBeCloseTo(2 / 3)
    expect(predictions[1]).toMatchObject({ path: '/c' })
    expect(predictions[1].confidence).toBeCloseTo(1 / 3)
    for (const prediction of predictions) {
      expect(prediction.confidence).toBeGreaterThan(0)
      expect(prediction.confidence).toBeLessThanOrEqual(1)
    }
  })

  it('边界：未知路径且无启发式时返回空预测', () => {
    const prefetcher = new PredictivePrefetcher()
    expect(prefetcher.predictNextPages({ currentPath: '/never-seen-xyz', sessionDuration: 0 })).toEqual([])
  })

  it('边界：高置信度阈值会过滤掉五五开的预测', () => {
    const prefetcher = new PredictivePrefetcher({ confidenceThreshold: 0.9 })
    prefetcher.recordNavigation('/a', '/b')
    prefetcher.recordNavigation('/a', '/c')

    const predictions = prefetcher.predictNextPages({ currentPath: '/a', sessionDuration: 0 })

    expect(predictions.some(p => p.path === '/b')).toBe(false)
    expect(predictions.some(p => p.path === '/c')).toBe(false)
  })

  it('边界：maxPrefetches 截断结果且保留最高置信度', () => {
    const prefetcher = new PredictivePrefetcher({ maxPrefetches: 1, confidenceThreshold: 0 })
    prefetcher.recordNavigation('/a', '/b')
    prefetcher.recordNavigation('/a', '/b')
    prefetcher.recordNavigation('/a', '/c')

    const predictions = prefetcher.predictNextPages({ currentPath: '/a', sessionDuration: 0 })

    expect(predictions).toHaveLength(1)
    expect(predictions[0].path).toBe('/b')
  })

  it('正常：项目上下文与管理员角色产生上下文预测', () => {
    const prefetcher = new PredictivePrefetcher()
    const predictions = prefetcher.predictNextPages({
      currentPath: '/projects/42',
      sessionDuration: 0,
      taskContext: { type: 'project-view', id: '42' },
      userRole: 'admin',
    })

    expect(predictions.some(p => p.path === '/projects' && p.reason === 'contextual')).toBe(true)
    expect(predictions.some(p => p.path === '/admin' && p.reason === 'contextual')).toBe(true)
  })

  it('正常：导出再导入行为模式后仍可预测', () => {
    const source = new PredictivePrefetcher()
    source.recordNavigation('/from', '/to')
    source.recordNavigation('/from', '/to')

    const restored = new PredictivePrefetcher()
    restored.importPatterns(source.exportPatterns())

    const predictions = restored.predictNextPages({ currentPath: '/from', sessionDuration: 0 })
    expect(predictions.some(p => p.path === '/to')).toBe(true)
  })

  it('异常：底层 router.prefetch 抛错时单路径结果标记失败而不是抛出', async () => {
    ;(window as any).router = {
      prefetch: vi.fn(async () => {
        throw new Error('router down')
      }),
    }
    const prefetcher = new PredictivePrefetcher()

    const results = await prefetcher.prefetch(['/x'])

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ path: '/x', success: false })
    expect(results[0].error).toContain('router down')
  })
})

describe('T543 UserBehaviorAnalyzer 覆盖补齐', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  function makeAnalyzer(): UserBehaviorAnalyzer {
    return new UserBehaviorAnalyzer({ storageKey: `t543-${Math.random()}` })
  }

  it('正常：源路径首次跳转不会被丢弃，概率和为 1', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordNavigation('/new', '/b')
    analyzer.recordNavigation('/new', '/b')
    analyzer.recordNavigation('/new', '/c')

    const predictions = analyzer.getNextPages('/new')

    expect(predictions.map(p => p.path)).toEqual(['/b', '/c'])
    expect(predictions[0].probability).toBeCloseTo(2 / 3)
    expect(predictions.reduce((sum, p) => sum + p.probability, 0)).toBeCloseTo(1)
  })

  it('边界：只有访问没有跳转时不产生下一页预测', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordVisit('/lonely')
    analyzer.recordVisit('/lonely')

    expect(analyzer.getNextPages('/lonely')).toEqual([])
  })

  it('异常：未知路径统计为 null，无会话结束会话返回 0', () => {
    const analyzer = makeAnalyzer()

    expect(analyzer.getPageStats('/missing')).toBeNull()
    expect(analyzer.endSession()).toBe(0)
  })

  it('正常：会话记录目标路径，结束会话后当前会话清空', () => {
    const analyzer = makeAnalyzer()
    analyzer.startSession('/home')
    analyzer.recordNavigation('/home', '/detail')

    expect(analyzer.getCurrentSession()?.pathSequence).toContain('/detail')
    expect(analyzer.endSession()).toBeGreaterThanOrEqual(0)
    expect(analyzer.getCurrentSession()).toBeNull()
  })

  it('边界：getNextPages 遵守 limit 且按概率降序', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordNavigation('/s', '/rare')
    analyzer.recordNavigation('/s', '/common')
    analyzer.recordNavigation('/s', '/common')
    analyzer.recordNavigation('/s', '/common')

    const predictions = analyzer.getNextPages('/s', 1)

    expect(predictions).toHaveLength(1)
    expect(predictions[0]).toMatchObject({ path: '/common' })
  })

  it('正常：显式访问不改变跳转频次，但累计 visitCount', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordNavigation('/v', '/w')
    analyzer.recordVisit('/v')
    analyzer.recordVisit('/v')

    const stats = analyzer.getPageStats('/v')

    expect(stats?.visitCount).toBe(3)
    expect(stats?.topNextPages[0]).toMatchObject({ path: '/w', count: 1, percentage: 100 })
  })

  it('正常：序列预测按两段转移概率相乘', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordNavigation('/a', '/b')
    analyzer.recordNavigation('/b', '/c')
    analyzer.recordNavigation('/b', '/c')
    analyzer.recordNavigation('/b', '/d')

    const predictions = analyzer.predictBasedOnSequence('/b', ['/a'])

    expect(predictions[0].path).toBe('/c')
    expect(predictions[0].confidence).toBeCloseTo(2 / 3)
    expect(predictions.some(p => p.path === '/d')).toBe(true)
  })

  it('正常：导出、清空、导入后统计可恢复', () => {
    const analyzer = makeAnalyzer()
    analyzer.recordNavigation('/x', '/y')
    analyzer.recordNavigation('/x', '/y')
    const exported = analyzer.exportData()

    analyzer.clearData()
    expect(analyzer.getPageStats('/x')).toBeNull()

    analyzer.importData(exported)
    expect(analyzer.getPageStats('/x')?.topNextPages[0]).toMatchObject({ path: '/y', count: 2 })
  })
})

describe('T543 ResourcePrefetcher 覆盖补齐', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('正常：首次预取 loaded，重复预取命中缓存', async () => {
    const prefetcher = new ResourcePrefetcher()
    const first = await prefetcher.prefetchResource({ url: '/a.css', type: 'style', priority: 'high' })
    const second = await prefetcher.prefetchResource({ url: '/a.css', type: 'style', priority: 'high' })

    expect(first).toMatchObject({ url: '/a.css', status: 'loaded' })
    expect(second.cached).toBe(true)
    expect(prefetcher.getPrefetchStatus()).toMatchObject({ total: 1, loaded: 1, errors: 0 })
  })

  it('边界：并发上限为 0 时跳过预取并保持 pending 语义', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const prefetcher = new ResourcePrefetcher({ maxConcurrent: 0 } as any)

    const result = await prefetcher.prefetchResource({ url: '/a.js', type: 'script', priority: 'low' })

    expect(result.status).toBe('pending')
    expect(warn).toHaveBeenCalled()
    expect(prefetcher.getPrefetchStatus().total).toBe(0)
  })

  it('异常：创建 link 元素失败时结果为 error 且计入错误数', async () => {
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation(() => {
      throw new Error('dom unavailable')
    })
    const prefetcher = new ResourcePrefetcher()

    const result = await prefetcher.prefetchResource({ url: '/bad.css', type: 'style', priority: 'high' })
    createSpy.mockRestore()

    expect(result).toMatchObject({ url: '/bad.css', status: 'error' })
    expect(prefetcher.getPrefetchStatus()).toMatchObject({ errors: 1, loaded: 0 })
  })

  it('正常：generateResourceHints 输出 as/crossorigin/media/sizes', () => {
    const prefetcher = new ResourcePrefetcher()
    const hints = prefetcher.generateResourceHints([
      {
        url: '/font.woff2',
        type: 'font',
        priority: 'high',
        crossorigin: true,
        media: 'screen',
        sizes: '100vw',
      },
      { url: '/app.js', type: 'script', priority: 'medium', as: 'script' },
    ])

    expect(hints[0]).toContain('as="font"')
    expect(hints[0]).toContain('crossorigin')
    expect(hints[0]).toContain('media="screen"')
    expect(hints[0]).toContain('sizes="100vw"')
    expect(hints[1]).toContain('as="script"')
  })

  it('边界：空资源列表批量预取返回空数组', async () => {
    const prefetcher = new ResourcePrefetcher()

    await expect(prefetcher.prefetchResources([])).resolves.toEqual([])
    expect(prefetcher.getPrefetchStatus().total).toBe(0)
  })

  it('正常：字体走 preload 语义并可通过关键字体入口预取', async () => {
    const prefetcher = new ResourcePrefetcher()
    const results = await prefetcher.prefetchCriticalFonts(['/font.woff2'])

    expect(results[0]).toMatchObject({ url: '/font.woff2', type: 'font', status: 'loaded' })
    expect(document.head.querySelector('link')?.getAttribute('rel')).toBe('preload')
  })

  it('正常：dnsPrefetch 与 preconnect 写入对应 link', () => {
    const prefetcher = new ResourcePrefetcher()
    prefetcher.dnsPrefetch(['https://cdn.example.com'])
    prefetcher.preconnect(['https://api.example.com'])

    const links = Array.from(document.head.querySelectorAll('link'))
    expect(links.some(link => link.getAttribute('rel') === 'dns-prefetch')).toBe(true)
    expect(links.some(link => link.getAttribute('rel') === 'preconnect')).toBe(true)
  })

  it('边界：clearCache/destroy 后状态归零且可重复销毁', async () => {
    const prefetcher = new ResourcePrefetcher()
    await prefetcher.prefetchResource({ url: '/x.css', type: 'style', priority: 'high' })

    prefetcher.clearCache()
    expect(prefetcher.getPrefetchStatus().total).toBe(0)
    expect(() => prefetcher.destroy()).not.toThrow()
  })
})

describe('T543 RoutePrefetcher 覆盖补齐', () => {
  const authenticatedContext = {
    currentPath: '/home',
    isAuthenticated: true,
    connectionSpeed: 'fast' as const,
    dataSaverEnabled: false,
    hasPermission: () => true,
  }

  afterEach(() => {
    vi.useRealTimers()
    delete (window as any).next
    vi.restoreAllMocks()
  })

  it('正常：初始化后关键路由立即预取且进入已预取集合', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize(authenticatedContext)

    await vi.advanceTimersByTimeAsync(0)

    expect(prefetcher.getStatus().prefetched).toEqual(expect.arrayContaining(['/dashboard', '/tasks']))
  })

  it('边界：未登录时只调度无条件关键路由', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize({ ...authenticatedContext, isAuthenticated: false })

    await vi.advanceTimersByTimeAsync(0)

    expect(prefetcher.getStatus().prefetched).toEqual(expect.arrayContaining(['/dashboard', '/tasks']))
    // 无条件低优先级 /help 也会被调度（延迟 10s），但登录/权限门控路由不会。
    expect(prefetcher.getStatus().pending).toEqual(['/help'])
  })

  it('边界：无权限时不调度权限路由，但设置页仍可预取', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize({ ...authenticatedContext, hasPermission: () => false })

    await vi.advanceTimersByTimeAsync(10000)

    expect(prefetcher.getStatus().prefetched).toContain('/settings')
    expect(prefetcher.getStatus().prefetched).not.toContain('/projects')
    expect(prefetcher.getStatus().prefetched).not.toContain('/reports')
  })

  it('边界：取消尚未执行的调度后不会预取，取消未知路径不抛错', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize(authenticatedContext)

    expect(() => prefetcher.cancelPrefetch('/never-scheduled')).not.toThrow()
    prefetcher.cancelPrefetch('/settings')
    await vi.advanceTimersByTimeAsync(2000)

    expect(prefetcher.getStatus().prefetched).not.toContain('/settings')
  })

  it('异常：底层 router.prefetch 抛错时路由不进入已预取集合', async () => {
    vi.useFakeTimers()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    ;(window as any).next = {
      router: {
        prefetch: vi.fn(async () => {
          throw new Error('route failed')
        }),
      },
    }
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize(authenticatedContext)

    await vi.advanceTimersByTimeAsync(0)

    expect(prefetcher.getStatus().prefetched).not.toContain('/dashboard')
    expect(errorSpy).toHaveBeenCalled()
  })

  it('正常：高优先级预测立即执行，中优先级预测延迟执行', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()

    await prefetcher.prefetchPredictions([
      { path: '/now', confidence: 1, reason: 'historical', priority: 'high' },
    ])
    expect(prefetcher.getStatus().prefetched).toContain('/now')

    await prefetcher.prefetchPredictions([
      { path: '/later', confidence: 0.5, reason: 'historical', priority: 'medium' },
    ])
    expect(prefetcher.getStatus().pending).toContain('/later')
    await vi.advanceTimersByTimeAsync(1000)
    expect(prefetcher.getStatus().prefetched).toContain('/later')
  })

  it('边界：clearAll 清空待执行与已预取状态', async () => {
    vi.useFakeTimers()
    const prefetcher = new RoutePrefetcher()
    prefetcher.initialize(authenticatedContext)
    await vi.advanceTimersByTimeAsync(0)

    prefetcher.clearAll()

    expect(prefetcher.getStatus()).toEqual({ prefetched: [], pending: [] })
  })
})

describe('T543 ResourcePriorityManager 覆盖补齐', () => {
  it('正常：按优先级从高到低执行队列任务', async () => {
    const manager = new ResourcePriorityManager()
    const order: string[] = []
    manager.enqueue('q', 1, async () => { order.push('low') })
    manager.enqueue('q', 10, async () => { order.push('high') })
    manager.enqueue('q', 5, async () => { order.push('mid') })

    await manager.executeQueue('q', 1)

    expect(order).toEqual(['high', 'mid', 'low'])
  })

  it('异常：单个任务抛错不阻止后续任务执行', async () => {
    const manager = new ResourcePriorityManager()
    const good = vi.fn(async () => undefined)
    manager.enqueue('q', 2, async () => { throw new Error('boom') })
    manager.enqueue('q', 1, good)

    await expect(manager.executeQueue('q', 1)).resolves.toBeUndefined()
    expect(good).toHaveBeenCalledTimes(1)
  })

  it('边界：clearQueue 后任务不再执行，空队列执行直接完成', async () => {
    const manager = new ResourcePriorityManager()
    const callback = vi.fn(async () => undefined)
    manager.enqueue('q', 1, callback)
    manager.clearQueue('q')

    await manager.executeQueue('q')
    await expect(manager.executeQueue('missing')).resolves.toBeUndefined()
    expect(callback).not.toHaveBeenCalled()
  })
})
