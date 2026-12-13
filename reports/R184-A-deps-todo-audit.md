# R184-A 构建与依赖健康审计报告

- **审计日期**：2026-12-12
- **审计范围**：根 `package.json` / lockfile、子包 manifests、`npm/pnpm ls`、`pnpm outdated/audit`、代码内 TODO/FIXME/HACK 扫描（只读，未改业务代码/`package.json`，未跑完整 build）
- **HEAD**：`315a2156fc fix(deps): npm audit fix 消除三子包 high/critical…`
- **git 状态**：审计开始时 `git status --porcelain` 为空、工作树干净（`main...origin/main`）；`.env.production` skip-worktree 未触碰；无在制品需归属

## 1. 工具链与 lockfile 存在性

| 项 | 结果 |
|---|---|
| Node | `v22.22.1`（`.nvmrc` = `22`，与运行时一致） |
| npm | `10.9.4` |
| pnpm | `10.32.1`（`/usr/bin/pnpm`，根 `packageManager: pnpm@10.32.1`，corepack `0.34.6`） |
| 根 `package.json` | 存在，`7zi-frontend@1.14.4`，`engines.node >=18.0.0`，48 deps + 34 devDeps |
| 根 `package-lock.json` | 存在且被 git 跟踪，705,149 B（2026-12-11 15:23，与 `package.json` 同步时刻） |
| 根 `pnpm-lock.yaml` | 存在且被 git 跟踪，471,225 B（2026-12-11 12:39，**早于** npm 锁约 3 小时） |
| `yarn.lock` | 不存在（正确，单一包管理器声明为 pnpm） |
| `node_modules` 布局 | pnpm 布局（含 `node_modules/.pnpm/`），顶层条目 889 |

### ⚠️ P0/P1 — 根目录双 lockfile 并存（npm + pnpm）

- 根目录同时跟踪 `package-lock.json` 与 `pnpm-lock.yaml`，且时间戳不一致（npm 锁更新在后）。`packageManager` 明确钉死 pnpm，但 npm 锁也被刻意维护（见 `d516f9c401 同步 npm 锁到 package.json…修复 npm ci ERESOLVE`），说明存在双通道消费：CI/部署可能用 `npm ci`，开发用 pnpm。
- **风险**：两套锁对同一 `package.json` 的解析结果不同（见 §2 `glob`），任何一侧单边更新都会让另一侧漂移；评审时难判断哪套为准。
- **建议（需人工裁决，本审计不执行）**：二选一为权威锁并在 README/CI 中写明；若必须双维护，设 CI 门禁同时校验 `pnpm install --frozen-lockfile` 与 `npm ci --dry-run`，并在每次依赖变更时强制同 PR 双锁同步。

## 2. 依赖树只读检查

### 2.1 `pnpm ls --depth=0`（与当前布局一致的检查）

- **干净**：共 82 个顶层包（48 prod + 34 dev），名称/版本与 `package.json` 的范围一致，无 missing/invalid 输出。关键运行时对齐：`next@16.5.1`、`react@19.3.1`、`typescript@5.9.3`（dev）、`vitest@4.1.12`（dev）。

### 2.2 `npm ls --depth=0`（与 pnpm 布局混用时的假象 + 1 处真异常）

- 输出数百行 `extraneous`：这是把 pnpm 的符号链接布局喂给 npm 的必然假象，**不应据此判定依赖损坏**；在 pnpm 布局下 `npm ls` 无诊断价值。
- 唯一真异常（过滤 invalid/missing 后仅 1 条）：
  ```
  glob@15.0.3 invalid: "^13.0.7" from the root project overridden
  ```
  原因可追溯到声明本身：根 `dependencies.glob = ^13.0.7`，而 `pnpm.overrides.glob = >=14.0.6`、`overrides.glob = $glob` 三处叠加 → pnpm 实际装 15.0.3，npm 视角下与根范围冲突。
- **建议**：把根 `glob` 范围直接提升到 `>=14.0.6`（或与 overrides 统一），消除三处不一致；改动前需回归依赖 glob 的工具链（eslint/vitest/madge）。

### 2.3 漏洞（`pnpm audit --json`，只读）

- **0 advisory**（info/low/moderate/high/critical 全 0）。与近期提交一致：`315a2156fc`（三子包 high/critical 清零）、`e60ec6d3a2`（pnpm overrides 消除 minimatch/glob ReDoS）、`d516f9c401`（npm 锁同步修复 27 项）。
- 安全 overrides 覆盖面可观：根 `pnpm.overrides` 与 `overrides` 共约 15 项（`ws`、`unzipper`、`brace-expansion`、`flatted`、`serialize-javascript`、`postcss`、`ip-address`、`fast-uri`、`uuid`、`esbuild`、`braces`、`micromatch`、`body-parser`、`minimatch`、`glob`，另 npm 侧加 `cross-spawn`、`engine.io`）。两份 overrides 清单不完全一致，升级时需双改。

### 2.4 `pnpm outdated`（注册表可达，1 次 ECONNRESET 重试后成功）

**可低风险跟进的 minor/patch（现 → 最新）**：`@testing-library/user-event 14.6.14→14.6.15`、`next-intl 4.17.0→4.17.2`、`nodemailer 10.6.4→10.6.6`、`postcss 8.5.34→8.5.35`、`@playwright/test 1.65.2→1.66.0`、`lru-cache 11.5.4→11.6.0`、`lucide-react 1.89.0→1.90.0`、`prettier 3.8.1→3.10.2`、`three 0.183.2→0.187.0`。

**Major 落后（需专项升级窗口，不可顺手 bump）**：`@sentry/nextjs 10→11`、`hono 4→5`、`ioredis 5→6`、`redis 4→6`、`exceljs 3→4`、`better-sqlite3 12→13`、`commander 14→15`、`typescript 5.9→7.0`、`vitest/@vitest/coverage-v8 4→5`、`eslint 9→10`、`jsdom 29→31`、`msw 2→3`、`@jest/globals 27→30`（且它本应属 dev，见 §4）、`@xyflow/react 12→13`、`@types/node 25→26`。

### 2.5 版本/类型错位（低风险观察）

- `engines >=18` vs `.nvmrc 22` vs `@types/node ^25.9.12`：类型声明比运行时（22）超前 3 个大版本，`engines` 下限又比实际部署宽松 4 个大版本；建议把 `engines` 收紧到 `>=20`（与 `7zi-frontend/package.json` 一致）并让 `@types/node` 跟随 `.nvmrc` 主版本。
- 生产 `dependencies` 里混有本应为 dev 的包：`@jest/globals@^27.5.1`、`@testing-library/jest-dom`、`@types/lodash`；`@types/better-sqlite3` 则正确放在 dev。建议挪位以减小生产镜像（需先确认运行时确实不直接 import `jest-dom`）。

## 3. 脚本完整性（`npm run` 清单，根包共 48 个脚本）

| 核心脚本 | 根 `package.json` | 说明 |
|---|---|---|
| `build` | ✅ `NODE_ENV=production next build` | 另有 `build:turbo` / `build:webpack` / `build:analyze*` / `build:check`（build + `scripts/check-bundle-size.mjs`，文件存在 ✅） |
| `test` | ✅ `vitest`（强制 4 GB 堆） | 另有 `test:run`（CI 用）、`test:coverage`、`test:api*`、`test:e2e*`（含 `playwright.v191/tests/mobile` 多配置，文件齐全 ✅）、`test:v191*`、`test:all` |
| `lint` | ✅ `eslint` | 另有 `lint:fix` |
| typecheck | ⚠️ 命名为 `type-check`（`tsc --noEmit`），**无 `typecheck` 别名** | 另有 `type-check:test`（`-p tsconfig.test.json`，文件存在 ✅）。外部 CI 若按约定调 `npm run typecheck` 会直接失败，建议补别名脚本（仅脚本层，不改依赖） |
| format | ✅ `format` / `format:check`（prettier） | — |
| dep 检查 | ✅ `dep:check`/`dep:warn`/`check:deps`/`prebuild:check-deps`（madge 循环依赖） | — |

未跑 `build`/`test` 全量（构建预估 >2 分钟、测试量大）；`build:check` 依赖的 `scripts/check-bundle-size.mjs` 与 `test:v191:report` 依赖的 `scripts/generate-test-report.js` 均存在，无断链脚本。

### 子包 manifests（排除 `node_modules`/`.next`/`vendor` 镜像后 19 个）

| 包 | build | test | lint | type-check | 备注 |
|---|:---:|:---:|:---:|:---:|---|
| 根 `package.json` (7zi-frontend@1.14.4, pnpm@10.32.1) | ✅ | ✅ | ✅ | ✅ | 48 脚本，最完整 |
| `7zi-frontend/package.json` (同名同版本) | ✅ | ✅ | ✅ | ✅ | ⚠️ 与根包分叉：55 deps（多 `@tiptap/*`、`@next/third-parties` 等）、`engines>=20`、无 `packageManager`、仅 21 脚本，另有独立 `pnpm-lock.yaml` |
| `7zi-backend` / `websocket-service` / `workflow-service` | ❌ | ✅ | ✅ | ❌ | Node 服务免 build 可接受；均只有 `package-lock.json`（npm 通道） |
| `workflow-engine/backend` | ❌ | ✅ | ✅ | ❌ | 仅 `package-lock.json` |
| `workflow-engine/frontend` | ✅ | ❌ | ✅ | ❌ | ⚠️ **无 lockfile**、无 test、无 engines |
| `workflow-engine/v111` | ✅ | ✅ | ✅ | ❌ | 仅 `package-lock.json` |
| `src/lib/message-queue` (@openclaw/message-queue) | ✅ | ✅ | ✅ | ❌ | 库包，配置健康 |
| `websocket-manager` | ✅ | ✅ | ✅ | ❌ | engines `>=16` 偏旧 |
| `monitoring/health-service` | ❌ | ❌ | ❌ | ❌ | ⚠️ 仅 2 个脚本（start/dev 类），无任何检查脚本 |
| `botmem/*`（commander/user-api/xunshi-inspector 等 6 个） | ❌ | 多数 ✅ | ❌ | ❌ | 多数无 engines；`botmem/package.json` 是根包的整树副本（含同名 `packageManager` 与一份 `package-lock.json`），易误改 |
| `skills/shipin-zimu-tiqu` | ❌ | ❌ | ❌ | ❌ | 0 脚本、0 依赖（纯声明包，可接受但建议补 `test` 占位说明） |

**子包共性问题**：lockfile 体系碎片化（根双锁、`7zi-frontend` 独立 pnpm 锁、后端群 npm 锁、workflow/frontend 无锁）；`engines` 仅部分包声明且下限不一（`>=16`/`>=18`/`>=20`）。建议在一份文档中明确每个子包的权威锁与安装命令，并在 `workflow-engine/frontend` 补锁文件。

## 4. TODO/FIXME/HACK 扫描

### 4.1 口径

分两层：**(a) 代码层**（`*.{ts,tsx,js,jsx,mjs,cjs}`，排除 `node_modules/.next/vendor/dist/coverage/playwright-report`，词边界匹配 `TODO|FIXME|HACK`）——这是可执行的债务清单；**(b) 全仓含文档**——被历史报告/`CHANGELOG` 复述污染，仅作参考。

### 4.2 代码层结论（可信口径）

- **共 90 处，全部为 TODO；FIXME = 0，HACK = 0。**
- 无高危标记残留，与 `docs/TECH-DEBT-ASSESSMENT.md`（FIXME/HACK 为 0）的自述一致。

按文件 Top 20（代码层）：

| # | 计数 | 文件 |
|---|---:|---|
| 1 | 38 | `src/lib/keyboard-shortcuts/shortcut-config.ts` |
| 2 | 6 | `7zi-frontend/src/lib/performance/alerting/channels.ts` |
| 3 | 5 | `tests/api-integration/generated/test-stubs.ts` |
| 4 | 3 | `tests/integration/monitoring/realtime-dashboard.test.ts` |
| 4 | 3 | `src/lib/ai/code/fix-suggester.ts` |
| 4 | 3 | `src/lib/ai/code/__tests__/code-reviewer-extended.test.ts` |
| 4 | 3 | `7zi-frontend/src/lib/automation/automation-engine.ts` |
| 4 | 3 | `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts` |
| 9 | 2 | `src/components/dashboard/QuickActions.tsx` |
| 9 | 2 | `7zi-frontend/src/components/WorkflowEditor/hooks/useWorkflowExecution.ts` |
| 9 | 2 | `7zi-frontend/src/app/api/search/route.ts` |
| 9 | 2 | `7zi-frontend/src/app/api/data/import/route.ts` |
| 13 | 1 | `src/lib/search/unified-search.ts` |
| 13 | 1 | `src/lib/search/__tests__/t621-search-cleanup.test.ts` |
| 13 | 1 | `src/lib/performance-optimization.ts` |
| 13 | 1 | `src/lib/multi-agent/__tests__/task-decomposer-retry.test.ts` |
| 13 | 1 | `src/lib/db/__tests__/index.test.ts` |
| 13 | 1 | `src/lib/auth/tenant/cross-tenant.ts` |
| 13 | 1 | `src/components/dashboard/__tests__/T939-QuickActions.test.tsx` |
| 13 | 1 | `7zi-frontend/tests/helpers/e2e-helpers.ts` |

> 其余约 50 处为 1 处/文件散布在 `7zi-frontend/src/app/**`、`src/lib/**` 等；完整明细可用 §5 命令复现。

### 4.3 热点研判（抽样原文）

1. **`shortcut-config.ts`（38 处，占代码层 42%）**：全部为同一句占位注释「TODO: 待实现 — 对应功能尚未实现，暂未启用 / 落地后在此接入真实 action」。属**有意的未启用快捷键注册表**，不是缺陷；风险在「清单很长但无优先级」。建议改为单条模块级说明 + 配置数组标注 `enabled:false`，38 条逐行注释可收敛为 1 处，且便于日后逐项启用。
2. **`alerting/channels.ts`（6 处）**：邮件/webhook/toast/声音/Telegram 均为「Integrate with actual…」占位——告警通道当前是空转实现，属**功能未接线**而非样式 TODO，优先级应高于第 1 类。
3. **`tests/api-integration/generated/test-stubs.ts`（5 处）**：「Add actual test implementation」生成桩未填充，等于该套件名义存在、实际无断言；建议删除生成桩或补齐，避免虚假绿灯。
4. **`realtime-dashboard.test.ts`（3 处）**：注明 Socket.io 单例状态污染跨测试、metrics 事件未发——测试隔离问题，长期会掩盖回归，建议列入测试基建债务。
5. **零散功能 TODO**：`useWorkflowExecution` 未接真实 `EnhancedWorkflowExecutor`、反馈上传未接服务器、数据导入/搜索建议接口未实现、邀请邮件未发送、`fix-suggester` 的循环终止条件——均为单点功能缺口，无集中风险。

### 4.4 文档层（仅参考，勿当债务数）

全仓无过滤约 650 行含 `TODO/FIXME/HACK/XXX` 字面量（`TODO` 646 次、`XXX` 236、`FIXME` 73、`HACK` 20 的字面计数含重叠复述）。头部全是历史审计文件在**转述** TODO 本身：`T240_tech_debt_audit.md`（46）、`P1-5_TODO_AUDIT_20261021.md`（40）、`DEV_TASKS_20261210_0629_R132_CODEOPT.md`（21）、`docs/TODO-REFACTORING.md`（13）等。若只看代码层口径（§4.2），债务规模远小于文档层观感。

## 5. 建议（按优先级）

| 优先级 | 建议 | 成本/风险 |
|---|---|---|
| **P0** | 裁决根目录权威 lockfile（pnpm 或 npm 二选一，或双锁 + CI 双校验门禁）；消除 `glob` 三处声明不一致（根范围、pnpm overrides、npm overrides 统一） | 需决策 + 一轮安装回归；本次不执行 |
| **P0** | 给 `workflow-engine/frontend` 补 lockfile 并纳入安装流程；明确 `7zi-frontend/` 与根包孰为权威（当前同名同版本但 deps/engines/脚本数分叉） | 文档 + 锁文件生成 |
| **P1** | 补 `typecheck` 别名脚本（指向现有 `type-check`）；统一子包 `engines` 下限并收紧 `@types/node` 至运行时主版本；把 `@jest/globals`、`@testing-library/jest-dom`、`@types/lodash` 从 prod deps 挪到 devDeps | 低风险脚本/声明层改动 + 回归测试 |
| **P1** | 处理 §4.3 前三类 TODO：告警通道真正接线（或显式下线并标注）、`test-stubs.ts` 桩补齐或删除、`shortcut-config.ts` 38 行收敛为模块级说明 | 中等，按模块排期 |
| **P2** | 以单独升级窗口跟进 §2.4 的 major 链（`typescript 7` 与 `vitest 5`/`eslint 10` 应成组验证）；minor/patch 批可随下一个发版顺带更新 | 需专项回归 |
| **P2** | 把 §5 复现命令固化为发布前检查（代码层口径，FIXME/HACK 非零即拦截；TODO 只统计不拦截） | 低 |
| **P3** | 清理文档层历史审计中的重复 TODO 转述（归档而非删除），避免 `T240_*`/`P1-5_*` 继续污染全仓扫描结果 | 低 |

## 6. 复现命令与审计边界

```bash
node --version && npm --version && pnpm --version   # v22.22.1 / 10.9.4 / 10.32.1
npm run                                              # 根包 48 脚本清单
pnpm ls --depth=0                                   # 82 包，无 missing/invalid
pnpm audit --json                                    # 0 advisory
pnpm outdated                                        # 见 §2.4（注册表 ECONNRESET 时重试）
rg -n '\bTODO\b|\bFIXME\b|\bHACK\b' -g '*.{ts,tsx,js,jsx,mjs,cjs}' \
  -g '!node_modules/**' -g '!.next/**' -g '!vendor/**' -g '!dist/**' -g '!coverage/**' .
```

- **未做**：未执行 `next build` 全量构建、未跑 vitest/playwright 全套、未执行任何 `audit fix`/`install`/版本变更；`npm ls` 的 extraneous 输出为 pnpm 布局假象，已在 §2.2 说明，不作为依赖损坏证据。
- **结论一句话**：根前端依赖当前健康（pnpm audit 0、树对齐、核心脚本齐全、代码层 0 FIXME/HACK），真正的风险不在漏洞而在**双 lockfile、`7zi-frontend` 与根包分叉、以及告警/测试桩两类空转 TODO**。

## 8. 进展补记（2026-12-12）

- 已补 `typecheck` 别名脚本（与 `type-check` 等价：`tsc --noEmit`），`npm run typecheck` 验证通过。
- 根 `glob` 统一口径：`dependencies.glob` 由 `^13.0.7` 改为 `>=14.0.6`，与 npm `overrides.glob=$glob`、pnpm/workspace overrides 一致；`package-lock.json` 已同步到实际安装的 `glob@15.0.3`，`pnpm-lock.yaml` 无变化。`npm ls glob` 不再报 invalid。
- 双 lockfile 并存仍保留（CI 以 npm 为主、pnpm 为辅的双通道现状未在本次裁决）；如后续裁决单锁，需同步 CI、部署脚本与本报告。
- 已把根包误置于 prod deps 的测试/类型专用依赖挪入 devDeps：`@jest/globals`、`@testing-library/jest-dom`、`@types/lodash`（`lodash`/`lodash-es` 运行时依赖保持不变）；npm 与 pnpm lockfile 已同步，生产源码无这三者引用（仅测试与 `vitest.d.ts`）。
- §4.3 第 1 类已收敛：`shortcut-config.ts` 的 38 处逐条 TODO 注释改为模块级「未实现」说明，`enabled:false` 条目与行为不变，代码层 TODO 计数清零；既有 shortcut 测试 103 例通过。

## 9. TODO/FIXME/HACK 增补审计（2026-12-14，HEAD `9a78c9635b`）

> 复扫口径：代码层 = `*.{ts,tsx,js,jsx,mjs,cjs}`，排除 `node_modules/.git/.next/vendor/dist/coverage/playwright-report/test-results/reports`，词边界匹配 `TODO|FIXME|HACK`；全仓含文档层同排除集。工作树干净；只读审计，未改业务代码。

### 9.1 分级统计（与 §4 基线对比）

| 口径 | TODO | FIXME | HACK | XXX | 合计 |
|---|---:|---:|---:|---:|---:|
| 代码层 2026-12-12（§4.2） | 90 | 0 | 0 | — | 90 |
| **代码层 2026-12-14** | **36** | **0** | **0** | 2（均误报，见 §9.2） | **36** |
| └ 误报行（生成字符串 / fixture / 历史叙述） | 11 | — | — | 2 | 13 |
| └ **真实债务行** | **25** | 0 | 0 | 0 | **25** |
| 全仓含文档（同排除集，含 `reports/` 历史审计转述） | 418（521 含 `reports/` 自身 103 行） | 74 | 26 | 38 | 556（659） |

- 收敛来源（已逐一复核）：`shortcut-config.ts` 38 处已清零（§8）；`alerting/channels.ts` 6 处已接线（真实 `fetch` 发送点，残留 1 行为模块 docstring，见 §9.3-10）；`useWorkflowExecution.ts`、`api/search/route.ts`、`api/data/import/route.ts` 的 TODO 已全部消除。
- FIXME/HACK 在代码层仍为 0；文档层 74/26 行全部位于 `*.md` 历史审计/任务文档（头部：`docs/dispatch/T-DISPATCH-10-todo-scan-report.md` 6、`github-issues.md` 5、`docs/TODO-REFACTORING.md` 5、`docs/TECH-DEBT-ASSESSMENT.md` 5），属转述而非可执行债务，不应计入代码债务数（与 §4.4 结论一致）。
- XXX 代码层 2 行均为误报：`scripts/maintenance/workspace-hygiene.mjs:107`（正则示例 `docs/XXX.md`）、`src/lib/__tests__/T840-performance-monitor.test.ts:172`（fixture 值 `'XXX'`）；另有 `skills/aesthete-agent/scripts/palette_forge.py:1031` 注释中的 `##XXX` 为误拼字符串示例，均非待办标记。

### 9.2 严重度分级（36 行 → 去伪存真后的 25 行真实债务）

| 级别 | 计数 | 构成 |
|---|---:|---|
| **P1 静默假成功** | 5 行 / 3 文件 | 功能被模拟成已完成，用户/CI 无错误信号（见 §9.3 Top 1–3） |
| **P1 测试失效** | 3 行 / 1 文件 | 整套件 `describe.skip` 掩盖监控链路回归（Top 4） |
| **P2 功能缺口（显式）** | 7 行 / 6 文件 | 未接线但行为可见或有替代路径（Top 5–7 及 §9.4） |
| **P3 占位/残留** | 10 行 / 8 文件起 | 已禁用条目、空实现、脆弱断言、低频增强（§9.4） |
| 误报（不处理，仅口径说明） | 11 行 | `fix-suggester.ts:244,344,584` 为**生成代码字符串**（建议输出模板，非源码债务）；`code-reviewer-extended.test.ts:264,267,273` 为 Go `context.TODO()` 检测 fixture；`unified-search.ts:468`、`t621-search-cleanup.test.ts:7`、`task-decomposer-retry.test.ts:6`、`channels.ts:5`、`T939-QuickActions.test.tsx:3` 为中文历史/说明性叙述 |
| FIXME / HACK（代码层） | 0 / 0 | 无高危标记残留 |

### 9.3 Top 10 可直接处理的问题与建议改法

| # | 问题位置 | 现状证据 | 建议改法（可直接落地） |
|---|---|---|---|
| 1 | `7zi-frontend/src/app/register/page.tsx:188` 注册假成功 | `handleSubmit` 仅 `setTimeout(1000)` 模拟后 `trackSignUp` + 跳 `/dashboard`，无任何建号（全文无 `fetch`）；用户以为已注册 | 接现有 `POST /api/auth`（其 `route.ts` 已存在）：`fetch('/api/auth', {method:'POST', body: JSON.stringify({action:'register', email, password, name})})`，非 2xx 时展示服务端错误并停留本页；以服务端返回为准再跳转。约 10 行 |
| 2 | `7zi-frontend/src/app/pricing/page.tsx:278` 邮箱假成功 | 留资触发点只有 `setSubmitStatus('success')`（全文无 `fetch`/`/api/` 调用），线索静默丢失 | 新增薄端点 `POST /api/lead`（写库或转发邮件）或复用现有通知/邮件通道；前端非 2xx 不给成功态。约 15 行端点 + 5 行前端 |
| 3 | `7zi-frontend/src/lib/offline/sync-manager.ts:410` 离线同步必 404 | `sendToServer` 已发 `fetch('/api/sync/${collection}')`，但 `src/app/api/sync/` 路由不存在；`fetchServerUpdates` 的 `/api/sync/updates` 同样悬空 | 二选一：(a) 落地 `api/sync/route.ts` + `updates/route.ts` 批量 upsert；(b) 若离线同步未排期，`sendToServer` 改为显式抛错/记录 `feature-disabled` 并从 UI 下线入口，避免队列无限重试堆积。推荐 (b) 先止血 |
| 4 | `tests/integration/monitoring/realtime-dashboard.test.ts:74,167,264` 监控套件整套 skip | 三个 `describe.skip`（全文均为 skip）：Socket.io 单例跨测试污染、metrics/alert 事件未发；监控链路实际零覆盖 | 拆单例注入：`beforeEach` 中重建 `realTimeDashboard/enhancedMetricsCollector/alertManager` 或调其 reset；`recordMetric` 后断言前等待事件回环（`await vi.waitFor`）；改回普通 `describe`。属测试基建，需 0.5–1 天 |
| 5 | `tests/api-integration/generated/test-stubs.ts:37,42,47,194,199` 生成桩虚假绿灯 | 5 处 TODO，桩内仅 `expect(true).toBe(true)`；顶部与底部均为模板字符串（生成器模板自带 TODO）；全仓代码无引用（仅文档提及） | 删除该生成文件（或移出 `tests/` 并在 vitest 配置中排除 `generated/`）；若保留生成器，模板里把 TODO 改为 `it.skip('not implemented')`，禁止生成可通过的空断言 |
| 6 | `7zi-frontend/src/components/feedback/FeedbackModal.tsx:196` 附件只存本地 | 选图后仅 `FileReader` 转 dataURL 进本地 state，从不上传；服务端 `api/feedback/route.ts:45,161` 已支持 `attachments: string[]`（≤5 个、单个 ≤500 字符，过长的 dataURL 会被 zod 拒） | 改为上传新端点（或对象存储直传）后把返回 URL 填入 `attachmentUrls`；若暂不接，在 UI 标注「附件仅本地预览」并移除误导性成功提示。注意 500 字符上限与 dataURL 冲突 |
| 7 | `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:88` 回滚审计人伪造 | 请求体硬编码 `rollbackBy: 'user@example.com'`，回滚审计失真 | 从 auth session 取当前用户邮箱/id 填入；取不到时禁用回滚按钮并提示登录。1 行 + session hook |
| 8 | `7zi-frontend/src/app/api/feedback/route.ts:201` 中间件链类型债 | `withRateLimit` 不透传 `withAuth` 的 context 类型，被迫 `as any` 掩盖；后续改鉴权易静默失效 | 统一中间件签名：给 `withRateLimit`/`withCSRF` 增加泛型透传 context（或改管道组合 `compose(withAuth, withRateLimit, withCSRF)`），去掉 `:201` 的 `as any` 并补一条「未登录 + 超限流」集成断言 |
| 9 | `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17,493,495` 手写撤销/重做 | 注释称待接 zundo v2.x temporal store，但 `package.json` 无 `zundo` 依赖；当前手写 undo/redo 行为未经对照测试 | 先决策：装 `zundo` 以 temporal store 替换手写实现并补 undo/redo 测试；或删注释、把手写实现命名为正式方案并补测试。注释与实现二选一对齐，消除「待办」幻觉 |
| 10 | `7zi-frontend/src/lib/performance/alerting/channels.ts:5` 已接线残留叙述（原 6 处已消除） | 复扫仅剩 docstring 一行历史叙述；Slack/Webhook/Telegram/Email 已有真实 `fetch`/`sendEmailViaApi` 发送点，敏感配置不入日志 | 无代码动作；把该行从 TODO 叙述改写为已完成说明即可（顺手活）。此项证明 §4.3 第 2 类高优先 TODO 已关闭，建议从待办清单中划掉 |

### 9.4 其余真实债务（P2/P3，非 Top 10，按文件）

| 级别 | 位置 | 一句话说明与建议 |
|---|---|---|
| P2 | `src/lib/db/__tests__/index.test.ts:302` | 断言与 `DatabaseHealthResult` 类型不符（测试读不存在的 `connected` 属性，靠 `as Record` 绕过）；给类型补 `connected` 字段或改断言真实字段，并去掉强转 |
| P2 | `src/components/dashboard/QuickActions.tsx:176,199` | 通知/帮助两条 `disabled:true` 占位已显式禁用（有 `T939` 测试守卫），行为可预期；待通知中心/帮助页上线时改 `href`/`onClick`，注释可随 `shortcut-config` 先例收敛 |
| P3 | `7zi-frontend/src/app/dashboard/page.tsx:29` | onboarding 完成回调空转（不建房/不发邀请）且不报错；接 `/api/rooms`（已存在）为后续项 |
| P3 | `7zi-frontend/tests/helpers/e2e-helpers.ts:234` | `checkAccessibility` 仅查 img alt/空链接；集成 axe-core（devDep `@axe-core/playwright`）并在 CI 对关键页面启用 |
| P3 | `7zi-frontend/src/lib/collab/__tests__/conflict-resolver.test.ts:236` | `it.skip` 的 auto-resolve 超时用例（fake timer 冲突）；改 `vi.useFakeTimers` + `advanceTimersByTimeAsync` 后解 skip，或继续 skip 并在文件头汇总 skip 清单 |
| P3 | `src/lib/performance-optimization.ts:125` | `removeUnusedCSS` 空实现（仅 TODO 注释）；接 PurgeCSS 属构建期事项，建议删除该函数或改为构建脚本说明，避免运行时误以为已生效 |
| P3 | `7zi-frontend/src/components/WorkflowEditor/examples-v191.tsx:213` | 示例中注释掉的 `customField`（被注释的死代码）；要么在 `NodeConfig` 真正支持自定义字段，要么删除注释代码 |

### 9.5 结论与防复发建议

- **代码层 TODO 90 → 36（真实债务 25）**，FIXME/HACK 仍为 0；本次 25 行里静默假成功类（注册、定价留资、离线同步必 404）是最值得先处理的 5 行，其余多为已显式禁用/skip 的低风险占位。
- 建议将 §5 的 P2 门禁落地：发布前复跑 §6 命令（代码层口径），**FIXME/HACK ≠ 0 直接拦截**，TODO 只报数；同时新增一条规则——页面级 `setTimeout` 模拟请求一律不许合并，`fetch` 的 URL 必须有对应 `route.ts`，可用一条 CI grep 检查（`setTimeout.*Simulate|simulate upload` 命中即失败）。
- 文档层噪音（全仓 TODO 418 行、FIXME 74、HACK 26、XXX 38）继续按 §5 P3 归档处理，不要用全仓计数考核代码债务。
