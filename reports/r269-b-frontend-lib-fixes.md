# R269-B — `7zi-frontend/src/lib` + `src/hooks` 两例失败归零

- 日期：2026-12-15
- 范围：`7zi-frontend`（vitest.config.ts，jsdom，`src/test/setup.ts`）。生产代码零改动；`src/test/setup.ts` 未动。
- 目标命令：`cd 7zi-frontend && npx vitest run src/lib src/hooks --retry=0`

## 基线复测（修复前，主管基线 + 本路复测一致）

- `npx vitest run src/lib src/hooks --retry=0`（run 1/2）：
  `Test Files 1 failed | 148 passed (149)`；`Tests 1 failed | 4174 passed (4175)`，仅 `notification-system.test.ts > should group notifications by type`（`expected 1 to be 2`）。auth 例未在隔离/全量下复现（见下「flaky 判定」）。
- `notification-system.test.ts` 单文件连跑 15 次：15/15 失败。
- `auth.test.ts` 单文件连跑 20 次：20/20 通过（独立进程快、同一毫秒内完成）。

---

## 逐例分析

### 1) `src/lib/__tests__/auth.test.ts:314`（旧）`refreshSession`「应该使用指定的过期时间」

**失败期望（旧）：** `expiresAt === newSession.createdAt.getTime() + 120*60*1000`

**根因：测试期望过时（断言口径错误），实现正确。**

生产实现 `src/lib/auth.ts:218-232` `refreshSession`：
```ts
const now = Date.now()
const minExpiresAt = session.expiresAt.getTime() + 1
const expiresAtMs = Math.max(now + expiresInMinutes * 60 * 1000, minExpiresAt)
return { ...session, token: generateToken(), expiresAt: new Date(expiresAtMs) }
```
- `createdAt` 由 `...session` 原样保留 = **原会话创建时刻**；
- `expiresAt` 以 **续期时刻（now）** 为基准 = `now + TTL`。

旧断言期望 `createdAt + TTL`，只在「创建与刷新发生在同一毫秒」时成立，属毫秒级时序竞态。语义佐证：
- 兄弟实现 `src/features/auth/lib/auth.ts:203-215` 同样是 now 基准；
- `src/features/auth/__tests__/T985-auth-feature.test.ts:248-261` 明确记载「怪癖：refreshSession 的 expiresAt 以「刷新时刻 now」为基准，不是以原 createdAt 为基准」，并给出判定式 `expiresAt - Date.now() === 20*60*1000`；
- `src/lib/__tests__/auth-advanced.test.ts:361-368` 对同一函数用 `<1000ms` 容差断言（仍含 createdAt 基准，仅未触发）。

实测探针（Busy-wait 25ms 后刷新）：fast 路径 `delta=0`（同毫秒 PASS），slow 路径 `delta=25`（createdAt 基准断言失败）、而 refresh-now 基准断言为真。证明失败源于时间流逝而非实现错误。

**判定：测试过时，实现正确。不动生产代码。**

**改法（不断言弱化，改为毫秒级严格相等）：**
`auth.test.ts` 该用例内启用 `vi.useFakeTimers({ toFake: ['Date'] })`，把系统时间钉在创建时刻、刷新前推进 5 分钟，断言：
1. `newSession.expiresAt.getTime() === Date.now()(刷新时刻) + 120*60*1000`（仍 `toBe` 严格相等）；
2. `createdAt` 与旧会话相等；
3. `expiresAt - createdAt === 125*60*1000`（TTL 120min + 5min 已流逝），钉死语义。
`finally { vi.useRealTimers() }` 还原。

**flaky 判定：** 真 flaky。跨毫秒即失败、依赖负载（主管 89s 并行全量运行时失败，隔离 20 连跑全过）。修复后该用例完全脱离真实时钟，确定性成立。

---

### 2) `src/lib/services/__tests__/notification-system.test.ts:326`（旧）`should group notifications by type`

**失败期望（旧）：** `groups[0].count === 2`、`groups[0].type === INFO`（INFO 组居首）

**根因：测试排序期望与实现契约矛盾 + 毫秒时序竞态。实现正确。**

生产实现 `src/lib/services/client-notification-manager.ts:228-344` `getGroups`：
- `:239` `since: Date.now() - maxGroupAge` 过滤；
- `:242-269` 按 `generateGroupId`（`:309-340`）分组（`type:<type>|user:<userId>`），组 `updatedAt = max(notification.createdAt)`；
- `:292` **按更新时间倒序** `groups.sort((a, b) => b.updatedAt - a.updatedAt)`。

写入顺序为 INFO1、INFO2、SUCCESS（createdAt 严格递增时 SUCCESS 组 updatedAt 最大）→ 排第一的必是 **SUCCESS 组（count 1）**，INFO 组排第二（count 2）。实测探针印证：`groups = [success(count1, updatedAt…248), info(count2, updatedAt…245)]`。旧断言把 indices 写反了。

稳定性：`createdAt` 为真实毫秒钟。三条均落在同一毫秒时 updatedAt 相等，排序退化为数组原序（IDB `getAllFromIndex('by-user')` 打乱）→ 时序 flaky。探针（强行同毫秒）：order 变为 `success:1 | info:2`，仍与旧期望相反。真实时钟下连跑 15/15 失败、全量 2/2 失败——不是可自愈的抖动，是**确定性写反**；主管的「时序 flaky」表述只适用于「偶尔撞同毫秒」那段时间（当时本机 IndexedDB 慢、毫秒必分裂）。

兄弟实现 `src/lib/services/notification-manager.ts:418` 同为 `sort((a,b)=>b.updatedAt-a.updatedAt)`。

**判定：测试过时（含排序期望错误）。不动生产代码。**

**改法（不断言弱化，反而加强）：**
该用例内 `vi.useFakeTimers({ toFake: ['Date'] })` + 显式 `setSystemTime`（0/10/20ms），消除同毫秒并列；断言改为：
1. `groups` 恰 2 组（同旧）；
2. 按 type 定位分组并断言 **`count` 与 `notifications.length`**（INFO=2、SUCCESS=1）——与旧断言语义等价更强；
3. 按 `updatedAt` 倒序契约断言 `groups[0]=SUCCESS/count1`、`groups[1]=INFO/count2` 且 `updatedAt` 严格递减——保留位置期望但方向与实现一致。
`finally { vi.useRealTimers() }` 还原。

**flaky 判定：** 假 flaky / 确定性失败。证据：单文件 15/15 失败，全量 2/2 失败；探针显示排序键 `updatedAt` 严格单调。同毫秒并列时序仅能改变是否「撞相等」，但旧期望在相等时同样不成立（success 居首）。不存在「重试即可过」。修复后由假时钟确定性控制，20 连跑全过。

---

## 改动清单

| 文件 | 区域 | 改动 |
|---|---|---|
| `7zi-frontend/src/lib/__tests__/auth.test.ts` | `refreshSession`「应该使用指定的过期时间」 | 假时钟钉死刷新时刻；期望基准改为刷新时刻；新增 createdAt/相对时长断言；`typeof`-安全 `try/finally` 还原真实时钟 |
| `7zi-frontend/src/lib/services/__tests__/notification-system.test.ts` | `should group notifications by type`；及 import 行 | 补 `vi` import；假时钟钉死三条 createdAt；断言由错误下标序改为「按类型定位 + 实现契约序（updatedAt 倒序）」；`try/finally` 还原 |

**未动：** 任何生产代码；`src/test/setup.ts`；`vitest.config.ts`。无 `@ts-nocheck`、无 `as any`、无删测、无放宽容差。

## 复现性 / 稳定性实测

修复前：
- `notification-system.test.ts` ×15 → 15/15 失败（确定性）。
- `auth.test.ts` ×20（隔离）→ 20/20 通过（同毫秒 PASS，负载触发才失败，属真 flaky）。

修复后：
- 两个测试文件合跑 ×20 → 20/20 全好（86/86 用例）。

## 最终 vitest（目标命令，`--retry=0`，连续 3 次全量）

| 轮次 | Test Files | Tests | Duration |
|---|---|---|---|
| 1 | 149 passed (149) | 4175 passed (4175) | 149.37s |
| 2 | 149 passed (149) | 4175 passed (4175) | 105.12s |
| 3 | 149 passed (149) | 4175 passed (4175) | 104.19s |

**结果：0 失败。** 与基线差额即两处修复（基线 2 failed / 4173 passed；本路两轮基线里 auth 未复现而 notification 1 failed/4174 passed；修复后全部 4175 通过）。
