# R301-B · 通知 HTTP 路由层方法级契约测试

> 任务：R301-B（测试编写）｜执行者：子代理 R301-B-retry
> 日期：2026-12-21 ｜ 基线 HEAD：5bb734979b（分支 main）

## 1. 目标

为通知 HTTP 路由层补齐**方法级契约测试**（此前只有 DB 层边界测试 + 鉴权语义测试）：

- `GET/POST /api/notifications`（`src/app/api/notifications/route.ts`）
- `PATCH/DELETE /api/notifications/[id]`（`src/app/api/notifications/[id]/route.ts`）
- `POST /api/notifications/bulk`（`src/app/api/notifications/bulk/route.ts`）

用 `NextRequest` 直接调用导出的 `GET/POST/PATCH/DELETE`，路由内部逻辑全真跑。

## 2. 改了什么

**新增 3 个测试文件（未改动任何生产代码 / 既有测试文件）**：

| 文件 | 例数 | 覆盖 |
| --- | --- | --- |
| `src/app/api/notifications/__tests__/R301-B-contract-list-create.test.ts` | 16 | GET 列表分页/枚举/search/unread_count；POST 创建校验与 user_id 越权防护 |
| `src/app/api/notifications/__tests__/R301-B-contract-id-route.test.ts` | 9 | PATCH body 校验/404/成功/user_id 忽略；DELETE 404/成功 |
| `src/app/api/notifications/__tests__/R301-B-contract-bulk-route.test.ts` | 9 | bulk action/ids/上限/空 ids/非法 JSON/user_id 忽略/delete vs mark_read 分支/affected |

合计 **34 例**（目标 ≥25）。

### Mock 边界（严格遵守「只 mock 两个外部边界」）

```ts
vi.mock('@/lib/db/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/notifications')>()
  return { ...actual, listNotifications: vi.fn(...), createNotification: vi.fn(...), ... }
})
vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn(async () => ({ valid: false })) }))
```

- `importOriginal` 展开保留**真实** `isValidNotificationType` / `isValidNotificationPriority` /
  `isValidNotificationStatus` 与真实常量 `BULK_NOTIFICATION_LIMIT`（=100），因此枚举校验不是假绿。
- 未 mock `@/lib/auth/resolve-authenticated-user`，鉴权口径（Bearer / cookie / agent 403）走真实共享实现。

### 断言风格

所有断言均为具体值断言（status code、`error` 文案、`meta` 字段值、**传给 DB 层的完整参数**），
无空断言 / 无「不抛异常即过」。

关键参数断言示例：
- `expect(mockedList).toHaveBeenCalledWith(USER, { limit: 20, offset: 0, status: undefined, ... })`
- `expect(mockedCreate).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER, ... }))`
- `expect(mockedUpdate).toHaveBeenCalledWith(ID, USER, { status: NotificationStatus.READ })`
- `expect(mockedBulkMark).toHaveBeenCalledWith(['n-1'], USER, NotificationStatus.READ)`

## 3. 覆盖矩阵（对任务书要求的逐项落实）

### GET /api/notifications（11 例）
- 默认 `page=1` / `per_page=20` → `offset=0`，`meta` 全字段断言
- `page=3&per_page=10` → `offset=20`
- 显式 `offset=7` 优先于 page 推导（20）
- 非法 `per_page=abc` → 回退 20
- 超上限 `per_page=999999` → 钳制到 `API_MAX_LIMIT`(1000)
- 非法 `status/type/priority` → 忽略（`undefined`，不 400）
- 合法枚举 → 透传
- `search` 透传 + trim（`"  hello world  "` → `"hello world"`）
- 空白 `search` → `undefined`
- `unread_count` 来自 `stats.unread`，`total_pages` 计算

### POST /api/notifications（5 例）
- 非法 JSON → 400 `Invalid request body: body must be valid JSON`
- 缺 title → 400 `Invalid value for field: title`
- 非法 type → 400 `Invalid value for field: type`
- 非法 priority → 400 `Invalid value for field: priority`
- body `user_id` 被忽略 → DB 收到令牌主体（并显式断言 `not.toBe(attacker)`）
- 成功 → 201 + 返回对象

### PATCH /api/notifications/[id]（7 例）
- 空 body → 400 `Invalid value for field: body`
- 只有 `user_id` → 400（无可更新字段）
- 非法 status → 400 `Invalid value for field: status`
- 非法 JSON → 400
- 他人 id → 404 `Notification not found`
- 成功 → 200 + 返回更新后对象
- `user_id` 被忽略 → DB 收到 `(id, USER, {status})`

### DELETE /api/notifications/[id]（2 例）
- 他人 id → 404
- 成功 → 200 `{ success: true }`

### POST /api/notifications/bulk（9 例）
- 非法 action → 400 `Invalid value for field: action`
- ids 超过 `BULK_NOTIFICATION_LIMIT(100)` → 400
- 空 ids → 400
- 非法 JSON → 400
- `user_id` 被忽略
- 成功 → 200，`affected` + 逐条 `results`（非归属 id → `ok:false`）
- `mark_read` → `bulkMarkNotifications(ids, USER, NotificationStatus.READ)`
- `delete` → `bulkDeleteNotifications(ids, USER)`，且不调 bulkMark
- `archive` → `NotificationStatus.ARCHIVED`

## 4. 怎么验证的（命令与数字）

```bash
# 基线（动手前）
NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/app/api/notifications/__tests__
# → 既有 route.test.ts(39) + route-boundaries.test.ts(58) 全绿

# 新增后（全目录）
NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/app/api/notifications/__tests__
```
结果：**5 files / 131 tests 全绿**
- `route.test.ts` 39 passed
- `route-boundaries.test.ts` 58 passed
- `R301-B-contract-list-create.test.ts` 16 passed
- `R301-B-contract-id-route.test.ts` 9 passed
- `R301-B-contract-bulk-route.test.ts` 9 passed

```bash
NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
# → exit 0，无错误输出
```

```bash
npx eslint src/app/api/notifications
# → exit 0，0 error / 0 warning
```

> 全量 `npx eslint src` → exit 0，**0 error / 3 warning**；3 条 warning 全部位于
> `src/components/NotificationCenter/useNotificationsApi.ts`（R301-A 并行在制品，react-hooks/set-state-in-effect），
> 与本次改动无关。本任务 3 个测试文件自身 0 error / 0 warning。

## 5. 疑似生产缺陷

本轮**未发现新的生产缺陷**。以下是阅读路由代码时记录到的**设计观察 / 潜在风险点**（均未改代码）：

1. **`GET /api/notifications` 的 `offset` 优先级与 `page` 解耦**
   显式 `offset` 存在时 `page` 仍原样回显在 `meta.page`，但 `meta.total_pages` 是按 `per_page` 算的。
   当 `offset` 与 `page*per_page` 不一致（例如 `?offset=7`）时，`meta.page` 与实际数据窗口不对应，
   前端分页器可能出现页码与结果错位。当前行为有明确注释与契约测试固化，**属已知取舍，不建议在本轮改**。

2. **`GET` 的 `per_page` 上限为 1000（`API_MAX_LIMIT`），而任务书描述为「非法 per_page 回退 / 超上限钳制」**
   路由对 `per_page=999999` 采用**钳制**（1000）而非回退默认值（20），两者语义不同。
   本测试按**实际生产行为**断言（钳制），并另立一例断言非法值（`abc`）才是回退。
   若产品预期是「超上限也回退默认值」，则需要改生产代码或改任务书口径 —— 提请主管裁决。

3. **`PATCH` 的 `metadata` 更新语义**
   `updateNotification` 采用整体覆盖式写 `metadata`，PATCH 传 `metadata: {}` 会清空原 metadata。
   这是 DB 层既有语义，不在本次路由层契约范围内，仅记录。

4. **bulk `results` 与 `notification_ids` 去重**
   路由对 ids 去重但 `results` 按**去重后**的 ids 生成（`ids.map`），注释声称与请求 ids 一一对应，
   实际在存在重复 id 时长度会少于请求长度。属极边缘场景，未改。

## 6. 遗留 / 交接

- 未修改任何既有测试文件与 `src/**` 生产代码；`git status` 中除本任务 3 个新测试文件与本报告外，
  其余改动（`src/components/NotificationCenter/**` 等）属于 R301-A 并行在制品，未触碰。
- 未执行任何 `git commit` / `reset --hard` / `clean -fd`。
- 主管入库时只需纳入这 3 个测试文件 + 本报告。
