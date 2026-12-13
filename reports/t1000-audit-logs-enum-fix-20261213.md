# T1000 — `auth/audit-logs` 枚举三件套修复报告（2026-12-13）

> 来源：T998 审计 §3-#1/#2 + §7 T1000 单。本轮唯一 P0，先单独修复，不依赖守卫脚本。
> 范围：`src/app/api/auth/audit-logs/route.ts`（`export`/`result`/`eventTypes`/`severity` 四参数）
> + 同步两份既有测试契约。未改 lib、未动分页与鉴权行为。

## 1. 改动清单

| 文件 | 改动 |
|---|---|
| `src/app/api/auth/audit-logs/route.ts` | ① `result`：仅 `success`/`failure`，其余非空 → 400；② `export`：仅 `json`/`csv`，其余 → 400，文件名只由白名单常量拼接（消除响应头污染面）；③ `eventTypes`/`severity`：逗号列表逐项对 `Object.values(AuditEventType/AuditSeverity)` 白名单校验（26 值 / 4 值），任一项非法 → 400 并列出非法值；空字符串视为未传（忽略），与旧行为一致 |
| `src/app/api/auth/__tests__/t738-auth.routes.test.ts` | 既有「筛选参数透传」用例改用真实枚举值（`LOGIN,LOGOUT`/`high` 为旧强转时代的虚构值，真实值为 `login_success,logout` / `warning,error`）；新增 T1000 用例：6 类非法探针（含 `export=json%22%0d%0a` 引号+CRLF）均 400 且不调用 `queryAuditLogs`/`exportAuditLogs`；mock 补 `AuditSeverity` 导出 |
| `src/app/api/__tests__/T852-api-security-contract.test.ts` | mock 同步补 `AuditSeverity` 导出与两枚举值（契约测试仅断言 401/403/200） |

设计要点：校验在**路由层**、白名单常量来自枚举定义本身（`Object.values`），
新增枚举值自动纳入，无需同步维护第二份名单。

## 2. 验证方式与实跑输出（真实结果）

```bash
$ npx vitest run src/app/api/auth/__tests__/t738-auth.routes.test.ts \
    src/app/api/__tests__/T852-api-security-contract.test.ts
 ✓ src/app/api/auth/__tests__/t738-auth.routes.test.ts (32 tests)
 ✓ src/app/api/__tests__/T852-api-security-contract.test.ts (47 tests)
 Test Files  2 passed (2)
      Tests  79 passed (79)

$ pnpm run type-check   # tsc --noEmit
TYPE_EXIT:0
```

中间失败（已修）：路由引用枚举触发既有 mock 缺 `AuditSeverity` 导出 → 500；
补 mock 后全绿。合法审计查询/导出（`export=csv` 附件响应、`result=failure` 过滤）用例不变绿。

## 3. 遗留项

1. **日期参数未校验**（T998 §3-#10 仅附注 `audit/logs`，本端点 `startDate/endDate` 同有
   `Invalid Date` 进 SQL 比较恒假问题）：未在本单处理，建议 T1002 一并对齐（`isNaN(getTime())` → 400，与 `audit/export` L64-69 同形态）；
2. T1001～T1005 按 T998 §7 排期：`auth/permissions` 双白名单、`audit/*` action/status、
   `a2a` 两端点、低优先菜单、名单内顺延（依赖 T999 正式版守卫定型后批量推进）。
