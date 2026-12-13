# T1027 代码优化扫描报告（2026-12-14）

## 改动清单（开头汇总）

工作区核查：`git status --porcelain` 显示他人在制品集中在 `src/app/api/multimodal/*`、`scripts/gen-docs-index.mjs` 及多份测试/报告未跟踪文件；`src/lib/automation/`、`src/lib/monitoring/` 无在制品，与本次改动无冲突。multimodal 等文件一律未碰。未执行任何 git add/commit/push。

### 已做低风险小改动（5 文件，+47/-17 行，均为等价单趟循环替换多次全数组 filter）

| 文件 | 位置 | 改动 |
|---|---|---|
| `src/lib/monitoring/alert-manager-enhanced.ts` | `getStats()`（原 :541-543） | 三次 `active.filter(...).length` 合并为单趟 for 循环计数 critical/warning/acknowledged |
| `src/lib/monitoring/budget-controller.ts` | `generateReport()`（原 :439-441） | 三次 `results.filter(...).length` 合并为单趟循环 |
| `src/lib/monitoring/budget-controller.ts` | `generateSummary()`（原 :660-661, :694） | 两次 severity filter + 一次 passed filter 合并为单趟循环，复用 `passedCountSummary` 算 passRate |
| `src/lib/monitoring/health.ts` | `detailedHealthCheck()`（原 :74-75） | `Object.values(checks)` 计算两次合并为 `checkValues` 一次（其余 every/some 逻辑不变） |
| `src/lib/monitoring/optimized-anomaly-detector.ts` | `getStats()`（原 :1427-1429） | 三次 `anomalyEvents.filter(...).length` 合并为单趟循环 |
| `src/lib/monitoring/optimized-metrics-aggregator.ts` | `quickSelect()`（原 :172-174） | 三次全数组 filter（lows/highs/pivots）合并为单趟三路分发，算法与递归结构不变 |

性质：纯等价变换，不改任何返回值、类型、公开接口；不新增 `any`/`@ts-ignore`（已用 grep 核查 diff：`no any/ts-ignore added`）。

### 未改动范围说明
- 排除 `t1026-automation-engine.test.ts`（归 T1026）。扫描时该文件尚不存在于工作区（`src/lib/automation/__tests__/` 仅有 `T891-is-valid-cron.test.ts`、`automation-engine.test.ts`）。
- `automation-engine.impl.ts`（1358 行）：未发现可安全等价替换的热点——`sanitizeExpression` 每调用对 7 个静态关键字各构造一次 RegExp（:508），调用频率低，收益不确定，不强改，列入候选清单。

## 扫描方法
对 `src/lib/automation/`、`src/lib/monitoring/` 共 48 个非测试源文件做模式扫描：`find/filter/includes/indexOf`、`sort`、`Object.keys/values/entries`、定时器、`new RegExp`、TODO/FIXME/deprecated、console、深拷贝等，并人工复核热点段落。重复逻辑方面：目录内存在多组近重复实现（见候选清单），但合并属跨文件重构，风险高，不在本路强改。

## 待决候选清单（未改，需评审后再动）

| # | 文件:行号 | 问题 | 理由/建议 | 风险 |
|---|---|---|---|---|
| C1 | `src/lib/monitoring/performance.monitor.ts` vs `optimized-performance-monitor.ts` | 两文件大量同构逻辑（定时器句柄修复注释 :78/:188 相同、回调注销、Slack 发送等几乎逐行重复） | 抽公共基类/工具，需先确认哪份是现行入口（import 图谱）再合并 | 高：跨文件重构，触及公开类名 |
| C2 | `src/lib/monitoring/anomaly-detector.ts` / `enhanced-anomaly-detector.ts` / `optimized-anomaly-detector.ts` | 三套异常检测并存，getSeverityLevel 等逻辑重复（如 enhanced :366、optimized :484 同款排序） | 确认废弃哪套后统一，属删代码级变更 | 高 |
| C3 | `src/lib/monitoring/alert-manager.ts` 与 `alert-manager-enhanced.ts` | 双 AlertManager 并存，getStats 等重复 | 同上，需先定入口 | 高 |
| C4 | `src/lib/monitoring/budget.ts` 与 `budget-controller.ts` | 双预算实现并存（index.ts :222 自注 Legacy）；budget.ts :387/:390/:516 亦为多次 filter，可同样单趟化 | 先确认 Legacy 是否仍被引用，再决定单趟化或删除 | 中 |
| C5 | `src/lib/monitoring/root-cause.ts:480` | `return actions.sort(...)` 原地排序入参数组，调用方若复用该数组会被意外改序 | 改为 `[...actions].sort(...)`，需回归 root-cause 测试 | 低-中（语义变更：不再 mutate，理论更正确，但需确认无调用方依赖副作用） |
| C6 | `src/lib/monitoring/alert/deduplication.ts:409` | `alert.tags.sort()` 原地排序入参 tags | 同 C5，复制后排序 | 低-中 |
| C7 | `src/lib/monitoring/performance.alerts.ts:170`、`alert/deduplication.ts:217`、`root-cause/bottleneck-detector.ts:162,:954`、`root-cause.ts` 多处 | 返回值直接 `.sort()` 入参数组（与 metrics-aggregation.ts:380、prometheus.ts:471 的 `[...x].sort` 写法不一致） | 全量统一为复制后排序，避免调用方数据被改序 | 低-中，需逐处回归 |
| C8 | `src/lib/automation/automation-engine.impl.ts:508` | `sanitizeExpression` 每次调用对 7 个静态关键字新建 RegExp | 可预编译为模块级常量（关键字为硬编码字面量，语义等价） | 低：静态正则提升最安全的一条，但收益小（低频调用），建议与回归测试一起做 |
| C9 | `src/lib/monitoring/alert/channels/channels.ts:690-697` | 注释掉的 nodemailer 代码块残留 | 删除死注释或恢复实现，二选一需 owner 决定 | 低（纯注释），但删除属行为意图判断 |
| C10 | `src/lib/monitoring/web-vitals.ts:42,:397-398,:510,:566` | FID deprecated 注释与 Legacy export 并存 | 注释与现行实现一致（确已用 INP 替代），非失效注释；仅当确认无外部依赖 onFID 导出时再清理 | 中（删导出可能破坏引用） |

注：未发现 TODO/FIXME/HACK 型失效注释（扫描仅命中上述 deprecated 说明，均与实现相符）。

## 验证（真实命令与输出）

定向测试（6 文件，覆盖全部改动文件对应测试）：

```
$ npx vitest run src/lib/monitoring/__tests__/health.test.ts src/lib/monitoring/__tests__/budget-controller.test.ts src/lib/monitoring/__tests__/optimized-metrics-aggregator.test.ts src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts src/lib/monitoring/__tests__/alert-manager.test.ts src/lib/monitoring/__tests__/enhanced-anomaly-detector.test.ts

 ✓ src/lib/monitoring/__tests__/enhanced-anomaly-detector.test.ts (50 tests) 197ms
 ✓ src/lib/monitoring/__tests__/budget-controller.test.ts (29 tests) 193ms
 ✓ src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts (48 tests) 370ms
 ✓ src/lib/monitoring/__tests__/health.test.ts (18 tests) 348ms
 ✓ src/lib/monitoring/__tests__/optimized-metrics-aggregator.test.ts (26 tests) 101ms
 ✓ src/lib/monitoring/__tests__/alert-manager.test.ts (35 tests) 279ms

 Test Files  6 passed (6)
      Tests  206 passed (206)
   Duration  18.27s
```

Lint 与纪律核查：

```
$ npx eslint src/lib/monitoring/health.ts src/lib/monitoring/budget-controller.ts src/lib/monitoring/alert-manager-enhanced.ts src/lib/monitoring/optimized-anomaly-detector.ts src/lib/monitoring/optimized-metrics-aggregator.ts
（无输出，退出码 0）

$ git diff --stat -- src/lib/automation src/lib/monitoring
 src/lib/monitoring/alert-manager-enhanced.ts       | 14 ++++++++++---
 src/lib/monitoring/budget-controller.ts            | 23 ++++++++++++++++------
 src/lib/monitoring/health.ts                       |  5 +++--
 src/lib/monitoring/optimized-anomaly-detector.ts   | 11 ++++++++---
 src/lib/monitoring/optimized-metrics-aggregator.ts | 11 ++++++++---
 5 files changed, 47 insertions(+), 17 deletions(-)

$ git diff -- src/lib/automation src/lib/monitoring | grep -E '^\+.*(any|ts-ignore)'
（无命中 → no any/ts-ignore added）
```

未跑全量 vitest（遵任务单纪律）；未执行 git add/commit/push。
