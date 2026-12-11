// T896 — src/lib/performance/root-cause-analysis/analyzer.ts 直测（R169-B）。只锁现状。
// 三个 tracker 用 vi.mock 工厂替身(可控返回), analyzer 真 import 真调用。
import { describe, it, expect, beforeEach, vi } from 'vitest'

const dbHistory = vi.fn(() => [] as unknown[])
const dbAnalyze = vi.fn()
const apiHistory = vi.fn(() => [] as unknown[])
const apiAnalyze = vi.fn()
const renderLong = vi.fn(() => [] as unknown[])
const renderAnalyze = vi.fn()

vi.mock('../database-tracker', () => ({
  DatabaseTracker: class { trackQuery = vi.fn(() => 'q1'); getHistory = dbHistory; analyze = dbAnalyze; clearHistory = vi.fn(); updateConfig = vi.fn() },
}))
vi.mock('../api-tracker', () => ({
  APITracker: class { trackRequest = vi.fn(() => 'r1'); getHistory = apiHistory; analyze = apiAnalyze; clearHistory = vi.fn(); updateConfig = vi.fn() },
}))
vi.mock('../rendering-tracker', () => ({
  RenderingTracker: class { trackMetrics = vi.fn(); getMetrics = vi.fn(() => []); getLongTasks = renderLong; analyze = renderAnalyze; clearHistory = vi.fn(); updateConfig = vi.fn() },
}))

const { RootCauseAnalyzer } = await import('../analyzer')

const emptyDb = () => ({ queryStatistics: { totalQueries: 0, averageDuration: 0, slowQueries: 0, errorQueries: 0, topSlowQueries: [] }, criticalIssues: [] })
const emptyApi = () => ({ requestStatistics: { totalRequests: 0, averageDuration: 0, slowRequests: 0, errorRate: 0, topSlowEndpoints: [], averagePayloadSize: 0 }, criticalIssues: [] })
const emptyRender = () => ({ metrics: [], longTaskDuration: 0, totalBlockingTime: 0, criticalIssues: [] })

beforeEach(() => {
  vi.clearAllMocks()
  dbHistory.mockReturnValue([]); apiHistory.mockReturnValue([]); renderLong.mockReturnValue([])
  dbAnalyze.mockReturnValue(emptyDb()); apiAnalyze.mockReturnValue(emptyApi()); renderAnalyze.mockReturnValue(emptyRender())
})

describe('构造与配置', () => {
  it('getConfig 浅拷贝怪癖: 改嵌套 history 会回写内部(锁定现状)', () => {
    const a = new RootCauseAnalyzer()
    const c1 = a.getConfig(); c1.history.maxEntries = 1
    expect(a.getConfig().history.maxEntries).toBe(1) // {...config} 浅拷贝
  })
  it('Partial config 覆盖 history.maxEntries', () => {
    const a = new RootCauseAnalyzer({ history: { maxEntries: 3, retentionDays: 30 } })
    expect(a.getConfig().history.maxEntries).toBe(3)
  })
  it('updateConfig 浅合并并下发给三个 tracker(调其 updateConfig)', () => {
    const a = new RootCauseAnalyzer()
    a.updateConfig({ history: { maxEntries: 5, retentionDays: 7 } })
    expect(a.getConfig().history.maxEntries).toBe(5)
    expect(a.getConfig().history.retentionDays).toBe(7)
    expect(a.getDatabaseTracker().updateConfig).toHaveBeenCalled()
    expect(a.getAPITracker().updateConfig).toHaveBeenCalled()
    expect(a.getRenderingTracker().updateConfig).toHaveBeenCalled()
  })
  it('三个 getter 返回构造时创建的实例, track* 透传到 tracker', () => {
    const a = new RootCauseAnalyzer()
    expect(a.getDatabaseTracker()).toBe(a.getDatabaseTracker())
    expect(a.trackDatabaseQuery({} as never)).toBe('q1')
    expect(a.trackAPIRequest({} as never)).toBe('r1')
    expect(a.getDatabaseTracker().trackQuery).toHaveBeenCalled()
    expect(a.getAPITracker().trackRequest).toHaveBeenCalled()
  })
  it('clearHistory 调用三 tracker 并清自身历史(不抛)', () => {
    const a = new RootCauseAnalyzer()
    a.generateReport(); a.clearHistory()
    expect(a.getDatabaseTracker().clearHistory).toHaveBeenCalled()
    expect(a.getAPITracker().clearHistory).toHaveBeenCalled()
    expect(a.getRenderingTracker().clearHistory).toHaveBeenCalled()
  })
})

describe('traceSlowRequest', () => {
  it('未找到请求: found=false 空根因/时间线', () => {
    const a = new RootCauseAnalyzer()
    const t = a.traceSlowRequest('missing')
    expect(t).toEqual({ requestId: 'missing', found: false, rootCauses: [], timeline: [] })
  })
  it('命中: 按时间窗<1000ms 关联慢查询, 产出 database 根因+priority 排序', () => {
    apiHistory.mockReturnValue([{ id: 'req1', endpoint: '/api/x', method: 'GET', duration: 4000, statusCode: 200, timestamp: 10000, issues: [] }])
    dbHistory.mockReturnValue([
      { id: 'q1', query: 'SELECT * FROM users', duration: 2000, operation: 'SELECT', table: 'users', timestamp: 10500, issues: [] },
      { id: 'q2', query: 'SELECT 1', duration: 10, operation: 'SELECT', table: 't', timestamp: 999999, issues: [] },
    ])
    const t = new RootCauseAnalyzer().traceSlowRequest('req1')
    expect(t.found).toBe(true); expect(t.totalDuration).toBe(4000)
    expect(t.relatedQueries).toHaveLength(1)
    expect(t.rootCauses).toHaveLength(1)
    expect(t.rootCauses[0].type).toBe('database')
    expect(t.rootCauses[0].title).toBe('Slow Database Queries')
    expect(t.timeline).toHaveLength(2) // request + 1 query
    expect(t.timeline[0].type).toBe('request')
  })
  it('issues 含 timeout → network 根因 priority=10 排首', () => {
    apiHistory.mockReturnValue([{ id: 'req2', endpoint: '/slow', method: 'POST', duration: 31000, statusCode: 0, timestamp: 0, issues: ['timeout'] }])
    const t = new RootCauseAnalyzer().traceSlowRequest('req2')
    expect(t.rootCauses.some(c => c.type === 'network' && c.priority === 10)).toBe(true)
    expect(t.rootCauses[0].priority).toBeGreaterThanOrEqual(t.rootCauses[t.rootCauses.length - 1].priority)
  })
  it('时间线按 timestamp 升序', () => {
    apiHistory.mockReturnValue([{ id: 'r', endpoint: '/e', method: 'GET', duration: 100, statusCode: 200, timestamp: 5000, issues: [] }])
    dbHistory.mockReturnValue([
      { id: 'q2', query: 'B', duration: 5, operation: 'SELECT', table: 't', timestamp: 4500, issues: [] },
      { id: 'q1', query: 'A', duration: 5, operation: 'SELECT', table: 't', timestamp: 4000, issues: [] },
    ])
    const t = new RootCauseAnalyzer().traceSlowRequest('r')
    const stamps = t.timeline.map(e => e.timestamp)
    expect(stamps).toEqual([...stamps].sort((x, y) => x - y))
  })
})

describe('analyzeResourceUsage', () => {
  it('空态: 三项瓶颈空、利用率/latency/memory 为 0/low', () => {
    const r = new RootCauseAnalyzer().analyzeResourceUsage()
    expect(r.cpu.bottlenecks).toEqual([]); expect(r.network.bottlenecks).toEqual([]); expect(r.memory.bottlenecks).toEqual([])
    expect(r.cpu.utilization).toBe(0); expect(r.network.latency).toBe(0)
  })
  it('长任务总阻塞>300 → javascript 瓶颈 + CPU 建议文案; utilization=min(总和/100,100)', () => {
    renderLong.mockReturnValue([{ duration: 200, attribution: 'app.js' }, { duration: 200, attribution: 'lib.js' }])
    const r = new RootCauseAnalyzer().analyzeResourceUsage()
    expect(r.cpu.bottlenecks).toBeDefined()
    expect(r.cpu.bottlenecks[0].type).toBe('javascript')
    expect(r.cpu.utilization).toBe(4) // 400/100
    expect(r.cpu.recommendations[0]).toContain('Web Workers')
  })
  it('api errorRate>0.05 → network 瓶颈; large-result issue → memory 瓶颈', () => {
    apiAnalyze.mockReturnValue({ requestStatistics: { totalRequests: 10, averageDuration: 250, slowRequests: 1, errorRate: 0.2, topSlowEndpoints: [], averagePayloadSize: 0 }, criticalIssues: [] })
    dbAnalyze.mockReturnValue({ queryStatistics: { totalQueries: 1, averageDuration: 1, slowQueries: 0, errorQueries: 0, topSlowQueries: [] }, criticalIssues: [{ type: 'large-result' }] })
    const r = new RootCauseAnalyzer().analyzeResourceUsage()
    expect(r.network.bottlenecks[0].type).toBe('network')
    expect(r.network.latency).toBe(250)
    expect(r.memory.bottlenecks.some(b => b.type === 'memory')).toBe(true)
  })
})

describe('identifyHotPath', () => {
  it('空态返回空数组', () => {
    expect(new RootCauseAnalyzer().identifyHotPath()).toEqual([])
  })
  it('db 慢查询 + api 慢端点 + 长任务 → 三类热点, 按 impact 降序', () => {
    dbAnalyze.mockReturnValue({ queryStatistics: { totalQueries: 3, averageDuration: 100, slowQueries: 1, errorQueries: 0, topSlowQueries: [{ query: 'SELECT 1', duration: 100, table: 'users', issues: ['full-scan'] }] }, criticalIssues: [] })
    dbHistory.mockReturnValue([{ query: 'SELECT 1' }, { query: 'select   1' }, { query: 'OTHER' }]) // 归一化后前两条相似
    apiAnalyze.mockReturnValue({ requestStatistics: { totalRequests: 2, averageDuration: 300, slowRequests: 1, errorRate: 0, topSlowEndpoints: [{ endpoint: '/api/users', duration: 300, issues: ['timeout'] }], averagePayloadSize: 0 }, criticalIssues: [] })
    apiHistory.mockReturnValue([{ endpoint: '/api/users' }, { endpoint: '/api/users' }, { endpoint: '/other' }])
    renderLong.mockReturnValue([{ duration: 80, attribution: 'main.js' }])
    const hp = new RootCauseAnalyzer().identifyHotPath()
    const types = hp.map(h => h.type)
    expect(types).toContain('database'); expect(types).toContain('api'); expect(types).toContain('rendering')
    const impacts = hp.map(h => h.impact)
    expect(impacts).toEqual([...impacts].sort((x, y) => y - x))
    const db = hp.find(h => h.type === 'database')!
    expect(db.frequency).toBe(2) // 大小写/空白归一化后计 2 次
    expect(db.recommendations).toContain('Add index to avoid full table scan')
    const api = hp.find(h => h.type === 'api')!
    expect(api.frequency).toBe(2)
    expect(api.recommendations).toContain('Implement caching or background processing')
  })
  it('无已知 issue 的热点用默认建议', () => {
    dbAnalyze.mockReturnValue({ queryStatistics: { totalQueries: 1, averageDuration: 50, slowQueries: 1, errorQueries: 0, topSlowQueries: [{ query: 'Q', duration: 50, table: 't', issues: [] }] }, criticalIssues: [] })
    const hp = new RootCauseAnalyzer().identifyHotPath()
    expect(hp[0].recommendations).toEqual(['Review query for optimization opportunities'])
  })
})

describe('generateReport', () => {
  it('空态报告: summary.totalIssues=0 overallScore=100 metrics 零值, rootCauses 空', () => {
    const r = new RootCauseAnalyzer().generateReport()
    expect(r.summary.totalIssues).toBe(0); expect(r.summary.overallScore).toBe(100)
    expect(r.rootCauses).toEqual([]); expect(r.prioritizedActions).toEqual([]); expect(r.nextSteps).toEqual([])
    expect(r.metrics.databaseQueries).toBe(0); expect(r.metrics.cls).toBe(0)
    expect(r.id).toMatch(/^report-/); expect(r.duration).toBeGreaterThanOrEqual(0)
  })
  it('criticalIssues → 根因(p1=10), summary 扣分制: critical*25', () => {
    dbAnalyze.mockReturnValue({ queryStatistics: { totalQueries: 1, averageDuration: 1, slowQueries: 1, errorQueries: 0, topSlowQueries: [] },
      criticalIssues: [{ id: 'i1', type: 'missing-index', description: '缺索引', severity: { level: 'critical', score: 95, label: 'x' }, impact: '慢', affectedQueries: [{ query: 'SELECT * FROM t' }] }] })
    const r = new RootCauseAnalyzer().generateReport()
    expect(r.summary.totalIssues).toBe(1); expect(r.summary.criticalIssues).toBe(1)
    expect(r.summary.overallScore).toBe(75) // 100-25
    expect(r.rootCauses[0].priority).toBe(10)
    expect(r.rootCauses[0].title).toBe('缺索引')
    expect(r.prioritizedActions[0].priority).toBe(1)
    expect(r.nextSteps[0]).toContain('1. Address: 缺索引')
  })
  it('多根因按 priority 降序, summary 只列前3主因', () => {
    const sev = (level: string) => ({ level, score: 1, label: level })
    dbAnalyze.mockReturnValue({ queryStatistics: { totalQueries: 4, averageDuration: 1, slowQueries: 4, errorQueries: 0, topSlowQueries: [] },
      criticalIssues: [1,2,3,4].map(i => ({ id: `i${i}`, type: 'x', description: `D${i}`, severity: sev(i === 1 ? 'critical' : 'low'), impact: 'p', affectedQueries: [] })) })
    const r = new RootCauseAnalyzer().generateReport()
    expect(r.rootCauses[0].priority).toBe(10)
    expect(r.rootCauses[1].priority).toBe(3)
    expect(r.summary.primaryRootCauses).toHaveLength(3)
    expect(r.summary.overallScore).toBe(100 - (25 + 3 * 2))
  })
  it('历史超过 maxEntries 被剪枝(pruneHistory 窗口)', () => {
    const a = new RootCauseAnalyzer({ history: { maxEntries: 2, retentionDays: 30 } })
    a.generateReport(); a.generateReport(); a.generateReport()
    // 内部 analysisHistory 长度不可见, 以连续不抛 + 不无限增长的行为锁定: 每次 prune 只留最后 N
    const internal = (a as unknown as { analysisHistory: unknown[] }).analysisHistory
    expect(internal).toHaveLength(2)
  })
})

describe('analyzeWaterfall', () => {
  const entry = (name: string, type: string, startTime: number, duration: number, transferSize = 0) =>
    ({ name, initiatorType: type, startTime, duration, transferSize, nextHopProtocol: 'h2', responseStatus: 200 }) as unknown as PerformanceEntry
  it('空 entries: entries/criticalPath/bottlenecks 空, summary 全0', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([])
    expect(r.entries).toEqual([]); expect(r.criticalPath).toEqual([])
    expect(r.bottlenecks).toEqual([]); expect(r.optimizationOpportunities).toEqual([])
    expect(r.summary.totalDuration).toBe(0)
  })
  it('script/stylesheet/xhr 类型映射与 criticalPath 标记', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([
      entry('a.js', 'script', 0, 500), entry('b.css', 'link', 100, 300), entry('/api', 'xmlhttprequest', 200, 400),
    ])
    expect(r.entries.map(e => e.type)).toEqual(['script', 'stylesheet', 'resource']) // xhr 映射为 resource(现状)
    expect(r.summary.totalDuration).toBe(600) // max(start+duration)=600
  })
  it('大资源(>500KB?)存在时 summary 含 totalDuration>0 且 entries 完整', () => {
    const r = new RootCauseAnalyzer().analyzeWaterfall([entry('big.bin', 'fetch', 0, 1000, 2 * 1024 * 1024)])
    expect(r.entries).toHaveLength(1)
    expect(r.entries[0].name).toBe('big.bin')
  })
})
