# R338-A — 修复 `scripts/run-quality-gates.mjs` 的脚本单测清单漂移缺陷

> 日期：2026-12-27
> 范围：`scripts/run-quality-gates.mjs`、`scripts/ci/run-script-tests.cjs`、
> `scripts/run-quality-gates.test.mjs`（增量）、`scripts/run-quality-gates.list.test.mjs`（新建）、本报告
> 铁律遵守：未执行任何 `git commit / add / reset / clean / checkout --`；未触碰其他 worker 的未提交改动；
> 零新增依赖（仅 node 内置模块）。

---

## 一、缺陷复盘（根因）

R337 之后仓库里同时存在**两份互不同步的事实源**：

| 事实源 | 形态 | R338-A 修复前实测 |
| ------ | ---- | ---------------- |
| `scripts/ci/run-script-tests.cjs` | **磁盘实测推导**（扫描 `scripts/*.test.mjs` + `scripts/ci/*.test.cjs`，按行首 import/require 判定 `node:test` vs `vitest`） | node:test 层 **22** 个 / Vitest 层 **1** 个 |
| `scripts/run-quality-gates.mjs` 的 `NODE_TEST_FILES` | **手写清单** | **21** 项（漏 `scripts/performance-audit.test.mjs`） |

后果：`script-units-node` 门禁（统一执行器的第 14 道门禁子项）**静默漏跑**
`scripts/performance-audit.test.mjs`（R337-A 新建的 34 个用例）—— 门禁照样报绿，
但用例根本没被执行。这正是"两份事实源必然漂移"的必然结果，不是偶发疏漏。

**根因定性**：手写清单与磁盘实测并存 → 只要新增一个 node:test 用例，
手写清单就少一项，且没有任何机制会报错。

---

## 二、修法：单一事实源（清单不再手写）

### 2.1 设计取舍

| 方案 | 评价 |
| ---- | ---- |
| A. 补齐手写清单（加 `performance-audit.test.mjs`） | ❌ 只治标。下次新增用例还会漂移，根因不动。 |
| B. 把 `run-script-tests.cjs` 的分层逻辑**复制**一份到 `run-quality-gates.mjs` | ❌ 仍是两份实现，早晚分叉（只是把漂移推后）。 |
| C. **抽取 + 复用**：分层能力只在 `run-script-tests.cjs` 实现一次，`run-quality-gates.mjs` 通过 ESM 默认导入 CJS 复用 | ✅ **采纳** |

### 2.2 落地细节

**（1）`scripts/ci/run-script-tests.cjs`（CommonJS）**

- 把 `classify()` / `discover()` / `selfCheck()` 的根目录参数从硬编码 `REPO_ROOT`
  改为可选注入（`classify(file, root)` / `discover(root)` / `selfCheck(root)`），
  默认值仍是 `REPO_ROOT` —— **行为对现有调用方零变化**，同时让测试能在临时目录里
  真实地演练"磁盘新增用例"场景。
- 新增 `module.exports = { REPO_ROOT, classify, discover, selfCheck }`。
- 把 `main()` 的执行改为 `if (require.main === module) main()`：
  **被 import 时不产生任何副作用**（否则 ESM 导入会直接跑一遍全量测试）。
- 新增「Vitest 层为空」的自检项（此前只保护 node:test 层非空），
  防止 vitest 用例被误改成 node:test 后 Vitest 门禁空跑假绿。

**（2）`scripts/run-quality-gates.mjs`（ESM）**

ESM 可以直接默认导入 CJS（拿到 `module.exports`），无需 `createRequire`：

```js
import scriptTestLayers from './ci/run-script-tests.cjs'
```

新增导出函数 `resolveTestLayers(root = ROOT)`，返回
`{ nodeTestFiles, vitestFiles, errors, layer, discovered }`：

- `NODE_TEST_FILES` / `VITEST_FILES` 改为 `resolveTestLayers()` 的结果（导出给既有测试用）；
- **门禁 argv 在运行时实时解析**（`argv: () => ...` 内调用 `resolveTestLayers()`），
  而不是模块加载时的快照 —— 磁盘新增用例后**立即**被纳入，无需重启/重登记；
- 若分层自检有 `errors`（mixed / unknown 文件），`argv()` **抛错**，
  由 `runGate()` 捕获并把该门禁记为 **failed**（而不是静默漏跑或中断其余门禁）；
- `renderList()` 与 `--list --json` 也改为实时解析，并新增 `layerErrors` 字段；
- `--list` 文案从"显式清单"改为"磁盘实测分层"，并显示分层自检错误。

**（3）测试**

- `scripts/run-quality-gates.test.mjs`：**增量**加 2 条回归断言
  （清单 == 磁盘实测层、performance-audit 必须在内），并补 `resolveTestLayers` 的导入。
- `scripts/run-quality-gates.list.test.mjs`（**新建**）：11 条用例，覆盖
  清单一致性、单一事实源不分叉、动态性（新增未登记用例自动纳入）、unknown/mixed 红灯等。

---

## 三、回归有效性证明（改前必红）

用**修复前的手写清单**（21 项）跑同一条断言：

```
实测 node:test 层 = 23 个；手写清单 = 21 个
漏登记 = [
  'scripts/performance-audit.test.mjs',        ← R337-A 新建、被静默漏跑的那个
  'scripts/run-quality-gates.list.test.mjs'     ← 本轮新建的回归用例自身
]
EXIT=1
AssertionError: 漏登记用例（回归断言应在此失败）
```

即：**修复前的代码 + 修复后的断言 = 红**；修复后 = 绿。
（23 个 = 修复前实测的 22 个 + 本轮新建的 `run-quality-gates.list.test.mjs` 自身。）

### 3.1 「新增未登记用例会被自动纳入」的真实验证

**（a）真实仓库内实测**（临时造文件，随后删除）：

```
$ cat > scripts/zz-temp-probe.test.mjs   # 未在任何清单登记
$ node scripts/run-quality-gates.mjs --list | grep zz-temp-probe
  - scripts/zz-temp-probe.test.mjs          ← 自动纳入 ✅
$ node -e "...g.argv().includes('scripts/zz-temp-probe.test.mjs')"
INCLUDED ✅
$ rm scripts/zz-temp-probe.test.mjs
$ node -e "..."
REMOVED ✅ total= 23
```

**（b）临时仓库副本实测**（`run-quality-gates.list.test.mjs` 内置用例，避免污染工作区）：
造 `scripts/brand-new-unregistered.test.mjs` → `selfCheck().nodeTestFiles` 立即多出该项 →
`resolveTestLayers()` 同样纳入。断言：

```js
assert.ok(after.nodeTestFiles.includes('scripts/brand-new-unregistered.test.mjs'),
          '新增的未登记用例没有被自动纳入 node:test 层 —— 缺陷未修复')
assert.equal(after.nodeTestFiles.length, before.nodeTestFiles.length + 1)
```

**结论**：新增 node:test 用例**不再需要任何手写登记**，漏跑在结构上不再可能发生。

---

## 四、验收自查（逐条实测）

| 验收项 | 命令 | 实测结果 |
| ------ | ---- | -------- |
| 原有用例全绿 | `node --test scripts/run-quality-gates.test.mjs` | ✅ **32/32 pass, 0 fail**（修复前 30 个，新增 2 个） |
| 新增回归用例全绿 | `node --test scripts/run-quality-gates.list.test.mjs` | ✅ **11/11 pass, 0 fail** |
| `--list` 口径正确 | `node scripts/run-quality-gates.mjs --list` | ✅ node:test 层 **23** 个 / Vitest 层 **1** 个 / 分层自检 0 错误 |
| `--list --json` | 同上 + `--json` | ✅ `nodeTestFiles: 23`、`vitestFiles: 1`、`layerErrors: []` |
| CI 入口未回归 | `node scripts/ci/run-script-tests.cjs --check-only` | ✅ **exit 0**，自检通过，node:test 层 23 个 / Vitest 层 1 个 |
| 全量脚本单测 | `node scripts/ci/run-script-tests.cjs` | ✅ **415 tests / 415 pass / 0 fail**，exit 0（约 43s） |
| 门禁端到端 | `node scripts/run-quality-gates.mjs --only script-units-node` | ✅ **PASS**，51.6s，exit 0 |
| 门禁注册表未受影响 | `node scripts/ci/gate-registry-check.cjs` | ✅ Registered 36 / Unregistered 0，exit 0 |
| 文档索引未受影响 | `node scripts/gen-docs-index.mjs --check` | ✅ exit 0 |
| 零新增依赖 | 依赖检查 | ✅ 仅 `node:child_process` / `node:fs` / `node:path` / `node:process` / `node:url` / `node:os` / `node:test` / `node:assert` |

---

## 五、改动文件清单

| 文件 | 性质 | 说明 |
| ---- | ---- | ---- |
| `scripts/ci/run-script-tests.cjs` | 修改 | ① `classify/discover/selfCheck` 支持注入 root；② 新增 `module.exports`；③ `main()` 改为 `require.main === module` 守卫；④ 新增「Vitest 层为空」自检 |
| `scripts/run-quality-gates.mjs` | 修改 | ① 删除手写 `NODE_TEST_FILES`/`VITEST_FILES`，改为 `resolveTestLayers()` 实测推导；② 两条 script-units 门禁 argv 实时解析 + 自检失败即判红；③ `renderList()`/`--list --json` 同步；④ `runGate()` 捕获 argv 生成异常 |
| `scripts/run-quality-gates.test.mjs` | 增量 | 新增 2 条回归断言（清单==实测、performance-audit 必须在内） |
| `scripts/run-quality-gates.list.test.mjs` | **新建** | 11 条用例：清单一致性 / 单一事实源 / 动态性 / unknown+mixed 红灯 |
| `docs/reports/2026-12-27-R338-A-quality-gates-list-drift.md` | **新建** | 本报告 |

**未改动**（其他 worker 范围）：`.github/workflows/*`、`docs/QUALITY-GATES.md`、`scripts/gen-env-doc-table.test.mjs` 等。

---

## 六、遗留与建议（不在本轮范围，供主管裁决）

1. **`docs/QUALITY-GATES.md` §7.6 / §8 的措辞仍写"显式文件清单"** —— 本轮修的是代码事实，
   文档措辞的同步属 R338-C（文档线）的范围，本轮**未触碰**该文件以避免与 C 冲突。
   建议 C 在 §8 补一句："统一执行器的脚本单测清单已改为**磁盘实测推导**
   （复用 `scripts/ci/run-script-tests.cjs`），与 CI 入口同源，新增用例自动纳入。"
2. **`.github/workflows/script-tests.yml`** —— 主管基线显示 R338-B/C 已在创建；
   本轮的 `run-script-tests.cjs` 保持 CLI 行为完全兼容（`--list` / `--check-only` / 裸跑），
   未影响 B/C 的既有实现。
3. **潜在副作用提示**：`run-quality-gates.mjs` 现在在**模块加载时**会扫描磁盘一次
   （计算导出的 `NODE_TEST_FILES`），单次 < 50ms，可接受。
4. **若将来引入非 node:test / vitest 的第三种 runner**（如 bun:test），
   `classify()` 的 `unknown` 分支会直接红灯 —— 这是**有意为之**：
   宁可要求显式扩展 classify，也不允许"新 runner 用例被静默漏跑"。

---

## 七、结论

- ✅ 缺陷已修复：`run-quality-gates.mjs` 的 node:test 门禁不再使用手写清单，
  改为**单一事实源**（复用 `scripts/ci/run-script-tests.cjs` 的磁盘实测分层）。
- ✅ 回归有效性已证明：修复前的代码 + 修复后的断言 = 红；修复后 = 绿。
- ✅ 「新增未登记用例会被自动纳入」已在真实仓库与临时仓库副本两种场景下实测通过。
- ✅ 全部验收自查项通过，零新增依赖，未执行任何 git 破坏性操作。
