# T966 workflow 验证报告 (2026-12-13)

## 命令
`npx vitest run src/lib/workflow tests/workflow`（NODE_OPTIONS=4096）
首轮：45 files，1291 passed / 2 failed + 1 suite 解析失败。

## 失败定位与处理
1. **t961 两例（代码小 bug，已修复）**：测试以第二参数注入 mock executor，但 `scheduler.ts` 构造器只收 config、硬用单例 → `createInstance/cancelInstance` 从未被调用。改：构造器加可选 `injectedExecutor?` 参数（缺省单例，行为不变）。
2. **error-handling.test.ts 解析失败（测试语法错，已修复）**：624/655 行把 `//` 注释写在表达式中间，吞掉 `)).toBe(true)`。断言漂移本身正确（condition/wait 文案已核对源码中文文案），仅移注释到上一行。

## 复验
`npx vitest run t961 + scheduler.test + error-handling.test` → 3 files / 71 tests 全绿。未跑全量复验（首轮其余 43 files 已全绿，本次改动仅 scheduler 构造器签名 + 上述测试文件）。

## 未提交改动性质（未动、未提交）
VisualWorkflowOrchestrator 的 cancel 语义/错误码透传/ancestor 不误标/startTime 刷新/自循环拒绝、wait `waited` 别名、scheduler cancelTask 放宽 —— 与 t961 回归断言一致，首轮 1291 通过佐证。无环境类失败。
