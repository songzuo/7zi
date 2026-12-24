# R323-A：API 测试覆盖率审计器去重修复报告

- **日期**：2026-12-25
- **执行者**：开发子代理（7zi 项目）
- **独占文件**：
  - `scripts/audit-api-test-coverage.mjs`
  - `scripts/audit-api-test-coverage.test.mjs`
  - `.github/api-test-coverage-baseline.txt`
- **上游基线**：`90c63b3f45`（R321 入库）

---

## 1. 背景：损坏形态

工作区里的 `scripts/audit-api-test-coverage.mjs` 是一份**未提交的损坏在制品**（上游 HEAD 里没有这批改动）：

- 「R321-B：测试文件活性校验」整段代码被**复制粘贴了两次**；
- 后果：`node --check` 直接失败：

```
SyntaxError: Identifier 'RELATIVE_IMPORT_INDEX_FILES' has already been declared
```

- 连带效应：
  - `node scripts/audit-api-test-coverage.mjs --check` → 崩溃；
  - `node --test scripts/audit-api-test-coverage.test.mjs` → 整文件加载失败（0 pass / 1 fail）。

---

## 2. 重复声明位置对照表

| # | 标识符 | 重复位置（修复前行号） | 处置 | 保留理由 |
|---|---|---|---|---|
| 1 | `RELATIVE_IMPORT_INDEX_FILES` | **135** / **148** | 删 148（含其上方重复的「失效原因码」注释块 137–147） | 两份**值完全相同**（`['index.ts','index.tsx','index.js','index.jsx']`）；135 行上方已有完整注释「相对导入解析时依次尝试的目录索引文件名」，148 行上方是残缺的重复注释块（`/** 失效原因码（R321-B）。…` 注释被截断且未闭合，紧接着又是另一个 `/** 目录 → 索引文件 的候选扩展名。 */`）。保留 135（注释完整），删除 148 + 残缺注释块。 |
| 2 | `loadTypeScript` | **238** / **511** | 删 511 及其所属整段 | 两份函数体**逐行等价**，仅 `stripFn` 取值写法有微差。保留 238（首处，位于活性校验主段内）。 |
| 3 | `clearLivenessCache` | **263** / **536** | 删 536 | 同上，逐行等价。保留 263。 |
| 4 | `resolveRelativeImport` | **276** / **549** | 删 549 | 逐行等价。保留 276。 |
| 5 | `extractImportSpecifiers` | **309** / **582** | 删 582 | 逐行等价。保留 309。 |
| 6 | `createLivenessChecker` | **337** / **610** | 删 610 及其所属整段（至 743 行 `}`） | 两份 `createLivenessChecker` 函数体**逐行等价**（diff 仅注释措辞 + `stripFn` 取值写法 + 函数末尾两行注释）。保留 337。 |

### 附带发现并修复的其它「损坏残留」

| 位置 | 问题 | 处置 |
|---|---|---|
| `formatJson()` | JSON 对象里 `brokenTests` **重复出现两次**（同一 key 写两遍）——无效 JSON 语义隐患 | 删去重复的一行，保留带注释说明的那一份 |
| `audit()` | `const livenessChecker = checker;` —— **声明后从未使用**（纯死代码） | 删除 |
| `audit()` | R321-B 引入的 `result.uncoveredReasons` / `result.brokenTests` / `result.livenessMode` **从未被填充**，但 `formatHuman` / `formatJson` / `applyBaseline` 都在读它们 → 原因码与失效明细永远是空的（活性校验能力「半接线」状态） | 在 `audit()` 内补齐聚合逻辑（见 §4） |
| `applyBaseline()` | `reasonOf()` 用 `result.uncoveredReasons.get(u.route)` 取值，但 `uncoveredReasons` 的键是 `<root id>/<路由相对路径>` → 永远取不到 | 改为优先按 `<root id>/<路由相对路径>` 取，回退到 `u.route` |

---

## 3. 去重手法

采用**基于行号的精确切片删除**（Python 脚本读行 → 按 1-indexed 行号切片 → 回写），而不是正则替换：

1. 先用 `sed -n 'A,Bp'` 把两段活性校验实现分别导出到 `/tmp/a.txt`、`/tmp/b.txt`，`diff` 确认**逐行等价**（仅注释措辞差异），确保删除任一份都不损失语义；
2. 再用 `grep -n` 精确定位每组重复声明的行号；
3. 删除前对每个切片首尾行做 `assert` 断言（内容必须匹配预期），避免行号漂移导致误删；
4. 删除后立即 `node --check` 验证语法。

保留原则：**保留「首处 + 注释更完整 + 被后续代码以最短路径引用」的那一份**；由于两份实现等价，首处/次处在行为上无差异，删除次处不会改变任何运行时行为。

---

## 4. 活性校验能力的保留与补齐

### 4.1 语义（未变）

判定「已覆盖」时，除测试文件存在外，还须通过**活性校验**：

| 原因码 | 含义 |
|---|---|
| `test-file-unloadable` | 测试文件**语法不合法**（TS/TSX 解析失败）→ 运行时必然抛错 |
| `import-unresolved` | 测试文件内**相对导入无法解析**（指向不存在的本地文件）→ 模块加载阶段即失败 |

任一命中 → 该路由**计为未覆盖**。目录内存在多个测试文件时，只要**至少一个**通过活性校验即仍算已覆盖，失效者记入 `broken` 字段单独列出。

### 4.2 本轮补齐的「半接线」

修复前 `audit()` 虽引入了活性校验器，但**从未把结果回填进审计结果对象**：

- `result.uncoveredReasons` → `undefined` ⇒ `formatHuman` 的「未覆盖原因码标签」永远不显示；
- `result.brokenTests` → `undefined` ⇒ 「失效测试文件明细」小节永远为空；
- `result.livenessMode` → `undefined` ⇒ JSON 里恒为 `'unknown'`；
- `applyBaseline()` 的 `reasonOf()` 取不到值 ⇒ 基线豁免无法区分「本来没测试」与「测试跑不起来」。

补齐方式（在 `audit()` 内聚合，**不改动 `routes` 元素的字段结构**，以免破坏 R319-C/R320-C 既有 JSON 契约）：

```js
const uncoveredReasons = new Map();   // 键: `${rootId}/${routeRelToRoot}` → 原因码 | null
const brokenTests = [];                // [{ route, file, reason, detail }]
```

并在 `audit()` 返回值中新增 `livenessMode` / `brokenTests` / `uncoveredReasons` 三个字段。

> **注意**：`routes` 元素**故意不加** `reason` / `broken` 字段 —— 已有用例
> `formatJson: JSON 结构完整（totals/roots/uncovered/uncoveredByGroup）` 对 route 对象做了
> **精确 key 集合断言**，加字段会破坏该契约。故元数据一律走聚合字段。

### 4.3 实测验证（临时样本仓）

```
$ node scripts/audit-api-test-coverage.mjs --root /tmp/lvtest --check
API 路由契约测试覆盖审计：/tmp/lvtest
总计 3 个路由｜已覆盖 1｜零测试 2（覆盖率 33.3%）
  · 后端根仓（src/app/api）：3 个路由，已覆盖 1，零测试 2
...
零测试路由清单（按子树分组，缺口多的子树排前）：
  [后端根仓 src/app/api]
    - bad/ （1）
        · bad/route.ts [test-file-unloadable]
    - badimp/ （1）
        · badimp/route.ts [import-unresolved]

失效测试文件明细（R321-B 活性校验，共 2 个文件）：
  · src/app/api/bad/route.ts → route.test.ts：test-file-unloadable — 语法错误: ';' expected. (第 1 行第 6 列); ...
  · src/app/api/badimp/route.ts → route.test.ts：import-unresolved — 相对导入 "./missing-module" 无法解析到本地文件
EXIT=1
```

两个原因码均正确产出，且退出码为 1（门禁生效）。

---

## 5. 修复前后命令输出对比

### 5.1 `node --check scripts/audit-api-test-coverage.mjs`

**修复前**：

```
SyntaxError: Identifier 'RELATIVE_IMPORT_INDEX_FILES' has already been declared
    at compileSourceTextModule (node:internal/modules/esm/utils:346:16)
    ...
    at checkScriptSyntax (node:internal/modules/run_main:154:5)
```

**修复后**：无输出，exit 0。

### 5.2 `node --check scripts/audit-api-test-coverage.test.mjs`

**修复前**：`SyntaxError: Identifier 'RELATIVE_IMPORT_INDEX_FILES' has already been declared`（同一原因，import 目标崩溃）

**修复后**：无输出，exit 0。

### 5.3 `node --test scripts/audit-api-test-coverage.test.mjs`

**修复前**：

```
not ok 1 - scripts/audit-api-test-coverage.test.mjs
  code: 'ERR_MODULE_NOT_FOUND' / SyntaxError: Identifier 'RELATIVE_IMPORT_INDEX_FILES' has already been declared
# tests 1
# pass 0
# fail 1
```

**修复后**：

```
1..107
# tests 107
# suites 0
# pass 107
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 30769.361316
```

> 用例数 **87 → 107**（+20）。**未删除、未放宽任何既有断言**；新增 20 条为
> R321-B 活性校验用例（14 条）+ R323-A 唯一声明自检用例（4 条）+ 2 条集成用例。

### 5.4 `node scripts/audit-api-test-coverage.mjs --check`

**修复前**：`SyntaxError: Identifier 'RELATIVE_IMPORT_INDEX_FILES' has already been declared`（进程崩溃）

**修复后**：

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
EXIT=0
```

**绝不崩溃**，退出码 0（无缺口）。

### 5.5 `node scripts/audit-api-test-coverage.mjs --list-baseline`

正常输出基线内容（0 条条目），exit 0。

---

## 6. 基线文件最终状态

`.github/api-test-coverage-baseline.txt`：

- **最终条数：0 条**（仅注释头，无任何路由条目）；
- **生成方式**：`node scripts/audit-api-test-coverage.mjs --list-baseline --out .github/api-test-coverage-baseline.txt`
- **一致性验证**：产物与脚本内 `formatBaseline()` 输出**逐字节相同**：

```
$ node scripts/audit-api-test-coverage.mjs --list-baseline --out /tmp/bl.txt
✓ 已写入 /tmp/bl.txt
$ diff /tmp/bl.txt .github/api-test-coverage-baseline.txt && echo MATCH
MATCH
```

- **解析口径一致**：`parseBaseline()` 要求每行**恰好 2 个空白分隔字段**
  （`<root id> <路由相对路径>`）。修复前的基线文件每行是 **3 字段**
  （第 3 字段是 `test-file-unloadable` / `import-unresolved` 缺口成因标注），
  与解析口径**严格冲突** → `--baseline` 直接 exit 2：

```
error: 基线文件第 20 行格式非法: backend a2a/queue/route.ts test-file-unloadable（应为 "<root id> <路由相对路径>"）
EXIT=2
```

  现已用 `--list-baseline` 重新生成，**每行严格 2 字段**，缺口成因信息改由
  **运行时输出**（`formatHuman` 的 `[test-file-unloadable]` 标签 +
  「失效测试文件明细」小节 + `--json` 的 `uncoveredReasons` / `brokenTests`）承载，
  不再写进基线文件。

- **为什么是 0 条**：R321 已修完 12 个损坏测试文件（4 棵子树：permissions /
  issues / a2a / rca）。实测真实仓库 **196 个路由全部覆盖**，零测试 0，
  覆盖��� 100.0% → 没有任何存量缺口需要豁免，故基线**清空为 0 条**。

- **门禁有效性复验**：

```
$ node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt
...
基线豁免（R320-C）：基线 /root/.openclaw/workspace/.github/api-test-coverage-baseline.txt（0 条）｜豁免 0 条存量零测试路由｜基线外新增零测试 0 条
  覆盖率口径：全量 100.0%（阈值门禁按此判定）｜豁免后参考 100.0%（仅供参考，不参与门禁）
OK：所有 API 路由均具备契约测试。
EXIT=0
```

---

## 7. 唯一声明自检约束（已写入脚本注释 / 帮助文本）

在 `scripts/audit-api-test-coverage.mjs` 的**文件头注释**与 **`--help` USAGE 文本**中新增：

> **本文件的「唯一声明」约束（R323-A 自举检查）**
>
> ① **顶层标识符唯一**：每个 `export const` / `export function` / `function` / `const` 顶层声明**只能出现一次**；
> ② **不得出现整段重复**：新增代码不得整块粘贴；如需扩展既有函数，在原函数内改，不要另起同名声明；
> ③ **自举检查（必做，交付前）**：
> ```bash
> node --check scripts/audit-api-test-coverage.mjs
> node --check scripts/audit-api-test-coverage.test.mjs
> node --test  scripts/audit-api-test-coverage.test.mjs
> ```
> 三者必须全部通过（用例数 ≥ 87 全绿）；
> ④ **唯一声明回归自测**：自测文件中的「R323-A：唯一声明自检」用例会静态扫描本文件的顶层声明，
> 一旦出现重名声明即失败 —— 防止同类损坏再次进入仓库。

对应的 4 条新增回归用例：

| 用例 | 作用 |
|---|---|
| `R323-A: 唯一声明自检 —— 脚本内无重名顶层声明` | 扫描全部顶层声明，发现重名即失败 |
| `R323-A: 唯一声明自检 —— 关键活性校验标识符各只声明一次` | 9 个关键标识符逐个断言「恰好 1 次」 |
| `R323-A: 唯一声明自检 —— 脚本源码中不存在被整段复制的活性校验实现` | 对 5 个实现片段做出现次数断言（直接针对本次损坏形态） |
| `R323-A: 唯一声明自检 —— 脚本与自测文件均通过 node --check` | 自举语法检查 |

---

## 8. 遗留问题 / 已知局限

1. **活性校验的固有边界（刻意保守，不夸大能力）**：
   - 只校验**相对导入**（`'./x'` / `'../x'`）；裸模块名（`'vitest'` / `'next/server'`）与别名（`'@/lib/...'`）**不校验**（别名需 tsconfig 路径映射，跨仓不一致）。
   - 只做**语法**层校验，不做类型/语义层 —— 例如「引用了未定义的标识符」属于运行时错误，不在本校验器能力范围内。
2. **降级路径能力弱**：`typescript` 不可用时走 Node 内置 `module.stripTypeScriptTypes`，仅覆盖 `.ts`；`.tsx` 因 JSX 无法剥离而**跳过语法校验**并记为 `unverified`（不误报红，但也不给保证）。当前仓库内 `typescript` 可正常解析（`livenessMode = typescript`），走的是完整路径。
3. **基线语义收窄**：基线条目**不再携带**缺口成因字段（与 `parseBaseline()` 的 2 字段口径对齐）。缺口成因通过运行时输出与 `--json` 字段查看；若后续确需「基线自带成因」，应**扩展 `parseBaseline()` 接受可选第 3 字段**（并同步更新其用例），而不是让文件与解析器脱节。
4. **`routes` 元素未内联 `reason` / `broken`**：为保持既有 JSON 契约精确断言，R321-B 元数据一律走 `uncoveredReasons` / `brokenTests` 聚合字段。若后续需要单路由直接读原因码，可考虑**新增**字段而非修改既有结构。
5. **`--check` 当前全绿（196/196，100%）**：真实仓库已无存量缺口，基线为空 —— 意味着**基线门禁目前无实际约束力**；后续任何新增零测试路由仍会被 `--check` 拦下（exit 1），机制有效但当前无存量豁免。
6. **未做全量 `vitest` / `tsc --noEmit`**：遵守任务硬约束，仅跑本脚本的 `node --test` 自测与 `node --check`。
7. **未提交**：遵守硬约束，未执行 `git add` / `git commit`，提交由主管统一处理。

---

## 9. 变更文件统计

```
 .github/api-test-coverage-baseline.txt   |  21 +-
 scripts/audit-api-test-coverage.mjs      | 582 +++++++++++++++++++++++++++++--
 scripts/audit-api-test-coverage.test.mjs | 304 ++++++++++++++++
 3 files changed, 864 insertions(+), 43 deletions(-)
```

（`git diff --stat` 相对 HEAD `90c63b3f45`；基线文件由 16 条条目降为 0 条 + 注释头更新。）
