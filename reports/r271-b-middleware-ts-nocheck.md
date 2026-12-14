# R271-B — src/lib/middleware 整文件 @ts-nocheck 摘除

## 结果：全部摘除（6/6），无回退

| 文件 | 处理 |
|---|---|
| `__tests__/rate-limit.test.ts` | 删除 `@ts-nocheck` + 残留 `@ts-expect-error`（在 docblock 内）；handler 改为 `vi.fn<RateLimitHandler>()` 具体泛型（`Mock<(req: NextRequest) => Promise<NextResponse>>`），含两个 errorHandler |
| `__tests__/security.test.ts` | 删除 `@ts-nocheck`；清除全部既有 `as any`（见下）；handler 返回真实 `NextResponse.json`；请求经 `toNextRequest()` 转真实 `NextRequest`（携带 body，供 `security.ts` 的 `clone().json()` 路径）；`BruteForceConfig` 补必填 `captchaThreshold` 并加类型注解；`response.error/data` 改为类型化访问器/解析 JSON body |
| `__tests__/db-performance.test.ts` | 删除 `@ts-nocheck`；mockDb 改为 `PerformanceLoggingConnection` 契约的 `Mock<…>` 字段类型 + 补齐 `get/beginTransaction/commit/rollback/isInTransaction`；`batch` 改 `mockResolvedValue`/async impl（返回 Promise）；`query` 的 `mockResolvedValue` 改 `mockReturnValue`；原 `db.query(sql, delay:number)` 不合契约（第二参是 params）改为闭包 `queryDelay` / 固定 `advanceTime(150)` |
| `__tests__/performance.test.ts` | 删除 `@ts-nocheck` + 未使用 `@ts-expect-error`（TS2578）；两个 mockDb 改用 `PerformanceLoggingConnection` 并补齐 8 个缺失成员 |
| `__tests__/T833-monitoring-wrapper.test.ts` | 仅删除 `@ts-nocheck` 一行（文件内既有 `logger as any` 等存量未动，非本次引入） |
| `__tests__/api-performance.test.ts` | 删除 `@ts-nocheck` + docblock 内残留 `@ts-expect-error`，无其他改动即干净 |

无文件回退。未改任何生产代码；未引入 `as any` / `@ts-ignore` / `@ts-expect-error`（db-performance 仅 1 处 `as unknown as PerformanceLoggingConnection` 在 `wrapDb()` 助手内——vitest `Mock<泛型函数>` 会擦除 `queryRows/get` 的 `<T>` 返回类型，使 mock 容器无法结构赋值给 `PerformanceLoggingConnection`，故集中在此单点转换，后续以 `wrapDb()` 调用）。

## 过程中类型错误收敛
删除 6 处 `@ts-nocheck` 后共 88 个错误（脚本计数 64 个 error 行 + 多行展开）→ 48 → 35 → **0**。其中 performance 的 `TS2578 Unused '@ts-expect-error'` 须一并删除。

## 验收
- `node scripts/type-check-tests.mjs --only src/lib/middleware --check` → **exit 0**（20 文件，0 错误）。`grep -r ts-nocheck src/lib/middleware` 为空。
- 对应 vitest（6 文件，`--retry=0`）：基线 201 passed → 修改后 **201 passed (6 files)**，无新增失败。
  - security 一度 2 失败：真实 `NextRequest` 初版未带 body（`clone().json()` 读不到 → 输入校验不触发、XSS handler 500）。修复 `toNextRequest` 携带 JSON body 后全绿；XSS 断言改为解析 `NextResponse` JSON body（原断言读纯对象返回值的 `.data`）。
  - db-performance 时长用例改闭包延迟后排序断言（200/150/300）仍成立。

## 备份与范围
- 动手前已备份目标 6 文件原稿及 `git diff/status`（初始为空）到 `/tmp/r271-backup/R271-B/`（含 `__tests__/` 子目录原稿、 `middleware.diff`、`status.txt`）。
- `git diff --stat -- src/lib/middleware`：6 文件，+214/−125。
- 未 commit / 未 push，未改生产代码。
