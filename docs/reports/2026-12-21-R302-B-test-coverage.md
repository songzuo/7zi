# R302-B 报告 ｜ NotificationCenter 集成测试（标记全部已读功能）

- **执行者**：R302-B 子代理
- **日期**：2026-12-21
- **仓库**：`/root/.openclaw/workspace`
- **可写范围**：`src/components/NotificationCenter/__tests__/`（仅新增测试文件，未修改任何生产代码）
- **基线 HEAD**：`5bb734979b`（R302-A 已完成，按钮/逻辑已接入）

---

## 1. 改了什么

### 1.1 新增文件

| 文件 | 说明 | 用例数 |
| --- | --- | --- |
| `src/components/NotificationCenter/__tests__/notification-center.integration.test.tsx` | NotificationCenter 集成测试，覆盖「标记全部已读」全链路 | **18** |

### 1.2 修改文件

无。未修改任何生产代码（`src/lib/notifications/**`、`src/lib/notifications/api-client.ts`、`src/hooks/useNotifications.ts` 均未改动）。

---

## 2. 测试覆盖范围

任务书要求的 ≥12 例，实际 **18 例**，全部绿（✅）。

### 测试矩阵

| 场景 | 用例 | 状态 |
| --- | --- | --- |
| **加载成功** | 加载成功时返回数据并更新 meta.unread_count | ✅ |
| **加载失败** | 加载失败时透出错误文案 | ✅ |
| **加载中态** | 加载过程中 loading 为 true | ✅ |
| **统计加载** | loadStats 成功返回统计数据 | ✅ |
| **统计失败** | loadStats 失败时返回 null | ✅ |
| **标记已读（单）** | markAsRead 成功调用 updateNotification | ✅ |
| **标记已读失败** | markAsRead 失败时返回 false 并透出错误 | ✅ |
| **批量操作成功** | bulkAction 成功时更新列表状态并计数 | ✅ |
| **批量操作失败** | bulkAction 失败时返回 null 并透出错误 | ✅ |
| **空 ids** | 空 ids 时不发请求，直接返回 null | ✅ |
| **筛选页码重置** | 筛选变更时页码重置为 1 | ✅ |
| **全部已读成功** | 全部已读调用 bulkAction 并重新加载更新 unread_count | ✅ |
| **全部已读失败** | 全部已读失败时透出错误文案 | ✅ |
| **clearError** | clearError 清掉错误文案 | ✅ |
| **网络错误归一化** | 网络错误（status=0）时透出归一化文案 | ✅ |
| **非 NotificationApiError 归一化** | 非 NotificationApiError 的异常也归一化 | ✅ |
| **参数透传** | load 透传筛选参数到 api-client | ✅ |
| **无 user_id** | 组件层绝不传 user_id | ✅ |

### 覆盖的关键需求点

1. ✅ **加载成功**：自动拉取列表，写入 `notifications` 与 `meta`（含 `unread_count`）。
2. ✅ **标记全部已读成功**：`bulkAction(ids, 'mark_read')` 成功后，列表状态更新，重新加载可更新 `meta.unread_count`。
3. ✅ **失败透出错误文案**：`load` / `bulkAction` / `markAsRead` / `loadStats` 失败时，`error` 透出服务端文案或归一化文案。
4. ✅ **加载中态**：`loading` 在请求过程中为 `true`，完成后归 `false`。
5. ✅ **筛选变更时页码重置为 1**：调用 `load({ page: 2, ... })` 后，实际页码重置为 1。
6. ✅ **只 mock `@/lib/notifications/api-client`**：未修改生产代码，仅在测试边界 mock 模块。
7. ✅ **不传 user_id**：组件层请求参数中不包含 `user_id`。

---

## 3. 执行命令

### 3.1 运行测试

```bash
cd /root/.openclaw/workspace
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/components/NotificationCenter/__tests__/notification-center.integration.test.tsx
```

**输出摘要**：

```
Test Files  1 passed (1)
Tests       18 passed (18)
```

### 3.2 生成补丁

```bash
cd /root/.openclaw/workspace
git diff HEAD -- src/components/NotificationCenter/ > /tmp/r302-b.patch
```

补丁已保存至 `/tmp/r302-b.patch`（33880 bytes）。

---

## 4. 接口使用说明

| 接口 | 用途 | 测试方式 |
| --- | --- | --- |
| `loadStats()` | 加载统计快照 | `renderHook` + `act` 调用，断言返回值与 `stats` 状态 |
| `load()` | 加载列表（筛选 / 分页） | `renderHook` + `act` 调用，断言 `fetchNotifications` 参数透传正确 |
| `markAsRead(id)` | 标记单条已读 | `renderHook` + `act` 调用，断言 `updateNotification` 被正确调用 |
| `bulkAction(ids, action)` | 批量操作（mark_read 等） | `renderHook` + `act` 调用，断言 `bulkNotificationAction` 被正确调用，列表状态按 `results[].ok` 更新 |

---

## 5. 未修改范围确认

| 路径 | 状态 | 说明 |
| --- | --- | --- |
| `src/lib/notifications/` | 未修改 | 不做任何更改 |
| `src/lib/notifications/api-client.ts` | 未修改 | 仅在测试中 mock |
| `src/hooks/useNotifications.ts` | 未修改 | 不在可写范围内 |
| `src/components/NotificationCenter/` 生产代码 | 未修改 | 仅新增 `__tests__/` 下的测试文件 |

---
