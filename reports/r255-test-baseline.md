# R255 测试基线盘点报告

- 日期：2026-12-14（Asia/Shanghai）
- 执行子代理：A
- 工作目录：`/root/.openclaw/workspace`
- 命令：`pnpm run test:run`（`NODE_OPTIONS=--max-old-space-size=4096 vitest run`，见 package.json）
- 约束遵守：先读 `docs/同步规范-多副本.md` 与 AGENTS.md 铁律；未 commit/push/reset/clean/force；未改任何代码（仅本报告）；运行前 `git status --porcelain` 为空，无其他 worker 未提交改动被触碰。

## ⚠️ 执行状态（重要）

全套件在 **1200 秒（20 分钟）外层 timeout 内未跑完**（exit 124，ELIFECYCLE），被截断。套件规模极大（仓库内 `*.test.*`/`*.spec.*` 文件约 1658 个，含多 glob 重叠；主 vitest 配置 include src/app/tests）。下述数字为**超时前已完成部分的解析结果**（677 个文件级结果行：552 通过、123 失败文件、2 个 0 测试文件），是下限基线，不是全量最终数字。后续修复轮次应分片/分目录跑（如按 `src/app/api`、`tests/unit` 等 `vitest run <path>`），或提高 timeout 后台续跑。

## 总览（已完成部分）

- 解析到文件级结果：**677** 个文件
- 通过文件：**552**
- 失败文件：**123**
- 失败测试总数：**885**（与日志中 `×` 行数 885 一致）
- 已报告测试总数：**21439**，通过测试约 **20554**
- 0 测试文件：**2**

## Top 失败文件（按失败测试数）

| 失败测试数 | 文件 | 详情 |
|---|---|---|
| 60 | `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts` | 60 tests | 60 failed |
| 34 | `tests/unit/permissions/permissions.test.ts` | 49 tests | 34 failed |
| 33 | `tests/api/__tests__/tasks.route.test.ts` | 36 tests | 33 failed |
| 28 | `src/app/api/__tests__/t739-misc-api.test.ts` | 35 tests | 28 failed |
| 26 | `src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts` | 65 tests | 26 failed |
| 24 | `src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts` | 25 tests | 24 failed |
| 22 | `tests/api/__tests__/auth.register.route.test.ts` | 23 tests | 22 failed |
| 21 | `src/app/api/projects/__tests__/route.boundary.test.ts` | 23 tests | 21 failed |
| 20 | `tests/websocket/v150-regression.test.ts` | 51 tests | 20 failed |
| 19 | `src/app/api/performance/alerts/route.t746-coverage.test.ts` | 19 tests | 19 failed |
| 19 | `src/components/chat/__tests__/TeamStatusPanel.test.tsx` | 19 tests | 19 failed |
| 19 | `tests/api/__tests__/projects.route.test.ts` | 27 tests | 19 failed |
| 18 | `tests/automation/default-templates-edge-cases.test.ts` | 57 tests | 18 failed |
| 17 | `tests/automation-engine.test.ts` | 46 tests | 17 failed |
| 17 | `src/app/api/demo/task-status/__tests__/route.test.ts` | 17 tests | 17 failed |
| 16 | `tests/api/__tests__/routes.integration.test.ts` | 16 tests | 16 failed |
| 16 | `tests/api/__tests__/auth.login.route.test.ts` | 16 tests | 16 failed |
| 16 | `src/hooks/useWebSocket.test.ts` | 22 tests | 16 failed |
| 16 | `src/components/chat/__tests__/ChatMessage.test.tsx` | 16 tests | 16 failed |
| 14 | `src/components/dashboard/__tests__/ScheduleHistory.test.tsx` | 59 tests | 14 failed |
| 14 | `src/components/dashboard/__tests__/ManualOverride.test.tsx` | 30 tests | 14 failed |
| 14 | `src/app/api/workflow/[id]/stream/__tests__/t743-coverage.test.ts` | 16 tests | 14 failed |
| 14 | `src/app/api/revalidate/__tests__/route.test.ts` | 22 tests | 14 failed |
| 13 | `src/app/api/projects/__tests__/route.test.ts` | 19 tests | 13 failed |
| 13 | `src/app/api/analytics/__tests__/api.test.ts` | 35 tests | 13 failed |

## 按类别分组（失败测试数 / 失败文件数）

| 类别 | 失败测试 | 失败文件 |
|---|---|---|
| API routes (src/app/api) | 266 | 15 |
| 组件 UI | 185 | 36 |
| API tests (tests/api 等) | 131 | 8 |
| 其他 | 130 | 41 |
| WebSocket | 62 | 9 |
| Automation | 54 | 4 |
| 权限模块 | 38 | 2 |
| Workflow | 16 | 6 |
| Integration/DB | 3 | 2 |

## 全部失败文件清单

- 60 失败 — `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts`（60 tests | 60 failed）
- 34 失败 — `tests/unit/permissions/permissions.test.ts`（49 tests | 34 failed）
- 33 失败 — `tests/api/__tests__/tasks.route.test.ts`（36 tests | 33 failed）
- 28 失败 — `src/app/api/__tests__/t739-misc-api.test.ts`（35 tests | 28 failed）
- 26 失败 — `src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts`（65 tests | 26 failed）
- 24 失败 — `src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts`（25 tests | 24 failed）
- 22 失败 — `tests/api/__tests__/auth.register.route.test.ts`（23 tests | 22 failed）
- 21 失败 — `src/app/api/projects/__tests__/route.boundary.test.ts`（23 tests | 21 failed）
- 20 失败 — `tests/websocket/v150-regression.test.ts`（51 tests | 20 failed）
- 19 失败 — `src/app/api/performance/alerts/route.t746-coverage.test.ts`（19 tests | 19 failed）
- 19 失败 — `src/components/chat/__tests__/TeamStatusPanel.test.tsx`（19 tests | 19 failed）
- 19 失败 — `tests/api/__tests__/projects.route.test.ts`（27 tests | 19 failed）
- 18 失败 — `tests/automation/default-templates-edge-cases.test.ts`（57 tests | 18 failed）
- 17 失败 — `tests/automation-engine.test.ts`（46 tests | 17 failed）
- 17 失败 — `src/app/api/demo/task-status/__tests__/route.test.ts`（17 tests | 17 failed）
- 16 失败 — `tests/api/__tests__/routes.integration.test.ts`（16 tests | 16 failed）
- 16 失败 — `tests/api/__tests__/auth.login.route.test.ts`（16 tests | 16 failed）
- 16 失败 — `src/hooks/useWebSocket.test.ts`（22 tests | 16 failed）
- 16 失败 — `src/components/chat/__tests__/ChatMessage.test.tsx`（16 tests | 16 failed）
- 14 失败 — `src/components/dashboard/__tests__/ScheduleHistory.test.tsx`（59 tests | 14 failed）
- 14 失败 — `src/components/dashboard/__tests__/ManualOverride.test.tsx`（30 tests | 14 failed）
- 14 失败 — `src/app/api/workflow/[id]/stream/__tests__/t743-coverage.test.ts`（16 tests | 14 failed）
- 14 失败 — `src/app/api/revalidate/__tests__/route.test.ts`（22 tests | 14 failed）
- 13 失败 — `src/app/api/projects/__tests__/route.test.ts`（19 tests | 13 failed）
- 13 失败 — `src/app/api/analytics/__tests__/api.test.ts`（35 tests | 13 failed）
- 13 失败 — `src/lib/agents/scheduler/core/__tests__/adaptive-learner-regression.test.ts`（58 tests | 13 failed）
- 12 失败 — `src/components/__tests__/SettingsComponents.test.tsx`（17 tests | 12 failed）
- 11 失败 — `src/lib/websocket/__tests__/integration.test.ts`（18 tests | 11 failed）
- 11 失败 — `src/test/api/routes-github-csrf.test.ts`（22 tests | 11 failed）
- 11 失败 — `src/app/api/analytics/export/route.t746-coverage.test.ts`（11 tests | 11 failed）
- 11 失败 — `tests/automation/default-templates.test.ts`（34 tests | 11 failed）
- 10 失败 — `tests/hooks/useThemeEnhanced.test.tsx`（21 tests | 10 failed）
- 10 失败 — `tests/collaboration/RemoteCursor.test.tsx`（12 tests | 10 failed）
- 9 失败 — `src/test/components/ThemeProvider.test.tsx`（11 tests | 9 failed）
- 9 失败 — `src/components/SocialLinks.test.tsx`（13 tests | 9 failed）
- 9 失败 — `src/test/components/chat/ChatMessage.test.tsx`（11 tests | 9 failed）
- 9 失败 — `tests/api-integration/a2a-jsonrpc.test.ts`（47 tests | 9 failed）
- 8 失败 — `tests/automation/automation-engine.test.ts`（58 tests | 8 failed）
- 8 失败 — `src/components/dashboard/__tests__/dashboardComponents.regression.test.tsx`（32 tests | 8 failed）
- 8 失败 — `src/test/components/LanguageSwitcher.test.tsx`（19 tests | 8 failed）
- 8 失败 — `src/components/dashboard/__tests__/AgentStatusPanel.test.tsx`（43 tests | 8 failed）
- 8 失败 — `src/lib/agents/scheduler/core/__tests__/agent-scoring.test.ts`（24 tests | 8 failed）
- 8 失败 — `tests/collaboration/RemoteCursor.perf.test.tsx`（10 tests | 8 failed）
- 7 失败 — `src/components/__tests__/T444_boundary.regression.test.tsx`（17 tests | 7 failed）
- 7 失败 — `src/lib/websocket/__tests__/collaboration.test.ts`（35 tests | 7 failed）
- 7 失败 — `src/test/hooks/useLocalStorage.boundary.test.ts`（50 tests | 7 failed）
- 7 失败 — `src/lib/agents/scheduler/core/__tests__/adaptive-learner-boundary.test.ts`（35 tests | 7 failed）
- 7 失败 — `src/lib/monitoring/root-cause/performance-root-cause.test.ts`（32 tests | 7 failed）
- 6 失败 — `tests/lib/workflow/edge-cases-enhanced.test.ts`（66 tests | 6 failed）
- 6 失败 — `src/components/__tests__/HealthDashboard.test.tsx`（30 tests | 6 failed）
- 5 失败 — `src/components/analytics/__tests__/integration.test.tsx`（18 tests | 5 failed）
- 5 失败 — `src/test/api/routes.test.ts`（23 tests | 5 failed）
- 5 失败 — `src/components/dashboard/__tests__/T432_dashboard_regression.test.tsx`（7 tests | 5 failed）
- 4 失败 — `src/test/dark-mode/dark-mode.test.tsx`（17 tests | 4 failed）
- 4 失败 — `src/components/__tests__/GlobalLoader.test.tsx`（8 tests | 4 failed）
- 4 失败 — `src/test/components/GitHubActivity.test.tsx`（9 tests | 4 failed）
- 4 失败 — `src/components/__tests__/TaskBoard.test.tsx`（28 tests | 4 failed）
- 4 失败 — `src/test/components/LoadingSpinner.test.tsx`（5 tests | 4 failed）
- 4 失败 — `tests/websocket/permissions-edge-cases.test.ts`（71 tests | 4 failed）
- 4 失败 — `src/test/lib/date.boundary.test.ts`（68 tests | 4 failed）
- 3 失败 — `src/workflows/nodes/__tests__/advanced-nodes.test.ts`（38 tests | 3 failed）
- 3 失败 — `src/hooks/__tests__/useWorkflowDraft.test.ts`（9 tests | 3 failed）
- 3 失败 — `tests/websocket/rooms-edge-cases.test.ts`（63 tests | 3 failed）
- 3 失败 — `src/lib/ai/code/__tests__/fix-suggester.test.ts`（27 tests | 3 failed）
- 3 失败 — `tests/security/auth-security.test.ts`（32 tests | 3 failed）
- 3 失败 — `src/test/hooks/useDashboardData.test.ts`（4 tests | 3 failed）
- 3 失败 — `src/lib/search/__tests__/sort-filter.test.ts`（33 tests | 3 failed）
- 2 失败 — `tests/lib/workflow/edge-cases-supplement.test.ts`（54 tests | 2 failed）
- 2 失败 — `tests/websocket/connection-stability.test.ts`（30 tests | 2 failed）
- 2 失败 — `tests/lib/workflow/visual-workflow-orchestrator.test.ts`（86 tests | 2 failed）
- 2 失败 — `src/hooks/useDashboardData.test.ts`（18 tests | 2 failed）
- 2 失败 — `src/components/ui/__tests__/Button.test.tsx`（27 tests | 2 failed）
- 2 失败 — `src/hooks/useNotifications.test.ts`（15 tests | 2 failed）
- 2 失败 — `src/test/components/ActivityLog.test.tsx`（10 tests | 2 failed）
- 2 失败 — `tests/unit/database/db-direct.test.ts`（5 tests | 2 failed）
- 2 失败 — `tests/search/advanced-search.test.ts`（98 tests | 2 failed）
- 2 失败 — `tests/lib/ai/code-reviewer.test.ts`（33 tests | 2 failed）
- 2 失败 — `src/hooks/__tests__/useThemeEnhanced.test.ts`（31 tests | 2 failed）
- 2 失败 — `src/lib/hooks/__tests__/useRealtimeAnalytics.test.ts`（17 tests | 2 failed）
- 2 失败 — `src/test/lib/date.test.ts`（23 tests | 2 failed）
- 2 失败 — `src/app/api/export/__tests__/route.test.ts`（4 tests | 2 failed）
- 2 失败 — `src/app/api/ratings/[id]/__tests__/t735-coverage.test.ts`（6 tests | 2 failed）
- 2 失败 — `tests/integration/monitoring/performance.test.ts`（17 tests | 2 failed）
- 2 失败 — `tests/lib/workflow/version-service.test.ts`（20 tests | 2 failed）
- 2 失败 — `src/lib/monitoring/alert/__tests__/channels.test.ts`（26 tests | 2 failed）
- 2 失败 — `src/components/ai-report/__tests__/ai-report.test.tsx`（19 tests | 2 failed）
- 2 失败 — `tests/unit/performance/performance-optimization.test.ts`（12 tests | 2 failed）
- 2 失败 — `src/app/api/stream/health/route.test.ts`（6 tests | 2 failed）
- 2 失败 — `tests/performance/scheduler-performance.test.ts`（35 tests | 2 failed）
- 1 失败 — `src/components/UserSettings/__tests__/T890-user-settings-api-wiring.test.tsx`（10 tests | 1 failed）
- 1 失败 — `tests/unit/cache/cache-manager.test.ts`（46 tests | 1 failed）
- 1 失败 — `src/test/components/SocialLinks.test.tsx`（15 tests | 1 failed）
- 1 失败 — `src/test/components/ThemeToggle.test.tsx`（5 tests | 1 failed）
- 1 失败 — `src/components/__tests__/AnimatedProgressBar.test.tsx`（35 tests | 1 failed）
- 1 失败 — `src/test/components/SettingsButton.test.tsx`（5 tests | 1 failed）
- 1 失败 — `src/components/__tests__/ErrorBoundary.test.tsx`（19 tests | 1 failed）
- 1 失败 — `src/test/components/ErrorBoundary.test.tsx`（9 tests | 1 failed）
- 1 失败 — `src/lib/realtime/__tests__/realtime.edge-cases.test.ts`（61 tests | 1 failed）
- 1 失败 — `src/hooks/__tests__/hooksBoundary.test.ts`（13 tests | 1 failed）
- 1 失败 — `src/lib/export/batch/__tests__/batch-exporter.test.ts`（37 tests | 1 failed）
- 1 失败 — `src/components/__tests__/MemberCard.test.tsx`（32 tests | 1 failed）
- 1 失败 — `src/lib/websocket/__tests__/message-store.e2e.test.ts`（43 tests | 1 failed）
- 1 失败 — `src/components/dashboard/__tests__/ActivityChart.test.tsx`（18 tests | 1 failed）
- 1 失败 — `src/components/analytics/__tests__/AnalyticsChart.test.tsx`（18 tests | 1 failed）
- 1 失败 — `src/components/chat/__tests__/T432_chat_dashboard_regression.test.tsx`（9 tests | 1 failed）
- 1 失败 — `tests/components/WorkflowEditor/AutoLayout.test.tsx`（12 tests | 1 failed）
- 1 失败 — `tests/trace/StructuredLogger.test.ts`（51 tests | 1 failed）
- 1 失败 — `src/lib/realtime/__tests__/websocket.test.ts`（28 tests | 1 failed）
- 1 失败 — `src/test/hooks/useGitHubData.test.ts`（11 tests | 1 failed）
- 1 失败 — `src/lib/__tests__/memory-leak.test.ts`（25 tests | 1 failed）
- 1 失败 — `tests/trace/TraceManager.test.ts`（53 tests | 1 failed）
- 1 失败 — `tests/websocket/message-store-edge-cases.test.ts`（82 tests | 1 failed）
- 1 失败 — `src/lib/monitoring/root-cause/performance-budget.test.ts`（51 tests | 1 failed）
- 1 失败 — `tests/lib/ai/bug-detector.test.ts`（42 tests | 1 failed）
- 1 失败 — `src/lib/ai/code/__tests__/integration.test.ts`（11 tests | 1 failed）
- 1 失败 — `tests/unit/monitoring/anomaly-detector.test.ts`（59 tests | 1 failed）
- 1 失败 — `tests/economy/credit.test.ts`（25 tests | 1 failed）
- 1 失败 — `src/lib/monitoring/alert/__tests__/rules.test.ts`（28 tests | 1 failed）
- 1 失败 — `tests/unit/workflow/visual-workflow-orchestrator.test.ts`（7 tests | 1 failed）
- 1 失败 — `src/components/ai-report/__tests__/AIReportGenerator.test.tsx`（35 tests | 1 failed）
- 1 失败 — `src/components/UserProfile/UserProfile.test.tsx`（35 tests | 1 failed）
- 1 失败 — `src/tools/__tests__/T934-agent-cli.test.ts`（51 tests | 1 failed）
- 1 失败 — `src/tools/__tests__/T928-agent-cli.test.ts`（49 tests | 1 failed）

## 分类：真实失败 vs 环境问题

### 真实失败（测试/实现漂移，绝大多数）

抽样复跑 `tests/unit/permissions/permissions.test.ts` 与 `src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts` 确认主因是**实现与测试的 API/期望漂移**，例如：

- 权限模块：角色名预期 `Admin`/`User`，实现返回中文「管理员」/「普通用户」（i18n 化）；`checkPermission`/`checkPermissions` 已非函数（导出变更）→ 大量 `TypeError: checkPermission is not a function`；`user.roles is not iterable`。此类为**契约漂移**，需决定以实现还是测试为准后批量对齐，非环境问题。
- 大量 API route/coverage 测试整文件全灭（如 t734 60/60、t743-run 24/25、performance/alerts 19/19、demo/task-status 17/17），疑为 mock/路由签名漂移或共享 setup 变更导致的系统性失败，建议优先按文件抽样确因后再批量修。
- 组件类整文件失败（如 TeamStatusPanel 19/19、ChatMessage 16/16、useWebSocket 16/22）多为渲染/jsdom 环境或组件 props 变更，需逐文件确认。

日志中 `ECONNREFUSED`/`ETIMEDOUT` 各仅约 8 处，多出现在被 mock 的告警/网络用例的 stderr 中，非失败主因。未见 `Cannot find module` 类收集错误。

### 环境问题（少数）

- `tests/integration/direct-sqlite-test.test.ts` — 0 tests：集成/DB 类（direct-sqlite、web-vitals-db），很可能需真实 DB/服务环境，单独归类为环境依赖，不计入真实断言失败。
- `tests/integration/web-vitals-db.test.js` — 0 tests：集成/DB 类（direct-sqlite、web-vitals-db），很可能需真实 DB/服务环境，单独归类为环境依赖，不计入真实断言失败。
- 另：`timeout 1200` 截断属执行环境限制（套件过长），非测试失败本身。

## 建议下一步（供主代理派单）

1. 分片全量补跑：按目录 `vitest run src/app/api`、`tests/unit`、`src/components` 等分片，得到完整基线。
2. 优先处理 Top 文件：t734-coverage(60)、permissions(34)、tasks.route(33)、t739-misc-api(28)、t742-admin-rca(26)、t743-run(24)。
3. 权限模块先定契约（中文角色名 + 新函数签名）再批量改测试，避免逐个试错。
4. 0-test 的两个 DB 集成文件单独在有 DB 的环境验证或明确排除。


## 原始日志
`/tmp/r255-test.log`（清理后 `/tmp/r255-clean.log`，本机临时文件，未入仓）。
