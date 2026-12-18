# Request Size Limit Middleware

**File:** `src/lib/middleware/with-request-size-limit.ts`

A lightweight middleware wrapper for Next.js API routes that enforces a maximum HTTP request body size. When the `Content-Length` header exceeds the configured limit, the request is short-circuited with **HTTP 413 Payload Too Large** before reaching the handler.

---

## Features

| Feature | Description |
|---------|-------------|
| **Default limit** | 2 MiB (`2 * 1024 * 1024` bytes) |
| **Configurable** | Custom `maxBytes` in bytes |
| **Custom error message** | Optional `errorMessage` string returned in the JSON body |
| **onExceed hook** | Optional callback invoked when the limit is exceeded, receiving the request and the error response |
| **Non-blocking** | Requests within the limit are forwarded to the handler untouched |

---

## Installation

No additional dependencies — import directly from `@/lib/middleware/with-request-size-limit`.

```typescript
import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'
```

---

## API

```typescript
withRequestSizeLimit(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options?: RequestSizeLimitOptions
): (req: NextRequest) => Promise<NextResponse>
```

### `RequestSizeLimitOptions`

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `maxBytes` | `number` | `2 * 1024 * 1024` | Maximum allowed body size in bytes. |
| `errorMessage` | `string` | `'Request Entity Too Large'` | Message placed in the JSON error body (`{ error: ... }`). |
| `onExceed` | `(req: NextRequest, res: NextResponse) => void` | `undefined` | Hook called when the limit is exceeded. Receives the incoming request and the 413 response before it is returned. |

---

## Usage Examples

### Basic (default 2 MiB limit)

```typescript
// app/api/upload/route.ts
import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'

export const POST = withRequestSizeLimit(async (request) => {
  const formData = await request.formData()
  // … process upload
  return Response.json({ success: true })
})
```

### Custom limit (e.g. 500 KB)

```typescript
export const POST = withRequestSizeLimit(async (request) => {
  const body = await request.json()
  return Response.json({ ok: true, body })
}, { maxBytes: 500 * 1024 })
```

### Custom error message

```typescript
export const POST = withRequestSizeLimit(async (request) => {
  return Response.json({ ok: true })
}, { errorMessage: 'Upload exceeds allowed size' })
```

### With `onExceed` hook (e.g. logging or custom metrics)

```typescript
export const POST = withRequestSizeLimit(async (request) => {
  return Response.json({ ok: true })
}, {
  maxBytes: 1 * 1024 * 1024,
  errorMessage: 'File too large',
  onExceed: (req, res) => {
    console.warn(`Size limit exceeded for ${req.url}: ${res.status}`)
  },
})
```

---

## Behavior

| Scenario | Result |
|----------|--------|
| `Content-Length` ≤ `maxBytes` | Handler runs normally; response status 200 (or handler-defined). |
| `Content-Length` > `maxBytes` | Short-circuits with HTTP 413 and JSON `{ error: "<message>" }`. Handler is **not** invoked. |
| No `Content-Length` header | Treated as 0 bytes → allowed. |
| `Content-Length` exactly equals `maxBytes` | Allowed (only strictly greater than is rejected). |
| `onExceed` provided | Called before returning the 413 response; its return value is ignored. |

---

## Testing

Tests live at `src/lib/middleware/__tests__/with-request-size-limit.test.ts` (≥16 cases covering default/custom limits, boundary values, missing header, `onExceed` hook, custom error messages, and independent enforcement across sequential requests).

Run with:

```bash
pnpm test:run src/lib/middleware/__tests__/with-request-size-limit.test.ts
```

---

## Notes

- The middleware reads the `Content-Length` header only; it does **not** buffer or stream the request body.
- If the client omits `Content-Length`, the request is treated as having zero size and passes through.
- This wrapper follows the same pattern as other Next.js route wrappers in `src/lib/middleware/`.
