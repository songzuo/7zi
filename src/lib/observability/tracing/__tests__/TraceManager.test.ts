/**
 * TraceManager 单元测试（零覆盖补测）
 *
 * 覆盖：startTrace/endTrace 生命周期 / startSpan/endSpan / 嵌套 span /
 *       context 注入与提取 / recordException / 查询过滤 / 采样与容量裁剪 / clear。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  TraceManager,
  getTraceManager,
  initTraceManager,
} from '@/lib/observability/tracing/TraceManager'
import { SpanKind, SpanStatusCode } from '@/lib/observability/types'

describe('TraceManager —— trace 生命周期', () => {
  let manager: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    manager = new TraceManager({ serviceName: 'test-svc' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('startTrace 返回 traceId 并创建根 span', () => {
    const traceId = manager.startTrace('root-op')
    expect(traceId).toBeTruthy()
    expect(manager.getTraceId()).toBe(traceId)
    expect(manager.getStats().activeTraces).toBe(1)
    expect(manager.getStats().activeSpans).toBe(1)
  })

  it('startTrace 支持自定义 traceId / attributes / kind', () => {
    const traceId = manager.startTrace('op', {
      traceId: 'fixed-trace',
      attributes: { route: '/api' },
      kind: SpanKind.SERVER,
    })
    expect(traceId).toBe('fixed-trace')
    const ctx = manager.getContext()
    expect(ctx?.traceId).toBe('fixed-trace')
  })

  it('根 span 带 service.name / service.version 属性', () => {
    manager.startTrace('op')
    const span = manager.getActiveSpan()
    expect(span?.attributes['service.name']).toBe('test-svc')
    expect(span?.attributes['service.version']).toBe('1.0.0')
  })

  it('endTrace 返回完整 Trace 对象', () => {
    manager.startTrace('op')
    vi.setSystemTime(1_000_500)
    const trace = manager.endTrace()
    expect(trace?.rootSpanName).toBe('op')
    expect(trace?.spanCount).toBe(1)
    expect(trace?.duration).toBe(500)
    expect(trace?.hasErrors).toBe(false)
    expect(trace?.status).toBe(SpanStatusCode.OK)
  })

  it('endTrace 后追踪进入已完成集合', () => {
    const traceId = manager.startTrace('op')
    manager.endTrace()
    expect(manager.getStats().activeTraces).toBe(0)
    expect(manager.getStats().completedTraces).toBe(1)
    expect(manager.getTrace(traceId)).toBeDefined()
  })

  it('endTrace 无当前追踪时返回 undefined', () => {
    expect(manager.endTrace()).toBeUndefined()
    expect(manager.endTrace('nonexistent')).toBeUndefined()
  })

  it('endTrace 会关闭所有未结束的 span', () => {
    manager.startTrace('op')
    const span = manager.startSpan('child')
    vi.setSystemTime(1_001_000)
    manager.endTrace()
    expect(span?.endTime).toBe(1_001_000)
    expect(span?.duration).toBe(1_001_000 - 1_000_000)
  })

  it('clear 清空活跃与已完成的追踪', () => {
    manager.startTrace('a')
    manager.endTrace()
    manager.startTrace('b')
    manager.clear()
    expect(manager.getStats().activeTraces).toBe(0)
    expect(manager.getStats().completedTraces).toBe(0)
    expect(manager.getTraceId()).toBeUndefined()
  })

  it('completedTraces 超过 maxTracesInMemory 时裁剪最旧的', () => {
    const m = new TraceManager({ serviceName: 's', maxTracesInMemory: 2 })
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      ids.push(m.startTrace(`op-${i}`))
      m.endTrace()
    }
    expect(m.getStats().completedTraces).toBe(2)
    expect(m.getTrace(ids[0])).toBeUndefined()
    expect(m.getTrace(ids[2])).toBeDefined()
  })
})

describe('TraceManager —— span 生命周期', () => {
  let manager: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(2_000_000)
    manager = new TraceManager({ serviceName: 's' })
    manager.startTrace('root')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('startSpan 返回 span，parentSpanId 指向当前栈顶', () => {
    const root = manager.getActiveSpan()
    const child = manager.startSpan('child')
    expect(child?.parentSpanId).toBe(root?.spanId)
    expect(child?.traceId).toBe(manager.getTraceId())
  })

  it('嵌套 span 的 parent 链正确', () => {
    const a = manager.startSpan('a')
    const b = manager.startSpan('b')
    expect(b?.parentSpanId).toBe(a?.spanId)
    const c = manager.startSpan('c')
    expect(c?.parentSpanId).toBe(b?.spanId)
  })

  it('endSpan 设置 endTime / duration 并弹出栈', () => {
    const span = manager.startSpan('child')
    vi.setSystemTime(2_000_250)
    manager.endSpan(span!)
    expect(span?.endTime).toBe(2_000_250)
    expect(span?.duration).toBe(250)
    expect(manager.getActiveSpan()?.name).toBe('root')
  })

  it('endSpan 接受 spanId 字符串', () => {
    const span = manager.startSpan('child')
    manager.endSpan(span!.spanId)
    expect(span?.endTime).toBeDefined()
  })

  it('endSpan 可指定状态', () => {
    const span = manager.startSpan('child')
    manager.endSpan(span!, { code: SpanStatusCode.ERROR, message: 'nope' })
    expect(span?.status.code).toBe(SpanStatusCode.ERROR)
  })

  it('endSpan 对不存在的 span 直接忽略', () => {
    expect(() => manager.endSpan('no-such-span')).not.toThrow()
  })

  it('startSpan 在没有活跃 trace 时返回 undefined', () => {
    const m = new TraceManager({ serviceName: 's' })
    expect(m.startSpan('x')).toBeUndefined()
  })

  it('span 数量超过 maxSpansPerTrace 时返回 undefined 并告警', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const m = new TraceManager({ serviceName: 's', maxSpansPerTrace: 2 })
    m.startTrace('root')
    expect(m.startSpan('s1')).toBeDefined()
    expect(m.startSpan('s2')).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('addEvent 追加事件与属性', () => {
    const span = manager.startSpan('child')!
    manager.addEvent(span, 'evt', { k: 'v' })
    expect(span.events).toHaveLength(1)
    expect(span.events[0].name).toBe('evt')
    expect(span.events[0].attributes).toEqual({ k: 'v' })
  })

  it('setAttribute 对字符串值做脱敏', () => {
    const span = manager.startSpan('child')!
    manager.setAttribute(span, 'http.url', 'https://x/?token=abcdefgh12345')
    expect(span.attributes['http.url']).not.toContain('abcdefgh12345')
  })

  it('setStatus 覆盖 span 状态', () => {
    const span = manager.startSpan('child')!
    manager.setStatus(span, { code: SpanStatusCode.ERROR, message: 'bad' })
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
  })

  it('recordException 设置 ERROR 状态并追加 exception 事件', () => {
    const span = manager.startSpan('child')!
    manager.recordException(span, new Error('kaboom'))
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.events.at(-1)?.name).toBe('exception')
    expect(span.events.at(-1)?.attributes?.['exception.type']).toBe('Error')
    expect(span.events.at(-1)?.attributes?.['exception.message']).toBe('kaboom')
  })

  it('recordException 接受非 Error 值', () => {
    const span = manager.startSpan('child')!
    manager.recordException(span, 'plain string')
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.events.at(-1)?.attributes?.['exception.type']).toBe('Unknown')
  })

  it('withSpan 成功时把 span 标记为 OK', async () => {
    const result = await manager.withSpan('async-op', async () => 42)
    expect(result).toBe(42)
    const trace = manager.endTrace()!
    const span = trace.spans.find(s => s.name === 'async-op')!
    expect(span.status.code).toBe(SpanStatusCode.OK)
  })

  it('withSpan 抛错时标记 ERROR 并记录异常后继续抛出', async () => {
    await expect(
      manager.withSpan('async-op', async () => {
        throw new Error('fail')
      })
    ).rejects.toThrow('fail')
    const trace = manager.endTrace()!
    const span = trace.spans.find(s => s.name === 'async-op')!
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.events.some(e => e.name === 'exception')).toBe(true)
  })

  it('withSpanSync 成功与失败路径', () => {
    expect(manager.withSpanSync('sync-op', () => 'ok')).toBe('ok')
    expect(() =>
      manager.withSpanSync('sync-op', () => {
        throw new Error('sync fail')
      })
    ).toThrow('sync fail')
  })

  it('withSpanSync 在没有 trace 时直接执行函数', () => {
    const m = new TraceManager({ serviceName: 's' })
    expect(m.withSpanSync('x', () => 7)).toBe(7)
  })
})

describe('TraceManager —— context 注入与提取', () => {
  let manager: TraceManager

  beforeEach(() => {
    manager = new TraceManager({ serviceName: 's' })
  })

  it('getContext 无活跃 trace 时返回 undefined', () => {
    expect(manager.getContext()).toBeUndefined()
  })

  it('getContext 返回 traceId / spanId / sampled', () => {
    manager.startTrace('op')
    const ctx = manager.getContext()
    expect(ctx?.sampled).toBe(true)
    expect(ctx?.traceFlags).toBe(1)
    expect(ctx?.spanId).toBe(manager.getSpanId())
  })

  it('injectContext w3c 格式写入 traceparent', () => {
    manager.startTrace('op')
    const headers = manager.injectContext({}, 'w3c')
    expect(headers['traceparent']).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  })

  it('injectContext b3 格式写入 X-B3-* 头', () => {
    manager.startTrace('op')
    const headers = manager.injectContext({}, 'b3')
    expect(headers['X-B3-TraceId']).toBeTruthy()
    expect(headers['X-B3-SpanId']).toBeTruthy()
    expect(headers['X-B3-Sampled']).toBe('1')
  })

  it('injectContext sentry 格式写入 sentry-trace', () => {
    manager.startTrace('op')
    const headers = manager.injectContext({}, 'sentry')
    expect(headers['sentry-trace']).toMatch(/-1$/)
  })

  it('injectContext 无上下文时原样返回 headers', () => {
    const headers = { a: 'b' }
    expect(manager.injectContext(headers, 'w3c')).toEqual({ a: 'b' })
  })

  it('extractContext 解析 w3c traceparent', () => {
    const ctx = manager.extractContext({
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    })
    expect(ctx?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
    expect(ctx?.spanId).toBe('00f067aa0ba902b7')
    expect(ctx?.sampled).toBe(true)
  })

  it('extractContext 解析 b3 头', () => {
    const ctx = manager.extractContext({
      'X-B3-TraceId': 'tid',
      'X-B3-SpanId': 'sid',
      'X-B3-Sampled': '1',
    })
    expect(ctx?.traceId).toBe('tid')
    expect(ctx?.spanId).toBe('sid')
    expect(ctx?.sampled).toBe(true)
  })

  it('extractContext 解析小写 b3 头', () => {
    const ctx = manager.extractContext({
      'x-b3-traceid': 'tid2',
      'x-b3-spanid': 'sid2',
    })
    expect(ctx?.traceId).toBe('tid2')
    expect(ctx?.sampled).toBe(false)
  })

  it('extractContext 解析 sentry-trace', () => {
    const ctx = manager.extractContext({ 'sentry-trace': 'tid-sid-1' })
    expect(ctx?.traceId).toBe('tid')
    expect(ctx?.spanId).toBe('sid')
  })

  it('extractContext 无任何头返回 undefined', () => {
    expect(manager.extractContext({})).toBeUndefined()
  })

  it('restoreFromContext 用外部 traceId 恢复追踪', () => {
    const traceId = manager.restoreFromContext({
      traceId: 'ext-trace',
      spanId: 'ext-span',
    })
    expect(traceId).toBe('ext-trace')
    expect(manager.getTraceId()).toBe('ext-trace')
  })
})

describe('TraceManager —— 查询过滤', () => {
  let manager: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(3_000_000)
    manager = new TraceManager({ serviceName: 'query-svc' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function makeTrace(name: string, duration: number, withError = false) {
    const id = manager.startTrace(name)
    if (withError) {
      const span = manager.startSpan('err')!
      manager.recordException(span, new Error('x'))
    }
    vi.setSystemTime(3_000_000 + duration)
    manager.endTrace()
    return id
  }

  it('queryTraces 按 traceId 过滤', () => {
    const a = makeTrace('a', 10)
    makeTrace('b', 10)
    const out = manager.queryTraces({ traceId: a })
    expect(out).toHaveLength(1)
    expect(out[0].traceId).toBe(a)
  })

  it('queryTraces 按 traceIds 过滤', () => {
    const a = makeTrace('a', 10)
    const b = makeTrace('b', 10)
    makeTrace('c', 10)
    const out = manager.queryTraces({ traceIds: [a, b] })
    expect(out).toHaveLength(2)
  })

  it('queryTraces 按 operationName 过滤', () => {
    makeTrace('alpha', 10)
    makeTrace('beta', 10)
    expect(manager.queryTraces({ operationName: 'beta' })).toHaveLength(1)
  })

  it('queryTraces 按 serviceName 过滤', () => {
    makeTrace('a', 10)
    expect(manager.queryTraces({ serviceName: 'query-svc' })).toHaveLength(1)
    expect(manager.queryTraces({ serviceName: 'other' })).toHaveLength(0)
  })

  it('queryTraces 按 minDuration / maxDuration 过滤', () => {
    makeTrace('fast', 100)
    makeTrace('slow', 5000)
    expect(manager.queryTraces({ minDuration: 1000 })).toHaveLength(1)
    expect(manager.queryTraces({ maxDuration: 1000 })).toHaveLength(1)
  })

  it('queryTraces 按 status 过滤', () => {
    makeTrace('ok', 10)
    makeTrace('bad', 10, true)
    expect(manager.queryTraces({ status: SpanStatusCode.ERROR })).toHaveLength(1)
    expect(manager.queryTraces({ status: SpanStatusCode.OK })).toHaveLength(1)
  })

  it('queryTraces 按 hasErrors 过滤', () => {
    makeTrace('ok', 10)
    makeTrace('bad', 10, true)
    expect(manager.queryTraces({ hasErrors: true })).toHaveLength(1)
    expect(manager.queryTraces({ hasErrors: false })).toHaveLength(1)
  })

  it('queryTraces 支持 offset / limit 分页', () => {
    makeTrace('a', 10)
    makeTrace('b', 10)
    makeTrace('c', 10)
    expect(manager.queryTraces({ limit: 2 })).toHaveLength(2)
    expect(manager.queryTraces({ offset: 2 })).toHaveLength(1)
  })

  it('queryTraces 无过滤条件时返回全部', () => {
    makeTrace('a', 10)
    makeTrace('b', 10)
    expect(manager.queryTraces({})).toHaveLength(2)
  })

  it('getTrace 对不存在的 traceId 返回 undefined', () => {
    expect(manager.getTrace('nope')).toBeUndefined()
  })
})

describe('TraceManager —— 采样策略', () => {
  it('never 策略不创建任何追踪', () => {
    const m = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'never' },
    })
    m.startTrace('op')
    expect(m.getStats().activeTraces).toBe(0)
  })

  it('probabilistic rate=0 表示一条都不采', () => {
    const m = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'probabilistic', rate: 0 },
    })
    for (let i = 0; i < 20; i++) {
      m.startTrace(`op-${i}`)
    }
    expect(m.getStats().activeTraces).toBe(0)
  })

  it('probabilistic rate=1 表示全采', () => {
    const m = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'probabilistic', rate: 1 },
    })
    m.startTrace('op')
    expect(m.getStats().activeTraces).toBe(1)
  })

  it('ratelimit 策略超过每秒上限后停止采样', () => {
    vi.useFakeTimers()
    vi.setSystemTime(4_000_000)
    const m = new TraceManager({
      serviceName: 's',
      samplingStrategy: { type: 'ratelimit', maxTracesPerSecond: 2 },
    })
    m.startTrace('a')
    m.startTrace('b')
    m.startTrace('c')
    expect(m.getStats().activeTraces).toBe(2)
    vi.useRealTimers()
  })
})

describe('TraceManager —— 单例', () => {
  it('getTraceManager 未初始化时抛错', () => {
    expect(() => getTraceManager()).toThrow(/not initialized/i)
  })

  it('initTraceManager 后 getTraceManager 返回同一实例', () => {
    const m = initTraceManager({ serviceName: 'single' })
    expect(getTraceManager()).toBe(m)
  })
})
