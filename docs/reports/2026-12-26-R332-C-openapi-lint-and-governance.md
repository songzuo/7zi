# R332-C 报告：OpenAPI 语义 lint 工具 + 契约治理规范 + CI 门禁接入

- **任务**：R332-C（任务书 `DEV_TASKS_20261226_1613_R332.md` §3）
- **执行角色**：R332-C 子代理（续作；`scripts/openapi-lint.mjs` 由前一任子代理创建，本轮补齐其余交付物）
- **时间**：2026-12-26
- **工作副本**：`/root/.openclaw/workspace`
- **铁律遵守**：全程**未执行** `git add / commit / push / reset / checkout / clean / stash`

---

## 1. 做了什么

| # | 交付物 | 状态 |
| --- | --- | --- |
| 1 | `scripts/openapi-lint.test.mjs`（新增，23 条 node:test 用例） | ✅ |
| 2 | `docs/OPENAPI-GOVERNANCE.md`（新增治理规范） | ✅ |
| 3 | `docs/INDEX.md`（**仅**由 `node scripts/gen-docs-index.mjs --write` 写自动区块） | ✅ |
| 4 | `CHANGELOG.md`（`## [未发布]` 段纯追加 R332-C 条目） | ✅ |
| 5 | `.github/workflows/backend-ci.yml`（**追加**独立 job `openapi-lint`） | ✅ |
| 6 | `docs/reports/2026-12-26-R332-C-openapi-lint-and-governance.md`（本报告） | ✅ |

**未触碰**（按任务书硬约束）：`scripts/generate-openapi-paths.mjs`、`scripts/openapi-sync.mjs`、`docs/api/openapi.yaml`。

> `scripts/openapi-lint.mjs` 本身由前一任子代理创建，本轮**未改动其实现逻辑**，只做了黑盒验收
> （`--json` 可解析、CLI 退出码语义、`--root` 行为）。

---

## 2. 工具用法

### 2.1 `scripts/openapi-lint.mjs`（只读语义 lint）

```bash
node scripts/openapi-lint.mjs                          # 人类可读报告；有 error → exit 1
node scripts/openapi-lint.mjs docs/api/openapi.yaml    # 指定文件
node scripts/openapi-lint.mjs --json                   # 结构化 JSON（stats/summary/rules/violations/ok）
node scripts/openapi-lint.mjs --strict                 # warning 升级为失败（CI 用）
node scripts/openapi-lint.mjs --root <dir> <file>      # 以 <dir> 为仓库根解析 x-source 相对路径
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 无 error 违规（`--strict` 下亦无 warning） |
| 1 | 存在违规（`--strict` 下 warning 也算） |
| 2 | 用法错误 / 目标文件不存在（`--json` 模式下输出 `{"error":"file-not-found"}`） |

### 2.2 配套校验脚本

```bash
node scripts/openapi-sync.mjs --strict       # OpenAPI ↔ 真实 route 双向对账（路径 / 方法）
node scripts/gen-docs-index.mjs --write      # 写回 docs/INDEX.md 自动区块
node scripts/gen-docs-index.mjs --check      # 自动区块一致性硬门禁
node scripts/ci/gate-registry-check.cjs      # continue-on-error 注册表零漂移
```

### 2.3 自测

```bash
node --test scripts/openapi-lint.test.mjs    # 23 条用例
```

---

## 3. R1–R6 规则表与实现位置

规则常量定义在 `scripts/openapi-lint.mjs` 的 `RULES`；实现分布在 `lintDocument()` / `isResponseObjectValid()` /
`scanDuplicatePathKeys()` / `extractPathParams()` / `summarize()`。

| 规则 | 含义 | 判定口径 | 严重级别 | 实现位置（`scripts/openapi-lint.mjs`） |
| --- | --- | --- | --- | --- |
| **R1** | `responses.<code>` 必须是合法 Response Object | 顶层 `$ref` ✅；否则必须有非空 `description`；出现 `{ "<code>": {...} }` 嵌套 ❌ | error | `isResponseObjectValid()`（约 L119–L136）；`lintDocument()` R1 段（约 L188–L208） |
| **R2** | `paths` 下同一路径不得重复定义 | 文本级扫描 `paths:` 段顶层 key 重复；js-yaml 抛 `duplicated mapping key` 时归因 R2 | error | `scanDuplicatePathKeys()`（约 L85–L117）；`run()` 的 YAML 解析失败分支（约 L363–L372） |
| **R3** | `operationId` 全局唯一 | 缺失 / 空串 → warning；重复出现 → error | warning / error | `lintDocument()` R3 段（`operationIds` Map，约 L211–L232） |
| **R4** | `x-source` 指向的 route 文件必须真实存在 | 以 `--root`（默认仓库根）为基准解析相对路径 → `existsSync` | warning | `lintDocument()` R4 段（约 L234–L248） |
| **R5** | 路径参数与 `parameters[in=path]` 一一对应 | `{xxx}` 必有同名 `in: path` 参数；反向多出的 `in: path` 参数同样报错 | error | `extractPathParams()`（约 L138–L145）；`lintDocument()` R5 段（约 L250–L279） |
| **R6** | 每个 operation 必须有 `tags` 与 `summary` | `tags` 非空且不得为自动兜底 `Misc`；`summary` 非空字符串 | error | `lintDocument()` R6 段（约 L281–L305） |

**为什么 R6 禁 `Misc`**：`Misc` 是自动发现兜底 tag 的默认值，出现即代表该路由缺少人工条目元数据（契约降级）。
**为什么 R4 只是 warning**：route 文件被重命名时契约本身仍可用；CI 用 `--strict`，warning 依然让 job 变红。

---

## 4. 对本仓真实 yaml 的实测结果（只记录，不修）

命令：`node scripts/openapi-lint.mjs --json`（采样时间 2026-12-26，R332-A 已并行完成生成器修复后的工作树）

```
file   : /root/.openclaw/workspace/docs/api/openapi.yaml
stats  : paths 138 / operations 243 / responses 1237
summary:
  R1 {error 0, warning 0, total 0}
  R2 {error 0, warning 0, total 0}
  R3 {error 0, warning 0, total 0}
  R4 {error 0, warning 0, total 0}
  R5 {error 0, warning 0, total 0}
  R6 {error 0, warning 0, total 0}
violations: []
ok: true
```

**结论：R1–R6 六条规则均有判定结果，且全部零违规。**

### 4.1 采样过程中的口径变化（记录，不改 yaml）

- **本轮开工首次采样**（R332-A 尚未落盘生成器修复时）曾出现 **1 处 R5 error**：
  `OPTIONS /admin/rate-limit/rules/{id}` —— 路径参数 `{id}` 缺少对应 `parameters[in=path]` 条目。
- 随后 R332-A 的生成器修复落盘（`scripts/generate-openapi-paths.mjs` + `docs/api/openapi.yaml` 已在工作树中更新），
  **再次采样即归零**。本轮**未修改任何 yaml 内容**（严格遵守「只记录不修」）。
- 该条目若在最终合并后复现，归属 R332-A（生成器侧补齐参数声明），见 §7 风险。

### 4.2 其它只读观察

- `docs/api/openapi.yaml` 中嵌套重复键 `"<code>":\n  "<code>":` 计数 = **0**（R332-A 已修复）。
- 头部生成注释段计数 = **1**（R332-A 已修复累加问题）。
- `node scripts/openapi-sync.mjs --strict` → **exit 0**：路径 138/138、方法 243/243，无缺失 / 无虚构 / 方法级一致。

---

## 5. CI job 配置摘要

`.github/workflows/backend-ci.yml` **追加**独立 job `openapi-lint`（与 R331-C 的 `backend-api-contract-test` **并列**，未塞进该 job）：

```yaml
  openapi-lint:
    name: OpenAPI 契约 lint
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - name: 设置 pnpm            # pnpm/action-setup@v4
      - name: 设置 Node.js         # actions/setup-node@v4（Node 22，pnpm cache）
      - name: 安装依赖             # pnpm install --frozen-lockfile
      - name: OpenAPI 语义 lint（R1–R6）
        run: node scripts/openapi-lint.mjs --strict
      - name: OpenAPI 契约同步校验（strict）
        run: node scripts/openapi-sync.mjs --strict
      - name: 文档索引自动区块校验
        run: node scripts/gen-docs-index.mjs --check
```

要点：

- **依赖**：`js-yaml@4.3.3` 已在根 `package.json`（第 88 行）声明 → **无需额外安装**。
- **未引入 `continue-on-error`**（否则 `scripts/ci/gate-registry-check.cjs` 会判定门禁注册表漂移）→ 实测 **36/36 登记、0 未登记**。
- **触发器补强**：`push` / `pull_request` 的 `paths` 追加了契约链路径
  （`docs/api/**`、`docs/OPENAPI-GOVERNANCE.md`、`scripts/generate-openapi-paths.mjs`、`scripts/openapi-lint.mjs`、
  `scripts/openapi-lint.test.mjs`、`scripts/openapi-sync.mjs`、`scripts/gen-docs-index.mjs`），
  确保契约变更必定触发该门禁（此前 workflow 只在 `7zi-backend/**` / `workflow-engine/backend/**` 变更时触发）。
- **R331-C 已有 job 完整保留**：`backend-api-contract-test` 未被改动一行（js-yaml 解析确认 job 列表为
  `setup-7zi-backend, setup-workflow-engine, security-audit, test-7zi-backend, test-workflow-engine,
  test-workflow-service, test-websocket-service, backend-api-contract-test, openapi-lint`）。

---

## 6. 文档改动清单

| 文件 | 改动 | 方式 |
| --- | --- | --- |
| `docs/OPENAPI-GOVERNANCE.md` | **新增**治理规范：① 生成→校验→CI→人工元数据责任链图；② 三工具用法与退出码；③ R1–R6 规则表（含义/口径/级别/实现位置）；④ 人工条目新增与修改标准动作（改 `ENTRIES` 表 → 重跑生成器 → 跑三道门禁，**不手改 yaml**）；⑤ 常见故障速查表 + 7 条排查命令 | 手写新文件 |
| `docs/INDEX.md` | 自动区块刷新（文档数 1213 → **1225**，`docs/reports/` 578 → **590**） | **仅** `node scripts/gen-docs-index.mjs --write`（未手改自动区块） |
| `CHANGELOG.md` | 在 `## [未发布]` 段**纯追加** R332-C 段（🛠️ 修复 / 🧪 测试 / 🧰 工具 / 📚 文档 / ⚠️ 备注五节） | 追加，未改写既有内容 |
| `docs/reports/2026-12-26-R332-C-openapi-lint-and-governance.md` | **新增**本报告 | 手写新文件 |

### 6.1 `scripts/openapi-lint.test.mjs` 用例覆盖（23 条）

| 类别 | 用例 |
| --- | --- |
| R1 | 命中：嵌套 `{ "401": {...} }`；不命中：合法 `description` / 顶层 `$ref`（另含「有 content 无 description」被抓） |
| R2 | 命中：paths 重复定义；不命中：路径唯一 |
| R3 | 命中：operationId 重复（error）；不命中：唯一；缺失记 warning |
| R4 | 命中：x-source 指向不存在文件（warning）；不命中：指向真实 route 文件 |
| R5 | 命中：模板参数缺 `in: path` 条目；命中：反向多余 `in: path` 参数；不命中：双向一致 |
| R6 | 命中：tags 退化为 `Misc` + 缺 summary；命中：缺 tags；不命中：tags/summary 齐备 |
| 输出 | `summarize()` 对 R1–R6 零违规也必须有键；`formatHuman` / `formatJson` 输出含六条规则判定与违规明细 |
| CLI | 合法样本 exit 0 且 `--json` 可解析；违规样本 exit 1；`--strict` 升级 warning 为失败；文件不存在 exit 2；未知参数 exit 2 |

全部样本基于 `fs.mkdtempSync` 临时目录 fixture，**不依赖真实 `docs/api/openapi.yaml`**。

---

## 7. 验收自查（命令 + 实际输出）

| # | 验收命令 | 期望 | 实测 | 结论 |
| --- | --- | --- | --- | --- |
| 1 | `node scripts/openapi-lint.mjs --json` | JSON 可解析，R1–R6 均有判定 | 解析成功；`summary` 含 R1–R6 六键，均 `{error 0, warning 0}`；`violations: []`；`ok: true` | ✅ |
| 2 | `node --test scripts/openapi-lint.test.mjs` | 全绿 | `# tests 23 / # pass 23 / # fail 0` | ✅ |
| 3 | `node scripts/gen-docs-index.mjs --check` | exit 0 | `✓ docs/INDEX.md 自动区块与磁盘现状一致`，exit 0 | ✅ |
| 4 | `node scripts/openapi-sync.mjs --strict` | exit 0 | 路径 138/138、方法 243/243，`✅ 方法级完全一致`，exit 0 | ✅ |
| 5 | `node scripts/ci/gate-registry-check.cjs` | 零漂移 | `Total continue-on-error occurrences: 36 / Registered: 36 / Unregistered: 0`，exit 0 | ✅ |
| 6 | `.github/workflows/backend-ci.yml` 可被 js-yaml 解析且保留 R331-C job | 解析成功 + job 存在 | js-yaml 解析成功；job 列表含 `backend-api-contract-test` 与新增 `openapi-lint` | ✅ |
| 附 | `node scripts/openapi-lint.mjs --strict`（真实 yaml） | exit 0 | 六条规则全 ✅，`结论：error 0 / warning 0`，exit 0 | ✅ |
| 附 | `node --check scripts/openapi-lint.mjs` / `openapi-lint.test.mjs` | 语法合法 | 均 exit 0 | ✅ |

### 7.1 关键输出原文

```
$ node --test scripts/openapi-lint.test.mjs
1..23
# tests 23
# suites 0
# pass 23
# fail 0
# cancelled 0
# skipped 0
# todo 0

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
（exit 0）

$ node scripts/openapi-sync.mjs --strict
实际 route 文件数 : 138
实际端点路径数   : 138   (方法总数 243)
OpenAPI 路径数   : 138
路径覆盖率       : 138/138 = 100%
方法覆盖率       : 243/243 = 100%
✅ 无缺失路径：所有实际路由均已在 OpenAPI 中声明
✅ 无虚构路径：OpenAPI 中所有路径均有对应 route 文件
✅ 方法级完全一致
（exit 0）

$ node scripts/ci/gate-registry-check.cjs
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0
✅ All continue-on-error occurrences are properly registered.
（exit 0）

$ node -e "js-yaml 解析 .github/workflows/backend-ci.yml"
jobs: setup-7zi-backend, setup-workflow-engine, security-audit, test-7zi-backend,
      test-workflow-engine, test-workflow-service, test-websocket-service,
      backend-api-contract-test, openapi-lint
R331 job present: true
openapi-lint steps: actions/checkout@v4 | 设置 pnpm | 设置 Node.js | 安装依赖 |
                     OpenAPI 语义 lint（R1–R6） | OpenAPI 契约同步校验（strict） | 文档索引自动区块校验
```

---

## 8. 剩余风险

1. **R5 曾在采样初出现 1 处 error**（`OPTIONS /admin/rate-limit/rules/{id}` 缺 `parameters[in=path]`）。
   R332-A 落盘后复测归零，但**若合并顺序导致生成器修复被回退**，`openapi-lint --strict` 会让 CI 变红。
   → 处置：归属 R332-A 在生成器侧补齐该路径的参数声明；本轮**只记录不修**。
2. **CI 路径触发器扩展**：本轮为 `push` / `pull_request` 的 `paths` 追加了契约链路径。
   这是 R332-C 交付范围内的必要补强（否则契约变更不触发门禁），但**改变了 workflow 触发面**，
   复核时请确认与主管预期一致。
3. **R3 缺失 / R4 不存在为 warning 级**：非 `--strict` 模式不阻断（便于本地排查），CI 用 `--strict` 等价硬门禁。
   若未来希望本地默认也严格，需显式加 `--strict`。
4. **lint 工具的白名单空间**：R4 只校验 `x-source` 存在性，不校验该文件是否真的实现了对应方法；
   R6 只校验 `tags` 非 `Misc`，不校验业务语义正确性 —— 这两类属于**人工评审**范畴，工具不越界。
5. **并发工作树风险**：本轮采样期间 R332-A / R332-B 正在并行修改 `docs/api/openapi.yaml` 与
   `scripts/generate-openapi-paths.mjs`；本轮所有 yaml 相关结论均为**采样时刻**口径，
   复核时请以最终合并后的工作树重跑 `node scripts/openapi-lint.mjs --strict` 为准。
6. **版本号未 bump**（仍为 1.14.4），符合任务书要求。
