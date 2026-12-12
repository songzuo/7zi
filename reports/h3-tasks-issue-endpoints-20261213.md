# H3 契约修复报告：任务看板 `/api/issues/*` 写操作端点补齐

- 日期：2026-12-13
- 范围：H3 契约审计发现的「幽灵路径」——前端 `src/app/[locale]/tasks/page.tsx` 四个写操作打向不存在的 API 路径，必然 404。
- 状态：完成（新增路由 + 测试全绿）

---

## 1. 问题背景

任务看板页用 GitHub Issues 作数据源：读取走 `GET /api/github/issues`（已存在），
但四个写操作指向仓库中不存在的路径：

| 前端调用 | 原状态 |
|---|---|
| `PATCH /api/issues/{number}/state` | 404（路径不存在） |
| `POST  /api/issues/{number}/assignees` | 404（路径不存在） |
| `POST  /api/issues/{number}/labels` | 404（路径不存在） |
| `DELETE /api/issues/{number}` | 404（路径不存在） |

## 2. 新增路由

| 文件 | 方法 | GitHub 目标端点 |
|---|---|---|
| `src/app/api/issues/[number]/route.ts` | DELETE | 两步：`PATCH .../issues/{n}`（state=closed） + `POST .../issues/{n}/labels`（labels=[archived]） |
| `src/app/api/issues/[number]/state/route.ts` | PATCH | `PATCH /repos/{owner}/{repo}/issues/{number}` |
| `src/app/api/issues/[number]/assignees/route.ts` | POST | `POST /repos/{owner}/{repo}/issues/{number}/assignees` |
| `src/app/api/issues/[number]/labels/route.ts` | POST | `POST /repos/{owner}/{repo}/issues/{number}/labels` |

共享逻辑抽到 `src/lib/api/issues-write.ts`（校验 schema、owner/repo 解析、token 读取、
URL 构造与编码、上游错误映射、鉴权包装）。

参数按本仓 Next.js 惯例：`{ params }: { params: Promise<{ number: string }> }`。

## 3. DELETE 的语义等价处理（重点）

**GitHub Issues API 不支持 DELETE**（不存在 `DELETE /repos/{owner}/{repo}/issues/{n}`）。
因此本端点实现的是**语义等价**而非真正删除：

1. `PATCH /repos/{owner}/{repo}/issues/{number}` body `{ state: 'closed' }`
2. `POST  /repos/{owner}/{repo}/issues/{number}/labels` body `{ labels: ['archived'] }`

即「关闭 + 打 archived 标签」。这与前端 `handleArchive` 的既有注释
（"Archiving is implemented as closing with an 'archived' label"）一致，
也与看板读取路径按 state/labels 过滤的行为一致。

响应体显式标注这是语义等价：

```json
{
  "success": true,
  "data": {
    "number": 7,
    "state": "closed",
    "labels": ["archived"],
    "deleted": false,
    "semanticEquivalent": true,
    "note": "GitHub Issues does not support deletion; archived by closing the issue and adding the \"archived\" label."
  }
}
```

代码注释里也写明「不是硬删除」。前端 `submitDelete` 只判断 `res.ok`，
成功后 `setIssues` 过滤 + 静默刷新 —— 本端点返回 200/ok，行为吻合。

## 4. 安全与校验

- **鉴权**：四个端点都经 `withIssuesAuth` → `withManagerOrAdmin`（manager/admin 角色）。
  - 任务看板页是客户端组件，fetch 不带 `Authorization` 头；登录态是 httpOnly
    的 `auth_token` cookie。因此 `withIssuesAuth` 做了「cookie → Bearer 头」提升，
    之后统一走既有 RBAC 逻辑：无凭据 401，角色不足 403。
- **GITHUB_TOKEN**：只在服务端 `process.env.GITHUB_TOKEN` 读取，
  构造 `Authorization: token <token>` 发往 GitHub，**绝不下发到客户端**
  （测试断言响应体不含 token）。token 缺失时返回 **503**（`SERVICE_UNAVAILABLE`），
  绝不静默降级为未认证的写请求。
- **number**：`z.coerce.number().int().positive()` —— 非正整数/非数字 → 400。
- **state**：枚举 `open | closed`，其他 → 400。
- **assignees**：非空字符串数组，元素长度 ≤ 39、数组长度 ≤ 10；空数组/非字符串/超长 → 400。
- **labels**：非空字符串数组，元素长度 ≤ 50、数组长度 ≤ 20；同上 → 400。
- **owner/repo**：走既有 `ownerRepoSchema`（含字符集正则）；路径段一律
  `encodeURIComponent`。**严格区分「未传参」与「传了非法值」**：
  - 未传 → 回退 `ownerRepoSchema` 的默认值（`resolveGitHubOwner`/`resolveGitHubRepo`
    → `NEXT_PUBLIC_GITHUB_OWNER/_REPO` 或内置 `songzhuo/openclaw-workspace`）；
  - 传了但非法（空串 / 含非法字符 / `.` / `..`）→ **拒绝**（`resolveOwnerRepo` 返回 null
    → 路由回 400），**绝不回退默认值**。

  实现细节：`resolveOwnerRepo` 只在参数**缺省**时让 schema 的 `.default()` 生效；
  一旦调用方显式传了值（哪怕空串），就交给 schema 的 `min`/`regex`/`refine` 判定，
  失败即返回 null。原先实现里 `parsed.data.owner || resolveGitHubOwner()` 的
  `||` 兜底会把空串悄悄替换成默认值，正是要避免的行为，已移除。
- **上游错误映射**（复用既有 error-handler）：
  - 404 → `createNotFoundError`（404）
  - 401 → `createUnauthorizedError`（401）
  - 403 / 429 → `createRateLimitError`（429）
  - 422 → `createBadRequestError`（400）
  - 其他 → `createErrorResponse`（透传上游状态码）

## 5. 返回体契约

成功：`{ success: true, data: {...}, timestamp: ISO }` —— 与前端既有期望一致
（前端只判断 `res.ok`）。失败：既有错误结构 `{ success: false, error: { code, message, details } }`。

## 6. 测试

新增 `src/app/api/issues/__tests__/`：

| 文件 | 用例数 |
|---|---|
| `state.route.test.ts` | 17 |
| `assignees.route.test.ts` | 10 |
| `labels.route.test.ts` | 8 |
| `delete.route.test.ts` | 9 |
| `owner-repo-resolution.test.ts` | 14 |
| `helpers.ts`（共享工具，非用例文件） | — |
| **合计** | **58** |

覆盖断言：
- 未鉴权 → 401，且 **未发出任何 fetch**；
- 角色不足（member/guest）→ 403，且未发出 fetch；
- 非法 number（`abc`/`0`/`-1`/`x1`）→ 400；
- 非法 state / 空 assignees / 非字符串元素 / 超长元素 → 400；
- **GITHUB_TOKEN 未配置 → 503，且 `global.fetch` 一次都没被调用**；
- 成功时 GitHub URL、方法、请求体、Authorization 头逐项断言；
- 响应体不泄露 token；
- 上游 404/401/403→429/422→400 的映射；
- **DELETE 走「关闭 + archived 标签」两步**：断言 fetch 调用两次、第一个是 PATCH
  `{state:'closed'}`、第二个是 POST `/labels` `{labels:['archived']}`，
  且**没有任何一次使用 DELETE 方法**；第一步失败时不执行第二步；
  响应体 `deleted:false` / `semanticEquivalent:true`；
- cookie 鉴权路径（httpOnly `auth_token`）通过。

### 测试执行结果

```
✓ src/app/api/issues/__tests__/assignees.route.test.ts        (10 tests)
✓ src/app/api/issues/__tests__/delete.route.test.ts          (9 tests)
✓ src/app/api/issues/__tests__/labels.route.test.ts          (8 tests)
✓ src/app/api/issues/__tests__/state.route.test.ts           (17 tests)
✓ src/app/api/issues/__tests__/owner-repo-resolution.test.ts (14 tests)

Test Files  5 passed (5)
      Tests  58 passed (58)
```

（按要求未运行全量 vitest。）

### 关键测试实现说明

全局 `tests/setup.ts` → `src/test/vi-mocks.ts` 把 `@/lib/auth/middleware-rbac`
整体 mock 成「直通」：

```ts
withManagerOrAdmin: vi.fn().mockImplementation(() => vi.fn()),
```

注意这个 mock **不是**「放行」，而是**返回一个 mock 函数**——所以
`await PATCH(...)` 的结果既不是 `Response` 也不是 `Promise<Response>`，
`res.status` 为 `undefined`。这是本组用例早期出现
「`expected undefined to be 400`」的**真正根因**，与 owner/repo 校验逻辑无关
（`resolveOwnerRepo` 对非法值本来就返回 null，只是被 mock 挡在了鉴权层之前，
错误分支根本走不到）。

因此本组测试用 `vi.mock('@/lib/auth/middleware-rbac', importOriginal)` 换回
真实实现，再单独 mock `@/lib/auth/service` 与 `@/lib/permissions/repository`，
这样 401 / 403 / 400 各分支才真正可达。

### owner/repo 解析专项回归

`owner-repo-resolution.test.ts` 单独锁死解析契约（14 例）：

- 未传参 → 默认值 `songzhuo/openclaw-workspace`；
- env 覆盖 `NEXT_PUBLIC_GITHUB_OWNER/_REPO` → 用 env 值；
- `owner=` / `repo=` 空串 → **null**（不得回退默认值）；
- `owner=bad/owner`（路径穿越）、`owner=%20`（空格）、`owner=-lead`（前导连字符）、
  `owner=bad_owner`（下划线）、`repo=my repo`（空格）、`repo=.` / `repo=..` → **null**；
- 只传其中一个时，另一个回退默认值；
- 合法值（含 GitHub 允许的点/下划线/连字符）→ 接受。

路由层另有 4 例断言非法 owner/repo 返回 **400 且 `global.fetch` 一次都没被调用**，
以及 1 例断言未传 owner/repo 时命中默认仓库 URL。

## 7. 校验结果

- `vitest run src/app/api/issues/__tests__` → **58 passed / 58**（5 个文件）
- `./node_modules/.bin/tsc --noEmit` → 本次新增/改动文件 **0 错误**。
  仓库整体仍有 4 个既存错误，全部位于 `src/app/api/user/avatar/route.ts`
  （`ResolvedUserId` 联合类型未收窄），**与本任务无关** —— 把本次新增目录
  与 `src/lib/api/issues-write.ts` 临时移出后错误数不变（4 个），可确认非本次引入。
- `./node_modules/.bin/eslint src/app/api/issues src/lib/api/issues-write.ts` → **0 error / 0 warning**

## 8. 未改动的文件

- `src/app/[locale]/tasks/page.tsx` —— 前端调用路径保持不变（本任务是补后端）。
  已复核其响应假设：只判断 `res.ok`，成功体含 `{ success, data }` 即可满足。
- `.env.production`、任何分支/提交操作（未 force push、未删分支、未改远端）。

## 9. 遗留说明

- 全局 `src/test/vi-mocks.ts` 把 `middleware-rbac` mock 成返回 mock 函数的
  「伪直通」，任何想测鉴权分支的用例都必须 `importOriginal` 换回真实实现。
  这是仓内既有约定（`src/app/api/rbac/**/__tests__` 也这么做），本次沿用，
  未改动全局 mock（避免影响其它 2457 个测试文件）。

- GitHub Issues 无真删除能力；若将来需要物理删除（例如把任务从 issue 迁到
  discussion/project），需要另行设计，不是本端点能覆盖的。
- `owner`/`repo` 目前支持通过查询参数覆盖（`?owner=x&repo=y`），缺省走
  `NEXT_PUBLIC_GITHUB_OWNER` / `NEXT_PUBLIC_GITHUB_REPO` 或内置默认值。
