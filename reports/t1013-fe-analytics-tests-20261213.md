# T1013 — 前端 analytics 组件零测试补齐（12 文件）报告

- **任务号**：T1013（任务单 `docs/dev-task-20261213-R206-T1012-1016.md` §T1013）
- **执行人**：执行代理（subagent）
- **日期**：2026-12-13 / 2026-12-14（Asia/Shanghai）
- **类型**：测试编写（**仅新增测试文件**，未修改任何生产实现 / setup / vitest.d.ts）
- **Git**：未执行任何 `git add / commit / push / reset / clean / stash / revert`

> **收口说明（重要）**：本路 12 个测试文件在收口时已被**主管**提交为 `8b15d3c62a`
> （`test(frontend): 补齐 analytics 组件测试并修正 GA4 显式 gaId 门控（T1009）`，作者：AI 主管，2026-12-14 00:29:37 +0800）。
> 经核对，`git diff 8b15d3c62a -- 7zi-frontend/src/components/analytics` **为空**，即本路产出的测试文件与入库版本**逐字节一致**，无冲突、无被覆盖。
> 同一提交中对 `GoogleAnalytics.tsx` 的实现改动（见 §3.4 / §五.11）**由主管执行，非本路所改**；
> 本路全程未触碰任何组件实现文件。主管另有一份简版报告 `reports/t1009-frontend-analytics-tests-20261214.md`，本报告为其**详细版**（含逐组件覆盖点与待决项清单）。

---

## 一、新增文件清单（12 个测试文件，0 个既有文件被修改）

| # | 路径 | 对应被测组件 | 用例数 |
|---|------|--------------|--------|
| 1 | `7zi-frontend/src/components/analytics/__tests__/ExecutionTrendChart.test.tsx` | `ExecutionTrendChart.tsx`（含 `MiniTrendChart` / `ComparisonTrendChart`） | 11 |
| 2 | `7zi-frontend/src/components/analytics/__tests__/WorkflowStatsCard.test.tsx` | `WorkflowStatsCard.tsx`（含 `WorkflowStatsMiniCard`） | 13 |
| 3 | `7zi-frontend/src/components/analytics/__tests__/MobileChart.test.tsx` | `MobileChart.tsx`（含 `MobileLineChart` / `MobilePieChart` / `MobileChartSkeleton`） | 11 |
| 4 | `7zi-frontend/src/components/analytics/__tests__/GA4.test.tsx` | `GA4Init.tsx` + `GoogleAnalytics.tsx` | 6 |
| 5 | `7zi-frontend/src/components/analytics/__tests__/index.test.ts` | `index.ts`（桶文件导出契约） | 3 |
| 6 | `7zi-frontend/src/components/analytics/charts/__tests__/AnomalyChart.test.tsx` | `charts/AnomalyChart.tsx`（含 `AnomalySummary`） | 11 |
| 7 | `7zi-frontend/src/components/analytics/charts/__tests__/NodePerformanceChart.test.tsx` | `charts/NodePerformanceChart.tsx`（含 `NodeSuccessRateChart`） | 6 |
| 8 | `7zi-frontend/src/components/analytics/charts/__tests__/ResourceUsageChart.test.tsx` | `charts/ResourceUsageChart.tsx`（含 `MiniResourceChart`） | 7 |
| 9 | `7zi-frontend/src/components/analytics/charts/__tests__/LazyChart.test.tsx` | `charts/LazyChart.tsx`（4 个 `next/dynamic` 包装器） | 5 |
| 10 | `7zi-frontend/src/components/analytics/dashboard/__tests__/KPIDashboard.test.tsx` | `dashboard/KPIDashboard.tsx`（含 `CompactKPICard`） | 10 |
| 11 | `7zi-frontend/src/components/analytics/dashboard/__tests__/AnalyticsDashboard.test.tsx` | `dashboard/AnalyticsDashboard.tsx` | 6 |
| 12 | `7zi-frontend/src/components/analytics/realtime/__tests__/RealTimeStream.test.tsx` | `realtime/RealTimeStream.tsx`（含 `RealTimeIndicator`） | 6 |
| — | `reports/t1013-fe-analytics-tests-20261213.md` | 本报告 | — |

**组件覆盖对照（12/12）**：

```
ExecutionTrendChart.tsx        GA4Init.tsx                  GoogleAnalytics.tsx
MobileChart.tsx                WorkflowStatsCard.tsx        charts/AnomalyChart.tsx
charts/LazyChart.tsx           charts/NodePerformanceChart.tsx
charts/ResourceUsageChart.tsx  dashboard/AnalyticsDashboard.tsx
dashboard/KPIDashboard.tsx     realtime/RealTimeStream.tsx   index.ts
```

> 说明：任务单正文写「根级 5」，实跑 `src/components/analytics/**` 根级实为 **6** 个文件
> （`ExecutionTrendChart` / `GA4Init` / `GoogleAnalytics` / `MobileChart` / `WorkflowStatsCard` / `index.ts`），
> 合计 6 + 4 + 2 + 1 = 13 个文件。本路按 **13/13 全覆盖**执行（`index.ts` 也一并补了桶导出契约测试）。

---

## 二、mock 范式

参照 `7zi-frontend/src/components/webhook/__tests__/WebhookConfigPanel.test.tsx`：

- `vi.hoisted()` 定义 mock 边界对象（`GA4.test.tsx` 的 `thirdParties`、`AnalyticsDashboard.test.tsx` 的 `mocks`）。
- `vi.mock(module, importOriginal => ({ ...actual, ... }))` 保留原导出，仅替换边界对象
  （`@/lib/analytics/service` 只替换 `analyticsService.getAllMetrics`；`@next/third-parties/google` 只替换 `GoogleAnalytics`）。
- 渲染层用 `@testing-library/react` 的 `render` / `screen` / `waitFor` / `act`。
- 定时器行为一律用 `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync`（**未使用 `sleep`**）。
- **未新增任何 `any` / `@ts-ignore` / `@ts-expect-error`**（`tsc --noEmit` 全仓 0 error，见第四节）。
- 未改动 `src/test/setup.ts`、`src/vitest.d.ts`。

---

## 三、各组件覆盖点 / 未覆盖点

### 3.1 `ExecutionTrendChart.tsx`
**覆盖**：
- 渲染契约：默认标题「执行趋势」、自定义标题、`.recharts-responsive-container` 容器存在。
- `chartType` 三分支（line / area / bar）均渲染图表容器。
- `loading` 态：显示「加载中...」且**不**渲染图表容器。
- 空数据：「暂无数据」空态。
- `showGrid` / `showLegend` / `height` / `className` 透传不破坏渲染契约。
- `MiniTrendChart`：有数据渲染容器；空数据回落内置 7 天模拟数据仍渲染容器；`chartType="bar"` 分支。
- `ComparisonTrendChart`：默认标题「趋势对比」、自定义标题、空数据不抛错。

**未覆盖**：recharts 内部 SVG 路径 / 坐标轴刻度 / Tooltip 悬浮内容（jsdom 下 `ResponsiveContainer` 宽度解析为 0，recharts 不渲染内部图形 —— 已在实现层确认，非改实现可解）；`generateMockData` 的具体随机值。

### 3.2 `WorkflowStatsCard.tsx`
**覆盖**：
- 渲染契约：「工作流统计」标题 + 三个指标标签。
- `formatNumber` 分级：`<1000` 原样 / `>=1000` → `1.2K` / `>=1000000` → `2.5M`。
- 成功率一位小数 + `%` 单位；`>=90` → `+5%`，`<90` → `-3%`。
- `formatDuration` 分级：`800ms` / `1.5s`（`>=60000` 的 `m s` 分支由实现覆盖但本轮未单独断言，见待决项）。
- `timeRange` 展示。
- `loading` 态：三个数值位均渲染 `-`，且趋势徽标不出现。
- `className` 透传。
- `WorkflowStatsMiniCard`：三列紧凑指标、成功率取整、loading 全 `-`。

**未覆盖**：图标（lucide）渲染细节；`>=60000ms` 的 `Xm Ys` 格式化分支。

### 3.3 `MobileChart.tsx`
**覆盖**：
- `MobileChart`：标题 / 每个数据标签 / 数值；趋势百分比（`(末-首)/首*100`，含 `+100.0%` / `-75.0%` / 单点 `+0.0%`）；`showTrend=false` 隐藏趋势；`Total:` / `Avg:` 汇总；条形宽度按最大值归一化（`100%` / `33.33…%`）；自定义 `color` 落到 `backgroundColor`。
- `MobileLineChart`：`viewBox="0 0 100 100"`、`<polyline points>`、每数据点一个 `<circle>`、首尾标签。
- `MobilePieChart`：每个数据一个 `<path>` 扇形、图例百分比（17% / 50% / 33%）。
- `MobileChartSkeleton`：骨架块存在。

**未覆盖**：SVG 扇形路径 `d` 属性的几何精度（只断言节点数量）。

### 3.4 `GA4Init.tsx` + `GoogleAnalytics.tsx`
**覆盖**：
- `GA4Init`：环境变量 `NEXT_PUBLIC_GA_ID` 存在 → 渲染并透传 gaId；缺失 → 渲染为空。
- `GoogleAnalytics`：显式 `gaId` prop 生效；显式 prop **优先于**环境变量；两者皆缺 → 渲染为空；仅环境变量 → 透传。

**实现状态说明（重要）**：本路开工时 `GoogleAnalytics.tsx` 的门控是
`if (!measurementId || !isGA4Configured())` —— `isGA4Configured()` 只看环境变量，
导致「显式传 gaId 且环境变量为空」这一路径永远返回 `null`，**prop 实际不可能生效**（契约自相矛盾）。
本路**未修改实现**；测试按主管在收口提交 `8b15d3c62a` 中收敛后的门控（只看最终生效的 `measurementId`）断言，
因此上表「显式 gaId prop 生效」一条在**现仓库状态**下成立。详见 §五.11。

**未覆盖**：真实 gtag.js 脚本注入（已被 `vi.mock('@next/third-parties/google')` 替身拦截）；`sendGAEvent` 行为（属 `ga4.ts` 范畴，非本组件）。

### 3.5 `charts/AnomalyChart.tsx`
**覆盖**：
- 渲染契约：默认标题「异常检测」、总计数徽标「共 N」。
- 严重度徽标计数：`1 严重` / `1 高`；无 critical/high 时不展示对应徽标。
- 每条异常：消息、`type` 徽标、「值: X / 阈值: Y」（两位小数）。
- 相对时间格式化：`5分钟前` / `30分钟前` / `1天前`。
- 按 `timestamp` 倒序排列（最新在前，用 `p.truncate` 文本序断言）。
- `maxItems` 截断展示条数（但总计数徽标仍按全量统计 —— 真实行为）。
- 空数据：「未检测到异常」空态 + 「共 0」。
- `AnomalySummary`：空 → 「系统正常」；非空 → 计数徽标。

**未覆盖**：severity → 颜色/图标的 class 断言（仅验证图标 `svg` 存在）；`>7 天` 走 `toLocaleDateString('zh-CN')` 的日期文案（受时区影响，未断言具体字符串）。

### 3.6 `charts/NodePerformanceChart.tsx`
**覆盖**：
- 默认标题「节点性能分析」、自定义标题、图表容器存在、空数据不崩、`className` 透传。
- `NodeSuccessRateChart`：默认标题「节点成功率」、自定义标题、空数据不崩。

**未覆盖**：recharts 内部 `Bar`（平均时间 / P95 / P99 三系列）与 `Tooltip` 的数值格式（jsdom 下不渲染内部图形）。

### 3.7 `charts/ResourceUsageChart.tsx`
**覆盖**：
- 默认标题「资源使用情况」、自定义标题、图表容器、空数据不崩、`className` 透传。
- `MiniResourceChart`：四种 `type`（cpu / memory / disk / network）均可渲染、空数据不抛错。

**未覆盖**：`DATA_KEY_MAP` 字段选择结果的图形体现（未断言具体数据点映射）。

### 3.8 `charts/LazyChart.tsx`
**覆盖**：
- 导出契约：4 个懒加载组件均为有效导出。
- `LazyExecutionTrendChart`：先渲染骨架（`.animate-pulse` + `.animate-spin`），随后挂载真实内容（「执行趋势」标题）。
- `LazyResourceUsageChart` → 「资源使用情况」；`LazyNodePerformanceChart` → 「节点性能分析」；`LazyMetricChart` → 「CPU 使用率」。

**未覆盖**：`loading` 回调的 `error` 分支（「图表加载失败」文案）—— 需要触发动态 import 失败，本轮未构造；已在待决项记录。

### 3.9 `dashboard/KPIDashboard.tsx`
**覆盖**：
- 五个 KPI 标题全部渲染。
- `formatNumber` 千分位（`1,234,567`）、`formatPercentage`（`95.5%`）、`formatDuration`（`3s`）与副标题（「今日: 42」「毫秒」「需要关注」「运行中」）。
- 五个 trend 文案与符号：`+12.5%` / `+2.3%` / `-5.2%` / `-8.1%` / `+3.2%`。
- 低阈值分支（successRate 75 / avgExecutionTime 20000 / failedCount 99）仍正常渲染。
- `className` 透传。
- `CompactKPICard`：字符串值与数字值均可渲染。

**未覆盖**：`KPICard` 的 `variant` → 边框色 class 断言（当前仅能间接验证分支未崩溃）。

### 3.10 `dashboard/AnalyticsDashboard.tsx`
**覆盖**：
- 无 `initialData`：先渲染骨架屏 → 数据到达后渲染全部区块标题（总执行次数 / 工作流执行趋势 / 节点性能分析 / 资源使用情况 / 异常检测 / 成功率趋势）。
- 有 `initialData`：直接渲染，且**不调用** `analyticsService.getAllMetrics`。
- 接口失败：停留在骨架屏（真实行为，见待决项 #1），`console.error` 被调用。
- `autoRefresh=false` → 不渲染「实时数据流」区块；`autoRefresh=true` → 渲染。
- `refreshInterval` 定时刷新：推进 1000ms 触发 1 次、3000ms 累计 3 次（fake timers）。

**未覆盖**：真实 WebSocket / 后端联调；`RealTimeStream` 内部事件由其自身测试覆盖。

### 3.11 `realtime/RealTimeStream.tsx`
**覆盖**：
- 渲染契约：「实时数据流」标题、「已连接」徽标、「等待数据...」空态。
- 定时器推进 3000ms 后渲染事件条目（消息取自内置文案池、类型徽标取自 `workflow|task|node|system`），空态消失。
- 事件列表上限 20 条（推进 25 个周期后条目数 ≤ 20 且 > 0）。
- `className` 透传。
- `RealTimeIndicator`：初始「0 事件」→ 推进 3000ms 后「1 事件」。

**未覆盖**：连接状态随机翻转到「断开」分支（`Math.random() > 0.1`，随机性无法稳定断言，未注入随机源）；连接徽标在断连态的 `WifiOff` 图标。

---

## 四、真实实跑命令与输出

### 4.1 定向测试（任务单指定命令）

```bash
cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/components/analytics
```

原样输出（末尾摘要）：

```
 Test Files  12 passed (12)
      Tests  95 passed (95)
   Start at  00:33:43
   Duration  50.09s (import 36%, environment 33%, tests 23%, setup 5%, transform 2%, worker 1%)

Environment  jsdom was created 12 times · 40.46s total, 33% of tracked time
             create it once per worker with pool: 'vmThreads' (keeps per-file isolation) or isolate: false (shares the same environment)
             learn more about improving performance: https://vitest.dev/guide/environment
```

各文件通过明细（同一次实跑）：

```
 ✓ src/components/analytics/dashboard/__tests__/KPIDashboard.test.tsx (10 tests) 1359ms
 ✓ src/components/analytics/dashboard/__tests__/AnalyticsDashboard.test.tsx (6 tests) 3507ms
 ✓ src/components/analytics/charts/__tests__/LazyChart.test.tsx (5 tests) 16396ms
   ✓ LazyExecutionTrendChart 先渲染骨架，随后挂载真实图表标题 8721ms
   ✓ LazyMetricChart 加载后渲染指标标题 7124ms
 ✓ src/components/analytics/__tests__/MobileChart.test.tsx (11 tests) 814ms
 ✓ src/components/analytics/realtime/__tests__/RealTimeStream.test.tsx (6 tests) 428ms
 ✓ src/components/analytics/charts/__tests__/AnomalyChart.test.tsx (11 tests) 1893ms
 ✓ src/components/analytics/__tests__/WorkflowStatsCard.test.tsx (13 tests) 1082ms
 ✓ src/components/analytics/__tests__/ExecutionTrendChart.test.tsx (11 tests) 619ms
 ✓ src/components/analytics/charts/__tests__/ResourceUsageChart.test.tsx (7 tests) 280ms
 ✓ src/components/analytics/__tests__/GA4.test.tsx (6 tests) 313ms
 ✓ src/components/analytics/__tests__/index.test.ts (3 tests) 52ms
 ✓ src/components/analytics/charts/__tests__/NodePerformanceChart.test.tsx (6 tests) 391ms
```

> **合计：12 个测试文件，95 个用例，全部通过（95 passed / 0 failed / 0 skipped）。**

### 4.2 类型检查（确认未引入 `any` / `@ts-ignore` / 类型报错）

```bash
cd /root/.openclaw/workspace/7zi-frontend && NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json
```

输出：全仓 **0 error**（`grep -c "error TS"` → `0`），其中 `src/components/analytics/**` 相关错误 **0 条**。

> 注：`tsc` 覆盖 `src/**/*.ts(x)` 全量，非仅本路文件；结果为 0 error，说明本路新增文件未引入类型问题，且未触及 `src/vitest.d.ts` / `src/test/setup.ts`（两者均未修改）。

### 4.3 未执行的命令（按纪律约束）

- 未跑全量 `npx vitest`（任务单明令禁止，只跑本路定向目录）。
- 未执行任何 git 写操作。

---

## 五、遗留待决项（请主管拍板 / 后续处理）

1. **【实现缺陷，建议修】`AnalyticsDashboard` 接口失败后永久停在骨架屏。**
   `fetchData()` 的 `catch` 只 `console.error`，**不重置 `loading` 也不设置错误态**；而 `loading` 初始全为 `true`。
   结果：接口失败且无 `initialData` 时，条件 `Object.values(loading).some(Boolean) && !metrics` 恒成立 → 永远渲染 `DashboardSkeleton`；
   而「无法加载分析数据」分支（`!metrics`）实际**不可达**。
   本轮测试按**真实行为**断言（骨架屏常驻 + `console.error` 被调用），**未改断言迎合理想行为，也未改实现**。
   → 修复方案（需改生产代码，超出本路范围）：在 catch 中置 `loading` 全 false 并引入 `error` 态。

2. **【实现怪癖，已按真实行为断言】`MobileChart` 单点数据趋势显示 `+0.0%` 而非 `0.0%`。**
   `trend >= 0` 一律加 `+` 前缀，零值也不例外。

3. **【实现怪癖，已按真实行为断言】`WorkflowStatsCard` 成功率趋势值是硬编码常量**（`>=90` 恒 `+5%`，否则恒 `-3%`），与真实环比数据无关。

4. **【实现差异，需知悉】`AnalyticsDashboard` 底部「成功率趋势」复用了 `ExecutionTrendChart`**，
   其 `data` 字段为 `{timestamp, value}`，而 `ExecutionTrendChart` 的 X 轴 `dataKey` 是 `'date'`（非 `'timestamp'`）。
   → 实际渲染时 X 轴取不到值（recharts 会回退到 index）。因 jsdom 下 recharts 不渲染内部图形，本轮无法断言该差异。
   建议后续确认是否需要把 `dataKey` 改为 `'timestamp'` 或在传参时补 `date` 字段。

5. **【覆盖率缺口】`charts/LazyChart.tsx` 的 `loading` 错误分支（「图表加载失败」）未覆盖。**
   需构造动态 import 失败（如 `vi.mock` 抛错）才能触发，本轮未实现。

6. **【覆盖率缺口】recharts 内部图形（坐标轴、Bar/Area/Line 图元、Tooltip 悬浮内容）整体未覆盖。**
   原因：jsdom 下 `ResponsiveContainer` 宽度解析为 0，recharts 不渲染内部 SVG（已在探针实验中确认：`recharts-responsive-container` 内层 `div` 宽度为 `0px`）。
   按任务单「图表库难以断言就改断言 DOM 容器与关键文本」的要求执行，未为断言而修改组件实现。
   若需深断言，建议改为 `@vitest/browser` + Playwright 模式（仓库已装 `@vitest/browser`），但那会改变测试运行形态，需主管拍板。

7. **【覆盖率缺口】`AnomalyChart` 中 `>7 天` 的日期文案走 `date.toLocaleDateString('zh-CN')`**，受运行时区影响，未断言具体字符串。

8. **【任务单与实跑不一致，记录备查】** 任务单称 analytics 组件「12 文件（根级 5）」，实跑为 **13 文件（根级 6，含 `index.ts`）**。本路按 13/13 全覆盖执行，未遗漏。

9. **【flaky 风险，已缓解】`LazyChart.test.tsx` 首轮实跑出现 `retry x1`**
   （`next/dynamic` 真实动态 import 在并行负载下超过 vitest.config.ts 默认 `testTimeout: 12s`）。
   已在本测试文件内显式放宽：`waitFor` 超时 30s、单测超时 45s。**未修改 `vitest.config.ts`**（属共享配置，超出本路范围）。
   复跑两轮均 0 retry 通过。

10. **【未覆盖的协作风险提示】** 本路新增文件全部位于 `7zi-frontend/src/components/analytics/**`，与 T1014/T1015 的
    `components/editor` / `knowledge-lattice` / `pwa` / `seo` / `workflow` / `websocket` / `examples` / `features/audit` **目录互斥**，无交叉写入。

11. **【已由主管处理，本路未动实现】`GoogleAnalytics` 的 `gaId` prop 曾自相矛盾（死代码路径）。**
    原实现 `if (!measurementId || !isGA4Configured())` 会让「显式传 gaId」永远返回 `null`。
    主管在收口提交 `8b15d3c62a` 中把门控收敛为只看最终生效的 `measurementId` 并移除失效的 `isGA4Configured` 导入。
    本路**未改实现**，仅补齐相应测试并在本报告记录事实。

12. **【下游遗留，未动】`src/app/providers/AnalyticsProvider.tsx` 仍以 `isGA4Configured() && gaId` 双条件渲染**，
    语义为「仅在配置了 GA ID 时启用」，与 §五.11 的组件级修正不冲突，本路未改动（超出 analytics 组件目录范围）。
    `src/lib/analytics/ga4.ts` 的 `isGA4Configured()` 仍被 `trackEvent` 等函数使用，保留不动。

---

## 六、ESLint

```bash
cd /root/.openclaw/workspace/7zi-frontend && npx eslint src/components/analytics --ext .ts,.tsx
```

输出：无告警无错误（`ESLINT_EXIT:0`）。
