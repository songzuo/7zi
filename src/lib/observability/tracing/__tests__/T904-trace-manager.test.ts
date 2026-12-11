/**
 * T904 — R171-B TraceManager 直测（锁定现状 / 补零覆盖分支）
 *
 * 真实 import 被测模块，不 mock 任何内部依赖。
 *
 * 本文件锁定的现状怪癖（断言即锁现状；发现问题写报告，不改源码）：
 * 1. injectContext('w3c') 写 tracestate 的分支不可达：getContext() 永远不填
 *    baggage，所以 tracestate 永远不会被注入（现状死代码）。
 * 2. injectContext('b3') 的 X-B3-ParentSpanId 分支实际不可达：
 *    getContext() 返回的 parentSpanId 来自 spanStack 顶端的 span，
 *    而该 span 的 parentSpanId 只有在嵌套 span 时才非空 —— 顶层 span 时为空。
 * 3. extractContext 解析 traceparent 时 traceFlags 用 parseInt(parts[3], 16)：
 *    '01' -> 1，'00' -> 0（sampled=false）；缺 parts[3] 时 traceFlags 兜底为 1
 *    但 sampled 为 false（两者可以不一致）。
 * 4. extractContext 优先 W3C，其次 B3，最后 Sentry；W3C 分段数 < 3 时会
 *    继续往下走 B3/Sentry（不是直接返回 undefined）。
 * 5. probabilistic 采样的 rate=0 -> 完全不采；rate 未配置(undefined/null) -> 全采；
 *    rate>=1 -> 全采；0<rate<1 走 hashString(traceId) % 100 < rate*100。
 * 6. ratelimit 采样：maxTracesPerSecond 未配置(0/undefined) -> 恒真（全采）；
 *    按 Date.now() 的整秒分桶，桶满后该秒内后续请求全被拒。
 * 7. pruneRateLimiter 只保留最近 60 秒的桶（更早的桶被删）。
 * 8. endSpan 在没有活跃 trace 时静默返回（不抛错）。
 * 9. withSpan / withSpanSync 在拿不到 span（无活跃 trace）时直接执行 fn()，
 *    不产生 span、不抛错。
 * 10. setAttribute 对字符串值走 redactString 脱敏，数字/布尔原样保留。
 * 11. recordException 对非 Error 值：exception.type = 'Unknown'，stacktrace = ''。
 * 12. endTrace 对没有根 span 的 trace，rootSpanName 兜底为 'unknown'。
 * 13. queryTraces 的 timeRange 过滤要求 startTime >= start 且 endTime <= end。
 * 14. queryTraces 分页：先 offset 切片再 limit 切片（offset 在前）。
 * 15. getStats().activeSpans 统计的是活跃 trace 里的 span 总数（含根 span）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  TraceManager,
  getTraceManager,
  initTraceManager,
} from '@/lib/observability/tracing/TraceManager'
import { SpanKind, SpanStatusCode } from '@/lib/observability/types'

describe('TraceManager —— 采样策略分支', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('probabilistic: rate=0 时一条都不采', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'probabilistic', rate: 0 },
    })
    const id = tm.startTrace('op')
    expect(tm.getStats().activeTraces).toBe(0)
    expect(tm.getTraceId()).toBeUndefined()
    expect(id).toBeTruthy()
  })

  it('probabilistic: rate 未配置（undefined）时全采', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'probabilistic' },
    })
    tm.startTrace('op')
    expect(tm.getStats().activeTraces).toBe(1)
  })

  it('probabilistic: rate>=1 时全采', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'probabilistic', rate: 1 },
    })
    tm.startTrace('op')
    tm.endTrace()
    tm.startTrace('op2')
    expect(tm.getStats().activeTraces).toBe(1)
  })

  it('probabilistic: rate=0.5 时同一个 traceId 的采样结果稳定（hash 决定）', () => {
    const mk = () =>
      new TraceManager({
        serviceName: 's',
        samplingStrategy: { type: 'probabilistic', rate: 0.5 },
      })
    // 同一个 traceId 在两个独立 manager 上结果一致
    const a1 = mk()
    a1.startTrace('op', { traceId: 'stable-id' })
    const b1 = mk()
    b1.startTrace('op', { traceId: 'stable-id' })
    expect(a1.getStats().activeTraces).toBe(b1.getStats().activeTraces)
    // 一批 traceId 里既有采到也有没采到（hashString 决定，非随机）
    const results = Array.from({ length: 20 }, (_, i) => {
      const x = mk()
      x.startTrace('op', { traceId: `probe-${i}` })
      return x.getStats().activeTraces === 1
    })
    expect(results.some(Boolean)).toBe(true)
    expect(results.some((r) => !r)).toBe(true)
  })

  it('ratelimit: maxTracesPerSecond 未配置时恒真（全采）', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'ratelimit' },
    })
    for (let i = 0; i < 10; i++) tm.startTrace('op')
    expect(tm.getStats().activeTraces).toBe(10)
  })

  it('ratelimit: 同一秒内超过上限的请求被拒（桶满）', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'ratelimit', maxTracesPerSecond: 2 },
    })
    tm.startTrace('op1')
    tm.endTrace()
    tm.startTrace('op2')
    tm.endTrace()
    tm.startTrace('op3')
    tm.endTrace()
    expect(tm.getStats().completedTraces).toBe(2)
  })

  it('ratelimit: 跨到下一秒后重新放行', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'ratelimit', maxTracesPerSecond: 1 },
    })
    tm.startTrace('op1')
    tm.endTrace()
    tm.startTrace('op2')
    tm.endTrace()
    expect(tm.getStats().completedTraces).toBe(1)
    vi.setSystemTime(1_700_000_001_000)
    tm.startTrace('op3')
    tm.endTrace()
    expect(tm.getStats().completedTraces).toBe(2)
  })

  it('unknown 采样类型走 default 分支 -> 全采', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'weird' } as unknown as { type: 'always' },
    })
    tm.startTrace('op')
    expect(tm.getStats().activeTraces).toBe(1)
  })

  it('never 采样：一条都不采，但仍然返回 traceId', () => {
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'never' },
    })
    const id = tm.startTrace('op')
    expect(id).toBeTruthy()
    expect(tm.getStats().activeTraces).toBe(0)
    expect(tm.getTraceId()).toBeUndefined()
  })

  it('always 采样（默认策略）：全采', () => {
    const tm = new TraceManager({ serviceName: 's' })
    tm.startTrace('op')
    expect(tm.getStats().activeTraces).toBe(1)
  })

  it('pruneRateLimiter 会删掉 60 秒前的速率分桶', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    const tm = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'ratelimit', maxTracesPerSecond: 1 },
    })
    tm.startTrace('op1')
    tm.endTrace()
    // 内部 rateLimiter 里已有当前秒的桶
    const internal = tm as unknown as { rateLimiter: Map<string, number[]> }
    expect(internal.rateLimiter.size).toBe(1)
    // 推进 120 秒后再采一次 -> 旧的桶应被 prune 掉
    vi.setSystemTime(1_700_000_120_000)
    tm.startTrace('op2')
    tm.endTrace()
    expect(internal.rateLimiter.size).toBe(1)
  })
})

describe('TraceManager —— endSpan / withSpan 的空路径', () => {
  let tm: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    tm = new TraceManager({ serviceName: 's' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('endSpan 在没有活跃 trace 时静默返回', () => {
    expect(() => tm.endSpan('some-span-id')).not.toThrow()
  })

  it('endSpan 传不存在的 spanId 时静默返回', () => {
    tm.startTrace('op')
    expect(() => tm.endSpan('nonexistent')).not.toThrow()
  })

  it('withSpan 在没有活跃 trace 时直接执行 fn（不产生 span）', async () => {
    const fn = vi.fn().mockResolvedValue('done')
    await expect(tm.withSpan('child', fn)).resolves.toBe('done')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(tm.getStats().activeSpans).toBe(0)
  })

  it('withSpanSync 在没有活跃 trace 时直接执行 fn', () => {
    const fn = vi.fn().mockReturnValue(42)
    expect(tm.withSpanSync('child', fn)).toBe(42)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('withSpan 正常路径：fn 返回值透传，span 标 OK 并出栈', async () => {
    tm.startTrace('op')
    const fn = vi.fn().mockResolvedValue('ok-value')
    await expect(tm.withSpan('child', fn)).resolves.toBe('ok-value')
    const trace = tm.endTrace()
    const child = trace!.spans.find(s => s.name === 'child')
    expect(child!.status.code).toBe(SpanStatusCode.OK)
    expect(child!.status.message).toBeUndefined()
  })

  it('withSpanSync 正常路径：fn 返回值透传，span 标 OK', () => {
    tm.startTrace('op')
    expect(
      tm.withSpanSync('child', () => 'sync-ok')
    ).toBe('sync-ok')
    const trace = tm.endTrace()
    const child = trace!.spans.find(s => s.name === 'child')
    expect(child!.status.code).toBe(SpanStatusCode.OK)
  })

  it('withSpan 抛错时 span 标 ERROR 并补 exception 事件后继续抛出', async () => {
    tm.startTrace('op')
    const boom = new Error('boom')
    await expect(
      tm.withSpan('child', async () => {
        throw boom
      })
    ).rejects.toBe(boom)
    // 出错的子 span 已被 endSpan 从栈上弹出，从 trace 的 span 列表里找它
    const trace = tm.endTrace()
    const child = trace!.spans.find(s => s.name === 'child')
    expect(child).toBeDefined()
    expect(child!.status.code).toBe(SpanStatusCode.ERROR)
    expect(child!.status.message).toBe('boom')
    expect(child!.events.some(e => e.name === 'exception')).toBe(true)
  })

  it('withSpanSync 抛错时 span 标 ERROR 后继续抛出', () => {
    tm.startTrace('op')
    expect(() =>
      tm.withSpanSync('child', () => {
        throw new Error('sync-boom')
      })
    ).toThrow('sync-boom')
    const trace = tm.endTrace()
    const child = trace!.spans.find(s => s.name === 'child')
    expect(child!.status.code).toBe(SpanStatusCode.ERROR)
  })
})

describe('TraceManager —— 属性脱敏与异常记录', () => {
  let tm: TraceManager
  let span: NonNullable<ReturnType<TraceManager['startSpan']>>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    tm = new TraceManager({ serviceName: 's' })
    tm.startTrace('op')
    span = tm.startSpan('child')!
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('setAttribute 对字符串走 redactString 脱敏', () => {
    tm.setAttribute(span, 'http.authorization', 'Bearer secret-token-value')
    expect(span.attributes['http.authorization']).not.toContain('secret-token-value')
  })

  it('setAttribute 对数字 / 布尔原样保留', () => {
    tm.setAttribute(span, 'http.status_code', 200)
    tm.setAttribute(span, 'cached', true)
    expect(span.attributes['http.status_code']).toBe(200)
    expect(span.attributes['cached']).toBe(true)
  })

  it('recordException 对非 Error 值：type=Unknown、stacktrace 为空串', () => {
    tm.recordException(span, 'plain-string')
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.status.message).toBe('plain-string')
    const ev = span.events.find(e => e.name === 'exception')
    expect(ev?.attributes?.['exception.type']).toBe('Unknown')
    expect(ev?.attributes?.['exception.stacktrace']).toBe('')
  })

  it('recordException 对 Error 值：type 是构造函数名', () => {
    tm.recordException(span, new TypeError('bad type'))
    const ev = span.events.find(e => e.name === 'exception')
    expect(ev?.attributes?.['exception.type']).toBe('TypeError')
    expect(ev?.attributes?.['exception.message']).toBe('bad type')
  })

  it('addEvent 写入带时间戳的事件', () => {
    tm.addEvent(span, 'custom', { k: 'v' })
    expect(span.events).toHaveLength(1)
    expect(span.events[0].name).toBe('custom')
    expect(span.events[0].timestamp).toBe(1_700_000_000_000)
  })

  it('setStatus 直接覆盖 span 状态', () => {
    tm.setStatus(span, { code: SpanStatusCode.OK })
    expect(span.status.code).toBe(SpanStatusCode.OK)
  })
})

describe('TraceManager —— context 注入与提取', () => {
  let tm: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    tm = new TraceManager({ serviceName: 's' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('injectContext 无活跃 trace 时原样返回 headers', () => {
    const headers = { existing: 'v' }
    expect(tm.injectContext(headers)).toBe(headers)
    expect(headers).toEqual({ existing: 'v' })
  })

  it('injectContext w3c 写入 traceparent', () => {
    tm.startTrace('op')
    const headers = tm.injectContext({}, 'w3c')
    expect(headers['traceparent']).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  })

  it('injectContext w3c 不写 tracestate（baggage 分支不可达，现状死代码）', () => {
    tm.startTrace('op')
    const headers = tm.injectContext({}, 'w3c')
    expect(headers['tracestate']).toBeUndefined()
  })

  it('injectContext b3 写入 trace/span/sampled', () => {
    tm.startTrace('op')
    const headers = tm.injectContext({}, 'b3')
    expect(headers['X-B3-Sampled']).toBe('1')
    expect(headers['X-B3-TraceId']).toBeTruthy()
    expect(headers['X-B3-SpanId']).toBeTruthy()
  })

  it('injectContext b3 顶层 span 不写 X-B3-ParentSpanId（顶层无父）', () => {
    tm.startTrace('op')
    const headers = tm.injectContext({}, 'b3')
    expect(headers['X-B3-ParentSpanId']).toBeUndefined()
  })

  it('injectContext sentry 写入 sentry-trace', () => {
    tm.startTrace('op')
    const headers = tm.injectContext({}, 'sentry')
    expect(headers['sentry-trace']).toMatch(/-1$/)
  })

  it('extractContext 解析 traceparent：sampled=true 且 traceFlags=1', () => {
    const ctx = tm.extractContext({ traceparent: '00-abc123-def456-01' })
    expect(ctx?.traceId).toBe('abc123')
    expect(ctx?.spanId).toBe('def456')
    expect(ctx?.sampled).toBe(true)
    expect(ctx?.traceFlags).toBe(1)
  })

  it('extractContext 解析 traceparent flags=00：sampled=false 但 traceFlags=0', () => {
    const ctx = tm.extractContext({ traceparent: '00-abc123-def456-00' })
    expect(ctx?.sampled).toBe(false)
    expect(ctx?.traceFlags).toBe(0)
  })

  it('extractContext traceparent 缺 flags 段：sampled=false 但 traceFlags 兜底为 1', () => {
    const ctx = tm.extractContext({ traceparent: '00-abc123-def456' })
    expect(ctx?.sampled).toBe(false)
    expect(ctx?.traceFlags).toBe(1)
  })

  it('extractContext 接受小写 Traceparent 键名', () => {
    const ctx = tm.extractContext({ Traceparent: '00-abc123-def456-01' })
    expect(ctx?.traceId).toBe('abc123')
  })

  it('extractContext W3C 分段不足 3 时继续尝试 B3', () => {
    const ctx = tm.extractContext({
      traceparent: '00-abc',
      'X-B3-TraceId': 'b3trace',
      'X-B3-SpanId': 'b3span',
    })
    expect(ctx?.traceId).toBe('b3trace')
    expect(ctx?.spanId).toBe('b3span')
  })

  it('extractContext B3 需要 traceId 与 spanId 同时存在', () => {
    const only = tm.extractContext({ 'X-B3-TraceId': 'b3trace' })
    expect(only).toBeUndefined()
  })

  it('extractContext B3 接受小写键名并解析 sampled', () => {
    const ctx = tm.extractContext({
      'x-b3-traceid': 'b3trace',
      'x-b3-spanid': 'b3span',
      'x-b3-sampled': '1',
    })
    expect(ctx?.sampled).toBe(true)
  })

  it('extractContext Sentry 解析 sentry-trace', () => {
    const ctx = tm.extractContext({ 'sentry-trace': 'traceid-spanid-1' })
    expect(ctx?.traceId).toBe('traceid')
    expect(ctx?.spanId).toBe('spanid')
    expect(ctx?.sampled).toBe(true)
  })

  it('extractContext Sentry 分段不足 2 时返回 undefined', () => {
    expect(tm.extractContext({ 'sentry-trace': 'onlyone' })).toBeUndefined()
  })

  it('extractContext 没有任何头时返回 undefined', () => {
    expect(tm.extractContext({})).toBeUndefined()
  })

  it('restoreFromContext 用给定 traceId 开一条 restored-trace', () => {
    const id = tm.restoreFromContext({
      traceId: 'restored-1',
      spanId: 'span-1',
      sampled: true,
      traceFlags: 1,
    })
    expect(id).toBe('restored-1')
    expect(tm.getTraceId()).toBe('restored-1')
    const trace = tm.endTrace()
    expect(trace?.rootSpanName).toBe('restored-trace')
  })
})

describe('TraceManager —— 查询与统计', () => {
  let tm: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
    tm = new TraceManager({ serviceName: 's' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('queryTraces 的 timeRange 用 Date 对象过滤', () => {
    tm.startTrace('op')
    tm.endTrace()
    const inside = tm.queryTraces({
      timeRange: { start: new Date(1_699_999_000_000), end: new Date(1_700_000_100_000) },
    })
    expect(inside).toHaveLength(1)
  })

  it('queryTraces 的 timeRange 用 number 过滤同样生效', () => {
    tm.startTrace('op')
    tm.endTrace()
    expect(
      tm.queryTraces({ timeRange: { start: 1_699_999_000_000, end: 1_700_000_100_000 } })
    ).toHaveLength(1)
  })

  it('queryTraces 的 timeRange 排除了区间外的 trace', () => {
    tm.startTrace('op')
    tm.endTrace()
    expect(
      tm.queryTraces({ timeRange: { start: 1_800_000_000_000, end: 1_800_000_100_000 } })
    ).toHaveLength(0)
  })

  it('queryTraces 先 offset 再 limit', () => {
    for (let i = 0; i < 5; i++) {
      tm.startTrace(`op-${i}`)
      tm.endTrace()
    }
    const all = tm.queryTraces({})
    expect(all).toHaveLength(5)
    const paged = tm.queryTraces({ offset: 1, limit: 2 })
    expect(paged).toHaveLength(2)
    expect(paged[0].traceId).toBe(all[1].traceId)
  })

  it('endTrace 的 rootSpanName 在根 span 缺失时兜底为 unknown', () => {
    tm.startTrace('op')
    // 直接把内部活跃 trace 的根 span 删掉，模拟根 span 缺失
    const internal = tm as unknown as {
      activeTraces: Map<string, { spans: Map<string, unknown>; rootSpanId: string }>
    }
    const active = internal.activeTraces.get(tm.getTraceId()!)!
    active.spans.delete(active.rootSpanId)
    const trace = tm.endTrace()
    expect(trace?.rootSpanName).toBe('unknown')
  })

  it('getStats 统计活跃 trace 里的 span 总数（含根 span）', () => {
    tm.startTrace('op')
    tm.startSpan('c1')
    tm.startSpan('c2')
    const stats = tm.getStats()
    expect(stats.activeTraces).toBe(1)
    expect(stats.activeSpans).toBe(3)
    expect(stats.completedTraces).toBe(0)
  })

  it('endTrace 后 completedTraces 计数 +1、activeTraces 归 0', () => {
    tm.startTrace('op')
    tm.endTrace()
    const stats = tm.getStats()
    expect(stats.activeTraces).toBe(0)
    expect(stats.completedTraces).toBe(1)
  })

  it('endTrace 传不存在的 traceId 时返回 undefined', () => {
    expect(tm.endTrace('no-such-trace')).toBeUndefined()
  })

  it('endTrace 不传 traceId 且没有当前 trace 时返回 undefined', () => {
    expect(tm.endTrace()).toBeUndefined()
  })

  it('clear 清空活跃与已完成 trace', () => {
    tm.startTrace('op')
    tm.endTrace()
    tm.clear()
    const stats = tm.getStats()
    expect(stats.activeTraces).toBe(0)
    expect(stats.completedTraces).toBe(0)
    expect(tm.getTraceId()).toBeUndefined()
  })

  it('maxTracesInMemory 超限后淘汰最旧的已完成 trace', () => {
    const small = new TraceManager({ serviceName: 's', maxTracesInMemory: 2 })
    small.startTrace('t1')
    small.endTrace()
    small.startTrace('t2')
    small.endTrace()
    small.startTrace('t3')
    small.endTrace()
    expect(small.getStats().completedTraces).toBe(2)
    expect(small.getTrace(small.getTraceId() ?? '')).toBeUndefined()
  })

  it('maxSpansPerTrace 超限时 startSpan 返回 undefined 并 console.warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const small = new TraceManager({ serviceName: 's', maxSpansPerTrace: 1 })
    small.startTrace('op') // 根 span 已占 1 个
    expect(small.startSpan('c1')).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('getTrace 查不到时返回 undefined', () => {
    expect(tm.getTrace('nope')).toBeUndefined()
  })

  it('queryTraces 按 traceId 过滤', () => {
    tm.startTrace('op', { traceId: 'tid-A' })
    tm.endTrace()
    tm.startTrace('op', { traceId: 'tid-B' })
    tm.endTrace()
    expect(tm.queryTraces({ traceId: 'tid-A' })).toHaveLength(1)
  })

  it('queryTraces 按 traceIds 数组过滤（取交集）', () => {
    tm.startTrace('op', { traceId: 'tid-A' })
    tm.endTrace()
    tm.startTrace('op', { traceId: 'tid-B' })
    tm.endTrace()
    expect(tm.queryTraces({ traceIds: ['tid-A', 'tid-B'] })).toHaveLength(2)
    expect(tm.queryTraces({ traceIds: ['tid-A'] })).toHaveLength(1)
  })

  it('queryTraces 按 operationName（rootSpanName）过滤', () => {
    tm.startTrace('root-op')
    tm.endTrace()
    tm.startTrace('other-op')
    tm.endTrace()
    expect(tm.queryTraces({ operationName: 'root-op' })).toHaveLength(1)
  })

  it('queryTraces 按 serviceName（span 的 service.name 属性）过滤', () => {
    tm.startTrace('op', { attributes: { 'service.name': 'svc-x' } })
    tm.endTrace()
    tm.startTrace('op')
    tm.endTrace()
    expect(tm.queryTraces({ serviceName: 'svc-x' })).toHaveLength(1)
  })

  it('queryTraces 按 minDuration / maxDuration 过滤', () => {
    tm.startTrace('op')
    vi.advanceTimersByTime(50)
    tm.endTrace()
    tm.startTrace('op2')
    vi.advanceTimersByTime(500)
    tm.endTrace()
    const all = tm.queryTraces({})
    expect(all).toHaveLength(2)
    expect(tm.queryTraces({ minDuration: 400 })).toHaveLength(1)
    expect(tm.queryTraces({ maxDuration: 100 })).toHaveLength(1)
  })

  it('queryTraces 按 status 过滤（SpanStatusCode 数值）', () => {
    tm.startTrace('op')
    tm.endTrace()
    expect(tm.queryTraces({ status: SpanStatusCode.ERROR })).toHaveLength(0)
    expect(tm.queryTraces({ status: SpanStatusCode.OK })).toHaveLength(1)
  })

  it('queryTraces 按 hasErrors 过滤', () => {
    tm.startTrace('op')
    tm.endTrace()
    expect(tm.queryTraces({ hasErrors: false })).toHaveLength(1)
    expect(tm.queryTraces({ hasErrors: true })).toHaveLength(0)
  })

  it('queryTraces 的 tags 过滤不生效（TraceFilter.tags 未被实现使用）', () => {
    tm.startTrace('op', { attributes: { region: 'cn' } })
    tm.endTrace()
    tm.startTrace('op2')
    tm.endTrace()
    // 现状：tags 被忽略，两条都返回
    expect(tm.queryTraces({ tags: { region: 'cn' } })).toHaveLength(2)
  })

  it('getSpanId 返回当前栈顶 span 的 id', () => {
    tm.startTrace('op')
    const rootSpanId = tm.getSpanId()
    const child = tm.startSpan('child')!
    expect(tm.getSpanId()).toBe(child.spanId)
    expect(rootSpanId).not.toBe(child.spanId)
  })

  it('startSpan 的子 span 挂在栈顶父 span 下（parentSpanId）', () => {
    tm.startTrace('op')
    const root = tm.getActiveSpan()!
    const child = tm.startSpan('child')!
    expect(child.parentSpanId).toBe(root.spanId)
  })

  it('startSpan 支持自定义 kind / attributes / links', () => {
    tm.startTrace('op')
    const child = tm.startSpan('child', {
      kind: SpanKind.CLIENT,
      attributes: { a: 1 },
    })!
    expect(child.kind).toBe(SpanKind.CLIENT)
    expect(child.attributes['a']).toBe(1)
    expect(child.links).toEqual([])
  })
})

describe('TraceManager —— 单例', () => {
  it('getTraceManager 在未初始化时抛错', () => {
    // 默认单例在本文件里未调用过 initTraceManager
    expect(() => getTraceManager()).toThrow(/not initialized/)
  })

  it('initTraceManager 返回实例且 getTraceManager 拿到同一个', () => {
    const instance = initTraceManager({ serviceName: 'singleton-svc' })
    expect(getTraceManager()).toBe(instance)
  })

  it('再次 initTraceManager 会替换默认单例', () => {
    const first = initTraceManager({ serviceName: 'a' })
    const second = initTraceManager({ serviceName: 'b' })
    expect(second).not.toBe(first)
    expect(getTraceManager()).toBe(second)
  })
})
