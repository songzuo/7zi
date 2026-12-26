# API 工具层契约（`src/lib/api/`）

> 归属：R291-B / R293-C / R324-A / R326-C ｜ 最后更新：2026-12-25
> 直测：
> - `src/lib/api/__tests__/R291-api-utilities.test.ts`（81 条用例，全绿）
> - `src/lib/api/__tests__/R293-user-messages-performance.test.ts`（204 条用例，全绿）
> - `src/lib/api/__tests__/read-json-body.test.ts`（R324-A，30 条用例，全绿）

本文档描述**现状行为**（读源码 + 探针实测得出），用于新增 API 端点时选型。
若实现与本文冲突，以源码为准，并请同步修订本文。

---

## 0. 模块清单

| # | 模块 | 主要导出 | 直测 |
| --- | --- | --- | --- |
| 1 | `src/lib/api/pagination.ts` | `parseBoundedIntParam` / `parseBoundedFloatParam` / `parseIntParamStrict` / `parseFloatParamStrict` + 上限常量 | `R291-api-utilities.test.ts` |
| 2 | `src/lib/api/utils.ts` | `validateEmail` / `validatePasswordStrength` / Cookie 工具 / 响应构造 / `parsePaginationParams` | `R291-api-utilities.test.ts` |
| 3 | `src/lib/api/validation.ts` | Zod schema 族 + `validateQuery` / `validateBody` / `withQueryValidation` | `R291-api-utilities.test.ts` |
| 4 | `src/lib/api/timeout-wrapper.ts` | `withTimeout` / `withTimeoutApi` / `withMeasurement` / `TimeoutPresets` | `R291-api-utilities.test.ts` |
| 5 | `src/lib/api/user-messages.ts` | `getUserFriendlyError` / `getUserFriendlyErrorSync` / `getLocaleFromRequest` / `getCustomErrorMessage` / `createUserErrorExtension` / `CUSTOM_ERROR_MESSAGES` | `R293-user-messages-performance.test.ts` |
| 6 | `src/lib/api/api-performance-logger.ts` | `PERFORMANCE_THRESHOLDS` / `logApiPerformance` / `checkSlowQuery` / `withPerformanceTracking` / `getPerformanceSummary` | `R293-user-messages-performance.test.ts` |
| 7 | `src/lib/api/read-json-body.ts` | `readJsonBody` / `ReadJsonBodyResult` / `ReadJsonBodyFailureReason` / `ReadJsonBodyOptions` / `INVALID_JSON_MESSAGE` / `INVALID_BODY_MESSAGE` | `read-json-body.test.ts` |

---

## 1. `src/lib/api/pagination.ts` —— 统一分页 / 范围参数解析

四个公开解析器共享同一个前置归一化步骤 `normalizeNumericParam`：

| 输入形态 | 归一化结果 |
| --- | --- |
| `null` / `undefined` | `missing` |
| 空串 / 纯空白（`trim() === ''`） | `missing` |
| 字符串：`Number(raw)` 全串语义（`"10abc"` / `"abc"` → `NaN`） | `invalid` |
| 数字：`Number.isFinite` 为假（`NaN` / `±Infinity`） | `invalid` |
| 其余 | `value`（尚未截断 / 钳制） |

> 注意：`Number()` 是**全串**语义而非 `parseInt()` 的前缀语义，因此 `"10abc"` 属于非法；
> 但 `"0x10"` 是合法十六进制数字（= 16）。

### 1.1 四个解析器的语义差异表

| 维度 | `parseBoundedIntParam` | `parseBoundedFloatParam` | `parseIntParamStrict` | `parseFloatParamStrict` |
| --- | --- | --- | --- | --- |
| 缺失 / 空串 / 纯空白 | `defaultValue` | `defaultValue` | `defaultValue` | `defaultValue` |
| 非法（非数字 / 尾随垃圾 / 非有限值） | `defaultValue` | `defaultValue` | **`NaN`** | **`NaN`** |
| 小数 | 向零截断（`Math.trunc`） | **保留原值** | 向零截断（`Math.trunc`） | **保留原值** |
| 越界 | **钳制**到 `[min, max]` | **钳制**到 `[min, max]` | 不钳制，原值返回 | 不钳制，原值返回 |
| 参数签名 | `(raw, { defaultValue, min, max })` | `(raw, { defaultValue, min, max })` | `(raw, { defaultValue })` | `(raw, { defaultValue })` |
| 典型用途 | 宽松端点：非法值静默回退默认值 | 浮点阈值（如 `fuzzyThreshold`） | 非法分页必须 400 的端点 | 非法小数参数必须 400 的端点（如 `quality`） |

示例（`{ defaultValue: 20, min: 1, max: 100 }`）：

| 输入 | bounded int | bounded float | strict int | strict float |
| --- | --- | --- | --- | --- |
| `undefined` | `20` | `20` | `20` | `20` |
| `''` / `'   '` | `20` | `20` | `20` | `20` |
| `'abc'` / `'10abc'` | `20` | `20` | `NaN` | `NaN` |
| `NaN` / `±Infinity` | `20` | `20` | `NaN` | `NaN` |
| `'42'` | `42` | `42` | `42` | `42` |
| `5.9` | `5` | `5.9` | `5` | `5.9` |
| `-1.9`（min=-100） | `-1` | `-1.9` | `-1` | `-1.9` |
| `999` | `100`（钳到 max） | `100` | `999` | `999` |

### 1.2 常量清单

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `API_MAX_LIMIT` | `1000` | 列表类端点 limit 上限 |
| `API_MAX_OFFSET` | `100_000` | 列表类端点 offset 上限（宽松，防深分页打爆内存） |
| `API_MIN_LIMIT` | `0` | limit 下限（0 保留 slice 语义 → 空列表） |
| `API_MIN_OFFSET` | `0` | offset 下限 |
| `API_MAX_TIMESTAMP` | `8_640_000_000_000_000` | JS Date 可表示的最大毫秒数 |
| `API_MIN_TIMESTAMP` | `0` | 时间戳下限（1970-01-01） |
| `API_MAX_TREND_DAYS` | `365` | 趋势窗口天数上限 |
| `API_MIN_TREND_DAYS` | `1` | 趋势窗口天数下限 |
| `API_MAX_BOTTLENECK_LIMIT` | `100` | 瓶颈节点返回条数上限 |
| `SEARCH_LIST_MAX_LIMIT` | `1000` | 搜索/list 端点 limit 上限 |
| `SEARCH_LIST_MAX_OFFSET` | `1000` | 搜索/list 端点 offset 上限 |
| `AUTOCOMPLETE_MAX_LIMIT` | `100` | 自动补全端点 limit 上限（远小于列表类 1000） |

---

## 2. `src/lib/api/utils.ts` —— 公共 API 与边界行为

| 导出 | 签名 | 边界行为 |
| --- | --- | --- |
| `validateEmail` | `(email: string) => boolean` | 正则 `^[^\s@]+@[^\s@]+\.[^\s@]+$`；缺 `@`、缺点、空串均 `false` |
| `validatePasswordStrength` | `(password: string) => { isValid, errors }` | 规则：≥8 字符 + 至少一个大写 + 至少一个小写 + 至少一个数字；不满足时逐条 push 到 `errors` |
| `setAuthCookies` | `(response, token, refreshToken?, rememberMe=false) => void` | `auth_token`：`httpOnly`、`sameSite=strict`、`path=/`、`maxAge=3600`（1 小时）；`refresh_token` 仅在传入时设置，`rememberMe=true` → `maxAge=604800`（7 天），否则 `7200`（2 小时）；`secure` 仅在 `NODE_ENV=production` 为真 |
| `clearAuthCookies` | `(response) => void` | 删除 `auth_token` / `refresh_token`（cookie 值置空 + 过期时间 1970） |
| `createSuccessResponse` | `<T>(data, statusCode=200)` | 返回 `{ success: true, data, timestamp }`，`timestamp` 为 ISO 字符串 |
| `createPaginatedSuccessResponse` | `<T>(data[], { page, per_page, total, total_pages? }, statusCode=200)` | 未给 `total_pages` 时按 `Math.ceil(total / per_page)` 计算；显式值优先 |
| `createSimpleSuccessResponse` | `(statusCode=200)` | 只返回 `{ success: true, timestamp }`，无 `data` 包装 |
| `createErrorResponse` | `(error: Error|string|Record, statusCode=500)` | 字符串 → 原样作 `message`；`Error` → `error.message`；普通对象 → `message` 回退 `'Unknown error'`，若对象含 `code` 字段则 `String(code)` 回填 |
| `parsePaginationParams` | `(url, defaultPerPage=20, maxPerPage=100)` | `page` = `Math.max(1, parseInt(...))`；非法 `page`（如 `?page=abc`）→ **`NaN`**（现状行为，未做 NaN 兜底）；`per_page` 钳制到 `[1, maxPerPage]`；小数按 `parseInt` 截断 |

---

## 3. `src/lib/api/validation.ts` —— 公共 API 与边界行为

### 3.1 Schema 导出

| 导出 | 说明 |
| --- | --- |
| `emailSchema` | `z.string().min(1).max(255).email()` |
| `passwordSchema` | ≥8 ≤128 字符 + 大写 + 小写 + 数字（与 `validatePasswordStrength` 规则一致，但用 Zod 实现） |
| `booleanQuerySchema` | `z.preprocess` + `z.boolean()`：仅接受 `'true'/'false'/'1'/'0'` 与真实布尔值；`'invalid'`、`'True'` 会被拒（`Boolean('false') === true` 的坑已规避） |
| `dateStringSchema` / `isValidDateString` | 接受 `YYYY-MM-DD` 或 ISO 8601 datetime；拒绝不存在的日历日（`2024-13-45`、`2024-02-30`）与非法时刻（`T25:00:00Z`）；不接受 `Date.parse` 会自动进位的日期 |
| `paginationSchema` | `page`（默认 1，≥1 整数）、`per_page`（默认 20，1..100 整数） |
| `ownerRepoSchema` | `owner` 走 `GITHUB_OWNER_RE`，`repo` 走 `GITHUB_REPO_RE` 且拒绝 `.` / `..`；缺省时套用 `resolveGitHubOwner()` / `resolveGitHubRepo()` 的**解析时**环境变量（默认 `songzhuo` / `openclaw-workspace`） |
| `githubCommitsQuerySchema` / `githubIssuesQuerySchema` | `paginationSchema ∪ ownerRepoSchema`，`per_page` 默认改为 GitHub 的 30 |
| `statusQuerySchema` / `healthQuerySchema` | `format` 枚举、`include_metrics` / `detailed` 走 `booleanQuerySchema` |
| `databaseActionSchema` | `action ∈ {stats, health, optimize, backup}` |
| `jsonRpcVersionSchema` / `jsonRpcRequestSchema` / `jsonRpcBatchRequestSchema` / `jsonRpcResponseSchema` | JSON-RPC 2.0 形状校验；batch 至少 1 项；response 的 `id` 允许 `string|number|null` |
| `csrfTokenSchema` | `csrfToken` 长度必须为 64 |
| `successResponseSchema(dataSchema)` | `{ success: true, data, timestamp: ISO datetime }` |
| `paginatedResponseSchema(itemSchema)` | 在上面基础上要求 `data.items` 数组 + `data.pagination { page, per_page, total, total_pages }` |

### 3.2 函数导出

| 导出 | 行为 |
| --- | --- |
| `validateQuery(searchParams, schema)` | 同名参数聚合成 `string[]`；成功返回 `{ success: true, data }`，失败返回 `{ success: false, errors: ZodError }` |
| `validateBody(body, schema)` | 直接 `safeParse`；成功/失败同上 |
| `formatValidationErrors(error)` | 把 `issues` 映射成 `{ [path.join('.')]: message }`；同 path 后写覆盖先写 |
| `withQueryValidation(schema, handler)` | 校验失败 → `createValidationError('Invalid query parameters', { fields })`，**HTTP 400**，`error.type = 'VALIDATION_ERROR'`；成功 → 把校验后的 data 交给 handler |

---

## 4. `src/lib/api/timeout-wrapper.ts` —— 公共 API 与边界行为

| 导出 | 行为 |
| --- | --- |
| `TimeoutError` | `Error` 子类，`name = 'TimeoutError'`，默认消息 `'Operation timed out'` |
| `withTimeout(fn, timeoutMs=30000, locale='zh', operationName?)` | `Promise.race([fn(...), timeout])`；超时抛 `TimeoutError`（消息含 `Operation timed out after {ms}ms`）；成功/失败都会 `clearTimeout`；非超时异常原样抛出 |
| `withTimeoutPromise(promise, timeoutMs=30000)` | 超时 reject `TimeoutError`；promise 自身 reject 时原样 reject |
| `withTimeoutApi(fn, timeoutMs=30000, locale='zh')` | 超时**不抛错**，返回 `503`（`error.type = 'SERVICE_UNAVAILABLE'`，中文文案 `请求超时，请稍后重试 ({ms}ms)`）；其他异常照常抛出 |
| `withTimeoutDefault(fn, timeoutMs, defaultValue)` | 超时返回 `defaultValue`；其他异常照常抛出 |
| `withMeasurement(fn, name)` | 记录耗时（logger.info），返回值；异常记录 logger.error 后重抛 |
| `withTimeoutAndMeasurement(fn, timeoutMs, name)` | `withTimeout` + `withMeasurement` 组合 |
| `TimeoutPresets` | `veryFast=500`、`fast=2000`、`medium=10000`、`long=30000`、`veryLong=60000`、`extraLong=120000` |

---

## 5. 决策表：新增 API 端点该怎么选解析器

| 场景 | 推荐解析器 | 理由 |
| --- | --- | --- |
| 分页 `page` / `per_page`，**非法值直接 400**（对外契约严格） | `parseIntParamStrict` + `Number.isNaN` 判定 | 严格语义让「客户端传错参数」立即暴露；越界值需自行判定并 400 |
| 分页 `page` / `per_page`，**非法值静默回退默认值**（兼容旧客户端 / 内部看板） | `parseBoundedIntParam` | 宽松语义不打断调用方，同时通过 `[min,max]` 钳制防打爆 |
| 深分页 offset（防内存打爆） | `parseBoundedIntParam`，`max = API_MAX_OFFSET` | offset 上限比 limit 宽（100000），钳制而非报错 |
| 自动补全 / typeahead 的 limit | `parseBoundedIntParam`，`max = AUTOCOMPLETE_MAX_LIMIT` | 上限 100，远小于列表类 1000 |
| 趋势窗口天数 | `parseBoundedIntParam`，`min = API_MIN_TREND_DAYS`、`max = API_MAX_TREND_DAYS` | 天然区间参数，越界钳制即可 |
| 时间戳区间 | `parseBoundedIntParam`，`min = API_MIN_TIMESTAMP`、`max = API_MAX_TIMESTAMP` | 同上 |
| 小数阈值（如 `fuzzyThreshold`、`quality`），非法 → 400 | `parseFloatParamStrict` | 保留小数，且非法可判定 |
| 小数阈值，非法 → 默认值 | `parseBoundedFloatParam` | 保留小数 + 钳制 + 回退 |
| 端点需要「非法 = 400」但参数是整数 | `parseIntParamStrict` | — |
| 端点需要「非法 = 400」但参数是小数 | `parseFloatParamStrict` | — |
| 请求体需要「非法 JSON / 非对象 body → 400」 | `readJsonBody`（§9） | 裸 `await request.json()` 会把客户端错误冒泡成 500；helper 显式区分 `invalid-json` / `invalid-body` |
| **任何**情况下不要用 | `parseInt()` / `parseFloat()` 直接解析 query | 前缀语义会把 `"10abc"` 当 10，绕过全部校验 |

配套约定：

1. **钳制还是报错**是端点契约的一部分，写在 JSDoc / OpenAPI 里；同一端点不要混用两种语义。
2. 需要 `400` 时，判定用 `Number.isNaN(result)`，不要用 `!result`（`0` 是合法值）。
3. 需要 `400` 时，越界单独判定（strict 解析器不钳制），例如 `if (limit < 1 || limit > API_MAX_LIMIT)`。
4. `utils.ts` 的 `parsePaginationParams` 是**旧路径**（`page=abc` 会得到 `NaN`），新端点不要复用它；统一走 `pagination.ts`。
5. 需要 Zod 级别的校验（含多字段、类型转换、枚举）时，用 `validation.ts` 的 schema + `validateQuery` / `withQueryValidation`；只需要单个范围数值参数时，用 `pagination.ts`。

---

## 6. `src/lib/api/user-messages.ts` —— 用户友好错误文案（zh / en）

### 6.1 导出清单

| 导出 | 类型 | 说明 |
| --- | --- | --- |
| `UserError` | interface | `{ message: string; action: string; help?: string }` |
| `SupportedLocale` | type | `'zh' \| 'en'` |
| `getUserFriendlyError(errorType, locale='zh')` | `async` | 返回完整 `UserError`（含 `help`） |
| `getUserFriendlyErrorSync(errorType, locale='zh')` | sync | 返回 `{ message, action }`（**无 `help`**） |
| `getLocaleFromRequest(request)` | sync | 从 `Accept-Language` 头解析 locale |
| `getCustomErrorMessage(errorCode, locale='zh')` | sync | 查自定义错误码，未注册返回 `null` |
| `createUserErrorExtension(errorType, locale='zh')` | `async` | 返回 `{ userMessage, userAction?, userHelp? }` |
| `CUSTOM_ERROR_MESSAGES` | const | 自定义错误码表：`Record<code, Record<'zh'\|'en', UserError>>` |

### 6.2 错误码 → 文案映射规则

映射表 `ERROR_MAPPINGS` 覆盖 `ErrorType` 枚举的 **全部 12 个成员**（枚举定义见 `src/lib/api/error-types.ts`）：

| ErrorType | 枚举值 | zh message | en message |
| --- | --- | --- | --- |
| `VALIDATION` | `VALIDATION_ERROR` | 输入信息有误，请检查后重试 | Invalid input, please check and try again |
| `NOT_FOUND` | `NOT_FOUND` | 请求的资源不存在 | The requested resource was not found |
| `UNAUTHORIZED` | `UNAUTHORIZED` | 请先登录 | Please log in |
| `FORBIDDEN` | `FORBIDDEN` | 您没有权限访问此资源 | You do not have permission to access this resource |
| `RATE_LIMIT` | `RATE_LIMIT_EXCEEDED` | 请求过于频繁，请稍后再试 | Too many requests, please try again later |
| `INTERNAL` | `INTERNAL_ERROR` | 服务器出错了，我们正在修复 | Something went wrong, we're fixing it |
| `BAD_REQUEST` | `BAD_REQUEST` | 请求格式错误 | Invalid request format |
| `SERVICE_UNAVAILABLE` | `SERVICE_UNAVAILABLE` | 服务暂时不可用，请稍后重试 | Service temporarily unavailable, please try again later |
| `REGISTRATION_FAILED` | `REGISTRATION_FAILED` | 注册失败，请重试 | Registration failed, please try again |
| `WEAK_PASSWORD` | `WEAK_PASSWORD` | 密码强度不够，请使用更复杂的密码 | Password is too weak, please use a stronger one |
| `MISSING_TOKEN` | `MISSING_TOKEN` | 认证令牌缺失，请重新登录 | Authentication token missing, please log in again |
| `CONFLICT` | `CONFLICT` | 资源冲突 | Resource conflict |

规则：

- **未知错误码兜底**：不在表内的错误码（不论 sync / async）都返回兜底文案，且**不抛异常**。
  - zh：`message = '发生未知错误'`、`action = '刷新页面'`（async 版额外给 help：`请稍后重试，如果问题持续请联系客服。`）
  - en：`message = 'An unknown error occurred'`、`action = 'Refresh page'`（async 版额外给 help：`Please try again later, or contact support if the issue persists.`）
- **sync 与 async 的 message / action 完全一致**（async 额外多一个 `help` 字段），可直接互相对照回归。
- **两套实现存在「双写」**：`ERROR_MAPPINGS`（async 用）与 `getUserFriendlyErrorSync` 内部的 `messages` 字面量（sync 用）各存一份文案。
  新增错误码时**必须同时改两处**，否则 sync / async 文案会漂移。

### 6.3 zh / en 双语策略

- 每个错误码的 `zh` 与 `en` 文案**必须不相同**（直测逐个断言，防止漏翻译导致两语言返回同一串）。
- 默认 locale 是 **`zh`**（`DEFAULT_LOCALE`），调用方省略 `locale` 参数即走中文。
- locale 参数只接受 `'zh' | 'en'`（TypeScript 层面约束）；运行期传其它值时，`getCustomErrorMessage` 会回退到 `zh` 分支。

### 6.4 locale 解析规则（`getLocaleFromRequest`）

| `Accept-Language` 输入 | 结果 | 说明 |
| --- | --- | --- |
| 缺省 / 空串 | `zh` | 默认兜底 |
| `zh` / `zh-CN` / `ZH-CN` | `zh` | 默认分支 |
| `en` / `en-US` / `EN-US` | `en` | 大小写不敏感 |
| `fr-FR`、`!!!`、`*` 等其它值 | `zh` | 非法值 → 默认 locale |
| `en-US,en;q=0.9,zh;q=0.8` | `en` | 首项即 en |
| `zh;q=0.8,en;q=0.9` | `zh` | ⚠️ **疑似缺陷**：未按 q 值排序，见第 8 节 |

> 实现只做「首项是否以 `en` 开头」判断，**不解析 q 权重**。要按 q 值取最高优先级需自行预处理 `Accept-Language`。

### 6.5 自定义错误码注册方式

`CUSTOM_ERROR_MESSAGES` 是模块内的**常量对象**（运行时只读，导出后不可从外部扩展）。注册新码的做法：

```ts
// src/lib/api/user-messages.ts
export const CUSTOM_ERROR_MESSAGES: Record<string, Record<SupportedLocale, UserError>> = {
  GITHUB_RATE_LIMIT: {
    zh: { message: '…', action: '…', help: '…' },
    en: { message: '…', action: '…', help: '…' },
  },
  MY_NEW_CODE: { /* zh + en 都要齐 */ },
}
```

约定：

- 每个 code **必须同时提供 `zh` 与 `en`**，且 `message` / `action` / `help` 均非空（直测逐个校验）。
- 读取用 `getCustomErrorMessage(code, locale)`：**已注册** → 返回该 locale 的 `UserError`；**未注册** → 返回 `null`（不是 `undefined`），调用方需判空。
- locale 缺失时回退 `customErrors.zh`。

### 6.6 典型接入姿势

```ts
import { getUserFriendlyError, getLocaleFromRequest } from '@/lib/api/user-messages'

export async function POST(request: Request) {
  const locale = getLocaleFromRequest(request)
  const userError = await getUserFriendlyError(ErrorType.RATE_LIMIT, locale)
  return NextResponse.json(
    { success: false, error: userError.message, action: userError.action, help: userError.help },
    { status: 429 }
  )
}
```

需要挂到统一错误响应体时用扩展函数：

```ts
const ext = await createUserErrorExtension(ErrorType.UNAUTHORIZED, locale)
// → { userMessage: '请先登录', userAction: '去登录', userHelp: '…' }（可直接 JSON.stringify）
```

---

## 7. `src/lib/api/api-performance-logger.ts` —— API 性能采样与慢查询告警

### 7.1 导出清单

| 导出 | 类型 | 说明 |
| --- | --- | --- |
| `PERFORMANCE_THRESHOLDS` | const | `{ slow: 500, warning: 1000, critical: 2000 }`（毫秒） |
| `PerformanceMetadata` | interface | `{ requestId, startTime, path, method, query }`；`startTime` 取自 `performance.now()` |
| `PerformanceSummary` | interface | `{ duration, isSlow, isCritical, isWarning }` |
| `logApiPerformance(metadata, statusCode, success)` | fn | 记录一次 API 请求耗时并分级打日志，返回 `PerformanceSummary` |
| `checkSlowQuery(metadata, queryName, queryDuration)` | fn | 判定单条 DB 查询是否超慢阈值（无返回值） |
| `withPerformanceTracking(fn, operationName, metadata)` | fn | 包装任意 async 函数，自动记录耗时指标 |
| `getPerformanceSummary(duration)` | fn | 纯函数：把耗时映射成 `{ level, color, message }` |

### 7.2 阈值常量含义

| 常量 | 值 | 含义 | 触发后果 |
| --- | --- | --- | --- |
| `PERFORMANCE_THRESHOLDS.slow` | `500` ms | 慢请求阈值 | `isSlow = true`；`checkSlowQuery` 判定为慢查询 |
| `PERFORMANCE_THRESHOLDS.warning` | `1000` ms | 警告阈值 | `isWarning = true` |
| `PERFORMANCE_THRESHOLDS.critical` | `2000` ms | 严重阈值 | `isCritical = true`；改用 `logger.error` 记录 |

所有比较均为**严格大于**（`duration > threshold`），正好等于阈值不升级。

### 7.3 记录 API

`logApiPerformance(metadata, statusCode, success)`：

1. `duration = performance.now() - metadata.startTime`。
2. 计算 `isSlow` / `isWarning` / `isCritical` 三个布尔标记。
3. **无论快慢**都会记录一条自定义指标：`recordCustomMetric('api.' + metadata.path, duration, 'api', { method, statusCode, success, requestId })`。
4. 日志分级（**互斥**）：
   - `isCritical` → `logger.error('[API Performance] Critical performance issue detected', …)`
   - 否则 `isSlow` → `logger.warn('[API Performance] Slow request detected', …)`
   - 否则不打日志（快请求不产生噪声）。
5. 返回 `{ duration, isSlow, isCritical, isWarning }`。

`checkSlowQuery(metadata, queryName, queryDuration)`：

- 仅当 `queryDuration > PERFORMANCE_THRESHOLDS.slow` 时动作：
  - `logger.warn('[API Performance] Slow database query detected', { requestId, path, method, queryName, duration: 'xx.xxms', threshold: '500ms' })`
  - `recordCustomMetric('db.query.' + queryName, queryDuration, 'api', { requestId, path })`
- 未超阈值：**完全静默**（无日志、无指标）。

`withPerformanceTracking(fn, operationName, metadata)`：

- 成功 → 记录 `recordCustomMetric('operation.' + operationName, duration, 'api', { requestId, path, success: true })`，透传返回值与全部参数。
- 失败 → 记录同名指标但 `success: false`，并额外带上 `error` 字段（`Error` 取 `.message`，非 `Error` 抛出物用 `String(err)`），**原样重抛**（不吞异常）。

### 7.4 慢查询 / 耗时分级判定规则

`getPerformanceSummary(duration)` 返回 `{ level, color, message }`，判定按**从高到低**短路：

| 条件 | level | color | message 模板 |
| --- | --- | --- | --- |
| `duration > critical (2000)` | `critical` | 🔴 | `Critical performance issue: {n}ms` |
| `duration > warning (1000)` | `slow` | 🟠 | `Slow response: {n}ms` |
| `duration > slow (500)` | `moderate` | 🟡 | `Moderate performance: {n}ms` |
| 其余 | `fast` | 🟢 | `Fast response: {n}ms` |

`{n}` 固定两位小数（`toFixed(2)`）。

### 7.5 summary 字段含义

`PerformanceSummary`（`logApiPerformance` 返回）：

| 字段 | 含义 |
| --- | --- |
| `duration` | 本次请求耗时（毫秒，浮点） |
| `isSlow` | `duration > 500` |
| `isWarning` | `duration > 1000` |
| `isCritical` | `duration > 2000` |

`getPerformanceSummary(duration)` 返回：`level`（四档）、`color`（emoji）、`message`（含耗时的可读描述）。

> ⚠️ 注意命名冲突：`@/lib/monitoring` 里**另有一个**同名 `getPerformanceSummary()`（无参、返回监控聚合摘要）。本模块的这个是**纯函数、必须传 duration**，两者不要混用。

### 7.6 典型接入姿势

```ts
import { performance } from 'perf_hooks'
import { logApiPerformance } from '@/lib/api/api-performance-logger'

export async function GET(request: Request) {
  const startTime = performance.now()
  const metadata = {
    requestId: crypto.randomUUID(),
    startTime,
    path: '/api/example',
    method: 'GET',
    query: {},
  }
  try {
    const data = await doWork()
    logApiPerformance(metadata, 200, true)
    return NextResponse.json({ success: true, data })
  } catch (e) {
    logApiPerformance(metadata, 500, false)
    throw e
  }
}
```

DB 慢查询单独判定：

```ts
const t0 = performance.now()
const rows = await db.query(sql)
checkSlowQuery(metadata, 'selectOrders', performance.now() - t0)
```

包装任意异步操作：

```ts
const wrapped = withPerformanceTracking(loadDashboard, 'loadDashboard', metadata)
```

---

## 8. 疑似产品缺陷（R293-C 实测发现，未修改生产代码）

| # | 位置 | 现象 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| 1 | `user-messages.ts` → `getLocaleFromRequest` | 只判断 `Accept-Language` 首项是否以 `en` 开头，**不解析 q 权重**。`zh;q=0.8,en;q=0.9` 会返回 `zh` 而不是权重更高的 `en` | 客户端显式声明偏好英文时可能拿到中文文案 | 解析 q 值并按权重排序取最高 |
| 2 | `user-messages.ts` → `getUserFriendlyErrorSync` | 文案在 `ERROR_MAPPINGS` 与函数内 `messages` 字面量中**双写**，两份各 12 条 | 新增错误码时容易只改一处 → sync / async 文案漂移 | 抽出单一数据源，sync/async 共用 |
| 3 | `api-performance-logger.ts` → `logApiPerformance` | 指标名为 `api.${metadata.path}`，path 形如 `/api/users` → 实际指标名 `api./api/users`（多一层斜杠） | 指标命名不一致，按路径聚合时需要特判 | 去掉重复斜杠或改用 `api.users` 形式 |
| 4 | `api-performance-logger.ts` → 导出名 | `getPerformanceSummary(duration)` 与 `@/lib/monitoring` 的 `getPerformanceSummary()` 同名不同签名 | 同文件内同时 import 两处会命名冲突 / 误用 | 重命名为 `getPerformanceLevel` 之类 |

---

## 9. `src/lib/api/read-json-body.ts` —— 统一请求体 JSON 读取（R323–R326）

> 归属：R323-C（前端同款工具） / R324-A（后端 helper） / R325-A / R326-A（后端路由全量收敛） / R328-B（跨栈一致性测试） ｜ 最后更新：2026-12-26（R328-C 按实现复核）
> 直测：
> - 后端 `src/lib/api/__tests__/read-json-body.test.ts`（R324-A 新增）→ **30 条用例，全绿**（R328-C 实测）
> - 后端 `src/lib/api/__tests__/read-json-body-parity.test.ts`（R328-B 新增）→ **33 条用例，全绿**（R328-C 实测）
> - 前端 `7zi-frontend/src/app/api/_lib/__tests__/read-json-body.test.ts`（R323-C 新增，R328-B 补齐）→ **38 条用例，全绿**（R328-C 实测）
>
> 后端 + 前端两份 helper 的**源码文本等价**（去注释 / 去任务号后逐行相等）由 R328-B 的 parity 测试固化。

### 9.1 为什么需要它

各 API 路由此前直接 `await request.json()`。客户端发送非法 JSON（如 `not-json`）时，内部 `JSON.parse` 抛 `SyntaxError`，异常冒泡到路由外层 `catch`，被统一兜成 **500（服务端错误）**。但**非法 JSON 属于客户端输入错误，正确语义是 400**。

同类问题还有两类：

1. body 为 `null` / 数组 / 标量时，后续代码解引用 `body.xxx` 抛 `TypeError` → 同样落到 500；
2. 静默吞掉异常的实现（如 `request.json().catch(() => null)`）把非法输入当成「空 body」处理，**掩盖了客户端错误**。

`readJsonBody` 把这三类问题收敛为一个**返回结果对象**的工具函数，由调用方显式决定返回 400 与错误文案。

### 9.2 导出清单

| 导出 | 类型 | 说明 |
| --- | --- | --- |
| `ReadJsonBodyFailureReason` | type | `'invalid-json' \| 'invalid-body'` |
| `ReadJsonBodyResult<T>` | type | `{ ok: true; data: T }` \| `{ ok: false; reason: ReadJsonBodyFailureReason }` |
| `ReadJsonBodyOptions` | interface | `allowArray?` / `allowEmpty?` / `emptyValue?` |
| `INVALID_JSON_MESSAGE` | const | `'Invalid JSON body'` |
| `INVALID_BODY_MESSAGE` | const | `'Invalid request body'` |
| `readJsonBody<T>(request, options?)` | async fn | 主函数 |

### 9.3 签名

```ts
export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  options: ReadJsonBodyOptions = {}
): Promise<ReadJsonBodyResult<T>>
```

`ReadJsonBodyOptions`：

| 选项 | 类型 | 默认 | 语义 |
| --- | --- | --- | --- |
| `allowArray` | `boolean` | `false` | 允许顶层为数组（例如 MCP / JSON-RPC 批量请求）。默认 `false` → 数组视为 `invalid-body` |
| `allowEmpty` | `boolean` | `false` | 允许空 body（空串 / 纯空白）。默认 `false` → 空 body 视为 `invalid-json` |
| `emptyValue` | `Record<string, unknown>` | `{}` | 空 body 时返回的默认值，**配合 `allowEmpty` 使用**；未传时等价于 `{}` |

**实测调用点分布（R328-C 于 2026-12-26 全仓 grep，`src/**` + `7zi-frontend/src/**`，排除 helper 自身与测试文件）**：

| 选项 | 实际使用点数 | 位置 |
| --- | --- | --- |
| `allowEmpty: true` | **1** | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` |
| `allowArray: true` | **1** | `7zi-frontend/src/app/api/mcp/rpc/route.ts` |
| `emptyValue` | **0** | 无任何调用点传该选项；helper 内部默认值 `{}` 已覆盖既有语义 |

> 即：**绝大多数端点既不允许空 body、也不允许顶层数组**，沿用 helper 默认行为
> （空 body → `invalid-json` → 400；顶层数组 → `invalid-body` → 400）；
> 确需放行的端点**显式**声明选项，而非放任默认值。

### 9.4 返回结构与 `reason` 语义

成功：

```ts
{ ok: true, data: <解析后的对象> }
```

失败（**不抛异常**）：

```ts
{ ok: false, reason: 'invalid-json' | 'invalid-body' }
```

| `reason` | 触发条件 | 语义 | 建议 HTTP 状态码 |
| --- | --- | --- | --- |
| `invalid-json` | body 为**空**（空串或纯空白）；或 **JSON 语法非法**；或 `text()` / `json()` 抛错 | 请求体**不是合法 JSON** | **400** |
| `invalid-body` | JSON **合法但顶层不是对象**：`null` / 数字 / 字符串 / 布尔（标量）；或**数组**（未放开 `allowArray` 时） | 请求体形状不符合「JSON 对象」契约 | **400** |

关键点：

- **`invalid-json` 与 `invalid-body` 是两类不同问题**，前者是「语法错」，后者是「形状错」；对外**都是 400**，但错误文案可以不同（`INVALID_JSON_MESSAGE` / `INVALID_BODY_MESSAGE`）。
- helper **不抛异常**、**不决定状态码**：它只负责「把 body 安全地变成对象或失败原因」，状态码与响应体由调用方决定（这保证既有端点的鉴权顺序、状态码语义不受影响）。
- 空 body 在**默认配置**下归入 `invalid-json`（不是 `invalid-body`）。

### 9.5 典型接入姿势

```ts
import { readJsonBody } from '@/lib/api/read-json-body'

export async function POST(request: NextRequest) {
  // ⚠️ 鉴权 / 限流检查必须仍在 body 解析之前（401 / 403 语义不变）
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response

  const parsed = await readJsonBody<Record<string, unknown>>(request)
  if (!parsed.ok) {
    return createValidationError(
      parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
    )
  }
  const body = parsed.data
  // …既有字段校验 / 成功路径逻辑保持不变
}
```

需要允许空 body 的端点：

```ts
const parsed = await readJsonBody(request, { allowEmpty: true, emptyValue: {} })
```

需要允许数组的端点：

```ts
const parsed = await readJsonBody<Item[]>(request, { allowArray: true })
```

### 9.6 与前端同名工具的一致性

后端 `src/lib/api/read-json-body.ts`（R324-A）与前端 `7zi-frontend/src/app/api/_lib/read-json-body.ts`（R323-C）**逐行等价**，**仅文件头注释里的任务编号不同**（`R324-A` / `R323-C`）。两份实现的：

- 导出名与类型完全相同（`readJsonBody` / `ReadJsonBodyResult` / `ReadJsonBodyFailureReason` / `ReadJsonBodyOptions` / `INVALID_JSON_MESSAGE` / `INVALID_BODY_MESSAGE`）；
- `reason` 语义完全相同；
- 选项语义完全相同（`allowEmpty` / `emptyValue` / `allowArray`）；
- **兼容仅实现 `json()` 的 mock 请求对象**（无 `text()` 时走 `json()` 分支，语义一致）。

**R328-C 实测等价性核对（2026-12-26）**：

```bash
$ diff <(grep -v "^\s*\*" src/lib/api/read-json-body.ts | grep -v "^/\*\*" | grep -v "^\s*$" | grep -v "^\s*//") \
       <(grep -v "^\s*\*" 7zi-frontend/src/app/api/_lib/read-json-body.ts | grep -v "^/\*\*" | grep -v "^\s*$" | grep -v "^\s*//")
CODE_IDENTICAL
```

→ 去注释 / 去任务号后**逐行相等**。该等价性由 R328-B 的 `src/lib/api/__tests__/read-json-body-parity.test.ts`（33 例）持续固化。

差异仅在**导入路径**：

| 端 | 导入路径 |
| --- | --- |
| 后端主仓 | `@/lib/api/read-json-body` |
| 前端子应用 | `@/app/api/_lib/read-json-body` |

> ⚠️ 注意（**实现事实，非推测**）：`json()` fallback 分支下**无法区分空 body**（`json()` 抛错即 `invalid-json`），
> 且 **`allowEmpty` / `emptyValue` 在该分支下不生效**（该分支根本不进入空 body 判定）；
> **`allowArray` 在该分支下仍生效**（分支内有显式 `Array.isArray(parsedDirect)` 判定）。
> 仅在传真实 `Request`（有 `text()`）时才会走空 body 分支。

### 9.7 静态门禁

裸 `await request.json()` / `await req.json()` 的回归由 `scripts/audit-api-test-coverage.mjs --check-json-guard` 静态门禁阻断（R326-B）：命中 → exit 1。详见 `CHANGELOG.md` 的 `[未发布] / 2026-12-25` 段落与 `docs/reports/2026-12-25-R326-B-json-guard-gate.md`。

> ✅ **实测状态（R328-C，2026-12-26）**：`node scripts/audit-api-test-coverage.mjs --check-json-guard` → **exit 0，命中 0 条**（扫描 203 个文件 / 跳过 348 个测试文件）。
