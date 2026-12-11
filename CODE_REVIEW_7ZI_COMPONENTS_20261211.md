# 7zi 组件代码评审与重构（2026-12-11）

范围：`7zi-frontend/src/components`（~65k 行）、`7zi-backend/src` 静态扫描。未改未跟踪/他人在制品（`state/tasks.json` 改动为巡检 worker 自动写入，未触碰）。

## 已落地重构（2 文件，测试全绿）
1. `components/seo/JsonLd.tsx` — **安全修复**：此前 4 处 `dangerouslySetInnerHTML={{__html: JSON.stringify(data)}}`，值含 `</script>` 可突破 script 元素（XSS）。新增 `serializeJsonLd()` 转义 `< > & U+2028 U+2029`，并抽 `JsonLdScript` 组件统一 4 个导出（Organization/WebSite/Breadcrumb/SoftwareApplication）。
2. `components/performance/PerformanceDashboard.tsx` — **去重**：WebVitals/CustomMetrics/Budget 三个子组件各抄一份 `useEffect+setInterval+clearInterval`（5s/5s/10s）。抽 `usePolling(fn, ms)` 公共 hook（内部 ref 持有最新回调，避免重建 interval 与 exhaustive-deps 抑制）。定时器均已确认有清理，无泄漏。

验证：`vitest run seo-schema.test.tsx PerformanceDashboard.test.tsx` → 2 文件 31 测试全过（含周期更新用例）。`tsc --noEmit` 仅存量测试 matcher 类型错误（`toBeInTheDocument`），与本次无关；两目标文件无新增类型错误。

## 扫描结论（健康项）
- `eval(`：0；`as any`/`: any`：前端仅 stories 1 处，后端无 >3 处热点；空 catch：0；`@ts-ignore`：仅 `WorkflowEditor.tsx` 1 处。
- `console.log`：49 处集中在 examples/demo（`examples-v110/v191` 13+6、`KeyboardShortcutsDemo` 9），生产 `EmptyState/useToast` 的均为 JSDoc 示例，非真实日志 → 无需处理，建议 examples 目录加 eslint 豁免而非逐个改。
- TODO/FIXME：17 处。热点 `rooms/RoomPanel.tsx`、`RoomDetail.tsx`（各 3）、`analytics/GoogleAnalytics.tsx`（3）、`workflow-editor-store-v110.ts`（3）需逐个确认是否已过期。

## 未落地项（需上游确认，铁律：同步只快进/以上游为准，不擅删）
**WorkflowEditor 双轨并行**：`WorkflowEditor.tsx`(780行) 与 `WorkflowEditorV110.tsx`(930行)、`stores/{workflow-editor-store,workflow-editor-store-v110,workflow-store}` 三 store、`constants{,.v110}`、5 个 examples-*（共 ~5.7k 行）。外部无生产代码 import V110（仅其自身测试 `workflow-editor-v110.test.ts` 与文档引用）。建议：确认后删除 V110 全家桶或移入 `legacy/`，并从 `WorkflowEditor/index.ts` 撤下导出，可减约 3.5k 行死代码。因可能被本机/网络盘副本引用，本轮未删。
**其他**：`localStorage` 直调 27 处（onboarding/feedback/ai-chat 等 8 文件）建议统一封装（含 SSR/隐私模式容错）；`monitoring/` 与 `performance/` 两套 Dashboard 职责重叠，可评估合并。

## TODO 热点明细
运行 `rg -n "TODO|FIXME" 7zi-frontend/src/components/rooms 7zi-frontend/src/components/analytics/GoogleAnalytics.tsx` 查看原文。
