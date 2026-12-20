# R296-B 修复报告：批量导出进度阶段 + AnalyticsChart 柱状图断言

- 轮次：R296-B
- 日期：2026-12-20
- 仓库：`/root/.openclaw/workspace`
- 分支：main，基线 HEAD：`ab8c7207c4`
- 独占可写范围：`src/lib/export/**`、`src/components/analytics/AnalyticsChart.tsx`、`src/components/analytics/__tests__/AnalyticsChart.test.tsx`

---

## 1. 失败断言原文（修复前复现）

命令：

```bash
cd /root/.openclaw/workspace
npx vitest run src/lib/export/batch/__tests__/batch-exporter.test.ts \
                   src/components/analytics/__tests__/AnalyticsChart.test.tsx
```

结果：`Test Files 2 failed (2) / Tests 2 failed | 53 passed (55)`

### 失败 1 — 批量导出进度缺少 `preparing` 阶段

```
FAIL  src/lib/export/batch/__tests__/batch-exporter.test.ts
      > export/batch/batch-exporter > 进度与取消 > 进度回调应被多次触发且最终为 completed

AssertionError: expected [ 'processing', 'processing', …(5) ] to include 'preparing'
 ❯ src/lib/export/batch/__tests__/batch-exporter.test.ts:180:22

     178|       exporter.onProgress(p => stages.push(p.stage))
     179|       await exporter.export(request())
     180|       expect(stages).toContain('preparing')
        |                      ^
```

采集到的阶段序列：`['processing','processing','processing','processing','processing','processing','packaging','completed']` —— 全程没有 `preparing`。

### 失败 2 — AnalyticsChart 柱状图断言命中多个元素

```
FAIL  src/components/analytics/__tests__/AnalyticsChart.test.tsx
      > AnalyticsChart Component > should render bar component

TestingLibraryElementError: Found multiple elements by: [data-testid="bar"]

Here are the matching elements:

Ignored nodes: comments, script, style
<div data-testid="bar" />
Ignored nodes: comments, script, style
<div data-testid="bar" />

(If this is intentional, then use the `*AllBy*` variant of the query
(like `queryAllByText`, `getAllByText`, or `findAllByText`).

 ❯ src/components/analytics/__tests__/AnalyticsChart.test.tsx:117:19
     115|     render(<AnalyticsChart config={createMockConfig({ type: 'bar' })} />
     116|
     117|     expect(screen.getByTestId('bar')).toBeInTheDocument()
        |                   ^
```

---

## 2. 根因分析

### 失败 1：生产缺陷（`BatchExporter` 未上报 `preparing`）

`src/lib/export/batch/batch-exporter.ts` 的 `BatchExporter.export()`：

```ts
const progress: BatchExportProgress = {
  ...
  stage: 'preparing',      // ← 初始 stage
  itemResults: [],
}

try {
  // 验证请求
  this.validateRequest(request)

  // 更新进度
  progress.stage = 'processing'   // ← 直接被覆盖
  this.updateProgress(progress)   // ← 第一次上报已经是 'processing'
  ...
```

问题在于：

1. 公开类型 `BatchExportProgress.stage` 明确声明了
   `'preparing' | 'processing' | 'packaging' | 'completed' | 'failed'`，
   说明 `preparing` 是对外承诺的阶段；
2. 但 `updateProgress()` 第一次调用发生在 `progress.stage` 已被改写为
   `'processing'` 之后，`'preparing'` 这个状态**从未被推送给订阅者**，
   属于「声明了但永远不可观测」的阶段；
3. 消费者无法区分「正在校验/准备请求」与「已经在导出数据」，
   只能从 `'processing'` 起步，UI 缺少准备态。

因此这是**生产缺陷**，不是测试断言过期。正确修法是在阶段切换为
`'processing'` 之前，把 `'preparing'` 主动上报一次。

### 失败 2：测试断言过期（生产行为正确）

`src/components/analytics/AnalyticsChart.tsx` 的 bar 分支按 `metrics`
逐个渲染 `<Bar />`：

```tsx
case 'bar':
  return (
    <BarChart {...commonProps}>
      ...
      {metrics.map((metric, index) => (
        <Bar key={metric} dataKey={metric} name={metric} ... />
      ))}
    </BarChart>
  )
```

测试用的 `createMockConfig()` 给出 `metrics: ['tasks', 'bugs']`（两个指标），
因此 DOM 中必然出现 **2 个** `data-testid="bar"` 节点。
这是多系列柱状图的标准做法（line/area/radar 分支同理，逐 metric 渲染），
**生产行为是正确的**；测试却用了单数查询 `getByTestId('bar')`，
Testing Library 在多匹配时必然抛 `Found multiple elements`。

故修复方向是**修正测试断言**（改用 `getAllByTestId` 并断言数量等于
metrics 长度），而非改动生产组件 —— 改成只渲染一个 `<Bar>` 反而会丢掉
第二个指标，属于功能倒退。

---

## 3. 修复手法

### 3.1 `src/lib/export/batch/batch-exporter.ts`（生产修复）

在 `validateRequest()` 之前、切换到 `'processing'` 之前，补一次
`updateProgress(progress)`，此时 `progress.stage` 仍为 `'preparing'`：

```ts
try {
  // 上报准备阶段（当前 stage 仍为 'preparing'）
  // 若省略此调用，订阅者永远观察不到 'preparing' 阶段，
  // 只能看到 'processing'，无法区分「请求校验/准备中」与「已在导出数据」。
  this.updateProgress(progress)

  // 验证请求
  this.validateRequest(request)

  // 更新进度
  progress.stage = 'processing'
  this.updateProgress(progress)
  ...
```

兼容性说明：

- `updateProgress` 已有 `if (this.progressCallback)` 空值保护，
  未注册回调时不会抛错（对应「未注册回调时不应抛错」用例）；
- 校验失败路径仍会走到 `catch`，上报 `'failed'`，
  现在失败路径会额外先收到一次 `'preparing'` —— 这是语义正确的
  （失败发生在准备阶段）；
- 取消用例「取消后应返回失败结果」中，回调在第一次触发时调用
  `exporter.cancel()`：现在第一次触发是 `'preparing'`，
  之后 `processing` 阶段进入循环时检测到 `aborted` 并抛出
  `'Export cancelled by user'`，行为与断言一致（用例已验证通过）；
- 未新增 `as any`，未改动任何公共类型签名。

### 3.2 `src/components/analytics/__tests__/AnalyticsChart.test.tsx`（测试断言修正）

```tsx
it('should render bar component', () => {
  const config = createMockConfig({ type: 'bar' })

  render(<AnalyticsChart config={config} />)

  // 柱状图为多系列图表：每个 metric 渲染一个 <Bar />，
  // 因此这里必须用 getAllByTestId（单数查询在多匹配时会抛错）。
  const bars = screen.getAllByTestId('bar')
  expect(bars.length).toBe(config.metrics.length)
  bars.forEach(bar => expect(bar).toBeInTheDocument())
})
```

改动要点：不是「放宽断言」，而是把断言**改得更精确** ——
数量必须严格等于 `config.metrics.length`（2），任何少渲染/多渲染
series 的回归都会被抓到；`getAllByTestId` 在 0 匹配时同样会抛错，
所以「一个都没渲染」也不可能蒙混过关。

未改动 `src/components/analytics/AnalyticsChart.tsx`（生产组件无需修改）。

---

## 4. 验证输出

### 4.1 目标两个文件

```bash
npx vitest run src/lib/export/batch/__tests__/batch-exporter.test.ts \
                   src/components/analytics/__tests__/AnalyticsChart.test.tsx
```

```
 ✓ src/components/analytics/__tests__/AnalyticsChart.test.tsx (18 tests) 620ms
 ✓ src/lib/export/batch/__tests__/batch-exporter.test.ts (37 tests) 1111ms
   ✓ 未指定格式时默认 xlsx 731ms

 Test Files  2 passed (2)
      Tests  55 passed (55)
   Start at  16:30:12
   Duration  6.12s
```

### 4.2 `src/lib/export/**` 全量

```bash
npx vitest run src/lib/export
```

```
 Test Files  19 passed (19)
      Tests  646 passed (646)
   Start at  16:30:24
   Duration  35.42s
```

（stderr 中 `t650-export-progress.test.ts` 的 "Listener error: Error: listener boom"
是该用例**故意触发**的监听器异常隔离测试输出，对应测试本身通过。）

### 4.3 类型检查

```bash
npx tsc --noEmit -p tsconfig.json
```

```
EXIT=0
```

零错误。

### 4.4 回归范围抽查

```bash
npx vitest run src/components/analytics
```

```
 Test Files  1 failed | 12 passed (13)
      Tests  5 failed | 408 passed (413)
```

5 个失败全部位于 `src/components/analytics/__tests__/integration.test.tsx`
（`should auto-refresh at configured interval`、`should stop auto-refresh when toggled off`、
`should update data when time range changes`、`should show export button`、
`should trigger export on button click`）—— 该文件属于 **R296-C 的独占范围**，
本轮**未做任何改动**，这些失败与本次修复无关（计时器类用例 30s/60s 超时）。

---

## 5. 改动文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `src/lib/export/batch/batch-exporter.ts` | 生产修复 | 在切到 `processing` 前补报 `preparing` 阶段 |
| `src/components/analytics/__tests__/AnalyticsChart.test.tsx` | 测试断言修正 | `getByTestId` → `getAllByTestId` + 数量严格断言 |

未触碰 `src/components/analytics/AnalyticsChart.tsx`、
`src/components/analytics/__tests__/integration.test.tsx`、
`vitest.config.*`、`tsconfig.json`；无 `it.skip` / `test.skip`，
无新增 `as any`，无 timeout 调整。

## 6. 遗留问题

1. `src/components/analytics/__tests__/integration.test.tsx` 的 5 个失败仍存在，
   归 R296-C 处理（未在本轮范围内改动）。
2. `BatchExporter` 在 `packaging.createZip === false` 的单文件分支中
   `finalBlob` 是空 Blob（`new Blob([''])`），源码注释也自承
   「后续可以改进」。这是既有的功能缺口，不属于本次两个失败用例的范畴，
   本轮未改动；若后续需要真实单文件导出，建议另开轮次。
3. `BatchExporter.export()` 每次调用都新建 `AbortController`，
   复用同一实例连续导出时上一次的取消信号会被丢弃 —— 既有设计，
   本轮未改动。
