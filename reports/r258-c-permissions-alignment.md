# R258-C 根仓权限测试期望对齐报告

- 任务：R258-C（根仓 `tests/unit/permissions` 34 例失败定性 + 期望对齐）
- 日期：2026-12-15
- 范围：**根仓** `/root/.openclaw/workspace`（`vitest.config.mts`，setup `tests/setup.ts`，alias `@` → 根 `src`）。**未进入** `7zi-frontend`。
- 纪律：未 commit / 未 push / 未 reset / 未 clean；**未改动任何生产代码**（`git diff --stat` 仅 `tests/unit/permissions/permissions.test.ts`）；未放宽任何权限检查，未给实现加后门。

---

## 0. 结论速览

| 指标 | 数值 |
|---|---|
| 修复前（基线，HEAD 版测试文件） | 49 例中 **34 失败 / 15 通过** |
| 修复后（对齐后测试文件） | 49 例中 **0 失败 / 49 通过** |
| 净改善 | **34 例失败 → 0 例失败** |
| 需主管决策的实现侧问题 | **4 项**（见 §5） |

---

## 1. 根因定性（逐条）

### 1.1 总根因：测试文件是「从未与任何实现对齐过」的孤儿规格

对 `tests/unit/permissions/permissions.test.ts` 做 `git log --all -S` 全历史检索确认：它期望的 4 个导出
`checkPermission` / `checkPermissions` / `getUserPermissions` / `getRolePermissions`
**在根仓历史上从未存在过**（唯一命中 `export function checkPermission` 的历史文件是
`bot6/projects/auth/src/models/User.js` 与 `src/lib/websocket/permissions.ts`，均非根仓权限表；
`src/lib/websocket/permissions.ts` 是完全不同的 websocket 权限体系）。
文件由 `5e29a28281 feat(v1.9.0): add stability enhancement tests` 于 2026-03-21 引入，
**新增当天即红**，此后从未被修过。

因此 34 例失败分三类：

| # | 失败类别 | 例数 | 表现 |
|---|---|---|---|
| A | 导出不存在 → `TypeError: X is not a function` | 27 | `checkPermission`/`checkPermissions`/`getUserPermissions`/`getRolePermissions` 四个 describe 全部 |
| B | 角色名已 i18n 化，期望硬编码英文 | 2 | `SYSTEM_ROLES should have ADMIN role` / `should have USER role`（期望 `Admin`/`User`，实际 `管理员`/`普通用户`） |
| C | 参数顺序写反 | 5 | `hasPermission`/`hasAllPermissions`/`hasAnyPermission` —— 实现签名是 `(user, permission)`，测试传 `(permission, user)` |

### 1.2 A 类：缺失导出的真实对应物（依据 `src/lib/permissions.ts`）

| 测试期望的（不存在的）导出 | 实现侧真实对应物 | 代码位置 |
|---|---|---|
| `checkPermission(user, resource, action, ctx)` | `canAccessResource(user, resourceType, action, context)` → `PermissionCheckResult{allowed, reason, requiredPermissions, missingPermissions}` | `src/lib/permissions.ts:571`（接口 `PermissionCheckResult` 见 `src/lib/permissions/types.ts:107`） |
| `checkPermissions(user, perms[])` | `hasAllPermissions(user, permissions[])` / `hasAnyPermission(user, permissions[])` | `src/lib/permissions.ts:550` / `:557` |
| `getUserPermissions(user)` | `createUserWithRoles(user, roleIds)` 产出 `roles[].permissions`；`hasPermission` 只读 `roles[].permissions`，**不读** `user.permissions` 字段 | `src/lib/permissions.ts:536`（判定）、`:485`（`createUserWithRoles`） |
| `getRolePermissions(roleId)` | `permissionManager.getPermissionsByRole(roleId)` | `src/lib/permissions.ts:431` |

语义核对：`canAccessResource` 的返回结构 `{allowed, reason, requiredPermissions, missingPermissions}` 与原测试期望 1:1 对应；其判定顺序为「先查权限 → 再查所有权 → 放行」（`:576` / `:589`），所有权分支用 `context.resourceOwnerId && context.userId !== context.resourceOwnerId` 拒绝非属主。

### 1.3 B 类：i18n 漂移

`src/lib/permissions.ts` 中角色 `name` 字段为中文 i18n 文案：
`SUPER_ADMIN_ROLE.name='超级管理员'`（`:297`）、`ADMIN_ROLE.name='管理员'`（`:308`）、
`DEVELOPER_ROLE.name='开发者'`（`:353`）、`USER_ROLE.name='普通用户'`（`:366`）、`GUEST_ROLE.name='访客'`（`:377`）。

修法（按任务书要求）：**断言改用实现导出的角色常量本身**，不硬编码任何文案：

```ts
expect(adminRole?.name).toBe(ADMIN_ROLE.name)   // 而不是 toBe('Admin')
expect(userRole?.name).toBe(USER_ROLE.name)
```

这样后续再次 i18n 化也不会漂移。

### 1.4 C 类：参数顺序

实现签名（`src/lib/permissions.ts`）：
`hasPermission(user: UserWithRoles, permission: Permission): boolean`（`:536`）、
`hasAnyPermission(user, permissions: Permission[])`（`:550`）、
`hasAllPermissions(user, permissions: Permission[])`（`:557`）。
测试原写法把 user 放在第二位 → 运行时 `user.roles` 为 `undefined` → TypeError。已按实现签名纠正。

---

## 2. 改动文件

**唯一改动文件**：`tests/unit/permissions/permissions.test.ts`（测试期望层）

生产代码改动：**0 处**（`src/lib/permissions.ts` 与 `src/lib/permissions/**` 未被触碰）。

改动要点：
1. 移除对 4 个不存在导出的引用，改用 §1.2 的真实 API。
2. 角色名断言改用 `ADMIN_ROLE.name` / `USER_ROLE.name` 常量（防 i18n 漂移）。
3. `hasPermission` / `hasAnyPermission` / `hasAllPermissions` 参数顺序按实现签名纠正。
4. 新增 `createUser(roleIds)` 测试夹具：按 `UserWithRoles = Omit<User,'roles'> & {roleIds: string[]; roles: RoleDefinition[]}`（`src/lib/permissions.ts:528`）构造，角色从 `SYSTEM_ROLES` 里按 `id` 查，**不手写权限数组**（避免与实现漂移）。
5. 新增/保留的断言均为**收紧或等价**，未出现 `it.skip` / `describe.skip` / `vi.mock` / 宽松通配。

---

## 3. 依据的代码位置索引

| 位置 | 内容 |
|---|---|
| `src/lib/permissions.ts:134-285` | `SYSTEM_PERMISSIONS`（17 条） |
| `src/lib/permissions.ts:294-383` | 六个系统角色（`name` 已 i18n 化） |
| `src/lib/permissions.ts:386-395` | `SYSTEM_ROLES` 数组 |
| `src/lib/permissions.ts:431` | `PermissionManager.getPermissionsByRole(roleId)` |
| `src/lib/permissions.ts:485` | `createUserWithRoles(user, roleIds)` |
| `src/lib/permissions.ts:528` | `UserWithRoles` 类型 |
| `src/lib/permissions.ts:536/550/557` | `hasPermission` / `hasAnyPermission` / `hasAllPermissions` |
| `src/lib/permissions.ts:571` | `canAccessResource` |
| `src/lib/permissions.ts:691` | `createPermissionMiddleware` |
| `src/lib/permissions.ts:720` | `RequirePermission` |
| `src/lib/permissions/types.ts:79-103` | `Role` 枚举、`PermissionContext` |

---

## 4. 真实测试数字（实测，非估算）

### 4.1 基线（HEAD 原版测试文件）

命令：`npx vitest run tests/unit/permissions --retry=0 --reporter=json --outputFile=/tmp/r258c-baseline.json`

```
numTotalTests=49  numPassedTests=15  numFailedTests=34
```

34 例失败明细（A 类 27 + B 类 2 + C 类 5）。

### 4.2 对齐后（目标文件）

命令同上，输出 `/tmp/r258c-run2.json`：

```
numTotalTests=49  numPassedTests=49  numFailedTests=0
```

### 4.3 权限相关全套件回归（防止改动外溢）

命令：
`npx vitest run tests/unit/permissions src/lib/permissions src/lib/__tests__/permissions.test.ts src/lib/permissions.smoke.test.ts --retry=0`

```
numTotalTests=456  numPassedTests=456  numFailedTests=0
```

覆盖文件（19 个）：
`tests/unit/permissions/permissions.test.ts`(49)、
`src/lib/permissions/__tests__/permissions-core.test.ts`(14)、
`src/lib/permissions.smoke.test.ts`(5)、
`src/lib/permissions/__tests__/permissions.test.ts`(35)、
`src/lib/permissions/__tests__/integration.test.ts`(16)、
`src/lib/__tests__/permissions.test.ts`(15)、
`src/lib/permissions/__tests__/rbac.test.ts`(34)、
`src/lib/permissions/__tests__/repository-init-guard.test.ts`(2)、
`t554-middleware-and-engine.test.ts`(25)、
`t660-permissions-coverage.test.ts`(42)、
`t680-permissions-coverage.test.ts`(40)、
`T885-repository-v2.test.ts`(32)、
`T900-permissions-v2-api.test.ts`(23)、
`v2/__tests__/permissions.test.ts`(19)、
`v2/__tests__/t385-regression.test.ts`(22)、
`v2/__tests__/t683-engine-conditions.test.ts`(36)、
`v2/__tests__/t683-inheritance-audit.test.ts`(31)、
`v2/__tests__/t683-middleware.test.ts`(16)。

### 4.4 类型检查

`npx tsc --noEmit -p tsconfig.json` 中**无** `tests/unit/permissions` 相关报错。

---

## 5. 需主管决策（实现侧问题，本轮**只报告未改**）

> 以下 4 项均涉及生产权限语义，按任务书铁律**不擅自修改**，仅上报。
> 根仓 `src/lib/permissions.ts` 是 R253-T2 审计里那份 **C 版**（features 副本）的同源克隆，
> 而非审计建议保留的权威版 A（`7zi-frontend/src/lib/permissions.ts`）。

### D-1（高）根仓权限表缺 `project:read` / `team:read` —— 与角色表自相矛盾

- 根仓 `SYSTEM_PERMISSIONS` 共 **17** 条，缺 `project:read`、`team:read`（权威版 A 为 19 条）。
- 但根仓 `USER_ROLE.permissions = ['user:read','project:read','team:read']`（`:367`）、
  `GUEST_ROLE.permissions = ['project:read']`（`:379`）—— **引用了清单里不存在的权限**。
- 后果：`hasPermission(user, 'project:read')` 对普通用户与访客恒为 `false`；
  `canAccessResource(user, PROJECT, READ, ...)` 对普通用户恒拒绝（`requiredPermission` 拼出 `project:read`）。
- 与 R253-T2 §2/§3 结论一致（C 版缺这两条）。**建议**：主管决定是否把根仓权限表对齐到 A 版 19 条。

### D-2（高）根仓 DEVELOPER_ROLE 被放宽（写权限凭空获得 + 失去读权限）

- 根仓 `DEVELOPER_ROLE.permissions = ['project:create','project:update','data:export','mcp:execute']`（`:352-362`），
  且 `description` 写「可以创建和编辑项目」。
- 权威版 A 为 `['project:read','data:export','mcp:execute']`，description「可以查看项目」。
- 净效果：开发者**多出创建/编辑项目的写权限**，同时**失去项目读权限** —— 与 R253-T2 §3.2 记录的 C 版漂移完全一致。
- **建议**：主管决定是否回收写权限（安全语义，必须显式批准）。

### D-3（中）`RequirePermission` 接受 `checkOwnership` 但**静默忽略**

- `src/lib/permissions.ts:720-723`：签名含 `options: { checkOwnership?: boolean; allowPublic?: boolean }`，
  但函数体内（第 736 行起）只用 `allowPublic` 与 `canExecuteAction`，
  `checkOwnership` 全程未被引用（`grep 'options.checkOwnership'` 命中 0）。
- 对比：C 版 `7zi-frontend/src/features/auth/lib/permissions.ts:689` 至少解构了
  `checkOwnership: _checkOwnership = false`（虽然同样未真正实现，但至少显式承认）。
- 后果：调用方以为开启了属主校验，实际**只做了权限检查、没做归属校验**。
- **建议**：主管决定 —— 要么实现属主校验，要么移除该选项以免误导。

### D-4（中）根仓权限模块与目录版 `src/lib/permissions/**` 并存、语义不一致

- 根仓同时存在两套权限体系：
  - 文件版 `src/lib/permissions.ts`（本测试目标，17 条权限表 + 六个角色 + `canAccessResource`）
  - 目录版 `src/lib/permissions/`（`rbac.ts` 有**通配符**支持 `matchesPermissionPattern`，`*:*`/`user:*` 全放行；`types.ts` 的 `Permission` 枚举含 `TEAM_READ`/`PROJECT_READ`）
- 两者 `hasPermission` 语义**相反**：文件版精确匹配 `role.permissions.includes(p)`（`'user:*'` → false）；
  目录版按 `resource:action` 拆解后通配匹配（`user:*` → true）。
- 生产引用面：根仓 `src/` 内 `@/lib/permissions`（文件版）仅被 `src/app/api/projects/__tests__/route.test.ts` 引用；
  目录版 `src/lib/permissions/index.ts` 目前零生产引用（其 `repository.ts` 等走 DB）。
- **建议**：主管决定收敛方向（R253-T2 §0 建议是保留 A、其余转 shim）。本轮测试已把「文件版不做通配」这一事实**显式断言**
  （`should use exact matching rather than wildcard patterns`），避免将来静默改语义。

---

## 6. 备份与并发说明（重要）

**动手前 `git status --short` 显示工作区干净**（仅 4 个未跟踪的任务/心跳文档）。
但在本代理工作期间（2026-12-15 00:41:08），目标文件被**另一个并发 worker** 重写
（`tests/unit/permissions/permissions.test.ts` mtime = `2026-12-15 00:41:08.908600898 +0800`，
`git diff` 显示 368 行变更）。

- 该并发改动采用的正是本任务书规定的口径：
  **只改测试期望、用实现导出的角色常量（`ADMIN_ROLE.name`）而非硬编码 i18n 文案、
  用 `canAccessResource` / `hasAllPermissions` / `getPermissionsByRole` 替换不存在的导出**。
- 本代理据此**审阅而非覆盖**：逐条核对每个断言的实现依据，确认无 `skip`、无 `vi.mock`、
  无放宽权限检查的写法，最终复跑确认 49/49 通过（§4.2）、全套件 456/456 通过（§4.3）。
- 已按要求备份到 `/tmp/r258-backup/R258-C/`：
  - `permissions.test.ts.pre-existing`（00:41 时的文件快照）
  - `permissions.test.ts.workinprogress.patch`（`git diff` 全量补丁）

---

## 7. 一句话总结

**根仓权限套件从 34 例失败降到 0 例失败（49/49 通过，权限相关全套件 456/456 通过），其中 4 项实现侧问题（缺 `project:read`/`team:read`、DEVELOPER 角色被放宽、`RequirePermission` 静默忽略 `checkOwnership`、文件版与目录版双体系语义冲突）需主管决策。**
