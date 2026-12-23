# R317-B · 前端 API 契约测试补齐 + 调试探针归档

- 执行人：R317-B 执行工程师（子代理）
- 执行时间：2026-12-23 22:18 ~ 22:35 (Asia/Shanghai)
- 独占范围：`/root/.openclaw/workspace/7zi-frontend`（仅新增测试文件；未修改任何前端实现文件）
- 任务书：`DEV_TASKS_20261223_2213_R317.md`
- 前序轮次：R316-C（前端 API 契约测试，269 例基线）

---

## 0. 交付摘要

| 项 | 结果 |
|---|---|
| 新增测试文件 | **7 个** |
| 新增用例数 | **134 例** |
| 新增用例全部通过 | ✅ 是 |
| 归档探针文件 | **12 个**（md5 全部一致后才删源） |
| 前端 `src/app/api` 基线 | ✅ **全绿**（61 文件 / 855 例，0 失败） |
| R316-C 既有 269 例回归 | ✅ 无回归（同一路径子集 361 → 495 例，全部通过） |
| 修改的前端实现文件 | **0 个**（仅新增 `__tests__/route.test.ts`） |
| 待裁决缺陷 | **3 个**（见第 5 节） |

---

## 1. 第一部分 · 新增契约测试

### 1.1 文件清单与用例数

| # | 测试文件（相对 `7zi-frontend/`） | 目标路由 | 用例数 |
|---|---|---|---|
| 1 | `src/app/api/agents/learning/[agentId]/__tests__/route.test.ts` | GET `/api/agents/learning/[agentId]` | 19 |
| 2 | `src/app/api/ai/chat/stream/__tests__/route.test.ts` | POST `/api/ai/chat/stream` | 18 |
| 3 | `src/app/api/ai/conversations/[id]/archive/__tests__/route.test.ts` | POST `/api/ai/conversations/[id]/archive` | 13 |
| 4 | `src/app/api/analytics/anomalies/__tests__/route.test.ts` | GET `/api/analytics/anomalies` | 14 |
| 5 | `src/app/api/notifications/socket/__tests__/route.test.ts` | GET/POST `/api/notifications/socket` | 19 |
| 6 | `src/app/api/rooms/[id]/members/[memberId]/__tests__/route.test.ts` | PATCH/DELETE `/api/rooms/[id]/members/[memberId]` | 33 |
| 7 | `src/app/api/rooms/[id]/members/[memberId]/role/__tests__/route.test.ts` | PATCH `/api/rooms/[id]/members/[memberId]/role` | 18 |
| | **合计** | | **134** |

### 1.2 每个路由的覆盖维度

每个路由均覆盖三类：**成功路径** / **鉴权或参数非法路径** / **边界值**。

| 路由 | 成功路径要点 | 鉴权/非法 | 边界值 |
|---|---|---|---|
| agents/learning/[agentId] | 200 + success、scores 四舍五入、registration、capabilities、tasks、prediction、current | 未认证 401 Unauthorized（且不触碰 service）；agent 不在学习系统 404；未注册 200/registration=null；其它异常 500 INTERNAL_ERROR | capabilityScores 空 Map、sampleCount<5 → `insufficient_data`、completed<10 → confidence 0.5、空 agentId、超长 agentId |
| ai/chat/stream | 200 + `text/event-stream`、3 个响应头、delta 分片、`msg_` id、done+usage、`data: [DONE]`、工作流/代码/帮助关键词命中 | content 缺失/空白/null → 400「消息内容不能为空」；非法 JSON → 500「处理消息失败，请重试」 | 单字符、5000 字符超长、含换行/制表符/引号、promptTokens=Math.ceil(len/4) 且 total=prompt+completion |
| ai/conversations/[id]/archive | 200 + success、status→archived、响应体 status、updatedAt 刷新、messages 保留、timestamp、幂等 | 对话不存在 404 NOT_FOUND「对话不存在: <id>」；空 id 404 | 空 store 404、超长 id 404、无 messages 的会话 |
| analytics/anomalies | 200 + success、data 为数组、anomaly 六字段、timestamp、getAllMetrics 调用次数、startDate/endDate 透传 | 未认证 401 UNAUTHORIZED「Authentication required」（且不调 service）；service 抛错 500 INTERNAL_ERROR | 无异常返回空数组、非法日期原样透传不 400、只带 startDate、无关 query 参数 |
| notifications/socket | GET 200 + initialized true/false + message 文案；POST 200 + message + port、already initialized、initialize 调用次数、注册清理定时器、端口环境变量 | 未认证 GET 401 / POST 401 `error:'Unauthorized'`；非 admin GET 403 / POST 403 FORBIDDEN（且不调 service / 不调 initialize） | initialize 抛错被兜住、getIO 抛错被兜住为 500 |
| rooms/[id]/members/[memberId] | PATCH 200 + 同步 store + 响应 memberId/role；DELETE 200 + 成员移除 + memberCount-1 + onlineCount 重算 | 房间不存在 404；非房主/admin 403；成员不存在 404；owner 角色 400；role 缺失/非法/非字符串 400；非房主/普通成员删除 403；不能删房主 403；admin 不能删 admin 403 | 非法 JSON → 400、role 空串 400、缺 x-user-id 回落 dev-user、dev-user 房主、超长 memberId 404、移除离线成员 onlineCount 不变 |
| rooms/[id]/members/[memberId]/role | 200 + 同步 store + memberId/role + timestamp | 同上（该子路由直接复用上级 PATCH 处理器） | 同上 |

### 1.3 鉴权策略说明

前端 `generateJWT` 在 jsdom 下会抛 `Token generation failed`（实测，见第 5 节 D0 复现），因此**未使用真实 JWT**：

- 需要 JWT 的 3 个路由（`agents/learning/[agentId]`、`analytics/anomalies`、`notifications/socket`）采用既有前端测试做法（`src/app/api/notifications/stats/__tests__/route.test.ts` 的 `vi.mock('@/lib/auth/api-auth')` 模式），用 `x-mock-user-id` / `x-mock-role` 头驱动 mock 的 `authenticateJWT`，从而可控地覆盖 401 / 403 / 200 三态。
- 不需要 JWT 的 4 个路由（`ai/chat/stream`、`ai/conversations/[id]/archive`、两个 `rooms/.../members/...`）使用真实实现 + 真实内存 store（`conversationsStore` / `roomStore`），并在 `afterEach` 中恢复/清理，避免污染其它路由测试。

未使用 `@ts-ignore` / `@ts-nocheck` / `any` 掩盖类型；`npx tsc --noEmit` 对新增文件的定向检查无报错。

---

## 2. 实测命令与原始输出

### 2.1 R316-C 回归基线（改动前，路径限定）

```
$ cd /root/.openclaw/workspace/7zi-frontend
$ npx vitest run src/app/api/agents src/app/api/ai src/app/api/analytics src/app/api/notifications src/app/api/rooms --reporter=dot
```

```
 Test Files  21 passed (21)
      Tests  266 passed (266)
   Start at  22:19:42
   Duration  35.25s (environment 67%, setup 14%, tests 8%, import 6%, transform 5%, worker 1%)
```

> 注：此为**探针清理前**的基线（探针文件位于 `src/app/api/` 根目录，不在上述路径过滤器内，故 266 例不含探针）。

### 2.2 改动后：R316-C 覆盖范围 + R316-D 补充范围（路径限定，含 JSON 逐文件统计）

```
$ cd /root/.openclaw/workspace/7zi-frontend
$ npx vitest run src/app/api/agents src/app/api/ai src/app/api/analytics \
    src/app/api/notifications src/app/api/rooms src/app/api/pwa \
    src/app/api/reports src/app/api/alerts \
    --reporter=json --outputFile=/tmp/r317b-after.json
```

```
11	true	src/app/api/agents/learning/__tests__/learning-api.test.ts
19	true	src/app/api/agents/learning/[agentId]/__tests__/route.test.ts          ← 新增
24	true	src/app/api/agents/learning/adjust/__tests__/route.test.ts
15	true	src/app/api/ai/chat/__tests__/route.test.ts
18	true	src/app/api/ai/chat/stream/__tests__/route.test.ts                      ← 新增
17	true	src/app/api/ai/conversations/__tests__/route.test.ts
13	true	src/app/api/ai/conversations/[id]/__tests__/T952-ai-conversations-routes.test.ts
13	true	src/app/api/ai/conversations/[id]/archive/__tests__/route.test.ts      ← 新增
13	true	src/app/api/ai/suggestions/__tests__/route.test.ts
13	true	src/app/api/alerts/history/__tests__/route.test.ts
14	true	src/app/api/alerts/rules/__tests__/route.test.ts
32	true	src/app/api/alerts/rules/[id]/__tests__/route.test.ts
14	true	src/app/api/analytics/anomalies/__tests__/route.test.ts                 ← 新增
8	true	src/app/api/analytics/nodes/__tests__/route.test.ts
9	true	src/app/api/analytics/overview/__tests__/route.test.ts
10	true	src/app/api/analytics/resources/__tests__/route.test.ts
14	true	src/app/api/analytics/trends/__tests__/route.test.ts
30	true	src/app/api/notifications/__tests__/route.test.ts
11	true	src/app/api/notifications/[id]/__tests__/route.test.ts
17	true	src/app/api/notifications/enhanced/__tests__/route.test.ts
22	true	src/app/api/notifications/preferences/[userId]/__tests__/route.test.ts
19	true	src/app/api/notifications/socket/__tests__/route.test.ts               ← 新增
5	true	src/app/api/notifications/stats/__tests__/route.test.ts
7	true	src/app/api/notifications/test/__tests__/T951-notifications-test-route.test.ts
16	true	src/app/api/pwa/__tests__/route.test.ts
20	true	src/app/api/reports/__tests__/route.test.ts
9	true	src/app/api/rooms/__tests__/route.test.ts
6	true	src/app/api/rooms/[id]/__tests__/route.test.ts
5	true	src/app/api/rooms/[id]/join/__tests__/route.test.ts
4	true	src/app/api/rooms/[id]/leave/__tests__/route.test.ts
33	true	src/app/api/rooms/[id]/members/[memberId]/__tests__/route.test.ts        ← 新增
18	true	src/app/api/rooms/[id]/members/[memberId]/role/__tests__/route.test.ts   ← 新增
16	true	src/app/api/rooms/[id]/transfer/__tests__/route.test.ts
TOTAL FILES 33 TESTS 495
```

### 2.3 前端 `src/app/api` 全量基线（改动后）

```
$ cd /root/.openclaw/workspace/7zi-frontend
$ npx vitest run src/app/api --reporter=dot
```

```
 Test Files  61 passed (61)
      Tests  855 passed (855)
   Start at  22:26:56
   Duration  51.76s (environment 60%, tests 18%, setup 11%, import 6%, transform 5%, worker 3%)
```

**全绿，0 失败。**

### 2.4 探针路径确认无文件可跑

```
$ cd /root/.openclaw/workspace/7zi-frontend
$ npx vitest run src/app/api/__probe --reporter=dot
```

```
 No test files found, exiting with code 1
    filter: src/app/api/__probe
```

> 符合任务书「应无文件可跑或全绿」。

### 2.5 归档探针的原有用例数（临时复制到 `tests/probe-count-tmp/` 统计，随后已删除该临时目录）

```
__probe5.test.ts   3  failed  ← 'jwt gen in jsdom env' :: Error: Token generation failed
__probe6.test.ts   4  passed
__probe7.test.ts   7  passed
__probeA.test.ts   2  passed
__probeB.test.ts   4  passed
__probeD.test.ts   1  passed
__probeE.test.ts   1  passed
__probeF.test.ts   1  passed
__probeH.test.ts   1  passed
__probeI.test.ts   1  passed
__probeJ.test.ts   1  passed
__probeK.test.ts   0  failed  ← 文件内 it() 计数与 vitest 实际收集数不同（见下）
TOTAL 26 FAILED 1
```

> `__probeK` 文件文本中含 1 个 `it(`，但 vitest 实际收集 0 例（其 `it` 块内可能是空函数体/被注释），故以 vitest 实际统计为准。
> 这 12 个文件均为一次性调试探针（大量 `console.log` + 无断言），不是契约测试。

---

## 3. 逐文件前后用例数对比

对比口径：同一路径范围 `src/app/api/{agents,ai,analytics,notifications,rooms,pwa,reports,alerts}`。
「前」= 移除本轮 7 个新增测试文件后（其余文件一字未动），「后」= 本轮完成态。

| 测试文件 | 前 | 后 | Δ |
|---|---:|---:|---:|
| `src/app/api/agents/learning/__tests__/learning-api.test.ts` | 11 | 11 | 0 |
| `src/app/api/agents/learning/[agentId]/__tests__/route.test.ts` | — | **19** | **+19** |
| `src/app/api/agents/learning/adjust/__tests__/route.test.ts` | 24 | 24 | 0 |
| `src/app/api/ai/chat/__tests__/route.test.ts` | 15 | 15 | 0 |
| `src/app/api/ai/chat/stream/__tests__/route.test.ts` | — | **18** | **+18** |
| `src/app/api/ai/conversations/__tests__/route.test.ts` | 17 | 17 | 0 |
| `src/app/api/ai/conversations/[id]/__tests__/T952-ai-conversations-routes.test.ts` | 13 | 13 | 0 |
| `src/app/api/ai/conversations/[id]/archive/__tests__/route.test.ts` | — | **13** | **+13** |
| `src/app/api/ai/suggestions/__tests__/route.test.ts` | 13 | 13 | 0 |
| `src/app/api/alerts/history/__tests__/route.test.ts` | 13 | 13 | 0 |
| `src/app/api/alerts/rules/__tests__/route.test.ts` | 14 | 14 | 0 |
| `src/app/api/alerts/rules/[id]/__tests__/route.test.ts` | 32 | 32 | 0 |
| `src/app/api/analytics/anomalies/__tests__/route.test.ts` | — | **14** | **+14** |
| `src/app/api/analytics/nodes/__tests__/route.test.ts` | 8 | 8 | 0 |
| `src/app/api/analytics/overview/__tests__/route.test.ts` | 9 | 9 | 0 |
| `src/app/api/analytics/resources/__tests__/route.test.ts` | 10 | 10 | 0 |
| `src/app/api/analytics/trends/__tests__/route.test.ts` | 14 | 14 | 0 |
| `src/app/api/notifications/__tests__/route.test.ts` | 30 | 30 | 0 |
| `src/app/api/notifications/[id]/__tests__/route.test.ts` | 11 | 11 | 0 |
| `src/app/api/notifications/enhanced/__tests__/route.test.ts` | 17 | 17 | 0 |
| `src/app/api/notifications/preferences/[userId]/__tests__/route.test.ts` | 22 | 22 | 0 |
| `src/app/api/notifications/socket/__tests__/route.test.ts` | — | **19** | **+19** |
| `src/app/api/notifications/stats/__tests__/route.test.ts` | 5 | 5 | 0 |
| `src/app/api/notifications/test/__tests__/T951-notifications-test-route.test.ts` | 7 | 7 | 0 |
| `src/app/api/pwa/__tests__/route.test.ts` | 16 | 16 | 0 |
| `src/app/api/reports/__tests__/route.test.ts` | 20 | 20 | 0 |
| `src/app/api/rooms/__tests__/route.test.ts` | 9 | 9 | 0 |
| `src/app/api/rooms/[id]/__tests__/route.test.ts` | 6 | 6 | 0 |
| `src/app/api/rooms/[id]/join/__tests__/route.test.ts` | 5 | 5 | 0 |
| `src/app/api/rooms/[id]/leave/__tests__/route.test.ts` | 4 | 4 | 0 |
| `src/app/api/rooms/[id]/members/[memberId]/__tests__/route.test.ts` | — | **33** | **+33** |
| `src/app/api/rooms/[id]/members/[memberId]/role/__tests__/route.test.ts` | — | **18** | **+18** |
| `src/app/api/rooms/[id]/transfer/__tests__/route.test.ts` | 16 | 16 | 0 |
| **合计** | **26 文件 / 361 例** | **33 文件 / 495 例** | **+7 文件 / +134 例** |

**回归判定**：26 个既有文件用例数逐一不变，全部 `passed`，**无回归**。

### 3.1 探针文件处理前后

| 文件 | 处理前用例数 | 处理后 |
|---|---:|---|
| `src/app/api/__probe5.test.ts` | 3（**1 失败**） | 已归档并从 `src/app/api/` 删除 |
| `src/app/api/__probe6.test.ts` | 4 | 已归档并删除 |
| `src/app/api/__probe7.test.ts` | 7 | 已归档并删除 |
| `src/app/api/__probeA.test.ts` | 2 | 已归档并删除 |
| `src/app/api/__probeB.test.ts` | 4 | 已归档并删除 |
| `src/app/api/__probeD.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeE.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeF.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeH.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeI.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeJ.test.ts` | 1 | 已归档并删除 |
| `src/app/api/__probeK.test.ts` | 0 | 已归档并删除 |
| **合计** | **26（1 失败）** | **0（源目录已清空）** |

前端 `src/app/api` 全量：处理前含 12 个探针文件（有 1 例真实红灯），处理后 **61 文件 / 855 例 / 0 失败**。

---

## 4. 探针归档对照表

归档目录：`/root/.openclaw/workspace/archive/2026-12-23-probe-scratch/`

操作顺序严格遵守「**先复制 → md5 校验 → 再删源**」：先 `mkdir -p` 归档目录，`cp -p` 逐一复制 12 个文件，逐个 md5sum 比对确认全部 `MATCH` 之后，才在 `src/app/api/` 根目录执行 `rm`。

| # | 归档前路径 | 归档后路径 | md5（前后一致） | 一致性 |
|---|---|---|---|---|
| 1 | `7zi-frontend/src/app/api/__probe5.test.ts` | `archive/2026-12-23-probe-scratch/__probe5.test.ts` | `af2d3f6fd0c56a5f9090a4a86e8a5d7e` | ✅ MATCH |
| 2 | `7zi-frontend/src/app/api/__probe6.test.ts` | `archive/2026-12-23-probe-scratch/__probe6.test.ts` | `904d92c7ef14508362cbc684a0e3bb87` | ✅ MATCH |
| 3 | `7zi-frontend/src/app/api/__probe7.test.ts` | `archive/2026-12-23-probe-scratch/__probe7.test.ts` | `9bd21894886a6d68d9b169679d974223` | ✅ MATCH |
| 4 | `7zi-frontend/src/app/api/__probeA.test.ts` | `archive/2026-12-23-probe-scratch/__probeA.test.ts` | `182c4baa0b091e33c810aa56864c0eda` | ✅ MATCH |
| 5 | `7zi-frontend/src/app/api/__probeB.test.ts` | `archive/2026-12-23-probe-scratch/__probeB.test.ts` | `0ba3a7a776ed0681be4ec8849be09355` | ✅ MATCH |
| 6 | `7zi-frontend/src/app/api/__probeD.test.ts` | `archive/2026-12-23-probe-scratch/__probeD.test.ts` | `d5fe12845c2ca9221606c11abc59da32` | ✅ MATCH |
| 7 | `7zi-frontend/src/app/api/__probeE.test.ts` | `archive/2026-12-23-probe-scratch/__probeE.test.ts` | `ac88ad9770d3d5ce52e66d457376e0a7` | ✅ MATCH |
| 8 | `7zi-frontend/src/app/api/__probeF.test.ts` | `archive/2026-12-23-probe-scratch/__probeF.test.ts` | `03c0c60e7a769d8f22331a1edc14e19f` | ✅ MATCH |
| 9 | `7zi-frontend/src/app/api/__probeH.test.ts` | `archive/2026-12-23-probe-scratch/__probeH.test.ts` | `7ab4514520abccf85804d71fc2e43137` | ✅ MATCH |
| 10 | `7zi-frontend/src/app/api/__probeI.test.ts` | `archive/2026-12-23-probe-scratch/__probeI.test.ts` | `a028ae0f2ae0cb3115723bb2719f04b0` | ✅ MATCH |
| 11 | `7zi-frontend/src/app/api/__probeJ.test.ts` | `archive/2026-12-23-probe-scratch/__probeJ.test.ts` | `6f4ce3c9366116adeec39874261bf1f6` | ✅ MATCH |
| 12 | `7zi-frontend/src/app/api/__probeK.test.ts` | `archive/2026-12-23-probe-scratch/__probeK.test.ts` | `e8db250082181bfaaaa79c2d1beb452f` | ✅ MATCH |

**归档文件数：12**（内容零丢失，md5 全部一致）。

未触碰 `src/lib/plugins/__probe__` 等其它目录（已确认 `git status` 中无相关改动）。
未执行任何 `git add / commit / stash / reset / checkout`。

---

## 5. 待裁决缺陷（未修改实现，仅记录）

### D0（背景，非本轮引入）· 前端 jsdom 环境无法生成 JWT

- 位置：`7zi-frontend/src/lib/auth/jwt.ts:119`
- 现象：`generateJWT()` 在 vitest(jsdom) 下抛 `Error: Token generation failed`
- 复现：

```
$ cd /root/.openclaw/workspace/7zi-frontend
$ npx vitest run tests/probe-count-tmp   # 临时放置归档的 __probe5
```

```
__probe5.test.ts 3 failed jwt gen in jsdom env :: Error: Token generation failed
    at generateJWT (src/lib/auth/jwt.ts:119:11)
TOTAL 26 FAILED 1
```

- 影响：任何依赖真实 JWT 的前端路由测试都无法在 jsdom 下走通鉴权正向路径。
- 裁决建议：确认 `jwt.ts` 是否用了仅 Node 可用的 crypto 特性（如 `crypto.subtle` / `TextEncoder` + `Buffer` 组合），或在 vitest setup 中注入 crypto polyfill。**本轮按任务书要求未改实现，改用 mock 鉴权模块绕过。**

### D1 · `/api/notifications/socket` 的 `port` 字段类型不稳定

- 位置：`7zi-frontend/src/app/api/notifications/socket/route.ts:87,102`
- 代码：`const SOCKET_PORT = process.env.NOTIFICATION_SOCKET_PORT || 3001` → 响应 `port: SOCKET_PORT`
- 问题：环境变量存在时是 **string**（`'4321'`），不存在时是 **number**（`3001`）。同一字段两种类型，客户端 TS 类型推断会得到 `number | string`。
- 复现（见 `src/app/api/notifications/socket/__tests__/route.test.ts` 中「NOTIFICATION_SOCKET_PORT 环境变量应被采用」用例）：

```ts
process.env.NOTIFICATION_SOCKET_PORT = '4321'
const response = await POST(adminReq())
expect((await response.json()).data.port).toBe('4321')  // 实际为字符串 '4321'
```

- 裁决建议：实现侧改为 `Number(process.env.NOTIFICATION_SOCKET_PORT || 3001)`。测试当前按**现状**断言（字符串），已在用例注释中标注 `KNOWN DEFECT`。**未修改实现。**

### D2 · `/api/notifications/socket` POST 未 await `notificationService.initialize()`

- 位置：`7zi-frontend/src/app/api/notifications/socket/route.ts:84`
- 代码：`notificationService.initialize(httpServer)`（`initialize` 是 `async`）
- 问题：
  1. 未 `await` → 初始化失败（reject）不会落入同步 `try/catch`，接口仍返回 **200「Socket.IO server initialized」**，但服务实际未启动；
  2. 产生的 rejected Promise 无 `.catch`，在 Node 下会触发 **unhandledRejection**（进程级风险）。
- 复现（`src/app/api/notifications/socket/__tests__/route.test.ts` 中「初始化抛错时应被兜住」用例）：

```ts
initialize.mockRejectedValue(new Error('socket init failed'))
const response = await POST(adminReq())
expect(response.status).toBe(200)   // 实际 200，而非 500
expect(data.success).toBe(true)     // 实际 true
```

- 裁决建议：实现侧改为 `await notificationService.initialize(httpServer)` 并让异常落入既有 catch（→ 500）。测试当前按**现状**断言（200），已在用例注释中标注 `KNOWN DEFECT`。**未修改实现。**

### D3 · `POST /api/ai/chat/stream` 对非法 JSON body 返回 500

- 位置：`7zi-frontend/src/app/api/ai/chat/stream/route.ts:193`（`await request.json()`）
- 问题：客户端 body 非 JSON 时抛 `SyntaxError`，被外层 catch 兜成 **500「处理消息失败，请重试」**。按 REST 惯例应为 **400 Bad Request**（参数非法而非服务内部错误）。
- 复现（`src/app/api/ai/chat/stream/__tests__/route.test.ts` 中「空 body（非法 JSON）」用例）：

```
$ npx vitest run src/app/api/ai/chat/stream
Stack: SyntaxError: Unexpected token 'o', "not-json" is not valid JSON
    at JSON.parse (node:internal/deps/undici/undici:5852:19)
    at async Module.POST (src/app/api/ai/chat/stream/route.ts:193:19)
```

响应实测为 `status=500`、`{ error: '处理消息失败，请重试' }`。
- 裁决建议：实现侧把 `await request.json()` 单独 try/catch，返回 `400 { error: '请求体格式错误' }`。测试当前按**现状**断言（500），已在用例注释中说明。**未修改实现。**

---

## 6. 纪律自检

| 约束 | 状态 |
|---|---|
| 只写测试，不改前端实现文件 | ✅ `git status` 中 `7zi-frontend/` 下仅新增 7 个 `__tests__/route.test.ts` |
| 未放宽断言消绿 | ✅ D1/D2/D3 三个缺陷用例均按**现状**断言并标注 KNOWN DEFECT |
| 未删除既有用例 | ✅ 26 个既有文件用例数逐一不变（见 3 节） |
| 未用 `@ts-ignore`/`@ts-nocheck`/`any` 掩盖类型 | ✅ 无（`tsc --noEmit` 定向检查无报错） |
| 未跑全量 vitest（除任务书允许的 `src/app/api` 路径限定） | ✅ |
| 未执行 `git add/commit/stash/reset/checkout` | ✅ |
| 未改动独占范围以外文件 | ✅ 未碰 `src/**` 后端、`scripts/**`、`CHANGELOG.md`、`docs/INDEX.md`、`docs/API-ENDPOINTS.md`、`src/app/api/projects/**` |

---

## 7. 结论

- 7 个零测试路由全部补上契约测试，**新增 134 例，全部通过**。
- 12 个一次性调试探针**先复制、md5 校验一致后再删源**，归档于 `archive/2026-12-23-probe-scratch/`，内容零丢失；前端测试基线中的真实红灯（`__probe5` 的 JWT 用例）随之消失。
- 前端 `src/app/api` 基线恢复 **全绿**（61 文件 / 855 例 / 0 失败）。
- R316-C 既有 269 例无回归。
- 遗留 **3 个实现层缺陷待裁决**（D1 / D2 / D3）+ 1 个环境背景项（D0），均已附复现方式与原始输出，未擅自修改实现。
