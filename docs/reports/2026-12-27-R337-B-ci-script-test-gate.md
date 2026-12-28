# R337-B｜把「脚本单测层」（质量门禁第 14 道）接进 CI

- **日期**：2026-12-27
- **执行者**：R337-B
- **范围**：`.github/workflows/ci.yml`（新增 job）、`scripts/ci/run-script-tests.cjs`（新建）、本报告
- **目标**：让第 14 道质量门禁「脚本单测层」**由 CI 强制执行**，消灭"全靠人工跑"的静默漂移

---

## 0. 结论速览

| 项 | 结果 |
|---|---|
| 新增 CI job | `script-tests`（name: `脚本单测层 (node:test)`），**硬门，无 continue-on-error** |
| 新增脚本 | `scripts/ci/run-script-tests.cjs`（零新增依赖，仅 Node 内置模块） |
| node:test 层 | 22 个文件 / 402 个用例，本地**全绿**，耗时 38–63s |
| Vitest 层 | 1 个文件（`scripts/gen-env-doc-table.test.mjs`），**已确认排除**，未误纳 |
| 门禁注册表 | 改动前后均 **Registered: 36 / Unregistered: 0**，零漂移 |
| `git commit/add/reset/clean` | **未执行**（遵守铁律） |

---

## 1. 文件 API 判定清单（任务第 1 步）

判定方法：**逐行匹配行首的真实 `import ... from '...'` / `require('...')` 语句**，
检查模块名是否为 `node:test` 或 `vitest`。

> ⚠️ **踩坑记录**：最初用"整份源码裸正则"判定，结果把
> `scripts/audit-api-test-coverage.test.mjs` **误判成 vitest**。
> 原因：它的**夹具字符串**里大量出现 `'import { test } from "vitest";'`
> （用来模拟"某个 API 路由写了 vitest 用例"），裸正则把夹具当成了依赖。
> 修正后只认行首语句，判定结果稳定。

### 1.1 node:test 层（CI 强制执行，22 个）

| # | 文件 | 判定依据 |
|---|---|---|
| 1 | `scripts/analyze-docker-context.test.mjs` | `node:test` |
| 2 | `scripts/audit-api-test-coverage.test.mjs` | `node:test`（夹具含 vitest 字符串，但**无** vitest 依赖） |
| 3 | `scripts/check-bundle-size.test.mjs` | `node:test` |
| 4 | `scripts/check-enum-param.test.mjs` | `node:test` |
| 5 | `scripts/check-env-example.test.mjs` | `node:test` |
| 6 | `scripts/check-i18n-keys.test.mjs` | `node:test` |
| 7 | `scripts/check-image-loading.test.mjs` | `node:test` |
| 8 | `scripts/check-numeric-parse.test.mjs` | `node:test` |
| 9 | `scripts/dev-task-health-summary.test.mjs` | `node:test` |
| 10 | `scripts/env-scan-catalog.test.mjs` | `node:test` |
| 11 | `scripts/gen-docs-index.test.mjs` | `node:test` |
| 12 | `scripts/generate-env-examples.test.mjs` | `node:test` |
| 13 | `scripts/generate-openapi-paths.test.mjs` | `node:test` |
| 14 | `scripts/openapi-lint.test.mjs` | `node:test` |
| 15 | `scripts/openapi-sync.test.mjs` | `node:test` |
| 16 | `scripts/performance-audit.test.mjs` | `node:test`（R337-A 并行产出，动态分层自动纳入） |
| 17 | `scripts/run-quality-gates.test.mjs` | `node:test`（R337-C 并行产出，动态分层自动纳入） |
| 18 | `scripts/strip-standalone-env.test.mjs` | `node:test` |
| 19 | `scripts/type-check-tests.test.mjs` | `node:test` |
| 20 | `scripts/ci/gate-registry-check.test.cjs` | `node:test`（CommonJS `require('node:test')`） |
| 21 | `scripts/ci/generate-registry-md.test.cjs` | `node:test` |
| 22 | `scripts/ci/generate-registry.test.cjs` | `node:test` |

> 编号 16 / 17 是本任务执行期间由并行 worker（R337-A / R337-C）新增的文件。
> 详见 §5「与并行 worker 的关系」。

### 1.2 Vitest 层（**不得**用 node --test 跑，1 个）

| 文件 | 判定依据 |
|---|---|
| `scripts/gen-env-doc-table.test.mjs` | `import { describe, it, expect } from 'vitest'` |

**实测证据**：

```
$ node --test scripts/gen-env-doc-table.test.mjs
✖ 内部错误：TypeError: Cannot read properties of undefined (reading 'config')
    at initSuite (node_modules/@vitest/runner/dist/index.js:139:20)
    → not ok / ERR_TEST_FAILURE

$ npx vitest run scripts/gen-env-doc-table.test.mjs
✓ scripts/gen-env-doc-table.test.mjs (8.17s) — 22 passed
```

即：`node --test` 跑它 → **假红**（@vitest/runner 的 `initSuite` 拿不到 `runner.config`）；
走 Vitest → 22 例全绿。**裸通配符 `node --test scripts/*.test.mjs` 必然翻车。**

---

## 2. CI 写法与理由（任务第 2 步）

### 2.1 为什么不用「手写文件清单」

最初的实现是维护一份 `NODE_TEST_FILES` 常量清单。评估后**放弃**，改用
**实测推导（dynamic classification）**，理由有三：

1. **手写清单会漏登记** → 新增的 node:test 用例永远不被 CI 跑 → 静默漂移，
   正是本任务要消灭的东西。
2. **手写清单会与并行 worker 打架** → R337-C 在 `scripts/run-quality-gates.mjs` 里
   也维护了一份 `NODE_TEST_FILES`，同一事实源写两遍，迟早不一致。
3. **手写清单容易把 Vitest 用例误登记进来** → node --test 假红。

"用哪套 API" 本来就是**可以从源码可靠判定**的事实，所以不人肉维护，直接判定。
判定逻辑只看行首 import/require，且 Vitest 与 node:test 互斥，
**结构上不可能把 Vitest 文件误纳进 node:test 层**。

### 2.2 `scripts/ci/run-script-tests.cjs` 的四道防线

| 防线 | 触发条件 | 行为 |
|---|---|---|
| ① 无法判定归属层 | 文件既不 import `node:test` 也不 import `vitest` | **红灯退出（exit 1）**，不跑测 |
| ② 混用两套 API | 同时 import 两者 | **红灯退出**，提示拆分文件 |
| ③ 空层保护 | node:test 层推导结果为空 | **红灯退出**，拒绝"零文件全绿"的假绿 |
| ④ Vitest 校验 | `VITEST_FILES` 登记项实际不是 Vitest 用例 | **红灯退出** |

退出码语义：`0` 全绿 / `1` 清单自检失败（不跑测）/ `2` 环境错误 / 其它 = `node --test` 原始退出码。

### 2.3 新增 CI job

```yaml
  script-tests:
    name: 脚本单测层 (node:test)
    runs-on: ubuntu-latest
    timeout-minutes: 15
    needs: [setup]
    if: inputs.skip_tests != true
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0          # 路径过滤要 git diff 比基线，需完整历史
      - name: 判断本次提交是否影响脚本单测层
        id: scope
        run: | ... 见 §2.4 ...
      - name: 缓存 node_modules
        uses: actions/cache@v4
        id: node-modules-cache
        ...
      - name: 设置 pnpm
        uses: pnpm/action-setup@v4
        with: { package_json_file: package.json }
      - name: 设置 Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'
          cache-dependency-path: pnpm-lock.yaml
      - name: 安装依赖
        if: steps.scope.outputs.run == 'true' && steps.node-modules-cache.outputs.cache-hit != 'true'
        run: pnpm install --frozen-lockfile
      - name: 脚本单测层清单自检（分层 + 防 Vitest 混入）
        if: steps.scope.outputs.run == 'true'
        run: node scripts/ci/run-script-tests.cjs --check-only
      - name: 运行脚本单测层 (node:test)
        if: steps.scope.outputs.run == 'true'
        run: node scripts/ci/run-script-tests.cjs
```

**设计要点**

- **timeout-minutes: 15** —— 本地实测 38–63s（主管实测裸 glob 约 56s）。留 15 分钟是因为
  `scripts/type-check-tests.test.mjs` 会起**真实 tsc**，`scripts/audit-api-test-coverage.test.mjs`
  会解析**全仓 API 路由**，CI runner 显著慢于本机。
- **依赖安装是必需的，不是可选加速**：
  - `scripts/type-check-tests.test.mjs` → 需要 `node_modules/typescript` 真实安装
  - `scripts/openapi-sync.test.mjs` → 需要 `node_modules/js-yaml`
  - `scripts/generate-openapi-paths.test.mjs` → 需要 `node_modules` 与 `src/` 软链
- **无 `continue-on-error`** —— 遵守铁律。脚本单测是"自己写的检查工具"的自测，
  它们坏了 = 质量门禁在裸奔，必须红。
- **两段式执行**：`--check-only`（分层自检）先跑，用例后跑。
  分类层出问题时立刻红，不必等 40s 跑完才发现。

### 2.4 路径过滤（fail-safe）

```
RELEVANT='^(scripts/|7zi-frontend/|\.github/workflows/|CI-GATE-REGISTRY\.json$|package\.json$|pnpm-lock\.yaml$|src/|docs/api/|messages/|\.env)'
```

用 `git diff --name-only "$BASE" "$HEAD_SHA"` 计算变更文件，命中才跑。

**三重 fallback，任一触发都"照跑"（绝不漏跑）**：

1. 基线 SHA 为空或全 0（新分支首次推送）→ 照跑
2. `git cat-file -e "$BASE^{commit}"` 失败（force push / 浅克隆 / 已 GC）→ 照跑
3. `git diff` 输出为空（无法取得变更列表）→ 照跑

> **⚠️ 顺带发现的仓库既有缺陷（非本任务引入，未擅自修改）**：
> `setup` job 计算了 `changes` 变量，但**没有 `outputs:` 块**，
> 所以 `needs.setup.outputs.changes` 恒为空字符串 —— `.github/workflows/ci.yml:1213`
> 那处引用其实是失效的。本 job **不依赖**该引用，自行用 `git diff` 计算。

### 2.5 插入位置（关键：注册表按行号匹配）

`scripts/ci/gate-registry-check.cjs` 用 **workflow 文件名 + 行号** 定位
`continue-on-error` 条目（`WORKFLOW_LINES[workflow][line]`）。
因此**新增行必须全部位于已登记行号之后**，否则行号漂移 → 注册表零漂移门禁变红。

已登记的 `continue-on-error: true` 最大行号 = **978**。
本 job 插在 **line 1004 之后**（`test-nested-frontend` 之后、`summary` 之前），
`summary` job 的 `needs` 与汇总表改动也都在 978 行之后 → **行号零漂移**。

---

## 3. 本地实测输出

### 3.1 分层自检

```
$ node scripts/ci/run-script-tests.cjs --check-only
✅ 清单自检通过：磁盘文件已实测分层，node:test 层无 Vitest 文件混入。

=== 脚本单测层分层清单 ===

node:test 层（22 个，CI 强制执行）：
  - scripts/analyze-docker-context.test.mjs
  - scripts/audit-api-test-coverage.test.mjs
  - scripts/check-bundle-size.test.mjs
  - scripts/check-enum-param.test.mjs
  - scripts/check-env-example.test.mjs
  - scripts/check-i18n-keys.test.mjs
  - scripts/check-image-loading.test.mjs
  - scripts/check-numeric-parse.test.mjs
  - scripts/dev-task-health-summary.test.mjs
  - scripts/env-scan-catalog.test.mjs
  - scripts/gen-docs-index.test.mjs
  - scripts/generate-env-examples.test.mjs
  - scripts/generate-openapi-paths.test.mjs
  - scripts/openapi-lint.test.mjs
  - scripts/openapi-sync.test.mjs
  - scripts/performance-audit.test.mjs
  - scripts/run-quality-gates.test.mjs
  - scripts/strip-standalone-env.test.mjs
  - scripts/type-check-tests.test.mjs
  - scripts/ci/gate-registry-check.test.cjs
  - scripts/ci/generate-registry-md.test.cjs
  - scripts/ci/generate-registry.test.cjs

Vitest 层（1 个，走 npx vitest run，**不得**用 node --test 跑）：
  - scripts/gen-env-doc-table.test.mjs
```

### 3.2 全量跑测

```
$ time node scripts/ci/run-script-tests.cjs
...
# tests 402
# pass 402
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 62785

real	0m63s
```

**22 个文件 / 402 个用例全绿**，耗时 **63s**（复跑区间 38–63s，随机器负载浮动）。

> 注：主管此前实测的"314/315"是当时磁盘上的文件数；本任务执行期间
> R337-A / R337-C 并行新增了 2 个测试文件，故现为 402 例。
> 用例数以实测 **402** 为准（`node scripts/ci/run-script-tests.cjs` 复跑两次一致）。

### 3.3 失败路径验证（退出码透传）

```
$ cat > scripts/__tmp_fail.test.mjs <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
test('故意失败', () => { assert.equal(1, 2); });
EOF
$ node scripts/ci/run-script-tests.cjs
✖ 故意失败
# fail 1
EXIT=1        ← 退出码正确透传，CI job 会红
```

### 3.4 Vitest 排除验证

```
$ cat > scripts/__tmp_vitest.test.mjs <<'EOF'
import { describe, it, expect } from 'vitest';
EOF
$ node scripts/ci/run-script-tests.cjs --check-only
✅ 清单自检通过：… node:test 层无 Vitest 文件混入。
   → 该文件被归入 Vitest 层，未进入 node --test
EXIT=0
```

### 3.5 漂移检测验证

| 场景 | 期望 | 实测 |
|---|---|---|
| 新增 Vitest 用例 | 归入 Vitest 层，不进 node:test | ✅ EXIT=0，分层正确 |
| 新增无法判定的文件（不 import 任何测试 API） | 红灯退出 | ✅ EXIT=1，报"无法判定归属层" |
| 新增混用两套 API 的文件 | 红灯退出 | ✅ EXIT=1，报"同时混用了 node:test 与 vitest API" |
| 用例失败 | 退出码透传 | ✅ EXIT=1 |

### 3.6 路径过滤逻辑本地验证

```
✅ scripts 改动 → run=true          ✅ src 路由 → run=true
✅ scripts/ci 改动 → run=true        ✅ docs/api/openapi.yaml → run=true
✅ CI 配置 → run=true                ✅ messages/en.json → run=true
✅ 门禁注册表 → run=true             ✅ .env.example → run=true
✅ package.json → run=true           ✅ pnpm-lock.yaml → run=true
✅ 7zi-frontend/ → run=true
❌ 纯文档 docs/reports/xxx.md → run=false
❌ README.md → run=false
❌ LICENSE → run=false
❌ .gitignore → run=false
```

fallback 验证：
```
BASE2=0000...000 → run=true (无基线→照跑)
BASE3=deadbeef... → run=true (基线不可用→照跑)
CHANGES=""       → run=true (无法取得变更列表→照跑)
```

---

## 4. 门禁注册表前后对比

```
$ node scripts/ci/gate-registry-check.cjs
✅ 门禁注册表检查通过
   Registered:   36
   Unregistered: 0
   总计:         36
```

**改动前后完全一致（36 / 0），零漂移。**

保障机制：
- 新增 job 全部位于 line 1004 之后；
- 已登记的 `continue-on-error: true` 最大行号 978 **未被触碰**；
- `summary` job 的 `needs` 增补 `script-tests` 与汇总表增行，都在 978 行之后；
- diff 校验：本次对 `ci.yml` 的改动**只有新增行**（`git diff | grep '^-'` 除 `---` 外为空），
  唯一例外是 `summary` 的 `needs:` 列表内联改写（同行内替换，**不改变行号**）。

---

## 5. 与并行 worker 的关系（重要）

本任务执行期间，工作区有并行 worker 产出：

- **R337-A** 新增 `scripts/performance-audit.test.mjs` + `scripts/performance-audit.mjs`
- **R337-C** 新增 `scripts/run-quality-gates.test.mjs` + `scripts/run-quality-gates.mjs`
  （后者内含另一份 `NODE_TEST_FILES` / `VITEST_FILES` 清单）

**冲突已规避**：因为本脚本采用**动态实测分层**而非手写清单，
这两个新文件**自动被纳入** node:test 层，无需我改任何清单，
也不会与 R337-C 的清单产生"同一事实源写两遍"的同步负担。

**遗留建议**（不在本任务授权范围，留给主管裁决）：
`scripts/run-quality-gates.mjs`（R337-C）与 `scripts/ci/run-script-tests.cjs`（本任务）
在"node:test 层清单"这件事上存在**概念重叠**。若两者最终都进主干，
建议由主管裁定：要么让 `run-quality-gates.mjs` 复用本脚本的分层能力，
要么保留两者但明确"分层判定"的唯一事实源归属。

---

## 6. 遗留风险

1. **CI runner 环境差异（最大风险）**
   - 本地 38–63s 是"本机 + 已有 node_modules"；CI 是冷 runner + 全量 `pnpm install`，
     实际耗时可能 **2–5 分钟**（15 分钟超时留了充足余量）。
   - `scripts/type-check-tests.test.mjs` 起**真实 tsc**，内存/CPU 敏感的 runner
     可能比本机慢很多。
   - `scripts/generate-openapi-paths.test.mjs` 依赖 `src/` 软链，
     checkout 出来的权限/软链行为与本机可能不同。
   - `scripts/check-bundle-size.test.mjs` 若依赖构建产物，则**依赖安装顺序**需留意
     （当前实现不依赖预构建产物，暂不受影响）。

2. **`node_modules/typescript` / `js-yaml` 是硬依赖**
   若哪天 `pnpm install --frozen-lockfile` 因 lockfile 与 package.json 不同步而失败，
   本 job 会红且原因与"脚本单测"本身无关 —— 排查时需注意区分。

3. **Vitest 层目前仍无 CI 覆盖**
   `scripts/gen-env-doc-table.test.mjs`（22 例）**没有任何 workflow 跑它**
   （`grep -rn vitest .github/` 无命中）。本任务按授权只做 node:test 层，
   该文件仍靠人工跑。**建议后续补一个 Vitest job**（本仓库 devDependencies 里
   **没有 vitest**，需先加依赖）。这是门禁第 14 道的剩余缺口。

4. **路径过滤的判定边界**
   `RELEVANT` 正则覆盖了当前被测脚本读取的真实仓内输入。
   若将来某个脚本开始读取**新的**仓内路径（例如 `config/`、`data/`），
   必须同步扩充该正则，否则该类改动会**被过滤掉而不跑测**。
   → 缓解：脚本单测本身是**动态纳入**的（新文件自动进层），
   但"被测脚本依赖的仓内输入"这一层是人工维护的，存在漂移风险。

5. **基线 SHA 在 force push 后可能失效**
   已用 `git cat-file -e` + fallback 覆盖，但 force push 后 diff 基准会是旧提交，
   可能导致过滤范围偏大（多跑）而非漏跑 —— 这是安全的方向。

6. **未提交**
   遵守铁律，**未执行** `git commit` / `git add` / `git checkout --` / `git reset` / `git clean`。
   本次改动均为**工作区未提交状态**，需主管审阅后自行提交。

---

## 7. 改动清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `.github/workflows/ci.yml` | 修改 | 新增 `script-tests` job（硬门）；`summary` 的 `needs` 增补 `script-tests`；汇总表增一行 |
| `scripts/ci/run-script-tests.cjs` | **新建** | node:test 层 CI 入口：动态分层 + 4 道防漂移自检 + 退出码透传 |
| `docs/reports/2026-12-27-R337-B-ci-script-test-gate.md` | **新建** | 本报告 |
| `CI-GATE-REGISTRY.json` | **未改动** | 新增 job 未引入 `continue-on-error`，注册表零漂移，无需改 |

`ci.yml` diff 摘要：新增 ~120 行，**删除 0 行**（`summary.needs` 为同行内联替换，不改行号）。
