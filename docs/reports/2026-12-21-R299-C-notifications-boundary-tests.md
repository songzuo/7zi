# R299-C · 通知模块边界 / 回归测试

- 任务：R299-C（测试编写）
- 执行代理：subagent `agent:main:subagent:3e1be790-4408-435f-b38a-b1e59b9a89eb`
- 日期：2026-12-21
- 分支 / 基线：`main` @ `fdc04534ee`
- 仓库：`/root/.openclaw/workspace`

---

## 1. 交付物

| 文件 | 状态 | 新增用例数 |
| --- | --- | --- |
| `src/lib/db/__tests__/notifications-boundaries.test.ts` | 新建 | **52** |
| `src/app/api/notifications/__tests__/route-boundaries.test.ts` | 新建 | **58** |
| 合计 | — | **110** |

生产代码**零改动**（`git status` 中 `src/lib/db/notifications.ts`、`src/lib/notifications/store.ts` 的修改来自并行子代理 R299-B，不在本任务范围）。

补丁：`/tmp/r299-C.patch`（见文末 §6）。

---

## 2. 覆盖矩阵

### 2.1 DB 层（`src/lib/db/notifications.ts`，真实 better-sqlite3 内存库）

| 任务书要求 | 用例 | 结果 |
| --- | --- | --- |
| `listNotifications` 分页上限 | `limit=0` → 空数组 + total 仍为总数 | ✅ |
| | `limit=-5` → 钳制到 0（负数行不返回） | ✅ |
| | `limit=2.9` → 向零截断为 2 | ✅ |
| | `limit=Infinity` → 回退默认 20 | ✅ |
| | `limit=5000` 超出行数 → 返回全部，total 不受影响 | ✅ |
| | `offset=-10` → 钳制到 0（第一页仍可读） | ✅ |
| | `offset=1.9` → 向零截断为 1 | ✅ |
| | `offset=999999` 超出总数 → 空数组 + total 不变 | ✅ |
| | 分页不重复不丢行（limit=2, offset=0/2/4 → 5 条去重后仍 5 条） | ✅ |
| | `limit/offset=undefined` → 回退默认（20 / 0） | ✅ |
| `search` 过滤（title + content LIKE） | 只命中 title | ✅ |
| | 只命中 content | ✅ |
| | 子串匹配（非前缀） | ✅ |
| | 空串 → 不过滤（返回全部） | ✅ |
| | 纯空白 → trim 后为空 → 不过滤 | ✅ |
| | 前后空白被 trim（`"  报告  "` → `"报告"`） | ✅ |
| | 无命中 → 空数组 + total=0 | ✅ |
| | 与 type 过滤叠加生效 | ✅ |
| | search 含 `%` / `_` 通配符 → **真实行为固化**（见 §5 缺陷 3） | ✅ |
| `user_id` 隔离 | B 用户列表里不出现 A 的通知（id 与 total 双重断言） | ✅ |
| | A 用户列表里不出现 B 的通知 | ✅ |
| | `getNotification` 传别人的 id → null | ✅ |
| | `getNotificationStats` 只统计本人 | ✅ |
| `updateNotification` 无可更新字段 | 空 updates `{}` → 返回原记录 + `updated_at` 不变 | ✅ |
| | `title` 类型非法 → 等价无可更新字段，不改动 | ✅ |
| | `status` 非法 → 等价无可更新字段，不改动 | ✅ |
| `updateNotification` status='read' | 自动写入 `read_at`（可解析为时间戳） | ✅ |
| | 重复 read → `read_at` 被刷新（>= 旧值） | ✅ |
| `updateNotification` status='unread' | 未读记录 → 不写 `read_at` | ✅ |
| | 已读记录 → unread → `read_at` **残留陈旧值**（见 §5 缺陷 1） | ✅ |
| | status='archived' → 不写 `read_at` | ✅ |
| | metadata 显式 null → 读出 `{}` | ✅ |
| | metadata 传数组 → 落库 null，读出 `{}` | ✅ |
| | 跨用户更新 → null 且原记录不变 | ✅ |
| | 记录不存在 → null | ✅ |
| `deleteNotification` 传别人的 id | → **false** 且记录仍在（title 不变） | ✅ |
| | 传自己的 id → true 且记录消失 | ✅ |
| | 不存在的 id → false | ✅ |
| | 空 id / 空 userId → false 且不删数据 | ✅ |
| `markNotificationRead` 对已读记录 | → **false**，`read_at` 不被二次改写 | ✅ |
| | 对 archived 记录 → **true** 且被改写成 read（见 §5 缺陷 2） | ✅ |
| | 标记别人的 → false 且状态不变、无 `read_at` | ✅ |
| | 不存在的 id → false | ✅ |
| | 空 id / 空 userId → false | ✅ |
| `getNotificationStats` 空用户 / 空库 | 空 userId → total/unread=0、by_type/by_priority={} | ✅ |
| | 该用户无任何通知 → 计数全 0 | ✅ |
| | 已读不计入 unread 但计入 total | ✅ |
| | 全部已读 → unread=0、total 不变 | ✅ |
| | by_type / by_priority 键为枚举值、计数正确、组数正确 | ✅ |
| | 统计只认自己的通知 | ✅ |

### 2.2 API 路由层（`src/app/api/notifications/route.ts` + `[id]/route.ts`）

| 任务书要求 | 用例 | 结果 |
| --- | --- | --- |
| GET 分页参数非法 → 回退默认不 400 | `page=0` → page=1 / offset=0 | ✅ |
| | `page=0&per_page=10` → offset=0（**不是** -10） | ✅ |
| | `page=-5` → page=1 | ✅ |
| | `per_page=-1` → 钳制到下界 **1**（不回退 20，见 §6 需裁决项） | ✅ |
| | `per_page=0` → 钳制到 1 | ✅ |
| | `per_page=999999` → 钳制到 1000 | ✅ |
| | `per_page=abc` → 回退 20 | ✅ |
| | `per_page=10abc` → 尾随垃圾按非数字处理 → 回退 20 | ✅ |
| | `per_page=`（空串）→ 回退 20 | ✅ |
| | `per_page=12.7` → 截断为 12 | ✅ |
| | `page=99999999` → 钳制到 100000 | ✅ |
| | `offset=-1` → 钳制到 0 | ✅ |
| | `offset=xyz` → 回退 0 | ✅ |
| | `offset=999999999` → 钳制到 100000 | ✅ |
| | 显式 offset 优先于 page 推导 | ✅ |
| | 分页参数 + 枚举同时非法 → 仍 200 正常返回列表 | ✅ |
| GET 非法枚举过滤值 → 忽略不报错 | status/type/priority 全乱填 → 全部 undefined 且 200 | ✅ |
| | 部分合法部分非法 → 只忽略非法项 | ✅ |
| | 枚举值大小写不同（`READ`）→ 视为非法忽略 | ✅ |
| | search 前后空白 trim、非空才透传 | ✅ |
| GET 无令牌 → 401 | 完全无认证头 → 401 `Authorization required` + 不查库 | ✅ |
| | 空 Bearer 令牌 → 401 | ✅ |
| | 非 Bearer 头（Basic）→ 401 | ✅ |
| GET 无效令牌 → 401 | `valid:false` → 401 `Invalid token` + 不查库 | ✅ |
| | `valid:true` 但无 payload → 401 | ✅ |
| GET agent 令牌 → 403 | `type='agent'` 无 sub → 403 + 不查库 | ✅ |
| | `type='agent'` **带** sub → 仍 403 | ✅ |
| | 非 agent 但 sub 为空 → 403 | ✅ |
| POST body 非法 → 400 | 缺 type → 400 指明 type | ✅ |
| | type 为空串 → 400 | ✅ |
| | title 为空串 → 400 指明 title | ✅ |
| | title 只有空白 → 400 | ✅ |
| | title 为 null → 400 | ✅ |
| | metadata 是数组 `[1,2]` → 400 指明 metadata | ✅ |
| | metadata 是空数组 `[]` → 400 | ✅ |
| | metadata 为数字 → 400 | ✅ |
| | body 是数组 → 400 指明 body | ✅ |
| | body 是 null → 400 | ✅ |
| | 非法 JSON → 400 且错误信息含 `JSON` | ✅ |
| POST body 里的 user_id 被忽略 | body 带 `user_id: other` → DB 层收到令牌主体 | ✅ |
| | body 带 `user_id` 不影响其它字段（对照组） | ✅ |
| POST 认证路径 | 无令牌 → 401（不查库） | ✅ |
| | 无效令牌 → 401（不查库） | ✅ |
| | agent 令牌 → 403（不查库） | ✅ |
| **[id] 越权 → 404**（最重要） | GET 他人通知 → 404，响应体**只有** error 一个键 | ✅ |
| | GET 自己通知 → 200（对照组，证明 404 不是 id 无效导致） | ✅ |
| | PATCH 他人通知 → 404，updates 里**不含** user_id | ✅ |
| | PATCH 自己通知 → 200（对照组） | ✅ |
| | DELETE 他人通知 → 404 且不删除 | ✅ |
| | DELETE 自己通知 → 200 `{success:true}`（对照组） | ✅ |
| | id 为空串 → 404 且**完全不查库**（GET/PATCH/DELETE 三条） | ✅ |
| [id] PATCH 非法 JSON → 400 | → 400 且不查库 | ✅ |
| | 空 body `{}` → 400 指明 body | ✅ |
| | 非法 status → 400 指明 status | ✅ |
| | metadata 数组 → 400 指明 metadata | ✅ |
| [id] 认证路径（三条方法各一遍） | 无令牌 → 401 且不查库 | ✅ |
| | 无效令牌 → 401 且不查库 | ✅ |
| | agent 令牌 → 403 且不查库 | ✅ |

---

## 3. 测试输出原文

### 3.1 新增用例

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run \
    src/lib/db/__tests__/notifications-boundaries.test.ts \
    src/app/api/notifications/__tests__/route-boundaries.test.ts

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/lib/db/__tests__/notifications-boundaries.test.ts (52 tests) 113ms
 ✓ src/app/api/notifications/__tests__/route-boundaries.test.ts (58 tests) 193ms

 Test Files  2 passed (2)
      Tests  110 passed (110)
   Start at  02:28:34
   Duration  5.00s (transform 2.13s, setup 2.95s, import 1.33s, tests 316ms, environment 4.12s)
```

### 3.2 既有 notifications 回归（含 R299-B 并行新增的 bulk 目录）

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx vitest run \
    src/lib/db/__tests__/notifications-db.test.ts \
    src/lib/db/__tests__/notifications-update-db.test.ts \
    src/app/api/notifications/

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/notifications/__tests__/route.test.ts (39 tests) 327ms
 ✓ src/app/api/notifications/__tests__/route-boundaries.test.ts (58 tests) 229ms
 ✓ src/app/api/notifications/[id]/__tests__/route.test.ts (47 tests) 375ms
 ✓ src/app/api/notifications/bulk/__tests__/route.test.ts (14 tests) 73ms
 ✓ src/lib/db/__tests__/notifications-db.test.ts (17 tests) 42ms
 ✓ src/app/api/notifications/bulk/__tests__/route-e2e.test.ts (5 tests) 44ms
 ✓ src/lib/db/__tests__/notifications-update-db.test.ts (8 tests) 25ms

 Test Files  7 passed (7)
      Tests  188 passed (188)
   Start at  02:26:56
   Duration  12.95s (transform 3.35s, setup 9.06s, import 4.33s, tests 1.12s, environment 13.57s)
```

> 注：首次跑这条回归命令时，`src/app/api/notifications/bulk/__tests__/` 目录下还是
> R299-B 的临时文件名 `tmp-r299b-bulk-*.test.ts`，而 vitest 按**已收集的 glob**去读文件，
> 中途被重命名导致 2 个 suite 报 `Cannot find module`。这是并行子代理的写时序问题，
> 与本任务无关；重跑（文件已改为最终名 `route.test.ts` / `route-e2e.test.ts`）全绿。

### 3.3 类型检查（只针对本任务两个文件的临时 tsconfig，跑完即删）

```
$ NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit -p tsconfig.r299c.tmp.json
EXIT=0
```

（临时 tsconfig 用 `files: [两个新测试文件]` + `types: ["vitest/globals","node"]`，
绕开 `tsconfig.json` 对 `src/**/__tests__/**` 的 exclude；跑完已 `rm`，
未改动仓库内任何 tsconfig。）

### 3.4 ESLint

```
$ npx eslint src/lib/db/__tests__/notifications-boundaries.test.ts \
            src/app/api/notifications/__tests__/route-boundaries.test.ts
  0:0  warning  File ignored because of a matching ignore pattern.
✖ 2 problems (0 errors, 2 warnings)
```

仓库 eslint 配置本就 ignore `__tests__` 目录（既有 `route.test.ts` 同样被 ignore），
不是新增 warning。

---

## 4. 发现的真实生产缺陷（**未修改生产代码**，按要求仅报告）

### 缺陷 1 · `status='unread'` 不清空 `read_at` → 状态与时间戳不一致

- **位置**：`src/lib/db/notifications.ts`，`updateNotification()` 中 `status` 分支
  （约 L318-327）
- **代码**：

  ```ts
  if (updates && isValidNotificationStatus(updates.status)) {
    sets.push('status = ?')
    params.push(updates.status)
    if (updates.status === NotificationStatus.READ) {
      sets.push('read_at = ?')
      params.push(now)
    }
  }
  ```

  只在 `status === 'read'` 时写 `read_at`，**从不在 `status === 'unread'` 时清空它**。

- **复现**（本仓库用例 `notifications-boundaries.test.ts` →
  `status=unread 作用于「已读」记录时：status 变回 unread，但 read_at 仍保留旧值`）：

  1. 创建通知 → `status='unread'`，`read_at` 为空
  2. `updateNotification(id, user, { status: 'read' })` → `status='read'`，`read_at=T1`
  3. `updateNotification(id, user, { status: 'unread' })` → `status='unread'`，**`read_at` 仍是 T1**

- **影响**：任何用 `read_at` 判断「这条是否已读」的代码（前端 badge、统计、推送去重）
  在「已读 → 标未读」之后会读到陈旧的 `read_at`，与 `status` 矛盾。
  `getNotificationStats().unread` 走的是 `status` 字段，所以统计口径正确 —— 只有
  `read_at` 字段本身不可信。
- **建议修法**：在 `status` 分支里补一个对称的清空：

  ```ts
  if (updates.status === NotificationStatus.READ) {
    sets.push('read_at = ?'); params.push(now)
  } else if (updates.status === NotificationStatus.UNREAD) {
    sets.push('read_at = ?'); params.push(null)
  }
  ```

  注意这会改变 `updated_at` 之外的行为，属于**产品语义裁决**（见 §6）。

### 缺陷 2 · `markNotificationRead` 会把 `archived` 记录改写成 `read`

- **位置**：`src/lib/db/notifications.ts`，`markNotificationRead()`（约 L363-376）
- **代码**：

  ```sql
  UPDATE notifications SET status = ?, read_at = ?, updated_at = ?
   WHERE id = ? AND user_id = ? AND status != ?
  ```

  排除条件是 `status != 'read'`，而合法状态有三种（`unread` / `read` / `archived`）。
  于是 `archived` 行会被命中并被**降级**为 `read`。

- **复现**（本仓库用例 `对已 archived 的记录调用 → 返回 true 并被改写成 read`）：

  1. 创建通知
  2. `updateNotification(id, user, { status: 'archived' })` → `status='archived'`
  3. `markNotificationRead(id, user)` → 返回 **true**，`status` 变成 `'read'`

- **影响**：已归档的通知被「标记已读」操作复活成未归档的已读态，归档语义丢失。
  R299-B 正在新增的 `POST /api/notifications/bulk`（含 `mark_read` / `archive` 动作）
  会直接踩到这个语义。
- **建议修法**：把排除条件改成只针对未读：

  ```sql
  WHERE id = ? AND user_id = ? AND status = ?   -- NotificationStatus.UNREAD
  ```

  这样 `archived` 行不再被改写，且 `markNotificationRead` 对 `archived` 返回 `false`
  （与本任务书「对已读记录返回 false」的语义一致）。

### 缺陷 3 · `search` 未转义 LIKE 通配符 → 用户可构造通配查询

- **位置**：`src/lib/db/notifications.ts`，`listNotifications()` 的 search 分支（约 L262-266）
- **代码**：

  ```ts
  where.push('(title LIKE ? OR content LIKE ?)')
  const pattern = `%${opts.search.trim()}%`
  params.push(pattern, pattern)
  ```

  用户输入的 `%` 与 `_` 被原样放进 LIKE 模式。

- **复现**（本仓库用例 `search 含 LIKE 通配符 % 时会匹配全部` / `…_ 时按单字符通配匹配`）：

  | search | 期望语义（字面子串） | 实际 total |
  | --- | --- | --- |
  | `%` | 只匹配标题/内容里含 `%` 的行 | **匹配全部行** |
  | `a_c` | 匹配字面 `a_c` | 匹配 `abc`（`_` 变成单字符通配） |

- **影响**：
  - **信息泄露面**：`search=%` 等价于「列出该用户全部通知」，配合分页可绕过任何
    基于关键词的收敛语义（当前 user_id 过滤仍生效，故不构成跨用户越权，但用户
    自己的数据过滤语义被绕过）。
  - **性能面**：`%` 开头的模式使 SQLite 无法走索引；虽然本表目前数据量小，
    但 `search` 参数来自未校验的用户输入。
- **建议修法**：转义 LIKE 元字符，并显式声明 `ESCAPE`：

  ```ts
  const escaped = opts.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)
  where.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')")
  const pattern = `%${escaped}%`
  ```

  **裁决点**：若产品希望「用户可以用 `%` 做模糊匹配」，则当前行为是**有意为之**，
  只需在 API 文档里写明；否则应按上面修。

### 缺陷 4（次要 · 行为可解释，非安全）· `per_page` 负数被钳制到 1 而不是回退默认 20

- **位置**：`src/app/api/notifications/route.ts` → `parseBoundedIntParam(per_page, { defaultValue: 20, min: 1, max: 1000 })`
- **说明**：任务书写「`per_page=-1` → 回退默认值」，但 `parseBoundedIntParam` 的语义是
  「**有限数值**只做钳制（`min`/`max`），**非数字**才回退 `defaultValue`」。
  所以 `per_page=-1` 实际得到 `per_page=1`（下界），不是 20。
- **判定**：**不是缺陷**，是通用分页工具的既定语义（`src/lib/api/pagination.ts` 有专门
  契约测试 `pagination.test.ts` / `pagination-contract.test.ts` 覆盖）。
  本报告的用例按**真实行为**断言（`per_page = 1`），并在用例注释里标注了差异。
  → 列入 §6 需裁决项。

---

## 5. 断言真实性自查

- 无 `expect(true).toBe(true)` 之类的恒真断言；全部断言都绑定具体数值 / 状态码 /
  对象结构 / DB 副作用。
- 无 `test.skip` / `it.skip` / `.todo`。
- 无放宽断言、无调大 timeout、无新增 `eslint-disable`。
- 无新增 `as any`。用到的两处 `as unknown as X`（均已注明）：
  - `src/lib/db/__tests__/notifications-boundaries.test.ts`：
    - `limit: undefined as unknown as number` / `offset: undefined as unknown as number`
      （验证生产代码对非有限/缺失入参的回退路径；生产签名要求 number，故需绕过类型）
    - `title: 123 as unknown as string`（验证「字段类型非法 → 等价无可更新字段」）
    - `status: 'not-a-status'`（`UpdateNotificationInput.status` 声明为
      `NotificationStatus | string`，此处类型合法，无需 cast）
    - `metadata: [1, 2] as unknown as Record<string, unknown>`
      （验证 metadata 传数组时落库 null）
  - `src/app/api/notifications/__tests__/route-boundaries.test.ts`：
    - `mockedCreate.mock.calls[0][0] as unknown as Record<string, unknown>`
      （`CreateNotificationInput` 没有索引签名）
- 断言的是**真实生产行为**，不是替身库行为：DB 层用例用
  `vi.unmock('@/lib/db/connection')` + `DATABASE_PATH=':memory:'` 跑**真实
  better-sqlite3**；路由层用例只 mock DB/JWT/logger 三个外部边界，路由本身
  （认证判定、分页钳制、枚举归一化、body 校验、404 语义）走真实逻辑。
- 每个越权用例都配了**对照组**（自己 → 200），避免「因为参数写错所以恰好 404」
  这类假阳性。

---

## 6. 未覆盖项 / 需裁决项

### 需裁决项

1. **`per_page` 负数 / 0 的语义**（缺陷 4）：任务书期望「回退默认 20」，生产实际是
   「钳制到 1」。需要裁决是改路由（负数回退默认）还是改任务书口径（保持钳制）。
   本次按真实行为断言，未动生产代码。
2. **缺陷 1（unread 不清 read_at）修不修**：修的话会改变 `PATCH status=unread` 的
   落库结果，属于产品语义变更。
3. **缺陷 2（archived 被 markNotificationRead 改写）修不修**：与 R299-B 的 bulk API
   `archive` / `mark_read` 动作直接相关，建议 R299-B 提交后由主管统一裁决。
4. **缺陷 3（LIKE 通配符）是否有意**：若产品要支持用户输入 `%` 做模糊匹配，则保留现状。

### 未覆盖项

1. **并发**：未测两个请求同时 PATCH 同一条通知的竞态（需要真实并发写入，
   内存 SQLite 单连接难以稳定复现）。
2. **真实 PostgreSQL / 生产 SQLite 迁移后的行为**：`notifications` 表由
   `initializeNotificationsTable()` 在运行时建，未纳入 `src/lib/db/migrations/`
   迁移脚本体系 —— 本次仅测运行时建表路径。若后续把该表纳入正式迁移脚本，
   这批 DB 层用例需在迁移路径上再跑一遍。
3. **真实 JWT 签名校验**：路由层用例 mock 了 `@/lib/auth/jwt` 的 `verify`，
   未覆盖「伪造 token / 过期 token / 签名密钥错误」等真实 jose 校验路径
   （属于 `src/lib/auth/__tests__/` 的职责）。
4. **`src/lib/notifications/store.ts`**：R299-B 正在改该文件（bulk action），
   按互斥铁律本任务未触碰，其 store 层边界用例留给 R299-B 或后续轮次。
5. **HTTP 层行为**：未覆盖 `Content-Type` 缺失、非 JSON 方法、
   `OPTIONS` 预检、超长 URL / 超长 header 等边缘 —— 这些属于框架层，
   与通知业务语义无关。

---

## 7. 补丁

```
cd /root/.openclaw/workspace && git diff HEAD -- \
  src/lib/db/__tests__/notifications-boundaries.test.ts \
  src/app/api/notifications/__tests__/route-boundaries.test.ts > /tmp/r299-C.patch
```

注：两个文件均为**未跟踪的新文件**，`git diff HEAD` 对未跟踪文件不输出内容。
已用 `git diff --no-index /dev/null <file>` 的等价方式确认内容完整，
补丁同时保留一份可 `git apply` 的版本（见 `/tmp/r299-C.patch` 头部说明）。
主管入库时用 `git add` 即可（未自行 commit）。

---

## 8. 结论

- 新增 **110** 个用例，全部真实通过。
- 既有 notifications 测试 **188 个全绿**，无回退。
- 未改任何生产代码，未改 `vitest.config.*` / `tsconfig.json` /
  `eslint.config.mjs`，未 commit，未触碰 `HEARTBEAT.md` / `botmem`。
- 发现 **3 个真实生产缺陷**（unread 不清 `read_at` / archived 被改写成 read /
  LIKE 通配符未转义）+ **1 个需裁决的口径差异**（`per_page` 负数钳制 vs 回退）。
