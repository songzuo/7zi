# 🚦 质量门禁运行手册（Quality Gates）

> 适用范围：根级 `src/`（Next.js 15 + React 19 + TypeScript，`packageManager` 已钉死 `pnpm@10.32.1`）。
> 版本口径：以根 `package.json` 的 `version`（当前 **1.14.4**）为唯一事实源，本手册不记录版本号、不 bump 版本。
> 同步修订：README「🛡️ R160–R168 质量收口摘要」+「R169 补充」小节；CHANGELOG `[未发布] / 2026-12-11` 段落；`T895_报告.md`（lint/去重）、`T896_报告.md`（直测）。

本手册收纳仓库现行的**五道质量门禁**，每道给出「命令 + 期望结果 + 常见假阳性与口径 + 出问题时怎么查」。**任何一路子代理收口前、发版/合并前都应逐项复跑**，并把结果贴进报告（见文末「收口复核清单」）。

---

## 一览表

| # | 门禁 | 命令 | 期望结果 |
| - | ---- | ---- | -------- |
| 1 | 类型检查 | `npx tsc --noEmit --incremental false` | 0 错误、0 行输出（NODE_OPTIONS 内存在 8GB 时带上） |
| 2 | 循环依赖 | `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` | `✔ No circular dependency found!`（约 2579 文件） |
| 3 | lint | `npx eslint src` | **errors = 0、warnings ≤ 6**（47 → ≤6；超上限即回归） |
| 4 | 单元测试 | `pnpm test:run`（分片时 `npx vitest run <dir>`） | 全绿；覆盖率阈值 lines/functions/statements 50、branches 40 |
| 5 | bundle size | `node scripts/check-bundle-size.mjs`（含 `npm run build:check` 前提） | 急加载块 ≤250KB、懒加载块 ≤2MB（病态上限）、服务端产物 ≤300KB |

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
| `MAX_ASSET_SIZE` | 250000（250KB） | **急加载 chunk**（首屏必下载：从 `build-manifest.json` 的 `rootMainFiles`/`pages` 与预渲染 HTML `<script src>` 收集，见 `collectEagerChunks()`） |
| `MAX_LAZY_CHUNK_SIZE` | 2097152（2MB） | **懒加载 chunk** 病态膨胀上限（超 250KB 仅信息提示、超 2MB 才拦截） |
| `MAX_ENTRYPOINT_SIZE` | 300000（300KB） | 服务端产物（entrypoint）上限 |

### 常见假阳性与口径

- **懒块大不是超限**：three.js 3D 场景（~1MB）、echarts/recharts（~380KB）等懒加载块按 2MB 病态上限判，只超 250KB 时脚本仅打印 ℹ️ 信息行，不阻断构建。R168 前一刀切 250KB 曾导致门禁恒红，**不要把单块体积直接与 250KB 比而不分急/懒**。
- 没先构建就跑 size 脚本会读到旧产物或缺失 manifest：必须先 `npm run build`（或用 `build:check`），且构建产物路径与脚本预期一致。
- 急加载块定义看 `collectEagerChunks()`：新增首屏静态 import 会把它推入急加载集合而触发 250KB 限 —— 这是预期拦截信号，不是脚本 bug。

### 出问题时怎么查

1. 先看是哪一档超限（急加载 250KB / 懒加载 2MB / 服务端 300KB）：急加载超限优先把重依赖改动态 `import()` 或移出首屏；懒加载超 2MB 基本是误把重库打进首屏或重复打包。
2. 查是否把图表/3D 类懒库改成了静态导入（最常见的体积跳变来源）。
3. 改完重走 `build:check` 全链路（三档全绿才算过），并在报告贴脚本输出关键行（eager entries 数、超限文件与大小）。

---

## 附：文档自动清单门禁（docs/INDEX.md）

```bash
node scripts/gen-docs-index.mjs --check   # 校验：自动区块与磁盘一致，不一致退出码 1
node scripts/gen-docs-index.mjs --write   # 写入（新增/删除 docs 下文档后执行）
```

- 增删 `docs/` 下文档必须重跑 `--write` 再 `--check`；手工区（导航、最新更新）不在脚本覆盖范围，改完仍要人工核对。
- 本手册（`docs/QUALITY-GATES.md`）已纳入自动清单根目录条目（由 `--write` 生成）。

## 收口复核清单（每路子代理报告应贴的复现结果）

完成工作前逐项复跑并把真实结果写进报告（禁止编造数字）：

- [ ] `npx tsc --noEmit --incremental false`（带 `--max-old-space-size=8192`）→ 0 错误
- [ ] `npx madge --circular --extensions ts,tsx --ts-config ./tsconfig.json src/` → 无环
- [ ] `npx eslint src` → errors = 0、warnings ≤ 6（或写明夹具残留与理由）
- [ ] 定向 `npx vitest run <受影响目录>` → 全绿（写清子集范围）
- [ ] （涉及构建时）`npm run build:check` → 三档阈值全绿（写明 eager 数与超限项）
- [ ] （改文档时）`node scripts/gen-docs-index.mjs --check` → 一致
