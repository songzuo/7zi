# R293-A · 单条通知操作端点 `/api/notifications/[id]`

> 日期：2026-12-20
> 范围：新增 `src/app/api/notifications/[id]/route.ts`（GET / PATCH / DELETE）+ DB 层 `updateNotification`

## 一、端点契约

端点前缀：`/api/notifications/[id]`

| 方法 | 认证 | 请求体 | 成功响应 | 失败响应 |
| --- | --- | --- | --- | --- |
| `GET` | Bearer / `auth_token` cookie | 无 | `200` Notification 对象本身 | `401 Authorization required` / `401 Invalid token` / `403 Token is not associated with a user` / `404 Notification not found` / `500 Internal server error` |
| `PATCH` | 同上 | 可选 `status`（合法 `NotificationStatus`）、`title`（非空字符串）、`content`（字符串）、`metadata`（普通对象）；至少一项 | `200` 更新后的 Notification 对象 | `401` / `403` / `400 Invalid value for field: <field>`（非法 JSON、非对象、数组、空 body、字段类型非法）/ `404 Notification not found` / `500` |
| `DELETE` | 同上 | 无 | `200 { success: true }` | `401` / `403` / `404 Notification not found` / `500` |

补充语义：

- `id` 为空字符串 → `404 Notification not found`（不查库）。
- 所有未捕获异常 → `500 { error: 'Internal server error' }` + `logger.error(...)`。
- `status` 改为 `read` 时由 DB 层自动写入 `read_at`；`updated_at` 始终刷新。
- `GET` 返回的 Notification 对象即为 DB 行映射结果（含 `metadata` 解析后的对象）。

## 二、越权防护

1. **身份唯一来源 = 已验证令牌主体**：`resolveAuthenticatedUserId()` 优先取 `Authorization: Bearer <token>`，其次 `auth_token` cookie；用 `verify` from `@/lib/auth/jwt` 验签。`payload.type === 'agent'` 或无 `sub` → 403。
2. **请求体里的 `user_id` 被完全忽略**：PATCH 的 body 只解析 `status` / `title` / `content` / `metadata` 四个白名单字段，`user_id` 既不校验也不透传；只传 `user_id` 的 body 会被判为「无可更新字段」→ 400。
3. **DB 层二次强制 user_id 过滤**：所有单条操作 SQL 均为 `WHERE id = ? AND user_id = ?`，参数中的 `userId` 只来自令牌。`getNotification` / `deleteNotification` / `updateNotification` 三个函数均如此。
4. **不泄露存在性**：他人的通知 id 一律返回 `404 { error: 'Notification not found' }`，响应体只有一个字段，不区分「不存在」与「不属于你」。

## 三、DB 层新增函数

文件：`src/lib/db/notifications.ts`（本次唯一改动的既有文件）

```ts
export interface UpdateNotificationInput {
  title?: string
  content?: string
  status?: NotificationStatus | string
  metadata?: Record<string, unknown> | null
}

export async function updateNotification(
  id: string,
  userId: string,
  updates: UpdateNotificationInput
): Promise<Notification | null>
```

行为：

- 只更新传入的字段（未传字段保持原值）。
- `status` 合法时写入；`status === 'read'` 时额外写 `read_at`（当前时间）。
- 始终写 `updated_at`。
- `metadata` 以 JSON 字符串落库；`null` 时清空。
- 记录不存在 / 不属于该用户 → `null`（路由转 404）。
- 空 `id` / 空 `userId` → `null`。

## 四、测试

| 文件 | 用例数 | 结果 |
| --- | --- | --- |
| `src/app/api/notifications/[id]/__tests__/route.test.ts`（新增） | 47 | ✅ 全绿 |
| `src/lib/db/__tests__/notifications-update-db.test.ts`（新增，真实 better-sqlite3 内存库） | 8 | ✅ 全绿 |
| `src/app/api/notifications/__tests__/route.test.ts`（R291-C 回归） | 39 | ✅ 全绿 |
| `src/lib/db/__tests__/notifications-db.test.ts`（R291-C 回归） | 17 | ✅ 全绿 |

新增路由用例覆盖：

- GET：200 / 401 无 token / 401 无效 token / 403 agent token / cookie 认证 / 404 不存在 / 404 越权不泄露数据 / 404 空 id / 500 DB 异常 / id 与令牌主体透传。
- PATCH：200（title / status=read 带 read_at / content 空串 / metadata 对象）/ 401 / 403 / 400（非法 JSON、数组、字符串、null、空 body、只给 user_id、非法 status、status 非字符串、空 title、title 非字符串、content 非字符串、metadata 字符串、metadata 数组）/ 404 不存在 / 404 越权 / 404 空 id / 500 DB 异常 / 只更新传入字段 / 请求体 `user_id` 被忽略。
- DELETE：200 / 401 / 403 / cookie 认证 / 404 不存在 / 404 越权不泄露存在性 / 404 空 id / 500 DB 异常 / id 与令牌主体透传。

## 五、验收结果

```
$ npx tsc --noEmit -p tsconfig.json
(0 error / 无输出)

$ npx vitest run src/app/api/notifications
✓ src/app/api/notifications/[id]/__tests__/route.test.ts (47 tests)
✓ src/app/api/notifications/__tests__/route.test.ts (39 tests)
Test Files  2 passed (2)
     Tests  86 passed (86)

$ npx vitest run src/lib/db/__tests__/notifications-db.test.ts src/lib/db/__tests__/notifications-update-db.test.ts
✓ notifications-update-db.test.ts (8 tests)
✓ notifications-db.test.ts (17 tests)
Test Files  2 passed (2)
     Tests  25 passed (25)

$ npx eslint src/app/api/notifications src/lib/db/notifications.ts
(无 error / 无输出)
```

## 六、备注

- `src/app/api/notifications/route.ts` **未改动**（避免与并行子代理抢文件）。`resolveAuthenticatedUserId` 在新文件中按原样复制，文件头已标注「与 src/app/api/notifications/route.ts 同步，如需修改请两处一起改」。
- Next.js 16 的动态路由 `params` 为 Promise，GET / PATCH / DELETE 三处均已 `await params`。
- 未执行任何 git 写操作（`git add` / `commit` / `stash`）。
