/**
 * src/lib/trace/TraceManager.ts 单元测试
 * 覆盖：trace/span 生命周期、嵌套栈、采样、上下文传播、导出、单例管理。
 * 被测逻辑全部真实执行；仅 mock crypto.randomUUID 这一外部边界。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  TraceManager,
  initTraceManager,
  getTraceManager,
  generateUUIDv4,
  generateTraceId,
  generateSpanId,
} from '../TraceManager'
import { SpanStatusCode, SpanKind } from '../../tracing/types'

describe('trace/TraceManager', () => {
  let tm: TraceManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-04T05:06:07.000Z'))
    tm = new TraceManager({ serviceName: 'test-svc', environment: 'test' })
  })

  afterEach(() => {
    tm.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('ID 生成', () => {
    it('generateUUIDv4 产出标准 UUID v4 形状', () => {
      const id = generateUUIDv4()
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      )
    })

    it('generateTraceId 是 32 位无连字符的十六进制', () => {
      const id = generateTraceId()
      expect(id).toMatch(/^[0-9a-f]{32}$/i)
      expect(id).not.toContain('-')
    })

    it('generateSpanId 使用 span- 前缀', () => {
      expect(generateSpanId()).toMatch(/^span-/)
    })

    it('crypto.randomUUID 被 mock 时结果可控', () => {
      const spy = vi
        .spyOn(globalThis.crypto, 'randomUUID')
        .mockReturnValue('11111111-2222-4333-8444-555555555555' as `${string}-${string}-${string}-${string}-${string}`)
      expect(generateUUIDv4()).toBe('11111111-2222-4333-8444-555555555555')
      expect(generateTraceId()).toBe('11111111222243338444555555555555')
      spy.mockRestore()
    })

    it('crypto.randomUUID 不存在时走 fallback 仍然生成合法 UUID', () => {
      const original = globalThis.crypto.randomUUID
      // @ts-expect-error 故意移除以触发 fallback 分支
      delete globalThis.crypto.randomUUID
      try {
        const id = generateUUIDv4()
        expect(id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        )
      } finally {
        globalThis.crypto.randomUUID = original
      }
    })
  })

  describe('Trace 生命周期', () => {
    it('startTrace 返回 traceId 并登记为当前 trace', () => {
      const traceId = tm.startTrace('op')
      expect(traceId).toBeTruthy()
      expect(tm.getTraceId()).toBe(traceId)
      expect(tm.getSpans(traceId)).toHaveLength(1)
    })

    it('根 span 带上服务属性', () => {
      const traceId = tm.startTrace('op', { attributes: { 'user.id': 'u1' } })
      const root = tm.getSpans(traceId)[0]
      expect(root.name).toBe('op')
      expect(root.attributes['service.name']).toBe('test-svc')
      expect(root.attributes['user.id']).toBe('u1')
      expect(root.kind).toBe(SpanKind.INTERNAL)
      expect(root.status.code).toBe(SpanStatusCode.UNSET)
    })

    it('可以指定自定义 traceId', () => {
      const traceId = tm.startTrace('op', { traceId: 'custom-trace' })
      expect(traceId).toBe('custom-trace')
      expect(tm.getTraceId()).toBe('custom-trace')
    })

    it('endTrace 关闭所有 span 并返回它们', () => {
      const traceId = tm.startTrace('op')
      tm.startSpan('child')
      const spans = tm.endTrace(traceId)
      expect(spans).toBeDefined()
      expect(spans!.length).toBeGreaterThanOrEqual(2)
      expect(spans!.every((s) => s.endTime !== undefined)).toBe(true)
      expect(tm.getTraceId()).toBeUndefined()
    })

    it('endTrace 时长按 fake timers 计算', () => {
      const traceId = tm.startTrace('op')
      vi.advanceTimersByTime(1500)
      const spans = tm.endTrace(traceId)!
      expect(spans[0].duration).toBe(1500)
    })

    it('endTrace 对不存在的 traceId 返回 undefined', () => {
      expect(tm.endTrace('nope')).toBeUndefined()
    })

    it('没有任何 trace 时 endTrace() 返回 undefined', () => {
      expect(tm.endTrace()).toBeUndefined()
    })

    it('clear 清空所有活跃 trace', () => {
      tm.startTrace('a')
      tm.startTrace('b')
      tm.clear()
      expect(tm.getTraceId()).toBeUndefined()
      expect(tm.getSpans()).toEqual([])
    })
  })

  describe('Span 生命周期与栈', () => {
    it('startSpan 在无活跃 trace 时返回 undefined', () => {
      expect(tm.startSpan('x')).toBeUndefined()
    })

    it('嵌套 span 的 parentSpanId 指向父 span', () => {
      tm.startTrace('root')
      const parent = tm.startSpan('parent')!
      const child = tm.startSpan('child')!
      expect(child.parentSpanId).toBe(parent.spanId)
      // 栈里含 根span + parent + child
      expect(tm.getStackDepth()).toBe(3)
    })

    it('endSpan 关闭 span 并从栈弹出', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.endSpan(span)
      expect(span.endTime).toBeDefined()
      expect(tm.getStackDepth()).toBe(1)
    })

    it('endSpan 可接受 spanId 字符串', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.endSpan(span.spanId)
      expect(span.endTime).toBeDefined()
    })

    it('endSpan 可传入自定义状态', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.endSpan(span, { code: SpanStatusCode.ERROR, message: 'bad' })
      expect(span.status.code).toBe(SpanStatusCode.ERROR)
    })

    it('endSpan 对未知 spanId 不抛异常', () => {
      tm.startTrace('root')
      expect(() => tm.endSpan('unknown-span')).not.toThrow()
    })

    it('endSpan 在无活跃 trace 时静默返回', () => {
      expect(() => tm.endSpan('x')).not.toThrow()
    })

    it('span kind 可自定义', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s', { kind: SpanKind.CLIENT })!
      expect(span.kind).toBe(SpanKind.CLIENT)
    })

    it('maxSpans 上限触发时返回 undefined 并告警', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const limited = new TraceManager({ serviceName: 's', maxSpans: 1 })
      limited.startTrace('root')
      expect(limited.startSpan('extra')).toBeUndefined()
      expect(warn).toHaveBeenCalled()
      limited.clear()
    })

    it('getSpanCount 统计当前 trace 的 span 数', () => {
      tm.startTrace('root')
      expect(tm.getSpanCount()).toBe(1)
      tm.startSpan('a')
      tm.startSpan('b')
      expect(tm.getSpanCount()).toBe(3)
    })

    it('getActiveSpan 返回栈顶 span', () => {
      tm.startTrace('root')
      const s = tm.startSpan('a')!
      expect(tm.getActiveSpan()?.spanId).toBe(s.spanId)
      expect(tm.getSpanId()).toBe(s.spanId)
    })
  })

  describe('Span 操作', () => {
    it('addEvent 追加带时间戳的事件', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      vi.advanceTimersByTime(100)
      tm.addEvent(span, 'evt', { k: 'v' })
      expect(span.events).toHaveLength(1)
      expect(span.events[0].name).toBe('evt')
      expect(span.events[0].attributes?.k).toBe('v')
    })

    it('setAttribute 设置属性', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.setAttribute(span, 'http.status_code', 200)
      expect(span.attributes['http.status_code']).toBe(200)
    })

    it('setStatus 覆盖状态', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.setStatus(span, { code: SpanStatusCode.OK })
      expect(span.status.code).toBe(SpanStatusCode.OK)
    })

    it('recordException 设置 ERROR 状态并记录异常事件', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.recordException(span, new Error('boom'))
      expect(span.status.code).toBe(SpanStatusCode.ERROR)
      expect(span.events[0].name).toBe('exception')
      expect(span.events[0].attributes?.['exception.type']).toBe('Error')
    })

    it('recordException 对非 Error 值也能处理', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      tm.recordException(span, 'plain string')
      expect(span.status.code).toBe(SpanStatusCode.ERROR)
      expect(span.events[0].attributes?.['exception.message']).toBe('plain string')
    })
  })

  describe('withSpan / withSpanSync', () => {
    it('withSpan 成功时把 span 标记为 OK 并返回结果', async () => {
      tm.startTrace('root')
      const result = await tm.withSpan('work', async () => 'done')
      expect(result).toBe('done')
      const spans = tm.getSpans()
      const work = spans.find((s) => s.name === 'work')!
      expect(work.status.code).toBe(SpanStatusCode.OK)
    })

    it('withSpan 抛错时标记 ERROR 并记录异常事件后重新抛出', async () => {
      tm.startTrace('root')
      await expect(
        tm.withSpan('work', async () => {
          throw new Error('nope')
        })
      ).rejects.toThrow('nope')
      const work = tm.getSpans().find((s) => s.name === 'work')!
      expect(work.status.code).toBe(SpanStatusCode.ERROR)
      expect(work.events.some((e) => e.name === 'exception')).toBe(true)
    })

    it('withSpan 在没有活跃 trace 时直接执行函数', async () => {
      const result = await tm.withSpan('work', async () => 'no-trace')
      expect(result).toBe('no-trace')
    })

    it('withSpanSync 成功时返回结果并标记 OK', () => {
      tm.startTrace('root')
      expect(tm.withSpanSync('sync', () => 42)).toBe(42)
      const s = tm.getSpans().find((x) => x.name === 'sync')!
      expect(s.status.code).toBe(SpanStatusCode.OK)
    })

    it('withSpanSync 抛错时标记 ERROR 并重新抛出', () => {
      tm.startTrace('root')
      expect(() =>
        tm.withSpanSync('sync', () => {
          throw new Error('sync-fail')
        })
      ).toThrow('sync-fail')
      const s = tm.getSpans().find((x) => x.name === 'sync')!
      expect(s.status.code).toBe(SpanStatusCode.ERROR)
    })

    it('withSpanSync 在没有活跃 trace 时直接执行函数', () => {
      expect(tm.withSpanSync('sync', () => 'ok')).toBe('ok')
    })
  })

  describe('采样', () => {
    it('samplingRate=0 时不登记 trace（startTrace 仍返回 id）', () => {
      const none = new TraceManager({ serviceName: 's', samplingRate: 0 })
      const id = none.startTrace('op')
      expect(id).toBeTruthy()
      expect(none.getSpans(id)).toEqual([])
      none.clear()
    })

    it('samplingEnabled=false 时始终采样（即使 rate=0）', () => {
      const m = new TraceManager({ serviceName: 's', samplingEnabled: false, samplingRate: 0 })
      const id = m.startTrace('op')
      expect(m.getSpans(id)).toHaveLength(1)
      m.clear()
    })

    it('samplingRate=1 时总是采样', () => {
      const m = new TraceManager({ serviceName: 's', samplingRate: 1 })
      const id = m.startTrace('op')
      expect(m.getSpans(id)).toHaveLength(1)
      m.clear()
    })

    it('中等采样率对同一 traceId 判定是确定性的', () => {
      const m = new TraceManager({ serviceName: 's', samplingRate: 0.5 })
      const first = m.startTrace('op', { traceId: 'stable-trace' })
      const sampled = m.getSpans(first).length > 0
      m.clear()
      const m2 = new TraceManager({ serviceName: 's', samplingRate: 0.5 })
      const second = m2.startTrace('op', { traceId: 'stable-trace' })
      expect(m2.getSpans(second).length > 0).toBe(sampled)
      m2.clear()
    })
  })

  describe('上下文传播', () => {
    it('getContext 返回当前 trace/span 信息', () => {
      tm.startTrace('root')
      const span = tm.startSpan('s')!
      const ctx = tm.getContext()!
      expect(ctx.traceId).toBe(tm.getTraceId())
      expect(ctx.spanId).toBe(span.spanId)
      expect(ctx.sampled).toBe(true)
      expect(ctx.traceFlags).toBe(1)
    })

    it('getContext 在无 trace 时返回 undefined', () => {
      expect(tm.getContext()).toBeUndefined()
    })

    it('injectContext 生成 w3c traceparent', () => {
      tm.startTrace('root')
      const headers = tm.injectContext({}, 'w3c')
      expect(headers['traceparent']).toMatch(/^00-.+-01$/)
    })

    it('injectContext 生成 b3 头', () => {
      tm.startTrace('root')
      const headers = tm.injectContext({}, 'b3')
      expect(headers['X-B3-TraceId']).toBe(tm.getTraceId())
      expect(headers['X-B3-Sampled']).toBe('1')
    })

    it('injectContext 生成 sentry-trace 头', () => {
      tm.startTrace('root')
      const headers = tm.injectContext({}, 'sentry')
      expect(headers['sentry-trace']).toContain('-1')
    })

    it('injectContext 无上下文时原样返回 headers', () => {
      const h = { a: 'b' }
      expect(tm.injectContext(h, 'w3c')).toBe(h)
      expect(h).toEqual({ a: 'b' })
    })

    it('extractContext 解析 w3c traceparent', () => {
      const ctx = tm.extractContext({ traceparent: '00-tid-sid-01' })
      expect(ctx?.traceId).toBe('tid')
      expect(ctx?.spanId).toBe('sid')
      expect(ctx?.sampled).toBe(true)
      expect(ctx?.traceFlags).toBe(1)
    })

    it('extractContext 解析 b3 头', () => {
      const ctx = tm.extractContext({
        'X-B3-TraceId': 'btid',
        'X-B3-SpanId': 'bsid',
        'X-B3-Sampled': '1',
      })
      expect(ctx?.traceId).toBe('btid')
      expect(ctx?.sampled).toBe(true)
    })

    it('extractContext 解析 sentry-trace', () => {
      const ctx = tm.extractContext({ 'sentry-trace': 'stid-ssid-1' })
      expect(ctx?.traceId).toBe('stid')
      expect(ctx?.spanId).toBe('ssid')
    })

    it('extractContext 无匹配头时返回 undefined', () => {
      expect(tm.extractContext({ foo: 'bar' })).toBeUndefined()
    })

    it('restoreFromContext 用外部 traceId 重建 trace', () => {
      const id = tm.restoreFromContext({ traceId: 'external-trace', spanId: 's' })
      expect(id).toBe('external-trace')
      expect(tm.getTraceId()).toBe('external-trace')
    })
  })

  describe('异步任务追踪', () => {
    it('trackAsyncTask 传入当前 span 并返回结果', async () => {
      tm.startTrace('root')
      const result = await tm.trackAsyncTask('task', async (span) => {
        expect(span).toBeDefined()
        return 'done'
      })
      expect(result).toBe('done')
    })

    it('trackParallelTasks 并行执行并收集结果', async () => {
      tm.startTrace('root')
      const results = await tm.trackParallelTasks([
        { name: 'a', task: async () => 1 },
        { name: 'b', task: async () => 2 },
      ])
      expect(results).toEqual([1, 2])
    })

    it('trackParallelTasks 中一个失败时整体 reject', async () => {
      tm.startTrace('root')
      await expect(
        tm.trackParallelTasks([
          { name: 'a', task: async () => 1 },
          {
            name: 'b',
            task: async () => {
              throw new Error('parallel-fail')
            },
          },
        ])
      ).rejects.toThrow('parallel-fail')
    })
  })

  describe('导出与单例', () => {
    it('exportTrace 导出 traceId/rootSpanId/spans', () => {
      const traceId = tm.startTrace('root')
      tm.startSpan('child')
      const exported = tm.exportTrace() as Record<string, unknown>
      expect(exported.traceId).toBe(traceId)
      expect(exported.rootSpanId).toBeTruthy()
      expect(Array.isArray(exported.spans)).toBe(true)
      expect((exported.spans as unknown[]).length).toBe(2)
    })

    it('exportTrace 对未知 traceId 返回 undefined', () => {
      expect(tm.exportTrace('unknown')).toBeUndefined()
    })

    it('exportTrace 无 trace 时返回 undefined', () => {
      expect(tm.exportTrace()).toBeUndefined()
    })

    it('initTraceManager 之后 getTraceManager 返回同一实例', () => {
      const inst = initTraceManager({ serviceName: 'singleton-svc' })
      expect(getTraceManager()).toBe(inst)
      expect(inst.getSpans()).toEqual([])
    })

    it('getTraceManager 无参数时返回已初始化的单例', () => {
      const inst = initTraceManager({ serviceName: 'singleton-svc' })
      expect(getTraceManager()).toBe(inst)
      expect(getTraceManager()).toBeInstanceOf(TraceManager)
    })
  })
})
