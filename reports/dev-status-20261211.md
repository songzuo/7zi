# 仓库健康 / 开发任务现状 — 2026-12-11

> 生成方式：子代理只读统计（`git status`、文件计数、`grep TODO/FIXME`、`package.json` 解析），
> 未改任何代码、未执行 git commit/push/reset/clean。本文为快照，工作树实时变化，请勿把数字当长期基线。

## 1. 概况

| 项 | 值（2026-12-11 快照） |
|---|---|
| 工作目录 | `/root/.openclaw/workspace` |
| 当前分支 | `main`，HEAD `d534e452b4 feat(dashboard): Agent 卡片更多菜单可开关详情并复制 ID` |
| 近期提交 | `943b91a192 test(security): ratings 旧测试改 JWT 身份契约…`、`b410c10952 fix(security): ratings/feedback 弃用自报身份，改验签 token…` |
| `git status --short` 总计 | **1126** 行（修改 237 + 未跟踪 889，无删除/重命名条目出现在前列统计中） |
| `src/` TS/TSX 文件 | 2552 |
| 测试文件（全仓，排除 `node_modules/.next/vendor`，口径 `*.test.*`/`*.spec.*`） | 3245 |
| 其中 `src/` 下 | 1258 |
| 其中 `7zi-frontend/src/` 下 | 231 |
| TODO/FIXME（`src` + `7zi-frontend/src` + `7zi-backend`，排除依赖目录） | 49 处 |

结构上，这是多副本共存仓（见 `AGENTS.md`：本机 / 服务器 / 网络盘 / GitHub `songzuo/7zi`），
根目录即主前端应用（`package.json` name=`7zi-frontend`，47 个 scripts），另有 `7zi-frontend/`、
`7zi-backend/`、`workflow-engine/` 等子项目并行存在 —— **重复副本与多入口是本仓最大的结构性风险**，
排查问题时先确认改的是哪一份代码（根 `src/` 还是 `7zi-frontend/src/`）。

## 2. 未提交改动风险提示 ⚠️

- **量级失控级**：1126 条未提交变更中，889 条为**未跟踪文件**，且高度集中在 `src/`（707 个未跟踪 + 205 个已修改）。
  按 `AGENTS.md` 铁律 3：「未提交改动 = 其他 worker 的在制品，一律不丢」。**禁止**对本工作树执行
  `git clean -fd` / `git reset --hard`，任何对齐上游的操作必须先 `git diff HEAD > patch` 留档、
  未跟踪文件逐个判断、建 `server-local-archive-YYYYMMDD` 留档分支。
- **热点目录**：`7zi-frontend`（26 未跟踪 + 14 修改，含 `src/app/api/auth/route.ts`、`rooms/[id]/route.ts`、
  PWA/Room 组件、`proxy.ts`、`auth-store.ts` 等敏感面）和根目录配置（`.env.example`、`.gitignore`、
  `package.json`、`pnpm-lock.yaml`、两个 `docker-compose.*.yml`）均有未提交改动。
  尤其 `.env.example`/lock 文件改动若混入在制品提交，容易夹带误改，后续留档时需单独 review。
- **多副本同步现实**：本机→服务器 SSH、服务器→GitHub 通道可用；网络盘须经本机中转（见 `AGENTS.md`）。
  同步只允许 `git fetch && git merge --ff-only` 快进，冲突以上游为准，本地独有内容进留档分支且勿回灌。
- **`.env.production` 已 `skip-worktree`**，不跟上游走；勿通过任何「全量对齐」动作把它还原。

> 建议：由主代理按在制品归属拆分这 1126 条（按目录/功能分批留档或提交），本文不做归属判断、不代为提交。

## 3. 测试覆盖现状

- **数量可观但口径需谨慎**：全仓 3245 个 `*.test.*`/`*.spec.*` 文件（根 `src/` 1258、`7zi-frontend/src/` 231，
  其余分布在 `__tests__/`、`tests/`、`workflow-engine/`、`7zi-backend/*/test` 等多处）；
  根目录与 `7zi-frontend/`、`7zi-backend/` 均存在历史 `coverage/` 产物目录（如 `./coverage/.tmp/coverage-*.json`、
  `7zi-backend/coverage/coverage-final.json`），说明覆盖率工具已在跑，但**本文未实测覆盖率百分比**，
  数字不可直接引用为「覆盖率达标」证据。
- **框架两套并行**：Vitest（单测，`test`/`test:run`/`test:coverage`）+ Playwright（E2E，含默认配置与
  `playwright.v191.config.ts` 专项配置）；根与 `7zi-frontend/` 各有一份配置，新增测试前先确认落点目录与运行入口。
- **已知脆弱点（来自 TODO 证据）**：
  - `src/lib/db/__tests__/index.test.ts:302`：测试期望 `DatabaseHealthResult.connected`，实际类型无此属性（类型契约漂移）。
  - `7zi-frontend/src/lib/collab/__tests__/conflict-resolver.test.ts:236`：fake timer 问题导致 auto-resolve 用例被 TODO 挂起、未恢复。
- **安全回归有进展**：最近提交已把 ratings/feedback 从「自报身份」改为验签 token 可选身份解析，
  并同步改测试契约（`b410c10952`、`943b91a192`）—— 这是本轮最明确的健康信号。

## 4. TODO / FIXME 分类（49 处，Top 方向）

统计范围：`src` + `7zi-frontend/src` + `7zi-backend`，排除 `node_modules/vendor/.git/.next`。

| 类别 | 典型证据 | 数量级 |
|---|---|---|
| **未接真实 API / 占位实现** | `7zi-frontend/src/components/rooms/RoomPanel.tsx`、`RoomDetail.tsx` 多处 `// TODO: Replace with actual API call`；`app/register/page.tsx`、`app/pricing/page.tsx` 的 `Integrate with backend API`；`app/api/search/route.ts`（执行搜索/获取建议）、`app/api/data/import/route.ts`（实际导入逻辑/导入历史） | 最多，约 15+ |
| **通知/告警通道未落地** | `7zi-frontend/src/lib/performance/alerting/channels.ts`：邮件、webhook、toast、声音、Telegram 全部 TODO；`automation-engine.ts` 与通知系统/工作流执行集成 TODO | 约 8 |
| **工作流编辑器集成** | `WorkflowEditor/hooks/useWorkflowExecution.ts`（真实 `EnhancedWorkflowExecutor`）、`stores/workflow-editor-store-v110.ts`（zundo v2.x undo/redo）、`WorkflowEditorEnhanced.tsx` 配置对话框 | 约 5 |
| **离线同步** | `7zi-frontend/src/lib/offline/sync-manager.ts:410` `Replace with actual API endpoint` | 1（但为关键路径） |
| **安全/配置债** | `7zi-backend/websocket-service/.env.example:17` P0 hardcoded `demo-secret-key`（见 `TECH_DEBT_REVIEW_20261021.md`）；`API_ROUTE_AUDIT.md` 记 3 条 admin 路由仍为 stub 鉴权（见 §6） | 少量但高危 |
| **测试/类型债** | `DatabaseHealthResult` 类型漂移、`conflict-resolver` fake timer 挂起用例、`feedback/route.ts` 中间件链类型兼容 TODO | 数处 |

其余为优化类（PurgeCSS 清理未用 CSS、协作会话精准清理、邀请邮件发送、`fix-suggester` 示例代码里的字符串 TODO 等非真任务）。

## 5. 可执行脚本速查

### 根 `package.json`（name=`7zi-frontend`，47 scripts，节选常用）

| 命令 | 用途 |
|---|---|
| `npm run dev` / `dev:turbo` / `dev:webpack` | 开发服务器（默认 / Turbopack / webpack 三种） |
| `npm run build` / `build:turbo` / `build:webpack` | 生产构建 |
| `npm run build:analyze`（+`:turbo`/`:webpack` 变体） | ANALYZE=true 构建做 bundle 分析 |
| `npm run build:check` | 构建 + `scripts/check-bundle-size.mjs` 体积门禁 |
| `npm run start` | `next start` |
| `npm run lint` / `lint:fix` | ESLint / 自动修复 |
| `npm run type-check` | `tsc --noEmit` |
| `npm run format` / `format:check` | Prettier 格式化 / 检查 |
| `npm run test` / `test:run` / `test:coverage` | Vitest（watch / 一次跑 / 覆盖率，内存上限 4GB） |
| `npm run test:api`（+`:watch`/`:coverage`） | `tests/api-integration` 集成测试 |
| `npm run test:e2e`（+`:ui`/`:debug`/`:report`/`:chromium`） | Playwright E2E 全家桶 |
| `npm run test:e2e:new*` | `playwright.tests.config.ts` 新版配置一整套 |
| `npm run test:v191*` | v191 专项 Playwright（workflow/task/stress + 报告生成） |
| `npm run test:all` | Vitest + E2E |
| `npm run benchmark`（+`:verbose`） | `performance-benchmark.ts` |
| `npm run dep:check*` / `check:deps` / `prebuild:check-deps` | madge 循环依赖检查（graph/warn 变体） |

### `7zi-frontend/package.json`（21 scripts，与根目录高度重叠）

`dev`（turbopack）/ `dev:webpack`、`build` / `build:turbopack` / `build:analyze*`、`start`、`lint` / `lint:strict`（`--max-warnings 0`）、
`typecheck`、`test` / `test:watch` / `test:coverage` / `test:ci`（JUnit+JSON reporter）、`test:e2e*`（含 `:headed`）、`test:all`、
`storybook` / `build-storybook`。

> ⚠️ 两份 `package.json` 同名 `7zi-frontend` 且脚本集不一致（如根有 `build:check`/`benchmark`/`test:v191*`，
> 子目录独有 `storybook`/`lint:strict`/`test:ci`）—— 跑脚本前务必确认当前目录，CI 以哪一份为准需另行核实。

## 6. 建议后续任务（基于真实证据，2–3 个）

### 任务 A【Bug修复/安全 · 高优先】补齐 admin 路由 stub 鉴权
- **证据**：`API_ROUTE_AUDIT.md`（2026-10-29 更新口径）明确三条路由仍为占位鉴权：
  `/api/admin/rate-limit/rules/[id]`、`/api/admin/rate-limit/statistics`、`/api/admin/security/blacklist`
  ——「任意非空 Bearer token 即放行，`userId` 硬编码 `'admin'`」（源码带 `// TODO: Implement proper JWT verification`）。
  同文档另注 `/api/projects` 为「Stub - no real implementation」、A2A registry/heartbeat 系列无鉴权、登录接口无限流。
- **做法**：复用已修复的 `/api/admin/rate-limit/rules`（提交 `a51a2c26ee`/T243：`verify()` 验签 + admin 角色 + 401/403 区分）模式逐条替换 `checkAuth()`；
  同步补 Vitest 用例（无 token/伪造 token/非 admin 三类）。**先更新 `API_ROUTE_AUDIT.md` 对照表再改代码**，避免审计文档与实现再次漂移。

### 任务 B【新功能落地 · 中优先】rooms/search/import 真 API 接入（消灭最大宗 TODO）
- **证据**：`RoomPanel.tsx`/`RoomDetail.tsx` 各 3 处 `Replace with actual API call`，`app/api/search/route.ts`、
  `app/api/data/import/route.ts` 的核心逻辑仍是 TODO，加上 register/pricing 页的 `Integrate with backend API`。
- **做法**：按「已有后端接口？」分三类处理——(1) 后端已有则前端接线（rooms 系列）；(2) 后端无则补 route 逻辑（search 执行/建议、import 实际导入+历史查询，均需明确数据契约与鉴权，建议参考 `API_ROUTE_AUDIT.md` 的 ratings 已验签模式）；(3) 明确砍掉的占位 UI 直接删除并记录。每接通一处删一处 TODO，并补对应集成测试（根目录已有 `test:api` 入口）。

### 任务 C【代码优化/测试债 · 中优先】通知告警通道落地 + 两处挂起测试修复
- **证据**：`lib/performance/alerting/channels.ts` 邮件/webhook/Telegram/toast/声音五通道全为 TODO，`automation-engine.ts` 三处集成 TODO；
  `conflict-resolver.test.ts` fake-timer 用例挂起，`db/__tests__/index.test.ts` 的 `DatabaseHealthResult.connected` 类型漂移。
- **做法**：(1) channels 按「先 webhook + Telegram（已有机器人通道经验）、后邮件」顺序落地真实发送，并用现有 notification-center 能力而非新造轮子（先核查 `~/.openclaw/skills` 是否有可复用实现）；(2) 修复 fake timer 用例恢复 auto-resolve 断言；(3) 对齐 `DatabaseHealthResult` 类型与测试期望（改类型或改测试，二选一并留注释）。另：`websocket-service/.env.example` 的 P0 `demo-secret-key` 硬编码债建议与本任务同批清掉（至少把 `.env.example` 改为占位符并核查真实 `.env` 不含该值）。

## 7. 一句话结论

代码与测试体量都在（3245 测试文件、近期安全修复方向正确），但**工作树 1126 条未提交变更 + 多副本/双份 `package.json` + 三条 admin stub 鉴权**是当前最需要先处理的三件事；
在制品的归属拆分（留档分支）应优先于新增功能开工。
