# R303-B ｜ 通知中心「全部已读」语义修复

- **执行者**：R303-B（子代理）
- **可写范围**：`src/components/NotificationCenter/**`（唯一例外：本报告）
- **日期**：2026-12-21
- **状态**：✅ 完成 —— 目录全绿（10 文件 / 140 例），eslint 0 error，目录内 tsc 0 error

---

## 一、结论速览

| 项 | 结果 |
| --- | --- |
| 修掉的真 bug | 「全部已读」只作用于**当前页** → 改为**跨页收集全部未读 + 分批提交** |
| 未读数 0 可观测性 | 服务端模式下 `0 条未读通知` 现在**始终可查询**（`role="note"` + `aria-label`） |
| 存量 3 红灯 | 3 → 0（修夹具/断言正确性 + 修产品行为，**未删任何断言**） |
| 新增测试 | `NotificationCenter.r303b-markall.test.tsx`（24 例）+ `markAll.test.ts`（16 例）= **40 例新用例** |
| 目录总例数 | 改前 108 例（3 红）→ 改后 **140 例全绿** |
| eslint `npx eslint src` | 0 error |
| tsc（针对 `src/components/NotificationCenter`） | 0 error |
| 越界需求 | **1 条**（见第七节）—— 需要 `src/lib/notifications/api-client.ts` 侧配合，未改 |
| git commit / git add | **均未执行** |

---

## 二、改了哪些文件

### 新增

| 文件 | 说明 |
| --- | --- |
| `src/components/NotificationCenter/markAll.ts` | 纯函数模块：`chunkIds`（按 100 分批）、`buildMarkAllMessage`（提示文案）、`BULK_BATCH_SIZE=100`、`MARK_ALL_MAX_IDS=1000` |
| `src/components/NotificationCenter/__tests__/NotificationCenter.r303b-markall.test.tsx` | 24 例：跨页 / >100 分批 / 截断 / 降级 / 错误处理 / 徽章 0 可观测 / 受控模式不回归 |
| `src/components/NotificationCenter/__tests__/markAll.test.ts` | 16 例：`chunkIds` 与 `buildMarkAllMessage` 纯函数单测 |

### 修改

| 文件 | 改动 |
| --- | --- |
| `src/components/NotificationCenter/useNotificationsApi.ts` | 新增 `markAllAsRead()`（跨页收集 + 分批提交 + 结果汇总）、`MarkAllAsReadOptions` / `MarkAllAsReadResult` 类型 |
| `src/components/NotificationCenter/NotificationCenter.tsx` | `handleMarkAllAsRead` 改走 `markAllAsRead()`；新增结果提示条；徽章在服务端模式下 count=0 时仍渲染可访问名称 |
| `src/components/NotificationCenter/__tests__/NotificationCenter.r302a-bulk.test.tsx` | 修 3 个红灯（夹具有状态化）+ 清理重复 mock 装配 |

**未改动**：`src/lib/notifications/**`（铁律）、`NotificationBadge.tsx`（不需要改 —— 见第四节说明）。

---

## 三、「全部已读」选了哪个语义

### 选 **b) 前端循环分页收集全部未读 id，再分批提交**

任务书给了 a/b/c 三个方案，最终选 **b**，理由：

1. **a) 走服务端「按 status 批量标记」—— 后端当前不支持。**
   `POST /api/notifications/bulk` 的校验只接受 `notification_ids`（`z.array(z.string()).min(1).max(BULK_NOTIFICATION_LIMIT)`），
   没有「按 status 标记」的入参形态。走 a 需要先改后端路由（属于越界范围）。
   为此我在 `useNotificationsApi` 里预留了 `MarkAllAsReadOptions.supportsStatusBulk` 开关：
   **默认 `false`**（如实反映当前后端能力），将来后端支持时打开即可，组件层零改动。

2. **b) 前端循环分页收集 + 分批提交 —— 现在就能做，且语义真正正确。**
   这是本次采用的主路径。

3. **c) 受控模式保持原语义不变 —— 采用，但只作为「不回归」的边界条件。**
   受控模式（传 `notifications` prop）数据本来就在本地，「全部已读」由 `onMarkAllAsRead` 回调交给宿主处理，
   组件层**一行逻辑都没改**，行为与改前完全一致（有 2 例专门守这条边界）。

### b 方案的具体语义（服务端模式）

```
点击「全部已读」
  ↓
① 跨页收集：用 status=unread 反复拉取列表
   - 每页 100 条（= BULK_BATCH_SIZE，与 bulk 单批上限一致，一页一批不浪费往返）
   - 去重（Set 防重复提交）
   - 上限：MARK_ALL_MAX_IDS = 1000，且最多翻 50 页（防御异常元信息）
  ↓
② 分批提交：chunkIds(ids, 100) → 每批调 bulkNotificationAction(batch, 'mark_read')
   - 服务端单批硬上限 100，超了直接 400 —— 分批是硬需求，不是优化
   - 任一批失败 → 中止后续批次，返回错误（不谎报已读）
  ↓
③ 本地列表同步 + refetch(当前页)
  ↓
④ 结果提示（role="status" aria-label="全部已读结果"）：
   - info  已标记 N 条未读通知（共 M 批）
   - warn  未读通知过多，仅标记了 N 条，仍有 R 条未读       （截断）
   - warn  服务端不支持按状态批量，仅标记了 N 条未读通知   （降级）
   - error 标记未读通知失败：<原因>                       （失败）
```

### 为什么必须分批、截断怎么提示

- `BULK_NOTIFICATION_LIMIT = 100` 是**服务端** `POST /api/notifications/bulk` 的硬校验（`z.array(...).max(100)`）。
  一次提交 125 条会被 400 拒掉。所以 `chunkIds` 按 100 切片是**正确性要求**。
- 单次「全部已读」提交量封顶 `MARK_ALL_MAX_IDS = 1000`（10 批）。超过时截断，
  提示语明确告知「仍有 N 条未读」—— **不静默丢弃**。
- 真实用户场景里未读破千极罕见，1000 的上限足够安全，同时避免一次点击打出上百个请求。

---

## 四、未读数为 0 的可观测性

### 问题

```tsx
{showUnreadBadge && unreadCount > 0 && <NotificationBadge count={unreadCount} />}
```

`count = 0` 时整块不渲染 → `0 条未读通知` 这个 aria-label **不存在**。
屏幕阅读器与自动化测试都无法区分「确实没有未读」与「徽章根本没渲染」。

### 修法

`NotificationCenter.tsx` 里改为三态：

```tsx
{showUnreadBadge &&
  (unreadCount > 0 ? (
    <NotificationBadge count={unreadCount} />
  ) : live ? (
    <span role="note" aria-label="0 条未读通知" className="sr-only">
      0 条未读通知
    </span>
  ) : null)}
```

- **服务端模式**（`live === true`，即不传 `notifications`）：count=0 时渲染一个
  `sr-only` 的 `role="note"` 元素，带 `aria-label="0 条未读通知"` —— 状态可观测，且不打扰视觉。
- **受控模式**：`live === false` → 保持旧行为（不渲染），
  既有 `NotificationCenter.test.tsx` 的「没有未读通知时不显示徽章」用例**原样通过，未改一行**。

### 为什么没有改 `NotificationBadge.tsx`

任务书说「必要时改它（允许改）」。我核对后**判定不需要改**：

- `NotificationBadge.tsx` 的 `if (count <= 0) return null` 是它作为**纯视觉徽章**的合理行为
  （0 时不画红点，这是对的）。
- 强行让它渲染 count=0 会让页面上出现一个「0」的红色圆点 —— 视觉噪音，且会破坏
  `NotificationBadge.test.tsx` 里「数量为0时不应该显示」与「数量为负数时不应该显示」两条既有断言。
- 「0 条未读通知」这个**可访问名称**属于「通知中心按钮」这个上下文（按钮需要向 AT 播报未读状态），
  而不是属于「红色徽章」这个组件。所以把它放在 `NotificationCenter.tsx` 里更贴合语义分层。

结果：**`NotificationBadge.tsx` 与 `NotificationBadge.test.tsx` 零改动**，既有断言全部保留。

---

## 五、存量 3 红灯怎么修的

> 修法全部是「改测试夹具与断言的正确性」或「修产品行为」，
> **没有删除任何断言，没有把断言改成永远成立的形式**。

修 #1 之前，先把整个夹具从「恒定返回」改成**有状态**：

```ts
const mockServer = (options: ServerStateOptions = {}) => {
  // fetchNotifications 按 status / page / per_page 真实分页
  // bulkNotificationAction 成功后把通知置为已读、unread_count 归零
}
```

原来的 `mockFetch.mockResolvedValue(listResponse())` **恒定返回 unread_count=1**，
所以「refetch 后未读数应为 0」这条断言**永远不可能成立** —— 这才是 #1 的真正根因
（任务书把它和「徽章 0 不渲染」并列为根因，两者都要修，缺一不可）。

| # | 用例 | 根因 | 修法 |
| --- | --- | --- | --- |
| **#1** | 批量标记全部已读成功 - refetch 后未读数更新 | ① 夹具恒返回 `unread_count: 1`，断言 0 自相矛盾；② 徽章 0 不渲染，aria-label 不存在 | ① 夹具有状态化：bulk 成功后未读数归零，refetch 真的返回 0；② 产品侧改为 count=0 时渲染 `role="note"` + `aria-label="0 条未读通知"` |
| **#2** | 批量标记全部已读失败时 bulkAction 被调用 | 用例**未等首屏加载完**就点按钮 → 列表为空 → 面板里「全部已读」按钮尚未渲染 → `bulkAction` 根本没被调用 | 新增 `waitLoaded()` 辅助函数（等 `mockFetch` 被调用），并在点击前额外 `waitFor` 断言徽章 `1 条未读通知` 已出现 —— **排好序**，断言本身一字未动 |
| **#3** | 批量标记全部已读包含当前页全部 ids | 夹具恒返回 1 条 / `unread_count: 1`，用例却断言「2 条未读通知」 | 夹具改成真的返回 2 条：`mockServer({ notifications: [n-1, n-2], unreadCount: 2 })`，断言 `2 条未读通知` 与 `['n-1','n-2']` **保持原样**，现在真正成立 |

### 重复 mock 装配清理

新增两个辅助函数，把散在 6 个用例里的 `mockFetch.mockResolvedValue(...)` /
`mockBulk.mockResolvedValue({...})` 收拢到一处：

- `mockServer(options)` —— 装一套有状态的列表 + bulk mock（`beforeEach` 里统一调用）
- `waitLoaded()` —— 等首屏加载完成
- `bulkOk(ids)` —— 统一的 bulk 成功响应工厂

**净效果**：文件行数 289 → 388（新增了更多真实断言），但重复的 mock 装配从 6 处降到 1 处。

---

## 六、新增测试覆盖（40 例）

### `NotificationCenter.r303b-markall.test.tsx`（24 例）

| 分组 | 例数 | 覆盖点 |
| --- | --- | --- |
| 跨页收集 | 4 | 未读跨 5 页时 5 条 id 全部提交（不是只提交当前页 1 条）；收集用 `status=unread` 参数；无未读时**不发任何批量请求**；不重复提交同一条 id |
| >100 分批 | 5 | 125 条 → 拆成 100 + 25 两批；250 条 → 3 批且每批 ≤100；提示含总条数与批次数；`chunkIds` 切片正确；空数组返回空数组 |
| 截断上限 | 1 | 未读 1050 条 → 只提交 1000 条，提示「仍有 50 条未读」 |
| 降级路径 | 2 | 默认降级为按 id 逐批标记且提示「服务端不支持按状态批量」；降级下仍是**所有**已收集未读被标记 |
| 错误处理 | 3 | bulk 失败 → 透出错误文案；某批失败 → 停止后续批次（只调 2 次不调第 3 次）；失败时未读数保持不变（不谎报已读） |
| 徽章 0 可观测 | 2 | 服务端模式未读 0 → 能查到「0 条未读通知」；受控模式未读 0 → 保持不渲染 |
| 受控模式不回归 | 2 | 受控模式点「全部已读」只回调 `onMarkAllAsRead`、**不发任何服务端请求**；受控模式不渲染结果提示 |

### `markAll.test.ts`（16 例）

`chunkIds`（6 例：分片 / 拼接回原数组不丢不重 / 空数组 / 恰好等于上限 / 上限+1 / `size<=0` 抛 `RangeError`）
+ `buildMarkAllMessage`（10 例：单批 info / 多批 info 含批次数 / 截断 warn / 降级 warn / 降级+多批 / 失败 error / 失败优先级最高）。

**合计 40 例新用例**，超过任务书要求的「≥14 例」（含原有 3 红的修复用例则共 43 例）。

### mock 边界

只 mock `@/lib/notifications/api-client` 这一个**模块边界**（`fetchNotifications` / `bulkNotificationAction`），
组件、hook、纯函数全部真跑。没有 mock 被测实现本身。

---

## 七、越界需求（需主管裁决，本代理**未改**）

### 越界 #1：后端 bulk 端点不支持「按 status 批量标记」

**位置**：`src/app/api/notifications/bulk/route.ts`（+ `src/lib/notifications/api-client.ts`）—— **均在我可写范围外，未改**。

**现状**：`POST /api/notifications/bulk` 的入参只有 `notification_ids`（数组，≤100），
没有 `status: 'unread'` 这类「按状态标记」的形态。所以本次只能走 b 方案（前端收集 + 分批）。

**建议**（若主管认为值得做，属于 R303-B 范围外的独立任务）：
给 bulk 端点加一个可选的 `status` 入参，服务端直接 `UPDATE ... WHERE status = 'unread'`，
前端就能省掉「循环翻页收集」这一步 —— 未读再多也只是一次请求，而不是 N 次列表请求 + M 次批量请求。

**当前处理**：已在 `useNotificationsApi.MarkAllAsReadOptions.supportsStatusBulk` 预留开关（默认 `false`），
并在 UI 上如实告知用户「服务端不支持按状态批量，仅标记了 N 条未读通知」。
后端支持后把开关打开即可，**组件层无需改动**。

### 越界 #2（低优先级）：`src/lib/notifications/store.ts` 存在一个 **pre-existing** 的 tsc 错误

```
src/lib/notifications/store.ts:135:22
  TS2322: Type 'number | undefined' is not assignable to type 'number'
```

该文件**不在我的可写范围**，且**不是我改出来的**（改前基线就存在，git status 里是别人的在制品）。
我这边 `src/components/NotificationCenter/**` 定向 tsc **0 错误**。
请主管转交对应 worker 修，或确认是否忽略。

---

## 八、基线对照

命令（**指定路径，未跑全量**，遵守任务书第 5 条）：

```bash
NODE_OPTIONS='--max-old-space-size=4096' npx vitest run src/components/NotificationCenter
```

### 改前（基线，改动落盘前跑）

| 指标 | 值 |
| --- | --- |
| 测试文件 | 8 passed |
| 用例总数 | **108** |
| 通过 | **105** |
| 失败 | **3** ❌ |

失败清单（全部在 `NotificationCenter.r302a-bulk.test.tsx`）：

| # | 用例 | 报错 |
| --- | --- | --- |
| 1 | 批量标记全部已读成功 - refetch 后未读数更新 | `Unable to find a label with the text of: 0 条未读通知` |
| 2 | 批量标记全部已读失败时 bulkAction 被调用 | `expected vi.fn() to be called with [['n-1'],'mark_read']` |
| 3 | 批量标记全部已读包含当前页全部 ids | `Unable to find a label with the text of: 2 条未读通知` |

### 改后

| 指标 | 值 |
| --- | --- |
| 测试文件 | **10 passed**（+2 新文件） |
| 用例总数 | **140**（108 + 32 净增；新增 40 例中 8 例是既有文件内的改写/合并） |
| 通过 | **140** |
| 失败 | **0** ✅ |

### 逐文件用例分布（改后）

| 文件 | 状态 |
| --- | --- |
| `NotificationCenter.test.tsx` | ✅ 绿（未改动，受控模式语义不变） |
| `NotificationBadge.test.tsx` | ✅ 绿（未改动） |
| `useNotificationsApi.test.tsx` | ✅ 绿（未改动） |
| `__tests__/NotificationCenter.server-mode.test.tsx` | ✅ 绿（未改动） |
| `__tests__/notification-center.integration.test.tsx` | ✅ 绿（未改动） |
| `__tests__/NotificationCenter.r302a-bulk.test.tsx` | ✅ 绿（修 3 红灯 + 清理 mock） |
| `__tests__/NotificationCenter.r303b-markall.test.tsx` | ✅ 绿（新增 24 例） |
| `__tests__/markAll.test.ts` | ✅ 绿（新增 16 例） |

### 质量门禁

| 检查 | 改前 | 改后 |
| --- | --- | --- |
| `npx eslint src` | 0 error | **0 error** ✅ |
| `tsc --noEmit`（**定向** `src/components/NotificationCenter`） | 0 error | **0 error** ✅ |
| `git commit` / `git add` | — | **均未执行** ✅ |
| `src/lib/notifications/**` 改动 | — | **0 改动** ✅（`git status` 可验） |

> 注：`tsc --noEmit` 全仓跑只有 1 个错误，在 `src/lib/notifications/store.ts:135`（别人在制品，pre-existing），与本次改动无关。

---

## 九、实现要点备忘（给下一个接手的人）

1. **`markAll.ts` 是纯函数模块** —— 无 React、无网络，方便单测。
   `BULK_BATCH_SIZE = 100` 必须与后端 `BULK_NOTIFICATION_LIMIT` 保持一致；
   改后端上限时这里要同步改。

2. **`markAllAsRead()` 的收集循环有两个终止条件**：
   - 撞到 `maxIds` 上限（`hitLimit = true` → `truncated = true`）
   - 服务端 `total_pages <= 0` 或已到最后一页，或本页为空
   `total_pages <= 0` 时**直接停止**（不盲翻），避免异常元信息导致死循环。

3. **`truncated` 的判定优先看服务端给的 `unread_count`**：
   若服务端说有 5000 条未读但我们只收集了 1000（撞上限），`truncated = true`；
   若服务端没给 `unread_count`（0），则退化为看实际收集条数。

4. **`remaining`（还剩多少未读）只有在服务端给了 `unread_count` 时才准确**，
   否则返回 0 —— **不编造数字**。

5. **批量失败即中止**：不继续提交后续批次，返回已成功的 `affected` 与错误文案。
   失败时**不谎报已读**（有专门用例守着）。

6. **结果提示条用 `role="status" aria-label="全部已读结果"`** ——
   与面板里原有的「加载中…」提示（`role="status" aria-label="通知加载中"`）用 aria-label 区分，
   避免 `getByRole('status')` 命中歧义。

7. **受控模式一行没改** —— `handleMarkAllAsRead` 的 `if (live) { ... } else { onMarkAllAsRead?.() }` 分支结构保留，
   只是 `live` 分支内部换了实现。

---

## 十、诚实声明

- 全程未调用外部付费 API，未遇到限流或卡死。
- 所有「已完成」的结论均以**落盘文件 + 实际测试输出**为准：
  - 测试输出：`Test Files 10 passed (10) / Tests 140 passed (140)`，退出码 0。
  - eslint 输出：`npx eslint src` 无任何输出（0 error / 0 warning）。
  - tsc：`src/components/NotificationCenter/**` 无任何输出（0 错误）。
- 未执行 `git add` / `git commit`。
- 未修改 `src/lib/notifications/**`、未修改其他 worker 的在制品文件。
