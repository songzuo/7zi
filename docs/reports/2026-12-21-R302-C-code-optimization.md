# R302-C 代码优化报告 — 通知集合维护效率

**任务 ID:** R302-C  
**目标文件:** `src/lib/notifications/store.ts`  
**执行日期:** 2026-12-21  
**执行者:** OpenClaw subagent (depth 1/1)  
**提交渠道:** telegram (agent:main:cron:de175e7e-7729-45c0-a48f-252540f24741)

---

## 1. 基准测试结果

执行命令：

```bash
npx vitest run src/lib/notifications/__tests__/store.test.ts
```

单文件结果：

```
Test Files  : 1 passed (1)
Tests       : 22 passed (22)
Duration    : 3.63s (transform 669ms, setup 993ms, import 304ms, tests 104ms, environment 1.53s)
```

完整 `src/lib/notifications` 测试套件（5 个测试文件）：

```
Test Files : 5 passed (5)
Tests      : 106 passed (106)
Duration   : 6.52s (transform 1.64s, setup 3.66s, import 1.98s, tests 390ms, environment 7.98s)
```

**结论:** 基准测试全部通过；当前实现功能正确，未发现明显性能退化。

---

## 2. 热点分析

### 2.1 `unreadCount` 计算逻辑

在 `store.ts` 中，每一次变更操作都会重新执行全量扫描：

| 动作 | 扫描位置 | 复杂度 | 最大元素 |
|------|----------|--------|----------|
| `setNotifications` | `notifications.filter(n => n.status === UNREAD)` | O(n) | 100 |
| `addNotification` | `limited.filter(...)` | O(n) | 100 |
| `updateNotification` | `notifications.filter(...)` | O(n) | 100 |
| `removeNotification` | `notifications.filter(...)` | O(n) | 100 |
| `bulkUpdateStatus` | `notifications.filter(...)` | O(n) | 100 |
| `bulkRemove` | `notifications.filter(...)` | O(n) | 100 |

`unreadCount` 本身是存储在 Zustand state 中的计算值，**选择器 `selectUnreadCount` 直接返回 `state.unreadCount`**，不会在读取时再次扫描。

### 2.2 是否存在热点

- 存储中通知数量被限制在 **≤ 100 条**（`addNotification` 做 `slice(0, 100)`，持久化时也截断到 100）。
- 对 ≤ 100 个元素做一次 `Array.filter` 的耗时在 V8 中远低于 1 ms，与 Vitest 启动/导入开销（数秒）相比可忽略不计。
- 测试套件整体耗时 6.52s，绝大部分时间花在框架初始化、导入和持久化中间件上，而非 `unreadCount` 重算。

**结论：当前并不存在需要立即修复的性能热点。虽然每次增删都进行了“重复全量扫描”，但由于上限很小，该行为对实际运行没有可感知影响。**

---

## 3. 建议

在不改变对外 API 与行为语义的前提下，可保持现有代码不变。若未来场景出现以下情况，再考虑优化：

1. **通知数量上限放宽**（超过几百条）：将全量 `filter` 改为增量计数器或 `Set<string> unreadIds`，只在受影响的条目上调整 `unreadCount`。
2. **频繁批量操作**（`bulkUpdateStatus` / `bulkRemove` 被大量调用）：在循环中直接判断受影响条目的旧状态和新状态，增量更新计数，避免对整个列表再做一次完整扫描。
3. **选择器被高频组件订阅导致重渲染**：为 `selectUnreadCount` 增加 `useMemo` 化，或使用 Zustand 的 memoized selector，避免不必要的组件更新。

具体做法可参考：在 state 中维护 `unreadIds: Set<string>`，`unreadCount` 取 `unreadIds.size`；在 `addNotification`、`updateNotification`、`removeNotification`、`markAsRead`、`bulkUpdateStatus`、`bulkRemove` 中只增删对应 ID，不再对整个数组调用 `filter`。

---

## 4. 交付物

| 交付物 | 路径 |
|--------|------|
| 优化报告 | `docs/reports/2026-12-21-R302-C-code-optimization.md` |
| 补丁 | `/tmp/r302-c.patch`（基于 HEAD 的 `src/lib/notifications/store.ts` diff；当前未改代码，故 diff 为空） |

---

## 5. 后续

- 补丁文件 `/tmp/r302-c.patch` 已生成（空 diff，表示代码未变更）。
- 若后续需要实施增量维护，仅修改 `src/lib/notifications/store.ts`，**不得**改动 `api-client.ts`、`useNotifications.ts` 或 `components/**`，并需重新运行上述基准测试以验证行为不变。
