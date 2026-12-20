# R300 报告 · 通知模块缺陷修复 + 鉴权去重收口

日期：2026-12-21 06:30 ｜ 触发：cron `de175e7e`「开发任务生成器」

## 背景

R300 上一轮子代理留下**未完成的中间态**，主管接管收口：

- `src/app/api/notifications/[id]/route.ts` 出现重复残块 `port async function DELETE(...)`，
  **语法错误**导致整个文件无法被 oxc/vite 解析 → 依赖该路由的所有测试文件编译失败（0 test）。
- `src/app/api/notifications/route.ts` 仍保留**本地鉴权副本**（虽然已 import 共享实现，
  本地同名函数遮蔽了 import → 仍在跑旧逻辑）。
- R300-A 要求的 A-1（LIKE 通配符）与 A-2（read_at 陈旧值）**生产代码未改**，
  边界测试 6 例红。

## 处置

### A-1 ｜ search LIKE 通配符按字面量匹配
- `src/lib/db/notifications.ts` 新增 `escapeLikePattern()`：`\` → `\\`、`%` → `\%`、`_` → `\_`
  （先转义反斜杠本身），SQL 改为 `title LIKE ? ESCAPE '\' OR content LIKE ? ESCAPE '\'`。
- 语义仍为「子串匹配」，只是 `%`/`_` 不再是通配符。
- 生效用例：boundaries 中 `%`/`_` 字面量匹配 2 例由红转绿。

### A-2 ｜ status → unread/archived 时清空 read_at
- `updateNotification()`：`status === 'read'` 写 `read_at = now`；
  **其它合法状态（unread / archived）一律 `read_at = NULL`**，
  与批量层 `bulkMarkNotifications` 的语义对齐（层间一致性）。
- 生效用例：boundaries 3 例 + notifications-update-db 1 例由红转绿。

### A-3 ｜ archived → read 语义：**不改生产代码**
- 论证：批量层 `bulkMarkNotifications(READ)` 同样只按 `status != 'read'` 过滤，
  单条 `markNotificationRead` 与批量层行为一致；「标记已读」是用户显式动作，
  允许把已归档通知复活为已读，不构成缺陷。
- 处置：补一条**显式断言**把该语义钉死（boundaries 中「对已 archived 的记录调用 →
  返回 true 并被改写成 read」），报告留证。

### B ｜ 鉴权去重收口
- 三个通知路由统一 `import { resolveAuthenticatedUserId } from '@/lib/auth/resolve-authenticated-user'`，
  删除全部本地副本（含 `route.ts` 中遮蔽 import 的同名本地函数）。
- `[id]/route.ts` 的 `import { verify }` 换为共享实现。
- 行为等价性经 `R300-B-notifications-auth-semantics.test.ts`（17 例）验证：
  Bearer 前缀大小写敏感、`auth_token` cookie 回退、空 Bearer 头、
  无令牌 401 / 无效令牌 401 / agent 令牌 403、错误文案原文，三路由一致。

## 验证

| 项 | 结果 |
| --- | --- |
| `npx eslint src` | 0 error / 0 warning ✅ |
| `tsc --noEmit -p tsconfig.json` | 0 错误 ✅ |
| vitest（notifications 10 文件） | **215/215 全绿** ✅ |

## 教训

- 子代理「声称已完成」但留下语法错误的中间态 —— 主管必须**亲自复跑**受影响测试，
  不可裸信报告。
- 同名本地函数 + import 共享函数 = 静默遮蔽，TS 不报错但行为仍是旧的；
  去重任务必须逐文件 grep 确认无残留副本。

## 相关文件

- `src/lib/db/notifications.ts`
- `src/app/api/notifications/{route.ts,[id]/route.ts,bulk/route.ts}`
- `src/lib/auth/resolve-authenticated-user.ts`
- `src/lib/db/__tests__/notifications-boundaries.test.ts`
- `src/lib/db/__tests__/notifications-update-db.test.ts`
- `src/lib/auth/__tests__/R300-B-notifications-auth-semantics.test.ts`
- `src/lib/notifications/api-client.ts`（R300-C，新功能）
