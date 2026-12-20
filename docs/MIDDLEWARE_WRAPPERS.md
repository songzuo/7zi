# 路由级包装中间件使用指南（Middleware Wrappers）

> 适用范围：`src/lib/middleware/` 下的**路由级包装中间件**（route handler wrapper）。
> 这些中间件不是 Next.js 的 `middleware.ts`（全局中间件），而是包在单个 API Route 的
> handler 外面的高阶函数：`export const POST = withTimeout(handler, options)`。

本文覆盖的中间件：

| 中间件 | 源文件 | 一句话定位 |
| --- | --- | --- |
| `withRequestSizeLimit` | `src/lib/middleware/with-request-size-limit.ts` | 在 body 被解析前拦截超限请求，返回 **413** |
| `withRequestId` | `src/lib/middleware/with-request-id.ts` | 生成 `x-request-id`、写日志上下文，并把异常转成 **500** |
| `withTimeout` | `src/lib/middleware/with-timeout.ts` | 给 handler 加硬性墙钟超时，超时返回 **504** |
| `withIdempotencyKey` | `src/lib/middleware/with-idempotency-key.ts` | 相同幂等键的重复请求直接重放首次响应 |
| `withCSP` | `src/lib/middleware/with-csp.ts` | 给响应加 `Content-Security-Policy`（可 report-only / nonce） |

已有的专题文档：

- 请求体大小限制专题：[`docs/REQUEST_SIZE_LIMIT.md`](./REQUEST_SIZE_LIMIT.md)
- 幂等键专题：[`docs/IDEMPOTENCY_KEY.md`](./IDEMPOTENCY_KEY.md)
- CSP 配置专题：[`docs/CSP_CONFIGURATION_GUIDE.md`](./CSP_CONFIGURATION_GUIDE.md)
- Request ID 迁移专题：[`docs/middleware-migration.md`](./middleware-migration.md)
- 中间件模块 README（英文，含限流/爬虫）：`src/lib/middleware/README.md`

---

## 0. 通用约定

### 0.1 handler 签名要求

所有包装中间件的**内层 handler** 都是**异步**的、接收 `NextRequest`、返回 `NextResponse`：

```typescript
type RouteHandler = (req: NextRequest) => Promise<NextResponse>
```

例外：`withRequestId` 的 handler 多一个**第二个参数** `context: RequestContext`：

```typescript
(req: NextRequest, context: RequestContext) => Promise<NextResponse<T>>
```

常见坑：

- 传**同步** handler 虽然能跑（内部会被包成 async），但类型上不匹配，且 `withTimeout`
  的超时语义会失真（同步 handler 永远不会超时）。
- 返回值必须是 `NextResponse`（或可被 `headers.set` 增强的 Response）。返回原生
  `Response` 在部分中间件里会缺少 `NextResponse` 的类型信息（`withCSP` 需要写响应头）。
- `withIdempotencyKey` 与 `withTimeout` 的泛型形参 `T` 只是透传到 `NextResponse<T>`，
  不影响运行时行为。

### 0.2 与 Next.js `middleware.ts` 的边界

- 这些包装器作用于 **App Router 的 Route Handler**（`src/app/**/route.ts`）。
- Next.js 的 `middleware.ts`（本仓库已迁走，见 [`docs/middleware-migration.md`](./middleware-migration.md)）
  作用于**匹配 matcher 的所有请求**（含页面），且**不能**读写请求体、不能访问 Node API。
- 因此：**请求体大小限制、幂等键、超时**这类需要读 body / 需要 Node 能力的逻辑，
  只能放在路由级包装器里，不能靠 `middleware.ts`。
- `withCSP` 与 `withRequestId` 也更适合路由级：可以按路由精确控制策略
  （API 用 `preset: 'api'`，页面用 `preset: 'page'`），而不是一刀切影响全站。
- 仓库里**没有** `src/middleware.ts`（已被移除），也没有 `src/app/middleware.ts`；
  全局侧只有 `src/middleware/`（认证、CORS 等独立模块）。

### 0.3 运行时环境要求

| 中间件 | 运行时 | 原因 |
| --- | --- | --- |
| `withRequestSizeLimit` | Node.js 运行时 | 需要读取并重建请求 body（`req.arrayBuffer()`） |
| `withRequestId` | Node.js 运行时 | 依赖 `@/lib/logger`（含 `@sentry/nextjs`）与 `@/lib/api/api-logger` 的 Node 侧日志实现 |
| `withTimeout` | Node.js 运行时（Edge 亦可，但仓库统一走 Node） | 依赖 `setTimeout` 计时器语义与 `Promise.race` |
| `withIdempotencyKey` | Node.js 运行时 | 依赖模块级 `Map` 缓存（进程内内存缓存） |
| `withCSP` | **必须 Node.js 运行时** | nonce 生成使用 `Buffer.from(...)`，Edge 运行时没有 `Buffer` |

如果某个路由要显式声明运行时：

```typescript
// src/app/api/orders/route.ts
export const runtime = 'nodejs'
```

### 0.4 导入路径

```typescript
// 统一从 barrel 导入（推荐）
import {
  withTimeout,
  withRequestId,
  withIdempotencyKey,
  withCSP,
  withRequestSizeLimit,
  type TimeoutOptions,
  type RequestContext,
  type IdempotencyKeyOptions,
  type CspOptions,
  type RequestSizeLimitOptions,
} from '@/lib/middleware'

// 也可以从各自模块直接导入（等价）
import { withTimeout } from '@/lib/middleware/with-timeout'
```

> `IdempotencyKeyEntry` **没有**被 barrel 导出，只能从模块路径导入：
> `import type { IdempotencyKeyEntry } from '@/lib/middleware/with-idempotency-key'`

> 注意：`@/lib/middleware`（`src/lib/middleware/`）与 `@/middleware`（`src/middleware/`）是**两个不同的 barrel**。
> 认证、CORS、CSRF 相关包装器在 `@/middleware`；本文的五个路由级包装器在 `@/lib/middleware`。

---

## 1. `withRequestSizeLimit` —— 请求体大小限制

**一句话定位**：在 handler 解析 body 之前拦截超限请求，命中即返回 **413 Payload Too Large**。

**适用场景**

- 文件上传、批量导入、富文本提交等 body 可能很大的写接口。
- 防止单个请求耗尽内存 / CPU（DoS 防护）。

**不适用场景**

- 只读接口（GET/HEAD 没有 body，限制无意义）。
- 想限制**响应体**大小 —— 本中间件只管请求体。
- 已经由网关 / CDN 限制过 body 大小的接口（重复限制会掩盖真实原因）。
- 流式上传（SSE / 长连接分块上传）：本中间件会把 body 读进内存测长，不适合。

### 1.1 调用示例

```typescript
// src/app/api/upload/route.ts
import { NextResponse } from 'next/server'
import { withRequestSizeLimit } from '@/lib/middleware'

export const POST = withRequestSizeLimit(async request => {
  const formData = await request.formData()
  return NextResponse.json({ received: true })
})
```

自定义上限与钩子：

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

### 1.2 参数表

`withRequestSizeLimit(handler, options?)` → `(req: NextRequest) => Promise<NextResponse>`

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `handler` | `(req: NextRequest) => Promise<NextResponse>` | — | 被包装的路由 handler |
| `options.maxBytes` | `number` | `2 * 1024 * 1024`（2 MiB） | 允许的最大 body 字节数 |
| `options.errorMessage` | `string` | `'Request Entity Too Large'` | 413 响应 JSON 里的 `error` 文案 |
| `options.onExceed` | `(req: NextRequest, res: NextResponse) => void` | — | 超限时调用，拿到请求与 413 响应；返回值被忽略 |

导出类型：`RequestSizeLimitOptions`。

### 1.3 错误语义

| 情形 | 结果 |
| --- | --- |
| `content-length` 存在且 `> maxBytes` | **413**，body 不再读取，handler 不执行 |
| `content-length` 存在且 `0 < len <= maxBytes` | 直接透传**原始 request**（不缓冲 body） |
| `content-length` 缺失或为 `0` | 用 `req.arrayBuffer()` 实测真实大小；超限 → **413**；未超限 → handler 收到**重建的 `NextRequest`**（原 body / method / headers / signal 都在） |
| 读取 body 抛错 | 打 warning 后**放行**（fail-open，读取失败不打断接口） |
| `GET` / `HEAD` | 重建请求不附带 body（这两种方法本就不带 body），但大小检查仍会执行 |

413 响应体：

```json
{ "error": "Request Entity Too Large" }
```

> `content-length` 缺失时的实测行为是 R289-B 的修复内容；早期版本只看 `content-length`，
> 分块传输（chunked）可以完全绕过限制。详见 [`docs/REQUEST_SIZE_LIMIT.md`](./REQUEST_SIZE_LIMIT.md) 末尾的勘误小节。

---

## 2. `withRequestId` —— 请求 ID 与访问日志

**一句话定位**：为每个请求生成唯一 `requestId`，注入请求头与日志上下文，并把 handler 抛出的异常统一转成 **500** JSON。

**适用场景**

- 需要在日志、错误响应、前端报错信息里串联同一次请求（排查线上问题的标准做法）。
- 对外返回 `x-request-id` 响应头，方便用户截图反馈时定位。

**不适用场景**

- 只需要透传客户端自带的 `x-request-id`（本中间件会**覆盖**该头，生成新的 ID）。
- Edge 运行时 / 纯静态资源路由（会引入 Node 日志依赖）。
- 希望异常原样抛给上层统一错误处理器的场景 —— **本中间件会吞掉异常**并返回 500。

### 2.1 调用示例

```typescript
// src/app/api/users/route.ts
import { NextResponse } from 'next/server'
import { withRequestId } from '@/lib/middleware'

export const GET = withRequestId(async (request, context) => {
  return NextResponse.json({ requestId: context.requestId, data: [] })
})
```

关闭日志、只保留 ID：

```typescript
export const GET = withRequestId(
  async (request, context) => NextResponse.json({ requestId: context.requestId }),
  { skipLogging: true }
)
```

在 handler 内使用带 requestId 的子 logger：

```typescript
import { createRequestLoggerForHandler } from '@/lib/middleware'

export const GET = withRequestId(async (request, context) => {
  const requestLogger = createRequestLoggerForHandler(context)
  requestLogger.info('processing')
  return NextResponse.json({ ok: true })
})
```

### 2.2 参数表

`withRequestId<T = unknown>(handler, options?)` → `(request: NextRequest) => Promise<NextResponse<T>>`
（源码签名：`handler: (request: NextRequest, context: RequestContext) => Promise<NextResponse<T>>`）

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `handler` | `(request: NextRequest, context: RequestContext) => Promise<NextResponse<T>>` | — | 被包装的路由 handler |
| `options.skipLogging` | `boolean` | `false` | `true` 时不打印请求开始/结束日志 |
| `options.logLevel` | `'debug' \| 'info' \| 'warn' \| 'error'` | `'info'` | 自定义日志级别（**当前实现未使用该值**，日志级别仍由响应状态码自动判定） |

`RequestContext` 字段：`requestId`、`startTime`、`method`、`path`、`userAgent?`、`ip?`。

其它导出符号：

| 符号 | 类型 | 说明 |
| --- | --- | --- |
| `generateRequestId()` | `function` | 生成 `crypto.randomUUID()` 形式的 ID |
| `getRequestId(request)` | `function` | 从请求头取 `x-request-id`，取不到返回 `'unknown'` |
| `createRequestLoggerForHandler(context)` | `function` | 生成带 requestId 的子 logger |
| `RequestContext` | `interface` | 请求元数据上下文 |

### 2.3 错误语义

| 情形 | 结果 |
| --- | --- |
| handler 正常返回 | 响应头追加 `x-request-id: <id>` |
| handler 抛错 | **异常被吞掉**，返回 **500**，body 为 `{ code: 'INTERNAL_SERVER_ERROR', message, requestId, timestamp }`，响应头同样带 `x-request-id` |
| 慢请求 | 耗时 > 500 ms 打 warn，> 2000 ms 打 error（可通过 `skipLogging` 关闭） |
| 客户端 IP 提取 | 依次读 `x-forwarded-for`（取第一个）、`x-real-ip`、`cf-connecting-ip` |

> `withRequestId` 会**覆盖**请求头里的 `x-request-id`（先 `Headers.set` 再重建 request），
> 因此客户端传入的 ID 不会保留。

---

## 3. `withTimeout` —— 请求超时

**一句话定位**：给 handler 加一道墙钟上限，超时则用 **504 Gateway Timeout** 回应客户端。

**适用场景**

- 依赖外部服务、可能长时间挂住的接口（报表生成、大批量写、外部 API 调用）。
- 避免请求长期占用连接与平台并发额度。

**不适用场景**

- 需要**真正取消**后端工作的场景 —— 超时只结束客户端等待，**底层 handler 仍会继续跑**并可能写库。
  需要真取消请用 `AbortController` + `request.signal`。
- 长任务 / 异步作业（应走队列 + 轮询接口，而不是靠拉长超时）。
- 客户端侧 fetch 超时（那是 `src/lib/api/timeout-wrapper.ts` 的职责，与本中间件不是一回事）。

### 3.1 调用示例

```typescript
// src/app/api/reports/route.ts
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

### 3.2 参数表

`withTimeout(handler, options?)` → `(req: NextRequest) => Promise<NextResponse>`

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `handler` | `(req: NextRequest) => Promise<NextResponse>` | — | 被包装的路由 handler |
| `options.timeoutMs` | `number` | `30000`（30 s） | 超时毫秒数；`0`、负数、`NaN`、`Infinity` 视为「未配置」，回落到默认值 |
| `options.onTimeout` | `(req: NextRequest) => void` | — | 超时时调用；钩子内抛出的异常被吞掉，保证 504 一定返回 |

其它导出符号：

| 符号 | 类型 | 说明 |
| --- | --- | --- |
| `DEFAULT_TIMEOUT_MS` | `const` | `30_000` —— 默认超时毫秒数 |
| `TIMEOUT_HEADER` | `const` | `'X-Request-Timeout'` —— 超时响应上追加的响应头名 |
| `resolveTimeoutMs(timeoutMs?)` | `function` | 归一化配置值；非法输入返回 `DEFAULT_TIMEOUT_MS` |
| `RequestTimeoutError` | `class` | 内部哨兵错误（`name = 'RequestTimeoutError'`，字段 `timeoutMs`）。**不会逃出中间件**，会被翻译成 504 |
| `TimeoutOptions` | `interface` | `{ timeoutMs?: number; onTimeout?: (req: NextRequest) => void }` |

### 3.3 错误语义

| 情形 | 结果 |
| --- | --- |
| handler 在超时前完成 | 响应**原样返回**（同一实例，不加任何头） |
| handler 超时未完成 | **504**，body `{ "error": "Request Timeout" }`，响应头 `X-Request-Timeout: true` |
| `onTimeout` 钩子抛错 | 钩子异常被吞掉，504 照常返回 |
| handler 抛错 | 异常**原样向上抛**（中间件不吞异常、也不会转成 504） |
| 超时后才发生的 handler 异常 | 该异常被有意忽略，不会产生 unhandled promise rejection |

504 响应体：

```json
{ "error": "Request Timeout" }
```

---

## 4. `withIdempotencyKey` —— 幂等键

**一句话定位**：同一「方法 + 路径 + 幂等键」的重复请求不重跑 handler，直接重放首次响应。

**适用场景**

- 创建类接口（订单、支付、任务提交）防止客户端重试 / 双击造成重复写入。
- Webhook 消费端等会被上游重投的场景。

**不适用场景**

- GET 等天然幂等的接口（加它只是白白占用缓存）。
- 需要「每次请求都真实执行」的接口（缓存命中时不会执行业务逻辑）。
- 多实例 / 多副本部署且要求跨实例幂等 —— 本实现是**进程内 `Map` 缓存**，不同实例互不共享。
- 需要持久化幂等记录（重启即丢失）。

### 4.1 调用示例

```typescript
// src/app/api/orders/route.ts
import { NextResponse } from 'next/server'
import { withIdempotencyKey } from '@/lib/middleware'

export const POST = withIdempotencyKey()(async request => {
  const body = await request.json()
  return NextResponse.json({ created: true, body }, { status: 201 })
})
```

带配置：

```typescript
export const POST = withIdempotencyKey({
  ttlMs: 60 * 60 * 1000, // 1 小时
  maxEntries: 500,
  headerName: 'X-Request-Id',
  onError: (err, req) => console.error('[idempotency] handler failed', req.url, err),
})(async request => NextResponse.json({ created: true }, { status: 201 }))
```

客户端重试时保持同一个键：

```bash
curl -X POST https://example.com/api/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-2026-12-19-0001' \
  -d '{"itemId":"sku-1","qty":2}'
```

### 4.2 参数表

`withIdempotencyKey(options?)` → 返回一个「中间件工厂」，调用它得到
`(handler) => (req: NextRequest) => Promise<NextResponse<T>>`
（源码里工厂返回的内部函数名为 `withIdempotencyKeyHandler`，**未 export**；`withIdempotencyKey` 本身是工厂，
不是直接的 handler 包装器 —— 用法是 `withIdempotencyKey(options)(handler)`）

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `options.ttlMs` | `number` | `86400000`（24 h） | 缓存条目存活时长（毫秒） |
| `options.maxEntries` | `number` | `1000` | 缓存条目上限，超出按 LRU 淘汰 |
| `options.headerName` | `string` | `'Idempotency-Key'` | 读取幂等键的请求头（读取时大小写不敏感） |
| `options.keyGenerator` | `(req: NextRequest) => string \| null` | 从 `headerName` 读 | 自定义取键；返回 `null`/`undefined` 或 trim 后为空串表示「本次不参与幂等」，直接透传 |
| `options.onError` | `(err: unknown, req: NextRequest) => void` | — | handler 抛错时调用；错误**不写缓存**且照常抛出 |
| `options.cache` | `Map<string, IdempotencyKeyEntry>` | 模块级共享 Map | 可注入外部缓存，便于测试隔离 |

导出类型：`IdempotencyKeyOptions`（barrel 已导出）、`IdempotencyKeyEntry`
（仅 `with-idempotency-key.ts` 导出，字段：`key`、`method`、`path`、`status`、`body`、
`headers`、`createdAt`、`expiresAt`）。

### 4.3 错误语义

| 情形 | 结果 |
| --- | --- |
| 没有幂等键（头缺失 / `keyGenerator` 返回 `null`） | 透传，handler 一定执行，不写缓存 |
| 首次带键请求 | handler 执行；`status < 500` 的响应被缓存并原样返回（**无**重放头） |
| 同键 + 同方法 + 同路径重试 | 重放缓存响应（**原状态码 + 原 body**），并加 `Idempotent-Replay: true`；handler **不再执行** |
| 同键但方法或路径不同 | 视为不同条目，handler 重新执行 |
| 缓存条目超过 `ttlMs` | 视为未命中，清理旧条目后重新执行 |
| 缓存满（达到 `maxEntries`） | 淘汰最久未使用（LRU）的条目 |
| handler 抛错 | **不写缓存**，`onError(err, req)` 被调用，异常照常抛出 |
| handler 返回 `5xx` | **不写缓存**（只缓存 `status < 500`），重试会重新执行 |
| 重放响应头 | `content-encoding`、`content-length`、`transfer-encoding`、`connection` **不复制** |

---

## 5. `withCSP` —— Content Security Policy

**一句话定位**：给路由响应附加 `Content-Security-Policy`（或 `-Report-Only`）响应头，支持预设、nonce 与上报地址。

**适用场景**

- API 路由（`preset: 'api'`）：返回的 JSON 被浏览器当作文档解析时限制脚本来源。
- 页面 / SSR 路由（`preset: 'page'`）：配合 nonce 放行 Next.js 运行时脚本。

**不适用场景**

- 想一次性给全站所有响应加安全头 —— 应该用 `next.config.ts` 的 `headers()`（见
  [`docs/CSP_CONFIGURATION_GUIDE.md`](./CSP_CONFIGURATION_GUIDE.md)）。
- 想同时设置 HSTS / X-Frame-Options / Referrer-Policy 等其它安全头 —— 本中间件**只管 CSP**，
  其余安全头用 `src/lib/middleware/security-headers.ts` 的 `withSecurityHeaders`。
- Edge 运行时路由 —— nonce 生成依赖 `Buffer`。

### 5.1 调用示例

```typescript
// src/app/api/reports/route.ts
import { NextResponse } from 'next/server'
import { withCSP } from '@/lib/middleware'

export const GET = withCSP(
  async request => NextResponse.json({ data: [] }),
  { preset: 'api' }
)
```

先以 report-only 观察违规，再切强制模式：

```typescript
export const GET = withCSP(async request => NextResponse.json({ ok: true }), {
  preset: 'api',
  reportOnly: true,
  reportUri: '/api/csp-report',
})
```

带 nonce：

```typescript
export const GET = withCSP(async request => NextResponse.json({ ok: true }), {
  preset: 'page',
  nonce: true,          // 自动生成 16 位随机 nonce
  // nonceValue: 'fixed-nonce',  // 或指定固定值（配合 nonce: true）
})
```

### 5.2 参数表

`withCSP(handler, options?)` → `(req: NextRequest) => Promise<NextResponse>`

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `handler` | `(req: NextRequest) => Promise<NextResponse>` | — | 被包装的路由 handler |
| `options.directives` | `SecurityHeadersConfig['contentSecurityPolicy']` | — | 自定义指令对象；**优先级高于 `preset`** |
| `options.preset` | `'api' \| 'page' \| 'default'` | `'default'` | 预设策略；`api` 由 `getAPIRouteCSP()` 解析得到 |
| `options.reportOnly` | `boolean` | `false` | `true` → 发 `Content-Security-Policy-Report-Only`，否则发强制头 |
| `options.nonce` | `boolean` | `false` | `true` → 生成 nonce 并注入 `script-src` / `style-src` |
| `options.nonceValue` | `string` | 自动生成 | 自定义 nonce 值（配合 `nonce: true`） |
| `options.reportUri` | `string` | — | 追加 `report-uri <uri>` 指令 |
| `options.onViolation` | `(violation: unknown, req: NextRequest) => void` | — | handler 抛错时调用（用于记录 / 告警） |

导出符号：`cspPresets`（`{ api, page, default }`）、`CspOptions`、`CspMiddlewareResult`
（`{ nonce?: string; csp: string; reportOnly: boolean }`）。

> `CspMiddlewareResult` 目前只是**类型导出**，`withCSP` 本身返回的是普通的 `NextResponse`，
> nonce 通过响应头 `x-csp-nonce`（以及响应对象上的 `_cspNonce` 属性）暴露。

### 5.3 错误语义

| 情形 | 结果 |
| --- | --- |
| handler 正常返回 | 响应上设置 CSP 头（头名取决于 `reportOnly`） |
| handler 抛错 | 异常被吞掉，返回 **500**，body `{ "success": false, "error": { "type": "INTERNAL_ERROR", "message": "Internal server error" } }`，**CSP 头仍然会加上**；`onViolation(err, request)` 被调用 |
| CSP 配置校验不通过 | 仅在控制台 `console.warn` 打印告警（如 `scriptSrc` 含 `'unsafe-inline'`），**不阻断**请求 |
| `nonce: true` | nonce 追加为 `'nonce-<value>'` 到 `script-src` 与 `style-src`；响应额外带 `x-csp-nonce` 头 |

---

## 6. 组合顺序建议

### 6.1 推荐链路（外层 → 内层）

```typescript
import {
  withCSP,
  withRequestId,
  withTimeout,
  withIdempotencyKey,
  withRequestSizeLimit,
} from '@/lib/middleware'

export const POST = withCSP(
  withRequestSizeLimit(
    withRequestId(
      withTimeout(
        withIdempotencyKey()(
          async request => {
            // 业务逻辑
            return NextResponse.json({ ok: true })
          }
        ),
        { timeoutMs: 5000 }
      )
    ),
    { maxBytes: 1024 * 1024 }
  ),
  { preset: 'api' }
)
```

**为什么是这个顺序**

| 层 | 位置 | 理由 |
| --- | --- | --- |
| `withCSP` | 最外层 | CSP 头应当出现在**所有**响应上（包括 413 / 500），所以放在最外层 |
| `withRequestSizeLimit` | 次外层 | 超限请求应**尽早**被拒（不读 body、不跑业务、不写日志），成本最低 |
| `withRequestId` | 中层 | 让后面所有层的日志与错误响应都带上 `x-request-id`；同时它把异常转成 500 |
| `withTimeout` | 中层 | 墙钟上限必须包住「幂等键查缓存 + 业务执行」这一整段，否则业务慢但缓存命中时也测不准 |
| `withIdempotencyKey` | 内层 | 先查缓存（便宜），未命中才执行业务；放在超时内可保证业务执行也被 504 保护 |
| 业务 handler | 最内层 | — |

### 6.2 需要权衡的地方

- **413 响应有没有 `x-request-id`？**
  上面的顺序里 413 由 `withRequestSizeLimit` 短路返回，**拿不到** requestId。
  如果你希望 413 也带 requestId，把 `withRequestId` 提到 `withRequestSizeLimit` 外面。
- **异常要不要原样抛出？**
  `withRequestId` 与 `withCSP` 都会**吞掉异常**并返回 500。
  如果你的路由有全局错误处理约定（希望异常冒泡到统一处理器），
  就把这两个放在**内层**，让异常先被更外层的统一错误处理接住。
- **超时 504 与 requestId 的关系**：`withTimeout` 返回的是 **响应**（不是异常），
  所以外层的 `withRequestId` 能看到 504 并记录日志、也能给 504 加上 `x-request-id`。
  这也是把 `withRequestId` 放在 `withTimeout` 外层的原因之一。
- **限流 `withRateLimit` 放哪？**
  `withRateLimit`（见 `src/lib/middleware/README.md`）最便宜，建议放在**最内层**紧贴业务，
  或与幂等键并列；不要放在 `withRequestSizeLimit` 之外，否则超大 body 的请求也会消耗限流配额。

### 6.3 反例

```typescript
// ❌ withRequestId 被包在 withTimeout 里面 → 超时返回的 504 是「响应」不是异常，
//    内层的 withRequestId 看不到它：504 既不会被记入访问日志，也不会带 x-request-id
export const POST = withTimeout(withRequestId(handler), { timeoutMs: 5000 })

// ❌ 大小限制放在最内层 → 超大 body 的请求会先被 withTimeout / withRequestId 处理
//    （建上下文、打日志），413 反而最后才产生，浪费配额并制造日志噪声
export const POST = withRequestId(withTimeout(withRequestSizeLimit(handler)))

// ❌ 给 GET 接口加幂等键 → 白白占用缓存，且语义上没必要
export const GET = withIdempotencyKey()(handler)
```

---

## 7. 常见坑速查

| # | 坑 | 说明 / 规避 |
| --- | --- | --- |
| 1 | 把这些包装器写进 `middleware.ts` | 它们是**路由级**包装器，只能用于 `route.ts` 的 handler 导出 |
| 2 | 以为 `withTimeout` 会取消后端工作 | 不会。超时只结束客户端等待，底层 handler 仍会继续跑并可能写库；真取消请用 `AbortController` |
| 3 | 以为 `withRequestSizeLimit` 只看 `content-length` | 现版本在 `content-length` 缺失/为 0 时会**实测** body 大小；超限返回 413 |
| 4 | `withRequestId` 覆盖客户端带来的 `x-request-id` | 它总会生成新 ID |
| 5 | `withRequestId` / `withCSP` 吞异常 | 需要异常冒泡到统一错误处理器时，把它们放到内层 |
| 6 | `withCSP` 用了 `Buffer` | Edge 运行时会炸，该路由需 `export const runtime = 'nodejs'` |
| 7 | `withIdempotencyKey` 在多副本下不共享缓存 | 进程内 `Map`，跨实例不生效；需要跨实例幂等请用 Redis 之类的外部存储 |
| 8 | `withIdempotencyKey` 缓存了 5xx | 不会（只缓存 `status < 500`），所以 5xx 场景重试会重新执行 |
| 9 | `withCSP` 用了 `preset: 'api'` 但前端页面需要内联脚本 | `api` 预设是 `script-src 'none'`；页面请用 `preset: 'page'` 或自定义 `directives` |
| 10 | `withTimeout` 的 `timeoutMs` 写成 `0` | `0` / 负数 / `NaN` / `Infinity` 都会**回落到默认 30 s**，不是「不超时」 |
| 11 | 重复 import 两个 barrel | `@/lib/middleware` 与 `@/middleware` 是不同模块，本文五个包装器在前者 |
| 12 | `withRequestId` 的 `logLevel` 选项 | 该选项目前**未生效**，日志级别仍由响应状态码自动判定 |

---

## 8. 相关文档

- [`docs/REQUEST_SIZE_LIMIT.md`](./REQUEST_SIZE_LIMIT.md) —— 请求体大小限制专题
- [`docs/IDEMPOTENCY_KEY.md`](./IDEMPOTENCY_KEY.md) —— 幂等键实现报告
- [`docs/CSP_CONFIGURATION_GUIDE.md`](./CSP_CONFIGURATION_GUIDE.md) —— CSP 配置（`next.config.ts` 侧）
- [`docs/middleware-migration.md`](./middleware-migration.md) —— 从全局 `middleware.ts` 迁移到 `withRequestId`
- `src/lib/middleware/README.md` —— 中间件模块总览（限流 / 爬虫 / 幂等 / 超时，英文）
- `src/lib/middleware/__tests__/` —— 对应测试：`with-timeout.test.ts`、`with-request-size-limit.test.ts`、
  `with-request-id.test.ts`、`with-idempotency-key.test.ts`、`with-csp.test.ts`
