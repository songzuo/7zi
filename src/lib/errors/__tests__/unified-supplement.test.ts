/**
 * 统一错误补充测试（T655）
 *
 * 覆盖既有 unified-error.test.ts 未触及面：
 * - index.ts 再导出与向后兼容别名
 * - createRegistrationFailed/WeakPassword 快捷响应
 * - 工厂默认消息/details 透传、构造函数全参、timestamp 形状
 * - toUnifiedError 数字码推断与优先级
 * - withUnifiedErrorHandling 非 Error 抛错
 * - parseUnifiedResponse 异步 json 回归（基线失败调用例的修复回归）
 * - 错误响应头细节（Content-Type 等）
 */
import { describe, it, expect, vi } from 'vitest'
import type { NextRequest, NextResponse } from 'next/server'
import * as errorsIndex from '../index'
import {
  AppError,
  legacyErrorCodes,
  ErrorType,
  UnifiedAppError as IdxUnifiedAppError,
  createUnifiedSuccessResponse as idxSuccess,
} from '../index'
import { UnifiedAppError, toUnifiedError } from '../unified-error'
import { UnifiedErrorType, ErrorCodes, isRetryableErrorType } from '../unified-types'
import {
  createUnifiedSuccessResponse,
  createUnifiedErrorResponse,
  createRegistrationFailedErrorResponse,
  createWeakPasswordErrorResponse,
  createRateLimitErrorResponse,
  withUnifiedErrorHandling,
  parseUnifiedResponse,
} from '../unified-response'

describe('errors/index 再导出与兼容别名', () => {
  it('AppError 别名指向同一类', () => {
    expect(AppError).toBe(IdxUnifiedAppError)
    expect(new AppError(UnifiedErrorType.NOT_FOUND, 'x')).toBeInstanceOf(UnifiedAppError)
  })

  it('legacyErrorCodes 与 ErrorCodes 同一对象', () => {
    expect(legacyErrorCodes).toBe(ErrorCodes)
  })

  it('ErrorType 别名与 UnifiedErrorType 同一对象且值对齐', () => {
    expect(ErrorType).toBe(UnifiedErrorType)
    expect(ErrorType.VALIDATION).toBe('VALIDATION_ERROR')
    expect(ErrorType.CONFLICT).toBe('CONFLICT')
  })

  it('再导出面包含工厂/响应/转换/判定函数', () => {
    for (const name of [
      'createUnifiedErrorResponse',
      'createUnifiedSuccessResponse',
      'createValidationErrorResponse',
      'createNotFoundErrorResponse',
      'withUnifiedErrorHandling',
      'parseUnifiedResponse',
      'toUnifiedError',
      'isUnifiedError',
      'extractErrorInfo',
      'isRetryableErrorType',
      'getDefaultStatusCode',
      'STATUS_CODE_TO_ERROR_TYPE',
    ] as const) {
      expect(errorsIndex, name).toHaveProperty(name)
    }
    expect(idxSuccess({ ok: true }).status).toBe(200)
  })
})

describe('UnifiedAppError 工厂与构造细节', () => {
  it('全参构造保存 code/retryAfter/details/timestamp', () => {
    const err = new UnifiedAppError(
      UnifiedErrorType.RATE_LIMIT,
      'slow down',
      429,
      { limit: 10 },
      true,
      45,
      'CUSTOM_CODE',
    )
    expect(err.code).toBe('CUSTOM_CODE')
    expect(err.retryAfter).toBe(45)
    expect(err.details).toEqual({ limit: 10 })
    expect(typeof err.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(err.timestamp))).toBe(false)
    expect(err.stack).toContain('UnifiedAppError')
  })

  it('validation/notFound/registrationFailed/weakPassword 透传 details', () => {
    expect(UnifiedAppError.validation('v', { field: 'email' }).details).toEqual({
      field: 'email',
    })
    expect(UnifiedAppError.notFound('n', { id: 5 }).details).toEqual({ id: 5 })
    expect(UnifiedAppError.registrationFailed('r', { reason: 'dup' }).details).toEqual({
      reason: 'dup',
    })
    expect(UnifiedAppError.weakPassword('w', { score: 1 }).details).toEqual({ score: 1 })
    expect(UnifiedAppError.internal('i', { trace: 't' }).details).toEqual({ trace: 't' })
  })

  it('各工厂默认消息', () => {
    expect(UnifiedAppError.internal().message).toBe('Internal server error')
    expect(UnifiedAppError.serviceUnavailable().message).toBe('Service temporarily unavailable')
    expect(UnifiedAppError.network().message).toBe('Network error')
    expect(UnifiedAppError.timeout().message).toBe('Request timeout')
    expect(UnifiedAppError.registrationFailed().message).toBe('Registration failed')
    expect(UnifiedAppError.weakPassword().message).toBe('Password is too weak')
    expect(UnifiedAppError.rateLimit().message).toBe('Rate limit exceeded')
  })

  it('RATE_LIMIT/INTERNAL 等可重试类型工厂 retryable=true，不可重试类型为 false', () => {
    expect(UnifiedAppError.rateLimit('m').retryable).toBe(true)
    expect(UnifiedAppError.internal('m').retryable).toBe(true)
    expect(UnifiedAppError.network('m').retryable).toBe(true)
    expect(UnifiedAppError.timeout('m').retryable).toBe(true)
    expect(UnifiedAppError.serviceUnavailable('m').retryable).toBe(true)
    expect(UnifiedAppError.registrationFailed('m').retryable).toBe(false)
    expect(UnifiedAppError.weakPassword('m').retryable).toBe(false)
    expect(UnifiedAppError.conflict('m').retryable).toBe(false)
  })

  it('isRetryableErrorType 覆盖全部枚举（逐一核对）', () => {
    const retryable = new Set([
      UnifiedErrorType.NETWORK_ERROR,
      UnifiedErrorType.TIMEOUT,
      UnifiedErrorType.SERVICE_UNAVAILABLE,
      UnifiedErrorType.INTERNAL,
      UnifiedErrorType.RATE_LIMIT,
    ])
    for (const t of Object.values(UnifiedErrorType)) {
      expect(isRetryableErrorType(t), t).toBe(retryable.has(t))
    }
  })

  it('toJSON() 与构造字段一一对应（含 retryAfter/code）', () => {
    const err = UnifiedAppError.rateLimit('slow', 12)
    expect(err.toJSON()).toEqual({
      type: UnifiedErrorType.RATE_LIMIT,
      message: 'slow',
      code: ErrorCodes.RATE_LIMIT,
      statusCode: 429,
      details: undefined,
      retryable: true,
      retryAfter: 12,
    })
  })
})

describe('toUnifiedError 推断细节', () => {
  it('数字状态码子串同样可推断（401/403/404/429）', () => {
    expect(toUnifiedError(new Error('HTTP 401 from upstream')).type).toBe(
      UnifiedErrorType.UNAUTHORIZED,
    )
    expect(toUnifiedError(new Error('got 403')).type).toBe(UnifiedErrorType.FORBIDDEN)
    expect(toUnifiedError(new Error('404 Not Found')).type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(toUnifiedError(new Error('status 429')).type).toBe(UnifiedErrorType.RATE_LIMIT)
  })

  it('network/fetch 优先于后面规则（fetch failed → NETWORK_ERROR）', () => {
    const converted = toUnifiedError(new Error('fetch failed'))
    expect(converted.type).toBe(UnifiedErrorType.NETWORK_ERROR)
    expect(converted.statusCode).toBe(503)
    expect(converted.code).toBe(ErrorCodes.NETWORK_ERROR)
  })

  it('非 Error 的 null/number/对象统一兜底为通用内部错误', () => {
    for (const input of [null, undefined, 42, { weird: true }, []] as unknown[]) {
      const converted = toUnifiedError(input)
      expect(converted.type).toBe(UnifiedErrorType.INTERNAL)
      expect(converted.message).toBe('An unknown error occurred')
      expect(converted.statusCode).toBe(500)
    }
  })

  it('空字符串也是字符串分支：消息为空', () => {
    const converted = toUnifiedError('')
    expect(converted.type).toBe(UnifiedErrorType.INTERNAL)
    expect(converted.message).toBe('')
  })
})

describe('unified-response 快捷响应与响应头', () => {
  it('createRegistrationFailedErrorResponse 状态码与类型正确', async () => {
    const res = createRegistrationFailedErrorResponse('邮箱已注册', { field: 'email' })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.type).toBe(UnifiedErrorType.REGISTRATION_FAILED)
    expect(body.error.code).toBe(ErrorCodes.REGISTRATION_FAILED)
    expect(body.error.details).toEqual({ field: 'email' })
  })

  it('createWeakPasswordErrorResponse 状态码与类型正确', async () => {
    const res = createWeakPasswordErrorResponse('太短了')
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.type).toBe(UnifiedErrorType.WEAK_PASSWORD)
    expect(body.error.code).toBe(ErrorCodes.WEAK_PASSWORD)
  })

  it('错误响应带 Content-Type: application/json', () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.internal('boom'))
    expect(res.headers.get('Content-Type')).toContain('application/json')
  })

  it('createRateLimitErrorResponse 的 retryAfter 进入响应头与 body', async () => {
    const res = createRateLimitErrorResponse('too many', 90)
    expect(res.headers.get('Retry-After')).toBe('90')
    const body = await res.json()
    expect(body.error.retryAfter).toBe(90)
    expect(body.error.retryable).toBe(true)
  })

  it('错误响应 details 在无额外详情时为空合并对象', async () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.forbidden('no'))
    const body = await res.json()
    expect(body.error.details).toEqual({})
  })
})

describe('withUnifiedErrorHandling 边界', () => {
  it('抛 UnifiedAppError 时保留其类型与状态码', async () => {
    const handler = withUnifiedErrorHandling(async (_req: NextRequest): Promise<NextResponse> => {
      throw UnifiedAppError.notFound('gone')
    })
    const res = await handler({} as never)
    const body = await res.json()
    expect(res.status).toBe(404)
    expect(body.error.type).toBe(UnifiedErrorType.NOT_FOUND)
    expect(body.error.message).toBe('gone')
  })

  it('抛非 Error 字符串时包成 Error 再统一', async () => {
    const handler = withUnifiedErrorHandling(async (_req: NextRequest): Promise<NextResponse> => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw 'plain string failure'
    })
    const res = await handler({} as never)
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error.message).toBe('plain string failure')
  })

  it('抛 rate-limit 语义的普通 Error 时推断为 429', async () => {
    const handler = withUnifiedErrorHandling(async (_req: NextRequest): Promise<NextResponse> => {
      throw new Error('rate limit exceeded, slow down')
    })
    const res = await handler({} as never)
    expect(res.status).toBe(429)
    expect((await res.json()).error.type).toBe(UnifiedErrorType.RATE_LIMIT)
  })

  it('处理函数收到原始 request 参数', async () => {
    const seen = vi.fn()
    const handler = withUnifiedErrorHandling(async (req: never) => {
      seen(req)
      return createUnifiedErrorResponse(UnifiedAppError.internal('x'))
    })
    const fakeReq = { url: 'https://example.com/api' }
    await handler(fakeReq as never)
    expect(seen).toHaveBeenCalledWith(fakeReq)
  })
})

describe('parseUnifiedResponse 回归（基线失败点）', () => {
  it('真实 NextResponse 成功信封可被 await 解析', async () => {
    const res = createUnifiedSuccessResponse({ hello: 'world' }, 201)
    const parsed = await parseUnifiedResponse<{ hello: string }>(res)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data).toEqual({ hello: 'world' })
  })

  it('真实 NextResponse 错误信封可被 await 解析并保留类型', async () => {
    const res = createUnifiedErrorResponse(UnifiedAppError.rateLimit('slow', 5))
    const parsed = await parseUnifiedResponse(res)
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.type).toBe(UnifiedErrorType.RATE_LIMIT)
      expect(parsed.error.message).toBe('slow')
      // 错误信封本就不含 statusCode，该字段在 UnifiedErrorInfo 类型上可选
      expect(parsed.error.statusCode).toBeUndefined()
      expect(parsed.error.retryable).toBe(true)
    }
  })

  it('解析后原 response 仍可读（clone 语义不消费原 body）', async () => {
    const res = createUnifiedSuccessResponse([1, 2, 3])
    const parsed = await parseUnifiedResponse<number[]>(res)
    expect(parsed.success).toBe(true)
    const body = await res.json()
    expect(body.data).toEqual([1, 2, 3])
  })
})
