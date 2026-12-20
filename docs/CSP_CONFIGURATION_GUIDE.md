# CSP Configuration Guide for 7zi-project

## Current Status

The project already has CSP headers configured in `next.config.ts`, but it uses `'unsafe-inline'` for scripts, which is a security vulnerability.

## Security Improvements

### 1. Remove 'unsafe-inline' from script-src

- Use nonce for legitimate inline scripts (JSON-LD, SEO scripts)
- Only allow trusted external domains

### 2. Keep 'unsafe-inline' for style-src

- CSS-in-JS libraries (Tailwind, styled-components) require this
- Less risk than script injection

### 3. Add nonce support

- Next.js 16 automatically generates nonces for scripts
- Use `nonce` prop in next/script components

### 4. Report-Only Mode

- Test CSP in report-only mode first
- Monitor for violations
- Fix issues before enforcing

## Implementation

### Phase 1: Report-Only Mode

Add `Content-Security-Policy-Report-Only` header to test without blocking.

### Phase 2: Enforce with Nonce

Update scripts to use nonce and remove 'unsafe-inline'.

### Phase 3: Monitor

Regularly check CSP reports for violations.

## Trusted Domains

Required for 7zi-project:

- `self` - Same origin
- `https://va.vercel-scripts.com` - Vercel Analytics
- `https://cdn.jsdelivr.net` - CDN for libraries
- `https://fonts.googleapis.com` - Google Fonts
- `https://fonts.gstatic.com` - Google Fonts assets
- `https://api.github.com` - GitHub API
- `https://o1.ingest.sentry.io` - Sentry error tracking
- `https://vitals.vercel-insights.com` - Vercel Vitals
- GitHub user avatars: `github.com`, `avatars.githubusercontent.com`

## Inline Scripts Requiring Nonce

1. **JSON-LD Structured Data** (SEO.tsx)
   - Uses dangerouslySetInnerHTML
   - Should use nonce for script-src

2. **Blog Post Content** (blog/[slug]/page.tsx)
   - Renders HTML content
   - May contain scripts from user content

3. **Next.js Runtime Scripts**
   - Automatically handled by Next.js with nonce

## CSP Level 3 Features

- `script-src` supports hash and nonce
- `frame-src` for iframe policies
- `form-action` to prevent form hijacking
- `base-uri` to prevent base tag injection
- `report-uri` / `report-to` for violation reporting

## References

- [MDN CSP Documentation](https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP)
- [Next.js Security Headers](https://nextjs.org/docs/app/building-your-application/configuring/security-headers)
- [CSP Evaluator](https://csp-evaluator.withgoogle.com/)

---

## 补充：路由级 CSP 包装器 `withCSP`（R292-C 更新，2026-12-19）

> 上文讲的是 `next.config.ts` 侧的**全站级** CSP 配置。本文补充**路由级**的 CSP 方案：
> `src/lib/middleware/with-csp.ts` 导出的 `withCSP`，用于按路由精确控制 CSP 策略。

### 什么时候用哪个

| 场景 | 选择 |
| --- | --- |
| 全站统一一套 CSP（含页面、静态资源） | `next.config.ts` 的 `headers()` —— 见上文 |
| 只有个别 API 路由需要严格 CSP | `withCSP(handler, { preset: 'api' })` |
| 页面路由需要 nonce 放行 Next.js 运行时脚本 | `withCSP(handler, { preset: 'page', nonce: true })` |
| 需要同时设置 HSTS / X-Frame-Options 等其它头 | `src/lib/middleware/security-headers.ts` 的 `withSecurityHeaders`（`withCSP` **只管 CSP**） |

### 最小示例

```typescript
// src/app/api/reports/route.ts
import { NextResponse } from 'next/server'
import { withCSP } from '@/lib/middleware'

export const GET = withCSP(
  async request => NextResponse.json({ data: [] }),
  { preset: 'api' }
)
```

### 三个预设

| 预设 | 关键指令 | 用途 |
| --- | --- | --- |
| `api` | `script-src 'none'`、`style-src 'none'`、`connect-src 'self'` | 纯 API 响应 |
| `page` | `script-src 'self' 'unsafe-inline'`、`style-src 'self' 'unsafe-inline'` | 页面 / SSR |
| `default` | 同 `security-headers` 的默认配置，额外含 `upgrade-insecure-requests` | 通用 |

### 常用选项

- `preset: 'api' | 'page' | 'default'`（默认 `'default'`）
- `directives` —— 自定义指令对象，**优先级高于 `preset`**
- `reportOnly: true` —— 改发 `Content-Security-Policy-Report-Only`（上文「Phase 1」的做法）
- `nonce: true` / `nonceValue: '...'` —— 生成或指定 nonce，注入 `script-src` / `style-src`
- `reportUri: '/api/csp-report'` —— 追加 `report-uri` 指令
- `onViolation: (err, req) => {}` —— handler 抛错时的钩子（用于告警）

### 错误语义

| 情形 | 结果 |
| --- | --- |
| handler 正常返回 | 响应带上 CSP 头（头名由 `reportOnly` 决定） |
| handler 抛错 | 返回 **500**（`{ success: false, error: { type: 'INTERNAL_ERROR', message: 'Internal server error' } }`），CSP 头仍会加上；`onViolation(err, req)` 被调用 |
| 配置校验不通过 | 仅 `console.warn`（例如 `scriptSrc` 含 `'unsafe-inline'`、`'unsafe-eval'`），不阻断请求 |

### 常见坑

- `withCSP` 生成 nonce 时使用 `Buffer`，**必须在 Node.js 运行时**（Edge 路由需
  `export const runtime = 'nodejs'`）。
- `preset: 'api'` 下 `script-src` 是 `'none'`，页面场景别用（用 `page` 或自定义 `directives`）。
- 上文「Remove 'unsafe-inline' from script-src」的落地方式就是本中间件的 `nonce: true`
  —— nonce 会以 `'nonce-<value>'` 形式追加到 `script-src` / `style-src`。
- 完整的中间件组合顺序建议见 [`docs/MIDDLEWARE_WRAPPERS.md`](./MIDDLEWARE_WRAPPERS.md)。
