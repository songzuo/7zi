# R261-A：7zi-frontend 全量复测校准报告

- 日期：2026-12-15（Asia/Shanghai）；**只读复测，未改任何源码/测试**，无 commit/push/reset/clean。JSON 仅写 `/tmp/r261a/shard{1-lib,2-components,3-app,4-tests}.json`，未进仓库。
- 命令（逐分片，沿用既有口径）：`cd 7zi-frontend && timeout 150 ./node_modules/.bin/vitest run --retry=0 --reporter=json --outputFile=/tmp/r261a/<shard>.json <paths>`
  - 分片1：`src/lib src/hooks src/contexts src/features src/core` → exit 1
  - 分片2：`src/components` → exit 1
  - 分片3：`src/app` → exit 0
  - 分片4：`tests/`（含 api-integration；tests/e2e 由 Playwright 负责、vitest exclude）→ exit 1
  - **四分片均未超时（无 exit 124），无需细分重试。**

## 1. 总口径表与差值对比

| 分片 | 测试文件数* | 用例总数 | 通过 | 失败 | 跳过(pending) |
|---|---|---|---|---|---|
| shard1 `src/lib+hooks+contexts+features+core` | 165 | 4578 | 4568 | **1** | 9 |
| shard2 `src/components` | 60 | 889 | 869 | **20** | 0 |
| shard3 `src/app` | 34 | 370 | 370 | **0** | 0 |
| shard4 `tests/` | 33 | 847 | 781 | **56** | 10 |
| **合计** | **292** | **6684** | **6588** | **77** | **19** |

\* 文件数=`testResults` 条数（vitest JSON 的 numTotalTestSuites 为嵌套套件口径、数倍于文件数，本报告以文件数计）。

### 与 R258-B 口径（39 例）差值

R258-B 口径 = 排除 `src/components`（20 例，R257-C/R258-A 在处理）与 `tests/api-integration`（a2a 23 + notifications 32 = 55 例，R257-D 定性）后的 **39 例 / 11 文件**。逐例比对结果：

| R258-B 类别 | 原例数 | 本次复测 | 状态 |
|---|---|---|---|
| A 期望对齐（R259-C 修复面） | 13 | 0 | ✅ 全部消除（见下重点核对） |
| B 桩缺失/jsdom | 4 | 0 | ✅ 全部消除（mobile-components、audio-processor 全绿） |
| C-1 automation-advanced 15（R260 D-1/D-2） | 15 | 0 | ✅ 全部消除 |
| C-2 workflow cancel 1（R260 D-3） | 1 | 0 | ✅ 消除 |
| C-3 knowledge-rag 3（R260 D-4/D-6/D-5） | 3 | **1** | D-4（retrievalTime）、D-6（CitationTracer 中文阈值）已消；**仅剩 D-5 流式空结果文案 1 例【已知待裁决】**（R259-D §3.2：流式路径空结果不 yield，产品文案未确认） |
| C-4 websocket 上限 1（R260 D-7） | 1 | 0 | ✅ 消除（测试撞号已修；生产默认上限口径 D-8 仍待产品拍板，但用例已绿） |
| C-5 notification 分组 1 | 1 | **1** | ⚠️ **原样残留**（期望 INFO=2 实得 1）【已知待裁决】 |
| C-6 webhook 超时状态 1（R259-B） | 1 | 0 | ✅ 消除 |

**净结论（非 components / 非 api-integration 口径）：39 例 → 2 例残留**（knowledge-rag D-5 ×1 + notification 分组 ×1），均为「已知待裁决」项，**无新增失败**。

### 与 R259-D 口径差值

R259-D 的 20 例（D-1~D-7）中 19 例已消除，仅 D-5（流式空结果 `[无相关文档]`）残留 1 例，与上表一致。R259-D 另注 knowledge-rag 的 retrievalTime 例为时序抖动型（复跑时好时坏）；本次复测该例通过——其状态以抖动记，不计入残留。

### 两条并行 worker 范围（本次只读统计，未改）

- **components P0**：`src/components` 失败 **20 例**，与 R258-B「排除项 20 例」**数字一致，未变**（上一轮 R257-C/R258-A 的在制品未在本复测中体现为增减；如 P0 worker 另有已落地修复，数字应已下降——实测仍 20，请主线与该路对账）。另有 1 个套件级加载失败文件（见 §3），不计入 20 例用例数。
- **api-integration**：a2a-jsonrpc **23 例** + notifications **32 例** = **55 例**，与 R258-B/R257-D 定性数字**完全一致，未变**；空壳套件 agents/collab 仍无法加载（`./helpers` 不存在）。

## 2. 残留失败清单（按文件分组，一句话根因）

### 非并行范围残留（2 例，均【已知待裁决】）

| 文件 | 用例 | 错误摘要 |
|---|---|---|
| `tests/features/knowledge-rag.test.ts` | `RAG QA 流式问答 应该在无文档时返回提示` | `expected [] to include '[无相关文档]'`——`askStream` 空结果分支不 yield 文案。**【已知待裁决 = R259-D D-5】** 文案需产品确认后再定改实现或改期望。 |
| `src/lib/services/__tests__/notification-system.test.ts` | `Notification System ClientNotificationManager should group notifications by type` | 分组期望 INFO=2 实得 1（`:326`）——去重/分组策略与测试契约不一致，需先定性。**【已知待裁决：通知分组排序/去重口径】** |

### components 分片（20 例，属并行 P0 worker 范围，本次只统计不改）

| 文件 | 例数 | 一句话根因 |
|---|---|---|
| `src/components/WorkflowEditor/__tests__/Toolbar.test.tsx` | 2 | 导出/导入回调参数形状与期望不符（导出 data 多字段、导入回填 workflow id）——期望对齐 |
| `src/components/feedback/__tests__/EmotionSelector.test.tsx` | 1 | 提交参数期望 `{rating:5,…}` 与实际多出 `emotion:'satisfied'` 等字段不符——期望对齐 |
| `src/components/monitoring/__tests__/AlarmConfigPanel.test.tsx` | 6 | 文案/标签定位失效：`Error Rate Alert` 未渲染（2 例）、`Metric/Threshold/Time Window/Severity` 多元素命中（4 例）——渲染文案或标签结构与测试期望漂移 |
| `src/components/monitoring/__tests__/HistoryDataPanel.test.tsx` | 2 | `Last 15 minutes`、`All Metrics` 文案未找到——同上漂移 |
| `src/components/monitoring/__tests__/PerformanceChart.test.tsx` | 2 | 鼠标事件后 tooltip 元素为 null——事件→渲染路径未触发 |
| `src/components/performance/__tests__/LazyLoadImage.test.tsx` | 2 | `TypeError: … is not a constructor`——IntersectionObserver mock 是普通函数无法 `new`，桩写法问题 |
| `src/components/performance/__tests__/VirtualizedList.test.tsx` | 1 | 元素 class 缺 `absolute`——定位类名未满足期望 |
| `src/components/ui/feedback/__tests__/ErrorFallback.test.tsx` | 4 | `Show Error Details` 等文案未找到（2 例 toggle 前置连锁）、恢复文案/`Custom Action` 未渲染——文案/渲染漂移 |

### api-integration（55 例，属并行 worker 范围，本次只统计不改）

| 文件 | 例数 | 一句话根因 |
|---|---|---|
| `tests/api-integration/a2a-jsonrpc.test.ts` | 23 | 状态码契约漂移：期望 200 实得 400 多例（协议校验/方法未找到类）、期望 200 实得 201（创建类）、部分期望 error 对象实得 undefined——R257-D 已定性，与 R258-B 数字一致 |
| `tests/api-integration/notifications.test.ts` | 32 | 状态码契约漂移：POST 期望 201/400/401 实得 403 为主（鉴权挂载后行为变）、另有错误体形状不符（`{type:'UNAUTHORIZED'}` vs `'Unauthorized'`）——R257-D 已定性，与 R258-B 数字一致 |

## 3. 套件级加载失败（不计入用例数）

| 文件 | 错误 |
|---|---|
| `tests/api-integration/agents.test.ts` | `Failed to resolve import "./helpers"`——与 R258-B 附注一致，仍在 |
| `tests/api-integration/collab.test.ts` | 同上，仍在 |
| `src/components/monitoring/__tests__/PerformanceMonitorDashboard.test.tsx` | `vi.mock` 工厂模块 mock 错误（hoisted 工厂内顶层变量问题）——该文件 0 例计入总数；R258-B 未单列此文件，**请 components P0 路确认是否存量或在制品引入** |

## 4. 重点核对区结果（回归确认）

| 区域 | 结果 |
|---|---|
| `src/lib/webhook`（R259-B 超时修复） | ✅ `webhook.test.ts` 19/19 全绿；`monitoring/channels/webhook-alert.test.ts` 33 通过 + 1 跳过，0 失败。**超时状态契约例已消，无回归。** |
| `src/lib/automation` + `tests/automation`（R260 D-1/D-2） | ✅ `automation-advanced-integration` 37/37；`src/lib/automation/__tests__/` 四文件（engine 46、integration 26、condition 29、hooks-history 1）全绿。**15 例全消，无回归。** |
| `src/lib/knowledge` + `tests/features/knowledge-rag.test.ts`（R260 D-4/D-6） | ✅ `src/lib/knowledge/__tests__/T985-knowledge-lib.test.ts` 107/107；knowledge-rag 22 通过 / 1 失败（仅剩 D-5 待裁决）。D-4、D-6 已消。 |
| `tests/integration/workflow-orchestrator.test.ts`（D-3） | ✅ 14/14 全绿，无回归。 |
| `tests/integration/websocket-room-system.test.ts`（D-7） | ✅ 30/30 全绿，无回归（生产默认上限口径 D-8 仍待拍板，与本例已解耦）。 |
| R259-C 六文件 | ✅ 全部转绿：`tests/lib/lucide-icons.test.ts` 14/14、`tests/security-upgrade-verify.test.ts` 2/2、`SimplePerformanceDashboard.test.tsx` 20/20、`Dashboard.test.tsx` 7/7、`mobile-components.test.tsx` 27/27、`audio-processor.test.ts` 22/22。 |

## 5. 与 R256/R258-B 清单逐例比对结论

- **R256 清单（tests 侧 31 例）：无新增、无残留变化项消失确认**——31 例已全部消除（A/B/C 类落点与本报告 §4 核对一致）。
- **R258-B 39 例口径：37 例已消，2 例原样残留（D-5 流式空结果文案、notification 分组），0 例新增。**
- **新增失败：无。** 非并行范围（即排除 components P0 与 api-integration 两路在制品）内，本次复测未发现任何 R258-B 清单之外的新失败用例。
- 并行范围数字与各自上一口径一致：components 20 例、api-integration 55 例（23+32），另有 3 个套件级加载失败文件（agents、collab 为存量；PerformanceMonitorDashboard 建议由 components 路确认）。
- 跳过（pending）共 19 例（shard1 9 + shard4 10），本次未深挖，沿_R258-B 口径不计入失败。

## 附注

- 本次为纯只读复测：未改任何源码/测试，未动 HEARTBEAT.md、memory/、DEV_TASKS_*；仅新建本报告，JSON 留在 `/tmp/r261a/`。
- 残留 2 例均为「已知待裁决」：D-5 流式空结果文案（产品确认文案口径）、notification 分组去重/排序口径。websocket 默认上限（D-8）属产品契约拍板、非失败用例。

---

## 主管复核订正（2026-12-15 02:35，R261-A 复核后追加）

1. **分片合计经独立抽验一致**：以 `/tmp/r261a/*.json` 的 `numPassedTests/numFailedTests/numPendingTests` 复算 = 6684 总例 / 6588 通过 / 77 失败 / 19 跳过，与本报告 §1 表逐项吻合。
2. **订正 §5 一句表述**：「R256 清单（tests 侧 31 例）：……31 例已全部消除」与正文矛盾——`notification-system` 分组例位于 `src/lib/services/__tests__/`（属 shard1），不在 tests 口径内。正确口径以 §1 差值表为准：**R258-B 39 例 → 2 例残留（D-5 + notification 分组），0 新增**。
3. **两路并行范围数字未变**：components 20 例、api-integration 55 例均与上一口径一致，说明 P0/R257-D 两路截至本复测时点尚无已落地修复；尤其 `PerformanceMonitorDashboard.test.tsx` 的套件级加载失败 R258-B 未单列，请 components 路对账确认是存量还是在制品引入。
