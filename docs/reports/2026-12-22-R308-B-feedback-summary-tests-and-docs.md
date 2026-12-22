# R308-B 报告：`/api/v1/feedback` 反馈统计摘要 API —— 测试补齐 + 文档补录

**日期**: 2026-12-22
**执行范围**: DEV_TASKS_20261222_2013_R308.md → R308-B
**仓库**: `/root/.openclaw/workspace`（Next.js 16 + React 19 + TypeScript + Vitest 4.1.12）

---

## 一、设计说明

### 1.1 被测对象

| 项 | 位置 |
| --- | --- |
| 路由 | `src/app/api/v1/feedback/route.ts`（R307-B 引入，仅 `GET` 导出） |
| 类型 | `src/types/feedback-summary.ts`（`FeedbackSummary` / `FeedbackTrendPoint` / `FeedbackSummaryResponseData`） |
| 枚举来源 | `src/types/feedback.ts`（`FeedbackType` 7 值 / `FeedbackStatus` 5 值 / `FeedbackPriority` 4 值） |
| 表结构 | `src/lib/db/feedback.ts` 的 `feedbacks` DDL（含 `type` / `status` / `priority` / `rating` 的 CHECK 约束） |
| 参考实现 | `src/lib/db/query-optimizations.ts` 的 `getOptimizedFeedbackStats`（同一条大聚合 SQL） |

路由实现形态（读源码确认，测试 mock 严格按此对齐）：

1. `await getDatabaseAsync()` 取 db 句柄；
2. **第一次** `db.queryRows(<大聚合 SQL>)`（**单参数，不传 params 数组**），取 `[0]` 作为聚合行；
   列别名：`total` / `avg_rating` / `type_general`…`type_other` / `status_pending`…`status_resolved` /
   `priority_low`…`priority_urgent` / `rating_1`…`rating_5`；
3. **第二次** `db.queryRows(<趋势 SQL>, [])`（**两参数，第二参数是空数组**），
   SQL 形如 `SELECT DATE(created_at) as date, COUNT(*) as count FROM feedbacks GROUP BY DATE(created_at) ORDER BY date DESC LIMIT 7`，
   返回行字段名 `date` / `count`；
4. `createSuccessResponse({ summary })` → `{ success: true, data: { summary }, timestamp }`。

### 1.2 测试策略（两层互补）

| 文件 | 层次 | 目的 |
| --- | --- | --- |
| `src/app/api/v1/feedback/__tests__/route.test.ts` | 端点契约层（mock DB） | 固化响应结构、字段完整性、枚举键一致性、错误信封、鉴权现状 |
| `src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts` | 真实 SQL 层（真 better-sqlite3 内存库） | 用**真实 SQLite** 验证聚合/趋势口径，并复现空表 `SUM() → NULL` 缺陷 |

**为什么分两层**：mock 层能精确控制每列返回值、稳定断言契约；但它**无法暴露 SQL 语义 bug**
（例如 SQLite 空表时 `SUM(CASE …)` 返回 `NULL`）。集成层用 `src/lib/db/feedback.ts` 的真实 DDL
建内存表，跑真实 SQL，把「路由没做 0 兜底」这一缺陷钉死为可复现事实。

### 1.3 桩的边界

- `@/lib/db/index` 的 `getDatabaseAsync` —— 桩掉（mock 层返回可控 `queryRows`；集成层返回真实 sqlite 句柄的适配器）。
- `@/lib/api/api-logger` —— 桩掉（避免日志噪音 / Sentry 依赖）。
- `@/lib/api/error-handler` —— **不桩**，用真实实现，以验证真实错误信封（`success:false` / `error.type` / `error.message` / `error.timestamp`）。
- `@/types/feedback` —— 真实导入，测试直接比对枚举值，避免枚举漂移被漏掉。

---

## 二、测试清单与输出摘要

### 2.1 `route.test.ts`（14 例）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 1 | 200 + 响应体形状 | `status===200`、`body.success===true`、`body.data.summary` 存在、`summary.total===10` |
| 2 | summary 字段完整 | `by_type` 7 键、`by_status` 5 键、`by_priority` 4 键、`rating_distribution` 键 `"1"~"5"`、取值正确 |
| 3 | 枚举键与 `@/types/feedback` 一致 | 三组键集合分别等于 `Object.values(FeedbackType/Status/Priority)` |
| 4 | average_rating 取整到 1 位 | `avg_rating 4.26 → 4.3` |
| 5 | avg_rating 为 NULL | `average_rating === 0` |
| 6 | recent_trend 形状 | 长度恒为 7、日期**升序**、首尾为 6 天前/今天、无重复 |
| 7 | 趋势计数填充 | SQL 返回的每日 count 落到对应日期，未命中的日期为 0 |
| 8 | 趋势 SQL 形态 | 含 `GROUP BY DATE(created_at)` 与 `LIMIT 7` |
| 9 | 空表（计数显式给 0） | total 0、average_rating 0、四组计数全 0、recent_trend 7 点全 0 |
| 10 | **已知缺陷固化**：SQLite 空表 `SUM()→NULL` | 真实空表语义下 `by_type.general` 等为 `null`（修复前基线） |
| 11 | DB 查询抛错 → 500 | `error.type === 'INTERNAL_ERROR'`、`error.message` 透传、`error.timestamp` 存在 |
| 12 | DB 连接失败 → 500 | `getDatabaseAsync` reject 同样返回 500 错误信封 |
| 13 | 鉴权现状 | 路由本体**不做鉴权**（无 Authorization 也 200）；鉴权由 `src/proxy.ts` 兜底 |
| 14 | 不泄露内部信息 | 500 响应体不含 `SELECT` / `FROM feedbacks` |

### 2.2 `empty-table.integration.test.ts`（4 例，真实 SQLite）

| # | 用例 | 断言要点 |
| --- | --- | --- |
| 1 | 空表整体 | total 0、average_rating 0、recent_trend 7 个补 0 点 |
| 2 | **已确认缺陷复现** | 空表时 `by_type`/`by_status`/`by_priority`/`rating_distribution` 的计数为 `null`（期望是 0） |
| 3 | 有数据口径正确 | 插入 3 条（bug/feature/general，评分 5/3/1，跨今昨两天）→ total 3、分类计数、`AVG=3`、评分分布、趋势按日计数 |
| 4 | 趋势窗口边界 | 30 天前的反馈不计入 `recent_trend`，但仍计入 `total` |

### 2.3 执行输出

```
$ npx vitest run src/app/api/v1/feedback

 ✓ src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts (4 tests) 67ms
 ✓ src/app/api/v1/feedback/__tests__/route.test.ts (14 tests) 94ms

 Test Files  2 passed (2)
      Tests  18 passed (18)
   Duration  4.47s
```

回归（未被本轮改动影响）：

```
$ npx vitest run src/app/api/feedback

 ✓ src/app/api/feedback/__tests__/route.test.ts (27 tests)
 ✓ src/app/api/feedback/__tests__/T988-pagination.test.ts (20 tests)
 ✓ src/app/api/feedback/[id]/__tests__/route.test.ts (17 tests)
 ✓ src/app/api/feedback/__tests__/post-rate-limit.test.ts (2 tests)

 Test Files  4 passed (4)
      Tests  66 passed (66)
```

> 文档校验：`npm run docs:index:check`（`node scripts/gen-docs-index.mjs --check`）**执行了但未通过**：
> 报错为 `docs/INDEX.md 自动区块已漂移`。核查后确认该漂移**与本轮改动无关**（是 `docs/reports/` 下
> 其他 worker 新增的 18 篇报告 + 仓库既有文档文件数变化所致，非本轮新增文件）。
> 由于 `docs/INDEX.md` 不在本轮可改文件白名单内，**未做修改**，原样保留（已确认工作区中该文件与 HEAD 一致）。

---

## 三、文档改动清单

### 3.1 `docs/API-ENDPOINTS.md`

| 位置 | 改动 |
| --- | --- |
| 头部「最后更新」 | 改为 `2026-12-22 — R308-B 文档补录：新增 /api/v1/feedback（反馈统计摘要）端点条目` |
| Quick Reference 表 | 新增一行 `/api/v1/feedback` / `GET` / `Feedback statistics summary` / `Bearer (proxy fallback)` |
| Auth 列图例 | 新增 **Bearer (proxy fallback)** 说明：路由自身不鉴权，由 `src/proxy.ts` 的 `applyGlobalApiAuth()` 兜底，缺失/无效 → 401；并说明 `X-Debug-Bypass` 仅非生产生效 |
| By Category | 新增 `### Feedback · Summary (1 route file / 1 endpoint)` 小节：方法/路径/实现/类型/鉴权/Query 参数表 + 响应字段表 + 完整 JSON 示例 + 状态码 + 已知缺陷提示 |
| Total Count | 依源码重算：route 文件 133 → **134**，handlers 240 → **236**（GET 106→103 / DELETE 29→26 / PATCH 7→9），并注明差额来源 |
| File Structure 树 | 补 `v1/feedback/route.ts` 分支；目录计数注释 133 → 134 |
| 页脚 | `Last updated: 2026-12-22 (R308-B · 反馈统计摘要 API 文档补录)` |

### 3.2 `docs/API.md`

| 位置 | 改动 |
| --- | --- |
| 头部「最后更新」 | 改为 `2026-12-22 —— R308-B 文档补录：新增 /api/v1/feedback（反馈统计摘要）端点小节` |
| `## 反馈 API` 小节末 | 在「删除反馈 (管理员)」之后新增 `### 获取反馈统计摘要`：请求行、认证说明、Query 参数（无）、响应字段表、完整 JSON 示例、状态码、已知缺陷提示。风格与该文件既有小节（数据库运维 API / 管理端小节）一致 |

> 未改动 `docs/API.md` 的目录（TOC）——该文件顶部横幅已声明自身为 **2026-04-30 归档快照**，
> 「后续补充条目按现行实现核对，不表示本归档快照已整体刷新」，既有 2026-12-22 补充小节（数据库运维 API 等）
> 同样未登记进 TOC，故沿用同一惯例，避免自创结构。

### 3.3 新增文件

- `src/app/api/v1/feedback/__tests__/route.test.ts`
- `src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts`
- `docs/reports/2026-12-22-R308-B-feedback-summary-tests-and-docs.md`（本文件）

---

## 四、发现的路由潜在缺陷

> 按任务要求：**未擅自修改路由逻辑**，以下均为记录与验证结论。

### D1（已确认，建议修）— 空表时分类计数返回 `null` 而非 `0`

**位置**: `src/app/api/v1/feedback/route.ts`，聚合 SQL 的 `SUM(CASE WHEN … THEN 1 ELSE 0 END)` 列。

**现象**: SQLite 中 `SUM()` 在**无匹配行**时返回 `NULL`（不是 0）。实测：

```
SELECT COUNT(*) as total, AVG(rating) as avg_rating,
       SUM(CASE WHEN type='bug' THEN 1 ELSE 0 END) as type_bug
FROM feedbacks            -- 空表
→ { total: 0, avg_rating: null, type_bug: null }
```

路由把 `result.type_general` 等**原样**放进 `by_type`，未做 `?? 0` 兜底，
因此空表时 `by_type` / `by_status` / `by_priority` / `rating_distribution` 的值是 `null`。
而 `src/types/feedback-summary.ts` 声明的是 `Record<FeedbackType, number>` —— **类型与实际不符**。

**影响**: 前端做 `count + 1` / 求和会得到 `NaN` 或 `null`；对「计数全为 0」的直觉预期不成立。

**复现**: `src/app/api/v1/feedback/__tests__/empty-table.integration.test.ts` 用例 2（真实 SQLite）。

**建议修复（后续轮次）**: 路由内取值处统一 `?? 0`，例如
`general: result.type_general ?? 0`（21 处）或 SQL 侧改 `SUM(...)` → `COALESCE(SUM(...), 0)`。
**本轮未改**，因为涉及路由主体逻辑而非「一行笔误」，需主管裁决。

### D2（中）— 路由顶部注释与实际路径不符

`route.ts` 头部 doc comment 写 `GET /api/v1/feedback/summary`，但实际注册路径是
`/api/v1/feedback`（`src/app/api/v1/feedback/route.ts`，无 `summary/` 子目录）。
文档中亦无 `/api/v1/feedback/summary`。属注释漂移，一行可改，但本轮按「不擅自改路由」要求仅记录。

### D3（中）— `recent_trend` 的日期口径混用本地时区与 UTC

- SQL 侧：`DATE(created_at)` → **UTC 日期**（`created_at` 由 `datetime('now')` 写入，亦为 UTC）。
- 路由侧：`date.setDate(date.getDate() - i)` 用**本地时区**的 `getDate()`，再 `toISOString().split('T')[0]` → **UTC 日期**。

在本地时区与 UTC 日期不一致的时段（本机 `Asia/Shanghai`，即每天 **00:00–08:00**），
`getDate()` 得到的本地日期比 UTC 日期大 1，导致生成的 7 天窗口整体错位一天：
SQL 统计到的 UTC 日期可能**落不进**窗口（被填成 0），而窗口内某些本地日期没有对应 SQL 行。
本次测试在 20:20（UTC+8）执行，两者恰好同日，故未暴露；凌晨时段可复现。

**建议**: 统一用 UTC 计算窗口（如 `const d = new Date(Date.now() - i * 86400000)` 后取 `toISOString()`）。

### D4（低）— 趋势 SQL 的 `LIMIT 7` 语义偏窄

`ORDER BY date DESC LIMIT 7` 取的是「**最近 7 个有数据的日期**」，而非「最近 7 个自然日」。
当前恰好安全：窗口内最多 7 个日期，且窗口内日期必然比窗口外更新，故不会被挤出；
但如果出现**未来时间戳**的脏数据（> 今天），会挤掉窗口内某一天。
另外 `sevenDaysAgo` 变量在路由中**计算后从未使用**（死代码）。

### D5（低）— `average_rating` 的类型防御不足

`result.avg_rating !== null ? Math.round(result.avg_rating * 10) / 10 : 0`
只挡了 `null`；若驱动返回 `undefined`，`Math.round(undefined * 10)` → `NaN`，会输出 `"average_rating": null`（JSON 序列化 NaN）。
当前 `better-sqlite3` 的 `AVG()` 在无行时返回 `null`，故实际不触发，属健壮性建议。

### D6（低）— 鉴权不在路由层

`/api/v1/feedback` 不在 `src/proxy.ts` 的 `PUBLIC_API_PATHS` 内，也不在 `ROUTE_MANAGED_API_PREFIXES` 内，
因此**经全局代理**会要求 Bearer（或 `auth_token` / `token` cookie），缺失 → 401。
但路由文件本身**无任何鉴权代码**——若该路径被绕过 proxy 直接调用（如内部调用、单测、后续重构调整 matcher），
将变成**无鉴权可读**（统计类数据泄露风险有限，但仍是越权读取面）。
建议后续在路由层加显式 `requireBearerAuth()`（与 `/api/search/**` 一致），形成双保险。

---

## 五、遗留项

1. **D1 空表 `null` 计数**：待主管裁决后修路由（`?? 0` 或 `COALESCE`），修完需同步更新
   `empty-table.integration.test.ts` 用例 2 与 `route.test.ts` 用例 10 的基线断言。
   注意：`src/types/feedback-summary.ts` 目前声明 `Record<…, number>`，修复后类型与实际才一致
   （本轮**未改类型**，因修复未发生）。
2. **D2 注释漂移**、**D4 死代码 `sevenDaysAgo`**：一行级清理，可在下一轮顺手带上。
3. **D3 时区口径**：建议统一到 UTC；改动后 `route.test.ts` 用例 6/7 与集成层用例 3/4 的日期计算方式需同步复核。
4. **D6 路由层鉴权**：需确认「是否允许匿名读反馈统计」的产品口径，再决定是否加 `requireBearerAuth()`。
5. **`docs/INDEX.md` 漂移**：`npm run docs:index:check` 未通过，但漂移源于本轮之外的文件变动，
   需在文档总收口轮次统一 `--write`。
6. **未跑全量 `vitest` / `tsc --noEmit`**（按任务硬约束）；新增两文件类型正确性仅由 Vitest 转译与运行期行为保证。
