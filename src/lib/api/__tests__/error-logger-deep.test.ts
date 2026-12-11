// @vitest-environment node
/**
 * @fileoverview error-logger 深测
 * 目标模块：src/lib/api/error-logger.ts（日志严重度分级、敏感数据脱敏、
 * 请求上下文提取、性能日志、错误统计聚合）
 *
 * 背景：T659 只对 ErrorStatistics/createApiContext 等做了冒烟覆盖，
 * logApiError 的严重度路由、脱敏、stack 暴露策略、retry 信息透传、
 * createPerformanceLogger 的双路日志等核心逻辑此前无专项测试。
 *
 * 本文件只桩外部边界 logger（落盘），被测模块真跑。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 被测模块为服务端日志工具：Sentry 分支以 typeof window==='undefined' 为门，
// 需 node 环境（默认 jsdom 里 window 存在导致该分支不可达）


const h = vi.hoisted(() => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('../../logger', () => ({ logger: h.logger }))

import {
  logApiError,
  logApiSuccess,
  createApiContext,
  extractUserId,
  calculateDuration,
  createPerformanceLogger,
  ErrorStatistics,
  globalErrorStats,
} from '../error-logger'
import { ErrorType } from '../error-types'

type AnyErr = Error & Record<string, unknown>
function mkErr(message = 'boom', props: Record<string, unknown> = {}): AnyErr {
  return Object.assign(new Error(message), props) as AnyErr
}
/** 取某级别最近一次调用的日志数据对象（error/warn/info 签名不同，做兼容提取） */
function lastData(fn: ReturnType<typeof vi.fn>): Record<string, any> | undefined {
  const calls = fn.mock.calls
  if (!calls.length) return undefined
  const args = calls[calls.length - 1]
  return (args.find((a) => a && typeof a === 'object' && !('stack' in (a as object))) ??
    args[args.length - 1] ?? {}) as Record<string, any>
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.SENTRY_DSN
  delete process.env.DATADOG_API_KEY
})
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.SENTRY_DSN
  delete process.env.DATADOG_API_KEY
})

describe('logApiError 严重度路由（按 statusCode）', () => {
  it('5xx → logger.error("API Server Error")，且数据含 type/message/statusCode/timestamp', () => {
    logApiError(mkErr('down', { statusCode: 503 }), { path: '/x' }, false)
    expect(h.logger.error).toHaveBeenCalledTimes(1)
    expect(h.logger.warn).not.toHaveBeenCalled()
    const [title, , data] = h.logger.error.mock.calls[0]
    expect(title).toBe('API Server Error')
    expect(data).toMatchObject({ message: 'down', statusCode: 503 })
    expect(typeof data.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })
  it('4xx → logger.warn("API Client Error")', () => {
    logApiError(mkErr('gone', { statusCode: 404 }), {}, false)
    expect(h.logger.warn).toHaveBeenCalledTimes(1)
    expect(h.logger.error).not.toHaveBeenCalled()
    expect(h.logger.warn.mock.calls[0][0]).toBe('API Client Error')
  })
  it('2xx/3xx → logger.info("API Error")', () => {
    logApiError(mkErr('redir', { statusCode: 302 }), {}, false)
    expect(h.logger.info).toHaveBeenCalledTimes(1)
    expect(h.logger.info.mock.calls[0][0]).toBe('API Error')
  })
  it('边界：500→error、499→warn、400→warn', () => {
    logApiError(mkErr('a', { statusCode: 500 }), {}, false)
    logApiError(mkErr('b', { statusCode: 499 }), {}, false)
    logApiError(mkErr('c', { statusCode: 400 }), {}, false)
    expect(h.logger.error).toHaveBeenCalledTimes(1)
    expect(h.logger.warn).toHaveBeenCalledTimes(2)
  })
  it('statusCode 优先于 type：VALIDATION 类型但 statusCode=500 走 error', () => {
    logApiError(mkErr('x', { type: ErrorType.VALIDATION, statusCode: 500 }), {}, false)
    expect(h.logger.error).toHaveBeenCalledTimes(1)
    expect(h.logger.warn).not.toHaveBeenCalled()
  })
  it('无 statusCode 时仅有 status 字段也能提取', () => {
    logApiError(mkErr('unauth', { status: 401 }), {}, false)
    expect(h.logger.warn).toHaveBeenCalledTimes(1)
    expect(lastData(h.logger.warn)?.statusCode).toBe(401)
  })
})

describe('logApiError 严重度路由（按 type，无 statusCode）', () => {
  it.each([ErrorType.VALIDATION, ErrorType.BAD_REQUEST, ErrorType.NOT_FOUND, ErrorType.UNAUTHORIZED, ErrorType.FORBIDDEN])(
    '%s → warn',
    (type) => {
      logApiError(mkErr('m', { type }), {}, false)
      expect(h.logger.warn).toHaveBeenCalledTimes(1)
      expect(h.logger.error).not.toHaveBeenCalled()
    },
  )
  it.each([ErrorType.INTERNAL, ErrorType.SERVICE_UNAVAILABLE])('%s → error', (type) => {
    logApiError(mkErr('m', { type }), {}, false)
    expect(h.logger.error).toHaveBeenCalledTimes(1)
  })
  it('未知类型（无 type/code）默认 error，type=UNKNOWN', () => {
    logApiError(mkErr('m'), {}, false)
    expect(h.logger.error).toHaveBeenCalledTimes(1)
    const data = h.logger.error.mock.calls[0][2]
    expect(data.type).toBe('UNKNOWN')
  })
  it('无 type 时回退到 code 字段', () => {
    logApiError(mkErr('m', { code: 'E_CUSTOM' }), {}, false)
    expect(h.logger.error.mock.calls[0][2].type).toBe('E_CUSTOM')
  })
})

describe('logApiError stack 暴露与 retryInfo', () => {
  it('isDevelopment=true 时带 stack，false 时不带', () => {
    logApiError(mkErr('dev'), {}, true)
    expect(h.logger.error.mock.calls[0][2].stack).toContain('dev')
    vi.clearAllMocks()
    logApiError(mkErr('prod'), {}, false)
    expect(h.logger.error.mock.calls[0][2].stack).toBeUndefined()
  })
  it('错误带 __retryAttempts/__retryConfig 时透传 retryInfo', () => {
    const e = mkErr('retryable', { statusCode: 500, __retryAttempts: 3, __retryConfig: { maxAttempts: 3 } })
    logApiError(e, {}, false)
    expect(h.logger.error.mock.calls[0][2].retryInfo).toEqual({ attempts: 3, config: { maxAttempts: 3 } })
  })
  it('仅有 __retryAttempts 时 config 为 {}', () => {
    logApiError(mkErr('r', { __retryAttempts: 1 }), {}, false)
    expect(h.logger.error.mock.calls[0][2].retryInfo).toEqual({ attempts: 1, config: {} })
  })
  it('无 retry 元信息时 retryInfo 为 undefined', () => {
    logApiError(mkErr('plain', { statusCode: 500 }), {}, false)
    expect(h.logger.error.mock.calls[0][2].retryInfo).toBeUndefined()
  })
})

describe('logApiError 敏感数据脱敏', () => {
  it('metadata 中 password/token/secret/apiKey/authorization（大小写不敏感、子串匹配）脱敏，其余保留', () => {
    const meta = { password: 'p1', Password: 'p2', authToken: 't', mySecretKey: 's', apiKey: 'k', Authorization: 'Bearer x', keep: 'v', note: 'ok' }
    logApiError(mkErr('m', { statusCode: 500 }), { metadata: meta }, false)
    const logged = h.logger.error.mock.calls[0][2].context.metadata
    expect(logged).toEqual({
      password: '[REDACTED]', Password: '[REDACTED]', authToken: '[REDACTED]',
      mySecretKey: '[REDACTED]', apiKey: '[REDACTED]', Authorization: '[REDACTED]',
      keep: 'v', note: 'ok',
    })
  })
  it('不污染调用方原始 metadata 对象', () => {
    const meta = { password: 'p1', keep: 'v' }
    logApiError(mkErr('m', { statusCode: 500 }), { metadata: meta }, false)
    expect(meta.password).toBe('p1')
  })
  it('嵌套对象/数组中的敏感键同样脱敏（防深层泄漏）', () => {
    const meta = { user: { password: 'nested-p', name: 'n' }, list: [{ token: 'arr-t' }, { ok: 1 }] }
    logApiError(mkErr('m', { statusCode: 500 }), { metadata: meta }, false)
    const logged = h.logger.error.mock.calls[0][2].context.metadata
    expect(logged.user.password).toBe('[REDACTED]')
    expect(logged.user.name).toBe('n')
    expect(logged.list[0].token).toBe('[REDACTED]')
    expect(logged.list[1].ok).toBe(1)
  })
  it('无 metadata 时 context.metadata 为 undefined 且不抛', () => {
    expect(() => logApiError(mkErr('m', { statusCode: 500 }), { path: '/a' }, false)).not.toThrow()
    expect(h.logger.error.mock.calls[0][2].context).toMatchObject({ path: '/a' })
    expect(h.logger.error.mock.calls[0][2].context.metadata).toBeUndefined()
  })
  it('context 其余字段原样透传', () => {
    logApiError(mkErr('m', { statusCode: 400 }), { requestId: 'r1', userId: 'u1', ip: '1.2.3.4', path: '/p', method: 'POST', duration: 12 }, false)
    expect(h.logger.warn.mock.calls[0][1].context).toMatchObject({ requestId: 'r1', userId: 'u1', ip: '1.2.3.4', path: '/p', method: 'POST', duration: 12 })
  })
})

describe('logApiError 外部监控占位分支', () => {
  it('设置 SENTRY_DSN 时打 debug 提示，DATADOG_API_KEY 时亦然', () => {
    process.env.SENTRY_DSN = 'https://example.invalid/1'
    logApiError(mkErr('m', { statusCode: 500 }), {}, false)
    expect(h.logger.debug).toHaveBeenCalledWith('Error would be sent to Sentry', { sentryDsn: process.env.SENTRY_DSN })
    vi.clearAllMocks()
    delete process.env.SENTRY_DSN
    process.env.DATADOG_API_KEY = 'dd-key'
    logApiError(mkErr('m', { statusCode: 500 }), {}, false)
    expect(h.logger.debug).toHaveBeenCalledWith('Error would be sent to DataDog')
  })
  it('未配置外部监控时不打该 debug', () => {
    logApiError(mkErr('m', { statusCode: 500 }), {}, false)
    expect(h.logger.debug).not.toHaveBeenCalled()
  })
})

describe('logApiSuccess', () => {
  it('默认 statusCode=200，带时间戳与上下文', () => {
    logApiSuccess({ path: '/ok', requestId: 'r9' })
    expect(h.logger.info).toHaveBeenCalledTimes(1)
    const [title, data] = h.logger.info.mock.calls[0]
    expect(title).toBe('API Success')
    expect(data).toMatchObject({ path: '/ok', requestId: 'r9', statusCode: 200 })
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })
  it('显式 statusCode 覆盖默认值', () => {
    logApiSuccess({ path: '/created' }, 201)
    expect(h.logger.info.mock.calls[0][1].statusCode).toBe(201)
  })
})

const mkReq = (headers: Record<string, string> = {}, url = 'https://x.test/api/p?q=1') =>
  new Request(url, { headers })

describe('createApiContext / extractUserId', () => {
  it('提取 requestId/ip(x-forwarded-for 优先)/path/method/userAgent', () => {
    const ctx = createApiContext(mkReq({ 'x-request-id': 'rid', 'x-forwarded-for': '1.1.1.1, 2.2.2.2', 'x-real-ip': '9.9.9.9', 'user-agent': 'UA/1' }))
    expect(ctx).toMatchObject({ requestId: 'rid', ip: '1.1.1.1, 2.2.2.2', path: '/api/p', method: 'GET', userAgent: 'UA/1' })
  })
  it('无 x-forwarded-for 时回退 x-real-ip；两者皆无为 undefined', () => {
    expect(createApiContext(mkReq({ 'x-real-ip': '9.9.9.9' })).ip).toBe('9.9.9.9')
    const ctx = createApiContext(mkReq())
    expect(ctx.ip).toBeUndefined(); expect(ctx.requestId).toBeUndefined(); expect(ctx.userAgent).toBeUndefined()
  })
  it('additionalContext 可覆盖默认提取值', () => {
    const ctx = createApiContext(mkReq({ 'x-request-id': 'orig' }), { requestId: 'override', userId: 'u7', duration: 5 })
    expect(ctx).toMatchObject({ requestId: 'override', userId: 'u7', duration: 5 })
  })
  it('根路径请求 path 为 /', () => {
    expect(createApiContext(mkReq({}, 'https://x.test/')).path).toBe('/')
  })
  it('extractUserId：x-user-id 优先于 user-id，皆无 undefined', () => {
    expect(extractUserId(mkReq({ 'x-user-id': 'a', 'user-id': 'b' }))).toBe('a')
    expect(extractUserId(mkReq({ 'user-id': 'b' }))).toBe('b')
    expect(extractUserId(mkReq())).toBeUndefined()
  })
})

describe('calculateDuration / createPerformanceLogger', () => {
  it('calculateDuration = now - startTime', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1000)
    expect(calculateDuration(250)).toBe(750)
    expect(calculateDuration(1000)).toBe(0)
    spy.mockRestore()
  })
  it('logSuccess 同时打 API Success 与 API Performance（含 duration/statusCode/responseSize）', () => {
    vi.spyOn(Date, 'now').mockReturnValue(5000)
    const perf = createPerformanceLogger(mkReq({ 'x-request-id': 'rp' }, 'https://x.test/api/things'), 4000)
    perf.logSuccess(201, 321)
    const titles = h.logger.info.mock.calls.map((c) => c[0])
    expect(titles).toContain('API Success')
    expect(titles).toContain('API Performance')
    const perfData = h.logger.info.mock.calls.find((c) => c[0] === 'API Performance')![1] as any
    expect(perfData).toMatchObject({ path: '/api/things', method: 'GET', duration: 1000, statusCode: 201, responseSize: 321 })
    expect(perf.getDuration()).toBe(1000)
    vi.restoreAllMocks()
  })
  it('logSuccess 默认 statusCode=200、responseSize 可省', () => {
    const perf = createPerformanceLogger(mkReq(), Date.now())
    perf.logSuccess()
    const perfData = h.logger.info.mock.calls.find((c) => c[0] === 'API Performance')![1] as any
    expect(perfData.statusCode).toBe(200)
    expect(perfData.responseSize).toBeUndefined()
  })
  it('logError 走 logApiError 路由：500 → logger.error 且 context 带 duration', () => {
    vi.spyOn(Date, 'now').mockReturnValue(8000)
    const perf = createPerformanceLogger(mkReq({}, 'https://x.test/api/z'), 7000)
    perf.logError(mkErr('kaboom', { statusCode: 500 }))
    expect(h.logger.error).toHaveBeenCalledTimes(1)
    expect(h.logger.error.mock.calls[0][2].context).toMatchObject({ path: '/api/z', duration: 1000 })
    vi.restoreAllMocks()
  })
})

describe('ErrorStatistics 深测', () => {
  it('同类型不同 path 分开计数；无 path 时以类型为键', () => {
    const s = new ErrorStatistics()
    s.record('E', '/a'); s.record('E', '/b'); s.record('E', '/a'); s.record('E')
    expect(s.getCount('E', '/a')).toBe(2)
    expect(s.getCount('E', '/b')).toBe(1)
    expect(s.getCount('E')).toBe(1)
    expect(s.getCount('UNKNOWN')).toBe(0)
  })
  it('record 刷新 lastSeen', () => {
    const s = new ErrorStatistics()
    const spy = vi.spyOn(Date, 'now')
    spy.mockReturnValueOnce(1000).mockReturnValueOnce(2500)
    s.record('E', '/a'); s.record('E', '/a')
    expect(s.getAll()['E:/a'].lastSeen).toBe(2500)
    spy.mockRestore()
  })
  it('getAll 返回的条目是副本：外部篡改不影响内部计数', () => {
    const s = new ErrorStatistics()
    s.record('E', '/a')
    const all = s.getAll()
    all['E:/a'].count = 999
    expect(s.getCount('E', '/a')).toBe(1)
  })
  it('getHighFrequencyErrors：阈值含等号、按 count 降序、无 path 条目可命中', () => {
    const s = new ErrorStatistics()
    for (let i = 0; i < 5; i++) s.record('A')
    for (let i = 0; i < 3; i++) s.record('B', '/x')
    s.record('C')
    const res = s.getHighFrequencyErrors(3)
    expect(res.map((r) => r.key)).toEqual(['A', 'B:/x'])
    expect(res[0].count).toBe(5)
    expect(s.getHighFrequencyErrors(6)).toEqual([])
  })
  it('getHighFrequencyErrors 条目含 lastSeen', () => {
    const s = new ErrorStatistics()
    vi.spyOn(Date, 'now').mockReturnValue(4242)
    s.record('A'); s.record('A')
    expect(s.getHighFrequencyErrors(2)[0]).toMatchObject({ key: 'A', count: 2, lastSeen: 4242 })
    vi.restoreAllMocks()
  })
  it('reset 清空全部', () => {
    const s = new ErrorStatistics()
    s.record('A'); s.record('B', '/x')
    s.reset()
    expect(s.getAll()).toEqual({})
    expect(s.getHighFrequencyErrors(1)).toEqual([])
  })
  it('全局单例 globalErrorStats 可用', () => {
    expect(globalErrorStats).toBeInstanceOf(ErrorStatistics)
    const before = globalErrorStats.getCount('UNIT_MARKER', '/probe')
    globalErrorStats.record('UNIT_MARKER', '/probe')
    expect(globalErrorStats.getCount('UNIT_MARKER', '/probe')).toBe(before + 1)
  })
})
