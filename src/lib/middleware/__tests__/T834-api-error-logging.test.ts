/**
 * T834 — src/lib/middleware/api-error-logging.ts
 *
 * Stubs ONLY @/lib/logger and @/lib/monitoring/errors#captureError
 * (recording fakes). @/lib/api/api-error + next/server run real.
 * Logic under test runs real. No real waiting: getRetryDelay is a
 * pure function; Math.random is stubbed for exact jitter values.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mockLogger = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
}))
vi.mock('@/lib/logger', () => ({ logger: mockLogger }))

const mockCapture = vi.hoisted(() => vi.fn())
vi.mock('@/lib/monitoring/errors', () => ({
  captureError: mockCapture,
  // Enum values mirror the real module (src/lib/monitoring/errors.ts values)
  ErrorCategory: { API: 'api', APPLICATION: 'application' },
  ErrorSeverity: { FATAL: 'fatal', ERROR: 'error', WARNING: 'warning', INFO: 'info', DEBUG: 'debug' },
}))

import {
  logApiError,
  withErrorLogging,
  extractErrorInfo,
  isRetryableError,
  getRetryDelay,
} from '../api-error-logging'
import { logger } from '@/lib/logger'
import { captureError } from '@/lib/monitoring/errors'
import { ApiError, ApiErrorCode, type ApiErrorResponse } from '@/lib/api/api-error'

const L = logger as unknown as typeof mockLogger
const capture = captureError as unknown as ReturnType<typeof vi.fn>

function req(
  url = 'http://localhost/api/things',
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
): NextRequest {
  return new NextRequest(url, {
    method: init.method ?? 'GET',
    headers: init.headers,
    ...(init.body !== undefined ? { body: init.body } : {}),
  } as never)
}

function errResponse(
  status = 500,
  opts: { requestId?: string; body?: unknown; statusText?: string } = {}
): NextResponse<ApiErrorResponse> {
  return NextResponse.json<ApiErrorResponse>(
    (opts.body ?? { code: 'INTERNAL_SERVER_ERROR', message: '服务器内部错误', timestamp: 't' }) as ApiErrorResponse,
    {
      status,
      ...(opts.requestId ? { headers: { 'X-Request-ID': opts.requestId } } : {}),
      ...(opts.statusText ? { statusText: opts.statusText } : {}),
    } as never
  )
}

const BASE_CFG = {
  enabled: true,
  logLevel: 'error' as const,
  enableSentry: true,
  logBody: false,
  logHeaders: false,
  logPrefix: '[API Error]',
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------- isRetryableError
describe('isRetryableError — exact set {408,429,500,502,503,504}', () => {
  it.each([408, 429, 500, 502, 503, 504])('retryable: %s', (code) => {
    expect(isRetryableError(code)).toBe(true)
  })
  it.each([400, 401, 403, 404, 405, 409, 422, 428, 430, 499])(
    'non-retryable other 4xx: %s',
    (code) => {
      expect(isRetryableError(code)).toBe(false)
    }
  )
  it.each([501, 505, 200, 201, 301, 302, 0, -1, -408, 100, 999])(
    'non-retryable other/edge: %s',
    (code) => {
      expect(isRetryableError(code)).toBe(false)
    }
  )
  it('undefined / NaN (runtime, cast) → false', () => {
    expect(isRetryableError(undefined as unknown as number)).toBe(false)
    expect(isRetryableError(NaN)).toBe(false)
  })
  it('408 boundary neighbours 407/409 false', () => {
    expect(isRetryableError(407)).toBe(false)
    expect(isRetryableError(409)).toBe(false)
  })
})

// ---------------------------------------------------------------- getRetryDelay
describe('getRetryDelay — 1000 * 2^(attempt-1) * multiplier, +20% jitter, NO cap', () => {
  let rand: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    rand = vi.spyOn(Math, 'random').mockReturnValue(0) // jitter = 0 → exact base
  })
  it('attempt 1: 408→2000, 429→5000, 500→3000, 502→2000, 503→4000, 504→3000', () => {
    expect(getRetryDelay(408, 1)).toBe(2000)
    expect(getRetryDelay(429, 1)).toBe(5000)
    expect(getRetryDelay(500, 1)).toBe(3000)
    expect(getRetryDelay(502, 1)).toBe(2000)
    expect(getRetryDelay(503, 1)).toBe(4000)
    expect(getRetryDelay(504, 1)).toBe(3000)
  })
  it('attempt 0 → half of attempt 1 (2^-1 factor, locked)', () => {
    expect(getRetryDelay(503, 0)).toBe(2000)
    expect(getRetryDelay(408, 0)).toBe(1000)
  })
  it('attempt 2 doubles, attempt 3 quadruples attempt 1', () => {
    expect(getRetryDelay(429, 2)).toBe(10000)
    expect(getRetryDelay(429, 3)).toBe(20000)
    expect(getRetryDelay(500, 4)).toBe(24000)
  })
  it('negative attempt locked: attempt -1 → quarter, attempt -2 → eighth', () => {
    expect(getRetryDelay(500, -1)).toBe(750) // 1000*0.25*3
    expect(getRetryDelay(500, -2)).toBe(375) // floor(1000*0.125*3)
  })
  it('large attempt has NO cap (quirk lock): attempt 20 for 429', () => {
    expect(getRetryDelay(429, 20)).toBe(1000 * Math.pow(2, 19) * 5)
  })
  it('unknown statusCode → default multiplier 3', () => {
    expect(getRetryDelay(418, 1)).toBe(3000)
    expect(getRetryDelay(404, 2)).toBe(6000)
    expect(getRetryDelay(0, 1)).toBe(3000)
  })
  it('jitter: Math.random()=0.5 → floor(delay + 0.5*0.2*delay)', () => {
    rand.mockReturnValue(0.5)
    expect(getRetryDelay(503, 1)).toBe(Math.floor(4000 + 400)) // 4400
    expect(getRetryDelay(408, 2)).toBe(Math.floor(4000 + 400))
  })
  it('jitter range upper bound: random→~1 gives < 1.2*delay, floor applied', () => {
    rand.mockReturnValue(0.999999)
    const d = getRetryDelay(500, 1)
    expect(d).toBeLessThan(3600)
    expect(d).toBeGreaterThanOrEqual(3000)
  })
  it('non-integer attempt locked: attempt 1.5 → 2^0.5 factor', () => {
    expect(getRetryDelay(500, 1.5)).toBe(Math.floor(1000 * Math.pow(2, 0.5) * 3))
  })
})

// ---------------------------------------------------------------- logApiError
describe('logApiError', () => {
  it('disabled config → no logger, no capture', async () => {
    await logApiError(req(), errResponse(), new Error('x'), { ...BASE_CFG, enabled: false })
    expect(L.error).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it('plain Error: logger.error(msg, context) with 3rd arg = the Error; context fields mapped', async () => {
    const err = new Error('boom')
    const r = req('http://localhost/api/things?a=1', {
      headers: { 'user-agent': 'UA/1', 'x-forwarded-for': '1.2.3.4' },
    })
    await logApiError(r, errResponse(500, { requestId: 'req-42' }), err, BASE_CFG)
    expect(L.error).toHaveBeenCalledTimes(1)
    const [msg, ctx, third] = L.error.mock.calls[0]
    expect(msg).toBe('[API Error] GET http://localhost/api/things?a=1')
    expect(third).toBe(err)
    expect(ctx).toMatchObject({
      requestId: 'req-42',
      method: 'GET',
      url: 'http://localhost/api/things?a=1',
      status: 500,
      userAgent: 'UA/1',
      ip: '1.2.3.4',
    })
  })

  it('QUIRK LOCK: context.error is the un-awaited response.json() Promise (not parsed body)', async () => {
    await logApiError(req(), errResponse(500), undefined, BASE_CFG)
    const ctx = L.error.mock.calls[0][1] as Record<string, unknown>
    expect(ctx.error).toBeInstanceOf(Promise)
    await expect(ctx.error as Promise<unknown>).resolves.toMatchObject({ message: '服务器内部错误' })
  })

  it('QUIRK LOCK: non-JSON response body does NOT fall into catch (async) — error is a rejecting Promise', async () => {
    const res = new NextResponse('not json', { status: 502 }) as unknown as NextResponse<ApiErrorResponse>
    await logApiError(req(), res, undefined, BASE_CFG)
    expect(L.error).toHaveBeenCalledTimes(1)
    const ctx = L.error.mock.calls[0][1] as Record<string, unknown>
    expect(ctx.error).toBeInstanceOf(Promise)
    await expect(ctx.error as Promise<unknown>).rejects.toThrow()
  })

  it('no X-Request-ID header → requestId "unknown"', async () => {
    await logApiError(req(), errResponse(404), undefined, BASE_CFG)
    expect(L.error.mock.calls[0][1]).toMatchObject({ requestId: 'unknown', status: 404 })
  })

  it('ip falls back to x-real-ip when x-forwarded-for absent', async () => {
    await logApiError(
      req('http://localhost/api/x', { headers: { 'x-real-ip': '9.9.9.9' } }),
      errResponse(),
      undefined,
      BASE_CFG
    )
    expect(L.error.mock.calls[0][1]).toMatchObject({ ip: '9.9.9.9' })
  })

  it('non-Error unknown value (string/object/undefined): logger.error called with exactly 2 args', async () => {
    for (const v of ['str-err', { e: 1 }, 42, undefined, null]) {
      vi.clearAllMocks()
      await logApiError(req(), errResponse(), v, BASE_CFG)
      expect(L.error).toHaveBeenCalledTimes(1)
      expect(L.error.mock.calls[0]).toHaveLength(2)
    }
  })

  it('custom logPrefix is used in message', async () => {
    await logApiError(req(), errResponse(), undefined, { ...BASE_CFG, logPrefix: '[ZZ]' })
    expect(L.error.mock.calls[0][0]).toContain('[ZZ] GET')
  })

  it('ApiError instance: captureError receives THE SAME instance; category api / severity error locked', async () => {
    const apiErr = new ApiError({ code: ApiErrorCode.BAD_GATEWAY, message: 'gw', statusCode: 502 })
    await logApiError(req(), errResponse(502), apiErr, BASE_CFG)
    expect(capture).toHaveBeenCalledTimes(1)
    const [captured, opts] = capture.mock.calls[0]
    expect(captured).toBe(apiErr)
    expect(opts.category).toBe('api')
    expect(opts.severity).toBe('error')
    expect(opts.tags).toMatchObject({ method: 'GET', endpoint: '/api/things', status_code: '502' })
    expect(opts.extra).toMatchObject({ status: 502 })
  })

  it('plain Error: captureError gets a FRESH ApiError INTERNAL_SERVER_ERROR w/ response status+statusText, NOT the passed error (quirk lock)', async () => {
    const plain = new Error('plain-boom')
    await logApiError(req(), errResponse(503, { statusText: 'Service X' }), plain, BASE_CFG)
    const [captured] = capture.mock.calls[0]
    expect(captured).not.toBe(plain)
    expect(captured).toBeInstanceOf(ApiError)
    expect(captured.code).toBe(ApiErrorCode.INTERNAL_SERVER_ERROR)
    expect(captured.statusCode).toBe(503)
    expect(captured.message).toBe('Service X')
  })

  it('severity→level mapping (source): capture severity is ALWAYS "error" regardless of error/logLevel fatal', async () => {
    await logApiError(req(), errResponse(), new Error('x'), { ...BASE_CFG, logLevel: 'fatal' })
    expect(capture.mock.calls[0][1].severity).toBe('error')
    expect(L.error).toHaveBeenCalledTimes(1) // always logger.error, never logger.fatal
    expect(L.fatal).not.toHaveBeenCalled()
  })

  it('Sentry gate: logLevel info/warn/debug → logger.error still called but capture NOT called (quirk lock)', async () => {
    for (const lvl of ['info', 'warn', 'debug'] as const) {
      vi.clearAllMocks()
      await logApiError(req(), errResponse(), new Error('x'), { ...BASE_CFG, logLevel: lvl })
      expect(L.error).toHaveBeenCalledTimes(1)
      expect(capture).not.toHaveBeenCalled()
    }
  })

  it('enableSentry=false → no capture even at error level', async () => {
    await logApiError(req(), errResponse(), new Error('x'), { ...BASE_CFG, enableSentry: false })
    expect(L.error).toHaveBeenCalledTimes(1)
    expect(capture).not.toHaveBeenCalled()
  })

  it('default config (omitted 4th arg): enabled, sentry on, [API Error] prefix', async () => {
    await logApiError(req(), errResponse(500), new Error('x'))
    expect(L.error.mock.calls[0][0]).toContain('[API Error] GET')
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('logBody=true + JSON request: body logged with sensitive fields [REDACTED] recursively', async () => {
    const body = JSON.stringify({
      user: 'u1',
      password: 'p',
      token: 't',
      nested: { secret: 's', keep: 1, deep: { apiKey: 'k', ok: true } },
      list: [{ password: 'in-array-not-recursed' }],
    })
    const r = req('http://localhost/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    })
    await logApiError(r, errResponse(400), undefined, { ...BASE_CFG, logBody: true })
    const ctx = L.error.mock.calls[0][1] as Record<string, unknown>
    expect(ctx.body).toEqual({
      user: 'u1',
      password: '[REDACTED]',
      token: '[REDACTED]',
      nested: { secret: '[REDACTED]', keep: 1, deep: { apiKey: '[REDACTED]', ok: true } },
      // quirk: arrays are not recursed into by sanitizeBody
      list: [{ password: 'in-array-not-recursed' }],
    })
    expect(JSON.stringify(ctx.body)).not.toContain('"p"')
  })

  it('logBody=true + non-JSON content-type → no body key', async () => {
    const r = req('http://localhost/api/x', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    })
    await logApiError(r, errResponse(400), undefined, { ...BASE_CFG, logBody: true })
    expect(L.error.mock.calls[0][1]).not.toHaveProperty('body')
  })

  it('logHeaders=true → context.headers contains request headers; false → absent', async () => {
    const r = req('http://localhost/api/x', { headers: { 'x-custom': 'v1' } })
    await logApiError(r, errResponse(), undefined, { ...BASE_CFG, logHeaders: true })
    expect((L.error.mock.calls[0][1] as Record<string, unknown>).headers).toMatchObject({
      'x-custom': 'v1',
    })
    vi.clearAllMocks()
    await logApiError(r, errResponse(), undefined, { ...BASE_CFG, logHeaders: false })
    expect(L.error.mock.calls[0][1]).not.toHaveProperty('headers')
  })
})

// ---------------------------------------------------------------- extractErrorInfo
describe('extractErrorInfo', () => {
  it('JSON body: code/message/detail/errors mapped; requestId from header wins over body', async () => {
    const res = new Response(
      JSON.stringify({
        code: 'VALIDATION_ERROR',
        message: 'bad',
        detail: 'd',
        errors: { f: ['e1'] },
        requestId: 'body-id',
      }),
      { status: 422, headers: { 'X-Request-ID': 'hdr-id', 'content-type': 'application/json' } }
    )
    await expect(extractErrorInfo(res)).resolves.toEqual({
      code: 'VALIDATION_ERROR',
      message: 'bad',
      detail: 'd',
      errors: { f: ['e1'] },
      requestId: 'hdr-id',
    })
  })

  it('JSON body without header: requestId falls back to body.requestId; missing fields undefined', async () => {
    const res = new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'nf', requestId: 'b-1' }), {
      status: 404,
    })
    const out = await extractErrorInfo(res)
    expect(out).toEqual({ code: 'NOT_FOUND', message: 'nf', detail: undefined, errors: undefined, requestId: 'b-1' })
  })

  it('JSON body no requestId anywhere → requestId undefined', async () => {
    const res = new Response(JSON.stringify({ code: 'X', message: 'm' }), { status: 400 })
    expect((await extractErrorInfo(res)).requestId).toBeUndefined()
  })

  it('non-JSON body → {code: UNKNOWN_ERROR, message: statusText} exactly (2 keys)', async () => {
    const res = new Response('plain failure', { status: 503, statusText: 'Service Unavailable' })
    const out = await extractErrorInfo(res)
    expect(out).toEqual({ code: 'UNKNOWN_ERROR', message: 'Service Unavailable' })
    expect(Object.keys(out)).toHaveLength(2)
  })

  it('non-JSON body + empty statusText → message 未知错误 fallback', async () => {
    const res = new Response('<html>err</html>', { status: 500, statusText: '' })
    await expect(extractErrorInfo(res)).resolves.toEqual({ code: 'UNKNOWN_ERROR', message: '未知错误' })
  })

  it('works on a real NextResponse.json', async () => {
    const res = NextResponse.json(
      { code: 'BAD_GATEWAY', message: 'gw down', timestamp: new Date().toISOString() },
      { status: 502, headers: { 'X-Request-ID': 'n-9' } }
    )
    const out = await extractErrorInfo(res)
    expect(out.code).toBe('BAD_GATEWAY')
    expect(out.requestId).toBe('n-9')
  })
})

// ---------------------------------------------------------------- withErrorLogging
describe('withErrorLogging', () => {
  it('success passthrough: same response returned, X-Request-ID set, info start logged, no warn/error capture', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }, { status: 200 }))
    const wrapped = withErrorLogging(handler)
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    await expect(res.clone().json()).resolves.toEqual({ ok: 1 })
    expect(res.headers.get('X-Request-ID')).toMatch(/^\d+-[a-z0-9]+$/)
    expect(L.info).toHaveBeenCalledTimes(1)
    expect(L.info.mock.calls[0][0]).toContain('Request started')
    expect(L.info.mock.calls[0][1]).toMatchObject({ method: 'GET' })
    expect(L.warn).not.toHaveBeenCalled()
    expect(L.error).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it('QUIRK LOCK: info-start logged even with default logLevel=error (all 5 levels satisfy condition)', async () => {
    const wrapped = withErrorLogging(async () => NextResponse.json({}))
    await wrapped(req())
    expect(L.info).toHaveBeenCalledTimes(1)
  })

  it('disabled config: no info-start log, handler still runs, header still set (quirk lock)', async () => {
    const wrapped = withErrorLogging(async () => NextResponse.json({ ok: 1 }), { enabled: false })
    const res = await wrapped(req())
    expect(L.info).not.toHaveBeenCalled()
    expect(res.headers.get('X-Request-ID')).toBeTruthy()
  })

  it('each invocation gets a distinct requestId', async () => {
    const wrapped = withErrorLogging(async () => NextResponse.json({}))
    const a = await wrapped(req())
    const b = await wrapped(req())
    expect(a.headers.get('X-Request-ID')).not.toBe(b.headers.get('X-Request-ID'))
  })

  it('error-status JSON response: warn logged w/ status+duration, then logApiError (logger.error + capture), response returned as-is', async () => {
    const wrapped = withErrorLogging(async () =>
      NextResponse.json({ code: 'NOT_FOUND', message: 'nf' }, { status: 404 })
    )
    const res = await wrapped(req('http://localhost/api/missing'))
    expect(res.status).toBe(404)
    expect(L.warn).toHaveBeenCalledTimes(1)
    expect(L.warn.mock.calls[0][0]).toContain('Request completed with error')
    expect(L.warn.mock.calls[0][1]).toMatchObject({ status: 404, method: 'GET' })
    expect(typeof L.warn.mock.calls[0][1].duration).toBe('number')
    expect(L.error).toHaveBeenCalledTimes(1) // from logApiError
    expect(capture).toHaveBeenCalledTimes(1)
    const [captured] = capture.mock.calls[0]
    expect(captured).toBeInstanceOf(ApiError)
    expect(captured.statusCode).toBe(404)
  })

  it('error-status non-JSON response: warn logged, detailed logApiError skipped (catch), response still returned', async () => {
    const wrapped = withErrorLogging(async () => new NextResponse('oops', { status: 500 }))
    const res = await wrapped(req())
    expect(res.status).toBe(500)
    expect(L.warn).toHaveBeenCalledTimes(1)
    expect(L.error).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it('handler throws Error: RE-THROWN (identity), synthetic-500 logApiError + Request-failed logger.error', async () => {
    const boom = new Error('handler-boom')
    const wrapped = withErrorLogging(async () => {
      throw boom
    })
    await expect(wrapped(req())).rejects.toBe(boom)
    // logApiError's logger.error + wrapper's Request-failed logger.error
    expect(L.error).toHaveBeenCalledTimes(2)
    const failedCall = L.error.mock.calls.find((c) => String(c[0]).includes('Request failed'))
    expect(failedCall).toBeTruthy()
    expect(failedCall![1]).toMatchObject({ error: 'handler-boom' })
    expect(failedCall![2]).toBe(boom)
    expect(capture).toHaveBeenCalledTimes(1)
    const [captured, opts] = capture.mock.calls[0]
    expect(captured).toBeInstanceOf(ApiError)
    expect(captured.code).toBe(ApiErrorCode.INTERNAL_SERVER_ERROR)
    expect(captured.statusCode).toBe(500)
    expect(opts.severity).toBe('error')
  })

  it('handler throws ApiError: re-thrown identity; capture receives THAT ApiError (logApiError ApiError branch)', async () => {
    const apiErr = new ApiError({ code: ApiErrorCode.BAD_REQUEST, message: 'bad in', statusCode: 400 })
    const wrapped = withErrorLogging(async () => {
      throw apiErr
    })
    await expect(wrapped(req())).rejects.toBe(apiErr)
    expect(capture.mock.calls[0][0]).toBe(apiErr)
  })

  it('handler throws non-Error string: re-thrown; Request-failed error=String(value), 3rd arg undefined', async () => {
    const wrapped = withErrorLogging(async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'string-failure'
    })
    await expect(wrapped(req())).rejects.toBe('string-failure')
    const failedCall = L.error.mock.calls.find((c) => String(c[0]).includes('Request failed'))
    expect(failedCall![1]).toMatchObject({ error: 'string-failure' })
    expect(failedCall![2]).toBeUndefined()
  })

  it('handler throws null: String(null)="null" in failed log, re-thrown as null', async () => {
    const wrapped = withErrorLogging(async () => {
      // eslint-disable-next-line no-throw-literal
      throw null
    })
    await expect(wrapped(req())).rejects.toBeNull()
    const failedCall = L.error.mock.calls.find((c) => String(c[0]).includes('Request failed'))
    expect(failedCall![1]).toMatchObject({ error: 'null' })
  })

  it('custom logPrefix propagates to start/warn/failed messages', async () => {
    const wrapped = withErrorLogging(
      async () => NextResponse.json({ code: 'X', message: 'm' }, { status: 500 }),
      { logPrefix: '[CUSTOM]' }
    )
    await wrapped(req())
    expect(L.info.mock.calls[0][0]).toContain('[CUSTOM] Request started')
    expect(L.warn.mock.calls[0][0]).toContain('[CUSTOM] Request completed with error')
    expect(L.error.mock.calls[0][0]).toContain('[CUSTOM] GET')
  })

  it('disabled + handler throws (quirk lock): Request-failed logger.error STILL fires, but logApiError early-returns (no capture, no 2nd error log)', async () => {
    const boom = new Error('x')
    const wrapped = withErrorLogging(
      async () => {
        throw boom
      },
      { enabled: false }
    )
    await expect(wrapped(req())).rejects.toBe(boom)
    expect(L.error).toHaveBeenCalledTimes(1)
    expect(String(L.error.mock.calls[0][0])).toContain('Request failed')
    expect(capture).not.toHaveBeenCalled()
  })
})
