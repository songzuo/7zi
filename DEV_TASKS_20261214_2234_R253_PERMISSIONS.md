# R253 权限模块三副本只读对账（P0 后续）

- 日期：2026-12-14（Asia/Shanghai）
- 工作区：`/root/.openclaw/workspace`
- 铁律遵守：严格只读。未修改任何源码/测试/文档；未 `git commit/push/reset/clean`；未删文件；未跑格式化/生成。`tsc --traceResolution` 仅更新被 `.gitignore:170 *.tsbuildinfo` 忽略的 `7zi-frontend/tsconfig.tsbuildinfo`（`git check-ignore` 已验，`git status` 无该文件条目），仓库源码零改动。本报告为唯一新增文件。
- 前置：已读 `AGENTS.md` 与 `DEV_TASKS_20261214_2213_R252_OPT.md` P0 节（权限三副本问题、未改动的理由与后续「逐条对账→只留一版→其余 shim→SYSTEM_PERMISSIONS 一致性测试」）。
- 结论一句话：**实际生效版 A 与目录版 B 的权限表/纯函数逻辑基本同源（19 条权限、6 角色逐条一致）；真正的漂移在 C 版（`features/auth`）：少 2 条系统权限定义、开发者角色权限被放宽、超级管理员改为派生——若将来有人从 C 切流量或以 C 为准改生产，将产生误拒/越权。B 目录版四文件无任何外部引用（含其独有的 hooks/组件），属死代码面。**

---

## 1. 对账对象：文件、行数、实际执行的命令

| 代号 | 路径（相对仓根） | 行数 | MD5（节选） | git 追踪 |
|---|---|---:|---|---|
| **A（实际生效）** | `7zi-frontend/src/lib/permissions.ts` | 962 | `9749060b…` | ✅ |
| B-1 | `7zi-frontend/src/lib/permissions/index.ts` | 453 | `a9b012be…` | ✅ |
| B-2 | `7zi-frontend/src/lib/permissions/constants.ts` | 330 | `8c6a48cb…` | ✅ |
| B-3 | `7zi-frontend/src/lib/permissions/types.ts` | 140 | `71faa950…` | ✅ |
| B-4 | `7zi-frontend/src/lib/permissions/usePermissions.ts` | 170 | `b2cf1f98…` | ✅ |
| B-5 | `7zi-frontend/src/lib/permissions/PermissionGate.tsx` | 178 | `bc7a7752…` | ✅ |
| B 合计 | 上 5 文件 | 1271（核心三件套 923 与 A 同面） | — | — |
| C | `7zi-frontend/src/features/auth/lib/permissions.ts` | 942 | `afd42084…` | ✅ |

合计三副本 3175 行（`wc -l`）。R252 报告称 B 为 1093 行（453+330+140+170，未含 `PermissionGate.tsx` 178 行）；本次补计后 B 共 **1271 行**，其中 `usePermissions.ts`+`PermissionGate.tsx`（348 行）仅存在于 B。

### 1.1 导出符号清单（`rg "^export "`，人工分类交叉验证）

**A（29 个导出）：**
- 枚举 2：`ResourceType`（17 成员）、`ActionType`（9 成员）
- 类型 8：`Permission`(=`string`)、`PermissionDefinition`、`RoleDefinition`、`PermissionCheckResult`、`PermissionContext`、`UserWithRoles`、`ApiContext`、`PermissionMiddlewareOptions`
- 常量 9：`SUPER_ADMIN_ROLE`、`ADMIN_ROLE`、`TEAM_LEADER_ROLE`、`DEVELOPER_ROLE`、`USER_ROLE`、`GUEST_ROLE`、`SYSTEM_ROLES`、`permissionManager`、`Permissions`
- 类 2：`PermissionManager`、`PermissionDeniedError`
- 函数 10：`hasPermission`/`hasAnyPermission`/`hasAllPermissions`/`canAccessResource`/`canExecuteAction`/`getUserMaxLevel`/`hasRoleLevel`/`createPermissionMiddleware`/`RequirePermission`/`RequireAnyPermission`/`RequireAllPermissions`/`RequireRoleLevel`/`createUserWithRoles`/`parsePermission`/`buildPermission`/`getPermissionDescription`/`isValidPermission`（实为 17 个函数导出，含上述；以 rg 原始行号 −20/57/72/77/89/108/118/293/325/350/370/382/394/406/422/538/547/555/569/576/583/624/650/661/672/686/693/703/737/777/815/849/878/893/904/911/919/933 为准）
- 非导出：内部 `const SYSTEM_PERMISSIONS`（131 行，**不导出**）、内部死类型 `type ResourceAccessRule`（101–102 行，注释明示 reserved、带 eslint-disable）

**B（按文件）：**
- `types.ts`（10）：`ResourceType`/`ActionType`/`Permission`/`PermissionDefinition`/`RoleDefinition`/`PermissionCheckResult`/`PermissionContext`/`UserWithRoles`/`ApiContext`/`PermissionMiddlewareOptions` — 与 A 类型面一致，**无 `ResourceAccessRule`**
- `constants.ts`（9）：`SYSTEM_PERMISSIONS`（**导出**）、6 角色常量、`SYSTEM_ROLES`、`Permissions` — 角色常量无 `: RoleDefinition` 标注（靠 `index.ts` 的 import 类型约束）
- `index.ts`（19 本地 + 2 星导出）：`PermissionManager`/`permissionManager`/全部纯函数（与 A/C 逐个同名，19/19 交集已验）+ `export * from './types'`、`export * from './constants'`。**不**再导出 `./usePermissions`、`./PermissionGate`
- `usePermissions.ts`（5，B 独有）：`UsePermissionsReturn`、`usePermissions`、`usePermission`、`useAnyPermission`、`useAllPermissions`、`useRoleLevel` — 依赖 `@/stores/auth-store` 与 `./index` 的纯函数
- `PermissionGate.tsx`（4，B 独有）：`PermissionCondition`、`PermissionGate`、`WithPermission`、`RoleLevelGate` — 依赖 `./usePermissions`

**C（与 A 高度同构，32 导出行）：**
- 与 A 相同的枚举/类型/类/函数全集，另**多**：导出 `SYSTEM_PERMISSIONS`（136 行）、导出 `ResourceAccessRule` 接口（101 行，含 `ownerAccessRule?`、`publicAccess?` 两可选字段）
- `A∩C` 函数/类无缺失（脚本验：A 的 19 个函数/类在 C 中全部存在）

### 1.2 通配/默认拒绝语义（三版一致）

- `rg "'\*'"|"*:*"|wildcard` 在 A/B/C 全部**零命中**：无 `*` 通配、无 `resource:*` 模式。
- `hasPermission(user, p)` = 任一角色 `permissions.includes(p)`，无命中返回 `false`（默认拒绝）；`hasAny`/`hasAll` 为其 fold。未知用户/空角色 → `false`/`[]`。
- `canAccessResource` 先查权限、再查所有权（非所有者一律拒绝，`missingPermissions: []` 为 A/B/C 共同怪癖，t1023 已如实断言）；`isValidPermission` 只验 `resource:action` 拼法是否落在 `ResourceType`/`ActionType` 枚举内，不查 `SYSTEM_PERMISSIONS` 表——故 `project:read` 在 C 中「合法但不在表」（见 §2）。

---

## 2. 权限表逐条差异矩阵

### 2.1 `SYSTEM_PERMISSIONS`（19 vs 19 vs 17）

脚本提取每版 `SYSTEM_PERMISSIONS` 区段内全部 `'resource:action'` 字符串（A/B 各 19 条唯一、C 17 条）：

| 权限 id | A `lib/permissions.ts` | B `constants.ts` | C `features/auth` | 备注 |
|---|:---:|:---:|:---:|---|
| user:read / create / update / delete / list | ✅×5 | ✅×5 | ✅×5 | |
| team:create / update / delete / manage | ✅ | ✅ | ✅ | |
| **team:read** | ✅（85 行区段） | ✅ | **❌ 缺失** | C 无定义，但 C 的 USER/SUPER_ADMIN 角色仍引用 `team:read`（见 §2.2）→ 表内自相矛盾 |
| project:create / update / delete | ✅ | ✅ | ✅ | |
| **project:read** | ✅ | ✅ | **❌ 缺失** | C 的 DEVELOPER 改走 create/update（§2.2）；GUEST/USER 仍引用 → 同上矛盾 |
| data:export / import | ✅ | ✅ | ✅ | |
| system:config / log | ✅ | ✅ | ✅ | |
| mcp:execute | ✅ | ✅ | ✅ | |

- A 的 `SYSTEM_PERMISSIONS` 是**未导出**的内部常量（131 行 `const`）；B/C **导出**同名常量。外部代码若 `import { SYSTEM_PERMISSIONS } from '@/lib/permissions'` 在 A 下会编译失败（这正是 C 版 T985 测试能 import、B 版能 import，而 t1023 对 A 只测 `SUPER_ADMIN_ROLE` 条数的原因）。
- 仅文字差异：C 的 `team:manage` 描述为「完全管理团队（包括成员管理）」，A/B 为「完全管理团队」；C 多分组注释（`// 用户管理` 等），无行为影响。

### 2.2 角色-权限映射（`SYSTEM_ROLES`：6 角色，level 100/80/60/40/20/10 三版一致）

| 角色 (id, level) | A | B | C | 差异 |
|---|---|---|---|---|
| SUPER_ADMIN (super_admin, 100) | 19 条字面数组 | 同 A 字面数组 | `SYSTEM_PERMISSIONS.map(p=>p.id)`（派生，仅 17 条） | **C 实际_permissions 缩水 2 条**（`project:read`/`team:read` 不在派生集内）→ 若以 C 为运行版，超级管理员反而没有读权限（误拒）；但缩水值仍「等于其表长」，T985 的派生断言测不出来 |
| ADMIN (admin, 80) | 12 条：user:read/list/update、team:create/update/manage、project:create/update/delete、data:export、system:log、mcp:execute | 同 A | 同 A | 三版一致（注意：无 user:create/delete、无 system:config——「管理大部分但不能改系统配置」） |
| TEAM_LEADER (team_leader, 60) | 7 条：team:update/manage、project:create/update/delete、data:export、mcp:execute | 同 A | 同 A | 一致。注意三版均**无** `project:read`/`team:read`/`user:read`（t1023:134 已断言） |
| **DEVELOPER (developer, 40)** | `['project:read','data:export','mcp:execute']`，描述「可以查看项目」 | 同 A | `['project:create','project:update','data:export','mcp:execute']`，描述「可以创建和编辑项目」 | 🔴 **安全相关漂移**：C 版开发者获得 create/update 且**失去 read**。从 A 切到 C = 开发者越权（写）+ 误拒（读）双向错位 |
| USER (user, 20) | `user:read, project:read, team:read` | 同 A | 同 A | 一致；但在 C 版这两条 read 权限不在其 `SYSTEM_PERMISSIONS` 表内 |
| GUEST (guest, 10) | `project:read` | 同 A | 同 A | 同上：C 表缺 `project:read` 定义 |

- `SYSTEM_ROLES` 数组顺序三版一致：`[SUPER_ADMIN, ADMIN, TEAM_LEADER, DEVELOPER, USER, GUEST]`（T985/t1023 均断言此序与 level 递减）。
- A 与 B 之间除「导出与否」外**角色表零漂移**：B 的 `SUPER_ADMIN_ROLE.permissions` 字面数组与 A 逐项相同（含 `as Permission[]`）。A↔C 的 `diff` 为 87 行变更行（统一 diff 146 行），核心即上表 + `ResourceAccessRule` + i18n 注释，**其余纯函数逻辑零差异**（§2.3）。

### 2.3 纯函数逻辑（`hasPermission` 等）

| 函数 | A | B (`index.ts`) | C | 判定 |
|---|---|---|---|---|
| `hasPermission`/`hasAnyPermission`/`hasAllPermissions` | includes 循环 | 同（仅注释精简） | 同 A | ✅ 逻辑一致（脚本逐字比对已验） |
| `canAccessResource` | 权限→所有权→放行 | 同（所有权失败时 `missingPermissions:[]` 同怪癖） | 同 A | ✅ |
| `canExecuteAction`/`getUserMaxLevel`/`hasRoleLevel` | — | 同 | 同 | ✅ |
| `parsePermission`/`buildPermission`/`getPermissionDescription`/`isValidPermission` | 查内部 `SYSTEM_PERMISSIONS` | 查导出版 `SYSTEM_PERMISSIONS`（B 表= A 表的 19 条，故结果一致） | 查 C 表（17 条）→ `getPermissionDescription('project:read')` 在 C 回落到字符串 `'project:read'` 本身，在 A/B 返回「读取项目」 | ⚠️ 仅描述回落差异，无拒绝/放行变化；但说明 C 表缺条目会静默降级 |
| `PermissionManager`（getAll*/getRoleById/getPermissionsByRole/addCustom*/updateCustomRole/delete*） | 9 方法 | 同 9 方法 | 同 A | ✅（`addCustomRole` 对不存在权限抛错行为三版一致，t1023 已断言） |
| `createPermissionMiddleware` | `(options: PermissionMiddlewareOptions, ctx: ApiContext)` | 内联选项对象类型 + `{user}` 上下文 | 同 A | ⚠️ 仅**类型**差异（B 结构等价，运行时同） |
| `RequirePermission`/`RequireAnyPermission`/`RequireAllPermissions`/`RequireRoleLevel`（装饰器族） | `(ctx,next)` 形式 | 同 | 同 | ✅ |
| `createUserWithRoles` | — | 同 | 同 | ✅ |

`ResourceAccessRule`：A 为未导出死类型（`type … = {resourceType; requiredPermissions}` + reserved 注释）；B **不存在**该类型；C 为导出接口（多 `ownerAccessRule?`/`publicAccess?`）。三版中该类型**均无运行时引用**（grep 仅定义处），纯类型面差异。

### 2.4 `Permissions` 快捷常量对象的漂移（易漏、且有现行受害者）

- A 与 C 的 `Permissions`：17 键（无 `PROJECT_READ`/`TEAM_READ`）。
- B 的 `Permissions`：19 键（多 `TEAM_READ: 'team:read'`、`PROJECT_READ: 'project:read'`， constants.ts:309/316）。
- `stores/permission-store.ts:514` 的自维护 `Permissions` 常量与 A/C 一致（17 键，无两条 READ）。
- 生产代码中 `Permissions.PROJECT_READ`/`TEAM_READ` **零使用**（rg 全仓仅定义处命中），故该漂移目前仅为导出面不一致——但 B 版多出的两键正是 C 版 `SYSTEM_PERMISSIONS` 缺失、A 版内部表却有的两条，呈「三边各缺一角」。

---

## 3. 引用图与别名解析结论

### 3.1 别名解析（Bundler 模式，硬证据）

`7zi-frontend/tsconfig.json`：`"moduleResolution": "bundler"`，`"baseUrl": "."`，`"paths": { "@/*": ["./src/*"], … }`。

对全量 `npx tsc --noEmit --traceResolution` 输出过滤 `@/lib/permissions` 的结果（已跑，输出近 7 万行，截取关键段）：

```
Resolving module '@/lib/permissions' from '…/src/app/api/projects/route.ts'.
'paths' option is specified … matched pattern '@/*'.
Trying substitution './src/*', candidate … './src/lib/permissions'.
Loading module as file / folder, candidate … '…/src/lib/permissions'.
File '…/src/lib/permissions.ts' exists - use it as a name resolution result.
======== Module name '@/lib/permissions' was successfully resolved to
         '…/src/lib/permissions.ts'. ========
```

同段在 `app/api/users/route.ts`、`stores/permission-store.ts`、`t1023-permissions.test.ts`、users 测试中重复出现，结论一致：**同名 `permissions.ts` 文件在 Bundler 解析中优先于 `permissions/` 目录**（先试文件扩展名命中即止），故 `@/lib/permissions` → **A**。目录版 B 只有被显式写成子路径（如 `@/lib/permissions/constants` 或相对 `./permissions/index`）时才会被解析——而这种写法全仓零命中（§3.2）。

C 的解析路径独立：`features/auth/index.ts:22 export * from './lib/permissions'` 与 T985 的 `from '../lib/permissions'` 均命中 `features/auth/lib/permissions.ts`（traceResolution:59625/59790 已验）。

### 3.2 引用图

**生产引用（全部指向 A）：**
- `src/stores/permission-store.ts:33`（import 纯函数/类型/`permissionManager`/`createUserWithRoles`）、`:503` 再导出 `SYSTEM_ROLES`、`:512` 再导出 6 类型；且 store 顶部注释自述「基于 `src/lib/permissions.ts` 中的 RBAC 系统」。该 store 经 `src/stores/index.ts:17,23,24,32` 对外再导出。
- `src/app/api/users/route.ts:18`（`RequirePermission`/`RequireAnyPermission`/`RequireAllPermissions`/`RequireRoleLevel`/`ResourceType`/`ActionType`/`PermissionDeniedError`/`createUserWithRoles`）
- `src/app/api/projects/route.ts:18`（含 `canAccessResource`、`PermissionContext`）
- 共 **8 处** `from '@/lib/permissions'` 精确 import（生产 3 文件、含 store 的 2 处再导出行）。

**测试引用（同样指向 A）：**
- `src/lib/__tests__/t1023-permissions.test.ts:56`（对 A 的直测：19 条权限计数、DEVELOPER 断言 `['project:read','data:export','mcp:execute']`（136 行）、GUEST `['project:read']` 等 —— 与 A 完全对齐）
- `src/app/api/users/__tests__/route.test.ts:10,13,14`、`[id].test.ts:15,23,24`（`vi.mock('@/lib/permissions')` + `importActual` 取 `PermissionDeniedError`/`Permissions`）
- 另有相对引用命中的旁证：`src/lib/__tests__/permissions.test.ts` 的 `../permissions` 同样解析到 A（traceResolution:64958）。

**B 目录版（零外部引用）：**
- `rg "lib/permissions/(index|constants|types|usePermissions|PermissionGate)"` 及 `from '@/lib/permissions/'` 在 `src` 内零命中（目录内部自引用除外：`index.ts` 引 `./types`/`./constants`，`usePermissions.ts` 引 `./index`，`PermissionGate.tsx` 引 `./usePermissions`）。
- `usePermissions`/`PermissionGate`/`WithPermission`/`RoleLevelGate` 在目录之外亦零引用（全仓 grep 仅定义文件与自引）。

**C 版（仅 feature barrel + 自测，生产零直引）：**
- `src/features/auth/index.ts:22 export * from './lib/permissions'`（barrel 再导出，含其 `Permission` 类型与 `lib/auth` 的同名类型冲突处理注释）
- `src/features/auth/__tests__/T985-auth-feature.test.ts:72 from '../lib/permissions'`（该测试自洽：断言 `SUPER_ADMIN_ROLE.permissions.length === SYSTEM_PERMISSIONS.length`、DEVELOPER level=40 等，未断言 C 的开发者权限集合，故 C 的漂移从未被测试逮住）
- 全仓无文件 import `@/features/auth`（rg 两轮零命中），即 C 目前**无任何生产流量**；但 barrel 导出面存在，一旦有人从 barrel 引权限即静默命中 C 的漂移表。

**旁系权限面（仅梳理，不扩审）：**
- `lib/auth.ts` 与 `features/auth/lib/auth.ts` 各有同名的 `UserRole` 枚举（ADMIN/USER/GUEST）及 `hasPermission(User, Permission)`/`getDefaultPermissions`（基于角色枚举的粗粒度判定，与 RBAC 的 `RoleDefinition` 两套并行；T985 同时测了两者并用别名 `hasRbacPermission` 区分命名冲突）。
- `contexts/PermissionContext/` 是第四套独立实现（自有 `Role`/`Permission` 枚举与 `checkPermission` 等），不 import 前三版。本报告仅登记其存在，不做对账。

---

## 4. 漂移风险分级

| 级别 | 项 | 影响面 |
|---|---|---|
| 🔴 **安全相关（越权）** | C 版 `DEVELOPER_ROLE`：`project:create/project:update`（A/B 为 `project:read`） | 以 C 为运行时后开发者可写。本层目前无生产引用（仅 barrel/自测），风险为**潜伏**：将来「收敛到 features/auth」或误引 barrel 即触发。收敛时必须以 A/B 的开发者权限为准，C 的 create/update 若为产品意图须单独走评审，不得默认保留 |
| 🔴 **安全相关（误拒）** | C 版 `SYSTEM_PERMISSIONS` 缺 `project:read`、`team:read`；C 的 `SUPER_ADMIN_ROLE` 派生自该表 → 17 条 | 以 C 为运行时，超级管理员缺两条读权限；USER/GUEST 引用表外权限 → `getPermissionDescription` 回落、`addCustomRole` 一致性校验可能抛错（自洽破坏）。`isValidPermission` 不查表，故拼写合法的 `project:read` 在 C 仍「valid」但不在表，制造假信号 |
| 🟠 **一致性风险** | `Permissions` 常量 17 键（A/C/store）vs 19 键（B）；`SYSTEM_PERMISSIONS` 导出性（A 不导出、B/C 导出） | 同名 symbol 在不同入口可用性不同；`import { SYSTEM_PERMISSIONS } from '@/lib/permissions'` 在 A 下编译失败、若将来删除 A 文件改走目录版则突然可用。属「可被误改行为」面，非现行错误 |
| 🟡 **类型面差异** | `ResourceAccessRule`（A 死类型 / B 无 / C 导出接口）；B 角色常量无类型标注；B `createPermissionMiddleware` 内联选项类型 | 不改变运行时判定；但 C 的 `publicAccess?` 字段是**未实现的授权设想**，易被后来者误当作已支持语义 |
| ⚪ **疑似死代码** | B 全部 5 文件（1271 行；核心三件套 923 行与 A 同逻辑冗余，`usePermissions`/`PermissionGate` 348 行无外部消费者）；A 的 `ResourceAccessRule` 死类型；`Permissions.PROJECT_READ/TEAM_READ`（仅 B 定义处）从未被生产使用；C 版在无 barrel 引用的前提下整体亦为死面（仅供 T985） | 维护成本与误引面：新人/工具易改到死副本而误以为生效 |

无通配符语义是三版共同的安全基线（默认拒绝）——这点建议在收敛测试中钉死，防止将来有人引入 `*`。

---

## 5. 推荐收敛路径（只建议，本任务不实施）

### 5.1 主版与顺序

1. **保留主版：A（`src/lib/permissions.ts`）**。理由：是现行唯一生效路径（生产 3 文件 + t1023 + users 测试全锁定于它，traceResolution 已验）；其权限表（19 条）与 B 核心版逐条一致；开发者角色为只读最小权限，与「最小权限」原则一致。C 的开发者改动（create/update）若有产品依据，应作为独立变更评审，而非对账顺带保留。
2. **B 目录版 → 先改 shim、再评估删除**：step1 把 `lib/permissions/index.ts` 内容替换为 `export * from '../permissions'` 式再导出 shim（保持 B 的子路径入口可用性，消除双逻辑面），`constants.ts`/`types.ts` 保留文件但改为再导出 A 的对应导出；`usePermissions.ts`/`PermissionGate.tsx` 若产品确认无近期 UI 接入计划，标记 deprecated 后随 shim 一并下线（删除前全仓复核引用）。注意：删除 A 文件而仅留目录版**不可**——`@/lib/permissions` 的解析目标会静默切换到 B，必须在同一变更内同步切换全部 import 站点并重跑回归。
3. **C 版 → 改为再导出 A + 保留 feature 命名空间**：`features/auth/lib/permissions.ts` 替换为 `export * from '@/lib/permissions'` 及必要的显式 `SYSTEM_PERMISSIONS` 导出面（A 需先以受控方式导出内部表，见 §5.2 第 2 步）。`features/auth/index.ts:22` 的 barrel 再导出随之指向 A，消除「引 barrel 即得漂移表」的潜伏面；T985 改为测 A（或保留一层薄断言：C 的每个导出 === A 对应导出）。

### 5.2 前置测试与回滚点（收敛变更必须先红后绿的次序）

1. **权限表一致性测试**（先行，锁定 A 的 19 条为黄金期望）：新建跨副本断言——三处 `SYSTEM_PERMISSIONS` 的 id 集合相等、6 角色的 (id, level, permissions 有序集合) 相等、 `Permissions` 键集相等；当前状态下该测试应在 C 版上**失败**（2 条缺失 + DEVELOPER 不等），即为收敛的验收门。参考现行断言口径：t1023:122/134-140、T985:386-411。
2. **A 导出面小修（单独小变更）**：将 `SYSTEM_PERMISSIONS` 改为导出，并补/对齐 `Permissions.PROJECT_READ`、`TEAM_READ` 两键（需产品确认键名与值 `'project:read'`/`'team:read'`）；此步零行为变化，可独立回滚（单文件 revert）。
3. **路由权限回归**：`src/lib/__tests__/t1023-permissions.test.ts` 全绿、`src/app/api/users/__tests__/`（route 与 [id]）全绿、`src/app/api/projects` 相关测试、`permission-store` 引用方测试；外加 `tsc --noEmit` 零新增错误（基线 8 个错误在未跟踪的他人在途测试文件，非本次面）。特别盯 `canAccessResource` 所有权怪癖断言（t1023 已覆盖）不得变化。
4. **回滚点**：收敛按「A 导出小修 → B shim → C shim」三步分别可 revert，每步独立提交；B/C 的 shim 均保留原路径文件而非直接删除，故回滚仅需还原对应文件内容。删除死文件（B 的 hooks/组件、C 的旧逻辑体）放在三步全绿、且无引用复核（`rg 'lib/permissions/'` 与 `rg 'features/auth'` 均仅剩预期站点）之后，作为第四步独立变更。

### 5.3 明确需主人/产品决策的事项

1. **DEVELOPER_ROLE 到底只读还是可写**（A/B 的 `project:read` vs C 的 `project:create/update`）：这是越权线，须产品书面确认；审计建议默认取 A（只读），C 的改动视为异常漂移而非意图。确认前不得以「对账统一」名义二选一合并。
2. **`project:read` / `team:read` 是否为一等系统权限**（A/B 有、C 无）：`app/api/projects/route.ts` 已在用 `project:read` 语义，审计建议保留 19 条并补齐 C/表格定义，但须产品确认无「故意下线读权限」的历史原因。
3. **B 独有的 `usePermissions`/`PermissionGate` 是否有近期 UI 路线**：无计划则随死代码下线；有计划则应先迁到 A 的类型面再保留，而非保留第二套逻辑。
4. **`ResourceAccessRule.publicAccess` 等未实现语义**：C 的注释「是否允许公开访问」若进入实现须走安全评审（公开访问默认应为 false），本报告仅登记，未评估其业务合理性。

---

## 6. 验证命令与关键结果（实际执行，均为只读）

| 命令 | 关键结果 |
|---|---|
| `git ls-files` + `find … -type f` + `wc -l` | 7 文件、3175 行；A=962、B 五件套 1271、C=942（见 §1） |
| `rg -n "^export "`（7 文件分跑） | A 29 导出面 vs C 多 `SYSTEM_PERMISSIONS`/`ResourceAccessRule`、B 拆三文件同集（见 §1.1） |
| Python 提取 `SYSTEM_PERMISSIONS` id 集 + 角色块权限集 | A=19、B=19、C=17（缺 `project:read`/`team:read`）；DEVELOPER 三版差异见 §2.2 |
| `diff -u A C` | 87 变更行（统一 diff 146 行）：`ResourceAccessRule`、导出性、2 条表缺失、SUPER_ADMIN 派生、DEVELOPER 放宽、描述文字，其余零差异 |
| `rg "from '@/lib/permissions'"` | 8 处命中（store×3、users route、projects route、t1023、users 测试×2 + mock 段） |
| `rg "lib/permissions/"`（含子路径）、`rg "@/features/auth"` | 前者仅目录自引，后者零命中 → B 无外部引用、C 无生产引用 |
| `cat tsconfig.json` / `tsc --noEmit --traceResolution` 过滤 `@/lib/permissions` | `moduleResolution: bundler` + `paths @/* → ./src/*`；trace 明确：`File '…/src/lib/permissions.ts' exists` 先于目录 idx，解析结果为 A（5 个入口一致） |
| `rg "'\*'" / wildcard`（A/B/C） | 零命中：三版均无通配语义、默认拒绝 |
| `git check-ignore -v tsconfig.tsbuildinfo` + `git status --short`（对账前） | `*.tsbuildinfo` 被忽略；工作区改动为他人在途项（feedback/notifications/prototype-pollution），对账文件本身无改动 |

> 说明：`tsc --traceResolution` 运行后 `7zi-frontend/tsconfig.tsbuildinfo` 时间戳更新（被忽略的本地缓存文件），源码与已追踪文件零改动，符合只读铁律的字面要求；后续任何收敛变更仍须按 §5.2 重新验证，不得引用本报告的 trace 结果代替（模块解析结论与当次文件布局绑定）。

### 附：对 R252 P0 节的两处口径更正

- R252 称 B 目录版 1093 行（为四文件小计）；补 `PermissionGate.tsx` 178 行后为 **1271 行**。其核心三件套（types+constants+index = 923 行）与 A 的 962 行 `diff` 约合 419 行差异行（主要为拆文件、导出性、`Permissions` 两键与注释），但**权限表与纯函数逻辑零漂移**，比 R252 的「diff 约 87 行」表述更精确：87 行是 A↔C 的 diff，非 A↔B。
- R252 称 C「仅 feature 自测与 barrel 引用」——复核成立，且补充：全仓无 `@/features/auth` 引用，C 的生产暴露面实际为零（风险在未来误引，不在现行流量）。

