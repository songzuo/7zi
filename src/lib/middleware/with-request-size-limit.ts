/**
 * Request Body Size Limit Middleware
 *
 * Features:
 * - Enforces a maximum request body size (default 2 MiB)
 * - Returns HTTP 413 (Payload Too Large) when the limit is exceeded
 * - Configurable `maxBytes`, custom `errorMessage`, and an `onExceed` hook
 * - Works with Next.js API routes (NextRequest / NextResponse)
 *
 * Security note (R289-B):
 * The original implementation only trusted the `content-length` header, so a
 * request without that header (e.g. chunked transfer-encoding) completely
 * bypassed the limit. The middleware now falls back to *measuring* the actual
 * body when `content-length` is missing or zero, and restores the original
 * bytes for the downstream handler.
 */

import { NextRequest, NextResponse } from 'next/server'

/**
 * Options for the request size limit middleware.
 */
export interface RequestSizeLimitOptions {
  /** Maximum allowed body size in bytes. Default: 2 * 1024 * 1024 (2 MiB). */
  maxBytes?: number
  /** Custom error message returned when the limit is exceeded. */
  errorMessage?: string
  /** Hook called when the request exceeds the size limit. Receives the request and the error response. */
  onExceed?: (req: NextRequest, res: NextResponse) => void
}

/** Methods that must never carry a body. */
function methodAllowsBody(method: string): boolean {
  const m = method.toUpperCase()
  return m !== 'GET' && m !== 'HEAD'
}

/**
 * Rebuilds a NextRequest carrying the original body bytes so the downstream
 * handler can still read the payload after the middleware measured it.
 *
 * The original request, the method and all headers are preserved.
 */
function cloneWithBody(req: NextRequest, body: ArrayBuffer): NextRequest {
  const method = req.method.toUpperCase()
  const init: RequestInit = {
    method,
    headers: new Headers(req.headers),
    signal: req.signal,
  }

  if (methodAllowsBody(method) && body.byteLength > 0) {
    init.body = body
  }

  return new NextRequest(req.url, init as never)
}

/**
 * Creates a middleware wrapper that enforces a request body size limit.
 *
 * @param handler The API route handler that receives a NextRequest and returns a NextResponse.
 * @param options Configuration options (maxBytes, errorMessage, onExceed).
 * @returns A function that takes a NextRequest and returns a NextResponse.
 *
 * @example
 * ```typescript
 * import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit';
 *
 * export const POST = withRequestSizeLimit(async (request) => {
 *   // handler only runs if the body is within the size limit
 *   const body = await request.json()
 *   return NextResponse.json({ received: true, body })
 * })
 * ```
 */
export function withRequestSizeLimit(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options?: RequestSizeLimitOptions
): (req: NextRequest) => Promise<NextResponse> {
  const {
    maxBytes = 2 * 1024 * 1024, // 2 MiB
    errorMessage = 'Request Entity Too Large',
    onExceed,
  } = options || {}

  const exceed = (req: NextRequest): NextResponse => {
    const res = NextResponse.json({ error: errorMessage }, { status: 413 })

    if (onExceed) {
      onExceed(req, res)
    }

    return res
  }

  return async (req: NextRequest): Promise<NextResponse> => {
    const rawContentLength = req.headers.get('content-length')
    const parsed = rawContentLength === null ? 0 : parseInt(rawContentLength, 10)
    const contentLength = Number.isNaN(parsed) ? 0 : parsed

    // Fast path: a declared length above the limit is rejected without touching the body.
    if (contentLength > maxBytes) {
      return exceed(req)
    }

    // A declared length within the limit is trusted – keep the original behaviour
    // and never buffer the body.
    if (contentLength > 0) {
      return handler(req)
    }

    // No (or zero) content-length: the limit cannot be enforced from the header,
    // so measure the real payload size.
    let body: ArrayBuffer
    try {
      body = await req.arrayBuffer()
    } catch (error) {
      // Failing to read the body must not break the request – log and pass through.
      console.warn(
        '[withRequestSizeLimit] Failed to read request body for size check, allowing request:',
        error
      )
      return handler(req)
    }

    if (body.byteLength > maxBytes) {
      return exceed(req)
    }

    // Within limit – restore the original body for the handler.
    return handler(cloneWithBody(req, body))
  }
}
