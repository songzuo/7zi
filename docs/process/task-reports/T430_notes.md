# T430 基线（实跑）
`npx vitest run src/lib/middleware` → Test Files 1 failed | 12 passed；Tests **13 failed | 179 passed (192)**

## security.test.ts (10 failed)
1. `should perform comprehensive security check` — expect(result.hasCommandInjection).toBe(false) 实际 true
   断言行 security.test.ts:262；输入 `'; DROP TABLE users; -- <script>alert(1)</script>` 含 `(`/`)` → 命中 COMMAND_INJECTION_PATTERNS 的 `[&|`$()]` 类正则
2. `should enforce rate limits` — TypeError Cannot read properties of undefined (reading 'set') @ rate-limit.ts:340 setRateLimitHeaders
   handler 返回普通对象 `{status:200}`，无 headers
3. `should set security headers on response` — TypeError result.headers.has is not a function
   测试把 headers 写成普通对象 `{set}`，却断言 `.has()`（Map 才有 has）
4. `should clear attempts on success` — expected 2 to be 5  (checkBruteForceProtection 内部自增计数)
5. `should provide status information` — expected 1 to be 6 (同上，自增)
6. `should apply all security measures` — expected 500 to be 200
7. `should handle input validation errors` — expected 429 to be 400
8. `should protect against XSS in request body` — expected 500 to be 200
9. `should protect against SQL injection in query params` — expected 500 to be 400
10. `should enforce rate limits on protected endpoints` — expected 500 to be 200

## user-rate-limit.test.ts (3 failed)
- `should extract userId from valid JWT token with userId`
- `should extract userId from sub claim`
- 通用标识那条
  原因：测试用 `vi.doMock('jose', ...)`（运行时 mock，对已静态 import 的 ESM 模块无效）→ 真实 jwtVerify 抛错 → 返回 null

## 待查
- withSecurity 第 3 参数被忽略（测试传了 bodySchema 却走 config.bodySchema）
- setSecurityHeadersOnResponse 返回 Promise 却声明为 NextResponse（未 await）
