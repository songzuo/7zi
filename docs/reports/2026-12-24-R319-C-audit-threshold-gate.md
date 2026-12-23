# R319-C 报告：API 契约测试覆盖审计器 —— 覆盖率阈值门禁 `--min-coverage` + 按子树分组统计 / 缺口明细排序

- **轮次**：R319-C（新功能开发 + 代码优化 + 测试编写 + 文档更新）
- **日期**：2026-12-24
- **执行者**：R319-C 子代理
- **独占范围**：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`.github/workflows/api-test-coverage.yml`、`docs/INDEX.md`、`CHANGELOG.md`、`docs/API-ENDPOINTS.md`
- **任务书**：`DEV_TASKS_20261224_0213_R319.md`
- **上一轮报告**：`docs/reports/2026-12-24-R318-C-audit-tool-ci-gate.md`

---

## 1. 结论速览

| 项 | 变更前 | 变更后 |
| --- | --- | --- |
| 路由总数 | 196 | **196（不变）** |
| 已覆盖 | 177 | **177（不变）** |
| 零测试 | 19 | **19（不变）** |
| 覆盖率 | 90.3% | **90.3%（不变）** |
| `--check` 退出码 | 1 | 1（不变） |
| `--min-coverage <n>` 阈值门禁 | **不存在** | **新增（低于阈值 → exit 1）** |
| 按子树分组统计（`statsByGroup`） | **不存在** | **新增（全量子树聚合）** |
| 缺口明细排序 | 子树名升序 | **子树零测试数降序 → 子树名升序** |
| 自测用例 | 41 | **64（+23）** |
| 自测实测 | 41 pass / 0 fail | **64 pass / 0 fail** |

**关键口径声明**：本轮**未改动任何路由发现逻辑与覆盖判定逻辑**
（`collectRouteFiles()` / `hasContractTest()` / `groupKey()` 全部保持原样），
只**新增统计维度**（分组统计）与**新增门禁维度**（阈值），
因此覆盖率数值 **90.3% 前后完全一致**，不存在虚高或虚低。

---

## 2. 任务① 新功能 —— `--min-coverage <n>` 覆盖率阈值门禁

### 2.1 参数语义

- 阈值 n 为**百分比**，取值区间 `0 ≤ n ≤ 100`，可带小数（如 `90`、`90.5`、`66.67`）。
- 判定基准：实测覆盖率 = `result.totals.coverageRate × 100`。
  `coverageRate` 已在 `audit()` 内按 `Number((covered / total).toFixed(4))` 归一，
  **与报告/输出里显示的百分比同源** —— 避免「报告显示 90.3% 但门禁判不达标」的自相矛盾。
- 判定规则：**恰好等于阈值即通过**（`actualPercent >= minCoverage`），低于阈值 → `exit 1`。
- 非法阈值（非数字 / 负数 / > 100 / 缺值）→ `exit 2`（用法错误），与既有「用法错误 = 2」语义一致。

### 2.2 与 `--check` 的关系（两道门禁独立、可叠加）

| 场景 | 退出码 |
| --- | --- |
| `--check` 且存在零测试路由 | 1 |
| `--check` 且全部路由有测试 | 0 |
| `--min-coverage n` 且覆盖率 ≥ n | 0 |
| `--min-coverage n` 且覆盖率 < n | 1 |
| `--check --min-coverage n`，两者任一不达标 | 1 |
| `--check --min-coverage n`，两者均达标 | 0 |
| 阈值非法（非数字 / 越界 / 缺值） | 2 |

**`--check` 的严格性未被削弱**：实测「阈值达标（70）但仍有零测试路由」→ 仍 `exit 1`（自测用例
`R319-C: CLI: --check 与 --min-coverage 两道门禁独立生效` 锁定）。

### 2.3 代码改动点（`scripts/audit-api-test-coverage.mjs`）

**新增导出函数 `parseMinCoverage(raw)`**（约第 496–517 行）：

```js
export function parseMinCoverage(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { error: '--min-coverage 缺少阈值参数' };
  }
  const s = String(raw).trim();
  // 仅接受十进制数字（允许 90 / 90.5 / 0 / 100），拒绝 90% / abc / 1e2 / Infinity
  if (!/^\d+(\.\d+)?$/.test(s)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  const n = Number(s);
  if (!Number.isFinite(n)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  if (n < 0 || n > 100) {
    return { error: `--min-coverage 阈值超出范围: ${raw}（应为 0–100）` };
  }
  return { value: n };
}
```

**新增导出函数 `evaluateThreshold(result, minCoverage)`**（约第 203–222 行）：

```js
export function evaluateThreshold(result, minCoverage) {
  const actualPercent = Number((result.totals.coverageRate * 100).toFixed(4));
  if (minCoverage === null || minCoverage === undefined) {
    return { minCoverage: null, actualPercent, passed: true, failed: false, exitCode: 0 };
  }
  const passed = actualPercent >= minCoverage;
  return { minCoverage, actualPercent, passed, failed: !passed, exitCode: passed ? 0 : 1 };
}
```

**`parseArgs()`** 新增 `--min-coverage <n>` 与 `--min-coverage=<n>` 两种写法，
默认 `minCoverage: null`（未启用），非法值返回 `{ error }` → `exit 2`。

**`main()`** 在 `audit()` 之后计算 `threshold = evaluateThreshold(result, parsed.minCoverage)`，
不达标时向 **stderr** 打印 `error: 覆盖率 X% 低于阈值 Y%`，
并把阈值结论注入三种输出模式（text / json / markdown）。

### 2.4 JSON 输出新增字段（向后兼容）

```json
{
  "ok": false,
  "exitCode": 1,
  "gateExitCode": 0,
  "threshold": {
    "minCoverage": 70,
    "actualPercent": 75,
    "passed": true,
    "failed": false,
    "exitCode": 0
  }
}
```

- `exitCode`：**保持 R318-C 语义不变**（存在零测试路由 → 1，否则 0），
  避免破坏既有 CI / 脚本消费方；
- `gateExitCode`：**新增**字段 = 本次进程的实际退出码
  （未启用 `--check` 时只由阈值门禁决定）；
- `threshold`：**新增**字段 = 阈值判定明细。

### 2.5 新参数用法示例（实测）

```bash
# 1) 只做覆盖率阈值门禁（90% → 当前 90.3% → exit 0）
node scripts/audit-api-test-coverage.mjs --min-coverage 90

# 2) 只做覆盖率阈值门禁（100% → 当前 90.3% → exit 1）
node scripts/audit-api-test-coverage.mjs --min-coverage 100

# 3) 两道门禁同时生效（当前仍有 19 条零测试 → exit 1）
node scripts/audit-api-test-coverage.mjs --check --min-coverage 90

# 4) 精确边界：90.31 恰好等于实测值 → exit 0；90.32 略高 → exit 1
node scripts/audit-api-test-coverage.mjs --min-coverage 90.31   # exit 0
node scripts/audit-api-test-coverage.mjs --min-coverage 90.32   # exit 1

# 5) 非法阈值 → exit 2（用法错误）
node scripts/audit-api-test-coverage.mjs --min-coverage abc    # exit 2
node scripts/audit-api-test-coverage.mjs --min-coverage 101    # exit 2
node scripts/audit-api-test-coverage.mjs --min-coverage        # exit 2

# 6) 配合其它输出模式
node scripts/audit-api-test-coverage.mjs --json --min-coverage 90
node scripts/audit-api-test-coverage.mjs --markdown --min-coverage 90 --out coverage.md
```

---

## 3. 任务② 代码优化 —— 按子树分组统计 + 缺口明细排序

### 3.1 口径说明

| 维度 | 口径 |
| --- | --- |
| **子树定义** | 路由相对**其所属路由根**路径的**第一段**。例：`src/app/api/v2/permissions/audit/route.ts` → 子树 `v2`；`src/app/api/auth/audit-logs/route.ts` → 子树 `auth`。根级路由（`src/app/api/route.ts`）→ 子树 `(root)`（沿用 `groupKey()` 既有语义，未改）。 |
| **动态段处理** | `[id]` / `[number]` / `[incidentId]` 等动态段**不单独成为子树**，归入其所在的第一段（如 `v2/permissions/[permissionId]` → 子树 `v2`）。 |
| **分组统计范围** | `statsByGroup` 统计**全部**路由（不只是零测试路由），每个子树给出 `total` / `covered` / `uncovered` / `coverageRate`。 |
| **子树排序** | **零测试数降序 → 子树名升序**（缺口多的子树排前面，便于优先补测）。 |
| **缺口明细排序** | 子树内部零测试路由按**相对路径升序**（与 R318-C 原「依赖 routes 已排序」的结果等价，本轮显式化）。 |
| **文本输出** | 只列**有缺口**的子树 + 「其余 N 个子树零测试 0」汇总行（避免 59 行噪音淹没 5 行关键信息）；**Markdown 输出完整子树表**；**JSON 输出完整数组**。 |
| **零测试清单排序变更** | R318-C 为「子树名升序」，R319-C 改为「子树零测试数降序 → 子树名升序」。**键结构（`uncoveredByGroup[rootId][groupName]`）未变**，仅顺序变化。 |

### 3.2 代码改动点

**`audit()` 新增 `statsByGroup`**（约第 288–320 行）：按子树聚合全量路由，
每桶含 `{ group, root, total, covered, uncovered, uncoveredRoutes, coverageRate }`，
排序 `uncovered` 降序 → `group` 升序。

**`audit()` 的 `uncoveredByGroup` 排序升级**（约第 322–341 行）：
由「子树名升序」改为「子树零测试数降序 → 子树名升序」，组内路径升序。

**输出格式**：
- `formatHuman(result, threshold)` — 新增「按子树分组统计」小节 + 「覆盖率阈值门禁」行；
- `formatJson(result, threshold, gateExitCode)` — 新增 `statsByGroup` / `threshold` / `gateExitCode`；
- `formatMarkdown(result, threshold)` — 新增「## 覆盖率阈值门禁」与「## 按子树分组统计」小节。

### 3.3 前后统计对比（真实仓库实测）

**变更前**（主管基线 + R318-C 报告一致）：

```
总计 196 个路由｜已覆盖 177｜零测试 19（覆盖率 90.3%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 119，零测试 19
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
```

**变更后**（R319-C 实测，`node scripts/audit-api-test-coverage.mjs --check`）：

```
总计 196 个路由｜已覆盖 177｜零测试 19（覆盖率 90.3%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 119，零测试 19
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
```

| 指标 | 变更前 | 变更后 | 差 |
| --- | --- | --- | --- |
| 路由总数 | 196 | 196 | 0 |
| 已覆盖 | 177 | 177 | 0 |
| 零测试 | 19 | 19 | 0 |
| 覆盖率 | 90.3% | 90.3% | 0 |
| 后端路由数 | 138 | 138 | 0 |
| 后端已覆盖 | 119 | 119 | 0 |
| 后端零测试 | 19 | 19 | 0 |
| 前端路由数 | 58 | 58 | 0 |
| 前端已覆盖 | 58 | 58 | 0 |
| 前端零测试 | 0 | 0 | 0 |
| `--check` 退出码 | 1 | 1 | 0 |

**口径差异说明**：**零差异**。R319-C 未触碰 `collectRouteFiles()`（路由发现）与
`hasContractTest()`（覆盖判定），只新增统计维度与门禁维度；
`statsByGroup` 各桶的 `total` 之和 == `totals.routes`、`covered` 之和 == `totals.covered`、
`uncovered` 之和 == `totals.uncovered`（由自测用例
`R319-C: 统计口径未变（总路由数 / 已覆盖 / 零测试 不因分组统计而改变）` 锁定）。

### 3.4 变更后的真实仓库输出（原文）

```
$ node scripts/audit-api-test-coverage.mjs --check ; echo exit=$?
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 177｜零测试 19（覆盖率 90.3%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 119，零测试 19
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
按子树分组统计（子树零测试数降序 → 子树名升序）：
  [后端根仓 src/app/api]
    - v2/ （路由 10｜已覆盖 4｜零测试 6｜覆盖率 40.0%）
    - issues/ （路由 4｜已覆盖 0｜零测试 4｜覆盖率 0.0%）
    - a2a/ （路由 5｜已覆盖 2｜零测试 3｜覆盖率 40.0%）
    - rca/ （路由 3｜已覆盖 0｜零测试 3｜覆盖率 0.0%）
    - reports/ （路由 3｜已覆盖 0｜零测试 3｜覆盖率 0.0%）
    · 其余 37 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
  [前端子应用 7zi-frontend/src/app/api]
    · 其余 22 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）
零测试路由清单（按子树分组，缺口多的子树排前）：
  [后端根仓 src/app/api]
    - v2/ （6）
        · v2/permissions/[permissionId]/route.ts
        · v2/permissions/assign-role/route.ts
        · v2/permissions/audit/export/route.ts
        · v2/permissions/audit/route.ts
        · v2/permissions/remove-role/route.ts
        · v2/permissions/user/[id]/route.ts
    - issues/ （4）
        · issues/[number]/assignees/route.ts
        · issues/[number]/labels/route.ts
        · issues/[number]/route.ts
        · issues/[number]/state/route.ts
    - a2a/ （3）
        · a2a/queue/route.ts
        · a2a/registry/[id]/route.ts
        · a2a/registry/route.ts
    - rca/ （3）
        · rca/analyze/[incidentId]/route.ts
        · rca/knowledge/route.ts
        · rca/propagation/[incidentId]/route.ts
    - reports/ （3）
        · reports/custom/route.ts
        · reports/generate/route.ts
        · reports/templates/route.ts
exit=1
```

> 注意「子树缺口排序」把 **`v2/`（6 条）** 顶到第一位 —— 正是 R319-A 要补测的目标；
> 而 R318-C 的「子树名升序」会把 `a2a/` 排在最前，掩盖缺口最大的子树。

### 3.5 阈值门禁实测输出（原文）

```
$ node scripts/audit-api-test-coverage.mjs --min-coverage 90 ; echo exit=$?
...
覆盖率阈值门禁：实测 90.3%｜阈值 ≥ 90% → 通过
exit=0

$ node scripts/audit-api-test-coverage.mjs --min-coverage 90.31 ; echo exit=$?
...
覆盖率阈值门禁：实测 90.3%｜阈值 ≥ 90.31% → 通过
exit=0

$ node scripts/audit-api-test-coverage.mjs --min-coverage 90.32 ; echo exit=$?
error: 覆盖率 90.3% 低于阈值 90.32%
...
覆盖率阈值门禁：实测 90.3%｜阈值 ≥ 90.32% → 未通过
exit=1

$ node scripts/audit-api-test-coverage.mjs --min-coverage 100 ; echo exit=$?
error: 覆盖率 90.3% 低于阈值 100%
...
覆盖率阈值门禁：实测 90.3%｜阈值 ≥ 100% → 未通过
exit=1

$ node scripts/audit-api-test-coverage.mjs --min-coverage abc ; echo exit=$?
error: --min-coverage 阈值非法: abc（应为 0–100 的数字百分比）
exit=2

$ node scripts/audit-api-test-coverage.mjs --min-coverage 101 ; echo exit=$?
error: --min-coverage 阈值超出范围: 101（应为 0–100）
exit=2
```

> **边界语义**：实测覆盖率内部值为 **90.3061%**（177/196），
> `coverageRate` 归一为 `0.9031`（4 位小数），故阈值 **90.31 恰好等于实测值 → 通过**，
> **90.32 略高于实测值 → 失败**。自测用例
> `R319-C: CLI: --min-coverage 小数阈值恰好等于实测值 → exit 0（口径一致）`
> 以 2/3（66.666…% → 66.67%）样本锁定了同一口径。

---

## 4. 任务③ 测试编写 —— 自测扩充

### 4.1 规模

| 项 | 变更前 | 变更后 |
| --- | --- | --- |
| 用例总数 | 41 | **64（+23）** |
| 通过 | 41 | **64** |
| 失败 | 0 | **0** |

### 4.2 实测输出

```
$ node --test scripts/audit-api-test-coverage.test.mjs
...
1..64
# tests 64
# suites 0
# pass 64
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 8049.853992
```

（R318-C 及更早的 **41 例全部保留、无一条删除、无一条改松**。）

### 4.3 新增 23 例逐条覆盖点

| # | 用例名 | 覆盖点 |
| --- | --- | --- |
| 42 | `R319-C: parseMinCoverage 接受 0–100 的数字百分比（含小数）` | `90` / `0` / `100` / `90.5` / `66.67`（前后空格容错） |
| 43 | `R319-C: parseMinCoverage 拒绝非法输入（空/非数字/越界/科学计数法）` | `''` / `'   '` / `undefined` / `null` / `'abc'` / `'90%'` / `'-1'` / `'101'` / `'1e2'` / `'Infinity'` / `'NaN'` |
| 44 | `R319-C: parseArgs 支持 --min-coverage <n> 与 --min-coverage=<n> 两种写法` | 两种写法解析一致；默认 `null`；缺值/非法 → `{ error }` |
| 45 | `R319-C: evaluateThreshold 恰好等于阈值 → 通过（>=）` | 100% 样本 / 阈值 100 → `passed=true` / `exitCode=0` |
| 46 | `R319-C: evaluateThreshold 低于阈值 → 不通过` | 75% 样本 / 阈值 80 → `failed=true` / `exitCode=1` |
| 47 | `R319-C: evaluateThreshold 高于阈值 → 通过` | 75% 样本 / 阈值 70 → `passed=true` |
| 48 | `R319-C: evaluateThreshold 未启用阈值（null）→ 不失败` | `minCoverage=null` → `failed=false` / `exitCode=0` |
| 49 | `R319-C: CLI: --min-coverage 恰好等于阈值 → exit 0` | **核心边界**：100% 样本 / 阈值 100 → exit 0 |
| 50 | `R319-C: CLI: --min-coverage 低于阈值 → exit 1` | 75% 样本 / 阈值 80 → exit 1 + stderr 提示 |
| 51 | `R319-C: CLI: --min-coverage 高于阈值 → exit 0` | 75% 样本 / 阈值 70 → exit 0 |
| 52 | `R319-C: CLI: --min-coverage 小数阈值恰好等于实测值 → exit 0（口径一致）` | 2/3 → 66.67% 恰好相等 → exit 0；66.68 → exit 1 |
| 53 | `R319-C: CLI: --min-coverage 阈值非法 → exit 2` | `abc` / `101` / 缺值 → exit 2 |
| 54 | `R319-C: CLI: --check 与 --min-coverage 两道门禁独立生效（各自 exit 1）` | 4 组组合；**阈值达标但有零测试 → 仍 exit 1**（`--check` 严格性未削弱） |
| 55 | `R319-C: CLI: --check --min-coverage 两门禁均达标 → exit 0` | 100% 样本 + `--check` + 阈值 100 → exit 0 |
| 56 | `R319-C: CLI: --json 输出含 threshold 字段且 exitCode 反映阈值门禁` | `threshold.*` 四字段；`gateExitCode` 与 `exitCode` 语义区分 |
| 57 | `R319-C: CLI: --check --json 的 exitCode / gateExitCode 均为门禁结果` | 全覆盖 + `--check` → 两者均 0 |
| 58 | `R319-C: CLI: --markdown 输出含覆盖率阈值门禁小节` | Markdown 含阈值表三行（阈值 / 实测 / 结论=未通过） |
| 59 | `R319-C: audit 输出 statsByGroup（按子树的全量统计）` | 各桶 total/covered/uncovered/coverageRate；排序 `beta`→`alpha` |
| 60 | `R319-C: statsByGroup 零测试子树排前、零缺口子树按名升序` | 缺口 1 的 `alpha` 在前，其余按名升序 |
| 61 | `R319-C: uncoveredByGroup 缺口明细排序（子树零测试数降序 → 组内路径升序）` | `beta`(3) → `alpha`(2)；组内路径升序 |
| 62 | `R319-C: text / markdown 输出含按子树分组统计小节` | 文本只列有缺口子树 + 汇总行；Markdown 完整子树表 |
| 63 | `R319-C: 统计口径未变（总路由数 / 已覆盖 / 零测试 不因分组统计而改变）` | **分组统计合计 == 总计数**（口径未漂移） |
| 64 | `R319-C: 既有退出码语义在未启用阈值时未回归（0/1/2 三档）` | 未启用阈值时 0/1/2 三档不变 |

---

## 5. 任务④ 文档更新

### 5.1 `docs/INDEX.md`

- **脚本登记条目**（第 186–188 行）：更新 `scripts/audit-api-test-coverage.mjs` 描述
  （新增 `--min-coverage <n>` 阈值门禁、按子树分组统计、缺口明细排序）、
  自测用例数 41 → **64**（R319-C 新增 23 例）、
  `.github/workflows/api-test-coverage.yml` 描述（新增 `env.MIN_COVERAGE` 与**门禁本体 2/2**）。
- **新增「R319 增量」小节**：登记新参数语义与口径、分组统计口径、审计前后对拍（**完全不变**）、
  CI 双门禁接入、自测 64 pass / 0 fail、索引一致性实测值。
- **未**改动任何既有 R317 / R318 段落的数字（历史快照不回改，符合仓内既有惯例）。

**索引一致性实测**：

```
$ node scripts/gen-docs-index.mjs --check ; echo exit=$?
✓ docs/INDEX.md 自动区块与磁盘现状一致
exit=0
```

### 5.2 `CHANGELOG.md`

- **仅追加**一个 `## [未发布] / 2026-12-24（R319-C：审计工具覆盖率阈值门禁 --min-coverage + 按子树分组统计 / 缺口明细排序）` 段落，
  置于 R318-C 段落**之前**（同为 `[未发布]`，新轮次在前），**未改写、未删除任何既有内容**。
- 登记内容：新参数语义与边界规则、`parseMinCoverage` / `evaluateThreshold` 导出、CI 双门禁、
  自测 41 → 64 例（64 pass / 0 fail）、审计前后对拍（**数值完全不变**）、`docs/API-ENDPOINTS.md` 无需改动及理由。

### 5.3 `docs/API-ENDPOINTS.md` —— **已加「无需改动及理由」说明块（内容数值未改）**

该文档统计的是**路由文件数与导出方法数**，与「是否有契约测试」「覆盖率阈值」均无关。
R319-C **未改动路由发现集合与路由文件集合**，故数字无需同步；按任务书要求，
已在「## Total Count」小节的「统计口径（可复算）」块之后**追加一段显式说明**（记录复核过程与理由）：

```
> **R319-C 复核（2026-12-24）：本文档无需改动，理由如下**——
> 本轮 R319-C 改动的 scripts/audit-api-test-coverage.mjs（新增 --min-coverage 覆盖率阈值门禁、
> 新增按子树分组统计 / 缺口明细排序）只影响「契约测试覆盖率」这一独立指标，
> 未改动路由发现集合与路由文件集合（复算：find src/app/api -name route.ts | wc -l → 138，
> 与本文档「Total Routes: 138」一致；导出方法数复算 243，与「Total Methods: 243」一致；
> 一致性测试 src/test/docs/__tests__/api-endpoints-consistency.test.ts 实测 12 passed / 0 failed）。
> 且本文档全文不含任何「契约测试覆盖率 / 零测试路由清单」的表述（grep → 0 命中），无可同步的数字。
> 结论：路由数、模块数、方法数、覆盖率全部不变 → 无需改动。
```

**复算实测**：

```
$ find src/app/api -name route.ts | wc -l
138

$ npx vitest run src/test/docs/__tests__/api-endpoints-consistency.test.ts --reporter=dot
 Test Files  1 passed (1)
      Tests  12 passed (12)
```

> 导出方法数复算（按文档自身的复算口径：三个 verb 形式命中的去重动词之和）= **243**，
> 与文档「Total Methods: 243 exported HTTP handlers（GET 107 / POST 77 / PUT 14 / PATCH 9 /
> DELETE 28 / HEAD 2 / OPTIONS 6）」完全一致。

---

## 6. CI 门禁接入

`.github/workflows/api-test-coverage.yml` 现含**两道独立门禁**：

```yaml
env:
  NODE_VERSION: '22'
  # 覆盖率阈值门禁（百分比，R319-C）：实测覆盖率恰好等于阈值即通过（>=）
  MIN_COVERAGE: '90'

      # 门禁本体 1/2：零测试门禁 —— 有零测试路由 → exit 1 → job 失败
      - name: API 契约测试覆盖门禁（零测试）
        run: node scripts/audit-api-test-coverage.mjs --check

      # 门禁本体 2/2：覆盖率阈值门禁（R319-C）—— 覆盖率低于阈值 → exit 1 → job 失败
      # 独立于零测试门禁；阈值可由本文件 env.MIN_COVERAGE 调整
      - name: API 契约测试覆盖率阈值门禁
        run: node scripts/audit-api-test-coverage.mjs --min-coverage "$MIN_COVERAGE"
```

- 阈值集中在 `env.MIN_COVERAGE`（默认 `90`），改阈值只需改一行；
- 两道门禁**各自独立成 step**，未加 `continue-on-error` / `|| true` / `set +e`；
- workflow YAML 已用 `yaml.safe_load` 解析验证通过。

**现状**：零测试门禁在存量 19 条缺口清零前**必定为红**（预期效果）；
覆盖率阈值门禁当前**通过**（90.31% ≥ 90%）。

---

## 7. 纪律自检表

| 任务书通用约束 | 自检结果 | 说明 |
| --- | --- | --- |
| 1. 禁止 `git add` / `git commit` / `git stash` / `git checkout --` / `git reset` | ✅ 未执行 | 全程零 git 写操作；仅 `git status --porcelain` / `git diff` 只读查看 |
| 2. 测试只跑路径限定，禁止全量 `vitest`；禁止全量 `tsc --noEmit` | ✅ 未跑全量 | 只跑 `node --test scripts/audit-api-test-coverage.test.mjs` 与 `npx vitest run src/test/docs/__tests__/api-endpoints-consistency.test.ts`（单文件）；未跑 `tsc` |
| 3. 报告写到 `docs/reports/2026-12-24-R319-C-*.md` | ✅ | 本文件 |
| 4. 不得删除已有测试用例来「消除失败」 | ✅ | 原 41 例全部保留；新增 23 例；64 pass / 0 fail。中途出现的 2 处失败是**新增用例的断言与实现口径不符**，修正方式是**对齐实现口径并写清理由**，未删除用例、未放宽断言 |
| 5. 不得改动独占范围以外的文件 | ✅ | 改动文件仅：`scripts/audit-api-test-coverage.mjs`、`scripts/audit-api-test-coverage.test.mjs`、`.github/workflows/api-test-coverage.yml`、`docs/INDEX.md`、`CHANGELOG.md`、`docs/API-ENDPOINTS.md`、本报告。**未触碰** `src/**`（仅只读复算）、`7zi-frontend/**`、`docs/reports/` 下其它文件 |
| 6. 不得把断言改成更宽松的形式来消绿；不得用 `@ts-nocheck` / `@ts-ignore` / `any` | ✅ | 断言全部为严格等值/深等值/正则精确匹配；新增代码零 `@ts-ignore`、零 `@ts-nocheck`、零 `any`（脚本为 `.mjs`，不使用 TS） |
| 7. 不得删除任何生产代码或路由 | ✅ | 审计脚本为只读扫描器；`collectRouteFiles()` / `hasContractTest()` / `groupKey()` / 三种输出格式全部保留 |
| 8. 保留已入库绿灯（后端 4328 / 前端 855 例） | ✅ | 未改任何 `src/**` 与 `7zi-frontend/**` 文件（除 `docs/API-ENDPOINTS.md` 说明块），三组用例数不受影响；`api-endpoints-consistency.test.ts` 实测 12/12 通过 |
| 9. 逐文件的前后用例数对比 | ✅ | §4.1（自测 41 → 64）；§3.3（审计 196/177/19/90.3% **前后不变**） |
| 10. 报告中写清「实测命令 + 原始结论」 | ✅ | §2.5 / §3.4 / §3.5 / §4.2 / §5.1 均为原始命令输出贴附，无「应该没问题」类表述 |
| 11. B 任务修复须附五要素 | ⏭️ 不适用 | R319-C 非 B 任务，无实现层缺陷修复 |
| 12. 多种合理语义以向后兼容为原则 | ✅ | `exitCode` JSON 字段保持 R318-C 语义不变，新增 `gateExitCode` / `threshold` / `statsByGroup` 为**增量字段**；`uncoveredByGroup` 键结构不变；`SIBLING_TEST_FILE` / `TEST_FILE_RE` / `via` 等既有常量与语义未变；`--check` 严格性未削弱（实测锁定）；`--min-coverage` 未启用时行为与 R318-C **完全一致** |

**额外自检**：

- 阈值边界语义（等于 → 0 / 低于 → 1 / 高于 → 0）三档逐档由 CLI 级用例锁定；
- 非法阈值 5 种形态（空 / 非数字 / 带 `%` / 负数 / > 100 / 科学计数法 / Infinity / NaN）全部 → exit 2；
- 分组统计合计 == 总计数（口径不漂移）由自测锁定；
- `--check` 严格性未被阈值参数削弱由自测锁定；
- `docs/API-ENDPOINTS.md` 的「无需改动」理由**已按任务书要求显式写入文档**，并附复算命令与实测结果。

---

## 8. 交付物清单

| 文件 | 动作 |
| --- | --- |
| `scripts/audit-api-test-coverage.mjs` | 修改（新增 `--min-coverage` 阈值门禁、`parseMinCoverage()` / `evaluateThreshold()`、`statsByGroup` 按子树分组统计、缺口明细排序、三种输出模式扩展） |
| `scripts/audit-api-test-coverage.test.mjs` | 修改（41 → 64 例） |
| `.github/workflows/api-test-coverage.yml` | 修改（新增 `env.MIN_COVERAGE` 与覆盖率阈值门禁 step） |
| `docs/INDEX.md` | 修改（登记新参数 / 分组统计 / 双门禁 + 新增「R319 增量」小节；`gen-docs-index.mjs --check` → exit 0） |
| `CHANGELOG.md` | 修改（仅追加 `[未发布] / 2026-12-24（R319-C：…）` 段落） |
| `docs/API-ENDPOINTS.md` | 修改（**数值未动**；仅追加「R319-C 复核：无需改动及理由」说明块） |
| `docs/reports/2026-12-24-R319-C-audit-threshold-gate.md` | 新增（本报告） |

---

## 9. 后续建议（本轮未实现）

1. **基线豁免模式 `--baseline <file>`**（R318-C 已提出，仍未实现）——
   与已登记的零测试路由基线 diff，只对**新增**零测试路由失败；
   **不得因此削弱默认 `--check` 的严格性**。
2. **阈值随覆盖率提升而逐步抬高** —— 当前固定 90%；待 R318-A / R319-A 的 19 条缺口清零后
   覆盖率将升至 ~100%，届时可把 `env.MIN_COVERAGE` 提到 95/99 继续当「防回退」闸门。
3. **`--min-coverage` 与前端子应用分根阈值** —— 当前阈值作用于**合计**覆盖率；
   若未来需要后端 / 前端分别设阈值，可扩展为 `--min-coverage backend=90,frontend=100` 形式。
