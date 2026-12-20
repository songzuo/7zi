# R299-B 报告 · 通知批量操作 API

> 任务：`POST /api/notifications/bulk`
> 执行：R299-B 子代理 ｜ 日期：2026-12-21
> 基线 HEAD：`fdc04534ee` ｜ 分支：`main`
> 范围：`src/app/api/notifications/bulk/route.ts`（新建）、`src/lib/db/notifications.ts`、`src/lib/notifications/store.ts`

---

## 1. 背景与根因

`BulkNotificationAction` 类型在 `src/types/notifications.ts` 已定义：

```ts
export interface BulkNotificationAction {
  notification_ids: string[]
  action: 'mark_read' | 'mark_unread' | 'archive' | 'delete'
}
```

但**全仓没有任何实现** —— 既没有路由，也没有对应的 DB 批量函数、store 批量 action。
这是典型的"有类型无实现"功能缺口（前端无法发起批量操作，只能逐条调 `PATCH /api/notifications/[id]`，
N 次网络往返，且没有「一条失败不阻断其余」的语义）。

**定性：生产代码缺失（不是测试断言过期）。** 本任务即补齐该缺口。

---

## 2. API 契约

### 2.1 `POST /api/notifications/bulk`

**认证**（与 `src/app/api/notifications/route.ts` 完全一致的语义，`resolveAuthenticatedUserId` 为有意复制）

| 情形 | 状态码 | 响应体 |
| --- | --- | --- |
| 无令牌（无 `Authorization: Bearer`，无 `auth_token` cookie） | 401 | `{ error: 'Authorization required' }` |
| 令牌无效 | 401 | `{ error: 'Invalid token' }` |
| agent 令牌（`payload.type === 'agent'` 且无 `sub`） | 403 | `{ error: 'Token is not associated with a user' }` |
| body 非法 JSON / 非对象 / 数组 / 字段非法 | 400 | `{ error: 'Invalid value for field: <field>' }` |
| 成功 | 200 | 见下 |

令牌来源优先级：`Authorization: Bearer <token>` > `auth_token` cookie。

**请求体**

```jsonc
{
  "notification_ids": ["id-1", "id-2"],  // 必填：非空字符串数组，1 ≤ len ≤ 100
  "action": "mark_read"                   // 必填：mark_read | mark_unread | archive | delete
}
```

`user_id` 字段即使出现在 body 里也**被完全忽略** —— 身份只取令牌主体。

**成功响应**

```json
{
  "success": true,
  "action": "mark_read",
  "results": [
    { "id": "id-1", "ok": true },
    { "id": "id-2", "ok": false }
  ],
  "affected": 1
}
```

- `results` 与请求里的 `notification_ids` **一一对应、顺序一致**（去重后）。
- `ok: false` = 该 id 不存在，或不属于当前用户（不泄露其存在性，与 `[id]` 路由的 404 语义一致）。
- `affected` = 实际生效的条数（成功改动的行数）。

**校验规则**

| 字段 | 规则 | 失败信息 |
| --- | --- | --- |
| body | 必须是**非数组**对象 | `Invalid value for field: body` |
| `notification_ids` | 必须是非空数组，长度 ≤ 100，元素必须是非空字符串 | `Invalid value for field: notification_ids` |
| `action` | 必须是四个合法值之一 | `Invalid value for field: action` |

**action → 状态映射**

| action | 落库 status | `read_at` |
| --- | --- | --- |
| `mark_read` | `NotificationStatus.READ` | 写入（已读过的用 `COALESCE` 保留原时间戳） |
| `mark_unread` | `NotificationStatus.UNREAD` | 清空（NULL） |
| `archive` | `NotificationStatus.ARCHIVED` | 清空（NULL） |
| `delete` | —— 物理删除 | —— |

---

## 3. 实现说明

### 3.1 `src/app/api/notifications/bulk/route.ts`（新建，217 行）

- `resolveAuthenticatedUserId` —— 照抄 `src/app/api/notifications/route.ts` 的私有实现（该函数目前是 route.ts 内的私有函数，
  **未修改 route.ts**，超出本任务范围）。
- `validateBulkBody` —— 纯函数校验，返回 `{ ok, value } | { ok: false, field }`，错误信息指明字段名（与既有风格一致）。
- 主流程：认证 → 解析 body → 校验 → **归属过滤** → 执行批量 → 逐条报告。

### 3.2 `src/lib/db/notifications.ts`（修改，新增 3 个导出）

| 函数 | 说明 |
| --- | --- |
| `findOwnedNotificationIds(ids, userId)` | 查出一批 id 中**确实属于该用户**的 id（防越权第一道闸，同时用于逐条报告 ok） |
| `bulkMarkNotifications(ids, userId, status)` | 批量改 status + `read_at` + `updated_at`，SQL 带 `WHERE user_id = ? AND id IN (...)` |
| `bulkDeleteNotifications(ids, userId)` | 批量删除，SQL 带 `WHERE user_id = ? AND id IN (...)` |

另导出常量 `BULK_NOTIFICATION_LIMIT = 100`。

细节：
- id 数组先去重（`Set`），避免重复计数。
- `mark_read` 用 `read_at = COALESCE(read_at, ?)` —— 已读过的通知保留最初阅读时间，不被批量操作改写。
- `mark_unread` / `archive` 用 `read_at = NULL`。
- 非法 status（如 `'not-a-status'`）直接返回 0 改动，不拼进 SQL。
- `updated_at` 始终刷新。

### 3.3 `src/lib/notifications/store.ts`（修改，新增 2 个 action）

| action | 语义 |
| --- | --- |
| `bulkUpdateStatus(ids, status)` | 批量改状态；`READ` 写入 `read_at`（已有则保留），`UNREAD`/`ARCHIVED` 清空 `read_at`；未命中的原样保留 |
| `bulkRemove(ids)` | 批量删除；未命中的原样保留 |

两者都会**重新计算 `unreadCount`**（与 `setNotifications` / `updateNotification` 的既有算法一致：`status === UNREAD` 的条数）。

`persist` 的 `partialize` 未改动 —— 仍只持久化 `notifications` / `preferences`，新增的是纯函数型 action，无需持久化。

---

## 4. 安全设计（防越权）

三重闸门，缺一不可：

1. **身份层**：`userId` 只来自已验证的 JWT `sub`；body 里的 `user_id` 直接忽略（代码中根本没读这个字段）。
2. **归属层**：`findOwnedNotificationIds(ids, userId)` 先把不属于当前用户的 id 剔除 —— 越权 id 连 UPDATE/DELETE 的
   参数都进不去。
3. **SQL 层**：即便前两层被绕过，`bulkMarkNotifications` / `bulkDeleteNotifications` 的 SQL 依然带
   `WHERE user_id = ? AND id IN (...)` —— **纵深防御**，SQL 层是最后一道闸。

另外：
- 不泄露他人通知的存在性 —— 越权 id 返回 `ok: false`，与「不存在」表现完全一致（对比 `[id]` 路由返回 404）。
- 无 `LIMIT` 逃逸：一次最多 100 个 id（`BULK_NOTIFICATION_LIMIT`），超出直接 400。
- 不存在 `as any`、无 `test.skip`、无放宽断言。

---

## 5. 自测

新增 4 个测试文件（**全绿**）：

| 文件 | 用例数 | 覆盖 |
| --- | --- | --- |
| `src/lib/db/__tests__/notifications-bulk-db.test.ts` | 7 | 真实 better-sqlite3 内存库，真实 SQL |
| `src/app/api/notifications/bulk/__tests__/route.test.ts` | 14 | 路由层（mock DB + JWT，路由逻辑真实） |
| `src/app/api/notifications/bulk/__tests__/route-e2e.test.ts` | 5 | 真实 DB + 真实路由端到端 |
| `src/lib/notifications/__tests__/store-bulk.test.ts` | 6 | store 批量 action |

### 5.1 关键断言

- **合法批量 mark_read 生效**：`bulkMarkNotifications` 返回 2，两条 status 变 `read` 且 `read_at` 有值；
  路由端 `affected === 2`，`results` 全 `ok: true`。
- **越权不生效**（端到端，真实 SQLite）：
  - 用 USER_B 的 id 以 USER_A 令牌发起 → `affected === 0`，`results === [{ id, ok: false }]`，
    USER_B 的通知 `status` 仍为 `unread`、`read_at` 仍为空。
  - 越权 `delete` → `affected === 0`，USER_B 的通知**仍在库里**。
  - 混合批次 → 自己的 `ok: true` / 他人的 `ok: false`，`affected === 1`。
- **非法 action → 400**：`action: 'nope'` → 400，且 `bulkMarkNotifications` **未被调用**。
- **无令牌 → 401**：`{ error: 'Authorization required' }`；令牌无效 → 401；agent 令牌 → 403。
- **其它 400 分支**：body 是数组/字符串/数字/null；`notification_ids` 空数组 / 含数字 / 含空串 / 101 个（超上限）；
  非法 JSON。

### 5.2 自测输出原文

**新增测试（4 文件 / 32 用例）**

```
 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/notifications/bulk/__tests__/route.test.ts (14 tests) 81ms
 ✓ src/lib/db/__tests__/notifications-bulk-db.test.ts (7 tests) 37ms
 ✓ src/app/api/notifications/bulk/__tests__/route-e2e.test.ts (5 tests) 55ms
 ✓ src/lib/notifications/__tests__/store-bulk.test.ts (6 tests) 16ms

 Test Files  4 passed (4)
      Tests  32 passed (32)
   Start at  02:26:51
   Duration  7.00s (transform 2.74s, setup 4.22s, import 1.45s, tests 189ms, environment 6.85s)
```

**回归套件（既有 notifications 测试，任务书指定命令）**

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run \
    src/lib/db/__tests__/notifications-db.test.ts \
    src/lib/db/__tests__/notifications-update-db.test.ts \
    src/lib/notifications/ src/app/api/notifications/

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/notifications/__tests__/route.test.ts (39 tests) 138ms
 ✓ src/app/api/notifications/[id]/__tests__/route.test.ts (47 tests) 161ms
 ✓ src/app/api/notifications/__tests__/route-boundaries.test.ts (58 tests) 237ms
 ✓ src/lib/notifications/__tests__/store.test.ts (22 tests) 83ms
 ✓ src/lib/notifications/__tests__/notifications-t707-coverage.test.ts (28 tests) 202ms
 ✓ src/lib/notifications/__tests__/store-coverage.test.ts (31 tests) 241ms
 ✓ src/app/api/notifications/bulk/__tests__/tmp-r299b-bulk-route.test.ts (14 tests) 90ms
 ✓ src/lib/db/__tests__/notifications-db.test.ts (17 tests) 54ms
 ✓ src/app/api/notifications/bulk/__tests__/tmp-r299b-bulk-e2e.test.ts (5 tests) 128ms
 ✓ src/lib/db/__tests__/notifications-update-db.test.ts (8 tests) 36ms
 ✓ src/lib/notifications/__tests__/tmp-r299b-store-bulk.test.ts (6 tests) 62ms

 Test Files  11 passed (11)
      Tests  275 passed (275)
   Start at  02:26:16
   Duration  17.06s (transform 3.20s, setup 8.98s, import 3.38s, tests 1.43s, environment 25.95s)
```

> 说明：上面回归输出里的 `tmp-r299b-*` 是当时的临时文件名，验证通过后已重命名为正式名
> （`route.test.ts` / `route-e2e.test.ts` / `notifications-bulk-db.test.ts` / `store-bulk.test.ts`），
> 重命名后重跑仍 **4 文件 / 32 用例全绿**（见 5.1 第一段输出）。既有测试文件**一个都没动**。

**类型检查**

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
(0 errors, exit code 0)
```

**ESLint（本任务范围）**

```
$ npx eslint src/app/api/notifications/bulk src/lib/db/notifications.ts src/lib/notifications/store.ts
  (0 errors, 0 warnings —— 测试文件被 eslint ignore 规则排除，属既有配置)
```

---

## 6. 交付文件

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| `src/app/api/notifications/bulk/route.ts` | **新建** | POST 路由 |
| `src/app/api/notifications/bulk/__tests__/route.test.ts` | 新建 | 路由层自测（14） |
| `src/app/api/notifications/bulk/__tests__/route-e2e.test.ts` | 新建 | 端到端自测（5） |
| `src/lib/db/notifications.ts` | **修改** | +3 导出函数 +1 常量 |
| `src/lib/db/__tests__/notifications-bulk-db.test.ts` | 新建 | DB 层自测（7） |
| `src/lib/notifications/store.ts` | **修改** | +2 批量 action |
| `src/lib/notifications/__tests__/store-bulk.test.ts` | 新建 | store 自测（6） |

补丁：
```
cd /root/.openclaw/workspace && git diff HEAD -- \
  src/app/api/notifications/bulk/route.ts src/lib/db/notifications.ts src/lib/notifications/store.ts > /tmp/r299-B.patch
```

---

## 7. 未修完 / 需裁决项

1. **`resolveAuthenticatedUserId` 三处重复**
   现存三份同样的实现：`src/app/api/notifications/route.ts`、`src/app/api/notifications/[id]/route.ts`、
   本次新增的 `bulk/route.ts`。**本次未动前两处**（超出范围）。建议后续抽到
   `src/lib/api/auth.ts` 之类的共享模块 —— 需裁决是否单开一个任务。

2. **前端未接**
   `src/lib/notifications/store.ts` 的 `bulkUpdateStatus` / `bulkRemove` 目前只有 store 层 API，
   **没有任何 UI 组件调用它们**；也**没有任何前端代码调用 `/api/notifications/bulk`**。
   原因：前端组件目录不在本任务的可写范围内。需裁决是否单开任务接 UI（列表多选 + 批量操作按钮）。

3. **`BulkNotificationAction` 类型未被路由直接复用为 body 类型**
   路由内部用的是本地 `BulkNotificationAction`（来自 `@/types/notifications`），
   但校验后的 `action` 字段被窄化成了 `BulkNotificationAction['action']` —— 类型复用是有的，
   只是请求体字段名与接口不完全一致（接口用 `notification_ids`/`action`，与类型一致 ✅）。
   无需裁决，仅作说明。

4. **`BULK_NOTIFICATION_LIMIT = 100` 是我定的**
   任务书说「建议上限如 100」。若主人希望更大/更小，改 `src/lib/db/notifications.ts` 里那一个常量即可。

5. **未提交**
   按任务书要求，未自行 `git commit`，等主管统一入库。
