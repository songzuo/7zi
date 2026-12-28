# R337-C 质量门禁统一执行器（`scripts/run-quality-gates.mjs`）

- **日期**：2026-12-27
- **执行者**：R337-C 子代理
- **范围**：新建 `scripts/run-quality-gates.mjs`（统一门禁执行器）+ `scripts/run-quality-gates.test.mjs`（自测）；增量更新 `docs/QUALITY-GATES.md`；本报告。
- **不涉及**：任何 `src/`、`7zi-frontend/`、既有 `scripts/*.mjs`、CI workflow、CHANGELOG、docs/INDEX.md 的改动。

---

## 1. 背景与目标

`docs/QUALITY-GATES.md` 定义了 **15 道质量门禁**，但此前**没有任何统一入口**：

- 每次收口要手工逐条敲 15 个命令，漏跑无从察觉；
- 各门禁的命令口径散落在手册正文各处（§1️⃣–§7.7），同一门禁在不同章节的写法不完全一致；
- 「脚本单测层」存在 **node:test / Vitest API 混用**的陷阱：手册一览表第 14 行写的 `node --test scripts/*.test.mjs` 通配符会把 Vitest 用例（`scripts/gen-env-doc-table.test.mjs`）卷进来，产生**已知假红**。

本轮目标：把门禁收敛成一份**声明式清单 + 单一执行入口**，让「跑全部门禁」变成一条命令，且**不假装通过**（需要构建 / 大内存 / 人工的门禁一律显式标注 SKIP + 原因）。

---

## 2. 设计说明

### 2.1 清单结构

`GATES` 是一个**声明式数组**，每项字段：

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | string | 机器可读标识，`--only` 用它；规范 `^[a-z0-9-]+$` |
| `title` | string | 中文标题 |
| `section` | string | 追溯到手册章节（§1️⃣…§7.7），保证「手册改了门禁能找回执行器」 |
| `argv` | string[] \| () => string[] | 命令参数数组；**不用 shell**（`spawn` + `shell:false`），避免引号/转义问题 |
| `expectExit` | number | 期望退出码（全部为 0） |
| `timeout` | number | 该门禁的**独立**超时（秒） |
| `requires` | enum | `none` / `build` / `memory` / `manual` —— 外部环境要求 |
| `default` | boolean | 是否纳入默认「安全子集」 |
| `skipReason` | string | 被跳过时的原因说明（**不得假装通过**） |

`argv` 用函数形式是为了运行时探测 `node_modules/.bin/`（存在则直接用本地二进制，避免 `npx` 的网络解析开销与不确定性）。

### 2.2 执行语义

- **单道失败不中断其余**：门禁依次执行，全部跑完后统一汇总；只要有失败 → 退出码 1。
- **每道门禁独立超时**：`setTimeout` + `SIGKILL`；超时按**失败**计入并标注「超时（>Ns）」。子进程以 `detached: true` 启动（自成进程组），超时用 `process.kill(-pid)` **整组杀** —— vitest / tsc 会 fork 子进程，只杀父进程会留孤儿进程占内存。
- **跳过 ≠ 通过**：`requires ≠ none` 的门禁在默认模式下被跳过，输出里显示 `SKIP` + 原因；`build` / `manual` 类在**任何**模式下都跳过（执行器不代跑 `npm run build`，仓库内也没有零直测扫描脚本）。
- **`memory` 类在 `--all` / `--only` 下会尝试执行**：OOM / 被 kill 会**如实计入失败**，而不是悄悄跳过。

### 2.3 脚本单测层：node:test 与 Vitest 分家

这是本轮最关键的口径修正。

| 门禁 id | 命令形态 | 说明 |
| -------- | -------- | ---- |
| `script-units-node` | `node --test <显式文件1> <显式文件2> ...` | **21 个文件逐个列出**，绝不用 `scripts/*.test.mjs` 通配符 |
| `script-units-vitest` | `vitest run scripts/gen-env-doc-table.test.mjs` | Vitest API 用例必须走 `vitest run` |

原因：`gen-env-doc-table.test.mjs` 用的是 vitest API（`describe/it/expect`），被 node:test 加载时 `@vitest/runner` 的 `initSuite` 拿不到 `runner.config`，抛 `TypeError: Cannot read properties of undefined (reading 'config')` → **假红**。主管实测 `node --test scripts/*.test.mjs` = 315 用例 / 314 通过 / **1 失败**，那 1 个失败正是此文件，属**口径缺陷而非源码 bug**。

该约束由 `scripts/run-quality-gates.test.mjs` 的**回归断言**守住（见 §5）。

### 2.4 清单内容（17 条）

| # | id | 标题 | requires | 默认 | 超时 |
| - | -- | ---- | -------- | ---- | ---- |
| 1 | `type-check` | 类型检查（tsc --noEmit） | `memory` | ✗ | 600 |
| 2 | `circular-deps` | 循环依赖（madge --circular） | `none` | ✓ | 600 |
| 3 | `lint` | lint（eslint src） | `none` | ✓ | 900 |
| 4 | `unit-tests` | 单元测试全量（vitest run） | `memory` | ✗ | 1800 |
| 5 | `bundle-size` | bundle size（三档阈值） | `build` | ✗ | 300 |
| 6 | `zero-direct-test` | 零直测选点（v3 口径） | `manual` | ✗ | 60 |
| 7 | `env-example-consistency` | 环境变量示例一致性 | `none` | ✓ | 180 |
| 8 | `env-examples-generated` | 环境变量示例生成物同步 | `none` | ✓ | 180 |
| 9 | `env-doc-table` | 环境变量总表同步 | `none` | ✓ | 180 |
| 10 | `openapi-paths-generator` | OpenAPI 路径生成器自洽 | `none` | ✓ | 180 |
| 11 | `openapi-lint` | OpenAPI 规范 lint | `none` | ✓ | 180 |
| 12 | `openapi-sync` | OpenAPI 契约同步 | `none` | ✓ | 180 |
| 13 | `ci-gate-registry` | CI 门禁注册表零漂移 | `none` | ✓ | 180 |
| 14 | `docs-index` | 文档索引一致性 | `none` | ✓ | 180 |
| 15 | `api-test-coverage` | API 路由契约测试覆盖 | `none` | ✓ | 300 |
| 16 | `script-units-node` | 脚本单测层 · node:test 子集 | `none` | ✓ | 900 |
| 17 | `script-units-vitest` | 脚本单测层 · Vitest 子集 | `none` | ✓ | 600 |

（清单实际含 17 条 id；`--list` 输出中 node:test / Vitest 两层测试文件清单另行列出。）

---

## 3. 命令与参数表

```bash
node scripts/run-quality-gates.mjs                # 默认跑「安全子集」
node scripts/run-quality-gates.mjs --all          # 跑全部（含需构建 / 大内存 / 需人工的）
node scripts/run-quality-gates.mjs --only a,b,c   # 只跑指定门禁（逗号分隔）
node scripts/run-quality-gates.mjs --list         # 只列清单，不执行
node scripts/run-quality-gates.mjs --json         # 机器可读汇总（stdout 为纯 JSON）
node scripts/run-quality-gates.mjs --timeout 120  # 全局超时覆盖（秒）
node scripts/run-quality-gates.mjs --help
```

| 参数 | 语义 |
| ---- | ---- |
| （无） | 默认安全子集 = 所有 `requires === 'none'` 的门禁（本机实测 **13** 道） |
| `--all` | 全部 17 条 id；`memory` 类会尝试执行 |
| `--only <id[,id]>` | 精确挑选；未知 id → **exit 2** |
| `--list` | 只列清单（id / 标题 / 默认与否 / 跳过原因 + 两层测试文件清单）；与 `--json` 同用输出 JSON 清单 |
| `--json` | stdout 输出纯 JSON 汇总 |
| `--timeout <秒>` | 正整数，覆盖所有门禁 timeout |

### 退出码

| 码 | 含义 |
| -- | ---- |
| `0` | 全部通过（跳过的门禁不计失败，但会标注 SKIP + 原因） |
| `1` | 至少一道门禁失败或超时 |
| `2` | 参数错误（未知参数 / 未知 gate id / 非法 `--timeout` / `--only` 缺值） |

---

## 4. 本地实测输出

### 4.1 默认安全子集（2026-12-27，本机 4 核 / 7.8GiB）

```
$ node scripts/run-quality-gates.mjs
exit=0

质量门禁执行器（R337-C）— 2026-12-27T03:00:04.283Z
模式：默认安全子集

门禁 id                    状态    耗时        标题                                 说明
--------------------------------------------------------------------------------------------------
circular-deps            PASS  105.2s    循环依赖（madge --circular）
lint                     PASS  227.7s    lint（eslint src，errors=0 / warnings≤6）
env-example-consistency  PASS  1.1s      环境变量示例一致性（check-env-example）
env-examples-generated   PASS  824ms     环境变量示例生成物同步（generate-env-examples --check）
env-doc-table            PASS  138ms     环境变量总表同步（gen-env-doc-table --check）
openapi-paths-generator  PASS  635ms     OpenAPI 路径生成器自洽（generate-openapi-paths --check）
openapi-lint             PASS  449ms     OpenAPI 规范 lint（openapi-lint --strict）
openapi-sync             PASS  555ms     OpenAPI 契约同步（openapi-sync --strict）
ci-gate-registry         PASS  263ms     CI 门禁注册表零漂移（gate-registry-check）
docs-index               PASS  503ms     文档索引一致性（gen-docs-index --check）
api-test-coverage        PASS  3.6s      API 路由契约测试覆盖（audit-api-test-coverage --check）
script-units-node        PASS  62.4s     脚本单测层 · node:test 子集（显式文件清单）
script-units-vitest      PASS  11.0s     脚本单测层 · Vitest 子集（vitest run）

失败摘要：
（无失败门禁）

汇总：共 13 道，通过 13，失败 0，跳过 0
```

**结论：默认安全子集 13/13 全绿，退出码 0。** 独立复跑两次结果一致（第一次 2026-12-27T02:47Z，13/13 全绿；第二次 03:00Z，13/13 全绿），说明结果可复现、非偶绿。

### 4.2 参数错误路径（退出码 2）

```
$ node scripts/run-quality-gates.mjs --nope
参数错误：未知参数：--nope
…（打印 usage）…
exit=2

$ node scripts/run-quality-gates.mjs --only no-such-gate
参数错误：未知 gate id：no-such-gate（可用：type-check, circular-deps, lint, unit-tests, bundle-size, zero-direct-test, env-example-consistency, env-examples-generated, env-doc-table, openapi-paths-generator, openapi-lint, openapi-sync, ci-gate-registry, docs-index, api-test-coverage, script-units-node, script-units-vitest）
exit=2

$ node scripts/run-quality-gates.mjs --timeout abc
参数错误：--timeout 需要一个正整数（秒）
exit=2
```

### 4.3 `--all` + 极短超时（演示「单道失败不中断其余」与超时处理）

```
$ node scripts/run-quality-gates.mjs --all --timeout 25
exit=1
...
env-example-consistency  PASS  1.5s      环境变量示例一致性（check-env-example）
env-examples-generated   PASS  586ms     环境变量示例生成物同步（generate-env-examples --check）
env-doc-table            PASS  325ms     环境变量总表同步（gen-env-doc-table --check）
openapi-paths-generator  PASS  596ms     OpenAPI 路径生成器自洽（generate-openapi-paths --check）
openapi-lint             PASS  240ms     OpenAPI 规范 lint（openapi-lint --strict）
openapi-sync             PASS  198ms     OpenAPI 契约同步（openapi-sync --strict）
ci-gate-registry         PASS  78ms      CI 门禁注册表零漂移（gate-registry-check）
docs-index               PASS  148ms     文档索引一致性（gen-docs-index --check）
api-test-coverage        PASS  3.0s      API 路由契约测试覆盖（audit-api-test-coverage --check）
script-units-node        FAIL  25.1s     脚本单测层 · node:test 子集（显式文件清单）   超时（>25s）
script-units-vitest      PASS  8.8s      脚本单测层 · Vitest 子集（vitest run）

默认跳过的门禁（未执行，不代表通过）：
  - bundle-size：需要先 npm run build 产出 .next/build-manifest.json，缺产物会「Chunks exist but no eager chunks were collected」假红；默认跳过
  - zero-direct-test：仓库内无自动化脚本（v3 口径需人工/一次性扫描），默认跳过；按 §6.1 规则现场重扫

失败摘要：
✖ type-check — 超时（>25s）
✖ circular-deps — 超时（>25s）
✖ lint — 超时（>25s）
✖ unit-tests — 超时（>25s）
✖ script-units-node — 超时（>25s）

汇总：共 17 道，通过 10，失败 5，跳过 2
```

> 这个 25 秒的演示跑验证了三件事：① **单道超时/失败不中断其余**（后续门禁照常执行）；② 超时被**如实记为失败**并标注 `超时（>Ns）`；③ `--all` 下 `memory` 类门禁会**尝试执行**，超时即红灯，不会被静默跳过。25 秒对 `tsc`/`madge`/`eslint`/`vitest` 全量而言当然不够 —— 这正说明**超时参数必须按门禁特性给足**（各门禁默认 timeout 见 §2.4：lint 900s、unit-tests 1800s）。

### 4.4 `--only` + `--json`

```
$ node scripts/run-quality-gates.mjs --only env-doc-table,openapi-lint --json
exit=0
{
  "total": 2,
  "passed": 2,
  "failed": 0,
  "skipped": 0,
  "ok": true,
  "results": [
    { "id": "env-doc-table",   "status": "passed", "exitCode": 0, "durationMs": 92,  "reason": "" },
    { "id": "openapi-lint",    "status": "passed", "exitCode": 0, "durationMs": 278, "reason": "" }
  ]
}
```

### 4.5 底层门禁的独立复跑（2026-12-27 实测，与主管基线一致）

| 命令 | 退出码 | 关键输出 |
| ---- | ------ | -------- |
| `node scripts/gen-env-doc-table.mjs --check` | 0 | `✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（294 个变量 / 20 组）` |
| `node scripts/check-env-example.mjs` | 0 | `✔ 检查通过。`（扫描 293 个源码变量，缺失 0） |
| `node scripts/generate-env-examples.mjs --check` | 0 | 无漂移 |
| `node scripts/openapi-sync.mjs --strict` | 0 | `✅ 无虚构路径` / `✅ 方法级完全一致` |
| `node scripts/openapi-lint.mjs --strict` | 0 | `结论：error 0 / warning 0` |
| `node scripts/generate-openapi-paths.mjs --check` | 0 | `④ 无 tags:[Misc] 兜底 operation` / `本次丢弃 0 条人工条目` |
| `node scripts/ci/gate-registry-check.cjs` | 0 | `✅ All continue-on-error occurrences are properly registered.` |
| `node scripts/gen-docs-index.mjs --check` | 0 | `✓ docs/INDEX.md 自动区块与磁盘现状一致` |
| `node scripts/audit-api-test-coverage.mjs --check --baseline …` | 0 | `OK：所有 API 路由均具备契约测试。`（覆盖率 100.0%，196/196） |
| `node --test <21 个显式文件>` | 0 | `# tests 314 / # pass 314 / # fail 0` |
| `node --test scripts/ci/*.test.cjs`（3 个文件） | 0 | `# tests 24 / # pass 24 / # fail 0` |
| `npx vitest run scripts/gen-env-doc-table.test.mjs` | 0 | `Test Files 1 passed (1)` / `Tests 22 passed (22)` |
| `npx eslint src` | 0 | 无输出（errors 0、warnings ≤ 6 口径内） |

> ⚠️ 主管基线里「`node --test scripts/*.test.mjs` → 315 用例 / 314 通过 / **1 失败**」这一条，本轮**未复现为红灯**：执行器用的是**显式文件清单**（21 个文件），其中不含 Vitest 用例，实测 **314/314 全绿、0 失败**。那 1 个失败正是通配符误纳 Vitest 用例造成的 —— 口径缺陷已被本执行器规避。

---

## 5. 自测覆盖（`scripts/run-quality-gates.test.mjs`）

```
$ node --test scripts/run-quality-gates.test.mjs
# tests 30
# suites 0
# pass 30
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2936.294859
```

覆盖点：

| 组 | 用例数 | 内容 |
| -- | ------ | ---- |
| 清单结构自洽 | 6 | id 唯一且非空、标题/章节/requires 齐备、每项有正整数 timeout 与期望退出码、argv 非空、`requires=none` 必默认纳入且 `requires≠none` 必写跳过原因 |
| 参数解析 | 8 | 默认值、`--all/--list/--json/--help`、`--only` 逗号分隔、`--only=` 形式、`--only` 缺值报错、`--timeout` 合法/非法、未知参数报错、退出码常量 0/1/2 |
| 门禁选择 | 3 | 默认只含 `requires=none`（且不含 type-check / unit-tests / bundle-size）、`--all` 选全部、`--only` 精确挑选 + 未知 id 报错 |
| 执行器行为 | 6 | **单道失败不中断其余**（3 道假门禁 → passed/failed/passed，summary.failed=1）、全过 → ok=true、**超时记为失败并标注 TIMEOUT**、全局 timeout 覆盖、build/manual 门禁被跳过且带原因、命令不存在 → 记为失败而非抛异常 |
| **回归断言** | 5 | ① Vitest 文件清单非空；② **node:test 清单不含任何 Vitest 用例**；③ node:test 门禁命令**无通配符**且含全部显式文件；④ node:test 命令里不含任何 Vitest 用例路径；⑤ **Vitest 门禁用 `vitest run` 而非 `node --test`**；⑥ 两条脚本单测门禁独立存在 |
| 输出渲染 | 2 | `--list` 含全部 gate id 与「需 --all」标记；汇总结构含 total/passed/failed/skipped |

---

## 6. 默认跳过的门禁及原因

| 门禁 id | requires | 原因 | 补跑方式 |
| -------- | -------- | ---- | -------- |
| `type-check` | `memory` | 全量 `tsc --noEmit --incremental false` 在本机 7.8GiB 内存下有 **OOM 风险**（R267-D 已证） | `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit --incremental false` |
| `unit-tests` | `memory` | 全量 `vitest run` 同样吃大内存 | 分片 `npx vitest run <dir>` |
| `bundle-size` | `build` | 需要先 `npm run build` 产出 `.next/build-manifest.json`；**执行器不代跑构建**，缺产物会报「Chunks exist but no eager chunks were collected」假红 | `npm run build && node scripts/check-bundle-size.mjs` |
| `zero-direct-test` | `manual` | 仓库内**无自动化脚本**，v3 口径需按 §6.1 规则现场重扫 | 按手册 §6.1 人工重扫 |

`--all`（以及显式 `--only <memory 类 id>`）会**尝试**跑 `memory` 类（`type-check` / `unit-tests`）；OOM / 被 kill 会如实计入失败，不会被静默跳过。`build` / `manual` 类在任何模式下都跳过并写明原因。

---

## 7. 文档改动（`docs/QUALITY-GATES.md`，增量编辑）

| 位置 | 改动 |
| ---- | ---- |
| 顶部 | 「本手册收纳仓库现行的**五道**质量门禁」→ 修正为 **十五道**（与一览表 1–15 行一致）；新增说明：**第六节（零直测 v3 方法论）与第七节（CI 脚本门禁层详解）是附加章节，不属于门禁计数的一部分**，第十五道门禁虽在第七节展开但独立计数 |
| 顶部 | 新增「推荐入口」提示，指向第 8 节统一执行器 |
| 一览表后 | 新增提示：第 14 行的 `node --test scripts/*.test.mjs` 通配符写法**不要直接照抄**（会假红），实际用显式文件清单；统一执行器已固化为 `script-units-node` + `script-units-vitest` |
| 新增 §8️⃣ | 统一门禁执行器章节：命令与参数表、退出码表、清单结构表、关键口径（失败不中断 / 独立超时 / node:test 与 Vitest 分家 / 新增脚本单测的维护方式）、默认跳过门禁及原因表、已知限制 |
| 文末「收口复核清单」 | 新增「推荐入口」块（`node scripts/run-quality-gates.mjs` / `--all` / `--json`），说明执行器已覆盖除「类型检查 / 单元测试 / bundle size」外的全部门禁，其余三项仍需人工补跑 |

**未改动**：任何既有门禁条目的口径、命令、实测数字；§1️⃣–§7.7 正文；文末清单原有条目。

---

## 8. 遗留风险与后续建议

1. **`--all` 不是「全绿保证」**：`type-check` / `unit-tests` 在本机跑可能 OOM，`--all` 会把 OOM 记为**失败**（这是有意的诚实行为，但使用者需知道 exit 1 可能是环境问题而非代码问题）。
2. **执行器不代跑构建**：`bundle-size` 永远需要人工先 `npm run build`。若未来希望在 CI 串联，需另加一个显式的 `--build` 开关并接受构建耗时。
3. **清单是手工维护的**：新增/删除脚本单测文件时**必须**同步更新 `NODE_TEST_FILES` / `VITEST_FILES`，否则新用例不会被执行到（且不会报错 —— 静默漏跑是这里最大的残余风险）。已由自测覆盖「清单与命令一致」，但**未覆盖「清单与磁盘上的 *.test.* 文件一致」**；建议后续加一条「扫描 `scripts/` 下所有 `*.test.mjs` 并断言每个都在某一层清单里」的守卫，把静默漏跑变成红灯。
4. **`lint` / `circular-deps` 耗时较长**：本机实测各约 3 分钟，默认子集整轮 5–8 分钟。CI 里若加这一步需要考虑超时预算。
5. **零直测门禁仍是人工**：仓库内无自动化脚本，执行器只能标注 SKIP。若要自动化，需要另写扫描脚本（不在本轮范围）。
6. **未接入 CI**：本轮**未修改** `.github/workflows/ci.yml`（按任务边界）。是否把 `run-quality-gates.mjs` 接入 workflow 由 CI 路线决定；接入前需确认 CI runner 内存足以支撑 `--all`。
7. **门禁 id 与手册章节的对应靠 `section` 字段人工维护**：手册新增章节时若忘记更新执行器，反向追溯会断。
