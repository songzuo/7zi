# R291-C · Notifications API 交付报告

- 日期：2026-12-19
- 范围：任务 C-2（API 端点）、C-3（测试）、C-4（文档）
- 前置：DB 层 `src/lib/db/notifications.ts` 由前一 worker 完成，本次只读复核、未改动

---

## 1. 设计

### 1.1 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/notifications` | 列出当前用户通知（分页 + 过滤 + 搜索） |
| POST | `/api/notifications` | 创建当前用户通知 |

### 1.2 认证

沿用 `src/app/api/user/preferences/route.ts` 的 `resolveAuthenticatedUserId` 写法：

1. `Authorization: Bearer <token>` 优先
2. `auth_token` cookie 次选
3. 无令牌 → 401 `Authorization required`
4. 令牌无效 → 401 `Invalid token`
5. `payload.type === 'agent'` 且无 `sub` → 403 `Token is not associated with a user`

### 1.3 分页

| 参数 | 默认 | 范围 | 非法值 |
| --- | --- | --- | --- |
| `page` | 1 | [1, 100000] | 回退默认（不 400） |
| `per_page` | 20 | [1, `API_MAX_LIMIT`=1000] | 超限钳制；非法回退默认 |
| `offset` | `(page-1)*per_page` | [0, `API_MAX_OFFSET`=100000] | 回退 0 / 钳制 |

统一用 `parseBoundedIntParam`（`src/lib/api/pagination.ts`）。

### 1.4 过滤

`status` / `type` / `priority` 非法枚举值**忽略**（不报错、不 400，用 `isValidNotification*` 判定）；
`search` 对 `title` + `content` 做 `LIKE %kw%`。

### 1.5 响应体

GET 严格符合 `NotificationListResponse`：

```json
{ "notifications": [...], "meta": { "total", "unread_count", "page", "per_page", "total_pages" } }
```

- `total` = 过滤后总数（DB 层返回）
- `unread_count` = `getNotificationStats(userId).unread`；统计异常时降级为 0，列表仍 200
- `total_pages` = `per_page > 0 ? ceil(total / per_page) : 0`（防除零）

POST 成功 → 201，返回 `Notification` 对象本身（前端 store 可直接 `addNotification(await res.json())`）。

### 1.6 越权防护

- **POST 的 `user_id` 被完全忽略**，落库强制用令牌主体 `payload.sub`
- DB 层所有读/改/删 SQL 一律带 `user_id = ?`
- 与 preferences 端点的差异：本端点不做「请求 user_id 与令牌主体交叉校验」，而是直接忽略 —— 更严格，
  前端 `store.ts` 硬编码的 `user_id: 'current'` 不会触发 403

### 1.7 错误处理

所有错误路径统一 try/catch → 500 `{ error: 'Internal server error' }`；校验失败 400 且错误信息指明字段名
（`Invalid value for field: <field>`）。日志统一走 `@/lib/logger`。

---

## 2. 文件清单

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| `src/app/api/notifications/route.ts` | 新增 | GET / POST 路由 |
| `src/app/api/notifications/__tests__/route.test.ts` | 新增 | 路由用例 39 条 |
| `src/lib/db/__tests__/notifications-db.test.ts` | 新增 | 真实 SQLite 用例 17 条 |
| `docs/NOTIFICATIONS_API.md` | 新增 | 端点契约 / 枚举表 / 越权说明 / curl |
| `docs/reports/2026-12-19-R291-C-notifications-api.md` | 新增 | 本报告 |
| `src/lib/db/notifications.ts` | **未改动** | 前一 worker 产物，本次只读复核 |

未新增任何依赖；未触碰 `docs/INDEX.md` / `README.md` / `HEARTBEAT.md` / `tmp/**` / `7zi-frontend/**` /
`src/lib/security/**` / `src/lib/tenant/**` / `src/lib/db/connection.ts` / `src/lib/auth/**`；
未执行任何 git 写操作。

---

## 3. 测试矩阵

### 3.1 `src/app/api/notifications/__tests__/route.test.ts`（39 条，全绿）

mock `@/lib/db/notifications` + `@/lib/auth/jwt` + `@/lib/logger`，路由本身逻辑走真实代码。

| 分组 | 用例 | 覆盖点 |
| --- | --- | --- |
| GET 正常 | 列表 + meta 全字段、total 取过滤后总数、total_pages 向上取整、unread_count 取自 stats、stats 异常降级为 0 | 6 |
| GET 分页 | 默认 page=1/per_page=20/offset=0、per_page 超限钳制到 1000、非法 per_page 回退 20、page 推导 offset、offset 透传、offset 钳制到 100000 | 6 |
| GET 过滤 | status/type/priority 透传、非法枚举被忽略、search 透传（trim）、空 search 不透传 | 4 |
| GET 认证 | 无 token→401、token 无效→401、agent token→403、cookie 认证可用 | 4 |
| GET 异常 | DB 异常→500 `{ error: 'Internal server error' }` | 1 |
| POST 成功 | 201 + 返回 Notification 本体、忽略 body.user_id（断言 DB 收到令牌主体） | 2 |
| POST 认证 | 401 / 401 / 403 | 3 |
| POST 校验 | 非法 type、缺 type、空 title、title 非字符串、content 非字符串、缺 content→空串、非法 priority、metadata 字符串、metadata 数组、group_id 非字符串、related_id 非字符串、related_type 非字符串、非法 JSON | 13 |

### 3.2 `src/lib/db/__tests__/notifications-db.test.ts`（17 条，全绿）

**用真实 better-sqlite3 内存库**（`process.env.DATABASE_PATH = ':memory:'`）跑真实 SQL ——
可行且已采用，无需退化为 mock。

> 关键坑：全局 setup（`src/test/vi-mocks.ts`）把 `@/lib/db/connection` 全局替换成了假库。
> 本文件顶部用 `vi.unmock('@/lib/db/connection')` + `vi.unmock('@/lib/db')` 解除，
> 并在 `beforeAll` 里先 `closeDatabase()` 再设 `DATABASE_PATH`（连接是模块级单例，路径锁死）。
> 解除后 `sqlite_master` 只剩本文件建的表，查询断言才是可信的。

覆盖：建表幂等、表存在、创建通知返回完整对象、user_id 隔离（A 读不到 B）、`getNotification` 跨用户 null、
metadata JSON 往返、非法 metadata 降级 `{}`、分页 total（过滤后）、分页 limit/offset、search LIKE、
`markNotificationRead`（含 read_at / 重复调用 false / 跨用户 false）、`deleteNotification`（含跨用户 false）、
`getNotificationStats`（total/unread/by_type/by_priority）、stats 未读数递减、拒绝空 user_id、空 userId 列表。

---

## 4. 验收结果

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 新增用例 | `npx vitest run src/app/api/notifications/__tests__/route.test.ts src/lib/db/__tests__/notifications-db.test.ts` | ✅ 56 passed（39 + 17） |
| 既有回归 | `npx vitest run src/lib/notifications/__tests__/` | ✅ 81 passed（3 files） |

---

## 5. 已知限制

1. **未实现单条通知的读/删端点**（`markNotificationRead` / `deleteNotification` 已具备 DB 能力，
   但本次任务范围只要求 GET/POST；前端 store 暂不调用它们）。
2. **`offset` 与 `page` 同时给出时以 `offset` 为准**，此时 `meta.page` 仍是请求里的 `page` 值，
   可能与实际偏移不自洽（按任务契约保留 `page` 原值回显）。
3. **搜索是朴素 LIKE**，未做分词 / 全文索引；`%`/`_` 未转义（作为通配符透传）。
4. **统计查询失败降级为 0**（列表仍 200），未读数可能短暂偏小。
5. **无速率限制**，POST 可被高频调用（未接入仓内 rate-limit 中间件）。
6. `NotificationStatsShape`（DB 层）与 `NotificationStats`（types 层）结构同构但键类型更宽
   （`Record<string, number>` vs `Record<NotificationType, number>`）—— 赋值到 `NotificationStats`
   需一次断言，当前无调用方，故**未改动** DB 层文件。
