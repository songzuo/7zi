# R338-C 报告：Vitest 层脚本单测接入 CI + QUALITY-GATES.md 增量更新

> 日期：2026-12-27
> 子代理：R338-C（深度 1/1）
> 允许改动范围：`.github/workflows/script-tests.yml`（新建）、`docs/QUALITY-GATES.md`（增量编辑）、本报告
> **未触碰**：`.github/workflows/ci.yml`（R338-B 独占）、`package.json`、`pnpm-lock.yaml`、任何 git 写操作

---

## 一、结论摘要

| 项 | 结果 |
| - | ---- |
| 新建独立 workflow `.github/workflows/script-tests.yml` | ✅ 完成，job `script-tests-vitest` 真正执行 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` |
| 硬门禁（无 `continue-on-error` / 无 `|| true`） | ✅ 全部 step 的 `continue-on-error` 均为 `None`（yaml 解析实测），`run` 块内无 `\|\| true` |
| 路径过滤 fail-safe | ✅ workflow 级 `paths:` + job 内 git diff 二次判定；**基线缺失 / diff 失败 / 判定不出 → 一律照跑**（实测三种 fail-safe 分支均输出正确） |
| `docs/QUALITY-GATES.md` 增量更新 | ✅ 只增不删既有章节；新增 §7.6.0「CI 执行位置」小节，修正过期表述 |
| 零新增依赖 | ✅ `package.json` / `pnpm-lock.yaml` 未改动（vitest 已在 devDependencies `^4.1.12`） |
| `gate-registry-check.cjs` | ✅ 仍 36 / 0，exit 0 |
| `gen-docs-index.mjs --check` | ✅ exit 0 |
| `yaml.safe_load` 解析新 workflow | ✅ 通过（job/step 清单见下） |
| 本地等价命令实测 | ✅ 22 passed / 22，exit 0 |

---

## 二、新增文件：`.github/workflows/script-tests.yml`

### 2.1 设计要点

| 设计 | 理由 |
| ---- | ---- |
| **独立 workflow，不改 `ci.yml`** | R338-B 独占 `.github/workflows/ci.yml`；并行编辑同一文件会冲突 |
| 触发：`push`（main/develop）+ `pull_request` + `workflow_dispatch` | 与仓库既有 workflow 口径一致；`workflow_dispatch` 作为「改完门禁立刻验一遍」的兜底入口 |
| `permissions: contents: read` | 最小权限（不需要写仓库） |
| `concurrency` + `cancel-in-progress: true` | 同 ref 新 push 自动取消旧 run，与 `ci.yml` 口径一致 |
| `actions/checkout@v4` + `fetch-depth: 0` | job 内要基于 git diff 判定变更范围；浅克隆拿不到基线 → 会走 fail-safe 分支恒跑（虽安全但浪费 runner），`depth 0` 让判定真正生效 |
| `actions/cache@v4` 缓存 `node_modules` | 与 `ci.yml` 既有写法一致 |
| `pnpm/action-setup@v4`（`package_json_file: package.json`）+ `actions/setup-node@v4`（node 22, `cache: pnpm`） | 仓库既有 workflow 的统一口径（T945-PNPM-SETUP）；Node 版本与 `ci.yml` 的 `NODE_VERSION: '22'` 一致 |
| `pnpm install --frozen-lockfile` | vitest 在 devDependencies，必须真实安装才能拿到 `node_modules/.bin/vitest` |
| `env.VITEST_TEST_FILES` 集中登记 Vitest 层文件清单 | 与 `scripts/run-quality-gates.mjs` 的 `VITEST_FILES` 同源；新增 Vitest 用例时两处都登记 |
| `set -euo pipefail` + 无 `\|\| true` | 退出码原样透传 → vitest 非 0 → job 红 |
| 汇总 step 用 `if: always()` | 红的时候也把现场写进 `$GITHUB_STEP_SUMMARY`，但**不影响**判红 |

### 2.2 路径过滤的 fail-safe 语义

两道过滤，**方向相反、都不会漏跑**：

1. **workflow 级 `paths:`**（push / PR）：只在**确定相关**时触发本 workflow。
   清单：`scripts/**`、`docs/ENVIRONMENT-VARIABLES.md`（被测脚本的对照文档）、`src/**`、`messages/**`、`tests/**`、`vitest.config.mts`、`package.json`、`pnpm-lock.yaml`、`.env*`、workflow 自身。
2. **job 内二次判定**（基于 git diff，PR 用 `base.sha`，push 用 `before`）：
   - `BASE` 为空 / 全零 → **照跑**
   - 基线 commit 不在本地（浅克隆 / force push） → **照跑**
   - `git diff` 失败或结果为空 → **照跑**
   - 变更命中相关路径 → **照跑**
   - 变更**不**命中 → **仍照跑**（fail-safe 优先于省 runner；`reason` 会写进 Step Summary 说明原因）

> 设计取舍说明：本任务书要求「判断不出来就当要跑」。这里把「判断出来了但不相关」也设成照跑 —— 因为 `vitest.config.mts` 的 `include` / `setupFiles`（`tests/setup.ts`）将来可能扩到别的路径，漏跑的代价（门禁静默失效）远高于多跑一次 9 秒的门禁。

### 2.3 yaml 解析实测（`python yaml.safe_load`）

```
name: Script Tests (Vitest)
JOB: script-tests-vitest | runs-on: ubuntu-latest | timeout: 15
  step 0 | actions/checkout@v4            | uses= actions/checkout@v4        | if= None                                        | id= None             | continue-on-error= None
  step 1 | 缓存 node_modules               | uses= actions/cache@v4           | if= None                                        | id= node-modules-cache| continue-on-error= None
  step 2 | 设置 pnpm                       | uses= pnpm/action-setup@v4       | if= None                                        | id= None             | continue-on-error= None
  step 3 | 设置 Node.js                    | uses= actions/setup-node@v4      | if= None                                        | id= None             | continue-on-error= None
  step 4 | 安装依赖                        | uses= None                       | if= steps.node-modules-cache.outputs.cache-hit != 'true' | id= None   | continue-on-error= None
     run: pnpm install --frozen-lockfile
  step 5 | 判断本次提交是否影响 Vitest 层  | uses= None                       | if= None                                        | id= scope            | continue-on-error= None
     run: echo "reason=$reason" >> "$GITHUB_OUTPUT"
  step 6 | 运行 Vitest 层脚本单测          | uses= None                       | if= steps.scope.outputs.run == 'true'          | id= None             | continue-on-error= None
     run: pnpm exec vitest run $VITEST_TEST_FILES
  step 7 | 汇总 Vitest 层脚本单测结果      | uses= None                       | if= always()                                    | id= None             | continue-on-error= None
     run: } >> "$GITHUB_STEP_SUMMARY"
```

→ **8 个 step，`continue-on-error` 全为 `None`（无一处允许失败），`run` 块内无 `|| true`。**

### 2.4 shell 语法实测

对 4 个 `run` 块逐一 `bash -n`：

```
安装依赖 -> bash -n: OK
判断本次提交是否影响 Vitest 层 -> bash -n: OK
运行 Vitest 层脚本单测 -> bash -n: OK
汇总 Vitest 层脚本单测结果 -> bash -n: OK
```

### 2.5 fail-safe 三分支实测

```bash
bash scope_test.sh 0000000000000000000000000000000000000000 HEAD
→ fail-safe: BASE empty
bash scope_test.sh deadbeef HEAD
→ fail-safe: base not local
bash scope_test.sh HEAD~1 HEAD
→ NOMATCH (still run=true fail-safe)
```

三种「判断不出来」的情形**全部落到 run=true（照跑）**，无一漏跑。

---

## 三、文档增量更新：`docs/QUALITY-GATES.md`

**只做增量编辑**：`git diff --stat` → `1 file changed, 328 insertions(+), 8 deletions(-)`。
所有既有章节（§1–§6、§8、附、收口复核清单）**均保留**，删除的 8 行都是被**就地替换**的旧表述（同一段落内改写），无章节被移除。

### 3.1 改动清单

| # | 位置 | 改动 |
| - | ---- | ---- |
| 1 | 文首「推荐入口」提示块 | **新增**：「✅ 第 14 道门禁（脚本单测层）已在 CI 中真正执行（R338 起）」+ 两个 workflow 的分工 |
| 2 | 一览表第 14 行 | **改写**：由 `node --test scripts/*.test.mjs` 的 node:test 子集 → 明确「两套执行器」：node:test 层 `node scripts/ci/run-script-tests.cjs`；Vitest 层 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` |
| 3 | 一览表第 15 行 | **改写**：`npx vitest run` → `pnpm exec vitest run`（与 CI 实际命令一致） |
| 4 | 一览表下方提示块 | **新增**：「第 14 道门禁已在 CI 中真正执行」的两条 job 路径 |
| 5 | §7.5 末尾 | **新增**一行：脚本单测层已整体接入 CI，不再依赖 `api-test-coverage.yml` 单独跑一个文件（**修正过期表述**） |
| 6 | §7.6 | **新增 §7.6.0「CI 执行位置」**：两套执行器分工表 + 各自的 CI 位置 + 硬门强度 + fail-safe 路径过滤说明 + 「统一执行器与磁盘实测同源（单点事实源）」 |
| 7 | §7.6 | **新增**警示框：两套执行器绝不能混用、**绝不能**用裸通配符 `node --test scripts/*.test.mjs`（含 `Cannot read properties of undefined (reading 'config')` 的成因说明） |
| 8 | §7.6 命令块 | **新增** `node scripts/ci/run-script-tests.cjs` / `--list` / `--check-only` 三个统一入口；显式清单由 15 个文件**补齐为磁盘实测的 22 个** |
| 9 | §7.6 期望结果 | **新增**「文件清单同理，不要写死，以 `--list` 当次输出为准（CI 用的就是它，不是本文档里的复制品）」 |
| 10 | §7.6「已知假红」 | **新增**：「✅ CI 里不会再出现这个假红」—— 两层各自硬门 |
| 11 | §7.6 排查 | **新增**分层排查指引（node:test 层 → `--list`；Vitest 层 → `gen-env-doc-table --check` 定位 catalog 漂移） |
| 12 | §7.7 CI 位置 | **改写（修正过期表述）**：原先「该门禁当前未接入 `.github/workflows/`」→ 区分「`--check` 校验仍未接入」与「**Vitest 层单测已由 R338-C 接入 CI**」 |
| 13 | §8 关键口径 | **新增**「统一执行器与磁盘实测同源（单点事实源）」小节：新增脚本单测时 node:test / Vitest 各自的登记位置（明确「都不要改成通配符」） |
| 14 | §8 关键口径 | **新增**「CI 执行位置」条目：两个 workflow、两个 job、都是硬门 |
| 15 | 收口复核清单 | **改写**脚本单测层一条：`npx vitest run` → `pnpm exec vitest run` + 补「绝不用裸通配符」 |

### 3.2 关键内容摘录（§7.6.0 新增表）

| 层 | 执行器 | CI 位置 | 命令 | 门禁强度 |
| - | ---- | -------- | ---- | -------- |
| **node:test 层** | Node 内置 `node --test` | `.github/workflows/ci.yml` → job `script-tests` | `node scripts/ci/run-script-tests.cjs`（退出码原样透传） | **硬门**：无 `continue-on-error` → 非 0 即 job 红 |
| **Vitest 层** | `vitest` | `.github/workflows/script-tests.yml` → job `script-tests-vitest` | `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` | **硬门**：无 `continue-on-error`、无 `\|\| true` → vitest 非 0 即 job 红 |

### 3.3 diff 摘要

```
 docs/QUALITY-GATES.md | 336 ++++++++++++++++++++++++++++++++++++++++++++++++--
 1 file changed, 328 insertions(+), 8 deletions(-)
```

（注意：该文件的 diff 相对于 **HEAD**，其中包含 R337 批次此前已有的未提交改动；本任务（R338-C）的增量是其子集 —— §7.6.0 新增小节、§7.6 命令块扩充、§7.7 CI 位置改写、§8 三处新增、一览表第 14/15 行改写、文首与提示块新增、§7.5 与收口清单各一处。）

---

## 四、验收自查（全部为本次实测输出，未编造）

### 4.1 `node scripts/ci/gate-registry-check.cjs` → 36 / 0，exit 0

```
Total continue-on-error lines found: 36

=== Summary ===
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0

✅ All continue-on-error occurrences are properly registered.
gate exit=0
```

> 新 workflow **不在**统计内的原因：`gate-registry-check.cjs` 只登记 `continue-on-error` 条目；本 workflow 无任何 `continue-on-error` → 不需要登记，也未引入漂移。

### 4.2 `node scripts/gen-docs-index.mjs --check` → exit 0

```
✓ docs/INDEX.md 自动区块与磁盘现状一致
docs-index exit=0
```

### 4.3 `python yaml.safe_load` 解析新 workflow → 见 §2.3（8 steps，无 `continue-on-error`）。

### 4.4 本地等价命令实测（把 workflow 里 vitest 那步的命令原样跑一遍）

```bash
export VITEST_TEST_FILES='scripts/gen-env-doc-table.test.mjs'
set -euo pipefail
pnpm exec vitest --version
pnpm exec vitest run $VITEST_TEST_FILES
```

输出：

```
vitest/4.1.12 linux-x64 node-v22.22.1

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ scripts/gen-env-doc-table.test.mjs (22 tests) 1444ms
     ✓ --write 能把表格写进临时副本，随后 --check 通过 381ms

 Test Files  1 passed (1)
      Tests  22 passed (22)
   Start at  12:26:17
   Duration  6.94s (transform 1.06s, setup 1.75s, import 232ms, tests 1.44s, environment 2.88s)

EXIT=0
```

补充实测（同一文件的 `npx` 等价写法）：

```
 ✓ scripts/gen-env-doc-table.test.mjs (22 tests) 995ms
 Test Files  1 passed (1)
      Tests  22 passed (22)
   Duration  8.81s
EXIT=0
```

### 4.5 node:test 层分层实测（`node scripts/ci/run-script-tests.cjs --list`）

```
✅ 清单自检通过：磁盘文件已实测分层，node:test 层无 Vitest 文件混入。

node:test 层（22 个，CI 强制执行）：
  - scripts/analyze-docker-context.test.mjs
  - scripts/audit-api-test-coverage.test.mjs
  ... (共 22 个)
  - scripts/type-check-tests.test.mjs

Vitest 层（1 个，走 npx vitest run，**不得**用 node --test 跑）：
  - scripts/gen-env-doc-table.test.mjs
```

> 这份实测清单**已同步回文档** §7.6（原先文档里的显式清单只有 15 个文件，已过期）。

### 4.6 其它

- `node scripts/gen-env-doc-table.mjs --check` → exit 0（「✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（294 个变量 / 20 组）」）。
- `git status` 确认：`package.json` / `pnpm-lock.yaml` / `.github/workflows/ci.yml` **不在**本次改动范围内（`ci.yml` 的 M 状态来自 R338-B 的在制品，未被本任务触碰）。
- 未执行任何 `git commit / add / reset / clean / checkout --`。

---

## 五、遗留与建议（不影响本次交付）

1. **`VITEST_TEST_FILES` 有两处副本**：`.github/workflows/script-tests.yml` 的 `env` 与 `scripts/run-quality-gates.mjs` 的 `VITEST_FILES`。当前只有一个文件，暂无漂移风险；但**将来新增第二个 Vitest 层脚本单测时，两处都要改**，否则 CI 漏跑。建议后续（R338 之后）把该清单也下沉到 `scripts/ci/` 下的单一 JSON 清单，由 workflow 与执行器共同读取 —— 本次**未做**（超出允许改动范围：不允许改 `scripts/`）。
2. **`.github/workflows/script-tests.yml` 尚未在 GitHub 上真实跑过**：本次只做了本地等价命令实测 + yaml 解析 + shell 语法 + fail-safe 分支实测。首次 push 后建议看一眼该 workflow 的首次 run 结论（应绿）。
3. **`gen-env-doc-table.mjs --check` 本身仍未接入 CI**（本任务书范围外，且该文件的校验语义在 §7.7 已明确标注为「必须本地/收口前手动跑」）。如需接入，可另开任务加到本 workflow 或 `ci.yml` 的 `contract-check` job。
4. **node:test 层（22 文件 / 299+ 用例）在 CI 中耗时较长**（本地约 40s，CI 更慢），`ci.yml` 的 `script-tests` job timeout 为 15 分钟 —— 由 R338-B 负责，本任务未触碰。

---

## 六、允许改动范围核对

| 文件 | 状态 |
| ---- | ---- |
| `.github/workflows/script-tests.yml` | ✅ **新建** |
| `docs/QUALITY-GATES.md` | ✅ 增量编辑（+328 / -8，无章节删除） |
| `docs/reports/2026-12-27-R338-C-vitest-ci-and-docs.md` | ✅ 新建（本文件） |
| 其它任何文件 | ❌ 未改动 |
