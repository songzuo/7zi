# 7zi Project API Endpoints Summary

**Generated**: 2026-03-21
**最后更新**: 2026-12-26 — **R331 收敛完成实测**（采样 15:15–15:25 CST）：后端 `npx vitest run src/app/api --reporter=dot` → **280 文件全通过 / 4696 用例全通过 / 0 failed**（耗时 569.54s）；前端 `npx vitest run src/app/api --reporter=dot`（`7zi-frontend/`）→ **65 文件全通过 / 947 用例全通过 / 0 failed**（耗时 87.77s）；后端 `eslint src/app/api --max-warnings=0` → **0 error**；前端 `eslint src/app/api --max-warnings=0`（`7zi-frontend/`）→ **0 error**；后端 `tsc --noEmit` → **0 error**；前端 `tsc --noEmit`（`7zi-frontend/`）→ **0 error**；裸 JSON 门禁命中 **0 条**；契约测试 **196** 路由 **100.0%**（后端 138 + 前端 58）｜ 2026-12-26 — R330-C 复核实测状态（本轮采样 06:25–06:40 CST）：后端收敛 **71** / 共 **138** 个 `route.ts`，前端收敛 **35** / 共 **58** 个；契约测试 **196** 路由 **100.0%**（后端 138 + 前端 58，零测试 0，基线豁免 0 条）；裸 JSON 门禁命中 **0 条**（exit 0）；`tsc --noEmit` **0** 错误；`src/app/api` 测试套件 **280 文件 / 4696 用例全通过 / 0 failed**（R331 收敛完成，详见 `docs/reports/2026-12-26-R331-A-backend-test-convergence.md`）｜ 2026-12-26 — R328-C 校正 Appendix B 的「数字占位」标记为实测定稿值（后端收敛 71 / 共 138 个 `route.ts`，前端收敛 35 / 共 58 个；裸 JSON 门禁命中 0 条；契约测试 196 路由 100.0%）｜ 2026-12-25 — R326-C 追加 Appendix B「通用请求体语义：非法 JSON → 400」（R323–R326 全仓收敛；路由数 138 / 方法数 243 不变）｜ 2026-12-23 — R311-C 扩写：本文档已从「仅覆盖 50 个路由文件 / 81 个方法（36%）」扩写为 **覆盖全部 138 个路由文件 / 243 个导出方法（100%）**；Quick Reference / By Category 逐族补齐（30 个路由族小节），并新增动态路由族一致性测试（漏记任一路由族即测试变红）。R316-B 补记 R315-A 新增的 `/api/projects/[id]`（GET / DELETE），总数同步为 138 路由文件 / 243 方法。
**Version**: 0.3.0

## Quick Reference
| Endpoint | Method | Description | Auth |
| --- | --- | --- | --- |
| `/api/health/detailed` | GET | 详细健康检查（依赖 / 数据库 / 队列） | No (public) |
| `/api/health/live` | GET | Kubernetes 存活探针 | No (public) |
| `/api/health/ready` | GET | Kubernetes 就绪探针 | No (public) |
| `/api/health` | GET, HEAD | 基础健康检查 | No (public) |
| `/api/status` | GET | 公开状态页数据 | No (public) |
| `/api/stream/health` | GET | SSE 健康指标实时流 | Bearer (proxy) |
| `/api/contact` | POST | 联系表单提交（限流 + 蜜罐字段） | No (public) |
| `/api/csp-violation` | GET, POST | CSP 违规上报 / 端点自检 | No (public) |
| `/api/csrf-token` | GET, POST | 生成 / 刷新 CSRF token | No (public) |
| `/api/revalidate` | GET, POST | ISR 缓存按 path / tag 重新验证 | Revalidation secret |
| `/api/sentry-test` | GET | Sentry 集成自检（`type`=error|message） | No (public) |
| `/api/database/health` | GET, OPTIONS | 数据库健康统计 | No (CORS-gated) |
| `/api/database/optimize` | GET, POST, PUT | 优化报告 / 执行优化 / 更新连接池配置 | Admin (withAdmin) |
| `/api/auth/audit-logs` | GET | 认证相关审计日志（需 admin 权限声明） | Admin (JWT claims) |
| `/api/auth/change-password` | POST | 修改当前用户密码 | Bearer |
| `/api/auth/login` | POST | 账号密码登录（email + password） | No (public) |
| `/api/auth/logout` | POST | 登出（清 httpOnly cookie） | Bearer |
| `/api/auth/me` | GET | 当前登录用户信息 | Bearer |
| `/api/auth/permissions` | GET | 查询当前主体权限（可带 `resource` / `action`） | Bearer |
| `/api/auth/refresh` | POST | 用 `refreshToken` 换新 access token | No (public) |
| `/api/auth/register` | POST | 注册新账号 | No (public) |
| `/api/auth/token` | POST | OAuth 风格 token 端点（grant_type=password / client_credentials） | No (public) |
| `/api/auth/verify` | GET | 校验 access token（用户 / Agent） | No (public) |
| `/api/user/avatar` | POST, DELETE | 头像上传 / 删除 | Bearer (proxy) + userId |
| `/api/user/preferences` | GET, POST, PUT, DELETE | 用户偏好 CRUD | Bearer (proxy) + userId |
| `/api/user/profile` | GET, PATCH | 个人资料：读 / 改（仅 `name` / `bio` 可写） | Bearer or Cookie |
| `/api/user/settings` | GET, POST, PUT, PATCH | 用户设置读写（GET / POST / PUT / PATCH） | Bearer (proxy) + userId |
| `/api/users/settings` | GET, POST, PUT, PATCH | `/api/user/settings` 的复数别名（历史集成路径） | Bearer (proxy) + userId |
| `/api/search/autocomplete` | GET | 搜索补全建议 | Bearer (route + proxy) |
| `/api/search/history` | GET, POST, DELETE | 搜索历史：读 / 写 / 删 | Bearer (route + proxy) |
| `/api/search` | GET | 全局搜索 | Bearer (route + proxy) |
| `/api/search/v2` | GET, POST | 高级搜索（多引擎，GET / POST） | Bearer (route + proxy) |
| `/api/admin/rate-limit/rules/[id]` | GET, PUT, DELETE, OPTIONS | 单条限流规则：读 / 改 / 删 | Admin (checkAdminAuth) |
| `/api/admin/rate-limit/rules` | GET, POST, OPTIONS | 限流规则列表 / 创建 | Admin (checkAdminAuth) |
| `/api/admin/rate-limit/statistics` | GET, OPTIONS | 限流命中统计（按层 / 按键） | Admin (checkAdminAuth) |
| `/api/rate-limit` | GET, POST | 限流管理面板（health / adjust / reset） | Bearer (proxy) |
| `/api/admin/security/blacklist` | GET, POST, OPTIONS | 安全黑名单：IP / 用户 / API Key | Admin (checkAdminAuth) |
| `/api/analytics/export` | GET, POST | 分析数据导出（CSV / JSON） | Bearer (route + proxy) |
| `/api/analytics/metrics` | GET, POST | 分析指标聚合（`timeRange` 白名单 + 分页） | Bearer (proxy) |
| `/api/audit/export` | GET | 审计日志导出（CSV / JSON） | Audit admin (JWT) |
| `/api/audit/logs/[id]` | GET | 单条审计日志详情 | Audit admin (JWT) |
| `/api/audit/logs` | GET | 审计日志查询（分页 / 时间 / 类型过滤） | Audit admin (JWT) |
| `/api/backup/[id]` | GET, DELETE | 备份详情 / 删除 | Bearer (route + proxy) |
| `/api/backup` | GET, POST | 备份任务列表 / 创建 | Bearer (route + proxy) |
| `/api/data/export` | GET, POST | 通用数据导出（同步） | Bearer (route + proxy) |
| `/api/data/import` | GET, POST | 通用数据导入（同步） | Bearer (route + proxy) |
| `/api/export/async` | POST | 异步导出（入队，返回 job） | Bearer (authMiddleware) |
| `/api/export/jobs/[jobId]/download` | GET | 下载导出产物 | Bearer (authMiddleware) |
| `/api/export/jobs/[jobId]` | GET, DELETE | 导出任务详情 / 取消 | Bearer (authMiddleware) |
| `/api/export/jobs` | GET | 导出任务列表 | Bearer (authMiddleware) |
| `/api/export/sync` | GET, POST | 同步导出（全量或按资源） | Bearer (authMiddleware) |
| `/api/import/[taskId]` | GET, DELETE | 导入任务详情 / 取消 | Bearer (route + proxy) |
| `/api/import/preview` | POST | 导入文件预览与格式校验（不落库） | Bearer (route + proxy) |
| `/api/import` | GET, POST | 导入任务列表 / 创建 | Bearer (route + proxy) |
| `/api/demo/task-status` | GET, POST | 任务状态推送演示（经 WebSocket 广播） | Bearer (route + proxy) |
| `/api/feedback/[id]` | GET, PATCH, DELETE | 单条反馈：读 / 更新(admin) / 删除(admin) | Bearer (proxy) + optional identity |
| `/api/feedback` | GET, POST, PATCH | 反馈列表 / 提交 / 更新 | Bearer (proxy) + optional identity |
| `/api/v1/feedback` | GET | 反馈统计摘要（总数 / 分类 / 趋势） | Bearer (route + proxy) |
| `/api/github/commits` | GET | 仓库提交列表（服务端代持 GITHUB_TOKEN） | Proxy |
| `/api/github/issues` | GET | 仓库 Issue 列表（不含 PR） | Proxy |
| `/api/a2a/jsonrpc` | POST, OPTIONS | A2A JSON-RPC 2.0 入口（message/send、message/stream、tasks/*、agent/getCard） | A2A credential (JWT / API key) |
| `/api/a2a/queue` | GET, POST, DELETE | Agent 任务队列：查看 / 入队 / 清空 | A2A credential (JWT / API key) |
| `/api/a2a/registry/[id]/heartbeat` | POST | Agent 心跳保活（刷新 last_seen） | A2A credential (JWT / API key) |
| `/api/a2a/registry/[id]` | GET, PUT, PATCH, DELETE | 单个 Agent 记录：读 / 改 / 删 | A2A credential (JWT / API key) |
| `/api/a2a/registry` | GET, POST | Agent 注册表：列出 / 注册 Agent | A2A credential (JWT / API key) |
| `/api/issues/[number]/assignees` | POST | 增删 Issue 指派人（`assignees` 数组） | RBAC (manager/admin) |
| `/api/issues/[number]/labels` | POST | 增删 Issue 标签（`labels` 数组） | RBAC (manager/admin) |
| `/api/issues/[number]` | DELETE | 删除 Issue | RBAC (manager/admin) |
| `/api/issues/[number]/state` | PATCH | 修改 Issue 状态（`state`=open/closed） | RBAC (manager/admin) |
| `/api/metrics/performance` | GET | 性能指标（Prometheus 同源格式） | Metrics token (METRICS_TOKEN) |
| `/api/metrics/prometheus` | GET | Prometheus 抓取端点（text/plain） | Metrics token (METRICS_TOKEN) |
| `/api/monitoring/apm` | GET, HEAD | APM 状态（Sentry 配置 / 采样 / 健康） | Bearer (proxy) |
| `/api/monitoring/realtime` | GET | 实时监控 WebSocket 升级入口 | Bearer (proxy) |
| `/api/stream/analytics` | GET | SSE 分析指标实时流 | Bearer (route + proxy) |
| `/api/vitals` | GET, POST, DELETE | 服务端遥测：上报 / 查询 / 清理 | Bearer (route + proxy) |
| `/api/web-vitals` | GET, POST | 前端 Web Vitals 上报 / 统计 | Bearer (route + proxy) |
| `/api/multimodal/audio` | GET, POST | 语音合成 / 音频处理 | Multimodal JWT (write role) |
| `/api/multimodal/image` | GET, POST | 图像生成 / 图像处理（百炼 / 火山 provider） | Multimodal JWT (write role) |
| `/api/notifications/[id]` | GET, PATCH, DELETE | 单条通知：读 / 更新 / 删除（按归属） | Bearer (proxy) + userId |
| `/api/notifications/bulk` | POST | 批量标记已读 / 批量删除 | Bearer (proxy) + userId |
| `/api/notifications` | GET, POST | 通知列表 / 创建 | Bearer (proxy) + userId |
| `/api/performance/alerts` | GET, POST, PUT, DELETE | 性能告警规则 CRUD | Bearer (route + proxy) |
| `/api/performance/clear` | POST | 清空性能数据 | Admin (withAdmin) |
| `/api/performance/metrics` | GET, POST, DELETE | 性能指标：查询 / 上报 / 删除 | Bearer (route + proxy) |
| `/api/performance/report` | GET | 性能聚合报告 | Bearer (route + proxy) |
| `/api/projects` | GET, POST | 项目列表 / 创建项目 | Bearer (route + proxy) + 权限 |
| `/api/projects/[id]` | GET, DELETE | 项目详情 / 删除项目 | Bearer (route) + 权限 |
| `/api/ratings/[id]/helpful` | POST | 「是否有帮助」投票（字段兼容 helpful / is_helpful） | Bearer (proxy) |
| `/api/ratings/[id]` | GET, PATCH, DELETE | 单条评分：读 / 更新 / 删除（需归属者或 admin） | Bearer (proxy) + optional identity |
| `/api/ratings` | GET, POST | 评分列表 / 创建（同一用户同一目标只留一条） | Bearer (proxy) + optional identity |
| `/api/rbac/permissions` | GET | 权限目录列表 | RBAC (admin) |
| `/api/rbac/roles/[roleId]/permissions` | GET, POST, DELETE | 授予 / 回收角色权限 | RBAC (admin) |
| `/api/rbac/roles/[roleId]` | GET, PUT, DELETE | 角色详情 / 更新 / 删除 | RBAC (admin) |
| `/api/rbac/roles` | GET, POST | 角色列表 / 创建角色 | RBAC (admin) |
| `/api/rbac/system` | GET, POST, DELETE | RBAC 系统状态 / 初始化 / 重置 | RBAC (admin) |
| `/api/rbac/users/[userId]/permissions` | GET, POST | 直接授予 / 撤销用户权限 | Bearer (withUserAuth) |
| `/api/rbac/users/[userId]/roles` | GET, POST, DELETE | 用户角色分配 / 移除 | RBAC (manager/admin) |
| `/api/v2/permissions/[permissionId]` | PUT, DELETE | 权限更新 / 删除 | RBAC (fine-grained) |
| `/api/v2/permissions/assign-role` | POST | 给角色授予权限 | RBAC (fine-grained) |
| `/api/v2/permissions/audit/export` | GET | 权限审计日志导出 | RBAC (fine-grained) |
| `/api/v2/permissions/audit` | GET | 权限变更审计日志 | RBAC (fine-grained) |
| `/api/v2/permissions/remove-role` | POST | 从角色移除权限 | RBAC (fine-grained) |
| `/api/v2/permissions/roles/[roleId]/permissions` | GET, POST, DELETE | 角色权限授予 / 回收（v2） | RBAC (fine-grained) |
| `/api/v2/permissions/roles/[roleId]` | GET, PUT, DELETE | 角色详情 / 更新 / 删除（v2） | RBAC (fine-grained) |
| `/api/v2/permissions/roles` | GET, POST | 角色列表 / 创建角色（v2） | RBAC (fine-grained) |
| `/api/v2/permissions` | GET, POST | 细粒度权限目录 / 创建权限 | RBAC (fine-grained) |
| `/api/v2/permissions/user/[id]` | GET | 查询某用户全部权限 | RBAC (fine-grained) |
| `/api/rca/analyze/[incidentId]` | GET, POST | 事件根因分析 | Bearer (route + proxy) |
| `/api/rca/knowledge` | GET, POST, PUT, DELETE | RCA 知识库 CRUD | Bearer (route + proxy) |
| `/api/rca/propagation/[incidentId]` | GET, POST | 故障传播链分析 | Bearer (route + proxy) |
| `/api/reports/custom` | POST | 自定义报表（按用户配置） | Bearer (route + proxy) |
| `/api/reports/generate` | GET, POST | 生成报表（GET 预览 / POST 生成） | Bearer (route + proxy) |
| `/api/reports/templates` | GET | 报表模板列表 | Bearer (route + proxy) |
| `/api/tasks` | GET, POST | 任务列表 / 创建任务 | Bearer (route + proxy) |
| `/api/v1/tenants/[id]/quota` | GET | 租户配额 | Tenant token + permission |
| `/api/v1/tenants/[id]` | GET, PUT, DELETE | 租户详情 / 更新 / 删除 | Tenant token + permission |
| `/api/v1/tenants/[id]/stats` | GET | 租户维度统计 | Tenant token + permission |
| `/api/v1/tenants/accept` | POST | 接受租户邀请 | Bearer |
| `/api/v1/tenants/invite` | POST | 邀请成员加入租户 | Tenant token (route-managed) |
| `/api/v1/tenants/login` | POST | 租户登录（email + password） | No (public) |
| `/api/v1/tenants` | GET, POST | 租户列表 / 创建租户 | Tenant token + permission |
| `/api/v1/tenants/switch` | POST | 切换当前活跃租户 | Tenant token (route-managed) |
| `/api/v1/tenants/transfer` | POST | 在租户间转移成员 | Tenant token (route-managed) |
| `/api/workflow/[id]/executions/[execId]/cancel` | POST | 取消一次执行 | Bearer (route + proxy) |
| `/api/workflow/[id]/executions/[execId]` | GET | 单次执行详情 | Bearer (route + proxy) |
| `/api/workflow/[id]/executions` | GET | 执行历史 | Bearer (route + proxy) |
| `/api/workflow/[id]/history` | GET | 工作流审计历史 | Bearer (route + proxy) |
| `/api/workflow/[id]/metrics` | GET | 工作流性能指标 | Bearer (route + proxy) |
| `/api/workflow/[id]` | GET, PUT, DELETE | 工作流详情 / 更新 / 删除 | Bearer (route + proxy) |
| `/api/workflow/[id]/run` | GET, POST | 运行工作流 / 运行历史 | Bearer (route + proxy) |
| `/api/workflow/[id]/stream` | GET | 工作流 SSE 实时事件流 | Bearer (route + proxy) |
| `/api/workflow/[id]/versions/[versionId]/rollback` | POST | 回滚到指定版本 | Bearer (route + proxy) |
| `/api/workflow/[id]/versions/[versionId]` | GET, DELETE | 版本详情 / 删除版本 | Bearer (route + proxy) |
| `/api/workflow/[id]/versions/compare` | GET | 两个版本对比 | Bearer (route + proxy) |
| `/api/workflow/[id]/versions` | GET, POST | 版本列表 / 创建版本 | Bearer (route + proxy) |
| `/api/workflow/[id]/versions/settings` | GET, PUT | 版本设置读取 / 更新 | Bearer (route + proxy) |
| `/api/workflow/history/export` | POST | 导出工作流审计日志（CSV / JSON） | Bearer (route + proxy) |
| `/api/workflow` | GET, POST | 工作流列表 / 创建 | Bearer (route + proxy) |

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
  若该路由还叠加了业务权限点判定（如 `/api/projects`），写作 `Bearer (route + proxy) + 权限`。
- **Bearer (route) + 权限** — 路由层显式调用 `requireBearerAuth()`
  （`src/lib/auth/require-bearer.ts`）做认证门禁（缺失 / 非 Bearer 前缀 / token 无效 → `401`），
  **再叠加**业务权限点判定（缺该权限点 → `403`）。
  `/api/projects/**` 即此口径：`GET` 需 `project:read`、`POST` 需 `project:create`、
  `DELETE` 需 `project:manage`（判定见 `src/lib/projects/service.ts`）。
  与「Bearer (route + proxy)」的差别：路由层已自守门禁，**不依赖** proxy 兜底来挡未认证请求
  （proxy 对未列入 `PUBLIC_API_PATHS` / `ROUTE_MANAGED_API_PREFIXES` 的路径仍有全局 JWT 兜底）。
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

### Health & Status (6 route files / 7 methods)

状态页与探针。`/api/health`、`/api/health/live`、`/api/health/ready`、`/api/status` 在 `src/proxy.ts` 的 `PUBLIC_API_PATHS` 内 → proxy 不要求凭据。

**路由族**：`health`、`status`、`stream`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/health/detailed` | 详细健康检查（依赖 / 数据库 / 队列） | No (public) | `src/app/api/health/detailed/route.ts` |
| GET | `/api/health/live` | Kubernetes 存活探针 | No (public) | `src/app/api/health/live/route.ts` |
| GET | `/api/health/ready` | Kubernetes 就绪探针 | No (public) | `src/app/api/health/ready/route.ts` |
| GET, HEAD | `/api/health` | 基础健康检查 | No (public) | `src/app/api/health/route.ts` |
| GET | `/api/status` | 公开状态页数据 | No (public) | `src/app/api/status/route.ts` |
| GET | `/api/stream/health` | SSE 健康指标实时流 | Bearer (proxy) | `src/app/api/stream/health/route.ts` |


### Security & Edge (5 route files / 8 methods)

边缘与运维类端点。`/api/csrf-token`、`/api/csp-violation`、`/api/sentry-test`、`/api/contact` 属 `PUBLIC_API_PATHS`；`/api/revalidate` 属 `ROUTE_MANAGED_API_PREFIXES`（用 revalidation secret 而非用户 JWT）。

**路由族**：`contact`、`csp-violation`、`csrf-token`、`revalidate`、`sentry-test`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST | `/api/contact` | 联系表单提交（限流 + 蜜罐字段） | No (public) | `src/app/api/contact/route.ts` |
| GET, POST | `/api/csp-violation` | CSP 违规上报 / 端点自检 | No (public) | `src/app/api/csp-violation/route.ts` |
| GET, POST | `/api/csrf-token` | 生成 / 刷新 CSRF token | No (public) | `src/app/api/csrf-token/route.ts` |
| GET, POST | `/api/revalidate` | ISR 缓存按 path / tag 重新验证 | Revalidation secret | `src/app/api/revalidate/route.ts` |
| GET | `/api/sentry-test` | Sentry 集成自检（`type`=error|message） | No (public) | `src/app/api/sentry-test/route.ts` |


### Database (2 route files / 5 methods)

数据库健康与优化。`GET /api/database/health` 无鉴权但**生产环境 CORS fail-closed**；`GET/POST/PUT /api/database/optimize` 统一走 `withAdmin()`。

**路由族**：`database`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, OPTIONS | `/api/database/health` | 数据库健康统计 | No (CORS-gated) | `src/app/api/database/health/route.ts` |
| GET, POST, PUT | `/api/database/optimize` | 优化报告 / 执行优化 / 更新连接池配置 | Admin (withAdmin) | `src/app/api/database/optimize/route.ts` |


### Auth & Session (10 route files / 10 methods)

认证族。`login` / `register` / `token` / `refresh` / `verify` 五个端点在 `PUBLIC_API_PATHS` 内（公开），其余需要有效 Bearer。

**路由族**：`auth`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/auth/audit-logs` | 认证相关审计日志（需 admin 权限声明） | Admin (JWT claims) | `src/app/api/auth/audit-logs/route.ts` |
| POST | `/api/auth/change-password` | 修改当前用户密码 | Bearer | `src/app/api/auth/change-password/route.ts` |
| POST | `/api/auth/login` | 账号密码登录（email + password） | No (public) | `src/app/api/auth/login/route.ts` |
| POST | `/api/auth/logout` | 登出（清 httpOnly cookie） | Bearer | `src/app/api/auth/logout/route.ts` |
| GET | `/api/auth/me` | 当前登录用户信息 | Bearer | `src/app/api/auth/me/route.ts` |
| GET | `/api/auth/permissions` | 查询当前主体权限（可带 `resource` / `action`） | Bearer | `src/app/api/auth/permissions/route.ts` |
| POST | `/api/auth/refresh` | 用 `refreshToken` 换新 access token | No (public) | `src/app/api/auth/refresh/route.ts` |
| POST | `/api/auth/register` | 注册新账号 | No (public) | `src/app/api/auth/register/route.ts` |
| POST | `/api/auth/token` | OAuth 风格 token 端点（grant_type=password / client_credentials） | No (public) | `src/app/api/auth/token/route.ts` |
| GET | `/api/auth/verify` | 校验 access token（用户 / Agent） | No (public) | `src/app/api/auth/verify/route.ts` |


### User Profile & Settings (5 route files / 16 methods)

个人资料与偏好。`/api/users/settings` 是 `/api/user/settings` 的复数别名（直接 re-export），两者行为一致。

**路由族**：`user`、`users`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST, DELETE | `/api/user/avatar` | 头像上传 / 删除 | Bearer (proxy) + userId | `src/app/api/user/avatar/route.ts` |
| GET, POST, PUT, DELETE | `/api/user/preferences` | 用户偏好 CRUD | Bearer (proxy) + userId | `src/app/api/user/preferences/route.ts` |
| GET, PATCH | `/api/user/profile` | 个人资料：读 / 改（仅 `name` / `bio` 可写） | Bearer or Cookie | `src/app/api/user/profile/route.ts` |
| GET, POST, PUT, PATCH | `/api/user/settings` | 用户设置读写（GET / POST / PUT / PATCH） | Bearer (proxy) + userId | `src/app/api/user/settings/route.ts` |
| GET, POST, PUT, PATCH | `/api/users/settings` | `/api/user/settings` 的复数别名（历史集成路径） | Bearer (proxy) + userId | `src/app/api/users/settings/route.ts` |


### Search (4 route files / 7 methods)

搜索族。全部端点统一走 `requireBearerAuth()`。

**路由族**：`search`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/search/autocomplete` | 搜索补全建议 | Bearer (route + proxy) | `src/app/api/search/autocomplete/route.ts` |
| GET, POST, DELETE | `/api/search/history` | 搜索历史：读 / 写 / 删 | Bearer (route + proxy) | `src/app/api/search/history/route.ts` |
| GET | `/api/search` | 全局搜索 | Bearer (route + proxy) | `src/app/api/search/route.ts` |
| GET, POST | `/api/search/v2` | 高级搜索（多引擎，GET / POST） | Bearer (route + proxy) | `src/app/api/search/v2/route.ts` |


### Admin · Rate Limit (4 route files / 11 methods)

限流管理。`/api/admin/rate-limit/**` 走共享 `checkAdminAuth()`；`/api/rate-limit` 是旧的管理面板路径，路由层**自身不做鉴权**，实际门禁来自 `src/proxy.ts` 的全局 Bearer 兜底。

**路由族**：`admin`、`rate-limit`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, PUT, DELETE, OPTIONS | `/api/admin/rate-limit/rules/[id]` | 单条限流规则：读 / 改 / 删 | Admin (checkAdminAuth) | `src/app/api/admin/rate-limit/rules/[id]/route.ts` |
| GET, POST, OPTIONS | `/api/admin/rate-limit/rules` | 限流规则列表 / 创建 | Admin (checkAdminAuth) | `src/app/api/admin/rate-limit/rules/route.ts` |
| GET, OPTIONS | `/api/admin/rate-limit/statistics` | 限流命中统计（按层 / 按键） | Admin (checkAdminAuth) | `src/app/api/admin/rate-limit/statistics/route.ts` |
| GET, POST | `/api/rate-limit` | 限流管理面板（health / adjust / reset） | Bearer (proxy) | `src/app/api/rate-limit/route.ts` |


### Admin · Security (1 route file / 3 methods)

安全黑名单。使用共享 `checkAdminAuth()`。

**路由族**：`admin`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST, OPTIONS | `/api/admin/security/blacklist` | 安全黑名单：IP / 用户 / API Key | Admin (checkAdminAuth) | `src/app/api/admin/security/blacklist/route.ts` |


### Analytics (2 route files / 4 methods)

分析聚合与导出。`GET /api/analytics/metrics` 路由层不鉴权，靠 proxy 兜底；`/api/analytics/export` 路由层显式 `requireBearerAuth()`。

**路由族**：`analytics`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/analytics/export` | 分析数据导出（CSV / JSON） | Bearer (route + proxy) | `src/app/api/analytics/export/route.ts` |
| GET, POST | `/api/analytics/metrics` | 分析指标聚合（`timeRange` 白名单 + 分页） | Bearer (proxy) | `src/app/api/analytics/metrics/route.ts` |


### Audit Logs (3 route files / 3 methods)

审计日志。`/api/audit/**` 使用 `requireAuditAdmin()`（需 admin 角色 / 审计权限）；`/api/auth/audit-logs` 走 JWT claims 里的 `access:audit_log` / `admin:*` / `*:*` / `role === "admin"` 判定。

**路由族**：`audit`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/audit/export` | 审计日志导出（CSV / JSON） | Audit admin (JWT) | `src/app/api/audit/export/route.ts` |
| GET | `/api/audit/logs/[id]` | 单条审计日志详情 | Audit admin (JWT) | `src/app/api/audit/logs/[id]/route.ts` |
| GET | `/api/audit/logs` | 审计日志查询（分页 / 时间 / 类型过滤） | Audit admin (JWT) | `src/app/api/audit/logs/route.ts` |


### Backup (2 route files / 4 methods)

备份任务族。路由层 `requireBearerAuth()`。

**路由族**：`backup`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, DELETE | `/api/backup/[id]` | 备份详情 / 删除 | Bearer (route + proxy) | `src/app/api/backup/[id]/route.ts` |
| GET, POST | `/api/backup` | 备份任务列表 / 创建 | Bearer (route + proxy) | `src/app/api/backup/route.ts` |


### Data Import & Export (10 route files / 16 methods)

数据进出。`/api/data/**` 与 `/api/import/**` 走 `requireBearerAuth()`；`/api/export/**` 一族统一走 `authMiddleware`（`src/middleware/auth.middleware.ts`）。

**路由族**：`data`、`import`、`export`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/data/export` | 通用数据导出（同步） | Bearer (route + proxy) | `src/app/api/data/export/route.ts` |
| GET, POST | `/api/data/import` | 通用数据导入（同步） | Bearer (route + proxy) | `src/app/api/data/import/route.ts` |
| POST | `/api/export/async` | 异步导出（入队，返回 job） | Bearer (authMiddleware) | `src/app/api/export/async/route.ts` |
| GET | `/api/export/jobs/[jobId]/download` | 下载导出产物 | Bearer (authMiddleware) | `src/app/api/export/jobs/[jobId]/download/route.ts` |
| GET, DELETE | `/api/export/jobs/[jobId]` | 导出任务详情 / 取消 | Bearer (authMiddleware) | `src/app/api/export/jobs/[jobId]/route.ts` |
| GET | `/api/export/jobs` | 导出任务列表 | Bearer (authMiddleware) | `src/app/api/export/jobs/route.ts` |
| GET, POST | `/api/export/sync` | 同步导出（全量或按资源） | Bearer (authMiddleware) | `src/app/api/export/sync/route.ts` |
| GET, DELETE | `/api/import/[taskId]` | 导入任务详情 / 取消 | Bearer (route + proxy) | `src/app/api/import/[taskId]/route.ts` |
| POST | `/api/import/preview` | 导入文件预览与格式校验（不落库） | Bearer (route + proxy) | `src/app/api/import/preview/route.ts` |
| GET, POST | `/api/import` | 导入任务列表 / 创建 | Bearer (route + proxy) | `src/app/api/import/route.ts` |


### Demo (1 route file / 2 methods)

演示端点。`requireBearerAuth()`；命中后经 WebSocket 广播任务状态。

**路由族**：`demo`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/demo/task-status` | 任务状态推送演示（经 WebSocket 广播） | Bearer (route + proxy) | `src/app/api/demo/task-status/route.ts` |


### Feedback (3 route files / 7 methods)

反馈族。`/api/feedback/**` 路由层用 `resolveOptionalAuth()` 做可选身份解析，实际门禁来自 proxy 兜底；`/api/v1/feedback` 是统计摘要，路由层显式 `requireBearerAuth()`。

**路由族**：`feedback`、`v1`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, PATCH, DELETE | `/api/feedback/[id]` | 单条反馈：读 / 更新(admin) / 删除(admin) | Bearer (proxy) + optional identity | `src/app/api/feedback/[id]/route.ts` |
| GET, POST, PATCH | `/api/feedback` | 反馈列表 / 提交 / 更新 | Bearer (proxy) + optional identity | `src/app/api/feedback/route.ts` |
| GET | `/api/v1/feedback` | 反馈统计摘要（总数 / 分类 / 趋势） | Bearer (route + proxy) | `src/app/api/v1/feedback/route.ts` |


### GitHub Integration (2 route files / 2 methods)

服务端代持 `GITHUB_TOKEN` 代理 GitHub API，客户端无需鉴权。

**路由族**：`github`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/github/commits` | 仓库提交列表（服务端代持 GITHUB_TOKEN） | Proxy | `src/app/api/github/commits/route.ts` |
| GET | `/api/github/issues` | 仓库 Issue 列表（不含 PR） | Proxy | `src/app/api/github/issues/route.ts` |


### A2A Protocol (5 route files / 12 methods)

Agent 间通信。整族在 `ROUTE_MANAGED_API_PREFIXES`（`/api/a2a/`）内，路由层用 `withA2AAuth()` 支持 JWT 与 `X-API-Key` 两种凭据。`POST /api/a2a/jsonrpc` 支持 `message/send`、`message/stream`、`tasks/get`、`tasks/list`、`tasks/cancel`、`agent/getCard`、`agent/getExtendedCard`。

**路由族**：`a2a`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST, OPTIONS | `/api/a2a/jsonrpc` | A2A JSON-RPC 2.0 入口（message/send、message/stream、tasks/*、agent/getCard） | A2A credential (JWT / API key) | `src/app/api/a2a/jsonrpc/route.ts` |
| GET, POST, DELETE | `/api/a2a/queue` | Agent 任务队列：查看 / 入队 / 清空 | A2A credential (JWT / API key) | `src/app/api/a2a/queue/route.ts` |
| POST | `/api/a2a/registry/[id]/heartbeat` | Agent 心跳保活（刷新 last_seen） | A2A credential (JWT / API key) | `src/app/api/a2a/registry/[id]/heartbeat/route.ts` |
| GET, PUT, PATCH, DELETE | `/api/a2a/registry/[id]` | 单个 Agent 记录：读 / 改 / 删 | A2A credential (JWT / API key) | `src/app/api/a2a/registry/[id]/route.ts` |
| GET, POST | `/api/a2a/registry` | Agent 注册表：列出 / 注册 Agent | A2A credential (JWT / API key) | `src/app/api/a2a/registry/route.ts` |


### Issues (4 route files / 4 methods)

任务看板写操作族。全部经 `withIssuesAuth()`（manager / admin 角色）。

**路由族**：`issues`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST | `/api/issues/[number]/assignees` | 增删 Issue 指派人（`assignees` 数组） | RBAC (manager/admin) | `src/app/api/issues/[number]/assignees/route.ts` |
| POST | `/api/issues/[number]/labels` | 增删 Issue 标签（`labels` 数组） | RBAC (manager/admin) | `src/app/api/issues/[number]/labels/route.ts` |
| DELETE | `/api/issues/[number]` | 删除 Issue | RBAC (manager/admin) | `src/app/api/issues/[number]/route.ts` |
| PATCH | `/api/issues/[number]/state` | 修改 Issue 状态（`state`=open/closed） | RBAC (manager/admin) | `src/app/api/issues/[number]/state/route.ts` |


### Metrics & Monitoring (7 route files / 11 methods)

可观测性。`/api/metrics/**` 在 `ROUTE_MANAGED_API_PREFIXES` 内，用共享密钥 `METRICS_TOKEN`；`/api/vitals`、`/api/performance/metrics` 的 **POST 写面匿名公开**（proxy 对遥测写面豁免），GET / DELETE 读面仍需 Bearer。

**路由族**：`metrics`、`monitoring`、`vitals`、`web-vitals`、`stream`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/metrics/performance` | 性能指标（Prometheus 同源格式） | Metrics token (METRICS_TOKEN) | `src/app/api/metrics/performance/route.ts` |
| GET | `/api/metrics/prometheus` | Prometheus 抓取端点（text/plain） | Metrics token (METRICS_TOKEN) | `src/app/api/metrics/prometheus/route.ts` |
| GET, HEAD | `/api/monitoring/apm` | APM 状态（Sentry 配置 / 采样 / 健康） | Bearer (proxy) | `src/app/api/monitoring/apm/route.ts` |
| GET | `/api/monitoring/realtime` | 实时监控 WebSocket 升级入口 | Bearer (proxy) | `src/app/api/monitoring/realtime/route.ts` |
| GET | `/api/stream/analytics` | SSE 分析指标实时流 | Bearer (route + proxy) | `src/app/api/stream/analytics/route.ts` |
| GET, POST, DELETE | `/api/vitals` | 服务端遥测：上报 / 查询 / 清理 | Bearer (route + proxy) | `src/app/api/vitals/route.ts` |
| GET, POST | `/api/web-vitals` | 前端 Web Vitals 上报 / 统计 | Bearer (route + proxy) | `src/app/api/web-vitals/route.ts` |


### Multimodal (2 route files / 4 methods)

多模态处理。`requireMultimodalAuth()`（`src/app/api/multimodal/_auth.ts`）要求用户 JWT 且具备 write 角色。

**路由族**：`multimodal`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/multimodal/audio` | 语音合成 / 音频处理 | Multimodal JWT (write role) | `src/app/api/multimodal/audio/route.ts` |
| GET, POST | `/api/multimodal/image` | 图像生成 / 图像处理（百炼 / 火山 provider） | Multimodal JWT (write role) | `src/app/api/multimodal/image/route.ts` |


### Notifications (3 route files / 6 methods)

通知族。`resolveAuthenticatedUserId()` 解析主体，`userId` 用于归属过滤（防 IDOR）。

**路由族**：`notifications`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, PATCH, DELETE | `/api/notifications/[id]` | 单条通知：读 / 更新 / 删除（按归属） | Bearer (proxy) + userId | `src/app/api/notifications/[id]/route.ts` |
| POST | `/api/notifications/bulk` | 批量标记已读 / 批量删除 | Bearer (proxy) + userId | `src/app/api/notifications/bulk/route.ts` |
| GET, POST | `/api/notifications` | 通知列表 / 创建 | Bearer (proxy) + userId | `src/app/api/notifications/route.ts` |


### Performance (4 route files / 9 methods)

性能观测族。`/api/performance/clear` 走 `withAdmin()`，其余走 `requireBearerAuth()`。

**路由族**：`performance`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST, PUT, DELETE | `/api/performance/alerts` | 性能告警规则 CRUD | Bearer (route + proxy) | `src/app/api/performance/alerts/route.ts` |
| POST | `/api/performance/clear` | 清空性能数据 | Admin (withAdmin) | `src/app/api/performance/clear/route.ts` |
| GET, POST, DELETE | `/api/performance/metrics` | 性能指标：查询 / 上报 / 删除 | Bearer (route + proxy) | `src/app/api/performance/metrics/route.ts` |
| GET | `/api/performance/report` | 性能聚合报告 | Bearer (route + proxy) | `src/app/api/performance/report/route.ts` |


### Projects (2 route files / 4 methods)

项目管理。两个路由文件**均在路由层自行鉴权**：均调用 `requireBearerAuth(request)`（缺少或无效的 `Authorization: Bearer <token>` → `401`），并按权限点做二次门禁（无权限 → `403`）：

- `/api/projects`：`GET` 需 `project:read`（返回列表，每项带 `isOwner` 归属标记）；`POST` 需 `project:create`（body 经 Zod 校验，名称首尾空白自动去除，成功返回 `201`）。
- `/api/projects/[id]`：`GET` 需 `project:read`（按 id 查单条，返回记录 + `isOwner`，查无此项目 → `404`）；`DELETE` 需 `project:manage`（删除成功返回 `{ success: true, data: { message: 'Project deleted successfully' } }`，查无此项目 → `404`）。

由于路由层已自守门禁，这两个路由不再依赖 proxy 兜底来挡未认证请求（proxy 层对未列入 `PUBLIC_API_PATHS` / `ROUTE_MANAGED_API_PREFIXES` 的路径仍有全局 JWT 兜底）。

**路由族**：`projects`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/projects` | 项目列表 / 创建项目 | Bearer (route + proxy) + 权限 | `src/app/api/projects/route.ts` |
| GET, DELETE | `/api/projects/[id]` | 项目详情 / 删除项目 | Bearer (route) + 权限 | `src/app/api/projects/[id]/route.ts` |


### Ratings (3 route files / 6 methods)

评分族。路由层用 `resolveOptionalAuth()` 做可选身份解析，实际门禁来自 proxy 兜底。

**路由族**：`ratings`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST | `/api/ratings/[id]/helpful` | 「是否有帮助」投票（字段兼容 helpful / is_helpful） | Bearer (proxy) | `src/app/api/ratings/[id]/helpful/route.ts` |
| GET, PATCH, DELETE | `/api/ratings/[id]` | 单条评分：读 / 更新 / 删除（需归属者或 admin） | Bearer (proxy) + optional identity | `src/app/api/ratings/[id]/route.ts` |
| GET, POST | `/api/ratings` | 评分列表 / 创建（同一用户同一目标只留一条） | Bearer (proxy) + optional identity | `src/app/api/ratings/route.ts` |


### RBAC · v1 (7 route files / 17 methods)

v1 RBAC 管理面。角色 / 权限目录 / 用户角色分配。

**路由族**：`rbac`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/rbac/permissions` | 权限目录列表 | RBAC (admin) | `src/app/api/rbac/permissions/route.ts` |
| GET, POST, DELETE | `/api/rbac/roles/[roleId]/permissions` | 授予 / 回收角色权限 | RBAC (admin) | `src/app/api/rbac/roles/[roleId]/permissions/route.ts` |
| GET, PUT, DELETE | `/api/rbac/roles/[roleId]` | 角色详情 / 更新 / 删除 | RBAC (admin) | `src/app/api/rbac/roles/[roleId]/route.ts` |
| GET, POST | `/api/rbac/roles` | 角色列表 / 创建角色 | RBAC (admin) | `src/app/api/rbac/roles/route.ts` |
| GET, POST, DELETE | `/api/rbac/system` | RBAC 系统状态 / 初始化 / 重置 | RBAC (admin) | `src/app/api/rbac/system/route.ts` |
| GET, POST | `/api/rbac/users/[userId]/permissions` | 直接授予 / 撤销用户权限 | Bearer (withUserAuth) | `src/app/api/rbac/users/[userId]/permissions/route.ts` |
| GET, POST, DELETE | `/api/rbac/users/[userId]/roles` | 用户角色分配 / 移除 | RBAC (manager/admin) | `src/app/api/rbac/users/[userId]/roles/route.ts` |


### RBAC · v2 Fine-grained (10 route files / 17 methods)

v2 细粒度权限。全部 handler 经 `withFineGrainedPermission()`（`src/lib/permissions/v2/middleware.ts`）→ 提取不到用户上下文 → `401`。

**路由族**：`v2`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| PUT, DELETE | `/api/v2/permissions/[permissionId]` | 权限更新 / 删除 | RBAC (fine-grained) | `src/app/api/v2/permissions/[permissionId]/route.ts` |
| POST | `/api/v2/permissions/assign-role` | 给角色授予权限 | RBAC (fine-grained) | `src/app/api/v2/permissions/assign-role/route.ts` |
| GET | `/api/v2/permissions/audit/export` | 权限审计日志导出 | RBAC (fine-grained) | `src/app/api/v2/permissions/audit/export/route.ts` |
| GET | `/api/v2/permissions/audit` | 权限变更审计日志 | RBAC (fine-grained) | `src/app/api/v2/permissions/audit/route.ts` |
| POST | `/api/v2/permissions/remove-role` | 从角色移除权限 | RBAC (fine-grained) | `src/app/api/v2/permissions/remove-role/route.ts` |
| GET, POST, DELETE | `/api/v2/permissions/roles/[roleId]/permissions` | 角色权限授予 / 回收（v2） | RBAC (fine-grained) | `src/app/api/v2/permissions/roles/[roleId]/permissions/route.ts` |
| GET, PUT, DELETE | `/api/v2/permissions/roles/[roleId]` | 角色详情 / 更新 / 删除（v2） | RBAC (fine-grained) | `src/app/api/v2/permissions/roles/[roleId]/route.ts` |
| GET, POST | `/api/v2/permissions/roles` | 角色列表 / 创建角色（v2） | RBAC (fine-grained) | `src/app/api/v2/permissions/roles/route.ts` |
| GET, POST | `/api/v2/permissions` | 细粒度权限目录 / 创建权限 | RBAC (fine-grained) | `src/app/api/v2/permissions/route.ts` |
| GET | `/api/v2/permissions/user/[id]` | 查询某用户全部权限 | RBAC (fine-grained) | `src/app/api/v2/permissions/user/[id]/route.ts` |


### RCA Root Cause (3 route files / 8 methods)

根因分析。全部路由层 `requireBearerAuth()`。

**路由族**：`rca`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/rca/analyze/[incidentId]` | 事件根因分析 | Bearer (route + proxy) | `src/app/api/rca/analyze/[incidentId]/route.ts` |
| GET, POST, PUT, DELETE | `/api/rca/knowledge` | RCA 知识库 CRUD | Bearer (route + proxy) | `src/app/api/rca/knowledge/route.ts` |
| GET, POST | `/api/rca/propagation/[incidentId]` | 故障传播链分析 | Bearer (route + proxy) | `src/app/api/rca/propagation/[incidentId]/route.ts` |


### Reports (3 route files / 4 methods)

报表族。全部路由层 `requireBearerAuth()`。

**路由族**：`reports`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST | `/api/reports/custom` | 自定义报表（按用户配置） | Bearer (route + proxy) | `src/app/api/reports/custom/route.ts` |
| GET, POST | `/api/reports/generate` | 生成报表（GET 预览 / POST 生成） | Bearer (route + proxy) | `src/app/api/reports/generate/route.ts` |
| GET | `/api/reports/templates` | 报表模板列表 | Bearer (route + proxy) | `src/app/api/reports/templates/route.ts` |


### Tasks (1 route file / 2 methods)

异步任务族。路由层 `withAuth()`（= `withUserAuth`）。

**路由族**：`tasks`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET, POST | `/api/tasks` | 任务列表 / 创建任务 | Bearer (route + proxy) | `src/app/api/tasks/route.ts` |


### Tenants · v1 (9 route files / 12 methods)

多租户管理。鉴权分**三种**口径，务必区分。

**路由族**：`v1`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/tenants/[id]/quota` | 租户配额 | Tenant token + permission | `src/app/api/v1/tenants/[id]/quota/route.ts` |
| GET, PUT, DELETE | `/api/v1/tenants/[id]` | 租户详情 / 更新 / 删除 | Tenant token + permission | `src/app/api/v1/tenants/[id]/route.ts` |
| GET | `/api/v1/tenants/[id]/stats` | 租户维度统计 | Tenant token + permission | `src/app/api/v1/tenants/[id]/stats/route.ts` |
| POST | `/api/v1/tenants/accept` | 接受租户邀请 | Bearer | `src/app/api/v1/tenants/accept/route.ts` |
| POST | `/api/v1/tenants/invite` | 邀请成员加入租户 | Tenant token (route-managed) | `src/app/api/v1/tenants/invite/route.ts` |
| POST | `/api/v1/tenants/login` | 租户登录（email + password） | No (public) | `src/app/api/v1/tenants/login/route.ts` |
| GET, POST | `/api/v1/tenants` | 租户列表 / 创建租户 | Tenant token + permission | `src/app/api/v1/tenants/route.ts` |
| POST | `/api/v1/tenants/switch` | 切换当前活跃租户 | Tenant token (route-managed) | `src/app/api/v1/tenants/switch/route.ts` |
| POST | `/api/v1/tenants/transfer` | 在租户间转移成员 | Tenant token (route-managed) | `src/app/api/v1/tenants/transfer/route.ts` |


### Workflow (15 route files / 22 methods)

工作流定义、运行、版本与执行记录。**全部端点统一走 `requireBearerAuth(request)`**（`src/lib/auth/require-bearer.ts`）→ 缺失/非 Bearer/token 无效 → `401`，且鉴权失败时**不访问数据库**；`src/proxy.ts` 的全局兜底同样要求 Bearer（不在 `PUBLIC_API_PATHS` 也不在 `ROUTE_MANAGED_API_PREFIXES`）→ **双保险**。

**路由族**：`workflow`

| 方法 | 路径 | 说明 | 鉴权 | 实现 |
| --- | --- | --- | --- | --- |
| POST | `/api/workflow/[id]/executions/[execId]/cancel` | 取消一次执行 | Bearer (route + proxy) | `src/app/api/workflow/[id]/executions/[execId]/cancel/route.ts` |
| GET | `/api/workflow/[id]/executions/[execId]` | 单次执行详情 | Bearer (route + proxy) | `src/app/api/workflow/[id]/executions/[execId]/route.ts` |
| GET | `/api/workflow/[id]/executions` | 执行历史 | Bearer (route + proxy) | `src/app/api/workflow/[id]/executions/route.ts` |
| GET | `/api/workflow/[id]/history` | 工作流审计历史 | Bearer (route + proxy) | `src/app/api/workflow/[id]/history/route.ts` |
| GET | `/api/workflow/[id]/metrics` | 工作流性能指标 | Bearer (route + proxy) | `src/app/api/workflow/[id]/metrics/route.ts` |
| GET, PUT, DELETE | `/api/workflow/[id]` | 工作流详情 / 更新 / 删除 | Bearer (route + proxy) | `src/app/api/workflow/[id]/route.ts` |
| GET, POST | `/api/workflow/[id]/run` | 运行工作流 / 运行历史 | Bearer (route + proxy) | `src/app/api/workflow/[id]/run/route.ts` |
| GET | `/api/workflow/[id]/stream` | 工作流 SSE 实时事件流 | Bearer (route + proxy) | `src/app/api/workflow/[id]/stream/route.ts` |
| POST | `/api/workflow/[id]/versions/[versionId]/rollback` | 回滚到指定版本 | Bearer (route + proxy) | `src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts` |
| GET, DELETE | `/api/workflow/[id]/versions/[versionId]` | 版本详情 / 删除版本 | Bearer (route + proxy) | `src/app/api/workflow/[id]/versions/[versionId]/route.ts` |
| GET | `/api/workflow/[id]/versions/compare` | 两个版本对比 | Bearer (route + proxy) | `src/app/api/workflow/[id]/versions/compare/route.ts` |
| GET, POST | `/api/workflow/[id]/versions` | 版本列表 / 创建版本 | Bearer (route + proxy) | `src/app/api/workflow/[id]/versions/route.ts` |
| GET, PUT | `/api/workflow/[id]/versions/settings` | 版本设置读取 / 更新 | Bearer (route + proxy) | `src/app/api/workflow/[id]/versions/settings/route.ts` |
| POST | `/api/workflow/history/export` | 导出工作流审计日志（CSV / JSON） | Bearer (route + proxy) | `src/app/api/workflow/history/export/route.ts` |
| GET, POST | `/api/workflow` | 工作流列表 / 创建 | Bearer (route + proxy) | `src/app/api/workflow/route.ts` |


## Appendix A — 历史补充说明

> 本附录保留 R310-C 及更早版本里对若干路由族的**逐方法明细与注意事项**。
> 它**不参与**「By Category」的覆盖率统计（覆盖率只按各小节的端点表格计算），
> 因此这里的散装端点行不会被误判成「文档漏记」，但 Quick Reference 与各小节表格仍必须 100% 覆盖全部路由文件。

### Database — 补充说明

- `OPTIONS /api/database/health` - CORS 预检 (同 CORS 策略)
- `GET /api/database/optimize` - Database health report（**Admin**，`withAdmin`）
- `POST /api/database/optimize` - Run optimization operations（**Admin**，`withAdmin`）
- `PUT /api/database/optimize` - Update pool config（**Admin**，`withAdmin`；仅返回「需重启」提示，不落盘生效）

> ⚠️ 旧文档把 `POST /api/database/optimize` 标为「Auth: No」——已过时。
> R305 起 `GET/POST/PUT` 三个方法统一经 `withAdmin()` 门控（`src/app/api/database/optimize/route.ts`）。

### Search — 补充说明

- `GET /api/search/v2` - Advanced search, multi-engine（Bearer）
- `POST /api/search/v2` - Advanced search via JSON body（Bearer）
- `GET /api/search/autocomplete` - Autocomplete suggestions（Bearer）
- `GET /api/search/history` - Read history（Bearer）
- `POST /api/search/history` - Add history entry（Bearer）
- `DELETE /api/search/history` - Remove one entry / clear all（Bearer）

> 搜索全部端点使用 `requireBearerAuth()`（`src/lib/auth/require-bearer.ts`），无 `Authorization: Bearer` 头即 `401`。
> 分页/限流参数由 `parseBoundedIntParam` 收口（`src/lib/api/pagination.ts`）：`SEARCH_LIST_MAX_LIMIT=1000`、`SEARCH_LIST_MAX_OFFSET=1000`、`AUTOCOMPLETE_MAX_LIMIT=100`；非法值回落默认值而非 NaN。

### Admin · Rate Limit — 补充说明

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

### Admin · Security — 补充说明

- `POST /api/admin/security/blacklist` - Add entry（**Admin**）

> 同样使用 `checkAdminAuth()`（`src/lib/api/admin-auth.ts`），不再是占位实现。

### Auth & Session — 补充说明

- `POST /api/auth/refresh` - Refresh token（body 内 `refreshToken`，JWT 结构校验）
- `GET /api/user/profile` - Read own profile（Bearer 或 `auth_token` cookie）
- `PATCH /api/user/profile` - Update own profile（**仅 `name` / `bio` 可写**）

> R304 加固要点（`src/app/api/user/profile/route.ts`）：
> - 身份来自已验签 token；请求自报的 `user_id`（query 或 body）必须等于 token 主体，否则 `403`（IDOR 防护）。
> - `email` 不可变 → `400`；`id/role/roles/status/permissions/password/metadata` 等字段出现即 `400`（不静默丢弃）。
> - `name` 非空字符串且 ≤ 100 字符；`bio` ≤ 200 字符。
> - `PATCH` 响应体形如 `{ success: true, profile: { id, username, name, email, avatar, bio } }`。

### Feedback — 补充说明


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

### Workflow — 补充说明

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

### Ratings — 补充说明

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

### Tenants · v1 — 补充说明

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

## Total Count

> 以下数字为 **R311-C 于 2026-12-23** 依源码重新统计，**R316-B 于 2026-12-23** 补记 `/api/projects/[id]` 后复核：`src/app/api/**/route.ts` 共 **138** 个路由文件，物理一级模块目录 **43** 个
> （其中 42 个含 route.ts，1 个仅含 `__tests__`、无 `route.ts`：`websocket/`；`src/app/api/__tests__/` 自身不计入）。
> HTTP 方法数按各 `route.ts` 导出的 handler 方法计数（含 `OPTIONS` 预检、`export { GET, ... }` 再导出形式）。
>
> **R311-C 变更**：本文档已从「仅覆盖 50 个路由文件 / 81 个方法（36%）」扩写为
> **覆盖全部 138 个路由文件 / 243 个导出方法（100%）**——
> Quick Reference 与 By Category 两张表都逐条列出每个路由文件（方法 + 路径 + 用途 + 鉴权口径）。
> 一致性测试 `src/test/docs/__tests__/api-endpoints-consistency.test.ts` 已改为
> **动态扫描源码路由目录**并强制本文档覆盖每一个路由族，漏记任意路由族即测试变红。

- **Total Routes**: 138 route files under `src/app/api/`
- **API Modules**: 43 top-level module directories（不含 `__tests__/`）；其中 42 个含 route.ts，1 个仅含测试、无 route.ts（`websocket/`）
- **Total Methods**: 243 exported HTTP handlers（GET 107 / POST 77 / PUT 14 / PATCH 9 / DELETE 28 / HEAD 2 / OPTIONS 6）
- **Protocols**: REST (138 route files), SSE (`/api/stream/**`, `/api/workflow/[id]/stream`), WebSocket (`/api/ws` + `/api/monitoring/realtime`), JSON-RPC (1)

> **统计口径（可复算）**：
> - 路由文件 = `src/app/api/**/route.ts`（`__tests__` 目录下无 `route.ts`，不影响计数）。
> - 模块目录 = `src/app/api/` 下一级子目录，排除 `__tests__`。
> - 方法数 = 每个 `route.ts` 中 `export (async )?function <VERB>` / `export const <VERB> =` /
>   `export { <VERB>, ... }` 三种形式命中的**去重动词**之和。
> - **本文档覆盖率 = 100%**（R311-C 起）：138 个路由文件中每一个都有对应的方法 / 路径 / 说明 / 鉴权条目。
>   复算命令：`find src/app/api -name route.ts | wc -l`。

> **R319-C 复核（2026-12-24）：本文档无需改动，理由如下**——
> 本轮 R319-C 改动的 `scripts/audit-api-test-coverage.mjs`（新增 `--min-coverage` 覆盖率阈值门禁、
> 新增按子树分组统计 / 缺口明细排序）**只影响「契约测试覆盖率」这一独立指标**，
> **未改动路由发现集合与路由文件集合**（复算：`find src/app/api -name route.ts | wc -l` → **138**，
> 与本文档「Total Routes: 138」一致；导出方法数复算 **243**，与「Total Methods: 243」一致；
> 一致性测试 `src/test/docs/__tests__/api-endpoints-consistency.test.ts` 实测 **12 passed / 0 failed**）。
> 且本文档全文不含任何「契约测试覆盖率 / 零测试路由清单」的表述（grep
> `契约测试|contract test|audit-api-test-coverage|零测试` → 0 命中），无可同步的数字。
> **结论：路由数、模块数、方法数、覆盖率全部不变 → 无需改动。**

> **Note**: The project has expanded significantly since v0.1.0. The API now includes modules for:
>
> - Analytics (metrics, export)
> - Audit logs (query, detail, export)
> - Auth & session (login / register / token / refresh / verify / permissions)
> - Backup (jobs, restore, delete)
> - CSP violation reporting
> - Data import & export (sync / async / jobs)
> - Database health & optimization
> - Demo (task status broadcast)
> - Feedback (list / submit / summary)
> - GitHub integration (commits, issues)
> - Health checks (live, ready, detailed)
> - Issues (state, assignees, labels)
> - Metrics & monitoring (Prometheus, APM, realtime, vitals)
> - Multimodal (image, audio)
> - Notifications (list, single, bulk)
> - Performance (metrics, report, alerts, clear)
> - Projects
> - RBAC v1 (roles / permissions / user assignment)
> - RBAC v2 fine-grained permissions (roles / permissions / audit)
> - RCA root cause analysis (analyze / knowledge / propagation)
> - Reports (generate / custom / templates)
> - Search functionality (global / advanced / autocomplete / history)
> - Security & edge (CSRF token, CSP report, revalidate, contact, Sentry test)
> - Tasks
> - Workflow engine (definitions, runs, versions, executions)
> - Ratings & feedback (public optional-identity surface)
> - Multi-tenancy (`/api/v1/tenants/**`)
> - User management (profile / settings / preferences / avatar)

Full endpoint list available in [API-DOCUMENTATION.md](./api/API-DOCUMENTATION.md) and the
authoritative root reference [`API.md`](../API.md).

> **Note**: the previously linked `docs/API-COMPLETE-REFERENCE.md` does **not** exist in this repo; the
> link was pointing at a non-existent file and has been replaced with the two real references above.

---

## File Structure

```
src/app/api/
├── a2a/
│   ├── jsonrpc/ (route.ts)
│   ├── queue/ (route.ts)
│   └── registry/
│       └── [id]/
│           └── heartbeat/ (route.ts)
├── admin/
│   ├── rate-limit/
│   │   ├── rules/
│   │   │   └── [id]/ (route.ts)
│   │   └── statistics/ (route.ts)
│   └── security/
│       └── blacklist/ (route.ts)
├── analytics/
│   ├── export/ (route.ts)
│   └── metrics/ (route.ts)
├── audit/
│   ├── export/ (route.ts)
│   └── logs/
│       └── [id]/ (route.ts)
├── auth/
│   ├── audit-logs/ (route.ts)
│   ├── change-password/ (route.ts)
│   ├── login/ (route.ts)
│   ├── logout/ (route.ts)
│   ├── me/ (route.ts)
│   ├── permissions/ (route.ts)
│   ├── refresh/ (route.ts)
│   ├── register/ (route.ts)
│   ├── token/ (route.ts)
│   └── verify/ (route.ts)
├── backup/
│   └── [id]/ (route.ts)
├── contact/ (route.ts)
├── csp-violation/ (route.ts)
├── csrf-token/ (route.ts)
├── data/
│   ├── export/ (route.ts)
│   └── import/ (route.ts)
├── database/
│   ├── health/ (route.ts)
│   └── optimize/ (route.ts)
├── demo/
│   └── task-status/ (route.ts)
├── export/
│   ├── async/ (route.ts)
│   ├── jobs/
│   │   └── [jobId]/
│   │       └── download/ (route.ts)
│   └── sync/ (route.ts)
├── feedback/
│   └── [id]/ (route.ts)
├── github/
│   ├── commits/ (route.ts)
│   └── issues/ (route.ts)
├── health/
│   ├── detailed/ (route.ts)
│   ├── live/ (route.ts)
│   └── ready/ (route.ts)
├── import/
│   ├── [taskId]/ (route.ts)
│   └── preview/ (route.ts)
├── issues/
│   └── [number]/
│       ├── assignees/ (route.ts)
│       ├── labels/ (route.ts)
│       └── state/ (route.ts)
├── metrics/
│   ├── performance/ (route.ts)
│   └── prometheus/ (route.ts)
├── monitoring/
│   ├── apm/ (route.ts)
│   └── realtime/ (route.ts)
├── multimodal/
│   ├── audio/ (route.ts)
│   └── image/ (route.ts)
├── notifications/
│   ├── [id]/ (route.ts)
│   └── bulk/ (route.ts)
├── performance/
│   ├── alerts/ (route.ts)
│   ├── clear/ (route.ts)
│   ├── metrics/ (route.ts)
│   └── report/ (route.ts)
├── projects/
│   ├── [id]/ (route.ts)
│   └── route.ts
├── rate-limit/ (route.ts)
├── ratings/
│   └── [id]/
│       └── helpful/ (route.ts)
├── rbac/
│   ├── permissions/ (route.ts)
│   ├── roles/
│   │   └── [roleId]/
│   │       └── permissions/ (route.ts)
│   ├── system/ (route.ts)
│   └── users/
│       └── [userId]/
│           ├── permissions/ (route.ts)
│           └── roles/ (route.ts)
├── rca/
│   ├── analyze/
│   │   └── [incidentId]/ (route.ts)
│   ├── knowledge/ (route.ts)
│   └── propagation/
│       └── [incidentId]/ (route.ts)
├── reports/
│   ├── custom/ (route.ts)
│   ├── generate/ (route.ts)
│   └── templates/ (route.ts)
├── revalidate/ (route.ts)
├── search/
│   ├── autocomplete/ (route.ts)
│   ├── history/ (route.ts)
│   └── v2/ (route.ts)
├── sentry-test/ (route.ts)
├── status/ (route.ts)
├── stream/
│   ├── analytics/ (route.ts)
│   └── health/ (route.ts)
├── tasks/ (route.ts)
├── user/
│   ├── avatar/ (route.ts)
│   ├── preferences/ (route.ts)
│   ├── profile/ (route.ts)
│   └── settings/ (route.ts)
├── users/
│   └── settings/ (route.ts)
├── v1/
│   ├── feedback/ (route.ts)
│   └── tenants/
│       ├── [id]/
│       │   ├── quota/ (route.ts)
│       │   └── stats/ (route.ts)
│       ├── accept/ (route.ts)
│       ├── invite/ (route.ts)
│       ├── login/ (route.ts)
│       ├── switch/ (route.ts)
│       └── transfer/ (route.ts)
├── v2/
│   └── permissions/
│       ├── [permissionId]/ (route.ts)
│       ├── assign-role/ (route.ts)
│       ├── audit/
│       │   └── export/ (route.ts)
│       ├── remove-role/ (route.ts)
│       ├── roles/
│       │   └── [roleId]/
│       │       └── permissions/ (route.ts)
│       └── user/
│           └── [id]/ (route.ts)
├── vitals/ (route.ts)
├── web-vitals/ (route.ts)
└── workflow/
    ├── [id]/
    │   ├── executions/
    │   │   └── [execId]/
    │   │       └── cancel/ (route.ts)
    │   ├── history/ (route.ts)
    │   ├── metrics/ (route.ts)
    │   ├── run/ (route.ts)
    │   ├── stream/ (route.ts)
    │   └── versions/
    │       ├── [versionId]/
    │       │   └── rollback/ (route.ts)
    │       ├── compare/ (route.ts)
    │       └── settings/ (route.ts)
    └── history/
        └── export/ (route.ts)
```

> 以上为 `src/app/api/` 下**全部** 138 个 `route.ts` 的实际文件布局（2026-12-23 核对，R316-B 更新）。
> `src/app/api/` 下物理一级目录共 43 个（其中 42 个含 route.ts，1 个仅含 `__tests__`：`websocket/`）、138 个 `route.ts`；
> 本树与本文档 Quick Reference / By Category 两表逐条对应（138 / 138，100% 覆盖）。

---

## Appendix B — 通用请求体语义：非法 JSON → 400（R323–R326）

> 本附录记录 R323–R326 这条线对**所有**带 JSON 请求体的端点统一后的请求体解析语义。
> 它是**跨端点的通用约定**，不改变任何端点的方法数、路由文件数与成功路径语义。

### B.1 语义（R331-C 校正：移除旧口径列，仅保留现行语义）

| 请求体形态 | 现语义 | 说明 |
| --- | --- | --- |
| **非法 JSON**（语法错误，如 `not-json`、截断的 JSON） | **`400`** | 客户端输入错误，不应是服务端错误 |
| **空 body**（空串 / 纯空白） | **`400`** | 除非端点显式声明「允许空 body」 |
| **合法 JSON 但顶层是 `null` / 标量**（数字 / 字符串 / 布尔） | **`400`** | 形状不符合「JSON 对象」契约 |
| **合法 JSON 但顶层是数组** | **`400`** | 除非端点显式声明「允许数组」 |
| 合法 JSON 对象 | 不变 | 字段校验、鉴权顺序、状态码、响应体结构一律不变 |

### B.2 实现方式

统一走公共工具函数 `readJsonBody`：

| 端 | 工具路径 | 导入别名 |
| --- | --- | --- |
| 后端主仓 `src/app/api/**` | `src/lib/api/read-json-body.ts` | `@/lib/api/read-json-body` |
| 前端子应用 `7zi-frontend/src/app/api/**` | `7zi-frontend/src/app/api/_lib/read-json-body.ts` | `@/app/api/_lib/read-json-body` |

两份实现**逐行等价**（仅注释里的任务编号不同），返回结构统一为：

- 成功 → `{ ok: true, data }`
- 失败 → `{ ok: false, reason }`，其中
  - `reason: 'invalid-json'` — 空 body 或 JSON 语法非法
  - `reason: 'invalid-body'` — JSON 合法但顶层是 `null` / 标量 / 数组

选项：`allowEmpty`（允许空 body）、`emptyValue`（空 body 的默认值）、`allowArray`（允许顶层数组）。

**完整契约见 [`docs/API_UTILITIES_CONTRACT.md` §9](./API_UTILITIES_CONTRACT.md)**（含签名、语义表、典型接入姿势与前后端一致性说明）。

### B.3 不变式

1. **鉴权 / 限流检查仍在 body 解析之前** —— `401` / `403` 的触发顺序与语义不变。
2. **成功路径语义一律不变** —— 字段校验规则、状态码、响应体结构均不变。
3. 端点若本就允许空 body / 允许数组，用 `allowEmpty` / `allowArray` / `emptyValue` **显式表达**，而非放任默认值。

### B.4 回归防护

裸 `await request.json()` / `await req.json()` 的回归由静态门禁阻断：

```bash
node scripts/audit-api-test-coverage.mjs --check-json-guard
```

命中 → exit 1（CI 独立 step，未加 `continue-on-error` / `|| true`）。详见 `CHANGELOG.md` 的 `[未发布] / 2026-12-25` 段落。

> ✅ **数字已定稿（R328-C，2026-12-26）**：
> - 后端 `src/app/api/**` 共 **138** 个 `route.ts`，其中 **71** 个已收敛到 `readJsonBody`；
> - 前端 `7zi-frontend/src/app/api/**` 共 **58** 个 `route.ts`，其中 **35** 个已收敛；
> - 静态门禁实测：**扫描 203 个文件（跳过测试文件 348 个）｜裸 json 解析命中 0 条 → 通过**（exit 0）；
> - 契约测试覆盖：**196 个路由 100.0%**（后端 138 + 前端 58，零测试 0），基线条目 **0 条**。
>
> 实测命令与完整报告见 [`docs/reports/2026-12-26-R328-C-docs-finalize.md`](./reports/2026-12-26-R328-C-docs-finalize.md)
> 与 [`docs/reports/2026-12-25-R326-A-backend-json-convergence.md`](./reports/2026-12-25-R326-A-backend-json-convergence.md)。

---

## Documentation

- Full API documentation: [`docs/api/API-DOCUMENTATION.md`](./api/API-DOCUMENTATION.md)
- Authoritative reference: root [`API.md`](../API.md)
- Archived snapshot (2026-04-30): [`docs/API.md`](./API.md) — 以根 `API.md` 为准

**Last updated**: 2026-12-26 (R331 · Appendix B.1 语义表移除「旧语义 → 500」列，仅保留现行 400 语义；头部实测状态回灌为 R331 实测终值。后端 `src/app/api` 套件 280 文件 / 4696 用例 0 failed，前端 65 文件 / 947 用例 0 failed；两侧 tsc / eslint 均 0 error。路由数 / 方法数 / 成功路径语义均不变)
