# R309-C 报告：`/api/v1/feedback` 遗留缺陷修复 + 路由层鉴权 + 测试补齐 + 文档更新

**日期**: 2026-12-23
**执行范围**: DEV_TASKS_20261223_0013_R309.md → R309-C
**仓库**: `/root/.openclaw/workspace`（Next.js 16 + React 19 + TypeScript + Vitest 4.1.12）
**独占范围**: `src/app/api/v1/feedback/**`、`src/types/feedback-summary.ts`、`docs/API-ENDPOINTS.md`、`docs/API.md`

---

## 一、缺陷处理方式一览

| 编号 | 缺陷 | 处理方式 | 落地位置 |
| --- | --- | --- | --- |
| **D1** | 空表时分类计数为 `null`，与类型声明 `Record<string, number>` 不符 | **双保险**：SQL 侧全部 `SUM(CASE ...)` 改为 `COALESCE(SUM(CASE ...), 0)`；JS 侧取值再 `?? 0`（21 个计数字段 + `total`）；行类型声明放宽为 `number \| null` 以反映驱动可能返回 null | `src/app/api/v1/feedback/route.ts` |
| **D2** | 路由顶部 doc comment 写 `GET /api/v1/feedback/summary`，与实际注册路径 `/api/v1/feedback` 不符 | 头部注释与 handler 注释统一改为 `GET /api/v1/feedback`；并补充鉴权与 UTC 口径说明 | `route.ts` 头部 + `GET` doc comment |
| **D3**（R308-B 记为遗留，本轮一并处理） | 趋势窗口混用本地时区 `getDate()` 与 UTC `toISOString()`，凌晨时段窗口整体错位一天 | 新增 `buildUtcDateWindow(days)`，纯 `Date.UTC` 数值偏移，不经本地时区；窗口固定 7 个自然日 | `route.ts` |
| **D4** | 趋势 SQL `ORDER BY date DESC LIMIT 7` 语义偏窄（=「最近 7 个**有数据的日期**」）；`sevenDaysAgo` 死变量 | SQL 改为 `WHERE DATE(created_at) >= ?`（窗口起点，UTC）+ `GROUP BY DATE(created_at)` + `ORDER BY date DESC LIMIT 7`；删除 `sevenDaysAgo` 死变量；趋势数组由 `trendDates.map()` 直接按 UTC 窗口生成 | `route.ts` |
| **D5** | `average_rating` 只挡 `null`，`undefined` 会算出 `NaN`（JSON 序列化成 `null`） | 改用 `Number.isFinite(result.avg_rating)` 判定，`null` / `undefined` / `NaN` / 非数字一律落 `0` | `route.ts` |
| **D6** | 路由本体无鉴权，只靠 `src/proxy.ts` 兜底；被绕过 proxy 直接调用即匿名可读 | 路由层显式 `requireBearerAuth()`（`src/lib/auth/require-bearer.ts`，与 `/api/search/**` 一致），与 proxy 兜底形成**双保险**；鉴权失败时**不访问数据库**（`getDatabaseAsync` 不被调用） | `route.ts` |

### 1.1 D1 修复细节

SQL 侧 21 个聚合列全部改为 `COALESCE(SUM(CASE WHEN … THEN 1 ELSE 0 END), 0)`，
JS 侧再做 `?? 0` 兜底（因为测试桩 / 某些驱动仍可能返回 `null` 或 `undefined`）。
`src/types/feedback-summary.ts` 中 `Record<FeedbackType, number>` 等声明**无需改动即成立**，
只需在注释里固化「计数恒为 number、无数据为 0」的约定。

### 1.2 D3/D4 修复细节（UTC 窗口口径）

```ts
function buildUtcDateWindow(days: number): string[] {
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const window: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    window.push(new Date(todayUtc - i * 86400000).toISOString().split('T')[0])
  }
  return window
}
```

返回升序（最早 → 今天）7 个 UTC 日期；趋势 SQL 以 `windowStart = trendDates[0]` 作
`WHERE DATE(created_at) >= ?` 的参数。SQL 侧 `DATE(created_at)` 本身即 UTC 日期
（`created_at` 由 `datetime('now')` 写入，也是 UTC），两侧口径现已完全一致。

> 原 R308-B 报告 D3 指出 SQL 侧 `DATE(created_at)` 是 UTC、JS 侧 `getDate()` 是本地时区，
> 在 `Asia/Shanghai` 每天 00:00–08:00 会错位一天。本轮虽未在任务单中点名，但属同一处
> 窗口语义，且 D4 要求「统一窗口口径为 UTC」，故一并修掉。

### 1.3 D6 鉴权方案

- 复用 `@/lib/auth/require-bearer` 的 `requireBearerAuth(request)`，**不新造轮子**：
  - 缺失 `Authorization` / 非 `Bearer ` 前缀 / token 为空 → `401` + `{ success: false, error: 'Missing or invalid Authorization header' }`
  - `authenticateToken(token)` 校验失败（验签 / DB 校验 / 用户非 active）→ `401` + `{ success: false, error: 'Invalid or expired token' }`
- 鉴权调用位于 `getDatabaseAsync()` **之前**，失败时直接 `return auth.response`，
  路由不触碰数据库。
- `src/proxy.ts` **未改动**（不在本轮独占范围）：该路径本来就不在 `PUBLIC_API_PATHS` /
  `ROUTE_MANAGED_API_PREFIXES` 内，proxy 的全局兜底继续生效 → 双保险成立。
- 401 响应体用的是 `requireBearerAuth` 原生的 `{ success:false, error: <string> }` 信封，
  与本端点 500 时用的 `createErrorResponse` 的 `{ success:false, error:{type,message,timestamp} }`
  **结构不同**。这是既有 `requireBearerAuth` 全局约定（`/api/search/**` 等同样如此），
  本轮**未改动共享鉴权模块**（越界），故在文档中明确标注。

---

## 二、测试用例数变化

| 文件 | R308-B | R309-C | 变化 |
| --- | --- | --- | --- |
| `__tests__/route.test.ts` | 14 | **19** | +5 |
| `__tests__/empty-table.integration.test.ts` | 4 | **7** | +3 |
| **合计** | **18** | **26** | **+8** |

### 2.1 `route.test.ts` 新增/改写用例

| 用例 | 说明 |
| --- | --- |
| 改写（原用例 10「已知缺陷固化」） | 【R309-C 修复】聚合列为 NULL 时一律兜底为 0（不再是 null）—— 从「固化缺陷」改为「锁定修复后行为」 |
| 新增 | `avg_rating` 为 `undefined`（驱动异常）→ `average_rating` 为 0，不产生 NaN（D5） |
| 新增 | `recent_trend` 的日期按 UTC 自然日计算，不受本地时区影响（D3） |
| 改写（原用例 8） | 趋势 SQL 断言追加：含 `WHERE DATE(created_at) >= ?` 且参数为窗口起点 `utcDateOffset(6)`（D4） |
| 新增 | 无 `Authorization` 头 → 401，且 `getDatabaseAsync` / `queryRows` **未被调用**（D6） |
| 新增 | 非 Bearer 方案（`Basic abc`）→ 401，且 `authenticateToken` 未被调用（D6） |
| 新增 | Bearer token 无效 → 401（`Invalid or expired token`），不查库（D6） |
| 新增 | 有效 Bearer token → 200，且 `authenticateToken` 被以正确 token 调用（D6） |
| 改写（原用例 13） | 原「鉴权现状：路由本体不做鉴权，无 Authorization 也 200」→ 已删除该固化事实，改为上面的 401/200 双分支用例 |

其余用例（响应体形状、字段完整性、枚举键一致性、平均分取整、趋势填充、DB 报错 500、
不泄露 SQL）断言未变，仅**请求构造改为默认带 `Authorization: Bearer <valid-token>`**。

### 2.2 `empty-table.integration.test.ts`（真实 SQLite）新增/改写用例

| 用例 | 说明 |
| --- | --- |
| 改写（原用例 2） | 【修复后基线】真实空表下 SQLite `SUM()` 返回 NULL，但路由已兜底 → 计数为 0 而非 null（并断言 `typeof === 'number'`） |
| 新增 | 【D4】趋势窗口按 UTC 自然日：中间无数据的日期补 0，首尾为 6 天前/今天 |
| 新增 | 【D6】无 `Authorization` 头 → 401，不查询数据库 |
| 新增 | 【D6】无效 token → 401；有效 token → 200 |

原用例 1（空表整体）、用例 3（有数据口径）、用例 4（趋势窗口边界）保留，
日期计算辅助函数改为**纯 UTC**（`Date.UTC` 数值偏移），与路由新口径一致。

### 2.3 桩的边界（重要设计说明）

- **只桩 `@/lib/auth/service` 的 `authenticateToken`**（token 校验这一层外部依赖），
  **不桩 `@/lib/auth/require-bearer` 本身** —— 让**真实的** `requireBearerAuth` 门禁逻辑跑起来；
  若直接 mock 掉 `requireBearerAuth`，401 断言会退化成「自证」（mock 说 false 就是 false）。
  这与 `src/app/api/search/__tests__/search-routes-contract.test.ts` 的做法一致。
- `@/lib/db/index` 的 `getDatabaseAsync`：mock 层桩掉；集成层返回**真实 sqlite 句柄**适配器。
- `@/lib/api/api-logger`：桩掉（避免日志噪音）。
- `@/lib/api/error-handler`：**不桩**，用真实实现验证 500 错误信封。

### 2.4 执行输出

```
$ npx vitest run src/app/api/v1/feedback

 ✓ src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts (7 tests) 85ms
 ✓ src/app/api/v1/feedback/__tests__/route.test.ts (19 tests) 107ms

 Test Files  2 passed (2)
      Tests  26 passed (26)
   Duration  7.98s
```

> 按硬约束：**未跑全量 `vitest`**、**未跑 `tsc --noEmit`**。

---

## 三、文档改动摘要

### 3.1 `docs/API-ENDPOINTS.md`

| 位置 | 改动 |
| --- | --- |
| 头部「最后更新」 | `2026-12-23 — R309-C 修订`：按最终实现更新（双保险鉴权 / 空表兜底 / UTC 自然日窗口） |
| Quick Reference 表 | `/api/v1/feedback` 的 Auth 列：`Bearer (proxy fallback)` → **`Bearer (route + proxy)`** |
| Auth 列图例 | 新增 **Bearer (route + proxy)** 说明：路由层 `requireBearerAuth()` + proxy 兜底双保险；鉴权失败不访问数据库 |
| By Category → `Feedback · Summary` | 端点小节：实现标注「R307-B 引入，R309-C 修订」；鉴权行改为双保险描述；**响应字段表**逐行补充「空表时为 0」「恒为有限数字」「最近 7 个自然日（UTC）」语义 |
| 状态码 | `401` 行改为「鉴权失败（路由层 `requireBearerAuth` 或 proxy 兜底触发）」 |
| 已知缺陷提示 | 原「⚠️ 已知缺陷（R308-B 记录）」改为「✅ R309-C 已修复」两段说明（空表 null + 趋势窗口语义），并指向本报告 |
| 页脚 | `Last updated: 2026-12-23 (R309-C · /api/v1/feedback 缺陷修复与路由层鉴权修订)` |

### 3.2 `docs/API.md`

| 位置 | 改动 |
| --- | --- |
| 头部「最后更新」 | 改为 `2026-12-23 —— R309-C 修订` |
| `## 反馈 API` → `### 获取反馈统计摘要` | 抬头标注「2026-12-22 补充，2026-12-23（R309-C）按最终实现修订」 |
| 同上 · 认证 | 改为**双保险**两段式说明：① 路由层 `requireBearerAuth()`（含缺失/无效 → 401，不查库）；② proxy 兜底（`applyGlobalApiAuth()`，Bearer 或 cookie） |
| 同上 · 响应字段表 | 逐行补充修复后语义（计数空表为 0 / `average_rating` 恒为有限数字 / 趋势为 7 个自然日 UTC） |
| 同上 · 状态码 | `401` 行改为「鉴权失败（路由层或 proxy 触发）」 |
| 同上 · 缺陷提示 | 「⚠️ 已知缺陷」→「✅ R309-C 已修复」两段说明 |

> 沿用 R308-B 的惯例：**未改动 `docs/API.md` 顶部 TOC**（该文件自述为 2026-04-30 归档快照，
> 既有 2026-12-22 补充小节同样未登记进 TOC）。

---

## 四、改动文件清单

| 文件 | 性质 |
| --- | --- |
| `src/app/api/v1/feedback/route.ts` | 缺陷修复 + 鉴权（重写） |
| `src/app/api/v1/feedback/__tests__/route.test.ts` | 测试更新（14 → 19 例） |
| `src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts` | 测试更新（4 → 7 例） |
| `src/types/feedback-summary.ts` | 注释补充（约定固化）；**类型声明本身无需改动**（修复后即成立） |
| `docs/API-ENDPOINTS.md` | 端点条目更新 |
| `docs/API.md` | 端点条目更新 |
| `docs/reports/2026-12-23-R309-C-feedback-defects-and-auth.md` | 本报告（新增） |

> 未执行任何 `git add` / `commit` / `stash` / `checkout --`；未改动独占范围以外的文件。

---

## 五、遗留问题

1. **401 响应体信封与 500 不一致**：`requireBearerAuth` 返回 `{ success:false, error: <string> }`，
   而本端点 500 走 `createErrorResponse` 返回 `{ success:false, error:{type,message,timestamp} }`。
   统一需改共享的 `@/lib/auth/require-bearer`（影响 `/api/search/**`、`/api/backup/**`、
   `/api/analytics/export` 等多个端点）—— **超出本轮独占范围**，未动。
   建议由主管裁决是否单开一轮做「统一错误信封」的重构。
2. **未跑全量 `vitest` / `tsc --noEmit`**（任务硬约束）。新增测试与路由的类型正确性
   仅由 Vitest 转译（esbuild，**不做类型检查**）与运行期行为保证；
   `tsc` 级类型检查需在主管的收口轮次统一跑。
3. **`docs/INDEX.md` 漂移**（R308-B 已记录）：`npm run docs:index:check` 的漂移源于
   `docs/reports/` 下多篇新增报告，非本轮引入；`docs/INDEX.md` 不在独占范围，未修改。
4. **趋势 SQL 的 `LIMIT 7` 保留**：在已加 `WHERE DATE(created_at) >= <窗口起点>` 的前提下，
   `LIMIT 7` 已是冗余保险（窗口内最多 7 个日期），保留以防未来时间戳脏数据。
   若将来放宽为可变窗口天数，需同步调整此处。
5. **鉴权口径的产品确认**：本轮按任务要求直接加了路由层 `requireBearerAuth()`，
   即**匿名不再可读反馈统计**。若产品侧希望「登录用户可读、匿名不可读」以外的口径
   （例如管理员专属），需另行追加 RBAC 判定（可参考 `/api/admin/**` 的 `withAdmin()`）。
