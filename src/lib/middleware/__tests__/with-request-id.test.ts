/**
 * Request-ID 中间件回归测试（T613）
 *
 * 覆盖 src/lib/middleware/with-request-id.ts：
 * - 请求头注入 x-request-id（handler 内可读）
 * - 响应头回显、500 错误路径带 requestId
 * - context 字段（method/path/ip/userAgent）
 * - getRequestId / generateRequestId
 * - createRequestLoggerForHandler 委托
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import {
  withRequestId,
  generateRequestId,
  getRequestId,
  createRequestLoggerForHandler,
} from '../with-request-id'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

const { setRequestIdContext, createRequestLogger } = vi.hoisted(() => ({
  setRequestIdContext: vi.fn(),
  createRequestLogger: vi.fn(() => ({ info: vi.fn() })),
}))

vi.mock('@/lib/api/api-logger', () => ({
  setRequestIdContext,
  createRequestLogger,
}))

function req(
  url = 'http://localhost/api/x',
  init: RequestInit & { headers?: Record<string, string> } = {}
): NextRequest {
  return new NextRequest(url, init as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  createRequestLogger.mockImplementation(() => ({ info: vi.fn() }))
})

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('generateRequestId', () => {
  it('返回 UUID v4', () => {
    expect(generateRequestId()).toMatch(UUID_RE)
  })

  it('两次生成结果不相等', () => {
    expect(generateRequestId()).not.toBe(generateRequestId())
  })
})

type CtxLike = {
  requestId: string
  startTime: number
  method: string
  path: string
  userAgent?: string
  ip?: string
}

describe('withRequestId', () => {
  it('handler 内可读到 x-request-id 请求头并与响应头一致', async () => {
    let seenInHandler = ''
    const handler = withRequestId(async (request: NextRequest) => {
      seenInHandler = request.headers.get('x-request-id') as string
      return NextResponse.json({ requestId: seenInHandler })
    })

    const res = await handler(req())
    expect(res.status).toBe(200)
    expect(seenInHandler).toMatch(UUID_RE)
    expect(res.headers.get('x-request-id')).toBe(seenInHandler)
  })

  it('向 context 注入 requestId/method/path（去查询参数）/ip/userAgent', async () => {
    let captured: Record<string, unknown> | undefined
    const handler = withRequestId(async (_request: NextRequest, context: CtxLike) => {
      captured = context as unknown as Record<string, unknown>
      return NextResponse.json({ ok: 1 })
    })

    const res = await handler(
      req('http://localhost/api/things?foo=bar&secret=x', {
        headers: {
          'x-forwarded-for': '203.0.113.1, 10.0.0.1',
          'user-agent': 'T613-Test-Agent',
        },
      })
    )
    expect(res.status).toBe(200)
    expect(captured).toBeDefined()
    expect(captured?.method).toBe('GET')
    expect(captured?.path).toBe('/api/things')
    expect(captured?.ip).toBe('203.0.113.1')
    expect(captured?.userAgent).toBe('T613-Test-Agent')
    expect(captured?.requestId).toMatch(UUID_RE)
  })

  it('x-real-ip 在没有 x-forwarded-for 时作为 ip', async () => {
    let captured: Record<string, unknown> | undefined
    const handler = withRequestId(async (_request: NextRequest, context: CtxLike) => {
      captured = context as unknown as Record<string, unknown>
      return NextResponse.json({ ok: 1 })
    })
    await handler(req('http://localhost/api/x', { headers: { 'x-real-ip': '198.51.100.7' } }))
    expect(captured?.ip).toBe('198.51.100.7')
  })

  it('设置请求上下文（setRequestIdContext）', async () => {
    const handler = withRequestId(async () => NextResponse.json({ ok: 1 }))
    await handler(req())
    expect(setRequestIdContext).toHaveBeenCalledTimes(1)
    expect(setRequestIdContext.mock.calls[0][0]).toMatch(UUID_RE)
  })

  it('handler 抛错 → 500 且响应体含 requestId，响应头亦含 x-request-id', async () => {
    const handler = withRequestId(async () => {
      throw new Error('爆炸了')
    })
    const res = await handler(req())
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.code).toBe('INTERNAL_SERVER_ERROR')
    expect(body.requestId).toMatch(UUID_RE)
    expect(res.headers.get('x-request-id')).toBe(body.requestId)
  })

  it('handler 抛非 Error → 500 且 message 为其字符串形式', async () => {
    const handler = withRequestId(async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'plain string failure'
    })
    const res = await handler(req())
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.message).toContain('plain string failure')
  })

  it('skipLogging:true 时不写日志但仍注入 id', async () => {
    const handler = withRequestId(async () => NextResponse.json({ ok: 1 }), {
      skipLogging: true,
    })
    const res = await handler(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toMatch(UUID_RE)
  })

  it('响应头回显不覆盖 handler 已设置的其它响应头与状态码', async () => {
    const handler = withRequestId(async () =>
      NextResponse.json({ ok: 1 }, { status: 201, headers: { 'x-custom': 'kept' } })
    )
    const res = await handler(req())
    expect(res.status).toBe(201)
    expect(res.headers.get('x-custom')).toBe('kept')
    expect(res.headers.get('x-request-id')).toMatch(UUID_RE)
  })
})

describe('getRequestId', () => {
  it('有头返回头值', () => {
    const r = req('http://localhost/api/x', { headers: { 'x-request-id': 'abc-123' } })
    expect(getRequestId(r)).toBe('abc-123')
  })

  it('无头返回 unknown', () => {
    expect(getRequestId(req())).toBe('unknown')
  })
})

describe('createRequestLoggerForHandler', () => {
  it('以 context.requestId 委托 createRequestLogger', () => {
    const ctx = {
      requestId: 'rid-1',
      startTime: 0,
      method: 'GET',
      path: '/api/x',
    } as never
    createRequestLoggerForHandler(ctx)
    expect(createRequestLogger).toHaveBeenCalledWith('rid-1')
  })
})
