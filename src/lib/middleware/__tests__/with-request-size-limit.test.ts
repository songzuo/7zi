/**
 * Request Size Limit Middleware Tests
 * ≥ 16 test cases covering default / custom limits, error messages, onExceed hook, edge cases.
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
})
