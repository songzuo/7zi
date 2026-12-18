# 2026-12-18-R286-C — Request Size Limit Middleware

**Task:** 新增请求体大小限制中间件（默认 `maxBytes=2MB`，超限返回 413，支持自定义 `errorMessage` 与 `onExceed` 钩子）

## Files added

- `src/lib/middleware/with-request-size-limit.ts` — 中间件实现
- `src/lib/middleware/__tests__/with-request-size-limit.test.ts` — 测试用例（16 个）
- `docs/REQUEST_SIZE_LIMIT.md` — 使用文档

## Implementation summary

- Default `maxBytes = 2 * 1024 * 1024` (2 MiB).
- If `Content-Length` > `maxBytes`, short-circuits with HTTP 413 and JSON body `{ error: "<message>" }`; the wrapped handler is **not** invoked.
- Options:
  - `maxBytes?: number` — custom limit.
  - `errorMessage?: string` — custom message (default `'Request Entity Too Large'`).
  - `onExceed?: (req: NextRequest, res: NextResponse) => void` — hook called on exceed, receives request and the 413 response.
- Missing `Content-Length` is treated as 0 and allowed.

## Test run

Command:

```bash
pnpm test:run src/lib/middleware/__tests__/with-request-size-limit.test.ts
```

Result:

```
Test Files  1 passed (1)
     Tests  16 passed (16)
```

All 16 tests passed.

## Coverage

The test suite covers:

1. Request within default limit passes.
2. Request above default limit returns 413 with default message.
3. Custom `maxBytes` rejection.
4. Custom `maxBytes` allow.
5. Custom `errorMessage` in response.
6. `onExceed` called on exceed.
7. `onExceed` receives request and response.
8. Missing `Content-Length` allowed.
9. `Content-Length` exactly at limit allowed.
10. One byte over limit rejected.
11. `Content-Length: 0` allowed.
12. Very large request (10 MiB) rejected.
13. Handler not called when exceeded.
14. Independent enforcement across sequential requests.
15. `onExceed` not called when within limit.
16. All options combined.

## Docs

See `docs/REQUEST_SIZE_LIMIT.md`.
