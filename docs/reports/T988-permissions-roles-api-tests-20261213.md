# T988 — `api/v2/permissions/roles` 路由零测试补齐

- **日期**：2026-12-13
- **执行**：子代理（测试编写）
- **范围**：主仓 `src/app/api/v2/permissions/roles/` 子树

---

## 1. 背景与现状

`src/app/api/v2/permissions/` 下多数路由已有测试，但 roles 子树三个路由实现存在、
测试目录缺失：

| 路由 | 实现文件 | 补齐前测试 |
| --- | --- | --- |
| `GET/POST /api/v2/permissions/roles` | `roles/route.ts` | ✗（roles 子树无 `__tests__/`） |
| `GET/PUT/DELETE /api/v2/permissions/roles/[roleId]` | `roles/[roleId]/route.ts` | ✗ |
| `GET/POST/DELETE /api/v2/permissions/roles/[roleId]/permissions` | `roles/[roleId]/permissions/route.ts` | ✗ |

> 说明：父级 `src/app/api/v2/permissions/__tests__/` 下另有 `roles-route.test.ts` /
> `roles-id-route.test.ts` / `roles-roleid-permissions-route.test.ts` 三个同名覆盖文件
> （T-H3 成果），属他人产物，本次**只读参考、未做任何修改**。本任务的交付落在
> roles 子树自己的 `__tests__/` 目录，断言深度更高（补齐了父级用例未覆盖的
> 500 数据库异常兜底、非法 JSON 请求体、字段默认值、操作者角色回退等分支）。

### 并发改名说明

本任务执行期间，另一子代理（T986）将 `roles/[id]/` 目录统一改名为 `roles/[roleId]/`
（Next.js 不允许同层级动态段命名不一致，否则 `getSortedRoutes` 直接抛错、应用启动崩溃）。
本任务产出的 `roles/[id]/__tests__/role-id-route.test.ts` 随之迁移到
`roles/[roleId]/__tests__/role-id-route.test.ts`，并按新契约把 `ctx` 参数从
`{ id }` 调整为 `{ roleId }`。

---

## 2. 新增文件与用例

共 **3 个测试文件 / 59 条用例**，全部落在授权的 `__tests__/` 目录内。

| 文件 | 用例数 | 覆盖方法 |
| --- | --- | --- |
| `src/app/api/v2/permissions/roles/__tests__/roles-route.test.ts` | 16 | GET, POST |
| `src/app/api/v2/permissions/roles/[roleId]/__tests__/role-id-route.test.ts` | 20 | GET, PUT, DELETE |
| `src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts` | 23 | GET, POST, DELETE |

### 2.1 `roles/__tests__/roles-route.test.ts`

**GET /api/v2/permissions/roles**
- 200：返回角色数组，`data` 为数组且长度正确，`meta.count === data.length`，`meta.timestamp` 可被 `Date.parse` 解析
- 200：空列表 → `data === []`、`meta.count === 0`
- 权限检查入参断言：`(resource='system', action='read')`
- 403：鉴权失败 → `error.code === 'FORBIDDEN'`，且 **不查库**
- 401：未认证 → `error.code === 'UNAUTHORIZED'`，且 **不查库**
- 500：仓储抛异常 → `error.code === 'FETCH_ROLES_ERROR'`、`message === 'Failed to fetch roles'`

**POST /api/v2/permissions/roles**
- 200：只传 `name` → 仓储收到完整默认对象（`permissions: []`、`inheritsFrom: []`、`level: 0`、
  `isSystem: false`、`inheritanceDepth: 0`），操作者为 `('u1', 'admin')`
- 200：透传 `description/permissions/inheritsFrom/level`
- 操作者角色：`userContext.roles[0]` 优先；`roles` 为空数组时回退 `'admin'`
- 400：缺 `name` → `VALIDATION_ERROR` + `'Role name is required'`，且不写库
- 400：`name` 为空字符串 → `VALIDATION_ERROR`
- 403 / 401：不写库
- 500：仓储抛 `Error` → `CREATE_ROLE_ERROR` 且**透传原始 error.message**
- 500：仓储抛非 Error → `CREATE_ROLE_ERROR` + 兜底文案 `'Failed to create role'`
- 500：请求体非法 JSON → 落 500 而非 400（见 §4 待决项 D1）

### 2.2 `roles/[roleId]/__tests__/role-id-route.test.ts`

**GET**
- 200：角色详情 + `meta.timestamp`
- 路径参数原样透传仓储（`getEnhancedRoleById('role_abc')`）
- 404：仓储返回 `null` → `NOT_FOUND` + `'Role not found'`
- 403 / 401：不查库
- 500：仓储抛异常 → `FETCH_ROLE_ERROR` + `'Failed to fetch role'`

**PUT**
- 200：更新成功，仓储收到 `{ name, description, permissions, inheritsFrom, level }`
  （未提供的字段为 `undefined`，不做默认值填充）+ 操作者 `('u1', 'admin')`
- 200：透传全部可更新字段
- 操作者角色回退：`roles: []` → `'admin'`
- 404：仓储返回 `null` → `NOT_FOUND`
- 403 / 401：不写库
- 500：仓储抛 `Error` → `UPDATE_ROLE_ERROR` + 透传 message
- 500：非法 JSON 请求体 → 500（见 §4 待决项 D1）

**DELETE**
- 200：`success: true`，**无 `data` 字段**，只有 `meta.timestamp`；仓储收到 `('r1','u1','admin')`
- 400：仓储返回 `false`（系统角色 / 不存在）→ `DELETE_FAILED` +
  `'Cannot delete system role or role not found'`
- 操作者角色回退
- 403 / 401：不写库
- 500：仓储抛异常 → `DELETE_ROLE_ERROR` + `'Failed to delete role'`

### 2.3 `roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts`

**GET**
- 200：返回权限 ID 数组，`meta.count` 一致，`meta.timestamp` 存在；
  `getRolePermissionIds(roleId)` 参数断言
- 200：角色无权限 → `data === []`、`meta.count === 0`
- 404：角色不存在 → `NOT_FOUND` + `'Role not found'`，且**不查权限列表**
- 403 / 401：不查库
- 500：`getRolePermissionIds` 抛异常 → `FETCH_ROLE_PERMISSIONS_ERROR`

**POST（授予）**
- 200：`success: true`、**无 `data` 字段**；仓储收到 `('r1','p1','u1','admin')`
- 操作者角色回退
- 400：缺 `permissionId` → `VALIDATION_ERROR` + `'permissionId is required'`，不写库
- 400：`permissionId` 为数字（非字符串）→ `VALIDATION_ERROR`（实现显式做了 `typeof !== 'string'` 校验）
- 404：仓储返回 `false` → `NOT_FOUND` + `'Role or permission not found'`
- 403 / 401：不写库
- 500：仓储抛 `Error` → `ASSIGN_PERMISSION_ERROR` + 透传 message
- 500：非法 JSON 请求体 → 500（见 §4 待决项 D1）

**DELETE（撤销）**
- 200：`success: true`、无 `data` 字段；仓储收到 `('r1','p1','u1','admin')`
- 操作者角色回退
- 400：缺 `permissionId` → `VALIDATION_ERROR`，不写库
- 404：仓储返回 `false` → `NOT_FOUND` + `'Role permission not found'`
- 403 / 401：不写库
- 500：仓储抛异常 → `REVOKE_PERMISSION_ERROR` + `'Failed to revoke permission'`
- 400：非法 JSON 请求体 → 400（见 §4 待决项 D3）

---

## 3. Mock 方式（沿用同目录既有约定）

参考 `src/app/api/v2/permissions/__tests__/roles-route.test.ts` 的做法，三层隔离：

1. `vi.mock('@/lib/permissions/v2')`：替换 `withFineGrainedPermission`，用
   `boundary.authMode`（`pass` / `deny` / `unauthorized`）驱动 403 / 401 分支，
   并记录 `(resource, action)` 以断言权限检查入参。
2. `vi.mock('@/lib/permissions/v2/repository-v2')`：替换 `getEnhancedRoles` /
   `createEnhancedRole` / `getEnhancedRoleById` / `updateEnhancedRole` /
   `deleteEnhancedRole` / `getRolePermissionIds` / `assignPermissionToRole` /
   `removePermissionFromRole`。
3. `vi.mock('@/lib/permissions/v2/audit')`：屏蔽审计副作用。

> 路由实现文件本身只是把 `route.ts` 的薄转发接到 `src/lib/permissions/v2/api.ts` 的
> `GET_roles` / `POST_roles` / `GET_role_by_id` / … 上，真正的分支逻辑在 `api.ts`。
> 因此本套用例同时覆盖了「路由薄转发 + api.ts 业务分支」两层。

---

## 4. 实现缺陷待决项（未修改 `route.ts`，请主管拍板）

| 编号 | 位置 | 现象 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| **D1** | `api.ts` `POST_roles` / `PUT_role_by_id` / `POST_role_permissions` | 请求体非法 JSON 时 `request.json()` 抛错，被 `catch` 吞进 500 分支，返回 `CREATE_ROLE_ERROR` / `UPDATE_ROLE_ERROR` / `ASSIGN_PERMISSION_ERROR` | 客户端参数错误被报成服务端错误，语义错误，且 `ASSIGN_PERMISSION_ERROR` 的 message 会把 JSON 解析器原文吐给前端 | 拆出独立的 body 解析段，解析失败统一返回 400 `VALIDATION_ERROR` |
| **D2** | `api.ts` `GET_roles` | 该路由启用了 `enableProfiling: true`，而其余同族路由都没有；配合 `middleware.ts` 里 `elapsed > 1` 的告警分支，正常请求也会周期性打 `logger.warn` | 生产日志噪声 | 与其余路由对齐，去掉 `enableProfiling` |
| **D3** | `api.ts` `DELETE_role_permissions` vs `POST_role_permissions` | 两者 body 解析策略不一致：DELETE 用 `await request.json().catch(() => ({}))`（非法 JSON → 400），POST 直接 `await request.json()`（非法 JSON → 500） | 同一路由族同语义方法行为分叉，客户端难处理 | 统一策略，两者都返回 400 |
| **D4** | `api.ts` `PUT_role_by_id` | 无任何入参校验：`name` 缺失、`level` 类型错误、传入 `id`/`isSystem` 等受保护字段均被原样透传给仓储 | 越权字段可被写入（如尝试改 `isSystem`），脏数据可落库 | 增加字段白名单与类型校验 |
| **D5** | `api.ts` `POST_roles` | `name` 只做真值校验，不做类型/长度校验；`name` 为非字符串（如数字 `123`）会被透传入库 | 脏数据 | 加 `typeof name === 'string'` 与长度上限 |
| **D6** | `api.ts` `GET_role_by_id` / `PUT_role_by_id` / `DELETE_role_by_id` | id 未做格式校验，任意字符串（如 SQL 片段、空串）直接进仓储 | 依赖参数化查询兜底，但契约层无防护 | 加 id 格式白名单校验 |
| **D7** | `api.ts` `DELETE_role_by_id` | 仓储返回 `false` 时统一给 400 `DELETE_FAILED`，无法区分「系统角色不可删」与「角色不存在」 | 客户端无法分别提示 | 拆成两个错误码（403 / 404） |
| **D8** | 路由目录 `[id]` → `[roleId]`（T986 并发改动） | 本任务执行期间被并发改名，本报告已按新契约调整断言 | 无（已同步） | 无需处理，仅备案 |

> 上述 D1–D7 **均未改动实现**，仅以测试固化当前真实行为。

---

## 5. 运行命令与结果

```bash
# 定向测试（仅本路，未跑全量）
cd /root/.openclaw/workspace
npx vitest run src/app/api/v2/permissions/roles
```

```
 ✓ src/app/api/v2/permissions/roles/[roleId]/permissions/__tests__/role-permissions-route.test.ts (23 tests)
 ✓ src/app/api/v2/permissions/roles/__tests__/roles-route.test.ts (16 tests)
 ✓ src/app/api/v2/permissions/roles/[roleId]/__tests__/role-id-route.test.ts (20 tests)

 Test Files  3 passed (3)
      Tests  59 passed (59)
```

```bash
# 类型检查
NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit
# 退出码 0，无任何输出（全仓 0 错误，本路 0 新增错误）

# Lint
npx eslint src/app/api/v2/permissions/roles --ext .ts
# 退出码 0
```

- 无 `sleep`；无 fake timer 需求（全部为纯 await 的 mock 场景）。
- 未新增 `any` / `@ts-ignore` / `@ts-expect-error`（已 grep 校验）。
- 未执行任何 `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert`。

---

## 6. 剩余缺口

1. **中间件真实链路未覆盖**：本套用例把 `withFineGrainedPermission` 整体 mock 掉了，
   因此真实中间件的 `extractUserContext`（Bearer token 解析）、`extractResourceContext`
   （resourceId 提取）、`PermissionEngine.checkPermission` 的允许/拒绝判定、审计落库
   等未被 roles 路由层覆盖。中间件自身由
   `src/lib/permissions/v2/__tests__/t683-middleware.test.ts` 承担，属于**分工而非缺口**。
2. **仓储层 SQL 行为未覆盖**：`repository-v2` 的真实 SQL（`fg_roles` /
   `fg_role_permissions` 表操作、事务、唯一约束）由
   `src/lib/permissions/v2/__tests__/T885-repository-v2.test.ts` 承担，本套用 mock 隔离，
   同样属于分工。
3. **集成层（真实 HTTP + 真实鉴权）无覆盖**：仓库未提供该路由族的端到端测试基座，
   本次未越界新建。
4. **`PUT` 成功路径未覆盖部分字段组合的仓储返回结构差异**（如仓储返回带
   `computedPermissions` 的完整对象）——当前断言只校验透传与结构，不校验仓储内部字段语义。
5. **并发/竞态**：如「同一角色并发授予同一权限」的幂等行为，需要仓储层事务语义支撑，
   单元测试层未覆盖。
