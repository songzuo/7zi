# API 工具层契约（`src/lib/api/`）

> 归属：R291-B ｜ 最后更新：2026-12-19
> 范围：`src/lib/api/pagination.ts`、`src/lib/api/utils.ts`、`src/lib/api/validation.ts`、`src/lib/api/timeout-wrapper.ts`
> 直测：`src/lib/api/__tests__/R291-api-utilities.test.ts`（81 条用例，全绿）

本文档描述**现状行为**（读源码 + 探针实测得出），用于新增 API 端点时选型。
若实现与本文冲突，以源码为准，并请同步修订本文。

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
| **任何**情况下不要用 | `parseInt()` / `parseFloat()` 直接解析 query | 前缀语义会把 `"10abc"` 当 10，绕过全部校验 |

配套约定：

1. **钳制还是报错**是端点契约的一部分，写在 JSDoc / OpenAPI 里；同一端点不要混用两种语义。
2. 需要 `400` 时，判定用 `Number.isNaN(result)`，不要用 `!result`（`0` 是合法值）。
3. 需要 `400` 时，越界单独判定（strict 解析器不钳制），例如 `if (limit < 1 || limit > API_MAX_LIMIT)`。
4. `utils.ts` 的 `parsePaginationParams` 是**旧路径**（`page=abc` 会得到 `NaN`），新端点不要复用它；统一走 `pagination.ts`。
5. 需要 Zod 级别的校验（含多字段、类型转换、枚举）时，用 `validation.ts` 的 schema + `validateQuery` / `withQueryValidation`；只需要单个范围数值参数时，用 `pagination.ts`。
