/**
 * R293-C —— `src/lib/api/user-messages.ts` + `src/lib/api/api-performance-logger.ts` 直测
 *
 * 覆盖目标：
 * - user-messages.ts        错误码 → 文案映射（zh/en 双语）、兜底、locale 解析、自定义错误码、扩展对象
 * - api-performance-logger.ts 阈值常量、耗时分级、慢查询判定、指标记录、包装器
 *
 * 契约来源：直接阅读生产源码（本文件只锁定**现状行为**，不修改任何生产代码）。
 * 外部边界仅 mock 两处：`@/lib/logger`（日志出口）与 `@/lib/monitoring`（指标出口），
 * 以及 `perf_hooks`（时间源）——模块内部逻辑全部走真实代码。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  getUserFriendlyError,
  getUserFriendlyErrorSync,
  getLocaleFromRequest,
  getCustomErrorMessage,
  createUserErrorExtension,
  CUSTOM_ERROR_MESSAGES,
  type UserError,
  type SupportedLocale,
} from '../user-messages'

import { ErrorType } from '../error-types'

import {
  PERFORMANCE_THRESHOLDS,
  logApiPerformance,
  checkSlowQuery,
  withPerformanceTracking,
  getPerformanceSummary,
  type PerformanceMetadata,
} from '../api-performance-logger'

// ---------------------------------------------------------------------------
// 外部边界 mock
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
  }
  logger.child.mockReturnValue(logger)
  return {
    logger,
    recordCustomMetric: vi.fn(),
    clock: { now: 1000 },
  }
})

const loggerMock = mocks.logger
const recordCustomMetricMock = mocks.recordCustomMetric

vi.mock('@/lib/logger', () => ({
  logger: mocks.logger,
  log: mocks.logger,
  default: mocks.logger,
}))

vi.mock('@/lib/monitoring', () => ({
  recordCustomMetric: mocks.recordCustomMetric,
}))

// 可控时间源：perf_hooks 的 performance.now() 由 mocks.clock.now 决定
vi.mock('perf_hooks', () => {
  const perf = {
    now: () => mocks.clock.now,
  }
  return {
    performance: perf,
    default: { performance: perf },
  }
})

function setNow(value: number): void {
  mocks.clock.now = value
}

// ---------------------------------------------------------------------------
// 公共数据
// ---------------------------------------------------------------------------

const LOCALES: SupportedLocale[] = ['zh', 'en']

const ALL_ERROR_TYPES: ErrorType[] = [
  ErrorType.VALIDATION,
  ErrorType.NOT_FOUND,
  ErrorType.UNAUTHORIZED,
  ErrorType.FORBIDDEN,
  ErrorType.RATE_LIMIT,
  ErrorType.INTERNAL,
  ErrorType.BAD_REQUEST,
  ErrorType.SERVICE_UNAVAILABLE,
  ErrorType.REGISTRATION_FAILED,
  ErrorType.WEAK_PASSWORD,
  ErrorType.MISSING_TOKEN,
  ErrorType.CONFLICT,
]

function makeRequest(acceptLanguage?: string): Request {
  const headers = new Headers()
  if (acceptLanguage !== undefined) {
    headers.set('accept-language', acceptLanguage)
  }
  return new Request('http://localhost/api/test', { headers })
}

function makeMetadata(overrides: Partial<PerformanceMetadata> = {}): PerformanceMetadata {
  return {
    requestId: 'req-001',
    startTime: 1000,
    path: '/api/test',
    method: 'GET',
    query: {},
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 1. user-messages：错误码 → 文案映射
// ---------------------------------------------------------------------------

describe('user-messages：getUserFriendlyErrorSync 每个错误码的文案完整性', () => {
  it.each(ALL_ERROR_TYPES)('%s 在 zh 下返回非空 message', (errorType) => {
    const result = getUserFriendlyErrorSync(errorType, 'zh')
    expect(typeof result.message).toBe('string')
    expect(result.message.length).toBeGreaterThan(0)
  })

  it.each(ALL_ERROR_TYPES)('%s 在 en 下返回非空 message', (errorType) => {
    const result = getUserFriendlyErrorSync(errorType, 'en')
    expect(typeof result.message).toBe('string')
    expect(result.message.length).toBeGreaterThan(0)
  })

  it.each(ALL_ERROR_TYPES)('%s 在 zh 下返回非空 action', (errorType) => {
    const result = getUserFriendlyErrorSync(errorType, 'zh')
    expect(result.action.length).toBeGreaterThan(0)
  })

  it.each(ALL_ERROR_TYPES)('%s 在 en 下返回非空 action', (errorType) => {
    const result = getUserFriendlyErrorSync(errorType, 'en')
    expect(result.action.length).toBeGreaterThan(0)
  })

  it.each(ALL_ERROR_TYPES)('%s 的 zh 与 en 文案不同（不是漏翻译）', (errorType) => {
    const zh = getUserFriendlyErrorSync(errorType, 'zh')
    const en = getUserFriendlyErrorSync(errorType, 'en')
    expect(zh.message).not.toBe(en.message)
    expect(zh.action).not.toBe(en.action)
  })

  it.each(ALL_ERROR_TYPES)('%s 的 sync 版不抛异常且字段完整', (errorType) => {
    let result: UserError | undefined
    expect(() => {
      result = getUserFriendlyErrorSync(errorType, 'zh')
    }).not.toThrow()
    expect(result).toBeDefined()
    expect(Object.keys(result!).sort()).toEqual(['action', 'message'])
  })

  it('未知错误码 → 兜底文案，不抛异常', () => {
    const unknown = 'SOMETHING_UNKNOWN' as ErrorType
    expect(() => getUserFriendlyErrorSync(unknown, 'zh')).not.toThrow()
    const zh = getUserFriendlyErrorSync(unknown, 'zh')
    const en = getUserFriendlyErrorSync(unknown, 'en')
    expect(zh.message.length).toBeGreaterThan(0)
    expect(en.message.length).toBeGreaterThan(0)
    expect(zh.message).not.toBe(en.message)
  })

  it('未知错误码 → 兜底文案为「发生未知错误 / An unknown error occurred」', () => {
    const unknown = 'NOPE' as ErrorType
    expect(getUserFriendlyErrorSync(unknown, 'zh').message).toBe('发生未知错误')
    expect(getUserFriendlyErrorSync(unknown, 'en').message).toBe('An unknown error occurred')
  })

  it('未知错误码 → 兜底 action 非空', () => {
    const unknown = 'NOPE' as ErrorType
    expect(getUserFriendlyErrorSync(unknown, 'zh').action.length).toBeGreaterThan(0)
    expect(getUserFriendlyErrorSync(unknown, 'en').action.length).toBeGreaterThan(0)
  })

  it('默认 locale（省略参数）→ 中文', () => {
    const result = getUserFriendlyErrorSync(ErrorType.UNAUTHORIZED)
    expect(result.message).toBe('请先登录')
    expect(result.action).toBe('去登录')
  })

  it('sync 版不返回 undefined 文案（全部 12 个错误码 × 2 语言）', () => {
    for (const errorType of ALL_ERROR_TYPES) {
      for (const locale of LOCALES) {
        const r = getUserFriendlyErrorSync(errorType, locale)
        expect(r.message).toBeTruthy()
        expect(r.action).toBeTruthy()
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 2. user-messages：async 版语义一致性
// ---------------------------------------------------------------------------

describe('user-messages：getUserFriendlyError（async）与 sync 版语义一致', () => {
  it.each(ALL_ERROR_TYPES)('%s 的 async zh 文案与 sync 相同', async (errorType) => {
    const asyncResult = await getUserFriendlyError(errorType, 'zh')
    const syncResult = getUserFriendlyErrorSync(errorType, 'zh')
    expect(asyncResult.message).toBe(syncResult.message)
    expect(asyncResult.action).toBe(syncResult.action)
  })

  it.each(ALL_ERROR_TYPES)('%s 的 async en 文案与 sync 相同', async (errorType) => {
    const asyncResult = await getUserFriendlyError(errorType, 'en')
    const syncResult = getUserFriendlyErrorSync(errorType, 'en')
    expect(asyncResult.message).toBe(syncResult.message)
    expect(asyncResult.action).toBe(syncResult.action)
  })

  it.each(ALL_ERROR_TYPES)('%s 的 async 版额外返回 help 文本', async (errorType) => {
    for (const locale of LOCALES) {
      const result = await getUserFriendlyError(errorType, locale)
      expect(result.help).toBeDefined()
      expect(result.help!.length).toBeGreaterThan(0)
    }
  })

  it.each(ALL_ERROR_TYPES)('%s 的 async zh 与 en 文案不同', async (errorType) => {
    const zh = await getUserFriendlyError(errorType, 'zh')
    const en = await getUserFriendlyError(errorType, 'en')
    expect(zh.message).not.toBe(en.message)
    expect(zh.help).not.toBe(en.help)
  })

  it('async 版未知错误码 → 兜底文案，不 reject', async () => {
    const unknown = 'MYSTERY' as ErrorType
    await expect(getUserFriendlyError(unknown, 'zh')).resolves.toBeDefined()
    const zh = await getUserFriendlyError(unknown, 'zh')
    const en = await getUserFriendlyError(unknown, 'en')
    expect(zh.message).toBe('发生未知错误')
    expect(en.message).toBe('An unknown error occurred')
  })

  it('async 版未知错误码 → 兜底 help 非空', async () => {
    const unknown = 'MYSTERY' as ErrorType
    const zh = await getUserFriendlyError(unknown, 'zh')
    const en = await getUserFriendlyError(unknown, 'en')
    expect(zh.help!.length).toBeGreaterThan(0)
    expect(en.help!.length).toBeGreaterThan(0)
  })

  it('async 版默认 locale → 中文', async () => {
    const result = await getUserFriendlyError(ErrorType.UNAUTHORIZED)
    expect(result.message).toBe('请先登录')
  })

  it('async 版不返回 undefined 文案（全部错误码 × 2 语言）', async () => {
    for (const errorType of ALL_ERROR_TYPES) {
      for (const locale of LOCALES) {
        const r = await getUserFriendlyError(errorType, locale)
        expect(r.message).toBeTruthy()
        expect(r.action).toBeTruthy()
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 3. user-messages：locale 解析
// ---------------------------------------------------------------------------

describe('user-messages：getLocaleFromRequest 解析 Accept-Language', () => {
  it('缺省 Accept-Language → 默认 zh', () => {
    expect(getLocaleFromRequest(makeRequest())).toBe('zh')
  })

  it('空串 Accept-Language → 默认 zh', () => {
    expect(getLocaleFromRequest(makeRequest(''))).toBe('zh')
  })

  it('zh-CN → zh', () => {
    expect(getLocaleFromRequest(makeRequest('zh-CN'))).toBe('zh')
  })

  it('zh → zh', () => {
    expect(getLocaleFromRequest(makeRequest('zh'))).toBe('zh')
  })

  it('en → en', () => {
    expect(getLocaleFromRequest(makeRequest('en'))).toBe('en')
  })

  it('en-US → en', () => {
    expect(getLocaleFromRequest(makeRequest('en-US'))).toBe('en')
  })

  it('大写 EN → en（大小写不敏感）', () => {
    expect(getLocaleFromRequest(makeRequest('EN-US'))).toBe('en')
  })

  it('大写 ZH → zh', () => {
    expect(getLocaleFromRequest(makeRequest('ZH-CN'))).toBe('zh')
  })

  it('非法值 fr → 默认 zh', () => {
    expect(getLocaleFromRequest(makeRequest('fr-FR'))).toBe('zh')
  })

  it('完全乱码 → 默认 zh', () => {
    expect(getLocaleFromRequest(makeRequest('!!!'))).toBe('zh')
  })

  it('en-US,en;q=0.9,zh;q=0.8 → en（en 在首位）', () => {
    expect(getLocaleFromRequest(makeRequest('en-US,en;q=0.9,zh;q=0.8'))).toBe('en')
  })

  it('zh-CN,zh;q=0.9,en;q=0.8 → zh（zh 权重更高）', () => {
    expect(getLocaleFromRequest(makeRequest('zh-CN,zh;q=0.9,en;q=0.8'))).toBe('zh')
  })

  it('en;q=0.9,zh;q=0.8 → en', () => {
    expect(getLocaleFromRequest(makeRequest('en;q=0.9,zh;q=0.8'))).toBe('en')
  })

  it('zh;q=0.8,en;q=0.9 → 现状取首项 zh（疑似缺陷，见报告）', () => {
    // 契约期望：按 q 值取权重最高 → 应为 'en'；现状实现只看首项 → 'zh'
    expect(getLocaleFromRequest(makeRequest('zh;q=0.8,en;q=0.9'))).toBe('zh')
  })

  it('不抛异常（任何输入）', () => {
    expect(() => getLocaleFromRequest(makeRequest('*'))).not.toThrow()
  })

  it('返回值始终是受支持的 locale', () => {
    const headers = ['en', 'zh', 'fr', '', 'en-US,en;q=0.9', 'zh-Hant-TW']
    for (const h of headers) {
      expect(['zh', 'en']).toContain(getLocaleFromRequest(makeRequest(h)))
    }
  })
})

// ---------------------------------------------------------------------------
// 4. user-messages：自定义错误码
// ---------------------------------------------------------------------------

describe('user-messages：CUSTOM_ERROR_MESSAGES 与 getCustomErrorMessage', () => {
  it('CUSTOM_ERROR_MESSAGES 是非空对象', () => {
    expect(typeof CUSTOM_ERROR_MESSAGES).toBe('object')
    expect(Object.keys(CUSTOM_ERROR_MESSAGES).length).toBeGreaterThan(0)
  })

  it('每个自定义 code 都同时有 zh 与 en', () => {
    for (const code of Object.keys(CUSTOM_ERROR_MESSAGES)) {
      const entry = CUSTOM_ERROR_MESSAGES[code]
      expect(entry).toHaveProperty('zh')
      expect(entry).toHaveProperty('en')
    }
  })

  it('每个自定义 code 的 zh/en 文案均非空', () => {
    for (const code of Object.keys(CUSTOM_ERROR_MESSAGES)) {
      for (const locale of LOCALES) {
        const u = CUSTOM_ERROR_MESSAGES[code][locale]
        expect(u.message.length).toBeGreaterThan(0)
        expect(u.action.length).toBeGreaterThan(0)
        expect(u.help).toBeDefined()
        expect(u.help!.length).toBeGreaterThan(0)
      }
    }
  })

  it('自定义 code 的 zh 与 en 文案不同', () => {
    for (const code of Object.keys(CUSTOM_ERROR_MESSAGES)) {
      expect(CUSTOM_ERROR_MESSAGES[code].zh.message).not.toBe(
        CUSTOM_ERROR_MESSAGES[code].en.message
      )
    }
  })

  it('已注册自定义码 → 返回对应自定义消息', () => {
    const result = getCustomErrorMessage('GITHUB_RATE_LIMIT', 'zh')
    expect(result).not.toBeNull()
    expect(result!.message).toBe(CUSTOM_ERROR_MESSAGES.GITHUB_RATE_LIMIT.zh.message)
  })

  it('已注册自定义码（en）→ 返回 en 文案', () => {
    const result = getCustomErrorMessage('GITHUB_RATE_LIMIT', 'en')
    expect(result!.message).toBe(CUSTOM_ERROR_MESSAGES.GITHUB_RATE_LIMIT.en.message)
  })

  it('未注册自定义码 → 返回 null', () => {
    expect(getCustomErrorMessage('NOT_REGISTERED_CODE', 'zh')).toBeNull()
  })

  it('未注册自定义码（en）→ 返回 null', () => {
    expect(getCustomErrorMessage('NOT_REGISTERED_CODE', 'en')).toBeNull()
  })

  it('getCustomErrorMessage 不抛异常', () => {
    expect(() => getCustomErrorMessage('', 'zh')).not.toThrow()
  })

  it('getCustomErrorMessage 默认 locale → zh', () => {
    expect(getCustomErrorMessage('GITHUB_RATE_LIMIT')!.message).toBe(
      CUSTOM_ERROR_MESSAGES.GITHUB_RATE_LIMIT.zh.message
    )
  })
})

// ---------------------------------------------------------------------------
// 5. user-messages：createUserErrorExtension
// ---------------------------------------------------------------------------

describe('user-messages：createUserErrorExtension 扩展对象', () => {
  it('返回 userMessage / userAction / userHelp 三个字段', async () => {
    const ext = await createUserErrorExtension(ErrorType.UNAUTHORIZED, 'zh')
    expect(Object.keys(ext).sort()).toEqual(['userAction', 'userHelp', 'userMessage'])
  })

  it('userMessage 与 getUserFriendlyError 一致', async () => {
    const ext = await createUserErrorExtension(ErrorType.VALIDATION, 'en')
    const base = await getUserFriendlyError(ErrorType.VALIDATION, 'en')
    expect(ext.userMessage).toBe(base.message)
    expect(ext.userAction).toBe(base.action)
    expect(ext.userHelp).toBe(base.help)
  })

  it('未知错误码 → 兜底文案，仍返回完整对象', async () => {
    const ext = await createUserErrorExtension('NOPE' as ErrorType, 'zh')
    expect(ext.userMessage).toBe('发生未知错误')
    expect(ext.userAction!.length).toBeGreaterThan(0)
    expect(ext.userHelp!.length).toBeGreaterThan(0)
  })

  it('可序列化（JSON.stringify 不抛异常且不丢字段）', async () => {
    const ext = await createUserErrorExtension(ErrorType.FORBIDDEN, 'zh')
    const json = JSON.stringify(ext)
    const parsed = JSON.parse(json) as Record<string, unknown>
    expect(parsed.userMessage).toBe(ext.userMessage)
    expect(parsed.userAction).toBe(ext.userAction)
  })

  it('默认 locale → 中文', async () => {
    const ext = await createUserErrorExtension(ErrorType.UNAUTHORIZED)
    expect(ext.userMessage).toBe('请先登录')
  })

  it('所有错误码都能生成非空扩展（不抛异常）', async () => {
    for (const errorType of ALL_ERROR_TYPES) {
      for (const locale of LOCALES) {
        const ext = await createUserErrorExtension(errorType, locale)
        expect(ext.userMessage.length).toBeGreaterThan(0)
        expect(ext.userAction!.length).toBeGreaterThan(0)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 6. api-performance-logger：阈值常量与耗时分级
// ---------------------------------------------------------------------------

describe('api-performance-logger：PERFORMANCE_THRESHOLDS 常量', () => {
  it('三个阈值都是正数', () => {
    expect(PERFORMANCE_THRESHOLDS.slow).toBeGreaterThan(0)
    expect(PERFORMANCE_THRESHOLDS.warning).toBeGreaterThan(0)
    expect(PERFORMANCE_THRESHOLDS.critical).toBeGreaterThan(0)
  })

  it('slow < warning < critical', () => {
    expect(PERFORMANCE_THRESHOLDS.slow).toBeLessThan(PERFORMANCE_THRESHOLDS.warning)
    expect(PERFORMANCE_THRESHOLDS.warning).toBeLessThan(PERFORMANCE_THRESHOLDS.critical)
  })

  it('常量为普通可序列化对象', () => {
    expect(typeof PERFORMANCE_THRESHOLDS).toBe('object')
    expect(JSON.parse(JSON.stringify(PERFORMANCE_THRESHOLDS))).toEqual(PERFORMANCE_THRESHOLDS)
  })

  it('当前取值：slow=500 / warning=1000 / critical=2000', () => {
    expect(PERFORMANCE_THRESHOLDS.slow).toBe(500)
    expect(PERFORMANCE_THRESHOLDS.warning).toBe(1000)
    expect(PERFORMANCE_THRESHOLDS.critical).toBe(2000)
  })
})

describe('api-performance-logger：getPerformanceSummary 耗时分级', () => {
  it('0ms → fast', () => {
    expect(getPerformanceSummary(0).level).toBe('fast')
  })

  it('正好等于 slow 阈值 → fast（严格大于才升级）', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.slow).level).toBe('fast')
  })

  it('slow+1 → moderate', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.slow + 1).level).toBe('moderate')
  })

  it('正好等于 warning 阈值 → moderate', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.warning).level).toBe('moderate')
  })

  it('warning+1 → slow', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.warning + 1).level).toBe('slow')
  })

  it('正好等于 critical 阈值 → slow', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.critical).level).toBe('slow')
  })

  it('critical+1 → critical', () => {
    expect(getPerformanceSummary(PERFORMANCE_THRESHOLDS.critical + 1).level).toBe('critical')
  })

  it('每一档都有非空 message 与 color', () => {
    for (const duration of [0, 600, 1500, 2500]) {
      const summary = getPerformanceSummary(duration)
      expect(summary.message.length).toBeGreaterThan(0)
      expect(summary.color.length).toBeGreaterThan(0)
    }
  })

  it('message 内含格式化后的耗时', () => {
    expect(getPerformanceSummary(123.456).message).toContain('123.46')
  })

  it('level 取值只可能是四个既定值之一', () => {
    const levels = new Set(['fast', 'moderate', 'slow', 'critical'])
    for (const duration of [0, 1, 501, 1001, 2001]) {
      expect(levels.has(getPerformanceSummary(duration).level)).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// 7. api-performance-logger：logApiPerformance
// ---------------------------------------------------------------------------

describe('api-performance-logger：logApiPerformance 记录与分级', () => {
  beforeEach(() => {
    setNow(1000)
    vi.clearAllMocks()
  })

  it('快请求 → isSlow/isWarning/isCritical 全 false', () => {
    setNow(1100)
    const result = logApiPerformance(makeMetadata(), 200, true)
    expect(result.duration).toBe(100)
    expect(result.isSlow).toBe(false)
    expect(result.isWarning).toBe(false)
    expect(result.isCritical).toBe(false)
  })

  it('慢请求（> slow）→ isSlow true', () => {
    setNow(1600)
    const result = logApiPerformance(makeMetadata(), 200, true)
    expect(result.duration).toBe(600)
    expect(result.isSlow).toBe(true)
    expect(result.isCritical).toBe(false)
  })

  it('警告级（> warning）→ isSlow + isWarning true', () => {
    setNow(2100)
    const result = logApiPerformance(makeMetadata(), 200, true)
    expect(result.isSlow).toBe(true)
    expect(result.isWarning).toBe(true)
    expect(result.isCritical).toBe(false)
  })

  it('严重级（> critical）→ 三个标记全 true', () => {
    setNow(3100)
    const result = logApiPerformance(makeMetadata(), 500, false)
    expect(result.isSlow).toBe(true)
    expect(result.isWarning).toBe(true)
    expect(result.isCritical).toBe(true)
  })

  it('记录一条自定义指标，名称为 api.<path>', () => {
    setNow(1100)
    logApiPerformance(makeMetadata({ path: '/api/users' }), 200, true)
    expect(recordCustomMetricMock).toHaveBeenCalledTimes(1)
    expect(recordCustomMetricMock.mock.calls[0][0]).toBe('api./api/users')
  })

  it('指标元数据带上 method / statusCode / success / requestId', () => {
    setNow(1100)
    logApiPerformance(makeMetadata({ method: 'POST', requestId: 'req-x' }), 201, true)
    const metadata = recordCustomMetricMock.mock.calls[0][3] as Record<string, unknown>
    expect(metadata.method).toBe('POST')
    expect(metadata.statusCode).toBe(201)
    expect(metadata.success).toBe(true)
    expect(metadata.requestId).toBe('req-x')
  })

  it('慢请求 → logger.warn 被调用', () => {
    setNow(1600)
    logApiPerformance(makeMetadata(), 200, true)
    expect(loggerMock.warn).toHaveBeenCalledTimes(1)
    expect(loggerMock.error).not.toHaveBeenCalled()
  })

  it('严重慢请求 → logger.error 被调用（优先于 warn）', () => {
    setNow(3100)
    logApiPerformance(makeMetadata(), 500, false)
    expect(loggerMock.error).toHaveBeenCalledTimes(1)
    expect(loggerMock.warn).not.toHaveBeenCalled()
  })

  it('快请求 → 不产生慢请求日志', () => {
    setNow(1100)
    logApiPerformance(makeMetadata(), 200, true)
    expect(loggerMock.warn).not.toHaveBeenCalled()
    expect(loggerMock.error).not.toHaveBeenCalled()
  })

  it('慢请求日志内容包含 path / method / requestId', () => {
    setNow(1600)
    logApiPerformance(makeMetadata({ path: '/api/orders', method: 'PUT', requestId: 'rid-1' }), 200, true)
    const payload = loggerMock.warn.mock.calls[0][1] as Record<string, unknown>
    expect(payload.path).toBe('/api/orders')
    expect(payload.method).toBe('PUT')
    expect(payload.requestId).toBe('rid-1')
  })

  it('多次调用 → 指标条数累加', () => {
    setNow(1100)
    logApiPerformance(makeMetadata(), 200, true)
    logApiPerformance(makeMetadata(), 200, true)
    logApiPerformance(makeMetadata(), 200, true)
    expect(recordCustomMetricMock).toHaveBeenCalledTimes(3)
  })

  it('duration 与 endTime - startTime 一致', () => {
    setNow(1234)
    const result = logApiPerformance(makeMetadata({ startTime: 234 }), 200, true)
    expect(result.duration).toBe(1000)
  })
})

// ---------------------------------------------------------------------------
// 8. api-performance-logger：checkSlowQuery
// ---------------------------------------------------------------------------

describe('api-performance-logger：checkSlowQuery 慢查询判定', () => {
  beforeEach(() => {
    setNow(1000)
    vi.clearAllMocks()
  })

  it('超过阈值 → logger.warn 被调用', () => {
    checkSlowQuery(makeMetadata(), 'selectUsers', 800)
    expect(loggerMock.warn).toHaveBeenCalledTimes(1)
  })

  it('超过阈值 → 记录 db.query.<name> 指标', () => {
    checkSlowQuery(makeMetadata(), 'selectUsers', 800)
    expect(recordCustomMetricMock).toHaveBeenCalledTimes(1)
    expect(recordCustomMetricMock.mock.calls[0][0]).toBe('db.query.selectUsers')
  })

  it('低于阈值 → 不告警、不记指标', () => {
    checkSlowQuery(makeMetadata(), 'selectUsers', 100)
    expect(loggerMock.warn).not.toHaveBeenCalled()
    expect(recordCustomMetricMock).not.toHaveBeenCalled()
  })

  it('正好等于阈值 → 不告警（严格大于才判定为慢）', () => {
    checkSlowQuery(makeMetadata(), 'selectUsers', PERFORMANCE_THRESHOLDS.slow)
    expect(loggerMock.warn).not.toHaveBeenCalled()
    expect(recordCustomMetricMock).not.toHaveBeenCalled()
  })

  it('阈值 +1ms → 判定为慢', () => {
    checkSlowQuery(makeMetadata(), 'selectUsers', PERFORMANCE_THRESHOLDS.slow + 1)
    expect(loggerMock.warn).toHaveBeenCalledTimes(1)
  })

  it('告警 payload 含 queryName / duration / threshold', () => {
    checkSlowQuery(makeMetadata(), 'selectOrders', 900)
    const payload = loggerMock.warn.mock.calls[0][1] as Record<string, unknown>
    expect(payload.queryName).toBe('selectOrders')
    expect(payload.duration).toBe('900.00ms')
    expect(payload.threshold).toBe('500ms')
  })

  it('不抛异常', () => {
    expect(() => checkSlowQuery(makeMetadata(), 'x', 5000)).not.toThrow()
  })

  it('多次慢查询 → 指标累加', () => {
    checkSlowQuery(makeMetadata(), 'a', 900)
    checkSlowQuery(makeMetadata(), 'b', 900)
    checkSlowQuery(makeMetadata(), 'c', 900)
    expect(recordCustomMetricMock).toHaveBeenCalledTimes(3)
    expect(loggerMock.warn).toHaveBeenCalledTimes(3)
  })
})

// ---------------------------------------------------------------------------
// 9. api-performance-logger：withPerformanceTracking
// ---------------------------------------------------------------------------

describe('api-performance-logger：withPerformanceTracking 包装器', () => {
  beforeEach(() => {
    setNow(1000)
    vi.clearAllMocks()
  })

  it('成功路径 → 返回原函数结果', async () => {
    const fn = vi.fn(async (a: number) => a * 2)
    const wrapped = withPerformanceTracking(fn as never, 'double', makeMetadata())
    await expect(wrapped(21)).resolves.toBe(42)
  })

  it('成功路径 → 记录 operation.<name> 指标且 success=true', async () => {
    const fn = vi.fn(async () => 'ok')
    const wrapped = withPerformanceTracking(fn as never, 'myOp', makeMetadata())
    await wrapped()
    expect(recordCustomMetricMock).toHaveBeenCalledTimes(1)
    expect(recordCustomMetricMock.mock.calls[0][0]).toBe('operation.myOp')
    const metadata = recordCustomMetricMock.mock.calls[0][3] as Record<string, unknown>
    expect(metadata.success).toBe(true)
  })

  it('失败路径 → 原样抛出错误', async () => {
    const fn = vi.fn(async () => {
      throw new Error('boom')
    })
    const wrapped = withPerformanceTracking(fn as never, 'myOp', makeMetadata())
    await expect(wrapped()).rejects.toThrow('boom')
  })

  it('失败路径 → 记录指标且 success=false 且带 error 字段', async () => {
    const fn = vi.fn(async () => {
      throw new Error('boom')
    })
    const wrapped = withPerformanceTracking(fn as never, 'myOp', makeMetadata())
    await expect(wrapped()).rejects.toThrow()
    const metadata = recordCustomMetricMock.mock.calls[0][3] as Record<string, unknown>
    expect(metadata.success).toBe(false)
    expect(metadata.error).toBe('boom')
  })

  it('失败路径 → 非 Error 抛出物也字符串化', async () => {
    const fn = vi.fn(async () => {
      throw 'plain-string'
    })
    const wrapped = withPerformanceTracking(fn as never, 'myOp', makeMetadata())
    await expect(wrapped()).rejects.toBeDefined()
    const metadata = recordCustomMetricMock.mock.calls[0][3] as Record<string, unknown>
    expect(metadata.error).toBe('plain-string')
  })

  it('透传调用参数', async () => {
    const fn = vi.fn(async (a: number, b: number) => a + b)
    const wrapped = withPerformanceTracking(fn as never, 'add', makeMetadata())
    await expect(wrapped(1, 2)).resolves.toBe(3)
    expect(fn).toHaveBeenCalledWith(1, 2)
  })
})

// ---------------------------------------------------------------------------
// 10. 跨模块回归：不抛异常 / 不返回 undefined 文案
// ---------------------------------------------------------------------------

describe('R293 回归断言：模块对外行为健壮性', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('user-messages 全量错误码在两种语言下均不抛异常', () => {
    for (const errorType of ALL_ERROR_TYPES) {
      for (const locale of LOCALES) {
        expect(() => getUserFriendlyErrorSync(errorType, locale)).not.toThrow()
      }
    }
  })

  it('user-messages 不存在 undefined 文案（遍历全部错误码）', () => {
    for (const errorType of ALL_ERROR_TYPES) {
      for (const locale of LOCALES) {
        const r = getUserFriendlyErrorSync(errorType, locale)
        expect(r.message).toBeDefined()
        expect(r.action).toBeDefined()
      }
    }
  })

  it('两个模块的公开导出均可被正常引用（非 undefined）', () => {
    expect(typeof getUserFriendlyError).toBe('function')
    expect(typeof getUserFriendlyErrorSync).toBe('function')
    expect(typeof getLocaleFromRequest).toBe('function')
    expect(typeof getCustomErrorMessage).toBe('function')
    expect(typeof createUserErrorExtension).toBe('function')
    expect(typeof CUSTOM_ERROR_MESSAGES).toBe('object')
    expect(typeof PERFORMANCE_THRESHOLDS).toBe('object')
    expect(typeof logApiPerformance).toBe('function')
    expect(typeof checkSlowQuery).toBe('function')
    expect(typeof withPerformanceTracking).toBe('function')
    expect(typeof getPerformanceSummary).toBe('function')
  })
})
