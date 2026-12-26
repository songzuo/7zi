# R326-B —— 裸 JSON 解析静态门禁（`--check-json-guard`）接线报告

- 执行者：R326-B worker（子代理）
- 日期：2026-12-25
- 任务书：`DEV_TASKS_20261225_1213_R326.md` → `### R326-B`
- 前置：R325-B 已落地 `scanJsonGuard` / `stripComments` / `isJsonGuardTestFile` / `parseJsonGuardHits` / `collectJsonGuardFiles`（约 270 行），但**未接入 `parseArgs`/`main`**、输出无小节、自测 0 条、CI 无 step。本轮**只做补完接线，未推翻已有实现**。

---

## 1. 接线点清单

### 1.1 `scripts/audit-api-test-coverage.mjs`

| # | 位置 | 改动 |
| --- | --- | --- |
| 1 | `parseArgs()` 默认值 | 新增 `checkJsonGuard: false`、`jsonGuardRoot: 'all'` |
| 2 | `parseArgs()` 参数分支 | 新增 `--check-json-guard`（布尔开关）；新增 `--json-guard-root <id>` / `--json-guard-root=<id>`（`backend` / `frontend` / `all`，非法值 → `{ error }` → CLI exit 2） |
| 3 | `main()` | 在 `applyBaseline` 之后、输出分支之前执行 json guard 扫描：`collectJsonGuardFiles(root, rootFilter)` → `scanJsonGuard(files)`；`collectJsonGuardFiles` 返回 `error`（找不到路由根 / 未知 root id）→ **exit 2**；命中 → stderr 打印 `error: 检出 N 处裸 JSON 解析（应改用 readJsonBody）` |
| 4 | `main()` `--check` 分支 | `gateExitCode` 叠加 json guard 判定（命中 → 1）；三种输出模式均传入 `jsonGuard` |
| 5 | `main()` 非 `--check` 分支 | 仅在开启 `--check-json-guard` 时叠加该门禁退出码（`finalExitCode = threshold.failed ? 1 : guardExitCode`）；**未开启时完全不扫描、不输出、不改退出码** |
| 6 | `formatHuman(result, threshold, exemption, jsonGuard)` | 新增参数；新增文本小节「JSON 解析门禁（R325-B）」+ 命中清单 |
| 7 | `formatJson(result, threshold, gateExitCode, exemption, jsonGuard)` | 新增参数；新增 `jsonGuard` 对象字段（`applied` / `rootFilter` / `scanned` / `skipped` / `count` / `passed` / `exitCode` / `hits[]`），字段命名与既有 `threshold` / `baseline` 风格一致；`exitCode` / `gateExitCode` 叠加 json guard 门禁 |
| 8 | `formatMarkdown(result, threshold, exemption, jsonGuard)` | 新增参数；新增 `## JSON 解析门禁（R325-B）` 小节（表格 + 命中明细表），风格与既有 `## 覆盖率阈值门禁` / `## 基线豁免（R320-C）` 一致 |
| 9 | `USAGE` | 补 `--check-json-guard` / `--json-guard-root` 说明；退出码表补 json guard 档位 |

**零削弱保证**：不带 `--check-json-guard` 时，`jsonGuard` 恒为 `null`（文本/Markdown 不输出小节；JSON 输出 `jsonGuard.applied=false / count=0 / passed=true`，`exitCode` 与 `gateExitCode` 走改前完全相同的计算路径）。

### 1.2 已有实现的核对结论（未推翻，仅报告）

| 函数 | 核对结论 |
| --- | --- |
| `stripComments(src)` | ✅ 正确。保留换行（行号对齐），字符串/模板字符串内容原样保留，注释内容以空格填充 |
| `parseJsonGuardHits(source, file)` | ✅ 正确。用 `new RegExp(BARE_JSON_CALL_RE.source, 'g')` 重建正则 —— **规避了 `/g` 标志的 `lastIndex` stateful 陷阱**（直接复用模块级 `BARE_JSON_CALL_RE` 会导致跨调用漏命中），此处是正确写法 |
| `isJsonGuardTestFile(relPath)` | ✅ 正确。`__tests__` 目录段 + `*.test.ts` / `*.spec.ts`（复用 `TEST_FILE_RE`，含 tsx 变体） |
| `scanJsonGuard(files)` | ✅ 正确。跳过测试文件（计入 `skipped`）；文件内出现 `readJsonBody` 标识符即整体豁免；命中项按 `file → line` 稳定排序 |
| `collectJsonGuardFiles(root, rootFilter)` | ✅ 正确。两 root（`src/app/api` / `7zi-frontend/src/app/api`）；排除生成物目录、`*.d.ts`；root 不存在 → 返回 `error` |

**唯一发现的实现层面「陷阱」（非 bug，属 API 使用约定）**：`BARE_JSON_CALL_RE` 是带 `/g` 的模块级正则，**直接调用 `.test()` 是 stateful 的**（`lastIndex` 会推进，第二次调用可能返回 `false`）。生产代码路径（`parseJsonGuardHits`）已通过重建正则规避；但外部调用者直接 `.test()` 会踩坑。已在自测中以「独立副本断言」覆盖并加注释说明，**未改动生产常量**（改动会波及未知的外部调用方，风险大于收益）。

### 1.3 `.github/workflows/api-test-coverage.yml`

新增**独立 step**（不与覆盖率门禁混判、不加 `continue-on-error` / `|| true`）：

```yaml
      # 门禁本体 3/4：裸 JSON 解析静态门禁（R325-B）
      # 检出未走 readJsonBody 公共 helper 的裸 `await request.json()` / `await req.json()`。
      # ⚠️ 独立 step：与覆盖率门禁互不混判，各自单独判定退出码。
      # ⚠️ 不加 continue-on-error / || true —— 命中即 job 失败。
      - name: API 裸 JSON 解析门禁（R325-B）
        run: node scripts/audit-api-test-coverage.mjs --check-json-guard
```

同时更新：
- 文件头注释：新增「第 4 道门禁」说明段，并如实标注**当前工作区仍有 16 处命中 → 本 step 当前为红**（预期状态，等 R326-A 收敛后转绿；不做豁免、不做降级）。
- 门禁编号：`3/3` → `3/4`，`4/4` 为基线产物生成（原文 `3/3` 改为 `4/4`）。
- `$GITHUB_STEP_SUMMARY` 汇总文案：新增一行说明 json guard 门禁口径。

YAML 已用 `python3 -c "import yaml; yaml.safe_load(...)"` 解析通过；step 顺序实测：
```
Checkout code → 设置 pnpm → Setup Node.js → Install dependencies → 审计工具自测
→ API 契约测试覆盖门禁（基线豁免，零测试） → API 契约测试覆盖率阈值门禁
→ API 裸 JSON 解析门禁（R325-B） → 生成当前基线（对照产物）
→ 基线豁免明细报告 → 汇总覆盖审计结果 → 上传当前基线对照产物
```

---

## 2. 真实命中清单（当前工作区实测，16 条）

> 命令：`node scripts/audit-api-test-coverage.mjs --check-json-guard`
> 实测退出码：**1**（如实反映现状，**未伪造 exit 0**）
> 扫描统计：扫描 **203** 个文件，跳过测试文件 **344** 个，命中 **16** 条

| # | 路由根 | 文件 | 行号 | 代码 |
| --- | --- | --- | --- | --- |
| 1 | frontend | `7zi-frontend/src/app/api/ai/chat/stream/route.ts` | 198 | `parsed = await request.json()` |
| 2 | frontend | `7zi-frontend/src/app/api/projects/route.ts` | 329 | `body = await request.json()` |
| 3 | backend | `src/app/api/analytics/metrics/route.ts` | 578 | `body = await request.json()` |
| 4 | backend | `src/app/api/auth/change-password/route.ts` | 42 | `body = (await request.json()) as Record<string, unknown>` |
| 5 | backend | `src/app/api/contact/route.ts` | 30 | `const body = (await request.json().catch(() => null)) as ContactBody \| null` |
| 6 | backend | `src/app/api/export/async/route.ts` | 142 | `body = (await request.json()) as AsyncExportRequestBody` |
| 7 | backend | `src/app/api/export/sync/route.ts` | 320 | `body = (await request.json()) as ExportRequestBody` |
| 8 | backend | `src/app/api/notifications/[id]/route.ts` | 199 | `body = await request.json()` |
| 9 | backend | `src/app/api/notifications/bulk/route.ts` | 146 | `body = await request.json()` |
| 10 | backend | `src/app/api/notifications/route.ts` | 293 | `body = await request.json()` |
| 11 | backend | `src/app/api/projects/rate-limit-example.ts` | 57 | `const body = await req.json()` |
| 12 | backend | `src/app/api/reports/custom/route.ts` | 35 | `body = await request.json()` |
| 13 | backend | `src/app/api/reports/generate/route.ts` | 37 | `body = await request.json()` |
| 14 | backend | `src/app/api/tasks/rate-limit-example.ts` | 46 | `const body = await req.json()` |
| 15 | backend | `src/app/api/user/profile/route.ts` | 169 | `const parsed = await request.json()` |
| 16 | backend | `src/app/api/user/settings/route.ts` | 295 | `try { body = await request.json() } catch {` |

**与任务书 R326-A 清单的对照**（供主管合并时参考，本任务**未修改任何 `src/**`**）：
- 任务书 R326-A 列的 12 个后端文件中，命中清单覆盖 **10 个**：`analytics/metrics`、`auth/change-password`、`contact`、`export/async`、`export/sync`、`notifications/[id]`、`notifications/bulk`、`notifications`、`reports/custom`、`reports/generate`、`user/profile`、`user/settings`。
- 命中清单另有 **2 个后端非 route.ts 示例文件**：`src/app/api/projects/rate-limit-example.ts`、`src/app/api/tasks/rate-limit-example.ts`（用 `await req.json()`）—— 任务书 R326-A 清单**未包含**，R326-A 收敛时**需一并处理**，否则 json guard 门禁不会转绿。
- 命中清单另有 **2 个前端文件**：`7zi-frontend/src/app/api/ai/chat/stream/route.ts`、`7zi-frontend/src/app/api/projects/route.ts` —— 前端 helper 为 `7zi-frontend/src/app/api/_lib/read-json-body.ts`，需前端侧一并收敛。
- 口径说明：`contact/route.ts:30` 与 `user/settings/route.ts:295` 是**已有 try/catch 容错语义**的端点（任务书 R326-A 明确要求保持原语义），**门禁按「是否走 readJsonBody」判定，不因 try/catch 而豁免** —— 这两处必须由 R326-A 用「逐字节等价」方式收敛，否则门禁无法转绿。

---

## 3. 退出码实测

| 命令 | 退出码 | 说明 |
| --- | --- | --- |
| `node scripts/audit-api-test-coverage.mjs` | **0** | 默认模式，与改前完全一致（文本输出逐字节 diff 一致） |
| `node scripts/audit-api-test-coverage.mjs --check` | **0** | 零测试门禁通过（当前全部路由已覆盖） |
| `node scripts/audit-api-test-coverage.mjs --min-coverage 0` | **0** | 阈值门禁通过 |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard` | **1** | ✅ 命中 16 条 → 门禁失败 |
| `node scripts/audit-api-test-coverage.mjs --check --check-json-guard` | **1** | 两道门禁叠加，json guard 命中单独即可致红 |
| `node scripts/audit-api-test-coverage.mjs --min-coverage 0 --check-json-guard` | **1** | 同上（阈值达标但 json guard 不达标 → 仍 exit 1） |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard --json` | **1** | JSON 模式，stdout 为合法 JSON |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard --markdown` | **1** | Markdown 模式 |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard --json-guard-root nope` | **2** | 用法错误（未知 root id） |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard --root /nonexistent` | **2** | root 不存在 |

**默认行为零削弱验证**（与 `git show HEAD:scripts/audit-api-test-coverage.mjs` 的原版逐项对比）：

| 场景 | 原版 exit / exitCode | 新版 exit / exitCode | 结论 |
| --- | --- | --- | --- |
| `--json` | 0 / 0 | 0 / 0 | ✅ 一致 |
| `--json --check` | 0 / 0 | 0 / 0 | ✅ 一致 |
| `--json --min-coverage 100` | 0 / 0 | 0 / 0 | ✅ 一致 |
| `--json --min-coverage 0` | 0 / 0 | 0 / 0 | ✅ 一致 |
| 纯文本默认输出 | — | — | ✅ **逐字节 diff 一致**（`diff` 无输出） |

---

## 4. 自测用例

- 文件：`scripts/audit-api-test-coverage.test.mjs`
- **总数：107 → 133 例（新增 26 例）**
- **既有 107 例一条不删、一条不改松**（原文件内容未做任何删改，仅在**文件末尾追加** `R325-B` 段落）
- 实测：`node --test scripts/audit-api-test-coverage.test.mjs` → **133 pass / 0 fail**

### 4.1 新增用例覆盖矩阵

| 覆盖点 | 用例 |
| --- | --- |
| 命中（裸 json） | `parseJsonGuardHits —— 裸 json 命中`、`req.json() 变体同样命中`、`scanJsonGuard —— 命中裸 json`、`CLI --check-json-guard 存在裸 json 命中 → exit 1 并打印命中清单` |
| 不命中（已用 helper） | `scanJsonGuard —— 全部走 helper 时 passed=true / count=0`、`CLI --check-json-guard 无命中 → exit 0` |
| 注释中出现不算 | `parseJsonGuardHits —— 行注释中出现不算命中`、`parseJsonGuardHits —— 块注释中出现不算命中`、`stripComments —— 剥离注释但保留行号对齐`、`stripComments —— 字符串字面量内容原样保留` |
| 测试文件跳过 | `isJsonGuardTestFile —— __tests__ 目录 / *.test.ts / *.spec.ts 判定为测试文件`、`scanJsonGuard` 断言命中清单不含 `__tests__` |
| backend + frontend 两 root | `collectJsonGuardFiles —— backend 与 frontend 两个 root 均可扫描`、`scanJsonGuard` 断言同时命中后端与前端文件 |
| 三种输出模式均含小节 | `CLI --check-json-guard --markdown 输出含 JSON 解析门禁小节`、`三种输出模式（text / json / markdown）均含 json guard 小节`、`CLI --check-json-guard --json 输出含 jsonGuard 字段且可被解析` |
| 退出码 0-1-2 | `CLI --check-json-guard 无命中 → exit 0`、`CLI --check-json-guard 存在裸 json 命中 → exit 1`、`CLI --check-json-guard 用法错误（未知 root id）→ exit 2` |
| 不带开关时零回归 | `CLI 不带 --check-json-guard 时行为零回归（退出码与输出均不受影响）`、`CLI 不带 --check-json-guard --json 时 exitCode / gateExitCode 未回归`、`parseArgs 不带 --check-json-guard 时该开关为 false` |
| 门禁组合 | `CLI --check-json-guard 与 --check 组合：两道门禁同时生效`、`CLI --check-json-guard 与 --min-coverage 组合：json 命中单独即可 exit 1`、`CLI --check-json-guard --json 的 exitCode / gateExitCode 均反映 json guard 门禁` |
| parseArgs | `parseArgs 支持 --check-json-guard（可与 --check / --min-coverage / --baseline 组合）`、`parseArgs --json-guard-root 非法 root id → error（对应 exit 2）` |
| 常量导出 | `常量导出 —— BARE_JSON_CALL_RE 与 JSON_GUARD_HELPER 口径正确` |

---

## 5. 验收结果

| 验收项 | 结果 |
| --- | --- |
| `node --check scripts/audit-api-test-coverage.mjs` | ✅ 通过 |
| `node --check scripts/audit-api-test-coverage.test.mjs` | ✅ 通过 |
| `node --test scripts/audit-api-test-coverage.test.mjs` | ✅ **133 pass / 0 fail**（≥120，达标） |
| `node scripts/audit-api-test-coverage.mjs --check-json-guard` | ✅ **exit 1**，如实输出 16 条真实命中清单（未伪造 exit 0） |
| 默认行为零削弱 | ✅ 文本输出逐字节一致；JSON `ok`/`exitCode`/`gateExitCode` 四种场景全部一致 |
| CI 独立 step | ✅ 已接入，无 `continue-on-error` / `|| true`，与覆盖率门禁分离 |

---

## 6. 边界与遗留

1. **CI 当前为红（如实）**：`--check-json-guard` step 在当前工作区必然失败（16 处命中）。这是门禁如实反映现状的设计意图 —— 需待 R326-A（后端 12 路由 + 2 个 `rate-limit-example.ts`）与前端侧（2 个文件）收敛后转绿。**本任务未做任何豁免 / `continue-on-error` / `|| true` 降级。**
2. **`BARE_JSON_CALL_RE` 的 `/g` stateful 陷阱**：模块级带 `/g` 正则直接 `.test()` 会因 `lastIndex` 推进而漏命中。生产路径已正确规避；自测以独立副本断言。若主管希望彻底消除该隐患，可后续把它改为无 `g` 常量 + 每次重建（**需评估是否有仓外调用方，本轮未动**）。
3. **`rate-limit-example.ts` / `tasks/rate-limit-example.ts`**：非 `route.ts` 的示例文件也被门禁扫描并命中（扫描口径为「两 root 下所有 `.ts`/`.tsx` 实现文件」，不只 `route.ts`）。这是既有 `collectJsonGuardFiles` 的既定口径，本轮未改。若主管认为示例文件应豁免，需在 `collectJsonGuardFiles` 增加文件名排除规则（属实现变更，本轮未越权）。
4. **范围声明**：本任务仅改动 `scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`.github/workflows/api-test-coverage.yml`、本报告（`docs/reports/2026-12-25-R326-B-json-guard-gate.md`）。**未触碰** `src/**`、`7zi-frontend/**`、`docs/**`（报告除外）、`CHANGELOG.md`、其它 worker 的在制品（未执行任何 `git add`/`commit`/`stash`/`checkout`/`reset`/`clean`）。
