# R167-A 代码质量只读审计（2026-12-11）

> 范围：`git status/log/branch/submodule` + 根 `package.json` 脚本 + 引用文件存在性 + 本地二进制存在性。
> 纪律：只读，未改任何代码/脚本/配置，未执行同步/提交（AGENTS.md 铁律：禁 force-push/删分支/reset --hard；未提交改动=他人在制品）。
> 注：审计期间并行子代理 R167-B/D 新写了未跟踪报告文件（见 §1），不属于本任务、未触碰。

## 1. Git 状态

- 分支：`main` @ `38f0c79a8e`，与 `origin/main` 同步（`main...origin/main`，无 ahead/behind 标记）。
- 工作树：审计开始时完全干净（`git status --porcelain` = 0 行，无 diff、无未跟踪）。随后出现
  `?? reports/R167-B-security-audit.md`、`?? reports/R167-D-docs-sync.md` —— 并行子代理在制品，按铁律 3 不动、不删。
- 最近 15 提交以小步修复/测试/任务状态同步为主（settings API 接入、throttle/retry 修复、tsc 错误收敛中），
  无巨型提交；符合「自动巡检 worker 持续产生提交」的通道现实。
- 留档分支齐全：`server-local-archive-20261208`、`server-local-archive-20261211`（符合铁律 2）。
- 远端：`origin` 与 `7zi` 指向同一 GitHub 仓 `songzuo/7zi`，另有 `ssh` 远端与 `botmem` 子模块远端 —— 可用但冗余
  （同一仓三个名字，`7zi`/`origin` 完全重复；低风险，建议后续统一为一个，属配置整理非代码问题）。

### ⚠️ 子模块未初始化
`git submodule status` 输出 `-f0627901… botmem`（前缀 `-` = 未初始化/空目录）。
`botmem/package.json` 等路径存在性扫描命中，但子模块实际未 `init/update`。
影响：依赖 `botmem/` 内容的脚本/构建在该副本上会静默缺失文件。低风险修复：`git submodule update --init botmem`
（只读拉取，不改代码；但属写操作，本任务未执行，建议主代理派发时执行）。

## 2. package.json 概览

- `7zi-frontend` v1.14.4（与 `9d21f44472` 的版本对齐提交一致，无版本漂移）。
- deps 48 / devDeps 32；`engines.node >=18.0.0`，本机 Node v22.22.1 / npm 10.9.4 可运行。
- 脚本共 45 个：dev/build（turbo/webpack/analyze 变体）、lint、type-check、format、vitest、playwright（3 套配置）、madge 环检、benchmark。
- **无 `packageManager` 字段**，且仓库同时存在 `package-lock.json`（lockfileVersion 3，Oct 29）与
  `pnpm-lock.yaml`（Dec 11，今天有更新）—— 两套锁文件并存是当前最明确的低风险隐患：
  依赖解析结果可因用 npm 还是 pnpm 而不同（peer deps、提升行为）。建议二选一并在 `packageManager` 中钉死
  （例如 `pnpm@…`，因 pnpm 锁更新更晚），删除另一锁文件。改前需确认 CI 用哪个包管理器——本任务未改。

## 3. 可立即修复的低风险问题（按优先级）

### P1 — 两套锁文件并存
`package-lock.json` + `pnpm-lock.yaml` 同时被跟踪。任一副本用错管理器安装都会产生漂移。
修复（一行级+删文件，需主代理确认 CI 后执行）：在 `package.json` 加 `"packageManager": "pnpm@<版本>"`（或 npm），
删除另一锁文件并重新生成。风险低，但触及依赖管理，建议单独提交。

### P1 — `benchmark` / `benchmark:verbose` 依赖未声明的 `tsx`
脚本：`npx tsx performance-benchmark.ts`；`tsx` 不在 dependencies/devDependencies，
且 `node_modules/.bin/tsx` 不存在。`npx` 会在线临时下载或失败（离线/无网环境直接挂），
行为不可复现。修复：把 `tsx` 加入 devDependencies 后去掉 `npx`，或改用已声明的 `vitest`/node 直跑。
同理 `format`/`format:check` 使用 `prettier`：`prettier` 不在直接依赖中（仅传递存在，`.bin/prettier` 恰好存在），
换全新安装（尤其 pnpm 隔离提升）下可能找不到命令。建议将 `prettier`、`tsx` 显式加入 devDependencies。

### P2 — `test:e2e:new:report` 指向不存在的报告目录
脚本：`playwright show-report tests/e2e/playwright-report`，但 `tests/e2e/playwright-report` 不存在
（`playwright.tests.config.ts` 的默认报告路径在仓根 `playwright-report/`，已验证有 `index.html`）。
执行该脚本会报路径不存在。修复：改路径或删该脚本（与 `test:e2e:report` 的裸 `playwright show-report` 重复）。

### P2 — 脚本膨胀与重复配置
- 3 套 Playwright 配置（`playwright.config.ts`、`playwright.tests.config.ts`、`playwright.v191.config.ts`）
  + 移动端配置，及 `test:v191:*`、`test:e2e:new:*` 两组近乎平行的脚本面 —— 维护成本主要在"哪个是现行入口"。
  建议在 README/脚本注释中标明现行套件（R166 已做过子包命令标注，可顺带标明 Playwright 入口），不急于删除。
- 4 套 vitest 配置文件并存（`vitest.config.mts`、`.integration.ts`、`.optimized.ts`，`tsconfig.strict.json` 亦然）：
  默认入口是 `.mts`，其余为历史变体。低风险处理：在配置头加注释说明用途，或归入 `config/` 并更新脚本引用。
- Sentry 配置有 3 个 `.disabled` 残留文件（client/edge/server）—— 若已改用新接入方式可删，删前确认无人引用。

### P3 — 命名与小瑕疵
- `engines.node >=18.0.0` 与实际锁定的 Next.js/React 版本代差较大，>=18 过松；
  若 CI 已用 Node 22，建议收紧为 `>=20` 并加 `npm`/`pnpm` 约束（注意：收紧 engines 会让旧环境报错，属预期内收紧，仍需单独确认）。
- `dep:check` 与 `check:deps`、`prebuild:check-deps` 三个 madge 脚本功能重叠（一个带 `--warning`、一个静默 `|| echo`）；
  `prebuild:check-deps` 不被任何 build 脚本自动调用，属摆设。建议收敛为一个并接入 CI。
- `.npmrc` 仅含 `enable-pre-post-scripts=true`，无镜像/严格模式设置，可接受，无需处理。

## 4. 未发现问题（正面确认）

- 脚本引用的其余文件均存在：`scripts/check-bundle-size.mjs`、`scripts/generate-test-report.js`、
  `performance-benchmark.ts`、全部 playwright 配置、`tests/api-integration/`（含独立 `vitest.config.ts`）均真实存在。
  仅 `test:e2e:new:report` 的报告目录缺失（见 P2）。
- `lint`（eslint 9.39.5）在机可用；`madge` 已在依赖中声明且 `.bin` 存在。
- 子包 `package.json` 较多（`7zi-frontend/`、`7zi-backend/`、`workflow-engine/`、`vendor/szspd-ecommerce/` 等），
  根仓脚本未误把子包命令当根命令宣称（R166 已标注），审计未发现新增误挂。
- `.gitignore` 正确忽略 `node_modules/`、`.next/`、`playwright-report/`、`tsconfig.tsbuildinfo`，工作树无生成物噪声。
- 版本号无漂移：根 `package.json` 1.14.4 与最近版本对齐提交一致。

## 5. 类型检查（未竟项，不下结论）

`npx tsc --noEmit` 在 180s 超时预算内未输出任何错误、也未在限时内退出（exit 124）：
**无法据此判定通过/失败**。仓库体量大 + `tsconfig.tsbuildinfo` 存在，可能首次全量较慢。
建议在 CI 或更长限时窗口复跑 `npm run type-check` 再定论；这属审计深度限制，非代码问题。

## 6. 建议的修复顺序（均低风险，建议主代理分派）

1. 确认 CI 包管理器 → 钉 `packageManager`、删除多余锁文件、将 `prettier`/`tsx` 显式加入 devDependencies（同一次依赖提交）。
2. 修 `test:e2e:new:report` 路径或删除该脚本。
3. `git submodule update --init botmem` 初始化子模块（副本环境的一致性）。
4. README 标注现行 Playwright/vitest 入口；清理 `.disabled` 残留与重复 madge 脚本（单独提交）。
5. CI 中复跑 `type-check` 确认全量通过。

## 7. 纪律声明（AGENTS.md）

本任务全程只读：未执行 `git add/commit/push/reset/clean`，未修改任何代码、脚本、配置与锁文件。
仅新增本报告 1 个文件。工作树中出现的 R167-B/D 报告为并行子代理在制品，未触碰。
所有 P1–P3 修复均需主代理另行派发/确认后执行。
