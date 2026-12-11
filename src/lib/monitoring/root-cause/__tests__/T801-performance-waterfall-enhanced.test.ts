// @ts-nocheck
/**
 * T801 — Performance Waterfall Analyzer (Enhanced) 直测
 *
 * 被测源文件: src/lib/monitoring/root-cause/performance-waterfall-enhanced.ts
 * 覆盖 enhanced 版新增能力（基础版 performance-waterfall.test.ts 不重复覆盖）：
 *   breakdownResource(真实时序分支) / analyzeResource / identifyCriticalPath /
 *   estimateFCP / analyzeRenderBlocking / analyzeWaterfall(全量指标) /
 *   findSlowestResources / findLargestResources / addResource(s) / clear /
 *   getResources / startObserving / stopObserving /
 *   createMockResourceTiming / fromPerformanceResourceTiming / performanceWaterfall
 *
 * 只 mock 外部边界（PerformanceObserver、console），被测逻辑全部真跑并断言具体数值。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import PerformanceWaterfall, {
  PerformanceWaterfall as PerformanceWaterfallClass,
  default as DefaultExport,
  performanceWaterfall,
  createMockResourceTiming,
  fromPerformanceResourceTiming,
  type ResourceTiming,
} from '../performance-waterfall-enhanced'

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

const KB = 1024

/** 构造一个不含 enhanced 时序字段的裸资源（走 fallback 分支） */
function bareResource(overrides: Partial<ResourceTiming> = {}): ResourceTiming {
  return {
    name: 'https://example.com/script.js',
    startTime: 0,
    duration: 500,
    initiatorType: 'script',
    transferSize: 50 * KB,
    encodedBodySize: 50 * KB,
    decodedBodySize: 50 * KB,
    responseStatus: 200,
    ...overrides,
  }
}

/** 构造一个带完整时序字段的资源 */
function timedResource(overrides: Partial<ResourceTiming> = {}): ResourceTiming {
  const startTime = overrides.startTime ?? 0
  const duration = overrides.duration ?? 1000
  return {
    name: 'https://example.com/app.js',
    startTime,
    duration,
    initiatorType: 'script',
    transferSize: 50 * KB,
    encodedBodySize: 50 * KB,
    decodedBodySize: 50 * KB,
    responseStatus: 200,
    fetchStart: startTime,
    domainLookupStart: startTime + 10,
    domainLookupEnd: startTime + 100,
    connectStart: startTime + 150,
    connectEnd: startTime + 250,
    requestStart: startTime + 300,
    responseStart: startTime + 500,
    responseEnd: startTime + duration,
    ...overrides,
  }
}

/**
 * 完整场景：6 个资源，数值经过手工推算（详见报告）。
 * R1 document.html / R2 app.css / R3 app.js / R4 img.png / R5 async-track.js / R6 404
 */
function scenario(): ResourceTiming[] {
  return [
    bareResource({
      name: 'https://example.com/index.html',
      initiatorType: 'document',
      startTime: 0,
      duration: 200,
      transferSize: 30 * KB,
      resourceType: 'document',
    }),
    bareResource({
      name: 'https://example.com/app.css',
      initiatorType: 'link',
      startTime: 100,
      duration: 150,
      transferSize: 40 * KB,
      resourceType: 'stylesheet',
    }),
    bareResource({
      name: 'https://example.com/app.js',
      initiatorType: 'script',
      startTime: 200,
      duration: 800,
      transferSize: 120 * KB,
      resourceType: 'script',
    }),
    bareResource({
      name: 'https://example.com/img.png',
      initiatorType: 'img',
      startTime: 400,
      duration: 300,
      transferSize: 600 * KB,
      resourceType: 'image',
    }),
    bareResource({
      name: 'https://example.com/async-track.js',
      initiatorType: 'script',
      startTime: 600,
      duration: 100,
      transferSize: 10 * KB,
      resourceType: 'script',
    }),
    bareResource({
      name: 'https://example.com/missing.png',
      initiatorType: 'img',
      startTime: 900,
      duration: 50,
      transferSize: 0,
      responseStatus: 404,
      resourceType: 'image',
    }),
  ]
}

/* ------------------------------------------------------------------ */
/* 外部边界 mock：PerformanceObserver                                  */
/* ------------------------------------------------------------------ */

class MockPerformanceObserver {
  static instances: MockPerformanceObserver[] = []
  observeCalls: any[] = []
  disconnected = false
  constructor(public callback: (list: any) => void) {
    MockPerformanceObserver.instances.push(this)
  }
  observe(options: any) {
    this.observeCalls.push(options)
  }
  disconnect() {
    this.disconnected = true
  }
  emit(entries: any[]) {
    this.callback({ getEntries: () => entries })
  }
}

/* ------------------------------------------------------------------ */

describe('T801 performance-waterfall-enhanced', () => {
  let analyzer: PerformanceWaterfall
  const originalPerformanceObserver = (globalThis as any).PerformanceObserver

  beforeEach(() => {
    analyzer = new PerformanceWaterfall()
    MockPerformanceObserver.instances = []
    ;(globalThis as any).PerformanceObserver = MockPerformanceObserver
  })

  afterEach(() => {
    if (originalPerformanceObserver === undefined) {
      delete (globalThis as any).PerformanceObserver
    } else {
      ;(globalThis as any).PerformanceObserver = originalPerformanceObserver
    }
    vi.restoreAllMocks()
  })

  /* ================================================================ */
  describe('createMockResourceTiming（enhanced 时序默认值）', () => {
    it('默认值：name/startTime/duration/initiatorType/transferSize/status', () => {
      const r = createMockResourceTiming()
      expect(r.name).toBe('https://example.com/script.js')
      expect(r.startTime).toBe(0)
      expect(r.duration).toBe(500)
      expect(r.initiatorType).toBe('script')
      expect(r.transferSize).toBe(50 * KB)
      expect(r.encodedBodySize).toBe(50 * KB)
      expect(r.decodedBodySize).toBe(50 * KB)
      expect(r.responseStatus).toBe(200)
      expect(r.serverTiming).toBeUndefined()
    })

    it('默认时序字段按 startTime 派生：dns 0→50, connect 50→100, req 100, resp 150→500', () => {
      const r = createMockResourceTiming()
      expect(r.fetchStart).toBe(0)
      expect(r.domainLookupStart).toBe(0)
      expect(r.domainLookupEnd).toBe(50)
      expect(r.connectStart).toBe(50)
      expect(r.connectEnd).toBe(100)
      expect(r.requestStart).toBe(100)
      expect(r.responseStart).toBe(150)
      expect(r.responseEnd).toBe(500) // startTime + duration
    })

    it('startTime 覆盖后所有派生时序字段同步平移', () => {
      const r = createMockResourceTiming({ startTime: 1000, duration: 800 })
      expect(r.domainLookupStart).toBe(1000)
      expect(r.domainLookupEnd).toBe(1050)
      expect(r.connectStart).toBe(1050)
      expect(r.connectEnd).toBe(1100)
      expect(r.requestStart).toBe(1100)
      expect(r.responseStart).toBe(1150)
      expect(r.responseEnd).toBe(1800) // 1000 + 800
    })

    it('显式覆盖 enhanced 时序字段时不被默认值覆盖', () => {
      const r = createMockResourceTiming({
        domainLookupStart: 11,
        domainLookupEnd: 22,
        connectStart: 33,
        connectEnd: 44,
        requestStart: 55,
        responseStart: 66,
        responseEnd: 77,
      })
      expect(r.domainLookupStart).toBe(11)
      expect(r.domainLookupEnd).toBe(22)
      expect(r.connectStart).toBe(33)
      expect(r.connectEnd).toBe(44)
      expect(r.requestStart).toBe(55)
      expect(r.responseStart).toBe(66)
      expect(r.responseEnd).toBe(77)
    })

    it('不透传 resourceType / priority 等扩展字段（源码仅复制固定字段集）', () => {
      const r = createMockResourceTiming({
        resourceType: 'stylesheet',
        priority: 'high',
        cacheMode: 'no-cache',
        nextHopProtocol: 'h2',
      } as Partial<ResourceTiming>)
      expect(r.resourceType).toBeUndefined()
      expect(r.priority).toBeUndefined()
      expect(r.cacheMode).toBeUndefined()
      expect(r.nextHopProtocol).toBeUndefined()
    })
  })

  /* ================================================================ */
  describe('fromPerformanceResourceTiming（独立工具函数）', () => {
    const prt = () =>
      ({
        name: 'https://cdn.example.com/a.js',
        startTime: 12,
        duration: 340,
        initiatorType: 'script',
        transferSize: 1234,
        encodedBodySize: 1000,
        decodedBodySize: 2000,
        fetchStart: 13,
        domainLookupStart: 14,
        domainLookupEnd: 24,
        connectStart: 24,
        connectEnd: 44,
        requestStart: 60,
        responseStart: 100,
        responseEnd: 352,
        serverTiming: [{ name: 'db', duration: 5 }],
      }) as unknown as PerformanceResourceTiming

    it('映射全部字段且 responseStatus 固定为 0', () => {
      const r = fromPerformanceResourceTiming(prt())
      expect(r.name).toBe('https://cdn.example.com/a.js')
      expect(r.startTime).toBe(12)
      expect(r.duration).toBe(340)
      expect(r.initiatorType).toBe('script')
      expect(r.transferSize).toBe(1234)
      expect(r.encodedBodySize).toBe(1000)
      expect(r.decodedBodySize).toBe(2000)
      expect(r.responseStatus).toBe(0)
      expect(r.domainLookupStart).toBe(14)
      expect(r.responseEnd).toBe(352)
    })

    it('serverTiming 被复制为新数组（浅拷贝）', () => {
      const src = prt()
      const r = fromPerformanceResourceTiming(src)
      expect(r.serverTiming).toEqual([{ name: 'db', duration: 5 }])
      expect(r.serverTiming).not.toBe((src as any).serverTiming)
    })

    it('无 serverTiming 时为 undefined', () => {
      const src = prt()
      delete (src as any).serverTiming
      expect(fromPerformanceResourceTiming(src).serverTiming).toBeUndefined()
    })
  })

  /* ================================================================ */
  describe('breakdownResource', () => {
    it('完整时序 → 5 个阶段，各自 duration/percentage 精确', () => {
      const r = timedResource({
        startTime: 0,
        duration: 1000,
        domainLookupStart: 10,
        domainLookupEnd: 100,
        connectStart: 150,
        connectEnd: 250,
        requestStart: 300,
        responseStart: 500,
        responseEnd: 1000,
      })
      const b = analyzer.breakdownResource(r)
      expect(b.map(x => x.phase)).toEqual([
        'DNS Lookup',
        'TCP Connection',
        'TLS Handshake',
        'Request Sent',
        'Server Response',
      ])
      expect(b.map(x => x.duration)).toEqual([90, 100, 50, 200, 500])
      expect(b.map(x => x.percentage)).toEqual([10, 11, 5, 21, 53]) // 总量 940
      expect(b.reduce((s, x) => s + x.duration, 0)).toBe(940)
    })

    it('阶段颜色与 startTime 正确', () => {
      const r = timedResource({ startTime: 0 })
      const b = analyzer.breakdownResource(r)
      expect(b[0].color).toBe('#3b82f6')
      expect(b[1].color).toBe('#10b981')
      expect(b[2].color).toBe('#f59e0b')
      expect(b[3].color).toBe('#ef4444')
      expect(b[4].color).toBe('#8b5cf6')
      expect(b[0].startTime).toBe(10)
      expect(b[4].startTime).toBe(500)
    })

    it('domainLookupStart === startTime 时不产出 DNS 阶段', () => {
      const r = timedResource({ startTime: 100, domainLookupStart: 100 })
      const b = analyzer.breakdownResource(r)
      expect(b.some(x => x.phase === 'DNS Lookup')).toBe(false)
      expect(b.map(x => x.phase)).toEqual([
        'TCP Connection',
        'TLS Handshake',
        'Request Sent',
        'Server Response',
      ])
    })

    it('requestStart <= connectEnd 时不产出 TLS 阶段', () => {
      const r = timedResource({ connectEnd: 300, requestStart: 300 })
      const b = analyzer.breakdownResource(r)
      expect(b.some(x => x.phase === 'TLS Handshake')).toBe(false)
      expect(b.length).toBe(4)
    })

    it('缺少任一 enhanced 时序字段 → 走 fallback 估算分支（6 阶段固定比例）', () => {
      const r = bareResource({ duration: 500 })
      const b = analyzer.breakdownResource(r)
      expect(b.map(x => x.phase)).toEqual([
        'DNS Lookup',
        'TCP Connection',
        'TLS Handshake',
        'Request Sent',
        'Server Processing',
        'Content Download',
      ])
      expect(b.map(x => x.percentage)).toEqual([10, 10, 10, 10, 30, 30])
      expect(b.map(x => x.duration)).toEqual([50, 50, 50, 50, 150, 150])
      expect(b.every(x => x.startTime === undefined)).toBe(true)
    })

    it('fallback 分支的 duration 按比例缩放', () => {
      const b = analyzer.breakdownResource(bareResource({ duration: 1000 }))
      expect(b.map(x => x.duration)).toEqual([100, 100, 100, 100, 300, 300])
    })
  })

  /* ================================================================ */
  describe('analyzeResource', () => {
    it('script 耗时 150ms > 100ms 阈值 → critical=true', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'script', duration: 150 })
      )
      expect(e.critical).toBe(true)
      expect(e.totalDuration).toBe(150)
    })

    it('script 耗时恰好 100ms → 不 critical（严格大于才判定）', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'script', duration: 100 })
      )
      expect(e.critical).toBe(false)
    })

    it('link 耗时 120ms → critical=true', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'link', duration: 120 })
      )
      expect(e.critical).toBe(true)
    })

    it('响应 404 → critical=true（与耗时无关）', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'img', duration: 5, responseStatus: 404 })
      )
      expect(e.critical).toBe(true)
      expect(e.estimatedImpact).toBe('critical')
    })

    it('transferSize > 500KB → critical=true', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'img', duration: 10, transferSize: 501 * KB })
      )
      expect(e.critical).toBe(true)
    })

    it('普通 img 既不 critical 也不在关键路径', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'img', duration: 10, transferSize: 10 * KB })
      )
      expect(e.critical).toBe(false)
      expect(e.onCriticalPath).toBe(false)
    })

    it('document 且以 .html 结尾 → onCriticalPath=true', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'document', name: 'https://a.com/x.html' })
      )
      expect(e.onCriticalPath).toBe(true)
    })

    it('document 但非 .html → onCriticalPath=false', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'document', name: 'https://a.com/x.php' })
      )
      expect(e.onCriticalPath).toBe(false)
    })

    it('link 且名称含 css → onCriticalPath=true', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'link', name: 'https://a.com/main.css' })
      )
      expect(e.onCriticalPath).toBe(true)
    })

    it('script 含 async → 不在关键路径', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'script', name: 'https://a.com/x.async.js' })
      )
      expect(e.onCriticalPath).toBe(false)
    })

    it('script 含 defer → 不在关键路径', () => {
      const e = analyzer.analyzeResource(
        bareResource({ initiatorType: 'script', name: 'https://a.com/x.defer.js' })
      )
      expect(e.onCriticalPath).toBe(false)
    })

    it('blockingTime：script/link 等于 duration，其他为 0', () => {
      expect(
        analyzer.analyzeResource(bareResource({ initiatorType: 'script', duration: 300 }))
          .blockingTime
      ).toBe(300)
      expect(
        analyzer.analyzeResource(bareResource({ initiatorType: 'link', duration: 250 }))
          .blockingTime
      ).toBe(250)
      expect(
        analyzer.analyzeResource(bareResource({ initiatorType: 'img', duration: 250 }))
          .blockingTime
      ).toBe(0)
    })

    it('estimatedImpact：>2000ms 且 >500KB → critical', () => {
      const e = analyzer.analyzeResource(
        bareResource({ duration: 2500, transferSize: 600 * KB })
      )
      expect(e.estimatedImpact).toBe('critical')
    })

    it('estimatedImpact：>1000ms → high', () => {
      const e = analyzer.analyzeResource(
        bareResource({ duration: 1500, transferSize: 10 * KB })
      )
      expect(e.estimatedImpact).toBe('high')
    })

    it('estimatedImpact：>200KB → medium', () => {
      const e = analyzer.analyzeResource(
        bareResource({ duration: 300, transferSize: 300 * KB })
      )
      expect(e.estimatedImpact).toBe('medium')
    })

    it('estimatedImpact：<100ms 且 <50KB → low', () => {
      const e = analyzer.analyzeResource(
        bareResource({ duration: 50, transferSize: 10 * KB })
      )
      expect(e.estimatedImpact).toBe('low')
    })

    it('estimatedImpact：其余情况 → medium', () => {
      const e = analyzer.analyzeResource(
        bareResource({ duration: 500, transferSize: 50 * KB })
      )
      expect(e.estimatedImpact).toBe('medium')
    })

    it('totalDuration 取整、breakdown 与 resource 一致', () => {
      const r = bareResource({ duration: 333 })
      const e = analyzer.analyzeResource(r)
      expect(e.totalDuration).toBe(333)
      expect(e.resource).toBe(r)
      expect(e.breakdown.length).toBe(6)
    })
  })

  /* ================================================================ */
  describe('identifyCriticalPath', () => {
    it('空资源 → 返回空数组', () => {
      expect(analyzer.identifyCriticalPath()).toEqual([])
    })

    it('按 startTime 排序并按时间间隙切分 segment', () => {
      analyzer.addResources([
        bareResource({ name: 'b', startTime: 50, duration: 100 }),
        bareResource({ name: 'a', startTime: 0, duration: 100 }),
        bareResource({ name: 'c', startTime: 200, duration: 600 }),
        bareResource({ name: 'd', startTime: 300, duration: 100 }),
      ])
      const segs = analyzer.identifyCriticalPath()
      expect(segs.length).toBe(2)
      expect(segs[0].resources.map(r => r.name)).toEqual(['a', 'b'])
      expect(segs[0].totalDuration).toBe(200)
      expect(segs[1].resources.map(r => r.name)).toEqual(['c', 'd'])
      expect(segs[1].totalDuration).toBe(700)
    })

    it('segment 内最慢资源 > 500ms → 标记 bottleneck，impact 为占比百分比', () => {
      analyzer.addResources([
        bareResource({ name: 'a', startTime: 0, duration: 100 }),
        bareResource({ name: 'b', startTime: 50, duration: 100 }),
        bareResource({ name: 'c', startTime: 200, duration: 600 }),
        bareResource({ name: 'd', startTime: 300, duration: 100 }),
      ])
      const segs = analyzer.identifyCriticalPath()
      expect(segs[0].bottleneck).toBeUndefined()
      expect(segs[1].bottleneck).toBeDefined()
      expect(segs[1].bottleneck!.resource.name).toBe('c')
      expect(segs[1].bottleneck!.phase).toBe('server')
      expect(segs[1].bottleneck!.impact).toBeCloseTo((600 / 700) * 100, 6)
    })

    it('全部资源慢于 500ms 阈值时单 segment 无 bottleneck', () => {
      analyzer.addResources([bareResource({ duration: 400 })])
      const segs = analyzer.identifyCriticalPath()
      expect(segs.length).toBe(1)
      expect(segs[0].bottleneck).toBeUndefined()
    })
  })

  /* ================================================================ */
  describe('estimateFCP', () => {
    it('FCP = 关键路径最大结束时间 + 100ms', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'document', name: 'https://a.com/i.html', startTime: 0, duration: 200 }),
        bareResource({ initiatorType: 'link', name: 'https://a.com/s.css', startTime: 100, duration: 150 }),
        bareResource({ initiatorType: 'script', name: 'https://a.com/s.js', startTime: 200, duration: 800 }),
      ])
      const fcp = analyzer.estimateFCP()
      expect(fcp.fcp).toBe(1100)
      expect(fcp.timestamp).toBe(1100)
    })

    it('contributingResources 只含关键路径资源', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'script', name: 'https://a.com/s.js', startTime: 0, duration: 100 }),
        bareResource({ initiatorType: 'img', name: 'https://a.com/i.png', startTime: 10, duration: 50 }),
      ])
      const fcp = analyzer.estimateFCP()
      expect(fcp.contributingResources.length).toBe(1)
      expect(fcp.contributingResources[0].name).toBe('https://a.com/s.js')
    })

    it('blockingResources 只含 script/link 关键资源', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'document', name: 'https://a.com/i.html', startTime: 0, duration: 100 }),
        bareResource({ initiatorType: 'script', name: 'https://a.com/s.js', startTime: 0, duration: 100 }),
        bareResource({ initiatorType: 'link', name: 'https://a.com/s.css', startTime: 0, duration: 100 }),
      ])
      const fcp = analyzer.estimateFCP()
      expect(fcp.blockingResources.length).toBe(2)
      expect(fcp.blockingResources.map(r => r.initiatorType).sort()).toEqual(['link', 'script'])
    })

    it('无资源时 FCP = 100（0 + 渲染开销）', () => {
      const fcp = analyzer.estimateFCP()
      expect(fcp.fcp).toBe(100)
      expect(fcp.timestamp).toBe(100)
      expect(fcp.contributingResources).toEqual([])
      expect(fcp.blockingResources).toEqual([])
    })
  })

  /* ================================================================ */
  describe('analyzeRenderBlocking', () => {
    it('blockingResources 与 totalBlockingTime 精确', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'document', name: 'https://a.com/i.html', duration: 200 }),
        bareResource({ initiatorType: 'link', name: 'https://a.com/s.css', duration: 150 }),
        bareResource({ initiatorType: 'script', name: 'https://a.com/s.js', duration: 800 }),
        bareResource({ initiatorType: 'img', name: 'https://a.com/i.png', duration: 300 }),
      ])
      const r = analyzer.analyzeRenderBlocking()
      expect(r.blockingResources.length).toBe(3)
      expect(r.totalBlockingTime).toBe(950) // 0(document) + 150(css) + 800(js)
    })

    it('推荐语包含数量、JS 阻塞数与 CSS 阻塞数', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'document', name: 'https://a.com/i.html', duration: 200 }),
        bareResource({ initiatorType: 'link', name: 'https://a.com/s.css', duration: 150 }),
        bareResource({ initiatorType: 'script', name: 'https://a.com/s.js', duration: 800 }),
      ])
      const r = analyzer.analyzeRenderBlocking()
      expect(r.recommendations).toEqual([
        'Found 3 render-blocking resources delaying first paint.',
        '1 JavaScript files are blocking. Consider using async/defer.',
        '1 CSS files are blocking. Consider inlining critical CSS.',
      ])
    })

    it('无阻塞资源时 recommendations 为空数组', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'img', name: 'https://a.com/i.png', duration: 300 }),
      ])
      const r = analyzer.analyzeRenderBlocking()
      expect(r.blockingResources).toEqual([])
      expect(r.totalBlockingTime).toBe(0)
      expect(r.recommendations).toEqual([])
    })

    it('async script 不计入阻塞资源', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'script', name: 'https://a.com/x.async.js', duration: 800 }),
      ])
      const r = analyzer.analyzeRenderBlocking()
      expect(r.blockingResources).toEqual([])
      expect(r.totalBlockingTime).toBe(0)
    })
  })

  /* ================================================================ */
  describe('analyzeWaterfall', () => {
    it('空资源 → 全零结构，parallelism=1，performanceScore=0', () => {
      const a = analyzer.analyzeWaterfall()
      expect(a.entries).toEqual([])
      expect(a.criticalPath).toEqual([])
      expect(a.totalPageLoadTime).toBe(0)
      expect(a.mainThreadBlockingTime).toBe(0)
      expect(a.networkTime).toBe(0)
      expect(a.parallelism).toBe(1)
      expect(a.recommendations).toEqual([])
      expect(a.fcpEstimate).toBe(0)
      expect(a.renderBlockingResources).toEqual([])
      expect(a.nonCriticalResources).toEqual([])
      expect(a.timingBreakdown).toEqual({
        dns: 0,
        tcp: 0,
        tls: 0,
        request: 0,
        response: 0,
        processing: 0,
      })
      expect(a.resourceTypeBreakdown.size).toBe(0)
      expect(a.criticalPathAnalysis).toEqual({
        longestChain: [],
        chainDuration: 0,
        bottleneck: null,
        optimizationPotential: 0,
      })
      expect(a.performanceScore).toBe(0)
      expect(a.coreWebVitals).toEqual({ lcp: null, fid: null, cls: null })
      expect(a.renderingMetrics).toEqual({
        layoutCount: 0,
        layoutDuration: 0,
        recalcStyleCount: 0,
        recalcStyleDuration: 0,
        paintCount: 0,
        paintDuration: 0,
      })
    })

    it('完整场景：totalPageLoadTime / networkTime / parallelism / mainThreadBlockingTime', () => {
      analyzer.addResources(scenario())
      const a = analyzer.analyzeWaterfall()
      expect(a.totalPageLoadTime).toBe(1000) // max(start+duration) = R3 200+800
      expect(a.networkTime).toBe(1600) // 200+150+800+300+100+50
      expect(a.parallelism).toBe(0.6) // min(1000/1600, 1) → 0.625 → 0.6
      expect(a.mainThreadBlockingTime).toBe(450) // (800 + 100) * 0.5
    })

    it('完整场景：entries 数量与关键路径划分', () => {
      analyzer.addResources(scenario())
      const a = analyzer.analyzeWaterfall()
      expect(a.entries.length).toBe(6)
      expect(a.criticalPath.map(r => r.name)).toEqual([
        'https://example.com/index.html',
        'https://example.com/app.css',
        'https://example.com/app.js',
      ])
      expect(a.renderBlockingResources.length).toBe(3)
      expect(a.nonCriticalResources.map(r => r.name)).toEqual([
        'https://example.com/img.png',
        'https://example.com/async-track.js',
        'https://example.com/missing.png',
      ])
      expect(a.fcpEstimate).toBe(1100)
    })

    it('完整场景：recommendations 共 6 条且内容可校验', () => {
      analyzer.addResources(scenario())
      const a = analyzer.analyzeWaterfall()
      expect(a.recommendations).toEqual([
        '1 resources are larger than 500KB. Consider compression or lazy loading.',
        '1 resources have critical impact on performance.',
        'Found 3 render-blocking resources delaying first paint.',
        '1 JavaScript files are blocking. Consider using async/defer.',
        '1 CSS files are blocking. Consider inlining critical CSS.',
      ])
    })

    it('timingBreakdown：无时序字段时 processing = 总耗时', () => {
      analyzer.addResources(scenario())
      const a = analyzer.analyzeWaterfall()
      expect(a.timingBreakdown).toEqual({
        dns: 0,
        tcp: 0,
        tls: 0,
        request: 0,
        response: 0,
        processing: 1600,
      })
    })

    it('timingBreakdown：真实时序字段分摊 dns/tcp/tls/request/response/processing', () => {
      analyzer.addResources([
        timedResource({
          startTime: 0,
          duration: 1000,
          domainLookupStart: 0,
          domainLookupEnd: 100,
          connectStart: 150,
          connectEnd: 250,
          requestStart: 300,
          responseStart: 500,
          responseEnd: 1000,
        }),
      ])
      const a = analyzer.analyzeWaterfall()
      expect(a.timingBreakdown).toEqual({
        dns: 100,
        tcp: 50, // min(connectTime=100, connectStart-domainLookupEnd=50)
        tls: 50, // requestStart - connectEnd
        request: 200,
        response: 500,
        processing: 100, // 1000 - 900
      })
    })

    it('resourceTypeBreakdown：按 resourceType 聚合 count/size/time', () => {
      analyzer.addResources(scenario())
      const a = analyzer.analyzeWaterfall()
      const m = a.resourceTypeBreakdown
      expect(m.get('document')).toEqual({ count: 1, totalSize: 30 * KB, totalTime: 200 })
      expect(m.get('stylesheet')).toEqual({ count: 1, totalSize: 40 * KB, totalTime: 150 })
      expect(m.get('script')).toEqual({ count: 2, totalSize: 130 * KB, totalTime: 900 })
      expect(m.get('image')).toEqual({ count: 2, totalSize: 600 * KB, totalTime: 350 })
      expect(m.size).toBe(4)
    })

    it('resourceTypeBreakdown：无 resourceType 时回退 initiatorType', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'xmlhttprequest', name: 'https://a.com/api' }),
      ])
      const m = analyzer.analyzeWaterfall().resourceTypeBreakdown
      expect(m.has('xmlhttprequest')).toBe(true)
      expect(m.get('xmlhttprequest')).toEqual({
        count: 1,
        totalSize: 50 * KB,
        totalTime: 500,
      })
    })

    it('criticalPathAnalysis：longestChain / chainDuration / bottleneck / optimizationPotential', () => {
      analyzer.addResources(scenario())
      const cpa = analyzer.analyzeWaterfall().criticalPathAnalysis
      expect(cpa.longestChain.map(r => r.name)).toEqual(['https://example.com/index.html'])
      expect(cpa.chainDuration).toBe(200)
      expect(cpa.bottleneck!.name).toBe('https://example.com/index.html')
      expect(cpa.optimizationPotential).toBe(100) // bottleneck.duration * 0.5
    })

    it('performanceScore：按慢/大/critical/阻塞/失败逐项扣分后为 64', () => {
      analyzer.addResources(scenario())
      expect(analyzer.analyzeWaterfall().performanceScore).toBe(64)
    })

    it('performanceScore：无任何问题资源时为 100', () => {
      analyzer.addResources([
        bareResource({
          initiatorType: 'img',
          name: 'https://a.com/i.png',
          duration: 50,
          transferSize: 10 * KB,
        }),
      ])
      expect(analyzer.analyzeWaterfall().performanceScore).toBe(100)
    })

    it('coreWebVitals：lcp = fcp + 阻塞时间*0.5，fid = min(300, 阻塞*0.1)，cls 为 null', () => {
      analyzer.addResources(scenario())
      const cwv = analyzer.analyzeWaterfall().coreWebVitals
      expect(cwv.lcp).toBe(1575) // 1100 + 950*0.5
      expect(cwv.fid).toBe(95) // min(300, 950*0.1)
      expect(cwv.cls).toBeNull()
    })

    it('coreWebVitals：无阻塞时 lcp = fcp，fid = null', () => {
      analyzer.addResources([
        bareResource({
          initiatorType: 'img',
          name: 'https://a.com/i.png',
          duration: 50,
          transferSize: 10 * KB,
        }),
      ])
      const cwv = analyzer.analyzeWaterfall().coreWebVitals
      expect(cwv.lcp).toBe(100) // 无关键资源 → fcp = 0 + 100，加阻塞时间 0
      expect(cwv.fid).toBeNull()
      expect(cwv.cls).toBeNull()
    })

    it('renderingMetrics：layout/style/paint 计数按资源类型推导', () => {
      analyzer.addResources(scenario())
      expect(analyzer.analyzeWaterfall().renderingMetrics).toEqual({
        layoutCount: 5, // round(3 * 1.5)
        layoutDuration: 15, // round(3 * 5)
        recalcStyleCount: 2, // 1 css * 2
        recalcStyleDuration: 10, // 1 css * 10
        paintCount: 3, // round(6 * 0.5)
        paintDuration: 12, // round(6 * 2)
      })
    })

    it('资源数 > 10 时追加 HTTP/2 并行化建议', () => {
      const many = Array.from({ length: 11 }, (_, i) =>
        bareResource({
          initiatorType: 'img',
          name: `https://a.com/${i}.png`,
          duration: 10,
          transferSize: 1024,
          startTime: i * 1000,
        })
      )
      analyzer.addResources(many)
      const a = analyzer.analyzeWaterfall()
      expect(a.recommendations).toContain(
        'Consider using HTTP/2 or HTTP/3 for better parallelism with many resources.'
      )
    })

    it('存在 >1000ms 资源时给出慢资源建议', () => {
      analyzer.addResources([
        bareResource({ initiatorType: 'img', name: 'https://a.com/big.png', duration: 1200, transferSize: 1024 }),
      ])
      expect(analyzer.analyzeWaterfall().recommendations).toContain(
        '1 resources took more than 1 second to load. Optimize server response times.'
      )
    })
  })

  /* ================================================================ */
  describe('findSlowestResources / findLargestResources', () => {
    beforeEach(() => {
      analyzer.addResources(scenario())
    })

    it('findSlowestResources 按耗时降序', () => {
      const slow = analyzer.findSlowestResources()
      expect(slow.map(e => e.totalDuration)).toEqual([800, 300, 200, 150, 100])
      expect(slow[0].resource.name).toBe('https://example.com/app.js')
    })

    it('findSlowestResources 尊重 limit 参数', () => {
      expect(analyzer.findSlowestResources(2).map(e => e.totalDuration)).toEqual([800, 300])
      expect(analyzer.findSlowestResources(0)).toEqual([])
    })

    it('findLargestResources 按 transferSize 降序', () => {
      const large = analyzer.findLargestResources()
      expect(large.map(e => e.resource.transferSize)).toEqual([
        600 * KB,
        120 * KB,
        40 * KB,
        30 * KB,
        10 * KB,
      ])
      expect(large[0].resource.name).toBe('https://example.com/img.png')
    })

    it('findLargestResources 尊重 limit 参数', () => {
      const large = analyzer.findLargestResources(3)
      expect(large.length).toBe(3)
      expect(large[2].resource.transferSize).toBe(40 * KB)
    })

    it('空资源时两个方法都返回空数组', () => {
      const empty = new PerformanceWaterfall()
      expect(empty.findSlowestResources()).toEqual([])
      expect(empty.findLargestResources()).toEqual([])
    })
  })

  /* ================================================================ */
  describe('addResource / addResources / getResources / clear', () => {
    it('addResource 追加单个资源', () => {
      const r = bareResource({ name: 'https://a.com/1.js' })
      analyzer.addResource(r)
      expect(analyzer.getResources()).toEqual([r])
    })

    it('addResources 追加多个资源并保持顺序', () => {
      analyzer.addResources([
        bareResource({ name: 'https://a.com/1.js' }),
        bareResource({ name: 'https://a.com/2.js' }),
      ])
      expect(analyzer.getResources().map(r => r.name)).toEqual([
        'https://a.com/1.js',
        'https://a.com/2.js',
      ])
    })

    it('getResources 返回数组副本（浅拷贝）：push 不影响内部，但元素是同一引用', () => {
      analyzer.addResource(bareResource())
      const snapshot = analyzer.getResources()
      snapshot.push(bareResource({ name: 'https://a.com/injected.js' }))
      expect(analyzer.getResources().length).toBe(1)
      expect(analyzer.getResources()[0].name).toBe('https://example.com/script.js')
      // 元素为同一对象引用（源码仅做 [...this.resources] 浅拷贝）
      snapshot[0].name = 'mutated'
      expect(analyzer.getResources()[0].name).toBe('mutated')
    })

    it('clear 清空全部资源', () => {
      analyzer.addResources([bareResource(), bareResource()])
      analyzer.clear()
      expect(analyzer.getResources()).toEqual([])
      expect(analyzer.analyzeWaterfall().totalPageLoadTime).toBe(0)
    })
  })

  /* ================================================================ */
  describe('startObserving / stopObserving', () => {
    it('startObserving 以 buffered 方式订阅 resource 类型', () => {
      analyzer.startObserving()
      expect(MockPerformanceObserver.instances.length).toBe(1)
      expect(MockPerformanceObserver.instances[0].observeCalls).toEqual([
        { type: 'resource', buffered: true },
      ])
    })

    it('PerformanceObserver 回调把 resource 条目转换为 ResourceTiming', () => {
      analyzer.startObserving()
      const observer = MockPerformanceObserver.instances[0]
      observer.emit([
        {
          entryType: 'resource',
          name: 'https://a.com/x.js',
          startTime: 42,
          duration: 300,
          initiatorType: 'script',
          transferSize: 2048,
          encodedBodySize: 1024,
          decodedBodySize: 4096,
          fetchStart: 43,
          domainLookupStart: 44,
          domainLookupEnd: 54,
          connectStart: 54,
          connectEnd: 64,
          requestStart: 80,
          responseStart: 120,
          responseEnd: 342,
        },
      ])
      const res = analyzer.getResources()
      expect(res.length).toBe(1)
      expect(res[0].name).toBe('https://a.com/x.js')
      expect(res[0].startTime).toBe(42)
      expect(res[0].duration).toBe(300)
      expect(res[0].responseStatus).toBe(0)
      expect(res[0].domainLookupEnd).toBe(54)
      expect(res[0].responseEnd).toBe(342)
    })

    it('回调忽略非 resource 类型的条目', () => {
      analyzer.startObserving()
      MockPerformanceObserver.instances[0].emit([
        { entryType: 'paint', name: 'first-contentful-paint', startTime: 100 },
        { entryType: 'navigation', name: 'https://a.com/', startTime: 0 },
      ])
      expect(analyzer.getResources()).toEqual([])
    })

    it('stopObserving 断开所有 observer', () => {
      analyzer.startObserving()
      analyzer.startObserving()
      expect(MockPerformanceObserver.instances.length).toBe(2)
      analyzer.stopObserving()
      expect(MockPerformanceObserver.instances.every(o => o.disconnected)).toBe(true)
    })

    it('stopObserving 后再次 stopObserving 不报错（observer 列表已清空）', () => {
      analyzer.startObserving()
      analyzer.stopObserving()
      expect(() => analyzer.stopObserving()).not.toThrow()
    })

    it('环境无 PerformanceObserver 时 startObserving 安全返回', () => {
      delete (globalThis as any).PerformanceObserver
      expect(() => analyzer.startObserving()).not.toThrow()
      expect(analyzer.getResources()).toEqual([])
    })

    it('PerformanceObserver 构造抛异常时被捕获，不影响后续使用', () => {
      ;(globalThis as any).PerformanceObserver = class {
        constructor() {
          throw new Error('unsupported')
        }
      }
      expect(() => analyzer.startObserving()).not.toThrow()
      analyzer.addResource(bareResource())
      expect(analyzer.getResources().length).toBe(1)
    })
  })

  /* ================================================================ */
  describe('模块导出', () => {
    it('performanceWaterfall 是 PerformanceWaterfall 单例', () => {
      expect(performanceWaterfall).toBeInstanceOf(PerformanceWaterfallClass)
    })

    it('默认导出即 PerformanceWaterfall 类', () => {
      expect(DefaultExport).toBe(PerformanceWaterfallClass)
      expect(new DefaultExport()).toBeInstanceOf(PerformanceWaterfallClass)
    })

    it('两个实例资源互相隔离', () => {
      const a = new PerformanceWaterfall()
      const b = new PerformanceWaterfall()
      a.addResource(bareResource({ name: 'https://a.com/only-a.js' }))
      expect(a.getResources().length).toBe(1)
      expect(b.getResources().length).toBe(0)
    })
  })
})
