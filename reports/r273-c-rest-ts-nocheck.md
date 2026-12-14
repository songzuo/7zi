# R273-C 其余分区 @ts-nocheck 摘除报告

## 范围与初始计数
按任务范围 grep `@ts-nocheck`：共 **42** 文件。
- `src/lib/monitoring/root-cause/**` (7): __tests__/T801-performance-waterfall-enhanced.test.ts, bottleneck-detector.test.ts, diagnostic-suggestion-generator.test.ts, performance-budget.test.ts, performance-root-cause.test.ts, performance-waterfall.test.ts, slow-request-tracker.test.ts
- `src/lib/undo-redo/__tests__` (3): extra-coverage, manager, middleware
- `src/lib/plugins/**` (4): PluginLoader.ts, PluginManager.ts, PluginSandbox.ts, builtin/plugins/CachePlugin.ts
- `src/lib/services/__tests__` (2): notification-service, notification-storage-email
- `src/lib/export/__tests__` (2), `src/lib/prefetch/__tests__` (1), `src/lib/performance/anomaly-detection/__tests__` (1), `src/lib/multimodal/__tests__` (1)
- `src/lib/logger` (activity-types.test.ts), `src/lib/db` (index.test.ts), `src/lib/collaboration/manager.test.ts`, `src/lib/api/__tests__/error-handler.test.ts`
- `src/components/rating/__tests__` (3), `src/components/team` (2), `src/components/room` (1)
- `src/contexts` (2), `src/hooks` (2), `src/test/security` (1), `src/test/api` (1)
- `src/lib` 根目录 (5): data-import-export.smoke.test.ts, data-import-export.test.ts, performance-optimization.test.ts, search-filter-enhanced.test.ts, timing.test.ts

## 每文件修复摘要
- 38 个测试文件：仅删除首行 `// @ts-nocheck`，无代码改动，行为不变。经 `tsconfig.tests.json`（`src/**/*.test.ts` 覆盖，types vitest+jest-dom）及主 `tsconfig.json` 检查，摘除后无新增类型错误（测试文件在主 tsconfig 中被 exclude，由 tests 配置覆盖；此轮 tests 配置 0 行错误输出）。
- `src/lib/plugins/PluginLoader.ts`：`Plugin` 改为 `import type`（解决 isolatedModules TS2866 与全局同名冲突）；`typeof Plugin` 改为构造签名 `(new () => Plugin)` 并加括号。文件内原有 2 处 `@ts-expect-error`（158,224 行，迁移自旧 @ts-nocheck）保留未新增，报告说明：动态 require 模块实例化类型无法静态收窄，保留原指令。
- `src/lib/plugins/PluginManager.ts`：`execute` 返回 `result as TOutput`（unknown→泛型返回的最小断言，紧邻原逻辑）；原有 1 处 `@ts-expect-error`（291）保留未新增。
- `src/lib/plugins/PluginSandbox.ts`：catch 中 `error: unknown` 用 `error instanceof Error ? error.message : String(error)` 收窄为 `errorMessage`，删除对应已失效的 `@ts-expect-error`，无新增指令。
- `src/lib/plugins/builtin/plugins/CachePlugin.ts`：实现 `Plugin<CachePluginConfig>`，字段 `config: PluginConfig<CachePluginConfig>` 并去掉值层面的 `as CachePluginConfig` 断言；补导入缺失的 `HookRegistry` 类型；删除 3 处已失效/可被正确类型覆盖的 `@ts-expect-error`（原 134/209/315，注：134 处因缺 HookRegistry 导入曾被掩盖，现补导入后一并移除）。

约束遵守：未大面积使用 any；补丁中无新增 `@ts-ignore`/`@ts-expect-error`/`as any`（已 grep 核验 `^\+` 行）；未改行为逻辑（插件处仅类型/收窄）。

## 验证结果
1. 主类型检查：`NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit --skipLibCheck`（默认 tsconfig.json）→ **0 errors**（全仓，含其他 worker 在制品；中途 websocket 等报错为在跑范围他人改动，后续其修复后全绿）。
2. 测试类型检查：`npx tsc -p tsconfig.tests.json` → 0 行输出（无错误）。
3. 相关测试：`npx vitest run` 上述全部范围（84 个测试文件）→ **80 passed / 4 failed 文件，2414 passed / 15 failed 用例**。失败集中在 `performance-root-cause.test.ts` 等逻辑断言（如期望 severity 'high' 实得 'medium'、estimatedTimeToOOM 等），与仅删注释无关——这些文件 diff 仅 1 行删注释，失败为既有逻辑/期望不符，非本次引入。建议由 root-cause 逻辑负责人单独修复期望值或阈值。
4. 摘除后复查：42 文件均无 `@ts-nocheck`。

## 剩余未摘除及原因
- 本范围 42/42 文件的 `@ts-nocheck` 已全部摘除，无剩余。
- 保留的 `@ts-expect-error`（非新增）：PluginLoader 2 处、PluginManager 1 处，均为历史迁移指令，涉及动态加载/泛型 hook，完全移除需更深类型建模，建议后续批次处理。

## 严格避开范围说明
未触碰 app/api、lib/__tests__、lib/agents、realtime、websocket、rate-limit、lib/monitoring（root-cause 除外）；工作区其他未提交改动为他人在制品，未回退/reset/checkout。未 commit，未 force push，未提交 .env.production。

## 建议后续批次分区
- A: app/api + lib/__tests__（量大，先按子目录拆分）
- B: lib/agents + realtime + websocket + rate-limit（并发在跑，待其收尾后）
- C: lib/monitoring 其余子目录（alert/performance 等，与 root-cause 同级但需独立批次）
- D: plugins 剩余 @ts-expect-error 3 处深度类型化 + root-cause 15 个失败用例逻辑对齐
