# T635 性能 P1 — analytics/dashboard 组件层报告

> 范围：仅 `src/components/analytics/**`、`src/components/dashboard/**`；低风险性能项（避免不必要重渲染、图表懒加载、memo/useMemo 误用修复）。
> 前置：T631（建表守卫/N+1/语句缓存）、T633（分页上限）均已完成。
> 纪律：开工前 `git diff HEAD > /tmp/t635-backup-pre.patch`（40,492 行，工作区大量他人在制品）；目标目录开工前已有他人未提交改动 3 文件（`AnalyticsChart.tsx` 导出按钮 a11y、`RoomCreateModal.tsx` Esc 关闭、`TaskQueueView.tsx` 错误提示 a11y），本单未触碰；未 commit/push；未碰 `.env*`；未跑全仓 `tsc --noEmit`（沿 T631/T633 口径，以 vitest 转译+运行验证）。同步只允许快进，未执行任何覆盖/还原对齐操作。

## 一、逐处根因与改动（5 文件）

### 1. `src/components/analytics/PerformanceMonitoringDashboard.tsx` — recharts 懒加载（图表懒加载）

- 根因：`RealTimeCharts`、`PageLoadWaterfall` 均静态 import recharts（重型库），且两者都受 `showComponents` 设置开关控制——默认同屏渲染时 recharts 必然进入主 bundle 并在首屏执行，尽管用户可能从未打开设置面板用到它们。
- 改动：两组件改为 `React.lazy` + `Suspense`（`PerformanceMetrics` 卡片保持急加载，仍渲染 Web Vitals 摘要）；fallback 为既有风格的 pulse 占位框（h-48、深色边框、双语提示文案）；懒 chunk 只在对应面板实际展示时拉取。不改 props、数据流与面板开关语义。
- 说明：`src/app/[locale]/analytics/page.tsx` 早已用 `LazyComponents` 的 `next/dynamic` 懒加载整个 `AnalyticsDashboard`，本改动是在面板内部再切一层 recharts chunk，与既有模式互补而非重复。

### 2. `src/components/dashboard/ActivityChart.tsx` — 数据计算 memo 化

- 根因：`stats`（对每指标全量 `data.map`+reduce+Math.max）、`chartData`（逐行 `toLocaleDateString`）与 `activeMetrics` 过滤在每次渲染都重算；点击任意统计卡片（`setSelectedMetric` 触发重渲染）时全部白跑，与数据无关。
- 改动：三者均包 `useMemo`，依赖分别为 `[data, metrics]`、`[data, locale]`、`[metrics, selectedMetric]`；`selectedMetric === null` 时直接返回原 `metrics` 引用（不再新建数组）。计算逻辑逐字保持。

### 3. `src/components/dashboard/RevenueChart.tsx` — 数据计算 memo 化

- 根因：`totalRevenue/avgRevenue/maxRevenue/lastRevenue` 每渲染全量遍历；`showProfit/showTarget` 时图表内还有两处 `filteredData.some()` 扫描（Line 与 Bar 分支各一份）；切换图表类型/时间范围（纯本地 state）也会重算全部统计。
- 改动：统计对象与 `hasProfit/hasTarget` 布尔均 `useMemo`（依赖 `[filteredData]` / `[showProfit|showTarget, filteredData]`）；`filteredData` 用 `useMemo(() => data, [data])` 保持引用稳定，图表分支改读 memo 布尔值。用 `Math.max(...arr)` 对超大数据仍有栈风险，与原实现一致、未在本单扩大处理（见第四节清单）。

### 4. `src/components/dashboard/RecentActivity.tsx` — 排序副作用 + memo 抵消修复

- 根因 A（副作用）：`activities.sort(...)` 原地修改 props 数组——父组件复用同一引用时 React 察觉不到变化，且上层数据顺序被组件静默改写。
- 根因 B（memo 失效）：行点击用内联 `() => onItemClick?.(activity)`，每行 props 每次渲染都是新函数引用，`ActivityItemComponent` 的 `React.memo` 形同虚设；同时 `Card` 的 `className` 在 loading 分支做了 `typeof className === 'string'` 窄化（`ClassValue` 非字符串时被静默丢弃），非性能项未动。
- 改动：排序先 `[...activities]` 拷贝；父层新增稳定的 `handleItemClick`（`useCallback([onItemClick])`），子组件内部包一层 `handleClick` 把自身 `activity` 传入，`ActivityItemComponentProps.onClick` 签名收紧为 `(activity: ActivityItem) => void`。三处 variant 行的 onClick 绑定同步改名。对外 props 接口（`onItemClick?: (activity) => void`）不变。

### 5. `src/components/analytics/MetricCard.tsx` — memo 比较函数补全（误用修复）

- 根因：自定义比较函数用解构 `...prevRest` 后逐项比较 `color/size/onClick/className`，**漏了 `icon`**——组件按 icon 渲染图标，图标变更时比较仍返回 true 跳过渲染、显示陈旧图标；`statistic.change` 也漏比较 `type`（`'increase'|'decrease'|'stable'`，决定趋势倾向）。
- 改动：比较项补 `prevRest.icon !== nextRest.icon` 与 `prevStat.change?.type !== nextStat.change?.type`，并加注释说明解构漏项的坑。已核对 `Statistic` 类型（`src/lib/types/analytics.ts:202`）确含 `change.type`，补比较有效且不改渲染逻辑。

## 二、未改动文件与原因

| 文件 | 处置 | 原因 |
|---|---|---|
| `AnalyticsChart.tsx` | 不动 | 开工前已有他人未提交 a11y 改动（导出按钮 `type`/`aria-label`）；且其内部 `chartColors/chartData` 已 memo，`renderChart/pieData` 重算依赖 `activeChartType` 本地切换，收益/风险比低，留后续（见第四节） |
| `AnalyticsDashboard.tsx` | 不动 | 已整体 `next/dynamic` 懒加载（`LazyComponents.tsx:154`）；三处 `AnalyticsChart` 的 `config` 对象仍在渲染内联创建（见第四节） |
| `StatsCard.tsx` | 不动 | 纯展示小卡、无计算热点；其兄弟 `MetricCard` 的 memo 问题已在第 5 项修复，`StatsCard` 无 memo 误用 |
| `RoomCreateModal.tsx` / `TaskQueueView.tsx` | 不动 | 开工前已有他人未提交改动（Esc 关闭、错误提示 a11y），避让 |
| `DashboardStats.tsx` | 不动 | `StatCard` 已正确 `React.memo`，父层 `stats.map` 渲染无多余计算（`toLocaleString` 逐项廉价） |
| 其余 analytics/dashboard 文件 | 不动 | 巡检无明确重渲染/懒加载收益点（`RealTimeCharts`/`PageLoadWaterfall` 的 recharts 已由第 1 项在面板层切分） |

## 三、验证（实测）

基线（改前，HEAD 文件）：
- 图表两文件（ActivityChart/RevenueChart）：38/39 通过（1 失败＝ ActivityChart.test `should render area component`，其 `vi.mock('recharts')` 未提供 `LineChart/Line/BarChart/Bar` mock，渲染 area 分支取不到 `area` testid——既存 mock 不全，非本次引入）。
- analytics 全套 + dashboard 两回归套件：111 用例 92 通过 / 19 失败。

改后：
- 图表两文件：38/39，**与基线一致，零新增失败**（基线对照用 `git show HEAD:` 临时替换后又恢复，恢复后 diff 哈希 `ed0ddb35…` 与改后备份一致，确认无丢失）。
- analytics + dashboard 两回归：**92 通过 / 19 失败，与基线逐条一致**（失败分布：AnalyticsChart 1、AnalyticsDashboard integration 5、T432 ManualOverride/AgentStatusPanel 5、dashboardComponents 回归 8——全部位于本单未触碰文件）。
- 合计目标范围 150 用例：130 通过 / 20 失败，与改前完全同构。
- `git diff --check`（8 文件含他人 3 文件）：干净（CHECK_OK）。
- ESLint：仓库 eslint 9.39.5 本身在加载配置阶段崩溃（`minimatch@3.1.5` 的 `expand is not a function`，FlatConfigArray 匹配期），与本单文件无关，未产出任何 lint 结果；工具链问题留后续。
- diff --stat（对 HEAD，含他人叠加 3 文件）：本单 5 文件共 +136/-68（MetricCard 11、PerformanceMonitoringDashboard 67、ActivityChart 59、RecentActivity 28、RevenueChart 37 行变更）。
- ⚠️ 过程事件：验证期间工作区疑似被自动同步 worker 对齐上游，本单 5 文件改动一度被还原（目标目录 diff 哈希一度回到仅含他人 3 文件的 `81f9310a…`）。已自 `/tmp/t635/` 备份恢复已验证版本，恢复后目标 diff 哈希为 `ed0ddb35…`（150 insertions/70 deletions，与验证时一致），他人 3 文件 md5 未变，`WC` 检查干净；恢复前全量 patch 另存 `/tmp/t635-restore/pre-restore.patch`。此事件亦说明本单改动需尽快由主流程决定归档方式（提交/留档分支），以免再次被同步对齐吞没——本子代理无 commit 权限，仅报告。

## 四、仍需后续处理的 P1 清单

1. **`AnalyticsDashboard.tsx` 图表 config 内联对象**：三处 `<AnalyticsChart config={{...}}>` 每次渲染新建对象，若将来给 `AnalyticsChart` 加 `React.memo` 或父层高频刷新（30s auto-refresh）会全量重渲染三图；可把 config 提取为 `useMemo`（依赖 `[timeSeries, filters.metrics, locale]`）。本单因其与他人 a11y 改动同目录且需动三处调用点，留待其在制品落地后处理。
2. **`AnalyticsChart.tsx` 内 `renderChart()` 与 pie 聚合**：`pieData` 的 `data.reduce` 在切换到 pie/donut 时每次渲染重算（虽仅该分支）；`renderChart` 本身未 memo。可与第 1 项一并处理（给 AnalyticsChart 包 memo + `useMemo` pieData），注意避开当前未提交 a11y 改动的合并冲突。
3. **`RevenueChart` 的 `Math.max(...map)` 栈风险**：数据点超 ~10⁵ 时展开参数可能爆栈；现量级无虞，本单与原实现保持一致。后续若接真实大数据，建议改 `reduce` 求 max 并配合 T633 口径的服务端分页上限。
4. **`RecentActivity` 的 `className` 被窄化丢弃**：`typeof className === 'string' ? className : undefined` 使数组/Object 形式的 `ClassValue` 在两分支（loading/正常）都被静默丢弃——属正确性问题而非性能，已知悉未在本单修复（避免与性能改动混提），建议单独一单改为直接透传 `className` 给 `Card`（需先确认 `Card` props 类型兼容 `ClassValue`）。
5. **`ActivityChart.test.tsx` 的 recharts mock 不全**：缺 `LineChart/Line/BarChart/Bar`，第 107 行断言恒失败（基线既存）。建议补齐 mock 或放宽断言，属测试债，与 T634 可访问性系列可同批清理。
6. **其余既存失败套件**（AnalyticsDashboard integration 5 条、ManualOverride/AgentStatusPanel 约 13 条）：均在未改动文件，可能涉统计口径/文案变更后的断言过期，建议各归口任务单独跟进，不在本单范围。
7. **ESLint 工具链崩溃**（minimatch `expand is not a function`）：需修依赖树后才能恢复 lint 门禁；本单以 vitest + diff --check 替代。

## 五、结论

- 改动文件：5（`PerformanceMonitoringDashboard.tsx`、`MetricCard.tsx`、`ActivityChart.tsx`、`RevenueChart.tsx`、`RecentActivity.tsx`），全部位于允许范围；未触碰他人 3 文件 diff 与范围外任何文件；未 commit/push。
- 成果：recharts 在性能监控面板内完成 chunk 切分；两个 dashboard 图表的统计/数据映射不再随无关本地状态变化重算；RecentActivity 消除 props 原地修改与 memo 抵消；MetricCard 修掉 icon/change.type 漏比较的陈旧渲染 bug。
- 验证：目标范围 150 用例改后与基线同构（130 通过 / 20 既存失败，零新增）；`git diff --check` 干净。ESLint 因仓库工具链崩溃未产出结果（已记录）。
