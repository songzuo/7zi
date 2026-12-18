/**
 * Request Body Size Limit Middleware
 *
 * Features:
 * - Enforces a maximum request body size (default 2 MiB)
 * - Returns HTTP 413 (Payload Too Large) when the limit is exceeded
 * - Configurable `maxBytes`, custom `errorMessage`, and an `onExceed` hook
 * - Works with Next.js API routes (NextRequest / NextResponse)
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

  return async (req: NextRequest): Promise<NextResponse> => {
    const contentLength = parseInt(req.headers.get('content-length') ?? '0', 10)

    if (contentLength > maxBytes) {
      const res = NextResponse.json({ error: errorMessage }, { status: 413 })

      if (onExceed) {
        onExceed(req, res)
      }

      return res
    }

    // Within limit – proceed to the actual handler
    return handler(req)
  }
}
