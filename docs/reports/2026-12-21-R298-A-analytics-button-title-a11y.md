# R298-A — Analytics Dashboard 筛选开关 / 导出按钮 title 重复的可访问性修复报告

- **任务**：R298-A（Bug 修复）
- **仓库**：`/root/.openclaw/workspace`，分支 `main`，基线 `HEAD=43f496d702`
- **承接**：R297-A 报告第 6 节第 1 条裁决项（"生产代码 `title` 重复（建议单独派单）"）
- **日期**：2026-12-21
- **结论**：✅ 已修复；两个按钮不再共用 `title`；所有相关断言改为**语义定位**，不再靠索引猜。

---

## 1. 基线（复现）

复现命令（串行执行，未与 tsc 并发）：

```bash
NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/AnalyticsDashboard.test.tsx
NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/integration.test.tsx
```

基线输出：

```
✓ src/components/analytics/__tests__/AnalyticsDashboard.test.tsx (25 tests) 3895ms
 Test Files  1 passed (1)
      Tests  25 passed (25)

✓ src/components/analytics/__tests__/integration.test.tsx (18 tests) 2682ms
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

> 两个文件在修复前都是**绿的** —— 因为缺陷是**语义层面的**：
> 两个不同功能的按钮对外暴露了**同一个可访问名**（"Export"），
> 测试为了点中真正的导出按钮，只能靠 `getAllByTitle('Export')[0]` / `[1]`
> 这种**索引猜法**硬撑，缺陷被测试"掩盖"住了。

---

## 2. 根因

**生产代码缺陷**（不是测试断言过期）。

`src/components/analytics/AnalyticsDashboard.tsx` 里表头有三个图标按钮：

| 按钮 | 图标 | 修复前 title | 修复前可访问名 |
|---|---|---|---|
| 筛选面板开关 | `Settings` | `t.export` → "Export" | "Export" ❌ |
| 刷新 | `RefreshCw` | `t.refresh` → "Refresh" | "Refresh" ✅ |
| 导出 | `Download` | `t.export` → "Export" | "Export" ❌ |

修复前第 372 行（筛选开关）与第 397 行（导出按钮）**都写 `title={t.export}`**，
且两个按钮都是纯图标按钮（无可见文本），所以：

1. **屏幕阅读器无法区分**：用户听到"Export 按钮"会出现两次，无法判断哪个是导出、
   哪个是打开筛选面板。
2. **辅助技术的名称计算歧义**：`title` 是纯图标按钮的唯一可访问名来源，
   两个同名按钮对 AT 而言是同一类控件。
3. **测试被迫用索引定位**：这正是 R297-A 报告里点名的
   "`screen.getAllByTitle(/Export/i)[0]` 命中的是筛选开关而不是导出按钮"。
   索引是 DOM 顺序的偶然产物 —— 只要表头按钮顺序调整一次、
   或某个按钮提前渲染，用例就会**静默地点错按钮**（原用例因此"点了个寂寞"）。

附带说明：图表内部（`AnalyticsChart.tsx:394`）还有一个**前端本地导出**按钮，
只有 `aria-label="导出数据 / Export data"`，没有 `title` —— 它与表头的
**后端导出**是不同功能，属于遗留 UX 一致性问题（见第 6 节）。

---

## 3. 修复手法

### 3.1 生产代码（`AnalyticsDashboard.tsx`，+4 / -1）

1. 新增独立文案 `t.filters`：`locale === 'zh' ? '筛选' : 'Filters'`
   （与 `FilterPanel` 内部标题 "筛选 / Filters" 保持一致）。
2. **筛选开关**：`title={t.export}` → `title={t.filters}`，并补 `aria-label={t.filters}`。
3. **导出按钮**：保持 `title={t.export}`，并补 `aria-label={t.export}`
   —— 这样两个按钮都有**稳定的可访问名**（不依赖 `title` 回退），
   测试可以直接用 `getByRole('button', { name: ... })` 定位。

> 补 `aria-label` 的原因：纯图标按钮的可访问名目前来自 `title` 回退。
> 显式给出 `aria-label` 后，可访问名成为一等公民，测试与 AT 都不必依赖
> `title` 属性；同时 `title` 仍保留，鼠标悬停 tooltip 行为不变。

### 3.2 测试断言（改为语义定位，删掉索引猜法）

**`src/components/analytics/__tests__/AnalyticsDashboard.test.tsx`**

| 位置 | 修复前 | 修复后 |
|---|---|---|
| L176 附近（settings 开关用例） | `const titled = screen.getAllByTitle('Export'); fireEvent.click(titled[0])` | `screen.getByRole('button', { name: 'Filters' })` + 断言 `title === 'Filters'` |
| L210 附近（导出用例） | `fireEvent.click(screen.getAllByTitle('Export')[1])` | `screen.getByRole('button', { name: 'Export' })` + 断言 `title === 'Export'` + 断言**可访问名为 "Export" 的按钮唯一**（`toHaveLength(1)`）+ 断言存在可访问名为 "Filters" 的按钮 |

**`src/components/analytics/__tests__/integration.test.tsx`**

| 位置 | 修复前 | 修复后 |
|---|---|---|
| L360 附近（filter panel 用例） | `screen.getAllByTitle(/Export/i)` → `settingsButtons[0]` | 新 helper `getFiltersToggle()`（`title="Filters"` + `data-lucide="Settings"`）→ 断言 `aria-label === 'Filters'` |
| `getExportButton()` helper | 注释描述"两按钮共用 title"，靠 `title="Export"` + Download 图标 | 保留 title+Download 图标双条件（精确排除图表内小导出按钮），**注释更新为修复后语义** |

**关于 `getExportButton()` 为什么保留图标条件**：图表内的小导出按钮
`aria-label="导出数据 / Export data"`，其可访问名与 "Export" 不相等，
所以 `getByRole('button', { name: 'Export' })` 本可单独命中表头按钮；
但保留 `title` + Download 图标双条件是**更严格**的定位（图表按钮没有 `title`），
且 R297-A 已基于它写了一整套导出行为断言（Blob / createObjectURL / a.click），
保持稳定、避免无谓改写。

### 3.3 变异测试（证明新断言不是摆设）

临时把生产代码改回"筛选开关 `title={t.export}`"（即回退缺陷）后重跑：

```
× settings button toggles FilterPanel; applying filter refetches with new metrics
× Export button posts to /api/analytics/export with csv format
× should show and hide filter panel
Tests  1 failed | 17 passed (18)   ← integration
Tests  2 failed | 23 passed (25)   ← AnalyticsDashboard.test.tsx
```

→ 三个用例同时变红，证明新断言**真实感知**了 title 重复这个缺陷。
变异后已用 `cp /tmp/ad.bak` 完整还原，并核对
`git diff --stat HEAD -- src/components/analytics/`（生产文件仅剩预期改动）。

---

## 4. 修复后输出

### 4.1 目标文件

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/AnalyticsDashboard.test.tsx
 ✓ src/components/analytics/__tests__/AnalyticsDashboard.test.tsx (25 tests) 6437ms
 Test Files  1 passed (1)
      Tests  25 passed (25)

$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/__tests__/integration.test.tsx
 ✓ src/components/analytics/__tests__/integration.test.tsx (18 tests) 2690ms
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

### 4.2 整个 analytics 目录（无回归）

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/analytics/
 Test Files  13 passed (13)
      Tests  413 passed (413)
   Duration  26.24s
```

| 指标 | 修复前 | 修复后 |
|---|---|---|
| AnalyticsDashboard.test.tsx | 25 passed | **25 passed**（断言更严格） |
| integration.test.tsx | 18 passed | **18 passed** |
| 整个 analytics 目录 | 413 passed | **413 passed** |
| 表头两个按钮的可访问名 | 都是 "Export" | **"Filters" / "Export"** |

### 4.3 类型检查（与 vitest 串行，未并发）

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
TSC_EXIT=0
```

### 4.4 ESLint（本次范围）

```
$ npx eslint src/components/analytics/
（无输出 = 0 error / 0 warning）
```

---

## 5. 影响面（哪些断言被改、为什么）

| 文件 | 改动 | 原因 |
|---|---|---|
| `src/components/analytics/AnalyticsDashboard.tsx` | +4 / -1 | 生产缺陷本体：拆分共用 title + 补 aria-label |
| `src/components/analytics/__tests__/AnalyticsDashboard.test.tsx` | +15 / -2（实质 +8 行断言） | 两处 `getAllByTitle('Export')[0]/[1]` 索引猜法 → `getByRole('button', { name })` 语义定位；并新增"Export 可访问名唯一"这条防回归断言 |
| `src/components/analytics/__tests__/integration.test.tsx` | +36 / -12（净 +24 行） | 新增 `getFiltersToggle()` helper；`getAllByTitle(/Export/i)[0]` → helper 语义定位；helper 注释更新 |

**全仓影响排查（已确认无外溢）**：

- `grep -rn "ByTitle" src tests | grep -i export` → 除上述两个文件外，
  **全仓再无任何测试用 `getAllByTitle(...'Export')` 定位 AnalyticsDashboard 的按钮**。
- `src/components/__tests__/T768LazyComponents.test.tsx` 只对
  `@/components/analytics/AnalyticsDashboard` 做了**组件级 stub**
  （`stubs.makeStub('AnalyticsDashboard')`），**不渲染真实组件、不查询 title**，
  因此不受本次 title 变更影响（R297-A 报告里的担心不成立，已核实）。
- `src/components/analytics/__tests__/analytics.test.tsx` 测的是 `AnalyticsChart` /
  `FilterPanel`，其"筛选"文本断言来自 `FilterPanel` 自身标题，未受影响。
- e2e（`e2e/dashboard-analytics.spec.ts` 等）用的是
  `button:has-text("导出")` —— 匹配**可见文本**，而这两个表头按钮是纯图标按钮，
  本来就没有可见文本，**修复前后行为一致**（未受影响）。

---

## 6. 未修完 / 需裁决项

1. **图表内小导出按钮 vs 表头导出按钮的 UX 一致性**（承接 R297-A 第 3 条）
   `AnalyticsChart.tsx:394` 的按钮只有 `aria-label="导出数据 / Export data"`，
   无 `title`、无 tooltip，且功能是**前端本地导出**（`onExport(format)`），
   与表头的**后端导出**（`POST /api/analytics/export`）不同。
   两者在语义上仍可能被用户混淆。**但 `AnalyticsChart.tsx` 超出本任务
   独占范围**，本轮未动 —— 建议后续单独派单统一命名/文案。

2. **`title` 与 `aria-label` 内容一致，是否冗余**
   本次给两个按钮同时加了 `aria-label`（与 `title` 同文案）。
   好处是纯图标按钮的可访问名稳定、测试可按 role+name 定位；
   代价是 DOM 上多两个属性。若主管偏好更简洁，可只保留 `title` +
   `aria-label` 二者其一 —— 但**测试断言需同步**（本轮断言依赖可访问名，
   只留 `title` 时 RTL 的 role-name 查询仍能通过 `title` 回退命中，
   因此删掉 `aria-label` 也不会让测试变红，但可访问名会退回 title 依赖）。

3. **纯图标按钮普遍缺可见文本**
   表头 4 个按钮（筛选/刷新/导出/保存布局）全部只有图标 + title。
   最彻底的修法是加 `aria-label`（本次已对筛选/导出做）+ 后续为刷新/保存布局
   也补 `aria-label`（本次**未改**，因为超出必要范围且不属本任务缺陷）。
   `Refresh` / `Save Layout` 已有唯一 title，不构成同名歧义。

4. **未跑全仓测试**（受内存护栏限制）。本轮只跑了
   `src/components/analytics/`（13 文件 413 用例全绿）+ `tsc --noEmit -p tsconfig.json`。
   改动只涉及 analytics 目录内 3 个文件，且已核实无外溢引用。

---

## 7. Git 纪律

- 未执行 `git add` / `git commit` / `git stash` / `git reset --hard` / `git clean` / force push。
- 补丁：`git diff HEAD -- src/components/analytics > /tmp/r298-A.patch`（125 行）。
- 工作区中 `HEARTBEAT.md`、`botmem`、`src/lib/utils/format.ts` 的改动为
  **其他 worker 的在制品**，本次未触碰，也未打进补丁。
