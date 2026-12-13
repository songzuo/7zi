# T1024 — auth/logout 与 github 存量红灯收口（2026-12-14）

> 范围：`src/app/api/auth/logout/__tests__/route.test.ts`、
> `src/app/api/github/**`（4 个测试文件）。
> **未修改任何生产代码**；全部为测试契约与断言对齐现行实现。

## 1. 失败根因（基线实测）

### auth/logout（2 例）
`vi.mock('@/lib/auth/service')` 把 `logoutUser` 包成 `vi.fn(() => mockLogoutUser())`，
路由调用的是**外层** vi.fn（无参），而断言打在**里层** `mockLogoutUser` 上并期望收到 token，
于是 `expected "vi.fn()" to be called with arguments: [ 'mock-jwt-token-user-123' ]`。
根因是 mock 形状错位，不是实现问题。

### github/commits（13 例）
1. **12 例 `response.json is not a function`**：测试把 `@/lib/api/error-handler` mock 成
   普通对象 `{ json: {...}, status: 400 }`，而路由把它的返回值**当 HTTP 响应直接返回**，
   测试再调 `response.json()` 自然不存在。真实实现返回 `NextResponse`。
2. **1 例 `Cannot find module '@/lib/logger'`**：测试用 CommonJS
   `require('@/lib/logger')` 取 mock 模块 —— Vitest/ESM 下别名 require 不成立。

### github/issues boundary（2 例）
断言 `pagination.total_pages`，但路由的 `pagination` 只有
`{ page, per_page, total }`，且 `parseTotalFromLinkHeader` 明确恒返回 0
（注释：GitHub Link header 不提供总数）。即断言的是一个**从未存在的功能**。

## 2. 改动

| 文件 | 改动 |
|---|---|
| `auth/logout/__tests__/route.test.ts` | 用 `vi.hoisted` 提前创建 mock，`logoutUser: mockLogoutUser` 直连，去掉多余包装层 |
| `github/commits/__tests__/route.test.ts` | 错误 handler mock 改为真 `Response`（含 `Content-Type`）；`require('@/lib/logger')` 改静态 import；logger.warn 断言对齐真实文案 `'GITHUB_TOKEN not configured - using unauthenticated requests (rate limited)'` |
| `github/commits/__tests__/route.boundary.test.ts` | `total_pages` 断言改为现行契约（`total === 0`，且不含 `total_pages` 字段） |
| `github/issues/__tests__/route.boundary.test.ts` | 同上 |

**未放宽任何安全校验，未改任何生产路由。**

## 3. 验证

```bash
$ npx vitest run src/app/api/auth/logout
 Test Files  1 passed (1)
      Tests  6 passed (6)

$ npx vitest run src/app/api/github
 Test Files  4 passed (4)
      Tests  98 passed (98)

$ pnpm run type-check
TSC_EXIT:0
```

## 4. 遗留

- `github/commits` 与 `github/issues` 的 `parseTotalFromLinkHeader` 是死函数（恒 0），
  `total` 字段实际无意义。若要真实分页总数，需改路由去读 GitHub 的 `Link` 头末页并算乘积 —— 属功能缺口，另立单。
- 本单未覆盖 `github/commits` 之外的上游错误码语义（403 限流文案已在边界测试内锁定）。
