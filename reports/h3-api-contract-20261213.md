# H3 前后端 API 契约一致性巡检报告

- 日期: 2026-12-13（补跑正式结论版）
- 范围: 只读巡检；未改源码；未输出任何凭据值/连接串/密钥片段（`.env.production` 仅列变量名）
- 工作目录: `/root/.openclaw/workspace`

## 摘要

- 代码端点文件: **114** 个 `src/app/api/**/route.ts`，去重路径 114，HTTP 操作合计约 **203** 个（含 OPTIONS/HEAD）。
- 前端调用扫描: 去重 **158** 处 `/api/*` 字面量调用/引用，初步匹配 85 处；表面不匹配 73 处，剔除 2 处方法检测假阳性（见下）后 **71 处**，其中真正面向用户 UI 的为 **23 处**，其余为 lib 示例/配置/预取/桩代码（见分类）。
- OpenAPI: `docs/api/openapi.yaml` 仅 **19 路径 / 24 操作**，覆盖率约 15/114 路径 ≈ 13%，且含虚假端点（见 §3）。
- 环境变量: 代码严格读取 `process.env.*` **187 个变量名**（清洗后 180）；`.env.example` 51 个、`.env.production.example` 11 个；缺口严重（见 §4）。
- Cron Secret: 全 `src/` 未检出 `CRON_SECRET` / `x-cron-secret` / `vercel-cron` 类校验 —— 无 Cron 鉴权端点（归类为假设#，实际不存在）。

## 1. 端点盘点（114 文件）

鉴权分布（按源码启发式分类，仅类别不报值；`unknown`=未见显式 session/admin/cron 校验，需人工复核是否为公开端点或靠全局中间件）:

| 类别 | 数量 |
|---|---|
| session/token | 49 |
| unknown（公开/未显式鉴权，待复核） | 34 |
| optional-auth | 19 |
| admin | 12 |
| cron-secret | 0 |

> 说明: 方法检测已修正 2 处误报 —— `/api/feedback/{id}` 实际为 GET/PATCH(export{PATCH})/DELETE；`/api/users/settings` 为别名 re-export（GET,PATCH,PUT,POST，指向 `/api/user/settings`）；`/api/workflow/{id}/versions/settings` 为 GET/PUT。故前端 `PATCH /api/feedback/${id}`、`PUT .../versions/settings` 并非方法不匹配。

| 路径 | 方法 | 鉴权类别 | 文件 |
|---|---|---|---|
| `/api/a2a/jsonrpc` | OPTIONS,POST | session/token | `src/app/api/a2a/jsonrpc/route.ts` |
| `/api/a2a/queue` | DELETE,GET,POST | unknown | `src/app/api/a2a/queue/route.ts` |
| `/api/a2a/registry/{id}/heartbeat` | POST | optional-auth | `src/app/api/a2a/registry/[id]/heartbeat/route.ts` |
| `/api/a2a/registry/{id}` | DELETE,GET,PATCH,PUT | unknown | `src/app/api/a2a/registry/[id]/route.ts` |
| `/api/a2a/registry` | GET,POST | unknown | `src/app/api/a2a/registry/route.ts` |
| `/api/admin/rate-limit/rules/{id}` | DELETE,GET,OPTIONS,PUT | optional-auth | `src/app/api/admin/rate-limit/rules/[id]/route.ts` |
| `/api/admin/rate-limit/rules` | GET,OPTIONS,POST | optional-auth | `src/app/api/admin/rate-limit/rules/route.ts` |
| `/api/admin/rate-limit/statistics` | GET,OPTIONS | optional-auth | `src/app/api/admin/rate-limit/statistics/route.ts` |
| `/api/admin/security/blacklist` | GET,OPTIONS,POST | optional-auth | `src/app/api/admin/security/blacklist/route.ts` |
| `/api/analytics/export` | GET,POST | session/token | `src/app/api/analytics/export/route.ts` |
| `/api/analytics/metrics` | GET,POST | session/token | `src/app/api/analytics/metrics/route.ts` |
| `/api/audit/export` | GET | optional-auth | `src/app/api/audit/export/route.ts` |
| `/api/audit/logs/{id}` | GET | session/token | `src/app/api/audit/logs/[id]/route.ts` |
| `/api/audit/logs` | GET | optional-auth | `src/app/api/audit/logs/route.ts` |
| `/api/auth/audit-logs` | GET | optional-auth | `src/app/api/auth/audit-logs/route.ts` |
| `/api/auth/change-password` | POST | session/token | `src/app/api/auth/change-password/route.ts` |
| `/api/auth/login` | POST | optional-auth | `src/app/api/auth/login/route.ts` |
| `/api/auth/logout` | POST | session/token | `src/app/api/auth/logout/route.ts` |
| `/api/auth/me` | GET | unknown | `src/app/api/auth/me/route.ts` |
| `/api/auth/permissions` | GET | optional-auth | `src/app/api/auth/permissions/route.ts` |
| `/api/auth/refresh` | POST | unknown | `src/app/api/auth/refresh/route.ts` |
| `/api/auth/register` | POST | admin | `src/app/api/auth/register/route.ts` |
| `/api/auth/token` | POST | optional-auth | `src/app/api/auth/token/route.ts` |
| `/api/auth/verify` | GET | session/token | `src/app/api/auth/verify/route.ts` |
| `/api/backup/{id}` | DELETE,GET | session/token | `src/app/api/backup/[id]/route.ts` |
| `/api/backup` | GET,POST | session/token | `src/app/api/backup/route.ts` |
| `/api/contact` | POST | unknown | `src/app/api/contact/route.ts` |
| `/api/csp-violation` | GET,POST | unknown | `src/app/api/csp-violation/route.ts` |
| `/api/csrf-token` | GET,POST | unknown | `src/app/api/csrf-token/route.ts` |
| `/api/data/export` | GET,POST | optional-auth | `src/app/api/data/export/route.ts` |
| `/api/data/import` | GET,POST | optional-auth | `src/app/api/data/import/route.ts` |
| `/api/database/health` | GET | unknown | `src/app/api/database/health/route.ts` |
| `/api/database/optimize` | GET,POST,PUT | admin | `src/app/api/database/optimize/route.ts` |
| `/api/demo/task-status` | GET,POST | optional-auth | `src/app/api/demo/task-status/route.ts` |
| `/api/export/async` | POST | unknown | `src/app/api/export/async/route.ts` |
| `/api/export/jobs/{jobId}/download` | GET | unknown | `src/app/api/export/jobs/[jobId]/download/route.ts` |
| `/api/export/jobs/{jobId}` | DELETE,GET | unknown | `src/app/api/export/jobs/[jobId]/route.ts` |
| `/api/export/jobs` | GET | unknown | `src/app/api/export/jobs/route.ts` |
| `/api/export/sync` | GET,POST | unknown | `src/app/api/export/sync/route.ts` |
| `/api/feedback/{id}` | GET,PATCH,DELETE | admin | `src/app/api/feedback/[id]/route.ts` |
| `/api/feedback` | GET,PATCH,POST | optional-auth | `src/app/api/feedback/route.ts` |
| `/api/github/commits` | GET | session/token | `src/app/api/github/commits/route.ts` |
| `/api/github/issues` | GET | session/token | `src/app/api/github/issues/route.ts` |
| `/api/health/detailed` | GET | session/token | `src/app/api/health/detailed/route.ts` |
| `/api/health/live` | GET | unknown | `src/app/api/health/live/route.ts` |
| `/api/health/ready` | GET | unknown | `src/app/api/health/ready/route.ts` |
| `/api/health` | GET,HEAD | unknown | `src/app/api/health/route.ts` |
| `/api/import/{taskId}` | DELETE,GET | session/token | `src/app/api/import/[taskId]/route.ts` |
| `/api/import/preview` | POST | session/token | `src/app/api/import/preview/route.ts` |
| `/api/import` | GET,POST | session/token | `src/app/api/import/route.ts` |
| `/api/metrics/performance` | GET | session/token | `src/app/api/metrics/performance/route.ts` |
| `/api/metrics/prometheus` | GET | session/token | `src/app/api/metrics/prometheus/route.ts` |
| `/api/monitoring/apm` | GET,HEAD | unknown | `src/app/api/monitoring/apm/route.ts` |
| `/api/monitoring/realtime` | GET | unknown | `src/app/api/monitoring/realtime/route.ts` |
| `/api/multimodal/audio` | GET,POST | optional-auth | `src/app/api/multimodal/audio/route.ts` |
| `/api/multimodal/image` | GET,POST | optional-auth | `src/app/api/multimodal/image/route.ts` |
| `/api/performance/alerts` | DELETE,GET,POST,PUT | session/token | `src/app/api/performance/alerts/route.ts` |
| `/api/performance/clear` | POST | admin | `src/app/api/performance/clear/route.ts` |
| `/api/performance/metrics` | DELETE,GET,POST | session/token | `src/app/api/performance/metrics/route.ts` |
| `/api/performance/report` | GET | session/token | `src/app/api/performance/report/route.ts` |
| `/api/projects` | GET,POST | unknown | `src/app/api/projects/route.ts` |
| `/api/rate-limit` | GET,POST | admin | `src/app/api/rate-limit/route.ts` |
| `/api/ratings/{id}/helpful` | POST | unknown | `src/app/api/ratings/[id]/helpful/route.ts` |
| `/api/ratings/{id}` | DELETE,GET,PATCH | unknown | `src/app/api/ratings/[id]/route.ts` |
| `/api/ratings` | GET,POST | optional-auth | `src/app/api/ratings/route.ts` |
| `/api/rbac/permissions` | GET | admin | `src/app/api/rbac/permissions/route.ts` |
| `/api/rbac/roles/{roleId}/permissions` | DELETE,GET,POST | admin | `src/app/api/rbac/roles/[roleId]/permissions/route.ts` |
| `/api/rbac/roles/{roleId}` | DELETE,GET,PUT | admin | `src/app/api/rbac/roles/[roleId]/route.ts` |
| `/api/rbac/roles` | GET,POST | admin | `src/app/api/rbac/roles/route.ts` |
| `/api/rbac/system` | DELETE,GET,POST | admin | `src/app/api/rbac/system/route.ts` |
| `/api/rbac/users/{userId}/permissions` | GET,POST | admin | `src/app/api/rbac/users/[userId]/permissions/route.ts` |
| `/api/rbac/users/{userId}/roles` | DELETE,GET,POST | admin | `src/app/api/rbac/users/[userId]/roles/route.ts` |
| `/api/rca/analyze/{incidentId}` | GET,POST | session/token | `src/app/api/rca/analyze/[incidentId]/route.ts` |
| `/api/rca/knowledge` | DELETE,GET,POST,PUT | session/token | `src/app/api/rca/knowledge/route.ts` |
| `/api/rca/propagation/{incidentId}` | GET,POST | session/token | `src/app/api/rca/propagation/[incidentId]/route.ts` |
| `/api/reports/custom` | POST | session/token | `src/app/api/reports/custom/route.ts` |
| `/api/reports/generate` | GET,POST | session/token | `src/app/api/reports/generate/route.ts` |
| `/api/reports/templates` | GET | session/token | `src/app/api/reports/templates/route.ts` |
| `/api/revalidate` | GET,POST | unknown | `src/app/api/revalidate/route.ts` |
| `/api/search/autocomplete` | GET | session/token | `src/app/api/search/autocomplete/route.ts` |
| `/api/search/history` | DELETE,GET,POST | session/token | `src/app/api/search/history/route.ts` |
| `/api/search` | GET | session/token | `src/app/api/search/route.ts` |
| `/api/search/v2` | GET,POST | session/token | `src/app/api/search/v2/route.ts` |
| `/api/sentry-test` | GET | unknown | `src/app/api/sentry-test/route.ts` |
| `/api/status` | GET | unknown | `src/app/api/status/route.ts` |
| `/api/stream/analytics` | GET | unknown | `src/app/api/stream/analytics/route.ts` |
| `/api/stream/health` | GET | unknown | `src/app/api/stream/health/route.ts` |
| `/api/tasks` | GET,POST | unknown | `src/app/api/tasks/route.ts` |
| `/api/user/preferences` | DELETE,GET,POST,PUT | optional-auth | `src/app/api/user/preferences/route.ts` |
| `/api/user/settings` | GET,PATCH,POST,PUT | session/token | `src/app/api/user/settings/route.ts` |
| `/api/users/settings` | GET,PATCH,PUT,POST | unknown | `src/app/api/users/settings/route.ts` |
| `/api/v1/tenants/accept` | POST | session/token | `src/app/api/v1/tenants/accept/route.ts` |
| `/api/v1/tenants/invite` | POST | unknown | `src/app/api/v1/tenants/invite/route.ts` |
| `/api/v1/tenants/login` | POST | unknown | `src/app/api/v1/tenants/login/route.ts` |
| `/api/v1/tenants` | GET,POST | unknown | `src/app/api/v1/tenants/route.ts` |
| `/api/v1/tenants/switch` | POST | unknown | `src/app/api/v1/tenants/switch/route.ts` |
| `/api/v1/tenants/transfer` | POST | unknown | `src/app/api/v1/tenants/transfer/route.ts` |
| `/api/vitals` | DELETE,GET,POST | session/token | `src/app/api/vitals/route.ts` |
| `/api/web-vitals` | GET,POST | session/token | `src/app/api/web-vitals/route.ts` |
| `/api/workflow/{id}/executions/{execId}/cancel` | POST | session/token | `src/app/api/workflow/[id]/executions/[execId]/cancel/route.ts` |
| `/api/workflow/{id}/executions/{execId}` | GET | session/token | `src/app/api/workflow/[id]/executions/[execId]/route.ts` |
| `/api/workflow/{id}/executions` | GET | session/token | `src/app/api/workflow/[id]/executions/route.ts` |
| `/api/workflow/{id}/history` | GET | session/token | `src/app/api/workflow/[id]/history/route.ts` |
| `/api/workflow/{id}/metrics` | GET | session/token | `src/app/api/workflow/[id]/metrics/route.ts` |
| `/api/workflow/{id}` | DELETE,GET,PUT | session/token | `src/app/api/workflow/[id]/route.ts` |
| `/api/workflow/{id}/run` | GET,POST | session/token | `src/app/api/workflow/[id]/run/route.ts` |
| `/api/workflow/{id}/stream` | GET | session/token | `src/app/api/workflow/[id]/stream/route.ts` |
| `/api/workflow/{id}/versions/{versionId}/rollback` | POST | session/token | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` |
| `/api/workflow/{id}/versions/{versionId}` | DELETE,GET | session/token | `src/app/api/workflow/[id]/versions/[versionId]/route.ts` |
| `/api/workflow/{id}/versions/compare` | GET | session/token | `src/app/api/workflow/[id]/versions/compare/route.ts` |
| `/api/workflow/{id}/versions` | GET,POST | session/token | `src/app/api/workflow/[id]/versions/route.ts` |
| `/api/workflow/{id}/versions/settings` | GET,PUT | session/token | `src/app/api/workflow/[id]/versions/settings/route.ts` |
| `/api/workflow/history/export` | POST | session/token | `src/app/api/workflow/history/export/route.ts` |
| `/api/workflow` | GET,POST | session/token | `src/app/api/workflow/route.ts` |

## 2. 前端调用对齐

方法: 扫描 `src/lib, src/hooks, src/components, src/app, src/context, src/stores` 中 `fetch/axios` 及字符串字面量 `/api/...`（含模板 `${}` 归一化），按路径+方法与上表比对。`?` 表示上下文无法确定方法、且路径本身无端点。

### 2.1 🔴 高严重度 — 真实 UI/页面调用、路径无后端端点（23 处）

| 级别 | 调用点 | 调用 |
|---|---|---|
| HIGH-no-endpoint | `src/hooks/useWebRTCMeeting.ts:137` | ? /api/ws |
| HIGH-no-endpoint | `src/components/PerformanceOptimizer.tsx:228` | ? /api/data |
| HIGH-no-endpoint | `src/components/DataExportPanel.tsx:79` | ? /api/export/tasks |
| HIGH-no-endpoint | `src/components/DataExportPanel.tsx:88` | ? /api/export/projects |
| HIGH-no-endpoint | `src/components/analytics/PageLoadWaterfall.tsx:145` | ? /api/data-${i} |
| HIGH-no-endpoint | `src/components/UserProfile/UserProfile.tsx:52` | GET /api/users/${userId} |
| HIGH-no-endpoint | `src/components/UserProfile/UserProfile.tsx:124` | POST /api/users/${userId}/avatar |
| HIGH-no-endpoint | `src/components/UserProfile/UserProfile.tsx:157` | DELETE /api/users/${userId}/avatar |
| HIGH-no-endpoint | `src/components/UserProfile/UserProfile.tsx:202` | PATCH /api/users/${userId} |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:74` | GET /api/v2/permissions/roles |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:94` | POST /api/v2/permissions/roles |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:111` | PUT /api/v2/permissions/roles/${roleId} |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:129` | DELETE /api/v2/permissions/roles/${roleId} |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:390` | GET /api/v2/permissions |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:421` | POST /api/v2/permissions |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:440` | PUT /api/v2/permissions/${permissionId} |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:458` | DELETE /api/v2/permissions/${permissionId} |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:655` | GET /api/v2/permissions/audit |
| HIGH-no-endpoint | `src/components/permissions/PermissionManagementDashboard.tsx:681` | GET /api/v2/permissions/audit/export |
| HIGH-no-endpoint | `src/app/[locale]/tasks/page.tsx:111` | PATCH /api/issues/${issue.number}/state |
| HIGH-no-endpoint | `src/app/[locale]/tasks/page.tsx:137` | POST /api/issues/${issue.number}/assignees |
| HIGH-no-endpoint | `src/app/[locale]/tasks/page.tsx:157` | POST /api/issues/${issue.number}/labels |
| HIGH-no-endpoint | `src/app/[locale]/tasks/page.tsx:183` | DELETE /api/issues/${issue.number} |

重点:
- `src/components/UserProfile/UserProfile.tsx` 整体指向不存在的 `/api/users/${userId}` 系列（GET/POST avatar/DELETE avatar/PATCH）——该组件若被引用将全部 404；后端仅有 `/api/users/settings` 别名与 `/api/user/settings`。建议实现端点或改指 `/api/auth/me` + settings。
- `src/components/permissions/PermissionManagementDashboard.tsx` 使用 `/api/v2/permissions*` 系列，后端实际为 `/api/rbac/*` —— 整页契约错位，需改路径或新增 v2 兼容层。
- `src/app/[locale]/tasks/page.tsx` 使用 `/api/issues/*`，后端无此端点（仅 `/api/tasks`、`/api/github/issues`）。

### 2.2 🟠 中严重度 — lib 层示例/配置/预取/桩中的幽灵路径（48 处，易误导后续开发引用）

| 调用点 | 调用 |
|---|---|
| `src/lib/prefetch/predictive-prefetcher.ts:400` | ? /api/dashboard/stats |
| `src/lib/prefetch/resource-prefetcher.ts:479` | ? /api/featured-content |
| `src/lib/prefetch/resource-prefetcher.ts:484` | ? /api/dashboard/stats |
| `src/lib/prefetch/route-prefetcher.ts:42` | ? /api/dashboard/stats |
| `src/lib/websocket/server.ts:259` | ? /api/ws |
| `src/lib/rate-limit/config-manager.ts:271` | ? /api/auth/forgot-password |
| `src/lib/rate-limit/config-manager.ts:275` | ? /api/auth/reset-password |
| `src/lib/rate-limit/config-manager.ts:281` | ? /api/payments/ |
| `src/lib/rate-limit/config-manager.ts:285` | ? /api/withdrawals/ |
| `src/lib/rate-limit/config-manager.ts:291` | ? /api/export/ |
| `src/lib/rate-limit/config-manager.ts:297` | ? /api/batch/ |
| `src/lib/rate-limit/config-manager.ts:303` | ? /api/upload/ |
| `src/lib/rate-limit/config-manager.ts:309` | ? /api/public/ |
| `src/lib/observability/index.ts:20` | GET /api/users |
| `src/lib/security/headers.ts:187` | ? /api/security/csp-report |
| `src/lib/utils/perf.ts:18` | ? /api/image |
| `src/lib/api/error-logger.ts:18` | GET /api/users |
| `src/lib/api/timeout-wrapper.ts:12` | GET /api/data |
| `src/lib/api/timeout-wrapper.ts:41` | GET /api/data |
| `src/lib/api/timeout-wrapper.ts:121` | GET /api/data |
| `src/lib/api/timeout-wrapper.ts:210` | GET /api/data |
| `src/lib/api/retry-decorator.ts:138` | GET /api/data/${id} |
| `src/lib/api/error-middleware.ts:33` | ? /api/users |
| `src/lib/api/error-middleware.ts:102` | ? /api/sensitive |
| `src/lib/middleware/brute-force-protection.ts:72` | ? /api/auth/reset-password |
| `src/lib/middleware/monitoring-wrapper.ts:287` | ? /api/auth |
| `src/lib/notifications/store.ts:229` | GET /api/notifications |
| `src/lib/notifications/store.ts:269` | POST /api/notifications |
| `src/lib/sse/hooks.ts:151` | ? /api/health/stream |
| `src/lib/prefetch/hooks/use-predictive-prefetch.ts:328` | ? /api/dashboard/stats |
| `src/lib/prefetch/hooks/use-prefetch.ts:296` | ? /api/dashboard/stats |
| `src/lib/prefetch/hooks/use-resource-hint.ts:414` | ? /api/dashboard/stats |
| `src/lib/rate-limit/examples/api-route-integration.ts:298` | ? /api/auth/forgot-password |
| `src/lib/rate-limit/examples/api-route-integration.ts:299` | ? /api/payments/ |
| `src/lib/rate-limit/examples/api-route-integration.ts:300` | ? /api/withdrawals/ |
| `src/lib/rate-limit/examples/api-route-integration.ts:301` | ? /api/public/ |
| `src/lib/performance/root-cause-analysis/analyzer.ts:57` | GET /api/users |
| `src/lib/performance/root-cause-analysis/__mocks__/api-tracker.ts:26` | GET /api/users |
| `src/lib/export/queue/export-queue.ts:462` | ? /api/exports/${exportJob.id}/download |
| `src/lib/message-queue/api/rest-api.ts:129` | ? /api/queues |
| `src/lib/message-queue/api/rest-api.ts:138` | ? /api/queues |
| `src/lib/message-queue/api/rest-api.ts:271` | ? /api/consumers |
| `src/lib/message-queue/api/rest-api.ts:283` | ? /api/consumers |
| `src/lib/message-queue/api/rest-api.ts:313` | ? /api/monitor/report |
| `src/lib/message-queue/api/rest-api.ts:322` | ? /api/broker/stats |
| `src/lib/api/errors/middleware.ts:8` | ? /api/users |
| `src/lib/api/errors/middleware.ts:56` | ? /api/users |
| `src/lib/api/errors/middleware.ts:162` | ? /api/users/me |

归类: 预取提示（`/api/dashboard/stats`, `/api/featured-content`）、限流配置示例键（`/api/payments/`, `/api/withdrawals/` 等仅为匹配规则字符串）、错误处理示例（`/api/users`, `/api/data`）、消息队列 REST 桩（`/api/queues`, `/api/consumers`）、通知 store（`/api/notifications` —— 无后端端点，属真实功能缺口，建议核查该 store 是否在用）、导出队列旧路径（`/api/exports/...`，现端点为 `/api/export/jobs/...`，单复数不一致）、SSE/WS（`/api/health/stream`, `/api/ws` 非 Next route，属外部服务，须在文档注明）。

### 2.3 方法不匹配
修正假阳性后 **0 处** 确认的方法不匹配（原 2 处已澄清，见 §1 注）。

## 3. OpenAPI 覆盖差异 (`docs/api/openapi.yaml`)

- OpenAPI 路径 19 个、操作 24 个；代码路径 114 个。
- **仅代码有、OpenAPI 缺失（99）**: `/a2a/jsonrpc`, `/a2a/queue`, `/a2a/registry`, `/a2a/registry/{id}`, `/a2a/registry/{id}/heartbeat`, `/admin/rate-limit/rules`, `/admin/rate-limit/rules/{id}`, `/admin/rate-limit/statistics`, `/admin/security/blacklist`, `/analytics/export`, `/analytics/metrics`, `/audit/export`, `/audit/logs`, `/audit/logs/{id}`, `/auth/audit-logs`, `/auth/change-password`, `/auth/permissions`, `/backup`, `/backup/{id}`, `/contact`, `/csp-violation`, `/csrf-token`, `/data/export`, `/data/import`, `/database/health`, `/database/optimize`, `/demo/task-status`, `/export/async`, `/export/jobs`, `/export/jobs/{jobId}`, `/export/jobs/{jobId}/download`, `/export/sync`, `/feedback`, `/feedback/{id}`, `/github/commits`, `/github/issues`, `/import`, `/import/preview`, `/import/{taskId}`, `/metrics/performance`, `/metrics/prometheus`, `/monitoring/apm`, `/monitoring/realtime`, `/multimodal/audio`, `/multimodal/image`, `/performance/alerts`, `/performance/clear`, `/performance/metrics`, `/performance/report`, `/rate-limit`, `/ratings`, `/ratings/{id}`, `/ratings/{id}/helpful`, `/rbac/permissions`, `/rbac/roles`, `/rbac/roles/{roleId}`, `/rbac/roles/{roleId}/permissions`, `/rbac/system`, `/rbac/users/{userId}/permissions`, `/rbac/users/{userId}/roles`, `/rca/analyze/{incidentId}`, `/rca/knowledge`, `/rca/propagation/{incidentId}`, `/reports/custom`, `/reports/generate`, `/reports/templates`, `/revalidate`, `/search`, `/search/autocomplete`, `/search/history`, `/search/v2`, `/sentry-test`, `/stream/analytics`, `/stream/health`, `/user/settings`, `/users/settings`, `/v1/tenants`, `/v1/tenants/accept`, `/v1/tenants/invite`, `/v1/tenants/login`, `/v1/tenants/switch`, `/v1/tenants/transfer`, `/vitals`, `/web-vitals`, `/workflow`, `/workflow/history/export`, `/workflow/{id}`, `/workflow/{id}/executions`, `/workflow/{id}/executions/{execId}`, `/workflow/{id}/executions/{execId}/cancel`, `/workflow/{id}/history`, `/workflow/{id}/metrics`, `/workflow/{id}/run`, `/workflow/{id}/stream`, `/workflow/{id}/versions`, `/workflow/{id}/versions/compare`, `/workflow/{id}/versions/settings`, `/workflow/{id}/versions/{versionId}`, `/workflow/{id}/versions/{versionId}/rollback`
- **仅 OpenAPI 有、代码无端点（4）**: `/orders`, `/orders/{orderId}`, `/payments`, `/payments/{paymentId}` —— `/orders`, `/payments` 系列为虚构端点，应删除或标注规划中。
- 结论: OpenAPI 已严重滞后（覆盖约 13%），不可作为契约权威；建议以代码扫描生成或人工按 §1 清单补齐，至少覆盖 auth/health/user/feedback/rbac/workflow。

## 4. 环境变量契约（只报变量名）

口径: 代码 = `src/**/*.(ts|tsx|js|jsx)` 中 `process.env.<NAME>` / `process.env['<NAME>']`（187 个，剔除 `KEY,X,SLACK_,npm_package_version,CI,NODE_ENV,PORT` 等噪声后 180 个）；`.env.example` 51 个，`.env.production.example` 11 个，`.env.production` 仅变量名 6 个。

### 4.1 `.env.production` 实际变量名清单（不含值）
`HOSTNAME`, `NEXT_PUBLIC_GITHUB_OWNER`, `NEXT_PUBLIC_GITHUB_REPO`, `NEXT_PUBLIC_PLAUSIBLE_ID`, `NODE_ENV`, `PORT`

### 4.2 🔴 代码读取但 `.env.example` 未声明（144 个）
`A2A_AGENT_ID`, `A2A_API_KEY`, `A2A_API_KEYS`, `A2A_BASE_URL`, `AGENT_ENCRYPTION_SECRET`, `ALERT_EMAIL_RECIPIENTS`, `ALLOWED_ORIGINS`, `API_KEY`, `APP_VERSION`, `AUDIT_LOG_ASYNC_WRITE`, `AUDIT_LOG_BATCH_INTERVAL`, `AUDIT_LOG_BATCH_SIZE`, `AUDIT_LOG_COMPRESSION_ENABLED`, `AUDIT_LOG_ENABLED`, `AUDIT_LOG_FILE_PATH`, `AUDIT_LOG_MAX_FILE_SIZE`, `AUDIT_LOG_MAX_LOGS`, `AUDIT_LOG_MEMORY_MAX_EVENTS`, `AUDIT_LOG_RETENTION_DAYS`, `AUDIT_LOG_SIGNING_KEY`, `AUDIT_LOG_STORAGE_TYPE`, `AUTO_INIT_CACHE`, `BACKUP_DIR`, `BAILIAN_API_KEY`, `BAILIAN_ENDPOINT`, `COLLAB_SERVER_LOG_LEVEL`, `CORS_ALLOWED_ORIGINS`, `CORS_DEV_ORIGINS`, `CORS_ORIGINS`, `CSP_NONCE`, `CSRF_SECRET`, `CSRF_SECRET_KEY`, `DAILY_BUDGET_LIMIT`, `DATADOG_API_KEY`, `DEFAULT_MODEL_ID`, `DEFAULT_PAGE_SIZE`, `DEFAULT_STRATEGY`, `DINGTALK_ENABLED`, `DINGTALK_MSG_TYPE`, `DINGTALK_SECRET`, `DINGTALK_WEBHOOK_URL`, `EMAIL_ALERTING_ENABLED`, `EMAIL_API_KEY`, `EMAIL_BCC`, `EMAIL_CC`, `EMAIL_ENABLED`, `EMAIL_FROM`, `EMAIL_PROVIDER`, `EMAIL_RECIPIENTS`, `EMAIL_RETRY_BACKOFF_MULTIPLIER`, `EMAIL_RETRY_DELAY_MS`, `EMAIL_RETRY_MAX_ATTEMPTS`, `EMAIL_SENDER_EMAIL`, `EMAIL_SENDER_NAME`, `EMAIL_SUBJECT_PREFIX`, `ENABLE_CACHE`, `ENABLE_COST_OPTIMIZATION`, `ENABLE_DB_PERFORMANCE_LOGGING`, `ENABLE_FALLBACK`, `ENABLE_HSTS`, `ENABLE_REDIS_RATE_LIMIT`, `ENABLE_SENTRY_TEST`, `ENCRYPTION_MASTER_KEY`, `EXPORT_DIR`, `FEEDBACK_MAX_FILE_SIZE`, `FEEDBACK_UPLOAD_DIR`, `FEISHU_ENABLED`, `FEISHU_MSG_TYPE`, `FEISHU_WEBHOOK_URL`, `GITHUB_TOKEN`, `IMPORT_MAX_CONCURRENT`, `JWT_AUDIENCE`, `JWT_ISSUER`, `LOG_AGGREGATOR_LOG_LEVEL`, `MAX_CONCURRENT_REQUESTS`, `MAX_PAGE_SIZE`, `MAX_PARTICIPANTS_PER_ROOM`, `MCP_DEBUG`, `MULTIMODAL_PREFERRED_PROVIDER`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_EMAILJS_PUBLIC_KEY`, `NEXT_PUBLIC_EMAILJS_SERVICE_ID`, `NEXT_PUBLIC_EMAILJS_TEMPLATE_ID`, `NEXT_PUBLIC_GITHUB_OWNER`, `NEXT_PUBLIC_GITHUB_REPO`, `NEXT_PUBLIC_REALTIME_WS_URL`, `NEXT_PUBLIC_SENTRY_DEBUG`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `NEXT_PUBLIC_SENTRY_RELEASE`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_WEBSOCKET_URL`, `NEXT_PUBLIC_WEB_VITALS_API_URL`, `NEXT_PUBLIC_WS_URL`, `PASSWORD`, `QUERY_CACHE_WARMUP_BATCH_SIZE`, `QUERY_CACHE_WARMUP_CONCURRENCY`, `QUERY_CACHE_WARMUP_ENABLED`, `QUERY_CACHE_WARMUP_ON_STARTUP`, `RATE_LIMIT_BY`, `RATE_LIMIT_CACHE_TTL`, `RATE_LIMIT_DB_DIR`, `RATE_LIMIT_DB_PATH`, `RATE_LIMIT_FAIL_OPEN`, `RATE_LIMIT_KEY_PREFIX`, `RATE_LIMIT_MAX_REQUESTS`, `REDIS_CLUSTER_NODES`, `REDIS_CLUSTER_URL`, `REDIS_URL`, `REVALIDATION_SECRET`, `SCHEDULER_TEST_PORT`, `SECRET`, `SENTRY_DSN`, `SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE`, `SENTRY_REPLAYS_SESSION_SAMPLE_RATE`, `SENTRY_TRACES_SAMPLE_RATE`, `SIGNATURE_SECRET`, `SLACK_ENABLED`, `SLACK_MENTION_CRITICAL`, `SMS_API_KEY`, `SMS_API_SECRET`, `SMS_ENABLED`, `SMS_PHONES`, `SMS_PROVIDER`, `SMS_SIGN_NAME`, `SMS_TEMPLATE_CODE`, `SMTP_HOST`, `SMTP_PASS`, `SMTP_PORT`, `SMTP_REJECT_UNAUTHORIZED`, `SMTP_SECURE`, `SMTP_USER`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ENABLED`, `TELEGRAM_PARSE_MODE`, `TRUST_PROXY_IDENTITY_HEADERS`, `WEBHOOK_ENABLED`, `WEBHOOK_FORMAT`, `WEBHOOK_HEADERS`, `WEBHOOK_METHOD`, `WEBHOOK_URL`

### 4.3 🔴 代码读取但 `.env.production.example` 未声明（172 个）
`A2A_AGENT_ID`, `A2A_API_KEY`, `A2A_API_KEYS`, `A2A_BASE_URL`, `AGENT_ENCRYPTION_SECRET`, `ALERT_EMAIL_RECIPIENTS`, `ALLOWED_ORIGINS`, `ANTHROPIC_API_KEY`, `API_KEY`, `APP_VERSION`, `AUDIT_LOG_ASYNC_WRITE`, `AUDIT_LOG_BATCH_INTERVAL`, `AUDIT_LOG_BATCH_SIZE`, `AUDIT_LOG_COMPRESSION_ENABLED`, `AUDIT_LOG_ENABLED`, `AUDIT_LOG_FILE_PATH`, `AUDIT_LOG_MAX_FILE_SIZE`, `AUDIT_LOG_MAX_LOGS`, `AUDIT_LOG_MEMORY_MAX_EVENTS`, `AUDIT_LOG_RETENTION_DAYS`, `AUDIT_LOG_SIGNING_KEY`, `AUDIT_LOG_STORAGE_TYPE`, `AUTO_INIT_CACHE`, `BACKUP_DIR`, `BAILIAN_API_KEY`, `BAILIAN_ENDPOINT`, `COLLAB_SERVER_LOG_LEVEL`, `CORS_ALLOWED_ORIGINS`, `CORS_DEV_ORIGINS`, `CORS_ORIGINS`, `CSP_NONCE`, `CSRF_SECRET`, `CSRF_SECRET_KEY`, `DAILY_BUDGET_LIMIT`, `DATABASE_PATH`, `DATABASE_URL`, `DATADOG_API_KEY`, `DEEPSEEK_API_KEY`, `DEFAULT_MODEL_ID`, `DEFAULT_PAGE_SIZE`, `DEFAULT_STRATEGY`, `DINGTALK_ENABLED`, `DINGTALK_MSG_TYPE`, `DINGTALK_SECRET`, `DINGTALK_WEBHOOK_URL`, `EMAIL_ALERTING_ENABLED`, `EMAIL_API_KEY`, `EMAIL_BCC`, `EMAIL_CC`, `EMAIL_ENABLED`, `EMAIL_FROM`, `EMAIL_PROVIDER`, `EMAIL_RECIPIENTS`, `EMAIL_RETRY_BACKOFF_MULTIPLIER`, `EMAIL_RETRY_DELAY_MS`, `EMAIL_RETRY_MAX_ATTEMPTS`, `EMAIL_SENDER_EMAIL`, `EMAIL_SENDER_NAME`, `EMAIL_SUBJECT_PREFIX`, `ENABLE_CACHE`, `ENABLE_COST_OPTIMIZATION`, `ENABLE_DB_PERFORMANCE_LOGGING`, `ENABLE_FALLBACK`, `ENABLE_HSTS`, `ENABLE_REACT_COMPILER`, `ENABLE_REDIS_RATE_LIMIT`, `ENABLE_SENTRY_TEST`, `ENCRYPTION_MASTER_KEY`, `EXPORT_DIR`, `FEEDBACK_MAX_FILE_SIZE`, `FEEDBACK_UPLOAD_DIR`, `FEISHU_ENABLED`, `FEISHU_MSG_TYPE`, `FEISHU_WEBHOOK_URL`, `GITHUB_TOKEN`, `GOOGLE_API_KEY`, `IMPORT_MAX_CONCURRENT`, `JWT_AUDIENCE`, `JWT_ISSUER`, `JWT_SECRET`, `LOG_AGGREGATOR_LOG_LEVEL`, `MAX_CONCURRENT_REQUESTS`, `MAX_PAGE_SIZE`, `MAX_PARTICIPANTS_PER_ROOM`, `MCP_DEBUG`, `METRICS_TOKEN`, `MULTIMODAL_PREFERRED_PROVIDER`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_EMAILJS_PUBLIC_KEY`, `NEXT_PUBLIC_EMAILJS_SERVICE_ID`, `NEXT_PUBLIC_EMAILJS_TEMPLATE_ID`, `NEXT_PUBLIC_GITHUB_OWNER`, `NEXT_PUBLIC_GITHUB_REPO`, `NEXT_PUBLIC_REALTIME_WS_URL`, `NEXT_PUBLIC_SENTRY_DEBUG`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `NEXT_PUBLIC_SENTRY_RELEASE`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_WEBSOCKET_URL`, `NEXT_PUBLIC_WEB_VITALS_API_URL`, `NEXT_PUBLIC_WS_URL`, `OPENAI_API_KEY`, `PASSWORD`, `QUERY_CACHE_WARMUP_BATCH_SIZE`, `QUERY_CACHE_WARMUP_CONCURRENCY`, `QUERY_CACHE_WARMUP_ENABLED`, `QUERY_CACHE_WARMUP_ON_STARTUP`, `RATE_LIMIT_BY`, `RATE_LIMIT_CACHE_TTL`, `RATE_LIMIT_DB_DIR`, `RATE_LIMIT_DB_PATH`, `RATE_LIMIT_FAIL_OPEN`, `RATE_LIMIT_KEY_PREFIX`, `RATE_LIMIT_MAX_REQUESTS`, `RATE_LIMIT_WINDOW_MS`, `REACT_COMPILER_MODE`, `REDIS_CLUSTER_NODES`, `REDIS_CLUSTER_URL`, `REDIS_DB`, `REDIS_HOST`, `REDIS_PASSWORD`, `REDIS_PORT`, `REDIS_URL`, `REVALIDATION_SECRET`, `SCHEDULER_TEST_PORT`, `SECRET`, `SENTRY_DSN`, `SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE`, `SENTRY_REPLAYS_SESSION_SAMPLE_RATE`, `SENTRY_TRACES_SAMPLE_RATE`, `SIGNATURE_SECRET`, `SILICONFLOW_API_KEY`, `SLACK_ALERTING_ENABLED`, `SLACK_ALERT_MIN_LEVEL`, `SLACK_CHANNEL`, `SLACK_ENABLED`, `SLACK_ICON_EMOJI`, `SLACK_MENTION_CRITICAL`, `SLACK_RETRY_BACKOFF`, `SLACK_RETRY_DELAY_MS`, `SLACK_RETRY_MAX_ATTEMPTS`, `SLACK_USERNAME`, `SLACK_WEBHOOK_URL`, `SMS_API_KEY`, `SMS_API_SECRET`, `SMS_ENABLED`, `SMS_PHONES`, `SMS_PROVIDER`, `SMS_SIGN_NAME`, `SMS_TEMPLATE_CODE`, `SMTP_HOST`, `SMTP_PASS`, `SMTP_PORT`, `SMTP_REJECT_UNAUTHORIZED`, `SMTP_SECURE`, `SMTP_USER`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ENABLED`, `TELEGRAM_PARSE_MODE`, `TRUST_PROXY_IDENTITY_HEADERS`, `VOLCENGINE_API_KEY`, `VOLCENGINE_REGION`, `WEBHOOK_ENABLED`, `WEBHOOK_FORMAT`, `WEBHOOK_HEADERS`, `WEBHOOK_METHOD`, `WEBHOOK_URL`, `ZHIPU_API_KEY`

> `.env.production.example` 仅 11 个变量、且缺少 `DATABASE_URL/JWT_SECRET/OPENAI_API_KEY` 等生产必需项，与 `.env.example` 差异 40+ 个 —— 生产部署手册不可据此配置。

### 4.4 🟡 示例中声明但代码未读取（`in .env.example not code`）
`DASHSCOPE_API_KEY`, `MINIMAX_API_KEY`, `NEXT_PUBLIC_REACT_COMPILER_ENABLED`, `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_GENERAL_MAX`, `RATE_LIMIT_REDIS_ENABLED`, `RATE_LIMIT_TASKS_MAX`, `REACT_COMPILER_EXCLUDE_PATTERNS`, `REDIS_ENABLE_READY_CHECK`, `REDIS_MAX_RETRIES`, `REDIS_RETRY_DELAY_MS`, `REDIS_TLS`, `REDIS_TLS_CA`, `REDIS_TLS_CERT`, `REDIS_TLS_KEY`

### 4.5 示例间差异
- `.env.production.example` 独有: `HOSTNAME`, `NODE_ENV`, `PORT`
- `.env.example` 独有（生产示例缺失，含关键项）: `ANTHROPIC_API_KEY`, `DASHSCOPE_API_KEY`, `DATABASE_PATH`, `DATABASE_URL`, `DEEPSEEK_API_KEY`, `ENABLE_REACT_COMPILER`, `GOOGLE_API_KEY`, `JWT_SECRET`, `METRICS_TOKEN`, `MINIMAX_API_KEY`, `NEXT_PUBLIC_REACT_COMPILER_ENABLED`, `OPENAI_API_KEY`, `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_GENERAL_MAX`, `RATE_LIMIT_REDIS_ENABLED`, `RATE_LIMIT_TASKS_MAX`, `RATE_LIMIT_WINDOW_MS`, `REACT_COMPILER_EXCLUDE_PATTERNS`, `REACT_COMPILER_MODE`, `REDIS_DB`, `REDIS_ENABLE_READY_CHECK`, `REDIS_HOST`, `REDIS_MAX_RETRIES`, `REDIS_PASSWORD`, `REDIS_PORT`, `REDIS_RETRY_DELAY_MS`, `REDIS_TLS`, `REDIS_TLS_CA`, `REDIS_TLS_CERT`, `REDIS_TLS_KEY`, `SILICONFLOW_API_KEY`, `SLACK_ALERTING_ENABLED`, `SLACK_ALERT_MIN_LEVEL`, `SLACK_CHANNEL`, `SLACK_ICON_EMOJI`, `SLACK_RETRY_BACKOFF`, `SLACK_RETRY_DELAY_MS`, `SLACK_RETRY_MAX_ATTEMPTS`, `SLACK_USERNAME`, `SLACK_WEBHOOK_URL`, `VOLCENGINE_API_KEY`, `VOLCENGINE_REGION`, `ZHIPU_API_KEY`
- `.env.production` 实际有但生产示例无: `NEXT_PUBLIC_GITHUB_OWNER`, `NEXT_PUBLIC_GITHUB_REPO`（`NEXT_PUBLIC_GITHUB_*`）
- 生产示例有但实际 `.env.production` 无: `CONTACT_EMAIL`, `FROM_EMAIL`, `NEXT_PUBLIC_BAIDU_ID`, `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_UMAMI_ID`, `NEXT_PUBLIC_UMAMI_URL`, `RESEND_API_KEY`

### 4.6 优先补齐（按关键性）
鉴权/安全: `JWT_SECRET`（已在 .env.example、缺于生产示例）、`CSRF_SECRET/CSRF_SECRET_KEY`、`ENCRYPTION_MASTER_KEY`、`AGENT_ENCRYPTION_SECRET`、`AUDIT_LOG_SIGNING_KEY`、`REVALIDATION_SECRET`；数据/缓存: `DATABASE_URL`、`REDIS_URL/REDIS_HOST/REDIS_PORT/REDIS_PASSWORD`；AI/外部: `OPENAI_API_KEY, ANTHROPIC_API_KEY, DEEPSEEK_API_KEY, GOOGLE_API_KEY, SILICONFLOW_API_KEY, VOLCENGINE_API_KEY, ZHIPU_API_KEY, BAILIAN_API_KEY`；通知: `SMTP_*`, `EMAIL_*`, `SLACK_*`, `TELEGRAM_*`, `DINGTALK_*`, `FEISHU_*`, `SMS_*`；运行时杂项: `GITHUB_TOKEN`, `NEXT_PUBLIC_WS_URL/NEXT_PUBLIC_WEBSOCKET_URL`, `CORS_*`。

## 5. 修复建议（按优先级）

1. **[P0] 消除真实 UI 幽灵端点**: `UserProfile.tsx` 与 `PermissionManagementDashboard.tsx`、tasks 页面 `/api/issues/*` —— 要么改指现有端点（`/api/auth/me`, `/api/user/settings`, `/api/rbac/*`, `/api/tasks`），要么补后端；在此之前相关页面应下线/加 feature flag，避免线上 404。
2. **[P0] 重建 `.env.production.example`**: 以 `.env.example` 为底，补齐 §4.6 关键变量名（只加名+占位说明，不加真实值）；`.env.production` 中 `NEXT_PUBLIC_GITHUB_*` 应回填到示例或确认是否还有用。
3. **[P1] OpenAPI 同步**: 删除 `/orders`, `/payments` 虚构路径；按 §1 清单补齐至至少核心域，理想为脚本从 route.ts 自动生成防再次漂移。
4. **[P1] 幽灵 lib 路径清理**: 删除/更正 §2.2 示例中的 `/api/users`, `/api/data`, `/api/exports/`（→`/api/export/jobs/`）等；`/api/notifications` 若 store 在用须落端点，否则删 store。`/api/ws`, `/api/health/stream` 标注为外部服务契约。
5. **[P2] 鉴权复核**: 34 个 `unknown` 端点逐个确认公开意图（如 health/contact/feedback POST）vs 漏检（如 `/api/revalidate` 应有 secret 校验，代码中未见 CRON/revalidate secret 模式，请单独审计该端点）；补检出后回填本表。另注意 `/api/sentry-test` 慎留生产。
6. **[P2] 契约测试**: 将本次扫描固化为 CI 检查（route 清单 vs OpenAPI vs 前端字面量 vs env 清单），漂移即红灯；别名 `/api/users/settings` 这类 re-export 须被扫描器识别（本次曾误判 methods 为 `?`）。

## 附: 方法与局限
- 鉴权为源码启发式（session/token/optional/auth/admin 关键词），`unknown` 不等于无鉴权，可能由中间件统一拦截，未逐文件深读。
- 前端方法由同上下文 `method:` / `axios.<verb>` / fetch 默认 GET 推断，动态拼接 URL（变量拼装、配置拼接）不在扫描内，可能漏报。
- 环境变量不含 `NEXT_PUBLIC_*` 之外的框架自动变量与 `process.env` 解构别名形式，可能略有漏检；数值均为本次快照。
