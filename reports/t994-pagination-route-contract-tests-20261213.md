# T994 — 路由级分页契约测试（补齐 T989 第 2 项）

- 任务单：`docs/dev-task-20261213-R204-T993-995.md` T994 节
- 日期：2026-12-13
- 结论：**8/8 端点全部可直测，77 例全过，未发现 NaN 泄漏**。仅新增 1 个测试文件，未改任何业务代码/既有测试/`pagination.ts`。

## 改动文件清单

| 文件 | 动作 |
|---|---|
| `src/app/api/__tests__/pagination-routes-contract.test.ts` | 新增（本次唯一改动，77 例） |
| `reports/t994-pagination-route-contract-tests-20261213.md` | 新增（本报告） |

> `git status` 自查：新测试文件为未跟踪 `??`；8 个 `route.ts` 与 `pagination.ts` 的工作区 diff 为 T988 在制品（本任务未触碰）。

## 端点覆盖表

全部直调真实 `GET` handler（`error-handler` 不 mock，走真实实现与响应信封；DB/鉴权/外部边界按各路由 T988 测试模式统一桩）。断言三件套：状态 ∈ {200,400} 且 ≠500；响应文本不含 `NaN`；分页/计数字段递归命中键名白名单后逐一断言「非 null 且 `Number.isFinite`」；各端点另行断言其既有响应结构中的分页路径真实存在。

| # | 端点 | handler | 恶意参数 | 例数 | 结果 |
|---|---|---|---|---|---|
| 1 | `/api/vitals` | `vitalsGET` | `limit=abc/999999/-5/Infinity/10abc`、`offset=abc/-5/999999999`、双非法、`before=abc` | 10 | ✅ 全过 |
| 2 | `/api/tasks` | `tasksGET` | `limit=abc/999999/-5/Infinity/`(空)、`page=abc/-5/999999999/10abc`、双非法 | 10 | ✅ 全过 |
| 3 | `/api/feedback` | `feedbackGET` | `page=abc/999999/10abc`、`per_page=abc/999999/-5/Infinity`、双非法、`rating_min/max=abc`、`rating_min=10abc&rating_max=NaN` | 11 | ✅ 全过 |
| 4 | `/api/ratings` | `ratingsGET` | 同 feedback 参数集 | 11 | ✅ 全过 |
| 5 | `/api/export/jobs` | `exportJobsGET` | `page=abc/999999999/-5/10abc/NaN`、`pageSize=abc/999999/-5/Infinity/NaN`、双非法（另断言 `queryJobs` 入参 page/pageSize 有限） | 9 | ✅ 全过 |
| 6 | `/api/analytics/metrics` | `analyticsGET` | `page=abc/999999999/-5/10abc/NaN`、`limit=abc/999999/-5/Infinity`、双非法 | 10 | ✅ 全过 |
| 7 | `/api/web-vitals` | `webVitalsGET` | `hours=abc/999999/-5/Infinity/NaN/10abc/`(空)`/0` | 8 | ✅ 全过 |
| 8 | `/api/rate-limit/keys` | `rateLimitGET` | `count=abc/999999/-5/Infinity/NaN/10abc/`(空)`/0` | 8 | ✅ 全过 |

合计 **77 例**。

## 恶意参数集（全文件口径）

`abc`、`999999`/`999999999`（超大）、`-5`、`Infinity`、`NaN`、`10abc`（尾随垃圾）、空串、`0`、成对非法（`page=abc&limit=abc` 等）、`before=abc`、`rating_min/max` 非法、`hours` 非法、`count` 非法。覆盖任务单点名的 `limit=abc / limit=999999 / limit=-5 / offset=abc / page=abc / hours=abc / before=abc` 全部七类。

## 实跑输出（真实）

新测试：

```
 RUN  v4.1.12 /root/.openclaw/workspace
 ✓ src/app/api/__tests__/pagination-routes-contract.test.ts (77 tests) 395ms
 Test Files  1 passed (1)
      Tests  77 passed (77)
   Duration  18.04s
```

基线复跑（确认未受影响）：

```
 RUN  v4.1.12 /root/.openclaw/workspace
 ✓ src/lib/api/__tests__/pagination-contract.test.ts (137 tests) 94ms
 Test Files  1 passed (1)
      Tests  137 passed (137)
   Duration  5.20s
```

两项命令均为 `npx vitest run <file>` 于 `/root/.openclaw/workspace` 实跑，无编造。

## 未覆盖项与原因

- **无不可测端点**：任务单点名的 8 个端点全部直测成功。
- 诚实标注两点结构性限制（非失败，为如实记录）：
  1. `/api/rate-limit/keys` 的 `count` 参数在 `route.ts` 中以 `_count` 接收但**不回显进响应**（响应只有 `keys/count(=keys.length)/cursor`），故对该端点只断言状态码、无 NaN、`keys` 为数组、`count/cursor` 有限 —— `count` 入参的钳制正确性靠其 T988 单测断言（不进响应即无法从响应侧观测）。
  2. `/api/web-vitals` 的 `getStats` 结果由 `@/lib/web-vitals-db` 桩提供固定有限数（真实 DB 文件有落盘副作用），但 `hours` 的解析/钳制走路由真实逻辑，响应 `body.data.hours` 断言真实有效。

## 泄漏清单

**未发现真实 NaN 泄漏。** 77 例恶意参数下全部响应状态 200 或 400（analytics 非法参数按既有语义返回真实 400「Invalid pagination parameters」，其余回落默认值 200），响应文本无 `NaN` 字面量，分页/计数字段均为有限数且无 `null` 充数。故无复现请求/响应片段需要登记；如后续 T988/T993 链路改动响应结构，应重跑本文件回归。

## mock 方式说明（一句话版）

借鉴各路由 `T988-pagination.test.ts`：统一 `mockDb` 桩 `@/lib/db/index` 的 `getDatabaseAsync`、`@/lib/db` 的 `getDatabase`+`getDatabaseAsync`（注：feedback/ratings 路由实际从 `@/lib/db` 取 `getDatabaseAsync`，缺此导出时 Vitest alias 会落到错误 mock 上并返回真实 500，补齐后全过——此为本文件踩坑记录，非业务缺陷）、`@/lib/db/connection`（analytics）；鉴权桩 `requireBearerAuth`/`withAuth`/`jwt.verify`/`authMiddleware`；`@/lib/db/query-optimizations`、`@/lib/web-vitals-db`、`@/lib/rate-limiting-gateway`、`CacheManager`、`@sentry/nextjs`、`@/lib/feedback/anti-spam` 均桩；logger/api-logger 静默桩。`error-handler` 与 `pagination.ts` 全真实。

## 遗留项

- 无。本文件为纯新增测试，与 T988 在制品零重叠；建议主管统一提交时将其与 T988 代码/测试分组提交（分组建议见 T995 报告）。
