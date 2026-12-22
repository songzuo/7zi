# 7zi Project API Endpoints Summary

**Generated**: 2026-03-21
**最后更新**: 2026-12-23 — R309-C 修订：`/api/v1/feedback` 端点条目按最终实现更新（路由层 `requireBearerAuth` + proxy 兜底双保险；空表计数兜底为 0；趋势窗口改为最近 7 个自然日 UTC）。
**Version**: 0.2.0

## Quick Reference

| Endpoint                            | Method              | Description                     | Auth                       |
| ----------------------------------- | ------------------- | ------------------------------- | -------------------------- |
| `/api/status`                       | GET                 | Public status page data         | No                         |
| `/api/health`                       | GET                 | Basic health check              | No                         |
| `/api/health/live`                  | GET                 | Kubernetes liveness probe       | No                         |
| `/api/health/ready`                 | GET                 | Kubernetes readiness probe      | No                         |
| `/api/health/detailed`              | GET                 | Detailed health check           | No                         |
| `/api/csrf-token`                   | GET                 | Generate CSRF token             | No                         |
| `/api/database/health`              | GET, OPTIONS       | Database health stats           | No (CORS-gated)            |
| `/api/database/optimize`            | GET, POST, PUT      | Database health / optimization  | Admin (withAdmin)          |
| `/api/github/commits`               | GET                 | Get repository commits          | Proxy                      |
| `/api/github/issues`                | GET                 | Get repository issues           | Proxy                      |
| `/api/a2a/jsonrpc`                  | POST                | A2A JSON-RPC endpoint           | No                         |
| `/api/auth/me`                      | GET                 | Current authenticated user      | Bearer                     |
| `/api/auth/refresh`                 | POST                | Exchange refresh token          | Body token                  |
| `/api/user/profile`                 | GET, PATCH          | Read / update own profile       | Bearer or Cookie            |
| `/api/search`                       | GET                 | Global search                   | Bearer                     |
| `/api/search/v2`                    | GET, POST           | Advanced search (multi-engine)  | Bearer                     |
| `/api/search/autocomplete`          | GET                 | Search autocomplete suggestions | Bearer                     |
| `/api/search/history`               | GET, POST, DELETE   | Search history                  | Bearer                     |
| `/api/admin/rate-limit/rules`       | GET, POST, OPTIONS  | Manage rate limit rules         | Admin                      |
| `/api/admin/rate-limit/rules/[id]`  | GET, PUT, DELETE    | Single rate limit rule          | Admin                      |
| `/api/admin/rate-limit/statistics`  | GET, OPTIONS        | Rate limit statistics           | Admin                      |
| `/api/admin/security/blacklist`     | GET, POST, OPTIONS  | IP / user / api-key blacklist   | Admin                      |
| `/api/v1/feedback`                  | GET                 | Feedback statistics summary     | Bearer (route + proxy)      |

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

> 以下数字为 R308-B 于 2026-12-22 依源码重新统计：`src/app/api/**/route.ts` 共 **134** 个路由文件，一级模块目录 **44** 个。
> HTTP 方法数按各 `route.ts` 导出的 handler 方法计数（含 `OPTIONS` 预检、`export { GET, ... }` 再导出形式）。
> （R305-C 统计为 133 / 240；差额来自 R307 之后新增的 `/api/v1/feedback` 路由文件。）

- **Total Routes**: 134 route files under `src/app/api/`
- **API Modules**: 44 top-level module directories
- **Total Methods**: 236 exported HTTP handlers（GET 103 / POST 77 / DELETE 26 / PUT 13 / PATCH 9 / OPTIONS 6 / HEAD 2）
- **Protocols**: REST (134 route files), WebSocket (via `/api/ws`), JSON-RPC (1)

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
│   └── feedback/
│       └── route.ts
└── a2a/
    └── jsonrpc/
        └── route.ts
```

> 以上为本文档所覆盖端点的实际文件布局（2026-12-22 核对）。
> `src/app/api/` 下共 44 个一级模块目录、134 个 `route.ts`；本树仅展开与本文档相关的部分。

---

## Documentation

- Full API documentation: [`docs/api/API-DOCUMENTATION.md`](./api/API-DOCUMENTATION.md)
- Authoritative reference: root [`API.md`](../API.md)
- Archived snapshot (2026-04-30): [`docs/API.md`](./API.md) — 以根 `API.md` 为准

**Last updated**: 2026-12-23 (R309-C · /api/v1/feedback 缺陷修复与路由层鉴权修订)
