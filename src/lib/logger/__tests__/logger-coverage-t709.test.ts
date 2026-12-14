/**
 * T709 logger coverage — 真实实现行为测试。
 * tests/setup.ts 全局 mock 了 '@/lib/logger'，故经 vi.importActual 加载真实
 * ../index；仅 mock 外部边界：@sentry/nextjs、console、fetch、navigator.sendBeacon。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sanitize as utilSanitize, shouldLog, createLogEntry } from '../utils'
import { ActivityType, ActivityCategory } from '../activity-types'

const sentry = vi.hoisted(() => {
  const scope = {
    setTag: vi.fn(), setUser: vi.fn(), setContext: vi.fn(), setLevel: vi.fn(),
  }
  return {
    scope,
    withScope: vi.fn((cb: (s: typeof scope) => void) => cb(scope)),
    addBreadcrumb: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
  }
})
vi.mock('@sentry/nextjs', () => ({
  withScope: sentry.withScope,
  addBreadcrumb: sentry.addBreadcrumb,
  captureException: sentry.captureException,
  captureMessage: sentry.captureMessage,
  SeverityLevel: undefined,
}))

type Actual = typeof import('../index')
const DEFAULT_SANITIZE = ['password','token','secret','apiKey','api_key','apikey','authorization','cookie','creditCard','ssn','accessToken','refreshToken','refresh_token','privateKey','private_key','clientSecret','client_secret','oauthToken','oauth_token','sessionToken','session_token','jwt','bearer','csrfToken','csrf_token','otp','oneTimePassword','pin','cvc','cvv','cardNumber','card_number']

let actual: Actual
let spies: Record<'debug'|'info'|'warn'|'error', ReturnType<typeof vi.spyOn>>
let origSendBeacon: unknown

beforeEach(async () => {
  actual = await vi.importActual<Actual>('../index')
  actual.logger.clearContext()
  actual.logger.updateConfig({
    minLevel: 'debug', enableConsole: true, enableSentry: false,
    enableRemote: false, remoteEndpoint: undefined, includeContext: true,
    sanitizeFields: [...DEFAULT_SANITIZE],
  })
  spies = {
    debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  }
  vi.clearAllMocks()
  origSendBeacon = (navigator as unknown as Record<string, unknown>).sendBeacon
  Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true })
})

afterEach(() => {
  actual.logger.clearContext()
  actual.logger.updateConfig({
    minLevel: 'debug', enableConsole: false, enableSentry: false,
    enableRemote: false, remoteEndpoint: undefined, includeContext: true,
    sanitizeFields: [...DEFAULT_SANITIZE],
  })
  Object.defineProperty(navigator, 'sendBeacon', { value: origSendBeacon, configurable: true })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const allConsole = () => [...spies.debug.mock.calls, ...spies.info.mock.calls, ...spies.warn.mock.calls, ...spies.error.mock.calls]
const lastData = () => {
  const calls = allConsole()
  return calls[calls.length - 1][2] as Record<string, unknown>
}

describe('T709 级别过滤与控制台路由', () => {
  it('minLevel=warn 时 debug/info 被过滤，warn/error 通过', () => {
    actual.logger.updateConfig({ minLevel: 'warn' })
    actual.logger.debug('d'); actual.logger.info('i')
    expect(allConsole()).toHaveLength(0)
    actual.logger.warn('w'); actual.logger.error('e', new Error('x'))
    expect(spies.warn).toHaveBeenCalledTimes(1)
    expect(spies.error).toHaveBeenCalledTimes(1)
  })

  it('minLevel=fatal 时仅 fatal 输出', () => {
    actual.logger.updateConfig({ minLevel: 'fatal' })
    actual.logger.error('e', new Error('x'))
    expect(allConsole()).toHaveLength(0)
    actual.logger.fatal('f', new Error('y'))
    expect(spies.error).toHaveBeenCalledTimes(1)
  })

  it('各级别路由到对应 console 方法且带级别前缀', () => {
    actual.logger.debug('dbg'); actual.logger.info('inf')
    actual.logger.warn('wrn'); actual.logger.error('err', new Error('e'))
    expect(String(spies.debug.mock.calls[0][0])).toContain('[DEBUG]')
    expect(String(spies.info.mock.calls[0][0])).toContain('[INFO]')
    expect(String(spies.warn.mock.calls[0][0])).toContain('[WARN]')
    expect(String(spies.error.mock.calls[0][0])).toContain('[ERROR]')
    expect(spies.info.mock.calls[0][1]).toBe('inf')
  })

  it('fatal 路由到 console.error 且前缀为 [FATAL]', () => {
    actual.logger.fatal('dead', new Error('boom'))
    expect(spies.error).toHaveBeenCalledTimes(1)
    expect(String(spies.error.mock.calls[0][0])).toContain('[FATAL]')
  })

  it('enableConsole=false 时任何级别都不输出', () => {
    actual.logger.updateConfig({ enableConsole: false })
    actual.logger.warn('w'); actual.logger.error('e', new Error('x'))
    expect(allConsole()).toHaveLength(0)
  })

  it('updateConfig 只覆盖给定字段，其余保持', () => {
    actual.logger.updateConfig({ minLevel: 'error' })
    actual.logger.warn('suppressed')
    expect(spies.warn).not.toHaveBeenCalled()
    actual.logger.error('kept', new Error('x')) // enableConsole 仍 true
    expect(spies.error).toHaveBeenCalledTimes(1)
  })
})

describe('T709 上下文 set/clear/child/includeContext', () => {
  it('setContext 注入到控制台数据的 _context', () => {
    actual.logger.setContext({ userId: 'u-1', route: '/home' })
    actual.logger.info('hi', { a: 1 })
    expect(lastData()._context).toMatchObject({ userId: 'u-1', route: '/home' })
  })

  it('clearContext 后 _context 为空对象', () => {
    actual.logger.setContext({ userId: 'u-1' })
    actual.logger.clearContext()
    actual.logger.info('hi')
    expect(lastData()._context).toEqual({})
  })

  it('includeContext=false 时不注入 _context', () => {
    actual.logger.setContext({ userId: 'u-1' })
    actual.logger.updateConfig({ includeContext: false })
    actual.logger.info('hi', { a: 1 })
    expect(lastData()).not.toHaveProperty('_context')
  })

  it('child 继承父上下文并可覆盖同名字段，父不受污染', () => {
    actual.logger.setContext({ userId: 'parent', sessionId: 's1' })
    const child = actual.logger.child({ userId: 'child' })
    child.info('from child')
    expect(lastData()._context).toEqual({ userId: 'child', sessionId: 's1' })
    actual.logger.info('from parent')
    expect(lastData()._context).toEqual({ userId: 'parent', sessionId: 's1' })
  })

  it('child 的 updateConfig 不影响父 logger', () => {
    const child = actual.logger.child({})
    child.updateConfig({ minLevel: 'fatal', enableConsole: false })
    child.warn('child suppressed')
    actual.logger.warn('parent visible')
    expect(spies.warn).toHaveBeenCalledTimes(1)
    expect(spies.warn.mock.calls[0][1]).toBe('parent visible')
  })
})

describe('T709 脱敏', () => {
  it('顶层敏感字段（password/token/apiKey/creditCard/ssn）被 REDACTED，普通字段保留', () => {
    actual.logger.info('m', { password: 'p1', token: 't1', apiKey: 'k1', creditCard: '4111', ssn: '123', userId: 'u9' })
    const d = lastData()
    for (const k of ['password', 'token', 'apiKey', 'creditCard', 'ssn']) expect(d[k]).toBe('[REDACTED]')
    expect(d.userId).toBe('u9')
  })

  it('字段名子串匹配且大小写不敏感（myTokenValue / PASSWORD）', () => {
    actual.logger.info('m', { myTokenValue: 'x', PASSWORD: 'y' })
    expect(lastData().myTokenValue).toBe('[REDACTED]')
    expect(lastData().PASSWORD).toBe('[REDACTED]')
  })

  it('嵌套对象递归脱敏，原对象不被修改', () => {
    const orig = { user: { name: 'Ann', refreshToken: 'rt-secret' } }
    actual.logger.info('m', orig)
    expect((lastData().user as Record<string, unknown>).refreshToken).toBe('[REDACTED]')
    expect((lastData().user as Record<string, unknown>).name).toBe('Ann')
    expect(orig.user.refreshToken).toBe('rt-secret')
  })

  it('自定义 sanitizeFields 生效且默认字段不再脱敏', () => {
    actual.logger.updateConfig({ sanitizeFields: ['internalId'] })
    actual.logger.info('m', { internalId: 'x1', password: 'now-visible' })
    expect(lastData().internalId).toBe('[REDACTED]')
    expect(lastData().password).toBe('now-visible')
  })

  it('无敏感命中的长字母数字字符串值被脱敏，短普通字符串保留', () => {
    actual.logger.info('m', { note: 'abcdefghijklmnopqrstuvwxyz123456', city: 'Shanghai' })
    expect(lastData().note).toBe('[REDACTED]')
    expect(lastData().city).toBe('Shanghai')
  })

  it('Bearer 令牌字符串值被脱敏', () => {
    actual.logger.info('m', { header: 'Bearer abcdefghijklmnopqrstuvwxyz012345' })
    expect(lastData().header).toBe('[REDACTED]')
  })

  it('非字符串值的普通数字/布尔/null 保持原样', () => {
    actual.logger.info('m', { count: 42, ok: true, missing: null })
    expect(lastData()).toMatchObject({ count: 42, ok: true, missing: null })
  })
})

describe('T709 error 形态兼容与格式化', () => {
  it('Error 实例：dev 格式化含 name/message 与栈', () => {
    const err = new TypeError('bad input')
    actual.logger.error('failed', err, { step: 1 })
    const details = String(spies.error.mock.calls[0][2])
    expect(details).toContain('TypeError: bad input')
    expect(details).toContain('bad input')
    expect(spies.error.mock.calls[0][3]).toMatchObject({ step: 1 })
  })

  it('字符串 error 被转为 Error 并格式化输出', () => {
    actual.logger.error('failed', 'plain string failure')
    const details = String(spies.error.mock.calls[0][2])
    expect(details).toContain('plain string failure')
  })

  it('历史形态普通对象第二参：剥离 error、合并其余字段并脱敏', () => {
    actual.logger.error('hist', { userId: 'u-7', token: 'tok-secret', error: new Error('nested boom') })
    const joined = JSON.stringify(spies.error.mock.calls)
    expect(joined).toContain('nested boom')
    expect(joined).not.toContain('tok-secret')
    expect(joined).toContain('[REDACTED]')
    expect(joined).toContain('u-7')
  })

  it('无 error 的 error() 仍输出空错误详情不抛错', () => {
    expect(() => actual.logger.error('no-err')).not.toThrow()
    expect(spies.error.mock.calls[0][1]).toBe('no-err')
    expect(spies.error.mock.calls[0][2]).toBe('')
  })

  it('fatal 同样兼容字符串 error 第三参 data 合并', () => {
    actual.logger.fatal('f', 'fatal-str', { code: 500 })
    expect(JSON.stringify(spies.error.mock.calls)).toContain('fatal-str')
    expect(spies.error.mock.calls[0][3]).toMatchObject({ code: 500 })
  })
})

describe('T709 分类方法与便捷导出', () => {
  it('api/auth/perf/user/business 默认走 info 级别', () => {
    actual.logger.api('a'); actual.logger.auth('au'); actual.logger.perf('p')
    actual.logger.user('u'); actual.logger.business('b')
    expect(spies.info).toHaveBeenCalledTimes(5)
    expect(spies.debug).not.toHaveBeenCalled()
  })

  it('security 默认 warn，显式 level=error 时走 console.error', () => {
    actual.logger.security('s1')
    expect(spies.warn).toHaveBeenCalledTimes(1)
    actual.logger.security('s2', undefined, 'error')
    expect(spies.error).toHaveBeenCalledTimes(1)
  })

  it('api 显式 level=debug/warn 分别路由', () => {
    actual.logger.api('d', undefined, 'debug')
    actual.logger.api('w', undefined, 'warn')
    expect(spies.debug).toHaveBeenCalledTimes(1)
    expect(spies.warn).toHaveBeenCalledTimes(1)
  })

  it('分类方法受 minLevel 过滤（auth debug 形态）', () => {
    actual.logger.updateConfig({ minLevel: 'info' })
    actual.logger.auth('login', undefined, 'debug')
    expect(allConsole()).toHaveLength(0)
  })

  it('log 便捷导出委托真实 logger 输出', () => {
    actual.log.info('via log', { x: 1 })
    actual.log.warn('via log warn')
    expect(spies.info).toHaveBeenCalledTimes(1)
    expect(spies.warn).toHaveBeenCalledTimes(1)
    expect(lastData()).toMatchObject({})
  })

  it('log.error 委托并保留错误格式化', () => {
    actual.log.error('via log err', new Error('le-boom'))
    expect(String(spies.error.mock.calls[0][2])).toContain('le-boom')
  })
})

describe('T709 Sentry 路由（外部边界 mock）', () => {
  beforeEach(() => actual.logger.updateConfig({ enableSentry: true }))

  it('error 触发 captureException 且 scope 带 category/level 标签', () => {
    const err = new Error('sentry-boom')
    actual.logger.error('oops', err, { k: 'v' })
    expect(sentry.captureException).toHaveBeenCalledWith(err)
    expect(sentry.scope.setTag).toHaveBeenCalledWith('category', 'app')
    expect(sentry.scope.setTag).toHaveBeenCalledWith('level', 'error')
    expect(sentry.scope.setLevel).toHaveBeenCalledWith('error')
    expect(sentry.addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ message: 'oops', category: 'app' }))
  })

  it('fatal 无 error 时 captureMessage 且 level=fatal、scope level=fatal', () => {
    actual.logger.fatal('fatal-msg')
    expect(sentry.captureMessage).toHaveBeenCalledWith('fatal-msg', 'fatal')
    expect(sentry.scope.setLevel).toHaveBeenCalledWith('fatal')
  })

  it('info/warn 不触发 Sentry', () => {
    actual.logger.info('i'); actual.logger.warn('w')
    expect(sentry.withScope).not.toHaveBeenCalled()
    expect(sentry.captureException).not.toHaveBeenCalled()
    expect(sentry.captureMessage).not.toHaveBeenCalled()
  })

  it('上下文 userId/requestId/route 映射到 Sentry user 与 tags，data 成为 log_data', () => {
    actual.logger.setContext({ userId: 'u-42', requestId: 'r-1', route: '/pay' })
    actual.logger.error('ctx', new Error('x'), { orderId: 'o1' })
    expect(sentry.scope.setUser).toHaveBeenCalledWith({ id: 'u-42' })
    expect(sentry.scope.setTag).toHaveBeenCalledWith('request_id', 'r-1')
    expect(sentry.scope.setTag).toHaveBeenCalledWith('route', '/pay')
    expect(sentry.scope.setContext).toHaveBeenCalledWith('log_data', { orderId: 'o1' })
  })

  it('enableSentry=false 时 error 不发往 Sentry', () => {
    actual.logger.updateConfig({ enableSentry: false })
    actual.logger.error('quiet', new Error('x'))
    expect(sentry.captureException).not.toHaveBeenCalled()
  })
})

describe('T709 远程路由（外部边界 mock）', () => {
  beforeEach(() => actual.logger.updateConfig({ enableRemote: true, remoteEndpoint: 'https://logs.example/collect' }))

  it('有 sendBeacon 时优先用 sendBeacon 且 payload 为含消息的 JSON', () => {
    const beacon = vi.fn((..._args: unknown[]) => true)
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true })
    actual.logger.info('remote-msg', { a: 1 })
    expect(beacon).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(String(beacon.mock.calls[0]![1]))
    expect(payload).toMatchObject({ level: 'info', category: 'app', message: 'remote-msg' })
    expect(typeof payload.timestamp).toBe('string')
  })

  it('无 sendBeacon 时回退 fetch POST', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    actual.logger.info('fetch-msg')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('https://logs.example/collect')
    expect(JSON.parse(String((fetchMock.mock.calls[0]![1] as unknown as RequestInit).body))).toMatchObject({ message: 'fetch-msg' })
  })

  it('fetch 抛错时日志调用本身不抛错（静默失败）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('net down') }))
    expect(() => actual.logger.info('will-fail-remote')).not.toThrow()
    await new Promise(r => setTimeout(r, 10))
  })

  it('未配 remoteEndpoint 时即使 enableRemote=true 也不发请求', () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    actual.logger.updateConfig({ remoteEndpoint: undefined })
    actual.logger.info('no-endpoint')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('T709 utils 补充行为', () => {
  it('shouldLog 全级别真值表（minLevel=warn）', () => {
    expect(shouldLog('debug', 'warn')).toBe(false)
    expect(shouldLog('info', 'warn')).toBe(false)
    expect(shouldLog('warn', 'warn')).toBe(true)
    expect(shouldLog('error', 'warn')).toBe(true)
    expect(shouldLog('fatal', 'warn')).toBe(true)
    expect(shouldLog('debug', 'debug')).toBe(true)
    expect(shouldLog('error', 'fatal')).toBe(false)
  })

  it('util sanitize 空字段列表时仅递归拷贝、值不变', () => {
    const input = { a: 1, nested: { token: 'kept-with-empty-fields' } }
    const out = utilSanitize(input, [])
    expect(out).toEqual(input)
    expect(out).not.toBe(input)
    expect(out.nested).not.toBe(input.nested)
  })

  it('util sanitize 按传入字段脱敏（含子串与嵌套）', () => {
    const out = utilSanitize({ userSecretNote: 'x', inner: { myKey: 'y' }, ok: 'z' }, ['secret', 'key'])
    expect(out.userSecretNote).toBe('[REDACTED]')
    expect((out.inner as Record<string, unknown>).myKey).toBe('[REDACTED]')
    expect(out.ok).toBe('z')
  })

  it('createLogEntry 时间戳为可解析 ISO 字符串且保留 error/context 引用', () => {
    const err = new Error('e1')
    const ctx = { userId: 'u1' }
    const entry = createLogEntry('error', 'api', 'msg', { a: 1 }, err, ctx)
    expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false)
    expect(entry.error).toBe(err)
    expect(entry.context).toBe(ctx)
    expect(entry.data).toEqual({ a: 1 })
  })
})

describe('T709 activity-types 枚举完整性', () => {
  it('ActivityCategory 恰有 9 类且值唯一', () => {
    const vals = Object.values(ActivityCategory)
    expect(vals).toHaveLength(9)
    expect(new Set(vals).size).toBe(9)
    expect(vals).toContain('authentication')
  })

  it('ActivityType 值全部唯一且覆盖 auth/task/project/security/api 代表项', () => {
    const vals = Object.values(ActivityType)
    expect(new Set(vals).size).toBe(vals.length)
    expect(vals.length).toBeGreaterThanOrEqual(40)
    expect(ActivityType.AUTH_LOGIN).toBe('auth_login')
    expect(ActivityType.TASK_COMPLETE).toBe('task_complete')
    expect(ActivityType.SECURITY_LOGIN_FAILED).toBe('security_login_failed')
    expect(ActivityType.API_REQUEST).toBe('api_request')
    expect(ActivityType.OTHER).toBe('other')
  })
})
