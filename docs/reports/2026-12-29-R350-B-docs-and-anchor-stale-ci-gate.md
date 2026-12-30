# R350-B 报告 —— 文档更新 + CI 硬门新功能（锚点豁免腐化）

- **轮次**：R350 / R350-B
- **日期**：2026-12-29（采样时刻 **10:3x–10:5x GMT+8**）
- **工作副本**：`/root/.openclaw/workspace`
- **范围**：`docs/**`、`CHANGELOG.md`、`README.md`、`.github/workflows/**`
- **版本口径**：根 `package.json` = **1.14.4**（唯一事实源），**本轮未 bump 版本号**
- **任务书**：`DEV_TASKS_20261229_1013_R350.md` → 「一、本轮任务 → R350-B」+「二、全局铁律」

---

## 零、执行摘要

| # | 要求 | 状态 |
|---|------|------|
| 1 | CI 硬门接线：`node scripts/check-numeric-parse.mjs --check-anchor-stale`，无 `continue-on-error`、无 `\|\| true` | ✅ 新增独立 job `numeric-parse-anchor-stale` |
| 2 | 不重写 R349-B 既有 job；不把 env-catalog 命令接进 CI | ✅ 两个既有 job 原样未动；env-catalog 未接 |
| 3 | 零新增 `continue-on-error` → 不改 `CI-GATE-REGISTRY.json` | ✅ 实测 `Registered: 36 / Unregistered: 0`；该文件**未改动** |
| 4 | `docs/QUALITY-GATES.md` 回填 R350 增量（新增「锚点腐化口径」小节 + R349→R350 实测数字） | ✅ §7.9 新增小节 + 对照表 + 清单 + 一览表标注 |
| 5 | `CHANGELOG.md` / `README.md` 补 R350 增量，不 bump 版本 | ✅ 均为**纯追加**，版本仍 1.14.4 |
| 6 | `docs/INDEX.md` 由本路最后 `--write` 生成且 `--check` exit 0 | ✅ `--write` + `--check` exit **0** |

---

## 一、关键发现：主管基线与工作区现状的差异（**须留档**）

任务书「零、主管实测基线」记：

> `--check-anchor-stale` **尚未接入任何 CI workflow**（`grep -rn "check-anchor-stale" .github/workflows/` → 0 处）

**实测复核（2026-12-29 10:3x）**：

```bash
$ git show HEAD:.github/workflows/ci.yml | grep -c "check-anchor-stale"
0
$ grep -rn "check-anchor-stale" .github/workflows/
.github/workflows/ci.yml:1202:      #   R349-C 给 `check-numeric-parse.mjs` 加了第二个正交的腐化开关 `--check-anchor-stale`：
.github/workflows/ci.yml:1204:      #     - `--check-anchor-stale` 只管**锚点型**腐化（ALLOWLIST 逐项锚点豁免的锚点失配）
.github/workflows/ci.yml:1206:      #   R349-C 报告里明确写了：「`--check-anchor-stale` 尚未接入 CI workflow ——
.github/workflows/ci.yml:1222:      - name: 守卫锚点豁免腐化检查（--check-anchor-stale）
.github/workflows/ci.yml:1223:        run: node scripts/check-numeric-parse.mjs --check-anchor-stale
```

**结论（重要）**：

1. **对 `HEAD`（`ec6068bc3b`）而言，主管的「0 处」基线是准确的** —— 已提交的版本确实没有这道门。
2. **工作区里已存在 R349-B 的未提交在制品**（`git status` 显示 `.github/workflows/ci.yml` 为 `M`），
   该在制品**已把 `--check-anchor-stale` 作为 `numeric-parse-stale` job 的第二个 step 接了进去**。
   → 主管的 `grep` 很可能是在在制品落盘**之前**跑的，或只对 `HEAD` 跑的。
3. **本路的处置**：**不重写、不删除、不修改** R349-B 的既有 job 与既有 step；
   **纯追加**一个**自成一体的独立 job** `numeric-parse-anchor-stale`。
   这样做的理由（也是为什么不能只在既有 job 里加 step 就收工）：
   - **归属清晰**：本 job 是「锚点型腐化」这一维度的**独立拥有者** ——
     红了就是锚点豁免失配，不必去 `numeric-parse-stale` 的日志里分辨是路径型还是锚点型。
   - **不依赖在途改动**：R349-B 的接线目前仍是**未入库**的工作区在制品；
     本 job 自成一体，即使那批在制品被回退，锚点硬门依然在。
   - 与 `numeric-parse-stale` 的 `--check-stale`（路径型）**正交**：
     两者跑同一个脚本、同一批文件，只是腐化维度不同。

> ⚠️ **重复执行留档（须主管裁决）**：R349-B 在制品已在 `numeric-parse-stale` 内跑过一次
> `--check-anchor-stale`；本 job 是**追加**的独立门，**故意**重复一次（理由见上）。
> 合并收口时是否保留其中一个，由**主管裁决**；**本轮未改** R349-B 的既有 job。

---

## 二、变更文件清单

| 文件 | 变更类型 | 摘要 |
|---|---|---|
| `.github/workflows/ci.yml` | **追加** | 新增独立 job `numeric-parse-anchor-stale`（硬门）；`summary` job 的 `needs` + 状态表格 + 硬门判定条件 + Summary 文案同步 |
| `docs/QUALITY-GATES.md` | **追加** | §7.9 新增「**锚点腐化口径**」小节（一句话口径 / 四种腐化原因 / 「默认仅报告不删」承诺表 / `anchorHits` 口径一致性 / R349→R350 实测对照表 / 重复执行留档）；一览表第 18 行「18·附」补标注；收口复核清单补 2 项；文首补「R350-B 修订」摘要块 |
| `CHANGELOG.md` | **追加** | 新增「[未发布] / 2026-12-29（R350-B：锚点豁免腐化独立 CI 硬门 + 「锚点腐化口径」文档回填）」整段（实测数字表 / CI 门禁 / 文档 / 备注与风险） |
| `README.md` | **追加** | 新增「🛡️ R350 增量：锚点豁免腐化独立 CI 硬门（2026-12-29）」章节；版本历史表补 R350-B 一行 |
| `docs/reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md` | **新增** | 本报告 |
| `docs/INDEX.md` | **重生成** | 由 `node scripts/gen-docs-index.mjs --write` 生成（自动区块） |

### 未改动（明确声明）

- `CI-GATE-REGISTRY.json`（仓库根）—— **零新增 `continue-on-error`** → 无需登记，**未动**。
- `scripts/**` —— **未动一个字节**（含 `scripts/check-numeric-parse.mjs`、`scripts/lib/guard-stale.mjs`、`scripts/gen-docs-index.mjs`、`scripts/run-quality-gates.mjs`、`scripts/ci/gate-registry-check.cjs`）。
- `7zi-backend/**`、`workflow-engine/**` —— **未动**。
- R349-B 已接的 `docs-index` job 与 `numeric-parse-stale` job —— **原样保留，未重写、未删除**。
- 未执行 `git add` / `git commit` / `git reset` / `git clean` / `git checkout` / force push。
- **零新增依赖**（`js-yaml` 是仓库**已有**依赖，仅用于本轮**本地**校验 YAML 可解析，未写进任何项目文件）。

---

## 三、CI 硬门接线详情

### 3.1 新增 job

`.github/workflows/ci.yml`：

```yaml
  numeric-parse-anchor-stale:
    name: 锚点豁免腐化检查 (check-numeric-parse --check-anchor-stale)
    runs-on: ubuntu-latest
    timeout-minutes: 5
    needs: [setup]
    steps:
      - uses: actions/checkout@v4

      - name: 设置 Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}

      - name: 锚点豁免腐化检查（--check-anchor-stale）
        run: node scripts/check-numeric-parse.mjs --check-anchor-stale
```

- **无 `continue-on-error`**、**无 `|| true`**、**无**「自动 `--write`/`--prune-stale` 后提交」式兜底
  → 非 0 即 job 红。
- **不需要 `pnpm install`**：脚本是纯 Node 实现（只用 `node:fs` / `node:path`），省 runner 时间。
- job 内含完整背景注释（为什么锚点型豁免容易腐化、两个失配方向、为什么单开 job、重复执行说明）。

### 3.2 `summary` job 同步

- `needs` 增加 `numeric-parse-anchor-stale`；
- 状态表格新增一行「锚点豁免腐化检查（硬门，R350-B）」；
- **硬门判定条件**由 4 项扩展为 **5 项**：

```bash
if [ "${{ needs.typecheck.result }}" == "success" ] && \
   [ "${{ needs.build.result }}" == "success" ] && \
   [ "${{ needs.docs-index.result }}" == "success" ] && \
   [ "${{ needs.numeric-parse-stale.result }}" == "success" ] && \
   [ "${{ needs.numeric-parse-anchor-stale.result }}" == "success" ]; then
```

- Summary 文案补「锚点豁免腐化检查为**硬门**（R350-B）：失败即阻断流水线，请勿用 continue-on-error / || true 绕过。」

---

## 四、验收命令与实跑输出

> 全部为 **2026-12-29 10:3x–10:5x GMT+8** 的实跑输出，**无任何沿用值**。

### 4.1 `node scripts/ci/gate-registry-check.cjs` → exit 0 / Unregistered 0

```
=== Summary ===
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0

✅ All continue-on-error occurrences are properly registered.
exit=0
```

**零新增 `continue-on-error` 的独立佐证**：

```bash
$ grep -c "continue-on-error: true" .github/workflows/ci.yml
7
$ git diff .github/workflows/ci.yml | grep "^+" | grep -c "continue-on-error: true"
0
```

> 本轮 diff 里 `+` 行出现的 `|| true` **全部在注释与告警文案里**（`#   - 无 \`|| true\`` 等），
> **没有一处是实际 shell 逻辑**。`CI-GATE-REGISTRY.json` 因此**无需改动**（且**未改动**）。

### 4.2 `node scripts/gen-docs-index.mjs --check` → exit 0

```
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```

### 4.3 `node scripts/run-quality-gates.mjs --only docs-index` → PASS

```
质量门禁执行器（R337-C）— 2026-12-29T02:36:32.013Z
模式：--only docs-index

门禁 id                    状态    耗时        标题                                 说明
--------------------------------------------------------------------------------------------------
docs-index               PASS  157ms     文档索引一致性（gen-docs-index --check）

失败摘要：
（无失败门禁）

汇总：共 1 道，通过 1，失败 0，跳过 0
exit=0
```

### 4.4 锚点硬门命令本体

```bash
$ node scripts/check-numeric-parse.mjs --check-anchor-stale
```

| 字段 | 实测值 |
|---|---|
| 退出码 | **0** |
| `ok` | `true` |
| `scannedFiles` | **199** |
| `violations` | `[]`（**0**） |
| `exempt` | **5** |
| `staleAnchorCount` | **0** |
| `staleAnchors` | `[]` |
| `activeAnchors` | **5** 条，`anchorHits` **均为 1** |

`activeAnchors` 逐条（实跑）：

| # | 文件 | 锚点 | `anchorHits` |
|---|---|---|---|
| 1 | `src/app/api/health/route.ts` | `Number.parseInt(trimmed, 10)` | 1 |
| 2 | `src/app/api/github/issues/route.ts` | `parseInt(rateLimitReset)` | 1 |
| 3 | `src/app/api/github/commits/route.ts` | `parseInt(rateLimitReset)` | 1 |
| 4 | `7zi-frontend/src/app/api/email/route.ts` | `Number.parseInt(portRaw, 10)` | 1 |
| 5 | `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts` | `parseInt(parts[parts.length - 1], 10)` | 1 |

### 4.5 其余相关命令实跑

| 命令 | 退出码 | 关键输出 |
|---|---|---|
| `node scripts/check-numeric-parse.mjs --check` | **0** | `scannedFiles: 199` / `violations: []` / `exempt: 5` |
| `node scripts/check-numeric-parse.mjs --check-stale` | **0** | `staleExemptionCount: 0` / `activeExemptions: []` / `staleAnchorCount: 0` |
| `node scripts/check-numeric-parse.mjs --prune-stale` | **0** | 「腐化条目数：0」/「（无腐化条目 —— 无需清理）」 |

### 4.6 CI workflow YAML 可解析性

```bash
$ node -e "const y=require('js-yaml');const fs=require('fs');const d=y.load(fs.readFileSync('.github/workflows/ci.yml','utf8'));console.log('YAML OK');console.log(Object.keys(d.jobs).join(', '))"
YAML OK
setup, security, lint, typecheck, contract-check, test-unit, build, test-e2e, docker, pre-deploy, deploy-staging, deploy-production, test-nested-frontend, script-tests, docs-index, numeric-parse-stale, numeric-parse-anchor-stale, summary
```

新 job 结构实跑：

```json
{
  "name": "锚点豁免腐化检查 (check-numeric-parse --check-anchor-stale)",
  "runs-on": "ubuntu-latest",
  "timeout-minutes": 5,
  "needs": ["setup"],
  "steps": [
    { "uses": "actions/checkout@v4" },
    { "name": "设置 Node.js", "uses": "actions/setup-node@v4", "with": { "node-version": "${{ env.NODE_VERSION }}" } },
    { "name": "锚点豁免腐化检查（--check-anchor-stale）", "run": "node scripts/check-numeric-parse.mjs --check-anchor-stale" }
  ]
}
```

`summary.needs` 实跑（已含新 job）：

```
lint,typecheck,test-unit,test-nested-frontend,script-tests,docs-index,numeric-parse-stale,numeric-parse-anchor-stale,build,test-e2e,docker,pre-deploy,deploy-staging,deploy-production
```

### 4.7 全量执行器复跑（**须知悉：2 项失败，均非本路引入**）

```bash
$ node scripts/run-quality-gates.mjs
```

结果：**共 17 道，通过 15，失败 2，跳过 0**（exit 1）。

| 门禁 | 状态 | 归属 |
|---|---|---|
| `ci-gate-registry` | ✅ **PASS** | 本路相关 |
| `docs-index` | ✅ **PASS** | 本路相关 |
| `numeric-parse-guard` | ✅ PASS | 相关 |
| `env-example-consistency` | ❌ **FAIL** | **R350-C 范围**（`scripts/**`；`env-catalog` 缺 `NAME` 登记项） |
| `script-units-node` | ❌ **FAIL** | **R350-C / R350-A 范围**（`# tests 533 / # pass 519 / # fail 14`） |

> ⚠️ **这两项失败不是本路引入的回归** —— 二者分别落在 R350-C（`scripts/**`）与 R350-A（`7zi-backend/**`）的改动面，
> 本路**一行 `scripts/**` 都未动**。本路相关的 `ci-gate-registry` 与 `docs-index` 两项**均 PASS**。
> 主管基线（10:13）记录的 `17/17 PASS` 是在 R350-C/A 尚未落改动的时点测得的。

---

## 五、「锚点腐化口径」要点（已回填 `docs/QUALITY-GATES.md` §7.9）

**一句话口径**：

> **锚点失配 = 豁免失效 = 判腐化。默认仅报告不删。**

**为什么「失配」就等于「腐化」**：`ALLOWLIST` 每项是 `(file, anchor)` **双键**豁免，
真正生效的判定是「命中行的 excerpt 包含 anchor」（`isAllowed()`，`scripts/check-numeric-parse.mjs` L335）。
锚点对不上 → 这一项不再豁免任何东西 → 白名单还在、理由还漂亮，但守卫约束力被悄悄稀释，**无人察觉**。

**四个腐化原因**（`scripts/lib/guard-stale.mjs` 的 `detectStaleAnchors()`，先到先得，每条只归因一个）：

| 判定顺序 | 原因 | 含义 | 后果 | 正确修法 |
|---|---|---|---|---|
| 1 | `file-missing` | 目标文件已不存在 | 豁免彻底空转 | 删条目 / 恢复文件 |
| 2 | `not-scanned` | 文件在，但已不在扫描范围 | 豁免空转 | 修扫描根 / 删条目 |
| 3 | `anchor-missing` | 锚点文本**整份文件里找不到** | **豁免静默失效** | 同步锚点文本 / 删条目 + 改用 helper |
| 4 | `anchor-unused` | 锚点还在（只剩注释/字符串残骸），但**无任何命中行**用它 | **豁免名存实亡** | 删条目 / 同步锚点文本 |

**「默认仅报告不删」的逐场景承诺**：

| 场景 | 行为 |
|---|---|
| 无开关（`--json` / `--check` / 无参数） | 腐化只进 JSON **旁路字段**，**不影响退出码**；`ok` 仍只由 `violations.length === 0` 决定 |
| `--check-anchor-stale` | **判红**：存在腐化锚点 → 退出码 **1** |
| `--prune-stale` | **只打印**建议清单（`#` 注释行），**不落盘、不自动删除** |
| 任何模式 | **绝不自动删 `ALLOWLIST` 条目**、**绝不自动改业务代码** |

**`anchorHits` 与 `isAllowed()` 口径完全一致** → 脚本报告的「失配」与「实际豁免是否生效」是**同一个事实**，
不会出现「脚本说坏了、守卫其实还在用」的自相矛盾。

---

## 六、已知限制与风险

1. **`docs/INDEX.md` 的生成时机**：本路**最后**跑 `--write`。R350-A / R350-C 的报告**可能晚于本报告落盘**。
   - `gen-docs-index.mjs` 的清单口径是 **Git 已跟踪文件**（`git ls-files --cached -- docs`）——
     **未跟踪的新报告不会进区块** → 当前 `--check` exit 0 是**正确且可复现的**（与 CI 全新 checkout 结论一致）。
   - 若 R350-A/C 的报告入库（进入 git 跟踪）后 `--check` 报漂移，
     须由主管统一重跑 `node scripts/gen-docs-index.mjs --write`（这是既有约定，非本路遗留）。
   - **当前无漂移文件**：`--check` 实测 exit 0，未出现「因他人新报告导致的漂移」情形。
2. **重复执行**：`numeric-parse-stale`（R349-B 在制品）内已有一次 `--check-anchor-stale`，
   本路新增的 `numeric-parse-anchor-stale` job 会**再跑一次**。理由与留档见 §一。
   合并收口时是否保留其中一个 → **主管裁决**。
3. **全量执行器 2 项 FAIL**（`env-example-consistency` / `script-units-node`）→
   分别归属 R350-C 与 R350-A，**非本路引入**（见 §4.7）。
4. **本路未改 `scripts/**`** → `--check-anchor-stale` 的实现细节（判定逻辑、退出码）
   全部沿用 R349-C 的成果，本路**只做接线与文档**，**不改行为**。

---

## 七、收口复核清单（勾选自实跑）

- [x] `node scripts/ci/gate-registry-check.cjs` → **exit 0**、`Registered: 36 / Unregistered: 0`
- [x] `node scripts/gen-docs-index.mjs --check` → **exit 0**
- [x] `node scripts/run-quality-gates.mjs --only docs-index` → **PASS**、exit 0
- [x] `node scripts/check-numeric-parse.mjs --check-anchor-stale` → **exit 0**、`staleAnchorCount: 0`、`activeAnchors: 5`（`anchorHits` 均 1）
- [x] `node scripts/check-numeric-parse.mjs --check-stale` → **exit 0**、`staleExemptionCount: 0`
- [x] `node scripts/check-numeric-parse.mjs --check` → **exit 0**、`scannedFiles: 199`、`violations: []`、`exempt: 5`
- [x] `node scripts/check-numeric-parse.mjs --prune-stale` → **exit 0**、腐化条目 0
- [x] CI workflow YAML 可解析（`js-yaml`）→ **OK**，新 job 在 `jobs` 中，`summary.needs` 已含
- [x] CI 文件内**无新增未登记**的 `continue-on-error` → diff 的 `+` 行中 `continue-on-error: true` 计数 = **0**
- [x] `CI-GATE-REGISTRY.json` **未改动**（零新增 → 无需登记）
- [x] 版本**未 bump** → 根 `package.json` 仍 **1.14.4**
- [x] 未执行 `git add` / `git commit` / `git reset` / `git clean` / `git checkout` / force push
- [x] **零新增依赖**
