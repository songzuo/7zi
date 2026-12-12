# R191-D 错误处理与测试健康复测报告

日期：2026-12-12（GMT+8）· 分支：main · 基线 HEAD：db5fdc4816

## 结论速览

| 检查项 | 结果 |
|---|---|
| `npx tsc --noEmit`（全量） | ✅ PASS（exit 0） |
| `npx eslint src/lib/logger` / 改动文件 lint | ✅ PASS |
| `npx vitest run src/lib/logger`（含并行 R190-D 未提交直测） | ✅ 6 文件 / 191 tests PASS |
| `workflow-service: npm test`（node test/run.js） | ✅ 53/53 PASS（含 R189/R190-D 的 400/404 JSON 错误处理直测） |
| `src/lib/performance/anomaly-detection/`（修复后连跑 3 次） | ✅ 3 文件 / 83 tests PASS ×3（确定性） |
| `npm run test:run`（全量 vitest） | ⚠️ 未跑完：worker 被 OOM/超时杀死（`Worker exited unexpectedly` + timeout 124），非断言失败；期间已跑部分中仅下述 1 例失败（已修复）。全量需在资源宽裕时复跑确认 |

## 修复（仅改 1 个文件，与并行子代理无冲突）

`src/lib/performance/anomaly-detection/optimized-anomaly-detector.ts`

1. **自适应阈值上界假阳性（确定性失败）**
   - 症状：`optimized-anomaly-detector.test.ts > should not detect normal values as anomalies` 稳定失败（期望 0 个异常，实得 1）。
   - 根因：`computeAdaptiveThreshold` 上界直接取样本自身的 p95 分位，等于按定义把最大的 ~5% 正常样本判异常；下界却是 IQR 栅栏，不对称。该语义与既有 `__tests__/t385-regression.test.ts`（T385 已声明的修复语义）矛盾——回归直测存在但修复未落地。
   - 修复：上界改为 Tukey 栅栏 `q75 + 1.5*IQR`，并以 `max(栅栏, getQuantile(percentile))` 保底，使 `thresholdPercentile` 配置仍生效但不会把窗口内最大值挤出界外；与下界 `q25 - 1.5*IQR` 对称。

2. **非有限值污染错误处理路径（NaN 守卫）**
   - 症状：`t385-regression.test.ts > NaN 值不破坏窗口统计` 失败：`incrementalUpdate(NaN)` 后 `getStats().mean` 为 NaN。
   - 根因：`SlidingWindow.add` 与 `IncrementalStats.update`（Welford）均无守卫；Welford 状态一旦被 NaN 污染永不恢复，分位排序亦被打乱。
   - 修复：两处入口对 `Number.isFinite(value)` 不通过者直接丢弃（窗口与统计同步守卫，口径一致）。

## 未覆盖 / 残余风险（仅记录，未动）

- 全量 `npm run test:run` 在本机资源受限（load ~8）下 worker 中途退出，未获全量绿灯证据；建议主代理在低载荷时复跑全量，或拆分分片跑。
- `computeAdaptiveThreshold` 在 `iqr=0`（恒定/低方差序列）时栅栏退化为单点，pct 保底仅抬升上界、不对称下界——恒定序列下限漂移时可能偏敏感；现有恒定序列直测通过，故未扩大改动面。
- 并行子代理在制品（logger sanitize 循环引用/数组脱敏、workflow-service 错误处理等）已在各自范围内复测通过，未触碰其文件。

## 复测命令与输出摘要

```bash
npx tsc --noEmit                                    # exit 0
npx vitest run src/lib/logger                       # 6 passed / 191 passed
cd 7zi-backend/workflow-service && npm test         # 53 pass / 0 fail, ALL TESTS PASSED
npx vitest run src/lib/performance/anomaly-detection/  # 修复前: 1 failed(x2 轮);
                                                      # 修复后连跑3次: 3 files / 83 passed
npx vitest run src/lib/logger src/lib/performance/anomaly-detection 7zi-backend/workflow-service/test
                                                      # 9 passed / 274 passed, exit 0
npm run test:run                                    # ⚠️ timeout/OOM worker 中断（124），
                                                      #    中断前仅上述 1 例断言失败（已修复）
```
