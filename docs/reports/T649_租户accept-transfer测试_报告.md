# T649 — 租户 accept / transfer 端点测试补齐报告

**任务**：T649（承接 T643 P0「accept / transfer 两端点 0 测试引用」）
**范围**：仅补测试，不改业务逻辑。
**日期**：2026-12-09

---

## 1. 端点定位（全仓搜索结论）

以 `accept` / `transfer` / `tenant` 关键词全仓定位，确认目标 route 文件为**两个**：

| 端点 | 文件 | 方法 |
| --- | --- | --- |
| 接受租户邀请 | `src/app/api/v1/tenants/accept/route.ts` | POST |
| 跨租户转移用户 | `src/app/api/v1/tenants/transfer/route.ts` | POST |

其依赖的真实实现：
- `src/lib/auth/tenant/middleware.ts` —— `tenantAuthMiddleware`（transfer 用）
- `src/lib/auth/tenant/service.ts` —— `TenantAuthService.acceptInvite / transferUser`
- `src/lib/auth/tenant/cross-tenant.ts` —— `CrossTenantAccessControl.acceptInvite / transferUser`（真正的租户隔离逻辑）
- `src/lib/auth/tenant/context.ts` —— `TenantContextManager`（isAdmin / isOwner 推导）

**改前现状**：`src/app/api/v1/tenants/__tests__/` 下只有 invite / login / switch 三个测试文件，
accept 与 transfer 目录**无 `__tests__`**；`src/lib/auth/tenant/__tests__/` 下亦无
`cross-tenant` 覆盖。确认「0 测试引用」属实。

---

## 2. 真实实现精读（文件:行号证据）

### 2.1 `POST /api/v1/tenants/accept`（`src/app/api/v1/tenants/accept/route.ts`）

| 环节 | 行号 | 实际语义 |
| --- | --- | --- |
| 请求方法 | L11 | 仅 POST |
| 鉴权方式 | L30-42 | **未复用 `tenantAuthMiddleware`**，而是自己读 `authorization` header，要求 `Bearer ` 前缀；否则 401 `UNAUTHORIZED` |
| 凭据校验 | L45 | `tenantAuthService.verifyAndGetContext(token)`；L47-58 为 null → 401 `INVALID_TOKEN` |
| 参数校验 | L16-27 | `!body.token` → 400 `INVALID_REQUEST` |
| 业务调用 | L61 | `tenantAuthService.acceptInvite(context.userId, body.token)` |
| 业务失败 | L63-65 | `success === false` → 400，响应体**原样回显 result**（含 `error` 字符串） |
| 成功 | L67 | 200 |
| 异常 | L68-80 | 500 `INTERNAL_ERROR` |

### 2.2 `POST /api/v1/tenants/transfer`（`src/app/api/v1/tenants/transfer/route.ts`）

| 环节 | 行号 | 实际语义 |
| --- | --- | --- |
| 请求方法 | L12 | 仅 POST |
| 鉴权方式 | L15-18 | **复用真实 `tenantAuthMiddleware(request)`**；中间件返回 `NextResponse` 时直接透传（其 401/403/404 由此产生） |
| 参数校验 | L24-35 | 缺 `userId` / `sourceTenantId` / `targetTenantId` / `targetRole` 任一 → 400 `INVALID_REQUEST` |
| 业务调用 | L38 | `tenantAuthService.transferUser(context, body)` |
| 业务失败 | L40-42 | `success === false` → **400**（不是 403） |
| 成功 | L44 | 200 |
| 异常 | L45-57 | 500 `INTERNAL_ERROR` |

### 2.3 租户隔离依据（`src/lib/auth/tenant/middleware.ts`）

| 拒绝语义 | 行号 | 状态码 |
| --- | --- | --- |
| 无 token | L167-179 | 401 `AUTHENTICATION_REQUIRED` |
| token 非法/过期 | L182-194 | 401 `INVALID_TOKEN` |
| 租户不存在 | L197-209 | 404 `TENANT_NOT_FOUND` |
| 租户非 active | L211-222 | 403 `TENANT_INACTIVE` |
| **调用者不是该租户成员** | L225-241 | **403 `ACCESS_DENIED`**（租户隔离的核心闸门） |

### 2.4 业务层租户隔离依据（`src/lib/auth/tenant/cross-tenant.ts`）

**`acceptInvite`（L149-227）**
- L155-165 按 `token` 精确匹配 `status='pending'` 的邀请
- L167-172 找不到 → `'Invalid or expired invite'`
- L174-184 过期 → 置 `expired` + `'Invite has expired'`
- L186-197 用户邮箱与邀请邮箱不匹配 → 拒绝（防跨用户盗用邀请）
- L199-204 `addMember(invite.tenant_id, userId, invite.role)`
- L206-210 邀请置 `accepted`

**`transferUser`（L232-325）**
- L238-246 **必须同时是源租户与目标租户成员**，否则 `'You must be a member of both source and target tenants'`
- L255-260 `adminContext.isAdmin` 必须为 true，否则 `'Admin privileges required in both tenants'`
- L262-271 源/目标租户都必须存在
- L273-284 被转移人必须在源租户
- L286-297 被转移人不得已在目标租户
- L299-307 `removeMember(source)` → `addMember(target)`

**注意**：端点层对业务失败的统一语义是 **400**（`transfer/route.ts` L40-42、`accept/route.ts` L63-65），
不是 403。测试按**实现的实际语义**断言，不臆造 403。

---

## 3. 落盘文件

| 文件 | 用例数 | 覆盖对象 |
| --- | --- | --- |
| `src/app/api/v1/tenants/accept/__tests__/route.test.ts` | 12 | accept 端点全部状态码分支 |
| `src/app/api/v1/tenants/transfer/__tests__/route.test.ts` | 15 | transfer 端点分支 + **真实中间件**的 401/403/404 |
| `src/lib/auth/tenant/__tests__/cross-tenant.test.ts` | 11 | **真实** `cross-tenant.ts` 的租户隔离与成员校验 |

合计 **38 个新用例**。

### Mock 边界策略（对齐 T648）

- `accept` 端点：只桩外部边界 `@/lib/auth/tenant` 的 `tenantAuthService`，端点层状态码分支被真实验证。
- `transfer` 端点：`@/lib/auth/tenant` 用 **`importOriginal` 恢复真实 `tenantAuthMiddleware` / `generateTenantToken`**，
  只替换 `tenantAuthService.transferUser`；`@/lib/tenant/service` 作为 DB 边界整体桩掉。
  这样 401/403/404 全部由**真实中间件**产生（不是手搓的假响应），杜绝假绿。
  （注：全局 `tests/setup.ts` → `src/test/vi-mocks.ts` 当前**没有**租户中间件的 always-admin 桩 —— 
  T643 报告所述 always-admin 桩针对的是 `@/lib/auth/middleware-rbac`；即便如此，本文件仍显式
  `importOriginal`，防止将来 setup 增加桩后本文件失效。）
- `cross-tenant` 单：打**真实实现**，只桩 `@/lib/db` 与 `@/lib/tenant/service` 两个外部边界。

### 防假绿（拒绝路径可观测性）

每条拒绝用例都额外断言：
- 下游服务函数 **未被调用**（`expect(mock).not.toHaveBeenCalled()`）；
- 响应体**不回显**受保护值（邀请 token、邀请邮箱、被转移用户 id、目标租户 id、哨兵角色、异常详情）；
- 需要时断言调用顺序（`removeMember` 先于 `addMember`，用 `invocationCallOrder`）。

---

## 4. 端点 × 场景覆盖矩阵

### POST /api/v1/tenants/accept

| 场景 | 期望状态 | 期望响应体 | 覆盖用例 |
| --- | --- | --- | --- |
| 无 Authorization header | 401 | `error.code='UNAUTHORIZED'` | ✔ |
| Authorization 非 Bearer 前缀 | 401 | `error.code='UNAUTHORIZED'` | ✔ |
| Bearer token 校验失败（context=null） | 401 | `error.code='INVALID_TOKEN'` | ✔ |
| 缺 `token` 字段 | 400 | `error.code='INVALID_REQUEST'`, `message='token is required'` | ✔ |
| `token` 为空字符串 | 400 | `INVALID_REQUEST` | ✔ |
| 邀请业务拒绝（邮箱不匹配） | 400 | 回显业务 `error`，**不含** token / 邮箱 | ✔ |
| 邀请过期 | 400 | `error='Invite has expired'` | ✔ |
| 合法调用方接受邀请 | 200 | `success=true`，`acceptInvite(userId, token)` 被调用一次 | ✔ |
| 鉴权服务抛异常 | 500 | `INTERNAL_ERROR` | ✔ |
| acceptInvite 抛异常 | 500 | `INTERNAL_ERROR`，**不回显**异常细节 | ✔ |
| 请求体非法 JSON | 500 | `INTERNAL_ERROR` | ✔ |

### POST /api/v1/tenants/transfer

| 场景 | 期望状态 | 期望响应体 | 覆盖用例 |
| --- | --- | --- | --- |
| 无 Authorization header | 401 | `error.code='AUTHENTICATION_REQUIRED'` | ✔ |
| 非法 JWT | 401 | `error.code='INVALID_TOKEN'` | ✔ |
| token 租户不存在 | 404 | `TENANT_NOT_FOUND` | ✔ |
| 租户非 active | 403 | `TENANT_INACTIVE` | ✔ |
| **调用者非该租户成员（越权）** | **403** | `ACCESS_DENIED` + 不泄露目标用户/角色 | ✔ |
| 缺 `userId` | 400 | `INVALID_REQUEST`，message 含 `userId` | ✔ |
| 缺 `sourceTenantId` | 400 | `INVALID_REQUEST` | ✔ |
| 缺 `targetTenantId` | 400 | `INVALID_REQUEST` | ✔ |
| 缺 `targetRole` | 400 | `INVALID_REQUEST` | ✔ |
| 业务拒绝（非双租户管理员） | 400 | 回显业务 `error` | ✔ |
| 业务拒绝（不在源租户） | 400 | 回显业务 `error` | ✔ |
| 合法管理员转移 | 200 | `success=true`，`transferUser(context, body)` 收到正确入参 | ✔ |
| transferUser 抛异常 | 500 | `INTERNAL_ERROR`，**不回显**异常细节 | ✔ |
| 请求体非法 JSON | 500 | `INTERNAL_ERROR` | ✔ |

### 真实租户隔离逻辑（cross-tenant.ts）

| 场景 | 期望 | 覆盖用例 |
| --- | --- | --- |
| 邀请 token 无效 | `success=false`，**无任何写入** | ✔ |
| 邀请已过期 | 标记 `expired`，不加成员 | ✔ |
| **邮箱不匹配（跨用户盗用邀请）** | 拒绝，不加成员、不写 DB | ✔ |
| 邮箱匹配 | `addMember(tenant, user, role)` + 邀请置 `accepted` | ✔ |
| **非源租户成员** | 拒绝，`removeMember`/`addMember` 均未调用 | ✔ |
| **非目标租户成员** | 拒绝，均未调用 | ✔ |
| **非管理员（双租户成员也不行）** | 拒绝，均未调用 | ✔ |
| 源/目标租户不存在 | 拒绝，均未调用 | ✔ |
| 被转移人不在源租户 | 拒绝，均未调用 | ✔ |
| 被转移人已在目标租户 | 拒绝，均未调用 | ✔ |
| 合法转移 | 移出源 → 移入目标（顺序断言） | ✔ |

---

## 5. 改前 / 改后测试数

**改前基线**（`npx vitest run src/app/api/v1/tenants/__tests__ src/lib/auth/tenant/__tests__`）：

```
Test Files  3 failed | 2 passed (5)
     Tests  17 failed | 71 passed (88)
```

**改后**（`npx vitest run src/app/api/v1/tenants src/lib/auth/tenant`）：

```
Test Files  3 failed | 5 passed (8)
     Tests  17 failed | 109 passed (126)
```

新增文件单独跑：

```
 ✓ src/app/api/v1/tenants/accept/__tests__/route.test.ts (12 tests)
 ✓ src/app/api/v1/tenants/transfer/__tests__/route.test.ts (15 tests)
 ✓ src/lib/auth/tenant/__tests__/cross-tenant.test.ts (11 tests)
 Test Files  3 passed (3)
      Tests  38 passed (38)
```

- 失败数**完全不变（17 → 17）**，通过数 71 → 109（+38 = 本单新增）。
- **零新增失败**。

### 既存失败逐例说明（与本单无关）

失败的 3 个文件**均未被本单触碰**：`src/app/api/v1/tenants/__tests__/{invite,login,switch}.test.ts`。
共 17 例：

| 文件 | 失败用例数 | 失败用例名 |
| --- | --- | --- |
| `__tests__/switch.test.ts` | 5 | should switch tenant successfully / should reject switch without targetTenantId / should reject switch to non-member tenant / should reject switch to non-existent tenant / should set token cookie on successful switch |
| `__tests__/invite.test.ts` | 5 | should send invitation successfully with valid parameters / should reject invitation without targetTenantId / should reject invitation without email / should reject invitation without role / should handle invitation failure |
| `__tests__/login.test.ts` | 7 | should login successfully with valid credentials / should reject login without email / should reject login without password / should reject login with invalid credentials / should reject login for inactive user / should handle empty request body / should handle internal server error |

**根因（与 T649 无关）**：这些测试文件 `import { POST } from '../route'`，
即导入的是 `src/app/api/v1/tenants/route.ts`（父级聚合路由），
而它们 `vi.mock('@/lib/auth/tenant')` 的桩**没有覆盖真实中间件**，
于是请求落到真实的 `requireIdentity` → `verifyTenantToken`
（`src/lib/auth/tenant/middleware.ts:91`），触发：

```
TypeError: __vite_ssr_import_2__.logger.debug is not a function
    at verifyTenantToken (src/lib/auth/tenant/middleware.ts:91:14)
```

即 `src/app/api/v1/tenants/__tests__/` 下三个老文件的**导入路径/桩不匹配**，
与 accept / transfer 无关。本单未修改这三个文件，也未修改 `middleware.ts` / `cross-tenant.ts`
（两者在工作开始前即有未提交改动，已包含在 `/tmp/t649-backup-pre.patch` 备份中，共 190 个 diff 段）。
如需修复这三个存量文件，应另开单（本单纪律限定范围）。

---

## 6. 缺陷结论

**零缺陷。** 未发现需要修复的越权 / 数据越界缺陷，**未改动任何业务逻辑文件**。

依据与已固化的边界：

1. **accept 端点无鉴权绕过**：L30-42 强制 `Bearer ` 前缀，L45-58 强制 `verifyAndGetContext` 校验 token，
   无效 token 直接 401 且 `acceptInvite` 不被调用（已用 `not.toHaveBeenCalled()` 固化）。
2. **accept 端点的跨用户盗用邀请**已被业务层拦下：
   `cross-tenant.ts` L186-197 校验调用者邮箱与邀请邮箱一致，不一致即拒绝且不加成员（已固化）。
3. **transfer 端点越权**由真实中间件 `middleware.ts` L225-241 拦截（非成员 → 403 `ACCESS_DENIED`），
   且在进入业务层之前触发，`transferUser` 从未被调用（已固化）。
4. **transfer 的双租户成员 + 管理员**要求在业务层强制：
   `cross-tenant.ts` L238-246 / L255-260。两道闸门均已固化。
5. **拒绝路径无数据回显**：已对邀请 token、邀请邮箱、被转移用户 id、目标租户 id、
   哨兵角色、异常详情逐一做「响应体不含」断言。

**潜在设计观察（非本单缺陷，不改代码）**：
transfer 端点对「业务层权限失败」返回 **400**（`transfer/route.ts` L40-42），
而语义上更贴近 403。这是实现的既有选择，本单按**实现实际语义**断言，
未擅自改动状态码（改状态码属于业务语义变更，超出本单「只补测试」纪律）。

---

## 7. 验证清单

- [x] 改前基线已记录（17 failed / 71 passed）
- [x] 3 个测试文件实际落盘
- [x] 新增用例复跑全绿（38/38）
- [x] 既有测试零新增失败（17 → 17，用例名逐一比对一致）
- [x] `git diff --check` 对 3 个触碰文件干净（exit 0）
- [x] 未执行 force push / reset --hard / clean / commit / push
- [x] 未触碰 `.env.*`
- [x] 未跑全仓 `tsc --noEmit`（只跑聚焦 vitest）
- [x] 未改动业务逻辑文件（`cross-tenant.ts` / `middleware.ts` 的改动为本单开始前既有）

---

## 8. 卡点说明

无阻塞卡点。仅一项**范围外**观察：`src/app/api/v1/tenants/__tests__/` 下 invite / login / switch
三个存量测试文件存在导入路径与桩不匹配导致的 17 例既存失败（详见 §5），
按本单纪律（只补 accept/transfer 测试、不扩大范围）未予修改。
