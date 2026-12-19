# Notifications API（R291-C）

> 端点：`/api/notifications`
> 数据层：`src/lib/db/notifications.ts`（SQLite，真实 CRUD）
> 路由：`src/app/api/notifications/route.ts`
> 类型：`src/types/notifications.ts`

通知是「每个用户自己的」资源：接口一律以**已验证的令牌主体**作为数据归属，
请求体里的 `user_id` 会被完全忽略（防越权 / IDOR）。

---

## 1. 端点契约

### 1.1 `GET /api/notifications`

列出当前用户的通知（分页 + 过滤）。

**认证**

| 方式 | 说明 |
| --- | --- |
| `Authorization: Bearer <token>` | 优先使用（API 客户端 / 脚本） |
| `auth_token` cookie | 次选（浏览器端登录态） |

| 情况 | HTTP | 响应体 |
| --- | --- | --- |
| 无令牌 | 401 | `{ "error": "Authorization required" }` |
| 令牌无效 / 过期 | 401 | `{ "error": "Invalid token" }` |
| agent 令牌（`payload.type === 'agent'`，无 `sub`） | 403 | `{ "error": "Token is not associated with a user" }` |
| 数据库异常 | 500 | `{ "error": "Internal server error" }` |

**Query 参数**

| 参数 | 类型 | 默认 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `page` | int | `1` | `[1, 100000]` | 页码；非法值**回退默认值**（不 400） |
| `per_page` | int | `20` | `[1, API_MAX_LIMIT=1000]` | 每页条数；超上限被**钳制**，非法值回退默认 |
| `offset` | int | 由 `page` 推导 | `[0, API_MAX_OFFSET=100000]` | 显式给出时优先于 `page` |
| `status` | enum | — | 见 §3 | 非法枚举值**忽略**（不报错） |
| `type` | enum | — | 见 §3 | 非法枚举值**忽略** |
| `priority` | enum | — | 见 §3 | 非法枚举值**忽略** |
| `search` | string | — | — | 对 `title` + `content` 做 `LIKE %kw%` |

> 分页解析统一走 `parseBoundedIntParam`（`src/lib/api/pagination.ts`）：
> 缺失 / 空串 / 非数字 / 尾随垃圾（如 `"10abc"`）→ 默认值；有限数值 → 钳制并向零截断。

**200 响应体**（严格符合 `NotificationListResponse`）

```json
{
  "notifications": [ /* Notification[] */ ],
  "meta": {
    "total": 42,
    "unread_count": 7,
    "page": 1,
    "per_page": 20,
    "total_pages": 3
  }
}
```

| 字段 | 来源 |
| --- | --- |
| `notifications` | `listNotifications(userId, …).notifications` |
| `meta.total` | `listNotifications(…).total`（**过滤后**的总数） |
| `meta.unread_count` | `getNotificationStats(userId).unread`（统计失败时降级为 0，列表仍 200） |
| `meta.page` / `meta.per_page` | 解析后的分页参数 |
| `meta.total_pages` | `per_page > 0 ? ceil(total / per_page) : 0`（防除零） |

### 1.2 `POST /api/notifications`

创建一条属于当前用户的通知。

**认证**：同 GET（401 / 403 / 500 规则一致）。

**Body**

| 字段 | 必填 | 类型 | 校验规则 |
| --- | --- | --- | --- |
| `type` | ✅ | enum | 必须是合法 `NotificationType`，否则 400 |
| `title` | ✅ | string | 非空字符串（trim 后不得为空），否则 400 |
| `content` | ❌ | string | 必须是字符串（可为空串）；缺失按 `""` 处理 |
| `priority` | ❌ | enum | 给定则必须是合法 `NotificationPriority`，否则 400 |
| `group_id` | ❌ | string \| null | 其他类型 → 400 |
| `related_id` | ❌ | string \| null | 其他类型 → 400 |
| `related_type` | ❌ | string \| null | 其他类型 → 400 |
| `metadata` | ❌ | object | 必须是普通对象（数组 / 原始值 → 400） |
| `user_id` | — | — | **被忽略**，身份一律取令牌主体 |

**错误响应**：400 `{ "error": "Invalid value for field: <字段名>" }` —— 错误信息**指明字段名**。
body 不是合法 JSON → 400 `{ "error": "Invalid request body: body must be valid JSON" }`。

**201 响应体**：`Notification` 对象本身（前端 store 可直接 `response.json()` 后 `addNotification`）。

```json
{
  "id": "0f1c…",
  "user_id": "user-1",
  "type": "task_assigned",
  "title": "新任务",
  "content": "你被分配了一个任务",
  "priority": "normal",
  "status": "unread",
  "metadata": {},
  "created_at": "2026-12-19T14:00:00.000Z",
  "updated_at": "2026-12-19T14:00:00.000Z"
}
```

数据库异常 → 500 `{ "error": "Internal server error" }`（不抛未捕获异常）。

---

## 2. 越权防护

| 面 | 做法 |
| --- | --- |
| 身份来源 | 仅信任 JWT 校验后的 `payload.sub`；`payload.type === 'agent'` 且无 `sub` → 403 |
| POST 的 `user_id` | 请求体中的 `user_id` 被丢弃，落库时强制用令牌主体 |
| DB 查询 | 所有 SELECT / UPDATE / DELETE 一律带 `user_id = ?` 条件（`getNotification` / `markNotificationRead` / `deleteNotification` 均如此） |
| 列表隔离 | `listNotifications` 首条 WHERE 条件恒为 `user_id = ?` |

> 与 `src/app/api/user/preferences/route.ts` 的差异：本端点**不做**「请求里的 user_id 与令牌主体交叉校验」，
> 而是直接忽略请求里的 user_id —— 更严格，不会因为前端硬编码 `user_id: 'current'` 而 403。

---

## 3. 枚举取值

### NotificationType

| 值 | 含义 |
| --- | --- |
| `task_assigned` | 任务指派 |
| `task_updated` | 任务更新 |
| `task_completed` | 任务完成 |
| `task_overdue` | 任务逾期 |
| `meeting_reminder` | 会议提醒 |
| `meeting_started` | 会议开始 |
| `meeting_canceled` | 会议取消 |
| `system_announcement` | 系统公告 |
| `user_mention` | 被 @ |
| `project_update` | 项目更新 |
| `report_ready` | 报告就绪 |

### NotificationPriority

| 值 | 含义 |
| --- | --- |
| `low` | 低 |
| `normal` | 普通（默认） |
| `high` | 高 |
| `urgent` | 紧急 |

### NotificationStatus

| 值 | 含义 |
| --- | --- |
| `unread` | 未读（新建默认） |
| `read` | 已读 |
| `archived` | 已归档 |

---

## 4. curl 示例

```bash
TOKEN="<your-jwt>"
BASE="http://localhost:3000/api/notifications"

# 列表（默认分页）
curl -s -H "Authorization: Bearer $TOKEN" "$BASE"

# 列表（分页 + 过滤 + 搜索）
curl -s -H "Authorization: Bearer $TOKEN" \
  "$BASE?page=1&per_page=50&status=unread&type=task_assigned&priority=high&search=报告"

# 显式 offset
curl -s -H "Authorization: Bearer $TOKEN" "$BASE?offset=40&per_page=20"

# 创建（user_id 被忽略，以令牌主体为准）
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "type": "task_assigned",
        "title": "新任务",
        "content": "你被分配了一个任务",
        "priority": "high",
        "metadata": {"task_id": "t-1"}
      }' \
  "$BASE"

# 校验失败示例（type 非法）→ 400
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"bogus","title":"x","content":"y"}' "$BASE"

# 无令牌 → 401
curl -s -o /dev/null -w "%{http_code}\n" "$BASE"
```

---

## 5. 相关文件

| 文件 | 作用 |
| --- | --- |
| `src/app/api/notifications/route.ts` | GET / POST 路由 |
| `src/app/api/notifications/__tests__/route.test.ts` | 路由用例（mock DB + JWT） |
| `src/lib/db/notifications.ts` | SQLite 持久化层 |
| `src/lib/db/__tests__/notifications-db.test.ts` | 真实 better-sqlite3 内存库 CRUD 用例 |
| `src/lib/api/pagination.ts` | `parseBoundedIntParam` / `API_MAX_LIMIT` / `API_MAX_OFFSET` |
| `src/types/notifications.ts` | 枚举与 `NotificationListResponse` |
