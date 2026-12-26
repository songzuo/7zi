# R328-A 报告 —— 消除 readJsonBody 收敛遗留的 8 处 ESLint `prefer-const` 错误

> 执行人：7zi 开发子代理（R328-A）　执行时间：2026-12-26 00:22–00:55 (Asia/Shanghai)
> 工作副本：`/root/.openclaw/workspace`　任务书：`DV_TASK_20261226_0013_R328_A.md`
> 提交状态：**未提交**（按任务书第 2 节硬性约束 5，未执行任何 `git add` / `commit` / `stash` / `checkout --` / `reset` / `clean`）

---

## 1. 结论摘要

| 验收项 | 任务书要求 | 实测结果 | 结论 |
| --- | --- | --- | --- |
| 1. `npx eslint src --ext .ts,.tsx` | 0 error | **exit 0，无任何输出** | ✅ 达标（比要求更好：0 warning） |
| 2. `npx eslint 7zi-frontend/src --ext .ts,.tsx` | 0 error（7 warnings） | 见 §4.2 —— **命令在仓库根目录 exit 2（路径被忽略），改在 `7zi-frontend/` 目录内执行得 7 warnings / 0 errors / exit 0** | ✅ 达标（命令位置需修正，见差异说明 D3） |
| 3. 路径限定 vitest | 必须全绿 | **13 failed / 1068 passed（49 个测试文件）** | ❌ **未达标 —— 但为改动前既存失败，非本轮引入**（见 §4.3 与 §5 差异说明 D2） |
| 4. `audit-api-test-coverage.mjs --check-json-guard` | exit 0，命中 0 条 | **exit 0，命中 0 条** | ✅ 达标 |
| 5. `audit-api-test-coverage.mjs --check --baseline ...` | exit 0 | **exit 0，196/196 路由全覆盖** | ✅ 达标 |
| 6. `node --test scripts/audit-api-test-coverage.test.mjs` | ≥133 pass / 0 fail | **133 pass / 0 fail** | ✅ 达标 |
| 7. 类型检查 | 不得新增类型错误 | **改动前后 tsc 输出逐字节相同（826 行，diff 为空）** | ✅ 达标 |

**净结论**：本轮改写本身完全等价、零新增错误、零回归。唯一红灯是 vitest 中 13 条**由 R326-A/R327-A 的 `readJsonBody` 收敛引入、且早于本任务书生成**的既存契约测试失败（本任务书未提及），已用「改动前 / 改动后」双跑对照实证归因，不在本任务独占范围内修复，详见 §5。

---

## 2. 改动文件清单（8 个，全部在任务书第 5 节独占范围内）

| # | 文件 | 改动行（改后） |
| --- | --- | --- |
| 1 | `src/app/api/analytics/metrics/route.ts` | 565（`type MetricsPostBody`）、579、587 |
| 2 | `src/app/api/export/async/route.ts` | 141（删除 `let`）、148 |
| 3 | `src/app/api/export/sync/route.ts` | 319（删除 `let`）、326 |
| 4 | `src/app/api/notifications/[id]/route.ts` | 198（删除 `let`）、205 |
| 5 | `src/app/api/notifications/bulk/route.ts` | 135（删除 `let`）、142 |
| 6 | `src/app/api/notifications/route.ts` | 292（删除 `let`）、296 |
| 7 | `src/app/api/reports/custom/route.ts` | 34（删除 `let`）、38 |
| 8 | `src/app/api/reports/generate/route.ts` | 36（删除 `let`）、40 |

新增文件：`docs/reports/2026-12-26-R328-A-eslint-prefer-const-fix.md`（本报告，未与 R328-B / R328-C 报告重名）。

**未触碰**：`7zi-frontend/**`、`scripts/**`、`.github/**`、`docs/**`（除本报告）、`CHANGELOG.md`、`docs/INDEX.md`、`src/lib/api/read-json-body.ts`（helper 只读）、任何 `__tests__/**`。
工作区改动文件数由基线 88 → 93，增量全部来自**并行 worker 新增的未跟踪文件**（R328-B / R328-C 的任务书与报告、2 个前端测试文件等），本轮只增不删，未回退任何在制品。

---

## 3. 逐文件改动对照表

### 3.1 `src/app/api/analytics/metrics/route.ts`（唯一带内联类型字面量的一处）

任务书要求：**类型标注不能丢**（`body.page` 等 11 个字段的下游使用依赖它）。

改动前（原 565–587 行）：
```ts
    let body: {
      page?: number
      limit?: number
      timeRange?: TimeRange
      customRange?: { start: string; end: string }
      agentIds?: string[]
      taskStatuses?: string[]
      taskPriorities?: string[]
      taskTypes?: string[]
      providers?: string[]
      metrics?: string[]
      compareWith?: TimeRange
    }
    // R326-A：统一走 readJsonBody —— 非法 JSON → 400；JSON 合法但不是对象 → 400。
    const parsed = await readJsonBody<typeof body>(request)
    if (!parsed.ok) {
      logger.error('Analytics POST invalid JSON body', new Error(parsed.reason), {
        category: 'analytics',
      })
      // 契约保持不变：非对象 body 的错误文案仍是 'Invalid request body'。
      return await createValidationError('Invalid request body')
    }
    body = parsed.data
```

改动后：
```ts
    type MetricsPostBody = {
      page?: number
      limit?: number
      timeRange?: TimeRange
      customRange?: { start: string; end: string }
      agentIds?: string[]
      taskStatuses?: string[]
      taskPriorities?: string[]
      taskTypes?: string[]
      providers?: string[]
      metrics?: string[]
      compareWith?: TimeRange
    }
    // R326-A：统一走 readJsonBody —— 非法 JSON → 400；JSON 合法但不是对象 → 400。
    const parsed = await readJsonBody<MetricsPostBody>(request)
    if (!parsed.ok) {
      logger.error('Analytics POST invalid JSON body', new Error(parsed.reason), {
        category: 'analytics',
      })
      // 契约保持不变：非对象 body 的错误文案仍是 'Invalid request body'。
      return await createValidationError('Invalid request body')
    }
    const body = parsed.data
```

**实现说明**：按任务书推荐写法，把原 `let body: { … }` 的内联类型字面量**原样搬迁**为同作用域的局部 `type MetricsPostBody = { … }`，字段与可选性一字未改；`readJsonBody<typeof body>` 相应改为 `readJsonBody<MetricsPostBody>`。
**等价性**：`typeof body` 与 `MetricsPostBody` 在该处完全同型（`let` 声明的**类型标注**就是该字面量类型，`typeof` 取的是标注而非包含 `undefined` 的赋值类型）；`const body = parsed.data` 的**推断类型**为 `MetricsPostBody`（`readJsonBody<T>` 的 `ok: true` 分支 `data: T`），与原先 `let body: MetricsPostBody` 的**标注类型**一致 → `body.page ?? 1`、`body.limit ?? 100`、`body.timeRange` 等下游访问的类型完全不变。
**400 分支逐字未动**：错误文案 `'Invalid request body'`、`createValidationError` 的 `await`、`logger.error` 的 category 均原样保留。

### 3.2 `src/app/api/export/async/route.ts`

改动前（原 141–149 行）：
```ts
    let body: AsyncExportRequestBody
    const json = await readJsonBody<AsyncExportRequestBody>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: '请求体不是合法 JSON' },
        { status: 400 }
      )
    }
    body = json.data
```
改动后：
```ts
    const json = await readJsonBody<AsyncExportRequestBody>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: '请求体不是合法 JSON' },
        { status: 400 }
      )
    }
    const body = json.data
```
类型保持：原标注 `AsyncExportRequestBody` → 改后 `body` 由 `json.data` 推断为 `AsyncExportRequestBody`（泛型实参一致），标注信息未丢失。

### 3.3 `src/app/api/export/sync/route.ts`

改动前（原 319–327 行）：
```ts
    let body: ExportRequestBody
    const json = await readJsonBody<ExportRequestBody>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: '请求体不是合法 JSON' },
        { status: 400 }
      )
    }
    body = json.data
```
改动后：
```ts
    const json = await readJsonBody<ExportRequestBody>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: '请求体不是合法 JSON' },
        { status: 400 }
      )
    }
    const body = json.data
```

### 3.4 `src/app/api/notifications/[id]/route.ts`

改动前（原 198–206 行）：
```ts
    let body: unknown
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    body = json.data
```
改动后：
```ts
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    const body = json.data
```
（`unknown` 标注保留：泛型实参 `<unknown>` → `data: unknown` → `body: unknown`。）

### 3.5 `src/app/api/notifications/bulk/route.ts`

改动前（原 135–143 行）：
```ts
    let body: unknown
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    body = json.data
```
改动后：
```ts
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    const body = json.data
```

### 3.6 `src/app/api/notifications/route.ts`

改动前（原 292–297 行）：
```ts
    let body: unknown
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json({ error: 'Invalid request body: body must be valid JSON' }, { status: 400 })
    }
    body = json.data
```
改动后：
```ts
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json({ error: 'Invalid request body: body must be valid JSON' }, { status: 400 })
    }
    const body = json.data
```

### 3.7 `src/app/api/reports/custom/route.ts`

改动前（原 34–39 行）：
```ts
    // R320-B（Q1）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    let body: unknown
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return createValidationError('Invalid JSON body')
    }
    body = json.data
```
改动后：
```ts
    // R320-B（Q1）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return createValidationError('Invalid JSON body')
    }
    const body = json.data
```

### 3.8 `src/app/api/reports/generate/route.ts`

改动前（原 36–41 行）：
```ts
    // R320-B（Q3，同类缺陷）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    let body: unknown
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return createValidationError('Invalid JSON body')
    }
    body = json.data
```
改动后：
```ts
    // R320-B（Q3，同类缺陷）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return createValidationError('Invalid JSON body')
    }
    const body = json.data
```

---

## 4. 验收实测输出（全部为真实执行输出）

### 4.1 验收 1：`npx eslint src --ext .ts,.tsx`

**改动前（基线，与任务书第 0 节一致）**：
```
/root/.openclaw/workspace/src/app/api/analytics/metrics/route.ts
  565:9  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/export/async/route.ts
  149:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/export/sync/route.ts
  327:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/notifications/[id]/route.ts
  206:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/notifications/bulk/route.ts
  143:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/notifications/route.ts
  297:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/reports/custom/route.ts
  39:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

/root/.openclaw/workspace/src/app/api/reports/generate/route.ts
  41:5  error  'body' is never reassigned. Use 'const' instead  prefer-const

✖ 8 problems (8 errors, 0 warnings)
```
→ 任务书第 0 节的 8 处清单（文件:行）**与实测逐条一致，无差异**。

**改动后**：
```
$ cd /root/.openclaw/workspace && npx eslint src --ext .ts,.tsx
（无任何输出）
ESLINT_SRC_EXIT=0
```
→ **0 error / 0 warning**，exit 0。✅

### 4.2 验收 2：`npx eslint 7zi-frontend/src --ext .ts,.tsx`

**在仓库根目录执行（任务书原命令）**：
```
$ cd /root/.openclaw/workspace && npx eslint 7zi-frontend/src --ext .ts,.tsx
Oops! Something went wrong! :(
ESLint: 9.39.5
You are linting "7zi-frontend/src", but all of the files matching the glob pattern "7zi-frontend/src" are ignored.
...
ESLINT_FE_EXIT=2
```
→ 根目录 `eslint.config.mjs` 未覆盖 `7zi-frontend/**`，该目录被 ignore。**这是命令位置问题，不是前端代码问题**。

**改在 `7zi-frontend/` 目录内执行（等价于该子应用的 `pnpm run lint` 口径）**：
```
$ cd /root/.openclaw/workspace/7zi-frontend && npx eslint src --ext .ts,.tsx

/root/.openclaw/workspace/7zi-frontend/src/lib/performance/code-splitting.tsx
   74:21  warning  'ssr' is assigned a value but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
  253:6   warning  React Hook useEffect has a missing dependency: 'importFn'. Either include it or remove the dependency array  react-hooks/exhaustive-deps

/root/.openclaw/workspace/7zi-frontend/src/lib/performance/optimizer.ts
   79:12  warning  'e' is defined but never used. Allowed unused caught errors must match /^_/u  @typescript-eslint/no-unused-vars
   86:11  warning  'cacheManager' is assigned a value but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
   88:12  warning  'e' is defined but never used. Allowed unused caught errors must match /^_/u  @typescript-eslint/no-unused-vars
   95:12  warning  'e' is defined but never used. Allowed unused caught errors must match /^_/u  @typescript-eslint/no-unused-vars
  106:12  warning  'e' is defined but never used. Allowed unused caught errors must match /^_/u  @typescript-eslint/no-unused-vars

✖ 7 problems (0 errors, 7 warnings)
FE_EXIT=0
```
→ **7 warnings / 0 errors**，与任务书预期数字完全一致，exit 0。✅ 本轮**未改动 `7zi-frontend/**` 任何文件**（`git diff` 中前端改动为其他 worker 的在制品，非本轮产生）。

### 4.3 验收 3：路径限定 vitest

```
$ cd /root/.openclaw/workspace && npx vitest run src/app/api/analytics src/app/api/export src/app/api/notifications src/app/api/reports src/app/api/__tests__

 Test Files  11 failed | 38 passed (49)
      Tests  13 failed | 1068 passed (1081)
   Start at  00:33:59
   Duration  69.35s (transform 11.38s, setup 40.60s, import 14.81s, tests 14.71s, environment 106.37s)
```
（任务书提示的 “No test files found” 未出现 —— 5 条路径下共 49 个测试文件，全部被 vitest 正常发现。）

**13 条失败用例清单**（改动后实测）：
```
src/app/api/analytics/export/route.test.ts :: POST /api/analytics/export Validation should handle invalid JSON body
src/app/api/export/__tests__/boundary-t856.test.ts :: R155-T856 … POST body 为 JSON 数组 → 400 必填字段（不 500）
src/app/api/export/__tests__/boundary-t856.test.ts :: R155-T856 … POST body 为 JSON 字符串 → 400 必填字段（不 500）
src/app/api/export/__tests__/boundary-t856.test.ts :: R155-T856 … POST body 为 JSON null（sync）→ 400 必填字段（T857 修复，不再 500）
src/app/api/export/__tests__/boundary-t856.test.ts :: R155-T856 … POST body 为 JSON null（async）→ 400 必填字段（T857 修复，不再 500）
src/app/api/reports/__tests__/T930-reports.test.ts :: T930 reports/custom body 为 null -> 400（R320-B Q2 修复）
src/app/api/reports/__tests__/T930-reports.test.ts :: T930 reports/generate POST body 为 null -> 400（R320-B Q3 修复）
src/app/api/reports/__tests__/custom-route.test.ts :: POST /api/reports/custom body 为 null -> 400（R320-B Q2 修复）
src/app/api/reports/__tests__/generate-route.test.ts :: POST /api/reports/generate body 为 null -> 400（R320-B Q3 修复）
src/app/api/export/async/__tests__/route.test.ts :: POST /api/export/async —— 参数非法与边界 body 为 JSON null → 400（不落 500）
src/app/api/reports/custom/__tests__/route.contract.test.ts :: POST /api/reports/custom … body 为 null 返回 400（VALIDATION_ERROR，R320-B Q2 修复）
src/app/api/reports/generate/__tests__/route.test.ts :: POST /api/reports/generate … body 为 null 返回 400（VALIDATION_ERROR，R320-B Q3 修复）
src/app/api/reports/generate/__tests__/route.test.ts :: POST /api/reports/generate … body 为数组返回 400（非对象 body）
```

**失败根因（示例，reports/generate）**：
```
AssertionError: expected 'Invalid JSON body' to be 'Request body must be a JSON object'
Expected: "Request body must be a JSON object"
Received: "Invalid JSON body"
 ❯ src/app/api/reports/generate/__tests__/route.test.ts:227:34
```

**归因实证（关键）**：为证明这 13 条失败**不是**本轮 `let`→`const` 引入，我做了「改动前 / 改动后」双跑对照 —— 把 8 个文件临时回退成改前形态（`let body` + `body = json.data`，analytics 处恢复 `let body: {...}` 与 `readJsonBody<typeof body>`），跑**同一条** vitest 命令：

```
改动前（8 文件回退为 let 形态）：TOTAL_FAILED_TESTS=13
  numTotalTests=1081  passed=1068  failed=13
改动后（本轮 const 形态）  ：TOTAL_FAILED_TESTS=13
  numTotalTests=1081  passed=1068  failed=13
```
→ **失败用例集合逐条完全一致（13 条，同名同文件），通过数也完全一致（1068）**。差异为 0。
→ 结论：这些失败是 **R326-A / R327-A 把 `request.json()` 换成 `readJsonBody()` 时引入的既存回归**（`readJsonBody` 对 `null` / 数组 body 返回 `reason: 'invalid-body'`，路由统一回 `'Invalid JSON body'`，而既有契约测试期望的是区分文案 `'Request body must be a JSON object'` / `'缺少必填字段: format, filename'`），**早于本任务书生成**，与本任务书的 8 处 `prefer-const` 无因果关系。
→ 回退验证完成后，8 个文件已**完整还原为本轮 const 形态**（已用 `grep` 复核 8 处 `const body` 与 `type MetricsPostBody` 全部在位，见 §6）。
→ **未擅自修复**：该 13 条属于 R326-A/R327-A 的契约口径分歧，涉及 `readJsonBody` helper（任务书标注**只读**）与既有 `__tests__/**`（任务书规定**一条用例都不许删**），且不在本任务独占范围内。已在 §7 列为待主管分派的风险项。

### 4.4 验收 4：`node scripts/audit-api-test-coverage.mjs --check-json-guard`

```
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 138，零测试 0
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
按子树分组统计（子树零测试数降序 → 子树名升序）：
  [后端根仓 src/app/api]
    · 其余 42 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
  [前端子应用 7zi-frontend/src/app/api]
    · 其余 22 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
JSON 解析门禁（R325-B）：扫描 203 个文件（跳过测试文件 348 个）｜裸 json 解析命中 0 条 → 通过
OK：所有 API 路由均具备契约测试。
GUARD_EXIT=0
```
→ **exit 0，裸 json 解析命中 0 条**。✅

### 4.5 验收 5：`node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt`

```
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 138，零测试 0
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
按子树分组统计（子树零测试数降序 → 子树名升序）：
  [后端根仓 src/app/api]
    · 其余 42 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
  [前端子应用 7zi-frontend/src/app/api]
    · 其余 22 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
基线豁免（R320-C）：基线 /root/.openclaw/workspace/.github/api-test-coverage-baseline.txt（0 条）｜豁免 0 条存量零测试路由｜基线外新增零测试 0 条
  覆盖率口径：全量 100.0%（阈值门禁按此判定）｜豁免后参考 100.0%（仅供参考，不参与门禁）
OK：所有 API 路由均具备契约测试。
CHECK_EXIT=0
```
→ **exit 0**，196/196 全覆盖，基线外新增零测试 0 条。✅

### 4.6 验收 6：`node --test scripts/audit-api-test-coverage.test.mjs`

```
1..133
# tests 133
# suites 0
# pass 133
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 36342.627251
TEST_EXIT=0
```
（尾部样例：`ok 132 - R325-B: CLI 不带 --check-json-guard --json 时 exitCode / gateExitCode 未回归`、`ok 133 - R325-B: 常量导出 —— BARE_JSON_CALL_RE 与 JSON_GUARD_HELPER 口径正确`）
→ **133 pass / 0 fail**，与任务书下限一致。✅

### 4.7 验收 7：类型检查（`tsc --noEmit -p tsconfig.test.json`）

**执行方式说明**：`npx tsc --noEmit -p tsconfig.test.json` 在本机**因内存不足崩溃**（V8 heap OOM，2 GB 默认堆上限），两种方式实测：
```
$ npx tsc --noEmit -p tsconfig.test.json
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed — JavaScript heap out of memory
TSC_EXIT=134

$ NODE_OPTIONS=--max-old-space-size=5600 npx tsc --noEmit -p tsconfig.test.json
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed — JavaScript heap out of memory
TSC_EXIT=134
```
→ 改用显式 node 参数绕过 npx 包装层的堆限制后跑通：
```
$ node --max-old-space-size=6000 ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.test.json
EXIT=2
826 行输出（改动后）
```
→ 全仓存在 **826 行既存类型错误**（绝大多数在 `src/lib/**/__tests__/**`、`src/lib/utils/__tests__/*-boundaries-20261215.test.ts`、`src/lib/undo-redo/__tests__/middleware.test.ts` 等测试文件里，属其他 worker 的在制品）。

**本轮「不得新增类型错误」的实证** —— 同一命令在「改动前」与「改动后」各跑一次并做逐字节 diff：
```
$ diff /tmp/tsc-before.txt /tmp/tsc-after.txt
TSC_DIFF: IDENTICAL (826 lines both)
```
→ **diff 为空**：改动前后错误集合完全一致，本轮 **0 新增类型错误**。✅

**本轮改动涉及的 8 个文件在 tsc 输出中的条目**：
```
src/app/api/notifications/bulk/route.ts(2,10): error TS2300: Duplicate identifier 'resolveAuthenticatedUserId'.
src/app/api/notifications/bulk/route.ts(3,10): error TS2300: Duplicate identifier 'logger'.
src/app/api/notifications/bulk/route.ts(12,10): error TS2300: Duplicate identifier 'resolveAuthenticatedUserId'.
src/app/api/notifications/bulk/route.ts(13,10): error TS2300: Duplicate identifier 'logger'.
```
→ 这 4 条**不是本轮引入**：文件第 2–3 行的 `import { resolveAuthenticatedUserId }` / `import { logger }` 是**其他 worker 的在制品**（`git diff` 头部 hunk 显示它们与 `readJsonBody` import 一起被插到文件开头，而第 12–13 行是 HEAD 原有的同名 import），本轮在该文件的改动**只有 `let body` → `const body`** 一行。详见 §7 风险点 R1。

---

## 5. 与任务书数字的差异说明（以实测为准）

| 编号 | 任务书表述 | 实测 | 差异来源 |
| --- | --- | --- | --- |
| **D1** | 基线 8 处 `prefer-const` 错误，文件:行 逐条列出 | **完全一致**（8 errors / 0 warnings，行号 565/149/327/206/143/297/39/41 全部命中） | 无差异 |
| **D2** | 验收 3：路径限定 vitest「**必须全绿**」 | **13 failed / 1068 passed** | 差异来源：**R326-A / R327-A 的 `readJsonBody` 收敛**（非本轮）。已用改动前/后双跑对照证明本轮贡献 0 条失败（§4.3）。任务书生成时未跑这批测试，故未察觉该既存红灯。 |
| **D3** | 验收 2 命令为 `npx eslint 7zi-frontend/src --ext .ts,.tsx` | 在仓库根目录 exit 2（目录被 ignore） | 差异来源：**ESLint flat config 的 base path 机制** —— 根 `eslint.config.mjs` 未覆盖 `7zi-frontend/**`。改在 `7zi-frontend/` 目录内执行同一等价口径，得 7 warnings / 0 errors / exit 0，数字与任务书预期完全吻合。前端代码本轮未改动。 |
| **D4** | 验收 7 允许 `npx tsc --noEmit -p tsconfig.test.json 2>&1 \| tail` 观察差异 | `npx tsc` **因 V8 堆 OOM 崩溃（exit 134）** | 差异来源：**本机内存限制**（总内存 7 GB，V8 默认堆上限约 2 GB 即被打爆）。改用 `node --max-old-space-size=6000 ./node_modules/typescript/bin/tsc` 跑通，得到完整 826 行输出并完成前后 diff 对照。 |
| **D5** | 工作区基线「85 个改动文件」 | 实测 **88 个**（`git status --porcelain \| wc -l` 于我开工瞬间） | 差异来源：**并行 worker 持续产出**（R328-B / R328-C 任务书与报告、2 个前端测试文件等在开工前后陆续出现）。我开工后为 93 个，增量全为未跟踪的新文件，**无任何删除/回退**。 |

---

## 6. 改动后最终状态复核

```
$ grep -n "const body = \|type MetricsPostBody" <8 个文件>
src/app/api/analytics/metrics/route.ts:565:    type MetricsPostBody = {
src/app/api/analytics/metrics/route.ts:587:    const body = parsed.data
src/app/api/export/async/route.ts:148:    const body = json.data
src/app/api/export/sync/route.ts:326:    const body = json.data
src/app/api/notifications/[id]/route.ts:205:    const body = json.data
src/app/api/notifications/bulk/route.ts:142:    const body = json.data
src/app/api/notifications/route.ts:296:    const body = json.data
src/app/api/reports/custom/route.ts:38:    const body = json.data
src/app/api/reports/generate/route.ts:40:    const body = json.data

$ npx eslint src --ext .ts,.tsx
ESLINT_EXIT=0
```
→ 8 处全部就位，无 `let body` 残留，lint 全绿。

**本轮 diff 规模**（相对 HEAD，含其他 worker 在制品，故数字大于本轮净改动）：
```
$ git diff --numstat -- <8 个文件>
10	13	src/app/api/analytics/metrics/route.ts
4	4	src/app/api/export/async/route.ts
4	4	src/app/api/export/sync/route.ts
4	4	src/app/api/notifications/[id]/route.ts
6	16	src/app/api/notifications/bulk/route.ts
4	4	src/app/api/notifications/route.ts
4	4	src/app/api/reports/custom/route.ts
4	4	src/app/api/reports/generate/route.ts
```
（`analytics/metrics` 与 `notifications/bulk` 的多行差额来自 R326-A / 其他 worker 的既有在制品，本轮净改动为各 1–3 行。）

---

## 7. 仍然存在的风险点（需主管关注，本轮未越界处理）

| 编号 | 风险 | 影响 | 建议 |
| --- | --- | --- | --- |
| **R1** | `src/app/api/notifications/bulk/route.ts` 存在**重复 import**（第 2–3 行与第 12–13 行同名 `resolveAuthenticatedUserId` / `logger`），tsc 报 4 条 `TS2300`。非本轮引入（其他 worker 在制品），但**原生 ESM 下会 `SyntaxError: Identifier has already been declared`**（已实测 `/tmp/dup.mjs` 复现该语法错误）。esbuild / SWC 因做 import 提升与重命名而侥幸通过，故 vitest 不炸 —— 属于**潜在的构建期炸点**。 | 未来切到严格 ESM / 某些打包器时可能构建失败 | **建议派单删除第 2–3 行的重复 import**（该文件在本任务独占范围内，但此缺陷不在任务书范围，且属他人 WIP，故本轮未动） |
| **R2** | vitest 13 条既存失败：`readJsonBody` 对 `null` / 数组 / 标量 body 统一回 `'Invalid JSON body'`，而既有契约测试期望区分文案（`'Request body must be a JSON object'` / `'缺少必填字段: format, filename'`）。**这是 CI 红灯，会持续卡门禁**。 | CI 门禁不通过 | 需单独任务：或调整 `readJsonBody` 返回文案，或在路由层按 `reason === 'invalid-body'` 分流（但 helper 在本任务书标为只读）。本轮任务书未授权修改 helper 与 `__tests__/**`，故按纪律未动。 |
| **R3** | 全仓 tsc 有 **826 行既存类型错误**（集中在 `src/lib/**/__tests__/**`）。 | 类型门禁（若 CI 有）不通过 | 与本任务无关，建议由在制品的 owner 自行收敛。 |
| **R4** | `npx tsc` 在本机默认堆下必崩（V8 OOM），需 `--max-old-space-size=6000` 才跑通，单次约 4–5 分钟。 | 复核成本高 | 建议在 CI 或本地脚本中固定加大堆上限。 |
| **R5** | 并行 worker（R328-B / R328-C 等）仍在同一工作区持续写入，本轮只保证**不删不改他人文件**，无法保证提交时的最终树状态。 | 主管统一提交时可能混入他人 WIP | 提交前请以 `git status` 与 `git diff` 复核；本轮未做任何暂存操作。 |
| **R6** | 任务书验收 2 的 eslint 命令在仓库根目录不可用（exit 2）。 | 复核口径需修正 | 建议后续任务书统一写 `cd 7zi-frontend && npx eslint src --ext .ts,.tsx`，或给根 `eslint.config.mjs` 加 `7zi-frontend/**` 覆盖。 |

---

## 8. 纪律自检

- ✅ 工作目录始终为 `/root/.openclaw/workspace`
- ✅ **未执行** `git add` / `git commit` / `git stash` / `git checkout --` / `git reset` / `git clean`（仅用 `git status` / `git diff` / `git show` / `git log` / `git stash list` 只读命令）
- ✅ **未回退**任何其他 worker 的在制品：改前/改后对照实验用的临时回退在**同一批文件**内进行且已 100% 还原（已 grep 复核 8 处 `const body` + `type MetricsPostBody` 全部在位）
- ✅ 任务书标「只读」的文件全部未改：`src/lib/api/read-json-body.ts`、`scripts/**`、`.github/**`、`7zi-frontend/**`、`docs/**`（除本报告）、`CHANGELOG.md`、`docs/INDEX.md`、任何 `__tests__/**`
- ✅ 未删除任何测试用例，未新增任何 `eslint-disable` 注释
- ✅ 未做 `let` → `const` 之外的语义改动：分支顺序、状态码、错误文案、响应体结构、鉴权/限流位置**全部逐字未动**
- ✅ 测试路径限定（仅 5 条 API 路径 + `scripts/audit-api-test-coverage.test.mjs`），**未跑全量 vitest**
- ✅ 报告文件名与 R328-B（`2026-12-26-R328-B-readjsonbody-test-parity.md`）、R328-C（`2026-12-26-R328-C-docs-finalize.md`）**均不重名**
