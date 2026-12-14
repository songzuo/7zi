# R253-T2 权限模块三副本对账报告（只读对账，未改任何源码）

- 任务：R253-T2（承接 R252 优化审计 `DEV_TASKS_20261214_2213_R252_OPT.md` §2 P0）
- 日期：2026-12-14
- 范围：`7zi-frontend/src/lib/permissions.ts`（A，962 行）、`7zi-frontend/src/lib/permissions/` 目录版（B：`index.ts` 453 + `constants.ts` 330 + `types.ts` 140 + `usePermissions.ts` 170 + `PermissionGate.tsx` 178）、`7zi-frontend/src/features/auth/lib/permissions.ts`（C，942 行）
- 方法：`rg` 检索引用 + Python 脚本逐项提取 `SYSTEM_PERMISSIONS` 条目、`Permissions` 对象键值、六个系统角色的 `level/permissions`、枚举成员、全部 `export` 名单，并做 A↔C、A↔B 核心逻辑（`PermissionManager` 起至权限对象前）的规范化 diff（仅空白/注释归一后比较）。未执行构建，未修改任何文件，未 commit/push。
- 纪律遵守：未触碰 `validation-schemas.ts`、`EnhancedIntentAnalyzer` 相关文件、`validation-schemas-security.test.ts`；本报告为仓根新建文件，源码零改动。

---

## 0. 结论速览（建议，非本任务执行项）

1. **保留 A（`src/lib/permissions.ts`）为唯一权威实现**，并给它补导出 `SYSTEM_PERMISSIONS`（现为内部常量）；C 改为一行 re-export shim；B 目录删除（或先改 shim 再删）；B 独有的 Hook/Gate 若需保留，迁入 A 之后另立任务从 A 导入，不要保留第二份权限表。
2. 关键漂移共 **10 项**（见 §6），其中 2 项是真实安全语义差异（C 版开发者角色凭空多 `project:create/project:update`；C 版 `SYSTEM_PERMISSIONS` 缺 `project:read/team:read` 导致其超管与权限清单自相矛盾）。
3. 引用面很小：生产代码只有 3 个文件经 `@/lib/permissions` 引用 A（`permission-store`、`users/route`、`projects/route`）；B 目录零引用、deep import 零命中；C 仅被 feature barrel 再导出与 T985 直测引用。收敛工作量约 **0.5–1 人日**，主要风险是 T985 断言与删除目录时的解析冲突，需按 §7 清单同步改测试。

---

## 1. 三副本形态与规模

| 副本 | 路径 | 行数 | 形态 | 导出 `SYSTEM_PERMISSIONS`? | 导出 `Permissions` 对象? |
|---|---|---|---|---|---|
| A（实际生效） | `7zi-frontend/src/lib/permissions.ts` | 962 | 单文件全量（类型+常量+类+函数+装饰器） | ❌ 内部 `const`（未导出） | ✅ 17 键 |
| B（目录版） | `7zi-frontend/src/lib/permissions/{index,constants,types,usePermissions}.ts` + `PermissionGate.tsx` | 453+330+140+170+178 = 1271 | 拆分：`types` 定义枚举/接口，`constants` 定义权限表/角色/`Permissions`，`index` 定义 `PermissionManager` 与判定函数并 `export * from './types'; export * from './constants'`（不转发 hook/gate） | ✅（`constants.ts` 导出，barrel 转发） | ✅ 19 键 |
| C（features 副本） | `7zi-frontend/src/features/auth/lib/permissions.ts` | 942 | 与 A 逐行同源的单文件克隆（核心逻辑规范化后与 A 完全一致） | ✅ 导出 | ✅ 17 键 |

补充事实：

- B 的 `constants.ts` 中 `SYSTEM_PERMISSIONS` 与六个角色常量**无类型标注**（裸对象字面量，靠推断），A/C 均有 `: PermissionDefinition[]` / `: RoleDefinition`。`index.ts` 签名 `createPermissionMiddleware(options: {...内联对象...})` 且上下文字面量 `{ user: UserWithRoles }`，A/C 用具名接口 `PermissionMiddlewareOptions` / `ApiContext`。B 核心逻辑在去掉注释/空白后与 A 等价（差异为注释删减、签名内联、导出位置拆分），判定语义未见分叉。
- A 与 C 的核心段（`export class PermissionManager` 至 `Permissions` 对象之前）经空白归一化后**逐字节一致**；差异仅在头部类型与常量表（见 §2/§3）。
- A/C 均 `import { User } from './auth'`（相对同目录）；B 为 `import type { User } from '../auth'`（`../auth` 即 `src/lib/auth`）。C 所在 features 下的 `./auth` 是 features 自己的 auth 副本，`User` 形状可能与 `src/lib/auth` 不完全一致——shim 化时须核对类型兼容（见 §7 风险）。

---

## 2. 系统权限表 `SYSTEM_PERMISSIONS` 逐条对账（19 条全集）

全集（A 与 B 一致，19 条）：

```
user:read, user:create, user:update, user:delete, user:list,
team:create, team:update, team:delete, team:manage, team:read,
project:create, project:read, project:update, project:delete,
data:export, data:import, system:config, system:log, mcp:execute
```

| # | 权限字符串 | A（内部表） | B（`constants.ts`，导出） | C（导出） | 值/条目是否一致 |
|---|---|---|---|---|---|
| 1 | `user:read` | ✅ | ✅ | ✅ | 一致 |
| 2 | `user:create` | ✅ | ✅ | ✅ | 一致 |
| 3 | `user:update` | ✅ | ✅ | ✅ | 一致 |
| 4 | `user:delete` | ✅ | ✅ | ✅ | 一致 |
| 5 | `user:list` | ✅ | ✅ | ✅ | 一致 |
| 6 | `team:create` | ✅ | ✅ | ✅ | 一致 |
| 7 | `team:update` | ✅ | ✅ | ✅ | 一致 |
| 8 | `team:delete` | ✅ | ✅ | ✅ | 一致 |
| 9 | `team:manage` | ✅ | ✅ | ✅（描述多「包括成员管理」） | 一致（仅描述文案差） |
| 10 | `team:read` | ✅ | ✅ | ❌ **缺失** | **不一致** |
| 11 | `project:create` | ✅ | ✅ | ✅ | 一致 |
| 12 | `project:read` | ✅ | ✅ | ❌ **缺失** | **不一致** |
| 13 | `project:update` | ✅ | ✅ | ✅ | 一致 |
| 14 | `project:delete` | ✅ | ✅ | ✅ | 一致 |
| 15 | `data:export` | ✅ | ✅ | ✅ | 一致 |
| 16 | `data:import` | ✅ | ✅ | ✅ | 一致 |
| 17 | `system:config` | ✅ | ✅ | ✅ | 一致 |
| 18 | `system:log` | ✅ | ✅ | ✅ | 一致 |
| 19 | `mcp:execute` | ✅ | ✅ | ✅ | 一致 |

计数：A=19（未导出）、B=19（导出）、C=**17**（导出，缺第 10、12 条）。三方字符串全集扫描（正则提取所有 `xxx:yyy` 字面量）均为 19 种，说明 C 并未从代码中彻底移除这两个字符串——它们仍出现在 C 的角色表里，只是从系统权限清单中漏登（见 §3），形成「角色引用了清单中不存在的权限」的不自洽。

---

## 3. `Permissions` 常量对象与六个系统角色对账

### 3.1 `Permissions` 对象（键 → 值）

| 键 | 值 | A | B | C |
|---|---|---|---|---|
| `USER_READ` | `user:read` | ✅ | ✅ | ✅ |
| `USER_CREATE` | `user:create` | ✅ | ✅ | ✅ |
| `USER_UPDATE` | `user:update` | ✅ | ✅ | ✅ |
| `USER_DELETE` | `user:delete` | ✅ | ✅ | ✅ |
| `USER_LIST` | `user:list` | ✅ | ✅ | ✅ |
| `TEAM_CREATE` | `team:create` | ✅ | ✅ | ✅ |
| `TEAM_READ` | `team:read` | ❌ **无此键** | ✅ | ❌ **无此键** |
| `TEAM_UPDATE` | `team:update` | ✅ | ✅ | ✅ |
| `TEAM_DELETE` | `team:delete` | ✅ | ✅ | ✅ |
| `TEAM_MANAGE` | `team:manage` | ✅ | ✅ | ✅ |
| `PROJECT_CREATE` | `project:create` | ✅ | ✅ | ✅ |
| `PROJECT_READ` | `project:read` | ❌ **无此键** | ✅ | ❌ **无此键** |
| `PROJECT_UPDATE` | `project:update` | ✅ | ✅ | ✅ |
| `PROJECT_DELETE` | `project:delete` | ✅ | ✅ | ✅ |
| `DATA_EXPORT` | `data:export` | ✅ | ✅ | ✅ |
| `DATA_IMPORT` | `data:import` | ✅ | ✅ | ✅ |
| `SYSTEM_CONFIG` | `system:config` | ✅ | ✅ | ✅ |
| `SYSTEM_LOG` | `system:log` | ✅ | ✅ | ✅ |
| `MCP_EXECUTE` | `mcp:execute` | ✅ | ✅ | ✅ |

计数：A=17、C=17（键值与 A 完全一致）、B=19（多 `TEAM_READ`、`PROJECT_READ` 两个键）。即 B 的 `Permissions` 对象比 A/C 多两个键；向 B 迁移时是纯增量，但它也意味着现行代码若写 `Permissions.PROJECT_READ` 在 A 下类型错误（当前全仓无此写法，见 §4）。

### 3.2 六个系统角色（`level` 与 `permissions` 集合）

| 角色（level） | A | B | C | 备注 |
|---|---|---|---|---|
| `SUPER_ADMIN_ROLE`（100） | 19 条硬编码全量 | 19 条硬编码全量 | `SYSTEM_PERMISSIONS.map(p => p.id)` 派生 → **仅 17 条** | **不一致**：C 超管实际少 `project:read`、`team:read`。T985 断言「超管条数 = 清单条数」在 C 内部自洽通过，但清单本身缺条目，对账以 A/B 的 19 条为准 |
| `ADMIN_ROLE`（80） | 12 条 | 12 条 | 12 条 | 一致：`user:read/list/update, team:create/update/manage, project:create/update/delete, data:export, system:log, mcp:execute` |
| `TEAM_LEADER_ROLE`（60） | 7 条 | 7 条 | 7 条 | 一致 |
| `DEVELOPER_ROLE`（40） | `project:read, data:export, mcp:execute`（描述「可以查看项目」，与集合自洽） | 同 A | **`project:create, project:update, data:export, mcp:execute`**（描述改「可以创建和编辑项目」，且**无 `project:read`**） | **不一致（安全语义）**：C 版开发者凭空获得写权限、反而失去读权限，与描述同步漂移，典型「改了一处漏其余」 |
| `USER_ROLE`（20） | `user:read, project:read, team:read` | 同 A | 同 A | 一致（注意：C 的 `USER_ROLE` 引用了 §2 清单中缺失的 `project:read/team:read`，清单与角色表不一致） |
| `GUEST_ROLE`（10） | `project:read` | 同 A | 同 A | 一致 |

`SYSTEM_ROLES` 数组六成员顺序三方一致：`SUPER_ADMIN, ADMIN, TEAM_LEADER, DEVELOPER, USER, GUEST`。

### 3.3 枚举一致性

`ResourceType`（20 成员：`USER, USER_PROFILE, TEAM, TEAM_MEMBER, TEAM_INVITATION, PROJECT, PROJECT_TASK, PROJECT_MILESTONE, DATA, DATA_EXPORT, SYSTEM, SYSTEM_CONFIG, SYSTEM_LOG, MCP_SERVER, MCP_TOOL, MCP_RESOURCE, WALLET, WALLET_TRANSACTION` 等）与 `ActionType`（9 成员：`CREATE, READ, UPDATE, DELETE, LIST, EXECUTE, EXPORT, IMPORT, MANAGE`）三方逐成员一致，无差异。

---

## 4. 导出面差异（类型/函数/常量名单）

三方共有的导出（40 名）：`ResourceType, ActionType, Permission, PermissionDefinition, RoleDefinition, PermissionCheckResult, PermissionContext, SUPER_ADMIN_ROLE, ADMIN_ROLE, TEAM_LEADER_ROLE, DEVELOPER_ROLE, USER_ROLE, GUEST_ROLE, SYSTEM_ROLES, PermissionManager, permissionManager, UserWithRoles, hasPermission, hasAnyPermission, hasAllPermissions, canAccessResource, canExecuteAction, getUserMaxLevel, hasRoleLevel, PermissionDeniedError, ApiContext, PermissionMiddlewareOptions, createPermissionMiddleware, RequirePermission, RequireAnyPermission, RequireAllPermissions, RequireRoleLevel, createUserWithRoles, parsePermission, buildPermission, getPermissionDescription, isValidPermission, Permissions`。

| 导出名 | A | B | C | 说明 |
|---|---|---|---|---|
| `SYSTEM_PERMISSIONS` | ❌（内部） | ✅ | ✅ | A 若保留须补 `export`；现行外部代码无人从 A 导入它（T985 从 C 导入，见 §5） |
| `ResourceAccessRule` | ❌（仅内部 `type … = {…}`，含 eslint-disable 注释，未导出且字段被阉割） | ❌ | ✅（完整 `interface`，多 `ownerAccessRule?`、`publicAccess?`） | C 独有导出；全仓无消费方（仅定义处出现） |
| `PermissionCondition` | ❌ | ✅（`PermissionGate.tsx`） | ❌ | B 独有 |
| `PermissionGate / WithPermission / RoleLevelGate` | ❌ | ✅（`PermissionGate.tsx` 定义，**但 `index.ts` 未 re-export**，只能 deep import） | ❌ | B 独有且事实上不可达（见 §5） |
| `UsePermissionsReturn` | ❌ | ✅（`usePermissions.ts`） | ❌ | B 独有 |
| `usePermissions / usePermission / useAnyPermission / useAllPermissions / useRoleLevel` | ❌ | ✅（`usePermissions.ts`，内部 `from './index'` 循环导入） | ❌ | B 独有；仓内 UI 实际走 `stores/permission-store` 的 zustand hooks，文档也记载弃用方向（`ROADMAP_v1.5.0_COMPLETION_PLAN.md`：以 `usePermissionStore` 替换 `usePermissions()`） |
| `export * from './types' / './constants'` | —（单文件无需） | ✅ `index.ts` 末尾两行 | — | B barrel 转发方式 |

函数签名差异（仅签名形态，行为等价）：A/C 的 `createPermissionMiddleware(options: PermissionMiddlewareOptions)` + `(ctx: ApiContext, …)`；B 为内联对象类型 + `(ctx: { user: UserWithRoles }, …)`。其余判定函数（`hasPermission` 等 13 个）三方签名与实现一致（B 仅删注释）。

---

## 5. 实际引用方清单（`rg` 实测）

解析规则前提：`tsconfig.json` 的 `paths` 为 `@/* → ./src/*`（另有 `@/core/*`、`@/features/*`、`@/shared/*`，本任务相关仅 `@/*`）；`moduleResolution: bundler`。文件 `src/lib/permissions.ts` 与目录 `src/lib/permissions/index.ts` **同时存在**时，`@/lib/permissions` 按 bundler/Node 文件优先规则解析到**文件**（R252 §2 亦以此判定 A 生效）；目录版只有被 deep import（如 `@/lib/permissions/constants`）才可达，而 deep import 全仓零命中（见下）。Vitest 通过 `vitest.config.ts` 的 alias `@ → ./src` 同理。

### 5.1 指向 A（`@/lib/permissions`，解析到 `permissions.ts` 文件）—— 共 3 个生产文件 + 3 个测试文件

| 文件 | 行 | 导入内容 |
|---|---|---|
| `7zi-frontend/src/stores/permission-store.ts` | 33、503、512 | 值：`permissionManager, createUserWithRoles` 等判定面；`export { SYSTEM_ROLES }`；类型 re-export（`ResourceType, ActionType, Permission, PermissionDefinition, RoleDefinition, PermissionCheckResult, PermissionContext`）——注释自述「基于 `src/lib/permissions.ts`」 |
| `7zi-frontend/src/app/api/users/route.ts` | 18 | `UserWithRoles, createUserWithRoles, RequirePermission, RequireAnyPermission, RequireAllPermissions, RequireRoleLevel, ResourceType, ActionType, PermissionDeniedError` |
| `7zi-frontend/src/app/api/projects/route.ts` | 18 | `UserWithRoles, createUserWithRoles, RequirePermission, RequireRoleLevel, ResourceType, ActionType, PermissionDeniedError, PermissionContext, canAccessResource` |
| `7zi-frontend/src/lib/__tests__/t1023-permissions.test.ts` | 56 | `@/lib/permissions` 全量导入；文件头自述「被测实现：`src/lib/permissions.ts`（未修改）」 |
| `7zi-frontend/src/app/api/users/__tests__/route.test.ts` | 10、13–14、29、71 | `import { Permissions }` + `vi.mock('@/lib/permissions')` + 动态 `import('@/lib/permissions')` 取 `PermissionDeniedError` |
| `7zi-frontend/src/app/api/users/__tests__/[id].test.ts` | 15、23–24、40、83 | `import type { UserWithRoles }` + 同上 mock/动态导入 |

### 5.2 指向 A 的相对路径测试 —— 1 个文件

| 文件 | 行 | 说明 |
|---|---|---|
| `7zi-frontend/src/lib/__tests__/permissions.test.ts` | 34 | `from '../permissions'`（即 `src/lib/permissions.ts`）；导入约 30 个符号并直测 `Permissions.USER_READ` 等 |

### 5.3 指向 C（features 副本）—— 2 处

| 文件 | 行 | 说明 |
|---|---|---|
| `7zi-frontend/src/features/auth/index.ts` | 22 | `export * from './lib/permissions'`（barrel 再导出；注意与同 barrel 从 `./lib/auth` 显式导出的 `hasPermission/hasAnyPermission/hasAllPermissions` 同名——显式导出在 TS 中优先，但此同名共存本身是混淆源；且无人经 `@/features/auth` 导入，`rg "from '@/features/auth'"` 零命中） |
| `7zi-frontend/src/features/auth/__tests__/T985-auth-feature.test.ts` | 41–72、386–410、811–825 | `from '../lib/permissions'` 直测 C；导入 `SYSTEM_PERMISSIONS`（仅 C 导出的符号），断言：清单长度>0 且 id 唯一、超管条数=清单条数、开发者等级 40 等；并记录清单怪癖（`system:*`/`mcp:*` 在枚举校验下不通过） |

### 5.4 指向 B（目录版）—— 零引用（实测）

- `rg "lib/permissions/"` 在 B 目录自身之外：**零命中**（无任何 `@/lib/permissions/index|constants|types|usePermissions|PermissionGate` 深导入）。
- `PermissionGate / usePermissions / useAnyPermission / useAllPermissions / useRoleLevel`：在 B 目录之外（`--glob '!**/permissions/**'`）**零命中**（仅 `ROADMAP` 文档提及计划）。
- B 内部引用仅：`index.ts → ./types, ./constants, ../auth`；`constants.ts → ./types`；`types.ts → ../auth`；`usePermissions.ts → ./index`（循环）、`@/stores/auth-store`、`../auth`；`PermissionGate.tsx → ./usePermissions`。

### 5.5 附带发现（非三副本文件本身，收敛时须一并注意）

- `src/lib/auth.ts`（124、141 行）与 `src/features/auth/lib/auth.ts`（114、126 行）各有一套同名 `hasPermission(user: User, permissions)`——与权限模块的 `hasPermission(user: UserWithRoles, permission)` 同名不同签名，是第四处潜在混淆面，本报告仅提示，不在本任务范围。
- `src/contexts/PermissionContext/` 是另一套上下文权限实现（自有 `Permission` 枚举体系），与三副本无关，引用扫描中未与之混淆。

---

## 6. 关键差异计数（对账结论：差异共 10 项）

按「谁有谁无 / 值不一致」逐项计（同一根因多处表现合并计数在括号内注明）：

1. **C 缺 `team:read`（系统权限清单）** — §2 第 10 条。
2. **C 缺 `project:read`（系统权限清单）** — §2 第 12 条。
3. **C 超管权限派生自残缺清单** → 实际 17 条而非 19 条（根因 = 第 1、2 项）。
4. **C 开发者角色多 `project:create`+`project:update`、少 `project:read`**，描述同步漂移（安全语义） — §3.2。
5. **A/C 的 `Permissions` 对象缺 `TEAM_READ`、`PROJECT_READ` 两键**（B 有） — §3.1（两键合一根因，计 1 项内的 2 个键位差异）。
6. **A 未导出 `SYSTEM_PERMISSIONS`**，B/C 已导出 — §4。
7. **`ResourceAccessRule` 仅 C 导出完整版**，A 仅内部残缺类型，B 无 — §4。
8. **B 独有 Hook 面 6 符号**（`usePermissions, usePermission, useAnyPermission, useAllPermissions, useRoleLevel, UsePermissionsReturn`）+ **Gate 面 4 符号**（`PermissionGate, WithPermission, RoleLevelGate, PermissionCondition`），A/C 均无；且 B barrel 未转发它们，实际不可达 — §4。
9. **`createPermissionMiddleware` 签名形态分叉**：A/C 用具名接口，B 内联对象 — §4（行为等价，shim 合并后以 A 为准）。
10. **B 常量无类型标注**（`SYSTEM_PERMISSIONS`、六角色裸字面量）vs A/C 具名标注 — §1（类型安全面差异，合并后以 A 为准）。

另：A 与 C 格式化层面的唯一其余差异是 C 多了分段注释与 `team:manage` 描述文案，无语义影响，不单列计数。

净结论：**权限字符串全集三方一致（19 种）；漂移集中在「清单登记（C 缺 2 条）、对象键（A/C 缺 2 键）、开发者角色授权（C 多写少读）、超管派生（C）」四处**，恰对应 R252 所警示的「改一处漏三处」模式。

---

## 7. 收敛建议（保留哪一版 / shim 写法 / 测试更新 / 风险与工作量）

> 以下为建议方案，本任务未执行任何合并、删除或代码修改，合并须单独审批排期。

### 7.1 权威版选择：保留 A（`src/lib/permissions.ts`），理由

1. 实际生效：全部 6 个引用文件（3 生产 + 3 测试，均在 §5.1/§5.2）都经 `@/lib/permissions` 或 `../permissions` 解析到 A；切到 B 需同时处理文件/目录解析冲突（先删文件才能让目录被解析到，爆炸半径大），切到 C 则要改 3 个生产文件的导入路径并引入 features 层依赖 lib 的反向依赖，收益为零。
2. 内容最全者是 B 与 A 并集：B 的 `Permissions`（19 键）与 A 的完整注释/具名接口签名互补；C 的两处漂移（缺条目、开发者多权）是错误一侧，不应作为基底。
3. B 的独有 API（Hooks/Gates）零消费且文档已规划以 `stores/permission-store` 取代，保留成本大于价值；若将来需要，应从 A 重新长出来并接入 permission-store，而不是为它保留第二张权限表。

### 7.2 具体收敛步骤（建议顺序，每步可独立验证）

**第 0 步（前置校验，0.5h）**：跑现有三套直测基线并记录结果——`src/lib/__tests__/permissions.test.ts`、`src/lib/__tests__/t1023-permissions.test.ts`、`src/features/auth/__tests__/T985-auth-feature.test.ts`，以及 `app/api/users/__tests__/route.test.ts`、`app/api/users/__tests__/[id].test.ts` 的 mock 兼容性；确认全仓 `tsc --noEmit` 当前状态（文件+目录并存时 TS 是否报错/警告须实测，双份 `Permission` 类型同名导出在同一编译单元中是否已触发问题）。

**第 1 步（补齐 A 的导出面，纯增量，~0.5h）**：

- 给 A 的 `SYSTEM_PERMISSIONS` 加 `export`（19 条全集已在内，无需改条目）；
- 给 A 的 `Permissions` 补 `TEAM_READ: 'team:read'`、`PROJECT_READ: 'project:read'` 两键（与 B 对齐，纯增量）；
- （可选）在 A 中补导出 C 版完整的 `ResourceAccessRule` 接口（多两可选字段）或删除该残留的内部类型——全仓零消费，二选一即可，建议补完整版以减少 C shim 的导出缺口；
- A 的开发者条目以现行值（`project:read, data:export, mcp:execute`）为准，无需改动——**明确判定 C 版多出的 `project:create/project:update` 为漂移错误，丢弃**。

**第 2 步（C 改 shim，~0.5h）**：`src/features/auth/lib/permissions.ts` 全文替换为转发（保留文件路径以不动 `index.ts` 与 T985 的导入路径）：

```ts
export * from '@/lib/permissions'
```

注意：features barrel（`features/auth/index.ts:22`）同时从 `./lib/auth` 显式导出同名 `hasPermission` 等——显式优先规则不变，行为无变化；但该同名共存应在 shim 落地时留注释提示，后续可另行清理。另注意 C 原 `import { User } from './auth'`（features auth 副本）与 A 的 `import { User } from './auth'`（lib/auth）同名不同源，shim 后统一走 A 的 `User` 类型，T985 的 mock user 构造须核对字段兼容（T985 头部注释称两者「均为纯函数」，风险可控）。

**第 3 步（B 目录处置，~0.5h，二选一）**：

- **推荐：直接删除** `src/lib/permissions/` 五个文件。理由：零引用、hook/gate 不可达（barrel 未转发）、文档已转向 permission-store。删除同时消除「文件 vs 目录」解析歧义，是本项的核心收益。
- 备选（若团队坚持保留深导入面）：`index.ts` 改为 `export * from '../permissions'` 一行 shim，其余四文件删除；但只要目录与文件并存，解析规则的脆弱性仍在，不如删净。**不建议**以 B 为权威反向删 A（见 §7.1）。

**第 4 步（测试同步，见 §7.3）+ 全量回归**：跑 §7.3 清单内 5 个测试文件 + `stores/permission-store` 相关引用方编译；并新增一条一致性断言（建议落入 `t1023-permissions.test.ts` 旁或与之并列）：`SYSTEM_PERMISSIONS.length === 19 && SUPER_ADMIN_ROLE.permissions.length === 19 && Permissions.PROJECT_READ === 'project:read'`，把本次对账结论钉成回归测试，防止再漂移。

### 7.3 需同步更新的测试文件清单

| 文件 | 需改点 | 原因 |
|---|---|---|
| `7zi-frontend/src/features/auth/__tests__/T985-auth-feature.test.ts` | ①导入路径可不变（shim 后仍可达），但断言须按 A 的真实值修订：清单条数 17→**19**、超管条数随之 19（现断言为相对 `SYSTEM_PERMISSIONS.length`，自动适配，但须补显式 19）；②涉及开发者角色的断言（等级/权限集合，见 386–410 行附近）按 A 值修订——注意 C 版开发者多权断言若存在将被推翻，逐条核对；③816 行自述的「清单不自洽」怪癖注释应删除/改写（shim 后清单自洽） | C→A 语义切换的主战场 |
| `7zi-frontend/src/lib/__tests__/t1023-permissions.test.ts` | 基本不动：其断言本就以 A 为准（超管 19 条、`DEVELOPER_ROLE = ['project:read','data:export','mcp:execute']`，136 行）。仅建议新增 §7.2 第 4 步的一致性断言；并可解除文件内 122 行注释里对内部清单的含糊表述（A 补导出后可直接导入校验） | 已与 A 对齐，仅加固 |
| `7zi-frontend/src/lib/__tests__/permissions.test.ts` | 不动（相对导入 A）。A 补 `Permissions` 两键后可增补两行键值断言（可选） | 已与 A 对齐 |
| `7zi-frontend/src/app/api/users/__tests__/route.test.ts` | 不动（mock 的是 `@/lib/permissions` 别名，shim/保留 A 均兼容）；仅回归确认 | 别名不变 |
| `7zi-frontend/src/app/api/users/__tests__/[id].test.ts` | 同上，不动，仅回归确认 | 别名不变 |

（`stores/permission-store.ts`、`app/api/users/route.ts`、`app/api/projects/route.ts` 为生产引用，A 保留时零改动，仅需编译验证；A 补导出的 `SYSTEM_PERMISSIONS` 与 permission-store 现无耦合。）

### 7.4 风险与工作量评估

| 项 | 评估 |
|---|---|
| 工作量 | 约 **0.5–1 人日**：第 1 步 0.5h + 第 2 步 0.5h + 第 3 步 0.5h + 第 4 步测试修订与全量回归 2–4h（含基线比对）。无生产代码逻辑改动，若仅走「保留 A + C shim + 删 B」路径，不需要改任何业务调用方 |
| 主要风险 1（中） | T985 里针对 C 版漂移值（开发者多权、清单 17 条）的断言会在 shim 后失败——须逐条按 A 值修订并人工确认每条是「漂移错误」而非「预期行为变更」；尤其开发者权限属安全语义，修订前应由权限负责人确认以 A（只读）为准 |
| 主要风险 2（中） | 删除 B 目录后若存在未被 `rg` 捕捉的动态解析（如字符串拼接路径、外部包深引用），会运行时报错。缓解：删除前再做一轮全仓（含 `tests/`、`e2e/`、构建配置）`rg "lib/permissions/"` 与 `rg "permissions/(index|constants|types|usePermissions|PermissionGate)"` 双查，并先以「改名隔离目录 → 跑全量测试 → 再删」的方式灰度 |
| 主要风险 3（低） | 文件/目录并存期 TS 解析到的是文件还是同名目录实现，依 bundler 规则为文件优先，但不同工具链（tsc / vitest / Next）行为须实测确认；第 1 步补导出 `SYSTEM_PERMISSIONS` 后可加一条断言间接验证解析目标 |
| 主要风险 4（低） | features barrel 同名导出（`hasPermission` 两份）是既存隐患，shim 不新增也不消除此风险，建议在收敛提交信息中标注，后续另立清理任务 |
| 回滚 | C shim 与删 B 均可通过 `git revert` 恢复；A 的补导出是纯增量，回滚无影响 |

---

## 8. 附件：对账方法与证据索引（便于复核）

- 权限字符串全集：三文件正则 `['"]([a-z][a-z0-9_]*:[a-z][a-z0-9_\-]*)['"]` 去重，A/B/C 均为 19 种，逐条见 §2 表。
- `SYSTEM_PERMISSIONS` 条目数：A=19（未导出）、B（`constants.ts`）=19（导出）、C=17（导出，缺 `team:read`/`project:read`）——按 `id:` 字段计数并与角色表交叉核对（C 的 `USER_ROLE` 引用了清单外权限）。
- `Permissions` 对象：A=17 键、B=19 键、C=17 键，键值逐项见 §3.1（B 多 `TEAM_READ/PROJECT_READ`）。
- 角色权限集合：正则按角色块提取 `level` 与引号权限串，六角色逐项见 §3.2（唯一语义分叉为 C 开发者与 C 超管派生）。
- 核心逻辑等价性：A 与 C 的 `PermissionManager` 起始段至 `Permissions` 前空白归一化后完全一致；B 的同段仅注释删减与签名内联，语义一致。
- 引用检索：`rg -n "@/lib/permissions" src/`（6 文件）、`rg -n "from '../permissions'"`（1 文件）、`rg -n "lib/permissions/"`（目录外零命中）、`rg -n "PermissionGate|usePermissions"`（目录外零命中，仅文档提及）、`rg -n "SYSTEM_PERMISSIONS" src/`（仅 T985 与三副本自身）、`Permissions.(USER_|TEAM_|…)` 用法（仅测试文件 3 处）。
- 本报告仅新建此文件，未运行测试、未改源码、未 commit/push（遵任务纪律）。

---

**一句话结论**：保留 A 为唯一权威（补导出 `SYSTEM_PERMISSIONS` 与 `Permissions` 两键），C 改一行 shim（丢弃其开发者多权与缺条目两处漂移），B 目录删除（零引用）；关键差异 10 项，收敛约 0.5–1 人日，须同步修订以 T985 为首的测试清单（见 §7.3）。
