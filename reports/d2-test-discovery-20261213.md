# D2 测试覆盖发现报告（2026-12-13）

> 范围：`/root/.openclaw/workspace`（`main` 分支，git tracked 文件静态盘点）。**未修改源码、未跑任何测试**（遵 AGENTS.md 铁律；未跟踪测试文件数 = 0，已核对 `git status` / `ls-files --others`）。
> 口径：`git ls-files` 共 **9,783** 个 tracked 文件。测试文件 = `*.test.*`/`*.spec.*` 代码文件，或 `__tests__/`、`tests/`、`e2e/` 目录下文件（含 helpers/fixtures/快照）。

## 1. 关键数字（汇总）

| 指标 | 数量 |
|---|---|
| Tracked 文件总数 | 9,783 |
| Test-like 文件（`*.test/spec.*` + `__tests__/tests/e2e` 目录，含 helpers/快照 PNG） | **2,675** |
| 其中 `*.test.*`/`*.spec.*` 代码文件 | **2,431**（`.test.ts` 1,925、`.test.tsx` 406、`.spec.ts` 70、`.test.js` 27、`.spec.tsx` 2、`.test.mjs` 1） |
| 磁盘实存 test/spec（`src`+`7zi-frontend/src`+`7zi-backend`+`tests`+`e2e`，排除 node_modules） | 1,846（与 tracked 代码文件差额主要为 `vendor/` 副本，见下） |
| 主仓源码文件（`.ts/tsx/js/jsx`，排除 test/vendor/archive/botmem、`.d.ts`） | 2,165 |

按顶层区域（test-like）：`src/` 1,419 · `vendor/` 564 · `7zi-frontend/` 314 · 根 `tests/` 220 · 根 `e2e/` 78 · `7zi-backend/` 22 · `workflow-engine/` 11 · `skills/` 40（多为 SKILL 内嵌 fixtures，无 `*.test.*` 代码）。

⚠️ **口径陷阱**：`vendor/szspd-ecommerce/` 是整仓副本（528 个 test/spec 代码文件），与根 `src/` 大量镜像重复。评估主仓真实覆盖时应**剔除 vendor**，否则覆盖率虚高 ~22%。

## 2. 测试框架与配置

| 框架 | 配置文件 | 覆盖范围 | 阈值 |
|---|---|---|---|
| Vitest（主仓） | `vitest.config.mts`（+ `.integration.ts`、`.optimized.ts`、`tests/api-integration/vitest.config.ts`、`src/lib/rate-limiting-gateway/vitest.config.ts`） | `src/**`, `app/**`, `tests/**` 的 `*.{test,spec}.*`；排除 `**/e2e/**`、`tests/e2e`、`tests/mobile`、`src/test/e2e` | coverage v8：lines/stmts/funcs ≥50、branches ≥40 |
| Vitest（7zi-frontend） | `7zi-frontend/vitest.config.ts` | `src/**` + `tests/**` | — |
| Playwright（主仓） | `playwright.config.ts`、`playwright.tests.config.ts`、`playwright.mobile.config.ts`、`playwright.v191.config.ts`（testDir `./e2e`，`testMatch: **/*.spec.ts`） | 根 `e2e/` 78 文件（35 个 spec 代码） | — |
| Playwright（frontend） | `7zi-frontend/playwright.config.ts`（testDir `./e2e`） | `7zi-frontend/e2e/` 的 login/register/onboarding/websocket/visual-regression 等 | — |
| Jest（后端） | `7zi-backend/workflow-engine/jest.config.js`、`workflow-engine/v111/jest.config.js`、`xunshi-inspector/jest.config.json` | `7zi-backend/websocket/`、`workflow-engine/` + `websocket-service`/`workflow-service` 的 `test/`（node 自带 runner 风格 run.js） | — |

npm 脚本：根 `package.json` 有 `test`/`test:run`/`test:coverage`/`test:api`/`test:e2e*`/`test:v191*`/`test:all`；`7zi-frontend` 有 `test`/`test:ci`（junit+json）/`test:e2e`；`7zi-backend` 有 `test`（websocket+workflow 双 jest）。依赖：vitest ^4.1.12（主仓）/^5.0.5（frontend，**版本已漂移**）、@playwright/test、@testing-library/*、supertest、jest 29（backend）。

存量基线（引用既有报告，本轮未复跑）：`reports/R196-E-vitest-baseline-20261213.md` — 全量 1,531 文件 / 42,129 用例，171 文件失败、1,197 用例失败（主因认证 mock 错位）；`docs/adr/0005-use-vitest-for-testing.md` 为选型 ADR。

## 3. CI 工作流

**根 `.github/workflows/`（10 个 yml）**：`ci.yml`（982 行，vitest 4 分片 `test:run --shard=n/4` + Playwright 多浏览器）、`tests.yml`（168 行，同上分片版）、`backend-ci.yml`（393 行，`npx jest --coverage` ×2 服务 + `npm test`）、`v191-e2e-tests.yml`（286 行，`test:coverage` + Playwright v191）、`performance-audit.yml`、`security.yml`、`security-scan-daily.yml`、`preview.yml`、`version-check.yml`、`README.md`。

**`7zi-frontend/.github/workflows/`（11 个 yml，疑似整目录镜像副本）**：`ci.yml`、`ci-merged.yml`、`ci-optimized.yml`、`e2e.yml`、`test-v150.yml`、`cd.yml`/`cd-v2.yml`/`cd-blue-green.yml`/`cd-canary.yml`、`scheduled.yml`、`dependency-updates.yml`、`ssl-monitor.yml` —— 同类工作流三份并存（ci / ci-merged / ci-optimized），且该目录在主仓内不会作为 GitHub Actions 生效（嵌套 `.github` 不被识别），属**死工作流/副本噪音**。

⚠️ **门禁软化严重**：根 `ci.yml` 有 9 处、`tests.yml` 3 处、`v191-e2e-tests.yml` 6 处、`7zi-frontend` 各 ci 文件多处 `continue-on-error: true`（含 vitest/playwright 步骤本身）。即测试红了 CI 仍绿，与 `tests.yml` 注释自承「修完之前这一步失败只记录不阻断」一致；`v191-e2e-tests.yml` 头注释另指出 CI 内 `GET /zh` 稳定 500 致 Playwright webServer 等待 120s 必红。**测试存在 ≠ 门禁有效**，这是当前最大风险。

## 4. 各模块测试对应情况

主仓 `src/`：源码 1,269 / test-like 1,419。一级分布健康：`lib/` 799/851、`components/` 228/213、`app/` 179/205；`lib/` 下 `app/api`（120/184，含路由级测试）、`lib/agents`（51/55）、`lib/monitoring`、`lib/ai`、`lib/db`、`lib/auth`、`lib/security`、`lib/middleware`、`lib/websocket` 等核心域均有 1:1 量级对位测试。二级低覆盖例子：`lib/rate-limit` 17/9（0.53）、`lib/api` 20/12（0.60）、`lib/plugins` 21/15（0.71）。

`7zi-frontend/src/`：源码 715 / test-like 250（其中 `*.test/spec` 代码 283 含 e2e/__tests__）。明显弱于主仓：`components/` 205/45、`features/` 64/13、`app/` 122/35、`shared/` 19/1、`hooks/` 22/10，`lib/` 255/127 相对尚可。若主仓 `src/` 为权威前端，则 frontend 副本大面积缺测属重复代码风险而非线上风险（需上层确认孰为主线）。

`7zi-backend/`：源码 18 / test-like 22，`websocket/` 12 测试对 7 源码、`workflow-service`、`websocket-service`、`workflow-engine` 均有 Jest 测试（`integration/unit/jwt-secret/production-guard/server-lifecycle` 等），覆盖完整度在各子仓中最好。

## 5. 无测试的高风险目录 Top 10

按「源码文件数 × 风险域（鉴权/支付/权限/实时/工作流执行/脚本可执行性）× 零或近零测试」排序：

| # | 目录 | 源码文件 | 测试 | 风险说明 |
|---|---|---|---|---|
| 1 | `7zi-frontend/src/components/rooms` | 16 | **0** | 实时房间组件，零测试 |
| 2 | `7zi-frontend/src/components/analytics` | 13 | **0** | 分析图表组件，零测试 |
| 3 | `7zi-frontend/src/features/collab` | 10 | **0** | 协作（components+hooks+lib），零测试 |
| 4 | `src/lib/workflow/executors` | 9 | **0** | 工作流执行器（主仓），零测试——核心执行路径高危 |
| 5 | `7zi-frontend/src/app/admin` | 8 | **0** | 管理端页面（含 rate-limit 子模块 7 文件零测试），权限面 |
| 6 | `7zi-frontend/src/lib/knowledge` | 7 | **0** | 知识库 lib，零测试 |
| 7 | `scripts/`（根） | 29 | ~0（仅 `dev-task-health-summary.test.mjs` 1） | 构建/修复/分析脚本可直接改仓，几乎裸奔 |
| 8 | `server/` | 4 | **0** | `websocket-server.js`/`sentry-ws.js` 实时服务，靠手测脚本 `test-websocket.js` 非自动化测试 |
| 9 | `7zi-frontend/src/shared`（含 `shared/components/ui` 5） | 19 | 1 | 共享 UI/hooks，多处零测试 |
| 10 | `7zi-frontend/src/features/auth` + `features/websocket/lib` | 各 4 | **0** | 鉴权要素（前端侧）与 WS 客户端 lib 零测试；另 `contexts/PermissionContext` 5 文件零测试同列 |

补充观察：`workflow-engine/`（根，29 源码/11 测试）有 Jest 测试但其子服务 `7zi-backend/workflow-engine` 与根目录同名双份，权威源不明；`7zi-frontend/src/components/WorkflowEditor` 55/20 相对覆盖尚可但 `NodeTypes` 子目录 12 文件零测试。

## 6. 建议（仅供上层决策，本轮未执行）

1. **先修门禁再谈覆盖**：逐步移除 `ci.yml`/`tests.yml` 中 vitest/playwright 步骤的 `continue-on-error`（先修 `GET /zh` 500 与认证 mock 401 存量失败，见 R196-E 基线）。
2. **清理副本噪音**：明确 `vendor/szspd-ecommerce`、`7zi-frontend/`（含其嵌套 `.github/workflows` 三份 ci）、`botmem/`（内含近乎整仓镜像）与主仓 `src/` 的权威关系，避免覆盖率统计与维护双轨；统一 vitest 版本（主仓 4.x vs frontend 5.x）。
3. **补测优先级**：`src/lib/workflow/executors`、`server/websocket-server.js`、`scripts/` 中改仓类脚本（auto-fix/fix 用）、frontend `features/auth` 与权限 Context。
4. CI 里 Playwright 与 Vitest 对 `*.spec.ts` 的归属靠目录 exclude 区分（见 `vitest.config.mts` 注释），新增用例须遵守该约定。

---
*生成：D2 子代理静态盘点（git ls-files + 配置/CI  grep），未跑测试、未改源码。2026-12-13。*
