/**
 * Request Timeout Middleware
 *
 * Features:
 * - Wraps a Node-side route handler with a hard timeout (default 30s)
 * - Returns HTTP 504 (Gateway Timeout) with body `{ error: 'Request Timeout' }`
 *   when the handler does not settle in time
 * - Marks the timeout response with the `X-Request-Timeout: true` header so
 *   gateway logs / monitoring can distinguish it from an application error
 * - Passes successful responses through **unchanged** (same instance, no extra headers)
 * - Never swallows handler errors — they keep bubbling up to the caller
 * - Always clears the timer in a `finally` branch so the Node process can exit
 *   and tests never hang
 * - Optional `onTimeout(req)` hook for logging / metrics
 *
 * This is a Node-side middleware (no `'use client'`), designed to be used as a
 * route handler wrapper, e.g. `export const POST = withTimeout(handler)`.
 */

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

/**
 * Options for the request timeout middleware.
 */
export interface TimeoutOptions {
  /**
   * Timeout in milliseconds. Default: `30000` (30s).
   *
   * Non-positive or non-finite values (`0`, negative, `NaN`, `Infinity`) are
   * treated as "not configured" and fall back to the default timeout.
   */
  timeoutMs?: number
  /**
   * Hook invoked when the request times out. Receives the original request.
   *
   * Errors thrown by this hook are swallowed so that the 504 response is
   * always produced.
   */
  onTimeout?: (req: NextRequest) => void
}

/** Default timeout: 30 seconds */
export const DEFAULT_TIMEOUT_MS = 30_000

/** Header added to timeout responses for troubleshooting */
export const TIMEOUT_HEADER = 'X-Request-Timeout'

/**
 * Error used internally to signal that the timeout elapsed.
 * It never escapes the middleware — it is translated into a 504 response.
 */
export class RequestTimeoutError extends Error {
  /** Timeout that elapsed, in milliseconds */
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`)
    this.name = 'RequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/**
 * Normalize the configured timeout.
 *
 * `0`, negative, `NaN` and `Infinity` all mean "use the default".
 */
export function resolveTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number') return DEFAULT_TIMEOUT_MS
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return DEFAULT_TIMEOUT_MS
  return timeoutMs
}

/**
 * Build the 504 response returned when a request times out.
 */
function buildTimeoutResponse(): NextResponse {
  const res = NextResponse.json({ error: 'Request Timeout' }, { status: 504 })
  res.headers.set(TIMEOUT_HEADER, 'true')
  return res
}

/**
 * Wrap a route handler with a request timeout.
 *
 * @param handler The route handler that receives a NextRequest and returns a NextResponse.
 * @param options Configuration options (`timeoutMs`, `onTimeout`).
 * @returns A function that takes a NextRequest and returns a NextResponse.
 *
 * @example
 * ```typescript
 * import { withTimeout } from '@/lib/middleware/with-timeout'
 *
 * export const POST = withTimeout(
 *   async (request) => {
 *     const data = await slowWork()
 *     return NextResponse.json({ data })
 *   },
 *   { timeoutMs: 5000, onTimeout: (req) => console.warn('slow request', req.url) }
 * )
 * ```
 */
export function withTimeout(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options: TimeoutOptions = {}
): (req: NextRequest) => Promise<NextResponse> {
  const timeoutMs = resolveTimeoutMs(options.timeoutMs)
  const { onTimeout } = options

  return async (req: NextRequest): Promise<NextResponse> => {
    let timer: ReturnType<typeof setTimeout> | undefined

    // The timeout promise rejects with a sentinel error; the race below
    // translates it into a 504 response.
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        if (onTimeout) {
          try {
            onTimeout(req)
          } catch {
            // A broken hook must not prevent the 504 response.
          }
        }
        reject(new RequestTimeoutError(timeoutMs))
      }, timeoutMs)
    })

    // Run the handler inside an async IIFE so synchronous throws are also
    // turned into a rejected promise (and therefore still bubble up).
    const handlerPromise = (async () => handler(req))()

    // If the timeout wins the race, the handler may still settle later.
    // Attach a no-op rejection handler so that late rejections are never
    // reported as unhandled promise rejections.
    handlerPromise.catch(() => {
      /* late failure is ignored on purpose */
    })

    try {
      return await Promise.race([handlerPromise, timeoutPromise])
    } catch (err) {
      if (err instanceof RequestTimeoutError) {
        return buildTimeoutResponse()
      }
      // Handler errors are **not** swallowed — they propagate to the caller.
      throw err
    } finally {
      // Always clear the timer: normal completion, handler error and timeout.
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
  }
}

export default withTimeout
