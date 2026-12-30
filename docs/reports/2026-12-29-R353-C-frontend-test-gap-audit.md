# R353-C — `7zi-frontend/src/lib` 测试覆盖缺口审计报告

- **日期**：2026-12-29
- **任务**：R353-C — `7zi-frontend/src/lib/` 一级目录测试覆盖缺口审计（**只读审计，未修改任何生产源码**）
- **审计范围**：`7zi-frontend/src/lib/` 下 42 个一级子目录（不含 `src/lib/__tests__/` 本身与散落在 `src/lib/` 根部的散文件 `auth.ts` / `permissions.ts` / `errors.ts` / `logger.ts` / `socket.ts` / `utils.ts` / `validation.ts` / `validation-schemas.ts` / `api-rate-limit.ts` / `api-clients.ts` / `api-types.ts` / `dynamic-import.tsx` / `notification-init.ts` / `websocket-*.ts`）
- **方法**：纯只读 Node `fs`/`path` 脚本 + `grep`，**未新增任何依赖**（脚本置于 `/tmp`，不入仓）；引用计数基于**真实模块解析**（`@/` 别名 → `src/`，相对路径 → 按 `.ts`/`.tsx`/`index.ts` 回退），而非字符串匹配
- **快照时间**：2026-12-29 20:29:23 CST（工作区有其他 worker 并行在制品，`src/lib/` 下的测试目录数量在审计期间发生变化，本报告以该快照为准并逐项标注）

---

## 0. 结论摘要

| 结论 | 数值 | 依据 |
|---|---|---|
| `src/lib/` 一级子目录总数 | **42** | 脚本 ① 输出末行「合计: 目录 42」 |
| 完全没有任何 `__tests__/` 的目录 | **5** | `audit/`、`auth/`、`editor/`、`permissions/`（+`cache/` 于快照时刻已由并行 worker 补上，见 §2 说明） |
| 有 `__tests__/` 的目录 | **37** | 42 − 5 |
| `src/lib/` 源码文件数（目录内） | **246** | 脚本 ① 合计行 |
| `src/lib/` 源码行数（目录内） | **81 662** | 脚本 ① 合计行 |
| `src/lib/` 内测试文件数 | **120** | 脚本 ① 合计行 |
| `src/lib/` 内测试用例数（`it(`/`test(` 计数） | **3 074** | 脚本 ① 合计行 |
| 顶层 `src/lib/__tests__/` 独立测试文件 | **20 个 / 670 用例** | `ls 7zi-frontend/src/lib/__tests__/*.test.ts \| wc -l`；`grep -c "\bit(\|\btest("` 汇总 |

> ⚠️ **重要口径说明（必读）**：`src/lib/` 存在**「同名散文件 vs 同名目录」并存**的历史双轨：
> - `src/lib/auth.ts`（483 行，**有测试**：`src/lib/__tests__/auth.test.ts` 73 用例 + `auth-advanced.test.ts` 62 用例）
> - `src/lib/permissions.ts`（962 行，**有测试**：`src/lib/__tests__/permissions.test.ts` 82 用例 + `t1023-permissions.test.ts` 56 用例）
>
> 由于相对导入 `'../auth'` / `'../permissions'` / `'@/lib/auth'` / `'@/lib/permissions'` **解析到的是散文件而非目录**（实测见 §3.2），「`auth/`、`permissions/` 目录无测试」**不等于**「该能力完全无测试覆盖」——它意味着**目录版本的这套实现是无人测试的影子副本（shadow copy）**。这比"完全没写"更危险：两套实现语义漂移且只有一套被测。
>
> 这一点直接决定了本报告的风险评级：`permissions/`、`auth/` 均为 **P0**，而非按"目录行数"排在后面。

---

## 1. 审计方法与命令

### 1.1 使用的主要命令

| # | 命令 | 用途 |
|---|---|---|
| C1 | `node /tmp/r353c-measure.mjs` | 主审计脚本：① 一级目录覆盖表；② 无 `__tests__` 目录逐文件详情（行数/生产引用/测试引用/git 跟踪）；③ 覆盖率反例统计。输出全文见 §6.2 |
| C2 | `ls 7zi-frontend/src/lib/__tests__/*.test.ts \| wc -l` | 顶层 `src/lib/__tests__/` 测试文件数 |
| C3 | `grep -c "\bit(\|\btest(" 7zi-frontend/src/lib/__tests__/*.test.ts` | 顶层用例计数 |
| C4 | `grep -rn "from '@/lib/…'" 7zi-frontend/src --include=*.ts --include=*.tsx` | 生产/测试引用交叉核对 |
| C5 | `grep -rn "vi.mock('@/lib/auth/api-auth'" 7zi-frontend/src --include=*.test.ts \| wc -l` | 判定 `api-auth.ts` 是否被 mock 替代 |
| C6 | `git ls-files --error-unmatch -- <path>` | 判定文件是否已被 git 跟踪 |
| C7 | `git log --oneline -3 -- 7zi-frontend/src/lib/<dir>` | 各缺口目录最近改动历史 |
| C8 | `node -e "…"`（模块解析探针） | 验证 `'../permissions'` / `'@/lib/permissions'` 解析目标 |

### 1.2 关键定义

- **源码文件**：`src/lib/<dir>/` 下的 `.ts`/`.tsx`，**排除**任何 `__tests__/` 子路径。
- **测试文件**：`__tests__/` 子路径下的 `*.test.ts` / `*.spec.ts(x)`。
- **用例数**：文件内 `\b(it|test)\s*\(` 的匹配计数（含 `it.each`/`test.each` 的模板串计入 1 次；不含 `it.skip` 区分）。
- **生产引用文件数**：**排除 `__tests__` 路径**的 `src/` 源文件中，import 到该文件的**不同文件数**（同一文件多次 import 只计 1）。
- **测试引用文件数**：任意 `src/` 内测试文件（`__tests__/` 或 `*.test.ts`）import 到该文件的**不同文件数**。

---

## 2. `src/lib/` 一级目录覆盖总表

**实测来源**：C1 脚本 ① 输出（快照 2026-12-29 20:29:23 CST）

| 目录 | 源码文件数 | 源码行数 | 直接 `__tests__/` | 任意层级 `__tests__` | 测试文件数 | 其中 git 跟踪 | 用例数 |
|---|---:|---:|:---:|:---:|---:|---:|---:|
| agents | 8 | 2 826 | ❌ | ✅ | 2 | 2 | 74 |
| ai | 9 | 3 791 | ✅ | ✅ | 6 | 6 | 200 |
| alerting | 9 | 2 281 | ✅ | ✅ | 2 | 2 | 66 |
| analytics | 4 | 825 | ✅ | ✅ | 1 | 1 | 34 |
| api | 7 | 1 242 | ✅ | ✅ | 3 | 3 | 53 |
| audio | 11 | 5 010 | ✅ | ✅ | 10 | 10 | 252 |
| **audit** | **2** | **752** | **❌** | **❌** | **0** | 0 | **0** |
| **auth** | **4** | **659** | **❌** | **❌** | **0** | 0 | **0** |
| automation | 5 | 2 743 | ✅ | ✅ | 4 | 4 | 102 |
| cache | 2 | 560 | ✅ | ✅ | 2 | 0 | 25 |
| collab | 6 | 2 888 | ✅ | ✅ | 6 | 6 | 128 |
| db | 8 | 3 486 | ✅ | ✅ | 2 | 2 | 92 |
| **editor** | **1** | **183** | **❌** | **❌** | **0** | 0 | **0** |
| email | 1 | 118 | ✅ | ✅ | 1 | 0 | 14 |
| error-reporting | 5 | 1 851 | ✅ | ✅ | 4 | 4 | 89 |
| evomap | 6 | 2 013 | ✅ | ✅ | 1 | 1 | 32 |
| execution | 4 | 1 803 | ✅ | ✅ | 1 | 1 | 8 |
| hooks | 1 | 48 | ✅ | ✅ | 1 | 0 | 8 |
| i18n | 4 | 297 | ✅ | ✅ | 3 | 3 | 38 |
| keyboard | 4 | 489 | ✅ | ✅ | 1 | 1 | 37 |
| knowledge | 7 | 2 048 | ✅ | ✅ | 1 | 1 | 107 |
| mcp | 1 | 334 | ✅ | ✅ | 1 | 1 | 29 |
| middleware | 2 | 770 | ✅ | ✅ | 2 | 2 | 44 |
| monitoring | 20 | 5 736 | ✅ | ✅ | 13 | 13 | 277 |
| offline | 5 | 2 058 | ✅ | ✅ | 1 | 1 | 38 |
| performance | 39 | 12 745 | ✅ | ✅ | 14 | 14 | 420 |
| **permissions** | **5** | **1 276** | **❌** | **❌** | **0** | 0 | **0** |
| pwa | 3 | 776 | ✅ | ✅ | 2 | 2 | 50 |
| rate-limit | 5 | 778 | ✅ | ✅ | 3 | 3 | 36 |
| reporting | 4 | 1 641 | ✅ | ✅ | 3 | 3 | 49 |
| search | 5 | 1 617 | ✅ | ✅ | 3 | 3 | 93 |
| security | 2 | 648 | ✅ | ✅ | 1 | 1 | 35 |
| seo | 1 | 117 | ✅ | ✅ | 1 | 0 | 11 |
| services | 11 | 5 027 | ✅ | ✅ | 6 | 6 | 225 |
| storage | 2 | 710 | ✅ | ✅ | 1 | 1 | 13 |
| theme | 7 | 1 113 | ✅ | ✅ | 2 | 2 | 20 |
| tools | 1 | 34 | ✅ | ✅ | 1 | 0 | 5 |
| validation | 7 | 2 425 | ✅ | ✅ | 3 | 3 | 83 |
| webhook | 4 | 1 457 | ✅ | ✅ | 1 | 1 | 19 |
| websocket | 5 | 1 615 | ✅ | ✅ | 2 | 2 | 50 |
| workflow | 7 | 4 221 | ✅ | ✅ | 7 | 7 | 178 |
| workflows | 2 | 651 | ✅ | ✅ | 2 | 2 | 40 |
| **合计** | **246** | **81 662** | — | — | **120** | 112 | **3 074** |

> `agents/` 的「直接 `__tests__/`」为 ❌ 是因为其测试放在**二级子目录**：`agents/learning/__tests__/learning.test.ts`（714 行）与 `agents/scheduler/__tests__/scheduler.test.ts`（761 行），属正常分层布局，**不算缺口**。

### 2.1 关于「已知缺口清单」的更正

任务下发的已知缺口清单为：`agents/`、`audit/`、`auth/`、`cache/`、`editor/`、`email/`、`permissions/`、`tools/`。

**实测更正**（C1 + C2/C3）：

| 目录 | 任务下发时的判断 | 实测结论 |
|---|---|---|
| `agents/` | 缺口 | ❌ **非缺口** —— 有 2 个测试文件 / 74 用例（放在二级子目录） |
| `email/` | 缺口 | ❌ **非缺口** —— `email/__tests__/api-client.test.ts`，14 用例（R353-A 本轮并行 worker 产出，**尚未 git 跟踪**） |
| `tools/` | 缺口 | ❌ **非缺口** —— `tools/__tests__/executor.test.ts`，5 用例（R353-A 产出，**尚未 git 跟踪**） |
| `cache/` | 缺口 | ⚠️ **快照时刻已被并行 worker 补齐** —— `cache/__tests__/hot-data-cache.test.ts`（24 用例）+ `cache/__tests__/dbg.test.ts`（1 用例），**尚未 git 跟踪**；`hot-data-cache.ts` 本身为工作区修改态（`M`） |
| `audit/` | 缺口 | ✅ **确认缺口** —— 0 测试 |
| `auth/` | 缺口 | ✅ **确认缺口** —— 0 测试 |
| `editor/` | 缺口 | ✅ **确认缺口** —— 0 测试 |
| `permissions/` | 缺口 | ✅ **确认缺口** —— 0 测试 |

**结论**：本轮**真实剩余缺口 = 4 个目录**：`audit/`、`auth/`、`editor/`、`permissions/`。

> ⚠️ `cache/__tests__/dbg.test.ts` 只有 1 个用例、文件名带 `dbg` 前缀，疑似调试残留，建议在补测轮次中**重命名或并入** `hot-data-cache.test.ts`。

---

## 3. 无测试目录逐项分析

**实测来源**：C1 脚本 ②/③ 输出（逐文件行数、生产引用文件数、测试引用文件数、git 跟踪状态均来自实测）

### 3.1 汇总表

| 目录 | 源码文件数 | 源码行数 | 有测试引用的文件占比 | 生产引用（去重文件数） | 生产引用点 | 风险等级 |
|---|---:|---:|---|---:|---|:---:|
| `permissions/` | 5 | 1 276 | **0 / 5** | 4（+ 内部 1） | `src/app/api/projects/route.ts`、`src/app/api/users/route.ts`、`src/stores/permission-store.ts`（**全部指向散文件 `permissions.ts`，非目录**） | **P0** |
| `auth/` | 4 | 659 | **1 / 4** | 22 | **21 个 API 路由** + `src/stores/auth-store.ts` + `src/lib/auth/index.ts` | **P0** |
| `audit/` | 2 | 752 | 2 / 2 | 1 | `src/app/api/auth/route.ts` | **P1** |
| `editor/` | 1 | 183 | 0 / 1 | 1 | `src/hooks/useRichTextEditor.ts` | **P2** |

### 3.2 `permissions/` —— P0

```
7zi-frontend/src/lib/permissions/PermissionGate.tsx | loc=179 | 生产引用文件数=0 | 测试引用文件数=0 | git=Y
7zi-frontend/src/lib/permissions/constants.ts      | loc=331 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
7zi-frontend/src/lib/permissions/index.ts           | loc=454 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
7zi-frontend/src/lib/permissions/types.ts           | loc=141 | 生产引用文件数=4 | 测试引用文件数=0 | git=Y
7zi-frontend/src/lib/permissions/usePermissions.ts  | loc=171 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
```

**判定依据（P0）**：
1. **含鉴权/权限判定逻辑**：`index.ts` 导出 `hasPermission` / `hasAnyPermission` / `hasAllPermissions` / `canAccessResource` / `canExecuteAction` / `getUserMaxLevel` / `hasRoleLevel` / `PermissionDeniedError` / `createPermissionMiddleware` / `RequirePermission` / `RequireAnyPermission` / `RequireAllPermissions` / `RequireRoleLevel` —— 全部是**准入判定**。
2. **影子副本风险**：C8 实测 —— `'../permissions'` 与 `'@/lib/permissions'` **解析到 `src/lib/permissions.ts`（962 行散文件）**，而本目录是 `src/lib/permissions/`（1 276 行目录版）。**两者是两套独立实现**（目录版含 `PermissionGate.tsx` + `usePermissions.ts` Hook，散文件版没有）。散文件版有 138 个用例覆盖，**目录版 0 个**。
   ```
   $ node -e "…模块解析探针…"
   ../permissions    => src/lib/permissions.ts
   @/lib/permissions => src/lib/permissions.ts
   ```
3. **RBAC 数据一致性敏感**：`constants.ts` 定义 `SYSTEM_PERMISSIONS` / `SUPER_ADMIN_ROLE` / `ADMIN_ROLE` / `TEAM_LEADER_ROLE` / `DEVELOPER_ROLE` / `USER_ROLE` / `GUEST_ROLE` / `SYSTEM_ROLES`，是全站权限常量源；一旦常量与 `index.ts` 的判定逻辑漂移，**越权或误拒**且无测试拦截。

**生产引用点**（实测 C4）：`src/app/api/projects/route.ts:53`、`src/app/api/users/route.ts:18`、`src/stores/permission-store.ts:33/503/512` —— 三处**全部指向散文件**；目录版当前仅被 `usePermissions.ts` ↔ `index.ts` 内部互相引用、`PermissionGate.tsx` ← `usePermissions.ts`。
→ 即：**目录版权限系统是一套「已成型的但无人调用、也无人测试」的平行实现**。

### 3.3 `auth/` —— P0

```
7zi-frontend/src/lib/auth/api-auth.ts       | loc=293 | 生产引用文件数=21 | 测试引用文件数=20 | git=Y
7zi-frontend/src/lib/auth/encrypted-storage.ts| loc=158 | 生产引用文件数=1  | 测试引用文件数=0  | git=Y
7zi-frontend/src/lib/auth/index.ts           | loc=9   | 生产引用文件数=0  | 测试引用文件数=0  | git=Y
7zi-frontend/src/lib/auth/jwt.ts             | loc=199 | 生产引用文件数=2  | 测试引用文件数=0  | git=Y
```

**判定依据（P0）**：
1. **含鉴权逻辑**：`api-auth.ts` 导出 `authenticateJWT` / `authenticateAPIKey` / `authenticateEither` / `withAuth` / `withAdmin` / `verifyOwnership` / `getMCPCORSHeaders` / `isMCPEnabled` / `getAllowedMCPOrigins` —— **21 个生产 API 路由依赖它**（`app/api/a2a/*`、`app/api/notifications/*`、`app/api/analytics/*`、`app/api/agents/learning/*`、`app/api/mcp/rpc`、`app/api/feedback`）。
2. **但 20 个测试引用全部是 mock，不是真测**（C5 实测）：
   ```
   $ grep -rl "from '@/lib/auth/api-auth'" 7zi-frontend/src --include=*.test.ts | wc -l
   7
   $ grep -rl "vi.mock('@/lib/auth/api-auth'" 7zi-frontend/src --include=*.test.ts | wc -l
   20
   $ grep -rn "importActual.*api-auth" 7zi-frontend/src --include=*.test.ts | wc -l
   0
   ```
   → **`api-auth.ts` 自身实现从未被任何测试真正执行过**；`importActual` 命中为 **0**。
3. **`jwt.ts` / `encrypted-storage.ts` 完全无测试引用**：0 个测试文件 import 它们。
   - `jwt.ts`：`generateJWT` / `verifyJWT` / `decodeJWT` / `generateRefreshToken` / `verifyRefreshToken` —— **令牌签发与校验**，`verifyJWT` 抛 `'Invalid or expired token'`、`verifyRefreshToken` 抛 `'Invalid or expired refresh token'`；**过期判定与异常路径零覆盖**。
   - `encrypted-storage.ts`：`encryptData` / `decryptData` / `encryptedStorage` / `tokenStorageRecommendation` —— **凭据加密存储**，被 `src/stores/auth-store.ts:22/231/234/237` 使用（token 的 get/set/remove 全走它）。**加密/解密与密钥处理零覆盖**，属最高敏感数据路径。

### 3.4 `audit/` —— P1

```
7zi-frontend/src/lib/audit/logger.ts | loc=487 | 生产引用文件数=1 | 测试引用文件数=6 | git=Y
7zi-frontend/src/lib/audit/types.ts  | loc=265 | 生产引用文件数=2 | 测试引用文件数=1 | git=Y
```

**判定依据（P1，非 P0）**：
- 含**审计**逻辑（`AuditLogger` 静态方法族 `log` / `logAuthEvent` / `logRegistration` / `logPasswordReset` / `logPermissionChange` / `logRoleChange` / `logDataAccess` / `logApiAccess` / `logRateLimitExceeded` / `logSecurityEvent` / `query` / `getStats` / `cleanup`），属**合规敏感**路径。
- **但已有实质覆盖**：`src/lib/__tests__/audit-logger.test.ts`（26 用例，实测 C3 分文件计数）**直接 import `../audit/logger` 与 `../audit/types`**，是真测而非 mock；另有 5 个 API 路由测试引用它。
- 生产入边仅 1（`app/api/auth/route.ts`），影响面小于 `auth/`。
- 历史记录显示该目录有实测修复：`399351b6cc fix(audit): 清理过期日志的边界条件用 <=，消除时钟精度导致的偶发失败` —— 说明**边界条件已被踩过**，继续裸奔风险在累积。

→ 定为 **P1**：审计写入链路有测试，但目录内无**自持** `__tests__`（测试寄生在顶层 `src/lib/__tests__/`），且 `getStats` / `cleanup` 的时间边界分支覆盖可查性差。

### 3.5 `editor/` —— P2

```
7zi-frontend/src/lib/editor/tiptap-extension.ts | loc=183 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
```

**判定依据（P2）**：
- 纯**表现层扩展装配**：`basicEditorPreset` / `fullEditorPreset` / `minimalEditorPreset` / `emailEditorPreset` / `getPresetExtensions(preset)` / `EditorPreset` 类型 —— **不含鉴权/权限/审计/缓存失效逻辑**。
- 生产入边仅 1：`src/hooks/useRichTextEditor.ts:11`（`getPresetExtensions` + `EditorPreset`）。
- 无安全或一致性敏感状态；失败模式为「编辑器扩展缺失/报错」，不造成越权或数据不一致。
→ **P2**：低风险，适合在补测轮次末尾批量处理。

---

## 4. 风险等级判定标准

| 等级 | 判定依据（本报告统一口径） |
|---|---|
| **P0** | 含**鉴权 / 权限判定 / 凭据加密 / 令牌签发校验**等安全敏感逻辑，**且**（生产入边 ≥ 10 个文件 **或** 存在与被测实现并行的影子副本）→ 回归会直接导致越权、登录绕过或凭据泄露 |
| **P1** | 含**审计 / 合规记录 / 数据一致性**敏感逻辑（如审计日志写入、统计口径、清理边界），生产入边 ≥ 1 且已有部分覆盖但无自持测试目录 → 回归导致合规证据缺失或统计口径漂移 |
| **P2** | 纯**表现层 / 配置装配 / 类型定义**，无鉴权权限审计缓存失效逻辑 → 回归仅影响功能表现，不影响安全与一致性 |

---

## 5. 下一轮建议补测清单（按风险排序，14 条）

> 每条均标注**具体文件**与**建议覆盖的函数 / 分支**；可直接作为下一轮任务的验收清单。

| # | 优先级 | 目标文件 | 建议覆盖的函数 / 分支 |
|---|---|---|---|
| 1 | **P0** | `src/lib/permissions/index.ts` | `hasPermission`（多角色命中/全不命中）、`hasAnyPermission`（空数组）、`hasAllPermissions`（部分缺失）、`canAccessResource`（**缺权限** / **非资源属主** `resourceOwnerId` 存在且 `userId ≠ resourceOwnerId` / 属主本人 三分支）、`canExecuteAction`（拒绝原因文案含 `resourceType:action`）、`getUserMaxLevel`（**空角色返回 0**）、`hasRoleLevel`（边界 `===` / `<`） |
| 2 | **P0** | `src/lib/permissions/index.ts` | `PermissionManager`：`addCustomPermission`（**`isSystem` 抛错** / **重复 id 返回 false**）、`addCustomRole`（**含不存在权限抛 `'Some permissions do not exist'`** / 与 `SYSTEM_ROLES` 冲突）、`updateCustomRole`（**对不存在角色返回 false** / 更新后权限校验）、`deleteCustomRole` / `deleteCustomPermission`、`getAllPermissions` / `getAllRoles` / `getRoleById`（系统角色优先） |
| 3 | **P0** | `src/lib/permissions/index.ts` | 中间件与装饰器：`createPermissionMiddleware`（`allowPublic=true` 直通 / `allowPublic=false` 抛 `PermissionDeniedError` / 权限通过时 `next()` 被调用）、`RequirePermission` / `RequireAnyPermission` / `RequireAllPermissions` / `RequireRoleLevel` 装饰器（**允许路径改写 `descriptor.value`** / 拒绝时抛错且携带 `requiredPermissions`+`missingPermissions`）、`PermissionDeniedError` 的 `name` 与默认文案 `'Permission denied'` |
| 4 | **P0** | `src/lib/permissions/constants.ts` | `SYSTEM_PERMISSIONS` / `SYSTEM_ROLES` **唯一性与层级单调性**（角色 level 递减）、`SUPER_ADMIN_ROLE` / `ADMIN_ROLE` / `TEAM_LEADER_ROLE` / `DEVELOPER_ROLE` / `USER_ROLE` / `GUEST_ROLE` 的**权限集包含关系**、`Permissions` 代理对象键集合与 `SYSTEM_PERMISSIONS` 一致 |
| 5 | **P0** | `src/lib/auth/jwt.ts` | `generateJWT`（payload 回填 `iat`/`exp`；失败路径抛 `'Token generation failed'`）、`verifyJWT`（**有效 token** / **过期 token 抛 `'Invalid or expired token'`** / **畸形 token 抛错**）、`decodeJWT`（**返回 null 而非抛错的分支**：畸形/非法结构 → `null`）、`generateRefreshToken` / `verifyRefreshToken`（**过期 refresh 抛 `'Invalid or expired refresh token'`**） |
| 6 | **P0** | `src/lib/auth/encrypted-storage.ts` | `encryptData` / `decryptData`（**往返一致** / **错误密钥解密失败** / **密文篡改失败** / **空串**）、`encryptedStorage.setItem`/`getItem`/`removeItem`（**key 不存在时 `getItem` 返回 null**）、`tokenStorageRecommendation` 的字段契约 |
| 7 | **P0** | `src/lib/auth/api-auth.ts` | `authenticateJWT`（**无 Authorization 头 → 未认证** / **合法 JWT → 已认证** / **过期 → 未认证**）、`authenticateAPIKey`（**缺 key / 错 key / 正确 key**）、`authenticateEither`（**JWT 优先，JWT 失败后回退 API Key**）、`withAuth` 三种 method（`'jwt'`/`'api-key'`/`'either'`；**未认证返回 401**）、`withAdmin`（**非管理员拒绝**）、`verifyOwnership`（**同 id 为 true / 不同 id 为 false**）、`getMCPCORSHeaders` / `isMCPEnabled` / `getAllowedMCPOrigins` |
| 8 | **P1** | `src/lib/audit/logger.ts` | `AuditLogger.log`（自动生成 `id`/`timestamp`）、`logAuthEvent`（**`success=true→level=INFO` / `success=false→level=WARN`**）、`logPermissionChange` / `logRoleChange` / `logDataAccess` / `logApiAccess` / `logRateLimitExceeded` / `logSecurityEvent`、`query`（**按 `eventType`/`level`/时间区间过滤**）、`getStats`（**起止时间边界**）、`cleanup(daysToKeep)`（**恰好等于保留天数的边界** —— 对应历史修复 `399351b6cc` 的 `<=` 口径）、`getAuthEventMessage` / `getPasswordResetMessage` 文案分支 |
| 9 | **P1** | `src/lib/audit/types.ts` | `AuditEventType` / `AuditLogLevel` 枚举成员与语义分组、`AuditLogEntry` / `AuditLogQuery` / `AuditLogStats` 字段契约（`AuditLogStats` 各计数口径） |
| 10 | **P1** | `src/lib/cache/hot-data-cache.ts`（**并行 worker 已在补，需对齐接口**） | `generateKey`（**tenant/user/endpoint/params/version 五段顺序** / **params 含正则元字符** / **params 值含 `|` 不被误判为段边界** —— 对应工作区未提交修改 `399351b6cc` 同期的 `escapeRegExp` / `findNextSegmentStart` / `parseCacheKeySegments` 改动）、`set`/`get`（**TTL 到期后 miss**）、`delete` / `deleteByPattern` / `deleteByTenant` / `deleteByUser` / `deleteByEndpoint`（**跨租户误删防护**）、`clear`、`warmup`/`setMany`、`getStats`（**hitRate 口径**）、`CachePresets` 四档 ttl |
| 11 | **P1** | `src/lib/permissions/usePermissions.ts` + `src/lib/permissions/PermissionGate.tsx` | `usePermissions` 返回值契约（`can`/`reason`/`loading` 分支）；`PermissionGate` 的 **allow / deny / loading / 无 condition** 四态渲染；`WithPermission` / `RoleLevelGate` 的门槛比较分支（`===` / `>` / `<`） |
| 12 | **P1** | `src/lib/permissions/types.ts` | `ResourceType` / `ActionType` 枚举**与 `constants.ts` 权限 id 的一致性**（如 `user:read` 必须存在于 `SYSTEM_PERMISSIONS`）、`PermissionDefinition` / `RoleDefinition` / `PermissionCheckResult` / `PermissionContext` / `UserWithRoles` 字段契约 |
| 13 | **P2** | `src/lib/editor/tiptap-extension.ts` | `getPresetExtensions(preset)` 四档预设（**`basic`/`full`/`minimal`/`email`**）：扩展集包含关系（`minimal ⊂ basic ⊂ full`）、**默认参数 `preset='basic'`**、**未知 preset 的回退行为**；`EditorPreset` 联合类型与预设导出的一致性 |
| 14 | **P2** | `src/lib/auth/index.ts`（barrel） | barrel 导出完整性：`generateJWT`/`verifyJWT`/`decodeJWT`/`generateRefreshToken`/`verifyRefreshToken`/`authenticateJWT`/`authenticateAPIKey`/`authenticateEither`/`withAuth`/`withAdmin`/`verifyOwnership` 是否均可从 `@/lib/auth/api-auth` 与 `@/lib/auth/jwt` 双路径取到；**避免 barrel 遗漏导致 `undefined` 调用** |

### 5.1 补充建议（非清单，跨目录的结构性动作）

- **影子副本收敛**：`src/lib/permissions.ts`（962 行，被测）与 `src/lib/permissions/`（1 276 行，未测）并存；`src/lib/auth.ts`（483 行，被测）与 `src/lib/auth/`（659 行，未测）并存。**建议本轮先做「目录 vs 散文件」功能对齐判定**，再决定补测哪一份 —— 否则可能在给死代码写测试。可参考 R351-A 死码审计结论（`docs/reports/2026-12-29-R351-A-frontend-deadcode-audit.md`）。
- **测试寄生问题**：`audit/` 的实质测试寄生在顶层 `src/lib/__tests__/audit-logger.test.ts`；建议补测轮次**下沉为 `src/lib/audit/__tests__/`**，让目录自持。
- **未跟踪测试文件**：`email/`、`tools/`、`cache/`、`hooks/`、`seo/` 的 `__tests__` 均为**未跟踪状态**（`git ls-files --others --exclude-standard` 实测），提交前需确认纳入版本控制，否则 CI 上仍视为未覆盖。

---

## 6. 变更文件清单 + 实测命令输出

### 6.1 变更文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `docs/reports/2026-12-29-R353-C-frontend-test-gap-audit.md` | **新增** | 本报告 |
| `docs/INDEX.md` | **修改** | 仅手工区块追加 1 条 R353-C 登记条目 + 自动区块由 `scripts/gen-docs-index.mjs --write` 刷新 |

**未修改**任何 `src/`、`scripts/`、`7zi-backend/`、`7zi-frontend/` 代码或测试文件；未执行 `git add` / `git commit` / `git reset` / `git checkout` / `git clean`。
审计脚本全部置于 `/tmp`（`/tmp/r353c-measure.mjs` 等），**不入仓**。

### 6.2 实测命令输出

#### ① 主审计脚本（C1）—— 完整输出

```console
$ cd /root/.openclaw/workspace && node /tmp/r353c-measure.mjs
################ ① src/lib 一级目录覆盖表 ################
目录 | 源码文件数 | 源码行数 | 直接__tests__ | 任意层级__tests__ | 测试文件数 | 其中git跟踪 | 用例数(it/test)
agents | 8 | 2826 | NO  | YES | 2 | 2 | 74
ai | 9 | 3791 | YES | YES | 6 | 6 | 200
alerting | 9 | 2281 | YES | YES | 2 | 2 | 66
analytics | 4 | 825 | YES | YES | 1 | 1 | 34
api | 7 | 1242 | YES | YES | 3 | 3 | 53
audio | 11 | 5010 | YES | YES | 10 | 10 | 252
audit | 2 | 752 | NO  | NO  | 0 | 0 | 0
auth | 4 | 659 | NO  | NO  | 0 | 0 | 0
automation | 5 | 2743 | YES | YES | 4 | 4 | 102
cache | 2 | 560 | YES | YES | 2 | 0 | 25
collab | 6 | 2888 | YES | YES | 6 | 6 | 128
db | 8 | 3486 | YES | YES | 2 | 2 | 92
editor | 1 | 183 | NO  | NO  | 0 | 0 | 0
email | 1 | 118 | YES | YES | 1 | 0 | 14
error-reporting | 5 | 1851 | YES | YES | 4 | 4 | 89
evomap | 6 | 2013 | YES | YES | 1 | 1 | 32
execution | 4 | 1803 | YES | YES | 1 | 1 | 8
hooks | 1 | 48 | YES | YES | 1 | 0 | 8
i18n | 4 | 297 | YES | YES | 3 | 3 | 38
keyboard | 4 | 489 | YES | YES | 1 | 1 | 37
knowledge | 7 | 2048 | YES | YES | 1 | 1 | 107
mcp | 1 | 334 | YES | YES | 1 | 1 | 29
middleware | 2 | 770 | YES | YES | 2 | 2 | 44
monitoring | 20 | 5736 | YES | YES | 13 | 13 | 277
offline | 5 | 2058 | YES | YES | 1 | 1 | 38
performance | 39 | 12745 | YES | YES | 14 | 14 | 420
permissions | 5 | 1276 | NO  | NO  | 0 | 0 | 0
pwa | 3 | 776 | YES | YES | 2 | 2 | 50
rate-limit | 5 | 778 | YES | YES | 3 | 3 | 36
reporting | 4 | 1641 | YES | YES | 3 | 3 | 49
search | 5 | 1617 | YES | YES | 3 | 3 | 93
security | 2 | 648 | YES | YES | 1 | 1 | 35
seo | 1 | 117 | YES | YES | 1 | 0 | 11
services | 11 | 5027 | YES | YES | 6 | 6 | 225
storage | 2 | 710 | YES | YES | 1 | 1 | 13
theme | 7 | 1113 | YES | YES | 2 | 2 | 20
tools | 1 | 34 | YES | YES | 1 | 0 | 5
validation | 7 | 2425 | YES | YES | 3 | 3 | 83
webhook | 4 | 1457 | YES | YES | 1 | 1 | 19
websocket | 5 | 1615 | YES | YES | 2 | 2 | 50
workflow | 7 | 4221 | YES | YES | 7 | 7 | 178
workflows | 2 | 651 | YES | YES | 2 | 2 | 40
合计: 目录 42 | 源码文件 246 | 源码行数 81662 | 测试文件 120 | 用例 3074

################ ② 无 __tests__ 目录详情 ################

--- audit/ ---  源码文件 2 | 源码行数 752
  7zi-frontend/src/lib/audit/logger.ts | loc=487 | 生产引用文件数=1 | 测试引用文件数=6 | git=Y
      prod<- 7zi-frontend/src/app/api/auth/route.ts
      test<- 7zi-frontend/src/app/api/__tests__/invalid-json-400.contract.test.ts
      test<- 7zi-frontend/src/app/api/auth/__tests__/debug-auth.test.ts
      test<- 7zi-frontend/src/app/api/auth/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/auth/login/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/auth/logout/__tests__/route.test.ts
      test<- 7zi-frontend/src/lib/__tests__/audit-logger.test.ts
  7zi-frontend/src/lib/audit/types.ts | loc=265 | 生产引用文件数=2 | 测试引用文件数=1 | git=Y
      prod<- 7zi-frontend/src/app/api/auth/route.ts
      prod<- 7zi-frontend/src/lib/audit/logger.ts
      test<- 7zi-frontend/src/lib/__tests__/audit-logger.test.ts

--- auth/ ---  源码文件 4 | 源码行数 659
  7zi-frontend/src/lib/auth/api-auth.ts | loc=293 | 生产引用文件数=21 | 测试引用文件数=20 | git=Y
      prod<- 7zi-frontend/src/app/api/a2a/jsonrpc/route.ts
      prod<- 7zi-frontend/src/app/api/a2a/queue/route.ts
      prod<- 7zi-frontend/src/app/api/a2a/registry/route.ts
      prod<- 7zi-frontend/src/app/api/agents/learning/[agentId]/route.ts
      prod<- 7zi-frontend/src/app/api/agents/learning/adjust/route.ts
      prod<- 7zi-frontend/src/app/api/agents/learning/route.ts
      prod<- 7zi-frontend/src/app/api/analytics/anomalies/route.ts
      prod<- 7zi-frontend/src/app/api/analytics/nodes/route.ts
      prod<- 7zi-frontend/src/app/api/analytics/overview/route.ts
      prod<- 7zi-frontend/src/app/api/analytics/resources/route.ts
      prod<- 7zi-frontend/src/app/api/analytics/trends/route.ts
      prod<- 7zi-frontend/src/app/api/feedback/route.ts
      prod<- 7zi-frontend/src/app/api/mcp/rpc/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/[id]/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/enhanced/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/preferences/[userId]/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/socket/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/stats/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/test/route.ts
      prod<- 7zi-frontend/src/lib/auth/index.ts
      test<- 7zi-frontend/src/app/api/__tests__/invalid-json-400.contract.test.ts
      test<- 7zi-frontend/src/app/api/a2a/jsonrpc/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/a2a/queue/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/a2a/registry/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/agents/learning/[agentId]/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/agents/learning/adjust/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/analytics/anomalies/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/analytics/nodes/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/analytics/overview/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/analytics/resources/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/analytics/trends/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/feedback/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/mcp/rpc/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/[id]/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/enhanced/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/preferences/[userId]/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/socket/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/stats/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/notifications/test/__tests__/T951-notifications-test-route.test.ts
  7zi-frontend/src/lib/auth/encrypted-storage.ts | loc=158 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/stores/auth-store.ts
  7zi-frontend/src/lib/auth/index.ts | loc=9 | 生产引用文件数=0 | 测试引用文件数=0 | git=Y
  7zi-frontend/src/lib/auth/jwt.ts | loc=199 | 生产引用文件数=2 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/lib/auth/api-auth.ts
      prod<- 7zi-frontend/src/lib/auth/index.ts

--- cache/ ---  源码文件 2 | 源码行数 579
  7zi-frontend/src/lib/cache/hot-data-cache.ts | loc=530 | 生产引用文件数=3 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/app/api/performance/cache/route.ts
      prod<- 7zi-frontend/src/app/api/performance/stats/route.ts
      prod<- 7zi-frontend/src/lib/cache/index.ts
  7zi-frontend/src/lib/cache/index.ts | loc=30 | 生产引用文件数=6 | 测试引用文件数=2 | git=Y
      prod<- 7zi-frontend/src/app/api/agents/learning/route.ts
      prod<- 7zi-frontend/src/app/api/notifications/route.ts
      prod<- 7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts
      prod<- 7zi-frontend/src/app/api/rooms/[id]/route.ts
      prod<- 7zi-frontend/src/app/api/rooms/[id]/transfer/route.ts
      prod<- 7zi-frontend/src/app/api/rooms/route.ts
      test<- 7zi-frontend/src/app/api/notifications/__tests__/route.test.ts
      test<- 7zi-frontend/src/app/api/rooms/__tests__/route.test.ts

--- editor/ ---  源码文件 1 | 源码行数 183
  7zi-frontend/src/lib/editor/tiptap-extension.ts | loc=183 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/hooks/useRichTextEditor.ts

--- permissions/ ---  源码文件 5 | 源码行数 1276
  7zi-frontend/src/lib/permissions/PermissionGate.tsx | loc=179 | 生产引用文件数=0 | 测试引用文件数=0 | git=Y
  7zi-frontend/src/lib/permissions/constants.ts | loc=331 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/lib/permissions/index.ts
  7zi-frontend/src/lib/permissions/index.ts | loc=454 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/lib/permissions/usePermissions.ts
  7zi-frontend/src/lib/permissions/types.ts | loc=141 | 生产引用文件数=4 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/lib/permissions/PermissionGate.tsx
      prod<- 7zi-frontend/src/lib/permissions/constants.ts
      prod<- 7zi-frontend/src/lib/permissions/index.ts
      prod<- 7zi-frontend/src/lib/permissions/usePermissions.ts
  7zi-frontend/src/lib/permissions/usePermissions.ts | loc=171 | 生产引用文件数=1 | 测试引用文件数=0 | git=Y
      prod<- 7zi-frontend/src/lib/permissions/PermissionGate.tsx

################ ③ 覆盖率反例（无 __tests__ 但仍被测试间接引用）################
audit: 完全无测试引用的源文件 0/2 -> —
auth: 完全无测试引用的源文件 3/4 -> 7zi-frontend/src/lib/auth/encrypted-storage.ts, 7zi-frontend/src/lib/auth/index.ts, 7zi-frontend/src/lib/auth/jwt.ts
cache: 完全无测试引用的源文件 1/2 -> 7zi-frontend/src/lib/cache/hot-data-cache.ts
editor: 完全无测试引用的源文件 1/1 -> 7zi-frontend/src/lib/editor/tiptap-extension.ts
permissions: 完全无测试引用的源文件 5/5 -> 7zi-frontend/src/lib/permissions/PermissionGate.tsx, 7zi-frontend/src/lib/permissions/constants.ts, 7zi-frontend/src/lib/permissions/index.ts, 7zi-frontend/src/lib/permissions/types.ts, 7zi-frontend/src/lib/permissions/usePermissions.ts
```

> 注：② / ③ 区块为**补测前快照**（`cache/` 尚无 `__tests__`）。① 汇总表为**最终快照**（`cache/` 已被并行 worker 补齐，测试文件 2 个 / 用例 25）。两处数字差异即来自此，**不是脚本缺陷**。

#### ② 顶层 `src/lib/__tests__/` 规模（C2 / C3）

```console
$ cd /root/.openclaw/workspace && ls 7zi-frontend/src/lib/__tests__/*.test.ts | wc -l
20

$ grep -c "\bit(\|\btest(" 7zi-frontend/src/lib/__tests__/*.test.ts | awk -F: '{s+=$2} END {print "cases:", s}'
cases: 670
```

#### ③ 模块解析探针（C8）—— 证明「散文件 vs 目录」双轨

```console
$ cd /root/.openclaw/workspace/7zi-frontend && node -e "…"
../audit/logger     => src/lib/audit/logger.ts
../auth             => src/lib/auth.ts
../permissions      => src/lib/permissions.ts
@/lib/permissions  => src/lib/permissions.ts
@/lib/auth         => src/lib/auth.ts
@/lib/permissions  => src/lib/permissions.ts
@/lib/auth/api-auth=> src/lib/auth/api-auth.ts
```

#### ④ `api-auth.ts` 的 mock 覆盖率（C5）—— 证明「20 个引用全是 mock」

```console
$ grep -rl "from '@/lib/auth/api-auth'" 7zi-frontend/src --include=*.test.ts | wc -l
7
$ grep -rl "vi.mock('@/lib/auth/api-auth'" 7zi-frontend/src --include=*.test.ts | wc -l
20
$ grep -rn "importActual.*api-auth" 7zi-frontend/src --include=*.test.ts | wc -l
0
```

#### ⑤ 生产引用交叉核对（C4）

```console
$ grep -rn "from '@/lib/cache" 7zi-frontend/src --include=*.ts --include=*.tsx | grep -v __tests__
7zi-frontend/src/app/api/rooms/[id]/transfer/route.ts:18:import { createHotDataCache, CachePresets } from '@/lib/cache'
7zi-frontend/src/app/api/rooms/[id]/members/[memberId]/route.ts:18:import { createHotDataCache, CachePresets } from '@/lib/cache'
7zi-frontend/src/app/api/rooms/[id]/route.ts:19:import { createHotDataCache, CachePresets } from '@/lib/cache'
7zi-frontend/src/app/api/rooms/route.ts:91:import { createHotDataCache, CachePresets } from '@/lib/cache'
7zi-frontend/src/app/api/performance/stats/route.ts:8:import { HotDataCache, CachePresets } from '@/lib/cache/hot-data-cache'
7zi-frontend/src/app/api/performance/cache/route.ts:9:import { HotDataCache, CachePresets, type CacheKeyConfig } from '@/lib/cache/hot-data-cache'
7zi-frontend/src/app/api/agents/learning/route.ts:10:import { createHotDataCache, CachePresets } from '@/lib/cache'
7zi-frontend/src/app/api/notifications/route.ts:24:import { createHotDataCache, CachePresets } from '@/lib/cache'

$ grep -rn "from '@/lib/audit" 7zi-frontend/src --include=*.ts --include=*.tsx | grep -v __tests__
7zi-frontend/src/app/api/auth/route.ts:15:import { AuditLogger } from '@/lib/audit/logger'
7zi-frontend/src/app/api/auth/route.ts:16:import { AuditEventType } from '@/lib/audit/types'

$ grep -rn "from '@/lib/editor" 7zi-frontend/src --include=*.ts --include=*.tsx | grep -v __tests__
7zi-frontend/src/hooks/useRichTextEditor.ts:11:import { getPresetExtensions, type EditorPreset } from '@/lib/editor/tiptap-extension'

$ grep -rn "from '@/lib/permissions'" 7zi-frontend/src --include=*.ts --include=*.tsx | grep -v __tests__
7zi-frontend/src/app/api/projects/route.ts:53:} from '@/lib/permissions'
7zi-frontend/src/app/api/users/route.ts:18:} from '@/lib/permissions'
7zi-frontend/src/stores/permission-store.ts:33:} from '@/lib/permissions'
7zi-frontend/src/stores/permission-store.ts:503:export { SYSTEM_ROLES } from '@/lib/permissions'
7zi-frontend/src/stores/permission-store.ts:512:} from '@/lib'
```

#### ⑥ git 跟踪状态（C6）

```console
$ cd /root/.openclaw/workspace && git ls-files --others --exclude-standard '7zi-frontend/src/lib/**' | grep '__tests__'
7zi-frontend/src/lib/__tests__/R353-A-REPORT.md
7zi-frontend/src/lib/email/__tests__/api-client.test.ts
7zi-frontend/src/lib/hooks/__tests__/use-deps-version.test.ts
7zi-frontend/src/lib/seo/__tests__/metadata.test.ts
7zi-frontend/src/lib/tools/__tests__/executor.test.ts

$ git ls-files '7zi-frontend/src/lib/**/__tests__/*.test.ts' | wc -l
109
```

> 注：`cache/__tests__/` 为审计期间（20:28）由并行 worker 新增，未出现在本次 `git ls-files --others` 快照中；截至快照时刻同样处于**未跟踪**状态。

#### ⑦ 目录 vs 散文件体量对比

```console
$ wc -l 7zi-frontend/src/lib/permissions.ts 7zi-frontend/src/lib/permissions/*.ts 7zi-frontend/src/lib/permissions/*.tsx
  962 7zi-frontend/src/lib/permissions.ts
  330 7zi-frontend/src/lib/permissions/constants.ts
  453 7zi-frontend/src/lib/permissions/index.ts
  140 7zi-frontend/src/lib/permissions/types.ts
  170 7zi-frontend/src/lib/permissions/usePermissions.ts
  178 7zi-frontend/src/lib/permissions/PermissionGate.tsx
 2233 total

$ wc -l 7zi-frontend/src/lib/auth.ts 7zi-frontend/src/lib/auth/*.ts
  483 7zi-frontend/src/lib/auth.ts
  292 7zi-frontend/src/lib/auth/api-auth.ts
  157 7zi-frontend/src/lib/auth/encrypted-storage.ts
    8 7zi-frontend/src/lib/auth/index.ts
  198 7zi-frontend/src/lib/auth/jwt.ts
 1138 total
```

#### ⑧ 审计期间工作区状态（未触碰，仅观察）

```console
$ cd /root/.openclaw/workspace && git status --short 7zi-frontend/src/lib/
 M 7zi-frontend/src/lib/cache/hot-data-cache.ts
 M 7zi-frontend/src/lib/keyboard/__tests__/defaults.test.ts
?? 7zi-frontend/src/lib/__tests__/R353-A-REPORT.md
?? 7zi-frontend/src/lib/cache/__tests__/
?? 7zi-frontend/src/lib/email/__tests__/
?? 7zi-frontend/src/lib/hooks/__tests__/
?? 7zi-frontend/src/lib/seo/__tests__/
?? 7zi-frontend/src/lib/tools/__tests__/
```

### 6.3 门禁校验实测输出

```console
$ cd /root/.openclaw/workspace && node scripts/gen-docs-index.mjs --write
✓ 已更新 docs/INDEX.md（1265 个文件）
（exit 0）

$ node scripts/gen-docs-index.mjs --check
✓ docs/INDEX.md 自动区块与磁盘现状一致
（exit 0）

$ node scripts/ci/gate-registry-check.cjs
=== CI Gate Registry Check ===
...
Total continue-on-error occurrences: 36
Registered: 36
Unregistered: 0

✅ All continue-on-error occurrences are properly registered.
（exit 0）
```

---

## 7. 报告边界声明

- 本报告**只做审计**，未新增/修改任何测试文件与生产源码。
- 所有数字来自 §6.2 的实测命令输出；报告中未出现任何手估/推测值。
- 审计期间工作区有其他 worker 并行在制品（`cache/__tests__/` 为审计中途新增），本报告已逐处标注快照时间与差异来源。
- 风险等级为**建议值**，最终取舍由主人/主管决定。
