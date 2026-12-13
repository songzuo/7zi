# T1023 — 前端 `workflow/versioning.ts` + `permissions.ts` 零直测补齐报告

- **日期**：2026-12-14
- **任务单**：`docs/dev-task-20261214-R208-T1020-1023.md` → T1023
- **执行子仓**：`/root/.openclaw/workspace/7zi-frontend`（主仓 `/root/.openclaw/workspace`，基线 HEAD = `31823ff2fa`）

---

## 一、新增/修改文件清单

**新增（仅本路专属测试文件，未 git add/commit/push）**

| 文件 | 行数 | 用例数 |
| --- | --- | --- |
| `7zi-frontend/src/lib/workflow/__tests__/t1023-versioning.test.ts` | 839 | 51 |
| `7zi-frontend/src/lib/__tests__/t1023-permissions.test.ts` | 630 | 56 |

**修改文件：无。**

明确未触碰：`src/lib/workflow/versioning.ts`、`src/lib/permissions.ts`、
`src/test/setup.ts`、`src/vitest.d.ts`、任何既有测试文件、其他 worker 的在制品
（`7zi-frontend/src/lib/offline/__tests__/`、`src/lib/agents/core/__tests__/T1017-*`、
`src/app/api/**/__tests__/` 等）。

---

## 二、被测实现与覆盖矩阵

### 2.1 `src/lib/workflow/versioning.ts`（816 行）

| 导出 | 覆盖点 |
| --- | --- |
| `WorkflowDiffEngine.compare` | 节点/边/变量三类增删改归类、`summary` 跨类累加、`variables` 缺省按空数组处理、深比较（键序无关、键数敏感） |
| `WorkflowDiffEngine.compareVersions` | 基于 `version.definition` 对比 |
| `WorkflowDiffEngine.formatDiff` | 摘要行、空类别不输出分节标题、`[TYPE] path` 格式 |
| `WorkflowBranchManager` | `createBranch`（id 前缀/metadata 键集合）、`getBranch`、`getWorkflowBranches`、`updateBranchVersion`（含未知分支抛错）、`deleteBranch`（含未知/主分支抛错）、`mergeBranch`（含未知/主分支抛错）、localStorage 持久化与恢复、损坏 JSON 吞没 |
| `SnapshotPolicyManager` | `configurePolicy`、`shouldSnapshot`（禁用/未配置/时间/操作/两者并存）、`recordOperation`、`markSnapshotCreated`、`getConfig`（空串返回 null）、持久化与恢复 |
| `VersionExportImportManager` | `exportVersions`、`importVersions`（imported/skipped 计数）、`downloadExport`（默认文件名、`createObjectURL`/`revokeObjectURL`/anchor 移除）、`parseExportFile`（合法 JSON / 非法 JSON 抛错） |
| `VersionCompressionManager` | `compressVersions`（未超限短路、时间过近合并、`excludeChangeTypes` 保留、超限删最旧、不就地排序）、`getDefaultRule` |
| `getBranchManager` / `getSnapshotPolicyManager` / `getExportImportManager` / `getCompressionManager` | 单例幂等 |

### 2.2 `src/lib/permissions.ts`（812 行）

| 导出 | 覆盖点 |
| --- | --- |
| `SYSTEM_ROLES` / 各角色常量 | id 顺序、level 序列（100/80/60/40/20/10）、`isSystem`、各角色权限集合 |
| `PermissionManager` | `getAllPermissions`/`getAllRoles`/`getRoleById`/`getPermissionsByRole`（未知角色 → `undefined` / 空数组）、`addCustomPermission`（重复 → false、isSystem → 抛错）、`addCustomRole`（重复 → false、系统 id → false、isSystem → 抛错、权限不存在 → 抛错）、`updateCustomRole`（未知角色 → false、权限不存在 → 抛错、系统角色不可改）、`deleteCustomRole`/`deleteCustomPermission` |
| `hasPermission` / `hasAnyPermission` / `hasAllPermissions` | 单条、多角色并集、空数组语义（any → false、all → true） |
| `canExecuteAction` | `` `${resourceType}:${action}` `` 拼装、拒绝原因与缺失权限 |
| `canAccessResource` | 无所有权上下文仅校验权限、非所有者一律拒绝、所有者本人通过 |
| `getUserMaxLevel` / `hasRoleLevel` | 无角色 → 0、多角色取 max、阈值比较 |
| `isValidPermission` | 合法组合、未知资源、未知操作、缺段、多段 |
| `parsePermission` / `buildPermission` / `getPermissionDescription` | 拆分、互逆、描述回退为标识符 |
| `createUserWithRoles` | 过滤未知角色 id、`roleIds` 保留原样 |
| `createPermissionMiddleware` | 放行、拒绝（不调 next）、`allowPublic` |
| `RequirePermission` / `RequireAnyPermission` / `RequireAllPermissions` / `RequireRoleLevel` | 装饰器四类语义（放行/拒绝/`allowPublic`/等级不足抛普通 Error） |
| `PermissionDeniedError` | `name` / `requiredPermissions` / `missingPermissions` / `message` |
| `permissionManager` | 全局单例可读系统角色 |

**本地存储处理**：`versioning.ts` 的分支/快照管理器只依赖 `window.localStorage`。
测试文件内自建轻量 fake（`Map` 支撑的 `getItem/setItem/removeItem/clear/key/length`），
通过 `Object.defineProperty(window, 'localStorage', ...)` 在用例前后安装/还原，
未改动 `src/test/setup.ts`；`URL.createObjectURL` / `URL.revokeObjectURL` /
`HTMLAnchorElement.prototype.click` 在用例内 `vi.spyOn` / 覆写后还原。
`Blob` / `FileReader` / `File` 使用 jsdom 原生实现。IndexedDB 本模块未使用（该模块只碰 localStorage）。

---

## 三、怪癖摘要（以真实实现为准，均已如实断言，未改生产代码）

### 3.1 `versioning.ts`

1. **`DiffChange.type` 的 `'unchanged'` 永不产出**：完全相同的两个定义产出空 diff 数组，实现不会写入 `unchanged` 项（类型里却保留了该枚举值）。
2. **`summary` 跨类累加**：`summary.added/removed/modified` 是 nodes + edges + variables 三类的总和，不是各自分项。例：删 2 节点 + 1 边 + 1 变量 → `summary.removed === 4`。
3. **同一 id 同时存在且内容不同**只记 `modified`，不会再记 `removed`（removed 只在旧有新无时产生）。
4. **`formatDiff` 只为非空类别输出分节标题**：某类无变更时不输出对应 `=== Nodes/Edges/Variables ===`。
5. **时间型快照策略「零次快照即触发」**：`lastSnapshotAt` 缺省时 `lastSnapshot = 0`，`elapsedMinutes` 极大 → 首次 `shouldSnapshot()` 直接返回 `true`。
6. **`SnapshotPolicyManager.getConfig('')` 返回 `null`**（空串走 `workflowId ? ... : null` 分支），与其他未配置 id 的返回值一致但走了不同代码路径。
7. **`mergeBranch` 只删分支、不产生新版本**，返回 `{} as WorkflowVersion`（空对象占位）。
8. **`mergeBranch` / `deleteBranch` 的主分支保护只能通过持久化数据触发**：`isMain` 无 setter，运行时新建的分支 `isMain` 恒为 `false`；测试通过预置 localStorage 数据构造主分支场景。
9. **localStorage 读写失败/损坏一律吞没**（`console.warn` + 空集合继续），不抛错。
10. **压缩算法：`mergeThreshold` 字段从未被使用**；合并判据只有「与前一个版本的时间差 < `minTimeBetweenSnapshots`（分钟）」。
11. **被合并（merged）的版本不计入 `deleted`**：`compressed = merged + deleted`，`remaining = toKeep.length`；`deleted` 只统计超出 `maxVersionsToKeep` 后从最旧开始淘汰的数量。
12. **首尾版本恒保留**：`excludeChangeTypes` 命中的版本也恒保留，所以 `toKeep` 可能超过 `maxVersionsToKeep` 再被裁剪。
13. **`compressVersions` 不就地排序**（内部使用 `[...versions].sort`），入参数组顺序不变。
14. **`importVersions` 只计数不落库**，`errors` 恒为空数组。
15. **`parseExportFile` 对非法 JSON 直接抛原生 `SyntaxError`**（未包装为自定义错误）。
16. **`downloadExport` 用完即 `revokeObjectURL`**，anchor 随即从 DOM 移除；默认文件名 `workflow-versions-<Date.now()>.json`。
17. **分支/快照管理器的存储 key 固定**：`7zi-workflow-branches` / `7zi-workflow-snapshot-configs`，结构为 `Record<id, 对象>` 的 JSON。

### 3.2 `permissions.ts`

1. **系统权限实际 19 条**（`SYSTEM_PERMISSIONS`），`SUPER_ADMIN_ROLE.permissions` 也是 19 条 —— 二者恰好一一对应，但 `SUPER_ADMIN_ROLE` 是硬编码字面量而非由 `SYSTEM_PERMISSIONS` 派生。
2. **`SUPER_ADMIN_ROLE` 缺少 `user_profile`、`team_member` 等资源对应的权限**，也没有 `mcp:read` 之类。
3. **`canAccessResource` 的所有权检查过于严格**：只要 `context.resourceOwnerId` 存在且不等于 `context.userId`，即使权限充足也一律 `allowed: false`（注释里预留了「更复杂规则」的位置）。
4. **所有权失败时 `missingPermissions` 是空数组**（权限其实已具备），与权限失败时的非空数组语义不同。
5. **`PermissionManager` 不校验「系统权限 id 唯一性」**：`addCustomPermission` 只查 `customPermissions` map，系统 id 可被同名自定义权限覆盖语义（`getAllPermissions` 会出现两条同 id）。
6. **`addCustomRole` 对不存在的权限直接抛 `Some permissions do not exist`**，而不是过滤后入库。
7. **`updateCustomRole` 无法修改系统角色**（系统角色不在 `customRoles` 中，直接返回 `false`），即便 `ADMIN_ROLE` 是可导出的常量对象。
8. **未知角色默认行为**：`getRoleById` → `undefined`；`getPermissionsByRole` → `[]`；`createUserWithRoles` 静默丢弃未知 id 但 `roleIds` 原样保留；`hasPermission` → `false`；`getUserMaxLevel` → `0`。
9. **`parsePermission` 不校验格式**：`parsePermission('user')` 返回 `{ resourceType: 'user', actionType: undefined }`（首段原样透传），不抛错。
10. **`isValidPermission` 严格两段**：`user:read:extra` 判为非法；`user_profile:read` 合法（枚举里确有该值），`userprofile:read` 非法。
11. **`getPermissionDescription` 只查 `SYSTEM_PERMISSIONS`**，自定义权限回退为标识符本身。
12. **`RequireRoleLevel` 抛的是普通 `Error`**（不是 `PermissionDeniedError`），与其它装饰器不一致。
13. **`createPermissionMiddleware` 的 `checkOwnership` 选项被解构为 `_checkOwnership` 但从未使用** —— 传 `checkOwnership: true` 不产生任何效果。
14. **`hasAllPermissions([])` 返回 `true`**、`hasAnyPermission([])` 返回 `false`（空集语义）。
15. **`Permissions` 常量表不完整**：缺 `team:read`、`project:read`、`data:read` 等在角色中实际使用的权限。

---

## 四、待决项（不越界，交主管拍板）

1. `versioning.ts` 的 `mergeBranch` 是占位实现（返回 `{}` 且不产生新版本），若上游期望真实合并语义需另开实现任务 —— 本单未改。
2. `permissions.ts` 的 `canAccessResource` 所有权逻辑目前对非所有者一律拒绝，可能与业务预期不符（至少 `checkOwnership` 选项是死代码）—— 属实现缺陷，本单只如实断言。
3. `permissions.ts` 的 `parsePermission` 无格式校验，与同文件的 `isValidPermission` 守卫不匹配 —— 属实现设计选择，本单只如实断言。
4. `versioning.ts` 已有同名旧测试文件 `src/lib/workflow/__tests__/versioning.test.ts`（34 例）与 `src/lib/__tests__/permissions.test.ts`（82 例），本次按任务单新增 `t1023-*` 独立文件，未合并/删除旧文件。若主管希望合并去重，需明确指示。
5. 两个实现模块的 `SYSTEM_PERMISSIONS`/`SUPER_ADMIN_ROLE` 数量巧合一致但无派生关系，后续新增系统权限时容易漏改超级管理员角色 —— 建议后续任务处理。

---

## 五、实跑命令与真实输出

### 5.1 定向 vitest（任务单指定命令）

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/lib/workflow/__tests__ src/lib/__tests__/t1023-permissions.test.ts
```

```
(!) Your Vite config uses features that are unsupported by `configLoader: 'native'`, which is planned to become the default in a future major version of Vite:
  - ESM syntax in a file loaded as CommonJS (vitest.config.ts:3:1). Use a `.mjs` extension or set `"type": "module"` in the closest package.json
Set `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` to suppress this warning.
1:13:44 AM [vite] warning: `esbuild` option was specified by "vite:react-babel" plugin. This option is deprecated, please use `oxc` instead.
Both esbuild and oxc options were set. oxc options will be used and esbuild options will be ignored. The following esbuild options were set: `{ jsx: 'automatic', jsxImportSource: undefined }`
[vite:react-babel] We recommend switching to `@vitejs/plugin-react-oxc` for improved performance. More information at https://vite.dev/rolldown

 RUN  v5.1.2 /root/.openclaw/workspace/7zi-frontend

 ✓ src/lib/workflow/__tests__/visual-workflow-orchestrator.test.ts  (17 tests) 52ms
 ✓ src/lib/workflow/__tests__/versioning.test.ts  (34 tests) 300ms
 ✓ src/lib/workflow/__tests__/t1023-versioning.test.ts  (51 tests) 139ms
 ✓ src/lib/workflow/__tests__/workflow-analytics.test.ts  (18 tests) 44ms

stderr | src/lib/workflow/__tests__/template-system.test.ts > TemplateManager > 更新模板 > 不应该允许修改预设模板的核心属性
[TemplateManager] 不允许修改预设模板

stderr | src/lib/workflow/__tests__/template-system.test.ts > TemplateManager > 删除模板 > 不应该允许删除预设模板
[TemplateManager] 不允许删除预设模板

 ✓ src/lib/workflow/__tests__/template-system.test.ts  (22 tests) 50ms
 ✓ src/lib/__tests__/t1023-permissions.test.ts  (56 tests) 140ms
 ✓ src/lib/workflow/__tests__/execution-history-store.test.ts  (25 tests) 74ms
 ✓ src/lib/workflow/__tests__/replay-engine.test.ts  (11 tests) 41ms

 Test Files  8 passed (8)
      Tests  234 passed (234)
   Start at  01:13:44
   Duration  12.54s (environment 72%, setup 13%, transform 7%, tests 4%, import 3%, worker 1%)

Environment  jsdom was created 8 times · 17.02s total, 72% of tracked time
            create it once per worker with `pool: 'vmThreads'` (keeps per-file isolation) or `isolate: false` (shares it across files)
            learn more: https://vitest.dev/guide/improving-performance#test-environments
```

> 本路新增用例合计 **107 例**（versioning 51 + permissions 56），全部通过；其余 127 例来自既有测试文件，未受影响。

### 5.2 TypeScript 类型检查（`tsc` 带内存限制）

```
$ cd /root/.openclaw/workspace/7zi-frontend && NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json
```

输出为空（0 错误），退出码 0；`grep t1023` 无任何命中 —— 本路两个新文件无类型错误。

### 5.3 变更范围核验

```
$ cd /root/.openclaw/workspace && git status --porcelain | grep -E "t1023"
?? 7zi-frontend/src/lib/__tests__/t1023-permissions.test.ts
?? 7zi-frontend/src/lib/workflow/__tests__/t1023-versioning.test.ts
```

仅两个新增未跟踪文件；生产代码与 setup 文件零改动（主仓 `git diff --stat` 中仅有他人在制品 `scripts/gen-docs-index.mjs`，非本路产生）。
未执行任何 `git add` / `commit` / `push` / `reset` / `clean` / `stash`。

---

## 六、收口结论

T1023 完成：`versioning.ts`（51 例）与 `permissions.ts`（56 例）从零直测补齐为直测覆盖，
定向 vitest 全绿（8 文件 / 234 例），`tsc --noEmit` 零错误，无 `any` / `@ts-ignore` / `@ts-expect-error`，无 `sleep`，
localStorage 用自建 fake，其余在制品零触碰。
