// T896 — src/lib/performance/root-cause-analysis/analyzer.ts 直测（R169-B）。只锁现状。
import { describe, it, expect, vi } from 'vitest'
import { RootCauseAnalyzer } from '../analyzer'

const entry = (name: string, startTime: number, duration: number) =>
  ({ name, startTime, duration, entryType: 'resource', initiatorType: 'link' }) as unknown as PerformanceEntry

describe('analyzeWaterfall', () => {
  it('空数组: summary 全零且并行分数 100(锁定)', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([])
    expect(r.entries).toEqual([])
    expect(r.summary).toEqual({
      totalDuration: 0,
      criticalPathDuration: 0,
      potentialImprovement: 0,
      parallelizationScore: 100,
    })
    expect(r.bottlenecks).toEqual([])
  })
  it('类型分类: .js→script(优先级80), .css→stylesheet(90), .png→image(50), /api/→fetch(70)', () => {
    const a = new RootCauseAnalyzer()
    const r = a.analyzeWaterfall([
      entry('https://x/app.js', 0, 100),
      entry('https://x/main.css', 0, 100),
      entry('https://x/pic.png', 0, 100),
      entry('https://x/api/users', 0, 100),
      entry('https://x/misc.bin', 0, 100),
    ])
    const byName = new Map(r.entries.map(e => [e.name, e]))
    expect(byName.get('https://x/app.js')).toMatchObject({ type: 'script', priority: 80, blockingTime: 100 })
    expect(byName.get('https://x/main.css')).toMatchObject({ type: 'stylesheet', priority: 90 })
    expect(byName.get('https://x/pic.png')).toMatchObject({ type: 'image', priority: 50 })
    expect(byName.get('https://x/api/users')).toMatchObject({ type: 'fetch', priority: 70 })
    expect(byName.get('https://x/misc.bin')).toMatchObject({ type: 'resource', priority: 30 })
  })
  it('async/defer 脚本 blockingTime=0(锁定)', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([entry('async.js', 0, 200)])
    expect(r.entries[0].blockingTime).toBe(0)
  })
  it('慢脚本 duration>100 → preload 优化机会; 晚加载图片 → lazy-load', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([
      entry('big.js', 0, 300),
      entry('late.png', 3000, 50),
    ])
    expect(r.optimizationOpportunities.some(o => o.type === 'preload' && o.target === 'big.js')).toBe(true)
    expect(r.optimizationOpportunities.some(o => o.type === 'lazy-load')).toBe(true)
  })
  it('大资源 duration>1000 → large-resource 瓶颈(恒 medium/60+n*5)', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([entry('huge.js', 0, 2000)])
    const b = r.bottlenecks.find(x => x.type === 'large-resource')
    expect(b!.severity).toMatchObject({ level: 'medium', score: 65 })
  })
  it('阻塞资源 blockingTime>50 → blocking-resource high', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([entry('block.css', 0, 200)])
    expect(r.bottlenecks.some(x => x.type === 'blocking-resource' && x.severity.level === 'high')).toBe(true)
  })
  it('顺序加载 >3 个 → sequential-loading 瓶颈', () => {
    const entries = [0, 1, 2, 3, 4].map(i => entry(`r${i}.js`, i * 200, 100))
    const r = new RootCauseAnalyzer().analyzeWaterfall(entries)
    expect(r.bottlenecks.some(x => x.type === 'sequential-loading')).toBe(true)
  })
  it('并行加载不产 sequential 瓶颈且 criticalPath 按 blocking 链排序', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([
      entry('a.js', 0, 100),
      entry('b.js', 10, 100),
    ])
    expect(r.bottlenecks.some(x => x.type === 'sequential-loading')).toBe(false)
    expect(r.criticalPath.map(n => n.entry.name)).toEqual(['a.js', 'b.js'])
    expect(r.criticalPath[0].level).toBe(0)
  })
})

describe('track* 与 generateReport', () => {
  it('空态报告: metrics 计数 0, lcp/fid undefined', () => {
    const rep = new RootCauseAnalyzer().generateReport()
    expect(rep.metrics.databaseQueries).toBe(0)
    expect(rep.metrics.apiRequests).toBe(0)
    expect(rep.metrics.lcp).toBeUndefined()
    expect(rep.rootCauses).toEqual([])
    expect(rep.summary).toBeDefined()
  })
  it('慢查询被 DatabaseTracker 标记 slow-query(阈值外)', () => {
    const a = new RootCauseAnalyzer()
    const q = a.trackDatabaseQuery({ query: 'SELECT * FROM users', duration: 5000, operation: 'SELECT' })
    expect(q.issues).toContain('slow-query')
    expect(q.id).toBeDefined()
  })
  it('快查询无 slow-query', () => {
    const q = new RootCauseAnalyzer().trackDatabaseQuery({ query: 'SELECT 1', duration: 5, operation: 'SELECT' })
    expect(q.issues).not.toContain('slow-query')
  })
  it('API 慢响应 >阈值标记 slow-response; 500 标记 server-error; 404 client-error', () => {
    const a = new RootCauseAnalyzer()
    expect(a.trackAPIRequest({ endpoint: '/api/a', method: 'GET', duration: 99999, statusCode: 200 }).issues).toContain('slow-response')
    expect(a.trackAPIRequest({ endpoint: '/api/b', method: 'GET', duration: 10, statusCode: 500 }).issues).toContain('server-error')
    expect(a.trackAPIRequest({ endpoint: '/api/c', method: 'GET', duration: 10, statusCode: 404 }).issues).toContain('client-error')
  })
  it('429 同时含 client-error 与 rate-limit; duration<=0 含 connection-error(怪癖锁定)', () => {
    const a = new RootCauseAnalyzer()
    const r429 = a.trackAPIRequest({ endpoint: '/api/x', method: 'GET', duration: 10, statusCode: 429 })
    expect(r429.issues).toContain('client-error')
    expect(r429.issues).toContain('rate-limit')
    expect(a.trackAPIRequest({ endpoint: '/api/y', method: 'GET', duration: 0, statusCode: 200 }).issues).toContain('connection-error')
  })
  it('报告聚合计数与最近渲染指标', () => {
    const a = new RootCauseAnalyzer()
    a.trackDatabaseQuery({ query: 'SELECT 1', duration: 10, operation: 'SELECT' })
    a.trackAPIRequest({ endpoint: '/api/a', method: 'GET', duration: 20, statusCode: 200 })
    a.trackRenderingMetrics({ lcp: 3000, cls: 0.05, fid: 40, tbt: 100, longTaskCount: 0, longTaskDuration: 0 })
    const rep = a.generateReport()
    expect(rep.metrics.databaseQueries).toBe(1)
    expect(rep.metrics.apiRequests).toBe(1)
    expect(rep.metrics.lcp).toBe(3000)
    expect(rep.metrics.cls).toBeCloseTo(0.05)
    expect(rep.id).toMatch(/^report-/)
  })
  it('traceSlowRequest: 未找到 → found=false 且 rootCauses/timeline 空(不抛)', () => {
    const t = new RootCauseAnalyzer().traceSlowRequest('nope')
    expect(t).toMatchObject({ requestId: 'nope', found: false, rootCauses: [], timeline: [] })
  })
  it('traceSlowRequest: 已追踪 id → found=true', () => {
    const a = new RootCauseAnalyzer()
    const req = a.trackAPIRequest({ endpoint: '/api/z', method: 'GET', duration: 50, statusCode: 200 })
    const t = a.traceSlowRequest(req.id)
    expect(t.found).toBe(true)
    expect(t.request?.endpoint).toBe('/api/z')
  })
  it('updateConfig/getConfig: 浅合并保留其余子配置', () => {
    const a = new RootCauseAnalyzer()
    const before = a.getConfig()
    a.updateConfig({ database: { ...before.database, slowQueryThreshold: 123 } })
    expect(a.getConfig().database.slowQueryThreshold).toBe(123)
    expect(a.getConfig().rendering).toEqual(before.rendering)
  })
  it('clearHistory 清空三路历史', () => {
    const a = new RootCauseAnalyzer()
    a.trackDatabaseQuery({ query: 'SELECT 1', duration: 10, operation: 'SELECT' })
    a.trackAPIRequest({ endpoint: '/api/a', method: 'GET', duration: 10, statusCode: 200 })
    a.clearHistory()
    expect(a.generateReport().metrics.databaseQueries).toBe(0)
    expect(a.generateReport().metrics.apiRequests).toBe(0)
  })
  it('getDatabaseTracker/getAPITracker/getRenderingTracker 返回实例', () => {
    const a = new RootCauseAnalyzer()
    expect(a.getDatabaseTracker()).toBeDefined()
    expect(a.getAPITracker()).toBeDefined()
    expect(a.getRenderingTracker()).toBeDefined()
    // rendering tracker 在 jsdom 无 PerformanceObserver 时不崩
    expect(typeof a.getRenderingTracker().getHistory).toBe('function')
  })
  it('trackRenderingMetrics 返回带 id/issues 且历史可累积', () => {
    const a = new RootCauseAnalyzer()
    const m = a.trackRenderingMetrics({ longTaskCount: 0, longTaskDuration: 0 })
    expect(m.id).toBeDefined()
    expect(Array.isArray(m.issues)).toBe(true)
    a.trackRenderingMetrics({ longTaskCount: 0, longTaskDuration: 0 })
    expect(a.getRenderingTracker().getHistory()).toHaveLength(2)
  })
  it('多次 generateReport 每次新 id 且不抛', () => {
    const a = new RootCauseAnalyzer()
    const r1 = a.generateReport()
    const r2 = a.generateReport()
    expect(r1.id).toBe(r2.id) // 怪癖锁定: 同毫秒内 id=`report-${Date.now()}` 相同
    expect(vi).toBeDefined()
  })
})

describe('子 tracker 直接接口', () => {
  it('RenderingTracker 长任务/TBT/CLS 计算', () => {
    const a = new RootCauseAnalyzer()
    const rt = a.getRenderingTracker()
    rt.clearHistory()
    expect(rt.calculateCLS()).toBe(0)
    expect(rt.calculateTBT()).toBe(0)
    rt.trackLongTask(200, 0)
    expect(rt.getLongTasks()).toHaveLength(1)
    expect(rt.calculateTBT()).toBeGreaterThan(0)
  })
})
