/**
 * src/lib/trace/middleware.ts 单元测试
 * 覆盖：withTrace 正常/错误路径、上下文提取与注入、快捷包装器、辅助函数。
 * 被测逻辑真实执行（真实 NextRequest / NextResponse），仅 mock 时间。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  withTrace,
  withAuthTrace,
  withAgentTrace,
  withRoomTrace,
  extractTraceIdFromRequest,
  injectTraceIdToResponse,
  getTraceContextFromRequest,
} from '../middleware'

function makeRequest(url = 'https://api.test.com/v1/foo', headers: Record<string, string> = {}) {
  return new NextRequest(new Request(url, { headers }))
}

describe('trace/middleware', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-08T09:10:11.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('withTrace 正常路径', () => {
    it('handler 收到 traceManager/span/request', async () => {
      const request = makeRequest()
      let seen: { traceId?: string; spanId?: string; hasSpan: boolean } = {}
      const res = await withTrace(request, async (ctx) => {
        seen = {
          traceId: ctx.traceId,
          spanId: ctx.spanId,
          hasSpan: !!ctx.span,
        }
        expect(ctx.traceManager).toBeDefined()
        expect(ctx.request).toBe(request)
        return NextResponse.json({ ok: true })
      })
      expect(res.status).toBe(200)
      expect(seen.hasSpan).toBe(true)
      expect(seen.traceId).toBeTruthy()
    })

    it('响应头注入 X-Trace-Id 与 X-Span-Id', async () => {
      const res = await withTrace(makeRequest(), async (ctx) => {
        return NextResponse.json({ ok: true })
      })
      expect(res.headers.get('X-Trace-Id')).toBeTruthy()
      expect(res.headers.get('X-Span-Id')).toBeTruthy()
    })

    it('span 上记录了 http 状态码与自定义属性', async () => {
      let capturedSpan: { attributes: Record<string, unknown> } | null = null
      await withTrace(
        makeRequest('https://api.test.com/v1/bar'),
        async (ctx) => {
          capturedSpan = ctx.span
          return NextResponse.json({ ok: true }, { status: 201 })
        },
        {
          attributes: { 'custom.key': 'v' },
        }
      )
      expect(capturedSpan!.attributes['custom.key']).toBe('v')
      expect(capturedSpan!.attributes['http.status_code']).toBe(201)
    })

    it('新建 trace 时根 span 带上 http.method / http.url 属性', async () => {
      let rootAttrs: Record<string, unknown> = {}
      await withTrace(
        makeRequest('https://api.test.com/v1/baz'),
        async (ctx) => {
          const root = ctx.traceManager.getSpans(ctx.traceId)[0]
          rootAttrs = { ...root.attributes }
          return NextResponse.json({ ok: true })
        }
      )
      expect(rootAttrs['http.method']).toBe('GET')
      expect(rootAttrs['http.url']).toBe('https://api.test.com/v1/baz')
    })

    it('恢复已有 trace 时 span 的 traceId 与外部一致', async () => {
      const request = makeRequest('https://api.test.com/v1/x', {
        traceparent: '00-externaltrace-externalspan-01',
      })
      let spanTraceId = ''
      await withTrace(request, async (ctx) => {
        spanTraceId = ctx.span.traceId
        return NextResponse.json({ ok: true })
      })
      expect(spanTraceId).toBe('externaltrace')
    })

    it('已有 traceparent 时恢复原 traceId', async () => {
      const request = makeRequest('https://api.test.com/v1/x', {
        traceparent: '00-externaltrace-externalspan-01',
      })
      const res = await withTrace(request, async (ctx) => {
        expect(ctx.traceId).toBe('externaltrace')
        return NextResponse.json({ ok: true })
      })
      expect(res.headers.get('X-Trace-Id')).toBe('externaltrace')
    })
  })

  describe('withTrace 异常路径', () => {
    it('handler 抛错时默认向上抛出', async () => {
      await expect(
        withTrace(makeRequest(), async () => {
          throw new Error('handler-fail')
        })
      ).rejects.toThrow('handler-fail')
    })

    it('ignoreErrors=true 时返回 500 错误响应并带 traceId', async () => {
      const res = await withTrace(
        makeRequest(),
        async () => {
          throw new Error('handler-fail')
        },
        { ignoreErrors: true }
      )
      expect(res.status).toBe(500)
      const body = (await res.json()) as { success: boolean; error: string; traceId: string }
      expect(body.success).toBe(false)
      expect(body.error).toBe('handler-fail')
      expect(body.traceId).toBeTruthy()
      expect(res.headers.get('X-Trace-Id')).toBe(body.traceId)
    })

    it('ignoreErrors 且抛出的不是 Error 时返回默认错误信息', async () => {
      const res = await withTrace(
        makeRequest(),
        async () => {
          throw 'string-error'
        },
        { ignoreErrors: true }
      )
      const body = (await res.json()) as { error: string }
      expect(body.error).toBe('Internal server error')
    })
  })

  describe('快捷包装器', () => {
    it('withAuthTrace 正常工作', async () => {
      const res = await withAuthTrace(async () => NextResponse.json({ ok: true }))(makeRequest())
      expect(res.status).toBe(200)
      expect(res.headers.get('X-Trace-Id')).toBeTruthy()
    })

    it('withAgentTrace 正常工作', async () => {
      const res = await withAgentTrace(async () => NextResponse.json({ ok: true }))(makeRequest())
      expect(res.status).toBe(200)
    })

    it('withRoomTrace 正常工作', async () => {
      const res = await withRoomTrace(async () => NextResponse.json({ ok: true }))(makeRequest())
      expect(res.status).toBe(200)
    })

    it('快捷包装器同样支持错误传播', async () => {
      await expect(
        withAuthTrace(async () => {
          throw new Error('auth-fail')
        })(makeRequest())
      ).rejects.toThrow('auth-fail')
    })
  })

  describe('extractTraceIdFromRequest', () => {
    it('优先读取 X-Trace-Id 头', () => {
      const req = makeRequest('https://a.test', {
        'X-Trace-Id': 'custom-id',
        traceparent: '00-tp-tp-01',
      })
      expect(extractTraceIdFromRequest(req)).toBe('custom-id')
    })

    it('没有自定义头时解析 traceparent', () => {
      const req = makeRequest('https://a.test', { traceparent: '00-tp-trace-01' })
      expect(extractTraceIdFromRequest(req)).toBe('tp')
    })

    it('traceparent 段数不足 2 时返回 undefined', () => {
      const req = makeRequest('https://a.test', { traceparent: '00' })
      expect(extractTraceIdFromRequest(req)).toBeUndefined()
    })

    it('回退到 sentry-trace', () => {
      const req = makeRequest('https://a.test', { 'sentry-trace': 'stid-sid-1' })
      expect(extractTraceIdFromRequest(req)).toBe('stid')
    })

    it('没有任何追踪头时返回 undefined', () => {
      expect(extractTraceIdFromRequest(makeRequest())).toBeUndefined()
    })
  })

  describe('injectTraceIdToResponse', () => {
    it('把 traceId 写入响应头并返回同一个响应对象', () => {
      const res = NextResponse.json({ ok: true })
      const out = injectTraceIdToResponse(res, 'inject-me')
      expect(out).toBe(res)
      expect(out.headers.get('X-Trace-Id')).toBe('inject-me')
    })
  })

  describe('getTraceContextFromRequest', () => {
    it('解析 w3c traceparent', () => {
      const req = makeRequest('https://a.test', { traceparent: '00-tid-sid-01' })
      const ctx = getTraceContextFromRequest(req)
      expect(ctx?.traceId).toBe('tid')
      expect(ctx?.spanId).toBe('sid')
    })

    it('解析 b3 头', () => {
      const req = makeRequest('https://a.test', {
        'X-B3-TraceId': 'btid',
        'X-B3-SpanId': 'bsid',
      })
      const ctx = getTraceContextFromRequest(req)
      expect(ctx?.traceId).toBe('btid')
    })

    it('没有追踪头时返回 undefined', () => {
      expect(getTraceContextFromRequest(makeRequest())).toBeUndefined()
    })
  })
})
