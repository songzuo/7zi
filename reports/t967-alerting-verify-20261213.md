# T967 alerting 收口验证 2026-12-13

范围：`src/lib/performance/alerting/**`、`tests/integration/alert-system-edge-cases.test.ts`。
改动：5改+4新增(telegram/webhook.ts+.test)。

测试：`npx vitest run src/lib/performance/alerting tests/integration/alert-system-edge-cases.test.ts`
结果：**12 文件 / 307 测试全绿**（含 telegram、webhook 18、email 10、edge-cases 50、pagerduty/slack 等既有）。
类型：`tsc --noEmit --skipLibCheck` 过滤 alerting 无报错。未修代码（无失败）。

提交：仅本范围文件精确 `git add`，hash: d70cb2a728

备注：其他 worker 改动未触碰。
