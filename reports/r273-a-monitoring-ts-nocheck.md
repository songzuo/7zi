# R273-A — monitoring 范围 `@ts-nocheck` 摘除报告

日期：2026-12-15（Asia/Shanghai）
范围（任务指定）：`src/lib/monitoring/__tests__`、`src/lib/monitoring` 根目录非 __tests__ 的 `.ts`、`src/lib/monitoring/alert/__tests__`、`src/lib/monitoring/alert/channels/__tests__`
明确排除：`src/lib/monitoring/root-cause/**`（归 R273-C）

## 处理文件清单（28 个）

全部仅删除首行 `// @ts-nocheck` 一行，`git diff` 每文件均为 1 deletion、0 addition；未新增任何 `@ts-ignore` / `@ts-expect-error`，未新增 `any`，运行时代码零变更。

`src/lib/monitoring/__tests__/`（21）：
- T810-prometheus.test.ts
- T832-anomaly-detector.test.ts
- alert-deduplication.test.ts
- alert-manager.test.ts
- alerts.test.ts
- budget-controller.test.ts
- budget.test.ts
- enhanced-anomaly-detector-advanced.test.ts
- enhanced-anomaly-detector.integration.test.ts
- enhanced-anomaly-detector.test.ts
- health.test.ts
- integration.test.ts
- metrics-aggregation.test.ts
- metrics-boundary.test.ts
- optimized-metrics-aggregator.test.ts
- optimized-monitoring-integration.test.ts
- performance-metrics.test.ts
- performance.config.test.ts
- performance.monitor.test.ts
- root-cause.test.ts
- sms-webhook-channels.test.ts

`src/lib/monitoring/alert/__tests__/`（2）：
- channels.test.ts
- rules.test.ts

`src/lib/monitoring/alert/channels/__tests__/`（1）：
- T879-slack.test.ts

`src/lib/monitoring/` 根目录（4）：
- performance-metrics.test.ts
- performance-trend-aggregation.test.ts
- performance-trend.test.ts
- websocket-monitor.test.ts

## 每文件修复方式摘要

- 28/28 文件：删除首行 `// @ts-nocheck` 后，`tsc -p tsconfig.test.json` 对本范围文件报告 **0 个类型错误**，
  无需任何 narrowing / cast 修复。推测这些测试文件在加 `@ts-nocheck` 后，被测实现与
  `vitest/globals` 类型已演进对齐，历史错误已自行消失（注意 `tsconfig.json` 本就
  exclude `__tests__/*.test.*`，故须用 `tsconfig.test.json` 校验）。
- 根目录 4 个 `*.test.ts` 同样 0 错误（它们在默认 tsconfig 中被 `src/**/*.test.ts` exclude，本次用 test tsconfig 验证）。

## 验证命令与结果

1. 范围扫描：
   `grep -rl '@ts-nocheck' src/lib/monitoring --include='*.ts' --include='*.tsx'`
   → 35 个命中，其中 7 个属 `root-cause/**`（排除，归 R273-C），28 个属本范围。
   摘除后复扫本范围：仅剩 `__tests__/T832_报告.md`（markdown 文档提及，非代码），`.ts` 代码文件 0 残留。

2. 类型检查（全量 test tsconfig，含并行 worker 的在制品）：
   `NODE_OPTIONS='--max-old-space-size=8192' ./node_modules/.bin/tsc --noEmit -p tsconfig.test.json`
   → exit 2，仅 2 条错误，**均不在 monitoring 范围**，而在并行 worker 在制品：
   `src/lib/plugins/PluginLoader.ts(157,74)` 与 `(185,74)` `TS1388: Constructor type notation must be parenthesized...`
   该文件 diff 显示正在被他 worker 改造（import 拆分中），与本任务无关，未触碰。
   过滤 `grep 'src/lib/monitoring' tsc输出` → **0 条**。

3. 相关测试（本范围 28 文件一次跑）：
   `./node_modules/.bin/vitest run <28 files>`
   → **Test Files: 26 passed, 2 failed；Tests: 1033 passed, 3 failed (1036)**
   3 个失败（均为运行时断言失败，与仅删除注释行无因果关系；这些文件的 diff 确认只有删 nocheck 一行）：
   - `alert/__tests__/channels.test.ts` › should detect missing email API key
     （expect errors toContain 'Email: Missing API key'）
   - `alert/__tests__/channels.test.ts` › should match channels by alert name regex
     （expect 'webhook' not in matched channels）
   - `alert/__tests__/rules.test.ts` › should provide engine statistics
     （rulesByType 实际 `{threshold:2, trend:1}`，期望含 `periodic:0, threshold:1,...`）
   这 3 个是被测实现与测试期望之间的既存契约漂移，按任务要求「停在类型修复层面、不改业务逻辑」，
   仅在此标注，未作修复。

## 剩余未摘除及原因

- 本范围内：无。28/28 全部摘除且类型检查通过。
- `src/lib/monitoring/root-cause/**` 尚有 7 个 `@ts-nocheck` 文件
  （`__tests__/T801-performance-waterfall-enhanced.test.ts`、`bottleneck-detector.test.ts`、
  `diagnostic-suggestion-generator.test.ts`、`performance-budget.test.ts`、`performance-root-cause.test.ts`、
  `performance-waterfall.test.ts`、`slow-request-tracker.test.ts`）——按分工归 R273-C，本任务未触碰。
  注：`git diff --stat` 中这 7 个文件各显示 1 deletion，为 R273-C 并行 worker 的在制品，非本子代理所改。

## 约束遵守

- 未回退/覆盖他人未提交改动；未做 git reset/checkout/commit/push；未提交 `.env.production`。
- 未新增 `@ts-ignore`/`@ts-expect-error`，未用 `any` 糊类型。
- 修改范围严格限于任务指定 4 个目录/根目录文件。

## 备注给主管

- 全量 tsc exit 2 的 2 个 PluginLoader TS1388 错误属并行在制品，合并前需该 worker 收尾（加括号或拆 intersection）。
- 3 个既存运行时断言失败建议另开契约对齐任务（channels 校验文案/路由匹配、rules 统计口径），不在本次类型摘除范围内。
