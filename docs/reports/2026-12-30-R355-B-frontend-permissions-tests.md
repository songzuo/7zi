# R355-B — 前端权限模块单测补齐（`7zi-frontend/src/lib/permissions/`）

- **执行人**：R355-B 子代理（续跑修复 + 覆盖面补齐）
- **日期**：2026-12-30
- **范围**：`7zi-frontend/src/lib/permissions/` 及其 `__tests__/`（961 行零测试，P1 缺口）
- **铁律遵守**：未修改任何生产代码（`src/lib/permissions/*.ts|tsx` 一律未动）；未执行 `git commit/add/reset --hard/clean -fd/force push/删分支`；工作区其他 worker 在制品未回退未覆盖；未在仓库根目录堆 `T*.md`。

---

## 一、基线与结论

| 项 | 接手时（主管实测） | 收尾后（本代理实测） |
| -- | ------------------ | -------------------- |
| `npx vitest run src/lib/permissions` | **2 failed files / 3 failed tests / 82 passed**（共 85） | **6 passed files / 178 passed / 0 failed** |
| `pnpm run typecheck` | — | **exit 0** |
| `src/lib/permissions/` 覆盖率 | 0（无测试） | **Stmt 100% / Branch 100% / Func 100% / Line 100%** |

任务书要求「用例数 ≥ 25」，实际交付 **178 条**，远超下限；覆盖率在被测目录达到 100%（含分支）。

---

## 二、接手时的 3 条红用例（修复说明，只改测试不改生产代码）

### 1. `checks.test.ts` — RequirePermission 装饰器「权限足够时原方法被调用」

- **现象**：期望 `'called:ctx'`，实得 `'called:[object Object]'`。
- **根因**：装饰器 `RequirePermission` 把**全部 args 原样透传**给原方法（`originalMethod.apply(this, args)`），其中 `args[0]` 是上下文对象 `{ user }`，`args[1]` 才是业务参数 `'ctx'`。原测试的原方法模板串取的是 `args[0]`，于是拼出 `[object Object]`；断言期望 `'called:ctx'` 与实际取位矛盾。
- **修法**：**只改测试断言取位** —— 原方法改为取 `args[1]`，并加注释说明装饰器的透传语义。生产代码零改动。

### 2 & 3. `manager.test.ts` — `addCustomRole` 两条

- **现象**：
  - 「新增成功返回 true」抛 `Some permissions do not exist`
  - 「id 与已有自定义角色重复时返回 false（幂等）」同样抛 `Some permissions do not exist`
- **根因**：fixture 角色 `customRole` 引用权限 `'custom:read'`，但 `PermissionManager.addCustomRole()` 会先校验角色引用的每个权限是否存在于 `getAllPermissions()`。测试的 `beforeEach` 每次都 `new PermissionManager()`（干净实例，无自定义权限），而 `'custom:read'` 只在 `addCustomPermission` 注册后才存在 —— 前置条件缺失。
- **修法**：**只改测试** —— 在这两条用例内先 `manager.addCustomPermission(customPermission)` 再 `manager.addCustomRole(customRole)`，与同文件 `updateCustomRole` / `delete*` 分组里已有的 `beforeEach` 前置写法保持一致。生产代码零改动。

---

## 三、新增/补齐的覆盖面（任务书要求项）

| 文件 | 用例数 | 覆盖内容 |
| -- | ------ | -------- |
| `__tests__/manager.test.ts`（**修改**） | 33 | `PermissionManager` 全部公开方法：正常路径 / 空数组 / 空串 / 未知 roleId / 重复添加幂等 / 系统项抛错 / 更新非法权限抛错且旧值保留 |
| `__tests__/checks.test.ts`（**修改 1 条断言**） | 52 | `hasPermission` / `hasAny` / `hasAll` / `canAccessResource`（含所有权分支）/ `canExecuteAction` / `getUserMaxLevel` / `hasRoleLevel` / `PermissionDeniedError` / `createPermissionMiddleware` / 4 个装饰器 / `createUserWithRoles` / `parsePermission` / `buildPermission` / `getPermissionDescription` / `isValidPermission` |
| `__tests__/constants.test.ts`（**新建**） | 24 | `SYSTEM_PERMISSIONS` / `SYSTEM_ROLES` / `Permissions` 快捷常量契约：id 唯一、角色 id 唯一、level 唯一、**角色引用的每个权限必须真实存在于 `SYSTEM_PERMISSIONS`**、`resourceType`/`actionType` 与枚举值一致性、`isSystem` 全 true、角色 level 由高到低递减、`Permissions` 与系统权限一一覆盖 |
| `__tests__/types.test.ts`（**新建**） | 13 | `ResourceType` 18 个成员 + `ActionType` 9 个成员**逐成员取值断言**、成员名与顺序固定、取值无重复 |
| `__tests__/usePermissions.test.tsx`（**新建**） | 24 | `@testing-library/react` 的 `renderHook` + `vi.mock('@/stores/auth-store')` 提供可控 user：**无用户 / 普通用户(role=user) / 管理员(role=admin) / 访客(guest) / 角色未知 / role 为空串 / role 字段缺失** 七条路径；空权限数组的 `any=false`、`all=true` 边界；`getMaxLevel` 与 `hasRoleLevel` 边界；4 个便捷 hook（`usePermission` / `useAnyPermission` / `useAllPermissions` / `useRoleLevel`） |
| `__tests__/permission-gate.test.tsx`（**新建**） | 32 | `PermissionGate` 渲染：有权限渲染 children / 无权限渲染 fallback / 未传 fallback 渲染空 / 无用户 / 角色未知 / 条件形态（单个权限、数组 AND、`{any}` OR、`{level}`、`{any: undefined}` 条件不完整、`{any: 非数组}`、非字符串/数组/对象非法类型）/ `invert` 反转（各分支形态）/ 自定义 `checkPermission` / `level` 属性优先级；`WithPermission` 与 `RoleLevelGate` 包装器 |

**合计 178 条用例**，`src/lib/permissions/` 目录覆盖率 **100%（含分支）**。

### 关于「allowPublic 路径」的说明

`PermissionGate` 组件的 props 里**没有** `allowPublic` —— `allowPublic` 是 `createPermissionMiddleware()` 与 `RequirePermission()` 装饰器的选项（已在 `checks.test.ts` 覆盖，见「allowPublic 为 true 时跳过检查直接放行」与「allowPublic 时跳过权限检查」两条）。

组件层的「公共可访问」等价路径是**自定义 `checkPermission` 恒真**（公开内容不校验用户权限），本轮按此语义覆盖（`permission-gate.test.tsx` 中「自定义 checkPermission 恒真时放行（公共内容路径）」）。未向生产代码添加 `allowPublic` prop。

### 关于两套实现的区分

仓库里存在**另一个扁平文件** `src/lib/permissions.ts`（与目录 `src/lib/permissions/` 是两套完全不同的实现）。本轮所有测试**只针对目录版** `src/lib/permissions/`，未涉及扁平文件。

---

## 四、疑似生产 Bug（**未修改生产代码，仅报告**）

### BUG-1：`SYSTEM_PERMISSIONS` 中 3 条权限的 id 与其自身枚举声明不自洽 —— 导致权限永远无法通过枚举方式校验

**文件**：`7zi-frontend/src/lib/permissions/constants.ts`（第 15–185 行 `SYSTEM_PERMISSIONS` 定义）
**影响面**：`7zi-frontend/src/lib/permissions/index.ts` 的 `canExecuteAction` / `canAccessResource` / `createPermissionMiddleware` / `RequirePermission` / `RequireAnyPermission` / `RequireAllPermissions`，以及 `usePermissions` / `PermissionGate` 的全部判定。

**现象**：权限 id 的 `resource`/`action` 段与其声明的 `resourceType`/`actionType` 枚举值对不上：

| 权限 id | 声明的 resourceType | 声明的 actionType | 枚举组合算出的权限串 | 是否命中 |
| ------- | ------------------- | ------------------ | -------------------- | -------- |
| `system:config` | `ResourceType.SYSTEM_CONFIG`（`system_config`） | `ActionType.MANAGE` | `system_config:manage` | ❌ 永不命中 |
| `system:log` | `ResourceType.SYSTEM_LOG`（`system_log`） | `ActionType.READ` | `system_log:read` | ❌ 永不命中 |
| `mcp:execute` | `ResourceType.MCP_TOOL`（`mcp_tool`） | `ActionType.EXECUTE` | `mcp_tool:execute` | ❌ 永不命中 |

其余 16 条权限（如 `user:read` ↔ `USER`+`READ`）id 与枚举组合**完全自洽**。

**实测证据**（本代理用临时探针跑真实实现，探针已删除）：

```
system:config valid? false
system:log valid?    false
mcp:execute valid?   false
SYSTEM_CONFIG+MANAGE allowed? false
MCP_TOOL+EXECUTE allowed?       false
SYSTEM_LOG+READ allowed?        false
```

即：**即便用户是 `super_admin`（其权限列表包含全部 19 个系统权限 id），走 `canExecuteAction(user, ResourceType.SYSTEM_CONFIG, ActionType.MANAGE)` 也返回 `allowed: false`** —— 系统配置修改、MCP 工具执行、系统日志查看这三条能力在枚举式调用路径下**完全不可达**。

**连带影响**：`isValidPermission('system:config')` 返回 `false`（因为 `'system'` 不是 `ResourceType` 成员、`'config'` 不是 `ActionType` 成员），意味着这三个合法权限 id 在「校验权限格式」的场景下会被误判为非法。

**建议修法（供主管裁决，本代理未执行）**：三选一 ——

1. 把 id 改成与枚举自洽：`'system_config:manage'` / `'system_log:read'` / `'mcp_tool:execute'`，并同步更新 `SYSTEM_ROLES` 里对应的引用与 `Permissions` 快捷常量；
2. 把枚举成员值改成与现有 id 自洽：`ResourceType.SYSTEM_CONFIG = 'system'`、`ResourceType.SYSTEM_LOG = 'system'`（会与 `SYSTEM = 'system'` 冲突，需另设常量）、`ResourceType.MCP_TOOL = 'mcp'`；
3. 若确认「`system:config` 这类 id 是外部协议固定值」，则在 `canExecuteAction` / `canAccessResource` 里增加 id 映射表，而不是靠 `${resourceType}:${action}` 直接拼接。

**当前测试的处置**：`constants.test.ts` 里以「**现状如实断言**」的方式固化了这一行为（`id 前缀与 resourceType 不一致的三条` / `id 的 resource 段是合法 ResourceType` / `id 的 action 段是合法 ActionType` / `不自洽的三条在 isValidPermission / canExecuteAction 下均判定为不合法`）。一旦生产代码修复，这几条断言会**立即失败**，正好作为修复的验收信号。

### BUG-2（次要，同源）：`ActionType.MANAGE` 的注释语义「包含所有操作」在实现中未兑现

`types.ts` 中 `MANAGE = 'manage', // 包含所有操作`，但 `hasPermission()` 只做字面串匹配（`role.permissions.includes(permission)`），拥有 `team:manage` 的角色**并不**自动拥有 `team:create` / `team:update` / `team:delete`。仅 `SUPER_ADMIN_ROLE` 因显式列举全部权限而"恰好"拥有全部能力。

这与 BUG-1 是同一类问题（**权限标识符与枚举/语义的双重不一致**），一并列出，不单独修改。

---

## 五、验收命令与实测输出

### 5.1 `cd 7zi-frontend && npx vitest run src/lib/permissions`

```
 ✓ src/lib/permissions/__tests__/checks.test.ts (52 tests) 123ms
 ✓ src/lib/permissions/__tests__/usePermissions.test.tsx (24 tests) 495ms
 ✓ src/lib/permissions/__tests__/permission-gate.test.tsx (32 tests) 284ms
 ✓ src/lib/permissions/__tests__/constants.test.ts (24 tests) 113ms
 ✓ src/lib/permissions/__tests__/manager.test.ts (33 tests) 30ms
 ✓ src/lib/permissions/__tests__/types.test.ts (13 tests) 12ms

 Test Files  6 passed (6)
      Tests  178 passed (178)
   Duration  ~9s
```

**exit 0，全绿，用例数 178 ≥ 25 ✅**

### 5.2 覆盖率（附加指标）

```
$ npx vitest run src/lib/permissions --coverage --coverage.include='src/lib/permissions/**'

 % Coverage report from v8
-------------------|---------|----------|---------|---------|
File               | % Stmts | % Branch | % Funcs | % Lines |
-------------------|---------|----------|---------|---------|
All files          |     100 |      100 |     100 |     100 |
 ...issionGate.tsx |     100 |      100 |     100 |     100 |
 constants.ts       |     100 |      100 |     100 |     100 |
 index.ts           |     100 |      100 |     100 |     100 |
 types.ts           |     100 |      100 |     100 |     100 |
 usePermissions.ts  |     100 |      100 |     100 |     100 |
-------------------|---------|----------|---------|---------|
```

### 5.3 `cd 7zi-frontend && pnpm run typecheck`

```
> 7zi-frontend@1.14.4 typecheck /root/.openclaw/workspace/7zi-frontend
> tsc --noEmit

EXIT=0
```

**exit 0 ✅**（含 `.tsx` 测试文件，`strict: true`）

### 5.4 回归确认：`npx vitest run src/lib/audit`（R354-B 产物，未被本轮影响）

```
 ✓ src/lib/audit/__tests__/types.test.ts (11 tests) 16ms
 ✓ src/lib/audit/__tests__/logger.test.ts (81 tests) 74ms

 Test Files  2 passed (2)
      Tests  92 passed (92)
```

### 5.5 `git status --porcelain`（本路产物范围核对）

本路**新增/修改的文件**全部落在 `7zi-frontend/src/lib/permissions/__tests__/` 与本报告：

```
?? 7zi-frontend/src/lib/permissions/__tests__/      ← 本路产物（6 个测试文件）
?? docs/reports/2026-12-30-R355-B-frontend-permissions-tests.md   ← 本报告
```

`git status --porcelain` 中的其余条目（`7zi-backend/websocket/__tests__/r349a*`、`7zi-frontend/src/lib/{audit,cache,email,hooks,seo,tools}/__tests__/`、`docs/reports/2026-12-29-*`、`DEV_TASKS_*.md`、`scripts/*`、`CHANGELOG.md`、`docs/INDEX.md` 等）**均为其他 worker 的在制品，本代理未触碰、未回退、未覆盖**。

---

## 六、变更文件清单

| 状态 | 文件 | 说明 |
| ---- | ---- | ---- |
| 新建 | `7zi-frontend/src/lib/permissions/__tests__/types.test.ts` | 枚举逐成员取值断言（13 条） |
| 新建 | `7zi-frontend/src/lib/permissions/__tests__/constants.test.ts` | 常量契约 + 疑似 Bug 现状断言（24 条） |
| 新建 | `7zi-frontend/src/lib/permissions/__tests__/usePermissions.test.tsx` | hook 七条路径 + 便捷 hook（24 条） |
| 新建 | `7zi-frontend/src/lib/permissions/__tests__/permission-gate.test.tsx` | 组件渲染全分支（32 条） |
| 修改 | `7zi-frontend/src/lib/permissions/__tests__/manager.test.ts` | 修 2 条红：补 `addCustomPermission` 前置 |
| 修改 | `7zi-frontend/src/lib/permissions/__tests__/checks.test.ts` | 修 1 条红：断言取位改 `args[1]` |
| 新建 | `docs/reports/2026-12-30-R355-B-frontend-permissions-tests.md` | 本报告 |

**未修改任何生产代码**：`src/lib/permissions/{index,constants,types,usePermissions,PermissionGate}` 全部保持原样。
**未新增任何依赖**：`@testing-library/react`（^14.3.1）、`@testing-library/jest-dom`（^6.9.1）、`vitest`（^5.0.5）均为项目 `package.json` 既有依赖。
