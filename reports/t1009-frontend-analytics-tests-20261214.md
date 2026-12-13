# T1009 — 前端 analytics 组件测试补齐与 GA4 契约修正（2026-12-14）

> 范围：`7zi-frontend/src/components/analytics/` 下的组件测试补齐。
> 起点为子代理 T1009 中途超时留下的 5 个测试文件与探针文件，本轮接管收口。

## 1. 现状与根因

子代理超时中断时已产出 5 个测试文件（`__tests__/` 下 `ExecutionTrendChart` / `GA4` /
`MobileChart` / `WorkflowStatsCard` / `index`）与若干 charts / dashboard / realtime 测试，
另有临时探针文件 `__probe3.test.tsx`（已删除，不入库）。

初跑结果：`Test Files 2 failed | 3 passed (5)`、`Tests 2 failed | 42 passed (44)`，两处失败：

1. **GA4 显式 gaId 不渲染（真契约不一致）**
   `GoogleAnalytics.tsx` 组件接受 `gaId` prop 并计算 `measurementId = gaId || process.env.NEXT_PUBLIC_GA_ID`，
   却又用 `isGA4Configured()`（只看环境变量）做二次门控，导致显式传 `gaId` 且环境变量为空时永远 `return null`
   —— 即「显式 gaId 优先」的既有契约在实现中自相矛盾，prop 实际不可能生效。
2. **MobileChart 单点趋势文案**
   组件对非负趋势统一加 `+` 前缀（`trend.toFixed(1)` 前的 `trend >= 0 ? '+' : ''`），
   单点数据 trend = 0，实际文本为 `+0.0%`，旧断言写 `0.0%`。

## 2. 改动

- `7zi-frontend/src/components/analytics/GoogleAnalytics.tsx`
  门控收敛为只看最终生效的 `measurementId`（显式 prop 本身即显式开启），移除随之失效的
  `isGA4Configured` 导入，并同步顶部注释口径。
- `7zi-frontend/src/components/analytics/__tests__/MobileChart.test.tsx`
  断言改为与实现一致的 `+0.0%`。
- 其余测试文件为子代理产出，本轮未改逻辑，仅复核通过。

**未改动任何后端生产代码，未放宽任何鉴权或安全校验。**

## 3. 验证

```bash
$ npx vitest run src/components/analytics
 Test Files  12 passed (12)
      Tests  95 passed (95)

$ npx eslint src/components/analytics --ext .ts,.tsx
ESLINT_EXIT:0
```

## 4. 遗留

- `src/app/providers/AnalyticsProvider.tsx` 仍以 `isGA4Configured() && gaId` 双条件渲染，
  该处语义为「仅在配置了 GA ID 时启用」，与本次组件级修正不冲突，未改动。
- `src/lib/analytics/ga4.ts` 的 `isGA4Configured()` 仍被 `trackEvent` 等函数使用，保留不动。
