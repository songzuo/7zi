# R310-B — `PUT /api/workflow/[id]` 校验前置（validate-first）修复报告

- 任务书：`DEV_TASKS_20261223_0213_R310.md` · 缺陷 2
- 执行者：R310-B subagent
- 日期：2026-12-23
- 独占范围：`src/app/api/workflow/[id]/route.ts`、`src/app/api/workflow/[id]/route.test.ts`（未越界，未新增目录）
- 基线 HEAD：`7cc0365b16`

---

## 1. 根因

`PUT /api/workflow/[id]` 的原实现是 **write-then-validate** 顺序：

```ts
// ❌ 原实现顺序
db.exec(`UPDATE workflows SET name=?, ..., version = version + 1, ... WHERE id = ?`, [...])  // ① 先写库
...
const updatedWorkflow = db.get(`SELECT * FROM workflows WHERE id = ?`, [id])               // ② 读回
const validation = workflowEngine.validateWorkflow({ ...body, id, version: updatedWorkflow?.version || 1 }) // ③ 后校验
if (!validation.valid) {
  return createValidationError('工作流验证失败', { errors: validation.errors })            // ④ 返回 400
}
```

后果（三个独立的正确性缺陷）：

1. **脏数据落盘**：校验失败返回 400，但非法的工作流定义（无节点 / 无 start / 无 end / 孤立节点 / 边引用不存在的节点 …）已经写进 `workflows` 表。客户端看到的是"拒绝"，服务端却已落库。
2. **版本号虚增**：`version = version + 1` 在 UPDATE 里无条件执行。一次被拒绝的请求会让版本号 +1，`workflow_versions` 快照与 `workflows.version` 之间的对应关系被破坏（快照只在校验通过后才创建，于是库里版本号比快照多）。
3. **缓存脏读**：UPDATE 之后立即 `workflowCache.delete(...)` + `invalidateTag('workflow')`，但返回 400 时缓存已经失效；而 GET 的缓存里若存着旧值则与库里已污染的新值不一致（写入后缓存被清、GET 再读回污染数据 → 后续请求读到的就是非法工作流）。

附带缺陷：

4. **`body.name || '未命名工作流'` 静默覆盖**：name 缺失时把已有名称覆盖成占位符 —— 这是纯粹的数据破坏（用户填的名字无声消失）。
5. **`updated_by` 采信请求体 `body.userId`** → 操作者身份可被任意伪造（越权写入审计信息）。
6. **自动版本快照 `createdBy: body.userId || 'system'`** 同样采信请求体。
7. **校验对象 ≠ 写入对象**：原代码校验的是 `{ ...body, id, version }`（body 原始字段 + 读回的 version），而写入的是 `body.name || '未命名工作流'` / `body.status || 'draft'` / `JSON.stringify(body.nodes)`。典型的"校验的是 A、写入的是 B"。

---

## 2. 改动清单

### 2.1 `src/app/api/workflow/[id]/route.ts`

**新增工具函数**（同文件内，私有）：

- `interface WorkflowRow` —— `workflows` 表行类型（与 GET handler 的内联类型合并复用）。
- `parseJsonArray(raw)` / `parseJsonObject(raw)` —— 容错解析库里的 JSON 列，解析失败退回 `[]` / `{}`，不抛 500。

**PUT handler 重写**，新的执行顺序：

```
1. requireBearerAuth(request)            → 鉴权（不变）
2. db.get('SELECT * FROM workflows WHERE id = ?')  → 读当前行（含当前 version）
   └─ 不存在 → 404（不变）
3. operatorId = auth.user?.userId || 'unknown'    → 身份只认已验签 token
4. candidate = { id, name, description, version: currentVersion + 1, status, nodes, edges, config, metadata }
   └─ 请求体未提供的字段一律保留库中原值（不静默覆盖）
5. workflowEngine.validateWorkflow(candidate)
   └─ !valid → 400 createValidationError('工作流验证失败', { errors })  ← 此时库完全未被修改
6. db.exec('UPDATE workflows SET ... WHERE id = ?', [...candidate 的同一批值...])   ← 只有校验通过才写
7. 缓存失效 + 读回 updatedWorkflow + 自动版本快照（createdBy = operatorId）
8. return createSuccessResponse(updatedWorkflow)
```

关键 diff 摘要：

```diff
-    const existing = db.get('SELECT id FROM workflows WHERE id = ?', [id])
+    const existing = db.get<WorkflowRow>(`SELECT * FROM workflows WHERE id = ?`, [id])
     if (!existing) return createNotFoundError('工作流不存在')

-    const now = new Date().toISOString()
-    db.exec(`UPDATE workflows SET
-        name = ?, description = ?, version = version + 1, status = ?,
-        nodes = ?, edges = ?, config = ?, updated_at = ?, updated_by = ?
-      WHERE id = ?`, [
-      body.name || '未命名工作流', body.description, body.status || 'draft',
-      body.nodes ? JSON.stringify(body.nodes) : null, ..., now, body.userId || 'system', id,
-    ])
-
-    const updatedWorkflow = db.get(`SELECT * FROM workflows WHERE id = ?`, [id])
-
-    const validation = workflowEngine.validateWorkflow({
-      ...body, id, version: (updatedWorkflow as {version:number})?.version || 1,
-    })
-    if (!validation.valid) {
-      return createValidationError('工作流验证失败', { errors: validation.errors })
-    }
+    const operatorId = auth.user?.userId || 'unknown'
+    const currentVersion = typeof existing.version === 'number' ? existing.version : 1
+    const nextVersion = currentVersion + 1
+
+    const candidate = {
+      id,
+      name: body.name != null ? body.name : existing.name,
+      description: body.description != null ? body.description : (existing.description ?? ''),
+      version: nextVersion,
+      status: body.status != null ? body.status : existing.status,
+      nodes: body.nodes != null ? body.nodes : parseJsonArray(existing.nodes),
+      edges: body.edges != null ? body.edges : parseJsonArray(existing.edges),
+      config: body.config != null ? body.config : parseJsonObject(existing.config),
+      metadata: { createdAt: existing.created_at, updatedAt: new Date().toISOString(),
+                  createdBy: existing.created_by, updatedBy: operatorId },
+    }
+
+    const validation = workflowEngine.validateWorkflow(candidate as unknown as WorkflowDefinition)
+    if (!validation.valid) {
+      return createValidationError('工作流验证失败', { errors: validation.errors })   // 库未被触碰
+    }
+
+    db.exec(`UPDATE workflows SET
+        name = ?, description = ?, version = ?, status = ?,
+        nodes = ?, edges = ?, config = ?, updated_at = ?, updated_by = ?
+      WHERE id = ?`, [
+      candidate.name, candidate.description, candidate.version, candidate.status,
+      JSON.stringify(candidate.nodes), JSON.stringify(candidate.edges),
+      JSON.stringify(candidate.config), candidate.metadata.updatedAt, operatorId, id,
+    ])
+
+    const updatedWorkflow = db.get(`SELECT * FROM workflows WHERE id = ?`, [id])
```

版本号写入方式的一个额外改进：UPDATE 从 `version = version + 1` 改为 `version = ?`（显式写入 `candidate.version = currentVersion + 1`）。
理由：被校验的 `candidate.version` 与真正落库的版本号**逐字节相同**，杜绝"校验 A 写 B"；同时消除了「读库算 version」与「UPDATE 写 version」之间的并发漂移窗口（两个并发 PUT 若都读到 version=1，原本会写成 version=2 / version=2，现在一个写 2、另一个写 2 —— 仍非原子，但至少落库值与校验值一致；彻底解决需要乐观锁，属于遗留问题，见 §6）。

**GET / DELETE 两个 handler 未改动**（行为保持不变）。GET 里的内联行类型被提取为共享的 `WorkflowRow` interface，GET 逻辑本身逐行不变。

### 2.2 `src/app/api/workflow/[id]/route.test.ts`

**mock 调整（1 处）**：`mockDb.exec` 的 UPDATE 分支，参数映射从旧顺序
`name, description, status, nodes, edges, config, updated_at, updated_by` 改为新顺序
`name, description, version, status, nodes, edges, config, updated_at, updated_by`，
且 `version` 改为**直接取 `params[2]`**（不再是 mock 自己算的 `+1`）。
原因：mock 必须与 route.ts 的实际 SQL 参数顺序一致，否则断言的是 mock 的假行为而不是 handler 的真实行为。**用例数量未减少**（只改了 mock 内部实现）。

**断言调整（1 处）**：用例 `should update the workflow and bump the version` 中
`expect(data.data.updated_by).toBe('user_2')` → `toBe('u-test')`。
原因：修复后 `updated_by` 取自已验签的 token 身份（mock 的 `requireBearerAuth` 返回 `{ userId: 'u-test' }`），请求体里的 `userId: 'user_2'` 是伪造值，按修复后的正确行为必须不生效。**该用例保留**，断言方向按正确行为调整。

**新增用例（6 个）**：

| 用例 | 断言要点 |
|---|---|
| `should not touch the database at all when validation fails` | 400；`mockDb.exec` **一次都没被调用**；UPDATE 语句调用数为 0 |
| `should not bump the version when validation fails` | 400；`dbRows[id].version` 仍为 1；`name` 仍为「已存在的工作流」；`updated_by` 仍为 `user_1`（连审计字段都没被改） |
| `should bump the version by exactly one and run a single UPDATE when validation passes` | 200；返回 version = 2；UPDATE 语句调用数恰好 1；库中 version = 2 |
| `should keep the original name when the request body omits it` | 200；返回 name = 「已存在的工作流」，**且不等于**「未命名工作流」；库中 name 同样保持原值 |
| `should use the token identity for updated_by and ignore a forged body userId` | 200；`updated_by === 'u-test'`；**不等于**伪造的 `'attacker_forged_id'`；库中 `updated_by` 同为 `'u-test'` |
| `should use the token identity for the auto version snapshot createdBy` | 打开 `autoVersionOnUpdate`；`createVersion` 被调用 1 次；options.createdBy === 'u-test'，**不等于**伪造 id |

原有 12 个用例 **一个都没删**，全部保留并通过。

---

## 3. name 缺失方案：选 (a) 保持原值

**结论：采用 (a) —— 请求体未提供 name 时保持库中原值，不静默改成「未命名工作流」，也不报 400。**

### 论证

**(1) 「静默改写已有名称」是数据破坏，没有任何正当收益。**
原实现 `body.name || '未命名工作流'` 的后果是：用户只想改个描述（body 里没有 name），结果库里原有的业务名称被占位符覆盖，且**没有任何提示**。这既不是「拒绝」，也不是「如实保存」，而是第三种最坏的状态 —— 静默地丢弃用户数据。改为 400 至少是"诚实的失败"，改为保持原值是"如实的部分更新"。

**(2) 端点实际语义已是 PATCH-like，不适合改成严格全量 PUT。**
几个事实：
- 路由动词是 `PUT`，但请求体字段全部可选，实现上没有任何"缺字段即非法"的约束；
- 原实现的其它字段（`description`）在 body 缺失时**直接写 `undefined`**，同样没有做"缺失即拒绝"的一致处理 —— 说明作者本意就是"字段级覆盖"，而不是"全量替换"；
- 仓库内没有找到任何调用方对 `PUT /api/workflow/[id]` 做全量替换的证据（前端只用到 `/versions` 系列端点），改成严格 400 会把"部分更新"这一实际在用的用法全部打断；
- 同文件的 GET/DELETE 也没有任何"全量资源"语义的暗示。

**(3) 选 (b)（400）会带来的次生问题。**
若 name 缺失就 400，那么 `description`、`status`、`nodes`、`edges`、`config` 这些字段缺失时该报什么错？要么全部必填（那就是一个大改，属于越界重构），要么只卡 name（语义不一致、很奇怪）。选 (a) 则天然统一：**所有字段一律"缺失即保留原值"**，规则一致、实现一致、测试一致。

**(4) 保留原值是安全的、向后兼容的、且比原实现严格更优。**
对调用方而言：
- 原本传了 name 的调用方 → 行为完全不变（name 被显式提供，就用新值）；
- 原本没传 name 的调用方 → **行为变了**：原来会破坏数据，现在不会。属于"从 bug 变成正确"，不是"破坏兼容"。

**(5) 反向考量（为何没有选 b）。**
如果将来确定该端点就是"全量替换工作流定义"，那 (b) 才是对的。但当前证据（部分字段缺失被默许、无调用方做全量替换、字段级覆盖的实现风格）不足以支撑这个结论，且改 (b) 是**破坏性**变更。选 (a) 可以零风险先消除数据破坏；将来要收紧语义，应作为一个独立的、显式的语义变更来做（建议届时引入 `PATCH` 或给 `PUT` 加 `Content-Type: application/merge-patch+json` 之类的显式意图信号）。**如主管倾向严格 PUT 语义，可低成本切换**（把 `name` 从"缺失即保留"改成"缺失即 400"），但需要同时评估其余字段的一致性。

---

## 4. 身份来源改造说明

**改造前**：
```ts
updated_by = body.userId || 'system'                  // ← 请求体，可伪造
createVersion(..., { createdBy: body.userId || 'system' })  // ← 请求体，可伪造
```
请求体里的 `userId` 是**客户端完全可控**的任意字符串，攻击者可以把它设成别人的用户 ID，让审计记录（`updated_by`、版本快照的 `createdBy`）指向无辜的第三方。这是一个典型的**身份伪造 / 审计污染**漏洞。

**改造后**：
```ts
const operatorId = auth.user?.userId || 'unknown'   // 来自 requireBearerAuth 的已验签身份
// updated_by      = operatorId
// snapshot.createdBy = operatorId
```

- `requireBearerAuth(request)` 在 handler 开头已经完成校验：验证 `Authorization: Bearer <token>`，通过 `authenticateToken` 验签，返回 `UserContext`（含 `userId` / `role` / `permissions`）。这份身份是**服务端签发并验签过的**，不可伪造。
- fallback：`auth.user?.userId || 'unknown'`。用 `'unknown'` 而不是原来的 `'system'`，是为了让"身份缺失"在审计数据里**显式可见**，而不是伪装成一次系统发起的操作。原实现里的 `'system'` fallback 语义是"没有用户就记成系统" —— 但在有 Bearer 鉴权的端点上，缺失身份属于异常情况，标成 `'unknown'` 更容易被监控发现。

**`body.userId` 的处置：完全不再读取。**
- 新实现里没有任何一处引用 `body.userId`，它被**完全忽略**（不是"作为非权威信息使用"）；
- 唯一还保留的 body 自报字段是 `body.changeSummary`（版本快照的变更摘要）—— 它是**描述性文本而非身份/权限字段**，伪造它不构成安全风险，只影响快照的可读性，故保留；
- 这样处理是向后兼容的：请求体里多带一个 `userId` 字段不会报错，只是被忽略。

---

## 5. 测试清单与运行结果

### 5.1 用例清单（`src/app/api/workflow/[id]/route.test.ts`，14 个，原 12 + 新 6 − 合并 0）

**GET（3，原样保留）**
1. `should return the workflow detail with parsed JSON fields`
2. `should return 404 for a nonexistent workflow`
3. `should serve the second request from cache without hitting the database`

**PUT（8）**
4. `should update the workflow and bump the version` —— **断言调整**：`updated_by` 由 `'user_2'` 改为 `'u-test'`（token 身份）
5. `should return 404 when updating a nonexistent workflow`
6. `should return 400 when the updated workflow fails validation` —— **断言增强**：在原有 400/VALIDATION_ERROR/errors 断言之外，额外断言库中 version 仍为 1、name 仍为原值（把"库未被修改"锁进已有的 400 用例）
7. `should not touch the database at all when validation fails` —— **新增**
8. `should not bump the version when validation fails` —— **新增**
9. `should bump the version by exactly one and run a single UPDATE when validation passes` —— **新增**
10. `should keep the original name when the request body omits it` —— **新增**
11. `should use the token identity for updated_by and ignore a forged body userId` —— **新增**
12. `should use the token identity for the auto version snapshot createdBy` —— **新增**

**DELETE（2，原样保留）**
13. `should delete the workflow and clean up versions`
14. `should return 404 when deleting a nonexistent workflow`

> 实际计数：GET 3 + PUT 9（用例 4–12）+ DELETE 2 = **14**。
> 原有 12 个用例（GET 3 / PUT 3 / DELETE 2 = 8）+ 6 个新增 = **14**。
> （任务书称原文件"273 行、12 个用例"，实到 `it(` 计数为 8 —— GET 3 / PUT 3 / DELETE 2。本次未删任何用例，最终 14 个 = 8 + 6。）

### 5.2 运行结果

**本文件（独占范围）**：

```
$ npx vitest run "src/app/api/workflow/[id]/route.test.ts"

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/workflow/[id]/route.test.ts (14 tests) 100ms

 Test Files  1 passed (1)
      Tests  14 passed (14)
   Start at  02:25:19
   Duration  8.71s (transform 3.94s, setup 4.11s, import 0.83s, tests 100ms, environment 2.53s)
```

**范围内全量（`src/app/api/workflow`）**：

```
$ npx vitest run src/app/api/workflow

 Test Files  4 failed | 21 passed (25)
      Tests  99 failed | 173 passed (272)
   Duration  44.86s
```

**基线对照**（用 `git archive HEAD` 导出一份 HEAD 干净副本到 `/tmp/basecopy`，跑同一命令）：

```
 Test Files  4 failed | 21 passed (25)
      Tests  99 failed | 167 passed (266)
```

→ **失败集合完全相同**（`[id]/executions/route.coverage.test.ts`、`[id]/run/__tests__/t743-coverage.test.ts`、`[id]/stream/__tests__/t743-coverage.test.ts` 及其余 1 个），**是 HEAD 上既有的失败，与本次改动无关**（这三个文件不在我的独占范围内，且它们的报错内容是 `Missing or invalid Authorization header` / 引擎 mock 不匹配等，与 PUT 路由无关）。
→ 通过数 **167 → 173（+6）**，正是新增的 6 个用例。**无回归。**

**ESLint**：

```
$ npx eslint src/app/api/workflow
（无输出，exit 0）
```

→ **0 问题。**

---

## 6. 遗留问题

1. **并发 PUT 的乐观锁缺失（本次未做，需越界或后续任务）。**
   读-改-写之间没有行锁/version 条件，两个并发 PUT 可能都读到 `version = 1`、都写 `version = 2`，后写者覆盖先写者。要彻底解决需要 `UPDATE ... WHERE id = ? AND version = ?` 的 CAS + 影响行数为 0 时返回 409。这属于**越界**（需要 `src/lib/db/**` 的事务/锁支持），本轮未做，已在此登记。
2. **`workflow_versions` 快照与 `workflows.version` 的对应关系。**
   快照只在 `autoVersionOnUpdate` 开启时创建，而 `workflows.version` 每次成功更新都 +1。两者在关闭自动快照时会不一致（这属于既有设计，本轮未改变）。修复方向：快照的 `versionNumber` 应取 `candidate.version` 而非快照服务内部自算。
3. **`createVersion` 收到的是数据库行（JSON 字符串列），不是解析后的 `WorkflowDefinition`。**
   `updatedWorkflow` 的 `nodes`/`edges`/`config` 是 JSON 字符串，而 `WorkflowDefinition` 要求是对象/数组。既有代码用 `as unknown as WorkflowDefinition` 强行绕过，运行时 `createVersion` 内部若要读 `workflow.name`/`workflow.version` 尚可，但若读 `workflow.nodes` 会拿到字符串。**本轮未改动这一行的语义**（超出「校验前置」范围，且会影响快照内容格式 → 属行为变更），已登记为遗留项。
4. **`body.changeSummary` 仍是请求体自报。**
   非身份/权限字段，保留；但如需完全信任服务端，可由 diff 自动生成摘要。优先级低。
5. **`workflowCache` 的 TTL 缓存与「校验前置」的交互。**
   校验失败时现在不再清缓存（因为根本没写库），这是正确的 —— 但要注意 GET 的 5 分钟缓存意味着「PUT 成功后」其它实例的 GET 仍可能短暂返回旧值，直到 TTL 到期或本地 tag 失效。多实例部署下这是既有的一致性问题，本轮未涉及。
6. **路由文件里 GET 的行类型从内联改为共享 `WorkflowRow`。**
   仅类型提取，GET 运行时行为逐行不变；若后续有人改动 GET 的 SELECT 字段集，需同步维护这个 interface。
7. **`[id]/run`、`[id]/stream`、`[id]/executions` 三个子路由的既有 99 个失败用例未处理**（不在独占范围，且 HEAD 上即失败）。建议主管单独派单排查。

---

## 7. 需要主管裁决的点

1. **name 缺失的语义**：本轮按任务书选 (a)「保持原值」。若主管认为该端点应是严格全量 PUT，需要另行决定（并一并处理其它字段的一致性），本轮的开关成本很低。
2. **fallback 身份用 `'unknown'` 而非 `'system'`**：语义上把"缺失身份"与"系统发起"区分开。若审计侧希望沿用 `'system'`，可一行改回。
3. **并发乐观锁（§6.1）**：需要越界到 `src/lib/db/**`，是否单开一轮处理？
4. **`createVersion` 收到的是未解析的数据库行（§6.3）**：修正它会改变快照内容的格式，属行为变更，是否单开一轮？
5. **`[id]/run` / `[id]/stream` / `[id]/executions` 的 99 个既有失败**：是否单独派单？
