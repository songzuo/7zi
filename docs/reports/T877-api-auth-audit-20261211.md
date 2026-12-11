# T877 API 路由鉴权与输入校验审计（2026-12-11）

> 只读审计，未改业务代码、未 commit。范围：`src/app/api/**`（全量 111 个 `route.ts` 已扫描指纹）、`src/proxy.ts`、`src/lib/middleware/security.ts`、`src/lib/auth/middleware-rbac.ts`、`src/lib/agents/a2a/auth.ts`，以及 `7zi-backend/websocket-service`、`7zi-backend/workflow-service`（任务称 workflow-engine，仓内实际为 workflow-service，`7zi-backend/workflow-engine/` 仅剩 `node_modules` 空壳）。抽查 20 个代表性路由逐行核验，见下表。

## 1. 中间件与鉴权判定入口（结论先行）

| 入口 | 位置 | 作用 | 是否鉴权 |
|---|---|---|---|
| `proxy()`（Next middleware） | `src/proxy.ts:253-291`，matcher `:298-308` | 仅限流、CORS、安全头、i18n；API 分支直接 `NextResponse.next()` | **否**。无全局鉴权层，每个路由必须自带 wrapper——漏包即裸奔 |
| `withSecurity` 及变体 | `src/lib/middleware/security.ts:226`，`withPublicSecurity:519`、`withAuthSecurity:526`、`withProtectedSecurity:545`、`withAdminSecurity:560` | 限流/防爆破/清洗/CORS/安全头/日志 | **否**（只清洗不限权）。注意 `:148-210` 注释自述：无 schema 时仅清洗字符串里的 markup，handler 读 `request.json()` 仍见原文（后经 patch 才替换），不能当校验用 |
| `withUserAuth` / `withAdmin` / `withManagerOrAdmin` / `withRole` / `withPermissions` | `src/lib/auth/middleware-rbac.ts:44,116,179,221,284` | Bearer/cookie JWT 验签 + 角色/权限判定 | 是（仓内主鉴权） |
| `withAuth()` | `src/middleware/auth.ts:8` | JWT 验签后注入 `x-user-id` 请求头 | 是 |
| `withA2AAuth` | `src/lib/agents/a2a/auth.ts:153`（JWT `:114` / X-API-Key `:128`） | A2A 专用双凭据 | 是 |
| `requireAuditAdmin` / `checkAdminAuth` | `src/lib/audit/route-guards.ts`、`src/lib/api/admin-auth.ts` | 审计/管理端点管理员判定 | 是 |

## 2. 历史已修项核对（不重复报）

| 历史项 | git 证据 | 当前状态 |
|---|---|---|
| export 分页上限 + 路径穿越 | `86a4f9e6ec` fix(export)；下载端已 `path.resolve` + 前缀校验 `src/app/api/export/jobs/[jobId]/download/route.ts:41-42` | 已修，不重复报（但 `data/export` 的 `filters.where` 拼接是另一条线，见 §4） |
| `/api/auth/me` 自递归 | `e48fa4b59c`；现 `src/app/api/auth/me/route.ts:41-48` 正确调用 `handler(request)` | 已修 |
| 审计端点鉴权 | `requireAuditAdmin`（`src/app/api/audit/logs/[id]/route.ts:23`）；`src/app/api/audit/logs/route.ts:34-38`、`export/route.ts:16-20`、`auth/audit-logs/route.ts:56-60` 均有管理员判定 | 已修 |
| T241 webhook 签名 | `a51a2c26ee`（`src/lib/workflow/triggers.ts` HMAC-SHA256 + `timingSafeEqual`） | 已修 |
| T245 限流跳过恢复 | `1227caa270` test(rate-limit) 恢复 RedisAdapter 用例；`src/lib/middleware/security.ts` 限流链未见 `skip` 残留 | 已修（测试面） |

## 3. 抽查路由明细（20 个）

鉴权状态：✅ 有 / ❌ 无 / ⚠️ 有但可绕。校验状态：✅ zod/ schema / 手写类型校验 / ❌ 裸 cast。

| # | 路由文件 | 鉴权 | 校验 | 风险 | 证据 | 建议修复 |
|---|---|---|---|---|---|---|
| 1 | `src/app/api/auth/login/route.ts` | ✅ 公开端点（登录本身）+ `withAuthSecurity` 限流防爆破 | ⚠️ 手写（email 格式+非空） | 低 | `POST:225-227` 包 `withAuthSecurity`；`body` 解构 `:167` | 迁 zod schema；其余维持 |
| 2 | `src/app/api/auth/register/route.ts` | 同上 | ⚠️ 手写 | 低 | `POST:237-239` | 同上 |
| 3 | `src/app/api/auth/me/route.ts` | ✅ `withProtectedSecurity`+`withUserAuth` | —（无体） | 低 | `:15-16,:41-48` | 已修自递归，保持 |
| 4 | `src/app/api/auth/token/route.ts` | ✅ 公开（agent/apiKey 本身即凭据） | ✅ zod `tokenRequestSchema.safeParse:49` | 低 | `:44-49,:142 authenticateAgent` | 保持 |
| 5 | `src/app/api/auth/audit-logs/route.ts` | ✅ 管理员（Bearer+verify+admin 角色） | ⚠️ 手写日期/分页（`parsePaginationParams` 有界） | 低 | `:56-60`；导出分支 `:129-148` | 已修审计鉴权，保持 |
| 6 | `src/app/api/audit/logs/route.ts` + `logs/[id]/route.ts` + `export/route.ts` | ✅ `requireAuditAdmin` | ⚠️ 手写 | 低 | `logs/route.ts:34-38`；`[id]/route.ts:23`；`export/route.ts:16-20` | 已修，保持 |
| 7 | `src/app/api/backup/route.ts` | ❌ **无**（`GET()` 无参 `:22`） | ❌ 无 | **高** | `:22 GET`、`:37 POST` 裸导出，无任何 wrapper/verify | 包 `withAdmin`；POST 限频 |
| 8 | `src/app/api/backup/[id]/route.ts` | ❌ **无**（`_request` 未用 `:23,:54`） | ❌ 无（id 未做格式校验） | **高** | `:23 GET`、`:54 DELETE` 直调 `getBackup/deleteBackup` | 包 `withAdmin`；id 限 UUID；`backup-core.ts:353,399` 的 `path.join(dir, metadata.filename)` 依赖归档元数据干净，建议加 `path.resolve` 前缀断言（纵深） |
| 9 | `src/app/api/revalidate/route.ts` | ⚠️ 共享密钥，但 `secret !== process.env.REVALIDATION_SECRET`（`:21,:57`）；env 未配且请求不带 secret 时 `undefined !== undefined` 为 false → 可能放行 | ❌ 裸（`body.path` 直接进 extract | **中**（可升**高**：未配 env 时） | `:21,:57`；测试 `__tests__/route.test.ts:327-341` 只覆盖「带错 secret」一侧，未覆盖「双 undefined」 | fail-closed：env 为空直接 401；恒定时间比较（参照 T241 的 `timingSafeEqual`） |
| 10 | `src/app/api/export/jobs/[jobId]/download/route.ts` | ✅ `withUserAuth:65` + job 归属校验 `:74-80` | ✅ jobId 模式 `:47` | 低 | `:41-49` resolve+前缀+扩展名三重防护 | 已修（86a4f9e6ec），保持 |
| 11 | `src/app/api/data/export/route.ts` | ✅ `withAdminSecurity:42,87` | ❌ **裸 cast**：`body as ExportOptions`（`:81`）；`tables`/`filters[].where` 原样透传进 `src/lib/data-import-export.ts:221-222 query += WHERE ${filter.where}` | **高** | 路由 `:78-81`；下游 `:217-224`（表名虽走白名单 `:141-143`，`where` 子句无任何清洗/参数化） | 路由层 zod：`filters[].where` 禁止或强制参数化（`{where, params}` 绑定）；`tables` 走枚举 |
| 12 | `src/app/api/tasks/route.ts` | ✅ `withAuth:423,491`（`src/middleware/auth.ts:8`） | ⚠️ 手写类型校验 `:252,271,310` | 低 | `:422-423,:490-495` | 保持；可迁 zod 统一错误格式 |
| 13 | `src/app/api/rbac/users/[userId]/roles/route.ts` | ✅ `withManagerOrAdmin:20,69,146` | ⚠️ 手写（roles 数组+枚举过滤 `:83,100`） | 低 | `:20,:69,:146` | 保持 |
| 14 | `src/app/api/rbac/users/[userId]/permissions/route.ts` | ✅ `withUserAuth:21,72` | ⚠️ 手写 | 低 | `:20-21,:71-72` | 保持 |
| 15 | `src/app/api/user/preferences/route.ts` | ✅ 自研 `resolveAuthenticatedUserId:47-72`（Bearer/cookie + verify + token 主体校验，防 IDOR） | ✅ 白名单字段+类型校验 `:87-145` | 低 | `:47,:57,:60`；请求 `user_id` 仅交叉校验 `:74-77` | 范例实现，建议抽为公共 helper 供其他路由复用 |
| 16 | `src/app/api/a2a/registry/route.ts` | ✅ `withA2AAuth:19,76` + `canAccessAgent` 可见性过滤 `:44,119` | ⚠️ 手写（必填+数组类型 `:90-102`） | 低 | `:19,:76,:86-102` | 保持；`body.metadata/load` 可加 schema 上限 |
| 17 | `src/app/api/a2a/queue/route.ts` | ✅ `withA2AAuth:19,63,125` | ⚠️ 手写必填 `:80`；`payload` 原样入队 `:92` | 低 | `:63-92` | 保持 |
| 18 | `src/app/api/a2a/jsonrpc/route.ts` | ✅ `withA2AAuth:148-156`（注意传 `POSTHandler` 防自递归） | ✅ `jsonRpcRequestSchema` + `validateBody`（`src/lib/api/validation.ts`）`:77-91` | 低 | `:148,:186 JSON.parse` 后入 schema | 保持 |
| 19 | `src/app/api/workflow/route.ts`、`workflow/[id]/route.ts`、`workflow/[id]/run/route.ts` | ❌ **三件套全无**（`POST:22`、`[id]/run POST:20` 裸导出） | ❌ 手写仅 `name` 非空/id 非空；`nodes/edges/config` 原样透传（`route.ts:24-55`）；`run` 的 `body.inputs` 直喂引擎（`run:96-103`），`triggeredBy` 采信请求体 `body.userId:97` | **高** | 见左；`workflowEngine.executeInstance:102` 未授权即可触发执行 | 包 `withUserAuth`（写）/`withAdmin` 或按属主校验；`triggeredBy` 改令牌主体；nodes/edges 走 zod schema + 尺寸上限 |
| 20 | `src/app/api/v1/tenants/route.ts` + `invite/route.ts` | ✅ `requirePermission/requireIdentity`（`route.ts:24,50`）；invite 走 `tenantAuthMiddleware:15` | ⚠️ 手写必填（`invite:24`）；`role` 未做枚举校验 | 中 | `route.ts:21-67`；`invite:21-38`（`body` 透传 `tenantAuthService.inviteToTenant`） | `role` 加枚举白名单；email 加格式校验 |
| 21 | `src/app/api/feedback/route.ts`（`[id]/route.ts:18-21` 转发 `DELETE_FEEDBACK`） | ❌ **DELETE 无鉴权**（`:483-485` 注释自述「in production, verify JWT here」）；PATCH 有真验签 `:359-382`（不一致） | ⚠️ 手写 | **高** | `DELETE_FEEDBACK:472-503`；对照 `PATCH:359-382` | DELETE 复用 PATCH 的 Bearer+admin 判定（函数抽取） |
| 22 | `src/app/api/ratings/route.ts`（`[id]/route.ts:20-22` 转发） | ⚠️ **伪鉴权**：`x-user-id` 请求头直采（`:440`），客户端可控；`:455` 注释自述未验 JWT；且 `userId==='admin'` 字符串即管理员 | ❌ 无 | **高** | `:437-463`；另 `:508 POST_HELPFUL` 同模式 | 改 `withUserAuth` 注入主体；`x-user-id` 一律不作身份依据（`src/lib/tenant/identity.ts:6-7` 已有同款警告） |
| 23 | `src/app/api/multimodal/image/route.ts` | ❌ **无**（`POST:193` 裸导出；`GET:431` 同样） | ⚠️ 有（类型白名单 `:122-135`、maxSize/quality 校验），但无文件大小强制上限与内容嗅探；允许 `image/svg+xml:134`（含脚本风险，取决于下游渲染） | 中 | `:122-146,:193,:431` | 包 `withUserAuth`；服务端嗅探魔数；SVG 剥离脚本或禁；加体积上限 |
| 24 | `src/app/api/multimodal/audio/route.ts` | ❌ **无**（`POST:363`、`GET:607`） | ⚠️ 同上（`validateAndParseFormData:192-238`） | 中 | `:363,:607` | 同上（包鉴权+限流+体积上限） |
| 25 | `src/app/api/import/route.ts` + `import/preview/route.ts` | ❌ **无**（`POST:14`/`preview POST:14`） | ❌ `JSON.parse(optionsJson)` 裸入（`import/route.ts:24-25`），无 try 兜底外校验；`preview` 的 `maxRows:25` 无上限钳制 | **高** | `import/route.ts:14-37,59`；`preview/route.ts:14-25` | 包 `withAdmin`（数据导入=写库）；options 走 zod；maxRows 钳制复用 `parseBoundedIntParam` |
| 26 | `src/app/api/demo/task-status/route.ts` | ❌ **无** | ⚠️ 手写（state 枚举 `:22-28`） | 中 | `:11-46`：任意人可 POST 伪造任务状态并广播（`broadcastTaskStatusUpdate:41`、`broadcastTaskStatusToUser:45` 的 `userId` 亦由请求体给出） | 生产禁用或迁 `__tests__`/dev-only；至少包 `withAdmin`，`userId` 改令牌主体 |
| 27 | `src/app/api/database/optimize/route.ts` | ✅ `withAdmin:242,324`（GET `:84` 无鉴权但只读状态，建议一并收口） | ✅ zod `safeParse:136`（operations 枚举） | 低 | `:70-84,:129-141,:242` | 范例；GET 建议同样 `withAdmin` |
| 28 | `src/app/api/database/health/route.ts` | ❌ 无（仅 `withCors`+`withRateLimit:133-135`，50/min） | —（无体） | 中 | `:133-135`：慢查询/索引/DB 大小等运维面信息可匿名枚举 | 包 `withAdmin` 或共享密钥（参照 prometheus 模式） |
| 29 | `src/app/api/metrics/prometheus/route.ts` | ✅ `METRICS_TOKEN` Bearer；未配 token 时非生产放行、生产 fail-closed `:29-37` | — | 低 | `:32-37,:41-45` | 范例实现（不得回显异常 `:62-67`）；建议比较改恒定时间 |
| 30 | `src/app/api/monitoring/apm/route.ts` | ❌ **无**（`GET:62` 裸导出） | — | 中 | `:62` 起：Sentry DSN 存在性/环境/采样率/内存/agent 统计可匿名读取 | 包 `withAdmin` 或共享密钥 |
| 31 | `src/app/api/performance/clear/route.ts` | ✅ `withAdmin:57-58` | — | 低 | `:57-58` | 保持 |
| 32 | `src/app/api/sentry-test/route.ts` | ❌ **无**（`GET:11`） | ⚠️ `type` 未校验枚举 | 低-中 | `:11-48`：匿名可灌 Sentry 事件（配额消耗/告警噪声），响应回显 DSN 前 30 字符 `:46,69` | `NODE_ENV==='production'` 直接 404；或包 `withAdmin` |
| 33 | `src/app/api/search/history/route.ts` | ❌ **无**（GET/POST/DELETE 裸导出 `:16,79,114`） | ✅ `limit` 有界 `parseBoundedIntParam`；POST 校验 query 类型 `:85` | 中 | `:16-28,:79-96,:114-141`：DELETE 无 query 即清空全局历史 | 包 `withUserAuth` 并按用户分桶；DELETE 限管理员 |
| 34 | `src/app/api/contact/route.ts` | ❌ 无（公开表单，设计如此） | ✅ 手写类型+邮箱正则+长度 `:29-61`（`message` 10-500） | 低 | `:27-61` | 保持；建议经 `proxy` 限流兜底（已具备） |
| 35 | `src/app/api/github/issues/route.ts` | ❌ 无（公开代理，设计如此） | ✅ zod `validateQuery:69` | 低 | `:63-80`：服务端持 `GITHUB_TOKEN`，owner/repo 由校验后参数拼 URLSearchParams `:96-106`，无 SSRF 面 | 保持 |
| 36 | `src/app/api/admin/security/blacklist/route.ts` | ✅ `checkAdminAuth:61,111` | ✅ zod `safeParse:72,121` | 低 | `:59-72,:109-121` | 范例实现，保持 |
| 37 | `src/app/api/projects/route.ts` | ❌ 无（空桩：GET 返 `[]:13-15`，POST 返 `{}:20-22`，不读体不写库） | ❌ 无 | 低（桩） | `:13-22` | 接上真实实现前先包鉴权模板，防后续直写无鉴权 |

## 4. 疑似高危清单（按利用面排序）

1. **`/api/backup` 全系列无鉴权**（`src/app/api/backup/route.ts:22,37`、`src/app/api/backup/[id]/route.ts:23,54`）：匿名可枚举备份列表、创建备份、**下载他人备份全文、删除备份**（`deleteBackup` 走 `backup-core.ts:390-430`）。后果：整库数据外泄 + 可用性破坏。修复：`withAdmin` 全量包裹（范例见 `database/optimize/route.ts:242`）。
2. **`/api/data/export` 的 `filters[].where` 原样拼 SQL**（路由 `…/data/export/route.ts:81` 裸 cast；下游 `src/lib/data-import-export.ts:221-222` `query += WHERE ${filter.where}`，`params` 仅在调用方自带时才绑定）。虽有 `withAdminSecurity` 前置，但管理员 token 若被盗/被 CSRF 利用即全表脱库；且 SQL 注入面存在。修复：禁传裸 `where` 或强制 `{where, params}` 参数化 + zod 校验。
3. **`/api/workflow` 与 `/api/workflow/[id]/run` 无鉴权且可触发执行**（`workflow/route.ts:22-76`、`[id]/run/route.ts:20-103`、`executeInstance:102`）。匿名可建/改/删工作流并**直接运行**（含 agent 节点），`triggeredBy` 采信请求体 `body.userId:97` 伪造审计源。修复：`withUserAuth` + 属主/角色校验 + 输入 schema。
4. **`/api/feedback/[id]` DELETE 假鉴权**（`feedback/route.ts:483-485` 注释明示未验 JWT，`[id]/route.ts:18-21` 直接转发）：匿名删任意反馈（对照同文件 PATCH `:359-382` 已有真验签，形成「一端有锁一端敞开」）。修复：复用 PATCH 判定。
5. **`/api/ratings/[id]` DELETE 伪鉴权**（`ratings/route.ts:440` `x-user-id` 直采、`:455` 自述未验 JWT、`'admin'` 字符串即管理员）：改一个请求头即可删他人评分并冒充管理员。仓内 `src/lib/tenant/identity.ts:6-7` 已明示此头不可信，此处仍在用。修复：`withUserAuth` 注入主体。
6. **`7zi-backend/workflow-service` 零鉴权 + SSRF 面**（见 §5）：匿名建/删工作流、触发执行、AI 生成；`HttpExecutor` 节点可出网。修复：加 Bearer 中间件（与 websocket-service 同密钥 `getJWTSecret` 模式），`CORS_ORIGIN` 默认 `*`（`index.js:41`）收紧。
7. **`7zi-backend/websocket-service` demo 模式 fail-open**（`index.js:196-247`：无 token 或验签失败均 `next()` 放行并自造身份；`userId` 由客户端 `handshake.auth.userId` 给）：匿名可冒充任意用户加入房间、收 `user:<id>` 私信、伪造 `doc:operation`。修复：生产强制验签，demo 仅 `NODE_ENV!=='production'`（现 `jwt-secret.js` 已有 dev fallback 思路 `:28-67`，把放行逻辑对齐之）。
8. **`/api/revalidate` 双 undefined 放行**（`revalidate/route.ts:21,57`）：`REVALIDATION_SECRET` 未配且请求体不带 `secret` 时比较相等 → 匿名触发任意路径 revalidate（缓存投毒/击穿）。修复：env 为空 fail-closed 401 + 恒定时间比较。
9. **`/api/import` 无鉴权写库入口**（`import/route.ts:14-37`、`preview/route.ts:14-25`）：匿名上传文件建导入任务并异步执行（`executeTask:33`），`options` 无 schema、无大小限制。修复：`withAdmin` + zod + MIME/魔数校验 + 体积上限。

## 5. 7zi-backend 关键入口

### websocket-service（`7zi-backend/websocket-service/src/index.js`，671 行）
| 入口 | 鉴权 | 证据 | 风险 |
|---|---|---|---|
| Socket 握手 | ⚠️ fail-open demo | `authenticateSocket:196-247`（无 token `:202`、无效 token `:236` 均放行）；JWT 密钥 `getJWTSecret():36` 走 `src/lib/jwt-secret.js:28-67`（长度≥32 校验、生产禁 dev fallback，这部分是范例） | **高**：见 §4-7 |
| 事件 `room:join:276` / `doc:operation:364` / `cursor:move:422` 等 | 继承握手身份，无二次房间权限校验 | `setupSocketHandlers:253` 起 | 中：任意 `roomId` 加入 |
| HTTP `/stats`、`/api/v1/ws/stats` | ❌ 无 | `:561-575`（`rooms` 全量数组外泄） | 中：侦察面 |
| HTTP `/api/v1/ws/rooms/:id` | ❌ 无 | `:577-590` | 中 |
| CORS / buffer | `ALLOWED_ORIGIN:32` 默认 localhost（可配）；`maxHttpBufferSize: 1e8:604`（100MB） | `:597-604` | 低-中：100MB 上限偏大，建议下调 |

### workflow-service（任务所指 workflow-engine，仓内实为 `7zi-backend/workflow-service/src/index.js`，近 700 行；`7zi-backend/workflow-engine/` 只剩空 `node_modules`）
| 入口 | 鉴权 | 证据 | 风险 |
|---|---|---|---|
| `POST/GET/PUT/DELETE /api/workflows` | ❌ 无任何 `Authorization`/jwt 中间件（全文仅 `cors:66`、`bodyParser:70-72`） | `POST:118`（`req.body` 原样 `registerWorkflow:128`）、`PUT:165`（`{...workflow, ...req.body}` 透传）、`DELETE:197` | **高** |
| `POST /api/workflows/:id/execute` 及 pause/resume/cancel | ❌ 无 | `execute:220` 起全系列 | **高**：匿名触发/操纵执行 |
| `POST /api/templates`、`POST /api/templates/import`、`/api/ai/generate`、`/api/ai/optimize` | ❌ 无 | `templates:437+`、`ai:452+` | 中-高：AI 接口匿名调用耗配额；`…/import:438` 请求体透传建模板 |
| CORS | ❌ 默认 `*` | `CORS_ORIGIN … || '*':41` | 中 |
| `HttpExecutor` 节点出网 | ❌ 无 | `registerExecutor('http', HttpExecutor):96` 一带 | 中-高：若工作流可被匿名创建即 SSRF/内网探测面 |
| `/health`、`/api/v1/workflow/health`、`/metrics` | ❌ 无（计数级，低敏） | `:480+` | 低 |

修复要点（两服务通用）：在入口加一道 Bearer 中间件（密钥来源与 `websocket-service/src/lib/jwt-secret.js` 一致，生产缺密钥 fail-closed 而非 demo 放行）；CORS 白名单收紧；workflow-service 的执行/写入类接口对请求体加 schema（节点数、单节点尺寸、`10mb:71` body 上限建议下调并按端点分级）。

## 6. 横切观察

- **无全局鉴权是根源**：`src/proxy.ts:253-291` 只限流+安全头，API 分支直接放行（`:282-291`）。111 个路由里凡是「裸导出 `export async function POST`」的都需逐个过。建议补一份路由清单对账（CI 门禁：`route.ts` 必须出现 `with*`/`checkAdmin*`/`require*`/`verify` 之一或显式标注公开白名单）。
- **做得对的范例**值得推广：`user/preferences`（令牌主体+白名单校验）、`database/optimize` 与 `admin/security/blacklist`（`withAdmin`+zod）、`a2a/*`（`withA2AAuth`+可见性过滤）、`metrics/prometheus`（密钥+fail-closed+不回显异常）。
- **`x-user-id` 伪身份**：`ratings/route.ts:440,508` 仍在用，与 `tenant/identity.ts:6-7` 的已知警告冲突，应全仓清查（`src/lib/rate-limiting-gateway/middleware/multi-layer.ts:553` 等仅限流场景可留，凡作鉴权依据的必须改）。
- **路径拼接**：API 层仅 `export/jobs/[jobId]/download` 有 `path.*`（`:41-42`，已防护）；备份链路 `backup-core.ts:353,399,450` 用 `path.join(dir, filename/id)`，`filename` 来自归档元数据（非请求直入），`restore` 的候选名 `450` 由 `backupId` 拼接——因备份接口本身无鉴权（§4-1），建议一并做根目录前缀断言纵深防御。
- **数字型 GET 假公开面**：`database/health:133`、`monitoring/apm:62`、`search/history:16`、`sentry-test:11` 均为「只读但含运维/行为信息」且无鉴权，建议统一按 `metrics/prometheus` 的共享密钥或 `withAdmin` 收口。

## 7. 审计方法与局限

- 方法：全量 111 个 `route.ts` 指纹扫描（wrapper/verify/zod/fs/path/`request.json`）→ 20+ 路由逐行核验；`git log` 按关键词（export/路径穿越/auth/me/审计/webhook/T241/T245/限流）核对已修项后再定级；后端两服务通读入口文件。
- 局限：未做动态测试（纯静态只读审计）；`7zi-frontend/` 副本未在范围（任务限定 `src/app/api` 与 `7zi-backend`）；个别无鉴权路由若部署层（反代/WAF）另设限制，实际暴露面以生产配置为准，建议上线前在真实环境以匿名请求复测 §4 清单。
