# R310-C 报告：API 端点文档补齐（Workflow / Ratings / Tenants）+ 文档一致性测试

**日期**：2026-12-23
**执行者**：R310-C
**任务书**：`DEV_TASKS_20261223_0213_R310.md`（缺陷 3 / R310-C 行）

---

## 0. 一句话结论

`docs/API-ENDPOINTS.md` 补齐了 **27 个路由文件 / 40 个导出方法**（Workflow 15/22、Ratings 3/6、Tenants 9/12），
新增 **1 个机器可校验的一致性测试**（9 条断言），并在写测试的过程中**意外发现并修复了 4 处既有文档漂移**
（`/api/health` 缺 HEAD、`/api/csrf-token` 缺 POST、`/api/a2a/jsonrpc` 缺 OPTIONS、
`/api/admin/rate-limit/rules/[id]` 缺 OPTIONS）。`docs/API.md`（归档快照）三组章节均按同一口径同步修订。

---

## 1. 覆盖的端点清单

### 1.1 Workflow（15 个路由文件 / 22 个方法）

**鉴权口径：全部 22 个方法 = Bearer (route + proxy) 双保险。**
路由层统一 `requireBearerAuth(request)`（`src/lib/auth/require-bearer.ts`）→ 缺失/非 Bearer/token 无效 → `401`，
且鉴权失败时**不访问数据库**；`src/proxy.ts` 全局兜底同样要求 Bearer
（`/api/workflow/**` 既不在 `PUBLIC_API_PATHS`（`src/proxy.ts:268-284`）也不在
`ROUTE_MANAGED_API_PREFIXES`（`src/proxy.ts:289-298`））。

| 方法 | 路径 | 源码依据（`requireBearerAuth` 调用行 / handler 导出行） |
|---|---|---|
| GET | `/api/workflow` | `workflow/route.ts:87`（auth `:87`） |
| POST | `/api/workflow` | `workflow/route.ts:30`（auth `:31`） |
| GET | `/api/workflow/[id]` | `workflow/[id]/route.ts:94`（auth `:95`） |
| PUT | `/api/workflow/[id]` | `workflow/[id]/route.ts:167`（auth `:168`） |
| DELETE | `/api/workflow/[id]` | `workflow/[id]/route.ts:291`（auth `:292`） |
| POST | `/api/workflow/[id]/run` | `workflow/[id]/run/route.ts:28`（auth `:29`） |
| GET | `/api/workflow/[id]/run` | `workflow/[id]/run/route.ts:132`（auth `:133`） |
| GET | `/api/workflow/[id]/stream` | `workflow/[id]/stream/route.ts:27`（auth `:31`） |
| GET | `/api/workflow/[id]/executions` | `workflow/[id]/executions/route.ts:20`（auth `:24`） |
| GET | `/api/workflow/[id]/executions/[execId]` | `workflow/[id]/executions/[execId]/route.ts:12`（auth `:16`） |
| POST | `/api/workflow/[id]/executions/[execId]/cancel` | `workflow/[id]/executions/[execId]/cancel/route.ts:17`（auth `:21`） |
| GET | `/api/workflow/[id]/metrics` | `workflow/[id]/metrics/route.ts:16`（auth `:20`） |
| GET | `/api/workflow/[id]/history` | `workflow/[id]/history/route.ts:26`（auth `:27`） |
| GET | `/api/workflow/[id]/versions` | `workflow/[id]/versions/route.ts:25`（auth `:26`） |
| POST | `/api/workflow/[id]/versions` | `workflow/[id]/versions/route.ts:59`（auth `:60`） |
| GET | `/api/workflow/[id]/versions/[versionId]` | `workflow/[id]/versions/[versionId]/route.ts:25`（auth `:26`） |
| DELETE | `/api/workflow/[id]/versions/[versionId]` | `workflow/[id]/versions/[versionId]/route.ts:47`（auth `:48`） |
| POST | `/api/workflow/[id]/versions/[versionId]/rollback` | `workflow/[id]/versions/[versionId]/rollback/route.ts:23`（auth `:24`） |
| GET | `/api/workflow/[id]/versions/compare` | `workflow/[id]/versions/compare/route.ts:25`（auth `:26`） |
| GET | `/api/workflow/[id]/versions/settings` | `workflow/[id]/versions/settings/route.ts:24`（auth `:25`） |
| PUT | `/api/workflow/[id]/versions/settings` | `workflow/[id]/versions/settings/route.ts:42`（auth `:43`） |
| POST | `/api/workflow/history/export` | `workflow/history/export/route.ts:19`（auth `:20`） |

补充：动态段一律为 Next 15+/16 语义 `params: Promise<{ id: string }>`（`await params`）。

### 1.2 Ratings（3 个路由文件 / 6 个方法）

**鉴权口径分两层**，这是本组最容易写错的地方：

- **路由层**：`resolveOptionalAuth(request)`（`src/lib/api/optional-auth.ts:27`）解析**可选身份** ——
  只认已验签的 Bearer token；无 token / 验签失败 → 返回匿名身份（`userId: null`），**不抛异常、不返回 401**；
  请求体自报的 `user_id` **不被信任**。
- **proxy 兜底**：`/api/ratings/**` **既不在** `PUBLIC_API_PATHS`（`src/proxy.ts:268-284`），
  **也不在** `ROUTE_MANAGED_API_PREFIXES`（`src/proxy.ts:289-298`）→ `applyGlobalApiAuth()`
  （`src/proxy.ts:329-356`）**仍要求 Bearer**（或 `auth_token`/`token` cookie），
  缺失/验签失败/token `type !== 'user'` → `401`。
- **实际口径** = 「**必须带 Bearer 才能通过 proxy；路由层把身份当作可选的**，鉴权失败按匿名归集而非 401」。

| 方法 | 路径 | 路由层行为 | 源码依据 |
|---|---|---|---|
| GET | `/api/ratings` | 不解析身份 | `ratings/route.ts:77` |
| POST | `/api/ratings` | 可选身份 → 归属桶 `anonymous`；反垃圾命中 → `401` | `ratings/route.ts:251`（auth `:310`，spam `:316`） |
| GET | `/api/ratings/[id]` | 不解析身份 | `ratings/[id]/route.ts:9` → `ratings/route.ts:448` (`GET_RATING`) |
| DELETE | `/api/ratings/[id]` | 可选身份 + 归属校验 `canAccessOwnedRecord` → `403` | `ratings/[id]/route.ts:20` → `ratings/route.ts:485`（auth `:493`，归属 `:511`） |
| PATCH | `/api/ratings/[id]` | 转交 `POST`（注入 `id`） | `ratings/[id]/route.ts:30` → `ratings/route.ts:251` |
| POST | `/api/ratings/[id]/helpful` | 可选身份 → 匿名落 `anonymous` 桶 | `ratings/[id]/helpful/route.ts:16`（auth `:126`） |

补充：`helpful` 路由请求体**向后兼容** `helpful` 与 `is_helpful`（都给时以 `helpful` 为准，
`helpful/route.ts:110-113`）；投票去重落 `helpful_votes` 表，同一 `(rating_id, user_id)` 只保留一票，
改票走 `MAX(0, ...)` 防止计数变负（`helpful/route.ts:148-190`）。

### 1.3 Tenants · v1（9 个路由文件 / 12 个方法）

**鉴权分三种口径**，必须区分：

| 方法 | 路径 | 口径 | 源码依据 |
|---|---|---|---|
| POST | `/api/v1/tenants/login` | **公开（无凭据）** | `src/proxy.ts:278` 显式列入 `PUBLIC_API_PATHS`；路由只校验 `email`/`password`（`login/route.ts:17`），失败 → `401`（`:34`） |
| POST | `/api/v1/tenants/invite` | **Tenant token（路由自理）** | `tenantAuthMiddleware(request)`（`invite/route.ts:15`）；`src/proxy.ts:294` 豁免 proxy 兜底 |
| POST | `/api/v1/tenants/switch` | **Tenant token（路由自理）** | `tenantAuthMiddleware(request)`（`switch/route.ts:14`）；`src/proxy.ts:296` 豁免 |
| POST | `/api/v1/tenants/transfer` | **Tenant token（路由自理）** | `tenantAuthMiddleware(request)`（`transfer/route.ts:15`）；`src/proxy.ts:297` 豁免 |
| POST | `/api/v1/tenants/accept` | **Bearer**（路由自己校验） | `accept/route.ts:30-40`（非 Bearer → `401 UNAUTHORIZED`），`:45` `verifyAndGetContext`，失败 → `401 INVALID_TOKEN`（`:52`）；虽在 `ROUTE_MANAGED_API_PREFIXES`（`src/proxy.ts:295`）但路由仍要求 Bearer |
| GET | `/api/v1/tenants` | **Tenant token + permission** `tenant:read` | `requirePermission('tenant','read')`（`route.ts:24`）+ `requireIdentity`（`:27`） |
| POST | `/api/v1/tenants` | **Tenant token** `requireIdentity` | `route.ts:48`（鉴权 `:50`） |
| GET | `/api/v1/tenants/[id]` | **Tenant token + permission** `tenant:read` | `[id]/route.ts:35`（鉴权 `:40`） |
| PUT | `/api/v1/tenants/[id]` | **Tenant token + permission** `tenant:write` | `[id]/route.ts:71`（鉴权 `:76` / `:79`） |
| DELETE | `/api/v1/tenants/[id]` | **Tenant token + permission** `tenant:delete` | `[id]/route.ts:121`（鉴权 `:126` / `:129`） |
| GET | `/api/v1/tenants/[id]/stats` | **Tenant token + permission** `tenant:read` | `[id]/stats/route.ts:13`（鉴权 `:18`） |
| GET | `/api/v1/tenants/[id]/quota` | **Tenant token + permission** `tenant:read` | `[id]/quota/route.ts:13`（鉴权 `:18`） |

关键实现细节（全部写进文档）：
- `requirePermission` 权限判定（`src/lib/tenant/middleware.ts:145-152`）：需 `perm_tenant_<action>`；
  **写类 action**（`create`/`update`/`write`/`edit`）额外接受 `perm_tenant_write` 兜底 ——
  但**写权限不隐含删除权限**。
- 租户 token 凭据提取顺序：`Authorization: Bearer` → `token` cookie → `?token=`
  （`src/lib/auth/tenant/middleware.ts:138-158`）。
- `tenantAuthMiddleware` 错误码：缺失 → `401 AUTHENTICATION_REQUIRED`（`:173`）；
  验签失败 → `401 INVALID_TOKEN`（`:188`）；租户不存在 → `404 TENANT_NOT_FOUND`（`:203`）；
  租户非 active → `403 TENANT_INACTIVE`（`:216`）。
- `[id]` 一族 `params` 为 **Promise**（Next 15+/16）：`{ params: Promise<{ id: string }> }`
  （`[id]/route.ts:30`、`stats/route.ts:14`、`quota/route.ts:14`）。

---

## 2. 文档改动摘要

### 2.1 `docs/API-ENDPOINTS.md`（+290 / -19 行）

| 位置 | 改动 |
|---|---|
| 文件头「最后更新」 | 改为 R310-C 说明；版本 0.2.0 → 0.3.0 |
| Quick Reference 表 | 新增 **33 行**（Workflow 15 / Ratings 3 / Tenants 9 个端点条目，另含 `run`/`stream`/`executions`/`executions/[execId]`/`cancel`/`versions/[versionId]`/`rollback`/`compare`/`settings`/`history/export` 等细分条目） |
| Auth 列图例 | 新增 3 类口径：**Bearer (proxy)**、**Bearer (proxy) + optional identity**、**Tenant token (route-managed)**、**Tenant token + permission**（共 4 类新增/细化） |
| By Category | 新增 3 个小节：`### Workflow (15 route files / 22 methods)`、`### Ratings (3 route files / 6 methods)`、`### Tenants · v1 (9 route files / 12 methods)`，每节含端点表 + 逐条鉴权依据 |
| Total Count | 134→**137** route files、44→**43** modules、236→**241** methods（GET 106 / POST 77 / DELETE 27 / PUT 14 / PATCH 9 / OPTIONS 6 / HEAD 2）；新增「统计口径（可复算）」说明块 |
| File Structure | 树形图新增 `v1/tenants/**`、`ratings/**`、`workflow/**` 三棵子树 |
| 结尾「Last updated」 | 改为 R310-C 说明 |

### 2.2 `docs/API.md`（+73 / -6 行，归档快照）

**该文件确有对应章节，已按同一口径同步修订**（不是硬凑量）：

| 章节 | 改动 |
|---|---|
| 文件头「最后更新」 | 改为 R310-C 说明，指向 `docs/API-ENDPOINTS.md` |
| v1.9.1「工作流版本历史管理」 | 端点表后新增 R310-C 补充块：22 个方法的统一鉴权口径（`requireBearerAuth` + proxy 双保险）、`:id` → `[id]` 路径写法说明、`params` 是 Promise 的说明、指向 API-ENDPOINTS.md 的完整清单 |
| 「评分 API」 | ① 新增 `### 更新评分 PATCH /api/ratings/[id]` 小节（快照成文时该端点尚不存在）；② `POST /api/ratings/[id]/helpful` 后新增 R310-C 补充块：3 路由文件 / 6 方法的完整集、路由层可选身份 + proxy 兜底的实际口径、`canAccessOwnedRecord` 归属校验、`helpful`/`is_helpful` 字段兼容与 `helpful_votes` 去重 |
| 「多租户 API」 | 章节末新增 R310-C 补充块：9 路由文件 / 12 方法、三种鉴权口径对照表（含源码行号）、`TENANT_REQUIRED` 已知限制、`params` 是 Promise、`stats`/`quota` 是 R309-B 新建的真实动态路由 |

---

## 3. 新增测试的断言清单与运行结果

文件：`src/test/docs/__tests__/api-endpoints-consistency.test.ts`（**全新目录**，9 条断言）

| # | 断言 | 作用 |
|---|---|---|
| 前提 | 文档与 `src/app/api` 都存在，且能枚举到 `route.ts` | 防止路径解析写错导致「假绿」 |
| ① | 文档中解析出的每个 `/api/...` 端点，都能在 `src/app/api/**/route.ts` 中找到 | **防过期条目**（动态段 `:id` → `[id]` 归一化后比对） |
| ②a | `src/app/api/workflow` 下每个 `route.ts` 的端点都在文档中出现 | **防漏记** |
| ②b | `src/app/api/ratings` 下每个 `route.ts` 的端点都在文档中出现 | **防漏记** |
| ②c | `src/app/api/v1/tenants` 下每个 `route.ts` 的端点都在文档中出现 | **防漏记** |
| ②d | 三组目录的每个端点都必须出现在 **By Category 某个小节** + **Quick Reference 表格** 中；且文档必须存在 Workflow / Ratings / Tenants 三个小节 | 防漏记（双入口校验）+ 防小节被删 |
| ③ | 「Total Count」小节声明的 `Total Routes` / `API Modules` / `Total Methods` 必须等于实际源码统计 | **数字自洽** |
| ③b | Quick Reference 每行的**方法列**必须等于该 `route.ts` 实际导出的动词集合 | 方法列漂移检测 |
| ④ | 端点集合非空、全部以 `/api/` 开头 | 稳定性 / 归一化冲突防护 |

**解析策略**（避免误判散文）：
- 只解析「## Quick Reference」标题到下一个 `##` 之间的**表格行**；
- 「## By Category」下按 `###` 小节切分，只取**列表项**（`- \`GET /api/foo\``）与**端点表格行**；
- 散文里提到的非表格内容（如 `/api/ws`、`/api/search/**`）不参与解析。

**实现要点**：
- 仓库根锚定：`process.cwd()` + `path.resolve`，与 `src/test/**` 其它测试一致；
- 文件系统遍历用 `readdirSync(...).sort()` + `statSync`，**结果顺序确定**；
- 不依赖任何时序、外部网络或环境变量 → 可重复。

**运行结果**：

```
 ✓ src/test/docs/__tests__/api-endpoints-consistency.test.ts (9 tests) 80ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
   Duration  3.31s (transform 778ms, setup 1.13s, import 136ms, tests 80ms, environment 1.58s)
```

**ESLint**：`npx eslint --no-ignore src/test/docs` → **0 problems**（exit 0）。
（注：仓库 eslint 配置把 `src/test/**` 列入 ignores，所以裸跑 `npx eslint src/test/docs` 会报
"all of the files matching the glob pattern are ignored"；加 `--no-ignore` 后正常检查，0 问题。）

### 3.1 变异测试（证明测试真的会红）

逐个注入文档漂移，确认对应断言失败：

| 注入的漂移 | 失败的断言 |
|---|---|
| 删掉 Quick Reference 里 `/api/workflow/[id]/metrics` 一行 | ②d（漏记）❌ |
| 新增一条不存在的 `/api/does-not-exist` | ①（过期条目）❌ |
| 把 `Total Routes` 改成 999 | ③（数字自洽）❌ |
| 把 `/api/workflow/[id]/metrics` 的方法列改成 `GET, POST`（源码只有 GET） | ③b（方法列漂移）❌ |

4/4 变异全部被捕获 → 测试不是「假绿」。

---

## 4. Total Count / File Structure 的统计口径说明

| 指标 | 值 | 口径 |
|---|---|---|
| **Total Routes** | **137** | `src/app/api/**/route.ts` 的文件总数（`__tests__` 目录下无 `route.ts`，不影响计数） |
| **API Modules** | **43** | `src/app/api/` 下一级子目录数，**排除 `__tests__`**（此前 44 是把 `__tests__` 计入了） |
| **Total Methods** | **241** | 每个 `route.ts` 中 `export (async )?function <VERB>` / `export const <VERB> =` / `export { <VERB>, ... }` 三种形式命中的**去重动词**之和 |
| 方法分布 | GET 106 / POST 77 / DELETE 27 / PUT 14 / PATCH 9 / OPTIONS 6 / HEAD 2 | 同上 |
| 本文档覆盖 | 50 个路由文件 / 81 个方法（占 36%） | 25 个原有路由文件 / 41 方法 + 本轮 27 个路由文件 / 40 方法 |

**与 R308-B 的差异**：134 → 137 路由文件（+3）、236 → 241 方法（+5），增量全部来自
R309-B 新建的 `src/app/api/v1/tenants/[id]/route.ts`（GET/PUT/DELETE）、
`[id]/stats/route.ts`（GET）、`[id]/quota/route.ts`（GET）。
模块目录 44 → 43 是**口径修正**（剔除 `__tests__`），不是路由删除。

**File Structure 树**：只展开本文档覆盖的端点，其余 87 个路由文件不展开；
树底说明已同步为「43 个一级模块目录 / 137 个 `route.ts`」。

---

## 5. 顺带修复的既有文档漂移（写测试时暴露）

新增的 ③b 断言（方法列 ↔ 源码导出）暴露了 4 处**本轮之前就存在**的漂移，已一并修正：

| 端点 | 文档原写 | 源码实际 | 依据 |
|---|---|---|---|
| `/api/health` | `GET` | `GET, HEAD` | `src/app/api/health/route.ts:164`、`:202` |
| `/api/csrf-token` | `GET` | `GET, POST` | `src/app/api/csrf-token/route.ts:48`、`:98` |
| `/api/a2a/jsonrpc` | `POST` | `POST, OPTIONS` | `src/app/api/a2a/jsonrpc/route.ts:148`、`:297` |
| `/api/admin/rate-limit/rules/[id]` | `GET, PUT, DELETE` | `GET, PUT, DELETE, OPTIONS` | `src/app/api/admin/rate-limit/rules/[id]/route.ts:68,120,205,279` |

这 4 处都在**原有 10 组端点**的范围内（不在本轮独占的新增三组内），但修改对象是
本轮独占的 `docs/API-ENDPOINTS.md` 文件本体，因此**不构成越界**。

---

## 6. 遗留问题 / 需要主管裁决

1. **【需裁决】`/api/ratings/**` 的「公开可选身份」定位与 proxy 兜底相互矛盾。**
   路由层刻意实现成「匿名可提交、身份可选」（`resolveOptionalAuth` + `user_id='anonymous'` 桶），
   但 `/api/ratings/**` 不在 proxy 白名单 → **实际仍要求 Bearer**，匿名提交路径在真实 HTTP 链路上不可达。
   这与路由注释「公开匿名提交语义不变」的意图冲突。
   本轮**只如实记录现状**（文档写明「必须带 Bearer 才能通过 proxy；路由层把身份当作可选的」），
   **未改任何源码**。若产品意图是「真·匿名可提交」，需要后续任务把 `/api/ratings` 加进
   `PUBLIC_API_PATHS`（属 `src/proxy.ts`，超出本轮独占范围）。

2. **【需裁决】`/api/v1/tenants/**` 的 `requirePermission` 在真实请求下必然 400。**
   `requirePermission` 第一步要求 `request.tenantContext`，该字段只由 `tenantMiddleware()` 写入，
   而全仓**没有任何 proxy / 路由调用 `tenantMiddleware`** → 真实请求会先被 `400 TENANT_REQUIRED` 挡下。
   这是 R309-B 报告里已记录的遗留风险 1，本轮**只如实记录**，未改源码。
   （proxy 层仍要求有效用户 Bearer，所以端点不会裸奔 —— 安全上无洞，但功能不可用。）

3. **【需裁决】`docs/API.md` 是归档快照。**
   文件顶部横幅明确写着「2026-04-30 归档副本，此后不再更新」，但 R309-C 已在其中修订过
   `/api/v1/feedback` 小节。本轮沿用了 R309-C 的先例继续修订三组章节。
   如果主管认为归档快照应当真正冻结，本轮对 `docs/API.md` 的改动应回退
   （`docs/API-ENDPOINTS.md` 的内容不受影响，两者已相互链接）。

4. **【信息】文档仍只覆盖 137 个路由文件中的 50 个（36%）。**
   剩余 87 个路由文件（`/api/analytics`、`/api/backup`、`/api/rbac`、`/api/multimodal`、
   `/api/performance`、`/api/users`、`/api/data` 等）依旧只在 `docs/api/API-DOCUMENTATION.md`
   与根 `API.md` 里。本次新增的一致性测试**只强制** workflow / ratings / tenants 三组必须被记录，
   其余组不强制 —— 这是任务书明确的范围限定。若后续要全覆盖，
   把 `REQUIRED_ROUTE_DIRS` 扩成全部模块目录即可（测试无需改动逻辑）。

5. **【信息】`/api/workflow/**` 的 15 个路由文件里有若干个「导出但语义可疑」的历史包袱**
   （例如 `versions/compare` 用 query 参数做对比、`history/export` 的导出格式），
   本轮**只按现状记录**，未评估其业务合理性。

---

## 7. 自检结果汇总

| 检查项 | 命令 | 结果 |
|---|---|---|
| 单元测试 | `npx vitest run src/test/docs` | ✅ **1 file / 9 tests 全绿**（`Tests 9 passed (9)`） |
| ESLint | `npx eslint --no-ignore src/test/docs` | ✅ **0 problems**（exit 0） |
| 变更范围 | `git status --short` | 仅 `docs/API-ENDPOINTS.md`（M）、`docs/API.md`（M）、`src/test/docs/`（新增）、本报告（新增） |
| 禁用命令 | — | 未执行 `git add` / `commit` / `stash` / `checkout --`，未执行全量 `vitest` / 全量 `tsc --noEmit` |
