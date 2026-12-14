/**
 * 统一错误系统（UnifiedAppError / 响应包装）测试
 *
 * 覆盖：statusCode 映射、code 规范化、序列化结构、isUnifiedError 判定、
 * success/error envelope 形状。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  UnifiedAppError,
  toUnifiedError,
  isUnifiedError,
  extractErrorInfo,
} from '../unified-error'
import {
  UnifiedErrorType,
  ErrorCodes,
  STATUS_CODE_TO_ERROR_TYPE,
  isRetryableErrorType,
  getDefaultStatusCode,
} from '../unified-types'
import {
  createUnifiedErrorResponse,
  createUnifiedSuccessResponse,
  createValidationErrorResponse,
  createNotFoundErrorResponse,
  createUnauthorizedErrorResponse,
  createForbiddenErrorResponse,
  createRateLimitErrorResponse,
  createInternalErrorResponse,
  createServiceUnavailableErrorResponse,
  createNetworkErrorResponse,
  createTimeoutErrorResponse,
  createMissingTokenErrorResponse,
  createConflictErrorResponse,
  withUnifiedErrorHandling,
  parseUnifiedResponse,
} from '../unified-response'

describe('unified-types', () => {
  it('getDefaultStatusCode 覆盖全部错误类型', () => {
    expect(getDefaultStatusCode(UnifiedErrorType.VALIDATION)).toBe(400)
    expect(getDefaultStatusCode(UnifiedErrorType.BAD_REQUEST)).toBe(400)
    expect(getDefaultStatusCode(UnifiedErrorType.UNAUTHORIZED)).toBe(401)
    expect(getDefaultStatusCode(UnifiedErrorType.MISSING_TOKEN)).toBe(401)
    expect(getDefaultStatusCode(UnifiedErrorType.FORBIDDEN)).toBe(403)
    expect(getDefaultStatusCode(UnifiedErrorType.NOT_FOUND)).toBe(404)
    expect(getDefaultStatusCode(UnifiedErrorType.CONFLICT)).toBe(409)
    expect(getDefaultStatusCode(UnifiedErrorType.RATE_LIMIT)).toBe(429)
    expect(getDefaultStatusCode(UnifiedErrorType.INTERNAL)).toBe(500)
    expect(getDefaultStatusCode(UnifiedErrorType.SERVICE_UNAVAILABLE)).toBe(503)
    expect(getDefaultStatusCode(UnifiedErrorType.NETWORK_ERROR)).toBe(503)
    expect(getDefaultStatusCode(UnifiedErrorType.TIMEOUT)).toBe(504)
  })

  it('未知错误类型兜底 500', () => {
    expect(getDefaultStatusCode('NOT_A_REAL_TYPE' as UnifiedErrorType)).toBe(500)
  })

  it('STATUS_CODE_TO_ERROR_TYPE 双向映射自洽', () => {
    for (const [status, type] of Object.entries(STATUS_CODE_TO_ERROR_TYPE)) {
      expect(getDefaultStatusCode(type)).toBe(Number(status))
    }
  })

  it('isRetryableErrorType 只对网络/超时/限流/服务端错误为真', () => {
    expect(isRetryableErrorType(UnifiedErrorType.NETWORK_ERROR)).toBe(true)
    expect(isRetryableErrorType(UnifiedErrorType.TIMEOUT)).toBe(true)
    expect(isRetryableErrorType(UnifiedErrorType.RATE_LIMIT)).toBe(true)
    expect(isRetryableErrorType(UnifiedErrorType.INTERNAL)).toBe(true)
    expect(isRetryableErrorType(UnifiedErrorType.SERVICE_UNAVAILABLE)).toBe(true)
    expect(isRetryableErrorType(UnifiedErrorType.VALIDATION)).toBe(false)
    expect(isRetryableErrorType(UnifiedErrorType.NOT_FOUND)).toBe(false)
    expect(isRetryableErrorType(UnifiedErrorType.UNAUTHORIZED)).toBe(false)
  })

  it('ErrorCodes 常量与类型枚举值对应', () => {
    expect(ErrorCodes.NOT_FOUND).toBe(UnifiedErrorType.NOT_FOUND)
    expect(ErrorCodes.VALIDATION_ERROR).toBe(UnifiedErrorType.VALIDATION)
    expect(ErrorCodes.UNKNOWN).toBe('UNKNOWN')
  })
})

describe('UnifiedAppError', () => {
  it('默认状态码由错误类型推导', () => {
    const err = new UnifiedAppError(UnifiedErrorType.NOT_FOUND, '没有这个东西')
    expect(err.statusCode).toBe(404)
    expect(err.retryable).toBe(false)
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('UnifiedAppError')
  })

  it('显式 statusCode / retryable 覆盖默认值', () => {
    const err = new UnifiedAppError(UnifiedErrorType.INTERNAL, 'x', 418, undefined, false)
    expect(err.statusCode).toBe(418)
    expect(err.retryable).toBe(false)
  })

  it('retryable 默认按类型推导（INTERNAL 可重试）', () => {
    expect(new UnifiedAppError(UnifiedErrorType.INTERNAL, 'x').retryable).toBe(true)
    expect(new UnifiedAppError(UnifiedErrorType.VALIDATION, 'x').retryable).toBe(false)
  })

  it('toJSON 输出结构化信息且不泄漏 stack', () => {
    const err = UnifiedAppError.validation('字段缺失', { field: 'email' })
    const json = err.toJSON()

    expect(json).toEqual({
      type: UnifiedErrorType.VALIDATION,
      message: '字段缺失',
      code: ErrorCodes.VALIDATION_ERROR,
      statusCode: 400,
      details: { field: 'email' },
      retryable: false,
      retryAfter: undefined,
    })
    expect(Object.keys(json)).not.toContain('stack')
    expect(JSON.stringify(json)).not.toContain('at ')
  })

  it('静态工厂方法设置规范的 code', () => {
    expect(UnifiedAppError.validation('m').code).toBe(ErrorCodes.VALIDATION_ERROR)
    expect(UnifiedAppError.notFound('m').code).toBe(ErrorCodes.NOT_FOUND)
    expect(UnifiedAppError.unauthorized().code).toBe(ErrorCodes.UNAUTHORIZED)
    expect(UnifiedAppError.forbidden().code).toBe(ErrorCodes.FORBIDDEN)
    expect(UnifiedAppError.rateLimit('m', 30).code).toBe(ErrorCodes.RATE_LIMIT)
    expect(UnifiedAppError.internal('m').code).toBe(ErrorCodes.SERVER_ERROR)
    expect(UnifiedAppError.serviceUnavailable('m').code).toBeUndefined()
    expect(UnifiedAppError.network('m').code).toBe(ErrorCodes.NETWORK_ERROR)
    expect(UnifiedAppError.timeout('m').code).toBeUndefined()
    expect(UnifiedAppError.registrationFailed('m').code).toBe(ErrorCodes.REGISTRATION_FAILED)
    expect(UnifiedAppError.weakPassword('m').code).toBe(ErrorCodes.WEAK_PASSWORD)
    expect(UnifiedAppError.missingToken().code).toBe(ErrorCodes.UNAUTHORIZED)
    expect(UnifiedAppError.conflict('m').code).toBeUndefined()
  })

  it('静态工厂方法的默认消息与状态码', () => {
    expect(UnifiedAppError.unauthorized().message).toBe('Unauthorized access')
    expect(UnifiedAppError.forbidden().statusCode).toBe(403)
    expect(UnifiedAppError.rateLimit('m', 60).retryAfter).toBe(60)
    expect(UnifiedAppError.serviceUnavailable().statusCode).toBe(503)
    expect(UnifiedAppError.timeout().statusCode).toBe(504)
    expect(UnifiedAppError.missingToken().statusCode).toBe(401)
    expect(UnifiedAppError.conflict('c').statusCode).toBe(409)
  })
})

describe('toUnifiedError / isUnifiedError / extractErrorInfo', () => {
  it('已是 UnifiedAppError 时原样返回', () => {
    const original = UnifiedAppError.notFound('x')
    expect(toUnifiedError(original)).toBe(original)
  })

  it('按消息推断类型', () => {
    expect(toUnifiedError(new Error('fetch failed')).type).toBe(UnifiedErrorType.NETWORK_ERROR)
    expect(toUnifiedError(new Error('Request timeout')).type).toBe(UnifiedErrorType.TIMEOUT)
    expect(toUnifiedError(new Error('user not found')).type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(toUnifiedError(new Error('unauthorized')).type).toBe(UnifiedErrorType.UNAUTHORIZED)
    expect(toUnifiedError(new Error('forbidden')).type).toBe(UnifiedErrorType.FORBIDDEN)
    expect(toUnifiedError(new Error('rate limit hit')).type).toBe(UnifiedErrorType.RATE_LIMIT)
  })

  it('无法识别的 Error 兜底为 500 内部错误', () => {
    const converted = toUnifiedError(new Error('某种奇怪的错误'))
    expect(converted.type).toBe(UnifiedErrorType.INTERNAL)
    expect(converted.statusCode).toBe(500)
    expect(converted.message).toBe('某种奇怪的错误')
  })

  it('字符串与非 Error 值也被统一包装', () => {
    expect(toUnifiedError('boom').type).toBe(UnifiedErrorType.INTERNAL)
    expect(toUnifiedError('boom').message).toBe('boom')
    const unknown = toUnifiedError({ weird: true })
    expect(unknown.type).toBe(UnifiedErrorType.INTERNAL)
    expect(unknown.message).toBe('An unknown error occurred')
  })

  it('isUnifiedError 只对 UnifiedAppError 为真', () => {
    expect(isUnifiedError(UnifiedAppError.internal('x'))).toBe(true)
    expect(isUnifiedError(new Error('x'))).toBe(false)
    expect(isUnifiedError('x')).toBe(false)
    expect(isUnifiedError(null)).toBe(false)
    expect(isUnifiedError(undefined)).toBe(false)
  })

  it('extractErrorInfo 返回 toJSON 结构', () => {
    const info = extractErrorInfo(new Error('not found'))
    expect(info.type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(info.statusCode).toBe(404)
    expect(info.retryable).toBe(false)
  })
})

describe('unified-response envelope', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('成功响应 envelope: success=true + data + timestamp', async () => {
    const res = createUnifiedSuccessResponse({ id: 1 }, 201)
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(body.data).toEqual({ id: 1 })
    expect(typeof body.timestamp).toBe('string')
    expect(new Date(body.timestamp).toString()).not.toBe('Invalid Date')
  })

  it('错误响应 envelope: success=false + error 结构', async () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.notFound('缺失'))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
    expect(body.error.type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(body.error.message).toBe('缺失')
    expect(body.error.code).toBe(ErrorCodes.NOT_FOUND)
    expect(body.error.retryable).toBe(false)
    expect(typeof body.error.timestamp).toBe('string')
  })

  it('响应体不含 stack / 原始错误堆栈（客户端脱敏）', async () => {
    const res = createUnifiedErrorResponse(new Error('内部炸了'))
    const text = await res.text()

    expect(text).not.toContain('at ')
    expect(text).not.toContain('Error:')
  })

  it('显式 statusCode 覆盖错误自带状态码', async () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.notFound('x'), 503)
    expect(res.status).toBe(503)
  })

  it('details 参数与错误自带 details 合并', async () => {
    const err = UnifiedAppError.validation('bad', { field: 'email' })
    const res = createUnifiedErrorResponse(err, undefined, { requestId: 'r-1' })
    const body = await res.json()

    expect(body.error.details).toEqual({ field: 'email', requestId: 'r-1' })
  })

  it('retryAfter 存在时写入 Retry-After 响应头', () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.rateLimit('慢', 30))
    expect(res.headers.get('Retry-After')).toBe('30')
  })

  it('无 retryAfter 时不写 Retry-After 头', () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.notFound('x'))
    expect(res.headers.get('Retry-After')).toBeNull()
  })

  it('开发环境下额外写 X-Error-Debug 头，生产环境不写', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const dev = createUnifiedErrorResponse(new Error('boom'))
    expect(dev.headers.get('X-Error-Debug')).toContain('stack')

    vi.stubEnv('NODE_ENV', 'production')
    const prod = createUnifiedErrorResponse(new Error('boom'))
    expect(prod.headers.get('X-Error-Debug')).toBeNull()
  })

  it('各类快捷错误响应的状态码', () => {
    expect(createValidationErrorResponse('v').status).toBe(400)
    expect(createNotFoundErrorResponse('n').status).toBe(404)
    expect(createUnauthorizedErrorResponse().status).toBe(401)
    expect(createForbiddenErrorResponse().status).toBe(403)
    expect(createRateLimitErrorResponse('r').status).toBe(429)
    expect(createInternalErrorResponse().status).toBe(500)
    expect(createServiceUnavailableErrorResponse().status).toBe(503)
    expect(createNetworkErrorResponse().status).toBe(503)
    expect(createTimeoutErrorResponse().status).toBe(504)
    expect(createMissingTokenErrorResponse().status).toBe(401)
    expect(createConflictErrorResponse('c').status).toBe(409)
  })

  it('withUnifiedErrorHandling 把异常转成 500 错误 envelope', async () => {
    const handler = withUnifiedErrorHandling(async (_req: unknown) => {
      throw new Error('handler exploded')
    })
    const res = (await handler({} as never)) as unknown as { status: number; json: () => Promise<{ success: boolean; error: { message: string } }> }
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('handler exploded')
  })

  it('withUnifiedErrorHandling 正常时原样返回', async () => {
    const handler = withUnifiedErrorHandling(async (_req: unknown) => createUnifiedSuccessResponse({ ok: true }))
    const res = (await handler({} as never)) as unknown as { status: number; json: () => Promise<{ success: boolean }> }

    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
  })

  it('parseUnifiedResponse 解析成功与失败两种 envelope', async () => {
    const okRes = createUnifiedSuccessResponse({ v: 1 })
    const okParsed = await parseUnifiedResponse<{ v: number }>(okRes)
    expect(okParsed.success).toBe(true)
    if (okParsed.success) expect(okParsed.data).toEqual({ v: 1 })

    const errRes = createUnifiedErrorResponse(UnifiedAppError.forbidden('no'))
    const errParsed = await parseUnifiedResponse(errRes)
    expect(errParsed.success).toBe(false)
    if (!errParsed.success) expect(errParsed.error.type).toBe(UnifiedErrorType.FORBIDDEN)
  })

  it('parseUnifiedResponse 遇到非法 body 返回解析失败错误', async () => {
    const bogus = {
      clone: () => ({ json: async () => ({ hello: 'world' }) }),
    } as never
    const parsed = await parseUnifiedResponse(bogus)

    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.statusCode).toBe(500)
      expect(parsed.error.message).toBe('Failed to parse response')
    }
  })

  it('parseUnifiedResponse 在 json 抛错时同样兜底', async () => {
    const broken = {
      clone: () => ({
        json: async () => {
          throw new Error('not json')
        },
      }),
    } as never
    const parsed = await parseUnifiedResponse(broken)

    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.retryable).toBe(false)
  })
})
