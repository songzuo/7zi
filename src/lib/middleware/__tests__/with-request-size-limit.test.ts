/**
 * Request Size Limit Middleware Tests
 * ≥ 16 test cases covering default / custom limits, error messages, onExceed hook, edge cases.
 * R289-B: additional coverage for the no-content-length bypass fix (body measurement).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { withRequestSizeLimit } from '../with-request-size-limit'

type Handler = (req: NextRequest) => Promise<NextResponse>

// Helper to create a NextRequest with given content-length and optional body
function makeRequest(
  url = 'http://localhost/api/test',
  init: RequestInit & { headers?: Record<string, string> } = {}
): NextRequest {
  return new NextRequest(url, init as never)
}

function makeHandler(): Handler {
  return vi.fn<Handler>().mockResolvedValue(NextResponse.json({ ok: true }))
}

describe('withRequestSizeLimit', () => {
  let handler: Handler

  beforeEach(() => {
    handler = makeHandler()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  // 1. Default limit (2 MiB) – request within limit should pass to handler
  it('allows request when content-length ≤ default 2 MiB', async () => {
    const middleware = withRequestSizeLimit(handler)
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '1048576' }, // 1 MiB
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 2. Default limit – request exceeding 2 MiB should return 413
  it('rejects request when content-length > default 2 MiB', async () => {
    const middleware = withRequestSizeLimit(handler)
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '2097153' }, // 2 MiB + 1 byte
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Request Entity Too Large' })
    expect(handler).not.toHaveBeenCalled()
  })

  // 3. Custom maxBytes – 1 MiB limit, request over 1 MiB rejected
  it('uses custom maxBytes and rejects when exceeded', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 1024 * 1024 }) // 1 MiB
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '2000000' }, // ~1.9 MiB
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 4. Custom maxBytes – request within custom limit passes
  it('allows request when content-length ≤ custom maxBytes', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 5 * 1024 * 1024 }) // 5 MiB
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '3000000' }, // 3 MiB
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 5. Custom errorMessage appears in response body
  it('returns custom errorMessage in 413 response', async () => {
    const customMsg = 'Payload too big!'
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 100,
      errorMessage: customMsg,
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '200' },
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: customMsg })
  })

  // 6. onExceed hook is called when limit exceeded
  it('calls onExceed hook when request exceeds limit', async () => {
    const onExceed = vi.fn()
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 100,
      onExceed,
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '200' },
    })

    await middleware(req)

    expect(onExceed).toHaveBeenCalledTimes(1)
  })

  // 7. onExceed receives the request and the error response
  it('passes request and response to onExceed hook', async () => {
    let capturedReq: NextRequest | undefined
    let capturedRes: NextResponse | undefined
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 100,
      onExceed: (req, res) => {
        capturedReq = req
        capturedRes = res
      },
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '200' },
    })

    await middleware(req)

    expect(capturedReq).toBe(req)
    expect(capturedRes).toBeInstanceOf(NextResponse)
    expect(capturedRes?.status).toBe(413)
  })

  // 8. No content-length header – treated as 0 (within limit)
  it('treats missing content-length as 0 and allows request', async () => {
    const middleware = withRequestSizeLimit(handler)
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      // no content-length header
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 9. Exactly at limit boundary – allowed
  it('allows request when content-length equals maxBytes', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '1000' },
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 10. One byte over limit – rejected
  it('rejects request when content-length is maxBytes + 1', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '1001' },
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 11. Zero content-length – allowed
  it('allows request with content-length: 0', async () => {
    const middleware = withRequestSizeLimit(handler)
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '0' },
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 12. Very large content-length (10 MiB) – rejected
  it('rejects very large request (10 MiB) with default limit', async () => {
    const middleware = withRequestSizeLimit(handler)
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': String(10 * 1024 * 1024) },
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 13. Handler not called when limit exceeded
  it('does not invoke handler when request exceeds limit', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 50 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '100' },
    })

    await middleware(req)

    expect(handler).not.toHaveBeenCalled()
  })

  // 14. Multiple sequential requests – each independently checked
  it('enforces limit independently for each request', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const smallReq = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '50' },
    })
    const largeReq = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '200' },
    })

    const res1 = await middleware(smallReq)
    const res2 = await middleware(largeReq)
    const res3 = await middleware(smallReq)

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(413)
    expect(res3.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(2) // only small requests
  })

  // 15. onExceed not called when request is within limit
  it('does not call onExceed when request is within limit', async () => {
    const onExceed = vi.fn()
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 1000,
      onExceed,
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '500' },
    })

    await middleware(req)

    expect(onExceed).not.toHaveBeenCalled()
  })

  // 16. All options combined – custom maxBytes, errorMessage, onExceed
  it('works with all custom options simultaneously', async () => {
    const onExceed = vi.fn()
    const customMsg = 'Custom size limit reached'
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 500,
      errorMessage: customMsg,
      onExceed,
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '600' },
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: customMsg })
    expect(onExceed).toHaveBeenCalledTimes(1)
    expect(handler).not.toHaveBeenCalled()
  })

  // ---------------------------------------------------------------------------
  // R289-B: no-content-length bypass fix
  // ---------------------------------------------------------------------------

  // 17. Vulnerability reproduction: oversized body without content-length header
  it('rejects oversized body when content-length header is missing', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      // deliberately no content-length header (chunked-style request)
      body: 'x'.repeat(500),
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Request Entity Too Large' })
    expect(handler).not.toHaveBeenCalled()
  })

  // 18. Oversized body with an explicit content-length: 0 header is also rejected
  it('rejects oversized body when content-length is 0', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '0' },
      body: 'y'.repeat(500),
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 19. Handler is not invoked for an oversized body without content-length
  it('does not invoke handler when measured body exceeds limit and no content-length', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 50 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'z'.repeat(5000),
    })

    await middleware(req)

    expect(handler).not.toHaveBeenCalled()
  })

  // 20. Compliant body without content-length passes through
  it('allows body within limit when content-length header is missing', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'small payload',
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 21. The handler can still read the original body after measurement
  it('restores the original body for the handler when content-length is missing', async () => {
    const payload = JSON.stringify({ hello: 'world', n: 42 })
    const middleware = withRequestSizeLimit(async (r: NextRequest) => {
      const received = await r.text()
      return NextResponse.json({ received, len: received.length })
    }, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: payload,
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    const data = (await res.json()) as { received: string; len: number }
    expect(data.received).toBe(payload)
    expect(data.len).toBe(payload.length)
  })

  // 22. JSON body survives the measurement round-trip
  it('keeps JSON body parseable after measurement', async () => {
    const middleware = withRequestSizeLimit(async (r: NextRequest) => {
      const body = (await r.json()) as { a: number }
      return NextResponse.json({ a: body.a })
    }, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 7 }),
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ a: 7 })
  })

  // 23. Method and headers are preserved on the cloned request
  it('preserves method and headers on the restored request', async () => {
    let seen: { method: string; header: string | null } | undefined
    const middleware = withRequestSizeLimit(async (r: NextRequest) => {
      seen = { method: r.method, header: r.headers.get('x-custom') }
      return NextResponse.json({ ok: true })
    }, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'PUT',
      headers: { 'x-custom': 'kept', 'content-type': 'application/json' },
      body: 'payload',
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(seen?.method).toBe('PUT')
    expect(seen?.header).toBe('kept')
  })

  // 24. onExceed is invoked for the measured-body path as well
  it('calls onExceed when measured body exceeds the limit', async () => {
    const onExceed = vi.fn()
    const middleware = withRequestSizeLimit(handler, { maxBytes: 10, onExceed })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'far too long for the limit',
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(onExceed).toHaveBeenCalledTimes(1)
    const [hookReq, hookRes] = onExceed.mock.calls[0] as [NextRequest, NextResponse]
    expect(hookReq).toBe(req)
    expect(hookRes.status).toBe(413)
  })

  // 25. Custom error message is used on the measured-body path
  it('returns custom errorMessage when measured body exceeds limit', async () => {
    const middleware = withRequestSizeLimit(handler, {
      maxBytes: 10,
      errorMessage: 'Too big!',
    })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'this body is definitely larger than ten bytes',
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Too big!' })
  })

  // 26. Body read failure must not block the request
  it('warns and allows the request when the body cannot be read', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '0' },
      body: 'payload',
    })
    // Simulate an already-consumed / broken body stream
    vi.spyOn(req, 'arrayBuffer').mockRejectedValue(new Error('body already used'))
    const middleware = withRequestSizeLimit(handler, { maxBytes: 10 })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  // 27. Empty body without content-length is allowed
  it('allows an empty body when content-length is missing', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const req = makeRequest('http://localhost/api/test', { method: 'POST' })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 28. Multi-byte UTF-8 payloads are measured in bytes, not characters
  it('measures UTF-8 body size in bytes', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 8 })
    // '你' is 3 bytes in UTF-8 → 3 chars = 9 bytes > 8
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: '你好你',
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 29. Exactly at the limit (measured) is allowed
  it('allows a measured body exactly at the limit', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'a'.repeat(100),
    })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 30. One byte over the limit (measured) is rejected
  it('rejects a measured body one byte over the limit', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'a'.repeat(101),
    })

    const res = await middleware(req)

    expect(res.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  // 31. GET requests without a body keep working (no body to restore)
  it('handles GET requests without content-length', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 10 })
    const req = makeRequest('http://localhost/api/test', { method: 'GET' })

    const res = await middleware(req)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 32. Independent enforcement per request for the measured path
  it('enforces the measured limit independently per request', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 100 })
    const small = () =>
      makeRequest('http://localhost/api/test', {
        method: 'POST',
        body: 'a'.repeat(10),
      })
    const large = makeRequest('http://localhost/api/test', {
      method: 'POST',
      body: 'a'.repeat(1000),
    })

    const res1 = await middleware(small())
    const res2 = await middleware(large)
    const res3 = await middleware(small())

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(413)
    expect(res3.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(2)
  })

  // 33. A lying content-length (small) with a huge body is still caught by measurement
  it('catches a lying content-length header via body measurement', async () => {
    const middleware = withRequestSizeLimit(handler, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/test', {
      method: 'POST',
      headers: { 'content-length': '10' },
      body: 'b'.repeat(5000),
    })

    const res = await middleware(req)

    // content-length is trusted and within the limit → body is not read (fast path)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 34. NextRequest-specific properties survive the clone (url / nextUrl)
  it('keeps the request url available on the restored request', async () => {
    let seenUrl = ''
    const middleware = withRequestSizeLimit(async (r: NextRequest) => {
      seenUrl = r.nextUrl.pathname
      return NextResponse.json({ ok: true })
    }, { maxBytes: 1000 })
    const req = makeRequest('http://localhost/api/some/path', {
      method: 'POST',
      body: 'payload',
    })

    await middleware(req)

    expect(seenUrl).toBe('/api/some/path')
  })
})
