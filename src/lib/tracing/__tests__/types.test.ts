/**
 * src/lib/tracing/types.ts 单元测试
 * 覆盖：类型枚举取值、generateTraceId / generateSpanId 的正常/边界行为。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  SpanStatusCode,
  SpanKind,
  generateTraceId,
  generateSpanId,
  type Span,
  type SpanStatus,
  type SpanEvent,
  type SpanLink,
  type TraceContext,
  type SpanOptions,
  type TraceMetadata,
  type OperationType,
} from '../types'

describe('tracing/types', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('SpanStatusCode 枚举', () => {
    it('OK / ERROR / UNSET 的数值符合 OTel 约定', () => {
      expect(SpanStatusCode.OK).toBe(0)
      expect(SpanStatusCode.ERROR).toBe(1)
      expect(SpanStatusCode.UNSET).toBe(-1)
    })

    it('枚举成员数量为 3，键名稳定', () => {
      // 数值枚举存在反向映射，只取正向键名
      expect(
        Object.keys(SpanStatusCode).filter((k) => Number.isNaN(Number(k)))
      ).toEqual(['OK', 'ERROR', 'UNSET'])
    })
  })

  describe('SpanKind 枚举', () => {
    it('五种 span kind 取值正确', () => {
      expect(SpanKind.INTERNAL).toBe(0)
      expect(SpanKind.SERVER).toBe(1)
      expect(SpanKind.CLIENT).toBe(2)
      expect(SpanKind.PRODUCER).toBe(3)
      expect(SpanKind.CONSUMER).toBe(4)
    })

    it('枚举正向成员数量为 5（数值枚举含反向映射共 10 键）', () => {
      expect(
        Object.keys(SpanKind).filter((k) => Number.isNaN(Number(k)))
      ).toHaveLength(5)
      expect(Object.keys(SpanKind)).toHaveLength(10)
    })
  })

  describe('generateTraceId', () => {
    it('以固定时间戳生成 trace-<ts>-<random> 格式', () => {
      vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'))
      const id = generateTraceId()
      expect(id).toMatch(/^trace-\d+-[a-z0-9]+$/)
      expect(id.startsWith('trace-1767323045000-')).toBe(true)
    })

    it('时间戳部分取自 Date.now()（fake timers 可控）', () => {
      vi.setSystemTime(new Date('2030-06-07T08:09:10.000Z'))
      const id = generateTraceId()
      expect(id).toContain(`trace-${Date.now()}-`)
    })

    it('随机后缀长度在 1..13 之间（Math.random 边界）', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const zero = generateTraceId()
      expect(zero).toBe(`trace-${Date.now()}-`)

      vi.spyOn(Math, 'random').mockReturnValue(0.999999999)
      const max = generateTraceId()
      const suffix = max.split('-')[2]
      expect(suffix.length).toBeGreaterThan(0)
      expect(suffix.length).toBeLessThanOrEqual(13)
    })

    it('连续两次调用得到不同的 id（随机源不同）', () => {
      let n = 0
      vi.spyOn(Math, 'random').mockImplementation(() => {
        n += 0.1
        return n
      })
      expect(generateTraceId()).not.toBe(generateTraceId())
    })
  })

  describe('generateSpanId', () => {
    it('生成 span- 前缀的 id', () => {
      const id = generateSpanId()
      expect(id).toMatch(/^span-[a-z0-9]+$/)
    })

    it('随机后缀长度不超过 13', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.999999999)
      expect(generateSpanId().split('-')[1].length).toBeLessThanOrEqual(13)
    })

    it('两次调用不重复', () => {
      expect(generateSpanId()).not.toBe(generateSpanId())
    })
  })

  describe('类型契约（编译期约束的运行时兜底断言）', () => {
    it('TraceContext / SpanOptions / TraceMetadata 形状可用', () => {
      const ctx: TraceContext = {
        traceId: 't1',
        spanId: 's1',
        sampled: true,
        baggage: { k: 'v' },
      }
      const opts: SpanOptions = {
        name: 'op',
        kind: SpanKind.SERVER,
        attributes: { a: 1, b: 'x', c: true },
        startTime: 100,
      }
      const meta: TraceMetadata = {
        serviceName: 'svc',
        serviceVersion: '1.0.0',
        environment: 'test',
        traceId: 't1',
        spanId: 's1',
        timestamp: 100,
        duration: 5,
        attributes: { a: 1 },
        operationType: 'server' satisfies OperationType,
      }
      expect(ctx.baggage?.k).toBe('v')
      expect(opts.kind).toBe(SpanKind.SERVER)
      expect(meta.operationType).toBe('server')
    })

    it('Span / SpanStatus / SpanEvent / SpanLink 结构可构造', () => {
      const status: SpanStatus = { code: SpanStatusCode.ERROR, message: 'boom' }
      const event: SpanEvent = { name: 'evt', timestamp: 1, attributes: { x: 1 } }
      const link: SpanLink = { traceId: 't', spanId: 's' }
      const span: Span = {
        spanId: 's1',
        traceId: 't1',
        name: 'span',
        status,
        startTime: 0,
        endTime: 10,
        duration: 10,
        attributes: {},
        events: [event],
        kind: SpanKind.INTERNAL,
        links: [link],
      }
      expect(span.status.code).toBe(SpanStatusCode.ERROR)
      expect(span.events).toHaveLength(1)
      expect(span.links).toHaveLength(1)
    })

    it('OperationType 联合类型包含五种取值', () => {
      const ops: OperationType[] = ['internal', 'server', 'client', 'producer', 'consumer']
      expect(ops).toHaveLength(5)
    })
  })
})
