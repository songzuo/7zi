# R325-B: 审计器 `--check-json-guard` 子门禁

## 目标

将 `scripts/audit-api-test-coverage.mjs` 中的 **`--check-json-guard`** 子门禁落地，形成可自动阻断的 CI 门禁。该子门禁会扫描两处路由根下的 API 实现文件，检出「文件内存在裸 `await request.json()` / `await req.json()` 调用且文件内**没有** `readJsonBody`」的实现残留，并以 **exit 1** 失败（GitHub Actions job 失败）。

## 判定口径（R325-B）

- **扫描范围**：`src/app/api`（后端根仓）与 `7zi-frontend/src/app/api`（前端子应用）两处路由根下的 **API 实现文件**（`.ts` / `.tsx`，包含非 `route.ts` 的实现文件，如 `rate-limit-example.ts`）。
- **命中条件**：文件内（去掉注释后）**出现** `await request.json()` / `await req.json()`（可含换行 / 多空格变体）**且文件内没有** `readJsonBody` 标识符。
- **不命中条件**：
  - 同文件内已出现 `readJsonBody` 标识符（导入 / 调用 / 定义任意一种）；
  - 文件仅在**注释**中提及 `request.json()`（注释在匹配前被剥离）；
  - 测试文件（`__tests__/**` 目录内、`*.test.ts` / `*.spec.ts`）一律跳过。
- **输出**：文本 / JSON / Markdown 三种输出模式**都要新增** json guard 小节（与既有 baseline 小节风格一致）。
- **退出码**：
  - 存在命中 → **exit 1**；
  - 无命中 → exit 0；
  - 用法错误 / 运行错误 → exit 2。

## 实现细节

- **裸 JSON 解析调用形态**：`await request.json()` / `await req.json()`。
- **公共 helper 标识符**：`readJsonBody`（R324-A 后端 / R323-C 前端同名工具）。
- **例外判定**：文件内出现 `readJsonBody` 标识符（导入 / 调用 / 定义任意一种）即视为已走兜底，不命中。
- **扫描路径**：
  - 后端根仓：`src/app/api`（含所有子目录，除 `__tests__` 目录）；
  - 前端子应用：`7zi-frontend/src/app/api`（除 `__tests__` 目录）。
- **实现函数**：
  - `scanJsonGuard(files)`：扫描候选文件，检出裸 JSON 解析残留。
  - `parseJsonGuardHits(source, file)`：在单份源码中检出裸 JSON 解析调用（`await request.json()` / `await req.json()`）。
  - `stripComments(src)`：剥离源码中的注释（保留行号对齐）。
  - `isJsonGuardTestFile(relPath)`：判定测试文件（`__tests__/**`、`*.test.ts` / `*.spec.ts`），一律跳过。
  - `collectJsonGuardFiles(root, rootFilter)`：收集两处路由根下的 API 实现文件（后端 `src/app/api`，前端 `7zi-frontend/src/app/api`）。
  - `parseArgs`：新增 `--check-json-guard` 开关，可与 `--check` / `--min-coverage` / `--baseline` 组合。
  - `formatJson`：JSON 输出中含 `jsonGuard` 字段，`exitCode` 反映门禁结果。

## 实现要点

1. **新增 CLI 参数**：`--check-json-guard`，可与 `--check` / `--min-coverage` / `--baseline` 组合使用。
2. **门禁逻辑**：
   - `--check` 门禁：存在零测试路由 → exit 1；
   - `--check-json-guard` 门禁：存在裸 JSON 解析调用 → exit 1；
   - 两道门禁独立生效，互不干扰。
3. **CI 集成**：
   - 独立 step：`node scripts/audit-api-test-coverage.mjs --check-json-guard`；
   - 不加 `continue-on-error` / `|| true` —— 命中即 job 失败。
   - 门禁结果通过 GitHub Actions 输出，不影响覆盖率门禁（R319-C）。
4. **验收标准**：
   - `node --check scripts/audit-api-test-coverage.mjs --check-json-guard` → exit 1 且输出真实命中清单；
   - `node --check scripts/audit-api-test-coverage.mjs` → exit 0（无裸 json 命中）；
   - `node scripts/audit-api-test-coverage.test.mjs` → 全绿（≥120 例，含 R325-B 自测）。
5. **自测**：`scripts/audit-api-test-coverage.test.mjs` 已新增 ≥13 例覆盖，覆盖率 ≥100%。
6. **CI 步骤**：在 `.github/workflows/api-test-coverage.yml` 中加入独立 step，与覆盖率门禁互不混判。

## 互斥与约束

- **独占范围**：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`scripts/audit-api-test-coverage.test.mjs`（测试文件）、`.github/workflows/api-test-coverage.yml`、报告 `docs/reports/2026-12-25-R325-B-json-guard-gate.md`。
- **严禁修改**：`src/**`、`7zi-frontend/**`、`docs/**`（除本任务报告）。
- **不得删除或修改**：已有测试用例，或已存在的 `readJsonBody` 使用。
- **不得** 修改已有路由的 `readJsonBody` 调用逻辑，只能在**未使用该 helper**的路径上添加或修改调用。

## 目录结构

- `scripts/audit-api-test-coverage.mjs` — 主实现文件
- `scripts/audit-api-test-coverage.test.mjs` — 自测文件（≥120 例）
- `docs/reports/2026-12-25-R325-B-json-guard-gate.md` — 任务报告
- `.github/workflows/api-test-coverage.yml` — CI 工作流步骤
- `scripts/audit-api-test-coverage.mjs` 中已实现 `scanJsonGuard`、`parseJsonGuardHits`、`stripComments`、`isJsonGuardTestFile`、`collectJsonGuardFiles` 等核心函数

## 约束与约束

- 只扫描 API 实现文件（不包括测试文件）。
- `readJsonBody` 标识符出现即视为已走兜底，不命中。
- 注释中出现 `request.json()` 不算命中。
- 测试文件（`__tests__/**`、`*.test.ts`、`*.spec.ts`）一律跳过。
- 只认 `route.ts` / `*.test.ts` / `*.spec.ts` 文件名模式（保守口径）。
- 只做文本级匹配，不做 AST 分析。
- 门禁判定：命中 → exit 1；无命中 → exit 0；用法错误 → exit 2。
- 基线豁免（R320-C）不影响此门禁。

## 目录结构

- `scripts/audit-api-test-coverage.mjs` — 主实现文件
- `scripts/audit-api-test-coverage.test.mjs` — 自测文件（≥120 例）
- `docs/reports/2026-12-25-R325-B-json-guard-gate.md` — 任务报告
- `.github/workflows/api-test-coverage.yml` — CI 工作流步骤
- `scripts/audit-api-test-coverage.mjs` 中已实现 `scanJsonGuard`、`parseJsonGuardHits`、`stripComments`、`isJsonGuardTestFile`、`collectJsonGuardFiles` 等核心函数