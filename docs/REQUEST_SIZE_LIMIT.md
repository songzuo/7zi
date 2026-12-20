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

---

## 勘误与补充（R292-C 更新，2026-12-19）

> 本节修正上方「Behavior」与「Notes」两节中关于 `Content-Length` 的**过时描述**。
> 上文的写法停留在 R289-B 修复**之前**；以下内容以当前源码
> （`src/lib/middleware/with-request-size-limit.ts`）为准。

### 当前实现的真实行为

| 场景 | 当前实现的行为 |
| --- | --- |
| `content-length` 存在且 `> maxBytes` | **短路返回 413**，body 完全不被读取，handler 不执行。 |
| `content-length` 存在且 `0 < len <= maxBytes` | 直接透传**原始 request 对象**，不缓冲、不复制 body。 |
| `content-length` **缺失或为 0** | 用 `req.arrayBuffer()` **实测**真实 body 大小（chunked 传输无法再绕过限制）。若实测 `> maxBytes` → **413**；否则 handler 收到一个**重建的 `NextRequest`**（保留原 body 字节、method、headers、signal）。 |
| 读取 body 过程中抛错 | 打印 `console.warn` 后**放行**（fail-open），保证接口不会因读体失败而 500。 |
| `GET` / `HEAD` 请求 | 重建请求时**不附带 body**（这两种方法本就不携带 body），但大小检查逻辑仍会执行。 |

### 与上文描述的差异

- 上文「No `Content-Length` header → Treated as 0 bytes → allowed」**已不成立**：
  现在会实测 body 大小，超限返回 413。
- 上文「it does **not** buffer or stream the request body」**已不成立**：
  在 `content-length` 缺失/为 0 时中间件会**读取并缓存** body（`arrayBuffer()`），
  再重建请求把原始字节交还 handler。
- 上文「If the client omits `Content-Length`, the request is treated as having zero size
  and passes through」**已不成立**（同上）。

### 组合与位置建议

- 放在**路由 handler 的最外层**（或至少在限流/幂等等业务层之外），让超大请求
  在最便宜的环节被拒，避免消耗业务配额与内存。
- 与其它包装器的完整顺序建议见 [`docs/MIDDLEWARE_WRAPPERS.md`](./MIDDLEWARE_WRAPPERS.md)。

### 导出面

```typescript
import { withRequestSizeLimit } from '@/lib/middleware/with-request-size-limit'
import type { RequestSizeLimitOptions } from '@/lib/middleware/with-request-size-limit'
```

> `withRequestSizeLimit` 与 `RequestSizeLimitOptions` **已由** `@/lib/middleware` barrel 导出
> （`src/lib/middleware/index.ts`），可直接从 barrel 导入；上面用模块路径导入同样有效。
> 注意：`src/lib/middleware/README.md` 中「not re-exported by the barrel」的说法与当前源码不符。
