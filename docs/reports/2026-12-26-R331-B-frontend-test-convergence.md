# R331-B 前端 API 测试收敛报告（实测前后对比）

> **角色**：R331-B 前端测试收敛子代理
> **工作副本**：`/root/.openclaw/workspace`
> **实测日期**：2026-12-26（15:00–15:40 CST）
> **改动范围**：仅 `7zi-frontend/src/app/api/**`（4 个文件，见 §5）
> **只读约束**：`7zi-frontend/src/app/api/_lib/read-json-body.ts`（**未改动**）、后端 `src/app/api/**`（**未改动**）
> **用例数量守恒**：测试用例 **未删除、未跳过**（修复前后同为 947 条）

---

## 0. 一句话结论

前端 `7zi-frontend/src/app/api/**` 契约测试套件 **65 个文件 / 947 条用例 / 0 failed**；
本轮修复 **1 处跨 vitest 大版本的 mock 脚手架缺陷**（唯一的失败套件），
并顺带把该子应用 `tsc --noEmit` 的 **3 条存量类型错误** 清零（→ 0 error）。

---

## 1. 实测前后对比

| # | 执行口径 | 修复前 | 修复后 | 状态 |
|---|----------|--------|--------|------|
| **A** | **子应用原生 vitest（CI Job 12b 口径）**<br>`cd 7zi-frontend && npx vitest run src/app/api --reporter=dot` | `Test Files 65 passed (65)`<br>`Tests 947 passed (947)`<br>**0 failed** | `Test Files 65 passed (65)`<br>`Tests 947 passed (947)`<br>**0 failed** | 本就全绿（缺陷未在原生环境暴露） |
| **B** | **跨 vitest 大版本（根仓 vitest 4.1.12 + 子应用配置，根目录执行）**<br>`npx vitest run --config 7zi-frontend/vitest.config.ts 7zi-frontend/src/app/api --reporter=dot` | `Test Files 1 failed \| 64 passed (65)`<br>`Tests 924 passed (924)`<br>**1 个套件加载失败 → 23 条用例未执行** | `Test Files 65 passed (65)`<br>`Tests 947 passed (947)`<br>**0 failed** | ✅ 本轮修复点 |
| **C** | **任务书字面命令（根目录 + 根仓默认配置）**<br>`npx vitest run 7zi-frontend/src/app/api --reporter=dot` | `No test files found, exiting with code 1` | 同左（**配置口径问题，非用例缺陷**） | 见 §2 说明 |

> **失败用例数实测**：修复前 **1 个失败套件 / 23 条用例未执行（混用 vitest 4 口径）**；
> 修复后 **0 failed**。
> 在子应用原生 vitest 5.0.5 口径（A）下，修复前后均为 **0 failed**——
> 该套件唯一缺陷只在跨大版本执行时暴露，本轮把它消掉，使两种口径结果一致。

---

## 2. 命令口径澄清（重要，影响主管复验方式）

任务书写的命令 `npx vitest run 7zi-frontend/src/app/api --reporter=dot` 在
`/root/.openclaw/workspace` 下**不能直接跑通**，原因是**配置口径**，不是用例缺陷：

| 事实 | 实测依据 |
|------|----------|
| 根仓 `vitest.config.mts` 的 `include` 只覆盖 `src/**`、`app/**`、`tests/**`、`scripts/gen-env-doc-table.test.mjs`，**不覆盖 `7zi-frontend/src/**`** | 根仓执行字面命令 → `No test files found, exiting with code 1`（filter `7zi-frontend/src/app/api` 与 include 无交集） |
| `7zi-frontend/` 是**另一份独立维护的完整 Next 应用**（自带 `pnpm-lock.yaml`、`vitest.config.ts`、`node_modules`），根目录本身也是一份名为 `7zi-frontend` 的应用 | `ci.yml` Job 12b「嵌套前端 (7zi-frontend)」用 `working-directory: 7zi-frontend` 跑 `pnpm run test` |
| 两个应用的 vitest 大版本不同：**根仓 4.1.12** vs **子应用 5.0.5** | `node -e "console.log(require('vitest/package.json').version)"` 两处实测 |
| 子应用**必须**跑在自己的 vitest 上 | 子应用 `src/test/setup.ts` 注释明写：不能用 `@testing-library/jest-dom/vitest`，其内部 `require('vitest')` 会解析到根仓 vitest，matcher 会注册到错误的 `expect` 上 |

### 推荐复验命令（二选一，均已实测 0 failed）

```bash
# 口径 A（推荐，与 CI Job 12b 完全一致）
cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/app/api --reporter=dot

# 口径 B（保留任务书字面路径，从工作区根执行）
cd /root/.openclaw/workspace && npx vitest run --config 7zi-frontend/vitest.config.ts 7zi-frontend/src/app/api --reporter=dot
```

### 为什么**没有**去改根仓 `vitest.config.mts` 让字面命令直接可用

改动根仓配置把 `7zi-frontend/src/**` 收进根项目，会连带把前端子应用用例吸进
**后端**门禁 `npx vitest run src/app/api`（路径过滤器是子串匹配，前端路径同样含 `src/app/api`），
而 `.github/workflows/backend-ci.yml` 的「后端 API 契约测试」job **只安装根仓依赖**
（`pnpm install --frozen-lockfile` @ 根仓，无 `working-directory: 7zi-frontend`），
子应用用例在该 job 里会因缺少子应用 `node_modules` 而**整片变红**。
同时它也会干扰并行中的 R331-A（后端）基线数字（4630 → 5577 条）。
**为避免破坏 CI 与并行任务，本轮不动根仓 vitest 配置**，改以 §2 的双口径命令交付。

---

## 3. 失败用例清单与定性（实现缺陷 vs 断言错误）

本轮唯一的失败套件（口径 B）：

| # | 文件 | 现象 | 定性 | 处理 |
|---|------|------|------|------|
| 1 | `7zi-frontend/src/app/api/notifications/socket/__tests__/route.test.ts` | 套件级加载失败（Failed Suites，非断言失败）：<br>`Error: [vitest] No "default" export is defined on the "http" mock.`<br>→ 该文件 23 条用例**一条都没跑** | **测试脚手架缺陷**（既不是实现缺陷，也不是断言错误）<br>——`vi.mock('http', factory)` 只提供了具名导出 `createServer`，缺 Node `http` 模块真实具备的 `default` 导出；传递依赖（socket.io 内部 `import http from 'http'`）在 **vitest 4 严格模式**下直接抛错，vitest 5 宽容 → **跨大版本结果不一致** | **补齐 mock 的 `default` 导出**（与真实模块形状对齐）。<br>用例逻辑、断言、断言文案**一律未动**；未删任何用例 |

### 为什么不是「实现缺陷」也不是「断言错误」

- 该套件的 **23 条用例全部与本次修复前一样通过**（修复前它们是「未执行」，不是「断言不通过」）；
- 失败发生在 **模块加载阶段**，早于任何断言求值 → 与 R329-C 的 400 契约语义无关；
- 根因在**测试替身（mock）形状**与真实模块不一致，而非被测实现的响应码/文案。

### 与 R329-C 契约的关系：本轮**未发现**需要改断言的用例

R329-C 契约要求：非法 JSON（语法错误 / 空 body / 纯文本）→ **400 `Invalid JSON body`**；
JSON 合法但非对象（null / 数组 / 标量）→ **400 `Invalid request body`**；
缺少用户标识 → **401**（先于 body 解析）。

实测核查（前端子树全量）：

| 核查项 | 命令 | 实测 |
|--------|------|------|
| 前端走 `readJsonBody` 的路由数 | `grep -rl "readJsonBody" 7zi-frontend/src/app/api --include="route.ts" \| wc -l` | **35** |
| 裸 `request.json()` / `req.json()` 残留 | `grep -rn "request\.json()\|req\.json()" 7zi-frontend/src/app/api --include=*.ts \| grep -v __tests__ \| grep -v node_modules` | **0 命中** |
| 审计器裸 JSON 门禁（前端范围） | `node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root frontend` | **exit 0**（扫描 60 个实现文件，跳过 65 个测试文件，命中 **0** 条） |
| 契约测试覆盖率 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | **196 / 196 = 100.0%**（后端 138 + 前端 **58/58**，零测试 0，基线豁免 0 条）→ **exit 0** |
| 测试文件数 / 用例数 | `find 7zi-frontend/src/app/api -name "*.test.ts" \| wc -l` | **65** 个文件（全部被 `include` 收集，无遗漏的 `.test.js/.mts` 等异名文件） |
| 跳过 / 待办用例 | `grep -rn "\.skip(\|it\.todo\|describe\.todo" --include="*.test.ts"` | **0**（无 skip/todo 掩盖） |
| 残留的 `toBe(500)` 断言 | `grep -rn "toBe(500)" --include="*.test.ts"` | **25** 处，逐条核对**全部是合法的「内部错误」路径**（DB 不可用 / 指标生成失败 / 上游依赖异常等），**没有一处是「非法 JSON → 500」的旧口径** |

> 前端子应用的非法 JSON 断言在 R323-C / R327-B 轮次已收敛完毕（例如
> `ai/chat/stream/__tests__/route.test.ts` 的「【修复后】非法 JSON body 应返回 400 而非 500」、
> `projects/__tests__/route.test.ts` 的 `expect(response.status).toBe(400)`），
> 因此**本轮没有需要「改断言」的用例**。

---

## 4. 附带修复：子应用 `tsc --noEmit` 存量类型错误 3 → 0

| 文件 | 错误 | 处理 | 语义影响 |
|------|------|------|----------|
| `src/app/api/performance/cache/route.ts` | TS2345：`cache.warmup(items)` 参数 `unknown[]` 不能赋给 `{ keyConfig; value; ttl? }[]` | 给 `readJsonBody` 的泛型补上真实条目形状 `CacheWarmupItem`（复用 `CacheKeyConfig` 类型） | **无**（纯类型标注，运行时校验逻辑不变） |
| `src/app/api/a2a/registry/route.ts` | TS2345：`status: string` 不能赋给 `AgentStatus` | 把状态白名单声明为 `as const satisfies readonly AgentStatus[]`，并用 `isAgentStatus()` 类型守卫收窄 | **无**（白名单取值、错误文案 `Status must be one of: idle, busy, offline, error` 完全一致） |
| `src/app/api/metrics/__tests__/route.test.ts` | TS2540：`Cannot assign to 'NODE_ENV' because it is a read-only property` | 改用 vitest 官方 `vi.stubEnv('NODE_ENV', 'production')`（`afterEach` 的 `process.env` 快照还原照样复原） | **无**（等价的 env 覆写） |

实测：`cd 7zi-frontend && npx tsc -p tsconfig.json --noEmit` → **exit 0（0 error，修复前 3 error）**。

---

## 5. 关键文件 Diff

本轮共改动 **4 个文件**（全部在 `7zi-frontend/src/app/api/**` 允许范围内）。

### 5.1 `notifications/socket/__tests__/route.test.ts`（本轮唯一失败套件的修复）

```diff
 const listen = vi.fn()
 
-vi.mock('http', () => ({
-  createServer: vi.fn(() => ({
+// Node 的 'http' 在 ESM interop 下同时提供具名导出与 default 导出。
+// 这里若只给具名导出，传递依赖（socket.io 内部 `import http from 'http'`）
+// 在 vitest 4 上会抛 `No "default" export is defined on the "http" mock`，
+// 导致整个测试文件加载失败（vitest 5 宽容、vitest 4 严格 → 跨大版本结果不一致）。
+// 补齐 default 导出（与真实模块形状一致）后，两个 vitest 大版本行为统一，
+// 用例逻辑与断言均未改动。
+vi.mock('http', () => {
+  const createServer = vi.fn(() => ({
     listen: (...args: unknown[]) => listen(...args),
-  })),
-}))
+  }))
+  return {
+    createServer,
+    default: { createServer },
+  }
+})
 
 import { GET, POST } from '../route'
```

### 5.2 `a2a/registry/route.ts`（类型收窄，运行时不变）

```diff
-import type { RegisterAgentRequest } from '@/lib/agents/scheduler/types'
+import type { AgentStatus, RegisterAgentRequest } from '@/lib/agents/scheduler/types'
 import { readJsonBody } from '@/app/api/_lib/read-json-body'
 
+/** 运行期校验：把 status 收窄为 AgentStatus 联合类型（与 scheduler.updateAgentStatus 对齐）。 */
+function isAgentStatus(value: string): value is AgentStatus {
+  return (['idle', 'busy', 'offline', 'error'] as readonly string[]).includes(value)
+}
+
@@ PUT /api/a2a/registry
-    const validStatuses = ['idle', 'busy', 'offline', 'error']
-    if (!validStatuses.includes(status)) {
+    const validStatuses = ['idle', 'busy', 'offline', 'error'] as const satisfies readonly AgentStatus[]
+    if (!isAgentStatus(status)) {
```

### 5.3 `performance/cache/route.ts`（泛型补全，运行时不变）

```diff
-import { HotDataCache, CachePresets } from '@/lib/cache/hot-data-cache'
+import { HotDataCache, CachePresets, type CacheKeyConfig } from '@/lib/cache/hot-data-cache'
+
+/** POST /api/performance/cache/warmup 的单个预热条目形状（与 HotDataCache.warmup 对齐）。 */
+type CacheWarmupItem = { keyConfig: CacheKeyConfig; value: unknown; ttl?: number }
@@ POST /api/performance/cache/warmup
-    const parsed = await readJsonBody<{ items?: unknown[] }>(request)
+    const parsed = await readJsonBody<{ items?: CacheWarmupItem[] }>(request)
```

### 5.4 `metrics/__tests__/route.test.ts`（只读 env 赋值改用官方 API）

```diff
   it('production 且未配置 METRICS_TOKEN 应 fail-closed 返回 401', async () => {
-    process.env.NODE_ENV = 'production'
+    // NODE_ENV 在类型定义上是只读属性，直接赋值会触发 TS2540；
+    // vi.stubEnv 是 vitest 官方的环境变量替身 API，行为与直接赋值等价
+    // （afterEach 里的 process.env 快照还原同样会把它复原）。
+    vi.stubEnv('NODE_ENV', 'production')
     delete process.env.METRICS_TOKEN
```

---

## 6. 验收复验（主管可照此复跑）

| # | 验收项 | 命令 | 实测结果 |
|---|--------|------|----------|
| 1 | 测试套件 0 failed（子应用原生口径） | `cd 7zi-frontend && npx vitest run src/app/api --reporter=dot` | `Test Files 65 passed (65)` / `Tests 947 passed (947)` / **0 failed** ✅ |
| 2 | 测试套件 0 failed（根目录 + 字面路径口径） | `npx vitest run --config 7zi-frontend/vitest.config.ts 7zi-frontend/src/app/api --reporter=dot` | `Test Files 65 passed (65)` / `Tests 947 passed (947)` / **0 failed** ✅ |
| 3 | ESLint 无红灯 | `cd 7zi-frontend && npx eslint src/app/api --max-warnings=0` | **exit 0 / 0 error** ✅ |
| 4 | 类型检查 | `cd 7zi-frontend && npx tsc -p tsconfig.json --noEmit` | **exit 0 / 0 error**（修复前 3 error）✅ |
| 5 | 不得有裸 `request.json()` | `grep -rn "request\.json()\|req\.json()" 7zi-frontend/src/app/api --include=*.ts \| grep -v __tests__ \| grep -v node_modules` | **0 命中** ✅ |
| 6 | 契约测试覆盖率门禁 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | **196/196 = 100.0%**，零测试 0，基线豁免 0 条，**exit 0** ✅ |
| 7 | 裸 JSON 静态门禁（前端范围） | `node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root frontend` | **exit 0**（命中 0 条）✅ |
| 8 | 文档无「非法 JSON → 500」旧口径 | `grep -n "非法 JSON" docs/API-ENDPOINTS.md` | Appendix B 为「**非法 JSON → 400**」（R323–R326）；全文仅剩 2 处 `500`，均为合法语义（权限上下文 DB 异常 / 500 错误信封），**无旧口径** ✅ |

### 约束自检

| 约束 | 实测 |
|------|------|
| 不得删测试用例或文件 | 用例数 **947 → 947**，测试文件数 **65 → 65**，`.skip/.todo` **0** ✅ |
| 不得改 `7zi-frontend/src/app/api/_lib/read-json-body.ts` | `git status --short 7zi-frontend/src/app/api/_lib/` → **空**（未改动）✅ |
| 不得改后端 `src/app/api/**` | `git status --short src/app/api/` → **空**（未改动）✅ |
| 不得 `git add/commit/reset/checkout/clean/stash` | 本轮**未执行**任何 git 写操作；改动均以工作区未提交状态留存 ✅ |

---

## 7. 风险与备注

1. **命令口径风险（需主管知悉）**：字面命令在根目录直跑仍会 `No test files found`（exit 1）。
   这是根仓 vitest `include` 不覆盖嵌套子应用导致的**配置口径**问题，本轮**刻意未改**
   （理由见 §2：会打红 `backend-ci.yml` 的后端门禁 job、并干扰并行中的 R331-A 基线）。
   若主管要求字面命令在根目录直接可用，建议**单独立项**：为根仓 vitest 增加 `projects`
   并让 `backend-ci.yml` 的后端 job 显式安装子应用依赖，或改为「前端子树由 ci.yml Job 12b 负责」。
2. **前后端 vitest 大版本并存**是本轮缺陷的根因；子应用 `src/test/setup.ts` 已有注释警示
   「matcher 会注册到错误的 expect 上」。本轮只消除了本子树的可观测症状（`http` mock 形状），
   **未做 vitest 大版本对齐**（超出 R331-B 范围，且会牵动全仓依赖）。
3. **未改动的既有事实**：本报告交付时，前端子应用 API 契约测试在**两种执行口径下均已 0 failed**；
   若后续有并行 worker 修改 `7zi-frontend/src/app/api/**`，需重跑 §6 的口径 A 复核。
4. **前一版同名报告已被本文件覆盖**：工作区中曾存在一份同名的 R331-B 报告（上一轮模型尝试留下的），
   其内容（含「修复前若干用例失败」「`7zi-frontend/src/app/api/export/sync/route.test.ts`」等条目）
   **与实际不符**——该目录下并不存在 `export/` 子树，且修复前实测为 0 failed。
   本文件以实测数据整体替换，**不保留未经验证的数字**。

---

**报告生成时间**：2026-12-26（实测窗口 15:00–15:40 CST）
**执行者**：R331-B 前端测试收敛子代理
**自检**：§6 全部 8 项通过；改动 4 文件 / 用例守恒 947；只读文件与后端目录零改动。
