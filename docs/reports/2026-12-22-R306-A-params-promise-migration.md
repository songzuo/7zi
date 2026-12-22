# R306-A — Next 16 动态路由 `params` Promise 迁移报告

> 执行者：R306-A subagent ｜ 基线 HEAD：`e26c21f91b` ｜ 日期：2026-12-22
> 任务书：`DEV_TASKS_20261222_1013_R306.md`（R306-A 节）

---

## 一、根因

Next.js 16.5.1 起，App Router 动态路由 handler 的 `params` **是 Promise**，不再是普通对象。

- 文档：`node_modules/next/dist/docs/app/api-reference/file-conventions/route.md:82`
  > **`params`**: a promise that resolves to an object containing the dynamic route parameters
- 运行时：`node_modules/next/dist/server/request/params.js:441`（`makeUntrackedParams`）
  ```js
  return Promise.resolve(underlyingParams)
  ```

仓库里 4 个文件仍按**旧版普通对象**语义消费 `params`：

```ts
{ params }: { params: { id: string } }
...
const ruleId = params.id     // ← Promise 上取 .id，恒为 undefined
```

后果：`params.id` / `params.jobId` / `params.taskId` 运行时恒为 `undefined`，
因此这 4 个端点在真实运行时**功能完全不可用**：

| 文件 | 运行时后果 |
| --- | --- |
| `src/app/api/admin/rate-limit/rules/[id]/route.ts` | id → undefined → `isValidRuleId` 恒 false → 永远 400「Invalid rule ID format」 |
| `src/app/api/export/jobs/[jobId]/route.ts` | jobId → undefined → 永远 400「缺少 jobId 参数」 |
| `src/app/api/export/jobs/[jobId]/download/route.ts` | jobId → undefined → 永远 400「缺少 jobId 参数」 |
| `src/app/api/import/[taskId]/route.ts` | taskId → undefined → `getTask(undefined)` 恒未命中 → 永远 404「任务不存在」 |

**测试缺口叠加**：既有测试用**普通对象**调用路由，把错误行为固化成了「绿」——
迁移后若不同步改测试，测试就会假绿/假红。

---

## 二、改动文件清单

### 实现（4 个，任务书清单内）

| 文件 | 改动 |
| --- | --- |
| `src/app/api/admin/rate-limit/rules/[id]/route.ts` | 新增 `interface RouteContext { params: Promise<{ id: string }> }`；GET / PUT / DELETE 三处签名改为 `{ params }: RouteContext`，`params.id` 改为 `const { id: ruleId } = await params`（位于鉴权之后、使用之前） |
| `src/app/api/export/jobs/[jobId]/route.ts` | 新增 `interface RouteContext { params: Promise<{ jobId: string }> }`；GET / DELETE 两处签名改为 `{ params }: RouteContext`，`const { jobId } = params` → `await params` |
| `src/app/api/export/jobs/[jobId]/download/route.ts` | 新增 `interface RouteContext { params: Promise<{ jobId: string }> }`；GET 签名改为 `{ params }: RouteContext`，`await params` |
| `src/app/api/import/[taskId]/route.ts` | 新增 `interface RouteContext { params: Promise<{ taskId: string }> }`；GET / DELETE 两处签名改为 `{ params }: RouteContext`，`params.taskId` → `const { taskId } = await params` |

写法完全对齐仓库已有的正确实现 `src/app/api/v2/permissions/[permissionId]/route.ts`。

### 测试

| 文件 | 改动 |
| --- | --- |
| `src/app/api/import/__tests__/import.routes.test.ts` | **仅改传参形态**：8 处 `params: { taskId: '...' }` → `params: Promise.resolve({ taskId: '...' })`。**未改任何 expect 断言、未删任何用例**（用例数仍为 43） |
| `src/app/api/export/__tests__/t743-coverage.test.ts` | 22 处 `params: { jobId: ... }` → `Promise.resolve({ jobId: ... })`；顶部注释同步更新为 Next 16 形态 |
| `src/app/api/export/__tests__/boundary-t856.test.ts` | 1 处 `const params = (jobId) => ({ params: { jobId } })` → `Promise.resolve({ jobId })` |
| `src/app/api/export/jobs/[jobId]/download/__tests__/route.test.ts` | 1 处 `params: { jobId }` → `Promise.resolve({ jobId })` |
| `src/app/api/export/__tests__/route.test.ts` | **新增 mock**（非断言改动）：该文件测的是 `src/app/api/data/export` 路由，而该路由首行即 `requireBearerAuth` 门控，测试未 mock 鉴权 → 基线即 2 例失败（见下）。补 `vi.mock('@/lib/auth/require-bearer')`（always ok），与同目录 `src/app/api/data/export/__tests__/route.integration.test.ts` 同一套路。**4 条 expect 断言一字未改** |
| `src/app/api/admin/rate-limit/rules/[id]/__tests__/params-promise.test.ts` | **新增文件**（12 例）：证明合法 id 能走到 404/200 而非 400 |

### 新增测试覆盖内容（`params-promise.test.ts`，12 例）

- GET：合法 id + 规则不存在 → **404**（不再 400），且 `findById` 收到**真实 id**
- GET：合法 id + 规则存在 → **200**，返回该规则
- GET：非法 id → 400，且不触碰 repository
- GET：无 Authorization → 401；非 admin → 403（均不触碰 repository）
- PUT：合法 id + 存在 → 200，`update` 收到真实 id
- PUT：合法 id + 不存在 → **404**（不再 400），不调用 update
- PUT：非法 id → 400；非法 body → 400
- DELETE：合法 id + 存在 → 200，`delete` 收到真实 id
- DELETE：合法 id + 不存在 → **404**（不再 400）
- DELETE：非法 id → 400

> 只桩外部边界（`@/lib/auth/jwt` 验签 / `@/lib/rate-limit-dashboard/database` / `@/lib/logger`），**不桩被测路由本身**；
> 鉴权走真实 `@/lib/api/admin-auth`，401/403 分流由真实实现判定。

---

## 三、真实执行的验证命令与退出码

### 3.1 改造前基线（HEAD `e26c21f91b`，用 `git worktree` 独立副本，未 stash/未动工作区）

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/export src/app/api/import src/app/api/admin/rate-limit/rules
# → Test Files 1 failed | 15 passed (16) | Tests 2 failed | 308 passed (310)   EXIT=1
```
失败的 2 例均为 `src/app/api/export/__tests__/route.test.ts > GET /api/data/export`
（`should return 200 OK` / `should include export options`）——**改造前就红**，
原因是该测试未 mock 路由的 `requireBearerAuth` 门控。

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/import
# → Test Files 2 passed (2) | Tests 64 passed (64)   EXIT=0
```
**import 路由相关用例基线 = 64 例**（`import.routes.test.ts` 43 + `preview-maxrows-T993.test.ts` 21）。

### 3.2 改造后

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/export src/app/api/import src/app/api/admin/rate-limit/rules
# → Test Files 18 passed (18) | Tests 368 passed (368)   EXIT=0
```

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/import
# → Test Files 2 passed (2) | Tests 64 passed (64)   EXIT=0
```
import 相关用例 64 → **64（未减少）**。

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/export src/app/api/import
# → Test Files 14 passed (14) | Tests 289 passed (289)   EXIT=0
```

```bash
npx eslint src/app/api/export src/app/api/import src/app/api/admin/rate-limit/rules
# → EXIT=0（0 error / 0 warning）
```

**类型校验**（临时 tsconfig 限定到我的目录，用完已删除）：

```bash
cat > tsconfig.r306a.json   # extends ./tsconfig.json，include 仅 export/import/rules/**
npx tsc -p tsconfig.r306a.json --noEmit
# → 仅 1 条错误：src/app/api/import/preview/__tests__/preview-maxrows-T993.test.ts(80,29) TS2345
#   在基线 worktree 上跑同一条命令，报同一行同一错误 → 预先存在，非本次引入
rm -f tsconfig.r306a.json   # 已删除（已确认工作区无残留）
```

### 3.3 越界影响面核查（未在我范围内但调用了我改的路由）

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/app/api/__tests__ src/app/api/admin/__tests__
```
对比基线 worktree 的 FAIL 清单逐行 diff：差异仅为 4 条，**全部在 `statistics` 相关**
（`admin-auth.test.ts > roles array containing admin is accepted`、
`t742-admin-rca-coverage.test.ts > admin statistics > GET ...` 3 条），
属 **R306-C 并行在制**（`src/app/api/admin/rate-limit/statistics/route.ts` +
`src/lib/rate-limit-dashboard/database.ts` 已被其改动），**与我的 4 个路由无关**。
`src/app/api/__tests__/t739-misc-api.test.ts` 仍以**普通对象** `{ params: { taskId: 'x' } }`
调用我改过的 `import/[taskId]` 路由 —— 因为 `await` 一个非 thenable 会原样返回该值，
行为不变，仍然全绿（基线同样全绿，diff 无新增）。

---

## 四、遗留 / 越界需求

1. **`src/app/api/v1/tenants/route.ts` 仍是非 Promise 写法**（5 处 `{ params }: { params: { id: string } }`，
   行 110 / 144 / 192 / 239 / 266）。该文件**不在**本任务独占可写范围（既不在 `export/**`、
   也不在 `import/**`、也不在 `admin/rate-limit/rules/**`），**我未改动**。
   看起来是真实的同类 Bug（`GET_TENANT` 等会读到 `params.id === undefined`），
   但它位于 `src/app/api/v1/tenants/` 下，需要主管裁决后另派任务。
2. **`src/app/api/data/export/**` 的测试与实现错配**：`src/app/api/data/export/__tests__/route.integration.test.ts`
   已按「鉴权 always ok」写，但 `src/app/api/export/__tests__/route.test.ts`（测试的是 `data/export` 路由）
   历史上漏了鉴权 mock。我在**自己的可写范围内**补了 mock 让它转绿（断言未动），
   但该文件测的路由本体（`src/app/api/data/export/route.ts`）不在我范围内 —— 建议把
   这份测试**迁到 `src/app/api/data/export/__tests__/`** 下归位（越界需求，仅记录）。
3. **R306-B 与我新增的测试文件同目录共存**：`src/app/api/admin/rate-limit/rules/[id]/__tests__/`
   下现在有我的 `params-promise.test.ts`（12 例）与 B 的 `route.test.ts`（30 例）。
   二者 mock 边界相同但各自独立，实测并存时 **79 例全绿**（`npx vitest run src/app/api/admin/rate-limit/rules` → EXIT=0）。
4. **`src/lib/**` 与 `src/app/api/admin/rate-limit/statistics/**` 我未触碰**（由 R306-C 负责）。
   我在验证阶段读取了 `src/lib/api/admin-auth.ts`、`src/lib/api/error-handler.ts`、`src/lib/auth/require-bearer.ts`
   用于确认错误响应结构，**只读未写**。

---

## 五、诚实性声明

1. **所有退出码均为真实执行结果**，未做任何修饰或推测。基线对比用的是
   `git worktree add /tmp/r306-base HEAD` 生成的**独立副本**（仅 `ln -s` 复用 node_modules），
   **未使用** `git add` / `git commit` / `git stash` / `git checkout --`，工作区全程未被污染；
   验证结束后 `git worktree remove /tmp/r306-base --force` 已清理。
2. **改造前后用例数**：目标范围 310 → **368**（净增 58：我的新文件 12 例 + R306-B 并行新增 30 例
   + 修好 `src/app/api/export/__tests__/route.test.ts` 的 2 例由红转绿计入通过数）。
   **import 路由相关用例 64 → 64，未减少**；`import.routes.test.ts` 仍是 43 例，无删除。
3. **那 2 例「修好」的 export 失败**：不是我的迁移目标，是基线就红的历史遗留（鉴权 mock 缺失）。
   我**没有放宽任何断言**，只是补了与同族集成测试一致的 mock；改动位置与理由已在
   「改动文件清单」中逐条写明，主管可复核 `git diff src/app/api/export/__tests__/route.test.ts`。
4. **唯一的越界修改**是上述 `src/app/api/export/__tests__/route.test.ts` 的 mock 补充 ——
   该文件在我独占可写范围 `src/app/api/export/**` 内，但其被测路由 `src/app/api/data/export`
   在范围外。若主管认为「测试文件在范围内但被测路由在范围外」仍算越界，回滚它即可，
   代价是那 2 例恢复为红（不影响我本次迁移的任何结论）。
5. **未做的事**：没有跑全量 `npx vitest run`（OOM 风险）、没有跑全量 `npx tsc --noEmit`、
   没有 `git add/commit/stash/checkout`、没有删除任何既有测试文件、没有改动
   `src/lib/**` 与 `statistics/**`。
6. **`src/app/api/v1/tenants/route.ts` 的同类 Bug 我没有顺手改** —— 它在我范围外。
   这一点是刻意的「不越界」，但也意味着**仓库里仍存在一个同形态的未修 Bug**，
   需要主管知悉并派单。
