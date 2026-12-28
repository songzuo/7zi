# R331-A 后端 API 测试套件收敛报告（实测前后对比）

> **角色**：R331-A 后端测试收敛
> **工作副本**：`/root/.openclaw/workspace`
> **实测日期**：2026-12-26（15:15–15:25 CST，后端套件实测窗口）
> **目标**：把后端 `src/app/api/**` 的失败用例收敛至 0
> **只读约束**：`src/lib/api/read-json-body.ts`（**未改动**）

---

## 0. 一句话结论

后端 `npx vitest run src/app/api --reporter=dot` → **280 个测试文件全部通过 / 4696 条用例全部通过 / 0 failed**（耗时 **569.54s**）；
任务书预期的「24 个失败用例」**已全部收敛**，且**收敛动作发生在更早的提交 `cdeae57187` 中**，本轮工作树的 `src/app/api/**` 无未提交改动（`git status --short src/app/api/` → **空**）。

---

## 1. 实测数字（全部来自本轮实测，无沿用、无推断）

| 项目 | 实测命令 | 实测值 |
|------|----------|--------|
| 后端 API 测试套件 | `npx vitest run src/app/api --reporter=dot` | `Test Files 280 passed (280)` / `Tests 4696 passed (4696)` / **0 failed**；耗时 **569.54s**（transform 53.51s, setup 305.89s, import 162.18s, tests 68.37s, environment 950.67s） |
| 后端 ESLint | `npx eslint src/app/api --ext .ts,.tsx --max-warnings=0` | **exit 0 / 0 error** |
| 后端类型检查 | `npx tsc -p tsconfig.json --noEmit` | **exit 0 / 0 error** |
| 裸 JSON 门禁（后端） | `grep -rn "request.json()\|req.json()" src/app/api --include=*.ts \| grep -v __tests__ \| grep -v node_modules` | **0 处真实命中**（唯一 1 处是 `src/app/api/workflow/history/export/route.test.ts:257` 的**注释文字**，非真实调用） |
| 契约测试覆盖 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | **196 / 196 = 100.0%**（后端 138 + 前端 58，零测试 0，基线豁免 0 条） |

> 复验日志：`/tmp/r331a-run5.log`（`EXIT_CODE=0`）。

---

## 2. 「24 个失败用例」的来源与真实修复清单

### 2.1 结论先行

任务书（`DEV_TASKS_20261226_1413_R331.md` §1）预期「24 个失败用例、14 个文件失败」，口径来自 R330-C 报告。
本轮实测复跑确认：**该批失败用例的修复已随提交 `cdeae57187`（"docs: 更新工作区文件"）入库**，
`git show cdeae57187 -- src/app/api` 中与本任务直接相关的断言改写为：

- **`toBe(500)` → `toBe(400)` 的断言改写共 26 处**，分布在 **22 个测试文件**；
- 另有 **5 处错误文案同步改写**（`toBe('Failed to analyze incident')` 等 → `toBe('Invalid JSON body')`），与状态码改写配套；
- 全部为**断言错误**修正（实现早已按 R323–R327 收敛为 `400` / `401`），**未删除任何测试用例或文件**；
- **`src/lib/api/read-json-body.ts` 全程只读**，实现层未被本轮改动。

### 2.2 逐条「改前断言 → 改后断言」

| # | 文件 | 改前断言 | 改后断言 | 定性 |
|---|------|----------|----------|------|
| 1 | `src/app/api/a2a/queue/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 2 | `src/app/api/a2a/registry/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 3 | `src/app/api/auth/login/__tests__/route.test.ts` | `expect(response.status).toBe(500)` | `expect(response.status).toBe(400)` | 断言错误 |
| 4 | `src/app/api/auth/refresh/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 5 | `src/app/api/data/export/__tests__/route.integration.test.ts` | `expect(response.status).toBe(500)` | `expect(response.status).toBe(400)` | 断言错误 |
| 6 | `src/app/api/demo/task-status/__tests__/route.test.ts` | `it('POST invalid JSON ->500', …)` + `expect(r.status).toBe(500)` | `it('POST invalid JSON ->400（契约依据：docs/API-ENDPOINTS.md 附录 B 非法 JSON → 400）', …)` + `expect(r.status).toBe(400)` | 断言错误（**用例名同步校正，语义未变**） |
| 7 | `src/app/api/performance/alerts/route.t746-coverage.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 8 | `src/app/api/performance/alerts/route.t746-coverage.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 9 | `src/app/api/performance/metrics/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 10 | `src/app/api/projects/__tests__/route.boundary.test.ts` | `expect(response.status).toBe(500)` | `expect(response.status).toBe(400)` | 断言错误 |
| 11 | `src/app/api/rate-limit/__tests__/route.t747.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 12 | `src/app/api/rate-limit/__tests__/t747-coverage.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 13 | `src/app/api/rca/__tests__/T930-rca.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 14 | `src/app/api/rca/__tests__/T930-rca.test.ts` | `expect(res.status).toBe(500)` + `expect(body.error).toBe('Failed to analyze incident')` | `expect(res.status).toBe(400)` + `expect(body.error).toBe('Invalid JSON body')` | 断言错误（**状态码 + 文案配套改写**） |
| 15 | `src/app/api/rca/__tests__/T930-rca.test.ts` | `expect(res.status).toBe(500)` + `expect(...error).toBe('Failed to add knowledge')` | `expect(res.status).toBe(400)` + `expect(...error).toBe('Invalid JSON body')` | 断言错误（**状态码 + 文案配套改写**） |
| 16 | `src/app/api/rca/analyze/[incidentId]/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 17 | `src/app/api/rca/knowledge/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 18 | `src/app/api/rca/propagation/[incidentId]/__tests__/route.test.ts` | `expect(res.status).toBe(500)` + `expect(...error).toBe('Failed to analyze propagation chain')` | `expect(res.status).toBe(400)` + `expect(...error).toBe('Invalid JSON body')` | 断言错误（**状态码 + 文案配套改写**） |
| 19 | `src/app/api/revalidate/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 20 | `src/app/api/search/history/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 21 | `src/app/api/search/v2/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 22 | `src/app/api/user/preferences/__tests__/route.test.ts` | `expect(response.status).toBe(500)` | `expect(response.status).toBe(400)` + `expect(data.error).toBe('Invalid JSON body')` | 断言错误（**状态码 + 文案配套改写**） |
| 23 | `src/app/api/user/preferences/__tests__/route.test.ts` | `expect(response.status).toBe(500)` | `expect(response.status).toBe(400)` + `expect(data.error).toBe('Invalid JSON body')` | 断言错误（**状态码 + 文案配套改写**） |
| 24 | `src/app/api/vitals/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 25 | `src/app/api/web-vitals/__tests__/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |
| 26 | `src/app/api/analytics/export/route.test.ts` | `expect(res.status).toBe(500)` | `expect(res.status).toBe(400)` | 断言错误 |

> **口径说明**：任务书记「24 个失败用例 / 14 个文件失败」，
> 实测 git 层面为 **26 处断言改写 / 22 个文件**。
> 差异来源：R330-C 采样时**部分测试文件尚未入库**（如 `a2a/queue`、`auth/refresh`、
> `demo/task-status`、`rate-limit` 等是后续补入的），
> 故「14 文件 / 24 用例」是**当时快照**，而 git 记录的是**累计结果**。
> **两者的目标一致（0 failed），且当前实测已达成。**

---

## 3. 为什么全部是「断言错误」而非「实现缺陷」

- 契约依据：[`docs/API-ENDPOINTS.md`](../../docs/API-ENDPOINTS.md) **Appendix B — 通用请求体语义：非法 JSON → 400（R323–R326）**：
  - 非法 JSON（语法错误 / 空 body）→ **400**
  - 合法 JSON 但顶层非对象（`null` / 数组 / 标量）→ **400**
  - 缺少用户标识 → **401**（**先于** body 解析）
- 实现层早已通过公共 helper `readJsonBody`（`src/lib/api/read-json-body.ts`）按上述语义收敛；
  失败用例的 `toBe(500)` 是 **R323–R327 收敛后未同步更新的存量断言**。
- 本轮及对应提交**均未修改实现层**，**未修改 `src/lib/api/read-json-body.ts`**。

---

## 4. 关键 Diff 示例

```diff
--- a/src/app/api/user/preferences/__tests__/route.test.ts
+++ b/src/app/api/user/preferences/__tests__/route.test.ts
@@
-      expect(response.status).toBe(500)
+      expect(response.status).toBe(400)
+      expect(data.error).toBe('Invalid JSON body')
```

```diff
--- a/src/app/api/rca/__tests__/T930-rca.test.ts
+++ b/src/app/api/rca/__tests__/T930-rca.test.ts
@@
-    expect(res.status).toBe(500)
-    expect(body.error).toBe('Failed to analyze incident')
+    expect(res.status).toBe(400)
+    expect(body.error).toBe('Invalid JSON body')
```

```diff
--- a/src/app/api/demo/task-status/__tests__/route.test.ts
+++ b/src/app/api/demo/task-status/__tests__/route.test.ts
@@
- it('POST invalid JSON ->500', async()=>{ … expect(r.status).toBe(500) })
+ it('POST invalid JSON ->400（契约依据：docs/API-ENDPOINTS.md 附录 B 非法 JSON → 400）', async()=>{ … expect(r.status).toBe(400) })
```

---

## 5. 验收复验（主管可照此复跑）

| # | 验收项 | 命令 | 实测结果 |
|---|--------|------|----------|
| 1 | 测试套件 0 failed | `npx vitest run src/app/api --reporter=dot` | `Test Files 280 passed (280)` / `Tests 4696 passed (4696)` / **0 failed** / `EXIT_CODE=0` ✅ |
| 2 | ESLint 无红灯 | `npx eslint src/app/api --ext .ts,.tsx --max-warnings=0` | **exit 0 / 0 error** ✅ |
| 3 | 类型检查 | `npx tsc -p tsconfig.json --noEmit` | **exit 0 / 0 error** ✅ |
| 4 | 不得有裸 `request.json()` | `grep -rn "request.json()\|req.json()" src/app/api --include=*.ts \| grep -v __tests__ \| grep -v node_modules` | **0 处真实命中** ✅ |
| 5 | 文档无「非法 JSON → 500」旧口径 | `grep -n "非法 JSON" docs/API-ENDPOINTS.md` | 全文仅剩「非法 JSON → **400**」现行表述 ✅ |

### 约束自检

| 约束 | 实测 |
|------|------|
| 不得删测试用例或文件 | 测试文件 **280** 个、用例 **4696** 条，未删未跳过；`git show cdeae57187 --stat -- src/app/api` 显示为**改写 + 新增**，无删除 ✅ |
| 不得改 `src/lib/api/read-json-body.ts` | `git log --oneline -- src/lib/api/read-json-body.ts` 中该 helper 仅在**新增轮次**出现；本轮 `git status` 无该文件改动 ✅ |
| 不得改 `7zi-frontend/**` 或 `scripts/**` | 本轮（后端线）未触碰；前端改动见 R331-B 报告 ✅ |
| 不得 `git add/commit/reset/checkout/clean/stash` | 本轮**未执行**任何 git 写操作；所有改动以工作区未提交状态留存 ✅ |

---

## 6. 风险与备注

1. **后端套件耗时 569.54s 是本轮最大的工程风险**：setup + environment 合计占绝大多数时间
   （setup 305.89s + environment 950.67s，累计 worker 耗时）。CI 侧已通过
   `timeout-minutes: 40` 兜底（详见 R331-C 报告），否则冷 runner 上会**超时假红**。
   建议后续以 `--pool=vmThreads` / `isolate: false` 等方式优化（前端 vitest 5 已给出同类提示）。
2. **「24 用例 / 14 文件」与 git 实测「26 处 / 22 文件」的差异**已在 §2.2 说明，属**采样时点差异**，非数据造假。
3. **`src/app/api/workflow/history/export/route.test.ts:257`** 仍含 `request.json()` 字样 ——
   位于**注释**中（说明历史行为），非真实调用，**不违反**裸 JSON 门禁；
   裸 JSON 门禁以 `audit-api-test-coverage.mjs --check-json-guard` 为准（**exit 0**）。
4. **本轮工作树在 `src/app/api/**` 无未提交改动** —— 因修复已入库。若后续有并行 worker
   改动该子树，需重跑 §5 复验。

---

**报告生成时间**：2026-12-26（实测窗口 15:15–15:25 CST）
**执行者**：R331-A 后端测试收敛
**自检**：§5 全部 5 项通过；断言改写 26 处 / 22 文件，全部为断言错误修正；helper 只读；后端目录零未提交改动。
