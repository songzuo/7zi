# T1021 主仓异常检测器 / 性能告警器 直接测试报告

- 日期：2026-12-14
- 任务单：`docs/dev-task-20261214-R208-T1020-1023.md`（T1021）
- 仓库：`/root/.openclaw/workspace`（main 分支）
- 新增文件（仅此两个，均为新增，未改动任何生产代码 / 他人既有测试）：
  - `src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts`（48 用例）
  - `src/lib/performance/alerting/__tests__/t1020-alerter.test.ts`（54 用例）
- 被测文件：
  - `src/lib/monitoring/optimized-anomaly-detector.ts`
  - `src/lib/performance/alerting/alerter.ts`
- 约束遵守：时间相关全部 fake timers（`vi.useFakeTimers()` + `vi.setSystemTime()`），无 `sleep`；外部通道依赖用 `vi.mock('@sentry/nextjs')` 隔离，webhook 通道用 `vi.stubGlobal('fetch', …)` 隔离；无 `any` / `@ts-ignore` / `@ts-expect-error`（grep 已验证 0 命中）；未执行任何 git 写操作；未运行 `scripts/gen-docs-index.mjs`；未改 `docs/INDEX.md`；未触碰其他 worker 在制品。

## 一、测试设计要点

### 1.1 optimized-anomaly-detector

覆盖分组：

1. **样本不足 / 边界数据结构**：样本 < `minSampleSize` 时不产生 detection、基线为 `null`；单点样本；空指标名；NaN 样本（zScore 为 NaN、不报异常）；正无穷样本。
2. **统计方法与阈值判定**：z-score 命中 critical / warning 分级；confidence 封顶为 1；metric-specific 分支（response time / memory / error rate / cpu）优先于通用 z-score；metric 开关关闭时回落。
3. **基线统计**：mean / stdDev（总体标准差） / min / max / 分位数（p50 取上中位数）/ sampleSize / trend / growthRate / volatility；常量样本 stdDev 被兜底为 1。
4. **趋势 / 突变检测**：`algorithm='trend'`（sustained-increase）、`algorithm='sudden-change'`；趋势关闭后不再返回。
5. **相关性检测**：高相关双指标触发 `algorithm='correlation'` + `jointAnomaly`；不相关指标不触发。
6. **告警派发 / 冷却 / 事件生命周期**：console 按 severity 选 log 方法；webhook 走 `fetch` POST；sentry 走 `captureMessage`；冷却期内不重复产生 event；`minSeverity` 只过滤 event 不过滤 detection；事件 acknowledge / resolve / markAsFalsePositive；`getAnomalyEvents(startTime, limit)`；事件 emit。
7. **自动阈值调整**：样本足够时产出 `thresholdAdjusted` 与 `getDynamicThresholds()`；关闭时无调整。
8. **生命周期与统计**：`enabled=false` 时 `trackMetric` 完全无效；`updateConfig` 浅合并；`clearMetric` / `clearAll`；`getStatistics()` 各维度汇总；`exportState` / `importState` 往返。
9. **IncrementalStats**：空统计量回落、总体标准差、上中位数分位数、样本 <2 时 stdDev=0、`maxValues` 之后每 10 个才留一个的自适应采样、`reset`。
10. **工具函数**：`calculateMean` / `calculateStdDev` / `calculateZScore` / `isAnomaly`。

### 1.2 alerter

覆盖分组：工具函数（等级优先级、`getLevelDisplay`、`generateAlertId`、`defaultDeduplicationKey`、`createPerformanceAlert`、`formatAlertForLog`、`filterAlerts`、`DEFAULT_ALERTING_CONFIG`）、配置（构造 / `setEnabled` / `updateConfig`）、告警创建与多通道派发（含通道抛错隔离、`metricsCallback`、disabled 抛错、低于 `minLevel` 抛错、等级缺失抛错）、去重与抑制（窗口抑制、窗口过期、自定义 `deduplicationKeyFn`、`maxAlerts`、`deduplicateBy: []` / 指定字段、抑制规则命中与到期失效、非 active 规则、`removeSuppressionRule`）、告警生命周期（acknowledge / resolve / `clearAllAlerts` / `reset`）、聚合（代表告警、窗口过期清除、禁用聚合）、规则引擎（命中 / 未命中 / 禁用、窗口内重复触发被抑制、6 种比较运算符、未知运算符）、历史与统计（动作序列、过滤与排序、`clearHistory`、`getStats` 各维度、`avgResolutionTime`、`activeSuppressions`）、`DashboardChannel`（历史 / 订阅 / 订阅者抛错 / `test`）、`toDashboardMessage`。

通道全部为测试内自建的 `fakeChannel`（`send: vi.fn()`），因为 `alerter.ts` 本身不 import 任何第三方依赖，通道由调用方注入，无需 mock 第三方模块。

## 二、实测到的实现怪癖（如实记录，未改断言迎合实现）

### optimized-anomaly-detector

| # | 怪癖 | 表现 |
|---|---|---|
| A1 | `detectAnomaly` 是纯检测 | 只返回 detection，**不写入 anomaly event**；只有 `trackMetric` 内部调用 `detectAnomaly` 时才产生 event 并派发告警。因此"detect 出 critical → getAnomalyEvents 有一条"是错的。 |
| A2 | `metric-specific` 分支优先级最高 | response time / memory / error rate / cpu 的阈值判定命中时直接返回该结果，**不会**再叠加 z-score 严重度，`algorithm='composite'`。 |
| A3 | 复合检测会覆盖 `trendInfo` | 走 `performComprehensiveDetection` 时，最终 detection 的 `trendInfo` 来自 trend 检测（`type='growth-rate'`），即使 `algorithm` 是 `'sudden-change'`，`trendInfo.type` 也不会是 `'sudden-change'`。 |
| A4 | 无基线则一切检测失效 | 样本数 < `minSampleSize`（默认 10）时 `getBaseline()` 返回 `null`，此时即使数据呈现明显突变，`detectAnomaly` 也返回 `null`（连 z-score 都没有）。 |
| A5 | 突变的 z-score 用「最近两点」 | `algorithm='sudden-change'` 的 `zScore` 是 `(当前值 - 上一值) / 基线 stdDev`，不是相对基线均值。 |
| A6 | 相关性检测依赖"先有另一指标历史" | 相关性结果按 metric 缓存；某指标首次达到 `minSampleSize` 时若另一指标还没有历史，相关性判定不会成立。 |
| A7 | `getDynamicThresholds()` 的 critical 上限按 warning 基数算 | `maxAdjustment` 以 `warningThreshold` 为基数（±20%），而 critical 建议值 2130 → 夹到 `warningThreshold*3 = 2800`，不是 `criticalThreshold*1.2 = 3600`。 |
| A8 | `IncrementalStats` 自适应采样 | 超过 `maxValues` 后，每 10 个样本才留 1 个进分位数样本集（`maxValues=2` 时 12 个样本只留下 `[1,2,10]`）。 |
| A9 | `+Infinity` 被判为 critical 异常 | z-score 为 `Infinity`，`isAnomaly=true`、`severity='critical'`、`confidence=1`。 |
| A10 | 冷却按 metric 维度 | `lastAlertTime` 按 metric 记录；冷却期内该 metric 不再产生新 event（其它 metric 不受影响）。 |

### alerter

| # | 怪癖 | 表现 |
|---|---|---|
| B1 | **窗口抑制先于活跃告警去重** | 默认 `suppressionWindow=5min` 内重复提交同一签名告警，得到的是 `status='suppressed'` 的**新告警**（新 id），而不是把原活跃告警的 `occurrenceCount` 自增。只有把 `suppression.windowMs` 设为 0 才会走"复用同一告警 + 自增 occurrenceCount"路径。 |
| B2 | 窗口过期后仍走活跃去重 | 窗口过后再提交相同签名告警，状态是 `active`，但 id 与原告警**相同**、`occurrenceCount` 自增，`getActiveAlerts()` 仍只有 1 条。 |
| B3 | `deduplicateBy: []` 只关字段级抑制 | 活跃告警去重（`findExistingAlert`）依旧生效 → 同签名告警仍复用同一条并自增。 |
| B4 | `maxAlerts` 以 `allAlerts.length` 计 | 该计数包含被抑制的告警；达到上限后**所有**新告警一律 `suppressed`。 |
| B5 | 抑制规则到期后自动置 `active=false` | 规则过期时会被就地失活（一次性规则），`getSuppressionRules()` 里能看到 `active` 已变 `false`。 |
| B6 | 聚合返回的是"代表告警" | 走聚合分支时返回分组里**第一条**告警（代表告警），其 `aggregatedIds` 是组内全部告警 id；代表告警的 `occurrenceCount` 等于 `totalOccurrences`。要走聚合分支必须先让原活跃告警离开 `activeAlerts`（如 `resolveAlert`），否则活跃去重更早命中。 |
| B7 | 历史动作的 `user` 恒为 `undefined` | `acknowledgeAlert` 把确认人写进 `addToHistory` 的 `details.user`，而 `AlertAction.user` 字段从未被赋值。 |
| B8 | `getStats` 逐条累加 `alertHistory` | `byStatus` 用的是告警**当前**状态；`last24Hours` / `last7Days` 基于 `alert.createdAt`；`avgResolutionTime` 只统计带 `resolvedAt` 的条目。 |
| B9 | 聚合过期清理用 `config.aggregationWindow` | `clearExpiredAggregationGroups()` 用的是基类 `aggregationWindow`（毫秒），与 `aggregationConfig.window`（秒）是两套配置面。 |

## 三、定向测试结果（真实输出）

### 3.1 本任务两个新文件（定向）

```
$ npx vitest run src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts src/lib/performance/alerting/__tests__/t1020-alerter.test.ts

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/lib/monitoring/__tests__/t1020-optimized-anomaly-detector.test.ts (48 tests) 202ms
 ✓ src/lib/performance/alerting/__tests__/t1020-alerter.test.ts (54 tests) 161ms

 Test Files  2 passed (2)
      Tests  102 passed (102)
   Start at  01:21:57
   Duration  6.22s (transform 2.80s, setup 5.01s, import 522ms, tests 363ms, environment 4.90s)
```

### 3.2 任务单要求的目录级定向命令

```
$ npx vitest run src/lib/monitoring/__tests__ src/lib/performance/alerting/__tests__

 Test Files  2 failed | 36 passed (38)
      Tests  2 failed | 1347 passed (1349)
   Start at  01:18:24
   Duration  83.11s (transform 10.15s, setup 40.93s, import 25.86s, tests 11.16s, environment 140.81s)
```

失败项（**均为存量失败，与本任务新增的两个文件无关**）：

```
 FAIL  src/lib/monitoring/__tests__/performance.monitor.test.ts [ src/lib/monitoring/__tests__/performance.monitor.test.ts ]
SyntaxError: Invalid or unexpected token

 FAIL  src/lib/monitoring/__tests__/performance.config.test.ts > Performance Config Module > shouldReport > should handle boundary cases
AssertionError: expected false to be true

 FAIL  src/lib/monitoring/__tests__/performance.config.test.ts > Configuration Validation > should have valid sample rates
TypeError: actual value must be number or bigint, received "undefined"
```

复现（单独跑这两个存量文件，结论一致）：

```
$ npx vitest run src/lib/monitoring/__tests__/performance.config.test.ts src/lib/monitoring/__tests__/performance.monitor.test.ts

 Test Files  2 failed (2)
      Tests  2 failed | 71 passed (73)
   Duration  4.47s
```

`git status --porcelain` 显示这两个文件均为**未被修改**的既有文件（`git diff --stat HEAD -- <这两个文件>` 输出为空），本任务未触碰。按任务单「禁止改他人既有测试」的红线，不做修复，仅如实记录。

### 3.3 类型检查

```
$ npx tsc --noEmit -p tsconfig.json
（无输出，exit 0）
```

## 四、结论

- 本任务要求的两个测试文件已新增，共 102 个用例，**全部通过**。
- 未修改任何生产代码，未修改任何他人既有测试，未执行任何 git 写操作。
- 目录级定向命令中的 2 个存量失败已定位并如实记录，属既有文件问题，不在 T1021 范围内。
