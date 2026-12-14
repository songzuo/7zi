/**
 * errors.ts 单元测试（R252 测试补强）
 *
 * 被测模块：src/lib/errors.ts —— AppError / ErrorCode / 工厂函数 / handleError
 * 说明：原先无任何测试文件覆盖（src/lib/__tests__/ 下无 errors.test.ts）。
 * logger 被 mock，避免真实控制台/远程日志噪音；handleError 的日志调用用 mock 断言。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

const mockChildError = vi.fn()
const mockChild = vi.fn((_: string) => ({ error: mockChildError }))
const mockRootError = vi.fn()

vi.mock('../logger', () => ({
  logger: {
    error: (...args: unknown[]) => mockRootError(...args),
    child: (...args: unknown[]) => mockChild(...(args as [string])),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))

import {
  AppError,
  ErrorCode,
  createBadRequestError,
  createUnauthorizedError,
  createForbiddenError,
  createNotFoundError,
  createValidationError,
  createInternalError,
  createServiceUnavailableError,
  createDatabaseError,
  handleError,
} from '../errors'

afterEach(() => {
  vi.clearAllMocks()
})

describe('AppError — 默认 statusCode 映射（正常 + 全枚举边界）', () => {
  // [code, expectedStatus, expectedReportToSentry(默认)]
  const cases: Array<[ErrorCode, number, boolean]> = [
    [ErrorCode.BAD_REQUEST, 400, false],
    [ErrorCode.VALIDATION_ERROR, 400, false],
    [ErrorCode.UNAUTHORIZED, 401, false],
    [ErrorCode.FORBIDDEN, 403, false],
    [ErrorCode.NOT_FOUND, 404, false],
    [ErrorCode.CONFLICT, 409, false],
    [ErrorCode.RATE_LIMIT_EXCEEDED, 429, false],
    [ErrorCode.BUSINESS_ERROR, 500, false],
    [ErrorCode.INTERNAL_ERROR, 500, true],
    [ErrorCode.DATABASE_ERROR, 500, true],
    [ErrorCode.EXTERNAL_SERVICE_ERROR, 500, true],
    [ErrorCode.SERVICE_UNAVAILABLE, 503, true],
    [ErrorCode.TIMEOUT, 504, true],
  ]

  it.each(cases)('%s → statusCode %s, reportToSentry=%s', (code, status, report) => {
    const err = new AppError({ code, message: 'boom' })
    expect(err).toBeInstanceOf(Error)
    expect(err).toBeInstanceOf(AppError)
    expect(err.name).toBe('AppError')
    expect(err.code).toBe(code)
    expect(err.message).toBe('boom')
    expect(err.statusCode).toBe(status)
    expect(err.reportToSentry).toBe(report)
  })

  it('显式 statusCode 覆盖默认映射', () => {
    const err = new AppError({ code: ErrorCode.BAD_REQUEST, message: 'x', statusCode: 422 })
    expect(err.statusCode).toBe(422)
  })

  it('显式 reportToSentry=false 可覆盖服务端错误默认上报', () => {
    const err = new AppError({
      code: ErrorCode.INTERNAL_ERROR,
      message: 'x',
      reportToSentry: false,
    })
    expect(err.reportToSentry).toBe(false)
  })

  it('显式 reportToSentry=true 可覆盖客户端错误默认不上报', () => {
    const err = new AppError({
      code: ErrorCode.NOT_FOUND,
      message: 'x',
      reportToSentry: true,
    })
    expect(err.reportToSentry).toBe(true)
  })

  it('details / cause / timestamp 正确保存', () => {
    const cause = new Error('root cause')
    const before = Date.now()
    const err = new AppError({
      code: ErrorCode.INTERNAL_ERROR,
      message: 'wrap',
      details: { field: 'email', n: 1 },
      cause,
    })
    const after = Date.now()
    expect(err.details).toEqual({ field: 'email', n: 1 })
    expect(err.cause).toBe(cause)
    const ts = Date.parse(err.timestamp)
    expect(Number.isNaN(ts)).toBe(false)
    expect(ts).toBeGreaterThanOrEqual(before)
    expect(ts).toBeLessThanOrEqual(after)
  })

  it('无 cause 时 cause 为 undefined；无 details 时为 undefined', () => {
    const err = new AppError({ code: ErrorCode.BAD_REQUEST, message: 'x' })
    expect(err.cause).toBeUndefined()
    expect(err.details).toBeUndefined()
  })

  it('空消息 / 异常输入：空字符串消息仍可构造', () => {
    const err = new AppError({ code: ErrorCode.BAD_REQUEST, message: '' })
    expect(err.message).toBe('')
    expect(err.statusCode).toBe(400)
  })
})

describe('AppError.toJSON', () => {
  it('包含核心字段', () => {
    const err = new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'invalid',
      details: { a: 1 },
    })
    const j = err.toJSON()
    expect(j.name).toBe('AppError')
    expect(j.code).toBe(ErrorCode.VALIDATION_ERROR)
    expect(j.message).toBe('invalid')
    expect(j.statusCode).toBe(400)
    expect(j.details).toEqual({ a: 1 })
    expect(typeof j.timestamp).toBe('string')
  })

  it('非 production 环境包含 stack，production 环境不包含（边界）', () => {
    const src = (process.env as Record<string, string | undefined>).NODE_ENV
    try {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'test'
      const devJson = new AppError({ code: ErrorCode.INTERNAL_ERROR, message: 'x' }).toJSON()
      expect(typeof devJson.stack).toBe('string')

      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      const prodJson = new AppError({ code: ErrorCode.INTERNAL_ERROR, message: 'x' }).toJSON()
      expect('stack' in prodJson).toBe(false)
    } finally {
      const env = process.env as Record<string, string | undefined>
      if (src === undefined) delete env.NODE_ENV
      else env.NODE_ENV = src
    }
  })

  it('JSON.stringify(err) 走 toJSON 且可被 parse 回', () => {
    const err = new AppError({ code: ErrorCode.NOT_FOUND, message: 'gone' })
    const parsed = JSON.parse(JSON.stringify(err)) as Record<string, unknown>
    expect(parsed.code).toBe(ErrorCode.NOT_FOUND)
    expect(parsed.statusCode).toBe(404)
    expect(parsed.message).toBe('gone')
  })
})

describe('工厂函数', () => {
  it('createBadRequestError: 默认消息 + 400 + 不上报', () => {
    const e = createBadRequestError()
    expect(e.code).toBe(ErrorCode.BAD_REQUEST)
    expect(e.message).toBe('Bad Request')
    expect(e.statusCode).toBe(400)
    expect(e.reportToSentry).toBe(false)
  })

  it('createUnauthorizedError: 默认消息 + 401', () => {
    const e = createUnauthorizedError()
    expect(e.code).toBe(ErrorCode.UNAUTHORIZED)
    expect(e.message).toBe('Unauthorized')
    expect(e.statusCode).toBe(401)
  })

  it('createForbiddenError: 默认消息 + 403', () => {
    const e = createForbiddenError()
    expect(e.code).toBe(ErrorCode.FORBIDDEN)
    expect(e.message).toBe('Forbidden')
    expect(e.statusCode).toBe(403)
  })

  it('createNotFoundError: 默认消息 + 404', () => {
    const e = createNotFoundError()
    expect(e.code).toBe(ErrorCode.NOT_FOUND)
    expect(e.message).toBe('Not Found')
    expect(e.statusCode).toBe(404)
  })

  it('createValidationError: 默认消息 + 400', () => {
    const e = createValidationError()
    expect(e.code).toBe(ErrorCode.VALIDATION_ERROR)
    expect(e.message).toBe('Validation Error')
    expect(e.statusCode).toBe(400)
  })

  it('工厂函数透传自定义 message 与 details', () => {
    const e = createValidationError('email invalid', { field: 'email' })
    expect(e.message).toBe('email invalid')
    expect(e.details).toEqual({ field: 'email' })
    const nf = createNotFoundError('user 42 gone', { id: 42 })
    expect(nf.message).toBe('user 42 gone')
    expect(nf.details).toEqual({ id: 42 })
  })

  it('createInternalError: 500 + 上报 + cause 透传；无 cause 时为 undefined', () => {
    const cause = new Error('db down')
    const e = createInternalError('oops', cause, { op: 'select' })
    expect(e.code).toBe(ErrorCode.INTERNAL_ERROR)
    expect(e.statusCode).toBe(500)
    expect(e.reportToSentry).toBe(true)
    expect(e.cause).toBe(cause)
    expect(e.details).toEqual({ op: 'select' })

    const bare = createInternalError()
    expect(bare.message).toBe('Internal Server Error')
    expect(bare.cause).toBeUndefined()
  })

  it('createServiceUnavailableError: 503 + 上报 + details', () => {
    const e = createServiceUnavailableError('down', { retryAfter: 30 })
    expect(e.code).toBe(ErrorCode.SERVICE_UNAVAILABLE)
    expect(e.statusCode).toBe(503)
    expect(e.reportToSentry).toBe(true)
    expect(e.details).toEqual({ retryAfter: 30 })
    expect(createServiceUnavailableError().message).toBe('Service Unavailable')
  })

  it('createDatabaseError: 500 + 上报 + cause/details 透传', () => {
    const cause = new Error('ECONNREFUSED')
    const e = createDatabaseError('db gone', cause, { table: 'users' })
    expect(e.code).toBe(ErrorCode.DATABASE_ERROR)
    expect(e.statusCode).toBe(500)
    expect(e.reportToSentry).toBe(true)
    expect(e.cause).toBe(cause)
    expect(e.details).toEqual({ table: 'users' })
    expect(createDatabaseError().message).toBe('Database Error')
  })
})

describe('handleError', () => {
  it('AppError 输入：原样返回，shouldReport 跟随 reportToSentry（客户端错误不报）', () => {
    const original = createNotFoundError('nope')
    const { error, shouldReport } = handleError(original)
    expect(error).toBe(original)
    expect(shouldReport).toBe(false)
  })

  it('AppError 输入（服务端错误）：shouldReport=true', () => {
    const original = createInternalError('srv')
    const { error, shouldReport } = handleError(original)
    expect(error).toBe(original)
    expect(shouldReport).toBe(true)
  })

  it('普通 Error 输入：包装为 INTERNAL_ERROR(500)，保留 message 与 cause，并应上报', () => {
    const raw = new TypeError('cannot read prop')
    const { error, shouldReport } = handleError(raw)
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe(ErrorCode.INTERNAL_ERROR)
    expect(error.message).toBe('cannot read prop')
    expect(error.statusCode).toBe(500)
    expect(error.cause).toBe(raw)
    expect(shouldReport).toBe(true)
  })

  it('非 Error 输入（string）：包装为 Unknown，details.originalError=String(input)', () => {
    const { error, shouldReport } = handleError('kaboom')
    expect(error.code).toBe(ErrorCode.INTERNAL_ERROR)
    expect(error.message).toBe('Unknown error occurred')
    expect(error.details).toEqual({ originalError: 'kaboom' })
    expect(shouldReport).toBe(true)
  })

  it('非 Error 输入（number / null / undefined / object）：details 为字符串化结果', () => {
    expect(handleError(42).error.details).toEqual({ originalError: '42' })
    expect(handleError(null).error.details).toEqual({ originalError: 'null' })
    expect(handleError(undefined).error.details).toEqual({ originalError: 'undefined' })
    expect(handleError({}).error.details).toEqual({ originalError: '[object Object]' })
  })

  it('无 context 时走根 logger.error，消息格式 Error [CODE]: message；AppError 作为第二参传入', () => {
    const original = createBadRequestError('bad input')
    handleError(original)
    expect(mockChild).not.toHaveBeenCalled()
    expect(mockRootError).toHaveBeenCalledTimes(1)
    const [msg, errArg, meta] = mockRootError.mock.calls[0] as [string, unknown, Record<string, unknown>]
    expect(msg).toBe('Error [BAD_REQUEST]: bad input')
    expect(errArg).toBe(original) // AppError instanceof Error，故原样作为第二参
    expect(meta.code).toBe(ErrorCode.BAD_REQUEST)
    expect(meta.statusCode).toBe(400)
  })

  it('无 context 且非 Error 输入：logger 第二参为 undefined', () => {
    handleError('just a string')
    const [, errArg] = mockRootError.mock.calls[0] as [string, unknown]
    expect(errArg).toBeUndefined()
  })

  it('有 context 时走 logger.child(context).error', () => {
    const raw = new Error('ctx boom')
    const { error } = handleError(raw, 'MyService')
    expect(mockChild).toHaveBeenCalledWith('MyService')
    expect(mockRootError).not.toHaveBeenCalled()
    expect(mockChildError).toHaveBeenCalledTimes(1)
    const [msg, errArg] = mockChildError.mock.calls[0] as [string, unknown]
    expect(msg).toBe('Error [INTERNAL_ERROR]: ctx boom')
    expect(errArg).toBe(raw)
    expect(error.cause).toBe(raw)
  })

  it('带 context 且普通 Error：原始 Error 作为第二参传给 logger', () => {
    const raw = new Error('plain')
    handleError(raw, 'Ctx2')
    const [, errArg] = mockChildError.mock.calls[0] as [string, unknown]
    expect(errArg).toBe(raw)
  })
})
