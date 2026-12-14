# R257-B · 根仓权限模块测试契约漂移 —— 摸底报告（仅方案，未执行收敛）

- 日期：2026-12-15
- 范围：**根仓 `/root/.openclaw/workspace`**（`7zi-frontend/` 为同仓子目录，非独立 git 仓）
- 失败测试：`tests/unit/permissions/permissions.test.ts`（477 行，13 个 describe，**34 例失败 / 49 例总数**）
- 本轮**只做摸底**，未修改任何源码或测试；仅新建本报告文件。

---

## 0. 结论先行：任务简报的三条前提在根仓**不成立**（重要）

简报沿用了 R253-T2 对账报告的副本编号，该报告的 B/C 编号在**根仓**与实际不符。实测结论如下，**后续所有动作请以此为准**：

| 简报断言 | 根仓实测 | 判定 |
|---|---|---|
| 根仓存在 `src/features/auth/lib/permissions.ts`（C 版，942 行） | **不存在**。根仓**没有 `src/features/` 目录**（`src/` 下为 app/components/lib/stores/… 无 features） | ❌ 前提错误 |
| 根仓 `src/lib/permissions/`（B 版目录，5 文件）是「全仓零引用」 | **不是零引用**：该目录被 **84 个文件**引用，其中 **34 个生产文件**（`src/app/api/rbac/*`、`src/app/api/v2/permissions/*`、`src/middleware/auth.ts`、`src/stores/permissionStore.ts`、`src/contexts/PermissionContext.tsx`、`src/lib/security/rbac/*`、`src/lib/auth/*` …）。**删除它会直接打断线上 RBAC API** | ❌ 前提错误（危险） |
| 根仓权限实现是「文件版 `src/lib/permissions.ts`」 | **成立**（945 行） | ✅ |
| 三副本漂移 4 处（C 缺 `team:read`/`project:read`、C 的 DEVELOPER 多 `project:create/update`、缺 `TEAM_READ`/`PROJECT_READ`、A 未导出 SYSTEM_PERMISSIONS） | **成立，但 C 只存在于 7zi-frontend 子目录**；根仓文件版与 C 完全同源（仅 17 行差异） | ⚠️ 部分成立 |

**根仓权限「三副本」的真实位置：**

| 编号 | 真实路径 | 行数 | 性质 | 根仓消费者 |
|---|---|---|---|---|
| **ROOT-FILE** | `src/lib/permissions.ts` | 945 | 根仓唯一的**文件版**权限实现（RABC + RoleDefinition + PermissionManager） | 仅 3 处引用，**全部是测试**（见 §2.1） |
| **ROOT-DIR** | `src/lib/permissions/`（index/rbac/repository/seed/middleware/migrations/types + `v2/` + `__tests__/`） | 8+1 | 根仓目录版 RBAC（DB-backed，`PermissionContext` 驱动） | **84 文件 / 34 生产** —— 这是根仓的**真正生产权威** |
| **FE-A** | `7zi-frontend/src/lib/permissions.ts` | 962 | 子项目文件版，与 ROOT-FILE 同源但多 2 条系统权限 | 子项目内 |
| **FE-A-DIR** | `7zi-frontend/src/lib/permissions/`（5 文件：index/constants/types/usePermissions/PermissionGate） | — | 子项目目录版 | **零引用**（子项目内） |
| **FE-C** | `7zi-frontend/src/features/auth/lib/permissions.ts` | 942 | 子项目 features 版 | 仅 `features/auth/index.ts` 再导出（该 barrel **零消费者**）+ T985 直测 |

> 换句话说：**简报里的「C 版」实际是 7zi-frontend 的 `features/auth/lib/permissions.ts`，它在根仓不存在；而被简报称为「B 版零引用」的 `src/lib/permissions/` 恰恰是根仓 RBAC 的生产命脉。**

---

## 1. 逐例失败分类（34 例）

复现命令（根仓 vitest）：

```
npx vitest run --retry=0 tests/unit/permissions/permissions.test.ts
→ Test Files 1 failed (1) | Tests 34 failed | 49 passed
```

### 1.1 分类总表

| 类别 | 例数 | 占比 | 处置方向 |
|---|---|---|---|
| **A. 测试期望过时（应改测试）** | **2** | 6% | 改断言 |
| **B. 实现导出缺失 / 签名漂移（应改实现）** | **0** | 0% | — |
| **C. 契约两可 / 需主人定性** | **32** | 94% | 待定性 |
| 合计 | **34** | 100% | |

**关键判断：这 34 例里没有一例属于「实现被改坏」——问题全部出在测试文件本身从未与任何真实实现对齐过。**

### 1.2 证据：这些 API 在根仓历史上**从未存在**

```
git log --all -S "checkPermission"      -- src/lib/permissions.ts   → 空
git log --all -S "getUserPermissions"   -- src/lib/permissions.ts   → 空
git log --all -S "export function getUserPermissions" -- src/       → 空
git log --all -S "export function checkPermission"      -- src/  → 仅 src/lib/websocket/permissions.ts（不同模块，签名完全不同）
```

- `checkPermission` / `checkPermissions` / `getUserPermissions` / `getRolePermissions` **从未在根仓 `src/lib/permissions.ts` 导出过**。唯一命中的是 `src/lib/websocket/permissions.ts`（房间权限域），其 `checkPermissions(manager, userId, roomId, permissions[])` 与测试期望的 `checkPermissions(permissions[], user, context)` **签名完全无关**。
- 测试文件由 `04193799db`（2026-03-21「大规模代码清理和重构」）新增，**新增当天就是红的**：该提交里 `src/lib/permissions.ts` 的 `hasPermission(user: UserWithRoles, permission)` 已是 `(user, permission)` 顺序，而测试期望的是 `(permission, user)`。
- 因此本文件是**自诞生起就从未通过过的「契约幻想」测试**——34 例不是「实现漂移导致的回归」，而是一份从未对齐过任何实现的**孤儿规格**。

### 1.3 逐例明细

**类别 A —— 测试期望过时（2 例，应改测试）**

| # | 用例 | 断言 | 实际 | 定性 |
|---|---|---|---|---|
| 14 | `SYSTEM_ROLES > should have ADMIN role` | `adminRole?.name === 'Admin'` | `'管理员'` | **测试过时**。角色名于 `1305b89038`（2026-03-21，早于测试创建）已 i18n 化为中文。三副本**全部**为中文（`超级管理员/管理员/团队负责人/开发者/普通用户/访客`），无英文版残留 → 改测试期望为 `'管理员'` |
| 15 | `SYSTEM_ROLES > should have USER role` | `userRole?.name === 'User'` | `'普通用户'` | **测试过时**，同上 → 改测试期望为 `'普通用户'` |

> 补充：`adminRole?.name` 用的是可选链，若 `find` 未命中会得到 `undefined`，断言会因 `undefined !== 'Admin'` 失败——但实测报的是 `'管理员' to be 'Admin'`，说明角色确实被找到，仅名称不匹配。

**类别 C —— 契约两可 / 需定性（32 例）**

32 例全部落在**四个从未存在的 API** 上（`checkPermission` ×10、`checkPermissions` ×3、`getUserPermissions` ×3、`getRolePermissions` ×3、以及 `hasPermission`/`hasAllPermissions`/`hasAnyPermission` 的**参数顺序错误** ×13）。

| 子类 | 例数 | 失败信息 | 说明 |
|---|---|---|---|
| C-1 `checkPermission` 不存在 | 10（#18-21, 22-24 中的 cp, 40-42, 45-46, 47-49） | `TypeError: checkPermission is not a function` | 测试期望一个返回 `{allowed, reason, requiredPermissions, missingPermissions}` 的**决策型** API。根仓现有近似物是 `canAccessResource(user, resourceType, action, context)` / `canExecuteAction(user, resourceType, action)`，返回结构完全吻合 `PermissionCheckResult`（根仓文件第 112 行已定义该 interface！）。**即：测试期望的是 `canAccessResource` 的另一个名字** |
| C-2 `checkPermissions` 不存在 | 3（#22-24） | `TypeError: checkPermissions is not a function` | 根仓无批量检查 API；可用 `hasAllPermissions`/`hasAnyPermissions` 组合替代 |
| C-3 `getUserPermissions` 不存在 | 3（#34-36） | `TypeError: getUserPermissions is not a function` | 根仓无「按 role 取权限列表」API；近似物：`src/lib/permissions/rbac.ts` 的 `getPermissionsForRoles(roles: Role[])`（ROOT-DIR 版，签名不同） |
| C-4 `getRolePermissions` 不存在 | 3（#37-39） | `TypeError: getRolePermissions is not a function` | 同上，ROOT-DIR 版 `getPermissionsForRoles` / `getPermissionsByRole(role)` |
| C-5 `hasPermission` 参数顺序错 | 5（#25-27, 43-44） | `TypeError: user.roles is not iterable` | 实现签名是 `hasPermission(user, permission)`，测试传的是 `('user:delete', user)` → **实现正确、测试错**（可归入 A，但因需整体重写而并入 C） |
| C-6 `hasAllPermissions`/`hasAnyPermission` 参数顺序错 | 6（#28-33） | `TypeError: permissions.every is not a function` | 同上，实现签名 `(user, permissions[])`，测试传 `(permissions[], user)` → **实现正确、测试错** |

**为什么 C 类不能简单归为「改测试」或「改实现」**：两种修法都自洽，但方向相反——
- **改测试**：把 32 例的期望重写为根仓现有 API 的真实语义 → 测试立刻全绿，但**这个文件从此只是根仓的回归护栏**，而它原本描述的是一套「决策型权限 API」（`checkPermission` 返回 allow/deny + reason）——该语义在根仓**只有 `canAccessResource` 部分覆盖**，且不含 `requiredPermissions` 缺失项区分。
- **改实现**：在 `src/lib/permissions.ts` 新增 `checkPermission/checkPermissions/getUserPermissions/getRolePermissions` 四个导出 → 满足测试，但会**在根仓再造第 5 套权限语义**，与已在生产运行的 ROOT-DIR（`rbac.ts` 的 `PermissionContext` 驱动）平行竞争，**加剧而非收敛三副本问题**。

→ **必须由主人定性后才能动。**

---

## 2. 三副本真实引用矩阵（4 种检索方式全查）

检索方式：① alias 深导入 ② 相对路径 ③ 动态 `import()` ④ 字符串拼接路径。

### 2.1 ROOT-FILE `src/lib/permissions.ts`（945 行）

| 消费者 | 类型 | 引用方式 |
|---|---|---|
| `tests/unit/permissions/permissions.test.ts` | 测试 | `from '@/lib/permissions'` |
| `__tests__/lib/permissions/index.test.ts` | 测试 | `from '@/lib/permissions'` |
| `src/app/api/projects/__tests__/route.test.ts` | 测试 | `from '@/lib/permissions'`（仅取 `Permissions`） |
| `src/lib/permissions.ts` 自身 | 内部 | `import type { Role } from './permissions/types'` → **唯一指向 ROOT-DIR 的边** |

> **ROOT-FILE 没有任何生产消费者。** 其 3 个引用方全是测试。
> 特别注意：`src/lib/websocket/permissions.ts` 是**同名但独立**的模块（房间权限域），`src/lib/websocket/rooms.ts` 引用的是它，**不是** ROOT-FILE。
> `madge` 反向依赖解析同样显示 ROOT-FILE 无生产入边。

### 2.2 ROOT-DIR `src/lib/permissions/` —— **绝对不能删**

| 消费者类别 | 数量 | 示例 |
|---|---|---|
| **生产文件** | **34** | `src/app/api/rbac/roles/route.ts`、`src/app/api/rbac/users/[userId]/permissions/route.ts`、`src/app/api/v2/permissions/**`（11 个 route）、`src/middleware/auth.ts`、`src/stores/permissionStore.ts`、`src/contexts/PermissionContext.tsx`、`src/lib/security/rbac/{permission-inheritance,rbac-cache,audit-logger}.ts`、`src/lib/auth/{permission-migration,middleware-rbac,repository,service,service-unified,types}.ts`、`src/lib/approval/{index,workflow,types}.ts` |
| 测试 / mock | 50 | `src/lib/permissions/v2/__tests__/*`、`src/app/api/v2/permissions/__tests__/*`、`src/test/mocks/*` |

- `src/lib/permissions/index.ts` 是一个 **barrel**，再导出 `rbac/middleware/repository/seed` 的 26 个符号 → **属于「barrel 再导出」情形，删除必然级联爆炸**。
- `src/lib/permissions/v2/` 被 `src/components/permissions/PermissionManagementDashboard.tsx` 与 11 个 v2 API route 引用。
- **动态引用风险核查（任务第 4 点的专项）**：
  - `import(`...permissions`)` —— **0 命中**
  - 字符串拼接路径（如 `` `lib/permissions/${x}` ``）—— **0 命中**
  - `vi.mock('...permissions...')` —— 仅命中测试内的 mock 路径
  - **结论：ROOT-DIR 无任何动态/拼接引用风险；但有 34 个静态生产引用，删除是 P0 级事故。**

### 2.3 FE-A `7zi-frontend/src/lib/permissions.ts`（962 行）

- 与 ROOT-FILE **同源**，diff 仅 87 行；关键差异即简报所述漂移：
  - FE-A `SYSTEM_PERMISSIONS` **19 条**（多 `team:read`、`project:read`）；ROOT-FILE / FE-C **17 条**
  - FE-A 的 `Permissions` 对象同样**缺 `TEAM_READ` / `PROJECT_READ`** 两键（三方一致，确认为共性缺口）
  - FE-A 的 `SYSTEM_PERMISSIONS` **未 `export`**（`const SYSTEM_PERMISSIONS`，第 131 行）
- `DEVELOPER_ROLE`：FE-A = `['project:read','data:export','mcp:execute']`；ROOT-FILE / FE-C = `['project:create','project:update','data:export','mcp:execute']`
- 子项目内消费者：`@/lib/permissions` 引用 3 个生产文件（`src/components/permissions/*`、`src/app/api/projects/route.ts` 等）

### 2.4 FE-A-DIR `7zi-frontend/src/lib/permissions/`（5 文件）

- 4 种检索方式**全仓零命中** → **真正零引用**，可安全删除（但仍需主人批准）。
- 与 ROOT-DIR **同名不同物**：FE-A-DIR 是前端 React 工具集（`usePermissions.ts` / `PermissionGate.tsx` / `constants.ts`），ROOT-DIR 是后端 DB-backed RBAC。

### 2.5 FE-C `7zi-frontend/src/features/auth/lib/permissions.ts`（942 行）

- 消费者仅 2 处：
  1. `7zi-frontend/src/features/auth/index.ts` → `export * from './lib/permissions'`（barrel 再导出）
  2. `7zi-frontend/src/features/auth/__tests__/T985-auth-feature.test.ts` → 直接 import
- **`features/auth/index.ts` 本身零消费者**（`@/features/auth` 在 7zi-frontend 全仓 0 命中）→ 即 FE-C 的 barrel 链也是死的。
- 与 ROOT-FILE 高度同源（diff 仅 17 行）。

### 2.6 矩阵汇总

| 副本 | 路径 | 生产消费者 | 测试消费者 | 动态引用 | 可否删 |
|---|---|---|---|---|---|
| ROOT-FILE | `src/lib/permissions.ts` | **0** | 3 | 无 | ✅ 可删（但测试依赖，见 §4） |
| ROOT-DIR | `src/lib/permissions/` | **34** | 50 | 无 | ❌ **绝对不可删** |
| FE-A | `7zi-frontend/src/lib/permissions.ts` | ~3（子项目内） | 有 | 无 | ⚠️ 需与 FE-C 收敛 |
| FE-A-DIR | `7zi-frontend/src/lib/permissions/` | **0** | 0 | 无 | ✅ 可删 |
| FE-C | `7zi-frontend/src/features/auth/lib/permissions.ts` | **0**（barrel 亦零） | 1（T985） | 无 | ✅ 可删（需同步改 T985） |

---

## 3. T985 断言清单（`7zi-frontend/src/features/auth/__tests__/T985-auth-feature.test.ts`）

**实测状态：79 例全部通过（0 失败）。** 运行方式：`cd 7zi-frontend && npx vitest run --retry=0 src/features/auth/__tests__/T985-auth-feature.test.ts`

T985 引用的 FE-C 的漂移值断言：

| 行号 | 断言 | 当前 FE-C 实测 | 定性 |
|---|---|---|---|
| 387 | `expect(SYSTEM_PERMISSIONS.length).toBeGreaterThan(0)` | 17 | **抗漂移**（不锁具体数）→ 无需改 |
| 388-389 | `SYSTEM_PERMISSIONS.map(p=>p.id)` 唯一性 | 通过 | **抗漂移** → 无需改 |
| 392-400 | `SYSTEM_ROLES.map(r=>r.id)` 精确等于 6 个 id 数组 | 通过 | **锁定现状**：锁的是「角色 id 集合 = 6」，与漂移点无关 → 保持 |
| 401-406 | 6 个角色的 `level` 100/80/60/40/20/10 | 通过 | **锁定现状**（层级契约），与漂移点无关 → 保持 |
| 410 | `expect(SUPER_ADMIN_ROLE.permissions).toHaveLength(SYSTEM_PERMISSIONS.length)` | 通过（17 == 17） | **相对断言**（长度跟随），天然抗漂移 → 无需改 |
| 414 | `SYSTEM_ROLES.every(r=>r.isSystem)` | 通过 | 与漂移无关 → 保持 |
| 562 | `permissionManager.getAllRoles().length >= SYSTEM_ROLES.length` | 通过 | 相对断言 → 保持 |

**关键结论：T985 **没有任何一条断言硬编码 17 或 19**，也**没有任何一条断言 DEVELOPER_ROLE 的权限清单**。**
→ **若将 FE-C 的 `SYSTEM_PERMISSIONS` 从 17 条对齐到权威的 19 条（补 `team:read`/`project:read`），T985 全部 79 例仍应通过**（410 行是相对长度断言，387 行只要求 >0）。
→ T985 的断言属于**「锁定现状但恰好抗漂移」**：可原样保留，无需为收敛而修改。

> 补充：`7zi-frontend/src/lib/__tests__/t1023-permissions.test.ts` 也引用 FE-A，同样未硬编码 17/19。子项目侧无阻塞。

---

## 4. 方案建议（**待主人批准后执行，本轮不执行**）

### 4.1 首要澄清：任务简报的「以哪一版为权威」在根仓无对应物

根仓同时存在两套**语义不同**的权限体系，不可简单合并：

| | ROOT-FILE | ROOT-DIR |
|---|---|---|
| 判定模型 | `UserWithRoles{roles[]}` → 角色权限并集 | `PermissionContext{permissions[], customPermissions[]}` |
| 数据源 | 代码内常量（`SYSTEM_ROLES`/`SYSTEM_PERMISSIONS`） | 数据库（`repository.ts`，`initializeRbacTables` + seed） |
| 消费者 | 仅测试 | **34 个生产文件** |
| 典型 API | `hasPermission(user, perm)`、`canAccessResource(user, rt, action, ctx)` | `hasPermission(ctx, perm)`、`hasRolePermission(role, perm)`、`getPermissionsForRoles(roles)` |

**建议：ROOT-DIR 为根仓生产权威（既定事实，无需裁决）；ROOT-FILE 降级为「定义层 / 种子源」而非第二套引擎。**

### 4.2 推荐方案（分三档，按风险从低到高）

#### 方案 ①（推荐 · 最小风险）：**修测试，不动实现**

1. **重写 `tests/unit/permissions/permissions.test.ts`**，使其对齐 ROOT-FILE 的真实 API：
   - #14/#15：期望改 `'管理员'` / `'普通用户'`（i18n 事实）
   - #18-21, #40-42, #45-46, #47-49（`checkPermission` ×10）：改用 `canAccessResource(user, resourceType, action, context)` —— 它返回的 `PermissionCheckResult` 已含 `allowed / reason / requiredPermissions / missingPermissions`，**与测试原本的语义 1:1 对应**（仅参数形式不同）
   - #22-24（`checkPermissions` ×3）：改用 `hasAllPermissions(user, perms)` + `hasAnyPermissions(user, perms)`
   - #34-36（`getUserPermissions` ×3）：改用 `SYSTEM_ROLES.find(r=>r.id===user.role)?.permissions`
   - #37-39（`getRolePermissions` ×3）：同上
   - #25-27, #43-44（`hasPermission` ×5）：**参数顺序修正为 `(user, permission)`**
   - #28-33（`hasAllPermissions`/`hasAnyPermission` ×6）：**参数顺序修正为 `(user, permissions[])`**
2. **不改任何生产代码**，不新增导出。
3. 保留 `hasPermission`/`hasAllPermissions`/`hasAnyPermissions`/`canAccessResource`/`canExecuteAction` 全部现有语义。

**优点**：零生产风险；测试从「幻想规格」变为「真实回归护栏」；不加剧副本分裂。
**缺点**：测试不再覆盖一个「尚不存在的决策型 API」——但那个 API 从未存在过，无回归价值损失。

#### 方案 ②（次选）：修测试 + **新增** 4 个别名导出

在 ROOT-FILE 追加 `checkPermission`/`checkPermissions`/`getUserPermissions`/`getRolePermissions` 薄封装（转发到 `canAccessResource` 等），保持测试文件基本不动。
**风险**：在根仓新增第 5 套权限入口，与 ROOT-DIR 的 `PermissionContext` 体系平行；后续易再漂移。**不推荐。**

#### 方案 ③（不推荐 / 仅在主人明确要「统一引擎」时）：删除 ROOT-FILE，让 ROOT-DIR 成为唯一引擎
**风险极高**：ROOT-FILE 的 `SYSTEM_ROLES`/`RoleDefinition`/`PermissionManager` 语义与 ROOT-DIR 不同（常量 vs DB），34 个生产文件的 `PermissionContext` 依赖不可速迁；工作量以周计。

### 4.3 关于三副本收敛（**独立议题，与 34 例失败解耦**）

| 动作 | 对象 | 理由 | 风险 |
|---|---|---|---|
| **可删** | FE-A-DIR `7zi-frontend/src/lib/permissions/`（5 文件） | 4 种方式检索**零引用** | 极低（仍需主人批准） |
| **可删（需同步改 T985）** | FE-C `7zi-frontend/src/features/auth/lib/permissions.ts` | 唯一消费者是零消费者的 barrel + T985 直测 | 低；但会破坏 T985 的 import，需一并迁移 T985 到 FE-A |
| **收敛方向** | FE-A 为子项目权威（19 条权限，更全） | FE-A 多 `team:read`/`project:read`；FE-C 是 FE-A 的子集 | 中 |
| **补齐共性缺口** | 三方 `Permissions` 对象缺 `TEAM_READ`/`PROJECT_READ` | 三方一致缺失，属真 bug（枚举与 id 表不同步） | 中（改动面广，建议独立 PR） |
| **不要动** | ROOT-DIR `src/lib/permissions/` | 34 个生产消费者 | ❌ 事故级 |
| **降级** | ROOT-FILE `src/lib/permissions.ts` | 生产零引用 | 低（若采纳方案 ①，保留为定义层并加注释指向 ROOT-DIR） |

### 4.4 风险与回滚点

| 风险 | 等级 | 缓解 |
|---|---|---|
| 误删 ROOT-DIR → 34 个生产文件编译失败、RBAC API 全挂 | **致命** | 方案 ①/② 完全不涉及 ROOT-DIR；§2.2 的引用清单作为删除前的强制核对表 |
| 新增权限 API 与 ROOT-DIR 语义打架 | 中 | 采纳方案 ①，不新增导出 |
| 修测试时把 `canAccessResource` 的所有权语义（`context.resourceOwnerId !== context.userId` → deny）写错 | 中 | 保留原有 10 个 `checkPermission` 用例的期望语义，逐条对照实现 |
| 收敛 FE-C 时 T985 断裂 | 低 | 迁移 T985 的 import 到 FE-A；T985 断言已抗漂移（§3），迁移后仍 79/79 |
| 改动 `Permissions` 枚举（补 2 键）波及 `src/app/api/projects/__tests__/route.test.ts` 等 | 中 | 单独 PR，独立回归 |

**回滚点**
- 本轮仅新建 `DEV_TASKS_20261215_R257_B_PERMISSIONS_CONTRACT.md`，**无源码/测试改动，回滚 = 删除本文件**。
- 后续执行方案 ① 时，建议**单提交**只改 `tests/unit/permissions/permissions.test.ts`，回滚 = `git revert <sha>`（单文件，无级联）。
- 执行 FE-A-DIR / FE-C 删除时，**必须先建留档分支**（遵 `AGENTS.md` 多副本铁律：本地独有内容进 `server-local-archive-YYYYMMDD`），不直接 `git rm` 后丢弃。
- 删除 ROOT-DIR **在任何情况下都不得执行**（除非另行批准并完成 34 个生产文件的迁移）。

---

## 5. 核查方法留档（可复现）

```bash
cd /root/.openclaw/workspace
# 复现 34 例
npx vitest run --retry=0 tests/unit/permissions/permissions.test.ts

# ROOT-DIR 静态生产引用（34）
rg -l "@/lib/permissions/|\.\./permissions/|\./permissions/" \
   --glob '!node_modules' --glob '!7zi-frontend/**' --glob '!vendor/**' \
   --glob '!docs/**' --glob '!*.md' -g '*.ts' -g '*.tsx' . \
  | grep -vE "\.test\.|\.spec\.|__tests__|^./tests/|src/test/mocks"

# 动态 / 拼接引用（应 0 命中）
rg -n "import\([^)]*permissions" --glob '!node_modules' --glob '!7zi-frontend/**' --glob '!vendor/**' .
rg -n "['\"\`][^'\"\`]*permissions/\\\$" --glob '!node_modules' --glob '!7zi-frontend/**' .

# 这些 API 从未存在过
git log --all --oneline -S "checkPermission"    -- src/lib/permissions.ts   # 空
git log --all --oneline -S "getUserPermissions" -- src/lib/permissions.ts   # 空

# T985 状态（子项目侧）
cd 7zi-frontend && npx vitest run --retry=0 src/features/auth/__tests__/T985-auth-feature.test.ts
→ Tests 79 passed

# 根仓相邻权限测试基线（未受影响）
npx vitest run --retry=0 __tests__/lib/permissions/index.test.ts \
  src/lib/permissions-core.test.ts src/lib/permissions.smoke.test.ts src/lib/__tests__/permissions.test.ts
→ Test Files 3 passed | Tests 54 passed
```

---

## 6. 待主人裁决的 3 件事

1. **34 例的修法方向**：采纳**方案 ①（改测试，对齐现有 API）**，还是方案 ②（新增导出）？
2. **FE-C 与 FE-A-DIR 是否删除**（子项目侧副本收敛）？T985 是否随之迁移到 FE-A？
3. **`Permissions` 对象补 `TEAM_READ`/`PROJECT_READ` 两键**是否单独立项？（三方共性缺口，影响面较广）

（本轮未修改任何源码/测试；等待批准后进入执行阶段。）

---

## 主管订正（2026-12-15 00:40，R257-C 复核后追加）

R257-B 报告开头断言「R253-T2 前提在根仓不成立、B 目录被 84 文件引用、删除会打断线上 RBAC」——
**该断言的前提编号串位了，但结论方向需分两说，主管已逐条实测**：

### 订正 1：R253-T2 的 A/B/C 全部位于**子项目**，其「B 目录零引用可删」结论成立
- R253-T2 定义：A=`7zi-frontend/src/lib/permissions.ts`、B=`7zi-frontend/src/lib/permissions/`、C=`7zi-frontend/src/features/auth/lib/permissions.ts`。
- 主管实测（`rg -l "lib/permissions/" 7zi-frontend/src` → 计数 **0**，仅 `src/lib/__tests__/permissions.test.ts` 相对引用）→ **FE-A-DIR 确为零引用，R253-T2 无误**。

### 订正 2：根仓存在**同名但不同**的 `src/lib/permissions/` 目录版，**36 个生产文件引用，禁止删除**
- 根仓 `src/lib/permissions/`（index/rbac/repository/seed/migrations/middleware/types + v2）被 36 个生产文件引用：
  `src/app/api/rbac/**`（含 `users/[userId]/roles`、`roles/[roleId]/permissions`、`system` 等 11 个 route）、
  `src/contexts/PermissionContext.tsx`、`src/stores/permissionStore.ts`、`src/components/permissions/PermissionManagementDashboard.tsx`、
  `src/lib/security/rbac/*`、`src/lib/auth/*`、`src/middleware/auth.ts`。
- 根仓 `src/lib/permissions.ts`（945 行**文件版**）与目录版**同名共存**，生产侧仅 `src/app/api/projects/__tests__/route.test.ts` 引用其 `Permissions`。
- **因此：任何「删除根仓 `src/lib/permissions/` 目录」的提议必须驳回**——那是线上 RBAC 命脉。R257-B 报告所称「删除会直接打断线上 RBAC」的风险是真实的，但对应的对象是**根仓目录版**，而 R253-T2 建议删除的对象是**子项目目录版**，二者同名导致混淆。

### 订正 3：全仓权限副本实为 5 套（此前报告只覆盖 3 套）
| 编号 | 路径 | 生产引用 | 可否删 |
|---|---|---|---|
| FE-A | `7zi-frontend/src/lib/permissions.ts`（文件版） | 3 个生产文件 | 否 |
| FE-A-DIR | `7zi-frontend/src/lib/permissions/`（目录版） | **0** | **可删**（R253-T2 结论成立） |
| FE-C | `7zi-frontend/src/features/auth/lib/permissions.ts` | 生产零（仅 barrel 再导出，barrel 本身零消费者） | 可删，但需先迁 T985 |
| ROOT-FILE | `src/lib/permissions.ts`（945 行文件版） | 生产仅 1 个测试 | 待评估 |
| ROOT-DIR | `src/lib/permissions/`（目录版 + v2） | **36 个生产文件** | **禁止删** |
- 另有 `vendor/szspd-ecommerce/` 下的独立副本（vendor 目录，非本仓维护范围）与 `.next/standalone/` 构建产物副本（不入库）。

### 订正 4：34 例失败的真实性质
- `tests/unit/permissions/permissions.test.ts`（49 个 it，34 例失败）测的是**根仓 ROOT-DIR**。
- 失败涉及的 `checkPermission` / `checkPermissions` / `getUserPermissions` / `getRolePermissions` 经 `git log --all -S` 确认**在根仓历史上从未导出过**；该测试文件由 `04193799db`（2026-03-21）新增、**诞生当天即红**——是孤儿规格，非回归。
- 另 13 例为 `hasPermission`/`hasAllPermissions`/`hasAnyPermission` **参数顺序写反**（测试错，根仓实现正确）。
- 另 2 例为角色名期望 `'Admin'`/`'User'` 而实现已 i18n 化为 `'管理员'`/`'普通用户'`（测试错）。
- 根仓 `canAccessResource(user, resourceType, action, context)`（返回 `PermissionCheckResult{allowed,reason,requiredPermissions,missingPermissions}`）与测试原语义 1:1 对应 → R257-B 的方案 ①（改测试对齐真实 API，不新增导出）成立。

### 订正 5：T985 断言与删除决策的耦合
R257-B 已实测 T985 **79/79 全绿**且无一条硬编码 17/19（关键行 410 为 `toHaveLength(SYSTEM_PERMISSIONS.length)` 相对断言）→ 把 FE-C 从 17 条对齐到 19 条不会破坏 T985，**无需改任何断言**。

### 主管裁决建议（待主人批准）
1. 34 例走**方案 ①**（改测试对齐根仓真实 API），**禁止**方案 ②（在根仓再造第 5 套导出）。
2. 副本收敛只做**子项目侧**：删 FE-A-DIR（零引用）、FE-C 迁 T985 后再删；**根仓 ROOT-DIR 一律不动**。
3. `Permissions` 补 `TEAM_READ`/`PROJECT_READ` 两键涉及 3 方 + `src/app/api/projects/__tests__/route.test.ts`，**单独立项**（ROOT-DIR 的 `Permissions` 已含该两键，属共性缺口）。
