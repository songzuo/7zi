# 代码优化审计报告 — dev-task-20261209-opt

- 日期：2026-12-09
- 审计子代理：A【代码优化审计】（只读扫描，未改任何代码）
- 范围：`src/` 与 `7zi-frontend/src/`
- 方法：`rg`/`find`/`diff` 统计。口径说明：**代码口径** = `*.ts/tsx/js/jsx` 且排除 `__tests__/**`、`*.test.*`、`examples*/*example*`、`*.md`（demo 页单列说明）；原始口径含 md/test/examples。
- 铁律遵守：未执行 git reset/clean/force push，未修改任何已有未提交文件，仅新建本报告。

## 1. 统计数（证据可复现）

| 指标 | src/ | 7zi-frontend/src/ | 合计 / 备注 |
|---|---|---|---|
| 代码文件数（ts/tsx/js/jsx/vue） | 2198 | 952 | 3150 |
| `console.*` 原始（含 md/test/examples） | — | — | 2373 |
| `console.*` 代码口径 | 742 | 320 | **1062** |
| `console.log` 代码口径 | 264 | 55 | **319** |
| `console.debug` 代码口径 | 12 | 1 | 13 |
| 真实 TODO（`\bTODO\b`，代码口径） | ~15 | ~30 | **45** |
| FIXME / HACK（代码口径） | 0 | 0 | **0** |

复现命令示例：
```
rg -n "console\.(log|warn|error|debug|info)" src -g '*.ts' -g '*.tsx' -g '*.js' \
  -g '!**/__tests__/**' -g '!**/*.test.*' -g '!**/examples*' -g '!**/*example*' -g '!**/*demo*'
rg -n "\b(TODO|FIXME|HACK)\b" src 7zi-frontend/src -g '*.ts' -g '*.tsx' -g '!**/__tests__/**' -g '!**/*.test.*'
```
注：`console.warn/error` 多在 catch/错误边界，属可保留但宜收敛到统一 logger；`console.log/debug` 是主要残留噪声（332 处）。

### console.log 代码口径 Top 文件（文件:计数）
```
38 src/lib/keyboard-shortcuts/shortcut-config.ts        （另含全仓 console.log 分布中 ll. 27,37,47,... 规律性每配置一条）
22 src/lib/utils.deepClone.test-light.ts               （实际为轻量测试脚本，应移出生产路径/改 .test 命名排除）
22 src/lib/performance/budget-control/budget-linter.ts （CLI linter，输出型日志，需与库代码区分）
16 src/lib/ai/integration.ts                           （ll.245-369 集中）
15 src/fix-i18n.js                                     （一次性修复脚本，建议移 scripts/ 并加退出）
10 src/tools/agent-cli.ts                             （CLI 工具，log 多为用户输出，低优先）
 9 7zi-frontend/src/components/keyboard/KeyboardShortcutsDemo.tsx（demo 组件）
 8 src/lib/debug/DiagnosticEngine.ts
 8 src/lib/collab/server/server.ts
 7 src/components/dashboard/QuickActions.tsx           （ll.129,139,149,159,169,180,190 —— 明显调试残留）
 7 src/lib/log-aggregator/LogAggregator.ts
 6 src/lib/keyboard-shortcuts/shortcut-config.ts 之外: shortcut-manager.ts
 6 src/lib/debug/AlertIntegration.ts                   （ll.150-157）
 5 src/lib/prefetch/prefetch-provider.tsx
 5 7zi-frontend/src/app/mobile-optimization-v1130/page.tsx（demo 页）
```
原始口径（rg -c console.log）还显示大量 examples/tests：如 `src/lib/workflow/examples.ts:83`、`7zi-frontend/src/lib/alerting/examples.ts:68`、`src/lib/execution/examples.ts:51`（frontend）——这类不建议机械删除，应在 lint 中排除 examples。

## 2. TODO 分布（45 处真实 TODO，代码口径；FIXME/HACK = 0）

按主题聚类（代表行号）：

| 主题 | 证据（文件:行号） | 性质 |
|---|---|---|
| 未接真 API（占位实现） | `7zi-frontend/src/components/rooms/RoomDetail.tsx:84,114,145`；`RoomPanel.tsx:128,147,169`；`src/lib/offline/sync-manager.ts:410`；`7zi-frontend/src/app/api/search/route.ts:84,167`；`app/api/data/import/route.ts:74,120` | 功能缺口，非优化 |
| 未接后端集成 | `7zi-frontend/src/app/pricing/page.tsx:278`；`app/register/page.tsx:176`；`app/dashboard/page.tsx:31,35`；`components/feedback/FeedbackModal.tsx:196` | 功能缺口 |
| 通知/告警通道未实装 | `7zi-frontend/src/lib/performance/alerting/channels.ts:35,113,159,169,223,264`（6 处，含 Telegram/webhook/sound） | 功能缺口（前端副本） |
| 工作流集成未完成 | `7zi-frontend/src/lib/automation/automation-engine.ts:993,1021,1110`；`automation-hooks.ts:192`；`components/WorkflowEditor/hooks/useWorkflowExecution.ts:84,127` | 功能缺口 |
| zundo 撤销重做 | `7zi-frontend/src/components/WorkflowEditor/stores/workflow-editor-store-v110.ts:17,493,495` | 技术债 |
| 硬编码用户 | `7zi-frontend/src/components/WorkflowVersionHistoryPage.tsx:88` `rollbackBy:'user@example.com' // TODO:Get from auth` | **应优先修（正确性）** |
| 中间件类型兼容 | `7zi-frontend/src/app/api/feedback/route.ts:201` `withAuth expects context but withRateLimit doesn't pass it` | 技术债 |
| 性能清理 | `src/lib/performance-optimization.ts:125`（PurgeCSS）；`src/lib/websocket/collaboration-handlers.ts:649`（只清相关会话） | 优化项 |
| 邮件/邀请 | `src/lib/auth/tenant/cross-tenant.ts:130` | 功能缺口 |
| 示例/描述性（非欠债） | `src/lib/search/unified-search.ts:457`（历史 TODO 说明）；`src/lib/ai/code/fix-suggester.ts:244,344,584`（生成代码模板中的 TODO） | 误报，勿删 |

结论：TODO 不是“残留注释”而是**未完成功能清单**，不应做批量删除式清理；建议转 issue 并给每条加负责人/期限，示例类作豁免名单。

## 3. 重复工具函数（重点线索，均有行号证据）

### 3.1 完全相同文件（最高确定性重复）
- `7zi-frontend/src/lib/utils.ts` 与 `7zi-frontend/src/core/utils/utils.ts`：`diff -q` 结果 **IDENTICAL**。同含 `cn:51`、`truncateText:111`、`debounce:126`、`throttle:147`。二选一保留、另一处改 re-export，是零行为变化的去重。

### 3.2 debounce / throttle 多处实现（至少 9 份）
```
src/lib/utils/async.ts:24,95            src/lib/search/debounce.ts:16,140 (+ Leading:42, Cancellable:73)
src/lib/collab/utils/id.ts:29,51        src/lib/log-aggregator/utils/helpers.ts:286,306
src/lib/monitoring/websocket-monitor.ts:37,48（文件内私有）
src/components/Collaboration/RemoteCursor/useRemoteCursors.ts:55（仅 throttle）
7zi-frontend/src/lib/utils.ts:126,147  = core/utils/utils.ts:126,147（见 3.1）
7zi-frontend/src/lib/pwa/utils.ts:99,121
7zi-frontend/src/features/dashboard/utils/format.ts:216,238
src/lib/inp-optimization.ts:19-20      （已收敛：import 后 re-export，是正确范例）
```
全仓 `rg -w debounce` 139 处、`throttle` 132 处引用面大，统一实现收益高但迁移风险在签名差异（`...args:never[]` vs `unknown[]`、是否带 cancel/flush）。

### 3.3 generateId 多处实现（≥10 份）
```
src/lib/utils/id.ts:35                  src/lib/collab/utils/id.ts:8
src/lib/a2a/types.ts:261                src/lib/offline/offline-store.ts:379
src/lib/auth/repository.ts:50           src/lib/auth/tenant/cross-tenant.ts:39
src/lib/tenant/service.ts:27            src/stores/walletStore.ts:82 / uiStore.ts:173（私有）
src/components/workflow/WorkflowEditor.tsx:77 / WorkflowEditorEnhanced.tsx:63（私有，前缀版）
7zi-frontend/src/lib/audio/utils.ts:202 7zi-frontend/src/lib/evomap/gateway.ts:43
```
`rg -w generateId` 215 处。多数仅 id 生成方式不同（Math.random vs crypto.randomUUID vs 前缀+计数），统一时需逐个核对是否依赖可预测性/唯一性域。

### 3.4 formatDate / cn / truncate / deepClone / sleep / retry 家族重复
- `formatDate`：`src/lib/date.ts:46`、`src/i18n/utils.ts:10`、`src/i18n/hooks.ts:230`、`src/stores/walletStore.ts:96`、`src/lib/websocket/dashboard/RoomList.tsx:42`，及 frontend 组件内私有版 `RoomDetail.tsx:60`、`BackupList.tsx:107`、`DraftListPanel.tsx:55` 等；`formatDateTime` 44 处引用相对集中于 `src/lib/date.ts:55`。
- `cn`：canonical-shaped 的 `src/lib/utils/ui.ts:18` 与 frontend `lib/utils.ts:51` 并存，另有私有版 `src/components/dashboard/QuickActions.tsx:63`、`RecentActivity.tsx:79`、`DashboardStats.tsx:58`、`7zi-frontend/.../AnalyticsDashboard.tsx:185`。
- `deepClone`：`src/lib/utils/clone.ts:21`（带 WeakMap 环处理，最完善）、`src/lib/collab/utils/id.ts:69`、`7zi-frontend/src/features/dashboard/utils/format.ts:256`；91 处引用。
- `truncate*`：`truncateText`（frontend utils:111，6 处引用）、`truncateString`（`7zi-frontend/src/lib/validation.ts:261` 与 `shared/lib/validation.ts:196`，10 处）、`src/lib/collaboration/rooms.ts:351 truncateRoomName`、`src/lib/export/utils/formatters.ts:133 truncateFormatter`、`src/lib/monitoring/utils.ts:115 truncateObject` —— 命名近似、语义各异，不可盲目合并。
- `sleep/retry/delay`：`src/lib/utils/async.ts:329,364`、`src/lib/utils/retry.ts:136,212,294,325`、`7zi-frontend/src/lib/error-reporting/retry.ts:388,417,485`、`src/test/mocks/fetch-mock.ts:402 delay`。
- `isEmpty`：`src/lib/utils/validation.ts:148`、`7zi-frontend/src/lib/validation.ts:157`、`shared/lib/validation.ts:82`、`lib/validation/form-validator.ts:434`（84 处引用）。

### 3.5 Logger 家族并存（≥6 套）
```
src/lib/logger/index.ts:131,474 (499行)      src/lib/trace/StructuredLogger.ts:166 (578行)
src/lib/observability/logging/StructuredLogger.ts:37 (466行)
7zi-frontend/src/lib/logger.ts:119,274 (283行) 7zi-frontend/src/shared/lib/logger.ts:185,341 (348行, 与上者 differ)
7zi-frontend/src/lib/audit/logger.ts:19  与  features/audit/lib/logger.ts:20（近似名类 AuditLogger 双份）
src/lib/audit/audit-logger.ts:25 / config-center/audit-logger.ts:80 / security/rbac/audit-logger.ts:268（三份 AuditLogger）
```
这是 console 残留的根因之一：无唯一入口时各模块自创日志。收敛到 1 个结构化 logger + 1 个 audit logger 的收益/风险比优于逐处删 console。

### 3.6 JWT 双副本（需人工比对，不可自动合并）
`src/lib/auth/jwt.ts`（385 行）vs `7zi-frontend/src/lib/auth/jwt.ts`（181 行）vs `7zi-frontend/src/features/auth/lib/jwt.ts`（193 行，后两者 differ）。涉及安全语义，只做比对清单、不建议本轮触碰。

## 4. 未使用导出线索（启发式，非定论）

方法局限：全仓两遍扫描的精确引用计数在本次审计中超时，故改为对 utils 族导出做 `rg -w <name>` 定点计数（快速、每项 <1s）。**计数含定义本身、测试与注释**，cnt≤3 仅为“可疑线索”，须以 `tsc --noUnusedLocals`/`knip` 复核后才可删。

定点结果（引用面，非未使用）：`debounceLeading` 6 处、`debounceCancellable` 10 处、`truncateText` 6 处、`debounceDOM` 5 处——均非死代码，但属低频导出，是优先审查对象。更值得先查的模式是 barrel `export *` 泛滥（见下），它会让 tree-shaking 与死代码判定都失真：

```
src/lib/websocket/index.ts:101 export * from './types'   src/lib/sse/index.ts:7,10,13 export *
src/lib/observability/index.ts:41-66 export * ×6          src/lib/log-aggregator/index.ts:62 export *
src/lib/debug/index.ts:36 / config-center/index.ts:9 / backup/index.ts:17 / a2a/index.ts:7 / import/index.ts:8 export * from './types'
```
建议工具化复核（只读命令，不在本轮执行改码）：
```
npx knip --reporter compact        # 或 ts-prune / ts-unused-exports
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
```

## 5. Top 10 建议（按 收益/风险/工作量）

| # | 建议 | 收益 | 风险 | 工作量 | 证据 |
|---|---|---|---|---|---|
| 1 | 删除完全相同文件二选一：`frontend lib/utils.ts` vs `core/utils/utils.ts`（IDENTICAL），另一处改 re-export 或删并改 import | 中（消除双维护） | 低 | S（0.5d） | §3.1 |
| 2 | 统一 logger 入口（backend 一套、frontend 一套），console.log/debug 逐步替换而非直删；先在 ESLint 开 `no-console`（warn 级，排除 warn/error 与 logger 实现文件、CLI、examples） | 高（1062 处收敛路径） | 低-中 | M（2-4d 分批） | §1, §3.5 |
| 3 | 清理确定性调试残留：`QuickActions.tsx:129-190`、`AlertIntegration.ts:150-157`、`i18n/hooks.ts:48`、`prefetch-provider.tsx` 中 log 等一批 | 中 | 低 | S | §1 Top 表 |
| 4 | 一次性脚本出仓：`src/fix-i18n.js`(15 log)、`src/lib/utils.deepClone.test-light.ts`(22 log) 移 `scripts/` 或改名 `.test.` 并排除 lint | 中（生产-bundle 卫生） | 低 | S | §1 |
| 5 | 统一 debounce/throttle 到 `src/lib/utils/async.ts`（含 cancel 变体来自 `search/debounce.ts`），逐签名迁移 | 高（139/132 处引用） | 中 | M（3-5d） | §3.2 |
| 6 | 统一 generateId 到 `src/lib/utils/id.ts`（优先 crypto.randomUUID），私有版逐个替换并核对唯一性需求 | 高（215 处） | 中 | M | §3.3 |
| 7 | formatDate/formatCurrency 收敛到 `src/lib/date.ts` + i18n 版，删组件内私有 formatDate | 中 | 低-中 | M | §3.4 |
| 8 | 硬编码 `rollbackBy:'user@example.com'` 改取 auth 会话（`WorkflowVersionHistoryPage.tsx:88`）——虽属功能缺口，但正确性优先 | 高（正确性） | 低 | S | §2 |
| 9 | TODO 建账：45 条转 issue 并打标签（功能缺口/技术债/误报豁免），清零“假 TODO”（模板字符串内），禁止再新增无编号 TODO（lint `todo-comment` 或 CI grep 审计） | 中 | 低 | S-M | §2 |
| 10 | 引入 knip 做未使用导出基线（先出报告不删码），优先处理低频导出与 `export *` barrel | 中-高 | 低（先只报告） | S（0.5d） | §4 |

补充约束：建议 5/6/7 涉及大量文件，在现有多 worker 未提交改动（git status 大量 M）下**必须等工作树干净或逐文件协调后再动**，避免冲突放大。

## 6. 可安全自动修复的 3 项建议（仅建议，未执行）

1. **ESLint `no-console` 增量引入**：`"no-console": ["warn", { "allow": ["warn","error"] }]`，并在 overrides 中放行 `**/examples/**`、`**/*.test.*`、`src/tools/**`、`src/lib/logger/**`、`*linter*`/`*demo*`。纯配置、零运行时行为变化、可一键回滚。预计先亮起约 319 处 log + 13 处 debug。
2. **相同文件去重（建议 1 的自动形态）**：保留 import 量大的一侧为实现、另一侧改为 `export * from '<canonical>'`，或用 codemod 批量改 import 路径后删副本。可用 `diff -q` 门禁：仅当两文件 byte-identical 时才允许自动执行。
3. **生成式脚本/测试文件改名排除**：将 `src/fix-i18n.js`、`src/lib/utils.deepClone.test-light.ts`、`src/lib/plugins/__probe__/probe.ts` 移入 `scripts/`（或加 `.test-light.` 排除规则同步进 tsconfig/eslint ignore）。不改逻辑、仅移动 + 路径更新，`git mv` 可追溯回滚。

禁止自动化的项（明确）：JWT 三副本、Logger 家族合并、validation.ts 与 shared/lib/validation.ts（diff 197 行，非相同）、任何 `console.error` 在错误边界的删除——均需人工比对。

## 7. 未尽事项 / 风险提示

- 未使用导出仅做了定点 `rg -w` 启发式，全仓精确计数超时未完成；结论中的“线索”必须经 knip/ts-prune 复核后方可行动。
- `console.*` 原始 2373 与代码口径 1062 的差值主要来自 md 文档示例、tests、examples（如 workflow/examples.ts 83、alerting/examples.ts 68），做清理 KPI 时须固定口径，否则会“越清越多”。
- 本报告建议均未执行；工作树当前有大量他人未提交改动，任何建议落地前应先确认文件无冲突归属。
