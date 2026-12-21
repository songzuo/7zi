# R301-A 报告 ｜ NotificationCenter 组件层接入 R300-C 的 api-client

- **执行者**：R301-A 子代理
- **日期**：2026-12-21
- **仓库**：`/root/.openclaw/workspace`，分支 `main`，基线 HEAD=`5bb734979b`
- **可写范围**：`src/components/NotificationCenter/**`（含其下 `__tests__`）

---

## 1. 改了什么

### 1.1 新增文件

| 文件 | 说明 |
| --- | --- |
| `src/components/NotificationCenter/useNotificationsApi.ts` | 数据层 Hook，封装**五个动作**：加载列表 / 标记已读 / 删除 / 批量操作 / 加载统计。统一用 `NotificationApiError` 归一化错误，向组件暴露 `loading` 与 `error` 文案。 |
| `src/components/NotificationCenter/mapping.ts` | 服务端通知形状 → 组件 UI 形状的**纯函数**映射（`content`→`message`、`created_at`→`createdAt`、`status`→`read`、12 种业务类型→4 种 UI 类型、4 档优先级→3 档 UI 优先级）。 |
| `src/components/NotificationCenter/__tests__/useNotificationsApi.test.tsx` | Hook 单元测试 **21 例**。 |
| `src/components/NotificationCenter/__tests__/NotificationCenter.server-mode.test.tsx` | 组件服务端模式接线测试 **14 例**。 |

### 1.2 修改文件

| 文件 | 改动 |
| --- | --- |
| `src/components/NotificationCenter/NotificationCenter.tsx` | 接线到 `useNotificationsApi`。保留受控模式（传 `notifications`）原有行为不变；**不传 `notifications` 即进入服务端模式**。 |
| `src/components/NotificationCenter/types.ts` | `notifications` 改为可选（`notifications?: Notification[]`，新增 `pageSize?: number`）；`NotificationItemProps` 新增可选 `leading?: ReactNode`（批量选择框插槽）。**未放宽任何既有断言**。 |
| `src/components/NotificationCenter/NotificationItem.tsx` | 渲染可选的 `leading` 前置节点；不传时 DOM 结构与之前完全一致。 |
| `src/components/NotificationCenter/index.ts` | 导出 `useNotificationsApi` / `NotificationFilter` / 映射函数与相关类型。 |

### 1.3 `useNotificationsApi.ts` 对外形状

```ts
interface UseNotificationsApiResult {
  notifications: Notification[]        // 服务端形状
  meta: NotificationMeta | null        // 分页 / unread_count
  stats: NotificationApiStats | null   // 统计快照（由 meta 派生）
  loading: boolean
  error: string | null                 // 归一化后的可展示文案
  load: (params?: FetchNotificationsParams) => Promise<void>
  markAsRead: (id: string) => Promise<boolean>
  remove: (id: string) => Promise<boolean>
  bulkAction: (ids: string[], action: BulkNotificationActionType) => Promise<BulkNotificationActionResponse | null>
  loadStats: () => Promise<NotificationApiStats | null>
  clearError: () => void
}
```

关键约束落实：

- **组件层绝不传 `user_id`** —— `FetchNotificationsParams` / `UpdateNotificationPayload` / `bulkNotificationAction` 的入参里根本没有该字段；测试用 `Object.keys(args)).not.toContain('user_id')` 显式断言。
- **身份只走 cookie** —— 依赖 api-client 已实现的 `credentials: 'include'`，本层不新增任何鉴权头。
- **错误统一归一化** —— `toErrorMessage()`：`NotificationApiError` → 取 `.error`（服务端文案）；其它 `Error` → 取 `.message`；非 Error → 兜底「通知服务暂时不可用，请稍后重试」。原始异常类型不泄漏到组件层。
- **组件层不直接 import `@/lib/notifications/store.ts` 的 selector 语义之外的任何东西** —— store 只用作纯 UI 状态（镜像列表 + 未读数 + loading/error），**没有删、没有改**。

### 1.4 `NotificationCenter.tsx` 接线

- **首屏拉取**：`useNotificationsApi({ autoLoad: live, params: { page: 1, per_page: pageSize } })`，`live = notifications === undefined`。
- **筛选走服务端参数**：状态筛选（`status`）+ `NotificationFilter` 的类型/优先级筛选（`type` / `priority`）全部作为 `fetchNotifications` 的 query 参数下发；筛选变更时 `page` 重置为 1。
- **分页走服务端参数**：`meta.page` / `meta.total_pages` 渲染「上一页 / 第 N / M 页 / 下一页」，点击后以 `page: n` 重新拉取。
- **服务端模式下的操作**：
  - 标记已读 → `updateNotification(id, { status: 'read' })`（PATCH）
  - 删除 → `deleteNotification(id)`（DELETE）
  - 全部已读 → `bulkNotificationAction(ids, 'mark_read')`
  - 清空 → `bulkNotificationAction(ids, 'delete')`
  - 勾选后「批量已读 / 批量删除」→ `bulkNotificationAction(selectedIds, ...)`
  - 每次成功操作后重新拉取当前页，保持与服务端一致。
- **未读徽章**优先用服务端 `meta.unread_count`（不受当前筛选影响），缺失时回退本地统计 / store 计数。
- **loading / error 透出**：面板内分别渲染 `role="status"` 的「加载中…」与 `role="alert"` 的错误文案。

---

## 2. 怎么验证的（命令 + 实际数字）

### 2.1 组件范围测试

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run src/components/NotificationCenter
 Test Files  6 passed (6)
      Tests  79 passed (79)
```

明细：

| 测试文件 | 用例数 | 结果 |
| --- | --- | --- |
| `__tests__/useNotificationsApi.test.tsx`（新增） | 21 | ✅ |
| `__tests__/NotificationCenter.server-mode.test.tsx`（新增） | 14 | ✅ |
| `NotificationCenter.test.tsx`（既有，**未改断言**） | 11 | ✅ |
| `NotificationItem.test.tsx`（既有） | 11 | ✅ |
| `NotificationFilter.test.tsx`（既有） | 15 | ✅ |
| `NotificationBadge.test.tsx`（既有） | 7 | ✅ |
| **合计** | **79** | **全绿** |

任务书要求的 **≥12 例** → 实际新增 **35 例**（Hook 21 + 组件接线 14）。

### 2.2 类型检查

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.json
（无输出 → 0 错误）
```

### 2.3 Lint

```
$ npx eslint src
（无输出 → 0 error / 0 warning，与基线一致）
```

### 2.4 基线复现（通用要求 1：先复现再修）

动手前跑过基线：`src/components/NotificationCenter` 原有 4 个文件 **44 例全绿**。
收尾时额外跑了邻近范围，**确认 4 个失败是既有基线问题、与本次改动无关**：

```
# 把本次改动 stash 掉后重跑（基线对照）
$ git stash push -- src/components/NotificationCenter
$ npx vitest run src/hooks/useNotifications src/lib/notifications src/lib/realtime
 Test Files  3 failed | 20 passed (23)
      Tests  4 failed | 700 passed (704)
```

失败项：`src/hooks/useNotifications.test.ts`（2 例，localStorage 竞态）、`src/lib/realtime/__tests__/websocket.test.ts`（2 例，stats 字段多出 `offlineQueue*`）。这些文件在**我的可写范围之外**，也**不由本次改动引起** —— 详见「遗留问题 L3」。

---

## 3. 遗留问题（需主管裁决）

### L1 ｜ api-client 缺「统计」入口 ⚠️ 主管裁决项

- **现状**：服务端 `GET /api/notifications` 的 `meta` 已经带 `total` / `unread_count` / `page` / `per_page` / `total_pages`，但**没有独立的统计端点**（`src/app/api/notifications/` 下只有 `route.ts` / `[id]/route.ts` / `bulk/route.ts`），api-client 也**没有** `fetchNotificationStats()`。
- **本轮处理**：**没有扩 api-client**（任务书明令禁止）。`loadStats()` 退化为「用 `per_page=1` 拉一次列表，从 `meta` 派生统计快照」；`stats` 类型为 `{ total, unread, page, per_page, total_pages }`。
- **缺口**：`NotificationStats`（`@/types/notifications`）里的 `by_type` / `by_priority` **无法从 meta 派生**，所以本轮没有暴露这两项。
- **建议**（由主管决定是否派单）：
  - 方案 A（最小）：新增 `GET /api/notifications/stats` 路由 + api-client 加 `fetchNotificationStats()`，返回 `{ total, unread, by_type, by_priority }`。
  - 方案 B（零后端改动）：保留现状，`stats` 只用 `meta` 派生的 5 个字段，`by_type`/`by_priority` 永不使用。

### L2 ｜ store 被当成「纯 UI 状态」的边界仍偏松

- 组件现在把服务端列表**镜像**进 `useNotificationStore`（`setNotifications` / `setLoading` / `setError`）。
- 问题：store 的 `setNotifications` 用 `status === UNREAD` 计算 `unreadCount`，而 `meta.unread_count` 是**服务端全量未读数**（不受筛选影响）。两者在筛选场景下会不一致，组件的徽章优先用 `meta.unread_count`，store 的数字则只作兜底。
- 另注：store 走 `persist` 中间件，会把通知写进 `localStorage`（`notification-store` key）。这意味着**服务端模式下的通知会被持久化到浏览器本地**，对「每个用户自己的通知」这类数据不理想。
- **未自行改动** `src/lib/notifications/store.ts`（R301-C 范围）。建议 R301-C 或后续轮次评估：
  1. 给 store 增加「不持久化通知列表」的选项，或
  2. 组件改用**独立的 zustand 切片**（新建 `src/components/NotificationCenter/notificationUiStore.ts`）承载纯 UI 状态（选中 / 展开 / 筛选），完全不碰 `src/lib/notifications/store.ts` 的持久化语义。

### L3 ｜ 既有基线失败（不在本轮范围）

- `src/hooks/useNotifications.test.ts` 2 例失败（`isLoaded` 时序 / localStorage 抛错时未捕获）。
- `src/lib/realtime/__tests__/websocket.test.ts` 2 例失败（`stats` 多出 `offlineQueueDedupCount` / `offlineQueueDroppedCount` / `offlineQueueSize` 三个字段，旧断言用 `toEqual` 严格比较）。
- 已用 `git stash` 对照确认是**改动前就红**，不在 `src/components/NotificationCenter/**` 范围内，本轮未触碰。

### L4 ｜ 「全部已读 / 清空」的批量上限

- 服务端 `BULK_NOTIFICATION_LIMIT = 100`。组件在服务端模式下把**当前页可见**的通知一次性送去批量操作（`per_page` 默认 20，因此不会超限）。
- 但如果使用者把 `pageSize` 设成 >100，「全部已读」会被服务端以 400 拒绝。**本轮未做客户端分批**（超限文案也依赖 L1 的错误文案链路）。建议后续：批量前按 100 切片，或由主管决定上限语义。

### L5 ｜ 受控模式的兼容面

- `NotificationCenterProps.notifications` 从**必填**改为**可选**。这是**放宽**（不是收紧）类型，但**没有放宽任何既有测试断言**（既有的 11 例断言逐字未动，且全绿）。
- 风险：TS 层面，别的调用方若依赖 `notifications` 必填来强制传值，编译期不再拦截。仓库内**目前没有生产消费者**（`grep` 全仓只有 `src/hooks/useNotifications.ts` 引 `types.ts` 的 `Notification` 类型，不引这个组件），故无实际影响。

### L6 ｜ 类型定义的"两套 Notification"仍在

- `src/types/notifications.ts` 的 `Notification`（服务端，`content` / `created_at` / `status`）与 `src/components/NotificationCenter/types.ts` 的 `Notification`（UI，`message` / `createdAt` / `read`）同名但不同形。
- 本轮用 `mapping.ts` 做显式转换，并在组件层**只渲染 UI 形状**。建议后续把 UI 形状重命名为 `UiNotification`（或迁到 `src/components/NotificationCenter/ui-types.ts`），从根上消除同名歧义 —— 属**重构**，本轮未做（会波及 `src/hooks/useNotifications.ts`，超出可写范围）。

---

## 4. 合规性自检

| 约束 | 状态 |
| --- | --- |
| 只写 `src/components/NotificationCenter/**` | ✅ 仅该目录 6 个文件（4 改 2 新增 + 2 个新测试文件） |
| 未改 `src/lib/notifications/**` | ✅ |
| 未改 `src/app/api/**` | ✅ |
| 未改 `docs/`（除本报告） | ✅ |
| 未改 `HEARTBEAT.md` / `botmem` | ✅ |
| 未改 `api-client.ts` / `store.ts` | ✅ |
| 未删 store | ✅ 仅作纯 UI 状态使用 |
| 未放宽既有断言 | ✅ 既有 4 个测试文件逐字未改，全绿 |
| 组件层不传 `user_id` | ✅ 类型层面无该字段 + 测试显式断言 |
| 未执行 `git commit` / `reset --hard` / `clean -fd` | ✅ |
| 未跑全量 `tsc -p tsconfig.test.json` | ✅ |
| vitest 指定路径 | ✅ |
