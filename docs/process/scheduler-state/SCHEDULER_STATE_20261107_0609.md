# SCHEDULER_STATE — 2026-11-07 06:09 (R93 实际派发)

## 调度器动作（cron 2a4c61fb 持续工作调度器）

上一轮 R92 派发的 T510~T514 五个 worker **全部已完成**（05:39~05:42 落盘报告，均有实际新增
测试文件：mcp/auth.test.ts、mcp/tools.test.ts、health-monitor/{failure-detector,health-checker,
recovery-manager}.test.ts、log-aggregator/parser.test.ts、config-center/{config-cache,config-manager,
version-manager}.test.ts、plugins/PluginRegistry.test.ts）。

本轮核查：R92 结束时活跃 **0 个** → 补派 **5 个**新 worker。

## 派发结果（全部 minimax/MiniMax-M2.7，5/5 status=running 已核验）

| worker | 独占路径 | 目标 | childSessionKey | runId |
|---|---|---|---|---|
| T515-middleware | `src/lib/middleware/**` | 零覆盖文件 → ≥40 条 | ...663b490b | 3da7561e |
| T516-security | `src/lib/security/**` | 零覆盖文件 → ≥40 条 | ...af8d0279 | a7d23697 |
| T517-realtime | `src/lib/realtime/**` | 零覆盖文件 → ≥40 条 | ...ea342ce9 | 3e84f8c6 |
| T518-rate-limiting-gateway | `src/lib/rate-limiting-gateway/**` | 零覆盖文件 → ≥40 条 | ...20e6dae5 | fbd2af51 |
| T519-prefetch | `src/lib/prefetch/**` | 零覆盖文件 → ≥40 条 | ...9e9bd9da | 475f4859 |

## 当前活跃任务数：5 ✅

## 选域依据

按 `src/lib/*` 生产代码行数 vs 测试文件数比对，取测试密度最低的高体量域：
- middleware 7050 行 / 8 测试文件
- security 7050 行 / 8
- realtime 4612 行 / 7
- rate-limiting-gateway 4266 行 / 6
- prefetch 3004 行 / 2

五域路径两两完全互斥，且与 R92 五域无重叠。

## 全员只读区（与 R92 相同）

`vitest.config.ts`、`package.json`、`pnpm-lock.yaml`、`7zi-frontend/**`、`docs/**`、`memory/**`、
`MEMORY.md`、`HEARTBEAT.md`、`state/**`、`DEV_TASKS_*.md`、`src/lib/{agents,ai,websocket,db,
observability,permissions,rate-limit,message-queue,monitoring,automation,collaboration,trace,tracing,
mcp,health-monitor,log-aggregator,config-center,plugins}/**`、`src/components/**`、`src/hooks/**`、
`src/app/**`、`src/test/**`、`tests/**`。

## 遗留登记

1. **R92 遗留真实 CI 问题（未派单，待下轮）**：根级 CI 用根 `vitest.config.ts`，`setupFiles` 只挂
   `tests/setup.ts`；而 `tests/api-integration/**` 全部 `fetch('http://localhost:3000/api/xxx')` 打真实
   服务器，CI 不起服务 → 100% `TypeError: fetch failed`。`tests/api-integration/vitest.config.ts` 里的
   MSW setup 只在 `npm run test:api` 时生效。需把同一套 MSW handlers 挂到根 setup（动态 import +
   顶层 listen，勿静态 import，勿放 beforeAll）。
2. 工作区 `git status` 大量 M 在制品 —— worker 禁止 commit/reset，主管收工后统一收口。
3. 影子树 `7zi-frontend/src/**` 遗留失败 —— 不进 CI，留「影子树清理」专项。
4. `state/tasks.json` 82 条任务全 completed —— 该文件不反映本调度器 worker 生命周期，不要当活跃度依据。
5. cron 7 个任务里 5 个连续 12-18 次 `rate_limit` 失败 —— minimax 侧配额问题，非代码问题。
