# R297-A — Analytics Dashboard 集成测试 5 个 timeout 失败修复报告

- **任务**：R297-A（Bug 修复）
- **仓库**：`/root/.openclaw/workspace`，分支 `main`，基线 `HEAD=84dde96717`
- **修复人**：开发子代理
- **日期**：2026-12-20
- **结论**：✅ 全部修复，18/18 通过；**未改动任何生产代码**

---

## 1. 复现与失败断言原文

复现命令（与主管一致）：

```bash
NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/integration.test.tsx
```

基线结果：**5 failed | 13 passed**，总耗时 254.5s。

失败断言原文（全部 5 个都是同一类超时，不是断言不匹配）：

```
 FAIL  src/components/analytics/__tests__/integration.test.tsx
   ❯ src/components/analytics/__tests__/integration.test.tsx:378:3
 Error: Test timed out in 30000ms.
 If this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".

 FAIL  ... > AnalyticsDashboard - Real-time Updates > should update data when time range changes
 Error: Test timed out in 60000ms.

 FAIL  ... > AnalyticsDashboard - Export > should show export button
 Error: Test timed out in 60000ms.

 FAIL  ... > AnalyticsDashboard - Export > should trigger export on button click
 Error: Test timed out in 60000ms.

 FAIL  ... > AnalyticsDashboard - Integration > should auto-refresh at configured interval
 Error: Test timed out in 30000ms.

 FAIL  ... > AnalyticsDashboard - Integration > should stop auto-refresh when toggled off
 Error: Test timed out in 30000ms.
```

> 注：`should show export button` / `should update data when time range changes` 这两个在**单独跑**（`-t` 精确匹配）时是**通过**的 —— 这是本任务最关键的线索，见下。

---

## 2. 根因诊断

结论：**全部 5 个失败都是测试代码缺陷，不是生产代码缺陷。** 生产代码
（`src/components/analytics/AnalyticsDashboard.tsx`）本次**一行未改**。

### 根因 A（主因）：fake timers 泄漏 —— 导致 3 个 60s timeout

`should auto-refresh at configured interval` / `should stop auto-refresh when toggled off`
两个用例**先**失败，且失败方式是 `setTimeout` 永不回调：

```ts
it('should auto-refresh at configured interval', async () => {
  vi.useFakeTimers()
  render(<AnalyticsDashboard locale="en" refreshInterval={5000} />)
  // ❌ fake timers 下这个 setTimeout 永远不触发 → await 永远挂起
  await new Promise(resolve => setTimeout(resolve, 100))
  ...
  vi.useRealTimers()   // ❌ 永远执行不到
}, 30000)
```

- `vi.useFakeTimers()` 之后，`setTimeout` 被替换为 fake 实现，**必须显式 `advanceTimersByTime` 才会触发**。
- 所以 `await new Promise(resolve => setTimeout(resolve, 100))` 永久挂起 → 用例 30s 超时。
- 超时后 `vi.useRealTimers()` **执行不到** → fake timers **泄漏**给后续所有用例。
- 泄漏之后，RTL 的 `waitFor` 会检测到 fake timers 生效（`jestFakeTimersAreEnabled()`
  走 `setTimeout._isMockFunction` / `setTimeout.clock` 分支，见
  `node_modules/@testing-library/dom/dist/helpers.js:14`），于是进入
  `wait-for.js` 的 fake-timer 分支：它靠 `jest.advanceTimersByTime(interval)`
  轮询 —— 但**本项目是 vitest，没有全局 `jest` 对象**，`jest.advanceTimersByTime`
  是 `undefined` → 轮询永远不推进；同时 `overallTimeoutTimer`（60s 的兜底
  `setTimeout`）本身也是 fake 的，也永不触发 → **彻底死等**，直到 vitest 的
  60s 用例超时兜底。

这精确解释了失败列表：失败的 3 个 60s 用例
（`should update data when time range changes` / `should show export button` /
`should trigger export on button click`）**全部位于这两个 auto-refresh 用例之后**，
且**单独跑全部通过**。典型的"毒丸泄漏"型失败。

### 根因 B：导出用例的 `document.body.appendChild` 被桩掉 —— 破坏 RTL 自身的 render

`should trigger export on button click` 里有：

```ts
const appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation(() => {
  return document.createElement('div')      // ❌ 没有真正插入 DOM
})
```

RTL 的 `render()` 内部正是靠 `document.body.appendChild(container)` 把测试容器
挂到 `document.body` 上。这个桩让容器**从未被插入 DOM** → `screen.*` 查询
（作用域是 `document.body`）永远查不到任何节点 → `getAllByTitle(/Export/i)`
抛 `Unable to find an element with the title: /Export/i`，`document.body` 是空的。
修复根因 A 之后这个用例的**真实**报错就暴露了出来：

```
 TestingLibraryElementError: Unable to find an element with the title: /Export/i.
 <body />
```

同时该用例还有第三个缺陷：`mockFetch.mockImplementationOnce(...)` 被**首屏指标请求**
先消费掉了，所以导出请求拿到的是指标 JSON 而不是 CSV Blob。

### 根因 C：导出按钮定位错误 —— 断言打在了筛选开关上

生产代码里，**筛选面板开关**（`Settings` 图标）和**导出按钮**（`Download` 图标）
共用同一个 `title={t.export}`（都是 `"Export"`）：

- `src/components/analytics/AnalyticsDashboard.tsx:373` —— 筛选开关 `title={t.export}`
- `src/components/analytics/AnalyticsDashboard.tsx:397` —— 导出按钮 `title={t.export}`

所以 `screen.getAllByTitle(/Export/i)[0]` 命中的是**筛选开关**，不是导出按钮。
原用例因此"点了个寂寞"，且外面还套了个 `try { ... } catch (e) { /* ok */ }`
把异常吞掉 —— 这也是主管提到的"恒真断言"。

### 根因 D：3 处 `expect(true).toBe(true)` / `expect(fragment).toBeTruthy()` 恒真断言

- 两个 auto-refresh 用例结尾都是 `expect(true).toBe(true)`（注释里写着
  "For now, just verify no error was thrown"）。
- 3 个 viewport 用例是 `expect(fragment).toBeTruthy()`（fragment 永远非空）。

---

## 3. 修复手法

全部改动集中在 `src/components/analytics/__tests__/integration.test.tsx`（+156 / -89）。

### 3.1 fake timers 泄漏兜底 + 确定性 timer 驱动

`afterEach` 增加 `vi.useRealTimers()` 兜底（用例异常退出时也能恢复真实定时器）：

```ts
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()   // 兜底：防止 fake timers 泄漏给后续用例
})
```

两个 auto-refresh 用例改为**确定性**推进：

```ts
vi.useFakeTimers()
try {
  render(<AnalyticsDashboard locale="en" refreshInterval={5000} />)

  // queueMicrotask 不在 vitest 默认 toFake 列表里 → 首屏请求走真实微任务，
  // 只需排空微任务队列
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })

  const callsAfterMount = mockFetch.mock.calls.length
  expect(callsAfterMount).toBeGreaterThan(0)

  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })

  expect(mockFetch.mock.calls.length).toBeGreaterThan(callsAfterMount)
} finally {
  vi.useRealTimers()
}
```

同时把原来的恒真断言换成**真实断言**：
- 开启刷新：断言请求数**确实增加**，且最后一次请求 URL 是 `/api/analytics/metrics`。
- 关闭刷新：`fireEvent.click` 取消勾选 → 断言 `not.toBeChecked()` →
  再推进一整个间隔 → 断言请求数**没有增加**。

> 没有 `skip`、没有放宽断言、没有调大 timeout（反而把两个 30s 的自定义
> timeout 去掉了，用例现在 ~90ms 内跑完）。

### 3.2 修掉 `document.body.appendChild` 桩

删除 `appendChild` / `removeChild` 的 spy —— 它们会破坏 RTL 自己的 `render()`。
只保留 `HTMLAnchorElement.prototype.click` 的桩（用来消除 jsdom 的
"Not implemented: navigation" 噪音），并用 `try/finally` 保证还原。

### 3.3 fetch 桩按 URL 分流

```ts
mockFetch.mockImplementation((input: RequestInfo | URL) => {
  if (String(input) === '/api/analytics/export') {
    return Promise.resolve(mockBlobResponse)   // CSV Blob
  }
  return Promise.resolve(new MockResponse({ success: true, data: {...} }))
})
```

替代原先会被首屏请求抢走的 `mockImplementationOnce`。

### 3.4 正确定位导出按钮 + 真实断言

新增模块级 helper：

```ts
function getExportButton(): HTMLElement {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button[title="Export"]')
  )
  const button = candidates.find(el => el.querySelector('[data-lucide="Download"]'))
  if (!button) throw new Error('Export button (title="Export" + Download icon) not found')
  return button
}
```

> 用 `title="Export"` **且**内含 `[data-lucide="Download"]` 双条件，
> 可精确命中表头的导出按钮，避开筛选开关（Settings 图标）和图表内部的
> 小导出按钮（只有 `aria-label`、没有 `title`）。
> `data-lucide` 来自 `tests/setup.ts` 里对 `lucide-react` 的既有桩。

导出用例改为真实断言：
- 请求确实打到 `/api/analytics/export` 且 `method: 'POST'`；
- `URL.createObjectURL` 被调用 1 次，参数是 `Blob` 且内容为 CSV 文本；
- `<a download>.click()` 被触发 1 次；
- `URL.revokeObjectURL('blob:mock-url')` 被调用（URL 被回收）。

### 3.5 强化"时间范围变化"用例（原来只查了下拉是否展开，从未验证数据更新）

```ts
fireEvent.click(screen.getAllByText(/Last 7 Days/i)[0])   // 打开下拉
fireEvent.click(screen.getAllByText(/Last 30 Days/i)[0])  // 真正选中 month

await waitFor(() => {
  expect(mockFetch.mock.calls.length).toBeGreaterThan(callsBeforeChange)
})
const body = JSON.parse(String(lastCall?.[1]?.body)) as { timeRange?: string }
expect(body.timeRange).toBe('month')
```

### 3.6 消除 3 处恒真断言

3 个 viewport 用例的 `expect(fragment).toBeTruthy()` 换成
`expect(fragment.textContent).toContain('Analytics Dashboard')` +
`expect(getExportButton()).toBeInTheDocument()`。

### 3.7 恒真断言的"可证伪性"验证

新写的断言**不是摆设** —— 逐一做了变异测试（临时改坏生产代码，确认用例会红，
随后完整还原）：

| 变异 | 结果 |
|---|---|
| `setFilters({...filters, timeRange: 'week', ...})`（强制时间范围不生效） | `AssertionError: expected 'week' to be 'month'` ✅ 用例变红 |
| 导出接口 `method: 'POST'` → `'GET'` | `AssertionError: expected "vi.fn()" to be called with arguments: [ '/api/analytics/export', … ]` ✅ 用例变红 |

两次变异后均已 `cp` 还原，`git diff --stat HEAD -- src/components/analytics`
确认**生产文件零改动**。

---

## 4. 修复后测试输出

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/integration.test.tsx

 ✓ src/components/analytics/__tests__/integration.test.tsx (18 tests) 2969ms

 Test Files  1 passed (1)
      Tests  18 passed (18)
   Duration  8.55s (transform 1.68s, setup 1.78s, import 1.55s, tests 2.97s, environment 1.69s)
```

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 用例结果 | 5 failed / 13 passed | **18 passed / 0 failed** |
| 总耗时 | 254.5s | **8.55s**（约 -97%） |
| 连续 3 次重跑 | — | 3/3 稳定 18 passed（确定性验证） |

**无回归**（整个 analytics 目录）：

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/
 Test Files  13 passed (13)
      Tests  413 passed (413)
```

**类型检查**：

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
（0 错误，EXIT=0）
```

> 补充：`tsconfig.json` 的 `exclude` 里含 `src/**/__tests__/**`，所以主配置
> **不覆盖**测试文件。为覆盖本次改动，另用一个临时单文件 tsconfig
> （`types` 补 `node`）跑了一次 `tsc --noEmit`，结果 `EXIT=0`；
> 该临时文件已删除（`rm -f tsconfig.r297a.tmp.json`），未进入交付物。

**内存护栏遵守**：全程未跑全量 `tsc -p tsconfig.test.json`，未跑不带路径的
`vitest run`；`tsc` 与 `vitest` 串行执行，未并发。

---

## 4.1 交付前独立复核（复核子代理自跑）

上文的测试输出由修复执行方给出；以下为**交付前由另一条独立复核链**重跑的结果，
两者一致。

**目标文件（连续 3 次，确定性验证）**：

```
=== run 1
 Test Files  1 passed (1)
      Tests  18 passed (18)
=== run 2
 Test Files  1 passed (1)
      Tests  18 passed (18)
=== run 3
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

**整目录无回归**：

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/
 Test Files  13 passed (13)
      Tests  413 passed (413)
```

**类型检查**（与 vitest 串行执行，未并发）：

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
TSC_EXIT=0
```

**变异测试复跑（独立复核方亲手重做，两次均已还原）**：

| 变异（临时改坏 `AnalyticsDashboard.tsx`） | 观测结果 |
|---|---|
| `AnalyticsDashboard.tsx:365` `timeRange: range` → `timeRange: 'week'`（强制时间范围不生效） | `AssertionError: expected 'week' to be 'month'`，`Tests 1 failed \| 17 passed` ✅ |
| `AnalyticsDashboard.tsx:241` 导出接口 `method: 'POST'` → `'GET'` | `AssertionError: expected "vi.fn()" to be called with arguments: [ '/api/analytics/export', … ]`，`Tests 1 failed \| 17 passed` ✅ |

两次变异后均以 `cp` 从备份完整还原，最终
`git diff --stat HEAD -- src/components/analytics/AnalyticsDashboard.tsx` 为**空**
（生产文件零改动）。

**交付物残留检查**：

- `tsconfig.r297a.tmp.json` —— 不存在 ✅
- `src/components/analytics/__tests__/tmp-probe.test.tsx`（诊断用临时探针）—— 不存在 ✅
- `git status --short` 中除本任务唯一改动文件
  `src/components/analytics/__tests__/integration.test.tsx` 外，
  仅剩其他 worker 的在制品（`HEARTBEAT.md` / `botmem` / `src/lib/utils/format.ts`）
  与任务书、报告本身 —— 本次**未触碰**，也未打进 `/tmp/r297-A.patch`。

### 4.2 过程中的并发写入说明（供主管知悉）

执行期间观察到**另一个进程在并发修改同一个测试文件**
（`src/components/analytics/__tests__/integration.test.tsx` 的 mtime 在
20:34–20:37 之间多次变动，且出现了非本链路的
`npx vitest run src/components/analytics/__tests__/integration.test.tsx -t Export`
与 `src/lib/__probe6.test.ts` 探针进程）。

按 AGENTS.md 铁律 #3「未提交改动 = 其他 worker 的在制品，一律不丢」处理：
**未做任何 `git checkout` / `reset` / 覆盖式回写**，只在并发写入停止
（mtime 连续 4 分钟不变）后，才在**最终稳定态**上做复核、跑变异测试、
生成补丁与报告 —— 最终交付物即当前工作区状态：

```
$ git diff HEAD -- src/components/analytics/ > /tmp/r297-A.patch   # 344 行
$ git diff --stat HEAD -- src/components/analytics/
 .../analytics/__tests__/integration.test.tsx | 245 ++++++++++++++++++---------
 1 file changed, 156 insertions(+), 89 deletions(-)
```

结论：**最终落盘的改动与本任务根因分析完全自洽**（fake timers 泄漏、
`document.body.appendChild` 桩破坏 RTL render、导出按钮 title 复用、
`mockImplementationOnce` 被首屏请求抢走、3 处恒真断言），
且已由独立复核链重新验证通过。

---

## 5. 改动文件清单

| 文件 | 改动 |
|---|---|
| `src/components/analytics/__tests__/integration.test.tsx` | +156 / -89（唯一改动文件） |
| `src/components/analytics/AnalyticsDashboard.tsx` | **未改动**（变异测试后已还原并核对） |

交付补丁：

```bash
git diff HEAD -- src/components/analytics > /tmp/r297-A.patch   # 344 行
```

---

## 6. 未修完 / 需裁决项

1. **生产代码 `title` 重复（建议单独派单，不阻塞本任务）**
   `AnalyticsDashboard.tsx:373` 的筛选开关和 `:397` 的导出按钮共用
   `title={t.export}`（都显示 "Export"）。这在 UI 上是**真实的可访问性缺陷**：
   屏幕阅读器会把筛选开关念成 "Export"，用户无法区分两个按钮。
   本次**未改**，原因是：改 `title` 会连带影响 `src/components/__tests__/T768LazyComponents.test.tsx`
   等其它测试文件，超出本任务的互斥可写范围。建议派 R297-B 处理：
   把筛选开关的 title 改成 `t.filters`（"Filters"），导出按钮改成
   `t.export`（保持 "Export"），并同步全仓受影响的断言。

2. **`queueMicrotask` 在 `AnalyticsDashboard.tsx` 中用于首屏请求**
   首屏 fetch 被包在 `queueMicrotask` 里（第 219 行附近），它不参与 React
   渲染提交，测试上很难同步（本次靠 `advanceTimersByTimeAsync(0)` 排空微任务队列
   来确定性地等它）。虽然本次不影响交付，但**用 `useEffect` 直接调用会更符合
   React 惯例**，且测试无需依赖 fake timers 即可稳定等待。属生产代码改动，
   超出本任务范围，建议评估。

3. **`AnalyticsChart.tsx:395` 图表内的小导出按钮**只有 `aria-label`、
   没有 `title`，与表头导出按钮在语义上重复，但功能不同（表头导出走后端
   `/api/analytics/export`，图表内按钮是前端本地导出）。本次 helper 已用
   `title` + `Download` 图标双条件精确规避，但这两处 UX 一致性建议后续统一。

4. **本报告未跑全仓测试**（受内存护栏限制），只跑了 `src/components/analytics/`
   目录（13 文件 413 用例全绿）。改动只涉及单个测试文件，对其它目录无影响；
   但若主管要求全仓绿灯，建议在低峰期单独安排。

---

## 7. Git 纪律

未执行 `git add` / `git commit` / `git stash` / `git reset --hard` / `git clean`。
工作区中 `HEARTBEAT.md`、`botmem`、`src/lib/utils/format.ts` 的改动为
**其他 worker 的在制品**，本次未触碰，也未包含进 `/tmp/r297-A.patch`。
