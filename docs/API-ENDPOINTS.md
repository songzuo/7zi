# 7zi Project API Endpoints Summary

**Generated**: 2026-03-21
**最后更新**: 2026-12-23 — R310-C 补齐：新增 **Workflow（15 个路由文件 / 22 个方法）**、**Ratings（3 / 7）**、**Tenants（9 / 14）** 三组端点（Quick Reference + By Category + Auth 图例），并按源码重算 Total Count（137 路由文件 / 43 模块目录 / 241 个导出方法）与 File Structure。
**Version**: 0.3.0

## Quick Reference

| Endpoint                            | Method              | Description                     | Auth                       |
| ----------------------------------- | ------------------- | ------------------------------- | -------------------------- |
| `/api/status`                       | GET                 | Public status page data         | No                         |
| `/api/health`                       | GET, HEAD           | Basic health check              | No                         |
| `/api/health/live`                  | GET                 | Kubernetes liveness probe       | No                         |
| `/api/health/ready`                 | GET                 | Kubernetes readiness probe      | No                         |
| `/api/health/detailed`              | GET                 | Detailed health check           | No                         |
| `/api/csrf-token`                   | GET, POST           | Generate / refresh CSRF token   | No                         |
| `/api/database/health`              | GET, OPTIONS       | Database health stats           | No (CORS-gated)            |
| `/api/database/optimize`            | GET, POST, PUT      | Database health / optimization  | Admin (withAdmin)          |
| `/api/github/commits`               | GET                 | Get repository commits          | Proxy                      |
| `/api/github/issues`                | GET                 | Get repository issues           | Proxy                      |
| `/api/a2a/jsonrpc`                  | POST, OPTIONS       | A2A JSON-RPC endpoint           | No                         |
| `/api/auth/me`                      | GET                 | Current authenticated user      | Bearer                     |
| `/api/auth/refresh`                 | POST                | Exchange refresh token          | Body token                  |
| `/api/user/profile`                 | GET, PATCH          | Read / update own profile       | Bearer or Cookie            |
| `/api/search`                       | GET                 | Global search                   | Bearer                     |
| `/api/search/v2`                    | GET, POST           | Advanced search (multi-engine)  | Bearer                     |
| `/api/search/autocomplete`          | GET                 | Search autocomplete suggestions | Bearer                     |
| `/api/search/history`               | GET, POST, DELETE   | Search history                  | Bearer                     |
| `/api/admin/rate-limit/rules`       | GET, POST, OPTIONS  | Manage rate limit rules         | Admin                      |
| `/api/admin/rate-limit/rules/[id]`  | GET, PUT, DELETE, OPTIONS | Single rate limit rule     | Admin                      |
| `/api/admin/rate-limit/statistics`  | GET, OPTIONS        | Rate limit statistics           | Admin                      |
| `/api/admin/security/blacklist`     | GET, POST, OPTIONS  | IP / user / api-key blacklist   | Admin                      |
| `/api/v1/feedback`                  | GET                 | Feedback statistics summary     | Bearer (route + proxy)      |
| `/api/workflow`                     | GET, POST           | List / create workflows         | Bearer (route + proxy)      |
| `/api/workflow/[id]`                | GET, PUT, DELETE    | Read / update / delete workflow | Bearer (route + proxy)      |
| `/api/workflow/[id]/run`            | POST, GET           | Run workflow / run history      | Bearer (route + proxy)      |
| `/api/workflow/[id]/stream`         | GET                 | SSE live event stream           | Bearer (route + proxy)      |
| `/api/workflow/[id]/executions`     | GET                 | Execution history of a workflow | Bearer (route + proxy)      |
| `/api/workflow/[id]/executions/[execId]`          | GET  | Execution detail              | Bearer (route + proxy)      |
| `/api/workflow/[id]/executions/[execId]/cancel`   | POST | Cancel a running execution     | Bearer (route + proxy)      |
| `/api/workflow/[id]/metrics`        | GET                 | Workflow performance metrics    | Bearer (route + proxy)      |
| `/api/workflow/[id]/history`        | GET                 | Workflow audit trail            | Bearer (route + proxy)      |
| `/api/workflow/[id]/versions`      | GET, POST           | Version list / create version   | Bearer (route + proxy)      |
| `/api/workflow/[id]/versions/[versionId]`         | GET, DELETE | Read / delete a version  | Bearer (route + proxy)      |
| `/api/workflow/[id]/versions/[versionId]/rollback` | POST | Roll back to a version    | Bearer (route + proxy)      |
| `/api/workflow/[id]/versions/compare`             | GET  | Compare two versions    | Bearer (route + proxy)      |
| `/api/workflow/[id]/versions/settings`            | GET, PUT | Version settings       | Bearer (route + proxy)      |
| `/api/workflow/history/export`     | POST                | Export audit logs (CSV/JSON)    | Bearer (route + proxy)      |
| `/api/ratings`                      | GET, POST           | Rating list / create rating     | Bearer (proxy) + optional identity |
| `/api/ratings/[id]`                 | GET, DELETE, PATCH  | Read / delete / update rating   | Bearer (proxy) + optional identity |
| `/api/ratings/[id]/helpful`         | POST                | Vote helpful / not helpful       | Bearer (proxy)              |
| `/api/v1/tenants`                   | GET, POST           | List / create tenants            | Bearer (proxy) + tenant token |
| `/api/v1/tenants/[id]`              | GET, PUT, DELETE    | Read / update / delete tenant    | Bearer (proxy) + tenant token |
| `/api/v1/tenants/[id]/stats`       | GET                 | Tenant statistics                | Bearer (proxy) + tenant token |
| `/api/v1/tenants/[id]/quota`        | GET                 | Tenant quota                     | Bearer (proxy) + tenant token |
| `/api/v1/tenants/login`             | POST                | Tenant login                     | No (public)                  |
| `/api/v1/tenants/invite`            | POST                | Invite member to tenant          | Tenant token (route-managed) |
| `/api/v1/tenants/accept`            | POST                | Accept tenant invitation          | Tenant token (route-managed) |
| `/api/v1/tenants/switch`            | POST                | Switch active tenant              | Tenant token (route-managed) |
| `/api/v1/tenants/transfer`          | POST                | Transfer user across tenants      | Tenant token (route-managed) |

**Note**: Proxy endpoints use server-side GITHUB_TOKEN, no client auth required.
**Note**: Consider adding authentication for A2A endpoint in production.

**Auth 列图例（依据源码核对）**

- **No** — 无鉴权门禁。
- **No (CORS-gated)** — 无鉴权门禁，但**生产环境 CORS fail-closed**：`/api/database/health` 在 `NODE_ENV=production` 时读取
  `CORS_ALLOWED_ORIGINS`（回退 `ALLOWED_ORIGINS`），未配置则所有带 `Origin` 头的跨域请求返回 `403 CORS_ERROR`
  （`reason: CORS_ALLOWED_ORIGINS_NOT_CONFIGURED`）；无 `Origin` 头（curl / 同源 / 服务端探针）放行；
  来源不在白名单时同样 403（`reason: ORIGIN_NOT_ALLOWED`）。非生产环境回落 `CORS_DEV_ORIGINS` / localhost 列表。
  实现见 `src/app/api/database/health/route.ts` 的 `productionCorsGuard()`。
- **Admin (withAdmin)** — `withAdmin()` 门控（`src/lib/auth/middleware-rbac.ts` → `withRole(Role.ADMIN)` → `withUserAuth`）。
  缺失 / 非 Bearer 前缀 / token 长度 < 10 / 验签失败 → `401`；已认证但 RBAC 角色不含 `admin` → `403`；
  角色来自**数据库权限上下文**（`getUserPermissionContext`），查不到时 → `500`。
- **Proxy** — 服务端代持 `GITHUB_TOKEN`。
- **Bearer** — `Authorization: Bearer <JWT>`，缺失/非 Bearer 前缀/token 校验失败 → `401`。
- **Body token** — 鉴权材料在**请求体**（`refreshToken`），不要求 `Authorization` 头；JWT 结构/签名校验失败 → `401`。
- **Bearer or Cookie** — `Authorization: Bearer <JWT>` 优先，缺失时回退 httpOnly 的 `auth_token` cookie；两者都无 → `401`。
- **Admin** — `checkAdminAuth()`（`src/lib/api/admin-auth.ts`）：真实 JWT 验签（签名/issuer/audience/过期）+
  `payload.role === 'admin'` 或 `payload.roles` 含 `admin`；缺失/格式错误/验签失败 → `401`，已认证但非 admin → `403`。
- **Bearer (proxy fallback)** — 路由**自身不做鉴权**，由全局代理 `src/proxy.ts` 的 `applyGlobalApiAuth()` 兜底：
  该路径既不在 `PUBLIC_API_PATHS` 也不在 `ROUTE_MANAGED_API_PREFIXES` 白名单内，故要求
  `Authorization: Bearer <JWT>`（或 `auth_token` / `token` cookie）；缺失/验签失败/token 非 user 类型 → `401`。
  注：非生产环境可用 `X-Debug-Bypass: 1` 绕过（生产忽略）。
- **Bearer (route + proxy)** — **双保险**：路由层显式调用 `requireBearerAuth()`
  （`src/lib/auth/require-bearer.ts`，与 `/api/search/**` 一致；缺失/非 Bearer/token 无效 → `401`，
  且鉴权失败时**不访问数据库**），同时 `src/proxy.ts` 全局代理仍会兜底要求 Bearer。
  即便该路径被绕过 proxy 直接调用（内部调用 / 单测 / 后续调整 matcher），也不会匿名可读。
- **Bearer (proxy)** — 路由层**不做强制鉴权**（或只做「可选身份」软解析），实际门禁来自
  `src/proxy.ts` 的 `applyGlobalApiAuth()`：`/api/ratings/**` 既不在 `PUBLIC_API_PATHS`
  （`src/proxy.ts:268-284`）也不在 `ROUTE_MANAGED_API_PREFIXES`（`src/proxy.ts:289-298`）
  → 兜底要求 `Authorization: Bearer <JWT>`（或 `auth_token` / `token` cookie），
  缺失/验签失败/token `type !== 'user'` → `401`。
  注：非生产环境可用 `X-Debug-Bypass: 1` 绕过（生产忽略）。
- **Bearer (proxy) + optional identity** — 路由层用 `resolveOptionalAuth()`
  （`src/lib/api/optional-auth.ts`）做**可选身份**解析：带 `Authorization: Bearer <JWT>`
  且验签通过 → 取 claims 里的 `sub` 作为 userId、`role/roles` 判定 admin；
  无 token / 验签失败 → 返回匿名身份（`userId: null`），**不抛异常、不阻断请求**。
  但**路由层放行 ≠ 匿名可达**：这些路径不在 proxy 白名单里，`applyGlobalApiAuth()`
  仍会先要求 Bearer → 实际口径是「**必须带 Bearer 才能通过 proxy**；路由层把身份当作可选的，
  鉴权失败时按匿名（`user_id = 'anonymous'`）归集，而不是 401」。
  归属校验用 `canAccessOwnedRecord(recordUserId, identity)`：仅记录归属者本人或
  claims 中的 admin 可写/删；匿名记录（`user_id = 'anonymous'`）**禁止匿名删除**（`403`）。
- **Tenant token (route-managed)** — 路由层用 `tenantAuthMiddleware()`
  （`src/lib/auth/tenant/middleware.ts:163-224`）守门，凭据为**租户感知 JWT**
  （`HS256`，issuer `7zi-api` / audience `7zi-users`，claims 含 `userId` / `tenantId` /
  `permissions`）。凭据提取顺序：`Authorization: Bearer` → `token` cookie → `?token=` query
  （`extractToken()`，`src/lib/auth/tenant/middleware.ts:138-158`）。
  缺失 → `401 AUTHENTICATION_REQUIRED`；验签失败 → `401 INVALID_TOKEN`；
  租户不存在 → `404 TENANT_NOT_FOUND`；租户非 active → `403 TENANT_INACTIVE`。
  这些路径同时被 `src/proxy.ts` 的 `ROUTE_MANAGED_API_PREFIXES` 显式豁免
  （`src/proxy.ts:294-297`）——**proxy 不再重复要求用户 JWT**，由路由自治。
- **Tenant token + permission** — `/api/v1/tenants/**` 的列表 / 单条 / stats / quota 一族
  用 `requirePermission('tenant', 'read'|'write'|'delete')(request)`
  （`src/lib/tenant/middleware.ts:108-185`）+ `requireIdentity(request)`
  （`src/lib/tenant/identity.ts:101-113`）。
  权限判定（`src/lib/tenant/middleware.ts:145-152`）：需 `perm_tenant_<action>`；
  **写类 action**（`create` / `update` / `write` / `edit`）额外接受 `perm_tenant_write` 兜底
  —— 但写权限**不隐含删除权限**（`perm_tenant_write` 不能执行 `tenant:delete`）。
  ⚠️ **已知运行时限制**：`requirePermission` 第一步要求 `request.tenantContext`
  （`src/lib/tenant/middleware.ts:114-119`），而该字段只由 `tenantMiddleware()` 写入 ——
  全仓**没有任何 proxy / 路由调用 `tenantMiddleware`** → 真实请求会先被 `400 TENANT_REQUIRED`
  挡下（详见 `docs/reports/2026-12-23-R309-B-tenants-dead-handler-cleanup.md` 遗留风险 1）。
  兜底：`src/proxy.ts` 的 `applyGlobalApiAuth()` 仍对 `/api/v1/tenants`、`/api/v1/tenants/[id]`
  等路径要求有效 Bearer → 端点不会裸奔。

---

## By Category

### Health & Status (5 endpoints)

- `GET /api/status` - Public status page
- `GET /api/health` - Basic health check
- `GET /api/health/live` - Liveness probe
- `GET /api/health/ready` - Readiness probe
- `GET /api/health/detailed` - Detailed health

### Security (1 endpoint)

- `GET /api/csrf-token` - CSRF token generation

### Database (2 route files / 5 endpoints)

- `GET /api/database/health` - Database stats (无鉴权；生产 CORS fail-closed）
- `OPTIONS /api/database/health` - CORS 预检 (同 CORS 策略)
- `GET /api/database/optimize` - Database health report（**Admin**，`withAdmin`）
- `POST /api/database/optimize` - Run optimization operations（**Admin**，`withAdmin`）
- `PUT /api/database/optimize` - Update pool config（**Admin**，`withAdmin`；仅返回「需重启」提示，不落盘生效）

> ⚠️ 旧文档把 `POST /api/database/optimize` 标为「Auth: No」——已过时。
> R305 起 `GET/POST/PUT` 三个方法统一经 `withAdmin()` 门控（`src/app/api/database/optimize/route.ts`）。

### Auth & User Profile (3 route files / 4 endpoints)

- `GET /api/auth/me` - Current user（Bearer，`withProtectedSecurity` + `withUserAuth`）
- `POST /api/auth/refresh` - Refresh token（body 内 `refreshToken`，JWT 结构校验）
- `GET /api/user/profile` - Read own profile（Bearer 或 `auth_token` cookie）
- `PATCH /api/user/profile` - Update own profile（**仅 `name` / `bio` 可写**）

> R304 加固要点（`src/app/api/user/profile/route.ts`）：
> - 身份来自已验签 token；请求自报的 `user_id`（query 或 body）必须等于 token 主体，否则 `403`（IDOR 防护）。
> - `email` 不可变 → `400`；`id/role/roles/status/permissions/password/metadata` 等字段出现即 `400`（不静默丢弃）。
> - `name` 非空字符串且 ≤ 100 字符；`bio` ≤ 200 字符。
> - `PATCH` 响应体形如 `{ success: true, profile: { id, username, name, email, avatar, bio } }`。

### Search (4 route files / 7 endpoints)

- `GET /api/search` - Global search（Bearer）
- `GET /api/search/v2` - Advanced search, multi-engine（Bearer）
- `POST /api/search/v2` - Advanced search via JSON body（Bearer）
- `GET /api/search/autocomplete` - Autocomplete suggestions（Bearer）
- `GET /api/search/history` - Read history（Bearer）
- `POST /api/search/history` - Add history entry（Bearer）
- `DELETE /api/search/history` - Remove one entry / clear all（Bearer）

> 搜索全部端点使用 `requireBearerAuth()`（`src/lib/auth/require-bearer.ts`），无 `Authorization: Bearer` 头即 `401`。
> 分页/限流参数由 `parseBoundedIntParam` 收口（`src/lib/api/pagination.ts`）：`SEARCH_LIST_MAX_LIMIT=1000`、`SEARCH_LIST_MAX_OFFSET=1000`、`AUTOCOMPLETE_MAX_LIMIT=100`；非法值回落默认值而非 NaN。

### Admin · Rate Limit (3 route files / 6 endpoints)

- `GET /api/admin/rate-limit/rules` - List rules（**Admin**）
- `POST /api/admin/rate-limit/rules` - Create rule（**Admin**，写审计日志 `CREATE_RATE_LIMIT_RULE`）
- `GET /api/admin/rate-limit/rules/[id]` - Get rule（**Admin**）
- `PUT /api/admin/rate-limit/rules/[id]` - Update rule（**Admin**，写审计日志 `UPDATE_RATE_LIMIT_RULE`）
- `DELETE /api/admin/rate-limit/rules/[id]` - Delete rule（**Admin**，写审计日志 `DELETE_RATE_LIMIT_RULE`）
- `GET /api/admin/rate-limit/statistics` - Statistics（**Admin**）

> **鉴权实现（2026-12-22 复核，R305-A 已落地）**：
> - `rules/route.ts`、`rules/[id]/route.ts`、`statistics/route.ts` 与 `admin/security/blacklist/route.ts`
>   **全部统一使用共享 `checkAdminAuth()`**（`src/lib/api/admin-auth.ts`）——真实 JWT 验签（签名 / issuer / audience / 过期）
>   + admin 角色判定（401 / 403 分明）。
> - 根目录 `API.md` 旧稿曾把 `[id]` 与 `statistics` 记为「占位：任意非空 token 即放行（userId 硬编码 'admin'）」——**该描述已过时**。
> - 遗留技术债：`statistics/route.ts` 仍直接访问 `repositories.rateLimitEvents['db']` 裸 db handle 执行 SQL，
>   绕过 repository 层（需改动 `src/lib/rate-limit-dashboard/database.ts`，本轮越界，待主管裁决）。

### Admin · Security (1 route file / 2 endpoints)

- `GET /api/admin/security/blacklist` - List blacklist entries（**Admin**）
- `POST /api/admin/security/blacklist` - Add entry（**Admin**）

> 同样使用 `checkAdminAuth()`（`src/lib/api/admin-auth.ts`），不再是占位实现。

### Feedback · Summary (1 route file / 1 endpoint)

- `GET /api/v1/feedback` - 反馈统计摘要（Bearer，路由层 requireBearerAuth + proxy 兜底双保险）

#### `GET /api/v1/feedback`

| 项 | 说明 |
| --- | --- |
| **方法** | `GET` |
| **路径** | `/api/v1/feedback` |
| **实现** | `src/app/api/v1/feedback/route.ts`（R307-B 引入，R309-C 修订） |
| **类型** | `src/types/feedback-summary.ts` |
| **鉴权** | **双保险**：① 路由层显式 `requireBearerAuth()`（`src/lib/auth/require-bearer.ts`，与 `/api/search/**` 一致）—— 缺失/非 Bearer/token 无效 → `401`，且**鉴权失败时不访问数据库**；② `src/proxy.ts` 全局兜底仍要求 Bearer（或 `auth_token` cookie），缺失/无效 → `401` |
| **Query 参数** | 无（该端点不接受任何 query 参数） |
| **请求体** | 无 |

**响应字段表**（`data.summary`）:

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `total` | `number` | 反馈总数（`COUNT(*)`） |
| `by_type` | `Record<string, number>` | 按类型计数，7 个键：`general` / `bug` / `feature` / `suggestion` / `complaint` / `compliment` / `other`；**空表时为 0 而非 null** |
| `by_status` | `Record<string, number>` | 按状态计数，5 个键：`pending` / `reviewed` / `approved` / `rejected` / `resolved`；空表时为 0 |
| `by_priority` | `Record<string, number>` | 按优先级计数，4 个键：`low` / `medium` / `high` / `urgent`；空表时为 0 |
| `average_rating` | `number` | 平均评分（1-5，保留 1 位小数；无评分时为 `0`；恒为有限数字，不会输出 `NaN`/`null`） |
| `rating_distribution` | `Record<string, number>` | 评分分布，键为 `"1"` ~ `"5"`；空表时为 0 |
| `recent_trend` | `Array<{ date: string; count: number }>` | 最近 **7 个自然日（UTC）** 每日反馈计数，**固定 7 个点**、按日期升序；缺失的日期补 `0`（窗口口径与 SQL `DATE(created_at)` 一致，UTC） |

**JSON 示例**:

```json
{
  "success": true,
  "data": {
    "summary": {
      "total": 10,
      "by_type": {
        "general": 1,
        "bug": 2,
        "feature": 3,
        "suggestion": 4,
        "complaint": 5,
        "compliment": 6,
        "other": 7
      },
      "by_status": {
        "pending": 1,
        "reviewed": 2,
        "approved": 3,
        "rejected": 4,
        "resolved": 5
      },
      "by_priority": {
        "low": 1,
        "medium": 2,
        "high": 3,
        "urgent": 4
      },
      "average_rating": 4.3,
      "rating_distribution": {
        "1": 1,
        "2": 2,
        "3": 3,
        "4": 4,
        "5": 5
      },
      "recent_trend": [
        { "date": "2026-12-16", "count": 0 },
        { "date": "2026-12-17", "count": 1 },
        { "date": "2026-12-18", "count": 0 },
        { "date": "2026-12-19", "count": 2 },
        { "date": "2026-12-20", "count": 0 },
        { "date": "2026-12-21", "count": 0 },
        { "date": "2026-12-22", "count": 3 }
      ]
    }
  },
  "timestamp": "2026-12-22T12:00:00.000Z"
}
```

**状态码**:

- `200 OK` — 统计摘要返回成功
- `401 Unauthorized` — 鉴权失败（路由层 `requireBearerAuth` 或 proxy 兜底触发）：缺失/非 Bearer/token 无效
- `500 Internal Server Error` — 数据库不可用 / SQL 执行失败，错误信封 `{ success: false, error: { type, message, timestamp } }`

> ✅ **R309-C 已修复（原 R308-B 记录的两处缺陷）**：
> 1. 空表时 SQLite `SUM(CASE ...)` 返回 `NULL` → 路由已改为 SQL 侧 `COALESCE(SUM(...), 0)`
>    + JS 侧 `?? 0` 双保险，`by_type` / `by_status` / `by_priority` / `rating_distribution`
>    恒为数字 `0`（与 `src/types/feedback-summary.ts` 的 `number` 声明一致）。
> 2. 趋势 SQL 原为 `ORDER BY date DESC LIMIT 7`（=「最近 7 个**有数据的日期**」）→
>    现改为 `WHERE DATE(created_at) >= <窗口起点>` + `LIMIT 7`，口径为**最近 7 个自然日（UTC）**；
>    路由侧窗口计算统一走 UTC（原 `sevenDaysAgo` 死变量已删除）。
>
> 详见 `docs/reports/2026-12-23-R309-C-feedback-defects-and-auth.md`。

---

### Workflow (15 route files / 22 methods)

工作流定义、运行、版本与执行记录。**全部端点统一走 `requireBearerAuth(request)`**
（`src/lib/auth/require-bearer.ts`）→ 缺失/非 Bearer/token 无效 → `401`，且鉴权失败时
**不访问数据库**；`src/proxy.ts` 的全局兜底同样要求 Bearer（不在 `PUBLIC_API_PATHS`
也不在 `ROUTE_MANAGED_API_PREFIXES`）→ **双保险**。

| 方法 | 路径 | 说明 | 实现 |
| --- | --- | --- | --- |
| GET | `/api/workflow` | 工作流列表 | `src/app/api/workflow/route.ts:86` |
| POST | `/api/workflow` | 创建工作流 | `src/app/api/workflow/route.ts:30` |
| GET | `/api/workflow/[id]` | 工作流详情 | `src/app/api/workflow/[id]/route.ts:94` |
| PUT | `/api/workflow/[id]` | 更新工作流 | `src/app/api/workflow/[id]/route.ts:167` |
| DELETE | `/api/workflow/[id]` | 删除工作流 | `src/app/api/workflow/[id]/route.ts:291` |
| POST | `/api/workflow/[id]/run` | 运行工作流 | `src/app/api/workflow/[id]/run/route.ts:28` |
| GET | `/api/workflow/[id]/run` | 运行历史 | `src/app/api/workflow/[id]/run/route.ts:132` |
| GET | `/api/workflow/[id]/stream` | SSE 实时事件流 | `src/app/api/workflow/[id]/stream/route.ts:27` |
| GET | `/api/workflow/[id]/executions` | 执行历史 | `src/app/api/workflow/[id]/executions/route.ts:20` |
| GET | `/api/workflow/[id]/executions/[execId]` | 执行详情 | `src/app/api/workflow/[id]/executions/[execId]/route.ts:12` |
| POST | `/api/workflow/[id]/executions/[execId]/cancel` | 取消执行 | `src/app/api/workflow/[id]/executions/[execId]/cancel/route.ts:17` |
| GET | `/api/workflow/[id]/metrics` | 性能指标 | `src/app/api/workflow/[id]/metrics/route.ts:16` |
| GET | `/api/workflow/[id]/history` | 审计历史 | `src/app/api/workflow/[id]/history/route.ts:26` |
| GET | `/api/workflow/[id]/versions` | 版本列表 | `src/app/api/workflow/[id]/versions/route.ts:25` |
| POST | `/api/workflow/[id]/versions` | 创建版本 | `src/app/api/workflow/[id]/versions/route.ts:59` |
| GET | `/api/workflow/[id]/versions/[versionId]` | 版本详情 | `src/app/api/workflow/[id]/versions/[versionId]/route.ts:25` |
| DELETE | `/api/workflow/[id]/versions/[versionId]` | 删除版本 | `src/app/api/workflow/[id]/versions/[versionId]/route.ts:47` |
| POST | `/api/workflow/[id]/versions/[versionId]/rollback` | 回滚到指定版本 | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts:23` |
| GET | `/api/workflow/[id]/versions/compare` | 版本对比 | `src/app/api/workflow/[id]/versions/compare/route.ts:25` |
| GET | `/api/workflow/[id]/versions/settings` | 版本设置 | `src/app/api/workflow/[id]/versions/settings/route.ts:24` |
| PUT | `/api/workflow/[id]/versions/settings` | 更新版本设置 | `src/app/api/workflow/[id]/versions/settings/route.ts:42` |
| POST | `/api/workflow/history/export` | 导出审计日志（CSV/JSON） | `src/app/api/workflow/history/export/route.ts:19` |

> **鉴权口径**：全部 22 个方法 = **Bearer (route + proxy)**。
> 逐文件依据（`requireBearerAuth(request)` 的调用行）：
> `workflow/route.ts:31,87`；`workflow/[id]/route.ts:95,168,292`；
> `workflow/[id]/run/route.ts:29,133`；`workflow/[id]/stream/route.ts:31`；
> `workflow/[id]/executions/route.ts:24`；`workflow/[id]/executions/[execId]/route.ts:16`；
> `workflow/[id]/executions/[execId]/cancel/route.ts:21`；`workflow/[id]/metrics/route.ts:20`；
> `workflow/[id]/history/route.ts:27`；`workflow/[id]/versions/route.ts:26,60`；
> `workflow/[id]/versions/[versionId]/route.ts:26,48`；
> `workflow/[id]/versions/[versionId]/rollback/route.ts:24`；
> `workflow/[id]/versions/compare/route.ts:26`；`workflow/[id]/versions/settings/route.ts:25,43`；
> `workflow/history/export/route.ts:20`。
>
> 动态段一律为 Next 15+/16 语义 `params: Promise<{ id: string }>`（`await params`）。

### Ratings (3 route files / 6 methods)

评分 CRUD 与「是否有帮助」投票。路由层用 `resolveOptionalAuth(request)`
（`src/lib/api/optional-auth.ts:27`）解析**可选身份**；但 `/api/ratings/**` 既不在
`src/proxy.ts` 的 `PUBLIC_API_PATHS`（`:268-284`）也不在 `ROUTE_MANAGED_API_PREFIXES`
（`:289-298`）→ **proxy 全局兜底仍要求 Bearer**。

| 方法 | 路径 | 说明 | 实现 |
| --- | --- | --- | --- |
| GET | `/api/ratings` | 评分列表（2 分钟 LRU 缓存 + 统计） | `src/app/api/ratings/route.ts:77` |
| POST | `/api/ratings` | 创建 / 更新评分（同一用户同一目标只留一条） | `src/app/api/ratings/route.ts:251` |
| GET | `/api/ratings/[id]` | 单条评分 | `src/app/api/ratings/[id]/route.ts:9` → `ratings/route.ts:448` (`GET_RATING`) |
| DELETE | `/api/ratings/[id]` | 删除评分（需归属者或 admin） | `src/app/api/ratings/[id]/route.ts:20` → `ratings/route.ts:485` (`DELETE_RATING`) |
| PATCH | `/api/ratings/[id]` | 更新评分（改写为 `POST` 语义并注入 `id`） | `src/app/api/ratings/[id]/route.ts:30` → `ratings/route.ts:251` (`POST`) |
| POST | `/api/ratings/[id]/helpful` | 投票 helpful / not helpful | `src/app/api/ratings/[id]/helpful/route.ts:16` |

> **鉴权口径**：
> - `GET /api/ratings`、`GET /api/ratings/[id]`：**Bearer (proxy)** —— 路由层不解析身份，
>   实际门禁在 `src/proxy.ts` 的 `applyGlobalApiAuth()`（`:329-356`）。
> - `POST /api/ratings`、`DELETE /api/ratings/[id]`、PATCH、`POST /api/ratings/[id]/helpful`：
>   **Bearer (proxy) + optional identity** —— 路由层 `resolveOptionalAuth()`
>   （`ratings/route.ts:310`、`ratings/route.ts:493`、`helpful/route.ts:126`）拿到的身份
>   只用于**归属**（`canAccessOwnedRecord`，`ratings/route.ts:511`）；
>   身份解析失败 → 归入匿名桶 `user_id='anonymous'`，**不是 401**。
>   但 proxy 兜底仍会先要求 Bearer → 实际不带 Bearer 的请求在 proxy 层就被 `401` 挡下。
> - `POST /api/ratings/[id]/helpful`：请求体字段**向后兼容** `helpful` 与 `is_helpful`
>   （两者都给时以 `helpful` 为准，`helpful/route.ts:110-113`）；投票去重落 `helpful_votes` 表，
>   同一 `(rating_id, user_id)` 只保留一票，改票走 `MAX(0, ...)` 防止计数变负
>   （`helpful/route.ts:148-190`）。
> - `DELETE /api/ratings/[id]` 的归属校验：仅记录归属者本人或 claims 中的 admin 可删；
>   匿名记录（`user_id='anonymous'`）禁止匿名删除 → `403`。
> - 反垃圾：`POST /api/ratings` 命中 `detectSpam()`（`ratings/route.ts:316`）→ `401`。

### Tenants · v1 (9 route files / 12 methods)

多租户管理。鉴权分**三种**口径，务必区分：

| 方法 | 路径 | 鉴权口径 | 实现 |
| --- | --- | --- | --- |
| POST | `/api/v1/tenants/login` | **无（公开）** | `src/app/api/v1/tenants/login/route.ts:12` |
| GET | `/api/v1/tenants` | Tenant token + permission（`tenant:read`） | `src/app/api/v1/tenants/route.ts:21`（鉴权 `:24` / `:27`） |
| POST | `/api/v1/tenants` | Tenant token（`requireIdentity`） | `src/app/api/v1/tenants/route.ts:48`（鉴权 `:50`） |
| GET | `/api/v1/tenants/[id]` | Tenant token + permission（`tenant:read`） | `src/app/api/v1/tenants/[id]/route.ts:35`（鉴权 `:40`） |
| PUT | `/api/v1/tenants/[id]` | Tenant token + permission（`tenant:write`） | `src/app/api/v1/tenants/[id]/route.ts:71`（鉴权 `:76` / `:79`） |
| DELETE | `/api/v1/tenants/[id]` | Tenant token + permission（`tenant:delete`） | `src/app/api/v1/tenants/[id]/route.ts:121`（鉴权 `:126` / `:129`） |
| GET | `/api/v1/tenants/[id]/stats` | Tenant token + permission（`tenant:read`） | `src/app/api/v1/tenants/[id]/stats/route.ts:13`（鉴权 `:18`） |
| GET | `/api/v1/tenants/[id]/quota` | Tenant token + permission（`tenant:read`） | `src/app/api/v1/tenants/[id]/quota/route.ts:13`（鉴权 `:18`） |
| POST | `/api/v1/tenants/invite` | Tenant token (route-managed) | `src/app/api/v1/tenants/invite/route.ts:12`（鉴权 `:15`） |
| POST | `/api/v1/tenants/accept` | Bearer（`tenantAuthService.verifyAndGetContext`） | `src/app/api/v1/tenants/accept/route.ts:11`（鉴权 `:30-56`） |
| POST | `/api/v1/tenants/switch` | Tenant token (route-managed) | `src/app/api/v1/tenants/switch/route.ts:11`（鉴权 `:14`） |
| POST | `/api/v1/tenants/transfer` | Tenant token (route-managed) | `src/app/api/v1/tenants/transfer/route.ts:12`（鉴权 `:15`） |

> **鉴权口径逐条依据**：
> - `login` 公开：`src/proxy.ts` 的 `PUBLIC_API_PATHS` 显式包含 `'/api/v1/tenants/login'`
>   （`:278`）→ proxy 不要求任何凭据；路由本身只校验 `email` / `password`（`login/route.ts:16-24`），
>   失败 → `401`（`login/route.ts:34`）。
> - `invite` / `switch` / `transfer`：路由层 `tenantAuthMiddleware(request)`
>   （`invite/route.ts:15`、`switch/route.ts:14`、`transfer/route.ts:15`）守门，
>   且被 `src/proxy.ts` 的 `ROUTE_MANAGED_API_PREFIXES` 显式豁免（`:294-297`）
>   → **proxy 不再重复要求用户 JWT**，由路由自治（凭据可以是 Bearer / `token` cookie / `?token=`）。
> - `accept`：虽在 `ROUTE_MANAGED_API_PREFIXES` 里（`:295`），但路由**自己**要求
>   `Authorization: Bearer`（`accept/route.ts:31-40`）→ 缺失 → `401 UNAUTHORIZED`；
>   token 校验失败 → `401 INVALID_TOKEN`（`accept/route.ts:52`）。
> - `/api/v1/tenants`、`/api/v1/tenants/[id]`、`/[id]/stats`、`/[id]/quota`：
>   `requirePermission('tenant', <action>)(request)`（`src/lib/tenant/middleware.ts:108-182`）
>   + `requireIdentity(request)`（`src/lib/tenant/identity.ts:101-110`）；
>   权限需 `perm_tenant_<action>`（写类 action 额外接受 `perm_tenant_write`；
>   写权限**不隐含**删除权限 —— `src/lib/tenant/middleware.ts:145-152`）。
>   这些路径**不在** `PUBLIC_API_PATHS` / `ROUTE_MANAGED_API_PREFIXES` → `src/proxy.ts`
>   的 `applyGlobalApiAuth()` 兜底要求有效用户 JWT（`type === 'user'`）→ `401`。
>   ⚠️ 已知运行时限制见 Auth 图例「Tenant token + permission」。
> - `[id]` 一族的 `params` 为 **Promise**（Next 15+/16）：`{ params: Promise<{ id: string }> }`
>   （`[id]/route.ts:30`、`stats/route.ts:14`、`quota/route.ts:14`）。

### GitHub Integration (2 endpoints)

- `GET /api/github/commits` - Repository commits
- `GET /api/github/issues` - Repository issues (no PRs)

### A2A Protocol (1 endpoint, 6 methods)

- `POST /api/a2a/jsonrpc` - JSON-RPC 2.0 endpoint
  - `message/send` - Send message to agent
  - `message/stream` - Stream message events
  - `tasks/get` - Get task by ID
  - `tasks/list` - List tasks with filters
  - `tasks/cancel` - Cancel running task
  - `agent/getCard` - Get agent metadata
  - `agent/getExtendedCard` - Get extended agent card

---

## Total Count

> 以下数字为 R310-C 于 2026-12-23 依源码重新统计：`src/app/api/**/route.ts` 共 **137** 个路由文件，一级模块目录 **43** 个
> （不含 `src/app/api/__tests__/` 这个纯测试目录）。
> HTTP 方法数按各 `route.ts` 导出的 handler 方法计数（含 `OPTIONS` 预检、`export { GET, ... }` 再导出形式）。
> （R308-B 统计为 134 / 236；R310-C 差额 **+3 路由文件 / +5 方法** 来自 R309-B 新建的
> `src/app/api/v1/tenants/[id]/route.ts`、`[id]/stats/route.ts`、`[id]/quota/route.ts`；
> 模块目录数 44 → 43 是因为 `__tests__` 目录此前被计入，现按「真实模块目录」口径剔除。）

- **Total Routes**: 137 route files under `src/app/api/`
- **API Modules**: 43 top-level module directories（不含 `__tests__/`）
- **Total Methods**: 241 exported HTTP handlers（GET 106 / POST 77 / DELETE 27 / PUT 14 / PATCH 9 / OPTIONS 6 / HEAD 2）
- **Protocols**: REST (137 route files), WebSocket (via `/api/ws`), JSON-RPC (1)

> **统计口径（可复算）**：
> - 路由文件 = `src/app/api/**/route.ts`（`__tests__` 目录下无 `route.ts`，不影响计数）。
> - 模块目录 = `src/app/api/` 下一级子目录，排除 `__tests__`。
> - 方法数 = 每个 `route.ts` 中 `export (async )?function <VERB>` / `export const <VERB> =` /
>   `export { <VERB>, ... }` 三种形式命中的**去重动词**之和。
> - 本文档**覆盖**的端点为其中一部分（当前覆盖 **50 个路由文件 / 81 个导出方法**，
>   即 137 个路由文件中的 36%），未覆盖部分见 `docs/api/API-DOCUMENTATION.md` 与根 `API.md`。

> **Note**: The project has expanded significantly since v0.1.0. The API now includes modules for:
>
> - Analytics (metrics, export)
> - Backup (jobs, statistics, scheduling)
> - CSP violation reporting
> - Database health & optimization
> - Feedback (notifications, ratings)
> - Health checks (live, ready, detailed)
> - Multimodal (image, audio)
> - Performance metrics
> - RBAC permissions
> - Search functionality
> - Workflow engine (definitions, runs, versions, executions)
> - Ratings & feedback (public optional-identity surface)
> - Multi-tenancy (`/api/v1/tenants/**`)
> - User management
> - Web Vitals
> - WebSocket real-time communication (`/api/ws`)

Full endpoint list available in [API-DOCUMENTATION.md](./api/API-DOCUMENTATION.md) and the
authoritative root reference [`API.md`](../API.md).

> **Note**: the previously linked `docs/API-COMPLETE-REFERENCE.md` does **not** exist in this repo; the
> link was pointing at a non-existent file and has been replaced with the two real references above.

---

## File Structure

```
src/app/api/
├── status/
│   └── route.ts
├── health/
│   ├── route.ts
│   ├── live/
│   │   └── route.ts
│   ├── ready/
│   │   └── route.ts
│   └── detailed/
│       └── route.ts
├── csrf-token/
│   └── route.ts
├── database/
│   ├── health/
│   │   └── route.ts
│   └── optimize/
│       └── route.ts
├── auth/
│   ├── me/
│   │   └── route.ts
│   └── refresh/
│       └── route.ts
├── user/
│   └── profile/
│       └── route.ts
├── search/
│   ├── route.ts
│   ├── params.ts
│   ├── v2/
│   │   └── route.ts
│   ├── autocomplete/
│   │   └── route.ts
│   └── history/
│       └── route.ts
├── admin/
│   ├── rate-limit/
│   │   ├── rules/
│   │   │   ├── route.ts
│   │   │   └── [id]/
│   │   │       └── route.ts
│   │   └── statistics/
│   │       └── route.ts
│   └── security/
│       └── blacklist/
│           └── route.ts
├── github/
│   ├── commits/
│   │   └── route.ts
│   └── issues/
│       └── route.ts
├── v1/
│   ├── feedback/
│   │   └── route.ts
│   └── tenants/
│       ├── route.ts
│       ├── login/
│       │   └── route.ts
│       ├── invite/
│       │   └── route.ts
│       ├── accept/
│       │   └── route.ts
│       ├── switch/
│       │   └── route.ts
│       ├── transfer/
│       │   └── route.ts
│       └── [id]/
│           ├── route.ts
│           ├── stats/
│           │   └── route.ts
│           └── quota/
│               └── route.ts
├── ratings/
│   ├── route.ts
│   └── [id]/
│       ├── route.ts
│       └── helpful/
│           └── route.ts
├── workflow/
│   ├── route.ts
│   ├── history/
│   │   └── export/
│   │       └── route.ts
│   └── [id]/
│       ├── route.ts
│       ├── run/
│       │   └── route.ts
│       ├── stream/
│       │   └── route.ts
│       ├── metrics/
│       │   └── route.ts
│       ├── history/
│       │   └── route.ts
│       ├── executions/
│       │   ├── route.ts
│       │   └── [execId]/
│       │       ├── route.ts
│       │       └── cancel/
│       │           └── route.ts
│       └── versions/
│           ├── route.ts
│           ├── compare/
│           │   └── route.ts
│           ├── settings/
│           │   └── route.ts
│           └── [versionId]/
│               ├── route.ts
│               └── rollback/
│                   └── route.ts
└── a2a/
    └── jsonrpc/
        └── route.ts
```

> 以上为本文档所覆盖端点的实际文件布局（2026-12-23 核对）。
> `src/app/api/` 下共 43 个一级模块目录（不含 `__tests__/`）、137 个 `route.ts`；
> 本树仅展开与本文档相关的部分。

---

## Documentation

- Full API documentation: [`docs/api/API-DOCUMENTATION.md`](./api/API-DOCUMENTATION.md)
- Authoritative reference: root [`API.md`](../API.md)
- Archived snapshot (2026-04-30): [`docs/API.md`](./API.md) — 以根 `API.md` 为准

**Last updated**: 2026-12-23 (R310-C · 补齐 Workflow / Ratings / Tenants 三组端点 + 机器可校验的一致性测试)
