# R338-B 报告：修复 CI `script-tests` job「只判断变更范围、从不真正跑测试」

- 日期：2026-12-27
- 执行者：R338-B 子代理
- 改动范围（仅此两个文件）：
  - `.github/workflows/ci.yml`
  - `docs/reports/2026-12-27-R338-B-ci-script-tests-real-run.md`
- 未触碰 R338-C 的独立 workflow 文件 `.github/workflows/script-tests.yml`（由 C 自行新建）
- 未执行任何 `git commit/add/reset/clean/checkout --`

---

## 一、缺陷复述与修复决策

### 1.1 缺陷本体（主管实测，已复核）

`ci.yml` 的 `script-tests` job 原有 6 步，**没有一步真正执行测试**：

| # | 原步骤 | 作用 |
|---|--------|------|
| 1 | `actions/checkout@v4` | 拉代码 |
| 2 | 缓存 node_modules | 加速 |
| 3 | 设置 pnpm | 工具链 |
| 4 | 设置 Node.js | 工具链 |
| 5 | 安装依赖 | 依赖 |
| 6 | **判断本次提交是否影响脚本单测层**（`id: scope`） | **只做判断，不跑测试** |

三重失效叠加：

1. **不跑测** → 第 14 道门禁在 CI 上形同虚设（流水线绿，但 0 用例执行）。
2. **`needs.setup.outputs.changes` 不存在** → setup job 的 `outputs` 只有 `cache-key`，变量恒为空 → 恒判定 `run=true`。
3. **`id: scope` 从未被任何后续 step 的 `if` 引用** → 整段是死代码；即使它算对了也无人消费。

### 1.2 修复决策：走「无条件执行」fail-safe（任务书推荐方案）

不采用「给 setup 补 `changes` 输出」路线，原因：

- setup job 是**全流水线共享**的依赖安装 job；给它加变更探测会引入额外 action（供应链面扩大）与额外 runner 开销；
- 变更探测本身是「优化」，而漏跑门禁是「正确性」。一旦探测逻辑本身出错（浅克隆、force push、首次推送、diff 基准缺失），优化就会变成漏跑；
- 任务书明确推荐 fail-safe：**判断不出来就当"要跑"**。

因此：
- **删除**失效的「判断本次提交是否影响脚本单测层」step（含其 `id: scope`）；
- **新增**无条件执行的真正跑测 step：`node scripts/ci/run-script-tests.cjs`；
- 退出码**原样透传**（不加 `|| true`，不加 `continue-on-error`）。

### 1.3 为什么不用裸通配符 `node --test scripts/*.test.mjs`

（沿用原 job 注释中的既有结论，未改动。）

`scripts/gen-env-doc-table.test.mjs` 是 **Vitest** 用例（`describe/it/expect`），用 `node --test` 加载会抛
`TypeError: Cannot read properties of undefined (reading 'config')`（`@vitest/runner` 的 `initSuite` 拿不到 `runner.config`）→ 假红。

统一入口 `scripts/ci/run-script-tests.cjs` 会**实测**每个测试文件的 import 来分层（`node:test` vs `vitest`），动态推导 node:test 层清单，**新增 node:test 用例自动被纳入 CI**（不会漏跑），且 **Vitest 用例永不混入**（不会假红）。

---

## 二、改动内容（YAML diff）

> 说明：`git diff -- .github/workflows/ci.yml` 的输出包含 `script-tests` job 的**整段新增**，因为该 job 本身是工作区里**另一位 worker（R337-B）尚未提交**的在制品，不属于本任务的改动。
> 为准确反映 **R338-B 本次的实际改动**，此处给出「修改前 vs 修改后」的**聚焦 diff**（仅本 job 内被替换的那一段 + 一行注释）：

```diff
--- a/.github/workflows/ci.yml (R338-B 修改前)
+++ b/.github/workflows/ci.yml (R338-B 修改后)
@@ -1026,7 +1026,7 @@
   script-tests:
     name: 脚本单测层 (node:test)
     runs-on: ubuntu-latest
-    # 本地实测 22 个文件 / 402 用例 ≈ 40s；CI runner 更慢，留足余量。
+    # 本地实测 22 个文件 / 402 用例 ≈ 56s（含真实 tsc 与全仓路由解析）；
     # CI runner 更慢，留足余量。
     # 不用 5 分钟是因为 scripts/type-check-tests.test.mjs 会起真实 tsc，
     # scripts/audit-api-test-coverage.test.mjs 会解析全仓 API 路由。
@@ -1067,34 +1067,31 @@
         if: steps.node-modules-cache.outputs.cache-hit != 'true'
         run: pnpm install --frozen-lockfile
 
-      # ③ 路径过滤（fail-safe：判断不出来就当"要跑"，绝不做"漏跑"）：
-      #    脚本单测层只关心 scripts/、CI 配置、门禁注册表、以及被测脚本读取的
-      #    真实仓内输入（src/ 路由、docs/api/、messages/、.env.example…）。
-      #    纯文档/纯前端改动的提交不该白跑 runner；但过滤判断本身失败时必须照跑。
-      - name: 判断本次提交是否影响脚本单测层
-        id: scope
+      # ③ 真正跑测（硬门）：**无条件执行**。
+      #
+      # ⚠️ 为什么无条件执行、不做路径过滤（fail-safe）：
+      #   原实现有一个「判断本次提交是否影响脚本单测层」的 step，它读
+      #     `${{ needs.setup.outputs.changes }}`
+      #   但 setup job 的 outputs **只有 `cache-key`**，根本没有 `changes`。
+      #   → 变量恒为空 → 恒判定 run=true；
+      #   → 且该 step 的 id=`scope` **从未被任何后续 step 的 if 引用**；
+      #   → 更致命的是：那个 step **只做判断，从不真正跑测试**，
+      #     于是流水线会绿，但一个用例都没跑 —— 第 14 道门禁形同虚设。
+      #   现按 fail-safe 原则处理：**判断不出来 / 判断逻辑自身可能出错 → 一律照跑**，
+      #   把「省 runner」这种优化彻底让位于「绝不漏跑」这种正确性。
+      #   （若日后要恢复路径过滤，必须先给 setup job 补一个**真实计算出来**的
+      #     `changes` 输出，再由本 step 的 `if:` 真正引用它；否则仍是死代码。）
+      #
+      # 退出码原样透传：
+      #   0 = 清单自检通过且 node:test 层全绿
+      #   1 = 清单自检失败（新增未登记 / 陈旧登记 / 混用 API）
+      #   2 = 环境错误（node --test 不可用）
+      #   其余 = node --test 的原始退出码（有用例失败）
+      # → 任一非 0 都会让本 job 变红。**不得**加 continue-on-error / `|| true`。
+      - name: 运行脚本单测层（node:test，质量门禁 14）
         run: |
           set -euo pipefail
-          CHANGES="${{ needs.setup.outputs.changes }}"
-          # changes 为空 = 无法判定（首次推送 / 浅克隆 / force push）→ 一律照跑
-          if [ -z "$CHANGES" ]; then
-            echo "run=true" >> "$GITHUB_OUTPUT"
-            echo "未能判定变更范围（changes 为空）→ 照常运行（fail-safe）"
-            exit 0
-          fi
-          RELEVANT='^(scripts/|7zi-frontend/|\.github/workflows/|CI-GATE-REGISTRY\.json$|package\.json$|pnpm-lock\.yaml$|src/|docs/api/|messages/|\.env)'
-          if printf '%s\n' "$CHANGES" | grep -qE "$RELEVANT"; then
-            echo "run=true" >> "$GITHUB_OUTPUT"
-            echo "变更命中相关路径 → 运行"
-          else
-            echo "run=false" >> "$GITHUB_OUTPUT"
-            echo "变更与脚本单测层无关 → 跳过（省 runner）"
-          fi
-
-      # 说明：上面的 ①② 是无条件执行的（路径判定放在其后），
-      # 目的是保证「判断逻辑自身出错」不会导致用例被漏跑。
-      # 若后续要真正省掉 runner 时间，应把 ①② 整体挪到 ③ 之后，
-      # 并让 ③ 失败时 fallback 为 run=true。
+          node scripts/ci/run-script-tests.cjs
 
   # ============================================
   # Job 14: CI/CD 总结
```

### 2.1 未改动项（明确声明）

- `summary` job 的 `needs` 列表**保留** `script-tests`（未删）：
  `['lint','typecheck','test-unit','test-nested-frontend','script-tests','build','test-e2e','docker','pre-deploy','deploy-staging','deploy-production']`
- summary 表格行 **保留**：`| 脚本单测层 node:test（质量门禁 14） | ${{ needs.script-tests.result || '跳过' }} |`
- 未新增任何 `continue-on-error`（见 §三 验收）。
- 未新增任何依赖（只用 node 内置能力 + 已有 `scripts/ci/run-script-tests.cjs`）。

---

## 三、验收自查

### 3.1 YAML 可解析 + script-tests 步骤清单确有跑测 step

```bash
python3 -c "
import yaml
d=yaml.safe_load(open('.github/workflows/ci.yml'))
st=d['jobs']['script-tests']
for i,s in enumerate(st['steps'],1):
    print(i, s.get('name') or s.get('uses'), '| run=',repr(s.get('run')), '| if=',repr(s.get('if')), '| continue-on-error=',s.get('continue-on-error'))
"
```

实测输出：

```
job keys: ['name', 'runs-on', 'timeout-minutes', 'needs', 'if', 'steps']
1 actions/checkout@v4 | run= None | if= None | continue-on-error= None
2 缓存 node_modules | run= None | if= None | continue-on-error= None
3 设置 pnpm | run= None | if= None | continue-on-error= None
4 设置 Node.js | run= None | if= None | continue-on-error= None
5 安装依赖 | run= 'pnpm install --frozen-lockfile' | if= "steps.node-modules-cache.outputs.cache-hit != 'true'" | continue-on-error= None
6 运行脚本单测层（node:test，质量门禁 14） | run= 'set -euo pipefail\nnode scripts/ci/run-script-tests.cjs\n' | if= None | continue-on-error= None
```

✅ YAML `safe_load` 解析成功；
✅ 第 6 步**确实执行** `node scripts/ci/run-script-tests.cjs`；
✅ 第 6 步**无 `if`** → 无条件执行（fail-safe）；
✅ 全部步骤 `continue-on-error= None` → 无任何软化。

### 3.2 死代码彻底清除

```bash
grep -n "id: scope\|steps.scope" .github/workflows/ci.yml   # 无匹配
grep -rn "setup.outputs.changes" .github/workflows/            # 仅剩注释里的一处说明文字
```

实测：`id: scope` / `steps.scope` **零匹配**；`needs.setup.outputs.changes` 在 `.github/workflows/` 全目录**只剩本次新增注释中的一次引用**（纯说明文本，非可执行表达式），已无任何生效的变更范围判断。

### 3.3 门禁注册表仍 36/0，exit 0

```bash
node scripts/ci/gate-registry-check.cjs; echo "exit=$?"
```

实测输出（尾部）：

```
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0

✅ All continue-on-error occurrences are properly registered.
exit=0
```

✅ **Registered 36 / Unregistered 0 / exit 0** —— 未新增任何 `continue-on-error`（`ci.yml` 内计数仍为 7，与修改前一致）。

### 3.4 本地实跑统一执行器（确认会真跑、且全绿）

```bash
time node scripts/ci/run-script-tests.cjs; echo "exit=$?"
```

实测输出（尾部）：

```
1..338
# tests 402
# suites 10
# pass 402
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 55303.939754

real	0m55.771s
exit=0
```

✅ 402 用例 / 0 失败 / exit 0，墙钟 **≈56s**。

### 3.5 超时设置是否够用

- job 级 `timeout-minutes: 15`。
- **本地实测**：真实 `node scripts/ci/run-script-tests.cjs` 墙钟 **55.8s**（`duration_ms 55304`），其中：
  - `scripts/type-check-tests.test.mjs` 会起**真实 tsc**（起子进程 + 全量类型检查）；
  - `scripts/audit-api-test-coverage.test.mjs` 会**解析全仓 API 路由**；
  - 两者是这一层的最慢项。
- GitHub `ubuntu-latest` runner 通常比本地慢 1.5–3 倍（冷缓存 + 无预热 + 共享资源争抢），56s × 3 ≈ **≈3 分钟**；再加 `pnpm install --frozen-lockfile`（依赖未命中缓存时，Next.js 仓的 pnpm 安装可达数分钟）与 `actions/setup-node` / `actions/cache` 的开销。
- **结论：`timeout-minutes: 15` 足够且留有充分余量。**
  - 上界估算：依赖安装（约 3–6 min，取决于 pnpm store 缓存命中）+ 跑测（≈3 min）≪ 15 min。
  - 即便依赖安装走到 8 分钟，仍有约 7 分钟给测试层，不会被误杀。
  - 不使用 5 分钟是刻意的（真实 tsc + 全仓路由解析 + 冷启动），5 分钟在 CI 上有被误杀的风险；15 分钟与这一层的实际负载匹配。
- 另注：本次已把 job 注释中的时长口径由「≈40s」修正为「≈56s（含真实 tsc 与全仓路由解析）」，与实测一致。

### 3.6 退出码语义透传确认（无 `|| true`、无 `continue-on-error`）

step 内容为：

```yaml
run: |
  set -euo pipefail
  node scripts/ci/run-script-tests.cjs
```

- `set -euo pipefail` → 非 0 立即失败，退出码即 `node --test` 的原始退出码；
- **未**追加 `|| true`、**未**追加 `|| echo`、**未**设置 `continue-on-error`；
- 因此：清单自检失败 → exit 1 → job 红；环境错误 → exit 2 → job 红；有用例失败 → node --test 原始退出码 → job 红。

### 3.7 其他不变性检查

- `python3 -c "import yaml; yaml.safe_load(...)"` 解析成功（见 §3.1）；
- summary 的 `needs` 与表格行未被删（见 §2.1）。

---

## 四、结论

1. **缺陷已修复**：`script-tests` job 现在真正执行 `node scripts/ci/run-script-tests.cjs`，退出码原样透传，用例失败即 job 红（硬门禁）。
2. **死代码已清除**：失效的「变更范围判断」step 及其 `id: scope` 已删除；不再依赖不存在的 `needs.setup.outputs.changes`；改为无条件执行（fail-safe）。
3. **未新增 `continue-on-error`**：门禁注册表仍 **Registered 36 / Unregistered 0 / exit 0**。
4. **summary 展示保留**：`needs` 列表与表格行均未改动。
5. **超时够用**：`timeout-minutes: 15`，本地实测 ≈56s，CI 冷启动估算 ≈3 分钟跑测 + 数分钟装依赖，余量充分。
6. 未执行任何 git 写操作；未触碰分配范围外的文件；未干扰 R338-C 的独立 workflow 文件。

### 遗留建议（不属本次范围，仅记录）

- 若日后确实需要「纯文档改动跳过本层」的省时优化，正确做法是：先在 setup job（或一个专门的轻量 job）里**真实计算**出 `changes` 输出，再由本 step 的 `if: needs.setup.outputs.changes != ''` 真正消费它；**禁止**再出现「算了但没人引用」的死代码。当前版本选择了正确性优先。
- Vitest 层（`scripts/gen-env-doc-table.test.mjs`）按分工由 **R338-C** 在独立 workflow `.github/workflows/script-tests.yml` 中接入，本任务未触碰。
