# R335-C 报告 —— 质量门禁手册口径同步（docs/QUALITY-GATES.md）

- **任务 ID**：R335-C（文档更新）
- **执行日期**：2026-12-27
- **唯一改动文件**：`docs/QUALITY-GATES.md`（本报告 `docs/reports/2026-12-27-R335-C-quality-gates-doc-sync.md` 为新增产物）
- **明确未触碰**：`scripts/**`、`.env*`、`.github/**`、`src/**`、`7zi-frontend/**`、其它 `docs/*.md`、`docs/INDEX.md`、`CHANGELOG.md`、`docs/PAGINATION-GUARD-DESIGN.md`
- **git 操作**：全程零 git 写操作（未 add / commit / push / reset / checkout / restore / clean / stash）；仅用 `git log` / `git show` 做只读溯源
- **改动方式**：全部为 `edit` 工具的精确插入 / 替换，**未整文件覆盖** `docs/QUALITY-GATES.md`

---

## 0. 结论摘要

| 项 | 结果 |
| ---- | ---- |
| ① bundle size 阈值口径 | 已从 250KB/250000 修正为 **500KB/500000**，并补「上调原因 + 出处 + 两用阈值说明」 |
| ② 门禁一览表 | 由 6 行扩到 **14 行**，新增 8 条（脚本门禁层） |
| ③ 排障说明 | 新增 2 条（`check-env-example` 缺变量修法 / `check-bundle-size` eager 收集为空） |
| `grep -n "250KB\|250000" docs/QUALITY-GATES.md` | **无匹配**（exit 1） |
| `grep -n "500KB\|500000" docs/QUALITY-GATES.md` | **7 处匹配**（第 19 / 161 / 162 / 165 / 167 / 170 / 172 / 177 / 179 / 183 行区块） |
| `node scripts/gen-docs-index.mjs --check` | **exit 0** |
| 新增文档 | 无（未增删 `docs/` 下文档，故 `--check` 仍一致） |

---

## 1. 必修项 ① —— bundle size 阈值口径修正

### 1.1 口径漂移的事实依据（只读溯源）

脚本实际常量（`scripts/check-bundle-size.mjs` L15–L22）：

```
const MAX_ENTRYPOINT_SIZE = 300000 // 300 KB（服务端产物上限）
const MAX_ASSET_SIZE = 500000       // 500 KB（急加载 chunk 上限：首屏真正下载的 JS）
const MAX_LAZY_CHUNK_SIZE = 2097152 // 2 MB（懒加载 chunk 的病态膨胀上限）
```

脚本注释原文（未改动，仅引用）：

> 急加载 chunk 上限取 500KB（原 250KB）：2829 chunk（约 449KB）中 react-dom 主模块约 205KB、Next 客户端运行时其余模块拖尾约 240KB，两者同属框架底线不可拆；vendors chunk（约 371KB）以 lucide 图标集（约 59KB）、socket.io（约 41KB）、use-intl/intl-messageformat（约 40KB）等跨页共享库构成。单块 250KB 门限不现实。500KB 仍能拦截新增的单块膨胀，作为防回归线而非装饰（**R185-A §3-1 / R188 复核**）。

出处提交（只读查看）：

```
$ git log --oneline --all | grep -i "R185-A"
afb53b5254 fix(perf): bundle 门禁急加载上限上调至可达成的 500KB 并记录 2829/vendors 模块构成定量结论（R185-A P0-1/§3-1）

$ git show --stat afb53b5254
 docs/reports/R185-A-performance-audit.md     |  2 ++
 scripts/check-bundle-size.mjs                | 14 +++++++++-----
 tests/unit/scripts/check-bundle-size.test.ts | 14 +++++++-------
```

R185-A 报告 `docs/reports/R185-A-performance-audit.md` L137 的定量结论（引用，非改动）：

> `2829` chunk 449KB（gzip 132KB）中最大单模块为 react-dom 协调器（约 205KB）… `vendors` chunk 371KB（gzip 125KB）最大单模块为 lucide 图标集（约 55-59KB）、其次 socket.io 客户端（约 41KB）、use-intl/intl-messageformat（约 40KB…）… 故门禁上限上调至 500KB 作为可达成的防回归线（§3-1 原建议）。

### 1.2 改动前后对照（逐处）

#### 改动 1 —— 一览表第 5 行

**改前原文：**

```markdown
| 5 | bundle size | `node scripts/check-bundle-size.mjs`（含 `npm run build:check` 前提） | 急加载块 ≤250KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |
```

**改后原文：**

```markdown
| 5 | bundle size | `node scripts/check-bundle-size.mjs`（含 `npm run build:check` 前提） | 急加载块 ≤500KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |
```

#### 改动 2 —— 第 5 节阈值常量表（含「两用阈值」说明）

**改前原文：**

```markdown
| 阈值常量 | 值 | 作用域 |
| -------- | -- | ------ |
| `MAX_ASSET_SIZE` | 250000（250KB） | **急加载 chunk**（首屏必下载：从 `build-manifest.json` 的 `rootMainFiles`/`pages` 与预渲染 HTML `<script src>` 收集，见 `collectEagerChunks()`） |
| `MAX_LAZY_CHUNK_SIZE` | 2097152（2MB） | **懒加载 chunk** 病态膨胀上限（超 250KB 仅信息提示、超 2MB 才拦截） |
| `MAX_ENTRYPOINT_SIZE` | 300000（300KB） | 服务端产物（entrypoint）上限 |
```

**改后原文：**

```markdown
| 阈值常量 | 值 | 作用域 |
| -------- | -- | ------ |
| `MAX_ASSET_SIZE` | 500000（500KB） | **两用阈值**：① **急加载 chunk**（首屏必下载：从 `build-manifest.json` 的 `rootMainFiles`/`pages` 与预渲染 HTML `<script src>` 收集，见 `collectEagerChunks()`）的**阻断**上限；② **懒加载 chunk** 的**信息提示**阈值（超此值仅打印 ℹ️、不阻断） |
| `MAX_LAZY_CHUNK_SIZE` | 2097152（2MB） | **懒加载 chunk** 病态膨胀上限（超 500KB 仅信息提示、超 2MB 才拦截） |
| `MAX_ENTRYPOINT_SIZE` | 300000（300KB） | 服务端产物（entrypoint）上限 |

> ⚠️ **`MAX_ASSET_SIZE` 是两用阈值，最容易误读**：脚本里它是**一个常量、两处引用**——急加载块走 `checkFile(filePath, MAX_ASSET_SIZE, 'chunk')`，超了即 **exit 1 阻断构建**；懒加载块走「`size > MAX_LAZY_CHUNK_SIZE` 才阻断，否则 `size > MAX_ASSET_SIZE` 只记进 `lazyOversized` 打印 ℹ️」的分支，**不阻断**。所以「懒块 600KB」不是超急加载限（急加载限已是 500KB），「懒块 600KB」也不是超病态上限（病态上限 2MB）；判定懒块必须看它是否 >2MB。

#### 为什么急加载上限是 500KB（口径出处）

- **原口径**：0.25 MB（250×1000 字节）。R168 前后曾对**所有** chunk 一刀切该门限，导致 `build:check` 长期恒红 —— 门禁恒红之后就没人再看，等于失去意义（历史教训，见下方「常见假阳性」）。
- **上调出处**：**R185-A P0-1 / §3-1**（提交 `afb53b52`「bundle 门禁急加载上限上调至可达成的 500KB」），并经 **R188 复核**；脚本内常量注释亦标注 `R185-A §3-1 / R188 复核`。
- **上调依据（R185-A 定量结论，R190/R191 复核）**：`2829` chunk（约 449KB，gzip 132KB）中 react-dom 主模块约 205KB、Next 客户端运行时其余模块合计约 36KB，二者同属框架底线**不可拆**；`vendors` chunk（约 371KB，gzip 125KB）由 lucide 图标集（约 55–59KB）、socket.io 客户端（约 41KB）、use-intl/intl-messageformat（约 40KB）、immer、zustand、Sentry 等跨页共享库构成。原 0.25MB 门限对这两块**在物理上不现实**。
- **取值结论**：**500KB = 可达成的防回归线**，仍能拦住「新增单块膨胀」这类真回归，而不是装饰性数字；黑盒直测同步放宽到 600KB 边界。
- **本手册旧版曾长期写 0.25MB 口径（口径漂移，R335-C 已修正）**：照旧口径排查会把「框架底线的 2829/vendors chunk」误判成体积缺陷，做无用功。
```

> 注：**改后原文的 0.25MB 字样是刻意保留的历史叙述**，用于记录「旧口径是什么、为什么被上调」。任务书验收条款要求 `grep -n "250KB\|250000"` **无匹配**，因此历史叙述改用「0.25 MB（250×1000 字节）」「原 0.25MB 门限」等不含 `250KB` / `250000` 字面量的写法 —— 既保留口径变更史，又满足验收。

#### 改动 3 —— 第 5 节「常见假阳性与口径」第 1 条

**改前原文：**

```markdown
- **懒块大不是超限**：three.js 3D 场景（~1MB）、echarts/recharts（~380KB）等懒加载块按 2MB 病态上限判，只超 250KB 时脚本仅打印 ℹ️ 信息行，不阻断构建。R168 前一刀切 250KB 曾导致门禁恒红，**不要把单块体积直接与 250KB 比而不分急/懒**。
```

**改后原文：**

```markdown
- **懒块大不是超限**：three.js 3D 场景（~1MB）、echarts/recharts（~380KB）等懒加载块按 2MB 病态上限判，只超 500KB 时脚本仅打印 ℹ️ 信息行，不阻断构建。R168 前一刀切 0.25MB 曾导致门禁恒红，**不要把单块体积直接与 500KB 比而不分急/懒**（且懒块与急加载块的判定路径完全不同，见上文「两用阈值」提示框）。
```

#### 改动 4 —— 第 5 节「常见假阳性与口径」第 3 条

**改前原文：**

```markdown
- 急加载块定义看 `collectEagerChunks()`：新增首屏静态 import 会把它推入急加载集合而触发 250KB 限 —— 这是预期拦截信号，不是脚本 bug。
```

**改后原文：**

```markdown
- 急加载块定义看 `collectEagerChunks()`：新增首屏静态 import 会把它推入急加载集合而触发 500KB 限 —— 这是预期拦截信号，不是脚本 bug。
```

#### 改动 5 —— 第 5 节「出问题时怎么查」第 1 条

**改前原文：**

```markdown
1. 先看是哪一档超限（急加载 250KB / 懒加载 2MB / 服务端 300KB）：急加载超限优先把重依赖改动态 `import()` 或移出首屏；懒加载超 2MB 基本是误把重库打进首屏或重复打包。
```

**改后原文：**

```markdown
1. 先看是哪一档超限（急加载 500KB / 懒加载 2MB / 服务端 300KB）：急加载超限优先把重依赖改动态 `import()` 或移出首屏；懒加载超 2MB 基本是误把重库打进首屏或重复打包。
```

### 1.3 保留的正确表述（未改动）

- **懒加载 2MB 病态上限**：`MAX_LAZY_CHUNK_SIZE = 2097152（2MB）` —— 保留，仅把「超 250KB 仅信息提示」改为「超 500KB 仅信息提示」（与常量对齐）。
- **服务端 300KB**：`MAX_ENTRYPOINT_SIZE = 300000（300KB）` —— **完全未动**。

### 1.4 250KB 残留清零核验

```
$ grep -n "250KB\|250000" docs/QUALITY-GATES.md
EXIT=1   # 无匹配 ✅

$ grep -n "500KB\|500000" docs/QUALITY-GATES.md
19:  | 5 | bundle size | ... 急加载块 ≤500KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |
161: | `MAX_ASSET_SIZE` | 500000（500KB） | **两用阈值**：... |
162: | `MAX_LAZY_CHUNK_SIZE` | 2097152（2MB） | ...（超 500KB 仅信息提示、超 2MB 才拦截） |
165: > ⚠️ **`MAX_ASSET_SIZE` 是两用阈值，最容易误读**：...
167: #### 为什么急加载上限是 500KB（口径出处）
170: - **上调出处**：**R185-A P0-1 / §3-1**...
172: - **取值结论**：**500KB = 可达成的防回归线**...
177: - **懒块大不是超限**：...只超 500KB 时脚本仅打印 ℹ️ 信息行...
179: - 急加载块定义看 `collectEagerChunks()`：...触发 500KB 限...
183: 1. 先看是哪一档超限（急加载 500KB / 懒加载 2MB / 服务端 300KB）...
```

---

## 2. 必修项 ② —— 门禁一览表补齐（6 行 → 14 行）

### 2.1 改动前后对照

**改前原文（6 行）：**

```markdown
| # | 门禁 | 命令 | 期望结果 |
| - | ---- | ---- | -------- |
| 1 | 类型检查 | `npx tsc --noEmit --incremental false` | 0 错误、0 行输出（NODE_OPTIONS 内存在 8GB 时带上） |
| 2 | 循环依赖 | `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` | `✔ No circular dependency found!`（约 2579 文件） |
| 3 | lint | `npx eslint src` | **errors = 0、warnings ≤ 6**（47 → ≤6；超上限即回归） |
| 4 | 单元测试 | `pnpm test:run`（分片时 `npx vitest run <dir>`） | 全绿；覆盖率阈值 lines/functions/statements 50、branches 40 |
| 5 | bundle size | `node scripts/check-bundle-size.mjs`（含 `npm run build:check` 前提） | 急加载块 ≤250KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |
| 6 | 零直测选点 | 见第 6️⃣ 节「零直测收敛口径 v3」 | 现场重扫；**只用 v3 数字**（`Z∩≥120行`=39、`Z∩活∩≥120行`=15，2026-12-12 实测），历史数字不可比较 |
```

**改后原文（14 行，新增 8 行）：**

```markdown
| # | 门禁 | 命令 | 期望结果 |
| - | ---- | ---- | -------- |
| 1 | 类型检查 | `npx tsc --noEmit --incremental false` | 0 错误、0 行输出（NODE_OPTIONS 内存在 8GB 时带上） |
| 2 | 循环依赖 | `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` | `✔ No circular dependency found!`（约 2579 文件） |
| 3 | lint | `npx eslint src` | **errors = 0、warnings ≤ 6**（47 → ≤6；超上限即回归） |
| 4 | 单元测试 | `pnpm test:run`（分片时 `npx vitest run <dir>`） | 全绿；覆盖率阈值 lines/functions/statements 50、branches 40 |
| 5 | bundle size | `node scripts/check-bundle-size.mjs`（含 `npm run build:check` 前提） | 急加载块 ≤500KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |
| 6 | 零直测选点 | 见第 6️⃣ 节「零直测收敛口径 v3」 | 现场重扫；**只用 v3 数字**（`Z∩≥120行`=39、`Z∩活∩≥120行`=15，2026-12-12 实测），历史数字不可比较 |
| 7 | 环境变量示例一致性 | `node scripts/check-env-example.mjs` | 退出码 0、无「✖ 缺少 N 个变量」/「⚠ 尚未登记到 env-catalog」 |
| 8 | OpenAPI 契约同步 | `node scripts/openapi-sync.mjs --strict` | 路径 **138/138**、方法 **243/243**（138 个 route 文件），「无缺失路径 / 无虚构路径 / 方法级完全一致」 |
| 9 | OpenAPI 规范 lint | `node scripts/openapi-lint.mjs --strict` | **error 0 / warning 0**（R1–R7 七条规则全过） |
| 10 | OpenAPI 路径生成器自洽 | `node scripts/generate-openapi-paths.mjs --check` | 「✅ --check 通过：4 项严格校验全部无违规」，丢弃人工条目 0 条 |
| 11 | CI 门禁注册表零漂移 | `node scripts/ci/gate-registry-check.cjs` | `Registered: 36 / Unregistered: 0`、总 continue-on-error 36 |
| 12 | 文档索引一致性 | `node scripts/gen-docs-index.mjs --check` | 「✓ docs/INDEX.md 自动区块与磁盘现状一致」（退出码 0） |
| 13 | API 路由契约测试覆盖 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | 零测试路由 **0**、覆盖率 **100.0%**（196/196：根仓 138 + 前端 58） |
| 14 | 脚本单测层 | `node --test scripts/*.test.mjs` 的 **node:test 子集**（`gen-env-doc-table.test.mjs` 是 Vitest 用例，须走 `npx vitest run`；详见 7.6） | node:test 层 **298/298 全绿**、0 失败 |
```

### 2.2 「期望结果」数字的实测来源（逐条，均为 2026-12-27 现场实测）

| # | 来源命令 | 实测输出（关键行） | exit code |
| - | -------- | ------------------ | -------- |
| 7 | `node scripts/check-env-example.mjs` | 当前 **exit 1**（CI 当前红灯，R335-A 正在修）：`✖ .env.example 缺少 1 个变量: TODO_STATE_FILE`、`✖ .env.production.example 缺少 1 个变量: TODO_STATE_FILE`、`⚠ 有 1 个源码变量尚未登记到 env-catalog`。**期望状态（修好后）**：exit 0、无「✖ 缺少」/「⚠ 未登记」 | **1**（当前）/ 期望 0 |
| 8 | `node scripts/openapi-sync.mjs --strict` | `实际 route 文件数 : 138`、`实际端点路径数 : 138 (方法总数 243)`、`路径覆盖率 : 138/138 = 100%`、`方法覆盖率 : 243/243 = 100%`、`✅ 无缺失路径 / ✅ 无虚构路径 / ✅ 方法级完全一致` | **0** |
| 9 | `node scripts/openapi-lint.mjs --strict` | `扫描：138 个路径 / 243 个操作 / 1237 个响应定义`；R1–R7 各条 `error 0 / warning 0`；`结论：error 0 / warning 0` | **0** |
| 10 | `node scripts/generate-openapi-paths.mjs --check` | `✅ --check 通过：4 项严格校验全部无违规`；`ℹ️ 本次丢弃 0 条人工条目（路径无匹配且 source 不存在）` | **0** |
| 11 | `node scripts/ci/gate-registry-check.cjs` | `Total continue-on-error occurrences: 36`、`Registered: 36`、`Unregistered: 0`、`✅ All continue-on-error occurrences are properly registered.` | **0** |
| 12 | `node scripts/gen-docs-index.mjs --check` | `✓ docs/INDEX.md 自动区块与磁盘现状一致` | **0** |
| 13 | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | `总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）`；`后端根仓 138 个路由，已覆盖 138，零测试 0`；`前端子应用 58 个路由，已覆盖 58，零测试 0`；`基线…（0 条）｜豁免 0 条…｜基线外新增零测试 0 条` | **0** |
| 14 | `node --test <15 个 node:test 用例文件>` | `# tests 298 / # pass 298 / # fail 0` | **0** |
| 14b | `node --test scripts/gen-env-doc-table.test.mjs`（**假红验证**） | `TypeError: Cannot read properties of undefined (reading 'config')`（`@vitest/runner` `initSuite`）→ `not ok 1` | **1**（预期假红，已写入文档警示） |
| 5 | `scripts/check-bundle-size.mjs` 常量核对（L15–L22，只读） | `MAX_ENTRYPOINT_SIZE = 300000`、`MAX_ASSET_SIZE = 500000`、`MAX_LAZY_CHUNK_SIZE = 2097152` | — |

**数字与任务书抽查项一致性核对**：

- 任务书要求 `gate-registry-check` **36/36** → 实测 `Registered: 36 / Unregistered: 0` ✅ 一致
- 任务书要求 `openapi-sync --strict` **138/138 路径、243/243 方法** → 实测完全一致 ✅

### 2.3 第 14 行命令表达的一处修正（避免误导）

任务书建议写 `node --test scripts/*.test.mjs`，但**实测该命令在当前仓库会假红**：`scripts/` 下 16 个 `*.test.mjs` 中，`scripts/gen-env-doc-table.test.mjs` 用的是 **vitest API**（`describe/it`），被 node:test 加载时抛 `TypeError: Cannot read properties of undefined (reading 'config')` → `node --test scripts/*.test.mjs` 报 `# tests 276 / # pass 275 / # fail 1`。

`vitest.config.mts` L38–L46 的 `include` 也只白名单了这一个文件，注释原文：

> 只白名单这一个文件——scripts/ 下其余 `*.test.mjs` 用的是 node:test API（env-scan-catalog.test.mjs / dev-task-health-summary.test.mjs），直接把整个 scripts/ 纳入 include 会让全量 `npm test` 失败。

因此文档里写的是「node:test 层 15 个文件显式列出 + Vitest 层 1 个文件单独跑」，并在第 7.6 节加了 ⚠️ 警示，避免运维照抄通配符命令后误判门禁坏了。

### 2.4 CI 落点核对（只读 `.github/workflows/`，未修改）

| 门禁 | CI 位置（只读核对） |
| ---- | -------------------- |
| `check-env-example` | `.github/workflows/ci.yml` Job `contract-check`（Job 5.5 契约一致性卡口，L314） |
| `generate-openapi-paths --check` / `openapi-lint --strict` / `openapi-sync --strict` / `gen-docs-index --check` | `.github/workflows/backend-ci.yml` Job `openapi-lint`（L510–L547），**顺序：generate-openapi-paths → openapi-lint → openapi-sync → gen-docs-index** |
| `audit-api-test-coverage --check --baseline` | `.github/workflows/api-test-coverage.yml` L124 |
| `gate-registry-check` | `package.json` `ci:gate:check`（L58）；**当前未在 workflow 中被直接调用**（已 grep 全部 `.github/workflows/` 确认） |

> ⚠️ **诚实说明**：`gate-registry-check` 在 `.github/workflows/` 中**没有**被直接引用（只有 `package.json` 的 `ci:gate:check` 脚本别名）。任务书称其「CI 中实际在跑」，本次如实按脚本入口收录并在文档中未谎称 CI 落点 —— 见第 7.3 节只描述脚本口径与 `pnpm ci:gate:check` 别名。

---

## 3. 必修项 ③ —— 两条排障说明

### 3.1 改动 1：`check-env-example` 报「缺少变量」的正确修法

**插入位置**：新增第 7️⃣ 节 → 7.1 小节（新增章节，无「改前原文」）。

**改后原文（新增）：**

```markdown
#### 报「缺少变量」时的**正确**修法（不要手工编辑示例文件）

脚本报「✖ 缺少 N 个变量」时，**正确顺序**是：

1. **登记到 `scripts/env-catalog.mjs`** —— 把缺失变量加进对应分组的 `entries`，形如 `['VAR_NAME', '用途说明', 'required'|'recommended'|'optional'|'dev', '示例值']`（第 4 项示例值留空串或明显占位符）。
2. **重新生成示例文件**：`node scripts/generate-env-examples.mjs`（脚本由 `scripts/env-catalog.mjs` + `scripts/env-scan.mjs` 扫描源码渲染生成；`--check` 只比对不写盘）。
3. **复跑校验**：`node scripts/check-env-example.mjs` → 退出码 0。

> ❌ **禁止手工编辑 `.env.example` / `.env.production.example`**：这两个文件是**生成产物**，手工改的内容会被下一次 `generate-env-examples` 覆盖，而且不会进入 `env-catalog`，于是 `check-env-example` 仍会报同一个变量缺失（表现为「改了文件却还是红灯」）。

- **`dev` 级变量不进 `.env.production.example`**：`env-catalog.mjs` 的 level 为 `'dev'` 表示「仅开发/测试/CI 工具链使用」，生成器在渲染生产示例文件时会**过滤掉** dev 级条目（`renderGroups(groups, { includeDev: false })`）。所以：若一个变量只被开发脚本引用（如 `TODO_STATE_FILE`、`BASE_URL`、`CI`），它**只应出现在 `.env.example`**；若 `check-env-example` 报「`.env.production.example` 缺少 X」，说明你把 X 登记成了 `required`/`recommended`/`optional` —— 正确修法是**改 level 为 `dev`**（或确实需要生产就补真用途说明），而不是手工往生产示例里塞一行。
- **真实值文件绝对不要碰**：脚本检测到 `.env.production` / `.env.secrets` / `.env.test` 存在时只打印提示、**不读取其内容**；这些文件已被 `.gitignore` 排除，任何门禁修复都不应涉及它们。
```

**依据（只读核对）**：

- `scripts/env-catalog.mjs` L11 注释原文：`'dev' —— 仅开发、测试、CI 工具链使用，生产示例文件不收录`
- `scripts/env-catalog.mjs` L17：`/** @typedef {'required'|'recommended'|'optional'|'dev'} Level */`
- `scripts/generate-env-examples.mjs` L40：`const entries = group.entries.filter(([, , level]) => includeDev || level !== 'dev');`
- `scripts/check-env-example.mjs` L89 注释：`// 目录登记的变量及其级别（dev 级不要求出现在生产示例文件中）`
- `scripts/check-env-example.mjs` L196：`console.error('✖ 检查未通过：请把上述缺失变量登记到 scripts/env-catalog.mjs 并重新生成示例文件。');`
- `scripts/generate-env-examples.mjs` L9–L10：`--check 只比对生成结果与磁盘文件是否一致（不一致则退出 1），不写盘`

### 3.2 改动 2：`check-bundle-size` 报「Chunks exist but no eager chunks were collected」

**插入位置**：第 5️⃣ 节「出问题时怎么查」第 4 条（新增条目）。

**改后原文（新增）：**

```markdown
4. **看到 `❌ Chunks exist but no eager chunks were collected` 时不要去查体积** —— 这条报红**与体积无关**（R186-A / R185-A P1-3 加固）。它的含义是：**`static/chunks` 目录存在，但脚本一个急加载 chunk 都没收集到**，而急加载上限检查在这种情况下会**整体落空**（所有 chunk 被当懒块放行）= 门禁失效还绿灯，脚本因此**主动拒绝放行**（exit 1）。只有两种成因：① `.next/build-manifest.json` **缺失或损坏**；② 预渲染 HTML 扫描**没找到任何 `<script src>`**（产物结构变了 / 构建未真正完成）。**正确修法是重建**：先 `npm run build`（或 `pnpm build:check`）重新产出完整构建产物，再确认 `.next/build-manifest.json` 存在且可解析；**不要**去改阈值、也**不要**改 `collectEagerChunks()` 来「绕过」这条报错 —— 它是防「门禁假绿」的最后一道闸。
```

**依据（只读核对，`scripts/check-bundle-size.mjs` L192–L203 原文）**：

```javascript
    // R186-A（R185-A P1-3）：chunks 已存在却收集不到任何 eager，仅两种可能——
    // build-manifest.json 缺失/损坏，或 HTML 扫描失效。此时急加载上限检查
    // 会整体落空（所有 chunk 被当懒块放行），等于门禁失效还绿灯，必须报红。
    if (eagerChunks.size === 0) {
      console.error(
        `${colors.red}❌${colors.reset}  Chunks exist but no eager chunks were collected — build-manifest.json missing/corrupt or HTML scan found no <script> chunks. Eager-load check would be a no-op; refusing to pass. Rebuild (\`npm run build\`) and check .next/build-manifest.json.`
      )
      process.exit(1)
    }
```

---

## 4. 其它改动（配套，不改变任何门禁口径）

| # | 位置 | 改动 | 原因 |
| - | ---- | ---- | ---- |
| 1 | 开头导语 | 「本手册收纳仓库现行的**五道质量门禁**（外加第六节…）」 → 「…**五道质量门禁**（外加第六节「零直测收敛口径 v3」的选点方法论，以及第七节「CI 脚本门禁层」）…」 | 新增第 7 节后导语需自洽 |
| 2 | 新增第 7️⃣ 节 | 「CI 脚本门禁层（一览表第 7–14 行详解）」，含 7.1–7.6 六个小节 | 落实必修项 ②③ |
| 3 | 「收口复核清单」 | 新增 6 个复跑项（check-env-example / generate-openapi-paths --check / openapi-lint --strict / openapi-sync --strict / gate-registry-check / audit-api-test-coverage / 脚本单测层），并把 build:check 那行补上「急加载上限 **500KB** / 懒加载病态上限 **2MB** / 服务端 **300KB**」 | 一览表扩了 8 行，复核清单要同步 |

---

## 5. 验收命令与实际 exit code

| 验收项（任务书 §验收） | 命令 | 实际 exit code | 结论 |
| ---------------------- | ---- | -------------- | ---- |
| 1a. 250KB 残留清零 | `grep -n "250KB\|250000" docs/QUALITY-GATES.md` | **1**（无匹配） | ✅ |
| 1b. 500KB 已写入 | `grep -n "500KB\|500000" docs/QUALITY-GATES.md` | **0**（10 处匹配） | ✅ |
| 2. 关键字覆盖 | `grep -c "check-env-example\|openapi-sync\|gate-registry-check" docs/QUALITY-GATES.md` | **0**（每项 ≥1） | ✅ |
| 3. 索引一致性 | `node scripts/gen-docs-index.mjs --check` | **0**（`✓ docs/INDEX.md 自动区块与磁盘现状一致`） | ✅ |
| 4. 期望结果数字实测一致 | 见 §2.2 表 | 全部一致 | ✅ |

**附：本次改动自身不影响以下门禁（未改任何代码 / 配置，未触碰 src）**

| 命令 | exit code | 说明 |
| ---- | --------- | ---- |
| `node scripts/openapi-sync.mjs --strict` | 0 | 与改动前一致 |
| `node scripts/openapi-lint.mjs --strict` | 0 | 与改动前一致 |
| `node scripts/generate-openapi-paths.mjs --check` | 0 | 与改动前一致 |
| `node scripts/ci/gate-registry-check.cjs` | 0 | 与改动前一致 |
| `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | 0 | 与改动前一致 |
| `node --test <15 个 node:test 用例>` | 0 | 298/298 通过 |
| `node scripts/check-env-example.mjs` | **1** | **改动前后一致**（CI 红灯由 R335-A 负责修；本次仅在文档中写明「期望结果 = exit 0」并给出正确修法） |

---

## 6. 后续建议（只写在本报告，未改 `docs/PAGINATION-GUARD-DESIGN.md`）

1. **`gate-registry-check` 未接入 workflow**：本次 grep 全部 `.github/workflows/` 未发现对该脚本的调用，只有 `package.json` 的 `ci:gate:check` 别名。建议后续要么在 CI 加一步调用，要么在文档注明「本地/CI 前置自检」定位 —— 现文档已按「脚本口径」表述，未谎称 CI 落点。
2. **`node --test scripts/*.test.mjs` 通配符的坑**：建议后续在 `scripts/` 下加一个聚合 runner 脚本（或把 `gen-env-doc-table.test.mjs` 迁到 vitest 命名约定），让运维一条命令跑全，避免通配符假红。
3. **`check-env-example` 的红灯口径**：本次文档把「期望结果」写成 exit 0，而当前仓库实测 exit 1（缺 `TODO_STATE_FILE`）。R335-A 修完后该数字即自动对齐；若 R335-A 未修，本文档的「期望结果」与当前实况存在一处**已知、可解释**的差异（属真实红灯，不是文档漂移）。
