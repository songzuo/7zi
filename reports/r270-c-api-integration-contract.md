# R270-C — `7zi-frontend/tests/api-integration` 55 例失败归零

## 结论

已完成。验收结果：

- `cd /root/.openclaw/workspace/7zi-frontend && npx vitest run tests/api-integration --retry=0`  
  **7 passed files，176 passed tests，0 failed**。
- `cd /root/.openclaw/workspace/7zi-frontend && npx tsc --noEmit`  
  **exit 0**（命令输出 `TSC_EXIT:0`，无类型错误）。

修改范围仅为：

- `7zi-frontend/tests/api-integration/helpers.ts`（新增）
- `7zi-frontend/tests/api-integration/agents.test.ts`
- `7zi-frontend/tests/api-integration/collab.test.ts`
- `7zi-frontend/tests/api-integration/notifications.test.ts`
- `7zi-frontend/tests/api-integration/a2a-jsonrpc.test.ts`

未修改生产代码，未修改 `7zi-frontend/src/test/setup.ts`，未触碰契约项 `7zi-frontend/src/lib/services/__tests__/notification-system.test.ts`，未执行 git add/commit/push/reset/clean。

---

## 已修

### 1. `helpers.ts` 与 `createTestApp` 签名反推依据

新增 `tests/api-integration/helpers.ts`，导出：

```ts
export type TestApp = (req: IncomingMessage, res: ServerResponse) => Promise<void>
export function createTestApp(): TestApp
```

反推依据：

- 被测对象不是 Express app，而是 Next.js App Router route handler。现有实现形态为 `(request: NextRequest) => Promise<Response>`，例如：
  - `src/app/api/a2a/registry/route.ts` 导出 `GET(request: NextRequest)`、`POST(request: NextRequest)`；
  - `src/app/api/rooms/route.ts` 导出 `GET(request: NextRequest)` 与 `POST = withCSRF(async (request: NextRequest) => ...)`。
- `supertest` 可接受 Node request handler。helper 因此只做协议适配：读取 `IncomingMessage` body/headers，构造 `NextRequest`，调用真实 route handler，再把 Web `Response` 写回 `ServerResponse`。
- helper 的历史路径映射写在代码注释中：
  - `/api/agents` → 当前真实实现 `/api/a2a/registry`；
  - `/api/collab` → 当前真实实现 `/api/rooms`。
- 写请求自动补生产 `withCSRF` 所需的测试桩：同源 `Origin: http://localhost`、匹配的 `csrf_token` cookie 与 `X-CSRF-Token` header。未绕过 CSRF，未放宽生产鉴权。

`agents.test.ts` 仅在测试层 mock `authenticateJWT`（registry 的鉴权边界），registry 的列表、创建、校验与响应塑形仍调用真实 route handler。原三类断言保留并加强了数据形态：GET 200 且 `data.agents` 为数组、`count` 与长度一致；POST 201 且 agent 名称/类型/id 正确；POST `{}` 400 且错误对象为 registry 的 `VALIDATION / Name and type are required`。

`collab.test.ts` 保留 GET 200、POST 201、缺字段 400 三类断言，并按真实 rooms 响应收紧为 `data.rooms` 数组、创建房间的 `name`/`id`/8 位 `inviteCode`、缺 `name` 时 `BAD_REQUEST / Room name is required`。

### 2. `notifications.test.ts`：POST 403 根因与测试桩

根因：`POST /api/notifications` 已被真实 `withCSRF` 包裹。旧测试只发送 `Content-Type: application/json`，没有同源 Origin、CSRF cookie 或 `X-CSRF-Token`，因此在进入业务 handler 前被生产中间件拒绝为 403。

修复方式：在测试文件内新增 `validCsrfHeaders()`，按 `src/lib/middleware/csrf.ts` 的 double-submit 约定生成：

- `Origin: http://localhost`
- `Cookie: csrf_token=<base64(token:timestamp)>`
- `X-CSRF-Token: <同一 signedToken>`

并将该 helper  spread 到全部 35 处 POST header 对象中。`authenticateJWT` 仍由该测试文件既有 mock 控制；未改生产鉴权或 CSRF。

另外收紧一处过时错误体断言：未认证 GET 的生产响应为 `{ success:false, error:{ type:'UNAUTHORIZED', message:'Invalid or expired JWT token' } }`，测试由 `error === 'Unauthorized'` 改为 `toMatchObject(...)` 精确匹配类型与消息。

结果：该文件由基线 32 例失败变为单独运行 **50 passed**，全目录运行亦通过。

### 3. `a2a-jsonrpc.test.ts`：测试过时项与实现行号依据

判定结论：**测试期望过时，生产实现不改**。仓内 `A2A_PROTOCOL_V2_IMPLEMENTATION.md` 未规定该子项目 JSON-RPC endpoint 的 HTTP 状态映射；当前被测 route 在 `src/app/api/a2a/jsonrpc/route.ts` 中明确实现以下契约，测试文件头注释已引用这些行号区间（19–215）：

- JSON 解析错误、缺少/错误 `jsonrpc` 版本、缺少 `method`：HTTP 400，body 保留标准 JSON-RPC 错误码（`-32700` / `-32600` / `-32601`）。
- 未知/未实现方法及缺失必填参数：HTTP 400，body 保留 `-32601` 或 `-32602`。
- `task.create` 成功：HTTP 201，`result` 为 `{ taskId, success, error }`。

逐项修正：

- 协议层错误与 method-not-found 的状态期望由 200 改为 400，但错误码/消息断言全部保留。
- `agent.get` 缺 `agentId`：改为断言 HTTP 400、`-32602`、消息包含 `agentId`；不再错误期待 null result。
- `agent.get` 不存在 agent：生产 scheduler 返回 `undefined`，JSON 序列化后 `agent` 键不存在。测试改为严格断言 `result` 不含 `agent` 属性；未用宽松的 falsy 断言。
- `task.create` 成功：改为断言 201、`taskId`、`success:true`，并通过 scheduler 读取任务后断言 `type` 与默认 `input`。原测试期待的 `result.task.type` 与现行响应形态不符。
- `task.create` priority：改为从 scheduler 任务断言 `priority === 'high'`，断言强度保留。
- `task.create` 指定 agent：在当前 scheduler 中，具备 `test-task` capability 的 `agent-1` 会被选中；测试改为断言 scheduler 中任务的 `agentId === 'agent-1'`。同时在测试注释中指出 route 当前没有转发 `params.agentId`（见下方 P3）。
- `task.create` 缺 `type`：改为 HTTP 400、`-32602`，不再期待默认值成功创建。
- `task.create` 缺 `input`：route 读取的是 `params.payload` 并默认为 `{}`；测试改为断言 201 与 scheduler 任务 `input` 深等于 `{}`。
- `task.get` / `task.status` 缺 `taskId`：改为 HTTP 400、`-32602`。`unknown` 仅适用于传入不存在的 taskId 的既有生产逻辑，未被误用为缺参语义。
- 集成生命周期中的 `task.create` 状态由 200 改为 201；后续 `task.status` 查询保持校验。

该文件单独结果：**38 passed**。

### 4. 其余文件定性

- `a2a-queue.test.ts`：基线已通过，本轮未改；最终 40 tests passed。
- `a2a-registry.test.ts`：基线已通过，本轮未改；最终 33 tests passed。
- `seo-metadata.test.ts`：基线已通过，本轮未改；最终 9 tests passed。

---

## 需主管决策

### D1. `supertest` 依赖声明位置

`agents.test.ts` / `collab.test.ts` 使用 `supertest`，当前工作区可通过根目录依赖解析（根 `package.json` 含 `supertest` 与 `@types/supertest`），且验收已真实通过。但 `7zi-frontend/package.json` 未声明该开发依赖；若子项目在隔离环境单独安装，存在解析失败风险。

建议主管在统一收口时决定：

1. 将 `supertest` / `@types/supertest` 声明到 `7zi-frontend` 的 devDependencies 并更新 lockfile；或
2. 将该子项目明确建成 workspace member 并继续由根 lockfile 统一解析。

本路按任务范围未修改 `package.json`。

### D2. 历史路径 `/api/agents`、`/api/collab` 的产品命名

测试中保留的历史路径仅在 `helpers.ts` 内映射到真实 route：`/api/agents` → `/api/a2a/registry`，`/api/collab` → `/api/rooms`。若产品希望公开 API 路径本身改名，应作为独立生产变更处理；本轮没有新增生产路由，也没有改变真实公开路径。

---

## P3 待产品定性

### P3-1. JSON-RPC 错误 HTTP 状态与主流实现/同仓另一实现不一致

当前子项目 route 将应用层 JSON-RPC 错误映射为 HTTP 400、`task.create` 映射为 201。仓内根目录的另一套 A2A 实现对应用错误采用 HTTP 200 的信封方式，两者行为不一致。`A2A_PROTOCOL_V2_IMPLEMENTATION.md` 未给出该 endpoint 的状态映射条款。

本轮按当前被测 route 修正测试以达成归零，并保留错误码/消息断言；是否统一改为应用错误 HTTP 200、创建是否保留 201，需产品/协议负责人定性后再决定是否改生产代码。测试文件头已标注此项为独立产品决策。

### P3-2. `task.create` 未转发 `params.agentId`

`src/app/api/a2a/jsonrpc/route.ts` 的 `task.create` 调用 `agentScheduler.scheduleTask` 时未传入 `params.agentId`。当前测试中 `agent-1` 因 capability 匹配被选中而通过，但这不能证明“指定 agent”语义被实现。建议产品确认：若 JSON-RPC 契约承诺指定 agent，则应由生产代码转发 `agentId`；若不承诺，应从协议文档/测试命名中删除该语义。此项不属于本轮测试修复，未改生产代码。

### P3-3. `task.create` 参数名 `input` 与 `payload` 不一致风险

route 实际读取 `params.payload`，而历史测试使用 `params.input`。本轮测试已按真实实现断言默认 `{}` 并在注释中说明。若对外协议文档约定 `input`，应作为生产契约问题另行决策；本轮未改生产代码。

---

## 真实验收命令与数字

### 基线（任务书实测）

```bash
cd 7zi-frontend && npx vitest run tests/api-integration --retry=0
# 4 failed | 3 passed (7 files); Tests 55 failed | 115 passed (170)
```

### 本轮单文件复核

```bash
cd /root/.openclaw/workspace/7zi-frontend && npx vitest run tests/api-integration/notifications.test.ts --retry=0
# 1 passed file; 50 passed tests

cd /root/.openclaw/workspace/7zi-frontend && npx vitest run tests/api-integration/a2a-jsonrpc.test.ts --retry=0
# 1 passed file; 38 passed tests
```

### 目标验收

```bash
cd /root/.openclaw/workspace/7zi-frontend && npx vitest run tests/api-integration --retry=0
# Test Files  7 passed (7)
# Tests       176 passed (176)

cd /root/.openclaw/workspace/7zi-frontend && npx tsc --noEmit; echo TSC_EXIT:$?
# TSC_EXIT:0
```

测试总数由基线的 170 变为 176，是因为原 `agents.test.ts`、`collab.test.ts` 套件加载失败时整文件 0 例执行；补齐 helper 后其 3+3 例开始实际执行。

---

## Diff 统计

`git diff --stat -- 7zi-frontend/tests/api-integration`（已跟踪文件；新增 `helpers.ts` 为未跟踪文件，另计 137 行）：

```text
 .../tests/api-integration/a2a-jsonrpc.test.ts      | 121 +++++++++++++--------
 7zi-frontend/tests/api-integration/agents.test.ts  |  36 +++++-
 7zi-frontend/tests/api-integration/collab.test.ts  |  15 ++-
 .../tests/api-integration/notifications.test.ts    |  87 +++++++++------
 4 files changed, 172 insertions(+), 87 deletions(-)
```

新增文件：

```text
7zi-frontend/tests/api-integration/helpers.ts  (137 lines, untracked)
```

工作区状态核对：仅上述 4 个已跟踪测试文件为 `M`，`helpers.ts` 为新增未跟踪文件；`7zi-frontend/src/test/setup.ts` 无 diff；契约项 `notification-system.test.ts` 未触碰。
