# R309-A 报告 — `src/app/api/export/__tests__/route.test.ts` 红用例修复

- 任务：R309-A（Bug 修复），独占范围 `src/app/api/export/**`
- 基线 HEAD：`0be7a64a36`
- 报告时间：2026-12-23 00:16 (Asia/Shanghai)

---

## 1. 根因

`src/app/api/export/__tests__/route.test.ts` 有 2 个失败用例：

| 用例 | 期望 | 实际 |
| --- | --- | --- |
| `should return 200 OK` | 200 | **401** |
| `should include export options` | `data.success === true` | **false** |

原因：真实实现 `src/app/api/data/export/route.ts` 的 `GET` 在开头调用了
`requireBearerAuth(request)`，鉴权失败直接返回 `401 { success:false, error:'Missing or invalid Authorization header' }`。
而该测试文件里的 4 个请求**全部没有带 `Authorization` 头**（只有第 4 例带了 `Bearer token123`，
且它的断言是宽松的 `expect([200,401,403]).toContain(status)`，所以恰好通过）。

鉴权门控是 commit `6793ad4e1c`《fix(security): backup/import/data 路由加 Bearer 鉴权门控》引入的，
即：**测试断言的还是「无 token 也能 200」的旧契约，与现实现冲突** → 红灯。

---

## 2. 「是否属重复副本」的判定与依据

**结论：它是 `src/app/api/data/export` 的历史遗留副本（路径错位），不是 `src/app/api/export` 异步导出任务体系的测试。**

依据（三条独立证据）：

1. **import 指向**：`import { GET } from '@/app/api/data/export/route'` —— 测的是
   `src/app/api/data/export/route.ts`，与 `src/app/api/export/**` 的 async/sync/jobs/lib 体系无关。
2. **目标路由在本目录不存在**：`src/app/api/export/` 下**没有顶层 `route.ts`**，
   只有 `async/`、`sync/`、`jobs/`、`lib/` 四个子目录。也就是说，本目录里不存在
   「它本该测的那个 route」。
3. **断言结构完全对应 data/export 的实现**：断言的字段
   `success / supportedTables / usage.method === 'POST'` 与
   `src/app/api/data/export/route.ts` 中 `GET` 的返回体逐字段一致，
   与 `src/app/api/export/sync|async|jobs` 的返回结构（taskId / jobId / pagination 等）毫无关系。

**溯源**：`git log` 显示 `src/app/api/data/export/__tests__/route.test.ts`（7 例，权威契约套件）
由 R308-A 在 `0be7a64a36` 新建；而本文件更早的历史版本头部注释写着
「原文件 mock 掉了整个 next/server……这里改为使用真实的 NextResponse，按真实结构断言」，
说明它是同一次修复的**另一份落点**（实现迁移到 `/api/data/export` 后测试文件没有跟着搬）。

### 是否应该删除它？

**不删除，改为修正断言与 mock。** 理由：

- R309 通用约束第 4 条明确「不得删除已有测试用例来消除失败」；删除需论证不掩盖回归。
- 删除的**唯一**收益是删掉一个重复文件，但代价是丢掉「历史路径下 `/api/data/export` 行为不变」这一层回归网；
  而修正后的文件能**同时**覆盖鉴权门控与导出信息逻辑，比删除更有价值。
- 该文件**完全可以合理修正**（现实现未削弱、无需 mock 掉整个 `next/server`、无需 mock `requireBearerAuth`），
  所以走「修正」路径而非「删除」路径正是任务书要求的优先级。
- **不是掩盖回归**的具体论证：
  - 生产代码 `src/app/api/data/export/route.ts` **一行未改**（本次改动只落在测试文件）；
  - 真实 `requireBearerAuth` 未被 mock —— 只 mock 了它的**最底层** token 校验
    `@/lib/auth/service.authenticateToken`，所以「缺头 → 401」「token 无效 → 401」
    「token 有效 → 放行」三条分支都是**真代码在跑**；
  - 原 4 个用例**一个没删**，反而**新增 2 例**（缺头 401、无效 token 401），用例数 4 → 6；
  - 新增用例断言的是**更严格的**契约（`data.error` 的具体文案、
    `authenticateToken` 未被调用 / 被以正确 token 调用），比原断言更严。

---

## 3. 所做的修改

唯一改动文件：`src/app/api/export/__tests__/route.test.ts`（未碰任何其它目录、未碰任何生产代码）。

修改内容：

1. **补上 mock**：`vi.mock('@/lib/auth/service', () => ({ authenticateToken: vi.fn() }))`
   + `vi.mock('@/lib/logger', ...)`（消噪）。
   刻意**不** mock `requireBearerAuth` 本身，保留真实门控逻辑。
2. **加 helper**：`makeRequest(headers?)` 统一构造带可选 `Authorization` 的 `NextRequest`。
3. **原 4 例改用带 token 的请求**（`Bearer token123`），断言文案与结构保持不变：
   - `should return 200 OK` → 现在真正命中 200 分支（原先命中的是 401）；
   - `should include export options` → 断言 `success===true`，并补强
     `supportedTables` 是数组且含 `'agents'`（`getSupportedTables()` 的实际契约）。
4. **`should support authentication check` 收紧**：拆成「无头 → 断言 401 且 `success===false`」
   +「带 Bearer → 断言放行」，不再用 `toContain` 宽松匹配掩盖问题。
5. **新增 2 例**：
   - `should return 401 when Authorization header is missing`
     （断言 401 / `success===false` / error 文案 / `authenticateToken` **未被调用**）
   - `should return 401 when token is invalid or expired`
     （mock `authenticateToken` 返回 null → 401 / error 为 `'Invalid or expired token'` /
     `authenticateToken` 被以 `'bad-token'` 调用）
6. **文件头注释重写**：写明归属判定结论（错位副本）、修法理由（不删用例、不削弱生产代码）、
   以及权威契约套件位置 `src/app/api/data/export/__tests__/route.test.ts`。

### 巡检 `src/app/api/export/**` 其它测试

`npx vitest run src/app/api/export` 覆盖该目录下**全部 12 个测试文件**，
除本文件外其余 11 个文件**全部为绿**，未发现同类红灯：

- `__tests__/pagination-caps.test.ts` (16)、`boundary-t856.test.ts` (64)、`t743-coverage.test.ts` (37)、
  `task-repository.test.ts` (19)、`pagination-caps-route.test.ts` (6)、
  `pagination-caps-sync-async.test.ts` (5)、`sync-real-db.test.ts` (14)、`async-real-db.test.ts` (4)、
  `jobs/[jobId]/download/__tests__/route.test.ts` (19)、`jobs/__tests__/T988-pagination.test.ts` (12)、
  `sync/__tests__/sync-pagination-T993.test.ts` (25)

---

## 4. 测试结果

```
$ npx vitest run src/app/api/export
 Test Files  12 passed (12)
      Tests  227 passed (227)
   Duration  18.99s
```

修复前：`Test Files 1 failed | 11 passed (12)`，`Tests 2 failed | 223 passed (225)`。
修复后：**12/12 文件绿，227/227 用例绿**（+2 例为新增门控用例）。

交叉验证（确保未影响 data/export 权威套件）：

```
$ npx vitest run src/app/api/data/export
 Test Files  3 passed (3)
      Tests  33 passed (33)
```

未执行全量 `vitest`，未执行 `tsc --noEmit`（按约束）。
未执行任何 `git add` / `commit` / `stash` / `checkout --`。

---

## 5. 遗留问题 / 建议

1. **目录归属仍然错位**（本轮未越界处理）：`src/app/api/export/__tests__/route.test.ts` 里放的是
   `data/export` 的测试。建议后续（可由主管指派其它任务或 R310）在
   `src/app/api/data/export/` 侧做一次**去重收口**：要么把本文件合并进权威套件后删除，
   要么保留并在文件名/目录上明确标注归属，避免下轮再次被误判为「异步导出体系缺测试」。
2. **`src/app/api/data/export/route.test.ts`（顶层，9 例）与 `__tests__/route.test.ts`（7 例）并存**，
   两者都在测同一个 GET，存在轻度重叠；建议后续合并为一个目录规范。
3. **`src/app/api/export/**` 的异步导出体系（async / sync / jobs）路由层无显式 Bearer 门控**，
   本轮未验证其鉴权（不在本任务范围，也未跑相关鉴权断言）。若要统一安全基线，
   建议单开任务按 `requireBearerAuth` 口径核对一遍。
4. 本轮**未触碰** R309 背景中提到的其它缺陷（R308-C 的 tenants 死 handler、R308-B 的 feedback 遗留缺陷），
   分别归 R309-B / R309-C 处理。

---

## 变更清单

| 文件 | 变更 |
| --- | --- |
| `src/app/api/export/__tests__/route.test.ts` | 重写：mock 底层 `authenticateToken`、请求带 Bearer token、原 4 例全部保留、断言补强、新增 2 例门控用例、文件头注释标注归属结论 |
| `docs/reports/2026-12-23-R309-A-export-red-test-fix.md` | 新增（本报告） |

生产代码改动：**0**。
