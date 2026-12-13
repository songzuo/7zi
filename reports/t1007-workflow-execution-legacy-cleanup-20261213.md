# T1007 — workflow execution 旧集成测试契约收口（2026-12-13）

> 范围：`src/app/api/__tests__/integration/workflow-execution-details.test.ts`、
> `workflow-execution-cancel.test.ts` 两文件。**未改任何生产代码**；
> 与同路由现代测试（`[execId]/route.test.ts`、`cancel/route.test.ts`）的既有锁定口径对齐。

## 1. 根因（27 failed / 4 passed，基线实测）

1. 两条路由均在首行 `requireBearerAuth`，旧 integration 测试未带 Bearer、也未 mock 门控，
   全部在业务前以 401 截断，后续断言连锁失败（状态串扰、对象转换、节点 undefined 等）；
2. 路由现行响应为统一信封 `{success, data, timestamp}`，错误为 `{success:false, error:{type,message}}`，
   旧测试按顶层字段与顶层错误字符串断言；
3. 详情数据契约已改为 `nodes`（旧 `nodeExecutions`），mock 与断言均须同步；
4. 工作流归属不匹配已统一为 404（避免状态码差异泄漏存在性），旧 400「belong」断言已失效。

## 2. 改动（仅两测试文件）

- 两文件补 `requireBearerAuth` 成功桩（与同仓惯例一致），不放宽生产鉴权；
- details：monitor mock 返回 `nodes`，成功断言改读 `json.data.{execution,nodes,metrics,alerts}`；
  不存在与归属不匹配均锁定 404 及统一错误信封；
- cancel：成功断言改读 `json.data.execution`；错误断言改读 `json.error.message`；
  归属不匹配锁定 404，终态（含 completed/cancelled）保留 400 且文案对齐现行校验。

## 3. 验证方式与实跑输出（真实结果）

```bash
$ npx vitest run \
  src/app/api/__tests__/integration/workflow-execution-details.test.ts \
  src/app/api/__tests__/integration/workflow-execution-cancel.test.ts \
  'src/app/api/workflow/[id]/executions/[execId]/route.test.ts' \
  'src/app/api/workflow/[id]/executions/[execId]/cancel/route.test.ts'
 Test Files  4 passed (4)
      Tests  42 passed (42)

$ pnpm run type-check
TSC_EXIT:0
```

## 4. 遗留

- `.github/KNOWN-TEST-FAILURES.md` 第二节的泛化签名（2026-10 采集）不逐行删除；
  本批精确签名已追加登记，后续采集不应再出现 workflow execution details/cancel 的 401 截断族。
- 同目录 `workflow-history`、`workflow-run` 两文件不在本单范围，留待下一批按同一口径核查。
