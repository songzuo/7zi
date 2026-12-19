# R291-B —— API 工具层直测补齐报告

- 日期：2026-12-19
- 任务：B-1（`src/lib/api/` 工具层直测）+ B-2（契约文档）
- 新增测试文件：`src/lib/api/__tests__/R291-api-utilities.test.ts`
- 新增文档：`docs/API_UTILITIES_CONTRACT.md`
- 报告：本文件

---

## 1. 交付物

| 文件 | 说明 |
| --- | --- |
| `src/lib/api/__tests__/R291-api-utilities.test.ts` | 81 条用例，覆盖 pagination / utils / validation / timeout-wrapper 四个模块 |
| `docs/API_UTILITIES_CONTRACT.md` | 四解析器语义差异表、常量清单、三个模块的公共 API 与边界行为、新增端点选型决策表 |
| `docs/reports/2026-12-19-R291-B-api-utilities-tests.md` | 本报告 |

未改动任何生产代码；未执行任何 git 写操作（提交由主管统一处理）。

---

## 2. 覆盖矩阵

### 2.1 `src/lib/api/pagination.ts`（4 个解析器 + 12 个常量）

| 导出 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `parseBoundedIntParam` | 缺失(undefined/null)、空串、纯空白、非数字、`"10abc"`、`NaN`、`±Infinity` → defaultValue；有限值钳制到 `[min,max]`；小数向零截断（含负数 `-1.9 → -1`）；字符串数字 `"42" → 42`；`limit=0` 语义 | 7 |
| `parseBoundedFloatParam` | 同上的缺失/非法分支；钳制到 `[min,max]`；**不截断**小数；字符串小数保留 | 4 |
| `parseIntParamStrict` | 缺失 → defaultValue；非法 → `NaN`；越界**不钳制**；小数向零截断 | 4 |
| `parseFloatParamStrict` | 缺失 → defaultValue；非法（含 `"0.5abc"`）→ `NaN`；小数保留原值；越界不钳制 | 4 |
| 常量（12 个） | `API_MAX_LIMIT` / `API_MAX_OFFSET` / `API_MIN_LIMIT` / `API_MIN_OFFSET` / `API_MAX_TIMESTAMP` / `API_MIN_TIMESTAMP` / `API_MAX_TREND_DAYS` / `API_MIN_TREND_DAYS` / `API_MAX_BOTTLENECK_LIMIT` / `SEARCH_LIST_MAX_LIMIT` / `SEARCH_LIST_MAX_OFFSET` / `AUTOCOMPLETE_MAX_LIMIT` | 3 |

### 2.2 `src/lib/api/utils.ts`

| 导出 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `validateEmail` | 正常值；缺 `@`、缺点、空串 → false | 2 |
| `validatePasswordStrength` | 全规则通过；过短；缺大写/小写/数字 | 3 |
| `setAuthCookies` | auth_token 属性（httpOnly/strict/path/maxAge=3600）；rememberMe 两种 refresh 有效期；未传 refreshToken 不设 cookie | 4 |
| `clearAuthCookies` | 两个 cookie 均被置空/过期 | 1 |
| `createSuccessResponse` | 默认 200 + data 包装 + timestamp；自定义状态码 | 2 |
| `createPaginatedSuccessResponse` | 自动算 `total_pages`；显式值优先 | 2 |
| `createSimpleSuccessResponse` | 无 data 包装 | 1 |
| `createErrorResponse` | Error.message / 字符串 / 普通对象（code 回填 + `Unknown error` 回退） | 3 |
| `parsePaginationParams` | 默认值；正常值；`page=0`/负数 → 1；`page=abc` → **NaN（现状）**；`per_page` 钳制到 `[1,max]`；自定义 default/max | 5 |

### 2.3 `src/lib/api/validation.ts`

| 导出 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `emailSchema` / `passwordSchema` | 正常 + 各非法组合 | 2 |
| `booleanQuerySchema` | `'true'/'false'/'1'/'0'` 接受；`'invalid'`/`'True'` 拒绝 | 1 |
| `databaseActionSchema` | 枚举内接受；非法/缺失拒绝 | 1 |
| `csrfTokenSchema` | 长度 64 接受；63 拒绝 | 1 |
| `isValidDateString` / `dateStringSchema` | ISO 日期 / datetime（含毫秒、无时区）接受；`2024-13-45`、`2024-02-30`、`T25:00:00Z`、非日期串、空串拒绝 | 3 |
| `resolveGitHubOwner/Repo` + `DEFAULT_GITHUB_*` | 默认值；环境变量覆盖（含 trim） | 2 |
| `ownerRepoSchema` | 缺省套默认；非法字符；`.`/`..` 拒绝 | 2 |
| `GITHUB_OWNER_RE` / `GITHUB_REPO_RE` | 正则直接行为 | 1 |
| `paginationSchema` | 默认 page=1/per_page=20；`page=0`、`per_page=101` 拒绝 | 2 |
| JSON-RPC schema | request / batch / response 三件套 | 3 |
| `successResponseSchema` / `paginatedResponseSchema` | 正常 + 非法 success 字面量 / 坏 timestamp / 坏 items | 2 |
| `validateQuery` | 成功；失败；同名参数聚合成数组 | 3 |
| `validateBody` | 成功 / 失败 | 1 |
| `formatValidationErrors` | path → message 映射 | 1 |
| `withQueryValidation` | 合法 → 透传 data 给 handler；非法 → 400 + 不调用 handler | 2 |

### 2.4 `src/lib/api/timeout-wrapper.ts`

| 导出 | 覆盖点 | 用例数 |
| --- | --- | --- |
| `TimeoutError` | 默认 name / message；自定义消息 | 1 |
| `withTimeout` | 正常返回 + 参数透传；超时抛 `TimeoutError`（消息含 ms）；非超时异常透传 | 3 |
| `withTimeoutPromise` | resolve 原值；超时 reject `TimeoutError` | 2 |
| `withTimeoutApi` | 超时 → 503 / `SERVICE_UNAVAILABLE`；正常路径透传响应 | 2 |
| `withTimeoutDefault` | 正常返回值；非超时异常照常抛出 | 1 |
| `withMeasurement` / `withTimeoutAndMeasurement` | 返回值透传 | 1 |
| `TimeoutPresets` | 6 个预设值 | 1 |

**合计：81 条用例**（要求 ≥30）。

---

## 3. 验证结果

| 验收项 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误（exit 0） |
| 新增用例 | `npx vitest run src/lib/api/__tests__/R291-api-utilities.test.ts` | ✅ 1 file / **81 tests passed** |
| 既有回归 | `npx vitest run src/lib/api/__tests__/pagination.test.ts src/lib/api/__tests__/pagination-contract.test.ts src/lib/api/__tests__/validation.test.ts src/lib/api/__tests__/validation.edge.test.ts` | ✅ 4 files / **300 tests passed**（未破坏既有） |

既有回归明细：

- `pagination.test.ts` — 24 passed
- `pagination-contract.test.ts` — 137 passed
- `validation.test.ts` — 45 passed
- `validation.edge.test.ts` — 94 passed

---

## 4. 编写方法与注意事项

1. **先读源码 + 探针实测，再写断言。** 所有边界行为先用临时探针文件（`__probe*.test.ts`）跑出真实返回值，确认后才落成断言；探针文件已删除，未留在仓库中。
2. **两处「预期之外」的实测结果已按现状锁定，并写进契约文档**：
   - `parseBoundedIntParam('0x10')` → `16`（`Number()` 全串语义，十六进制字面量合法），不是 `defaultValue`。
   - `parsePaginationParams` 在 `?page=abc` 时返回 `page: NaN`（旧路径未做 NaN 兜底）——文档中明确标注「新端点不要复用该函数」。
3. 负数截断断言使用 `min = -100` 的区间，避开 `[min=1, max=100]` 的钳制覆盖。
4. 超时类用例用 `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()`，不引入真实等待。
5. `vi.stubEnv` 用于 GitHub owner/repo 覆盖，测完立即 `vi.unstubAllEnvs()`。
6. 仅使用仓库已有的 `vitest`，**未引入任何新依赖**。
