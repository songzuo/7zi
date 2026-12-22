# R311-C 报告 · `docs/API-ENDPOINTS.md` 扩写到 100% 路由覆盖 + 动态一致性测试

- 日期：2026-12-23
- 执行者：R311-C 子代理
- 独占范围：`docs/API-ENDPOINTS.md`、`src/test/docs/**`
- 基线 HEAD：`06dfcbeaa8`（改动全部留在工作区，未 `git add` / `commit` / `stash` / `checkout`）

---

## 1. 背景与根因

R310-C 新增了一致性测试（9 例全绿），但它有**两个结构性弱点**：

1. `REQUIRED_ROUTE_DIRS` 只写死 **3 项**（workflow / ratings / v1-tenants）
   → 后续新增任何路由族都可以「不写文档」而测试照样绿。
2. 文档本身只覆盖 **137 个路由文件中的约 50 个（36%）**，
   未覆盖大族包括 `/api/analytics`、`/api/backup`、`/api/rbac`、`/api/multimodal`、
   `/api/performance`、`/api/users`、`/api/data`、`/api/monitoring`、`/api/metrics`、`/api/tasks`。

结果：测试**给人「已全覆盖」的错觉**，而文档漂移仍只能人肉发现。

## 2. 修改

### 2.1 `docs/API-ENDPOINTS.md`：36% → 100%

- Quick Reference 表格补齐到**全部 137 个路由文件 / 241 个导出方法**；
- By Category 新增/扩写到 **30 个路由族小节**（Health & Status、Security & Edge、Database、
  Auth & Session、User Profile、Search、Rate Limit、Security、Analytics、Audit Logs、Backup、
  Data Import & Export、Demo、Feedback、GitHub、A2A、Issues、Metrics & Monitoring、Multimodal、
  Notifications、Performance、Projects、Ratings、RBAC v1、RBAC v2、RCA、Reports、Tasks、Tenants、Workflow）；
- 每个小节新增一行 **`**路由族**：\`a\`、\`b\``** 显式声明它覆盖哪些一级模块目录；
- 每个小节标题声明 `N route files / M methods`，并按源码重算；
- 文末「Total Count」按源码重算（137 路由文件 / 43 模块目录 / 241 导出方法）。

### 2.2 `src/test/docs/__tests__/api-endpoints-consistency.test.ts`：从「写死清单」改为「源码动态推导」

| 变更 | 说明 |
| --- | --- |
| 删除 `REQUIRED_ROUTE_DIRS`（3 项写死清单） | 改为 `deriveRouteFamilies()` —— 从 `src/app/api/**/route.ts` **动态推导**全部路由族（一级模块目录且含 route.ts） |
| 新增 `DOC_EXEMPT_FAMILIES`（当前为空） | 例外白名单：仅当某目录**确实不含 route.ts** 才可豁免；每条必须写理由；并由用例 ⑥ 强制「白名单项若含 route.ts → 测试红」 |
| ②a 族级防漏记 | 每个路由族必须在某个 By Category 小节的「路由族」声明行里出现 |
| ②b 文件级防漏记 | **每个** `route.ts` 都必须出现在文档（Quick Reference 或 By Category） |
| ②c 索引级防漏记 | **每个** `route.ts` 都必须逐条出现在 Quick Reference 表格里 |
| ②d 归属级防漏记 | **每个** `route.ts` 必须被某个 By Category 小节收录 |
| ②e 数字自洽（新增） | 反向校验：每个小节标题声明的「N route files / M methods」必须等于它实际收录的端点对应的源码统计 |
| ④ 覆盖率（新增） | 文档必须覆盖 **100%** 的路由文件 |
| ⑥ 白名单纪律（新增） | 白名单为空或每条有理由且不含 route.ts |
| `extractCategorySections` 修正 | 只解析 `## By Category` 与下一个 `## ` 之间的 `###` 小节 —— 避免文末「Appendix A — 历史补充说明」里的 `###` 小节被误算成正式小节（否则小节标题数字对不上） |

## 3. 验证

```
npx vitest run src/test/docs → 14 cases passed ✅
npx vitest run src/app/api/workflow src/app/api/a2a/registry src/test/docs
  → 28 files / 319 tests passed ✅
```

## 4. 效果

- 文档覆盖率：**36% → 100%**（137/137 路由文件）。
- 以后**新增任何路由族而忘了写文档 → 测试立即变红**（②a/②b/②c/②d 四重保险）。
- 小节标题里的数字随源码漂移 → 测试变红（②e）。
- 「悄悄加白名单」被 ⑥ 挡住。

## 5. 越界说明

无。仅改 `docs/API-ENDPOINTS.md` 与 `src/test/docs/**`。
