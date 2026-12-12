# R184-B API 与路由一致性审计报告

- 日期：2026-12-12
- 范围：只读审计，未修改业务代码。工作区 `/root/.openclaw/workspace`，分支 `main`。
- 方法：静态枚举后端路由定义 + 前端 `fetch` 调用（无 axios 依赖，`7zi-frontend/package.json` 无 axios）；路径归一化（去 query、`${id}`→`:id`、`[id]`→`:id`）后比对。不含运行时验证、测试/e2e 调用、外部第三方 API。

## 1. 架构速览（关键背景）

前端仓库同时承载两种“后端”：

| 层 | 位置 | 说明 |
|---|---|---|
| A. Next.js App Router API | `7zi-frontend/src/app/api/**/route.ts`（55 文件） | 与前端同仓部署，路径即 `/api/...` |
| B. 独立 Express 工作流服务 | `7zi-backend/workflow-service/src/index.js` | 端口 3001（`workflow-engine/server.js:17,24` 仅懒加载转发到它，本身无路由）；`7zi-frontend/next.config.ts` 无 `/api/workflows` rewrite/proxy 规则（grep `rewrite` 无命中） |

> 含义：前端对 `/api/workflows*` 的调用（示例代码）在同源下只能命中 Next 的 `[workflowId]/versions|rollback`，裸 `/api/workflows`、`/api/workflows/:id`、`/api/templates`、`/api/executions` 等在 Next 层无处理器，须依赖 B 或代理——当前静态配置未见代理，属高风险错配（见 §3.2）。

## 2. 后端路由枚举

### 2.1 Next API（55 文件，方法处理器计数见附录 A2）

主要文件：`src/app/api/{a2a/{jsonrpc,queue,registry},agents/learning{,/adjust,/[agentId]},ai/{chat,chat/stream,conversations,suggestions},alerts/{history,rules,rules/[id]},analytics/{anomalies,nodes,overview,resources,trends},auth{,/login,/logout},csrf/token,data/import,email,feedback{,/export,/response,/stats},health,mcp/rpc,metrics,notifications{,/[id],/enhanced,/preferences/[userId],/socket,/stats},performance/{alerts,cache,queries,stats},projects,pwa,reports,rooms{,/[id],/[id]/join,/[id]/leave,/[id]/members/[memberId],/[id]/members/[memberId]/role,/[id]/transfer},search,users,workflows/[workflowId]/{versions,rollback}}/route.ts`

### 2.2 独立服务

- `7zi-backend/workflow-service/src/index.js`：`POST /api/workflows:140`、`GET /api/workflows:170`、`GET /api/workflows/:id:182`、`PUT /api/workflows/:id:199`、`DELETE /api/workflows/:id:228`、`POST /api/workflows/:id/execute:251`、`GET /api/executions/:id:273`、`GET /api/executions:290`、`POST /api/executions/:id/{pause:302,resume:322,cancel:343}`、`GET /api/templates:367`、`POST /api/templates:379`、`GET /api/templates/:id:397`、`POST /api/templates/:id/instantiate:414`、`GET /api/templates/:id/export:443`、`POST /api/templates/import:460`、`POST /api/ai/generate:482`、`POST /api/ai/optimize:502`、`GET /health:526`、`GET /api/v1/workflow/{health:541,metrics:565}`；`app.use('/api', requireServiceAuth):105`。
- WS 服务仅健康检查：`7zi-backend/websocket/lib/server.js:32 GET /health`、`7zi-backend/websocket-service/src/index.js:561 GET /health | /api/v1/ws/health`，无 REST 业务路由。

### 2.3 前端调用文件（src 内，排除 `app/api` 与 `*.test.*`）

直连 `fetch` 组件/页面：`app/feedback/page.tsx:34`、`app/notification-demo/{page.tsx:30,48,72; enhanced/page.tsx:125,171}`、`components/alerts/AlertsPage.tsx:226,247,276,298,312`、`components/feedback/FeedbackAdminPanel.tsx:132,154,179,217,260,287`、`components/rooms/{RoomDetail.tsx:84,113,143; RoomPanel.tsx:128,146,167}`、`components/pwa/PWASettings.tsx:22`、`components/websocket-stability-demo.tsx:92`、`stores/auth-store.ts:99,165`、`hooks/useNotifications{,Stable}.ts:256/279`。
客户端封装：`components/ui/ai-chat/client.ts:13,58,83,157,180,190,200,216,229`（`AI_API_BASE='/api/ai'`）、`lib/api/rooms/client.ts:27`（`API_BASE='/api/rooms'`，被 `app/rooms/page.tsx` 与 `components/rooms/{RoomList,CreateRoomModal,RoomJoinModal,ParticipantList,RoomSettings}.tsx` 使用）、`lib/email/api-client.ts:38,48`（`EMAIL_API_ENDPOINT='/api/email'`，被 `lib/alerting/smtp-tester.ts:120,175` 使用）、`lib/pwa/{service-worker-manager.ts:220,web-push-service.ts:276,296}`。
示例/演示：`components/WorkflowEditor/examples{,-v110,-usage}.tsx`、`components/WorkflowVersionHistoryPage.tsx:55,81`。
无字面量/配置型（无法静态对齐，单列）：`app/admin/rate-limit/hooks/useRateLimitApi.ts:91,98,123,149,175,216,247,272`、`features/dashboard/services/dashboard-api.ts:18,33,80,113,142,193,238,284,332`（基址 `NEXT_PUBLIC_MONITORING_API_URL||http://localhost:8080`，失败回退 mock）、`lib/offline/sync-manager.ts:411,428`、`lib/agents/learning/learning-data.ts:472,477`（`syncEndpoint` 未配则跳过）、`lib/performance/offline-storage.ts:340-346`（注释示例，非真实调用）。

## 3. 路径/方法一致性差异

### 3.1 前端调用、后端不存在（真 404 风险）

| # | 前端调用 (method+path) | 调用点 file:line | 后端情况 |
|---|---|---|---|
| F1 | `POST /api/notifications/test` | `7zi-frontend/src/components/websocket-stability-demo.tsx:92` | 无 `notifications/test/route.ts`（`notifications/` 下仅 `[id],enhanced,preferences,socket,stats`）→ 404。演示组件调用即失败。 |
| F2 | `POST /api/sync/:collection`、`GET /api/sync/updates` | `7zi-frontend/src/lib/offline/sync-manager.ts:411,428`（自注 `TODO: Replace with actual API endpoint`） | 无 `api/sync/**` → 404（`fetchServerUpdates` 仅 warn 后返回，离线同步实际不可用）。 |
| F3 | `GET /api/ai/conversations/:id`、`DELETE …/:id`、`PATCH …/:id`、`POST …/:id/archive` | `7zi-frontend/src/components/ui/ai-chat/client.ts:190,200,216,229`；经 `components/ui/ai-chat/store.ts:361,391` 实际调用 | 后端仅 `GET /api/ai/conversations`（`api/ai/conversations/route.ts:101`），文件头注释 `:4-7` 声称的 `[id]`/`archive` 处理器不存在 → 404。`getConversations:180` 正常。 |
| F4 | `GET /api/rooms/:id/participants` | `lib/api/rooms/client.ts:127 getParticipants` ← `components/rooms/ParticipantList.tsx:60` | 无 `rooms/[id]/participants/route.ts`（仅 `members/[memberId]`）→ 404。 |
| F5 | `POST /api/rooms/:id/participants/:pid/kick` | `lib/api/rooms/client.ts:132-133 kickParticipant` ← `ParticipantList.tsx:91` | 无 kick 路由；真实删除成员为 `DELETE /api/rooms/:id/members/:memberId`（`RoomPanel.tsx:167` 已用对）→ 404。 |
| F6 | `POST /api/workflows`、`PUT /api/workflows/:id`、`GET /api/workflows/some-id` | `components/WorkflowEditor/examples.tsx:21,137`、`examples-v110.tsx:24,174,308`、`examples-usage.tsx:194` | Next 层无裸 `/api/workflows` 处理器（仅 `[workflowId]/versions:235,rollback:202`）；独立服务有（`workflow-service:140,199,182`）但无 rewrite/代理 → 同源 404（示例代码，未在真实页面确认挂载）。 |
| F7 | `/api/rate-limit/{health,stats,keys,status/:layer/:id,adjust,reset/:layer/:id}` | `app/admin/rate-limit/hooks/useRateLimitApi.ts:91,98,123,149,175,216,247,272`，页面 `app/admin/rate-limit/page.tsx:19,33,39` 挂载 `useRateLimitStats/Health` | 无 `api/rate-limit/**` → 404（`fetchApi` 非 ok 抛错）。同文件 whitelist/logs/tiers（`:294+,:351+,:405+`）为本地 mock，未发请求。 |
| F8 | 外部监控：`POST /api/metrics`、`/api/metrics/aggregate`、`/:name/latest`、`/workflow|user|performance|system/stats` | `features/dashboard/services/dashboard-api.ts:80,113,142,193,238,284,332`，基址 `:18 localhost:8080` | 与 Next `GET /api/metrics`（`api/metrics/route.ts:29`，Prometheus 文本）同名不同服务：POST 在 Next 层无处理器→405/404；失败回退随机 mock 数据（`:92,119…`），掩盖错误。该 `DashboardApiService` 在 src 内无其他引用，疑似未接入。 |

### 3.2 方法不一致（路径存在、动词不对）

| # | 前端 | 后端仅有 | file:line |
|---|---|---|---|
| M1 | `roomsClient.updateRoom` 用 `PUT /api/rooms/:id` | `PATCH /api/rooms/[id]:94`（GET:24/DELETE:139），无 PUT | 前端 `lib/api/rooms/client.ts:97-98` ← `components/rooms/RoomSettings.tsx:51`；正确范式为 `RoomDetail.tsx:84`/`RoomPanel.tsx:128` 的 PATCH。调 `roomsClient.updateRoom` 必 405。 |
| M2 | `roomsClient.updateParticipantRole` 用 `PUT …/participants/:pid/role` | `PATCH …/members/:memberId/role`（`role/route.ts:15` 转发同级 PATCH） | 前端 `lib/api/rooms/client.ts:143-144` ← `ParticipantList.tsx:77`；路径+方法双错（405/404）。正确范式 `RoomPanel.tsx:146` PATCH `members/.../role`。 |

### 3.3 后端有、前端未用（静态未发现 src 内调用；含被测试/外部系统使用可能，勿直接删）

Next 层（`app/api/**/route.ts` 处理器行号见附录 A2）：`a2a/jsonrpc|queue|registry` 全部（`queue:14,66,110,146`/`registry:15,46,95,146`/`jsonrpc POST:16,OPTIONS:228`，仅测试引用）；`agents/learning GET:11, GET[agentId]:12, GET adjust:81, POST adjust:15`；`ai/chat GET:200`（前端仅 POST 经 client:58）、`ai/conversations` 见 F3；`alerts/rules/[id] GET:110`（前端仅 PUT/DELETE）；`analytics/*` 全部 GET（`overview:32,anomalies:13,nodes:13,resources:13,trends:13`）；`auth POST:22,PUT:80,PATCH:129`（前端仅 `/auth/login|logout`，`stores/auth-store.ts:99,165`）；`csrf/token GET:21`（前端无 fetch，由 `lib/middleware/csrf` 服务端用，属正常）；`data/import GET:102`（仅 POST:44 被中间件引用路径）；`feedback DELETE:306`（前端用 DELETE 带 id 查询，见注）；`health HEAD:199`、`metrics HEAD:58`（探针用，正常）；`mcp/rpc GET:360,OPTIONS:263` 及 POST:272（仅测试/配置引用，`lib/rate-limit/config.ts:148`）；`notifications/{socket GET:21/POST:48, stats GET:19, [id] GET:26/PATCH:63, preferences GET:23}`（前端仅列表/创建/删除及 demo 的 enhanced+preferences PUT）；`performance/{alerts,cache,queries,stats}` 全部；`projects GET:105/POST:136`、`users GET:69/POST:105`、`pwa`（前端仅经 `?action=` 子路径，见注）、`reports GET:173/POST:71`、`search GET:19`、`rooms GET列表:168/POST:118, join POST:17, leave POST:17`（join/leave 经 `roomsClient` 间接使用，见 F4/M 表，属“已用”）。
独立服务层（前端 demo/示例仅部分覆盖）：`POST /api/workflows/:id/execute:251`、`GET /api/executions{/:id}:290,273`、`pause:302/resume:322/cancel:343`、`templates` 全套 `367,379,397,414,443,460`（前端 `templateHooks.ts` 读本地 `./templates`，无 fetch）、`POST /api/ai/generate:482`、`optimize:502`、`GET /api/v1/workflow/{health:541,metrics:565}`、`/health:526`。其中 `/api/workflows` 裸路径仅示例代码调用（F6）。

> 注：`FeedbackAdminPanel.tsx:287 DELETE /api/feedback?id=` 与后端 `DELETE …/route.ts:306` 对齐（查询串传 id）；`RoomDetail.tsx:113 POST …/transfer` 对齐 `transfer POST:19`；`AlertsPage.tsx:276` 动态 `url` 为 create=`POST /api/alerts/rules`、edit/toggle=`PUT /api/alerts/rules/:id`，与后端一致。

### 3.4 外部/配置型调用（不计入不一致，仅备查）

OpenAI `lib/knowledge/{rag-qa.ts:157,200; document-pipeline.ts:278}`、Resend `lib/services/email.ts:120`、Slack/Telegram/Discord/Webhook 告警通道、SMS 网关 `lib/monitoring/channels/sms-alert.ts:107,207`、Whisper `lib/audio/WhisperClient.ts:417,436`、Evomap 网关 `lib/evomap/gateway.ts:185`（均配置端点，正常）。

## 4. 统一错误码 / 响应封装抽样

标准实现：`7zi-frontend/src/lib/api/error-handler.ts` 定义 `ApiError/ErrorType`（`:23-51`）、`{success:false,error:{type,message,details,timestamp}}`（`:101 createErrorResponse`）、`{success:true,data,timestamp}`（`:82 createSuccessResponse`）、快捷 `createValidation/NotFound/Unauthorized…Error`（`:155+`）、`withErrorHandling` 包装。
使用率：55 个 `route.ts` 中 **37 个**引用上述 helper（多同时 import `createSuccessResponse+createErrorResponse`），**18 个完全未用**，含双形混用（同一文件既用 helper 又手写 `NextResponse.json({success:false,error:'…string…'})`）。

未用统一封装清单（18）：`a2a/jsonrpc`、`ai/chat/stream`、`alerts/rules/[id]`、`auth/login`、`auth/logout`、`csrf/token`（转发 `getCSRFToken`）、`email`、`health`（仅用 `createServiceUnavailableError:19` 于 `:190`，成功走裸 `NextResponse.json:180`）、`mcp/rpc`、`metrics`（Prometheus 文本，无 JSON）、`performance/{alerts,cache,queries,stats}`、`reports`、`rooms/[id]/members/[memberId]/role`（转发）、`workflows/[workflowId]/{versions,rollback}`。

典型分歧样本：
- 标准形（嵌套对象）：`lib/api/error-handler.ts:109-119` → 前端读 `errorData.error`（如 `AlertsPage.tsx:284`）得不到字符串只剩空消息；读 `error.message`（`rooms/client.ts:58`、`ai-chat/client.ts:44`）同样落空而回退默认文案——**错误信息实际被吞**。
- 扁平字符串形：`api/email/route.ts:118`、`a2a/registry:18,29`、`a2a/queue:17,31`、`agents/learning/adjust:18,73` 等手写 `{success:false,error:'Unauthorized'}`，与标准形不一致，前端两种读法各对一半。
- `performance/*`、`reports`、`workflows/[workflowId]/*`、`alerts/rules/[id]`、`mcp/rpc`、`ai/chat/stream`：全裸 `NextResponse.json`（`performance/alerts:221+`、`reports:88+`、`versions:286,289`、`rollback:214+`、`rules/[id]:120,126,129`、`mcp/rpc:278+`、`stream:180,241`），无 `type/timestamp`，成功体亦非 `{success,data}`（如 `rules/[id]:126` 直返 `rule`）→ 前端 `payload.data ?? payload` 类兼容代码（`RoomDetail.tsx:97+`）属被迫补丁。
- 独立服务自成一体：`workflow-service/src/index.js` 用 `{success,error:'string'}`（`:93,96,101,160,185,263,492,512`）/成功 `{success:true,data}`（`:154,388,434,469`），与 Next 标准形不兼容，且错误直透 `error.message:160,263`（内部细节外泄风险）。

建议（仅供后续任务，本轮不改代码）：① 以 `error-handler.ts` 标准形为唯一契约，前端错误读取统一 `error.message`；② F1–F8 路由先决策“补路由 or 删调用”，M1/M2 改 `roomsClient` 动词/路径向组件范式对齐；③ `/api/workflows*` 明确同源代理 vs 直连 3001 并落到 `next.config.ts` rewrites。

## 附录

### A1 审计命令口径
后端 Next：`find src/app/api -name route.ts` + `grep export (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)`；独立服务：`grep -nE "app\.(get|post|put|patch|delete|use)\(" workflow-service/src/index.js`。前端：`grep -rn "fetch\|axios\|api\.(get|post…)" src`（排除 `app/api`、`*.test.*`、`.next/node_modules`）；无 axios 依赖。

### A2 Next 处理器全量（method path file:line；★=前端在用，☆=仅测试/探针/外部，○=未发现前端调用）
`GET/POST/PUT/DELETE /api/a2a/queue route.ts:14,66,110,146 ○`、`registry 同 ○`、`POST/OPTIONS /api/a2a/jsonrpc:16,228 ○`、`GET agents/learning:11 ○`、`GET [agentId]:12 ○`、`GET adjust:81+POST:15 ○`、`POST ai/chat:156 ★/GET:200 ○`、`POST chat/stream:175`(stream) `client.ts:83 ★`、`GET conversations:101 ★ list only`、`POST suggestions:229 ★`、`GET alerts/history:105 ★/POST:169 ○`、`GET/POST alerts/rules:136,189 ★`、`GET/PUT/DELETE rules/[id]:110,140,198 ★(PUT/DELETE)`、`GET analytics/*:13/32 ○`、`POST auth/login:12 ★`、`logout:12 ★`、`auth POST:22/PUT:80/PATCH:129 ○`、`GET csrf/token:21 ☆`、`POST data/import:44 ☆/GET:102 ○`、`GET/POST email:215,125 ★(via smtp-tester)`、`GET/POST/PATCH/DELETE feedback:131,202,277,306 ★`、`GET export:31 ★`、`POST response:44 ★`、`GET stats:31 ★`、`GET/HEAD health:142,199 ☆`、`GET/POST/OPTIONS mcp/rpc:360,272,263 ○`、`GET/HEAD metrics:29,58 ☆`、`GET/POST notifications:34,126 ★`、`GET/PATCH/DELETE [id]:26,63,109 ○(DELETE ★ demo)`、`GET/POST enhanced:26,85 ★demo`、`GET/PUT preferences:23,81 ★demo-PUT`、`GET/POST socket:21,48 ○`、`GET stats:19 ○`、`performance alerts/cache/queries/stats GET/POST/DELETE(+PUT) ○`、`GET/POST projects:105,136 ○`、`GET/POST pwa:34,54 ★(?action)`、`GET/POST reports:173,71 ○`、`GET/POST rooms:168,118 ★`、`GET/PATCH/DELETE rooms/[id]:24,94,139 ★`、`POST join:17 ★/leave:17 ★(via roomsClient)`、`PATCH/DELETE members/[memberId]:34,80 ★(DELETE)`、`PATCH …/role:15 ★`、`POST transfer:19 ★`、`GET search:19 ○`、`GET/POST users:69,105 ○`、`POST workflows/[workflowId]/rollback:202 ★`、`GET …/versions:235 ★`。

### A3 结论计数
后端处理器 122（Next 103 + 独立服务 19，另 middleware `use:105` 不计）；前端可静态对齐调用约 45 处（src 内直连/封装）；真不一致：前端无后端 8 组（F1–F8）、方法错 2 处（M1–M2）；未用统一封装 18/55 文件。

## 8. 进展补记（2026-12-12）

- M1/M2 与 F4/F5 已修复：`7zi-frontend/src/lib/api/rooms/client.ts` 的 `updateRoom` 改为 `PATCH /api/rooms/:id`；`getParticipants` 改为由房间详情 `members` 派生（不再调用不存在的 `/participants`）；`kickParticipant` 改为 `DELETE /api/rooms/:id/members/:memberId`；`updateParticipantRole` 改为 `PATCH …/members/:memberId/role`。`request` 统一兼容标准 `{success,data}` 与扁平响应，并读取嵌套 `error.message`。
- 回归测试：`7zi-frontend/src/lib/api/rooms/__tests__/T949-rooms-client-contract.test.ts`（5 例，子项目 Vitest 通过）。
- F1/F2/F3/F6/F7/F8 与错误封装全量统一仍待后续轮次决策（补路由或删调用）。
- F1 已修复（补路由）：新增 `POST /api/notifications/test`（`7zi-frontend/src/app/api/notifications/test/route.ts`），与 `POST /api/notifications` 同口径（JWT + CSRF），复用 `notificationService.notify`；标题/正文/type/priority 缺省时取演示默认值，非管理员只能给自己发送，管理员可代发；非法 JSON/类型/优先级返回标准 400，越权返回 403。回归测试 `T951-notifications-test-route.test.ts` 7 例通过。F2/F3/F6/F7/F8 仍待逐项决策。
- F3 已修复（补路由）：新增 `7zi-frontend/src/app/api/ai/conversations/[id]/route.ts`（GET 取完整会话 / PATCH 改标题 / DELETE 删除）与 `[id]/archive/route.ts`（POST 归档，幂等）。原列表路由把会话 Map 内联在模块内，跨路由实例不共享，故抽出 `src/lib/ai/conversations/store.ts` 共享存储（列表路由改为引用它），避免“列表可见但详情 404”。前端 `components/ui/ai-chat/client.ts` 的 `handleResponse` 一并对齐标准错误形：读取嵌套 `error.message`/`error.type`，兼容扁平 `error` 字符串与 `message`。回归测试 `T952-ai-conversations-routes.test.ts` 9 例通过。F2/F6/F7/F8 仍待决策。
