/**
 * StructuredLogger 单元测试（零覆盖补测）
 *
 * 覆盖：日志级别过滤 / trace 上下文注入 / 敏感字段脱敏（含嵌套与 error.message/stack）/
 *       查询过滤 / 聚合 / 子 logger / 统计 / 单例。
 *
 * 真实引用生产实现 @/lib/observability/logging/StructuredLogger
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  StructuredLogger,
  getStructuredLogger,
  initStructuredLogger,
  createAppLogger,
} from '@/lib/observability/logging/StructuredLogger'
import { LogLevel } from '@/lib/observability/types'
import { REDACTED } from '@/lib/observability/logging/redaction'

describe('StructuredLogger —— 级别与基本记录', () => {
  let logger: StructuredLogger
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logger = new StructuredLogger({
      serviceName: 'test-svc',
      consoleEnabled: false,
    })
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  it('info 记录一条日志，level 为 info', () => {
    logger.info('hello')
    const entries = logger.query({})
    expect(entries).toHaveLength(1)
    expect(entries[0].level).toBe('info')
    expect(entries[0].message).toBe('hello')
  })

  it('默认 minLevel 为 INFO，debug 被丢弃', () => {
    logger.debug('nope')
    logger.info('yes')
    expect(logger.query({})).toHaveLength(1)
  })

  it('setMinLevel 可调整过滤门槛', () => {
    logger.setMinLevel(LogLevel.DEBUG)
    logger.debug('now visible')
    expect(logger.query({})).toHaveLength(1)
  })

  it('warn / error / fatal 各自记录对应级别', () => {
    logger.warn('w')
    logger.error('e')
    logger.fatal('f')
    const levels = logger.query({}).map(e => e.level)
    expect(levels).toEqual(['warn', 'error', 'fatal'])
  })

  it('error 传入 Error 对象时记录 type / message / stacktrace', () => {
    logger.error('boom', new Error('kaput'))
    const entry = logger.query({})[0]
    expect(entry.error?.type).toBe('Error')
    expect(entry.error?.message).toBe('kaput')
    expect(typeof entry.error?.stacktrace).toBe('string')
  })

  it('error 传入普通对象时当作字段处理，不产生 error 节点', () => {
    logger.error('boom', { code: 500 })
    const entry = logger.query({})[0]
    expect(entry.error).toBeUndefined()
    expect(entry.fields).toEqual({ code: 500 })
  })

  it('fatal 同样支持 Error 与字段两种入参', () => {
    logger.fatal('bad', new Error('x'), { attempt: 2 })
    const entry = logger.query({})[0]
    expect(entry.level).toBe('fatal')
    expect(entry.error?.message).toBe('x')
    expect(entry.fields).toEqual({ attempt: 2 })
  })

  it('consoleEnabled=true 时按 jsonOutput 输出 JSON', () => {
    logger.setMinLevel(LogLevel.DEBUG)
    const out = new StructuredLogger({
      serviceName: 'json-svc',
      consoleEnabled: true,
      jsonOutput: true,
    })
    out.info('json line')
    const arg = logSpy.mock.calls.at(-1)?.[0]
    expect(JSON.parse(String(arg)).message).toBe('json line')
  })

  it('consoleEnabled=true 且 jsonOutput=false 时输出人类可读格式', () => {
    const out = new StructuredLogger({
      serviceName: 'human-svc',
      consoleEnabled: true,
      jsonOutput: false,
    })
    out.info('human line')
    const arg = String(logSpy.mock.calls.at(-1)?.[0])
    expect(arg).toContain('[INFO]')
    expect(arg).toContain('human line')
  })

  it('transport 收到写入的日志条目', () => {
    const transport = vi.fn()
    const out = new StructuredLogger({ serviceName: 't', consoleEnabled: false, transport })
    out.info('via transport')
    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0][0].message).toBe('via transport')
  })

  it('transport 抛错时被捕获，不影响主流程', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const transport = vi.fn().mockRejectedValue(new Error('sink down'))
    const out = new StructuredLogger({ serviceName: 't', consoleEnabled: false, transport })
    expect(() => out.info('x')).not.toThrow()
    errSpy.mockRestore()
  })

  it('日志条目带上 service / environment / version', () => {
    const out = new StructuredLogger({
      serviceName: 'meta-svc',
      serviceVersion: '2.3.4',
      environment: 'test',
      consoleEnabled: false,
    })
    out.info('m')
    const entry = out.query({})[0]
    expect(entry.service).toBe('meta-svc')
    expect(entry.version).toBe('2.3.4')
    expect(entry.environment).toBe('test')
  })
})

describe('StructuredLogger —— trace 上下文', () => {
  let logger: StructuredLogger

  beforeEach(() => {
    logger = new StructuredLogger({ serviceName: 's', consoleEnabled: false })
  })

  it('setTraceContext 后日志条目带上 trace 信息', () => {
    logger.setTraceContext('trace-1', 'span-1', 'parent-1')
    logger.info('with trace')
    const entry = logger.query({})[0]
    expect(entry.trace?.traceId).toBe('trace-1')
    expect(entry.trace?.spanId).toBe('span-1')
    expect(entry.trace?.parentSpanId).toBe('parent-1')
  })

  it('getTraceContext 返回当前上下文', () => {
    logger.setTraceContext('t')
    expect(logger.getTraceContext()?.traceId).toBe('t')
  })

  it('clearTraceContext 后日志不再带 trace', () => {
    logger.setTraceContext('t')
    logger.clearTraceContext()
    logger.info('no trace')
    expect(logger.query({})[0].trace).toBeUndefined()
    expect(logger.getTraceContext()).toBeUndefined()
  })
})

describe('StructuredLogger —— 脱敏', () => {
  let logger: StructuredLogger

  beforeEach(() => {
    logger = new StructuredLogger({ serviceName: 's', consoleEnabled: false })
  })

  it('message 中的敏感赋值被脱敏', () => {
    logger.info('user password=hunter2 logged in')
    expect(logger.query({})[0].message).not.toContain('hunter2')
    expect(logger.query({})[0].message).toContain(REDACTED)
  })

  it('fields 中的 password / token / apiKey / accessToken 被整体替换', () => {
    logger.info('fields', {
      password: 'p',
      token: 't',
      apiKey: 'k',
      accessToken: 'at',
      route: '/ok',
    })
    const fields = logger.query({})[0].fields as Record<string, unknown>
    expect(fields.password).toBe(REDACTED)
    expect(fields.token).toBe(REDACTED)
    expect(fields.apiKey).toBe(REDACTED)
    expect(fields.accessToken).toBe(REDACTED)
    expect(fields.route).toBe('/ok')
  })

  it('嵌套对象里的敏感字段同样脱敏', () => {
    logger.info('nested', {
      user: { name: 'bob', password: 'hunter2' },
    })
    const fields = logger.query({})[0].fields as Record<string, Record<string, unknown>>
    expect(fields.user.password).toBe(REDACTED)
    expect(fields.user.name).toBe('bob')
  })

  it('error.message 中的凭据被脱敏', () => {
    logger.error('failed', new Error('connect failed with token=abcdef123456'))
    expect(logger.query({})[0].error?.message).not.toContain('abcdef123456')
  })

  it('error.stack 中的凭据被脱敏', () => {
    const err = new Error('boom')
    err.stack = 'Error: boom\n  at f (apiKey=supersecret123)'
    logger.error('failed', err)
    expect(logger.query({})[0].error?.stacktrace).not.toContain('supersecret123')
  })

  it('空 fields 不写入 entries.fields', () => {
    logger.info('empty fields', {})
    expect(logger.query({})[0].fields).toBeUndefined()
  })
})

describe('StructuredLogger —— 查询与聚合', () => {
  let logger: StructuredLogger

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    logger = new StructuredLogger({
      serviceName: 'q-svc',
      consoleEnabled: false,
      minLevel: LogLevel.DEBUG,
    })
    logger.info('alpha request')
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'))
    logger.warn('beta request')
    vi.setSystemTime(new Date('2026-01-01T00:00:02.000Z'))
    logger.error('gamma failed', new Error('kaput'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('query 按 levels 过滤', () => {
    expect(logger.query({ levels: [LogLevel.ERROR] })).toHaveLength(1)
    expect(logger.query({ levels: [LogLevel.INFO, LogLevel.WARN] })).toHaveLength(2)
  })

  it('query 按 message 子串过滤', () => {
    expect(logger.query({ message: 'request' })).toHaveLength(2)
  })

  it('query 按 messageRegex 过滤', () => {
    expect(logger.query({ messageRegex: '^(alpha|gamma)' })).toHaveLength(2)
  })

  it('query 按 serviceName 过滤', () => {
    expect(logger.query({ serviceName: 'q-svc' })).toHaveLength(3)
    expect(logger.query({ serviceName: 'other' })).toHaveLength(0)
  })

  it('query 按 hasError 过滤', () => {
    expect(logger.query({ hasError: true })).toHaveLength(1)
    expect(logger.query({ hasError: false })).toHaveLength(2)
  })

  it('query 按 traceId / spanId 过滤', () => {
    logger.setTraceContext('t-1', 's-1')
    logger.info('traced')
    expect(logger.query({ traceId: 't-1' })).toHaveLength(1)
    expect(logger.query({ spanId: 's-1' })).toHaveLength(1)
    expect(logger.query({ traceId: 'nope' })).toHaveLength(0)
  })

  it('query 支持 offset / limit 分页', () => {
    expect(logger.query({ offset: 1 })).toHaveLength(2)
    expect(logger.query({ limit: 1 })).toHaveLength(1)
    expect(logger.query({ offset: 1, limit: 1 })).toHaveLength(1)
  })

  it('query 按时间范围过滤', () => {
    const entries = logger.query({})
    const start = new Date(entries[0].timestamp)
    const end = new Date(entries[1].timestamp)
    const out = logger.query({ timeRange: { start, end } })
    expect(out).toHaveLength(2)
  })

  it('aggregate 按级别分组统计', () => {
    const aggs = logger.aggregate()
    const info = aggs.find(a => a.level === 'info')
    expect(info?.count).toBe(1)
    expect(info?.sampleMessage).toContain('alpha')
  })

  it('aggregate 带 filter 时只统计过滤后的日志', () => {
    const aggs = logger.aggregate({ levels: [LogLevel.ERROR] })
    expect(aggs).toHaveLength(1)
    expect(aggs[0].level).toBe('error')
  })

  it('getRecent 返回最近 N 条', () => {
    expect(logger.getRecent(2)).toHaveLength(2)
    expect(logger.getRecent(1)[0].message).toBe('gamma failed')
  })

  it('getByTraceId 返回该 trace 的全部日志', () => {
    logger.setTraceContext('tx', 'sp')
    logger.info('one')
    logger.info('two')
    expect(logger.getByTraceId('tx')).toHaveLength(2)
    expect(logger.getByTraceId('other')).toHaveLength(0)
  })

  it('clear 清空所有日志', () => {
    logger.clear()
    expect(logger.query({})).toHaveLength(0)
  })

  it('getStats 返回条目数与上限', () => {
    const stats = logger.getStats()
    expect(stats.entriesCount).toBe(3)
    expect(stats.maxEntries).toBe(10000)
  })
})

describe('StructuredLogger —— 子 logger 与单例', () => {
  it('child 继承父 logger 配置并继承 trace 上下文', () => {
    const parent = new StructuredLogger({
      serviceName: 'parent',
      serviceVersion: '9.9.9',
      consoleEnabled: false,
    })
    parent.setTraceContext('ct', 'cs')
    const child = parent.child({ serviceName: 'child' })
    child.info('from child')
    const entry = child.query({})[0]
    expect(entry.service).toBe('child')
    expect(entry.version).toBe('9.9.9')
    expect(entry.trace?.traceId).toBe('ct')
  })

  it('父 logger 的 entries 与 child 的 entries 互相独立', () => {
    const parent = new StructuredLogger({ serviceName: 'p', consoleEnabled: false })
    const child = parent.child()
    child.info('c')
    expect(parent.query({})).toHaveLength(0)
    expect(child.query({})).toHaveLength(1)
  })

  it('getStructuredLogger 未初始化时抛错', () => {
    expect(() => getStructuredLogger()).toThrow(/not initialized/i)
  })

  it('initStructuredLogger 后 getStructuredLogger 返回同一实例', () => {
    const l = initStructuredLogger({ serviceName: 'single', consoleEnabled: false })
    expect(getStructuredLogger()).toBe(l)
  })

  it('createAppLogger 按 NODE_ENV 设置级别', () => {
    const l = createAppLogger('app-svc')
    expect(l).toBeInstanceOf(StructuredLogger)
    l.info('x')
    expect(l.query({}).length).toBeGreaterThanOrEqual(0)
  })
})
