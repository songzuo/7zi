# R314-A 报告：src/lib/notifications/store.ts TS2588 修复 + 截断边界测试

日期：2026-12-23
执行：R314-A 子代理
范围：`src/lib/notifications/store.ts`、`src/lib/notifications/__tests__/**`（外加本报告文件）

---

## 1. 根因说明

`npx tsc --noEmit -p tsconfig.json` 唯一错误：

```
src/lib/notifications/store.ts(135,47): error TS2588: Cannot assign to 'delta' because it is a constant.
```

根因在 `addNotification` 的增量计数逻辑：

```ts
// 修改前
const delta = isUnread(notification) ? 1 : 0
if (limited.length < list.length) {
  const dropped = current[current.length - 1]
  if (dropped && isUnread(dropped)) delta -= 1   // ← 对 const 二次赋值，TS2588
}
set({ notifications: limited, unreadCount: oldCount + delta })
```

`delta` 被声明为 `const`，但在截断分支里被二次赋值（`delta -= 1`）。
TS 报 TS2588。语义上这行代码把「新增未读 +1」和「截断丢弃最旧未读 −1」两个**方向不同、触发条件不同**的语义压进了同一个可变变量，导致：

- 同一变量承担两种含义（可读性差）；
- `const` 与二次赋值直接冲突（编译期报错）。

### 口径确认（读源码得出，非臆造）

来自 `src/lib/notifications/store.ts`：

- `isUnread(n)` 判定口径为 **`n.status === NotificationStatus.UNREAD`**（不是 `read` 字段，也不是 `read_at`；`ARCHIVED` 同样算「非未读」）。
- `countUnread(list)` = 列表中 `status === UNREAD` 的条数。
- `addNotification` 的截断口径：
  - `list = [notification, ...current]` —— **数组顺序为「新 → 旧」，新通知在头部**；
  - `limited = list.length > 100 ? list.slice(0, 100) : list`；
  - 被丢弃的元素是 `current[current.length - 1]`，即 **当前数组的最后一条 = 最旧一条**（不是第一条）。
- `unreadCount` 增量 = `(新增通知是否未读 ? +1 : 0) + (被丢弃的最旧一条是否未读 ? -1 : 0)`。

> ⚠️ 关键坑（测试撰写时实测踩到）：「最旧一条」位于数组**末尾**，不是开头。第一版测试把最旧一条放在数组首位，3 条断言失败（`expected 100 to be 99` 等），据此回头核对源码后修正了 fixture 构造方式，未放宽任何断言。

---

## 2. 改动 diff 摘要

### 2.1 `src/lib/notifications/store.ts`（修改，唯一生产代码改动）

```diff
@@ addNotification @@
           // Incremental delta:
-          // - new notification added: +1 if unread
-          // - if truncation dropped the oldest element: -1 if it was unread
-          const delta = isUnread(notification) ? 1 : 0
+          // Incremental delta, split into two independent named semantics:
+          // - addedUnread:    the newly added notification contributes +1 if unread
+          // - truncatedUnread: the oldest element dropped by the 100-limit cap
+          //                    contributes -1 if it was unread
+          // Both are counted independently and then summed, so the resulting
+          // unreadCount is identical to the previous single-delta arithmetic.
+          const addedUnread = isUnread(notification) ? 1 : 0
+          let truncatedUnread = 0
           if (limited.length < list.length) {
             // something was dropped: the last element of `current` (oldest)
             const dropped = current[current.length - 1]
-            if (dropped && isUnread(dropped)) delta -= 1
+            if (dropped && isUnread(dropped)) truncatedUnread = -1
           }
+          const delta = addedUnread + truncatedUnread
           set({ notifications: limited, unreadCount: oldCount + delta })
```

要点：

- 两个语义拆为两个具名变量 `addedUnread`（+1 语义）与 `truncatedUnread`（−1 语义），互不干扰、语义自解释。
- `delta` 现在是由两个具名增量求和得到的**派生**值（`const`，只读），TS2588 消除。
- **对外行为完全等价**：`addedUnread + truncatedUnread` 与原来的 `delta`（初值 +1/0，再 `delta -= 1`）在所有分支下取值完全相同：
  - 未截断：`1+0` / `0+0` == 原 `1` / `0`；
  - 截断且丢弃未读：`1 + (-1) = 0` == 原 `1 - 1 = 0`；`0 + (-1) = -1` == 原 `0 - 1 = -1`；
  - 截断且丢弃非未读：`1 + 0 = 1` == 原 `1`；`0 + 0 = 0` == 原 `0`。
- `notifications` 数组生成路径（`list` / `limited`）一字未改。

### 2.2 `src/lib/notifications/__tests__/store-truncation.test.ts`（新增测试文件）

新增 11 条用例，覆盖任务要求的全部边界：

| # | 用例 | 覆盖点 |
|---|------|--------|
| 1 | 新增一条已读通知 → unreadCount 不变 | 需求①（列表非空） |
| 2 | 空列表新增已读通知 → unreadCount 仍为 0 | 需求①（空列表边界） |
| 3 | 超过 100 条触发截断，丢弃的恰好是最旧一条（其余 99 条 id 与顺序原样保留） | 需求② |
| 4 | 截断时被丢弃的最旧一条是**未读** → unreadCount 减 1（100 → 99，新增为已读） | 需求② |
| 5 | 截断时被丢弃的最旧未读 + 新增也是未读 → 一增一减抵消，unreadCount 仍为 100 | 需求② |
| 6 | 截断时被丢弃的最旧一条是**已读** → unreadCount 不变（99 → 100，新增未读 +1） | 需求③ |
| 7 | 截断时被丢弃的最旧一条是 **ARCHIVED**（非未读）→ unreadCount 不变 | 需求③（口径扩展） |
| 8 | 连续新增 250 条：数组长度恒 ≤ 100，unreadCount 恒等于列表未读条数，最新一条恒在头部 | 需求④⑤ |
| 9 | 混合 UNREAD/READ/ARCHIVED 连续 120 条：unreadCount 恒等于列表未读条数 | 需求⑤ |
| 10 | 刚好 100 条时新增 → 触发截断（101 → 100），最旧未读被丢，+1/−1 抵消 | 边界 |
| 11 | 99 条 + 新增 → 恰好 100 条，**不触发截断**，最新条在头部 | 边界 |

断言全部使用**精确相等**（`toBe`），未使用任何宽松断言（无 `toBeGreaterThanOrEqual` 之类替代 `toBe` 的情况）。

---

## 3. 逐文件前后用例数对比

改动前（基线，用 `--exclude` 排除新增文件实测）：

```
✓ src/lib/notifications/__tests__/store.test.ts                    (22 tests)
✓ src/lib/notifications/__tests__/notifications-t707-coverage.test.ts (28 tests)
✓ src/lib/notifications/__tests__/store-coverage.test.ts            (31 tests)
✓ src/lib/notifications/__tests__/api-client.test.ts                (19 tests)
✓ src/lib/notifications/__tests__/store-bulk.test.ts                 (6 tests)

 Test Files  5 passed (5)
      Tests  106 passed (106)
```

改动后：

```
 ✓ src/lib/notifications/__tests__/notifications-t707-coverage.test.ts (28 tests)   89ms
 ✓ src/lib/notifications/__tests__/store-truncation.test.ts            (11 tests)  121ms   ← 新增
 ✓ src/lib/notifications/__tests__/store-coverage.test.ts               (31 tests)   74ms
 ✓ src/lib/notifications/__tests__/api-client.test.ts                   (19 tests)   36ms
 ✓ src/lib/notifications/__tests__/store-bulk.test.ts                    (6 tests)   32ms
 ✓ src/lib/notifications/__tests__/store.test.ts                        (22 tests)   92ms

 Test Files  6 passed (6)
      Tests  117 passed (117)
   Duration  8.17s
```

| 文件 | 前 | 后 | 变化 |
|------|----|----|------|
| `store.test.ts` | 22 | 22 | 0（未改动） |
| `store-coverage.test.ts` | 31 | 31 | 0（未改动） |
| `notifications-t707-coverage.test.ts` | 28 | 28 | 0（未改动） |
| `store-bulk.test.ts` | 6 | 6 | 0（未改动） |
| `api-client.test.ts` | 19 | 19 | 0（未改动） |
| `store-truncation.test.ts`（新增） | — | 11 | +11 |
| **合计** | **106** | **117** | **+11** |

**无任何既有用例被删除或修改**（`git status` 显示 5 个既有测试文件均未出现在变更列表中）。

---

## 4. 实测命令与原始结论

### 4.1 测试

```
$ cd /root/.openclaw/workspace && npx vitest run src/lib/notifications
```

原始结论：

```
 Test Files  6 passed (6)
      Tests  117 passed (117)
   Start at  10:25:17
   Duration  8.17s (transform 2.60s, setup 6.72s, import 3.53s, tests 443ms, environment 11.17s)
```

### 4.2 类型检查（路径限定 + 全量复核）

```
$ npx tsc --noEmit -p tsconfig.json 2>&1 | grep -i notifications
EXIT_GREP=1        # grep 无匹配 → notifications 路径下已无任何类型错误
```

全量复核（确认唯一错误已消除且未引入新错误）：

```
$ npx tsc --noEmit -p tsconfig.json > /tmp/tsc_full.txt 2>&1
TSC_EXIT=0
0 /tmp/tsc_full.txt        # 输出 0 行 → 全仓库零类型错误
```

> 全量 tsc 耗时较长，故先跑路径限定版快速确认，最终又跑了一次全量版留证。

### 4.3 ESLint

```
$ npx eslint src/lib/notifications/store.ts src/lib/notifications/__tests__/store-truncation.test.ts
/root/.openclaw/workspace/src/lib/notifications/__tests__/store-truncation.test.ts
  0:0  warning  File ignored because of a matching ignore pattern. Use "--no-ignore" to disable file ignore settings or use "--no-warn-ignored" to suppress this warning

✖ 1 problem (0 errors, 1 warning)
ESLINT_EXIT=0
```

结论：`store.ts` **0 error 0 warning**；测试目录被仓库 eslint ignore 规则排除（仅提示 warning，非错误）。

---

## 5. 约束遵守声明

| 约束 | 遵守情况 |
|------|----------|
| 禁止 `git add` / `git commit` / `git stash` / `git checkout --` / `git reset` | ✅ 全程未执行任何 git 写操作（`git status` / `git diff` 为只读） |
| 禁止删除已有测试用例来消除失败 | ✅ 5 个既有测试文件零改动；用例数 106 → 117，纯增量 |
| 禁止 `@ts-nocheck` / `any` 掩盖类型问题 | ✅ 未使用；新测试全部使用 `Notification` 精确类型与 `Partial<Notification>` 覆写 |
| 禁止改动 `src/lib/notifications/` 以外的文件（报告文件除外） | ✅ 改动仅 `src/lib/notifications/store.ts` + 新增 `src/lib/notifications/__tests__/store-truncation.test.ts` + 本报告 `docs/reports/2026-12-23-R314-A-notifications-store.md` |
| 不得把断言改宽松来消绿 | ✅ 全部精确 `toBe`；第一版 3 条失败是**修正 fixture 排列顺序（贴合源码真实口径）**，不是放宽断言 |
| 不得改变对外行为 | ✅ `addedUnread + truncatedUnread` 与原 `delta` 全分支等价；6 个既有测试文件 106 条用例全绿未动 |
| 报告路径 | `docs/reports/2026-12-23-R314-A-notifications-store.md` |

---

## 6. 遗留/说明

- `git status` 显示仓库中存在大量**其他 worker 的在制品**（`src/app/api/**` 多个文件、`docs/INDEX.md`、`HEARTBEAT.md` 等），均**非本任务改动**，按铁律「未提交改动 = 其他 worker 的在制品，一律不丢」原则未做任何处置。
- 新测试文件在 ESLint 配置中被 ignore（仓库级规则），故未参与 lint；其类型安全由 `tsc --noEmit` 全量通过（TSC_EXIT=0）保障。
