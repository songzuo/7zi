/**
 * src/lib/trace/index.ts 单元测试
 * 覆盖：各 re-export 是否可用、命名是否一致、TraceManager/Logger 可协同工作。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  TraceManager,
  initTraceManager,
  getTraceManager,
  generateTraceId,
  generateSpanId,
  generateUUIDv4,
  StructuredLogger,
  LogLevel,
  LogLevelNames,
  createAppLogger,
  createAgentLogger,
  withTrace,
  withAuthTrace,
  withAgentTrace,
  withRoomTrace,
  extractTraceIdFromRequest,
  injectTraceIdToResponse,
  getTraceContextFromRequest,
  SpanStatusCode,
  SpanKind,
} from '../index'

describe('trace/index', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-09T10:11:12.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('导出 TraceManager 类且可实例化', () => {
    const tm = new TraceManager({ serviceName: 'idx-svc' })
    expect(tm).toBeInstanceOf(TraceManager)
    tm.clear()
  })

  it('导出的 ID 生成函数与 TraceManager 中的一致', () => {
    expect(generateTraceId()).toMatch(/^[0-9a-f]{32}$/i)
    expect(generateSpanId()).toMatch(/^span-/)
    expect(generateUUIDv4()).toMatch(/^[0-9a-f]{8}-/i)
  })

  it('导出的单例管理函数可用', () => {
    const inst = initTraceManager({ serviceName: 'idx-singleton' })
    expect(getTraceManager()).toBe(inst)
  })

  it('导出 StructuredLogger 类与 LogLevel 枚举', () => {
    const logger = new StructuredLogger({ serviceName: 'idx-log' })
    expect(logger).toBeInstanceOf(StructuredLogger)
    expect(LogLevel.ERROR).toBe(3)
    expect(LogLevelNames[LogLevel.FATAL]).toBe('fatal')
  })

  it('导出日志工厂函数', () => {
    expect(createAppLogger('idx-app')).toBeInstanceOf(StructuredLogger)
    expect(createAgentLogger('idx-agent')).toBeInstanceOf(StructuredLogger)
  })

  it('导出中间件函数（均为函数）', () => {
    expect(typeof withTrace).toBe('function')
    expect(typeof withAuthTrace).toBe('function')
    expect(typeof withAgentTrace).toBe('function')
    expect(typeof withRoomTrace).toBe('function')
    expect(typeof extractTraceIdFromRequest).toBe('function')
    expect(typeof injectTraceIdToResponse).toBe('function')
    expect(typeof getTraceContextFromRequest).toBe('function')
  })

  it('导出的 SpanStatusCode / SpanKind 枚举取值与 tracing/types 一致', () => {
    expect(SpanStatusCode.OK).toBe(0)
    expect(SpanStatusCode.ERROR).toBe(1)
    expect(SpanStatusCode.UNSET).toBe(-1)
    expect(SpanKind.INTERNAL).toBe(0)
    expect(SpanKind.SERVER).toBe(1)
  })

  it('TraceManager 与 StructuredLogger 联动：日志自动带上 traceId', () => {
    const tm = new TraceManager({ serviceName: 'link-svc' })
    const captured: { traceId?: string }[] = []
    const logger = new StructuredLogger({
      serviceName: 'link-svc',
      consoleEnabled: false,
      transport: (entry) => {
        captured.push(entry.trace)
      },
    })
    const traceId = tm.startTrace('op')
    const span = tm.startSpan('child')!
    logger.setFromTraceManager(traceId, span.spanId)
    logger.info('linked')
    expect(captured[0]?.traceId).toBe(traceId)
    tm.clear()
  })

  it('从 index 导出的 TraceManager 支持完整 trace 生命周期', () => {
    const tm = new TraceManager({ serviceName: 'lifecycle' })
    const traceId = tm.startTrace('root')
    const span = tm.startSpan('child')!
    expect(span.traceId).toBe(traceId)
    tm.endSpan(span)
    expect(tm.endTrace(traceId)).toBeDefined()
    tm.clear()
  })
})
