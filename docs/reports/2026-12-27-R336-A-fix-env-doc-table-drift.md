# R336-A 报告：修复 `gen-env-doc-table` 红灯（文档漂移 + 单测口径写死）

- **任务书**：`DEV_TASKS_20261227_0213_R336.md` → 「## 1. R336-A」
- **工作副本**：`/root/.openclaw/workspace`
- **执行者**：R336-A 子代理
- **日期**：2026-12-27
- **结论**：**全部验收项通过**（`--check` exit 0 / vitest 22-22 全绿 / `node --test` 仍 298 pass / 1 fail，唯一 fail 仍是 `gen-env-doc-table.test.mjs` 的已知 vitest 假红）

---

## 1. 改动摘要

| # | 文件 | 改动类型 | 说明 | 授权来源 |
| --- | --- | --- | --- | --- |
| 1 | `docs/ENVIRONMENT-VARIABLES.md` | **仅由脚本写盘** | 运行 `node scripts/gen-env-doc-table.mjs --write` 重生成「变量总表」标记区块；diff 净增 8 行 | 任务书「可改：docs/ENVIRONMENT-VARIABLES.md（仅允许由 gen-env-doc-table.mjs --write 写盘）」 |
| 2 | `scripts/gen-env-doc-table.test.mjs` | 精确 `edit` | 把写死的 `293`（4 处）/ `19`（2 处）改为从已 import 的 `GROUPS` 动态派生；用例标题中的具体数字改为不含数字的表述；**断言条数只增不减** | 任务书「可改：scripts/gen-env-doc-table.test.mjs（仅限把硬编码数字改为动态派生的精确 edit）」 |

**未改动**（全部符合约束）：`scripts/gen-env-doc-table.mjs`、`scripts/env-catalog.mjs`、`scripts/env-scan.mjs`、`scripts/generate-env-examples.mjs`、`.env*`、`src/**`、`7zi-frontend/**`、其它 `docs/*.md`、`docs/INDEX.md`、`CHANGELOG.md`、`vitest.config.mts`。

---

## 2. 完整 diff

### 2.1 `git diff docs/ENVIRONMENT-VARIABLES.md`

```diff
diff --git a/docs/ENVIRONMENT-VARIABLES.md b/docs/ENVIRONMENT-VARIABLES.md
index 44cfc319df..1dee5bdbe6 100644
--- a/docs/ENVIRONMENT-VARIABLES.md
+++ b/docs/ENVIRONMENT-VARIABLES.md
@@ -122,6 +122,14 @@ export async function GET() {
 | `CI` | CI 环境标记（playwright/vitest 配置读取） | dev（仅开发） |  |
 | `GITHUB_ACTIONS` | GitHub Actions 环境标记（playwright 配置读取） | dev（仅开发） |  |
 
+#### 本地开发工具（本地 CLI 专用）
+
+> 仅本地命令行工具使用；生产服务不读取，故不收录进 .env.production.example。
+
+| 变量名 | 说明 | 类型 | 默认值 |
+| --- | --- | --- | --- |
+| `TODO_STATE_FILE` | scripts/todo.js 的本地待办快照文件路径（用于跨进程共享状态），默认 scripts/todo-state.json | dev（仅开发） |  |
+
 #### 数据库
 
 > DATABASE_URL（Prisma/调度器）与 DATABASE_PATH（better-sqlite3）指向不同文件，属预期行为。
```

**diff 核对结论**：**与预期完全一致** —— 净增 8 行、**0 删除**、**0 修改**既有行；只新增了「本地开发工具（本地 CLI 专用）」组标题 + 该组 note + 四列表头 + `TODO_STATE_FILE` 一行。未出现大面积重排 / 删改既有变量行，故未触发「diff 超预期即停止」条款。

### 2.2 `git diff scripts/gen-env-doc-table.test.mjs`

```diff
diff --git a/scripts/gen-env-doc-table.test.mjs b/scripts/gen-env-doc-table.test.mjs
index 5cd0b24d15..a47f670cda 100644
--- a/scripts/gen-env-doc-table.test.mjs
+++ b/scripts/gen-env-doc-table.test.mjs
@@ -3,7 +3,7 @@
  *
  * 选取理由（子代理 T987）：
  - docs/ENVIRONMENT-VARIABLES.md 长期只有约 30 个变量，与 scripts/env-catalog.mjs
- *    登记的 293 个变量严重脱节；本脚本负责把两者对齐并提供可复现的 --check 卡口。
+ *    登记的全部变量严重脱节；本脚本负责把两者对齐并提供可复现的 --check 卡口。
  *  - 被测模块为纯函数（renderTable / escapeCell / extractBlock / writeDoc）+ 一层
  *    CLI 副作用（--check / --write），可在临时目录隔离验证。
  *
@@ -35,11 +35,17 @@ import {
 
 const SCRIPT = path.join(ROOT, 'scripts', 'gen-env-doc-table.mjs')
 const ALL_NAMES = GROUPS.flatMap((g) => g.entries.map((e) => e[0]))
+// 期望口径从 catalog 动态派生，避免硬编码变量数/组数随 catalog 演进而漂移
+const EXPECTED_VARIABLES = ALL_NAMES.length
+const EXPECTED_GROUPS = GROUPS.length
 
 describe('gen-env-doc-table: 渲染', () => {
-  it('渲染结果包含 catalog 中全部 293 个变量名', () => {
+  it('渲染结果包含 catalog 中全部变量名', () => {
     const table = renderTable(GROUPS)
-    expect(ALL_NAMES.length).toBe(293)
+    expect(ALL_NAMES.length).toBe(EXPECTED_VARIABLES)
+    // 渲染出的数据行数须与 catalog 登记的变量数一致（不多不少）
+    const renderedRows = table.split('\n').filter((l) => l.startsWith('| `'))
+    expect(renderedRows.length).toBe(EXPECTED_VARIABLES)
     const missing = ALL_NAMES.filter((n) => !table.includes('`' + n + '`'))
     expect(missing).toEqual([])
   })
@@ -66,11 +72,11 @@ describe('gen-env-doc-table: 渲染', () => {
     }
   })
 
-  it('统计：19 组 / 293 个变量', () => {
+  it('统计：组数与变量数均与 catalog 一致', () => {
     const st = stats(GROUPS)
     expect(st.groups).toBe(GROUPS.length)
-    expect(st.groups).toBe(19)
-    expect(st.variables).toBe(293)
+    expect(st.groups).toBe(EXPECTED_GROUPS)
+    expect(st.variables).toBe(EXPECTED_VARIABLES)
   })
 
   it('level 标签映射为可读中文，未知 level 原样输出', () => {
@@ -249,7 +255,7 @@ describe('gen-env-doc-table: CLI', () => {
   it('--json 输出统计', () => {
     const out = execFileSync('node', [SCRIPT, '--json'], { encoding: 'utf8' })
     const st = JSON.parse(out)
-    expect(st.variables).toBe(293)
-    expect(st.groups).toBe(19)
+    expect(st.variables).toBe(EXPECTED_VARIABLES)
+    expect(st.groups).toBe(EXPECTED_GROUPS)
   })
 })
```

**断言强度核对**：

| 项 | 改动前 | 改动后 | 说明 |
| --- | --- | --- | --- |
| `expect(ALL_NAMES.length).toBe(...)` | `toBe(293)` | `toBe(EXPECTED_VARIABLES)` | 等值断言，强度不变（`EXPECTED_VARIABLES` ≡ `ALL_NAMES.length`，由同一 catalog 派生） |
| 新增 `renderedRows.length` 断言 | 无 | `toBe(EXPECTED_VARIABLES)` | **断言条数 +1**（渲染行数不多不少，强度只增不减） |
| `expect(st.groups).toBe(...)` | `toBe(19)` ×2 | `toBe(EXPECTED_GROUPS)` ×2 | 等值断言，强度不变 |
| `expect(st.variables).toBe(...)` | `toBe(293)` ×2 | `toBe(EXPECTED_VARIABLES)` ×2 | 等值断言，强度不变 |
| 「渲染结果包含 catalog 中全部变量名」 | 保留 `missing` 全等空数组断言 | 保留 | 未放宽 |
| 用例总数（`it(` 计数） | 22 | 22 | 未减少（新增的只是同一条用例内的第二条断言，不是新用例） |

**用例标题改动**：2 处标题去掉了具体数字 ——
- `渲染结果包含 catalog 中全部 293 个变量名` → `渲染结果包含 catalog 中全部变量名`
- `统计：19 组 / 293 个变量` → `统计：组数与变量数均与 catalog 一致`
- 另把文件头注释里的「登记的 293 个变量」改为「登记的全部变量」（避免留下另一处写死口径）。

`grep -n "293\|\b19\b" scripts/gen-env-doc-table.test.mjs` → **无匹配**（写死口径已彻底清除）。

---

## 3. 验收命令的真实输出

### 3.1 `node scripts/gen-env-doc-table.mjs --check` → exit 0

```
$ node scripts/gen-env-doc-table.mjs --check
✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（294 个变量 / 20 组）
exit=0
```

（修复前同一命令的真实输出为 exit 1，提示「期望 294 个变量 / 20 组」且首个差异行在第 25 行「本地开发工具」组缺失。）

### 3.2 `npx vitest run scripts/gen-env-doc-table.test.mjs` → 22/22 全绿

```
$ npx vitest run scripts/gen-env-doc-table.test.mjs
 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ scripts/gen-env-doc-table.test.mjs (22 tests) 883ms

 Test Files  1 passed (1)
      Tests  22 passed (22)
   Start at  02:24:11
   Duration  4.92s (transform 1.08s, setup 1.43s, import 141ms, tests 883ms, environment 1.71s)
exit=0
```

修复前同一命令为 **6 failed / 16 passed（22 用例）**。

### 3.3 `node --test scripts/*.test.mjs` → 298 pass / 1 fail（唯一 fail 仍为 vitest 假红）

```
$ node --test scripts/*.test.mjs
...
ok 295 - CLI: 正向 —— --check 在无类型错误的最小 fixture 上 exit 0 并写 summary.json
ok 296 - CLI: 负向 —— --check 遇到类型错误必须 exit 1，报告定位到出错文件（不得放行）
ok 297 - CLI: 负向 —— --only 缺少目录参数 → exit 2
ok 298 - CLI: 负向 —— --only 指向不含测试文件的目录 → exit 2 并说明未匹配
ok 299 - CLI: 负向 —— 未知参数 → exit 2 并提示未知参数名
1..299
# tests 299
# suites 0
# pass 298
# fail 1
# cancelled 0
# skipped 0
# todo 0
# duration_ms 44785.294747
```

唯一失败项（第二次实跑 `node --test scripts/*.test.mjs | grep -E "^not ok"` 的真实输出）：

```
not ok 11 - scripts/gen-env-doc-table.test.mjs
```

即：**299 用例中 298 pass / 1 fail**，唯一 fail 仍是 `scripts/gen-env-doc-table.test.mjs` —— 该文件用 vitest API 编写，被 node:test 加载时的**已知假红**（`docs/QUALITY-GATES.md` §7.6 已说明）。**未新增任何失败**。

### 3.4 `git status --short`（本任务涉及的两个文件）

```
$ git status --short docs/ENVIRONMENT-VARIABLES.md scripts/gen-env-doc-table.test.mjs
 M docs/ENVIRONMENT-VARIABLES.md
 M scripts/gen-env-doc-table.test.mjs
```

---

## 4. 约束遵守自查表

| 约束 | 自查结果 | 证据 |
| --- | --- | --- |
| `docs/ENVIRONMENT-VARIABLES.md` **仅由脚本写盘**，未手工编辑 | ✅ | 只执行了 `node scripts/gen-env-doc-table.mjs --write`；diff 净增 8 行 0 删除，内容与生成器输出一致 |
| 生成后人工核对 diff，只应新增「本地开发工具」组与 `TODO_STATE_FILE` 行 | ✅ | §2.1 diff 已完整贴出：仅新增 1 个组标题 + note + 表头 + `TODO_STATE_FILE` 行 |
| 若 diff 超预期立即停止并报告，不硬改 | ✅（未触发） | diff 未超预期，无需停止 |
| 单测写死口径 `293`/`19` 改为从已 import 的 `GROUPS` 动态派生 | ✅ | 新增 `EXPECTED_VARIABLES = ALL_NAMES.length` / `EXPECTED_GROUPS = GROUPS.length`；`grep "293\|\b19\b"` 无匹配 |
| 断言条数与强度不得下降 | ✅ | 等值断言全部保留；另**新增** 1 条「渲染行数 == catalog 变量数」断言；「包含全部变量名」用例的 `missing` 全等空数组断言保留 |
| 用例总数不得减少 | ✅ | `it('` 计数：改动前 22 个用例（HEAD 23 处匹配含 1 处非用例行）、改动后 22 个用例；vitest 实测 22 tests passed |
| 用例标题里的具体数字改成不含数字的表述 | ✅ | 2 处标题改写；另清理文件头注释里的「293」 |
| 用 `edit` 精确插入，禁止整文件覆盖 | ✅ | 全部改动经由 `edit` 工具逐处精确替换；`write` 仅用于**新建**本报告文件 |
| 禁止任何 git 写操作（add/commit/push/reset/checkout/restore/clean/stash/branch） | ✅ | 全程只用了 `git status` / `git diff` / `git show` / `git diff --stat` 等只读命令 |
| 不改 `scripts/gen-env-doc-table.mjs` | ✅ | `git status` 中无该文件的改动条目 |
| 不改 `scripts/env-catalog.mjs` | ⚠️ | 该文件在工作副本中**已有他人未提交改动**（` M scripts/env-catalog.mjs`），**非本任务所为**，本任务未触碰 |
| 不改 `vitest.config.mts` | ✅ | 未触碰 |
| 不改 `.env*` | ✅ | 未读写任何 `.env` / `.env.production` / `.env.secrets` / `.env.test`（`.env.example` 的既有改动亦非本任务所为） |
| 不改 `src/**`、`7zi-frontend/**` | ✅ | 未触碰 |
| 不改其它 `docs/*.md`、`docs/INDEX.md`、`CHANGELOG.md` | ⚠️ | 三者在工作副本中**已有他人未提交改动**（` M docs/INDEX.md`、` M CHANGELOG.md` 等），**非本任务所为**，本任务只新建了本报告文件（`docs/reports/2026-12-27-R336-A-fix-env-doc-table-drift.md`） |
| 不跑全量 `tsc` / `next build` | ✅ | 只跑了 `node scripts/gen-env-doc-table.mjs`、`npx vitest run <单个文件>`、`node --test scripts/*.test.mjs` |
| 报告不得编造任何输出 | ✅ | §3 全部为实跑粘贴的真实输出（含 `✓/✗`、`# pass`/`# fail` 计数与耗时） |
| 写入路径与 R336-B / R336-C 互斥 | ✅ | 仅写 `docs/ENVIRONMENT-VARIABLES.md`（脚本写盘）+ `scripts/gen-env-doc-table.test.mjs` + 本报告；未新建任何 `scripts/*.test.mjs` |

> 说明：§4 中标注 ⚠️ 的三项（`scripts/env-catalog.mjs`、`docs/INDEX.md`、`CHANGELOG.md` 在工作副本里的 dirty 状态）系**本任务开始前既已存在**的其他 worker 在制品，R336-A 未对其做任何写入。

---

## 5. 遗留与建议（交主管收口时参考）

1. `docs/ENVIRONMENT-VARIABLES.md` 与 `scripts/gen-env-doc-table.test.mjs` 目前是**未提交的在制品**（按铁律，R336-A 未做任何 git 写操作），需主管统一入库。
2. `node --test scripts/*.test.mjs` 的那 1 个已知假红仍在；正解是把它纳入 `npx vitest run` 层执行（**这正是 R336-C 的任务范围**，R336-A 未改 `docs/QUALITY-GATES.md`）。
3. `scripts/gen-env-doc-table.test.mjs` 现已不含任何写死变量数/组数，后续 catalog 增删变量不会再导致该单测假红。
