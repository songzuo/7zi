# API Validation Module Documentation

## Overview

The **API Validation** module (`src/lib/api/validation.ts`) provides Zod‑based schemas and helper functions for validating request parameters, query strings, and request bodies across all API routes in the OpenClaw project.  
All validation is typed, centralized, and driven by the test suite in `src/lib/api/__tests__/validation.test.ts` and `validation.edge.test.ts`.

The module exports:

- **Schema constants** for common request patterns (pagination, GitHub queries, status/health checks, JSON‑RPC, CSRF, etc.)
- **Helper functions** `validateQuery`, `validateBody`, `formatValidationErrors`, and `withQueryValidation` that can be composed into API route handlers.
- **Response validation schemas** (`successResponseSchema`, `paginatedResponseSchema`) for consistent success payloads.

The schemas are deliberately strict: they coerce where appropriate (e.g. numeric strings), reject impossible calendar dates, and enforce the “real boolean” contract for query parameters (avoiding the JavaScript `Boolean('false')` trap).

---

## Schema Reference

### Core primitive schemas

| Schema | Purpose | Key rules |
|--------|---------|-----------|
| `emailSchema` | Email address validation | `min(1)`, `max(255)`, `.email()` |
| `passwordSchema` | Password strength | `min(8)`, `max(128)`, regex for uppercase, lowercase, digit |
| `booleanQuerySchema` | Query‑string booleans | Accepts `'true'/'false'/'1'/'0'` **and** real booleans; rejects arbitrary strings |
| `dateStringSchema` | ISO date / ISO‑8601 datetime | Validates real calendar dates (rejects `2024‑13‑45`) |
| `csrfTokenSchema` | CSRF token length | Must be exactly 64 hex characters (32 bytes) |

### Pagination

```ts
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(20),
})
```

- Defaults `page=1`, `per_page=20`.
- Coerces string numbers from query params.
- Rejects `page <= 0`, `per_page > 100` or `per_page = 0`.

### Owner / Repository

```ts
export const ownerRepoSchema = z.object({
  owner: z.string().min(1).max(100).default(resolveGitHubOwner),
  repo: z.string().min(1).max(100).default(resolveGitHubRepo),
})
```

- Falls back to `NEXT_PUBLIC_GITHUB_OWNER` / `NEXT_PUBLIC_GITHUB_REPO` env vars at **parse time**.
- Explicit values override env; empty strings are rejected.

### GitHub query schemas

```ts
export const githubCommitsQuerySchema = paginationSchema
  .merge(ownerRepoSchema)
  .extend({ sha?: z.string(), path?: z.string(), since?: dateStringSchema, until?: dateStringSchema })
```

```ts
export const githubIssuesQuerySchema = paginationSchema
  .merge(ownerRepoSchema)
  .extend({
    per_page: perPageField(30),
    state: z.enum(['open','closed','all']).default('all'),
    labels?: z.string(),
    sort: z.enum(['created','updated','comments']).default('created'),
    direction: z.enum(['asc','desc']).default('desc'),
    since?: dateStringSchema,
  })
```

- Both inherit pagination + owner/repo defaults.
- `since`/`until` use the robust `dateStringSchema`.

### Status & Health queries

```ts
export const statusQuerySchema = z.object({
  format: z.enum(['json','compact']).default('json'),
  include_metrics: booleanQuerySchema.default(true),
})
```

```ts
export const healthQuerySchema = z.object({
  detailed: booleanQuerySchema.default(false),
  checks?: z.string(), // comma‑separated list
})
```

- `include_metrics` follows the same “real boolean” rule as `booleanQuerySchema`.
- `detailed` similarly coerces `'true'`/`'false'` strings.

### Database action schema

```ts
export const databaseActionSchema = z.object({
  action: z.enum(['stats','health','optimize','backup']),
})
```

### JSON‑RPC schemas

```ts
export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string().min(1),
  params?: z.unknown(),
  id?: z.union([z.string(), z.number()]),
})
```

- `id: null` is **rejected** for requests (JSON‑RPC reserves `null` for notifications without id).
- `jsonRpcBatchRequestSchema` requires at least one element.

```ts
export const jsonRpcResponseSchema = z.object({
  jsonrpc: z.literal('2.0'),
  result?: z.unknown(),
  error?: z.object({ code: z.number(), message: z.string(), data?: z.unknown() }),
  id: z.union([z.string(), z.number(), z.null()]),
})
```

- Allows `id: null` in responses.

### Response validation helpers

```ts
export const successResponseSchema = <T>(dataSchema: z.ZodType<T>) =>
  z.object({ success: z.literal(true), data: dataSchema, timestamp: z.string().datetime() })
```

```ts
export const paginatedResponseSchema = <T>(itemSchema: z.ZodType<T>) =>
  successResponseSchema(
    z.object({ items: z.array(itemSchema), pagination: z.object({ page, per_page, total, total_pages }) })
  )
```

Both produce a `{ success: true, data: ..., timestamp: ... }` payload.

---

## Helper Functions

### `validateQuery(searchParams, schema)`

Parses a `URLSearchParams` object against a Zod schema, applying defaults and coercions.

```ts
const result = validateQuery(url.searchParams, paginationSchema)
// → { success: true, data: { page: 2, per_page: 30 } }
//   or { success: false, errors: ZodError }
```

- Repeated parameters are collected into arrays (e.g. `tags=react&tags=nextjs` → `['react','nextjs']`).

### `validateBody(body, schema)`

Standard Zod `safeParse` on the request body.

```ts
const result = validateBody(req.body, z.object({ email: z.string().email() }))
```

### `formatValidationErrors(error)`

Converts a `ZodError` into a flat record mapping dotted paths to messages.

```ts
const err = z.object({ a: z.object({ b: z.string().min(2) }) }).safeParse({ a: { b: '' } })
formatValidationErrors(err.error)
// → { 'a.b': 'String is shorter than the minimum length of 2' }
```

### `withQueryValidation(schema, handler)`

Higher‑order function that wraps a Next.js API handler, validates query params, and returns a 400 response on failure.

```ts
const wrapped = withQueryValidation(z.object({ id: z.string() }), async (validated, req) => {
  // validated.id is guaranteed to be a string
  return new NextResponse(JSON.stringify({ ok: true }), { status: 200 })
})
```

- If validation fails, calls `createValidationError` and returns a 400 response with a JSON payload `{ error: 'Invalid query parameters', fields: { ... } }`.

---

## Usage Patterns

### 1. Validate query parameters in a Next.js route handler

```ts
import { withQueryValidation, statusQuerySchema } from '@/lib/api/validation'

export const GET = withQueryValidation(statusQuerySchema, async (validated) => {
  const { format, include_metrics } = validated
  // …your logic here
})
```

### 2. Validate request body

```ts
import { validateBody } from '@/lib/api/validation'

export async function POST(req: Request) {
  const body = await req.json()
  const result = validateBody(body, z.object({ email: emailSchema, name: z.string() }))
  if (!result.success) {
    return new Response(JSON.stringify({ error: 'Invalid body', fields: formatValidationErrors(result.errors) }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  // proceed with result.data
}
```

### 3. Return consistent success / paginated responses

```ts
import { paginatedResponseSchema } from '@/lib/api/validation'
import { z } from 'zod'

const itemSchema = z.object({ id: z.string(), title: z.string() })

export function getItems(page: number, perPage: number) {
  const items = /* fetch from DB */ []
  const total = /* total count */

  return paginatedResponseSchema(itemSchema).safeParse({
    success: true,
    data: {
      items,
      pagination: { page: page ?? 1, per_page: perPage ?? 20, total, total_pages: Math.ceil(total / (perPage ?? 20)) },
    },
    timestamp: new Date().toISOString(),
  })
}
```

---

## Test Coverage Summary

The module is exercised by two test suites:

| File | Focus |
|------|-------|
| `src/lib/api/__tests__/validation.test.ts` | Core functionality: pagination defaults/coercion, owner/repo env resolution, GitHub query schemas, status/health booleans, JSON‑RPC, CSRF, success/paginated responses, `validateQuery`/`validateBody`/`formatValidationErrors`, `withQueryValidation`. |
| `src/lib/api/__tests__/validation.edge.test.ts` | Boundary / regression cases: pagination limits, owner/repo env overrides at parse time, GitHub schema filters, date validation, boolean‑query trap, database actions, email/password schemas, JSON‑RPC edge cases (null id, batch), CSRF token length, misc helpers. |

Key test themes reproduced in the documentation:

- Defaults when no params are supplied.
- Coercion of string numbers to integers.
- Rejection of out‑of‑range or malformed values.
- Real‑boolean semantics for query strings.
- Calendar‑date validation (rejecting impossible dates).
- Env‑driven owner/repo defaults resolved at module parse time.
- JSON‑RPC `id` restrictions (null forbidden in requests, allowed in responses).
- CSRF token must be exactly 64 hex chars.

Running the test suites (`yarn test:api` or `vitest run src/lib/api/__tests__/validation*`) should give 100 % pass on the current codebase.

---

## Installation / Import

```ts
import {
  paginationSchema,
  ownerRepoSchema,
  githubCommitsQuerySchema,
  githubIssuesQuerySchema,
  statusQuerySchema,
  healthQuerySchema,
  databaseActionSchema,
  jsonRpcRequestSchema,
  jsonRpcResponseSchema,
  csrfTokenSchema,
  successResponseSchema,
  paginatedResponseSchema,
  validateQuery,
  validateBody,
  formatValidationErrors,
  withQueryValidation,
  emailSchema,
  passwordSchema,
  booleanQuerySchema,
  dateStringSchema,
} from '@/lib/api/validation'
```

All exports are typed and tree‑shakable; only import the schemas you need.

---

## Changelog Highlights (as of v1.14.0)

- Added `booleanQuerySchema` to avoid the `Boolean('false')` trap.
- Enhanced `dateStringSchema` with real‑calendar validation.
- Introduced `withQueryValidation` helper for cleaner route handlers.
- Expanded `githubIssuesQuerySchema` and `githubCommitsQuerySchema` with `labels` filter and stricter `since`/`until` validation.
- Added `paginatedResponseSchema` for standardized paginated payloads.
- Updated test suites with comprehensive boundary cases (T354).
