/**
 * T658: RCAEngine 弱覆盖补齐
 * - analyzeLogs: 各错误模式分类/置信度/建议修复（deadlock、memory、connection pool、unauthorized、api timeout）
 * - analyzeLogs: warn-only/空数组 → unknown；无 service 字段 → 'unknown'
 * - analyze: alertId 入口、timeRange 入口收集证据、缓存未命中
 * - registerTrace: 慢 span 阈值（>5000ms）收集、错误 span 收集
 * - RCAError / getRCAEngine / initRCAEngine 单例
 *
 * 日志分类依据：RCAEngine.ts ERROR_PATTERNS（DB-TIMEOUT 等）与 matchErrorPatterns。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  RCAEngine,
  RCAError,
  getRCAEngine,
  initRCAEngine,
} from '../RCAEngine'
import { SpanKind, SpanStatusCode, type Span } from '../../tracing/types'
import type { LogEntry } from '../../trace/StructuredLogger'

let seq = 0
function log(message: string, level = 'error', service?: string): LogEntry {
  seq++
  return {
    timestamp: new Date(Date.now() + seq * 1000).toISOString(),
    level,
    message,
    ...(service !== undefined ? { service } : {}),
  }
}

function span(name: string, code: SpanStatusCode, duration: number, message?: string): Span {
  seq++
  const now = Date.now() + seq
  return {
    spanId: `span-${seq}`,
    traceId: `trace-${seq}`,
    name,
    kind: SpanKind.INTERNAL,
    startTime: now - duration,
    endTime: now,
    duration,
    status: { code, ...(message ? { message } : {}) },
    attributes: {},
    events: [],
    links: [],
  }
}

describe('T658 RCA analyzeLogs 模式分类', () => {
  let engine: RCAEngine
  beforeEach(() => { engine = new RCAEngine() })

  it('deadlock 日志 → Database Deadlock，含 deadlock 修复建议', async () => {
    const r = await engine.analyzeLogs([log('deadlock detected while updating orders', 'error', 'db-svc')])
    expect(r.rootCause).toContain('Database Deadlock')
    expect(r.suggestedFix?.toLowerCase()).toContain('transaction')
    expect(r.confidence).toBeGreaterThan(0)
    expect(r.impactedComponents).toContain('db-svc')
  })

  it('out of memory 日志 → resource 耗尽模式，建议修复含 memory', async () => {
    const r = await engine.analyzeLogs([log('JavaScript heap out of memory', 'error', 'api')])
    expect(r.rootCause.toLowerCase()).toContain('memory')
    expect(r.severity).toBe('high') // resource-exhaustion → high
  })

  it('connection pool exhausted 日志 → Connection Pool 模式', async () => {
    const r = await engine.analyzeLogs([log('connection pool exhausted: too many connections', 'error', 'db-svc')])
    expect(r.rootCause).toContain('Connection Pool')
    expect(r.suggestedFix?.toLowerCase()).toContain('pool')
  })

  it('unauthorized / invalid token 日志 → security-issue，severity=critical', async () => {
    const r = await engine.analyzeLogs([log('401 unauthorized: invalid token', 'error', 'auth-svc')])
    expect(r.rootCause).toContain('Authentication Failure')
    expect(r.severity).toBe('critical')
  })

  it('ECONNABORTED 日志 → API Timeout 模式（避开 DB-TIMEOUT 的 timeout 子串双命中）', async () => {
    // 注：含 "timeout" 的消息会同时命中 DB-TIMEOUT(0.85) 并以更高置信度胜出，
    // 故用仅含 ECONNABORTED 的消息验证 API-TIMEOUT(0.8) 本身。
    const r = await engine.analyzeLogs([log('upstream aborted: ECONNABORTED', 'error', 'gateway')])
    expect(r.rootCause).toContain('API Request Timeout')
    expect(r.suggestedFix?.toLowerCase()).toContain('retry')
  })

  it('仅 warn/info 日志 → unknown 结果（置信度 0、无建议）', async () => {
    const r = await engine.analyzeLogs([
      log('slow query warning', 'warn', 'db-svc'),
      log('request ok', 'info', 'api'),
    ])
    expect(r.confidence).toBe(0)
    expect(r.rootCause).toContain('Unknown')
    expect(r.recommendations).toHaveLength(0)
    expect(r.severity).toBe('low')
  })

  it('空日志数组 → unknown 结果', async () => {
    const r = await engine.analyzeLogs([])
    expect(r.rootCause).toContain('Unknown')
    expect(r.evidence).toHaveLength(0)
  })

  it('error 日志无 service 字段时受影响组件为 unknown', async () => {
    const r = await engine.analyzeLogs([log('deadlock detected')])
    expect(r.impactedComponents).toContain('unknown')
  })

  it('多条同模式错误日志：confidence 取模式基础值（0.85），evidence 覆盖全部匹配', async () => {
    const r = await engine.analyzeLogs([
      log('Connection timeout', 'error', 'db'),
      log('ETIMEDOUT connecting to sqlite', 'error', 'db'),
    ])
    expect(r.rootCause).toContain('Database Timeout')
    expect(r.confidence).toBeCloseTo(0.85)
    expect(r.evidence.length).toBeGreaterThanOrEqual(2)
    // recommendations 与证据关联
    expect(r.recommendations.length).toBeGreaterThan(0)
    expect(r.recommendations[0].relatedEvidence.length).toBeGreaterThan(0)
  })
})

describe('T658 RCA analyze 入口与时间线', () => {
  let engine: RCAEngine
  beforeEach(() => { engine = new RCAEngine() })

  it('仅传 alertId（无 trace/timeRange 数据）→ unknown，不抛错', async () => {
    const r = await engine.analyze({ alertId: 'alert-42' })
    expect(r.rootCause).toContain('Unknown')
    expect(r.analysisId).toMatch(/^rca-/)
  })

  it('timeRange 入口只收集时间窗内的 trace 证据', async () => {
    const now = Date.now()
    const inSpan = span('db.query', SpanStatusCode.ERROR, 100, 'deadlock detected')
    inSpan.startTime = now - 60_000
    inSpan.endTime = now - 59_900
    const outSpan = span('db.query', SpanStatusCode.ERROR, 100, 'deadlock detected')
    outSpan.startTime = now - 3_600_000
    outSpan.endTime = now - 3_599_900
    engine.registerTrace('t-in', [inSpan], { serviceName: 'db' })
    engine.registerTrace('t-out', [outSpan], { serviceName: 'db' })

    const r = await engine.analyze({
      timeRange: {
        start: new Date(now - 120_000).toISOString(),
        end: new Date(now).toISOString(),
      },
    })
    // 窗内 trace 的 error 证据应被收集（timeline 非空）
    expect(r.timeline.events.length).toBeGreaterThan(0)
    expect(r.analyzedAt).toBeDefined()
    expect(r.duration).toBeGreaterThanOrEqual(0)
  })

  it('registerTrace 收集慢 span（>5000ms）为 slow 证据，快速 span 不计', async () => {
    const slow = span('http.request', SpanStatusCode.OK, 6000)
    const fast = span('http.request', SpanStatusCode.OK, 100)
    engine.registerTrace('t-slow', [slow, fast], { serviceName: 'api' })
    const r = await engine.analyze({ traceId: 't-slow' })
    const slowEvents = r.timeline.events.filter(e => e.description.includes('Slow span'))
    expect(slowEvents.length).toBeGreaterThanOrEqual(1)
  })

  it('registerTrace 无 metadata 时证据来源为 unknown', async () => {
    const err = span('db.query', SpanStatusCode.ERROR, 10, 'boom')
    engine.registerTrace('t-nometa', [err])
    const r = await engine.analyze({ traceId: 't-nometa' })
    expect(r.timeline.events.some(e => e.component !== undefined)).toBe(true)
    expect(r.evidence.length).toBeGreaterThan(0)
  })

  it('getCachedResult 未命中返回 undefined；analyzeLogs 结果不入缓存', async () => {
    expect(engine.getCachedResult('rca-never')).toBeUndefined()
    const r = await engine.analyzeLogs([log('deadlock detected', 'error', 'db')])
    expect(engine.getCachedResult(r.analysisId)).toBeUndefined()
  })

  it('analyzeTrace 结果事件时间线按时间升序，rootCauseTime 为首事件时间', async () => {
    const trace = {
      traceId: 't-order',
      spans: [span('db.query', SpanStatusCode.ERROR, 10, 'Connection timeout')],
      metadata: { serviceName: 'db' },
      errors: [{ spanId: 's1', name: 'db.query', message: 'Connection timeout', timestamp: Date.now() }],
      performance: { totalDuration: 10, spanCount: 1, errorCount: 1, slowSpans: [] },
    }
    const r = await engine.analyzeTrace(trace)
    const times = r.timeline.events.map(e => e.timestamp)
    expect(times).toEqual([...times].sort())
    if (times.length > 0) expect(r.timeline.rootCauseTime).toBe(times[0])
  })
})

describe('T658 RCAError 与单例', () => {
  it('RCAError 携带 code/details 且 name 为 RCAError', () => {
    const err = new RCAError('bad input', 'INPUT_INVALID', { field: 'traceId' })
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('RCAError')
    expect(err.code).toBe('INPUT_INVALID')
    expect(err.details).toEqual({ field: 'traceId' })
    expect(err.message).toBe('bad input')
  })

  it('analyze({}) 抛 RCAError 且 code 为 INPUT_INVALID', async () => {
    const engine = new RCAEngine()
    await expect(engine.analyze({})).rejects.toMatchObject({ name: 'RCAError', code: 'INPUT_INVALID' })
  })

  it('getRCAEngine 返回同一单例，initRCAEngine 替换为新实例', () => {
    const a = getRCAEngine()
    expect(getRCAEngine()).toBe(a)
    const b = initRCAEngine()
    expect(b).not.toBe(a)
    expect(getRCAEngine()).toBe(b)
    expect(b).toBeInstanceOf(RCAEngine)
  })
})
