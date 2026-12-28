# R336-C 报告 —— `docs/QUALITY-GATES.md` 收录「环境变量总表同步」门禁

- **任务 ID**：R336-C（文档更新）
- **执行日期**：2026-12-27
- **工作副本**：`/root/.openclaw/workspace`
- **改动文件**：**仅** `docs/QUALITY-GATES.md`（+ 本报告文件 `docs/reports/2026-12-27-R336-C-quality-gates-env-doc-table.md`）

---

## 1. 新增内容全文

### 1.1 一览表新增第 15 行（`docs/QUALITY-GATES.md` 第 29 行）

```markdown
| 15 | 环境变量总表同步 | `node scripts/gen-env-doc-table.mjs --check`（+ `npx vitest run scripts/gen-env-doc-table.test.mjs`） | exit 0 / **22-22 全绿**（详见 7.7） |
```

同时**校准**第 14 行（脚本单测层）的漂移数字：

```markdown
| 14 | 脚本单测层 | `node --test scripts/*.test.mjs` 的 **node:test 子集**（`gen-env-doc-table.test.mjs` 是 Vitest 用例，须走 `npx vitest run`；详见 7.6） | node:test 层**全绿、0 失败**（用例总数随用例增删漂移，**以当次实测为准**；详见 7.6） |
```

### 1.2 章节标题修正

```diff
-## 7️⃣ CI 脚本门禁层（一览表第 7–14 行详解）
+## 7️⃣ CI 脚本门禁层（一览表第 7–15 行详解）
```

### 1.3 §7.6 校准（把会漂移的固定数字改成不易漂移表述 + 说明已知假红）

原文（改动前）：

```markdown
- **期望结果**：node:test 层 **298 用例 / 298 通过 / 0 失败**（2026-12-27 实测）；Vitest 层全绿。
- **⚠️ 不要对 `scripts/*.test.mjs` 直接跑通配符 `node --test scripts/*.test.mjs`**：……
- **排查**：脚本报红时先确认是 node:test 用例还是 vitest 用例，用对应的 runner 跑；不要因为「通配符跑出一个红」就判定门禁坏了。
```

改动后（全文）：

```markdown
- **期望结果**：node:test 层**全部通过、0 失败**；Vitest 层全绿。
  > ⚠️ **用例总数会随用例增删漂移，不要在文档里写死**：本层的用例总数随 R336 系列等批次的新增/删除用例而变化（例如 2026-12-27 实测为 **299 个测试、298 pass / 1 fail**，其中那 1 个 fail 正是下述「已知假红」）。**任何汇报里的用例总数一律以当次实测为准**，不要引用历史数字。
- **⚠️ 不要对 `scripts/*.test.mjs` 直接跑通配符 `node --test scripts/*.test.mjs`**：`scripts/gen-env-doc-table.test.mjs` 用的是 **vitest API**（`describe/it`），被 node:test 加载会抛 `TypeError: Cannot read properties of undefined (reading 'config')`（`@vitest/runner` 的 `initSuite` 拿不到 runner.config）而**假红**。`vitest.config.mts` 的 `include` 也只白名单了这一个文件，注释里写明「直接把整个 `scripts/` 纳入 include 会让全量 `npm test` 失败」。
- **已知假红（1 个，非真故障）**：直接跑 `node --test scripts/*.test.mjs` 通配符时，**有且仅有 1 个失败** —— `gen-env-doc-table.test.mjs`（vitest API 被 node:test 加载所致）。这是**预期内**的失败，不代表门禁坏了；该文件属**独立的 Vitest 层**，**不在 `node --test` 通配符范围内**，必须单独跑 `npx vitest run scripts/gen-env-doc-table.test.mjs`。
- **排查**：脚本报红时先确认是 node:test 用例还是 vitest 用例，用对应的 runner 跑；不要因为「通配符跑出一个红」就判定门禁坏了。
```

### 1.4 新增 §7.7「环境变量总表一致性（`gen-env-doc-table`）」（全文）

```markdown
### 7.7 环境变量总表一致性（`gen-env-doc-table`）

```bash
node scripts/gen-env-doc-table.mjs --check                    # 校验文档总表区块是否与 catalog 同步
npx vitest run scripts/gen-env-doc-table.test.mjs             # 生成器自身的单测（独立 Vitest 层）
```

- **期望结果**：
  - `gen-env-doc-table --check` → **exit 0**（无「✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移」提示）。
  - `npx vitest run scripts/gen-env-doc-table.test.mjs` → **22-22 全绿**（22 个用例全部通过；2026-12-27 实测总数为 22，用例数若随增删变化，**以当次实测为准**）。
- **作用**：把 `docs/ENVIRONMENT-VARIABLES.md` 里「📚 变量总表」区块（HTML 标记 `<!-- ENV_CATALOG_TABLE_START -->` / `<!-- ENV_CATALOG_TABLE_END -->` 之间）与单一事实源 `scripts/env-catalog.mjs` 的 `GROUPS` 做逐行比对，一旦不一致就 exit 1。**脚本只读 catalog，不修改 catalog。**
- **规模口径**：`node scripts/gen-env-doc-table.mjs --json` 可直接读出当前 catalog 的变量数/分组数（2026-12-27 实测：**294 个变量 / 20 组**）。该数字随 catalog 增删变化，**文档里不要写死**，一律以 `--json` 当次输出为准。

#### 三门禁联动流程（`env-catalog` 是唯一事实源）

`check-env-example`（§7.1）、`generate-env-examples` 与本节的 `gen-env-doc-table` **共享 `scripts/env-catalog.mjs`** 这一个单一事实源，三者的产物互相影响，**必须按顺序联动执行**：

```bash
# 1) 改了 scripts/env-catalog.mjs 之后 —— 重新生成示例文件
node scripts/generate-env-examples.mjs

# 2) 再重新生成文档里的变量总表区块
node scripts/gen-env-doc-table.mjs --write

# 3) 最后复跑校验，确认一切同步
node scripts/check-env-example.mjs
node scripts/gen-env-doc-table.mjs --check
```

- **漏任何一步都会红**，且报错形态各不相同：
  - **漏第 1 步** → `check-env-example` 报「✖ `.env.example` 缺少 N 个变量」（示例文件没跟着 catalog 更新）。
  - **漏第 2 步** → `gen-env-doc-table --check` 报「✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移」并打印首个差异行。
  - **漏第 3 步**（只写盘不复验）→ 改动没被任何门禁确认，容易带着不一致进 CI。
- **⚠️ 禁止手工编辑 `docs/ENVIRONMENT-VARIABLES.md` 的标记区块**：该区块与 `.env.example` / `.env.production.example` **同为生成产物**（都由 `scripts/env-catalog.mjs` 渲染）。手工加的行会被下一次 `--write` 覆盖，而且不会进入 catalog，于是 `gen-env-doc-table --check` 仍报同一个漂移（表现为「改了文档却还是红灯」）。**正确修法永远是改 `scripts/env-catalog.mjs` 后重跑上面三步。**
- **排查**：`--check` 报漂移时它会打印「期望 X 个变量 / Y 组」与首个差异行的期望/实际内容，先按这行定位是「缺组」还是「缺变量行」；确认是 catalog 侧缺项就补 catalog，不是就重跑 `--write`。
- **CI 位置**：⚠️ 该门禁**当前未接入 `.github/workflows/`**（2026-12-27 实测 `grep -rn "gen-env-doc-table" .github/workflows/` 无匹配），因此 CI 不会报红，**必须在本地/收口前手动跑**。
```

### 1.5 收口复核清单新增一行

```markdown
- [ ] 脚本单测层 → node:test 层**全绿、0 失败**（用例总数以当次实测为准）+ `npx vitest run scripts/gen-env-doc-table.test.mjs` 全绿
- [ ] 环境变量总表同步 → `node scripts/gen-env-doc-table.mjs --check` → exit 0
```

---

## 2. 真实命令输出（全部为本次实跑，未经编造）

> 注：R336-A 在本任务执行期间并行落地（`scripts/gen-env-doc-table.test.mjs` 改派生断言、`docs/ENVIRONMENT-VARIABLES.md` 由 `--write` 重生成）。因此**首轮**实测为红灯、**收尾**实测为绿灯，两轮均如实贴出。

### 2.1 首轮（落地前）`node scripts/gen-env-doc-table.mjs --check` → **exit 1（漂移）**

```
$ node scripts/gen-env-doc-table.mjs --check
✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移，请运行：node scripts/gen-env-doc-table.mjs --write
  期望 294 个变量 / 20 组
  行 25：期望「#### 本地开发工具（本地 CLI 专用）」实际「#### 数据库」
  行 27：期望「> 仅本地命令行工具使用；生产服务不读取，故不收录进 .env.production.example。」实际「> DATABASE_URL（Prisma/调度器）与 DATABASE_PATH（better-sqlite3）指向不同文件，属预期行为。」
  行 31：期望「| `TODO_STATE_FILE` | scripts/todo.js 的本地待办快照文件路径（用于跨进程共享状态），默认 scripts/todo-state.json | dev（仅开发） |  |」实际「| `DATABASE_URL` | Prisma 数据源 / agents-scheduler 数据库连接串（生产调度器启动校验必填） | required（必填） | postgresql://user:password@localhost:5432/agent_scheduler_prod |」
  ...
EXIT=1
```

### 2.2 首轮 `npx vitest run scripts/gen-env-doc-table.test.mjs` → **3 failed / 19 passed（22 用例）**

```
 Test Files  1 failed (1)
      Tests  3 failed | 19 passed (22)
```

（失败断言：`expect(st.variables).toBe(293)` / `expect(st.groups).toBe(19)` 等硬编码旧口径。）

### 2.3 首轮 `node --test scripts/*.test.mjs` → **299 tests / 298 pass / 1 fail**

```
1..299
# tests 299
# suites 0
# pass 298
# fail 1
# cancelled 0
# skipped 0
# todo 0
# duration_ms 45867.160808
```

唯一 fail 即 `gen-env-doc-table.test.mjs`（vitest API 被 node:test 加载的**已知假红**）。

### 2.4 收尾（R336-A 落地后）`node scripts/gen-env-doc-table.mjs --check` → **exit 0**

```
$ node scripts/gen-env-doc-table.mjs --check
✓ docs/ENVIRONMENT-VARIABLES.md 变量总表与 env-catalog 一致（294 个变量 / 20 组）
EXIT=0
```

### 2.5 收尾 `npx vitest run scripts/gen-env-doc-table.test.mjs` → **22-22 全绿**

```
$ npx vitest run scripts/gen-env-doc-table.test.mjs
 ✓ scripts/gen-env-doc-table.test.mjs (22 tests) 1165ms
   ✓ --write 能把表格写进临时副本，随后 --check 通过 544ms

 Test Files  1 passed (1)
      Tests  22 passed (22)
   Start at  02:24:36
   Duration at  4.78s (transform 940ms, setup 1.30s, import 207ms, tests 1.16s, environment 1.67s)
```

### 2.6 收尾 `node scripts/gen-env-doc-table.mjs --json`

```
{
  "groups": 20,
  "variables": 294,
  "byLevel": {
    "required": 23,
    "optional": 223,
    "dev": 31,
    "recommended": 17
  }
}
EXIT=0
```

### 2.7 其余相关门禁（收尾）

```
$ node scripts/check-env-example.mjs            → EXIT=0
$ node scripts/generate-env-examples.mjs --check → EXIT=0
```

### 2.8 验收命令 1：`node scripts/gen-docs-index.mjs --check`

```
$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
EXIT=0
```

### 2.9 验收命令 2：`grep -n "gen-env-doc-table" docs/QUALITY-GATES.md` → **19 处匹配（≥3 ✅）**

```
28:| 14 | 脚本单测层 | `node --test scripts/*.test.mjs` 的 **node:test 子集**（`gen-env-doc-table.test.mjs` 是 Vitest 用例，须走 `npx vitest run`；详见 7.6） | …
29:| 15 | 环境变量总表同步 | `node scripts/gen-env-doc-table.mjs --check`（+ `npx vitest run scripts/gen-env-doc-table.test.mjs`） | exit 0 / **22-22 全绿**（详见 7.7） |
372:npx vitest run scripts/gen-env-doc-table.test.mjs
377:- **⚠️ 不要对 `scripts/*.test.mjs` 直接跑通配符 `node --test scripts/*.test.mjs`**：`scripts/gen-env-doc-table.test.mjs` 用的是 **vitest API** …
378:- **已知假红（1 个，非真故障）**：… `gen-env-doc-table.test.mjs`（vitest API 被 node:test 加载所致）…
383:### 7.7 环境变量总表一致性（`gen-env-doc-table`）
386:node scripts/gen-env-doc-table.mjs --check                    # 校验文档总表区块是否与 catalog 同步
387:npx vitest run scripts/gen-env-doc-table.test.mjs             # 生成器自身的单测（独立 Vitest 层）
391:  - `gen-env-doc-table --check` → **exit 0** …
392:  - `npx vitest run scripts/gen-env-doc-table.test.mjs` → **22-22 全绿** …
394:- **规模口径**：`node scripts/gen-env-doc-table.mjs --json` …（2026-12-27 实测：**294 个变量 / 20 组**）…
398:`check-env-example`（§7.1）、`generate-env-examples` 与本节的 `gen-env-doc-table` **共享 `scripts/env-catalog.mjs`** …
405:node scripts/gen-env-doc-table.mjs --write
409:node scripts/gen-env-doc-table.mjs --check
414:  - **漏第 2 步** → `gen-env-doc-table --check` 报「✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移」…
416:- **⚠️ 禁止手工编辑 `docs/ENVIRONMENT-VARIABLES.md` 的标记区块** … `gen-env-doc-table --check` 仍报同一个漂移 …
418:- **CI 位置**：⚠️ 该门禁**当前未接入 `.github/workflows/`** …

=== count: 19
```

（`grep -c` 实际输出 `19`；为可读性上表只摘录了 19 行中的部分行号。）

### 2.10 CI 未接入该门禁的佐证

```
$ grep -rn "gen-env-doc-table" .github/workflows/
（无输出）
grep EXIT=1
```

### 2.11 文中数字与实测对照表

| 文档中的数字 | 出处 | 实测来源 | 是否一致 |
| --- | --- | --- | --- |
| `22-22 全绿`（Vitest 层 22 个用例） | 一览表第 15 行 / §7.7 | §2.5：`Tests 22 passed (22)` | ✅ |
| `294 个变量 / 20 组` | §7.7 规模口径 | §2.4/§2.6：`294 个变量 / 20 组`、`variables:294 / groups:20` | ✅ |
| `299 个测试、298 pass / 1 fail` | §7.6 注释 | §2.3：`# tests 299 / # pass 298 / # fail 1` | ✅ |
| `有且仅有 1 个失败`（node:test 通配符假红） | §7.6 已知假红 | §2.3：`# fail 1`，唯一 fail 为 `gen-env-doc-table.test.mjs` | ✅ |

---

## 3. 约束遵守自查表

| 约束 | 要求 | 实际 | 结果 |
| --- | --- | --- | --- |
| 只改一个 docs 文件 | 仅 `docs/QUALITY-GATES.md` | 另加本报告文件（任务书指定的输出产物） | ✅ |
| 不改其它 `docs/*.md` | 含 `docs/ENVIRONMENT-VARIABLES.md`、`docs/INDEX.md` | 均未触碰（`docs/ENVIRONMENT-VARIABLES.md` 的 `M` 来自 R336-A 的 `--write`，非本人操作） | ✅ |
| 不改 `scripts/**` | — | 零改动（`scripts/gen-env-doc-table.test.mjs` 的 `M` 来自 R336-A） | ✅ |
| 不改 `src/**`、`7zi-frontend/**`、`CHANGELOG.md` | — | 零改动 | ✅ |
| 禁止 git 写操作 | 禁 `add/commit/push/reset/checkout/restore/clean/stash/branch` | 全程只读 git（`status` / `diff`），未执行任何写操作 | ✅ |
| 一律 `edit` 精确插入，禁止整文件覆盖 | — | `docs/QUALITY-GATES.md` 共 4 次 `edit`（表格行、章节标题、§7.6、§7.7+清单）；报告为新建文件 | ✅ |
| 一览表追加第 15 行 | `\| 15 \| 环境变量总表同步 \| … \|` | 已追加，命令含 `--check` + `npx vitest run`，期望写「exit 0 / 22-22 全绿」 | ✅ |
| 新增小节说明门禁 | 建议 7.7 | 已新增 §7.7，含命令/期望/作用/规模口径/三门禁联动/禁手工编辑/CI 位置 | ✅ |
| 三门禁联动流程 | `generate-env-examples` → `gen-env-doc-table --write` → `check-env-example` | 顺序一致，并额外补 `--check` 复验步；逐一说明漏步的报错形态 | ✅ |
| 禁止手工编辑生成区块 | `docs/ENVIRONMENT-VARIABLES.md` 标记区块 + `.env.example` | 已写明二者同为生成产物、禁止手工编辑 | ✅ |
| 校准 §7.6 漂移数字 | 298/298 → 不易漂移表述 | 已改为「全绿、0 失败」+「以当次实测为准」+ 保留当次实测快照 | ✅ |
| 说明 vitest 层独立于 `node --test` 通配符 | 1 个已知假红 | §7.6 新增「已知假红（1 个，非真故障）」条目明确说明 | ✅ |
| 数字须自测 | 22/22 等 | 全部实跑核对，见 §2.11 对照表 | ✅ |
| 验收：`gen-docs-index --check` exit 0 | — | §2.8：exit 0 ✅ | ✅ |
| 验收：`grep -n "gen-env-doc-table"` ≥ 3 | — | §2.9：19 处 ✅ | ✅ |
| 报告写入指定路径 | `docs/reports/2026-12-27-R336-C-quality-gates-env-doc-table.md` | 已写入 | ✅ |
| 不编造输出 | — | 首轮红灯与收尾绿灯均如实贴出，含 exit 码与 vitest 统计行 | ✅ |

---

## 4. 给主管的备注

1. **`docs/QUALITY-GATES.md` 的 `git diff` 含他人未提交改动**（该文件在我动手前已有 R335-C 等批次的未提交内容：第 5/13/14 行表格、§3 500KB 口径、§7 整节等）。**本人新增的行**为：表格第 15 行、第 14 行数字校准、章节标题「7–14」→「7–15」、§7.6 三处表述、§7.7 整节、收口清单两行。主管复核时请按这些行定位，不要把整份 diff 当成本人产出。
2. **本轮收尾时该门禁已转绿**（R336-A 落地了断言派生改造 + 文档重生成），本文所有「期望结果」均为绿灯口径。
3. **`gen-env-doc-table` 仍未接入 CI**（§2.10 佐证），建议后续补一条 workflow 步骤，否则文档漂移只能靠人工发现。
