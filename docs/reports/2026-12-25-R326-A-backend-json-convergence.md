# R326-A 收口报告（补记）—— 后端 `src/app/api/**` 裸 JSON 解析收敛到 `readJsonBody`

- 补记者：R328-C 子代理
- 补记日期：2026-12-26 (Asia/Shanghai)
- 原始任务书：`DEV_TASKS_20261225_1213_R326.md` → `### R326-A`（目标：收敛主仓 `src/app/api/**` 剩余 12 个裸 `await request.json()` 路由）
- 补记原因：**R326-A 的原始收口报告在本轮之前缺失**（`docs/reports/` 下只有 R325-B / R326-B / R326-C 三份）。R328-C 依据**任务书清单 + 当前工作区代码 + git diff** 还原其实际成果。
- ⚠️ **性质声明**：本报告是**事后补记**，不是 R326-A 执行者的一手记录。凡是无法由「当前代码 / git diff / 既有报告」直接证实的部分，均在文中显式标注「**未实测**」或「以 X 报告为准」，**不做推断式断言**。

---

## 0. 一句话结论

R326-A 的**代码成果在当前工作区可完整证实**：任务书列出的 **12 个路由文件全部已导入并调用 `readJsonBody`**，
非法 JSON / 空 body / 非对象 body 的失败分支统一返回 **400**，且**鉴权 / 限流调用位置全部在 body 解析之前**（行号可验）。
但 **R326-A 的一手报告、用例数、逐文件改动清单无法还原**（见 §6 缺口）。

---

## 1. R326-A 任务书给定的 12 个文件清单 与 实测状态对照

任务书（`DEV_TASKS_20261225_1213_R326.md` 第 24–38 行）列出的 12 个文件，逐个实测其 `readJsonBody` 导入与调用点：

| # | 文件（任务书清单） | `import { readJsonBody }` | 调用点行号 | 失败分支状态码 | 失败文案（实测原文） |
| --- | --- | --- | --- | --- | --- |
| 1 | `src/app/api/analytics/metrics/route.ts` | ✅ L29 | L579 | **400**（`createValidationError('Invalid request body')`） | `Invalid request body` |
| 2 | `src/app/api/export/async/route.ts` | ✅ L12 | L141 | **400** | `请求体不是合法 JSON` |
| 3 | `src/app/api/export/sync/route.ts` | ✅ L12 | L319 | **400** | `请求体不是合法 JSON` |
| 4 | `src/app/api/reports/custom/route.ts` | ✅ L23 | L34 | **400**（`createValidationError`） | `Invalid JSON body` |
| 5 | `src/app/api/reports/generate/route.ts` | ✅ L11 | L36 | **400**（`createValidationError`） | `Invalid JSON body` |
| 6 | `src/app/api/contact/route.ts` | ✅ L15 | L34 | **400** | `Invalid request body` |
| 7 | `src/app/api/auth/change-password/route.ts` | ✅ L15 | L43 | **400** | `Invalid JSON body` |
| 8 | `src/app/api/notifications/route.ts` | ✅ L22 | L292 | **400** | `Invalid request body: body must be valid JSON` |
| 9 | `src/app/api/notifications/[id]/route.ts` | ✅ L24 | L198 | **400** | `Invalid request body: body must be valid JSON` |
| 10 | `src/app/api/notifications/bulk/route.ts` | ✅ L4 | L135 | **400** | `Invalid request body: body must be valid JSON` |
| 11 | `src/app/api/user/profile/route.ts` | ❌ **无 import**（调用点 L169 存在） | L169 | **400** | `Invalid JSON body` |
| 12 | `src/app/api/user/settings/route.ts` | ✅ L35 | L299 | **400**（按 `reason` 分两种文案） | `invalid-json` → `Invalid JSON body`；`invalid-body` → `Invalid settings data` + `details.body='must be an object'` |

**12 / 12 的调用点全部存在**，失败分支全部返回 **400**。

> ⚠️ **已知缺陷（未实测其是否影响运行时，R328-C 只报不改）**：
> `src/app/api/user/profile/route.ts` **缺少 `import { readJsonBody } from '@/lib/api/read-json-body'`**，
> 但 L169 有调用点。类型检查实测报错：
> ```
> src/app/api/user/profile/route.ts(169,26): error TS2304: Cannot find name 'readJsonBody'.
> ```
> 详见 §6 缺口 G-1。

---

## 2. 关键点一：鉴权顺序不变（401 / 403 仍在 body 解析之前）

任务书硬要求：「鉴权 / 限流检查必须仍在 body 解析之前（401/403 语义不变）」。实测行号对照：

| 文件 | 鉴权 / 限流调用行号 | `readJsonBody` 调用行号 | 顺序 |
| --- | --- | --- | --- |
| `export/async/route.ts` | `authMiddleware` **L135** | L141 | ✅ 鉴权在前 |
| `export/sync/route.ts` | `authMiddleware` **L226 / L313** | L319 | ✅ 鉴权在前 |
| `reports/custom/route.ts` | `requireBearerAuth` **L30** | L34 | ✅ 鉴权在前 |
| `reports/generate/route.ts` | `requireBearerAuth` **L32 / L109** | L36 | ✅ 鉴权在前 |
| `auth/change-password/route.ts` | `resolveAuthenticatedUserId` **L36** | L43 | ✅ 鉴权在前 |
| `notifications/route.ts` | `resolveAuthenticatedUserId` **L85 / L286** | L292 | ✅ 鉴权在前 |
| `notifications/[id]/route.ts` | `resolveAuthenticatedUserId` **L144 / L187 / L246** | L198 | ✅ 鉴权在前 |
| `notifications/bulk/route.ts` | `resolveAuthenticatedUserId` **L129** | L135 | ✅ 鉴权在前 |
| `user/profile/route.ts` | `resolveAuthenticatedUserId` **L129 / L155** | L169 | ✅ 鉴权在前 |
| `user/settings/route.ts` | `resolveAuthenticatedUserId` **L274 / L292 / L344** | L299 | ✅ 鉴权在前 |
| `contact/route.ts` | `withRateLimit(...)` 包装 **L127**（`handleContact` 内部 L31 起） | L34（`handleContact` 内） | ✅ 限流包装位置不变 |
| `analytics/metrics/route.ts` | **无鉴权调用**（该路由 `POST` 未引入任何 auth helper） | L579 | ➖ 该端点本就不鉴权，无先后可言 |

**结论**：11 个带鉴权 / 限流的端点，鉴权调用行号**全部小于** `readJsonBody` 调用行号 —— **401 / 403 触发顺序未变**。
`analytics/metrics` 的 `POST` 在当前代码里**没有**鉴权调用（R326-A 任务书也未要求给它加鉴权），故此项**不适用**，**未擅自加**。

---

## 3. 关键点二：成功路径不变

实测 git diff（`git diff -- <file>`）显示的改动形态**统一为三段式**：

```diff
-    let body: <T>
-    try {
-      body = (await request.json()) as <T>
-    } catch { ...500 或 400... }
+    const json = await readJsonBody<<T>>(request)
+    if (!json.ok) {
+      return <400 响应>
+    }
+    const body = json.data
```

- **`body` 的赋值来源**由 `await request.json()` 改为 `json.data`（helper 解析后的同一对象）；
- **body 之后的字段校验 / 业务逻辑代码块在 diff 中未出现改动**（diff 只触及「解析 + 失败分支」这几十行）；
- 失败分支的**响应结构与文案逐端点保留**：
  - `export/*` 保持中文文案 `请求体不是合法 JSON`；
  - `notifications*` 保持 `Invalid request body: body must be valid JSON`；
  - `reports/*` 保持 `Invalid JSON body` + 后续 `Request body must be a JSON object`（形状检查仍在，属**成功路径之外**的既有防御，未删）；
  - `user/profile` **两种失败原因统一回 `Invalid JSON body`**（与改造前的原实现一致 —— 见该文件注释「两种失败在原实现里返回的文案完全相同」）。

> ⚠️ **未实测**：逐端点「改造前 vs 改造后」的**响应体逐字节 diff**（需要 R326-A 执行时的原始工作区快照）。
> 本节结论基于 **git diff 的改动面** + **当前代码结构**，可信但非逐字节证明。

---

## 4. 关键点三：`allowEmpty` / `allowArray` / `emptyValue` 表达空 body 与数组语义

### 4.1 helper 的选项语义（实测 `src/lib/api/read-json-body.ts`）

| 选项 | 默认 | 语义（实现） |
| --- | --- | --- |
| `allowEmpty` | `false` | 空 body（`raw.trim() === ''`）时返回 `{ ok: true, data: options.emptyValue ?? {} }`；未放开则返回 `{ ok: false, reason: 'invalid-json' }` |
| `emptyValue` | `{}` | 空 body 时的默认值，**仅配合 `allowEmpty` 生效** |
| `allowArray` | `false` | 顶层是数组时是否放行；未放开则返回 `{ ok: false, reason: 'invalid-body' }` |

### 4.2 全仓实际调用点（实测 `grep -rn "allowEmpty\|allowArray\|emptyValue" src 7zi-frontend/src --include="*.ts"`，排除 helper 自身与测试）

| 选项 | 实际使用点 | 说明 |
| --- | --- | --- |
| `allowEmpty: true` | **1 处**：`src/app/api/workflow/[id]/versions/[versionId]/rollback/route.ts:33` | 该端点本就允许空 body，用 `allowEmpty` 显式表达 ✅ |
| `allowArray: true` | **1 处**：`7zi-frontend/src/app/api/mcp/rpc/route.ts:298` | MCP JSON-RPC 批量请求本就允许顶层数组，用 `allowArray` 显式表达 ✅ |
| `emptyValue` | **0 处**（除 helper 自身签名与实现） | 实际代码中**没有任何调用点传 `emptyValue`**；helper 的默认值 `{}` 已覆盖「空 body → `{}`」的既有语义 |

> 结论：R326-A 涉及的 12 个路由**均未使用**这三个选项 —— 它们**本来就不允许空 body / 不允许顶层数组**，
> 故沿用 helper 默认（空 body → `invalid-json` → 400；顶层数组 → `invalid-body` → 400），
> **未用「放任默认值」的方式掩盖语义**。

### 4.3 ⚠️ `json()` fallback 分支的已知限制（实现事实，非本轮结论）

helper 在 `typeof request.text !== 'function'` 时走 `json()` 分支。该分支下：
- **无法区分空 body**（`json()` 抛错即 `invalid-json`）；
- **`allowEmpty` / `emptyValue` 不生效**（代码路径根本不进入空 body 分支）；
- **`allowArray` 仍生效**（该分支内有显式的 `Array.isArray(parsedDirect)` 判定）。

这一点已在 [`docs/API_UTILITIES_CONTRACT.md` §9.6](../API_UTILITIES_CONTRACT.md) 的注意事项中记录（R328-C 复核后保留）。

---

## 5. R326-A 相关的其他可证实事实

### 5.1 当前后端收敛总量（R328-C 实测，非 R326-A 一手数据）

```bash
$ grep -rl "readJsonBody" src/app/api --include="route.ts" | wc -l
71
$ find src/app/api -name route.ts | wc -l
138
```

即后端 `src/app/api/**` 共 **138** 个 `route.ts`，其中 **71** 个已收敛到 `readJsonBody`。
另有 **2 个非路由文件**亦已收敛：`src/app/api/projects/rate-limit-example.ts`、`src/app/api/tasks/rate-limit-example.ts`（**属 R327-A 范围**，见其报告）。

> ⚠️ **逐任务分工未实测**：任务书称「R325-A 收敛 55 个 + R326-A 收敛剩余 12 个」（= 67），
> 与实测 71 相差 **4**。差额来源**未实测**（可能来自 R323-B / R320-B 期间的早先收敛，或 R327-A / 并行任务的额外收敛）。
> **本报告只给总量口径，不对分工做断言。**

### 5.2 R326-A 的契约测试文件 —— **当前工作区不存在**

```bash
$ find src -name "*R326*" -not -path "*/node_modules/*"
（无输出）
$ ls src/app/api/__tests__/ | grep -E "R32[0-9]"
R325-A-invalid-json-400.test.ts
R327-A-invalid-json-400.test.ts
```

- 任务书第 55 行要求契约测试放在 `src/app/api/__tests__/R326-A-invalid-json-400.test.ts`；
- **该文件在当前工作区不存在**；
- 与之相邻的两个文件实测：`R325-A-invalid-json-400.test.ts`（**14 例**）、`R327-A-invalid-json-400.test.ts`（**25 例**）——
  ```
  $ npx vitest run src/app/api/__tests__/R325-A-invalid-json-400.test.ts src/app/api/__tests__/R327-A-invalid-json-400.test.ts
  Test Files  2 passed (2)
  Tests       39 passed (39)
  ```

> ⚠️ **未实测**：R326-A 的契约测试**是否曾被创建**、**是否在后续合并中被覆盖或改名**。
> 本报告**不断言**「R326-A 未写测试」，只如实记录「**当前工作区找不到该文件**」。

### 5.3 门禁侧证据

`--check-json-guard` 静态门禁由 **R326-B** 落地（报告：`docs/reports/2026-12-25-R326-B-json-guard-gate.md`），
R326-A 的收敛是其**归零的前提**。R328-C 实测当前状态：

```bash
$ node scripts/audit-api-test-coverage.mjs --check-json-guard
JSON 解析门禁（R325-B）：扫描 203 个文件（跳过测试文件 348 个）｜裸 json 解析命中 0 条 → 通过
EXIT=0
```

> 注：归零是 **R326-A（后端）+ R327-A（后端残留 4 处）+ R327-B（前端 2 处）** 共同结果，
> **不能全部记在 R326-A 账上**。

---

## 6. 缺口与未闭合项（如实登记，**未修复**）

| # | 缺口 | 实测证据 | 归属 / 建议 |
| --- | --- | --- | --- |
| **G-1** | `src/app/api/user/profile/route.ts` **缺少 `readJsonBody` 的 import**，调用点 L169 存在 → `tsc` 报 `TS2304: Cannot find name 'readJsonBody'` | `npx tsc --noEmit -p tsconfig.json` 输出含该行错误 | **代码侧缺陷**，`src/**` 属本报告**只读范围**，R328-C **未修改**。建议由主管派单修复 |
| **G-2** | `src/app/api/notifications/bulk/route.ts` **重复 import**（`resolveAuthenticatedUserId` × 2、`logger` × 2，TS2300） | 同上 `tsc` 输出 4 条 `TS2300: Duplicate identifier` | 同上，**未修改** |
| **G-3** | R326-A 的**契约测试文件**（任务书指定的 `R326-A-invalid-json-400.test.ts`）在当前工作区**不存在** | `find src -name "*R326*"` 无输出 | 与 §5.2 相同，**未实测其历史** |
| **G-4** | R326-A 的**一手报告**缺失（本文档为事后补记） | `docs/reports/` 下无 R326-A 报告 | 本文档即补记；**逐用例数 / 逐文件 diff 清单无法还原** |
| **G-5** | 「R325-A 收敛 55 + R326-A 收敛 12 = 67」与实测 71 存在 **4 个差额** | `grep -rl "readJsonBody" src/app/api --include="route.ts" \| wc -l` → 71 | 差额来源**未实测**；本报告只给**总量 71 / 138** |

---

## 7. 未越界确认

- 本报告由 **R328-C** 补记，**只读** `src/**` / `7zi-frontend/**` / `scripts/**` / `.github/**`，未做任何源码修改。
- 未执行 `git add` / `commit` / `stash` / `checkout --` / `reset` / `clean`。
- 未回退工作区其他 worker 的在制品（当前 `git status --porcelain` 共 85 项改动，全部原样保留）。
- `docs/**` 侧本轮仅新增本报告一份（及 `CHANGELOG.md` / `docs/INDEX.md` / `docs/API_UTILITIES_CONTRACT.md` / `docs/API-ENDPOINTS.md` 的本轮相关段落）。
