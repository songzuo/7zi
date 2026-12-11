# T876 — src/lib 测试覆盖缺口扫描（2026-12-11）

> 只读巡检，未改代码、未 commit/push。方法：模块级（是否存在 `__tests__/` 或同名 `.test.ts`）+ 文件级（该源文件是否被任一测试以静态/动态/`vi.mock` import 引用，含 `@/lib` 别名与 `.js→.ts` 后缀）。历史编号核查范围：`src/lib` 全部文件名中的 `T8xx`，以及 `docs/reports/` 目录。

## 结论速览

- `src/lib` 共 **74 个模块目录**：**73 个已有测试文件**，仅 `partner` 无（且该目录在本工作副本中只有一份 T711 报告、无源码，见下）。
- 模块级"P0 未覆盖"实际为零；真正的缺口在**文件级**：少数真实逻辑文件从未被任何测试 import。
- 历史编号：`src/lib` 内已用 T801–T879（缺口号 800/839/846/847/849/854/856/857/858/860/861/865 在 hooks/components/api 等 lib 外目录已占用，不可复用）；**T876 本身未被占用，正是本报告**；下一个安全号段为 **T880+**（880–895 经核查 lib 内全空闲）。

## 1. 已覆盖模块（73/74）

每个模块均有 `__tests__/*.test.ts(x)` 或同名 `.test.ts`（计数为测试文件数）：

`a2a`(3) `agents`(46) `ai`(41) `alerting`(5) `api`(10) `approval`(4) `audit`(6) `audit-log`(18) `auth`(21) `automation`(1) `backup`(9) `billing`(6) `cache`(13) `collab`(5) `collaboration`(4) `config-center`(8) `crypto`(4) `data-pipeline`(6) `db`(38) `debug`(6) `economy`(7) `error`(2) `errors`(2) `export`(14) `fallback`(4) `feedback`(4) `health-monitor`(7) `hooks`(3) `i18n`(1) `import`(6) `keyboard-shortcuts`(3) `learning`(4) `log-aggregator`(29) `logger`(4) `mcp`(8) `message-queue`(36) `middleware`(18) `monitoring`(50) `multi-agent`(6) `multimodal`(5) `notifications`(3) `observability`(9) `offline`(5) `performance`(28) `permissions`(12) `plugins`(13) `prefetch`(6) `rate-limit`(8) `rate-limit-dashboard`(4) `rate-limiting-gateway`(8) `rca`(2) `react-compiler`(10) `realtime`(15) `redis`(3) `search`(10) `security`(20) `sentry`(1，测 `src/lib/sentry.ts`) `seo`(1) `services`(8) `sse`(4) `storage`(2) `tenant`(4) `tools`(1) `trace`(4) `tracing`(3) `types`(2) `undo-redo`(4) `utils`(20) `validation`(7) `voice-meeting`(1) `webhook`(1) `websocket`(29) `workflow`(30)

P0 域抽查（模块级均已覆盖）：`auth` T844/T851/T852、`crypto` T844/T851、`billing` T845、`error(s)` T841+单测、`export` t650 系列、`audit` T863、`audit-log` T808/T812/T813/T824/T844/T868、`db` T825/T837/T850/T851/T867、`security` T844/T851、`permissions` t554/t660/t680/t683、`tenant` t559、`economy` T845。

松散文件（`src/lib/*.ts`）：共 25 个源文件，22 个被测试覆盖（含 `server-init.ts` 由 T862 动态 import 覆盖、`sentry.ts` 由 T829 覆盖）；未覆盖见下表第 1、10 行。

## 2. 未覆盖 / 薄弱项（按业务关键度排序）

"建议用例数下限"为新建文件应含的真实 `it` 数；路径遵循既有约定 `src/lib/<mod>/__tests__/<Mod>-<Topic>.test.ts`。

| # | 优先级 | 模块 / 文件 | 建议测试文件路径 | 建议用例下限 | 已有历史任务 |
|---|---|---|---|---|---|
| 1 | P0 | 松散文件 `src/lib/error-handler.ts`（服务端错误工具，唯一完全未测的 loose 源文件；疑似无人引用，须先 grep 确认活/死） | `src/lib/__tests__/T880-error-handler.test.ts` | 12 | 无（T841 只测 `global-error-handlers.ts`；`api/error-handler` 由 T803 覆盖，勿混） |
| 2 | P0 | `auth/repository-optimized.ts` | `src/lib/auth/__tests__/Auth-RepositoryOptimized.test.ts` | 10 | 无（`repository.ts` 已有 `repository.test.ts`） |
| 3 | P0 | `auth/tenant/service.ts` | `src/lib/auth/__tests__/Auth-TenantService.test.ts` | 10 | 无（`auth/tenant` 已有 cross-tenant/tenant-auth/middleware 测试，但不含 service） |
| 4 | P0 | `src/lib/tenant/middleware.ts`（注意与 `auth/tenant/middleware.ts` 是两个文件，后者已由 T552 覆盖） | `src/lib/tenant/__tests__/Tenant-Middleware.test.ts` | 8 | t559-tenant-coverage（未含此文件） |
| 5 | P0 | `permissions/v2/api.ts` + `permissions/v2/repository-v2.ts`（后者仅在 t683 中被 mock，从未真跑） | `src/lib/permissions/__tests__/Permissions-V2ApiRepository.test.ts` | 12 | t683（仅 mock repository-v2） |
| 6 | P0 | `export/xlsx-wrapper.ts`；`export/queue/bull-stub.ts` 为纯 stub，只需 3 条契约冒烟或注明豁免 | `src/lib/export/__tests__/Export-XlsxWrapper.test.ts` | 8（+stub 3） | t650-export-queue（mock 掉 bull-stub 并明言测不到） |
| 7 | P1 | `agents/core/wallet-repository.ts`（涉钱）、`agents/core/repository.ts` | `src/lib/agents/__tests__/Agents-WalletRepository.test.ts` | 各 10 | 无 |
| 8 | P1 | `rate-limit/storage.ts` | `src/lib/rate-limit/__tests__/RateLimit-Storage.test.ts` | 8 | 无（memory-store 已测） |
| 9 | P1 | `ai/integration.ts`、`mcp/cli.ts`、`workflow/monitoring/RealtimeService.ts` | `src/lib/ai/__tests__/Ai-Integration.test.ts` 等同名约定 | 各 8 / 6 / 8 | 无 |
| 10 | P1 | 松散文件 `src/lib/user-preferences.ts`（与 `db/user-preferences.ts` 同名两份，后者已测；先确认 loose 版是否死代码，死则删/豁免） | `src/lib/__tests__/T880-user-preferences.test.ts`（若活） | 6 | 无（`db/__tests__/user-preferences.test.ts` 测的是 db 版） |
| 11 | P2 | `agents/scheduler/dashboard/*.tsx`（AgentStatusPanel/Dashboard/ManualOverride/ScheduleHistory/TaskQueueView）+ `scheduler/stores/scheduler-store.ts` | `src/lib/agents/scheduler/__tests__/Scheduler-Dashboard.test.tsx` | 组件各 5、store 10 | 无（T864 只测 scheduler/config） |
| 12 | P2 | `react-compiler/dashboard/CompilerDiagnostics.tsx`、`websocket/dashboard/RoomView.tsx` | 同模块 `__tests__` 同名约定 | 各 5 | 无 |
| 13 | P3（冒烟） | `auth/middleware.ts`（纯 re-export barrel，指向 middleware-rbac） | `src/lib/auth/__tests__/Auth-MiddlewareBarrel.test.ts` | 3 | middleware-rbac 已充分覆盖，barrel 只需冒烟 |

### 不建议新建测试（已确认正当豁免）

- `partner/`：本副本仅有 `T711_报告.md`（自述 7 源文件 1335 行 + `partner.test.ts` 31 用例），但目录未跟踪（`?? src/lib/partner/`）且源码与测试均不在盘上，`grep ensurePartnerSchema/partnerUnitPrice` 全仓无命中。**先恢复源码再谈覆盖，勿凭空建测试。**
- 纯类型文件：`export/types.ts`、`realtime/types.ts`、`undo-redo/types.ts`、`rate-limit-dashboard/types.ts`、`websocket/collab-types.ts`。
- examples/demo/mock/probe：`config-center/examples`、`db/query-cache-examples.ts`、`debug/examples.ts`、`log-aggregator/examples`、`message-queue/examples`、`middleware/examples`、`performance/{budget-control/demo,__mocks__}`、`plugins/__probe__`、`monitoring/sentry-test.ts`、`rate-limit/examples`、`workflow/examples.ts`、`react-compiler` 示例、`rate-limiting-gateway/vitest.config.ts`。

## 3. 建议下一步（3 项）

1. **先定性再补测**：对第 1/10 行两个 loose 文件（`error-handler.ts`、`user-preferences.ts`）做引用图确认——活代码按表补测（T880），死代码走删除/豁免留档，避免为死代码烧测试预算。
2. **按 T880+ 新号段分派 P0 五单**（#2–#6）：auth 两项、tenant middleware、permissions v2 api/repository、export xlsx —— 均为真实逻辑文件、零 import 覆盖，单文件一任务、建议号 T881–T885。
3. **处理 partner 悬案**：核对上游（GitHub `songzuo/7zi`）该目录是否已入库；恢复源码后按 T711 报告口径（31 用例下限）重新验收测试是否存在，不要直接沿用报告结论文字。
