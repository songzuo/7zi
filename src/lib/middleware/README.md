# Rate Limiting and Anti-Crawler System

Comprehensive API protection system for the 7zi-project, featuring rate limiting, crawler detection, and user-based quota management.

## Features

### 1. IP-Based Rate Limiting

- **Sliding window algorithm** for accurate rate limiting
- **LRU cache** for efficient memory management
- **Configurable limits** per endpoint
- **Automatic cleanup** of expired entries
- **Rate limit headers** (X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After)

### 2. User-Based Rate Limiting (JWT/API Key)

- **JWT token authentication** for user identification
- **API key support** (`sk_agent_*` format)
- **Role-based limits** (admin, moderator, user, guest, agent, worker, executor)
- **Per-user quota tracking**
- **Usage statistics** per user

### 3. Anti-Crawler System

- **User-Agent detection** (known bots, suspicious bots, normal browsers)
- **Request frequency analysis** (burst detection, high-frequency detection)
- **IP reputation checking** (blacklist/whitelist support)
- **Configurable modes** (block, monitor, passive)
- **Known bot patterns** (Googlebot, Bingbot, etc.)
- **Suspicious bot patterns** (Scrapy, curl, wget, etc.)

### 4. Idempotency Keys (`withIdempotencyKey`)

- **Replays the first response** for a repeated `Idempotency-Key` instead of re-running the handler
- **Key scope = HTTP method + path + key** (same key on another route is a different entry)
- **TTL expiration** (default 24 h) and **LRU eviction** (default 1000 entries)
- **Replay marker header** `Idempotent-Replay: true`
- **Pluggable key extraction** (`keyGenerator`), **error hook** (`onError`), **external cache** (`cache`)

### 5. Request Body Size Limit (`withRequestSizeLimit`)

- **Default limit 2 MiB** (2 × 1024 × 1024 bytes), configurable via `maxBytes`
- **HTTP 413 (Payload Too Large)** when the limit is exceeded
- **Measures the real body** when `content-length` is missing or zero (chunked uploads can no longer bypass the limit)
- **`onExceed` hook** for logging / metrics
- **Body is restored** for the downstream handler after it has been measured

### 6. Request Timeout (`withTimeout`)

- **Hard timeout** for Node-side route handlers (default **30 s**)
- **HTTP 504 (Gateway Timeout)** with body `{ error: 'Request Timeout' }` when the handler does not settle in time
- **Timeout marker header** `X-Request-Timeout: true`
- **Successful responses pass through unchanged** (same instance, no extra headers)
- **Handler errors are never swallowed** — they keep bubbling up to the caller
- **Timer is always cleared** in a `finally` branch, so the process can exit and tests never hang
- Optional **`onTimeout(req)`** hook for logging / metrics

## Installation

The middleware is already integrated into the project. Import from:

```typescript
import {
  withRateLimit,
  withCrawlerDetection,
  getUserIdentifier,
  checkUserRateLimit,
  withIdempotencyKey,
  withTimeout,
} from '@/lib/middleware'
```

> `withRequestSizeLimit` is **not** re-exported by the `@/lib/middleware` barrel — import it from its own module:
>
> ```typescript
> import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'
> ```

## Quick Start

### IP-Based Rate Limiting

```typescript
import { withRateLimit } from '@/lib/middleware'

export async function GET(request: NextRequest) {
  const handler = withRateLimit(
    async req => {
      return NextResponse.json({ success: true })
    },
    {
      windowMs: 60 * 1000, // 1 minute
      maxRequests: 30, // 30 requests per minute
    }
  )

  return handler(request)
}
```

### User-Based Rate Limiting

```typescript
import { getUserIdentifier, checkUserRateLimit } from '@/lib/middleware'

export async function GET(request: NextRequest) {
  const { userId } = await getUserIdentifier(request)

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const limitCheck = checkUserRateLimit(userId, 'user', {
    windowMs: 60 * 1000,
    maxRequests: 100,
  })

  if (!limitCheck.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'X-RateLimit-Remaining': limitCheck.remaining.toString(),
          'X-RateLimit-Reset': new Date(limitCheck.resetTime).toISOString(),
        },
      }
    )
  }

  return NextResponse.json({ success: true })
}
```

### Anti-Crawler Detection

```typescript
import { withCrawlerDetection } from '@/lib/middleware'

export async function GET(request: NextRequest) {
  const handler = withCrawlerDetection(
    async req => {
      return NextResponse.json({ success: true })
    },
    {
      mode: 'block', // Block suspicious requests
      checkUserAgent: true, // Validate user agents
      checkFrequency: true, // Analyze request patterns
      checkIpReputation: true, // Check IP blacklist/whitelist
    }
  )

  return handler(request)
}
```

### Idempotency Key

```typescript
import { withIdempotencyKey } from '@/lib/middleware'

export const POST = withIdempotencyKey()(async request => {
  const body = await request.json()
  return NextResponse.json({ created: true, body }, { status: 201 })
})
```

### Request Body Size Limit

```typescript
import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'

export const POST = withRequestSizeLimit(async request => {
  const body = await request.json()
  return NextResponse.json({ received: true, body })
})
```

### Request Timeout

```typescript
import { withTimeout } from '@/lib/middleware'

export const POST = withTimeout(async request => {
  const data = await slowWork()
  return NextResponse.json({ data })
})
```

## Configuration

### Rate Limit Config

```typescript
interface RateLimitConfig {
  windowMs: number // Time window in milliseconds
  maxRequests: number // Max requests per window
  skipSuccessfulRequests?: boolean // Don't count successful requests
  skipFailedRequests?: boolean // Don't count failed requests
}
```

### User Rate Limit Config

```typescript
interface UserRateLimitConfig {
  windowMs: number
  maxRequests: number
  role?: string // Optional: admin, moderator, user, guest, agent, worker, executor
}
```

### Crawler Detection Config

```typescript
interface CrawlerDetectionConfig {
  // User-Agent validation
  checkUserAgent?: boolean
  blockUnknownBots?: boolean
  allowedBots?: string[]
  blockedBots?: string[]

  // Request frequency analysis
  checkFrequency?: boolean
  maxRequestsPerMinute?: number
  maxRequestsPerSecond?: number
  suspiciousThreshold?: number

  // IP reputation
  checkIpReputation?: boolean
  blacklist?: string[]
  whitelist?: string[]

  // Action mode
  mode: 'block' | 'monitor' | 'passive'
}
```

## Request Middleware

### Idempotency Key (`withIdempotencyKey`)

#### Purpose

Guards non-idempotent endpoints (payments, order creation, webhook consumers) against duplicate
submissions caused by client retries, network hiccups or double-clicks. The **first** request with a
given `Idempotency-Key` executes the handler and its response is cached; every later request with the
**same key + same HTTP method + same path** replays that cached response instead of executing the
handler again.

#### Import

```typescript
import { withIdempotencyKey, type IdempotencyKeyOptions } from '@/lib/middleware'
```

The factory is also exported as a default export from its own module:

```typescript
import withIdempotencyKey from '@/lib/middleware/with-idempotency-key'
```

#### Minimal runnable example

```typescript
import { NextResponse } from 'next/server'
import { withIdempotencyKey } from '@/lib/middleware'

export const POST = withIdempotencyKey()(async request => {
  const body = await request.json()
  return NextResponse.json({ created: true, body }, { status: 201 })
})
```

Client side — send the same key on every retry:

```bash
curl -X POST https://example.com/api/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-2026-12-19-0001' \
  -d '{"itemId":"sku-1","qty":2}'
```

The second call with the same key returns the **first** response verbatim, plus the
`Idempotent-Replay: true` header.

#### Key parameters

`withIdempotencyKey(options?: IdempotencyKeyOptions)` returns
`withIdempotencyKeyHandler<T>(handler)` which returns
`(req: NextRequest) => Promise<NextResponse<T>>`.

| Option        | Type                                                   | Default           | Description                                                                                       |
| ------------- | ------------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------- |
| `ttlMs`       | `number`                                               | `86400000` (24 h) | Lifetime of a cache entry in milliseconds.                                                         |
| `maxEntries`  | `number`                                               | `1000`            | Maximum number of cached entries; the least recently used one is evicted when the limit is hit.    |
| `headerName`  | `string`                                               | `'Idempotency-Key'` | Request header the key is read from (read case-insensitively).                                    |
| `keyGenerator`| `(req: NextRequest) => string \| null`                 | read from header  | Custom key extraction. Returning `null` / `undefined`, or a string that is empty after trimming, means "this request does not take part in idempotency" and is passed straight through. |
| `onError`     | `(err: unknown, req: NextRequest) => void`             | —                 | Hook invoked when the handler throws. The error is **not** cached and still propagates to the caller. |
| `cache`       | `Map<string, IdempotencyKeyEntry>`                    | module-level shared map | Injectable cache, mostly used to isolate tests.                                                |

Exported types: `IdempotencyKeyOptions` (re-exported by the `@/lib/middleware` barrel) and
`IdempotencyKeyEntry` (exported by `with-idempotency-key.ts` only — **not** re-exported by the
barrel; fields: `key`, `method`, `path`, `status`, `body`, `headers`, `createdAt`, `expiresAt`).

#### Status codes and error semantics

| Situation                                                    | Result                                                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| No `Idempotency-Key` header (or `keyGenerator` returns `null`) | The request is passed through untouched — the handler always runs, nothing is cached.          |
| First request with a key                                       | The handler runs; the response (status `< 500`) is cached and returned as-is (no replay header). |
| Repeat request with the same key + method + path               | The cached response is replayed with the **original status code and body**, plus `Idempotent-Replay: true`. The handler is **not** executed again. |
| Same key but a different method or path                        | Treated as a different entry — the handler runs again.                                         |
| Cached entry past `ttlMs`                                      | Treated as a miss; the stale entry is dropped and the handler runs again.                      |
| Cache full (`maxEntries` reached)                              | The least recently used entry is evicted (LRU).                                                |
| Handler throws                                                 | **Nothing is cached**, `onError(err, req)` is called, and the error propagates unchanged.       |
| Handler returns a `5xx`                                         | **Not cached** (only `status < 500` is cached), so a retry re-executes the handler.            |
| Replayed response headers                                      | `content-encoding`, `content-length`, `transfer-encoding`, `connection` are **not** copied to the replayed response. |

> Key scope is `METHOD + path + key` — the same key used on two different routes never collides.

### Request Body Size Limit (`withRequestSizeLimit`)

#### Purpose

Rejects oversized request bodies **before** they are parsed by the route handler, so a malicious or
accidental multi-hundred-megabyte upload cannot exhaust memory or CPU. The limit is enforced on the
declared `content-length` **and**, when that header is missing or zero, on the **actually measured**
body size (R289-B fix — chunked transfers previously bypassed the limit entirely).

#### Import

```typescript
import { withRequestSizeLimit, type RequestSizeLimitOptions } from '@/lib/middleware/with-request-size-limit'
```

> Not re-exported by the `@/lib/middleware` barrel — import from the module path above.

#### Minimal runnable example

```typescript
import { NextResponse } from 'next/server'
import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'

export const POST = withRequestSizeLimit(async request => {
  const body = await request.json()
  return NextResponse.json({ received: true, body })
})
```

Custom limit plus an `onExceed` hook:

```typescript
export const POST = withRequestSizeLimit(
  async request => NextResponse.json({ ok: true }),
  {
    maxBytes: 512 * 1024, // 512 KiB
    errorMessage: '上传文件过大（上限 512 KiB）',
    onExceed: (req, res) => {
      console.warn('[size-limit] rejected', req.method, req.url, res.status)
    },
  }
)
```

#### Key parameters

`withRequestSizeLimit(handler, options?)` returns `(req: NextRequest) => Promise<NextResponse>`.

| Option         | Type                                              | Default                        | Description                                                        |
| -------------- | ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| `maxBytes`     | `number`                                          | `2 * 1024 * 1024` (**2 MiB**)  | Maximum allowed body size in bytes.                               |
| `errorMessage` | `string`                                          | `'Request Entity Too Large'`   | Message returned in the JSON body of the 413 response.            |
| `onExceed`     | `(req: NextRequest, res: NextResponse) => void`   | —                              | Hook called with the request and the 413 response when the limit is exceeded. |

Exported type: `RequestSizeLimitOptions`.

#### Status codes and error semantics

| Situation                                            | Result                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `content-length` present and `> maxBytes`             | **413 Payload Too Large** — the body is never read.                                                           |
| `content-length` present and `0 < len <= maxBytes`     | The handler runs with the **original request object** (no buffering).                                         |
| `content-length` missing or `0`                       | The body is measured with `req.arrayBuffer()`; if the real size `> maxBytes` → **413**; otherwise the handler receives a **rebuilt `NextRequest`** carrying the original bytes, method, headers and signal. |
| Reading the body fails                                | The error is logged as a warning and the request is **passed through** (fail-open, so a read error cannot break the endpoint). |
| `GET` / `HEAD` requests                               | The measured body is **not** attached to the rebuilt request (`GET`/`HEAD` never carry a body); the size check itself still applies. |

The 413 response body is:

```json
{ "error": "Request Entity Too Large" }
```

(`error` carries `errorMessage` when a custom message is configured.)

### Request Timeout (`withTimeout`)

#### Purpose

Puts a hard wall-clock limit on a Node-side route handler. When the handler does not settle in time
the middleware answers the client with **504 Gateway Timeout** instead of leaving the request hanging
until the platform kills it. The underlying handler is **not** cancelled — it may still finish later —
so this protects the *client* and the *connection*, not the handler's own side effects.

#### Import

```typescript
import {
  withTimeout,
  resolveTimeoutMs,
  RequestTimeoutError,
  DEFAULT_TIMEOUT_MS,
  TIMEOUT_HEADER,
  type TimeoutOptions,
} from '@/lib/middleware'
```

The same file also exports a default export:

```typescript
import withTimeout from '@/lib/middleware/with-timeout'
```

#### Minimal runnable example

```typescript
import { NextResponse } from 'next/server'
import { withTimeout } from '@/lib/middleware'

export const POST = withTimeout(
  async request => {
    const data = await slowWork()
    return NextResponse.json({ data })
  },
  {
    timeoutMs: 5000,
    onTimeout: req => console.warn('[timeout] slow request', req.url),
  }
)
```

#### Key parameters

`withTimeout(handler, options?)` returns `(req: NextRequest) => Promise<NextResponse>`.

| Option      | Type                            | Default   | Description                                                                                                          |
| ----------- | ------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `timeoutMs` | `number`                        | `30000` (30 s) | Timeout in milliseconds. Non-positive or non-finite values (`0`, negative, `NaN`, `Infinity`) are treated as "not configured" and fall back to the default. |
| `onTimeout` | `(req: NextRequest) => void`    | —         | Hook invoked when the request times out. Errors thrown by the hook are swallowed so the 504 response is always produced. |

Additional exported symbols:

| Symbol                | Kind              | Value / meaning                                                                                 |
| --------------------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `DEFAULT_TIMEOUT_MS`  | `const`           | `30_000` — the default timeout in milliseconds.                                                  |
| `TIMEOUT_HEADER`      | `const`           | `'X-Request-Timeout'` — the header name added to timeout responses.                             |
| `resolveTimeoutMs`   | `function`        | `(timeoutMs?: number) => number` — normalizes a configured value; invalid input → `DEFAULT_TIMEOUT_MS`. |
| `RequestTimeoutError` | `class`           | Internal sentinel error (`name = 'RequestTimeoutError'`, field `timeoutMs`). It **never escapes** the middleware — it is translated into the 504 response. |
| `TimeoutOptions`      | `interface`       | `{ timeoutMs?: number; onTimeout?: (req: NextRequest) => void }`.                                |

#### Status codes and error semantics

| Situation                                        | Result                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Handler resolves before the timeout              | The response is returned **unchanged** — same instance, **no** `X-Request-Timeout` header is added.         |
| Handler does not settle in time                 | **504 Gateway Timeout** with body `{ "error": "Request Timeout" }` and header `X-Request-Timeout: true`.  |
| `onTimeout` hook                                 | Called with the original request **before** the 504 is produced. Errors thrown inside the hook are swallowed. |
| Handler throws (before or after the timeout)    | The error **propagates unchanged** to the caller — the middleware never converts it into a 504.           |
| Handler throws *after* the timeout already fired | The late rejection is ignored on purpose (no unhandled promise rejection).                                |
| `timeoutMs` invalid (`0`, `< 0`, `NaN`, `Infinity`) | Treated as "not configured" → the default `30000` ms applies.                                           |

The 504 response body is:

```json
{ "error": "Request Timeout" }
```

## Role-Based Limits

Default rate limits by role:

| Role      | Requests/Minute | Window |
| --------- | --------------- | ------ |
| admin     | 1,000           | 1 min  |
| moderator | 500             | 1 min  |
| user      | 60              | 1 min  |
| guest     | 30              | 1 min  |
| agent     | 200             | 1 min  |
| worker    | 100             | 1 min  |
| executor  | 80              | 1 min  |

## Pre-Configured Endpoint Limits

| Endpoint              | Requests/Minute |
| --------------------- | --------------- |
| `/api/health`         | 100             |
| `/api/auth/login`     | 10              |
| `/api/auth/register`  | 5               |
| `/api/github/commits` | 30              |
| `/api/csrf-token`     | 100             |
| `/api/a2a/jsonrpc`    | 50              |

## Advanced Usage

### Combining Multiple Protections

```typescript
import { withCrawlerDetection, withRateLimit } from '@/lib/middleware'

export async function GET(request: NextRequest) {
  // Layer 1: Crawler detection
  const protectedHandler = withCrawlerDetection(
    // Layer 2: IP-based rate limiting
    withRateLimit(
      // Layer 3: User authentication
      async req => {
        const { userId } = await getUserIdentifier(req)

        if (!userId) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        // Layer 4: User-based rate limiting
        const limitCheck = checkUserRateLimit(userId, 'user')

        if (!limitCheck.allowed) {
          return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
        }

        return NextResponse.json({ success: true, userId })
      },
      {
        windowMs: 60 * 1000,
        maxRequests: 20,
      }
    ),
    {
      mode: 'block',
      checkUserAgent: true,
      checkFrequency: true,
    }
  )

  return protectedHandler(request)
}
```

### Batch Operations with Quota

```typescript
export async function POST(request: NextRequest) {
  const { userId } = await getUserIdentifier(request)
  const { operations } = await request.json()

  const operationsCount = operations.length

  // Check if user has quota
  const limitCheck = checkUserRateLimit(userId, 'user', {
    windowMs: 60 * 1000,
    maxRequests: 1000,
  })

  const remainingQuota = Math.max(0, limitCheck.remaining - operationsCount)

  if (remainingQuota < 0) {
    return NextResponse.json(
      {
        error: `Insufficient quota. Requested: ${operationsCount}, Available: ${limitCheck.remaining}`,
      },
      { status: 429 }
    )
  }

  // Process batch operations
  const results = operations.map(op => ({ ...op, processed: true }))

  return NextResponse.json({
    processed: operationsCount,
    remainingQuota,
    results,
  })
}
```

## API Routes Examples

See `src/lib/middleware/__tests__/api-examples.test.ts` for complete examples:

- Public endpoint with IP-based rate limiting
- Protected endpoint with JWT authentication
- Admin endpoint with multi-layer protection
- Sensitive data endpoint with strict limits
- Batch operations with quota management
- Rate limit status endpoint
- Emergency rate limit override

## Testing

Run the test suite:

```bash
# Run all middleware tests
npm test -- src/lib/middleware/__tests__/

# Run specific test file
npm test -- src/lib/middleware/__tests__/rate-limit.test.ts
npm test -- src/lib/middleware/__tests__/crawler-detection.test.ts
npm test -- src/lib/middleware/__tests__/user-rate-limit.test.ts
```

### Test Coverage

- **Rate limiting**: 20 tests covering sliding window, limits, headers, cleanup
- **Crawler detection**: 25 tests covering user agents, frequency, IP reputation
- **User rate limiting**: Comprehensive tests for JWT/API key authentication

## Utility Functions

### Rate Limiting

```typescript
import {
  getRateLimitStats,
  clearRateLimit,
  clearAllRateLimits,
  startPeriodicCleanup,
  stopPeriodicCleanup,
} from '@/lib/middleware'

// Get statistics
const stats = getRateLimitStats()
console.log(stats.totalEntries, stats.trackedPaths)

// Clear specific limit
clearRateLimit('/api/test:192.168.1.1')

// Clear all limits
clearAllRateLimits()

// Manual cleanup control
startPeriodicCleanup(5 * 60 * 1000) // Every 5 minutes
stopPeriodicCleanup()
```

### User Rate Limiting

```typescript
import {
  getUserRateLimitStatus,
  getUserRateLimitStats,
  clearUserRateLimit,
  clearAllUserRateLimits,
} from '@/lib/middleware'

// Get user status
const status = getUserRateLimitStatus('user123')
console.log(status.count, status.remaining, status.resetTime)

// Get statistics
const stats = getUserRateLimitStats()
console.log(stats.totalUsers, stats.roleBreakdown)

// Clear user limit
clearUserRateLimit('user123')
```

### Crawler Detection

```typescript
import {
  getFrequencyStats,
  getCrawlerDetectionStats,
  blacklistIP,
  whitelistIP,
} from '@/lib/middleware'

// Get frequency stats for IP
const stats = getFrequencyStats('192.168.1.1')

// Get detection statistics
const crawlerStats = getCrawlerDetectionStats()
console.log(crawlerStats.suspiciousIPs, crawlerStats.highFrequencyIPs)

// Manage IP lists
blacklistIP('10.0.0.99')
whitelistIP('10.0.0.88')
```

## Response Headers

### Rate Limit Headers

All rate-limited responses include:

- `X-RateLimit-Limit`: Maximum requests per window
- `X-RateLimit-Remaining`: Remaining requests in current window
- `X-RateLimit-Reset`: ISO timestamp when window resets
- `Retry-After`: Seconds to wait before retrying (when rate limited)

### Crawler Detection Headers

When crawler is detected (monitor/block mode):

- `X-Crawler-Detected`: `true` if crawler detected
- `X-Crawler-Type`: `known` | `suspicious` | `unknown`
- `X-Crawler-Reason`: Reason for detection

### Idempotency Key Headers

- `Idempotent-Replay`: `true` — set only on a **replayed** (cached) response; absent on the first response

### Request Timeout Headers

- `X-Request-Timeout`: `true` — set only on the **504** timeout response; absent on normal responses

## Error Responses

### Rate Limit Exceeded (429)

```json
{
  "success": false,
  "error": {
    "type": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests. Please try again later.",
    "details": {
      "limit": 60,
      "windowMs": 60000,
      "resetAt": "2024-03-21T10:30:00.000Z"
    }
  }
}
```

### Access Denied (403)

```json
{
  "success": false,
  "error": {
    "type": "ACCESS_DENIED",
    "message": "Bot access denied",
    "details": {
      "reason": "Suspicious bot detected"
    }
  }
}
```

### Payload Too Large (413)

```json
{
  "error": "Request Entity Too Large"
}
```

Produced by `withRequestSizeLimit` when the body exceeds `maxBytes` (default 2 MiB).
The message is `errorMessage` when configured.

### Request Timeout (504)

```json
{
  "error": "Request Timeout"
}
```

Produced by `withTimeout` when the handler does not settle within `timeoutMs` (default 30 s).
The response additionally carries `X-Request-Timeout: true`.

## Performance Considerations

1. **Memory Usage**: LRU cache limits memory usage (default: 10,000 entries)
2. **Automatic Cleanup**: Expired entries are cleaned up periodically
3. **In-Memory Storage**: For production, consider Redis for distributed rate limiting
4. **Efficient Algorithms**: Sliding window algorithm provides accurate limits without high memory overhead

## Security Best Practices

1. **Layered Protection**: Use IP-based, user-based, and crawler detection together
2. **Different Limits**: Set appropriate limits for different user roles
3. **Monitor Mode**: Use monitor mode in development to fine-tune detection
4. **Known Bots**: Allow legitimate crawlers (Google, Bing, etc.) for SEO
5. **Sensitive Endpoints**: Apply stricter limits to sensitive operations
6. **Regular Audits**: Review detection statistics and adjust thresholds

## Troubleshooting

### Users Being Blocked Legitimately

1. Check the response headers for `X-Crawler-Reason`
2. Adjust `maxRequestsPerMinute` or `maxRequestsPerSecond` thresholds
3. Consider adding the user's IP to the whitelist
4. Monitor mode to understand the pattern without blocking

### Rate Limit Too Strict

1. Increase `maxRequests` for the endpoint
2. Use role-based limits for authenticated users
3. Implement exponential backoff in clients
4. Set appropriate `windowMs` for your use case

### Memory Usage High

1. Reduce the LRU cache size
2. Decrease cleanup interval
3. Use Redis for distributed storage
4. Monitor `getRateLimitStats()` and `getUserRateLimitStats()`

## Migration from Previous Version

If you're upgrading from a previous rate limiting system:

1. Replace `withRateLimit` with the new implementation
2. Add `withCrawlerDetection` for anti-bot protection
3. Implement user-based rate limiting with JWT/API keys
4. Update error handling for new response format
5. Add rate limit headers to your frontend for better UX

## License

MIT License - Part of the 7zi-project

## Support

For issues or questions, please refer to the project documentation or create an issue in the repository.
