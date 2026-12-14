# R268-A — 7zi-frontend components 侧 20 例失败归零

**执行者**：R268-A 子代理
**日期**：2026-12-15
**范围**：`7zi-frontend/src/components/**/__tests__/**`（仅测试文件；未改生产代码，未 commit，未 push）
**命令**：`cd 7zi-frontend && npx vitest run src/components --retry=0`

## 结果

| 指标 | 修复前 | 修复后 |
|---|---|---|
| Test Files | 60（9 个含失败） | **60 passed (60)** |
| Tests | 891 passed / **20 failed** | **911 passed / 0 failed** |

复跑两次，结果稳定（0 失败）。

## 涉及文件（9 个，全部为 `__tests__` 下测试文件）

```
7zi-frontend/src/components/WorkflowEditor/__tests__/Toolbar.test.tsx
7zi-frontend/src/components/feedback/__tests__/EmotionSelector.test.tsx
7zi-frontend/src/components/monitoring/__tests__/AlarmConfigPanel.test.tsx
7zi-frontend/src/components/monitoring/__tests__/HistoryDataPanel.test.tsx
7zi-frontend/src/components/monitoring/__tests__/PerformanceChart.test.tsx
7zi-frontend/src/components/monitoring/__tests__/PerformanceMonitorDashboard.test.tsx
7zi-frontend/src/components/performance/__tests__/LazyLoadImage.test.tsx
7zi-frontend/src/components/performance/__tests__/VirtualizedList.test.tsx
7zi-frontend/src/components/ui/feedback/__tests__/ErrorFallback.test.tsx
```

`src/test/setup.ts` 无需改动（未动）。

## 逐文件根因与修复

### 1. `monitoring/__tests__/PerformanceMonitorDashboard.test.tsx`（7 例失败）

| 根因 | 修复 |
|---|---|
| `vi.mock` 工厂函数引用模块级 `const mockAggregatedMetrics` → TDZ：`Cannot access 'mockAggregatedMetrics' before initialization`（vitest 工厂提升，`vi.mock` 内禁止引用顶层变量） | 用 `vi.hoisted()` 把常量提升到 mock 工厂之前声明（依据 vitest 官方文档 vi.mock 说明） |
| `beforeEach` 全局 `vi.useFakeTimers()` → 组件 `monitor.getAggregatedMetrics()` 的 Promise 永不 resolve，`waitFor` 全部 `TestTimeoutError 12000ms` | 移除全局假定时器；确需推进时间的用例内单独 `vi.useFakeTimers({ shouldAdvanceTime: true })` + `await vi.advanceTimersByTimeAsync()` |
| `require('@/lib/monitoring')` 在 ESM 环境直接抛 `Cannot find module` | 改静态/动态 `import` |
| 断言 `getByText('选择时间范围')`：受控 `<Select value={selectedTimeRange}>` 默认 `'30m'`，placeholder 不渲染 | 断言当前选中值 `'30m'`，并显式断言 placeholder **不**存在 |
| 断言 `getByText('CPU 使用率')` 出现在 loading 态 | 依据实现：`aggregatedData === null` 时渲染 `DashboardSkeleton`，改为断言骨架屏（指标文案不存在），resolve 后再断言指标出现 |
| auto-refresh 两例只断言"不报错"，无实质校验 | 改为断言 `monitor.getAggregatedMetrics` 调用次数：enabled 时递增、disabled 时不变（依据 `setInterval` 只在 autoRefresh=true 注册） |

### 2. `monitoring/__tests__/AlarmConfigPanel.test.tsx`（6 例失败）

根因：规则名渲染在 `<Input value={rule.name}>` 的 value 属性上，不是文本节点 → `getByText` 全部找不到。

- `getByText('Error Rate Alert')` → `getByDisplayValue('Error Rate Alert')`
- `Metric` / `Threshold` / `Time Window` / `Severity` 标签：默认 3 条规则 → 3 份，`getByText` 多匹配报错 → `getAllByText` + 断言长度 3，并补充 `getByDisplayValue` 断言阈值 input 的实际值（0.1 / 5000 / 10000）
- severity 同时出现在 Badge 与受控 Select 触发器 → `getAllByText('high')` 长度 2、`getAllByText('medium')` 长度 4
- 新增真实交互：3 个 `role="checkbox"`（Switch），点击首个断言 `checked` 翻转

### 3. `monitoring/__tests__/HistoryDataPanel.test.tsx`（2 例失败）

根因：Select 选项渲染在 `SelectContent` 内，只有 Select 打开时才挂载 → 直接 `getByText` 找不到选项。

- 新增 `userEvent`，先点开触发器再断言选项
- 时间范围触发器当前值 `'21600000'`、指标类型触发器当前值 `'all'`（受控）
- `'API Requests' / 'Operations' / 'Errors'` 同时是聚合指标卡片标题 → 用 `getAllByText(...).length >= 1`；`'All Metrics' / 'Custom'` 仅在选项中 → `getByText`

### 4. `monitoring/__tests__/PerformanceChart.test.tsx`（2 例失败）

根因：组件在 `useEffect` 里直接读 `svg.clientWidth/clientHeight`；jsdom 恒为 0 → `chartWidth = -70` → mousemove 的范围判断永远命中 → tooltip 永远不出现。原用例在 `render()` **之后**才 `defineProperty`，此时 effect 已跑完。

- 在 `beforeEach`（render 之前）于 `SVGElement.prototype` 上定义 `clientWidth=400` / `clientHeight=200`

### 5. `performance/__tests__/LazyLoadImage.test.tsx`（2 例失败）

根因：IntersectionObserver 桩用箭头函数 `vi.fn(cb => ({...}))` → 箭头函数不可 `new` → `TypeError: (callback) => ({...}) is not a constructor`。

- 改为 `class MockIntersectionObserver implements IntersectionObserver`（可构造），构造时收集 callback，用例手动触发 `isIntersecting`
- placeholder 断言：`getByRole('img', { hidden: true })` 取不到（placeholder `<img alt="" aria-hidden="true">` role 被屏蔽）→ 改为 `document.querySelector('img[alt=""]')` 并断言 src

### 6. `performance/__tests__/VirtualizedList.test.tsx`（1 例失败）

根因：绝对定位施加在包裹 `renderItem` 输出的外层 `<div>` 上，不是 testid 元素本身；且可见区间受 `startIndex/endIndex` + `overscan` 影响，首屏实际渲染 `item-1 ~ item-9`，并非从 0 开始。

- 断言改到 `item.parentElement`，并按元素自身索引（`data-testid="item-N"`）推算 `top = N * 50`

### 7. `ui/feedback/__tests__/ErrorFallback.test.tsx`（4 例失败）

| 根因 | 修复 |
|---|---|
| `showDetails` 初值 = `config.showErrorDetails ?? NODE_ENV==='development'` → 传 `true` 时详情**默认展开**，按钮文案已是 `'Hide Error Details'`，原用例找 `'Show Error Details'` 失败 | 断言初始为展开态（`Hide Error Details` + `Error Information` 存在），点击后折叠（`Show Error Details`，详情消失） |
| 复制用例多点了 toggle，把 Copy 按钮折叠掉 | 移除多余点击，直接在展开态点 `Copy` |
| retry 错误文案取 `retryError.message`，仅当为空才回退默认串 | 断言 `'Retry failed'`（mock 的 error.message） |
| 自定义动作按钮内容为 `{action.icon}{action.label}` 两个相邻文本节点，`getNodeText` 精确串匹配失败 | 改用 `getByRole('button', { name: /Custom Action/ })` + `textContent` 包含 `'🎯'` |

### 8. `WorkflowEditor/__tests__/Toolbar.test.tsx`（2 例失败）

根因：mock 的 `WorkflowExporter` 回调载荷与真实实现不一致。

- `onExport`：真实实现传 `WorkflowExport` = `{ version, exportedAt, workflow, metadata }`（WorkflowExporter.tsx:31-40 / types.ts:345-355），原用例断言 `{ format: 'json', data }` → mock 载荷改为真实形状，断言改用 `expect.objectContaining`
- `onImport`：真实实现传完整 `WorkflowDefinition`（id/name/nodes/edges，WorkflowExporter.tsx:100-101），原用例断言 `{ nodes, edges }` 片段 → 改为 `objectContaining({ id, name, nodes, edges })`

### 9. `feedback/__tests__/EmotionSelector.test.tsx`（1 例失败）

根因：`getAllByRole('button')[4]` 取"第 5 颗星"，但索引 0 是 Modal mock 的 Close 按钮 → 整体偏移，实际点中第 4 颗星（rating=4 而非 5）。

- 依据实现用星级按钮特有类名（`focus:outline-none`，SatisfactionRating.tsx:225-231）精确筛选出 5 颗星，再点第 5 颗

## 原则

- 只改测试文件，未触碰任何生产代码（`git status` 中 `src/components/monitoring/PerformanceDashboard.tsx`、`src/lib/**` 等改动为仓库中其他 worker 的在制品，非本次修改）。
- 每处修改都写明"依据实现（文件:行号）"注释，说明断言为何这样写，便于后续维护者回溯契约来源。
- 未做 commit / push。

## 备注（给主代理）

- 仓库根 `src/`（非 `7zi-frontend/`）与 `src/lib/**` 下另有一批被修改的测试文件及 `src/components/monitoring/PerformanceDashboard.tsx`（生产代码）——不属于本子项目范围，未处理。
- `7zi-frontend` 全量测试（含 `src/lib`、`src/hooks` 等）未在本子项目范围内，如需可另行安排 R268-B 类任务。
