# R349-B — 文档口径回填 + 主 CI 两道硬门接线（docs-index / numeric-parse-stale）

- **日期**：2026-12-29（实测时点 **06:20 – 06:5x GMT+8**）
- **执行者**：R349-B（子代理）
- **任务书**：`DEV_TASKS_20261229_0613_R349.md` → 一、本轮任务 → **R349-B**
- **工作副本**：`/root/.openclaw/workspace`
- **性质**：文档更新 + CI 硬门新功能
- **状态**：本路全部验收命令实跑完成；**未执行** `git add` / `git commit` / `git reset` / `git clean` / `git checkout`

---

## 零、TL;DR

| 项 | 结果 |
|---|---|
| **CI 新增硬门** | **2 个独立 job / 3 道命令**：`docs-index`（`gen-docs-index --check`）、`numeric-parse-stale`（`check-numeric-parse --check-stale` + `--check-anchor-stale`） |
| **新增 `continue-on-error`** | **0 条** → **不需要**改仓库根 `CI-GATE-REGISTRY.json`（该文件在本路范围外） |
| **`docs-index` 当前状态** | ✅ **exit 0**（绿） |
| **`numeric-parse-stale` 当前状态** | ✅ **exit 0**（**绿**）—— C 路清理完 11 条腐化后复测已转绿；「红 → 绿」两态都实测到 |
| **`docs/INDEX.md` 最终 `--check`** | ✅ **exit 0**（1265 个文档文件 / `reports/` 629 篇） |
| **`run-quality-gates.mjs`（默认 17 道）** | ✅ **17/17 PASS**、exit 0 |
| **`gate-registry-check.cjs`** | ✅ exit 0、`Registered: 36 / Unregistered: 0`、总 continue-on-error **36** |
| **改动文件** | `.github/workflows/ci.yml`、`docs/QUALITY-GATES.md`、`docs/INDEX.md`、`docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md`（本文件）、`CHANGELOG.md`、`README.md` |

---

## 一、改动文件清单

| 文件 | 状态 | 说明 |
|---|---|---|
| `.github/workflows/ci.yml` | 修改 | 新增 **2 个 job**（`docs-index` / `numeric-parse-stale`）+ `summary` job 的 `needs` / 表格 / 硬门判定条件同步 |
| `docs/QUALITY-GATES.md` | 修改 | §7.4 补「CI 接线」小节；§7.9 新增「**腐化豁免 (stale) 口径**」小节；一览表第 18 行补「18·附」附属子口径行；文首同步修订说明；文末「附」小节 + 收口复核清单同步 |
| `docs/INDEX.md` | 修改（自动生成） | 由 `node scripts/gen-docs-index.mjs --write` 生成 |
| `CHANGELOG.md` | 修改 | **仅追加** `[未发布] / 2026-12-29（R344–R349 …）` 段（**未 bump 版本号**，仍 1.14.4） |
| `README.md` | 修改 | 新增「🛡️ R344–R349 质量收口摘要」章节 + 版本历史新增一行 |
| `docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md` | **新增** | 本报告 |

**未改动**（遵守任务书边界）：`scripts/**`、`7zi-backend/**`、`workflow-engine/**`、
**仓库根 `CI-GATE-REGISTRY.json`**、`src/**`、`7zi-frontend/**`、`package.json` / lockfile。
**未执行任何 git 写操作**（`add` / `commit` / `reset` / `clean` / `checkout` / push）。

---

## 二、CI 硬门接线（核心交付）

### 2.1 为什么之前是漏的

| 命令 | 改动前的 CI 覆盖 |
|---|---|
| `node scripts/gen-docs-index.mjs --check` | **只在 `.github/workflows/backend-ci.yml:547` 一处执行**；**主 CI（`ci.yml`）根本不跑** → 主线索引漂移无人拦截 |
| `node scripts/check-numeric-parse.mjs --check-stale` | **全仓零引用** —— R348-A 落地了检测能力，但没有任何 CI 调用它 → 腐化仍只靠「人记得清理」 |

**活证据**：R348-A 新增报告后出现的「自动区块漂移」—— 主管实测 `node scripts/run-quality-gates.mjs`
时 `docs-index` 门禁红。这正是「主 CI 不跑 → 漂移能活到收口才被发现」的证据。

### 2.2 新增的 job（`.github/workflows/ci.yml`）

#### Job A — `docs-index`

```yaml
  docs-index:
    name: 文档索引一致性 (gen-docs-index --check)
    runs-on: ubuntu-latest
    timeout-minutes: 5
    needs: [setup]
    steps:
      - uses: actions/checkout@v4
      - name: 设置 Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
      - name: 文档索引自动区块校验（--check）
        run: node scripts/gen-docs-index.mjs --check
```

- **硬门语义**：**无 `continue-on-error`、无 `|| true`** → `--check` 非 0 即 job 红。
- **刻意不做「自动 `--write` 再提交」的兜底**。理由：自动修复会让门禁形同虚设 ——
  谁都能靠重跑脚本把红灯刷绿，而没人再去看「索引为什么漂了」。
  修复路径 = 提交者本地跑 `--write` 并把 `docs/INDEX.md` 一并提交（见 §2.4）。
- **退出码语义**：`0` = 自动区块与磁盘现状一致；`1` = 漂移；`2` = 环境错误（`docs/` 不存在 / git 不可用）。
- **不需要 `pnpm install`**：纯 Node 实现（`node:fs` / `node:path` / `node:child_process`），
  `gen-docs-index.mjs` 会调 `git ls-files`，Actions checkout 后 git 可用 → 省 runner 时间。

#### Job B — `numeric-parse-stale`

```yaml
  numeric-parse-stale:
    name: 守卫豁免腐化检查 (check-numeric-parse --check-stale)
    runs-on: ubuntu-latest
    timeout-minutes: 5
    needs: [setup]
    steps:
      - uses: actions/checkout@v4
      - name: 设置 Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
      - name: 守卫豁免腐化检查（--check-stale）
        run: node scripts/check-numeric-parse.mjs --check-stale

      - name: 守卫锚点豁免腐化检查（--check-anchor-stale）
        run: node scripts/check-numeric-parse.mjs --check-anchor-stale
```

- **硬门语义**：**无 `continue-on-error`、无 `|| true`** → 非 0 即 job 红。
- **两个 step**：
  1. `--check-stale` —— **路径**豁免腐化（`AUTO_EXEMPT_FILES`），R348-A 能力；
  2. `--check-anchor-stale` —— **锚点**豁免腐化（`ALLOWLIST` 逐项锚点失配），**R349-C 新增能力**
     （其报告明确写了「新增 `--check-anchor-stale` 供 CI 使用」→ 本路顺手接入同一 job，仍是零 `continue-on-error`）。
- **退出码语义**：`0` = 无腐化；`1` = 存在腐化；`2` = 参数错误 / 根目录不存在。
- **不需要 `pnpm install`**：纯 Node 实现。
- **实测**：`--check-stale` → exit **0**、`staleExemptionCount: 0`；
  `--check-anchor-stale` → exit **0**、`staleAnchorCount: 0` / `activeAnchors: 5 条全部命中`。

#### `summary` job 同步

- `needs` 增加 `docs-index` 与 `numeric-parse-stale`。
- Summary 表格新增两行状态。
- **硬门判定条件由「类型检查 + 构建」扩展为「类型检查 + 构建 + 文档索引一致性 + 守卫豁免腐化检查」**：

```bash
if [ "${{ needs.typecheck.result }}" == "success" ] && \
   [ "${{ needs.build.result }}" == "success" ] && \
   [ "${{ needs.docs-index.result }}" == "success" ] && \
   [ "${{ needs.numeric-parse-stale.result }}" == "success" ]; then
```

### 2.3 `numeric-parse-stale` 的「红 → 绿」两态（都必须显式说明）

**任务书原文**：R349-B 只负责接线 + 注明「因 C 路未清理腐化而预期判红」。

**R349-B 接线当时的实测（2026-12-29，C 路清理前）**：

```
$ node scripts/check-numeric-parse.mjs --check-stale
FAIL: 11 条腐化豁免（stale）—— 清单已与现实脱节，请人工裁定后清理（可用 --prune-stale 打印建议清单）。
exit=1
```

- `staleExemptionCount = 11`，`activeExemptions = []`（**没有任何一条豁免还在真正生效**），
  11 条原因**全部为 `no-hits`**。
- **真实裸解析命中为 0**（`violations: []`）—— 这 11 个文件都已经迁移干净了，豁免条目形同虚设。
- **R349-B 未改** `scripts/check-numeric-parse.mjs` 的 `AUTO_EXEMPT_FILES`（**本路一条未删**）：
  任务书「目录互斥」节明确该数组与 **R349-C** 范围重叠，**B 不得动**；清腐化由 **C** 执行。

**R349-C 清理完成后的复测（2026-12-29）**：

```
$ node scripts/check-numeric-parse.mjs --check-stale
{ "ok": true, "exitCode": 0,
  "scannedFiles": 199, "violations": [],
  "exempt": [ ...5 条 ALLOWLIST 逐项锚点豁免... ],
  "staleExemptions": [], "activeExemptions": [], "staleExemptionCount": 0,
  "staleAnchors": [], "activeAnchors": [ ...5 条，anchorHits 均为 1... ],
  "staleAnchorCount": 0 }
exit=0
```

- ✅ **`AUTO_EXEMPT_FILES` 已归零**（`staleExemptionCount: 0`）→ 这道 CI 门禁**现在是绿的**。
- ✅ **`staleAnchorCount: 0`** —— R349-C 的锚点失配检测同样干净，
  保留的 5 条 `ALLOWLIST` 逐项锚点豁免**全部仍然有效**（`activeAnchors` 5 条，`anchorHits` 均为 **1**）。
- ✅ **`--check-anchor-stale` → exit 0** —— R349-C 新增的锚点腐化检测也一并接进了本 job 的**第二个 step**。
- **结论**：这道门禁的**两种状态都被实测到** —— 「腐化存在时它就红，清理完成后它就绿」。
  **不需要**（也不应）用 `continue-on-error` 绕过。

**清腐化的正确姿势**（供 C 路 / 主管参考）：

1. `node scripts/check-numeric-parse.mjs --prune-stale` → 拿到建议删除清单（**只打印，不落盘**）。
2. 逐条人工裁定该文件**现在真的还有裸解析吗**：
   - 有 → **不能删**：先修代码（迁到 `src/lib/api/pagination.ts` helper），修完再删条目；
   - 没有 → 可以删。
3. 删后复跑 `node scripts/check-numeric-parse.mjs --check`（必须仍 **exit 0** / `violations: []`）
   与 `--check-stale`（目标 **exit 0** / `staleExemptionCount: 0`）。
4. **禁止**为了删豁免把代码改坏；**禁止**为了让门禁变绿而放宽规则。

### 2.4 `docs-index` 的修复路径（为什么不给它加自动修复）

`docs/INDEX.md` 的自动区块由 `node scripts/gen-docs-index.mjs --write` 生成，
`--check` 校验「自动区块 == 磁盘（**git 已跟踪**）现状」。

- 修复 = 本地跑 `--write` → 人工核对「导航 / 最新更新」等**手工区**（脚本不覆盖）→ 把 `docs/INDEX.md` 一并提交。
- ⚠️ **清单口径 = Git 已跟踪文件**（T1010 修正）：自动区块只收 `git ls-files --cached -- docs` 的结果，
  **未跟踪文件不进区块** —— 这保证了「本地 `--check`」与「CI 全新 checkout 的 `--check`」结论一致，门禁才有意义。
  副作用：**新增文档后必须先让文件进入 git 跟踪**（本轮由主管统一 `git add`），否则本地 `--write` 也不会把它写进区块。

### 2.5 追加第三道命令：锚点型腐化检查（`--check-anchor-stale`）

**为什么由本路接**：R349-C 给 `scripts/check-numeric-parse.mjs` 加了第二个**正交**的腐化开关
`--check-anchor-stale`（管 `ALLOWLIST` 逐项锚点豁免的**锚点失配**），但 C 路报告里明确写着：

> 「`--check-anchor-stale` 尚未接入 CI workflow —— 本轮**未改 `.github/**`**（禁改范围）。
> 若要 CI 卡口需另开显式开关（本次未做，避免影响既有 CI 行为）。… 当前已 exit 0，可直接接入。」

`.github/**` 正是**本路**的范围，故本路接入。

- **接线方式**：作为 `numeric-parse-stale` job 内的**第二个 step**（不单开 job）——
  两个开关跑的是同一个脚本、同一批文件，只是腐化维度不同；合在一个 job 里，
  失败时看日志即可区分是「路径型」还是「锚点型」腐化。
- **硬门语义**：**无 `continue-on-error`、无 `|| true`** → 非 0 即 job 红。
- **退出码语义**：`0` = 无腐化锚点（锚点全部命中）；`1` = 存在腐化锚点（`staleAnchorCount > 0`）；`2` = 参数错误 / 根目录不存在。
- **实测（2026-12-29）**：`node scripts/check-numeric-parse.mjs --check-anchor-stale` → **exit 0**、
  `staleAnchorCount = 0`、`activeAnchors` **5 条全部命中**（`anchorHits` 均为 1）。
- **零新增 `continue-on-error`** → 仍然**不需要**改 `CI-GATE-REGISTRY.json`。

### 2.6 零新增 `continue-on-error` —— 边界结论

- 本轮新增的 2 个 job **没有引入任何 `continue-on-error`**。
- 因此**不需要**改仓库根的 `CI-GATE-REGISTRY.json` —— 该文件不在 `scripts/` 目录里，
  按任务书「你的范围」与「边界」约定属于**本路范围之外**，**未擅自改动**。
- 实测确认（见 §四）：`Registered: 36 / Unregistered: 0`、总 continue-on-error **36**，
  与 R349-B 改动前**逐位一致**（改动前也是 36 / 0 / 36）。
- **申请**：本路**不需要**新增 `continue-on-error`，故无申请事项。若主管后续决定把
  `numeric-parse-stale` 临时降级为报告项（而非修 C 路的腐化），那属于**新增 `continue-on-error`**，
  **必须**先在 `CI-GATE-REGISTRY.json` 登记再改 CI —— 届时请主管指示由谁执行。

### 2.7 YAML 语法校验

用 `js-yaml` 解析 `.github/workflows/ci.yml`，确认结构正确：

```
jobs: setup,security,lint,typecheck,contract-check,test-unit,build,test-e2e,docker,
      pre-deploy,deploy-staging,deploy-production,test-nested-frontend,script-tests,
      docs-index,numeric-parse-stale,summary
docs-index steps: actions/checkout@v4 | 设置 Node.js | 文档索引自动区块校验（--check）
stale steps:      actions/checkout@v4 | 设置 Node.js | 守卫豁免腐化检查（--check-stale）
summary needs:    lint,typecheck,test-unit,test-nested-frontend,script-tests,docs-index,
                  numeric-parse-stale,build,test-e2e,docker,pre-deploy,deploy-staging,deploy-production
```

---

## 三、文档口径回填

### 3.1 `docs/QUALITY-GATES.md`

| 位置 | 改动 |
|---|---|
| **文首** | 补「R349-B 修订（2026-12-29）」说明行 + 报告路径 |
| **§7.4 文档索引一致性** | 新增「**CI 接线（R349-B 落地，2026-12-29）**」小节：硬门语义、为何单开 job、**为何不做自动 `--write` 兜底**、修复路径、零新增 continue-on-error 的结论、背景（此前只在 `backend-ci.yml:547`）、依赖说明（不需要 `pnpm install`） |
| **§7.9 裸数值解析守卫** | 新增「**腐化豁免 (stale) 口径（R348-A 新增能力 / R349-B 接入 CI / R349-C 完成清理）**」大节：三种口径对照表、腐化原因三判定表、**腐化清单历史沿革表**（R347-C 11 条 → R348-A 11/11 腐化 → R349-C 清理为 0 条）、CI 接线说明、遇 stale 红的处置 4 步 |
| **§7.9「自动豁免文件清单会漂移」条目** | 口径升级：R347-C 的「11 条里只有 2 个含字面量」已被 R348-A 的更精确口径取代 —— 词法层已剥离注释，那 2 处注释里的字面量**不算命中**，故 11 条**全部**腐化 |
| **一览表第 18 行** | 补「**18·附**」附属子口径行（`--check-stale`），**明确标注不计入 21 道门禁计数**（它是第 18 行的延伸视角，`scripts/run-quality-gates.mjs` 的 `GATES` 清单本轮未收录它） |
| **文末「附：文档自动清单门禁」** | 补「R349-B 起该门禁已是主 CI 硬门」说明 |
| **文末「收口复核清单」** | 补 `--check-stale` 一项（含「C 路清理前 11 条腐化 / exit 1 → 清理后 exit 0」的沿革标注） |

**按实跑回填的关键数字**（全部来自 §四 的实跑）：

- numeric-parse 违规口径：**扫描 199 文件 / `violations: []`（0 违规）/ `exempt: 5`（5 豁免）**。
- numeric-parse 腐化口径：**`staleExemptionCount: 0` / `activeExemptions: []` / `staleAnchorCount: 0`**（R349-C 清理后复测；接线当时为 11 条腐化 / exit 1）。
- 文档索引：`--check` **exit 0**；自动区块 **1265** 个文档文件（`reports/` **629** 篇）。

### 3.2 `CHANGELOG.md`

**仅追加**一段 `## [未发布] / 2026-12-29（R344–R349：质量收口增量 …）`，位于文件顶部（既有段落全部保留，未重写 / 未删除）：

- 「📊 实测数字」表（7 行，全部实跑值）；
- 「🔧 CI 门禁」段（2 个新 job 的背景与硬门语义、零新增 continue-on-error 的结论、`summary` 同步）；
- 「📚 文档」段（本路 3 份文档的改动摘要）；
- 「⚠️ 备注与风险」段（边界声明、`numeric-parse-stale`「红 → 绿」两态沿革说明、「5 豁免 ≠ 腐化数」的辨析、R344–R349 各路增量表）。
- **版本口径**：根 `package.json` = **1.14.4**，**本轮未 bump 版本号**。

### 3.3 `README.md`

- 新增「**🛡️ R344–R349 质量收口摘要（2026-12-28 ~ 2026-12-29）**」章节（5 个小节）：
  1️⃣ 主 CI 新增两道硬门 ｜ 2️⃣ 裸数值解析守卫三种口径别搞混 ｜ 3️⃣ R344–R349 增量补登表 ｜ 4️⃣ 本轮收口实测表 ｜ 5️⃣ 复现命令 + 边界声明。
- 版本历史表新增一行 `| **未发布** | 2026-12-29 (R344–R349) | … |`。

---

## 四、验收命令与实测输出

全部**实跑**（2026-12-29，仓库 `/root/.openclaw/workspace`）。

### 4.1 `node scripts/check-numeric-parse.mjs --json` → **exit 0**

```
scannedFiles: 199
violations: []
exempt: 5
exit=0
```

### 4.2 `node scripts/check-numeric-parse.mjs --check-stale` → **exit 0**（✅ C 路清理后复测）

```
staleExemptionCount = 0
activeExemptions = []
staleAnchorCount = 0
activeAnchors = 5 条（anchorHits 均为 1）
scannedFiles = 199
violations = []
exit=0
```

**接线当时（C 路清理前）的实测留档**：`exit 1` / `staleExemptionCount = 11` / 11 条原因全部 `no-hits`
（清单见 §2.3 与 `docs/QUALITY-GATES.md` §7.9 的历史沿革表）。

**R349-C 清理掉的 11 条腐化条目**（历史留档，均为 `no-hits`）：

| # | 路径 | 原因 |
|---|---|---|
| 1 | `src/app/api/analytics/metrics/route.ts` | `no-hits` |
| 2 | `src/app/api/feedback/route.ts` | `no-hits` |
| 3 | `src/app/api/ratings/route.ts` | `no-hits` |
| 4 | `src/app/api/tasks/route.ts` | `no-hits` |
| 5 | `src/app/api/export/jobs/route.ts` | `no-hits` |
| 6 | `src/app/api/vitals/route.ts` | `no-hits` |
| 7 | `src/app/api/rate-limit/route.ts` | `no-hits` |
| 8 | `src/app/api/web-vitals/route.ts` | `no-hits` |
| 9 | `src/app/api/export/sync/route.ts` | `no-hits` |
| 10 | `src/app/api/import/preview/route.ts` | `no-hits` |
| 11 | `src/app/api/multimodal/image/route.ts` | `no-hits` |

### 4.3 `node scripts/gen-docs-index.mjs --check` → **exit 0**

```
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```

### 4.4 `node scripts/ci/gate-registry-check.cjs` → **exit 0**

```
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0
✅ All continue-on-error occurrences are properly registered.
exit=0
```

> 与 R349-B 改动前**逐位一致**（改动前同样 36 / 36 / 0）→ **零新增 `continue-on-error`** 确认。

### 4.5 `node scripts/run-quality-gates.mjs`（默认安全子集）→ **17/17 PASS，exit 0**

```
质量门禁执行器（R337-C）— 2026-12-28T22:30:41.833Z
模式：默认安全子集

门禁 id                    状态    耗时        标题
------------------------------------------------------------------------------
circular-deps            PASS  89.6s     循环依赖（madge --circular）
lint                     PASS  148.0s    lint（eslint src，errors=0 / warnings≤6）
env-example-consistency  PASS  706ms     环境变量示例一致性（check-env-example）
env-examples-generated   PASS  596ms     环境变量示例生成物同步（generate-env-examples --check）
env-doc-table            PASS  101ms     环境变量总表同步（gen-env-doc-table --check）
openapi-paths-generator  PASS  376ms     OpenAPI 路径生成器自洽（generate-openapi-paths --check）
openapi-lint             PASS  245ms     OpenAPI 规范 lint（openapi-lint --strict）
openapi-sync             PASS  188ms     OpenAPI 契约同步（openapi-sync --strict）
ci-gate-registry         PASS  78ms      CI 门禁注册表零漂移（gate-registry-check）
docs-index               PASS  130ms     文档索引一致性（gen-docs-index --check）
api-test-coverage        PASS  3.2s      API 路由契约测试覆盖（audit-api-test-coverage --check）
script-units-node        PASS  62.1s     脚本单测层 · node:test 子集（磁盘实测分层）
script-units-vitest      PASS  14.6s     脚本单测层 · Vitest 子集（vitest run）
numeric-parse-guard      PASS  333ms     裸数值解析守卫（check-numeric-parse --json）
i18n-keys-audit          PASS  341ms     i18n key 静态审计（check-i18n-keys）
image-loading-guard      PASS  1.0s      next/image 加载属性守卫（check-image-loading）
pwa-validation           PASS  140ms     PWA 资产校验（validate-pwa）

汇总：共 17 道，通过 17，失败 0，跳过 0
exit=0
```

> ✅ `docs-index` 在执行器里是 **PASS**（说明 `--write` 之后 `--check` 已一致）。
> ⚠️ 注意：**执行器里没有 `--check-stale` 这一项**（本轮未改 `scripts/run-quality-gates.mjs`，
> 它在 C 路范围内；`--check-stale` 是第 18 行的**附属子口径**，本轮只接进了 CI）。

### 4.5b 收尾复跑（全部 PASS，2026-12-29 06:5x，C 路清理完成后）

```
$ node scripts/check-numeric-parse.mjs --json
scanned 199 | violations 0 | exempt 5 | staleExemptionCount 0 | staleAnchorCount 0
exit=0

$ node scripts/check-numeric-parse.mjs --check-stale   → exit=0
$ node scripts/gen-docs-index.mjs --check               → exit=0
$ node scripts/ci/gate-registry-check.cjs
Total continue-on-error occurrences: 36 | Registered: 36 | Unregistered: 0 | exit=0

$ node scripts/run-quality-gates.mjs
circular-deps PASS | lint PASS | env-example-consistency PASS | env-examples-generated PASS
env-doc-table PASS | openapi-paths-generator PASS | openapi-lint PASS | openapi-sync PASS
ci-gate-registry PASS | docs-index PASS | api-test-coverage PASS
script-units-node PASS | script-units-vitest PASS | numeric-parse-guard PASS
i18n-keys-audit PASS | image-loading-guard PASS | pwa-validation PASS
汇总：共 17 道，通过 17，失败 0，跳过 0 | exit=0
```

YAML 语法与结构校验（`js-yaml` 解析 `.github/workflows/ci.yml`）：
```
docs-index: true | numeric-parse-stale: true | summary.needs 含两 job: true
```

### 4.6 `node scripts/check-env-example.mjs` → **exit 0**

```
扫描源码中的环境变量: 293
.env.example 声明: 346，缺失: 0
.env.production.example 声明: 315，缺失: 0
ℹ .env.example 中有 53 个变量未被源码直接引用（其中 36 个被部署编排消费，属预期保留项）
✔ 检查通过。
exit=0
```

### 4.7 `node scripts/check-image-loading.mjs` → **exit 0**

```
checked=33 failures=0
附加清单 vs 自动发现 —— 漂移:
  附加清单中已不在自动发现结果里的条目（0）:
  自动发现但不在附加清单里的文件（17，仅信息）:
注：漂移为**信息性报告**，不影响退出码。
exit=0
```

### 4.8 `docs/INDEX.md` 生成前后 diff

```diff
- > 统计：**1264** 个文档文件（.md/.yaml）；其中 **0** 个尚未纳入 git 跟踪。
- > 生成日期：2026-12-28
+ > 统计：**1265** 个文档文件（.md/.yaml）；其中 **0** 个尚未纳入 git 跟踪。
+ > 生成日期：2026-12-29
- - **`reports/`** — 审查/审计报告归档 — 628 篇
-   - 过程/报告流水账，按文件名与日期索引，不逐条展开（共 628 个文件）
+ - **`reports/`** — 审查/审计报告归档 — 629 篇
+   - 过程/报告流水账，按文件名与日期索引，不逐条展开（共 629 个文件）
```

- `reports/` 628 → **629** 篇：新增的 1 篇是 **R348-A 的报告**（本轮开始前已被主管 `git add` 跟踪，
  但 `docs/INDEX.md` 尚未刷新 → 这正是「索引漂移」的活证据）。
- **本路同时在 `docs/INDEX.md` 的**手工区**补了「R344–R349 系列」条目**（含 R349-B / R349-C 的报告直链，
  共 **10 条**，已逐条实测本地链接可达），以及一条 R349-B 主 CI 新增两道硬门的说明。
  手工区**不在** `--write` 的覆盖范围内（脚本只重写自动区块），因此这条登记**不会**被脚本冲掉。

---

## 五、`docs/INDEX.md` 的最终状态与主管收口动作

### 5.1 本路收尾时的实测状态

| 检查 | 实测 |
|---|---|
| `node scripts/gen-docs-index.mjs --write` | ✅ `✓ 已更新 docs/INDEX.md（1265 个文件）` |
| `node scripts/gen-docs-index.mjs --check` | ✅ `✓ docs/INDEX.md 自动区块与磁盘现状一致`、**exit 0** |
| 自动区块计数 | **1265** 个文档文件；`docs/reports/` **629** 篇 |
| 手工区「R344–R349 系列」条目 | **10 条**报告直链，逐条实测本地链接**全部可达** |

### 5.2 ⚠️ 主管收口时必须再跑一次 `--write`（原因）

`gen-docs-index.mjs` 的清单口径是 **`git ls-files --cached -- docs`**（**只收 Git 已跟踪文件**，T1010 修正）。
本路**未执行 `git add`**（任务书铁律），因此收尾时以下文件仍是**未跟踪**状态：

```
?? docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md   ← 本报告
?? docs/reports/2026-12-29-R349-C-anchor-exemption-staleness.md  ← C 路报告
```

→ 它们**不会**出现在自动区块里（`reports/` 计数在主管 `git add` 后会变成 **631**）。
本路已在**手工区**手工登记了 R344–R349 全部 10 条报告直链（含未跟踪的 B / C 两篇），
所以**索引可读性**不依赖 `git add`；但**自动区块的计数**需要主管入库后刷新：

```bash
git add docs/            # 让 A / B / C 三路的报告与本轮所有文档进入跟踪
node scripts/gen-docs-index.mjs --write
node scripts/gen-docs-index.mjs --check   # 必须 exit 0
git add docs/INDEX.md
```

> 这是脚本的**设计口径**（清单 = Git 事实源），不是本路的疏漏 ——
> 正因如此，「本地 `--check`」与「CI 全新 checkout 的 `--check`」才会得出**同一结论**，门禁才有意义。

### 5.3 R349-A 报告的时序

R349-A 的报告在本路收尾时**尚未出现**（`docs/reports/` 下只有 R349-B 与 R349-C 两篇）。
A 路报告落地后同样需要主管 `git add` + 重跑 `--write` 才能进自动区块。

---

## 六、遗留问题与交接

| # | 事项 | 状态 | 责任方 |
|---|---|---|---|
| 1 | **`numeric-parse-stale` job 当前为红** | ✅ **已解除** —— R349-C 清理完 11 条腐化后，R349-B 复测 **exit 0** / `staleExemptionCount: 0` | 已闭环 |
| 2 | **11 条腐化豁免的具体清理** | ✅ **已由 R349-C 完成**（`AUTO_EXEMPT_FILES` 归零） | 已闭环 |
| 3 | **`CI-GATE-REGISTRY.json`** | **未改**（零新增 continue-on-error，不需要改） | — |
| 4 | **A / C 两路的报告文件** | C 路报告已落地（未跟踪）；**A 路报告尚未出现** | A / C 两路；主管 `git add` 后需**再跑一次 `--write`**（见 §5.2） |
| 5 | **`scripts/run-quality-gates.mjs` 未收录 `--check-stale` / `--check-anchor-stale`** | 本轮未改（`scripts/**` 属 C 路）；两道腐化门已进 **CI workflow** | **R349-C**（若认为执行器也需收录） |
| 6 | **`git add` / `git commit`** | **本路未执行**（铁律） | **主管**统一入库 |
| 7 | **R349-A / R349-C 的增量数字** | 本路**转引自任务书与各路报告，未逐一复核** | A / C 两路自行登记 |
| 8 | **R349-A 报告尚未落地** | 本路收尾时 `docs/reports/` 下只有 R349-B / R349-C 两篇 | A 路 |

### 6.1 给主管的一句话总结

本路把「**文档索引漂移**」与「**豁免清单腐化**」这两件长期靠人记的事，变成了 **CI 自动拦截**，
且**零新增 `continue-on-error`**（`CI-GATE-REGISTRY.json` 无需改动）。
`numeric-parse-stale` 这道门在 C 路清理完 11 条腐化后**已转绿**（红 → 绿两态都实测到），**不需要**任何豁免或降级。

---

## 七、边界自检

- [x] 只改 `docs/**`、`CHANGELOG.md`、`README.md`、`.github/workflows/**`（+ 本报告）。
- [x] **未改** `scripts/**`、`7zi-backend/**`、`workflow-engine/**`。
- [x] **未改** `scripts/check-numeric-parse.mjs` 的 `AUTO_EXEMPT_FILES`（本路一条未删；清理由 C 路执行）。
- [x] **未改** 仓库根 `CI-GATE-REGISTRY.json`。
- [x] **未执行** `git add` / `git commit` / `git reset` / `git clean` / `git checkout` / push。
- [x] **零新增 `continue-on-error`** → 无需申请改 `CI-GATE-REGISTRY.json`。
- [x] 所有数字**来自实跑**，未编造；文档未为好看而放宽任何规则。
- [x] **未 bump 版本号**（根 `package.json` 仍为 1.14.4）。
