# H3 — /api/v2/permissions 路由族补齐报告

日期：2026-12-13
工作副本：`/root/.openclaw/workspace`
分支：见 `git rev-parse --abbrev-ref HEAD`（未 force push、未删分支、未改 `.env.production`）

## 背景

前端 `src/components/permissions/PermissionManagementDashboard.tsx` 调用 `/api/v2/permissions` 路由族，
但 Next.js 侧没有对应的 `route.ts`，导致整个权限管理页 404。
handler 逻辑大多已实现于 `src/lib/permissions/v2/api.ts`，只是缺少路由接线。

## 新增路由文件（10 个）

| 文件 | 导出的方法 |
| --- | --- |
| `src/app/api/v2/permissions/route.ts` | `GET` `POST` |
| `src/app/api/v2/permissions/roles/route.ts` | `GET` `POST` |
| `src/app/api/v2/permissions/roles/[id]/route.ts` | `GET` `PUT` `DELETE` |
| `src/app/api/v2/permissions/roles/[roleId]/permissions/route.ts` | `GET` `POST` `DELETE` |
| `src/app/api/v2/permissions/assign-role/route.ts` | `POST` |
| `src/app/api/v2/permissions/remove-role/route.ts` | `POST` |
| `src/app/api/v2/permissions/user/[id]/route.ts` | `GET` |
| `src/app/api/v2/permissions/audit/route.ts` | `GET` |
| `src/app/api/v2/permissions/audit/export/route.ts` | `GET` |
| `src/app/api/v2/permissions/[permissionId]/route.ts` | `PUT` `DELETE` |

所有 route.ts 都是对 `src/lib/permissions/v2/api.ts` 既有 handler 的**薄封装**（不复制业务逻辑）。
动态段按本仓惯例使用 `params: Promise<{...}>` 解构。

## 补齐的 handler（src/lib/permissions/v2/api.ts）

1. `GET_role_permissions` — 角色已授予的权限 ID 列表（SYSTEM / READ）
2. `POST_role_permissions` — 为角色授予权限（SYSTEM / MANAGE）
3. `DELETE_role_permissions` — 撤销角色权限（SYSTEM / MANAGE）
4. `PUT_permission_by_id` — 更新权限（SYSTEM / MANAGE），含 name/description 长度校验
5. `DELETE_permission_by_id` — 删除权限（SYSTEM / MANAGE）
6. `GET_audit_logs` — 审计日志查询，支持 `changeType` / `startDate` / `endDate` / `limit` / `offset`
   → `{success:true, data:logs, meta:{timestamp,count}}`
7. `GET_audit_export` — 审计日志导出，`format=json|csv`（默认 json）→ `{success:true, data:<string>}`

返回结构与既有 handler 保持一致：`{success, data, meta:{timestamp}}` /
`{success:false, error:{code,message}}`。

## 支撑改动

- `src/lib/permissions/v2/repository-v2.ts`：新增 `getRolePermissionIds`、
  `assignPermissionToRole`、`removePermissionFromRole`（写 `fg_role_permissions` 表并记审计日志）。
- `src/lib/permissions/v2/index.ts`：导出上述 3 个 repository 函数。

## 安全与兼容性

- 所有端点走既有鉴权（`withFineGrainedPermission`），未放宽为公开端点。
- 输入校验：`permissionId` / `userId` / `roleId` 必填与类型；`name` ≤ 255、`description` ≤ 2000；
  `limit` 为 1..1000 整数、`offset` ≥ 0；`startDate` / `endDate` 必须是合法日期；
  `format` 只能是 `json` / `csv`。
- 响应不回传 password / token 等敏感字段；错误信息不泄漏底层异常细节（权限更新/删除除外，
  与既有 handler 风格一致）。
- 前端兼容：`GET /api/v2/permissions` 的 `data` 为权限数组，`GET /api/v2/permissions/roles` 的
  `data` 为角色数组，`GET /api/v2/permissions/audit` 的 `data` 为日志数组；
  日志条目字段为 `changeType`（与前端表格一致），过滤参数名为 `changeType`/`startDate`/`endDate`。

## 测试

新增 8 个测试文件（`src/app/api/v2/permissions/__tests__/`），共 **61 个用例，全绿**：

- `permissions-route.test.ts` (7)
- `roles-route.test.ts` (6)
- `roles-id-route.test.ts` (9)
- `roles-roleid-permissions-route.test.ts` (11)
- `assign-remove-role-route.test.ts` (6)
- `user-route.test.ts` (4)
- `audit-route.test.ts` (10)
- `permission-id-route.test.ts` (8)

测试对 `@/lib/permissions/v2`（鉴权 HOF）、`@/lib/permissions/v2/repository-v2`、
`@/lib/permissions/v2/audit` 做边界 mock，断言：状态码、响应体结构、鉴权失败时返回 401/403
且被保护的下游函数不被调用。

### 验证输出摘要

```
$ npx vitest run src/app/api/v2/permissions/__tests__/
 Test Files  8 passed (8)
      Tests  61 passed (61)

$ npx vitest run src/lib/permissions/v2/__tests__/
 Test Files  7 passed (7)
      Tests  179 passed (179)

$ ./node_modules/.bin/tsc --noEmit
(0 errors)

$ ./node_modules/.bin/tsc --noEmit -p tsconfig.test.json
(无 api/v2/permissions 相关错误)

$ ./node_modules/.bin/eslint src/app/api/v2/permissions src/lib/permissions/v2/api.ts \
    src/lib/permissions/v2/repository-v2.ts src/lib/permissions/v2/index.ts
(0 errors / 0 warnings)
```

未运行全量 vitest（按任务要求规避超时）。
