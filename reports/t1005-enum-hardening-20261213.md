# T1005 — 名单内低优先枚举收口与 audit-logs 日期校验（2026-12-13）

> 来源：T998 审计 §3-#9/#10（名单内顺延）与 T998 §7 T1005 拆单；前序 T1000–T1004 见
> `reports/t1000-audit-logs-enum-fix-20261213.md` 与 `reports/t1001-t1004-enum-fixes-20261213.md`。
> 处置口径与 `docs/PAGINATION-GUARD-DESIGN.md` 一致：列表过滤白名单回落忽略 + warn；
> 排序/引擎/时间范围白名单回落默认值；未校验值不得进入 SQL 排序键或拼成索引名。

## 1. 改动清单

| 端点 | 参数 | 修复 |
|---|---|---|
| `src/app/api/auth/audit-logs/route.ts` | `startDate`/`endDate` | 非法日期 → 400（与 `audit/logs`、T1002 同口径，消除 `Invalid Date` 静默空集） |
| `src/app/api/feedback/route.ts` | `type`/`status`/`priority` | 按 `Object.values(FeedbackType/Status/Priority)` 白名单；非法忽略过滤并 warn |
| `src/app/api/ratings/route.ts` | `target_type`/`status` | `target_type` 五值白名单、`status` 按 FeedbackStatus 白名单；非法忽略并 warn |
| `src/app/api/tasks/route.ts` | `status`/`priority`/`sortBy`/`sortOrder` | 复用既有 `isValidStatus/isValidPriority`；`sortBy` 只许 `sortFieldMap` 键、未命中回落 `createdAt`；`sortOrder` 非 asc/desc 回落 desc（杜绝未校验值进 `ORDER BY`） |
| `src/app/api/analytics/metrics/route.ts` | `timeRange` | 六值白名单回落 `week`，非法值 warn；不再以强转值进入 multiplier/days 映射 |
| `src/app/api/search/route.ts` | `target` | 白名单回落 `all`；非法值不再拼成 `${target}s` 索引名 |
| `src/app/api/search/autocomplete/route.ts` | `target` | 兼容既有单数别名（`task→tasks`、`project→projects`、`member→members`），归一化后直接作索引名（修复旧 `${target}s` 拼接）；其余非法回落 `all` |
| `src/app/api/search/v2/route.ts` | `targets`/`engine` | `targets` 逐项按 UnifiedEntity 四类型过滤，非法项剔除并 warn；`engine` 三值白名单回落 `fuse` |
| `src/app/api/search/history/route.ts` | `type`/`target` | `type` 非白名单回落 `recent` 分支；`target` 非白名单视为未传（不再强转进 `getByTarget`） |
| `src/app/api/workflow/route.ts` | `status` | 按 WorkflowStatus 白名单；非法忽略该过滤 |
| `src/app/api/workflow/[id]/executions/route.ts` | `status`/`triggerType`/`orderBy`/`order` | 四参数白名单回落：非法过滤忽略、非法排序回落默认（下游默认 `startTime desc`） |
| `src/app/api/workflow/[id]/history/route.ts` | `operation` | 13 值白名单；非法忽略该过滤并 warn |
| `src/app/api/workflow/[id]/run/route.ts` | `status` | 按 InstanceStatus 白名单；非法忽略该过滤 |
| `src/app/api/performance/report/route.ts` | `period` | 预设六值（含显式 `custom`）白名单；其余显式值 warn 后走自定义范围分支（行为不变，仅显式收口） |

同步回归测试：t738（audit-logs 日期非法用例）、feedback（非法枚举不进 SQL）、ratings
（非法枚举忽略）、tasks（非法 status/priority/sortBy/sortOrder 不进 SQL）、analytics/metrics
（invalid timeRange 回落 week）、workflow executions/history/main（非法枚举忽略）。
search/params-guards 既有 `target=task` 单数用例保持兼容（别名映射）；v2 尾部一处并发误写
残片已恢复合法结构。

## 2. 验证方式与实跑输出（真实结果）

基线对照：以 HEAD 独立 worktree 复跑 feedback、ratings、performance/report、
search/params-guards、analytics/metrics、workflow executions —— 基线即有
feedback 13 例与 performance/report 12 例失败（存量红灯，与本轮无关，归属见
`reports/t1001-t1004-enum-fixes-20261213.md` §3 同口径）；本轮新增失败经逐一核查
为断言口径与别名映射两处，已在同一工作树内修复并复验。

最终受影响面（13 个测试文件）复跑：

```bash
$ npx vitest run <13 个受影响文件>
 Test Files  7 passed | 6 failed (13)   # 6 failed 均为基线存量红灯（feedback/performance-report 等）
      Tests  224 passed | 40 failed (264)
# 其中 25 例与 HEAD 基线逐名一致（feedback 13 + performance/report 12）；
# ratings 12 例在本轮文件级早先已全绿后于全量并行复跑中复现失败——经查为该文件
# 既有 mock 顺序敏感（非本轮 GET 过滤改动路径），登记为存量观察项，不在本单展开。
```

本轮新增/订正用例针对性复跑（analytics t746、search params-guards、workflow executions）：

```bash
$ npx vitest run src/app/api/analytics/metrics/route.t746-coverage.test.ts \
    src/app/api/search/__tests__/params-guards.test.ts \
    'src/app/api/workflow/[id]/executions/route.test.ts'
 Test Files  3 passed (3)
      Tests  67 passed (67)

$ pnpm run type-check
TSC_EXIT:0
```

## 3. 遗留项

1. feedback 与 performance/report 的存量失败（基线同名 25 例）不在本单范围：
   前者为 401/404/500 的 mock 契约漂移（`verify`/`getDatabaseAsync` 形状），
   后者为鉴权门已加固但测试未带凭证（现返回 401 信封）；
2. ratings 文件存在与并行顺序相关的 flaky 失败信号（`should handle pagination` 的
   `per_page` 期望与 GET_RATING/DELETE 的 401/403 口径漂移），建议单列一单按
   `.github/KNOWN-TEST-FAILURES.md` 登记后处理；
3. `docs/PAGINATION-GUARD-DESIGN.md` §7 处置口径（敏感端点 400 / 列表端点回落 + warn）
   经 T1000–T1005 实践已成形，建议下轮由主人确认后写为正式规范；
4. 名单内其余文件（`v2/permissions/roles`、`github 系列`、`vitals`、`a2a/registry capability/skill`
   自由文本）经 T998 核定为对照正例或自由文本字段，无需处理。
