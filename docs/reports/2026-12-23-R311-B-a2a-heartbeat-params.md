# R311-B 报告 · `/api/a2a/registry/[id]/heartbeat` 的 Next16 `params` 语义迁移

- 日期：2026-12-23
- 执行者：R311-B 子代理
- 独占范围：`src/app/api/a2a/**`（本轮实际改动仅 heartbeat 路由 + 其测试）
- 基线 HEAD：`06dfcbeaa8`（改动全部留在工作区，未 `git add` / `commit` / `stash` / `checkout`）

---

## 1. 根因

`src/app/api/a2a/registry/[id]/heartbeat/route.ts` 使用了 Next.js 14 及更早的**同步 params 语义**：

```ts
interface RouteContext {
  params: { id: string }     // ← 旧语义
}
...
const { id } = context.params // ← 对 Promise 解构 → id 恒为 undefined
```

本仓 Next.js = **16.5.1**，动态路由段的 `params` 是 `Promise<{...}>`，必须 `await`。
后果：

1. `id` 恒为 `undefined` → `registry.updateHeartbeat(undefined)` 在 `InMemoryAgentRegistry`
   中必然查不到 agent → **接口恒返回 404「Agent not found」**，心跳功能完全不可用。
2. 404 分支提前 `return`，`body.status` / `body.load` 的更新分支（`registry.updateStatus` /
   `registry.updateLoad`）**永远不会被执行**。
3. 同目录的 `src/app/api/a2a/registry/[id]/route.ts`（GET/PUT/DELETE/PATCH）**已经**是
   `params: Promise<{ id: string }>` 并 `await context.params`，所以只有 heartbeat 这条
   路由是漏网之鱼 —— 这也是任务书「全仓扫描只剩这一处真残留」的结论。

参考正确写法（同仓已迁移路由）：
`src/app/api/v2/permissions/[permissionId]/route.ts` → `const { permissionId } = await params`。

---

## 2. 修改

### 2.1 `src/app/api/a2a/registry/[id]/heartbeat/route.ts`

```diff
 interface RouteContext {
-  params: {
-    id: string
-  }
+  // Next.js 15+ / 16：动态路由段的 params 是 Promise，必须 await。
+  // 旧同步语义会让 id 恒为 undefined → updateHeartbeat(undefined) 必然 404。
+  params: Promise<{
+    id: string
+  }>
 }
...
 async function POSTHandler(request: NextRequest, context: RouteContext) {
   try {
-    const { id } = context.params
+    const { id } = await context.params
```

其余逻辑（鉴权、404 语义、`body.status` / `body.load` 分支、响应体结构）**未做任何语义改动**，
仅 params 解包方式变化。

### 2.2 新增测试 `src/app/api/a2a/registry/[id]/heartbeat/__tests__/heartbeat-params.test.ts`

9 例，全部 mock 两个外部边界：

- `@/lib/agents/a2a/auth` → mock `withA2AAuth`（签名：`(request, handler) => Promise<Response>`），
  直接透传 handler，避免 401 干扰，专测 params 语义。
- `@/lib/agents/a2a/agent-registry` → mock `getAgentRegistry()` 返回 spy 对象
  （`updateHeartbeat` / `updateStatus` / `updateLoad` / `get`，签名与真实
  `InMemoryAgentRegistry` 一致：`updateHeartbeat(agentId): boolean`、
  `updateStatus(agentId, status): boolean`、`updateLoad(agentId, load): boolean`、
  `get(agentId): AgentRegistration | undefined`）。

锁定的用例：

| # | 用例 | 断言 |
|---|------|------|
| 1 | 正常 id 透传 | `updateHeartbeat` 被调用 1 次且参数为 `'agent-123'`；响应 200，`message === 'Heartbeat updated successfully'`，`agent` 正确 |
| 2 | id 不退化为 undefined | 透传值 `!== undefined` 且等于 `'agent-xyz'`（直接锁死旧缺陷） |
| 3 | 未知 id | `updateHeartbeat` 返回 false → 404，`error === 'Agent not found'`，message 含 id |
| 4 | `body.status` 分支生效 | `updateStatus` 调用 1 次，`('agent-123', 'busy')` |
| 5 | `body.load` 分支生效 | `updateLoad` 调用 1 次，`('agent-123', 0.75)` |
| 6 | 同时含 status + load | 两个分支都生效 |
| 7 | 无 status / load | `updateStatus` / `updateLoad` **均未被调用**，`updateHeartbeat` 仍调用 1 次 |
| 8 | `load: 0`（falsy 但合法） | 仍调用 `updateLoad('agent-123', 0)`（`body.load !== undefined` 语义） |
| 9 | 未知 id + 带 status/load | 404，且两个更新分支都不触发（404 提前 return） |

### 2.3 既有测试适配 `src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts`

该文件 22 例直接调用 `POST(request, { params: { id: '...' } })`（旧同步语义）。
路由改为 `Promise<params>` 后，这些调用必须改为 `params: Promise.resolve({ id: '...' })`，
否则传给 handler 的是一个普通对象而非 Promise，`await` 后 id 恒为 undefined，
用例虽仍"绿"但已失去意义（且 TS 类型不符）。

改动方式：`{ params: { id: X } }` → `{ params: Promise.resolve({ id: X }) }`（22 处，纯机械替换，
**未删除任何用例、未修改任何断言**）。

---

## 3. 测试结果摘要

路径限定运行：

```
$ npx vitest run 'src/app/api/a2a/registry/[id]/heartbeat'
 ✓ src/app/api/a2a/registry/[id]/heartbeat/__tests__/heartbeat-params.test.ts (9 tests)
 ✓ src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts (22 tests)
 Test Files  2 passed (2)
      Tests  31 passed (31)
```

整个 a2a 目录回归（守住同族路由不回归）：

```
$ npx vitest run 'src/app/api/a2a'
 ✓ src/app/api/a2a/__tests__/t738-a2a.routes.test.ts (31 tests)
 ✓ src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts (22 tests)
 ✓ src/app/api/a2a/jsonrpc/__tests__/route.integration.test.ts (30 tests)
 ✓ src/app/api/a2a/registry/[id]/heartbeat/__tests__/heartbeat-params.test.ts (9 tests)
 ✓ src/app/api/a2a/jsonrpc/__tests__/route.boundary.test.ts (16 tests)
 ✓ src/app/api/a2a/jsonrpc/__tests__/route.test.ts (24 tests)
 Test Files  6 passed (6)
      Tests  132 passed (132)
```

ESLint（覆盖本轮改动的 3 个文件）：

```
$ npx eslint 'src/app/api/a2a/registry/[id]/heartbeat/route.ts' \
             'src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts' \
             'src/app/api/a2a/registry/[id]/heartbeat/__tests__/heartbeat-params.test.ts'
✖ 2 problems (0 errors, 2 warnings)
```

2 条 warning 均为 `File ignored because of a matching ignore pattern`（仓库 eslint 配置忽略
`__tests__` 目录），**0 errors**。路由实现文件本身 0 error 0 warning。

补充：`npx tsc --noEmit` 输出中**无任何 a2a 相关报错**（全量 tsc 输出仅按 `a2a` 过滤检查，
未新增类型错误）。

---

## 4. 全仓复查结论（未 await 的 params 残留）

按任务书指定命令扫描：

```
$ grep -rn "params: {" src/app --include=*.ts | grep -v "Promise<" | grep -v __tests__
```

命中 12 行，逐条判定：

| 位置 | 判定 |
|------|------|
| `src/app/api/v2/permissions/[permissionId]/route.ts:24,35` | **假阳性**。`{ params: { permissionId } }` 是传给**内部 service 函数** `PUT_permission_by_id(request, { params: { permissionId } })` 的普通对象参数，不是 Next 路由的 `params` prop；路由入口本身已是 `params: Promise<...>` + `await params`。 |
| `src/app/api/v2/permissions/roles/[roleId]/permissions/route.ts:25,36,47` | 同上（内部 service 调用）。 |
| `src/app/api/v2/permissions/roles/[roleId]/route.ts:34,45,56` | 同上（内部 service 调用）。 |
| `src/app/api/v2/permissions/user/[id]/route.ts:21` | 同上（内部 service 调用）。 |
| `src/app/api/v1/tenants/[id]/route.ts:12`、`src/app/api/v1/tenants/route.ts:105` | **注释文本**，非代码。 |
| `src/app/api/a2a/registry/[id]/heartbeat/route.ts` | **真残留 —— 本轮已修复。** |

补充扫描（均为空/无真残留）：

```
$ grep -rn "params: {" src/app --include=*.tsx | grep -v "Promise<" | grep -v __tests__
（无输出）
$ grep -rn "context.params" src/app --include=*.ts | grep -v __tests__ | grep -v await
（无输出；剩余命中均为 SQL 占位符 / 业务字段 params，与 Next 路由 params 无关）
```

**结论：修复 heartbeat 之后，全仓 `src/app` 下已无「Next 动态路由 params 未 await」的真残留。**
本轮**未修改任何范围外文件**（上述 v2/permissions 的 service 调用与 v1/tenants 注释均无需改动）。

---

## 5. 遗留问题 / 需主管裁决

1. **无阻塞遗留问题。** heartbeat 路由的 params 语义已正确迁移，行为与同族
   `registry/[id]/route.ts` 一致。
2. **观察项（非本轮范围，未改动）**：
   - `src/app/api/v2/permissions/**` 的路由把 `await params` 的结果再包成普通对象传给内部
     service 函数（如 `PUT_permission_by_id(request, { params: { permissionId } })`）。这本身
     **是正确的**（service 层用自己的同步类型），但意味着 service 层与 Next 路由层的 params
     类型形状不一致（Promise vs 普通对象）。若将来有人误把 service 层函数直接当 Next handler
     使用，可能出问题。当前无证据表明这是实际缺陷，仅登记观察。
   - `src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts` 的既有 22 例断言普遍
     宽松（`expect([200, 404, 500]).toContain(response.status)`），回归捕获能力有限。
     本轮已**新增**严格断言的 `heartbeat-params.test.ts` 补足；是否要收紧旧用例属
     R311-B 范围外，建议后续单独立项。
   - 该路由**没有** `canAccessAgent(auth, id)` 越权校验（而同族 `registry/[id]/route.ts` 有）。
     API Key 方式下，任一合法 key 都能给任意 agent 打心跳。对比 `registry/[id]` 的 404/200
     存在性 oracle 防护，heartbeat 未做同样处理。这属于**鉴权语义差异**，非本轮 params
     迁移范围，未改动 —— **提请主管裁决是否单独立项修复**。

---

## 6. 改动文件清单

| 文件 | 类型 | 说明 |
|------|------|------|
| `src/app/api/a2a/registry/[id]/heartbeat/route.ts` | 修改 | `params` 改为 `Promise<{id:string}>` + `await context.params` |
| `src/app/api/a2a/registry/[id]/heartbeat/__tests__/heartbeat-params.test.ts` | 新增 | 9 例严格回归测试 |
| `src/app/api/a2a/registry/[id]/heartbeat/__tests__/route.test.ts` | 修改 | 22 处调用改为 `params: Promise.resolve({...})`（机械适配，未删用例） |
| `docs/reports/2026-12-23-R311-B-a2a-heartbeat-params.md` | 新增 | 本报告 |

未执行任何 `git add` / `commit` / `stash` / `checkout`，改动全部留在工作区。
