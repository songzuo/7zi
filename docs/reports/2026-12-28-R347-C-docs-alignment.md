# R347-C — 文档口径对齐 + 守卫清单收敛

- 日期：2026-12-28（实测时点 **20:21–20:35 GMT+8**）
- 路号：R347-C（文档 · 口径对齐）
- 仓库：`/root/.openclaw/workspace`
- 结论：**已完成**。`docs/QUALITY-GATES.md` 的 §7.1 / §7.5 / §7.8 / §7.9 / §7.11 / §7.13 及一览表相关行
  已按**实跑结果**改写为真实口径；R345《文档缺口审计》的建议逐条给出落地状态。
  **本路未改动任何 `scripts/**` 文件**（只读脚本），未 commit / add / reset / clean。

---

## 一、验收命令结果（全部实跑，原始输出见 §四）

| 命令 | 结果 |
| ---- | ---- |
| `node --test scripts/*.test.mjs` | **exit 1** —— 462 tests / **461 pass / 1 fail**。唯一失败项 `scripts/gen-env-doc-table.test.mjs` 是 **Vitest 用例被 node:test 加载的已知假红**（`@vitest/runner` `initSuite` 拿不到 `runner.config` → `TypeError: Cannot read properties of undefined (reading 'config')`）。该文件**本路未改动**（`git status --porcelain scripts/gen-env-doc-table.test.mjs` 为空）。`docs/QUALITY-GATES.md` §7.6.0 **已明文写死「绝不能用裸通配符 `node --test scripts/*.test.mjs`」**。→ **这不是回归**，用正确入口即全绿： |
| `node scripts/ci/run-script-tests.cjs`（分层正确入口） | **exit 0** —— `# tests 485 / # pass 485 / # fail 0`（node:test 层**全绿**） |
| `node scripts/ci/gate-registry-check.cjs` | **exit 0** —— `Registered: 36 / Unregistered: 0`，`Total continue-on-error occurrences: 36` |
| `node scripts/run-quality-gates.mjs --only docs-index` | **FAIL（exit 1）** —— 「✗ docs/INDEX.md 自动区块已漂移，请运行：`node scripts/gen-docs-index.mjs --write`」。**按任务书要求如实记录，本路未执行 `--write`**（`docs/INDEX.md` 属主管统一重生成范围，且本路新增了一份报告，漂移必然存在） |

---

## 二、文档章节改动对照表（改动前口径 → 改动后口径 → 依据）

### 2.1 §7.1 环境变量示例一致性（`check-env-example`）

| 项 | 改动前口径 | 改动后口径 | 依据（实测命令 + 输出摘要） |
| -- | -------- | -------- | -------------------------- |
| 判定口径标题 | 「R344-A 落地后的真实实现」 | 「R344-A + R346-A 落地后的真实实现，2026-12-28 R347-C 实测校准」 | `git diff` 显示 R346-A 已改 `scripts/env-scan.mjs` |
| 编排扫描目录 | 文档写 `deploy/**`、`monitoring/**`（2 个） | **`deploy/` / `monitoring/` / `deploy-scripts/`，共 3 个** | `grep -n "DEPLOY_SCAN_DIRS" scripts/env-scan.mjs` → 第 **65** 行：`const DEPLOY_SCAN_DIRS = ['deploy', 'monitoring', 'deploy-scripts'];` |
| 源文件数 | 「实测 **3631** 个源文件」 | 「实测 **3632** 个源文件」 | `node --input-type=module -e "import {collectSourceFiles} from './scripts/env-scan.mjs'; console.log(collectSourceFiles(process.cwd()).length)"` → `3632` |
| 编排文件 / 引用 / 变量数 | （§7.13 写）30 个 / 64 处 / 33 个 | **33 个 / 102 处 / 49 个** | `node --input-type=module -e "import {collectDeploymentFiles, collectDeploymentEnvRefs} from './scripts/env-scan.mjs'; ..."` → `files 33` / `refs 102` / `unique vars 49` |
| 示例声明数 | 「`.env.example` 声明: 334」「`.env.production.example` 声明: 303」 | 「`.env.example` 声明: **346**，缺失: **0**」「`.env.production.example` 声明: **315**，缺失: **0**」 | `node scripts/check-env-example.mjs` → 实测输出 |
| N / M 分开统计 | 「N=41 / M=24」 | 「**N=53 / M=36**」，并注明 N/M 变化源于 R346-A 扩容 | 同上：`ℹ .env.example 中有 53 个变量未被源码直接引用（其中 36 个被部署编排消费，属预期保留项）` |
| `DEPLOY_INJECT_ONLY_WHITELIST` | 只在 §7.13 间接提「实现里没有白名单出口」 | §7.1 / §7.13 均**显式写明该常量已在 R344-A 彻底删除**，并注明有**反向断言**固化 | `grep -rn "DEPLOY_INJECT_ONLY_WHITELIST" scripts/` → 仅 `scripts/check-env-example.test.mjs:309`（反向断言）；`scripts/check-env-example.mjs` 中**无**该字符串 |
| 编排层是否读真实值文件 | 未写 | **明确写「编排层引用同样不读任何真实值文件」**，并点名 `collectDeploymentFiles()` 的 `REAL_VALUE_FILE_RE` 防御 | `grep -n "REAL_VALUE_FILE_RE" scripts/env-scan.mjs` → `/^\.env(?:\.(?!example$)[^.]+)?$/i`，且 `addFile()` 内 `if (REAL_VALUE_FILE_RE.test(path.basename(rel))) return;` |
| `env_file` 隐式注入 | 未写（完全不可见） | **新增「⚠️ 有意保留的盲区 —— `env_file` 隐式注入」**：写明它**不写变量名**→ 无法被 `${VAR}` 扫描发现 → 不参与判定；**这是有意保留而非待修缺陷**（覆盖它就得读真实值文件，破坏「守卫不碰密钥」硬约束）；**责任归属**为运维侧须自行登记进 catalog | `grep -rn "env_file" deploy monitoring deploy-scripts` → 命中 `deploy-scripts/docker/docker-compose.v170.yml:60`、`deploy-scripts/cluster/docker-compose.cluster.yml:36 / 93 / 150`（均指向 `../../.env.production`） |
| 未覆盖缺口 | 「`deploy-scripts/**`、… 等不在 `DEPLOY_SCAN_DIRS` 白名单内」 | 删掉 `deploy-scripts/**`（已修），保留其余并给出**新实测覆盖率** | 实测：仓库内带 `${VAR}` 的 YAML **18 个**，被扫 **6 个**、未扫 **12 个**（覆盖率 **33.3%**）；未扫清单：`.github/workflows/{ci,performance-audit,security-scan-daily,security,v191-e2e-tests}.yml`、`7zi-frontend/.github/workflows*/**`（4 个）、`7zi-frontend/docker-compose.prod.yml`、`config/rate-limit.yaml`、`docs/ALERT_RULES.yaml` |

### 2.2 §7.5 API 路由契约测试覆盖审计（`audit-api-test-coverage`）

| 项 | 改动前口径 | 改动后口径 | 依据 |
| -- | -------- | -------- | ---- |
| 章节标题 | 「API 路由契约测试覆盖审计」 | 标题不变，但**新增「⚠️ 本门禁的口径边界」整块** | — |
| 覆盖语义 | 只写「覆盖率 100.0%（196/196）」 | **新增对照表**：本门禁**只管「路由契约覆盖」（路由级存在性）**，**不覆盖「函数级分支覆盖」（该路由内部函数/分支/边界/异常路径）**；显式写出**❌ 禁止的误读**：「API 测试覆盖 100%」**≠**「API 质量达标」—— 只断言「HTTP 200 且返回 JSON」的空壳契约测试同样能计入覆盖 | `node scripts/audit-api-test-coverage.mjs --check` → 「总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）」「后端根仓（src/app/api）：138 个路由，已覆盖 138」「前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58」 |
| 与另一条线的关系 | 未写 | 点明**函数级分支覆盖由 `7zi-backend` Jest 线负责**，并引 R347-B 的硬指标「用例数 > 380（基线 380，已连续四轮未达标）」，用来说明**契约 100% 与分支覆盖不足是脱钩的** | `docs/reports/2026-12-28-R347-B-backend-branch-tests.md`（R347-B 报告） |
| 一览表第 13 行 | 「API 路由契约测试覆盖」 | 「API 路由**契约**测试覆盖（**只管路由级，不含函数级分支覆盖**，详见 7.5）」 | — |
| 收口清单对应项 | 「→ 零测试路由 0」 | 追加「（**注意：本项只管路由契约覆盖，不含函数级分支覆盖**，详见 7.5）」 | — |

### 2.3 §7.9 裸数值解析守卫（`numeric-parse-guard`）

> **本节是本轮最特殊的一条**：R347-A 与本路**并行推进**，本路多次实跑看到的脚本状态**不同**。
> **最终状态：R347-A 已落地，门禁绿**（`scannedFiles 199 / violations 0 / exempt 5`）。

| 项 | 改动前口径 | 改动后口径 | 依据 |
| -- | -------- | -------- | ---- |
| 期望结果数字 | `scannedFiles: 141` / `exempt` 3 条 / `violations: []` | 「**以当次实测为准**」+ 实测值：`scannedFiles: **199**` / `violations: **[]**` / `exempt: **5**`（分布在 **5 个文件**） | `node scripts/check-numeric-parse.mjs --check` → `ok true exit 0 scanned 199 viol 0 exempt 5` |
| 扫描根 | 只写「`src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`」 | 改写为「**根树与前端子应用各自**的 `src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`」，并新增「口径状态（R347-A 已落地）」整块 | `grep -n "SCAN_TREES" scripts/check-numeric-parse.mjs` → 第 **49–52** 行：`[{prefix:'',dirs:['src/app/api','src/lib']},{prefix:'7zi-frontend/',dirs:['src/app/api','src/lib']}]` |
| 豁免条目 | 只写 3 条根树豁免 | 改为 **5 条**：根树 3 条（两个 GitHub `x-ratelimit-reset` + 一个 `HEALTH_MEMORY_LIMIT_MB`）+ **前端树 2 条**（`7zi-frontend/src/app/api/email/route.ts`、`7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts`，**R347-A 新增的逐项锚点豁免**） | `node scripts/check-numeric-parse.mjs --check` → `exempt[]` 的 5 个 file 字段；`grep -n "7zi-frontend" scripts/check-numeric-parse.mjs` → 第 111 行注释「R347-A：前端树（7zi-frontend）逐项锚点豁免」，第 113 / 123 行为两条新条目 |
| 落地轨迹 | 未写 | **新增完整轨迹表**：`141/0` → `199/26` → `199/19` → `199/12` → `199/2` → **`199/0`**。并写明「**扩根与迁移是同一次变更的两半，只看首帧会误判为『R347-A 把门禁改红了』**」 | 本路在 20:24–21:0x 期间的 8 次实跑（见 §四 4.2） |
| 前端 helper 状态 | 未写 | 从「仍是死代码」改为「**已从死代码变为实际在用**」，并加入 `PAGINATION_LIBS`（helper 本体自动豁免，两棵树各一份）；前端裸解析 `grep` 结果由 **26 处**降为 **3 处**（全部落在 2 条豁免内） | `grep -rn "parseInt(\|parseFloat(" 7zi-frontend/src/app/api` → **3**；`grep -n "PAGINATION_LIBS" scripts/check-numeric-parse.mjs` → 第 58–61 行含 `7zi-frontend/src/lib/api/pagination.ts` |
| 行为变更风险 | 未写 | **新增**：helper 是 `Number()` 语义（`'10abc'` → 默认值），原生 `parseInt('10abc')` → 10；迁移会改变非法输入下的响应行为，属**有意的契约收紧** | `scripts/check-numeric-parse.mjs` 头部注释 + `7zi-frontend/src/lib/api/pagination.ts` 实现 |
| `AUTO_EXEMPT_FILES` 清单漂移 | 只写「清单会漂移，迁移完应移除」 | **量化**：清单 **11 条**，实测**只有 2 个文件仍含裸解析字面量**（`src/app/api/vitals/route.ts:130`、`src/app/api/web-vitals/route.ts:285`），且**两处都在注释里**；其余 9 个文件**已无任何裸解析字面量** → **9/11 条形同虚设**。**R347-C 未删**（本路只读脚本），建议脚本稳定后清理 | `node --input-type=module -e "import {AUTO_EXEMPT_FILES} from './scripts/check-numeric-parse.mjs'; ..."` → 11 条；逐文件 `grep -c "parseInt(\|parseFloat("` → 9 个文件 = 0、2 个文件 = 1（经 `grep -n` 确认在注释行） |
| 一览表第 18 行 | 「裸数值解析守卫」 | 「裸数值解析守卫（**R347-A 扩根后：扫描 199 文件 / 5 条豁免 / 0 违规**，详见 7.9）」 | — |

**R347-C 观测到的 R347-A 落地轨迹（同一份脚本的连续实跑）**：

| 时点 | `ok` | `exitCode` | `scannedFiles` | `violations` | `exempt` |
| ---- | --- | ---------- | -------------- | ----------- | ------- |
| ~20:24（扩根前） | `true` | 0 | **141** | **0** | 3 |
| 20:32（扩根后、迁移未完） | `false` | 1 | **199** | **26** | 3 |
| ~20:5x | `false` | 1 | 199 | **19** | — |
| ~21:0x | `false` | 1 | 199 | **12** | — |
| ~21:0x | `false` | 1 | 199 | **2** | — |
| **21:0x（落地完成）** | **`true`** | **0** | **199** | **0** | **5** |

→ 说明 R347-A 的「扩扫描根」与「迁 26 处裸解析」是**同一次变更的两半**：
只看首帧（20:32 的 26 violations）会误判为「R347-A 把门禁改红了」。


### 2.4 §7.11 next/image 加载属性守卫（`image-loading-guard`）

| 项 | 改动前口径 | 改动后口径 | 依据 |
| -- | -------- | -------- | ---- |
| `SCAN_ROOTS` | 只在正文里出现「遍历 `src/**` 与 `7zi-frontend/src/**`」 | **显式写出常量**：`SCAN_ROOTS = ['src', '7zi-frontend/src']`（第 32 行） | `grep -n "SCAN_ROOTS" scripts/check-image-loading.mjs` → 第 **32** 行 |
| `FILES` 9 条的定位 | 「`FILES` 常量保留，但**降级为「附加清单」**（与自动发现结果合并去重）」 | **大幅加强**：写明 `FILES` **早已**是附加清单、R345 审计的「9 vs 26 → 覆盖率 34.6%」结论**已过时**；给出合并公式 `files = [...new Set([...discovered, ...FILES])].sort()`；给出实测 **discovered 26 / FILES 9 / 合并去重 26**，且 **`FILES` 中不在 discovered 的 = 0 条**（即 `FILES` 目前**不额外增加任何覆盖面**）；**结论**：真实覆盖面 = 自动发现的 **26 文件 / 33 标签** | `node --input-type=module -e "import {FILES,SCAN_ROOTS,discoverImageFiles} from './scripts/check-image-loading.mjs'; ..."` → `FILES 9 / SCAN_ROOTS ["src","7zi-frontend/src"] / discovered files 26 / FILES not in discovered: 0 / merged 26`；合并公式源码：`scripts/check-image-loading.mjs` 第 **342–344** 行 |

### 2.5 §7.13 部署编排层环境变量引用守卫（`ENV-DEPLOY-REF-MISSING`）

| 项 | 改动前口径 | 改动后口径 | 依据 |
| -- | -------- | -------- | ---- |
| 章节状态行 | 「R344-A 已落地」 | 「**R344-A + R346-A 已落地**，按实现实测校准（2026-12-28，R347-C 实测复核）」；并点名 R344-C 记录的「`deploy-scripts/**` 不在扫描目录」**亦已过时（R346-A 已修复）** | — |
| 输出分开统计 | 「N=41、M=24」 | 「**N=53、M=36**」，并列出两代旧口径 | `node scripts/check-env-example.mjs` |
| 白名单口径 | 只写「编排层变量无白名单」 | **新增**：「`DEPLOY_INJECT_ONLY_WHITELIST` **已在 R344-A 删除**」，并注明**反向断言**（`scripts/check-env-example.test.mjs:309` 断言被测脚本源码**不含**该字符串 ⇒「白名单不得复活」被测试固化） | `grep -rn "DEPLOY_INJECT_ONLY_WHITELIST" scripts/` → 仅剩该反向断言 |
| 扫描范围列表 | `deploy/**`、`monitoring/**`、根+`deploy/`+`monitoring/` 的 compose、k8s | 新增 **`deploy-scripts/**/*.yml` / `*.yaml`**；compose 收集范围新增 **`deploy-scripts/`**；并加「扫描目录共 **3** 个」提示 + 说明**只收 `.yml`/`.yaml`**（`Dockerfile.templates/**`、`*.sh` 不收，避免 `${VAR:-default}` 误报） | `scripts/env-scan.mjs` 第 65 行常量 + 第 115 / 138 行使用点 |
| 实测数字 | 「30 个 / 64 处 / 33 个」 | 「**33 个 / 102 处 / 49 个**」 | 同 §2.1 实测 |
| 覆盖缺口 | 「`deploy-scripts/**` 等不在 `DEPLOY_SCAN_DIRS` 白名单内」（38.1%） | 删掉已修项；保留其余并给**新实测**：带变量引用 YAML **18 个** / 被扫 **6 个** / 未扫 **12 个**（**33.3%**）+ 12 个文件全清单 | 同 §2.1 实测 |
| `env_file` 盲区 | 未写 | **新增整块「⚠️ 有意保留的盲区 —— `env_file` 隐式注入」**（详见 §2.1） | 同 §2.1 |
| 仓库全绿变量数 | 「24 个」 | 「**36 个**」= R344-A 的 24 个 + R346-A 新增 12 个（**逐个点名**：`ALERT_EMAIL_ENABLED` / `ALERT_SLACK_ENABLED` / `ALERT_SLACK_WEBHOOK` / `APP1_PORT` / `APP2_PORT` / `APP3_PORT` / `APP_PORT` / `HTTPS_PORT` / `HTTP_PORT` / `REDIS_MASTER_PORT` / `REDIS_REPLICA1_PORT` / `REDIS_REPLICA2_PORT`） | `docs/reports/2026-12-28-R346-A-deploy-scripts-env-coverage.md` §2.2 实测的 12 个缺失变量清单；`node scripts/check-env-example.mjs` → M=36 |

### 2.6 §7.8 环境变量保留项与部署编排引用

| 项 | 改动前口径 | 改动后口径 | 依据 |
| -- | -------- | -------- | ---- |
| §7.8.1 `LEGACY_ONLY` 语义 | 只写「被 `deploy/`、`monitoring/` 的编排消费」 | 补入 **`deploy-scripts/`** | 同 §2.5 |
| §7.8.2 漏判原因 | 只讲「早期只扫 `src/`」 | **新增「R346-A 续修」段**：编排扫描目录由 2 个扩为 **3 个**；指出「**集合语义修好 ≠ 扫描目录不漏**」，扫描目录漏一个 = 该目录整体失明 | `scripts/env-scan.mjs` 第 65 行 |
| §7.8.3 含义与实测 | 编排层仅 `deploy/`/`monitoring/`；实测标注 R344-A | 补入 `deploy-scripts/`；实测标注升级为「**R344-A + R346-A 落地后**」，并指向 §7.13 | — |

---

## 三、R345《文档缺口审计》建议 → 落地状态逐条

R345 报告：`docs/reports/2026-12-28-R345-doc-gap-audit.md`

| # | R345 建议原文 | 落地状态 | 理由 / 依据 |
| - | ----------- | -------- | ----------- |
| 1 | §7.1 与实现「✅ Consistent」 | **已落地（本轮复校）** | R345 的结论对 R344-A 成立，但**对 R346-A 已过时**。本轮按 R346-A 落地后的实现复校并改写（N=53/M=36、3 个扫描目录、346/315 声明数）。 |
| 2 | §7.13「✅ Implemented correctly」 | **已落地（本轮复校）** | 同上；另补齐 R345 未覆盖的三点：`DEPLOY_INJECT_ONLY_WHITELIST` 已删、`env_file` 盲区、编排层不读真实值文件。 |
| 3 | §1.2 表格：`check-image-loading.mjs` `FILES` 9 条 / 覆盖 34.6% / ⚠️ | **口径已纠正（本轮落地）** | R345 的 34.6% 结论**基于「`FILES` 是唯一覆盖面」的旧假设**，与实现不符。实测 `FILES` 早已降级为附加清单并与自动发现**合并去重**（脚本第 342–344 行），真实覆盖面 = **26 文件 / 33 标签 = 全量**。§7.11 已按实测改写。 |
| 4 | §2.2「Update `FILES` constant to reflect actual discovered files (26 files instead of 9)」/「Consider making the list dynamic or removing it」 | **本轮不落地（且不建议按此字面执行）** | 动态化**早已实现**（`discoverImageFiles()` + `SCAN_ROOTS`）。若把 `FILES` 手工改成 26 条，反而**退化成手工维护清单**、与自动发现重复，且新增文件时必漂移。§7.11 已写明「真实覆盖面 = 自动发现的 26 文件；`FILES` 只作历史检查点对照」。**注**：`scripts/**` 本路只读，即使要改 `FILES` 也不在本路范围内。 |
| 5 | §1.2 表格：`check-numeric-parse.mjs` `AUTO_EXEMPT_FILES` 11 条 / 7.8% / ⚠️ | **部分落地（口径已量化；清单未动）** | R345 的「7.8%」是**用「扫描文件数」当分母**算的，指标本身无意义（豁免覆盖率不是质量指标）。本轮改为**有意义的量化**：11 条中**只有 2 个文件仍含裸解析字面量，且两处都在注释里**，其余 9 个文件已无裸解析 ⇒ **9/11 条形同虚设**。§7.9 已写明。**清单未删**：本路只读 `scripts/**`，删除动作建议留给 R347-A 扩根时一并评估。 |
| 6 | §1.2 表格：`env-scan.mjs` `DEPLOY_SCAN_DIRS` 2 条 / 38.1% | **已落地（R346-A 已修，本轮补文档）** | `DEPLOY_SCAN_DIRS` 现为 3 个（含 `deploy-scripts/`），R345 的「38.1%」已过时；本轮给出新实测 **33.3%**（18 个带引用 YAML 中被扫 6 个）并列出 12 个未扫文件。§7.1 / §7.13 已改写。 |
| 7 | §1.3 / §2.1「docs/INDEX.md 漂移 → 跑 `gen-docs-index.mjs --write`」 | **本轮不落地（按任务书约束）** | 任务书明确 `docs/INDEX.md` 的自动区块由**主管统一重生成**，本路不得改动。已如实记录 `--only docs-index` 当前为 **FAIL（exit 1）**：「docs/INDEX.md 自动区块已漂移」。 |
| 8 | §2.1「Long-term: Add automated check in CI to validate documentation alignment」 | **本轮不落地** | 需改 `.github/workflows/**` 与 `scripts/ci/**`，**均在本路禁止范围内**。仓内已存在 `docs-index` 门禁（`scripts/run-quality-gates.mjs`）—— R345 的建议实为**已有能力**，缺的是「CI 里是否作为硬门执行」，属 CI 配置层面，非文档层面。 |
| 9 | §1.4 重复/孤儿文档（`代码优化审计` vs `文档核查`、R279/R280 系列、`AGENT_WORLD_STRATEGY_v180_PART2/3`） | **本轮不落地** | R345 的孤儿判定**基于文件名相似度**，未核对内容与引用关系；且本路职责是**口径对齐**，改名 / 合并 / 删除报告属于**不可逆操作**，且可能破坏 `docs/INDEX.md` 自动清单与外部链接。§1.4 的具体候选已列入本报告 §五「留给主管的待决清单」。 |
| 10 | §2.2「Numeric Parse: Consider moving exemption logic to a separate configuration file」 | **本轮不落地** | 需改 `scripts/**`（禁止范围）。且当前 `ALLOWLIST`（3 条）+ `AUTO_EXEMPT_FILES`（11 条）已在**同文件内**、规模极小；拆配置文件的收益（可维护性）不足以抵消「拆出后路径基准改变 → 豁免按整条路径精确匹配可能失配」的风险。**建议 R347-A 落地后统一评估**。 |
| 11 | §2.3「Implement automated validation in CI to detect documentation drift」/「quarterly audit」 | **本轮不落地** | 同 #8 —— 属 CI / 流程层面，非本路范围。 |
| 12 | §2.3「Track and report coverage percentages identified above in regular status reports」 | **部分落地** | 本报告 §二 已给出**重新计算后的**、有意义的覆盖率数字（编排 YAML 扫描覆盖 33.3%；image 覆盖 = 全量 26/33；`FILES` 增量覆盖 = 0）。**但** R345 原表里的三个百分比（34.6% / 7.8% / 38.1%）**分母选择不当**，本轮**拒绝把它们原样写进文档**，改用「绝对数 + 合并去重后实际覆盖面」表达。 |

**新增（超出 R345 范围、由本轮实跑发现并已写入文档）**：

| # | 发现 | 落地状态 | 依据 |
| - | ---- | -------- | ---- |
| 13 | `audit-api-test-coverage` 的「100%」极易被误读为质量达标 | **已落地** | §7.5 新增「⚠️ 本门禁的口径边界」整块 + 一览表第 13 行 + 收口清单三处同时加注 |
| 14 | R347-A 扩根后 numeric-parse 门禁**当前为红**（26 violations） | **已落地（最终为绿）** | §7.9 新增「口径状态（R347-A 已落地）」块 + 一览表第 18 行；并**如实记录了落地轨迹**（`141/0 → 199/26 → 199/19 → 199/12 → 199/2 → 199/0`），避免他人复现到中间态时误判为回归 |

---

## 四、实跑命令与输出摘要（原文）

### 4.1 `node scripts/check-env-example.mjs`

```
═══ 环境变量示例文件一致性检查 ═══
扫描源码中的环境变量: 293
.env.example 声明: 346，缺失: 0
.env.production.example 声明: 315，缺失: 0

ℹ .env.example 中有 53 个变量未被源码直接引用（其中 36 个被部署编排消费，属预期保留项）:
   ALERTMANAGER_SMTP_FROM, ... , VERSION

ℹ .env.production.example 中有 53 个变量当前未被源码直接引用（保留项）:
   ...

ℹ 本地存在真实值文件（脚本未读取其内容，请确认已被 .gitignore 排除）:
   .env.production, .env.secrets, .env.test

✔ 检查通过。
exit=0
```

### 4.2 `node scripts/check-numeric-parse.mjs --check`（落地完成后，21:0x）

```
{
  "ok": true,
  "exitCode": 0,
  "root": "/root/.openclaw/workspace",
  "scannedFiles": 199,
  "violations": [],
  "exempt": [ ... 5 条 ... ]
}
exit=0
```

`exempt[]` 的 5 个文件：
`7zi-frontend/src/app/api/email/route.ts`、
`7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts`、
`src/app/api/github/commits/route.ts`、
`src/app/api/github/issues/route.ts`、
`src/app/api/health/route.ts`。

> ⚠️ **R347-C 观测到的中间态（如实记录，避免他人误判）**：
> 20:32 时点该门禁为 `ok: false / exitCode: 1 / scannedFiles: 199 / violations: 26`，
> 命中 13 个文件（全部 `7zi-frontend/src/app/api/**`：`ai/conversations`、`alerts/history`、`alerts/rules`、
> `data/import`、`email`、`feedback`、`notifications/enhanced`、`notifications`、`performance/alerts`、`rooms`、
> `search`、`workflows/[workflowId]/rollback`、`workflows/[workflowId]/versions`）。
> 这是 **R347-A 扩扫描根后、迁移未完成的过渡态**，随后逐次降到 19 → 12 → 2 → **0**（绿）。
> 该过渡态曾导致 `scripts/run-quality-gates.test.mjs` 的
> 「R341-C：新增门禁真实可跑通」用例失败（`numeric-parse-guard 实跑未通过：退出码 1，期望 0`）——
> **该失败是 R347-A 在途造成的，不是 R347-C 的文档改动造成的**。

### 4.3 `node scripts/check-image-loading.mjs`

```
OK   7zi-frontend/src/components/OptimizedImage.tsx: <Image ...>
OK   7zi-frontend/src/components/ui/LazyImage.tsx: <Image ...>
OK   src/app/[locale]/portfolio/[slug]/page.tsx: <Image ...>
... （逐文件逐标签共 33 条 OK）
checked=33 failures=0
exit=0
```

### 4.4 `node scripts/audit-api-test-coverage.mjs --check`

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
OK：所有 API 路由均具备契约测试。
exit=0
```

### 4.5 `grep` 实测脚本常量

```
$ grep -n "DEPLOY_SCAN_DIRS" scripts/env-scan.mjs
65:const DEPLOY_SCAN_DIRS = ['deploy', 'monitoring', 'deploy-scripts'];

$ grep -n "DEPLOY_INJECT_ONLY_WHITELIST" scripts/
scripts/check-env-example.test.mjs:309:    !src.includes('DEPLOY_INJECT_ONLY_WHITELIST'),      ← 反向断言（白名单不得复活）

$ grep -n "SCAN_ROOTS\|^export const FILES" scripts/check-image-loading.mjs
29:export const FILES = ['src/components/rating/ReviewItem.tsx', ... 9 条]
32:export const SCAN_ROOTS = ['src', '7zi-frontend/src']

$ grep -n "SCAN_TREES\|PAGINATION_LIBS" scripts/check-numeric-parse.mjs
49:export const SCAN_TREES = [
50:  { prefix: '', dirs: ['src/app/api', 'src/lib'] },
51:  { prefix: '7zi-frontend/', dirs: ['src/app/api', 'src/lib'] },
52:];
58:export const PAGINATION_LIBS = [
59:  'src/lib/api/pagination.ts',
60:  '7zi-frontend/src/lib/api/pagination.ts',
61:];

$ grep -n "REAL_VALUE_FILE_RE" scripts/env-scan.mjs
  → /^\.env(?:\.(?!example$)[^.]+)?$/i ；addFile() 内 `if (REAL_VALUE_FILE_RE.test(path.basename(rel))) return;`

$ grep -rn "env_file" deploy monitoring deploy-scripts
deploy-scripts/docker/docker-compose.v170.yml:60:    env_file:
deploy-scripts/cluster/docker-compose.cluster.yml:36:    env_file:
deploy-scripts/cluster/docker-compose.cluster.yml:93:    env_file:
deploy-scripts/cluster/docker-compose.cluster.yml:150:    env_file:
（均指向 ../../.env.production）

$ grep -n "ENV_DEPLOY_REF_MISSING" scripts/check-env-example.mjs
120:  const ENV_DEPLOY_REF_MISSING = 'ENV-DEPLOY-REF-MISSING';
194:    console.log(`✖ ${ENV_DEPLOY_REF_MISSING}: ${missingDeploy.length} 个变量在示例文件中未声明（已在源码或编排中引用）:`);
```

### 4.6 脚本常量 / 合并结果的程序化实测

```
$ node --input-type=module -e "import {FILES,SCAN_ROOTS,discoverImageFiles} from './scripts/check-image-loading.mjs'; ..."
discovered files 26 / FILES 9 / FILES not in discovered: 0 / merged 26
SCAN_ROOTS ["src","7zi-frontend/src"]

$ node --input-type=module -e "import {collectSourceFiles} from './scripts/env-scan.mjs'; ..."
sourceFiles 3632

$ node --input-type=module -e "import {collectDeploymentFiles,collectDeploymentEnvRefs} from './scripts/env-scan.mjs'; ..."
deploy files 33 / refs 102 / unique vars 49

$ node --input-type=module -e "import {AUTO_EXEMPT_FILES,ALLOWLIST} from './scripts/check-numeric-parse.mjs'; ..."
AUTO_EXEMPT_FILES: 11 / ALLOWLIST: 3
```

### 4.7 验收命令

```
$ node --test scripts/*.test.mjs
exit=1
# tests 462 / # pass 461 / # fail 1
not ok 14 - scripts/gen-env-doc-table.test.mjs
  error: 'test failed'
  # TypeError: Cannot read properties of undefined (reading 'config')   ← Vitest 用例被 node:test 加载的已知假红
  # （该文件本路未改动；§7.6.0 已明文禁止裸通配符）

$ node scripts/ci/run-script-tests.cjs      # 分层正确入口
exit=0
# tests 485 / # pass 485 / # fail 0

$ node scripts/ci/gate-registry-check.cjs
exit=0
Total continue-on-error occurrences: 36
Registered: 36 / Unregistered: 0
✅ All continue-on-error occurrences are properly registered.

$ node scripts/run-quality-gates.mjs --only docs-index
exit=1
✖ docs-index — 退出码 1，期望 0
    ✗ docs/INDEX.md 自动区块已漂移，请运行：node scripts/gen-docs-index.mjs --write
（按任务书要求如实记录；本路不执行 --write）
```

---

## 五、留给主管的待决清单（本路无权/不宜处理）

1. **`docs/INDEX.md` 重生成** —— 主管收口时统一 `node scripts/gen-docs-index.mjs --write`（本路新增了一份报告，漂移必然存在）。
2. **R347-A 收口后复核 §7.9 的三个数字** —— 本路记录的落地值为 `scannedFiles 199 / violations 0 / exempt 5`；
   脚本仍在迭代（豁免清单会随迁移增删），主管收口时请以当次 `node scripts/check-numeric-parse.mjs --check` 为准，
   必要时回填 §7.9「期望结果」与一览表第 18 行。
3. **`AUTO_EXEMPT_FILES` 清理** —— 11 条中 9 条已形同虚设，建议随 R347-A 一并删除。
4. **R345 §1.4 的重复/孤儿报告** —— 需人工核对内容与引用关系后再决定合并/改名，**不要**仅凭文件名相似度动手。
5. **编排扫描剩余缺口 12 个文件** —— `.github/workflows/**`、`7zi-frontend/docker-compose.prod.yml`、
   `config/rate-limit.yaml`、`docs/ALERT_RULES.yaml`；是否纳入 `DEPLOY_SCAN_DIRS` 需主管裁决
   （纳入 `.github/workflows/**` 会引入大量 CI 注入变量，需同步扩 catalog）。
6. **`env_file` 隐式注入盲区** —— 已按要求写明为**有意保留**；若未来要覆盖，须先解决「守卫不读真实值文件」这条硬约束。

---

## 六、本轮改动文件清单

| 文件 | 改动 | 性质 |
| ---- | ---- | ---- |
| `docs/QUALITY-GATES.md` | §7.1 / §7.5 / §7.8 / §7.9 / §7.11 / §7.13 + 一览表第 13/18 行 + 收口复核清单 1 行 | **口径对齐**（只改与任务书条目相关的行） |
| `docs/reports/2026-12-28-R347-C-docs-alignment.md` | 新增本报告 | 新增 |

**未改动**（按任务书约束）：`scripts/**`（全部只读）、`docs/INDEX.md`、`docs/api/openapi.yaml`、
`CHANGELOG.md`、`README.md`、`src/**`、`7zi-frontend/**`、`7zi-backend/**`、`.env*`。
**未执行**：`git commit` / `git add` / `git reset` / `git clean`。
