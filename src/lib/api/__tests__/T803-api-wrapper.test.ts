/**
 * @fileoverview T803 — api-wrapper 直测
 * @description 覆盖 src/lib/api/api-wrapper.ts 的真实行为：
 * - 成功透传
 * - 异常 → 增强错误响应
 * - config 合并（默认值 + 覆盖）
 * - logError 开关对日志调用的影响
 * - simple handler 的 500 分支
 * - 超时 / 重试
 * - 辅助函数（createApiSuccessResponse / createApiErrorResponse / createApiContext）
 *
 * 只桩外部边界：日志落盘（logger）与错误/成功日志 API。
 * 被测模块（api-wrapper.ts）本身真跑。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

// ---- 外部边界桩：日志系统（Sentry / console） ----
vi.mock('../../logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    log: vi.fn(),
    child: vi.fn(),
    time: vi.fn(),
  },
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

// ---- 外部边界桩：错误/成功日志 API（观察调用次数与参数） ----
const { logApiErrorMock, logApiSuccessMock } = vi.hoisted(() => ({
  logApiErrorMock: vi.fn(),
  logApiSuccessMock: vi.fn(),
}))

vi.mock('../error-logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../error-logger')>()
  return {
    ...actual,
    logApiError: logApiErrorMock,
    logApiSuccess: logApiSuccessMock,
  }
})

import {
  withApiHandler,
  withEnhancedApiHandler,
  withEnhancedApiHandlerWithMessages,
  withSimpleApiHandler,
  createApiSuccessResponse,
  createApiErrorResponse,
  createApiContext,
  resolveApiWrapperConfig,
  isDevelopment,
  DEFAULT_API_WRAPPER_CONFIG,
  type ApiWrapperConfig,
} from '../api-wrapper'
import { EnhancedApiError, ApiErrorType } from '../enhanced-error-handler'

const makeRequest = (url = 'https://x.test/api/t803?q=1', init?: RequestInit) =>
  new Request(url, init)

const json = async (res: Response) => (await res.json()) as Record<string, any>

beforeEach(() => {
  logApiErrorMock.mockClear()
  logApiSuccessMock.mockClear()
})

describe('T803 api-wrapper — 配置合并', () => {
  it('默认配置：timeout 30000 / retry false / logError true / locale zh', () => {
    expect(DEFAULT_API_WRAPPER_CONFIG).toEqual({
      timeout: 30000,
      retry: false,
      logError: true,
      locale: 'zh',
    })
  })

  it('resolveApiWrapperConfig(undefined) 返回默认配置', () => {
    expect(resolveApiWrapperConfig(undefined)).toEqual(DEFAULT_API_WRAPPER_CONFIG)
  })

  it('resolveApiWrapperConfig 部分覆盖时保留其余默认值', () => {
    const cfg = resolveApiWrapperConfig({ timeout: 1000 })
    expect(cfg.timeout).toBe(1000)
    expect(cfg.retry).toBe(false)
    expect(cfg.logError).toBe(true)
    expect(cfg.locale).toBe('zh')
  })

  it('resolveApiWrapperConfig 全量覆盖', () => {
    const cfg = resolveApiWrapperConfig({ timeout: 5, retry: true, logError: false, locale: 'en' })
    expect(cfg).toEqual({ timeout: 5, retry: true, logError: false, locale: 'en' })
  })

  it('handler 收到的 config 是合并后的结果（默认值生效）', async () => {
    let received: ApiWrapperConfig | undefined
    const handler = withApiHandler(async (_req, cfg) => {
      received = cfg
      return NextResponse.json({ ok: true })
    })
    await handler(makeRequest())
    expect(received).toEqual(DEFAULT_API_WRAPPER_CONFIG)
  })

  it('handler 收到的 config 反映调用方覆盖值', async () => {
    let received: ApiWrapperConfig | undefined
    const handler = withApiHandler(async (_req, cfg) => {
      received = cfg
      return NextResponse.json({ ok: true })
    }, { timeout: 42, retry: true, logError: false, locale: 'en' })
    await handler(makeRequest())
    expect(received).toEqual({ timeout: 42, retry: true, logError: false, locale: 'en' })
  })

  it('三个增强 wrapper 都把合并后的 config 传给 handler', async () => {
    const seen: (ApiWrapperConfig | undefined)[] = []
    const enhanced = withEnhancedApiHandler(async (_r, c) => {
      seen.push(c)
      return NextResponse.json({})
    }, { timeout: 7 })
    await enhanced(makeRequest())
    const withMessages = withEnhancedApiHandlerWithMessages(async (_r, c) => {
      seen.push(c)
      return NextResponse.json({})
    }, { locale: 'en' })
    await withMessages(makeRequest())
    expect(seen[0]).toEqual({ ...DEFAULT_API_WRAPPER_CONFIG, timeout: 7 })
    expect(seen[1]).toEqual({ ...DEFAULT_API_WRAPPER_CONFIG, locale: 'en' })
  })
})

describe('T803 api-wrapper — withApiHandler 成功透传', () => {
  it('handler 的响应被原样返回（状态码 200）', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ hello: 'world' }))
    const res = await handler(makeRequest())
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ hello: 'world' })
  })

  it('非 200 状态码同样透传', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ created: true }, { status: 201 }))
    const res = await handler(makeRequest())
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ created: true })
  })

  it('成功时调用 logApiSuccess 并带上状态码', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ ok: 1 }, { status: 202 }))
    await handler(makeRequest())
    expect(logApiSuccessMock).toHaveBeenCalledTimes(1)
    expect(logApiSuccessMock.mock.calls[0][1]).toBe(202)
    expect(logApiSuccessMock.mock.calls[0][0]).toMatchObject({ method: 'GET' })
  })

  it('成功时不调用 logApiError', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ ok: 1 }))
    await handler(makeRequest())
    expect(logApiErrorMock).not.toHaveBeenCalled()
  })
})

describe('T803 api-wrapper — withApiHandler 异常处理', () => {
  it('普通 Error → 500 增强错误响应，success=false', async () => {
    const handler = withApiHandler(async () => {
      throw new Error('boom')
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(500)
    const body = await json(res)
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('boom')
    expect(body.error.type).toBe(ApiErrorType.INTERNAL)
    expect(body.error.timestamp).toBeTruthy()
  })

  it('异常时调用 logApiError 一次', async () => {
    const handler = withApiHandler(async () => {
      throw new Error('kaput')
    })
    await handler(makeRequest())
    expect(logApiErrorMock).toHaveBeenCalledTimes(1)
    expect(logApiErrorMock.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(logApiErrorMock.mock.calls[0][0].message).toBe('kaput')
  })

  it('EnhancedApiError 保留 type / statusCode / retryable', async () => {
    const handler = withApiHandler(async () => {
      throw new EnhancedApiError(ApiErrorType.NOT_FOUND, 'nope', 404)
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(404)
    const body = await json(res)
    expect(body.error.type).toBe(ApiErrorType.NOT_FOUND)
    expect(body.error.message).toBe('nope')
    expect(body.error.retryable).toBe(false)
  })

  it('EnhancedApiError 带 retryAfter 时响应带 Retry-After 头', async () => {
    const handler = withApiHandler(async () => {
      throw new EnhancedApiError(ApiErrorType.RATE_LIMIT, 'slow down', 429, undefined, true, 12)
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('12')
  })

  it('非 Error 抛出值被包装成 Error 后照常处理', async () => {
    const handler = withApiHandler(async () => {
      throw 'plain string failure' // eslint-disable-line no-throw-literal
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(500)
    expect((await json(res)).error.message).toContain('plain string failure')
  })

  it('含 network 字样的错误映射为 503 NETWORK_ERROR', async () => {
    const handler = withApiHandler(async () => {
      throw new Error('network unreachable')
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(503)
    expect((await json(res)).error.type).toBe(ApiErrorType.NETWORK_ERROR)
  })

  it('含 unauthorized 字样的错误映射为 401', async () => {
    const handler = withApiHandler(async () => {
      throw new Error('Unauthorized access')
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(401)
    expect((await json(res)).error.type).toBe(ApiErrorType.UNAUTHORIZED)
  })
})

describe('T803 api-wrapper — logError 开关', () => {
  it('logError=false 时成功不写成功日志', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ ok: 1 }), { logError: false })
    const res = await handler(makeRequest())
    expect(res.status).toBe(200)
    expect(logApiSuccessMock).not.toHaveBeenCalled()
  })

  it('logError=false 时异常不写错误日志，但响应仍为错误', async () => {
    const handler = withApiHandler(async () => {
      throw new Error('silent')
    }, { logError: false })
    const res = await handler(makeRequest())
    expect(res.status).toBe(500)
    expect(logApiErrorMock).not.toHaveBeenCalled()
  })

  it('logError=true 时成功与失败各写一次日志', async () => {
    const ok = withApiHandler(async () => NextResponse.json({ ok: 1 }), { logError: true })
    await ok(makeRequest())
    const bad = withApiHandler(async () => {
      throw new Error('x')
    }, { logError: true })
    await bad(makeRequest())
    expect(logApiSuccessMock).toHaveBeenCalledTimes(1)
    expect(logApiErrorMock).toHaveBeenCalledTimes(1)
  })
})

describe('T803 api-wrapper — withEnhancedApiHandler', () => {
  it('成功透传并记录成功日志', async () => {
    const handler = withEnhancedApiHandler(async () => NextResponse.json({ v: 2 }))
    const res = await handler(makeRequest())
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ v: 2 })
    expect(logApiSuccessMock).toHaveBeenCalledTimes(1)
  })

  it('异常 → 增强错误响应', async () => {
    const handler = withEnhancedApiHandler(async () => {
      throw new Error('enhanced boom')
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(500)
    expect((await json(res)).error.message).toBe('enhanced boom')
  })

  it('异常时不写 logApiError（由增强响应负责）', async () => {
    const handler = withEnhancedApiHandler(async () => {
      throw new Error('no log')
    })
    await handler(makeRequest())
    expect(logApiErrorMock).not.toHaveBeenCalled()
  })

  it('logError=false 时成功不写日志', async () => {
    const handler = withEnhancedApiHandler(async () => NextResponse.json({}), { logError: false })
    await handler(makeRequest())
    expect(logApiSuccessMock).not.toHaveBeenCalled()
  })
})

describe('T803 api-wrapper — withEnhancedApiHandlerWithMessages', () => {
  it('异常响应体附加 userFriendly 中文文案', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new Error('user msg')
    })
    const res = await handler(makeRequest())
    const body = await json(res)
    expect(body.success).toBe(false)
    expect(body.error.userFriendly).toBeDefined()
    expect(typeof body.error.userFriendly.message).toBe('string')
    expect(typeof body.error.userFriendly.action).toBe('string')
    expect(body.error.userFriendly.message.length).toBeGreaterThan(0)
  })

  it('locale=en 时返回英文文案', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new Error('user msg')
    }, { locale: 'en' })
    const res = await handler(makeRequest())
    const body = await json(res)
    expect(body.error.userFriendly.message).toBe('Something went wrong, we\'re fixing it')
    expect(body.error.userFriendly.action).toBe('Try again later')
  })

  it('locale=zh 时返回中文文案', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new Error('user msg')
    }, { locale: 'zh' })
    const res = await handler(makeRequest())
    const body = await json(res)
    expect(body.error.userFriendly.message).toBe('服务器出错了，我们正在修复')
  })

  it('Unauthorized 类型映射到未授权文案', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new EnhancedApiError(ApiErrorType.UNAUTHORIZED, 'need login', 401)
    })
    const res = await handler(makeRequest())
    const body = await json(res)
    expect(res.status).toBe(401)
    expect(body.error.userFriendly.message).toBe('请先登录')
  })

  it('异常时调用 logApiError 一次', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new Error('log once')
    })
    await handler(makeRequest())
    expect(logApiErrorMock).toHaveBeenCalledTimes(1)
  })

  it('logError=false 时不写错误日志但仍带 userFriendly', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => {
      throw new Error('quiet')
    }, { logError: false })
    const res = await handler(makeRequest())
    expect(logApiErrorMock).not.toHaveBeenCalled()
    expect((await json(res)).error.userFriendly).toBeDefined()
  })

  it('成功透传时不带 userFriendly 字段', async () => {
    const handler = withEnhancedApiHandlerWithMessages(async () => NextResponse.json({ ok: true }))
    const res = await handler(makeRequest())
    const body = await json(res)
    expect(body).toEqual({ ok: true })
  })
})

describe('T803 api-wrapper — withSimpleApiHandler', () => {
  it('成功时原样透传响应', async () => {
    const handler = withSimpleApiHandler(async () => NextResponse.json({ simple: true }))
    const res = await handler(makeRequest())
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ simple: true })
  })

  it('异常时返回 500 { error: "Internal Server Error" }', async () => {
    const handler = withSimpleApiHandler(async () => {
      throw new Error('whatever')
    })
    const res = await handler(makeRequest())
    expect(res.status).toBe(500)
    expect(await json(res)).toEqual({ error: 'Internal Server Error' })
  })

  it('异常时不做任何日志调用', async () => {
    const handler = withSimpleApiHandler(async () => {
      throw new Error('quiet')
    })
    await handler(makeRequest())
    expect(logApiErrorMock).not.toHaveBeenCalled()
    expect(logApiSuccessMock).not.toHaveBeenCalled()
  })

  it('成功时也不写成功日志', async () => {
    const handler = withSimpleApiHandler(async () => NextResponse.json({}))
    await handler(makeRequest())
    expect(logApiSuccessMock).not.toHaveBeenCalled()
  })
})

describe('T803 api-wrapper — 超时与重试', () => {
  it('handler 超过 timeout 时返回 504 TIMEOUT', async () => {
    const handler = withApiHandler(
      async () =>
        new Promise<NextResponse<unknown>>((resolve) => {
          setTimeout(() => resolve(NextResponse.json({ late: true })), 200)
        }),
      { timeout: 20 }
    )
    const res = await handler(makeRequest())
    expect(res.status).toBe(504)
    const body = await json(res)
    expect(body.error.type).toBe(ApiErrorType.TIMEOUT)
    expect(body.error.retryable).toBe(true)
  })

  it('timeout<=0 时禁用超时，handler 正常完成', async () => {
    const handler = withApiHandler(async () => NextResponse.json({ fast: true }), { timeout: 0 })
    const res = await handler(makeRequest())
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ fast: true })
  })

  it('retry=false 时可重试错误只尝试一次', async () => {
    let calls = 0
    const handler = withApiHandler(async () => {
      calls += 1
      throw new Error('network glitch')
    })
    const res = await handler(makeRequest())
    expect(calls).toBe(1)
    expect(res.status).toBe(503)
  })

  it('retry=true 时可重试错误会被重试并最终成功', async () => {
    let calls = 0
    const handler = withApiHandler(async () => {
      calls += 1
      if (calls < 2) throw new Error('network glitch')
      return NextResponse.json({ recovered: true })
    }, { retry: true })
    const res = await handler(makeRequest())
    expect(calls).toBe(2)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ recovered: true })
  })

  it('retry=true 但错误不可重试时只尝试一次', async () => {
    let calls = 0
    const handler = withApiHandler(async () => {
      calls += 1
      throw new Error('plain failure')
    }, { retry: true })
    const res = await handler(makeRequest())
    expect(calls).toBe(1)
    expect(res.status).toBe(500)
  })
})

describe('T803 api-wrapper — 辅助函数', () => {
  it('createApiSuccessResponse 返回 success:true + data + timestamp', async () => {
    const res = createApiSuccessResponse({ a: 1 })
    const body = await json(res)
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toEqual({ a: 1 })
    expect(new Date(body.timestamp).toString()).not.toBe('Invalid Date')
  })

  it('createApiSuccessResponse 支持自定义状态码与响应头', async () => {
    const res = createApiSuccessResponse({ a: 1 }, 201, { 'X-Custom': 'yes' })
    expect(res.status).toBe(201)
    expect(res.headers.get('X-Custom')).toBe('yes')
  })

  it('createApiErrorResponse 接受 Error 对象并取 message', async () => {
    const res = createApiErrorResponse(new Error('bad thing'), 400)
    const body = await json(res)
    expect(res.status).toBe(400)
    expect(body.success).toBe(false)
    expect(body.error).toBe('bad thing')
  })

  it('createApiErrorResponse 接受字符串', async () => {
    const res = createApiErrorResponse('plain text error')
    const body = await json(res)
    expect(res.status).toBe(500)
    expect(body.error).toBe('plain text error')
  })

  it('createApiContext 提取 url / method / headers', () => {
    const ctx = createApiContext(
      new Request('https://x.test/api/ctx', { headers: { 'x-token': 'abc' } })
    )
    expect(ctx.url).toBe('https://x.test/api/ctx')
    expect(ctx.method).toBe('GET')
    expect((ctx.headers as Record<string, string>)['x-token']).toBe('abc')
    expect(ctx.timestamp).toBeTruthy()
  })

  it('isDevelopment 在 test 环境返回 true', () => {
    expect(isDevelopment()).toBe(true)
  })
})
