# R308-A 报告：`/api/data/export` 测试失败修复

- 任务：R308-A（Bug 修复 — `/api/data/export` 测试失败）
- 执行：开发子代理
- 日期：2026-12-22
- 基线 HEAD：`1652cbac43`

---

## 1. 根因

### 1.1 首要发现：主管给的失败文件路径不存在

任务书里写的路径是：

```
src/app/api/data/export/__tests__/route.test.ts
```

**该文件在仓库中并不存在**（`src/app/api/data/export/__tests__/` 下只有
`route.integration.test.ts`）。全仓搜索「should return 200 OK」+「should include
export options」这两个用例名，唯一命中的是：

```
src/app/api/export/__tests__/route.test.ts
```

这个文件虽然放在 `src/app/api/export/`（另一个目录，那里是 async/jobs/sync 导出任务
体系），但它 **import 的是 `@/app/api/data/export/route`**，且文件头注释写着：

> 原文件 mock 掉了整个 next/server……这里改为使用真实的 NextResponse，按真实结构断言。

即：**它本来就是 `/api/data/export` 的契约测试，只是历史上被错放到了
`src/app/api/export/__tests__/` 下**（该目录自 `34fead4a2a` 起就只有这一个与
data/export 无关的路由测试文件；`src/app/api/export/` 下真正的路由是
`async/`、`jobs/`、`sync/` 三个异步导出任务体系，都有自己的 route.ts）。

复跑证实（修复前）：

```
FAIL src/app/api/export/__tests__/route.test.ts > GET /api/data/export > should return 200 OK
  AssertionError: expected 401 to be 200
FAIL src/app/api/export/__tests__/route.test.ts > GET /api/data/export > should include export options
  AssertionError: expected false to be true
Test Files  1 failed | 11 passed (12)
      Tests  2 failed | 223 passed (225)
```

### 1.2 技术根因

commit `6793ad4e1c`「backup/import/data 路由加 Bearer 鉴权门控」给
`src/app/api/data/export/route.ts` 的 GET/POST 首行加了：

```ts
const auth = await requireBearerAuth(request)
if (!auth.ok) return auth.response
```

`requireBearerAuth`（`src/lib/auth/require-bearer.ts`）的行为：

1. 没有 `Authorization` 头 / 头不以 `Bearer ` 开头 → 401 `{success:false, error:'Missing or invalid Authorization header'}`
2. `Bearer ` 后 token 为空 → 同上 401
3. `authenticateToken(token)` 返回 null → 401 `{success:false, error:'Invalid or expired token'}`

而错放的那个测试文件**没有 mock 鉴权、也没带 Authorization 头**，所以：

- 「should return 200 OK」→ 实际 401
- 「should include export options」→ `data.success` 是 `false`
- 「should return JSON content」→ 侥幸通过（401 也是 `application/json`）
- 「should support authentication check」→ 侥幸通过（断言是 `[200,401,403]` 包含）

**测试没跟上实现**，生产代码本身没问题。

---

## 2. 方案选择与理由

| 方案 | 评价 |
|---|---|
| 方案一：mock `requireBearerAuth` 返回 ok | 兄弟文件（`data/export/route.test.ts`、`data/export/__tests__/route.integration.test.ts`、`data/import/*`）已经这么做了，一致性上没毛病。但它把**鉴权门控本身**完全从测试视野里抹掉——本用例集里恰好有一个「should support authentication check」用例名，mock 掉鉴权等于让它名不副实。而且真实门控逻辑（401 的错误文案、token 空判断、非 Bearer 头判断）将完全无覆盖。 |
| 方案二：测试请求带合法 Bearer token | **选定**。 |
| 方案三：断言改为期望 401 | 等于把「导出信息 API 能不能正常返回」这个业务能力从测试里删掉，只测鉴权。不可接受——而且主管要求「让测试真正验证业务逻辑」。 |

**最终选定方案二，且用 mock 最底层的 `authenticateToken`（而非 mock `requireBearerAuth`）来实现**：

- `requireBearerAuth` 用**真实实现** → 401 分支、错误文案、`Bearer ` 前缀判断、token 判空全部被真实覆盖；
- 只 mock `@/lib/auth/service.authenticateToken`（一个纯函数式的 token 校验边界）→ 不碰 JWT 签名、不碰数据库、不碰 `next/jose`，测试无外部依赖、稳定；
- 业务断言（200 / JSON content-type / `success:true` / `supportedTables` / `usage.method==='POST'`）全部在「已鉴权」前提下跑 → 真正验证导出信息逻辑，而不是靠 mock 掉整个鉴权模块换来的假绿。

> 顺带说明：`src/app/api/data/export/route.test.ts` 和
> `src/app/api/data/export/__tests__/route.integration.test.ts`（兄弟文件）mock 的是
> `requireBearerAuth`，它们**当前是全绿的**，本次不动它们 —— 改它们属于无必要扰动，
> 且它们已经覆盖了业务分支。

---

## 3. 改动文件清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `src/app/api/data/export/__tests__/route.test.ts` | **新增** | 把错放在 `src/app/api/export/__tests__/` 下的 `/api/data/export` 契约测试迁到其正确归属目录；补鉴权 mock（mock `authenticateToken`）、请求带 `Authorization: Bearer ...`；原 4 个用例**全部保留**，另加 3 例覆盖门控（缺头 / token 无效 / 非 Bearer 头）。 |

**未改动的文件**：
- `src/app/api/data/export/route.ts`（生产代码，一行未动）
- `src/lib/auth/require-bearer.ts`（越界范围，未动）
- `src/app/api/data/export/route.test.ts`（已绿，未动）
- `src/app/api/data/export/__tests__/route.integration.test.ts`（已绿，未动）
- `src/app/api/data/import/**`（已绿，未动）

⚠️ **越界遗留（需主管裁决）**：`src/app/api/export/__tests__/route.test.ts` 这份
**重复的旧文件仍然存在且仍然失败**（2 failed | 2 passed）。它现在与新建的
`src/app/api/data/export/__tests__/route.test.ts` 内容重复。彻底收口需要**删除**
`src/app/api/export/__tests__/route.test.ts`——该路径超出 R308-A 的独占范围
（`src/app/api/data/export/**`），按硬约束我**没有动它**。

---

## 4. 测试输出摘要

### 4.1 目标路径（修复后）

```
$ npx vitest run src/app/api/data/export

 ✓ src/app/api/data/export/route.test.ts                    (9 tests)  58ms
 ✓ src/app/api/data/export/__tests__/route.test.ts           (7 tests)  32ms
 ✓ src/app/api/data/export/__tests__/route.integration.test.ts (17 tests) 155ms

 Test Files  3 passed (3)
      Tests  33 passed (33)
   Duration  6.09s
```

### 4.2 越界遗留验证（修复后仍红，属预期）

```
$ npx vitest run src/app/api/export/__tests__/route.test.ts
 Test Files  1 failed (1)
      Tests  2 failed | 2 passed (4)
```

### 4.3 同类巡检：`data/import`（同 commit 加了同样门控）

```
$ npx vitest run src/app/api/data/import
 ✓ src/app/api/data/import/route.test.ts                   (12 tests)
 ✓ src/app/api/data/import/__tests__/route.integration.test.ts (26 tests)
 Test Files  2 passed (2)
      Tests  38 passed (38)
```

→ import 侧两个测试文件都已 mock `requireBearerAuth`，**无同因失败**。

### 4.4 `src/app/api/export/**` 其它路由巡检

该目录下的真实路由（`async/route.ts`、`jobs/route.ts`、`jobs/[jobId]/route.ts`、
`jobs/[jobId]/download/route.ts`、`sync/route.ts`）**都没有引入
`requireBearerAuth`**（grep 无命中），走的是各自的 `authenticateToken` /
middleware 机制，且对应测试（`__tests__/task-repository.test.ts`、
`jobs/__tests__/T988-pagination.test.ts`、`sync/__tests__/sync-pagination-T993.test.ts`）
全绿。**无同因隐患**。

---

## 5. 遗留问题

1. **[需主管裁决 · 越界]** `src/app/api/export/__tests__/route.test.ts` 仍存在且仍失败。
   建议动作：**删除**该文件（它是 `/api/data/export` 的重复副本，已迁至
   `src/app/api/data/export/__tests__/route.test.ts`）。
   路径在 R308-A 独占范围（`src/app/api/data/export/**`）之外，故本任务未动。
   若主管不删，`npx vitest run src/app/api/export` 仍会红 2 例。

2. **[存量债 · 越界]** `src/app/api/data/export/route.test.ts` 与
   `src/app/api/data/export/__tests__/route.integration.test.ts` 采用「整块 mock
   `requireBearerAuth`」策略，门控逻辑（缺头 401 / 无效 token 401）在它们那里完全无覆盖。
   两者当前全绿，属于「同因不同法」，本次未动。若后续统一，可考虑让新文件承担门控覆盖、
   老文件专注业务分支（现状已基本如此）。

3. **[观察]** `src/app/api/export/` 这个目录名与 `/api/data/export` 极易混淆
   （前者是异步导出任务体系，后者是数据表导出），历史上已经造成一次测试文件错放。
   建议后续在目录级加 README 说明归属。

---

## 6. 约束遵守情况

- ✅ 只新增 `src/app/api/data/export/__tests__/route.test.ts`（在 `src/app/api/data/export/**` 内）
- ✅ 未执行 `git add` / `git commit` / `git stash` / `git checkout --`
- ✅ 只跑路径限定 vitest（`src/app/api/data/export`、`src/app/api/export/__tests__/route.test.ts`、
  `src/app/api/data/import`），未跑全量 vitest，未跑 `tsc --noEmit`
- ✅ 未删除任何测试用例（原 4 例全保留，另加 3 例）
- ✅ 未改动生产代码
