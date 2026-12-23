# R318-C 报告：API 契约测试覆盖审计工具口径修复 + CI 门禁接入

- **轮次**：R318-C（工具 / CI / 文档）
- **日期**：2026-12-24
- **执行者**：R318-C 子代理
- **独占范围**：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`.github/workflows/**`、`docs/INDEX.md`、`CHANGELOG.md`、`docs/API-ENDPOINTS.md`
- **任务书**：`DEV_TASKS_20261224_0013_R318.md`

---

## 1. 结论速览

| 项 | 变更前 | 变更后 |
| --- | --- | --- |
| 路由总数 | 196 | 196（不变） |
| 已覆盖 | 174 | **177**（+3） |
| 零测试 | 22 | **19**（−3） |
| 覆盖率 | 88.8% | **90.3%**（+1.5pp） |
| `--check` 退出码 | 1 | 1（不变，仍有 19 条零测试） |
| 自测用例 | 21 | **41**（+20） |
| 自测实测 | 21 pass / 0 fail | **41 pass / 0 fail** |

新增 CI 门禁文件：`.github/workflows/api-test-coverage.yml`。

---

## 2. 任务① 代码优化 —— 同级判定盲区修复

### 2.1 根因

`scripts/audit-api-test-coverage.mjs` 的 `hasContractTest()` 只认**一个**硬编码文件名：

```js
export const SIBLING_TEST_FILE = 'route.test.ts';
```

判定逻辑是 `fs.existsSync(path.join(routeDirAbs, 'route.test.ts'))` —— 精确文件名匹配。
而仓内实际存在的同级测试文件命名远不止一种：

```
src/app/api/analytics/export/route.error-paths.test.ts
src/app/api/analytics/export/route.t746-coverage.test.ts
src/app/api/analytics/metrics/route.error-paths.test.ts
src/app/api/analytics/metrics/route.t746-coverage.test.ts
src/app/api/csrf-token/route.integration.test.ts
src/app/api/health/route.integration.test.ts
src/app/api/performance/alerts/route.t746-coverage.test.ts
src/app/api/performance/report/route.t746-coverage.test.ts
src/app/api/workflow/[id]/executions/route.coverage.test.ts
src/app/api/workflow/[id]/history/route.coverage.test.ts
src/app/api/workflow/[id]/run/route.coverage.test.ts
src/app/api/workflow/[id]/stream/route.coverage.test.ts
src/app/api/workflow/[id]/versions/[versionId]/route.coverage.test.ts
src/app/api/workflow/[id]/versions/route.coverage.test.ts
src/app/api/workflow/[id]/versions/settings/route.coverage.test.ts
```

这些路由**确实有契约测试**，但因为文件名不是 `route.test.ts` 被判为「零测试」——**假红**。

### 2.2 修改点（`scripts/audit-api-test-coverage.mjs`）

新增常量（`scripts/audit-api-test-coverage.mjs:66-73`）：

```js
/** 与路由同级的标准测试文件名（优先命中）。 */
export const SIBLING_TEST_FILE = 'route.test.ts';

/**
 * 与路由同级的测试文件名模式（放宽口径，R318-C）。
 * 匹配规则：文件名以 `route` 开头、以 `.test.ts` / `.spec.ts`（含 tsx 变体）结尾。
 * 注意：仍然**不认**父级共享 __tests__ 目录，口径保守性保持不变。
 */
export const SIBLING_TEST_FILE_RE = /^route.*\.(test|spec)\.tsx?$/;
```

`hasContractTest()` 的 B 分支改为两级优先命中（`scripts/audit-api-test-coverage.mjs:120-136`）：

```js
  // B. 同级 route*.test.ts / route*.spec.ts（标准命名 route.test.ts 优先命中）
  const sibling = path.join(routeDirAbs, SIBLING_TEST_FILE);
  if (fs.existsSync(sibling) && fs.statSync(sibling).isFile()) {
    return { covered: true, via: 'sibling-test-file', detail: SIBLING_TEST_FILE };
  }
  let entries = [];
  try {
    entries = fs.readdirSync(routeDirAbs, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const siblingHits = entries
    .filter((e) => e.isFile() && SIBLING_TEST_FILE_RE.test(e.name))
    .map((e) => e.name)
    .sort();
  if (siblingHits.length > 0) {
    return {
      covered: true,
      via: 'sibling-test-file',
      detail: siblingHits.slice(0, 3).join(', ') + (siblingHits.length > 3 ? ` 等 ${siblingHits.length} 个` : ''),
    };
  }
```

**关键设计点（保持口径保守性）**：

1. **仍不认父级共享 `__tests__` 目录** —— 判定只在**路由同级目录**内做，
   `src/app/api/__tests__/`（路由根的父级共享目录）依旧不计覆盖。
   自测 `R318-C: 父级共享 __tests__ 目录口径未变 → 仍不计覆盖` 与
   `R318-C: 祖父级共享 __tests__ 目录口径未变 → 仍不计覆盖` 锁定此行为。
2. **标准命名优先命中** —— 同级同时存在 `route.test.ts` 与 `route.xxx.test.ts` 时，
   `detail` 仍返回 `route.test.ts`（向后兼容 R317-C 的既有语义与输出）。
3. **只放宽文件名，不放宽目录位置** —— 没有引入任何跨目录搜索。

### 2.3 口径变更前后对拍

**变更前**（主管基线 + 本 worker 复现一致）：

```
$ node scripts/audit-api-test-coverage.mjs --check ; echo exit=$?
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 174｜零测试 22（覆盖率 88.8%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 116，零测试 22
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
exit=1
```

**变更后**：

```
$ node scripts/audit-api-test-coverage.mjs --check ; echo exit=$?
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 177｜零测试 19（覆盖率 90.3%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 119，零测试 19
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
exit=1
```

**逐项对拍表**：

| 指标 | 变更前 | 变更后 | 差 |
| --- | --- | --- | --- |
| 路由总数 | 196 | 196 | 0 |
| 已覆盖（合计） | 174 | 177 | **+3** |
| 零测试（合计） | 22 | 19 | **−3** |
| 覆盖率 | 88.8% | 90.3% | **+1.5pp** |
| 后端路由数 | 138 | 138 | 0 |
| 后端已覆盖 | 116 | 119 | **+3** |
| 后端零测试 | 22 | 19 | **−3** |
| 前端路由数 | 58 | 58 | 0 |
| 前端已覆盖 | 58 | 58 | 0 |
| 前端零测试 | 0 | 0 | 0 |
| `--check` 退出码 | 1 | 1 | 0 |

### 2.4 因口径变更被新纳入覆盖的路由清单（3 条）

| # | 路由 | 命中的同级测试文件 | 判定来源 |
| --- | --- | --- | --- |
| 1 | `src/app/api/performance/alerts/route.ts` | `route.t746-coverage.test.ts` | 同级非标准命名 |
| 2 | `src/app/api/performance/report/route.ts` | `route.t746-coverage.test.ts` | 同级非标准命名 |
| 3 | `src/app/api/workflow/[id]/versions/settings/route.ts` | `route.coverage.test.ts` | 同级非标准命名 |

> 与任务书「主管实测 --check 报 22 条零测试，其中这三条是误报」的判断**完全吻合**。

### 2.5 变更后剩余 19 条零测试路由（均为真实缺口）

```
a2a/queue                      a2a/registry
a2a/registry/[id]              issues/[number]
issues/[number]/assignees      issues/[number]/labels
issues/[number]/state          rca/analyze/[incidentId]
rca/knowledge                  rca/propagation/[incidentId]
reports/custom                 reports/generate
reports/templates              v2/permissions/[permissionId]
v2/permissions/assign-role     v2/permissions/audit
v2/permissions/audit/export    v2/permissions/remove-role
v2/permissions/user/[id]
```

> 注：R317-A 已为 `audit/logs/[id]` 补齐测试，故该条不在清单内（任务书括注的「口径变化」已生效）。
> R318-A 正在为 `a2a/*`（3）、`issues/*`（4）、`rca/*`（3）共 10 条补测试，
> 预计本轮合并后零测试将从 19 降至 9（`reports/*` 3 条 + `v2/permissions/*` 6 条）。

### 2.6 退出码语义未回归

| 场景 | 退出码 | 变更前 | 变更后 |
| --- | --- | --- | --- |
| 全部路由均有契约测试（`--check`） | 0 | 0 | 0 |
| 存在零测试路由（`--check`） | 1 | 1 | 1 |
| 存在零测试路由（非 `--check`） | 0 | 0 | 0 |
| 未知参数 | 2 | 2 | 2 |
| `--root` 指向不存在目录 | 2 | 2 | 2 |

自测用例 `R318-C: CLI: 退出码语义整体未回归（0/1/2 三档）` 逐档锁定。

---

## 3. 任务② 新功能 —— 接入 CI

### 3.1 决策：新建独立 workflow（不接入既有 `tests.yml`）

**理由**：

1. **职责隔离** —— 审计门禁是「静态结构扫描 + 门禁」，不跑任何 vitest；
   `tests.yml` 是「单元测试 + E2E」，两者 runner 需求、缓存键、超时完全不同。
2. **触发条件独立** —— 审计门禁只需在 `src/app/api/**`、
   `7zi-frontend/src/app/api/**`、`scripts/audit-api-test-coverage*.mjs` 变更时触发，
   而 `tests.yml` 的 `paths-ignore` 会忽略 `**.md` / `docs/**` 但仍会跑全量分片测试。
   独立 workflow 让「只改了一个路由」也能在秒级拿到审计结论。
3. **失败语义清晰** —— 既有 `tests.yml` 的 unit-tests 是 `continue-on-error: true`
   （已知失败非阻断），把审计门禁塞进去容易被误读为「也是非阻断」。
   独立 job 的红色 = 明确的门禁信号。
4. **不污染既有 workflow** —— 避免与 R315–R317 其他轮次对 `tests.yml` 的在制品撞车。

### 3.2 文件：`.github/workflows/api-test-coverage.yml`

关键 job 步骤（完整内容见文件）：

```yaml
name: API Test Coverage

on:
  push:
    branches: [main, develop]
    paths:
      - 'src/app/api/**'
      - '7zi-frontend/src/app/api/**'
      - 'scripts/audit-api-test-coverage.mjs'
      - 'scripts/audit-api-test-coverage.test.mjs'
      - '.github/workflows/api-test-coverage.yml'
  pull_request:
    branches: [main, develop]
    paths: [ ...同上... ]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

env:
  NODE_VERSION: '22'

jobs:
  api-test-coverage:
    name: API Contract Test Coverage Gate
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Checkout code
        uses: actions/checkout@v4

      # T945-PNPM-SETUP：与 tests.yml / ci.yml 保持一致
      - name: 设置 pnpm
        uses: pnpm/action-setup@v4
        with:
          package_json_file: package.json

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'
          cache-dependency-path: pnpm-lock.yaml

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      # 审计器自身是纯 Node 脚本（零依赖），此处跑一遍自测确保门禁逻辑本身可信
      - name: 审计工具自测
        run: node --test scripts/audit-api-test-coverage.test.mjs

      # 门禁本体：有零测试路由 → exit 1 → job 失败
      - name: API 契约测试覆盖门禁
        run: node scripts/audit-api-test-coverage.mjs --check

      - name: 汇总覆盖审计结果
        if: always()
        run: |
          {
            echo "### API 契约测试覆盖审计"
            ...
          } >> "$GITHUB_STEP_SUMMARY"
```

**门禁有效性说明**：

- 脚本 `--check` 在存在零测试路由时返回 **exit 1**；
- GitHub Actions 中 run 步骤非零退出即判定该 step 失败 → job 失败；
- 脚本**未加** `continue-on-error`、**未加** `|| true`、**未加** `set +e`；
- 默认 `--check` 的严格性**未被削弱**（未实现 baseline 时不做任何 diff 放行）。

### 3.3 ⚠️ 现状：CI job 在存量缺口清零前必然为红

这是**预期中的门禁效果**，不是配置错误：

- 真实仓库当前实测 **19 条零测试路由**（§2.5），`--check` → **exit 1**；
- 因此本 job 在 R318-A 合并 + `reports/*` 与 `v2/permissions/*` 缺口补齐之前**必定红**；
- 门禁的职责是「拦住**新**路由零测试入场」；存量缺口由 R318-A/B 及后续轮次逐步消化；
- 待 19 条全部清零后，本 job 自动转绿，无需改配置。

workflow 文件头部已写明该现状说明，避免后来者误判为「CI 坏了」。

### 3.4 后续建议（**本轮未实现**，建议主管裁决）

**建议：新增「基线豁免」模式 `--baseline <file>`**

- 语义：读入一份已登记的零测试路由基线清单（如
  `scripts/audit-api-test-coverage.baseline.json`，内容为路由相对路径数组）；
  与本次扫描结果做 **差集**，**只对新增的零测试路由**失败；
- 基线中已登记的路由若被修复（不再零测试），应提示「基线可收缩」而非报错；
- **默认 `--check`（不带 `--baseline`）的严格性必须保持不变** —— 任何实现都不得让
  `--check` 退化为「只对新增失败」；
- 建议同时加 `--baseline-write` 生成/刷新基线文件，并要求基线文件入库、走 code review。

**本轮为何未实现**：任务书明确「baseline 文件本轮可不实现，只写进报告的后续建议」；
且基线文件需要主管裁定「哪些存量缺口进基线」（是全部 19 条，还是等 R318-A 合并后的剩余 9 条），
先落地严格门禁更有价值 —— 宁可红，不可漏。

---

## 4. 任务③ 测试编写 —— 自测扩充

### 4.1 规模

| 项 | 变更前 | 变更后 |
| --- | --- | --- |
| 用例总数 | 21 | **41**（+20） |
| 通过 | 21 | **41** |
| 失败 | 0 | **0** |

### 4.2 实测输出

```
$ node --test scripts/audit-api-test-coverage.test.mjs
...
1..41
# tests 41
# suites 0
# pass 41
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5178.705295
```

（`node --test` 逐条用例均为 `ok N - <用例名>`，无 `not ok`。）

### 4.3 新增 20 例逐条覆盖点

| # | 用例名 | 覆盖点 |
| --- | --- | --- |
| 22 | `R318-C: SIBLING_TEST_FILE_RE 接受仓内实际存在的非标准同级命名` | 模式常量：`route.test.ts` / `route.spec.ts` / `route.t746-coverage.test.ts` / `route.error-paths.test.ts` / `route.integration.test.ts` / `route.coverage.test.ts` / `route.test.tsx` 命中；`foo.test.ts` / `route.ts` / `route.helper.ts` / `my-route.test.ts` 不命中 |
| 23 | `R318-C: 常量导出保持向后兼容（SIBLING_TEST_FILE 仍为 route.test.ts）` | R317-C 导出的常量与 `TEST_FILE_RE` 语义未变（向后兼容） |
| 24 | `R318-C: hasContractTest: 同级 route.t746-coverage.test.ts → 覆盖` | 非标准同级命名判为已覆盖，`via='sibling-test-file'` |
| 25 | `R318-C: hasContractTest: 同级 route.error-paths.test.ts → 覆盖` | 同上，另一命名 |
| 26 | `R318-C: hasContractTest: 同级 route.integration.test.ts → 覆盖` | 同上，另一命名 |
| 27 | `R318-C: hasContractTest: 同级 route.coverage.test.ts → 覆盖` | 同上（含 `[id]` 动态段路径） |
| 28 | `R318-C: hasContractTest: 标准 route.test.ts 与非标准命名并存时优先命中标准命名` | 优先命中 `route.test.ts`（`detail === 'route.test.ts'`） |
| 29 | `R318-C: hasContractTest: 多个非标准同级命名同时存在 → 全部记入 detail` | 多命中时 detail 列出全部 |
| 30 | `R318-C: hasContractTest: 同级 foo.test.ts（非 route 前缀）→ 仍不算覆盖` | **取舍点**：非 `route` 前缀的同级测试不算覆盖（保守） |
| 31 | `R318-C: hasContractTest: 同级 route.helper.ts（非测试后缀）→ 仍不算覆盖` | 非测试后缀不算覆盖 |
| 32 | `R318-C: 父级共享 __tests__ 目录口径未变 → 仍不计覆盖` | **口径未变项** |
| 33 | `R318-C: 祖父级共享 __tests__ 目录口径未变 → 仍不计覆盖` | **口径未变项**（更深的父级） |
| 34 | `R318-C: 父级共享 __tests__ 内的非标准命名同样不计覆盖` | 放宽**不外溢**到父级目录 |
| 35 | `R318-C: audit: 非标准同级命名路由计入已覆盖，计数正确` | `audit()` 计数：3 路由 / 2 已覆盖 / 1 零测试 |
| 36 | `R318-C: audit: 全部路由具备非标准同级测试 → ok=true / 零测试 0` | 全覆盖 → `ok=true`、coverageRate=1 |
| 37 | `R318-C: CLI: --check 有零测试路由 → 仍 exit 1（非标准命名不计为覆盖）` | 门禁严格性未被放宽 |
| 38 | `R318-C: CLI: --check 全部被非标准同级命名覆盖 → exit 0` | 门禁可通过 |
| 39 | `R318-C: CLI: 退出码语义整体未回归（0/1/2 三档）` | 0/1/2 三档全量锁定 |
| 40 | `R318-C: text / json / markdown 三种输出模式在新口径下均正常且数据一致` | **各输出模式未回归**：text 匹配「总计/已覆盖/零测试」；json 结构与 `exitCode` 字段；markdown 表格行 |
| 41 | `R318-C: CLI: --check --json 仍以退出码表达门禁结果` | `--check --json` 同时给结构化数据与退出码 |

**R317-C 原有 21 例全部保留、无一条删除、无一条改松**（通用约束 4 / 6）。

### 4.4 取舍说明：非 `route*` 前缀的同级文件（如 `foo.test.ts`）

**决策：不计入覆盖。**

- 判定表达式为 `/^route.*\.(test|spec)\.tsx?$/`，即 **glob `route*.test.ts` 语义**：
  以 `route` 开头 + 测试后缀即命中；`foo.test.ts` / `my-route.test.ts` / `route.helper.ts` 均不命中。
- 理由：`route.ts` 是 Next.js 路由入口约定，同级契约测试以 `route` 前缀命名才能与该入口
  建立**可验证的文件名绑定**；`foo.test.ts` 与路由入口无命名关联，
  若计入覆盖会引入新的假绿来源（与「宁可误报红」的保守原则相悖）。
- 备选方案（**未采用**）：把同级任意 `*.test.ts` 都算覆盖 —— 会让
  `src/app/api/x/helper.test.ts` 之类与路由无关的测试把路由「洗绿」，假绿风险高于假红。
- 自测用例 #30 锁定该取舍，主管如需改为更宽口径，可单点调整该用例与正则。

---

## 5. 任务④ 文档更新

### 5.1 `docs/INDEX.md`

- 脚本登记条目（第 186–187 行）：更新 `scripts/audit-api-test-coverage.mjs` 的判定口径描述
  （`route.test.ts` → `route*.test.ts` / `route*.spec.ts`，并注明仍不认父级共享 `__tests__`）、
  自测用例数 21 → **41**，并新增 `.github/workflows/api-test-coverage.yml` 登记行。
- 新增「R318 增量」小节，登记：口径变更事实、CI 门禁、审计实测值（196/177/19/90.3%）、
  自测 41 pass / 0 fail、索引一致性实测输出。
- **未**改动任何既有 R317/R316 段落的数字（历史快照不回改，符合仓内既有惯例）。

**索引一致性实测**：

```
$ node scripts/gen-docs-index.mjs --check ; echo exit=$?
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```

### 5.2 `CHANGELOG.md`

- **仅追加**一个 `## [未发布] / 2026-12-24（R318-C：API 契约测试覆盖审计工具口径修复 + CI 门禁接入）` 段落，
  置于文件顶部 `[未发布]` 区（未改写、未删除任何既有内容）。
- 登记内容：工具口径变更（`route.test.ts` → `route*.test.ts`）+ CI 门禁 workflow
  + 自测 41 例 / 41 pass / 0 fail + 审计实测值（196 路由 / 177 已覆盖 / 19 零测试 / 90.3%）。

### 5.3 `docs/API-ENDPOINTS.md` —— **无需改动**

理由：

1. 该文档统计的是**路由文件数与导出方法数**（实测口径：138 个路由文件 / 243 个导出方法，
   见文档第 913 行「本文档覆盖率 = 100%」），与「是否有契约测试」无关；
2. 本轮口径变更**只影响「已覆盖 / 零测试」的二分判定**，**不影响路由文件的发现集合**
   （`collectRouteFiles()` 未改，路由总数前后均为 196，其中后端 138、前端 58，与该文档的 138 完全一致）；
3. 该文档内**不含**任何契约测试覆盖率 / 零测试路由清单的表述（全文 grep
   `契约测试|contract test|audit-api-test-coverage|零测试` → 0 命中），
   无可同步的数字。

结论：**无需改动**。

---

## 6. 纪律自检表

| 任务书通用约束 | 自检结果 | 说明 |
| --- | --- | --- |
| 1. 禁止 `git add` / `git commit` / `git stash` / `git checkout --` / `git reset` | ✅ 未执行 | 全程零 git 写操作，仅只读 `git ls-files`（由 `gen-docs-index.mjs` 内部调用） |
| 2. 测试只跑路径限定，禁止全量 `vitest`；禁止全量 `tsc --noEmit` | ✅ 未跑 vitest / tsc | 本任务只跑 `node --test scripts/audit-api-test-coverage.test.mjs`（单文件、临时目录样本仓），未触碰任何 `vitest` 与 `tsc` |
| 3. 报告写到 `docs/reports/2026-12-24-R318-C-*.md` | ✅ | 本文件 `docs/reports/2026-12-24-R318-C-audit-tool-ci-gate.md` |
| 4. 不得删除已有测试用例来「消除失败」 | ✅ | 原 21 例全部保留；新增 20 例；`node --test` 41 pass / 0 fail，无失败被掩盖 |
| 5. 不得改动独占范围以外的文件 | ✅ | 改动文件仅：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`.github/workflows/api-test-coverage.yml`（新增）、`docs/INDEX.md`、`CHANGELOG.md`、本报告。**未触碰** `src/**`、`7zi-frontend/**`、`docs/API-ENDPOINTS.md`（无需改）、`docs/reports/` 下其它文件 |
| 6. 不得把断言改成更宽松的形式来消绿；不得用 `@ts-nocheck` / `@ts-ignore` / `any` | ✅ | 断言全部为严格等值/深等值；新增代码零 `@ts-ignore`、零 `@ts-nocheck`、零 `any`（脚本为 `.mjs`，不使用 TS） |
| 7. 不得删除任何生产代码或路由 | ✅ | 审计脚本为只读扫描器，未删任何扫描逻辑；`collectRouteFiles()` / `groupKey()` / 三种输出格式 / `parseArgs()` 全部保留 |
| 8. 保留已入库绿灯（4328 / 77 / 855 例） | ✅ | 未改任何 `src/**` 与 `7zi-frontend/**` 文件（除 `docs/` 与 `.github/`），三组用例数不受影响 |
| 9. 逐文件的前后用例数对比 | ✅ | §4.1（自测 21 → 41）；§2.3（审计 174/22 → 177/19） |
| 10. 报告中写清「实测命令 + 原始结论」 | ✅ | §2.3 / §4.2 / §5.1 均为原始命令输出贴附，无「应该没问题」类表述 |
| 11. B 任务修复须附五要素 | ⏭️ 不适用 | R318-C 非 B 任务，无实现层修复 |
| 12. 多种合理语义以向后兼容为原则 | ✅ | `SIBLING_TEST_FILE` 常量保留且语义未变（`route.test.ts`）；`via` 仍为 `'sibling-test-file'`；标准命名优先命中；`--check` 默认严格性不变；未实现 baseline 故不存在弱化路径 |

**额外自检**：

- 退出码语义 0/1/2 三档逐档锁定（自测 #37/#38/#39）；
- 报告 §3.3 已写明 CI job 现状必红属预期门禁效果；
- 后续建议（`--baseline`）已写入 §3.4，并明确要求**不得削弱默认 `--check`**。

---

## 7. 交付物清单

| 文件 | 动作 |
| --- | --- |
| `scripts/audit-api-test-coverage.mjs` | 修改（新增 `SIBLING_TEST_FILE_RE`，放宽同级判定；保留常量与退出码语义） |
| `scripts/audit-api-test-coverage.test.mjs` | 修改（21 → 41 例） |
| `.github/workflows/api-test-coverage.yml` | 新增 |
| `docs/INDEX.md` | 修改（登记 CI 门禁 + 口径变更 + R318 增量小节） |
| `CHANGELOG.md` | 修改（仅追加 `[未发布] / 2026-12-24` 段落） |
| `docs/API-ENDPOINTS.md` | **未改动**（口径变更不影响其路由统计，见 §5.3） |
| `docs/reports/2026-12-24-R318-C-audit-tool-ci-gate.md` | 新增（本报告） |
