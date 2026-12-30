# 🚦 质量门禁运行手册（Quality Gates）

> 适用范围：根级 `src/`（Next.js 15 + React 19 + TypeScript，`packageManager` 已钉死 `pnpm@10.32.1`）。
> 版本口径：以根 `package.json` 的 `version`（当前 **1.14.4**）为唯一事实源，本手册不记录版本号、不 bump 版本。
> 同步修订：README「🛡️ R160–R168 质量收口摘要」+「R169 补充」小节+「🛡️ R170–R171 质量收口摘要」章节；CHANGELOG `[未发布] / 2026-12-11` 与 `[未发布] / 2026-12-12` 两段段落；`T895_报告.md`（lint/去重）、`T896_报告.md`（直测）、`T905_报告.md`（R171 文档路/零直测 v3 口径）。
> **R349-B 修订（2026-12-29）**：§7.4 补「文档索引一致性已接入主 CI 硬门」（`ci.yml` 新增 `docs-index` job）；
> §7.9 新增「**腐化豁免 (stale) 口径**」小节（`--check-stale` 三种口径对照 + 腐化清单历史 + CI 接线说明）；
> 一览表第 18 行补「18·附」附属子口径行（**不计入 21 道门禁计数**）；收口复核清单补 stale 一项。
> **R349-C 清理完成后的复测（2026-12-29）**：`AUTO_EXEMPT_FILES` 已 **0 条**，`--check-stale` → **exit 0**、
> `staleExemptionCount: 0` / `staleAnchorCount: 0`；本文相关数字已按复测结果回填。
> 完整报告：`docs/reports/2026-12-29-R349-B-docs-and-ci-hard-gates.md`。
> **R350-B 修订（2026-12-29）**：§7.9 新增「**锚点腐化口径**」小节
> （一句话口径「锚点失配 = 豁免失效 = 判腐化；默认仅报告不删」+ 两个方向四种腐化原因
> `file-missing` / `not-scanned` / `anchor-missing` / `anchor-unused` + 「默认仅报告不删」的逐场景承诺表
> + `anchorHits` 与 `isAllowed()` 口径一致性 + **R349 → R350 门禁状态实测对照表**）；
> 一览表第 18 行「18·附」补 R350 锚点硬门独立成 job 的标注；
> 收口复核清单补 R350 锚点硬门一项。
> **R350-B CI 增量**：`.github/workflows/ci.yml` 新增**独立硬门 job** `numeric-parse-anchor-stale`
> （跑 `node scripts/check-numeric-parse.mjs --check-anchor-stale`，**无 `continue-on-error` / 无 `|| true`**），
> 并接入 `summary` job 的 `needs`、状态表格与硬门判定条件；**零新增 `continue-on-error`**
> → `CI-GATE-REGISTRY.json` 无需改动（实测仍 `Registered: 36 / Unregistered: 0`）。
> 完整报告：`docs/reports/2026-12-29-R350-B-docs-and-anchor-stale-ci-gate.md`。

本手册收纳仓库现行的 **21 道质量门禁**（见下方「一览表」第 1–21 行；默认安全子集 **17 道**，另 4 道需 `--all`）。每道给出「命令 + 期望结果 + 常见假阳性与口径 + 出问题时怎么查」。**任何一路子代理收口前、发版/合并前都应逐项复跑**，并把结果贴进报告（见文末「收口复核清单」）。

> ℹ️ **计数口径（R342-C 对齐，2026-12-28）**：本手册「一览表」的 **21 行 ↔ 统一执行器 `scripts/run-quality-gates.mjs` 的 `GATES` 清单 21 项，一一对应**（行号即门禁 id 的索引，映射见 §8「一览表 ↔ 执行器门禁 id 对照」）。
> 其中 **17 道**属于**默认安全子集**（不依赖构建产物、不吃大内存），另 **4 道**需 `--all`（`type-check` / `unit-tests` / `bundle-size` / `zero-direct-test`）。
> 历史版本本手册写的是「十五道」，与执行器的 21 项已产生**静默漂移**，R342-C 起以本文为准。

> 章节结构说明：**第六节「零直测收敛口径 v3」是选点方法论、第七节「CI 脚本门禁层」是门禁条目的详解**，二者都是**附加章节**，不属于「门禁计数」的一部分 —— 第十五道门禁（§7.6 脚本单测层 · node:test 子集）虽在第七节展开，但它本身是独立门禁，已计入 21 道之内。
>
> **推荐入口**：本手册所有门禁已收敛到统一执行器 `scripts/run-quality-gates.mjs`（详见第 8 节），收口时优先用 `node scripts/run-quality-gates.mjs` 跑默认安全子集，再用 `--all` 补跑需要构建 / 大内存的门禁。
>
> ✅ **第 14 道门禁（脚本单测层）已在 CI 中真正执行（R338 起）**：node:test 层由 `.github/workflows/ci.yml` 的 `script-tests` job 执行，Vitest 层由 `.github/workflows/script-tests.yml` 的 `script-tests-vitest` job 执行 —— 详见 §7.6。

---

## 一览表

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
| 13 | API 路由**契约**测试覆盖（**只管路由级，不含函数级分支覆盖**，详见 7.5） | `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` | 零测试路由 **0**、覆盖率 **100.0%**（196/196：根仓 138 + 前端 58） |
| 14 | 脚本单测层 | **两套执行器**：node:test 层 `node scripts/ci/run-script-tests.cjs`（或 `node --test <显式清单>`）；Vitest 层 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`（**详见 7.6**） | node:test 层**全绿、0 失败** + Vitest 层全绿（用例总数随用例增删漂移，**以当次实测为准**；详见 7.6） |
| 15 | 环境变量总表同步 | `node scripts/gen-env-doc-table.mjs --check`（+ `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`） | exit 0 / **22-22 全绿**（详见 7.7） |
| 16 | 环境变量示例生成物同步 | `node scripts/generate-env-examples.mjs --check` | exit 0、无「示例文件与 env-catalog 漂移」提示（详见 7.1「三门禁联动流程」） |
| 17 | 脚本单测层 · Vitest 子集 | `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` | 全绿（**绝不用** `node --test scripts/*.test.mjs` 通配符；详见 7.6） |
| 18 | 裸数值解析守卫（**R347-A 扩根后：扫描 199 文件 / 5 条豁免 / 0 违规**，详见 7.9） | `node scripts/check-numeric-parse.mjs --json` | exit 0、`violations: []`；扫描 199 文件（根树 + 前端树）、5 条豁免（详见 7.9） |
| 18·附 | ↳ **第 18 行的附属子口径**：守卫豁免腐化检查（R348-A 新增能力 / R349-B 接入 CI / **R350 锚点硬门独立成 job**；**不计入 21 道门禁计数**） | `node scripts/check-numeric-parse.mjs --check-stale`<br>`node scripts/check-numeric-parse.mjs --check-anchor-stale` | exit 0、`staleExemptionCount: 0` / `staleAnchorCount: 0` / `activeAnchors: 5 条全部命中`；**2026-12-29 R350-B 复测已转绿**（清理前为 11 条腐化 → exit 1，详见 7.9「锚点腐化口径」小节） |
| 19 | i18n key 静态审计 | `node scripts/check-i18n-keys.mjs` | exit 0、「没有新增缺失 key」；基线 147 条（详见 7.10） |
| 20 | next/image 加载属性守卫 | `node scripts/check-image-loading.mjs` | exit 0、`checked=33 failures=0`（详见 7.11） |
| 21 | PWA 资产校验 | `node scripts/validate-pwa.js` | exit 0、`TOTAL: 19/19 checks passed`（详见 7.12） |

> 📌 **第 16–21 行是 R341-C / R342-C 期间补齐的部分**：
> - 第 16、17 行是把原先**折叠在**第 7、14 行里的两条门禁（`env-examples-generated` / `script-units-vitest`）**单列**出来 —— 第 7、14 行的编号与语义**保持不变**，只是本表现在能一一覆盖执行器的 21 个门禁 id。
> - 第 18–21 行是 R341-C 收录的 4 道新门禁（`numeric-parse-guard` / `i18n-keys-audit` / `image-loading-guard` / `pwa-validation`），此前**已写好脚本但执行器从未收录**（静默漏跑），R341-C 起纳入默认安全子集。
> - 对照表见 §8「一览表 ↔ 执行器门禁 id 对照」。

> ⚠️ **第 14 行的通配符写法不要直接照抄**：`node --test scripts/*.test.mjs` 会把 Vitest 用例（`gen-env-doc-table.test.mjs`）卷进来而**假红**（详见 §7.6）。实际执行请用**显式文件清单** —— 第 8 节的统一执行器 `node scripts/run-quality-gates.mjs` 已把这条门禁固化为显式清单（`script-units-node`）+ 独立的 Vitest 门禁（`script-units-vitest`）。
>
> ✅ **第 14 道门禁已在 CI 中真正执行（R338 起）** —— 详见 §7.6「脚本单测层 · CI 执行位置」：
>   - **node:test 层** → `.github/workflows/ci.yml` 的 `script-tests` job，执行 `node scripts/ci/run-script-tests.cjs`（按**磁盘实测**自动分层，退出码原样透传 → job 红）。
>   - **Vitest 层** → `.github/workflows/script-tests.yml` 的 `script-tests-vitest` job，执行 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`（无 `continue-on-error`、无 `|| true` → vitest 非 0 即 job 红）。

---

## 1️⃣ 类型检查（tsc）

### 命令

```bash
NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit --incremental false
```

（等价脚本：`pnpm type-check`；测试文件单独看用 `pnpm type-check:test`。）

### 期望结果

- **退出码 0、零行输出**（R164→R168 从 32 → 23 → 4 → **0**，见 README 表）。
- 若输出非空：每行 format 为 `src/<file>(<line>,<col>): error TSxxxx: ...`。任何一条都是门禁未过。

### 常见假阳性与口径

- **不要去掉 `--incremental false`**：增量缓存会让「上次干净」的文件在改动后仍报旧状态或漏报新错误；CI/收口复核一律带 `--incremental false`。
- 内存不足会假报大量错误或直接 OOM：`NODE_OPTIONS=--max-old-space-size=8192`（脚本里已配 4096 的 test 变体仅供 vitest）。OOM 时先看进程是否被 kill，不要当作源码错误处理。
- 测试文件类型错误：默认 `tsc --noEmit` 覆盖 `src/**` 含 `__tests__/`；若只想看源码，用 `tsconfig` 排除口径并在报告注明，不要默默筛掉测试错误。

### 出问题时怎么查

1. 先复跑带 `--incremental false` 的命令确认不是缓存假象。
2. 按文件分组计数：`npx tsc --noEmit --incremental false 2>&1 | grep -o 'src/[^ (]*' | sort | uniq -c | sort -rn`，先看是否集中在某域（往往是 barrel/types 往返）。
3. 修法红线（R169 铁律）：**禁止用 `any` / `@ts-ignore` / 删除 `@ts-expect-error` 消错**；优先改类型导入（`import type`）、补中立类型文件（参考 R168 抽 `core/types.ts` 的做法）。

---

## 2️⃣ 循环依赖（madge）—— **`--ts-config` 必须带！**

### 命令

```bash
npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/
```

（仓库脚本 `pnpm dep:check` / `pnpm check:deps` 已内置 `--ts-config ./tsconfig.json`，直接用脚本亦可。）

### 期望结果

- `✔ No circular dependency found!`（Processed 2579 files，Skipped 17 —— 后者是 `tailwindcss`/`js-yaml` 等第三方裸模块解析不到，无害）。

### 常见假阳性与口径（本仓库已实际踩过的坑）

- **不带 `--ts-config` 会报假阳性环**：madge 解析不了 `tsconfig` 的 `@/` 路径别名，415 个文件被静默跳过（或旧口径下 `Skipped 416 files`），并把「别名前后不一致」误判成环 —— 历史案例：`lib/db/connection.ts > lib/middleware/db-performance.ts` 在 HEAD `14692422a5` 已被拆除，不带 `--ts-config` 仍会报出来。**结论：madge 命令永远带 `--ts-config ./tsconfig.json`，与 `package.json` 的 `dep:check` 脚本保持一致。**
- `Skipped` 数突增（>50）= 别名/解析配置可能回退，结论不可信，应先修配置再谈「无环」。
- `--warning` 模式（`dep:warn`/`check:deps`）会把告警升为输出，适合 CI 巡检，但期望阈值仍是无环。

### 出问题时怎么查

1. 先确认命令带了 `--ts-config`，且 `Skipped` 没有异常膨胀；没有的话补上重跑再判断。
2. 真环的拆法（R168 已验证四种）：抽中立类型文件承载共享类型（如 `export/core/types.ts`，让 queue 与 service 都依赖它而非互相依赖）；barrel 往返环改为直引真实来源文件；组件/分析器直引实现文件而非聚合出口；库层与连接层通过接口解耦（如 db-performance ↔ connection）。
3. 拆完仍保证 tsc 0 错误且门禁 1 通过。

---

## 3️⃣ lint（eslint）—— 阈值：errors = 0、warnings ≤ 6

### 命令

```bash
npx eslint src
```

### 期望结果

- **errors = 0、warnings ≤ 6**。基线演变（R169 巡检实测起点）：**47 problems（0 errors / 47 warnings）→ R169-A 收敛至 ≤6**（明细见 `T895_报告.md`）。
- ≤6 的残留仅限**测试夹具/示例文件**（`fake-db.ts`、`fake-indexeddb.ts`、`__tests__/helpers.ts`、`api-route-examples.ts`、`__probe__/probe.ts` 等不进入生产链路者），且每条须在报告中注明保留理由。
- **生产源码 warnings 必须清零**：纯类型导入改 `import type` 或删除；失效的 `eslint-disable` 删注释；`react-hooks/set-state-in-effect` 优先带理由的局部 disable（改派生 state 有回归风险）；`window.location.href` 跳转必须改用 `useRouter().push()`（真缺陷，见 R169-A）。

### 常见假阳性与口径

- 计数口径必须是 **`npx eslint src`**（全量），不要用 `eslint src/lib/some-dir` 的子集冒充全量；报告里写清数字（errors/warnings 分开）。
- 子集目录的告警数不能与全量阈值（≤6）比较；分文件看时用 `npx eslint src -f json` 再自行聚合。
- 测试夹具的 `any` 告警在全量口径里计入 warnings，但按「≤6 上限」应只剩夹具类；夹具告警回升 ≠ 自动放行，仍须说明理由。
- `pnpm lint`（= 裸 `eslint`）在当前仓库根目录可能扫到非 `src` 目标，**以 `npx eslint src` 为准**；按目录跑时统一写满 `src/`。

### 出问题时怎么查

1. 先按规则聚合：`npx eslint src -f json > /tmp/eslint.json`，用 jq 按 `ruleId` / `filePath` 统计，定位集中点。
2. 逐类处置：unused-vars → `import type`/删除/改名 `_`（注意回调签名，如 `withPublicSecurity` 的 `req`）；unused eslint-disable → 直接删注释（不要用 `any` 压制）；`no-location-assign-relative-destination` → 改 `router.push`；hooks 派生状态 → 带理由的局部 disable。
3. 改完跑门禁 1（tsc）+ 门禁 2（madge）防回归，尤其别动 `ExportRequest` 等 `export type` 重导出（R168 不变式）、别改 `safe-expression.ts` 中 `==` 的历史语义（只删无效注释）。

---

## 4️⃣ 单元测试（vitest）

### 命令

```bash
pnpm test:run                                   # 全量（本机内存不够时分片）
npx vitest run src/lib/log-aggregator src/lib/utils src/lib/security src/app/api/metrics   # 定向复核（R169-A 验收子集示例）
```

### 期望结果

- **全绿**；连跑 2 次结果一致（防止单次偶绿）。
- 覆盖率阈值：lines / functions / statements **50**、branches **40**（`vitest.config.mts`）。> ⚠️ 仓库当前测试文件 1295 个量级，**全量 coverage 尚未跑通验证行覆盖率**（R167-C P2 项），报告里只报测试文件/用例数，**不编造行覆盖率百分比**。

### 常见假阳性与口径

- **单测子集全绿不能冒充全量绿**：验收时报告必须写清跑了哪个子集（如上方 R169-A 的 4 个目录）；动了共享模块（utils/commo）必须扩大子集。
- 定时器类测试**禁止固定 `sleep`**，必须用 `vi.useFakeTimers()`；否则 CI 慢机器下偶发失败，属假阴性不是源码缺陷。
- 外部依赖（db / redis / 日志 / 网络）优先 mock；真 import 被测文件是硬要求（避免「测了假模块」假绿）。
- 新测试只锁现状：发现源码缺陷时写「锁现状 + 报告标注 quirk」，**不改源码**（C 路职责边界）。

### 出问题时怎么查

1. 先看是否为 flaky：同一子集连跑 2 次，1 次绿 1 次红 = 顺序/定时器污染，优先查 fake timers 与全局状态清理（`afterEach`）。
2. tsc 联动：新测试文件不得引入新 tsc 错误（跑门禁 1 确认）。
3. 失败定位到具体用例后，按 R169 铁律：只锁现状不改源码；例外是 R169-A 的既定修复点（`UserSettingsPage` 路由等），须在报告写「改前行为 / 改后行为 / 是否等价」。

---

## 5️⃣ bundle size 门禁

### 命令

```bash
npm run build && node scripts/check-bundle-size.mjs   # 等价脚本：pnpm build:check
```

### 期望结果

- 退出码 0（`scripts/check-bundle-size.mjs` 三档阈值，源自脚本常量实测核对）：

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

### 常见假阳性与口径

- **懒块大不是超限**：three.js 3D 场景（~1MB）、echarts/recharts（~380KB）等懒加载块按 2MB 病态上限判，只超 500KB 时脚本仅打印 ℹ️ 信息行，不阻断构建。R168 前一刀切 0.25MB 曾导致门禁恒红，**不要把单块体积直接与 500KB 比而不分急/懒**（且懒块与急加载块的判定路径完全不同，见上文「两用阈值」提示框）。
- 没先构建就跑 size 脚本会读到旧产物或缺失 manifest：必须先 `npm run build`（或用 `build:check`），且构建产物路径与脚本预期一致。
- 急加载块定义看 `collectEagerChunks()`：新增首屏静态 import 会把它推入急加载集合而触发 500KB 限 —— 这是预期拦截信号，不是脚本 bug。

### 出问题时怎么查

1. 先看是哪一档超限（急加载 500KB / 懒加载 2MB / 服务端 300KB）：急加载超限优先把重依赖改动态 `import()` 或移出首屏；懒加载超 2MB 基本是误把重库打进首屏或重复打包。
2. 查是否把图表/3D 类懒库改成了静态导入（最常见的体积跳变来源）。
3. 改完重走 `build:check` 全链路（三档全绿才算过），并在报告贴脚本输出关键行（eager entries 数、超限文件与大小）。
4. **看到 `❌ Chunks exist but no eager chunks were collected` 时不要去查体积** —— 这条报红**与体积无关**（R186-A / R185-A P1-3 加固）。它的含义是：**`static/chunks` 目录存在，但脚本一个急加载 chunk 都没收集到**，而急加载上限检查在这种情况下会**整体落空**（所有 chunk 被当懒块放行）= 门禁失效还绿灯，脚本因此**主动拒绝放行**（exit 1）。只有两种成因：① `.next/build-manifest.json` **缺失或损坏**；② 预渲染 HTML 扫描**没找到任何 `<script src>`**（产物结构变了 / 构建未真正完成）。**正确修法是重建**：先 `npm run build`（或 `pnpm build:check`）重新产出完整构建产物，再确认 `.next/build-manifest.json` 存在且可解析；**不要**去改阈值、也**不要**改 `collectEagerChunks()` 来「绕过」这条报错 —— 它是防「门禁假绿」的最后一道闸。

---

## 6️⃣ 零直测收敛口径 **v3**（2026-12-12 实测）

> 本节是「零直测清单」的方法论与实测数字。**所有数字以本节为准**；README / CHANGELOG / docs/INDEX 引用本节口径。
> 脚本口径与 `T905_报告.md`（R171-C 文档路）一致。**历史口径的数字（`186/39/20`、`56（生产面 40）`、`955`）不可与本节直接比较**，见下方「口径变更史」。

### 6.1 判定口径（v3）

1. **集合 S（生产面候选）** — 遍历 `src/` 下所有 `.ts/.tsx/.js/.jsx/.mjs`，剔除测试文件：
   - 路径含 `__tests__/` 目录段；
   - 文件名含 `.test.` / `.spec.`；
   - 位于 `src/test/` 下。
2. **被测集合 T** — 解析**每个测试文件**的 `import … from` / `export … from` / `import()` / `require()` / `vi.mock()` specifier，**解析到真实文件**：
   - **别名全解析**：`@/` 与 `~/` 一律映射到 `src/` 下（`@/lib/x` → `src/lib/x`）；
   - **相对路径**：`./x` / `../x` 相对**引用方所在目录**解析；
   - **`.js` 后缀回指**：以 `.js` 结尾的 specifier 额外尝试 `.ts` / `.tsx`（TS 的 ESM 风格写法）；
   - **无后缀**：依次尝试 `.ts` / `.tsx` / `.js` / `.jsx` / `.mjs`；
   - **目录回指**：目录路径依次尝试 `index.ts` / `index.tsx` / `index.js` / `index.jsx` / `index.mjs`。
   - 外部包（不以 `@/`、`~/`、`.` 开头）**忽略**（无法对应到 `src/` 内文件）。
3. **Z = S − T** — 没有任何测试文件直接 import 它的文件，即「零直测」文件。
4. **规模筛** — 行数 ≥ **120**。
5. **排除规则**（v3 新增/细化，命中任一即排除）：

| 排除项 | 规则 | 理由 |
| ------ | ---- | ---- |
| `src/test/**` | 路径前缀 | 测试专用目录 |
| `*examples*` | 目录名或文件名含 examples | 示例代码，不进生产链路（如 `src/lib/middleware/examples/api-route-examples.ts`） |
| demo 页 | `src/app/demo/**`、`src/app/api/demo/**`、文件名含 demo | 演示路由 |
| `*.md` / `*.json` | 扩展名 | 非代码文件 |
| `fixtures` / `mocks` / `__mocks__` | 目录名 | 测试夹具 |
| 手工/示例脚本型 | `*.manual.*`、`*.test-light.*`、`*.optimized.*`、`*.example.*`、`*.legacy.*`、`*.deprecated.*` | **不是活代码**（人工运行脚本、示例变体、历史遗留），如 `src/lib/search-filter.manual.ts`、`src/lib/utils.deepClone.test-light.ts` |

### 6.2 实测数字（2026-12-12，脚本现场重扫）

| 口径 | 数量 |
| ---- | ---- |
| `S` 非测试业务文件 | **1268** |
| `T ∩ S` 被测试直接 import 的生产文件 | **1103** |
| `Z` 零直测（不限行数） | **144** |
| `Z ∩ 活代码`（被其它**生产源码** import） | **38** |
| **`Z ∩ ≥120 行`（v3 清单总数）** | **39** |
| **`Z ∩ 活代码 ∩ ≥120 行`（下一批补测真正目标集）** | **15** |

**39 个零直测文件（≥120 行）的类型分布**：`src/lib/` 库代码 **15**、Next 页面/布局 **12**、组件 **6**、API 路由 **2**、`tools` **1**、`middleware` **1**、`data` **1**、其它 **1**。

### 6.3 下一批 P0 优先级（`Z ∩ 活代码 ∩ ≥120 行`，按行数降序）

| 序 | 行数 | 文件 | 备注 |
| - | ---- | ---- | ---- |
| 1 | 651 | `src/lib/agents/core/repository.ts` | agent 仓库 CRUD（**注意与 `repository-optimized-v2.ts` 区分**，后者已有直测） |
| 2 | 608 | `src/lib/websocket/dashboard/RoomView.tsx` | WebSocket 房间面板组件 |
| 3 | 442 | `src/lib/agents/scheduler/dashboard/Dashboard.tsx` | 调度器面板组件 |
| 4 | 330 | `src/lib/auth/tenant/service.ts` | 多租户服务层 |
| 5 | 308 | `src/components/ai-report/hooks/index.ts` | AI 报告 hooks 出口 |
| 6 | 186 | `src/components/analytics/ErrorBoundary.tsx` | 分析域错误边界 |
| 7 | 183 | `src/lib/undo-redo/index.ts` | 撤销重做 barrel |
| 8 | 176 | `src/lib/undo-redo/types.ts` | 撤销重做类型 |
| 9 | 174 | `src/app/api/multimodal/_auth.ts` | 多模态鉴权守卫 |
| 10 | 150 | `src/components/UserSettings/user-settings-api.ts` | 用户设置 API 客户端 |
| 11 | 143 | `src/lib/realtime/types.ts` | 实时协作类型 |
| 12 | 142 | `src/lib/websocket/collab-types.ts` | 协作类型 |
| 13 | 142 | `src/middleware/auth.ts` | 认证中间件 |
| 14 | 139 | `src/lib/export/queue/bull-stub.ts` | 导出队列 Bull stub |
| 15 | 128 | `src/components/team/constants.ts` | 团队域常量 |

> P0 取「活代码 ∩ ≥120 行」；P1 可从 `Z ∩ ≥120 行` 的剩余 24 个（含 Next 页面/布局与纯类型/barrel 文件）中挑；P2 为 `Z ∩ 活代码` 中 <120 行的其余 23 个。

### 6.4 口径变更史（数字不可直接比较）

| 版本 | 判定规则 | 得到的数字 | 备注 |
| ---- | -------- | ---------- | ---- |
| 旧口径（R165 任务书记载） | 未解析 `@/` 别名 | 「233 个零直测源码文件」 | **作废**，未解析别名导致大量误判 |
| 更早（R169 背景段原记） | 未解析 `@/` 别名 | 「955」 | **已由 T898 复核作废** |
| v1（R168） | Z=186 / Z∩活=39 / **Z∩活∩≥120=20**（三档口径，**活性前置筛**） | 186 / 39 / 20 | 与 v3 的 144 / 38 / 39 **口径不同**，不可比 |
| v2（R169 / T898） | Z=56（生产面 40），单一口径「零直测 + ≥120 行」 | 56 | 与 v3 的 39 **排除规则不同**（v3 额外排除手工脚本型文件与 demo 页） |
| **v3（R171-C，2026-12-12）** | 本节 6.1 全部规则 | **144 / 38 / 39 / 15** | **当前唯一排期基线** |

### 6.5 常见假阳性与口径

- **不要照抄历史文档里的零直测数字**（`56` / `955` / `186` / `20` / `39` 各自来自不同脚本口径）。写报告时必须**现场重扫**并注明扫描日期与规则版本。
- **任务书背景段给的「零直测生产面」清单可能已过期**：R171 任务书列出的 6 个文件（`TraceManager.ts` / `DashboardManager.ts` / `repository-optimized-v2.ts` / `crawler-detection.ts` / `sqlite-fts.ts` / `advanced-search.ts`）在 2026-12-12 实测时**均已有直接 import 的测试文件**（分别见 `src/lib/observability/__tests__/hardening.test.ts`、`src/lib/observability/dashboard/__tests__/DashboardManager.test.ts`、`src/lib/db/__tests__/optimization.test.ts`、`src/lib/middleware/__tests__/crawler-detection.test.ts`、`src/lib/search/__tests__/sqlite-fts.test.ts`、`src/lib/search/__tests__/t621-search-cleanup.test.ts`）。**补测前必须先复扫，不要按旧清单开工。**
- **「零直测」不等于「零覆盖」**：文件可能经 barrel（`src/lib/x/index.ts`）被间接引用、或被 `vi.mock()` 间接覆盖；本口径只判「**直接 import**」，是补测选点的保守下界。
- **测试文件识别要全**：`__tests__/` 目录段 + `.test.` / `.spec.` 文件名 + `src/test/` 三条规则都要用；漏一条会凭空多出几十个「零直测」文件。
- **barrel 文件天然零直测**：`src/lib/x/index.ts` 若只做 re-export，测试通常直接引实现文件而非 barrel —— 这类文件会稳定出现在清单里，属于**低价值目标**，排期时应下沉到 P2。

---

## 7️⃣ CI 脚本门禁层（一览表第 7–21 行详解）

> 本节覆盖 CI 里**实际在跑、但旧版本手册未收录**的门禁。每条给出「命令 + 期望结果（实测）+ 出问题时怎么查」。
> **期望结果里的数字均为 2026-12-27 现场实测**，复核时若数字变了以脚本实际输出为准，并在报告里注明复测日期。

### 7.1 环境变量示例一致性（`check-env-example`）

```bash
node scripts/check-env-example.mjs
```

- **期望结果**：退出码 **0**；输出**无**「✖ `.env.example` 缺少 N 个变量」「✖ `.env.production.example` 缺少 N 个变量」「⚠ 有 N 个源码变量尚未登记到 env-catalog」「✖ ENV-DEPLOY-REF-MISSING: N 个变量在示例文件中未声明」。允许出现的只有 ℹ️ 级别的「未被源码直接引用（保留项）」清单与「本地存在真实值文件」提示。
- **CI 位置**：`.github/workflows/ci.yml` Job `contract-check`（Job 5.5 契约一致性卡口）。

#### 判定口径（R344-A + R346-A 落地后的真实实现，2026-12-28 R347-C 实测校准）

- **「已使用」= 源码引用 ∪ 编排引用**：`scanEnvUsage(ROOT)` 扫全仓源码（`.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts`，排除测试文件与
  `node_modules` / `.next` / `dist` / `build` / `coverage` / `botmem` / `bot6` 等目录，实测 **3632** 个源文件）里的
  `process.env.X` 与 `process.env['X']` 两种写法（实得 **293** 个变量名）；
  `collectDeploymentEnvRefs(ROOT)` 扫部署编排文件（**扫描目录共 3 个**：`deploy/`、`monitoring/`、`deploy-scripts/`，
  另加仓库根 `docker-compose*.yml`、`k8s-auth-deployment.yaml`）里的 `${VAR}` 插值、
  compose `environment:` 空值列表项 `- NAME=`、k8s 模板 `.Env.VAR`。
  两者取**并集**后作为「需在示例文件中声明」的集合 —— 即**编排里要用、示例里没登记 → 一律报红**。
  > 📌 **R346-A 落地变更**：`DEPLOY_SCAN_DIRS` 由 `['deploy','monitoring']` 扩为
  > `['deploy','monitoring','deploy-scripts']`（**3 个**）。`deploy-scripts/docker/docker-compose.v170.yml`、
  > `deploy-scripts/cluster/docker-compose.cluster.yml` 两份真实生产/集群编排由此进入守卫视野。
- **编排层变量**没有白名单：判定「已登记 → 不放行」**只**依赖 `scripts/env-catalog.mjs`，
  **不存在任何豁免名单**。`DEPLOY_INJECT_ONLY_WHITELIST` 常量**已在 R344-A 被彻底删除**
  （`scripts/check-env-example.test.mjs` 第 309 行有一条**反向断言**，要求被测脚本源码中**不含**该字符串 ——
  即「白名单不得复活」已被测试固化）。
  确属「纯 CI 注入、用户无需配置」的变量（如 `BUILD_DATE` / `GIT_COMMIT` / `VERSION`）也**必须逐条登记进 catalog**并写明消费方，
  **禁止**靠白名单绕过。
- **绝不读取真实值文件**：`.env` / `.env.production` / `.env.secrets` / `.env.test` 等**根本不进入扫描集合**
  （`FORBIDDEN_FILES` 只用于「存在性提示」，脚本明确不读其内容）；本地存在时只打印 ℹ️ 提醒。
- **编排层引用同样不读任何真实值文件**：`collectDeploymentEnvRefs()` 只解析**编排 YAML 文本**里的
  `${VAR}` / `- NAME=` / `.Env.VAR` 字面量，**不解析**、**不打开**任何 `.env*` 真实值文件；
  `collectDeploymentFiles()` 内部还有一道防御 `REAL_VALUE_FILE_RE`（`/^\.env(?:\.(?!example$)[^.]+)?$/i`），
  即使编排目录里混进了 `.env*` 文件也**拒绝收集**。
- **⚠️ 有意保留的盲区：`env_file` 隐式注入**：compose 的 `env_file:` 段（如
  `deploy-scripts/docker/docker-compose.v170.yml:60`、`deploy-scripts/cluster/docker-compose.cluster.yml:36/93/150`，
  均指向 `../../.env.production`）**不写变量名**，因此**无法被 `${VAR}` 形态的扫描发现**，
  其注入的变量**不参与 `ENV-DEPLOY-REF-MISSING` 判定**。
  这是**有意保留的盲区**（不是待修缺陷）：`env_file` 指向的是**真实值文件**，脚本设计上**绝不读取真实值内容**，
  一旦为了覆盖这类注入而打开真实值文件，就破坏了「守卫不读密钥」这条硬约束。
  因此**这类变量的登记责任落在运维侧**：凡由 `env_file` 注入的变量，**必须**同样登记进
  `scripts/env-catalog.mjs`（可用 `generate-env-examples.mjs` 反查），否则示例文件里不会有它。
  > ⚠️ 已知未覆盖（**实测**，见 §7.13）：`.github/workflows/**`、`7zi-frontend/docker-compose.prod.yml`、
  > `config/rate-limit.yaml`、`docs/ALERT_RULES.yaml` 等**不在** `DEPLOY_SCAN_DIRS` 内。
- **2026-12-28 R347-C 实测（R344-A + R346-A 落地后）**：`node scripts/check-env-example.mjs` → **exit 0**，
  输出「扫描源码中的环境变量: **293**」「`.env.example` 声明: **346**，缺失: **0**」
  「`.env.production.example` 声明: **315**，缺失: **0**」，
  以及「ℹ .env.example 中有 **53** 个变量未被源码直接引用（其中 **36** 个被部署编排消费，属预期保留项）」——
  **N=53 / M=36 分开统计已生效**（R342-C 的「22 / 未分开统计」、R344-A 的「N=41 / M=24」均为**旧口径，已过时**；
  N/M 变化的原因是 R346-A 扩容了编排扫描目录与 catalog 登记项）。

#### 报「缺少变量」时的**正确**修法（不要手工编辑示例文件）

脚本报「✖ 缺少 N 个变量」时，**正确顺序**是：

1. **登记到 `scripts/env-catalog.mjs`** —— 把缺失变量加进对应分组的 `entries`，形如 `['VAR_NAME', '用途说明', 'required'|'recommended'|'optional'|'dev', '示例值']`（第 4 项示例值留空串或明显占位符）。
2. **重新生成示例文件**：`node scripts/generate-env-examples.mjs`（脚本由 `scripts/env-catalog.mjs` + `scripts/env-scan.mjs` 扫描源码渲染生成；`--check` 只比对不写盘）。
3. **复跑校验**：`node scripts/check-env-example.mjs` → 退出码 0。

> ❌ **禁止手工编辑 `.env.example` / `.env.production.example`**：这两个文件是**生成产物**，手工改的内容会被下一次 `generate-env-examples` 覆盖，而且不会进入 `env-catalog`，于是 `check-env-example` 仍会报同一个变量缺失（表现为「改了文件却还是红灯」）。

- **`dev` 级变量不进 `.env.production.example`**：`env-catalog.mjs` 的 level 为 `'dev'` 表示「仅开发/测试/CI 工具链使用」，生成器在渲染生产示例文件时会**过滤掉** dev 级条目（`renderGroups(groups, { includeDev: false })`）。所以：若一个变量只被开发脚本引用（如 `TODO_STATE_FILE`、`BASE_URL`、`CI`），它**只应出现在 `.env.example`**；若 `check-env-example` 报「`.env.production.example` 缺少 X」，说明你把 X 登记成了 `required`/`recommended`/`optional` —— 正确修法是**改 level 为 `dev`**（或确实需要生产就补真用途说明），而不是手工往生产示例里塞一行。
- **真实值文件绝对不要碰**：脚本检测到 `.env.production` / `.env.secrets` / `.env.test` 存在时只打印提示、**不读取其内容**；这些文件已被 `.gitignore` 排除，任何门禁修复都不应涉及它们。

### 7.2 OpenAPI 契约三件套

```bash
node scripts/generate-openapi-paths.mjs --check   # 生成器自身 + 人工条目自洽（必须最先跑）
node scripts/openapi-lint.mjs --strict            # OpenAPI 文档自身规范
node scripts/openapi-sync.mjs --strict            # OpenAPI ↔ 实际路由 双向一致
```

- **期望结果**：
  - `generate-openapi-paths --check` → 「✅ --check 通过：4 项严格校验全部无违规」，本次丢弃人工条目 **0** 条；4 项校验为：① 人工条目路径 ↔ `source` ↔ `toOpenApiPath` 基准一致；② 无人工条目被丢弃；③ 路径占位符 ↔ `parameters[in=path]` 一一对应；④ 无 `tags:[Misc]` 兜底 operation。
  - `openapi-lint --strict` → **error 0 / warning 0**，R1–R7 七条规则全过（扫描 138 个路径 / 243 个操作 / 1237 个响应定义）。
  - `openapi-sync --strict` → 路径覆盖率 **138/138 = 100%**、方法覆盖率 **243/243 = 100%**（实际 route 文件 138 个、方法总数 243），并输出「✅ 无缺失路径 / ✅ 无虚构路径 / ✅ 方法级完全一致」。
- **CI 位置**：`.github/workflows/backend-ci.yml` Job `openapi-lint`（**顺序不能换**：`generate-openapi-paths --check` 必须排在 `openapi-sync --strict` 之前 —— 先校验「生成器 + 人工条目」，再校验「文档 ↔ 路由」）。
- **排查**：路径对不上先跑 `generate-openapi-paths --check`（人工条目被丢弃 / 占位符不匹配都会在这里先报）；`openapi-lint` 报 `x-source` 指向的文件不存在 → 路由文件被删/改名；报 `operationId` 重复 → 人工条目与生成条目撞名。

### 7.3 CI 门禁注册表零漂移（`gate-registry-check`）

```bash
node scripts/ci/gate-registry-check.cjs      # 等价脚本：pnpm ci:gate:check
```

- **期望结果**：退出码 0；末段输出 `Total continue-on-error occurrences: 36` / `Registered: 36` / `Unregistered: 0`，并以「✅ All continue-on-error occurrences are properly registered.」收尾。
- **口径**：它统计**全部 workflow**（`ci.yml` / `performance-audit.yml` / `security-scan-daily.yml` / `tests.yml` / `v191-e2e-tests.yml` / `7zi-frontend/ci*.yml`）里的 `continue-on-error:` 出现次数，与 `CI-GATE-REGISTRY.json` 注册表比对 —— 目的是让「允许失败」的每一处都有登记，防止有人随手加 `continue-on-error` 把真红灯变绿。
- **排查**：`Unregistered: N > 0` → 要么在 `CI-GATE-REGISTRY.json` 登记该处（确属「允许失败」），要么把 `continue-on-error` 去掉让门禁真正生效；**不要**改脚本绕过。

### 7.4 文档索引一致性（`gen-docs-index --check`）

```bash
node scripts/gen-docs-index.mjs --check   # 校验；不一致退出码 1
node scripts/gen-docs-index.mjs --write   # 写入（增删 docs 下文档后执行）
```

- **期望结果**：退出码 **0**，输出「✓ docs/INDEX.md 自动区块与磁盘现状一致」。
- **注意**：本手册自身也在自动清单根目录条目里 —— **改完 `docs/QUALITY-GATES.md` 若新增/删除文档，必须跑 `--write` 再 `--check`**；只改本文正文内容（不改文档数量）时 `--check` 仍应 exit 0。
- **排查**：`--check` 报不一致 → 先跑 `--write`，再人工核对「导航 / 最新更新」等手工区（脚本不覆盖手工区）。
- **清单口径 = Git 已跟踪文件**（T1010 修正）：自动区块只收 `git ls-files --cached -- docs` 的结果，
  **未跟踪文件不进区块** —— 保证「本地 --check」与「CI 全新 checkout 的 --check」结论一致，门禁才有意义。
  ⚠️ 因此**新增文档后必须先让文件进入 git 跟踪**（本轮由主管统一 `git add`），否则本地 `--write` 也不会把它写进区块。

##### CI 接线（R349-B 落地，2026-12-29）

- **接线位置**：`.github/workflows/ci.yml` 新增独立 job `docs-index`
  （`name: 文档索引一致性 (gen-docs-index --check)`）。
- **硬门语义**：**无 `continue-on-error`、无 `|| true`**，也**没有**「自动 `--write` 后提交」的兜底
  —— 自动修复会让门禁形同虚设（谁都能靠重跑脚本把红灯刷绿，而没人再去看「索引为什么漂了」）。
  → `--check` 非 0 即 job 红。
- **修复路径**：漂移时由**提交者**在本地跑 `node scripts/gen-docs-index.mjs --write` 并把 `docs/INDEX.md` 一并提交。
- **零新增 continue-on-error** → **不需要**改仓库根的 `CI-GATE-REGISTRY.json`；
  `node scripts/ci/gate-registry-check.cjs` 实测仍为 `Registered: 36 / Unregistered: 0`。
- **背景（为什么本轮才接）**：此前该命令**只在 `.github/workflows/backend-ci.yml:547` 一处执行**，
  主 CI（`ci.yml`）根本不跑 —— 主线漂移无人拦截。
  R348-A 新增报告后出现的「自动区块漂移」正是活证据：
  主管实测 `node scripts/run-quality-gates.mjs` → 默认 17 道子集里 `docs-index` 红。
- **依赖**：纯 Node 实现（`node:fs` / `node:path` / `node:child_process`），
  **不需要** `pnpm install` / `node_modules`；`gen-docs-index.mjs` 会调用 `git ls-files`，checkout 后 git 可用。

### 7.5 API 路由契约测试覆盖审计

```bash
node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt
```

- **期望结果**：退出码 0；「零测试路由 **0**」；覆盖率 **100.0%**（总计 **196** 个路由 = 根仓 `src/app/api` **138** + 前端子应用 `7zi-frontend/src/app/api` **58**，全部已覆盖）；基线豁免 **0** 条、基线外新增零测试 **0** 条。
  2026-12-28 R347-C 实测输出：「总计 196 个路由｜已覆盖 196｜零测试 0（覆盖率 100.0%）」「后端根仓（src/app/api）：138 个路由，已覆盖 138」「前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58」。
- **基线文件**：`.github/api-test-coverage-baseline.txt`（当前 0 条）。存量零测试路由走基线豁免；**基线外新增零测试 = 门禁红灯**。
- **CI 位置**：`.github/workflows/api-test-coverage.yml`。
- **相关单测**：`node --test scripts/audit-api-test-coverage.test.mjs`。
  > 📌 脚本单测层**已整体接入 CI**（R338 起）：本文件所在的 node:test 层由 `.github/workflows/ci.yml` 的 `script-tests` job 执行，不再依赖 `api-test-coverage.yml` 单独跑那一个文件。详见 §7.6。

> #### ⚠️ 本门禁的口径边界（**R347-C 补充，务必读**）
>
> **本门禁只管「路由契约覆盖」，不管「函数级分支覆盖」。** 二者是**两件事**，不可互相推导：
>
> | 维度 | 本门禁（`audit-api-test-coverage`）覆盖 | 本门禁**不**覆盖 |
> | ---- | --------------------------------- | -------------------- |
> | 粒度 | **一个路由文件是否至少有 1 条契约测试** | 该路由内部**函数**的分支/边界/异常路径 |
> | 判定 | 「这个路由有没有被测过」（存在性） | 「这条路由的每个 if/else/try/catch/边界值是否都测了」（充分性） |
> | 当前数字 | **196/196 = 100.0%** | **未知**（本门禁不产出此指标） |
>
> - **❌ 禁止的误读**：「API 测试覆盖 100%」**≠**「API 质量达标」。
>   一个只断言「HTTP 200 且返回 JSON」的空壳契约测试，同样能让本门禁**计入覆盖**，
>   但对该路由内部的错误分支**零覆盖**。
> - **函数级分支覆盖由另一条线负责**：`7zi-backend` 的 Jest 用例数与 `--coverage` 报告
>   （见 `docs/reports/2026-12-28-R347-B-backend-branch-tests.md`）。
>   R347-B 的硬指标是**用例数 > 380**（历史基线 380，已连续四轮未达标）——
>   这恰好说明：**契约覆盖早已 100%，但后端用例数长期停滞**，
>   即两条线是**脱钩**的，「契约 100%」完全掩盖了「分支覆盖不足」。
> - **本门禁的正确读法**：它回答的是「**有没有忘记给某个路由写测试**」（防漏），
>   **不回答**「**写了的测试够不够扎实**」（防浅）。

### 7.6 脚本单测层

#### 7.6.0 CI 执行位置 —— **第 14 道门禁已真正在 CI 执行（R338 起）**

本层由**两套执行器**承担，**各跑各的、互不混用**：

| 层 | 执行器 | CI 位置 | 命令 | 门禁强度 |
| - | ---- | -------- | ---- | -------- |
| **node:test 层** | Node 内置 `node --test` | `.github/workflows/ci.yml` → job `script-tests` | `node scripts/ci/run-script-tests.cjs`（退出码原样透传） | **硬门**：无 `continue-on-error` → 非 0 即 job 红 |
| **Vitest 层** | `vitest` | `.github/workflows/script-tests.yml` → job `script-tests-vitest` | `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` | **硬门**：无 `continue-on-error`、无 `|| true` → vitest 非 0 即 job 红 |

- **node:test 层**由 `scripts/ci/run-script-tests.cjs` 负责：它**实测**每个测试文件的 import（`node:test` vs `vitest`）来分层，动态得出 node:test 层清单，再一次性交给 `node --test`。
  → 新增 node:test 用例**自动**被纳入 CI（不会漏跑），Vitest 用例**永远**不会混入 node:test 层（不会假红）。
- **Vitest 层**此前**不在任何 CI job 内**（只在人工本地跑），**R338-C 起**由独立 workflow `.github/workflows/script-tests.yml` 真正执行（该文件不修改 `ci.yml`，避免与 R338-B 并行编辑同一文件产生冲突）。
  → 路径过滤为 **fail-safe**：workflow 级 `paths:` 只在确定相关时触发；job 内再基于 git diff 判一次，**判断不出来 / 基线缺失 / diff 失败 → 一律照跑**，绝不因判定逻辑坏了而漏跑。
- **统一执行器与磁盘实测同源**：`scripts/run-quality-gates.mjs` 的 `script-units-node` / `script-units-vitest` 两条门禁，与 `scripts/ci/run-script-tests.cjs` 的分层口径一致（**单点事实源**）；本地收口时用它跑一遍，与 CI 结论对得上。

> ⚠️ **两套执行器绝不能混用，也绝不能用裸通配符 `node --test scripts/*.test.mjs`**：
> `scripts/gen-env-doc-table.test.mjs` 用的是 **Vitest API**（`describe/it/expect`），被 node:test 加载会抛
> `TypeError: Cannot read properties of undefined (reading 'config')`（`@vitest/runner` 的 `initSuite` 拿不到 runner.config）→ **假红**。
> `vitest.config.mts` 的 `include` 也只白名单了这一个文件，注释里写明「直接把整个 `scripts/` 纳入 include 会让全量 `npm test` 失败」。

#### 7.6.1 命令

```bash
# node:test 层（scripts/ 下用 node:test API 的用例）
# 推荐：走统一入口（自动分层，防漂移）
node scripts/ci/run-script-tests.cjs
node scripts/ci/run-script-tests.cjs --list        # 只看分层清单
node scripts/ci/run-script-tests.cjs --check-only  # 只做清单自检，不跑测

# 等价的显式写法（清单会随用例增删漂移，以 --list 当次输出为准）
node --test scripts/analyze-docker-context.test.mjs \
              scripts/audit-api-test-coverage.test.mjs \
              scripts/check-bundle-size.test.mjs \
              scripts/check-enum-param.test.mjs \
              scripts/check-env-example.test.mjs \
              scripts/check-i18n-keys.test.mjs \
              scripts/check-image-loading.test.mjs \
              scripts/check-numeric-parse.test.mjs \
              scripts/ci/gate-registry-check.test.cjs \
              scripts/ci/generate-registry-md.test.cjs \
              scripts/ci/generate-registry.test.cjs \
              scripts/dev-task-health-summary.test.mjs \
              scripts/env-catalog.test.mjs \
              scripts/env-scan-catalog.test.mjs \
              scripts/env-scan.test.mjs \
              scripts/gen-docs-index.test.mjs \
              scripts/generate-env-examples.test.mjs \
              scripts/generate-openapi-paths.test.mjs \
              scripts/openapi-lint.test.mjs \
              scripts/openapi-sync.test.mjs \
              scripts/performance-audit.test.mjs \
              scripts/run-quality-gates.list.test.mjs \
              scripts/run-quality-gates.test.mjs \
              scripts/strip-standalone-env.test.mjs \
              scripts/type-check-tests.test.mjs

# Vitest 层（scripts/ 下唯一用 vitest API 的用例）
pnpm exec vitest run scripts/gen-env-doc-table.test.mjs
# 等价：npx vitest run scripts/gen-env-doc-table.test.mjs
```

- **期望结果**：node:test 层**全部通过、0 失败**；Vitest 层全绿（2026-12-27 实测 22/22 passed，约 9s）。
  > ⚠️ **用例总数会随用例增删漂移，不要在文档里写死**：本层的用例总数随 R336 系列等批次的新增/删除用例而变化（例如 2026-12-27 实测为 **299 个测试、298 pass / 1 fail**，其中那 1 个 fail 正是下述「已知假红」）。**任何汇报里的用例总数一律以当次实测为准**，不要引用历史数字。
  > 📌 **文件清单同理**：node:test 层当前实测 25 个文件 + 1 个 Vitest 文件（`node scripts/ci/run-script-tests.cjs --list` 输出），但**不要写死** —— 清单会随用例增删漂移，一律以 `--list` 当次输出为准（CI 用的就是它，不是本文档里的复制品）。
- **⚠️ 不要对 `scripts/*.test.mjs` 直接跑通配符 `node --test scripts/*.test.mjs`**：`scripts/gen-env-doc-table.test.mjs` 用的是 **vitest API**（`describe/it`），被 node:test 加载会抛 `TypeError: Cannot read properties of undefined (reading 'config')`（`@vitest/runner` 的 `initSuite` 拿不到 runner.config）而**假红**。`vitest.config.mts` 的 `include` 也只白名单了这一个文件，注释里写明「直接把整个 `scripts/` 纳入 include 会让全量 `npm test` 失败」。
- **已知假红（1 个，非真故障）**：直接跑 `node --test scripts/*.test.mjs` 通配符时，**有且仅有 1 个失败** —— `gen-env-doc-table.test.mjs`（vitest API 被 node:test 加载所致）。这是**预期内**的失败，不代表门禁坏了；该文件属**独立的 Vitest 层**，**不在 `node --test` 通配符范围内**，必须单独跑 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`。
  > ✅ **CI 里不会再出现这个假红**：node:test 层由 `scripts/ci/run-script-tests.cjs` 按磁盘实测分层（Vitest 文件自动排除），Vitest 层由 `.github/workflows/script-tests.yml` 单独用 `vitest` 跑。两层各自硬门、各自判红。
- **排查**：脚本报红时先确认是 node:test 用例还是 vitest 用例，用对应的 runner 跑；不要因为「通配符跑出一个红」就判定门禁坏了。
  - node:test 层报红 → `node scripts/ci/run-script-tests.cjs --list` 看分层是否正确，再单独 `node --test <文件>` 复现。
  - Vitest 层报红 → `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` 复现；若报「22 个用例里某个红」，多半是 `scripts/env-catalog.mjs` 与 `docs/ENVIRONMENT-VARIABLES.md` 漂移 —— 先跑 `node scripts/gen-env-doc-table.mjs --check` 定位。

---

### 7.7 环境变量总表一致性（`gen-env-doc-table`）

```bash
node scripts/gen-env-doc-table.mjs --check                    # 校验文档总表区块是否与 catalog 同步
pnpm exec vitest run scripts/gen-env-doc-table.test.mjs        # 生成器自身的单测（独立 Vitest 层）
```

- **期望结果**：
  - `gen-env-doc-table --check` → **exit 0**（无「✗ docs/ENVIRONMENT-VARIABLES.md 变量总表已漂移」提示）。
  - `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` → **22-22 全绿**（22 个用例全部通过；2026-12-27 实测总数为 22，用例数若随增删变化，**以当次实测为准**）。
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
- **CI 位置**：
  - `node scripts/gen-env-doc-table.mjs --check` —— ⚠️ 该**校验**此前未接入 `.github/workflows/`（2026-12-27 实测 `grep -rn "gen-env-doc-table" .github/workflows/` 无匹配），因此 CI 不会报红，**必须在本地/收口前手动跑**。
  - 该脚本的 **Vitest 层单测**已由 R338-C 接入 CI：`.github/workflows/script-tests.yml` → job `script-tests-vitest`（`pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`，硬门）。

---

### 7.8 环境变量保留项与部署编排引用

> 本节说明 `LEGACY_ONLY` 类的环境变量语义、早期 `check-env-example` 为何只扫 `src/` 会漏判，以及新增的守卫错误码 `ENV-DEPLOY-REF-MISSING`。

#### 7.8.1 `LEGACY_ONLY` 的准确语义

- **不是「无用项」，而是「不被 `src/` 直接读取、但被 `deploy/`、`monitoring/`、**`deploy-scripts/`** 的 compose / k8s 编排消费」的变量；**禁止删除**。
- 在 `scripts/env-catalog.mjs` 中它是一个独立导出（`export const LEGACY_ONLY = [...]`），条目注「保留项：被 deploy/ 与 monitoring/ 的 compose 编排消费，非 src/ 直接读取」。`GROUPS`（本仓源码直接读取的变量）与 `LEGACY_ONLY`（编排层消费）**不可混为一谈**，否则 `generate-env-examples` 会把它们错标成源码变量。

#### 7.8.2 为什么早期 `check-env-example` 只扫 `src/` 会漏判

- 早期实现只遍历 `src/` 下的源码文件，`check-env-example` 看不到 `deploy/docker/docker-compose.prod.yml`、`monitoring/docker-compose.yml`、`docker-compose*.yml`、`k8s-auth-deployment.yaml` 中的 `${VAR}` 引用，因此「变量被部署编排消费」这一事实对门禁不可见。
- 根治口径：`check-env-example` 改为以「已使用」集合为 `usedBySource ∪ usedByDeployment`，即计算「未被源码直接引用的保留项」时，把编排层引用也计入「已使用」；输出时分开统计「ℹ .env.example 中有 N 个变量未被源码直接引用（其中 M 个被部署编排消费，属预期保留项）」。
- **R346-A 续修**：编排扫描目录由 2 个扩为 **3 个**（新增 `deploy-scripts/`）——
  即便集合语义已修好，扫描目录漏一个就等于「该目录整体失明」，
  `deploy-scripts/docker/docker-compose.v170.yml` 与 `deploy-scripts/cluster/docker-compose.cluster.yml`
  两份真实生产/集群编排此前完全不在门禁视野内。详见 §7.13。

#### 7.8.3 `ENV-DEPLOY-REF-MISSING` 错误码

- **含义**：某变量在编排层（`deploy/`、`monitoring/`、**`deploy-scripts/`**、`docker-compose*`、`k8s-auth-deployment.yaml`）出现 `${VAR}` 形式引用，但该变量**不在** `.env.example` 中时，判为 `ENV-DEPLOY-REF-MISSING` 并**以非 0 退出码报红**（与 `ENV-UNDECLARED` 区分开）。
- **触发条件**：运行 `node scripts/check-env-example.mjs` 时发现「编排引用但示例缺失」。
- **修法**：补进 `.env.example`（通过 `node scripts/generate-env-examples.mjs --write` 重生成），**不是**删编排引用。该守卫对当前仓库真实存在的所有编排变量必须为绿（如 `SESSION_SECRET`、`ALERTMANAGER_SMTP_HOST` 等）；若某变量是纯注入而非用户需配置，**同样逐条登记进 `scripts/env-catalog.mjs`** 并写明注入方与场景 —— 实现里**没有**白名单出口，**禁止**为让门禁变绿而删断言或加隐式豁免。
- **2026-12-28 R347-C 实测（R344-A + R346-A 落地后）**：`node scripts/check-env-example.mjs` → **exit 0**，`ENV-DEPLOY-REF-MISSING` 条目 **0 条**；编排扫描目录 **3 个**（`deploy` / `monitoring` / `deploy-scripts`）。完整口径见 §7.13。

### 7.9 裸数值解析守卫（`numeric-parse-guard`）

> 一览表第 **18** 行 ｜ 执行器门禁 id：`numeric-parse-guard` ｜ R341-C 收录（纳入默认安全子集）

#### 命令

```bash
node scripts/check-numeric-parse.mjs --json
# 等价：node scripts/run-quality-gates.mjs --only numeric-parse-guard
```

#### 期望结果

- **退出码 0**，stdout 为纯 JSON，核心字段：
  `ok: true` / `exitCode: 0` / `violations: []`；
  `scannedFiles` 与 `exempt` 条数随扫描根与豁免清单变动，**以当次实测为准**。
  **2026-12-28 R347-C 实测（R347-A 落地后）**：`scannedFiles: **199**` / `violations: **[]**` / `exempt: **5**`。
- `exempt[]` 列出**豁免**条目（每条含 `file` / `line` / `column` / `kind` / `excerpt` / `exemptReason`）—— 豁免项**不计失败**。
  2026-12-28 R347-C 实测 **5 条**，分布在 **5 个文件**：
  根树 3 条 —— `src/app/api/github/commits/route.ts`、`src/app/api/github/issues/route.ts`（解析上游 GitHub API 响应头 `x-ratelimit-reset`，非客户端入参）、
  `src/app/api/health/route.ts`（解析运维环境变量 `HEALTH_MEMORY_LIMIT_MB`）；
  前端树 2 条 —— `7zi-frontend/src/app/api/email/route.ts`、
  `7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts`（**R347-A 新增的逐项锚点豁免**）。
- 失败语义：**exit 1** = 命中未豁免的裸 `parseInt`/`parseFloat`（未走 `src/lib/api/pagination.ts` helper）→ 门禁红；**exit 2** = 参数错误 / 根目录不存在 → 门禁红；**exit 0** = 无未豁免命中。

> #### 口径状态（R347-C 实测，2026-12-28 21:0x）——**R347-A 已落地，本节已按落地结果校准**
>
> - **R347-A 把扫描根扩为两棵树**：`SCAN_TREES = [{ prefix: '', dirs: ['src/app/api','src/lib'] },
>   { prefix: '7zi-frontend/', dirs: ['src/app/api','src/lib'] }]`（`scripts/check-numeric-parse.mjs` 第 49–52 行）。
>   路径天然可区分（`src/...` vs `7zi-frontend/src/...`），豁免清单按整条路径精确匹配，**不会跨树同名文件误豁免**。
> - **R347-C 观测到的完整落地轨迹**（同一份脚本，20:24 → 21:0x 实测）：
>   `scannedFiles 141 / violations 0`（扩根前）→ `199 / 26`（扩根后、迁移未完）→ `199 / 19` → `199 / 12` → `199 / 2` → **`199 / 0`（绿）**。
>   → **扩根与迁移是同一次变更的两半**：只看首帧会误判为「R347-A 把门禁改红了」。
> - **前端 26 处裸解析已全部迁移**：`grep -rn "parseInt(\|parseFloat(" 7zi-frontend/src/app/api` → **3 处**（全部落在 2 条 `ALLOWLIST` 豁免项内）；
>   前端 helper `7zi-frontend/src/lib/api/pagination.ts` 已从死代码变为**实际在用**，并加入 `PAGINATION_LIBS`（helper 本体自动豁免，两棵树各一份）。
> - **⚠️ 行为变更提示**：helper 语义是 `Number()` 语义（`'10abc'` → **默认值**），
>   而原生 `parseInt('10abc')` → **10**。迁移会改变非法输入下的响应行为，属**有意的契约收紧**（非法输入不再静默变成 `10`）。
> - **⚠️ 本节数字以主管收口时的当次实测为准**：脚本仍在迭代（豁免清单会随迁移增删），本文记录的是 **2026-12-28 21:0x** 的实测值。

#### 常见假阳性与口径

- **扫描范围是「路由文件」不是全仓**：根树与前端子应用各自的 `src/app/api/**/route.ts` 与 `src/lib/**/route*.ts`，
  排除 `__tests__` / `*.test.*` / `*.spec.*`。业务组件里的 `parseInt` **不在本门禁范围**，别拿组件里的命中来判定这条门禁红了。
- **⚠️ 门禁绿 ≠ 数值解析已收敛**：本门禁只覆盖**路由文件**，
  组件 / hook / 工具函数里的裸解析**完全不在视野**；且扫描器是词法过滤（见下）。
- **白名单命中不是违规**：豁免项**只出现在 `exempt[]` 里**，`violations` 仍为空、退出码仍为 0。
  根树 3 条是 T997 逐项锚点豁免；前端树 2 条是 R347-A 新增的逐项锚点豁免。
- **扫描器是词法过滤、不是完整 AST**（脚本自述的已知局限）：模板字符串 `${…}` 插值代码会保留扫描；正则字面量含 `//` / `/*` 时可能误判；动态别名（`const p = parseInt; p(x)`）**不在检测范围**。因此「门禁绿」不等于「全仓没有裸解析」，只代表**当前规则集覆盖范围内**没有。
- **自动豁免文件清单会漂移**：`AUTO_EXEMPT_FILES`（T988/T993 已迁移路由）曾长期只增不减，
  R347-C 实测时**有 11 条**，其中 9 条已形同虚设（属 R345 审计指出的「清单漂移」）。
  - ✅ **R348-A 已把「漂移」变成机器可检测**（`--check-stale`，见下方「腐化豁免 (stale) 口径」）：
    R348-A 实测 **11/11 条全部腐化**（原因均为 `no-hits`），R347-C 的「只有 2 个含字面量」说法**已被更精确的口径取代**
    —— 词法层已剥离注释，故那 2 处注释里的字面量**不算命中**。
  - ✅ **R349-C 已清理完毕**：`AUTO_EXEMPT_FILES` **当前 0 条**（实测 `staleExemptionCount: 0` / `activeExemptions: []`），
    整文件自动豁免**已从清单中彻底移除** —— 「空白通行证」清零，守卫约束力恢复。

#### 腐化豁免 (stale) 口径（R348-A 新增能力 / R349-B 接入 CI / R349-C 完成清理）

> 一览表第 **18 行的附属子口径** ｜ **不计入 21 道门禁计数**（它是第 18 行 `numeric-parse-guard` 的延伸视角，
> 不是新的独立门禁条目；`scripts/run-quality-gates.mjs` 的 `GATES` 清单本轮未收录它）

##### 命令

```bash
node scripts/check-numeric-parse.mjs --check-stale          # CI 硬门：存在腐化**路径**豁免 → exit 非 0
node scripts/check-numeric-parse.mjs --check-anchor-stale   # CI 硬门：存在腐化**锚点**豁免 → exit 非 0
node scripts/check-numeric-parse.mjs --prune-stale           # 只打印建议删除清单，不落盘、不自动删
```

| 命令 | 检查对象 | 落地轮次 | 当前实测 |
|---|---|---|---|
| `--check-stale` | `AUTO_EXEMPT_FILES`（**整文件路径**豁免）的腐化 | R348-A | exit **0** / `staleExemptionCount: 0` |
| `--check-anchor-stale` | `ALLOWLIST`（**逐项锚点**豁免）的锚点失配 | R349-C | exit **0** / `staleAnchorCount: 0` / `activeAnchors: 5 条全部命中` |

##### 三种口径的关系（**这是最容易搞混的地方，务必分清**）

| 口径 | 命令 | 关注对象 | 当前实测（2026-12-29 R349-B 复测，C 路清理后） | 退出码 |
|---|---|---|---|---|
| **违规口径** | `--json` / `--check` / 无参数 | `violations[]` —— **未豁免**的裸解析 | `scannedFiles: 199` / `violations: []` / `exempt: 5` | **0** |
| **腐化口径（stale）** | `--check-stale` | `staleExemptions[]` —— **已失效**的豁免条目 | `staleExemptionCount: **0**` / `activeExemptions: []` | **0**（绿） |
| **建议口径** | `--prune-stale` | 同上，但只输出 `#` 注释行形式的删除建议 | 无腐化 → 无建议输出 | 0（只打印） |

- **默认行为不变（向后兼容）**：不带 `--check-stale` 时，**腐化只报告、不影响退出码**；
  `ok` 字段仍只由 `violations.length === 0` 决定，`staleExemptions` / `activeExemptions` / `staleExemptionCount`
  是**新增的旁路字段**。这保证既有门禁 `numeric-parse-guard`（走 `--json`）的退出码语义逐位不变。
- **「5 条豁免」与「腐化数」是两个不同的口径，不矛盾**：
  - `exempt: 5` = `ALLOWLIST` 里的**逐项锚点豁免**（每条对应一处真实存在的裸解析，且都写明了理由）；
  - `staleExemptionCount` = `AUTO_EXEMPT_FILES` 里的**整文件自动豁免**中**已失效**的条目数
    （每条对应一个文件，该文件当前**已无任何真实裸解析命中**，豁免已不承担作用 → 腐化）。
  - 两张清单**互不相交**，数字不可相加、也不可互相替代。
  - **当前实测（R349-B 2026-12-29 复测，C 路清理后）**：`exempt: 5` / `staleExemptionCount: **0**` /
    `staleAnchorCount: **0**` / `activeAnchors: **5** 条全部命中**。

##### 腐化原因的三种判定（`scripts/lib/guard-stale.mjs`，R348-A 落地）

| 原因 | 含义 |
|---|---|
| `file-missing` | 条目指向的文件在仓库里已不存在 |
| `not-scanned` | 文件还在，但已不在守卫的扫描范围内（搬家 / 改名 / 不再匹配 route 规则） |
| `no-hits` | 文件仍在扫描范围内，但**真实代码行**上已无任何命中（注释 / 字符串里的字面量不算命中） |

##### 腐化清单的历史与当前状态

| 时刻 | 状态 | 依据 |
|---|---|---|
| **R347-C（2026-12-28）** | `AUTO_EXEMPT_FILES` **11 条**，其中 9 条已形同虚设 | R347-C 实测 |
| **R348-A（2026-12-28）** | 实测 **11/11 条全部腐化**，原因**全部为 `no-hits`**；`activeExemptions: []`（没有任何一条豁免还在真正生效） | R348-A 实测 `--check-stale` → exit 1 |
| **R349-C（2026-12-29，本轮）** | ✅ **已清理完毕**：`AUTO_EXEMPT_FILES` **当前 0 条**；`staleExemptionCount: 0` / `activeExemptions: []` / `staleAnchorCount: 0` | R349-C 落地后，R349-B 复测 `--check-stale` → **exit 0** |

**R348-A 检出并由 R349-C 清理掉的 11 条腐化条目**（历史记录，留档备查）：

| # | 路径 | 腐化原因 |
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

> ⚠️ **清腐化是破坏性操作**：删掉一条 `AUTO_EXEMPT_FILES` 后，该文件若存在其它未豁免违规会**立刻判红**。
> 这 11 条删后**不会**立刻产生违规（这正是它们被判 `no-hits` 的前提）；
> 但删除仍须**人工裁定**，**禁止自动删除**（`--prune-stale` 只打印建议清单）。
> **执行者是 R349-C**（`scripts/**` 归 C 路）；**R349-B 未改** `scripts/check-numeric-parse.mjs`。
> ⚠️ **当前仍保留的 5 条豁免是 `ALLOWLIST` 的逐项锚点豁免**（每条含文件 + 锚点 + 具体理由），
> 它们**不是**腐化 —— R349-C 的锚点失配检测实测 `staleAnchorCount: 0`、`activeAnchors` **5 条**全部命中。

##### CI 接线（R349-B 落地，2026-12-29）

- **接线位置**：`.github/workflows/ci.yml` 新增独立 job `numeric-parse-stale`
  （`name: 守卫豁免腐化检查 (check-numeric-parse --check-stale)`），含**两个 step**：
  1. `node scripts/check-numeric-parse.mjs --check-stale` —— 路径豁免腐化（R348-A 能力）；
  2. `node scripts/check-numeric-parse.mjs --check-anchor-stale` —— 锚点豁免腐化（R349-C 能力）。
     **两个 step 都是硬门**：无 `continue-on-error`、无 `|| true`。
- **硬门语义**：**无 `continue-on-error`、无 `|| true`** → `--check-stale` 非 0 即 job 红。
- **零新增 continue-on-error** → **不需要**改仓库根的 `CI-GATE-REGISTRY.json`；
  `node scripts/ci/gate-registry-check.cjs` 实测仍为 `Registered: 36 / Unregistered: 0`、总 continue-on-error **36**。
- **✅ 当前状态：这道门禁是绿的** ——
  R349-C 清理完 11 条腐化豁免后，R349-B 复测
  `node scripts/check-numeric-parse.mjs --check-stale` → **exit 0**、
  `staleExemptionCount: 0` / `activeExemptions: []` / `staleAnchorCount: 0`；
  `node scripts/check-numeric-parse.mjs --check-anchor-stale` → **exit 0**、`staleAnchorCount: 0`。
- **口径沿革留档**（供追溯）：R349-B **接线当时**（C 路清理前）实测该命令 → **exit 1**、
  `staleExemptionCount: 11`。即「腐化存在时它就红，清理后它就绿」—— 门禁的两种状态都已实测到。

##### 锚点型腐化口径（`--check-anchor-stale`，R349-C 新增 / R349-B 接入 CI）

- **与 `--check-stale` 正交**：`--check-stale` 只管**路径型**腐化（`AUTO_EXEMPT_FILES` 整文件豁免失效）；
  `--check-anchor-stale` 只管**锚点型**腐化（`ALLOWLIST` 逐项锚点豁免的**锚点失配**）。
  两者互不干扰（已由 R349-C 的单测断言）。
- **接线位置**：`.github/workflows/ci.yml` 的 `numeric-parse-stale` job 内的**第二个 step**
  （不单开 job —— 两个开关跑同一个脚本、同一批文件，只是腐化维度不同）。
- **硬门语义**：**无 `continue-on-error`、无 `|| true`** → 非 0 即 job 红；**零新增** → `CI-GATE-REGISTRY.json` 无需改动。
- **退出码语义**：`0` = 无腐化锚点；`1` = 存在腐化锚点（`staleAnchorCount > 0`）；`2` = 参数错误 / 根目录不存在。
- **实测（2026-12-29）**：**exit 0**、`staleAnchorCount: 0`、`activeAnchors` **5 条全部命中**（`anchorHits` 均为 1）。
- **接线缘由**：R349-C 报告明确写了「`--check-anchor-stale` 尚未接入 CI workflow —— 本轮未改 `.github/**`（禁改范围）」，
  `.github/**` 属本路范围，故由本路接入。

##### 锚点腐化口径（**R350 增量** —— 「锚点失配 = 豁免失效 = 判腐化；默认仅报告不删」）

> 本小节是 R350-B 对 §7.9 的**增量口径补充**，把「锚点腐化」到底怎么判、
> 判了之后**会发生什么 / 不会发生什么**写死成可引用的口径。
> 与 R349-C 的「能力实现」、R349-B 的「接线」是三件不同的事，**不要混为一谈**。

###### 1. 一句话口径（最常被问的那条）

> **锚点失配 = 豁免失效 = 判腐化。**
> 判定**默认仅报告、不删除**：脚本只告诉你「哪条豁免名存实亡了」，
> **绝不自动删条目、绝不自动改代码、也绝不因为"看起来没用"就顺手清掉**。

**为什么「失配」就等于「腐化」** —— 因为 `ALLOWLIST` 的每一项都是**双键**豁免：
`{ file, anchor }`。真正生效的判定是「**命中行的 excerpt 包含 anchor**」
（`isAllowed()` 的口径，`scripts/check-numeric-parse.mjs` L335）。
于是只要 `anchor` 在真实代码里对不上，这一项就**不再豁免任何东西** ——
白名单条目还在、理由还写得漂亮，但守卫的约束力已经被悄悄稀释了。
**这种失配没有任何人会主动发现**，所以必须机器可检测。

###### 2. 两个方向、两种腐化原因（**后果不同，修法也不同**）

`scripts/lib/guard-stale.mjs` 的 `detectStaleAnchors()` 逐条独立判定，**先到先得**（每条只归因一个原因）：

| 判定顺序 | 原因 | 含义 | 后果 | 正确修法 |
|---|---|---|---|---|
| 1 | `file-missing` | 目标文件在仓库里已不存在 | 豁免彻底空转 | 文件是真被删/搬走了 → **删豁免条目**；文件是误删 → **恢复文件** |
| 2 | `not-scanned` | 文件还在，但已不在守卫的扫描范围内（搬家 / 改名 / 不再匹配 route 规则） | 豁免空转 | 先确认「这个文件该不该被守卫管」→ 该管就修扫描根，不该管就**删豁免条目** |
| 3 | `anchor-missing` | 文件还在，但**锚点文本在整份文件里找不到** | **豁免静默失效**（白名单还在，已不拦任何东西） | 代码改了、锚点没同步 → **同步锚点文本**（若新写法语义未变），或**删豁免条目 + 改用 helper** |
| 4 | `anchor-unused` | 锚点文本还在（可能只残留在**注释 / 字符串**里），但**没有任何真实命中行**包含它 | **豁免名存实亡** | 真实解析已迁走 → **删豁免条目**；解析只是挪了写法 → **同步锚点文本** |

> ⚠️ **`anchor-missing` 与 `anchor-unused` 的区别就在「整份文件里找得到吗」**：
> - 找**不到**（`anchor-missing`）→ 代码里那段解析已经**彻底不存在**了；
> - 找得到但**没有命中行用它**（`anchor-unused`）→ 那段字面量**只剩注释/字符串残骸**，
>   真实代码里已经没有这处解析了。
>
> 两者**都是腐化**，判红口径完全相同（`staleAnchorCount > 0` → exit 1）。
> 但**修法不同**：`anchor-missing` 更可能是「代码重构了、白名单没跟上」，
> `anchor-unused` 更可能是「解析迁走了、白名单该退休了」。

###### 3. 「默认仅报告不删」的确切含义（**这是本轮的核心承诺**）

| 场景 | 行为 | 出处 |
|---|---|---|
| 不带任何开关跑（`--json` / `--check` / 无参数） | 腐化**只出现在 JSON 的旁路字段**里（`staleAnchors` / `staleAnchorCount`），**不影响退出码**；`ok` 仍只由 `violations.length === 0` 决定 | `computeExitCode()`：只有显式传 `checkAnchorStale` 才叠加判红 |
| `--check-anchor-stale` | **判红**：存在腐化锚点 → 退出码 **1** | `computeExitCode()` L478 |
| `--prune-stale` | **只打印**建议清单（`#` 注释行），**不落盘、不自动删除** | `formatStaleLines()` / `USAGE` |
| 任何模式 | **绝不自动删 `ALLOWLIST` 条目**、**绝不自动改业务代码** | 脚本自述：「删白名单条目是破坏性操作（会让守卫突然对历史文件变红）」 |

> ⚠️ **为什么删豁免必须人工裁定**：
> 删掉一条 `ALLOWLIST` 条目后，如果那个文件**还有**其它未豁免的裸解析，
> 守卫会**立刻变红**（这正是该条豁免当初存在的原因）。
> 自动删除 = 拿「门禁变红」换「清单变干净」，是**把问题换个地方藏起来**，不是解决问题。
> → **只报告，由人裁定**。

###### 4. `anchorHits` 口径与 `isAllowed()` **完全一致**（避免两套口径打架）

- `anchorHits` = **命中行的 excerpt 包含该 anchor** 的行数。
- 这与 `isAllowed()`（`scripts/check-numeric-parse.mjs` L335）的判定**逐位一致**。
- **意义**：脚本报告的「失配」与「实际豁免是否生效」是**同一个事实**，
  不会出现「脚本说这条豁免坏了，但守卫其实还在用它」这种自相矛盾。
- **实测（2026-12-29 R350-B）**：`activeAnchors` **5 条**，`anchorHits` **全部为 1**
  —— 即 5 条逐项锚点豁免**各自**恰好命中 1 行，**无一条空转、无一条重复命中**。

###### 5. R349 → R350 门禁状态实测对照（数字全部来自实跑）

| 命令 | 落地轮次 | R349 状态（2026-12-29 复测） | **R350 状态（2026-12-29 R350-B 实跑）** | 退出码 |
|---|---|---|---|---|
| `node scripts/check-numeric-parse.mjs --check`（违规口径） | R347-A | exit 0、`scannedFiles: 199`、`violations: []`、`exempt: 5` | **exit 0**、`scannedFiles: **199**`、`violations: **[]**`、`exempt: **5**` | **0** |
| `node scripts/check-numeric-parse.mjs --check-stale`（路径型腐化） | R348-A | exit 0、`staleExemptionCount: 0`、`activeExemptions: []` | **exit 0**、`staleExemptionCount: **0**`、`activeExemptions: **[]**` | **0** |
| `node scripts/check-numeric-parse.mjs --check-anchor-stale`（锚点型腐化） | R349-C | exit 0、`staleAnchorCount: 0`（**但当时未接 CI**） | **exit 0**、`staleAnchorCount: **0**`、`activeAnchors: **5** 条（anchorHits 均 1）**、**已接入主 CI 硬门** | **0** |
| `node scripts/check-numeric-parse.mjs --prune-stale`（建议口径） | R348-A | 无腐化 → 无建议输出 | **无腐化 → 无建议输出**（实测输出「腐化条目数：0」） | **0**（只打印） |
| `node scripts/ci/gate-registry-check.cjs` | R339-C | `Registered: 36` / `Unregistered: 0` | **`Registered: 36` / `Unregistered: 0`**（总 continue-on-error **36**，**零新增**） | **0** |
| `node scripts/gen-docs-index.mjs --check` | R341-C | exit 0 | **exit 0** | **0** |
| `node scripts/run-quality-gates.mjs --only docs-index` | R341-C | PASS | **PASS** | **0** |

> ⚠️ **R350-B 的 CI 增量（2026-12-29）**：
> `.github/workflows/ci.yml` 新增**独立 job** `numeric-parse-anchor-stale`
> （`name: 锚点豁免腐化检查 (check-numeric-parse --check-anchor-stale)`），
> 执行 `node scripts/check-numeric-parse.mjs --check-anchor-stale` ——
> **硬门**：无 `continue-on-error`、无 `|| true`、无「自动 `--write`/`--prune-stale` 后提交」式兜底。
> 另接入 `summary` job 的 `needs` 与状态表格，并**新增进硬门判定条件**
> （类型检查 + 构建 + 文档索引一致性 + 守卫豁免腐化检查 + **锚点豁免腐化检查**）。
> **零新增 `continue-on-error`** → **不需要**改仓库根的 `CI-GATE-REGISTRY.json`。
>
> **⚠️ 与 R349-B 在制品的重复执行说明（须留档）**：
> R349-B 的未提交在制品已在 `numeric-parse-stale` job 内跑过一次 `--check-anchor-stale`。
> R350-B 之所以**仍单开一个独立 job**，是因为：
> (1) 让「锚点硬门」有**自己的归属**，红了就是锚点失配，不必去分辨路径型/锚点型；
> (2) R349-B 的接线目前仍是**未入库**的工作区在制品 —— 本 job **自成一体**，即使那批在制品被回退，锚点硬门依然在。
> 合并收口时是否保留其中一个，由**主管裁决**；**本轮未改** R349-B 的既有 job（未重写、未删除）。

> 📌 **本小节不改变任何既有口径**：21 道门禁计数不变（仍是 21 道，默认安全子集 17 道）；
> `--check-anchor-stale` 仍**不计入 21 道门禁计数**（它是第 18 行的附属子口径，见一览表「18·附」行）。

##### 遇到 stale 红时怎么办

1. 跑 `node scripts/check-numeric-parse.mjs --prune-stale` → 拿到建议删除清单（只打印，不落盘）。
2. 逐条人工裁定：该文件现在**真的**还有裸解析吗？
   - 有 → **不能删**：先修代码（迁到 `src/lib/api/pagination.ts` helper），修完再删条目。
   - 没有 → 可以删。
3. 删除后复跑 `node scripts/check-numeric-parse.mjs --check`（必须仍 **exit 0**、`violations: []`）
   与 `--check-stale`（目标 **exit 0**、`staleExemptionCount: 0`）。
4. **禁止**为了删豁免而把代码改坏；**禁止**为了让门禁变绿而放宽规则。

#### 出问题时怎么查

1. 读 `--json` 的 `violations[]`（含 `file` / `line` / `column` / `kind` / `excerpt`），定位到具体那一处裸解析。
2. 判断它到底是不是「客户端入参」：是 → 改用 `src/lib/api/pagination.ts` 的 helper（如 `parseBoundedIntParam`），并确认调用点有缺失/非法值的默认值语义；不是（解析上游响应头 / 环境变量）→ 走 `ALLOWLIST` 逐项锚点豁免，**每项必须写具体理由**（文件 + 锚点 + 为什么不适用 helper），禁止写泛泛的 `legacy`。
3. 改完复跑 `node scripts/check-numeric-parse.mjs --json` → `violations: []` 且退出码 0。

### 7.10 i18n key 静态审计（`i18n-keys-audit`）

> 一览表第 **19** 行 ｜ 执行器门禁 id：`i18n-keys-audit` ｜ R341-C 收录（纳入默认安全子集）

#### 命令

```bash
node scripts/check-i18n-keys.mjs
# 等价：node scripts/run-quality-gates.mjs --only i18n-keys-audit
```

#### 期望结果

- **退出码 0**，末行输出「**没有新增缺失 key。**」
- 2026-12-28 实测摘要：扫到 **232** 处 `t('…')` 字面量调用，`en.json` 里缺失 **39** 处；基线 `.github/i18n-missing-baseline.json` 记 **147** 条历史缺失，其中 **108** 条已不再缺失（可 `--update` 缩基线）。
- 失败语义：**退出码非 0** = 相对基线**新增**了缺失 i18n key → 门禁红；**exit 0** = 无新增缺失。
- 基线文件：`.github/i18n-missing-baseline.json`（`count` + `entries[]`，`entries` 形如 `src/components/dashboard/RoomCreateModal.tsx|allowGuests`）。

#### 常见假阳性与口径

- **只看「新增」，不看「全量」**：基线内的历史缺失**只打印、不计失败**（属既有技术债，集中在 dashboard / rooms / multimodal 那一批）。看到脚本输出一长串缺失 key **不等于门禁红** —— 判定看的是**退出码**。
- **`--all` 不是门禁形态**：`--all` 只打印全量缺失、**不判失败**；`--update` 会**改写基线文件**（写操作）—— 收口复核时**不要**随手跑 `--update`，否则会掩盖真实新增缺失。
- **扫描语言口径**：以 `src/i18n/messages/en.json` 为基准语言（`BASE='en'`），比对语言集为 `de/en/es/fr/ja/ko/zh`；只扫 `src/` 下的 `.ts/.tsx`（排除 `__tests__` 与 `*.test.*`/`*.spec.*`）。
- **命名空间漂移是本门禁的真正目标**：`useTranslations('nav')` 里要 `nav.siteNameShort`、而 catalog 里实际是 `common.siteNameShort` 这类「命名空间与 key 归属不一致」，单测常因 mock 掉 `useTranslations` 而假绿 —— 所以本门禁**不能**用「已有单测」来替代。

#### 出问题时怎么查

1. 看脚本输出里「**新增缺失**」段落（不是「基线里有 N 条已经不再缺失」那段），逐条拿到 `文件|key`。
2. 在 `src/i18n/messages/en.json` 里确认该 key 是否存在但**挂错命名空间**（最常见）→ 改组件里的 key 路径，或改 catalog 归属；确实不存在 → 补进 `en.json`（及其余语言）。
3. 修完复跑 `node scripts/check-i18n-keys.mjs` → 末行回到「没有新增缺失 key。」且退出码 0。

### 7.11 next/image 加载属性守卫（`image-loading-guard`）

> 一览表第 **20** 行 ｜ 执行器门禁 id：`image-loading-guard` ｜ R341-C 收录（纳入默认安全子集）

#### 命令

```bash
node scripts/check-image-loading.mjs
# 等价：node scripts/run-quality-gates.mjs --only image-loading-guard
```

#### 期望结果

- **退出码 0**，末行输出 `checked=33 failures=0`，前面逐文件逐标签打印 `OK   <file>: <Image …>`。
- **覆盖面（R343-C 起从「固定 10 文件」升级为「自动发现全仓用点」）**：
  - 守卫调用 `discoverImageFiles(root)` 遍历 `src/**` 与 `7zi-frontend/src/**`（`.tsx`/`.jsx`），
    命中「真正 `import` 了 `next/image`」或「出现 `<Image>` 标签」的文件；
    跳过 `node_modules` / `.next` / `dist` / `build` / `coverage` 等目录。
  - 2026-12-28 R347-C 实测：全仓 `next/image` 导入文件 **26 个**、`<Image>` 标签 **33 个**；
    旧口径只查 10 个文件 / 10 个标签 —— **覆盖面从约 1/3 提升到全量**。
  - **扫描根常量**：`SCAN_ROOTS = ['src', '7zi-frontend/src']`（`scripts/check-image-loading.mjs` 第 32 行）。
  - **`FILES` 常量（9 条）= 附加清单，不是覆盖面**（`scripts/check-image-loading.mjs` 第 29 行）：
    R345 审计曾指出「`FILES` 9 条 vs 自动发现 26 → 覆盖率仅 34.6%」，该结论**已过时** ——
    `FILES` **早已降级为「附加清单」**，运行时与自动发现结果**合并去重**：
    `files = [...new Set([...discovered, ...FILES])].sort()`（脚本第 342–344 行）。
    R347-C 实测：`discovered = 26` / `FILES = 9` / **合并去重后 = 26**，
    且 `FILES` 的 9 条**全部**已包含在自动发现结果里（`FILES` 中不在 discovered 的 = **0 条**）——
    即 `FILES` 目前**不额外增加任何覆盖面**，只作历史检查点对照。
    **结论**：本门禁的真实覆盖面 = **自动发现的 26 个文件 / 33 个标签**；
    R345 建议的「把 `FILES` 更新成 26 条」**本轮不落地**（会退化成手工维护清单，与自动发现重复），
    但「`FILES` 是附加清单」这一事实**已在本节写明**。
  - 显式覆盖入口：`node scripts/check-image-loading.mjs --files=a.tsx,b.tsx`（只跑指定文件，不做自动发现）。
- 失败语义：**exit 1** = 命中文件里的 `<Image>` 标签缺 `alt` / `width`+`height` / `loading="lazy"` / `decoding="async"` / `sizes` → 门禁红；**exit 0** = `checked>0` 且 `failures=0`。
- 规则豁免项（**不是**放松规则，是「这条规则本就不适用」）：
  - `priority` 首屏图豁免 lazy / decoding / sizes 三项，**不豁免** `alt`；
  - `fill` 标签豁免 `width`/`height`（`fill` 与 `width/height` 互斥）；
  - `unoptimized` 标签豁免 `sizes`（不走优化器，不生成 srcset 变体，`sizes` 无实际意义）。
- 2026-12-28 实测：自动发现暴露出的 **19 处真实缺失**已在 R343-C 全部补齐
  （`MemberCard` ×2、`ParticipantList` ×2、`RoomParticipantList` ×2、`MeetingRoom` ×2、
  `TaskBoard`、`TaskBoardSearch`、`TaskCardMobile`、`SearchFilter`、`UserProfile`、
  `AvatarUpload`、`shared/ui`、`OptimizedImage`、`LazyLoadImage`、`ImageUploader`、
  `7zi-frontend/src/components/ui/LazyImage`），**待裁决缺陷清单：0 条**。

#### 常见假阳性与口径

- **`priority` 首屏图豁免 lazy / decoding / sizes 三项**，但**不豁免** `alt`；带 `fill` 的标签豁免 `width`/`height`（`fill` 与 `width/height` 互斥，同时写反而是错）。本门禁的判定逻辑在 `analyzeImageTag()` 里，改之前先读它。
- **`sizes` 必须与 `width` 对齐**：脚本按 `sizes` 字符串里**是否含 `"{width}px"`** 来判，不是「有 sizes 就算过」—— 只写 `sizes="100vw"` 而 `width={80}` 仍会报 `missing sizes="80px"`。
- **动态尺寸算「已声明」**：`width={pixelSize}` / `width={w || 640}` 视为已声明尺寸 —— 静态守卫无法求值动态表达式，其有效性由 TS 类型与运行时保证（历史口径要求字面量数字，会把合法的动态尺寸误报为缺陷）。
- **`sizes` 与 `width` 不一致但合法**：流体布局（`sizes` 用 `vw`/`%` 且 `className` 含 `w-full` 等响应式宽度类）视为对齐通过。
- **文档代码块豁免**：模板字符串（design-system 规范页里的 ``<Image … />`` 示例）不是真实 JSX 用点，**不计入** `checked`。
- **失败计数是「标签数」不是「文件数」**：`failures` 统计有问题的 `<Image>` 标签个数，一个文件里多个标签会多次计入。

#### 出问题时怎么查

1. 脚本逐条打印 `FAIL <file>: <Image …> → missing alt / missing width/height (CLS risk) / missing loading="lazy" … / missing decoding="async" / missing sizes="80px"…`，按标签逐个补属性。
2. 补 `sizes` 时按 `width` 的像素值写（如 `width={80}` → `sizes="80px"`），首屏关键图改用 `priority` 而不是硬塞 lazy；`unoptimized` 图片不必写 `sizes`。
3. 改完复跑 → `checked=33 failures=0`、退出码 0。

### 7.12 PWA 资产校验（`pwa-validation`）

> 一览表第 **21** 行 ｜ 执行器门禁 id：`pwa-validation` ｜ R341-C 收录（纳入默认安全子集）

#### 命令

```bash
node scripts/validate-pwa.js
# 等价：node scripts/run-quality-gates.mjs --only pwa-validation
```

#### 期望结果

- **退出码 0**，报告末段输出 `TOTAL: 19/19 checks passed` 与「🎉 All PWA validation checks passed!」。
- 2026-12-28 实测分组结果（**19 项**全过）：
  `MANIFEST 4/4`（manifest 存在 / 合法 JSON / 必需字段 / 有 icons）、
  `SERVICEWORKER 4/4`（存在 / `addEventListener('install'` / `activate` / `fetch`）、
  `ICONS 5/5`（favicon / apple-touch-icon / 192x192 / 512x512 / maskable）、
  `OFFLINE 1/1`（离线页存在）、`COMPONENTS 2/2`（`ServiceWorkerRegistration` / `PWAInstallPrompt`）、
  `METATAGS 3/3`（`theme-color` / `apple-mobile-web-app-capable` / manifest link）。
- 失败语义：**exit 1** = manifest / service worker / icons / offline 页 / PWA 组件 / meta 标签**任一必需检查项缺失** → 门禁红；**exit 0** = 全部必需项通过。

#### 常见假阳性与口径

- **只看必需项、不看浏览器兼容性**：脚本尾部那段「Browser PWA Support Information」（Chrome/Edge 全支持、Safari 有限支持、**生产环境需要 HTTPS**）是**提示文本**，不参与判定；**不要**因为 Safari「limited support」就认为门禁该红。
- **它只校验仓库内的静态资产**：manifest / `public/sw.js` / icons / 离线页 / PWA 组件 / meta 标签 —— **不启动服务、不跑 Lighthouse**（Lighthouse 由独立的 `performance-audit.yml` workflow 承担，见 §8 豁免清单）。
- **`ServiceWorkerRegistration` / `PWAInstallPrompt` 是按文件名/组件名匹配的**：删改组件文件或改导出名会让这一项直接红，别以为是「误报」。

#### 出问题时怎么查

1. 报告是分组的（MANIFEST / SERVICEWORKER / ICONS / OFFLINE / COMPONENTS / METATAGS），先看哪一组是 `x/y` 未通过。
2. 按组定位：`MANIFEST` → 查 `public/manifest.json` 的 `name`/`short_name`/`start_url`/`display`/`background_color`/`theme_color`/`icons`；`SERVICEWORKER` → 查 `public/sw.js` 是否注册了 `install`/`activate`/`fetch` 三个监听；`ICONS` → 查 `public/` 下 192/512/maskable 图标是否齐全；`OFFLINE` → 查 `src/app/offline/page.tsx`；`COMPONENTS` → 查两个 PWA 组件是否还在仓内；`METATAGS` → 查 `src/app/layout.tsx` 的 meta。
3. 修完复跑 → `TOTAL: 19/19 checks passed`、退出码 0。

### 7.13 部署编排层环境变量引用守卫（`ENV-DEPLOY-REF-MISSING`）

> 一览表第 **7** 行的**加强子语义**（同一道门禁 `env-example-consistency`，错误码独立）。
> ⚠️ **本节口径状态：R344-A + R346-A 已落地，按实现实测校准**（2026-12-28，R347-C 实测复核）。
> 当前仓库实测状态（2026-12-28）：`node scripts/check-env-example.mjs` → **exit 0**，
> 输出已是**分开统计**口径「ℹ .env.example 中有 **53** 个变量未被源码直接引用（其中 **36** 个被部署编排消费，属预期保留项）」，
> `ENV-DEPLOY-REF-MISSING` 错误码**已实装**（`scripts/check-env-example.mjs` 第 120 行定义常量、第 194 行输出条目）。
> R342-C 报告里记录的「尚未出现分开统计 / 尚未出现错误码 / 守卫代码层面尚未落地」**已过时**，
> R344-C 报告里记录的「`deploy-scripts/**` 不在扫描目录」**亦已过时（R346-A 已修复）**，本节以实现为准。

#### 错误码语义

| 错误码 | 触发条件 | 语义 | 与其它码的区别 |
| ------ | -------- | ---- | -------------- |
| `ENV-DEPLOY-REF-MISSING` | 编排层文件里出现 `${VAR}` 引用，但 `VAR` **不在** `.env.example` 中 | 「**编排要用的变量，示例文件里没登记**」→ **非 0 退出码报红** | 与 `ENV-UNDECLARED`（源码直接引用但未登记 env-catalog）**区分开**，两者是不同来源的缺口 |
| `ENV-UNDECLARED` | 源码直接引用了某变量，但它**没登记到** `scripts/env-catalog.mjs` | 「catalog 侧缺项」 | 修法是登记 catalog，不是补示例 |

- **判定集合口径**：`usedBySource ∪ usedByDeployment` —— 「已使用」= **源码直接引用** ∪ **部署编排引用**。
  计算「未被源码直接引用的保留项」时，**编排层引用也计入「已使用」**（这是 §7.8.2 的根治口径）。
- **输出分开统计**（R344-A 落地后的实测形态）：
  `ℹ .env.example 中有 N 个变量未被源码直接引用（其中 M 个被部署编排消费，属预期保留项）`
  —— N 与 M 必须**分别**给出，不能合成一个数。
  2026-12-28 R347-C 实测：**N=53、M=36**（R342-C 的「N=22、无 M」、R344-A 的「N=41、M=24」均为旧口径，已过时；
  N/M 增长源于 R346-A 扩容编排扫描目录后新增的编排消费变量）。
- **编排层变量无白名单**：`scripts/check-env-example.mjs` 顶部已写明「编排层变量**没有**白名单」——
  「已登记 → 不放行」只依赖 `scripts/env-catalog.mjs`，**缺失即红**，不存在任何豁免名单。
  > 📌 **`DEPLOY_INJECT_ONLY_WHITELIST` 已在 R344-A 删除**：该常量与引用它的分支被整段移除，
  > 取而代之的是「纯注入变量也必须逐条登记进 catalog」的强制口径。
  > `scripts/check-env-example.test.mjs` 第 309 行有一条**反向断言**（断言被测脚本源码**不含** `DEPLOY_INJECT_ONLY_WHITELIST` 字符串），
  > 从测试层把「白名单不得复活」固化下来。

#### 扫描范围

编排层扫描目标（YAML / compose 文件），由 `collectDeploymentFiles(root)` 决定：

- `deploy/**/*.yml`、`deploy/**/*.yaml`
- `monitoring/**/*.yml`、`monitoring/**/*.yaml`
- **`deploy-scripts/**/*.yml`、`deploy-scripts/**/*.yaml`**（**R346-A 新增**）
- 仓库根 + `deploy/` + `monitoring/` + **`deploy-scripts/`** 下的 `docker-compose*.yml`
- `k8s-auth-deployment.yaml`（仓库根）

> 📌 **扫描目录共 3 个**：`DEPLOY_SCAN_DIRS = ['deploy', 'monitoring', 'deploy-scripts']`
> （`scripts/env-scan.mjs` 第 65 行，R346-A 落地）。递归只收 `.yml` / `.yaml` ——
> `deploy-scripts/Dockerfile.templates/**`、`deploy-scripts/scripts/*.sh` **不收**
> （Dockerfile / shell 里的 `${VAR:-default}` 是脚本局部变量，不是用户需配置的环境变量，纳入会制造误报）。

> 2026-12-28 R347-C 实测：命中编排文件 **33 个**、编排引用 **102 处**、去重变量名 **49 个**
> （R344-A 口径的「30 个 / 64 处 / 33 个」为旧数字，已过时；增量来自 `deploy-scripts/**`）。
> ⚠️ **仍然存在的覆盖缺口（实测，未修）**：`7zi-frontend/docker-compose.prod.yml`、
> `config/rate-limit.yaml`、`docs/ALERT_RULES.yaml`、`.github/workflows/**`（含 `7zi-frontend/.github/workflows*/**`）
> 等**不在** `DEPLOY_SCAN_DIRS` 内，因此其中的 `${VAR}` 引用**不参与**门禁判定。
> R347-C 实测：仓库内带变量引用的 YAML **18 个**，其中被扫 **6 个**、未扫 **12 个**（覆盖率 **33.3%**）。
> 详见 `docs/reports/2026-12-28-R344-C-guard-coverage-audit.md` 的「编排层扫描覆盖面缺口」一节
> （该文记录的「21 个带变量引用的 YAML 中仅 8 个被扫 = 38.1%」是 R344-A 时的旧数字）。
>
> **⚠️ 有意保留的盲区 —— `env_file` 隐式注入**：compose 的 `env_file:` 段**不写变量名**，
> 例如 `deploy-scripts/docker/docker-compose.v170.yml:60`、`deploy-scripts/cluster/docker-compose.cluster.yml:36 / 93 / 150`
> （均指向 `../../.env.production`）。这类注入**无法**被 `${VAR}` 形态的扫描发现，
> 因此其变量**不参与** `ENV-DEPLOY-REF-MISSING` 判定。
> **这是有意保留的盲区，不是待修缺陷**：脚本设计上**绝不读取真实值文件**，
> 要覆盖 `env_file` 就必须打开 `.env.production` 的真实内容，那会破坏「守卫不碰密钥」这条硬约束。
> **责任归属**：凡由 `env_file` 注入的变量，须由运维侧**同样登记进 `scripts/env-catalog.mjs`**，
> 否则示例文件里不会有它 —— 这类缺口**门禁不会报红**，需要人工把关。

**解析两种引用形态**：

| 形态 | 例子 | 取值 |
| ---- | ---- | ---- |
| 变量插值 | `${VAR}` / `${VAR:-default}` / `${VAR-default}` | 取**变量名本身** `VAR`；**默认值部分不算变量名** |
| compose `environment:` 列表项 | `- NAME=` | 取 `NAME` |

**必须排除**：

- **注释行**中的引用（行首 `#` 或行内 ` #` 之后的内容）—— 注释里的 `${VAR}` **不是**引用。
- **真实值文件**：`.env` / `.env.production` / `.env.secrets` / `.env.test` 等**绝不读取**（脚本只提示「本地存在真实值文件」）。

#### 常见假阳性与口径

- **注释里的 `${VAR}` 不算引用**：compose / k8s YAML 里大量被注释掉的旧配置，只要在 `#` 之后就不应触发 `ENV-DEPLOY-REF-MISSING`；反过来，**行尾注释之前的真实引用**仍要计入 —— 判定的是「行首 `#`」与「行内 ` #` 之后」两处。
- **默认值不是变量名**：`${VAR:-default}` 只取 `VAR`；把 `default` 当变量名去 `.env.example` 里找会**假报缺失**。
- **`LEGACY_ONLY` ≠ 无用项**：`scripts/env-catalog.mjs` 的 `LEGACY_ONLY` 是「**不被 `src/` 直接读取、但被 `deploy/` / `monitoring/` 编排消费**」的变量，**禁止删除**；`GROUPS`（源码直接读取）与 `LEGACY_ONLY`（编排层消费）**不可混为一谈**，否则生成器会把它们错标成源码变量。
- **「编排引用但示例缺失」的正确修法是补示例，不是删编排引用**：先登记 `scripts/env-catalog.mjs` → `node scripts/generate-env-examples.mjs --write` 重生成 → 复跑校验。确属「纯注入、用户无需配置」的变量，**必须逐条登记进 catalog 并写明注入方与场景** —— **禁止**为了让门禁变绿而删断言、加隐式白名单，或引入「白名单常量」这种实现里并不存在的出口。
- **仓库真实存在的编排变量必须全绿**：至少覆盖 `SESSION_SECRET`（`deploy/docker/docker-compose.prod.yml`）、`ALERTMANAGER_SMTP_HOST`（`monitoring/docker-compose.yml`）、`ALERTMANAGER_SMTP_FROM` / `ALERTMANAGER_SMTP_USERNAME` / `ALERTMANAGER_SMTP_PASSWORD`、`ALERTMANAGER_WEBHOOK_URL`（`monitoring/`）。
  2026-12-28 R347-C 实测（R344-A + R346-A 落地后）：**36 个「仅被编排消费、源码不直接引用」的变量**已全部登记进 `scripts/env-catalog.mjs`
  （R344-A 的 24 个 + R346-A 新增 12 个：`ALERT_EMAIL_ENABLED` / `ALERT_SLACK_ENABLED` / `ALERT_SLACK_WEBHOOK` /
  `APP1_PORT` / `APP2_PORT` / `APP3_PORT` / `APP_PORT` / `HTTPS_PORT` / `HTTP_PORT` /
  `REDIS_MASTER_PORT` / `REDIS_REPLICA1_PORT` / `REDIS_REPLICA2_PORT`，
  消费点见 `deploy-scripts/docker/docker-compose.v170.yml` 与 `deploy-scripts/cluster/docker-compose.cluster.yml`），
  `node scripts/check-env-example.mjs` → **exit 0**、`ENV-DEPLOY-REF-MISSING` 条目 **0 条**。

#### 出问题时怎么查

1. 跑 `node scripts/check-env-example.mjs`，看输出里是否出现 `ENV-DEPLOY-REF-MISSING` 条目（含**变量名 + 编排文件路径 + 行号**）以及「其中 M 个被部署编排消费」的分开统计。
2. 定位到编排文件的具体那一行，确认它**不是注释**、**不是默认值里的字面量**。
3. 修法（**R344-A 后只有一条路**）：
   - **登记进 `scripts/env-catalog.mjs`** → `node scripts/generate-env-examples.mjs --write` → 复跑 `node scripts/check-env-example.mjs`。
   - 若该变量确属「纯 CI 注入、用户永远无需配置」（如 `BUILD_DATE` / `GIT_COMMIT` / `VERSION`），
     **同样必须逐条登记进 catalog**并在说明里写清「谁在什么场景注入它」。
     ⚠️ 当前实现**没有**白名单常量这个出口 —— 任何「加白名单」的写法都与实现不符（`scripts/check-env-example.mjs` 顶部已注明）。
4. **不要**删编排引用来消错（那会让部署静默缺变量）。

## 8️⃣ 统一门禁执行器（`scripts/run-quality-gates.mjs`）

> **R337-C 新增。** 前面 15 道门禁此前**没有统一入口** —— 每次收口要手工逐条敲 15 个命令，口径还散落在正文各处，容易漏跑、口径漂移。本节说明统一执行器的用法；它是**入口收敛**，不改变任何门禁的判定口径与实测数字。
>
> 📌 **计数已对齐（R342-C，2026-12-28）**：执行器 `GATES` 清单现为 **21 项**，其中 **17 项**属默认安全子集（`default: true`）、**4 项**需 `--all`（`type-check` / `unit-tests` / `bundle-size` / `zero-direct-test`）。本节以下的数字均为该口径。

### 一览表 ↔ 执行器门禁 id 对照（R342-C 新增）

| 一览表行 | 执行器门禁 id | 默认子集 | 本手册章节 |
| -------- | ------------ | -------- | ---------- |
| 1 | `type-check` | ✗（需 `--all`） | §1️⃣ |
| 2 | `circular-deps` | ✓ | §2️⃣ |
| 3 | `lint` | ✓ | §3️⃣ |
| 4 | `unit-tests` | ✗（需 `--all`） | §4️⃣ |
| 5 | `bundle-size` | ✗（需 `--all`） | §5️⃣ |
| 6 | `zero-direct-test` | ✗（需 `--all`） | §6️⃣ |
| 7 | `env-example-consistency` | ✓ | §7.1 / §7.13 |
| 8 | `openapi-sync` | ✓ | §7.2 |
| 9 | `openapi-lint` | ✓ | §7.2 |
| 10 | `openapi-paths-generator` | ✓ | §7.2 |
| 11 | `ci-gate-registry` | ✓ | §7.3 |
| 12 | `docs-index` | ✓ | §7.4 / 附 |
| 13 | `api-test-coverage` | ✓ | §7.5 |
| 14 | `script-units-node` | ✓ | §7.6 |
| 15 | `env-doc-table` | ✓ | §7.7 |
| 16 | `env-examples-generated` | ✓ | §7.1「三门禁联动流程」 |
| 17 | `script-units-vitest` | ✓ | §7.6 / §7.7 |
| 18 | `numeric-parse-guard` | ✓ | §7.9 |
| 19 | `i18n-keys-audit` | ✓ | §7.10 |
| 20 | `image-loading-guard` | ✓ | §7.11 |
| 21 | `pwa-validation` | ✓ | §7.12 |

> 「默认子集」列合计 **17 个 ✓**、**4 个 ✗** = 执行器 `GATES` 清单 **21 项**。
> 口径自检命令：`node scripts/run-quality-gates.mjs --list`（看清单条数）与 `node scripts/run-quality-gates.mjs --list --json`（机器可读）。

### 命令与参数

```bash
node scripts/run-quality-gates.mjs                # 默认跑「安全子集」（推荐入口）
node scripts/run-quality-gates.mjs --all          # 跑全部门禁（含需构建 / 大内存 / 需人工的）
node scripts/run-quality-gates.mjs --only a,b,c   # 只跑指定门禁（逗号分隔）
node scripts/run-quality-gates.mjs --list         # 只列清单（id / 标题 / 默认与否 / 跳过原因），不执行
node scripts/run-quality-gates.mjs --json         # 机器可读汇总（stdout 为纯 JSON）
node scripts/run-quality-gates.mjs --timeout 120  # 全局超时覆盖（秒）
node scripts/run-quality-gates.mjs --help
```

| 参数 | 含义 |
| ---- | ---- |
| （无） | 跑默认「安全子集」：所有**不依赖构建产物、不吃大内存**的门禁（当前 **17 道**） |
| `--all` | 跑全部门禁（当前 **21 条清单项**，含被跳过项） |
| `--only <id[,id]>` | 只跑指定 `id`；未知 `id` → **exit 2** |
| `--list` | 只列清单不执行；与 `--json` 同用时输出 JSON 清单 |
| `--json` | stdout 输出纯 JSON 汇总（`total/passed/failed/skipped/ok/results[]`） |
| `--timeout <秒>` | 覆盖所有门禁的默认超时（正整数） |

### 退出码

| 退出码 | 含义 |
| ------ | ---- |
| `0` | 全部通过（**被跳过的门禁不算失败**，但会在输出里明确标注 SKIP + 原因） |
| `1` | 至少一道门禁失败或超时 |
| `2` | 参数错误（未知参数、未知 gate id、非法 `--timeout`、缺 `--only` 值） |

### 清单结构

清单是**声明式**的（`GATES` 数组），每项包含：

| 字段 | 说明 |
| ---- | ---- |
| `id` | 机器可读标识（如 `openapi-lint`），`--only` 用它 |
| `title` | 中文标题 |
| `section` | 追溯到本手册的章节（§1️⃣…§7.7） |
| `argv` | 命令参数数组（**不用 shell**，避免引号/转义问题） |
| `expectExit` | 期望退出码（默认 0） |
| `timeout` | 单道门禁的独立超时（秒） |
| `requires` | `none` / `build` / `memory` / `manual` —— 外部环境要求 |
| `default` | 是否纳入默认安全子集 |
| `skipReason` | 被跳过时的**原因说明**（不得假装通过） |
| `failSemantics` | 该门禁的**失败语义**（什么退出码代表什么失败）；R341-C 起新增，缺失时 `--list` 也会提示 |

### 关键口径

- **单道失败不中断其余**：所有门禁依次跑完，最后统一汇总；有失败则退出码 1。
- **每道门禁独立超时**：超时按**失败**计入并标注「超时（>Ns）」，不会拖死整轮。子进程以 `detached: true` 启动，超时**整组 kill**（vitest / tsc 会 fork 子进程）。
- **node:test 层与 Vitest 层是两条独立门禁**（`script-units-node` / `script-units-vitest`）：
  - `script-units-node` 用**显式文件清单**（`node --test <file...>`），**绝不用 `scripts/*.test.mjs` 通配符** —— 通配符会把 Vitest 用例（`gen-env-doc-table.test.mjs`，用的是 `describe/it`）卷进来，在 node:test 下抛 `TypeError: Cannot read properties of undefined (reading 'config')` 而**假红**。
  - `script-units-vitest` 必须用 `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs`（等价 `npx vitest run ...`）。
  - 该约束由 `scripts/run-quality-gates.test.mjs` 的回归断言守住（Vitest 文件不得出现在 node:test 门禁命令里）。
- **统一执行器与磁盘实测同源（单点事实源）**：`scripts/run-quality-gates.mjs` 的 `NODE_TEST_FILES` / `VITEST_FILES` 与 `scripts/ci/run-script-tests.cjs` 的**磁盘实测分层**口径一致 —— CI 跑什么，本地执行器就跑什么，两边结论对得上。新增脚本单测时：
  - node:test 用例 → 无需改清单（`run-script-tests.cjs` 自动按 import 实测纳入），但**要**登记进 `scripts/run-quality-gates.mjs` 的 `NODE_TEST_FILES`；
  - Vitest 用例 → **两处都要登记**：`scripts/run-quality-gates.mjs` 的 `VITEST_FILES` + `.github/workflows/script-tests.yml` 的 `VITEST_TEST_FILES`。
  - **都不要改成通配符**。
- **CI 执行位置**：node:test 层由 `.github/workflows/ci.yml` 的 `script-tests` job 执行（`node scripts/ci/run-script-tests.cjs`）；Vitest 层由 `.github/workflows/script-tests.yml` 的 `script-tests-vitest` job 执行（`pnpm exec vitest run ...`）。两者都是**硬门**（无 `continue-on-error`、无 `|| true`）。详见 §7.6。
- **「已写但没人跑」不允许静默发生（R341-C）**：仓内凡**未收录**为门禁的检查器，必须在 `scripts/run-quality-gates.mjs` 的 `UNREGISTERED_CHECKER_RATIONALE` 里**逐一写明豁免理由**；`--list` 会把豁免清单（当前 **17 个**）打印出来。新增检查器脚本时，请同步决定「收录为门禁」还是「写豁免理由」，**二者必居其一**。详见 §7.9–§7.12 新收录的 4 道门禁。
- **文档与执行器的计数必须一致（R342-C）**：本手册「一览表」的 **21 行** ↔ 执行器 `GATES` 的 **21 项**，映射见上文「一览表 ↔ 执行器门禁 id 对照」。**改动任一侧都要同步另一侧**，并在报告里贴 `node scripts/run-quality-gates.mjs --list` 的实测计数 —— 避免再出现「文档写 15 道、执行器跑 21 道」的静默漂移。

### 默认跳过的门禁及原因

| 门禁 id | requires | 跳过原因 |
| -------- | -------- | -------- |
| `type-check` | `memory` | 全量 `tsc --noEmit` 在本机 7.8GiB 内存下有 **OOM 风险**（R267-D 已证）；请带 `NODE_OPTIONS=--max-old-space-size=8192` 手工跑 |
| `unit-tests` | `memory` | 全量 `vitest run` 同样吃大内存；请分片 `npx vitest run <dir>` 手工跑 |
| `bundle-size` | `build` | 需要先 `npm run build` 产出 `.next/build-manifest.json`；**执行器不代跑构建**（缺产物会报「Chunks exist but no eager chunks were collected」假红） |
| `zero-direct-test` | `manual` | 仓库内**无自动化脚本**，v3 口径需按 §6.1 规则现场重扫 |

> `--all`（以及显式 `--only <memory 类 id>`）会**尝试**跑 `memory` 类门禁（`type-check` / `unit-tests`），OOM / 被 kill 会**如实计入失败**；`build` / `manual` 类在任何模式下都跳过并写明原因。

### 已知限制

- 执行器**不负责** `npm run build`、不负责内存参数调优 —— 这些仍需人工按上文命令跑。
- `lint` / `circular-deps` 单道耗时较长（本机实测约 3 分钟量级），默认子集整轮约 5–8 分钟。
- 退出码语义只区分「全过 / 有失败 / 参数错」，不区分失败类型（门禁级失败原因见失败摘要）。

---

## 附：文档自动清单门禁（docs/INDEX.md）

```bash
node scripts/gen-docs-index.mjs --check   # 校验：自动区块与磁盘一致，不一致退出码 1
node scripts/gen-docs-index.mjs --write   # 写入（新增/删除 docs 下文档后执行）
```

- 增删 `docs/` 下文档必须重跑 `--write` 再 `--check`；手工区（导航、最新更新）不在脚本覆盖范围，改完仍要人工核对。
- 本手册（`docs/QUALITY-GATES.md`）已纳入自动清单根目录条目（由 `--write` 生成）。
- ✅ **R349-B 起该门禁已是主 CI 硬门**：`.github/workflows/ci.yml` 的 `docs-index` job 执行
  `node scripts/gen-docs-index.mjs --check`，**无 `continue-on-error`、无 `|| true`** → 漂移即 job 红。
  详见 §7.4「CI 接线」。

## 收口复核清单（每路子代理报告应贴的复现结果）

> **推荐入口（R337-C 起）**：先跑统一执行器的默认安全子集，它已覆盖下列清单里除「类型检查 / 单元测试 / bundle size」之外的全部门禁：
>
> ```bash
> node scripts/run-quality-gates.mjs              # 默认安全子集（17 道）
> node scripts/run-quality-gates.mjs --all        # 补跑需大内存/需构建的门禁
> node scripts/run-quality-gates.mjs --json       # 需要把汇总贴进报告时用
> ```
>
> 报告里贴执行器的表格输出 + 失败摘要即可；**仍需人工补跑**的三项（类型检查 / 单元测试 / bundle size）见下方清单。

完成工作前逐项复跑并把真实结果写进报告（禁止编造数字）：

- [ ] `npx tsc --noEmit --incremental false`（带 `--max-old-space-size=8192`）→ 0 错误
- [ ] `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` → 无环
- [ ] `npx eslint src` → errors = 0、warnings ≤ 6（或写明夹具残留与理由）
- [ ] 定向 `npx vitest run <受影响目录>` → 全绿（写清子集范围）
- [ ] （涉及构建时）`npm run build:check` → 三档阈值全绿（写明 eager 数与超限项；急加载上限 **500KB** / 懒加载病态上限 **2MB** / 服务端 **300KB**）
- [ ] （改文档时）`node scripts/gen-docs-index.mjs --check` → 一致
- [ ] `node scripts/check-env-example.mjs` → 退出码 0（无「缺少变量」/「未登记 env-catalog」/**无 `ENV-DEPLOY-REF-MISSING`**）；输出含「未被源码直接引用（其中 M 个被部署编排消费）」的分开统计
- [ ] `node scripts/generate-openapi-paths.mjs --check` → 4 项严格校验全过
- [ ] `node scripts/openapi-lint.mjs --strict` → error 0 / warning 0
- [ ] `node scripts/openapi-sync.mjs --strict` → 路径 138/138、方法 243/243
- [ ] `node scripts/ci/gate-registry-check.cjs` → Registered 36 / Unregistered 0
- [ ] `node scripts/audit-api-test-coverage.mjs --check --baseline .github/api-test-coverage-baseline.txt` → 零测试路由 0（**注意：本项只管路由契约覆盖，不含函数级分支覆盖**，详见 7.5）
- [ ] 脚本单测层 → node:test 层**全绿、0 失败**（用例总数以当次实测为准）+ `pnpm exec vitest run scripts/gen-env-doc-table.test.mjs` 全绿（**绝不用裸通配符 `node --test scripts/*.test.mjs`**）
- [ ] 环境变量总表同步 → `node scripts/gen-env-doc-table.mjs --check` → exit 0
- [ ] 环境变量示例生成物同步 → `node scripts/generate-env-examples.mjs --check` → exit 0
- [ ] 裸数值解析守卫 → `node scripts/check-numeric-parse.mjs --json` → `violations: []`、exit 0（详见 7.9）
- [ ] 守卫豁免腐化检查 → `node scripts/check-numeric-parse.mjs --check-stale` → `staleExemptionCount: 0`、`staleAnchorCount: 0`、exit 0（详见 7.9「腐化豁免 (stale) 口径」；**2026-12-29 R349-B 复测已转绿**，R349-C 清理前为 11 条腐化 / exit 1）
- [ ] 守卫锚点豁免腐化检查 → `node scripts/check-numeric-parse.mjs --check-anchor-stale` → `staleAnchorCount: 0`、`activeAnchors` 5 条（`anchorHits` 均 1）、exit 0（详见 7.9「**锚点腐化口径**」小节；R349-C 新增能力，R349-B 接入 CI 同一 job，**R350-B 另立独立硬门 job `numeric-parse-anchor-stale`**）
- [ ] 锚点硬门 CI 接线核对 → `.github/workflows/ci.yml` 存在 job `numeric-parse-anchor-stale`，跑 `--check-anchor-stale`，**无 `continue-on-error` / 无 `|| true`**，且已进 `summary` 的 `needs` 与硬门判定条件（R350-B）
- [ ] CI 零新增未登记 continue-on-error → `node scripts/ci/gate-registry-check.cjs` → `Registered: 36 / Unregistered: 0`（R350-B 实测；本路**零新增** → `CI-GATE-REGISTRY.json` 未改动）
- [ ] i18n key 静态审计 → `node scripts/check-i18n-keys.mjs` → 「没有新增缺失 key。」、exit 0（详见 7.10）
- [ ] next/image 加载属性守卫 → `node scripts/check-image-loading.mjs` → `checked=33 failures=0`、exit 0（详见 7.11）
- [ ] PWA 资产校验 → `node scripts/validate-pwa.js` → `TOTAL: 19/19 checks passed`、exit 0（详见 7.12）
