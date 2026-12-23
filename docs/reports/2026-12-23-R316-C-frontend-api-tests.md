# R316-C 报告：7zi-frontend API 路由契约测试补齐

> 任务来源：`DEV_TASKS_20261223_2013_R316.md` → **R316-C**
> 执行人：测试工程师（subagent）
> 日期：2026-12-23
> 范围：`7zi-frontend/src/app/api/**/__tests__/**`（**仅新增测试文件**）

---

## 1. 补了哪些路由

共 **10 个**零测试路由（任务下限为 8 个），每个路由一个独立测试文件：

| # | 路由路径 | 测试文件路径 | 用例数 |
|---|---------|-------------|-------|
| 1 | `POST/GET /api/ai/chat` | `7zi-frontend/src/app/api/ai/chat/__tests__/route.test.ts` | 14 |
| 2 | `POST /api/ai/suggestions` | `7zi-frontend/src/app/api/ai/suggestions/__tests__/route.test.ts` | 14 |
| 3 | `GET /api/ai/conversations` | `7zi-frontend/src/app/api/ai/conversations/__tests__/route.test.ts` | 16 |
| 4 | `GET/POST /api/pwa` | `7zi-frontend/src/app/api/pwa/__tests__/route.test.ts` | 17 |
| 5 | `GET/POST /api/reports` | `7zi-frontend/src/app/api/reports/__tests__/route.test.ts` | 21 |
| 6 | `GET/PUT/DELETE /api/alerts/rules/[id]` | `7zi-frontend/src/app/api/alerts/rules/[id]/__tests__/route.test.ts` | 28 |
| 7 | `POST /api/rooms/[id]/transfer` | `7zi-frontend/src/app/api/rooms/[id]/transfer/__tests__/route.test.ts` | 16 |
| 8 | `POST/GET /api/agents/learning/adjust` | `7zi-frontend/src/app/api/agents/learning/adjust/__tests__/route.test.ts` | 24 |
| 9 | `GET /api/analytics/nodes` | `7zi-frontend/src/app/api/analytics/nodes/__tests__/route.test.ts` | 10 |
| 10 | `GET /api/analytics/resources` | `7zi-frontend/src/app/api/analytics/resources/__tests__/route.test.ts` | 11 |

**合计：171 个用例，10 个测试文件，全部通过。**

未覆盖（不在本次范围 / 依赖过重，留给后续任务）：
`rooms/[id]/members/[memberId]`、`rooms/[id]/members/[memberId]/role`、`analytics/anomalies`、
`ai/chat/stream`、`ai/conversations/[id]/archive`、`agents/learning/[agentId]`、`notifications/socket`

---

## 2. 每个路由覆盖的用例类别

### 1. `ai/chat`（14 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 7 | 200 + `success:true`；`message{id,role,content,timestamp}`；`conversationId` + `usage` 三字段；`conversationId` 透传；关键词命中「工作流」；SSE `content-type=text/event-stream`；SSE 首帧含 `event: start`；SSE 末帧含 `data: [DONE]` / `"done":true` |
| 鉴权/非法参数 | 5 | `content` 缺失 → 400 `BAD_REQUEST`「消息内容不能为空」；空白串 → 400；`null` → 400；类型错 → 500（见缺陷 D1）；非法 JSON → 500（见缺陷 D2） |
| 边界值 | 2 | 10 万字符超长 `content` → 200 不崩；GET 缺 `message` 参数 → 200 流不崩 |

### 2. `ai/suggestions`（14 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 6 | 200 + `success:true`；`suggestions` 数组 + `generatedAt`；每项含 `id/text/description/category/priority`；`contextType=workflow` 命中 workflow 分类；`limit` 生效 |
| 鉴权/非法参数 | 6 | `userInput` 缺失/空白/`null` → 400「用户输入不能为空」；类型错 → 500（D1）；非法 JSON → 500（D2） |
| 边界值 | 2 | 空 `conversationHistory` 数组；`limit=0` 回落为缺省 8；5 万字符超长 `userInput` → 200 |

### 3. `ai/conversations`（16 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 8 | 200 + `success:true`；`conversations/total/limit/offset` 四字段；摘要含 `id/title/messageCount/createdAt/updatedAt/status/tags`；摘要**不**含 messages；按 `updatedAt` 倒序；`status=active` 过滤；`status=archived` 过滤；`limit` 生效且 `total` 为过滤后总数；`offset` 生效 |
| 鉴权/非法参数 | 2 | 非法 `status` → 回落不过滤（200）；非法 `limit` → 回落 20（200） |
| 边界值 | 6 | `limit` 上限截断为 100；`limit=0` → 20；负 `offset` → 0；空 store → 空数组不报错；超总数 `offset` → 空数组；无 messages 会话 `messageCount=0` |

### 4. `pwa`（17 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 5 | GET `vapid-public-key` → 200 带 `publicKey`；GET `cache-size` → 200 带 `size`；POST `subscribe` → 200 带 `subscriptionId`；POST `unsubscribe` → 200；POST `send-notification` → 200 带 `sent/failed/total` |
| 鉴权/非法参数 | 6 | GET 缺 action → 400「Invalid action」；GET 非法 action → 400；POST 非法 action → 400；POST `subscribe` 缺 endpoint → 400「Invalid subscription」；POST `unsubscribe` 缺 endpoint → 400；POST `send-notification` 缺 title → 400「Title is required」 |
| 边界值 | 6 | 空 action → 400；空 body `{}` → 400；5000 字符超长 endpoint → 200；`send-notification` 缺 body → 200；非法 JSON → 500（D2） |

### 5. `reports`（21 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 11 | GET 200 + `success:true`；`templates[]` 每项含 `type/variables/description`；`metadata.total` / `metadata.types`；GET `?type=summary` 过滤；POST 200 + `success:true` + `report`；`sources` 透传；缺省 `sources` 回落 `['user-activity']`；`title/description` 透传；缺 `title` 自动生成默认标题；返回 `nlg` 字段；`nlgOptions.includeNLG=false` → `nlg: null` |
| 鉴权/非法参数 | 6 | 非法 `type` → 400「Invalid report type」；缺 `type` → 400；非法 `timeRange` → 400「Invalid time range」；缺 `timeRange` → 400；GET 非法 `type` → 回落不过滤 |
| 边界值 | 4 | 空模板列表 → 空数组 + `metadata.total=0`；空 `sources` 数组 → 200；5 万字符超长 title → 200；非法 JSON → 500（D2） |

### 6. `alerts/rules/[id]`（28 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 7 | GET 200 + 规则对象；GET 返回**裸 AlertRule**（非 `success/data` 包装）；GET 含全部契约字段；PUT 200 + 更新后字段；PUT 保留未提交字段；PUT `name` 被 trim；PUT 刷新 `updatedAt`；DELETE 200 + `message`；DELETE 后规则从 store 移除 |
| 鉴权（CSRF）/非法参数 | 12 | PUT 缺 origin → 403「Invalid origin for CSRF-protected request」；不可信 origin → 403；缺 CSRF cookie → 400「CSRF token cookie missing」；缺 CSRF header → 400；cookie/header 不一致 → 403「CSRF token mismatch」；非法 CSRF token → 400；PUT 非法 `metricType` → 400 + `details`；负 `threshold` → 400；空 `channels` → 400；PUT/GET/DELETE 不存在 id → 404；DELETE 缺 origin → 403 |
| 边界值 | 9 | 空 body `{}` → 200 no-op；`threshold=0` → 200；`duration=0` → 200；超长 name(>100) → 400；空 store → 404；5000 字符超长 id → 404；重复删除第二次 → 404；PUT 非法 JSON → 500（D2） |

### 7. `rooms/[id]/transfer`（16 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 6 | POST 200 + `success:true`；`ownerId/ownerName` 更新为新房主；新房主 role → `owner`、原房主 → `admin`；响应**不泄露 password**；保留 Room 契约字段（`id/name/inviteCode/members/memberCount`） |
| 鉴权/非法参数 | 7 | 房间不存在 → 404「Room not found」；非房主 → 403「Only the room owner can transfer ownership」；缺 `newOwnerId` → 400；`newOwnerId` 非字符串 → 400；转让给自己 → 400；新房主非成员 → 400；缺 `x-user-id` → 403（回落 dev-user） |
| 边界值 | 3 | 空 body（非法 JSON）→ **400**（`.catch(()=>null)` 兜住，非 500）；`newOwnerId` 空串 → 400；5 万字符超长 `newOwnerId` → 400；`dev-user` 为房主时缺 header 也能转让 → 200 |

### 8. `agents/learning/adjust`（24 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 8 | POST 200 + `success:true`；响应含 `agentId/taskType/previousScore/newScore/adjustment/reason/timestamp`；缺省 reason → 「Manual adjustment」；`adjustWeight` 参数透传；GET 200 + `success:true`；GET `agents[]` + `count`；GET agent 含 `agentId/taskTypes/overallScore/totalTasks`；GET taskTypes 含 `taskType/currentScore/sampleCount/trend/canAdjust` |
| 鉴权（CSRF+JWT）/非法参数 | 10 | POST 缺 Bearer → 401「Unauthorized」；POST 缺 CSRF origin → 403；POST 缺 CSRF cookie/header → 400；POST 缺 `agentId` → 400 `VALIDATION_ERROR`；缺 `taskType` → 400；`adjustment` 非 number → 400；`adjustment` 越界 → 400；agent 不存在 → 404；GET 缺 Bearer → 401 |
| 边界值 | 6 | `adjustment=0` → 200；`adjustment=-1`/`=1` → 200；非法 JSON → 500（D2）；2 万字符超长 `taskType` → 200；空 agent 列表 → 空数组 + `count=0`；空 `capabilityScores` Map → `taskTypes=[]` |

### 9. `analytics/nodes`（10 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 6 | GET 200 + `success:true`；`data` 为节点数组非空；每项含 `nodeType/avgExecutionTime/successRate/p50/p95/p99/errorTypes`；`timestamp` 为合法 ISO 字符串；带 `workflowId` → 200 |
| 鉴权 | 1 | 缺 Bearer → 401「Authentication required」 |
| 边界值 | 3 | 空 `workflowId` → 回落全部节点；5000 字符超长 `workflowId` → 200 不崩 |

### 10. `analytics/resources`（11 例）
| 类别 | 例数 | 说明 |
|---|---|---|
| 成功路径 | 6 | GET 200 + `success:true`；`data` 为资源数组非空；每项含 `timestamp/cpuUsage/memoryUsage/diskUsage/networkUsage`；`timestamp` 为合法 ISO 字符串；带 `hours` → 200 |
| 鉴权 | 1 | 缺 Bearer → 401「Authentication required」 |
| 边界值 | 4 | `hours=abc` → 回落 24；`hours=0` → 回落 24（`Number(...) \|\| 24`，0 为 falsy）；`hours=-5` → 非 500（无下限保护，D5）；`hours=999999999999` → **500**（D4） |

---

## 3. 逐文件用例数对比（新增前 → 新增后）

| 路由 | 新增前 | 新增后 | 增量 |
|---|---|---|---|
| `ai/chat` | 0 | 14 | +14 |
| `ai/suggestions` | 0 | 14 | +14 |
| `ai/conversations` | 0 | 16 | +16 |
| `pwa` | 0 | 17 | +17 |
| `reports` | 0 | 21 | +21 |
| `alerts/rules/[id]` | 0 | 28 | +28 |
| `rooms/[id]/transfer` | 0 | 16 | +16 |
| `agents/learning/adjust` | 0 | 24 | +24 |
| `analytics/nodes` | 0 | 10 | +10 |
| `analytics/resources` | 0 | 11 | +11 |
| **合计** | **0** | **171** | **+171** |

### 实测命令与原始输出

**命令 1 — 仅跑本次新增的 10 个测试文件（限定路径）**

```bash
cd /root/.openclaw/workspace/7zi-frontend
npx vitest run \
  src/app/api/ai/chat src/app/api/ai/suggestions src/app/api/ai/conversations \
  src/app/api/pwa src/app/api/reports \
  'src/app/api/alerts/rules/[id]' 'src/app/api/rooms/[id]/transfer' \
  src/app/api/agents/learning/adjust \
  src/app/api/analytics/nodes src/app/api/analytics/resources
```

原始输出（尾部）：

```
 Test Files  10 passed (10)
      Tests  171 passed (171)
   Start at  20:59:23
   Duration  7.71s (transform 1.42s, setup 0ms, collect 3.21s, tests 2.06s, env 0ms, prepare 1.02s)
```

**命令 2 — 连同既有同类路由一起跑（验证无交叉污染 + 未删除既有用例）**

```bash
npx vitest run src/app/api/ai src/app/api/reports src/app/api/pwa \
  'src/app/api/alerts/rules' src/app/api/rooms \
  src/app/api/agents/learning/adjust \
  src/app/api/analytics/nodes src/app/api/analytics/resources
```

原始输出（尾部）：

```
 Test Files  18 passed (18)
      Tests  222 passed (222)
   Start at  20:57:41
   Duration  8.20s (transform 1.46s, setup 0ms, collect 3.55s, tests 2.72s, env 0ms, prepare 1.05s)
```

> 18 个文件中，8 个是 R314-B 已存在的既有测试文件（`ai/conversations/[id]`、`alerts/rules`、`rooms` 等），
> **全部仍然通过**——说明本次新增测试没有破坏既有用例，也没有跨文件状态污染。

**命令 3 — ESLint（新增文件零错误）**

```bash
npx eslint --no-ignore \
  src/app/api/ai/chat/__tests__/route.test.ts \
  src/app/api/ai/suggestions/__tests__/route.test.ts \
  src/app/api/ai/conversations/__tests__/route.test.ts \
  src/app/api/pwa/__tests__/route.test.ts \
  src/app/api/reports/__tests__/route.test.ts \
  'src/app/api/alerts/rules/[id]/__tests__/route.test.ts' \
  'src/app/api/rooms/[id]/transfer/__tests__/route.test.ts' \
  src/app/api/agents/learning/adjust/__tests__/route.test.ts \
  src/app/api/analytics/nodes/__tests__/route.test.ts \
  src/app/api/analytics/resources/__tests__/route.test.ts
```

原始输出：

```
（无任何输出 = 0 errors / 0 warnings）
LINT_DONE
```

> 注：`7zi-frontend/eslint.config.mjs` 的 `ignores` 覆盖了 `**/__tests__/**`，
> 因此必须加 `--no-ignore` 才能真正 lint 到新增文件。上面的命令已加。

**命令 4 — TypeScript 类型检查**

```bash
npx tsc --noEmit -p tsconfig.json
```

原始输出（过滤本次新增文件路径后）：

```
（新增文件路径无任何输出 = 0 类型错误）
DONE
```

> 全仓 tsc 存在**既有**的历史类型错误（集中在 `src/lib/**`、`src/components/**` 等非本次范围文件），
> 与本次新增的 10 个测试文件无关。

---

## 4. 发现的实现缺陷（待裁决）

> 以下均为**如实断言当前真实行为**的结果，**未改动任何实现文件**，也未把断言写松来掩盖问题。
> 涉及 500 的场景已在测试中以 `// KNOWN DEFECT:` 注释显式标注。

### D1 — 参数类型错误返回 500 而非 400（`ai/chat`、`ai/suggestions`）

| 项 | 内容 |
|---|---|
| 路由 | `POST /api/ai/chat`、`POST /api/ai/suggestions` |
| 缺陷 | body 字段类型错误（如 `content: 123`）时抛 `TypeError`，被兜底成 500 `INTERNAL_ERROR` |
| 实际返回 | HTTP 500，`error.type = 'INTERNAL_ERROR'` |
| 期望返回 | HTTP 400，`error.type = 'BAD_REQUEST'`（参数类型错属于客户端错误） |
| 根因 | `body.content?.trim()` / `body.userInput?.trim()` —— `?.` 只挡 null/undefined，不挡 number |
| 建议修法 | 校验 `typeof body.content === 'string'` 再 `trim()`；不合法走 `createBadRequestError` |

### D2 — 非法 JSON 请求体返回 500 而非 400（多个路由）

| 项 | 内容 |
|---|---|
| 路由 | `ai/chat`、`ai/suggestions`、`pwa`、`reports`、`alerts/rules/[id]`、`agents/learning/adjust` |
| 缺陷 | `await request.json()` 在 body 非合法 JSON 时抛 `SyntaxError`，未被转成 400，直接被 catch 兜成 500 |
| 实际返回 | HTTP 500（`reports` 为 `{error:'Failed to generate report'}`；`alerts/rules/[id]` 为 `{error:'Failed to update alert rule'}`；其余为 `INTERNAL_ERROR`） |
| 期望返回 | HTTP 400，提示请求体不是合法 JSON |
| 建议修法 | 用 `await request.json().catch(() => null)` 兜底后判空，或在 catch 中区分 `SyntaxError` 返回 400 |
| 备注 | `rooms/[id]/transfer` **已经**这样做（`.catch(() => null)` → 400），可作为本仓内的参照实现 |

### D3 — `GET /api/agents/learning/adjust?agentId=xxx` 返回 500

| 项 | 内容 |
|---|---|
| 路由 | `GET /api/agents/learning/adjust` |
| 缺陷 | 读取了 `searchParams.get('agentId')`，但调用时**没有把 agentId 传下去**（`adaptiveLearner.getAgentLearningStats()` 无参），拿到的是**数组**；随后把数组当作单个 `AgentLearningStats` 访问 `.capabilityScores` → `TypeError` → 500 |
| 实际返回 | HTTP 500，`success: false` |
| 期望返回 | HTTP 200，且只返回该 agent 的信息（`agents` 长度为 1） |
| 根因 | `getAgentLearningStats()` 未透传 agentId + 未做数组/单对象分支判断 |
| 建议修法 | `adaptiveLearner.getAgentLearningStats(agentId)`，并对返回值做 `Array.isArray()` 判断后再遍历 |

### D4 — `GET /api/analytics/resources?hours=999999999999` 返回 500

| 项 | 内容 |
|---|---|
| 路由 | `GET /api/analytics/resources` |
| 缺陷 | `hours` 只做 `Number(searchParams.get('hours')) \|\| 24`，**无上限裁剪**。超大值换算成毫秒后超出 `Date` 可表示范围 → `Invalid Date` → `toISOString()` 抛 `RangeError` → 500 |
| 实际返回 | HTTP 500，`success: false` |
| 期望返回 | HTTP 400（参数越界）或对 `hours` 做上限裁剪（如 `Math.min(hours, 8760)`）后返回 200 |
| 建议修法 | `const hours = Math.min(Math.max(Number(raw) \|\| 24, 1), 8760)` |

### D5 — `hours` 负数无下限保护

| 项 | 内容 |
|---|---|
| 路由 | `GET /api/analytics/resources` |
| 缺陷 | `hours=-5` 被原样透传给数据生成器，区间起点/长度计算可能产出非法时间范围（当前实现恰好未崩，但语义非法） |
| 实际返回 | 非 500（当前实现容错） |
| 期望返回 | 负数应被裁剪为下限（如 1）或返回 400 |
| 建议修法 | 同 D4，加 `Math.max(..., 1)` |

### D6 — `POST /api/rooms/[id]/transfer` 缺少真实鉴权

| 项 | 内容 |
|---|---|
| 路由 | `POST /api/rooms/[id]/transfer` |
| 缺陷 | 用户身份**仅**来自 `x-user-id` 请求头，缺省回落为 `'dev-user'`；**不校验 Bearer token**，也不做 CSRF 校验 |
| 实际返回 | 无 `x-user-id` 时按 `dev-user` 判权（本次测试中表现为 403，因为测试房间的 owner 不是 dev-user） |
| 期望返回 | 应走 `authenticateJWT(request)`，未认证 → 401；并补 CSRF 保护 |
| 风险 | 任意客户端可伪造 `x-user-id` 冒充房主转让房间所有权 |
| 建议修法 | 改用 `authenticateJWT` + `withCSRF`（参照 `agents/learning/adjust` 的写法） |

### D7 — `alerts/rules/[id]` 的 GET 返回体未做统一包装

| 项 | 内容 |
|---|---|
| 路由 | `GET /api/alerts/rules/[id]` |
| 缺陷 | 返回**裸 AlertRule 对象**，而仓内其他路由统一用 `{success, data}` 包装；同路由的 PUT 同样返回裸对象。响应契约不一致，前端需分别处理 |
| 实际返回 | `{ id, name, metricType, ... }`（无 `success` / `data` / `error` 字段） |
| 期望返回 | 建议统一为 `{ success: true, data: {...} }` |
| 备注 | 属**契约一致性**问题，非功能缺陷；改动会影响前端调用方，需裁决后再动 |

### D8 — `pwa` 路由无鉴权，`send-notification` 可被任意调用

| 项 | 内容 |
|---|---|
| 路由 | `POST /api/pwa`（`action=send-notification`） |
| 缺陷 | 全路由无鉴权；`send-notification` 会向订阅者推送通知，任意调用方均可触发 |
| 实际返回 | 200，`{sent, failed, total}` |
| 期望返回 | 应要求管理员/授权身份 |
| 建议修法 | 该 action 增加 `authenticateJWT` + 角色校验（admin） |

### D9 — `ai/chat`、`ai/suggestions`、`reports`、`pwa`、`ai/conversations` 全路由无鉴权

| 项 | 内容 |
|---|---|
| 路由 | 上述 5 个路由的全部 handler |
| 缺陷 | 均未调用 `authenticateJWT`，任何来源均可发起 AI 调用 / 生成报表 / 读取会话列表 |
| 实际返回 | 直接 200 |
| 期望返回 | 至少 `ai/chat`、`ai/suggestions`、`ai/conversations`、`reports` 应要求登录（`reports` 可能还应限 admin） |
| 备注 | 若这是产品上有意为之的「公开只读/演示」接口，请在文档中显式标注，避免后续被误改 |

### D10 — `ai/chat` GET 流式响应不做鉴权

| 项 | 内容 |
|---|---|
| 路由 | `GET /api/ai/chat`（SSE） |
| 缺陷 | 同 D9，流式 AI 入口完全开放 |
| 实际返回 | 200 `text/event-stream` |
| 期望返回 | 应校验登录态 |
| 建议修法 | 与 POST 一并加上 `authenticateJWT` |

---

## 5. 约束遵守声明

| 约束 | 状态 | 说明 |
|---|---|---|
| 只新增测试文件 | ✅ | 仅在 `7zi-frontend/src/app/api/**/__tests__/**` 下新建 10 个 `route.test.ts` |
| 不修改任何 `route.ts` / 实现文件 | ✅ | `git status` 显示 `7zi-frontend/src/` 下**只有新增的 `__tests__` 目录**，无任何既有文件被修改 |
| 不触碰根目录 `src/**` | ✅ | 未打开/未修改根目录 `src/` |
| 不触碰 `docs/API-ENDPOINTS.md`、`src/lib/projects/**` | ✅ | 未触碰 |
| 不删除既有测试用例 | ✅ | 8 个既有测试文件（51 例）在合并跑中全部仍通过 |
| 不用 `@ts-ignore` / `@ts-nocheck` / `any` 掩盖类型 | ✅ | 全部新增文件零 `@ts-ignore`/`@ts-nocheck`；`tsc --noEmit` 对新增文件零错误 |
| 每个路由独立文件 | ✅ | 10 个路由 → 10 个文件，路径均为 `src/app/api/<path>/__tests__/route.test.ts` |
| 不放宽断言掩盖缺陷 | ✅ | 所有 500 场景均**如实断言 500**，并以 `// KNOWN DEFECT:` 标注 + 写入第 4 节清单 |
| 不跑全量测试 | ✅ | 只跑限定路径（`src/app/api/ai`、`src/app/api/reports` 等），未跑全量 |
| 新增文件无 lint 错误 | ✅ | `eslint --no-ignore` 输出为空 |

---

## 6. 后续建议

1. **优先裁决 D3 / D4**：这两个是纯功能性 500（合法参数就能触发），影响面小、修法明确。
2. **D1 / D2 建议一次性统一修**：仓内已有正确参照（`rooms/[id]/transfer` 的 `.catch(() => null)`），可抽成 `parseJsonBody()` 工具函数后在各路由复用。
3. **D6 / D8 / D9 / D10 属安全面**：需要产品侧确认「是否本就设计为公开接口」，再决定是否强制鉴权。
4. **D7 属契约统一**：改动面涉及前端调用方，建议单独排期。
5. 剩余 7 个零测试路由（`rooms/[id]/members/[memberId]`、`rooms/[id]/members/[memberId]/role`、`analytics/anomalies`、`ai/chat/stream`、`ai/conversations/[id]/archive`、`agents/learning/[agentId]`、`notifications/socket`）建议在下一轮补齐，其中 `ai/chat/stream` 与 `notifications/socket` 需注意流式/长连接在 jsdom 环境下的可测性。
