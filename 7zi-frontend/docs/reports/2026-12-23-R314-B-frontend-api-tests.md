# R314-B — 7zi-frontend API 路由契约测试补齐报告

- **日期**：2026-12-23
- **子代理**：R314-B
- **工作目录**：`/root/.openclaw/workspace/7zi-frontend`（Next.js 16，独立 `vitest.config.ts`）
- **范围**：仅新增测试文件，**未修改任何实现文件**（`git status` 中实现文件的改动均来自其他 worker，非本任务）

---

## 一、结论速览

| 项 | 数值 |
|---|---|
| 新增测试文件 | **13** |
| 新增用例 | **215** |
| 覆盖路由 | auth/login、auth/logout、csrf/token、performance/{stats,cache,queries,alerts}、notifications/preferences/[userId]、feedback/{stats,export}、metrics、analytics/{overview,trends} |
| `npx vitest run src/app/api`（回归） | **44 文件 / 550 用例全绿，EXIT=0** |
| 发现的实现缺陷 | **4 个**（见第五节，均未修改，交主管裁决） |

---

## 二、逐路由契约摘要 + 覆盖矩阵

### 1. `POST /api/auth/login` — `src/app/api/auth/login/route.ts`
> 该子路由直接 re-export 父级 `POST`（`src/app/api/auth/route.ts` 的 `withRateLimit(RATE_LIMIT_PRESETS.strict, handler)`）。

- **鉴权**：无（限流 5 次/分钟；测试中 mock `withRateLimit` 直通）
- **请求体**：`{ username: string(3-20 或 email), password: string(>=6) }`（`loginSchema`，nosql 清洗）
- **响应封装**：
  - 校验失败 → **400**，`{ success:false, error:'Validation Error', errors:[{field,message}] }`（`createValidationErrorResponse`，裸 Response）
  - 认证系统未配置 → **501**，`{ success:false, error:{ type:'INTERNAL_ERROR', message:'An internal error occurred' } }`
  - body 非 JSON → **500**，`createErrorResponse` 结构
- **覆盖**：成功 3 / 鉴权·非法 4 / 边界 3 = **10**

| 类别 | 用例要点 |
|---|---|
| 成功 | 合法账密→501（认证未配置，绝不 200）；email 形式用户名；写审计日志 `success:false` |
| 鉴权/非法 | 缺 username→400；缺 password→400；username 数字类型→400 |
| 边界 | 空 body `{}`→400；username 2 字符→400；password 5 字符→400；非法 JSON→500 |

### 2. `POST /api/auth/logout` — `src/app/api/auth/logout/route.ts`
> re-export 父级 `LOGOUT`（= `withRateLimit(strict, handleLogout)`）。

- **鉴权**：**无**（不校验 token，前端 fire-and-forget）
- **成功响应**：`createSuccessResponse({ message:'Logged out successfully' })` → **200** `{ success:true, data:{ message }, timestamp }`
- **覆盖**：成功 3 / 鉴权 3 / 边界 2 = **8**

| 类别 | 用例要点 |
|---|---|
| 成功 | 200 + message；data 精确等于 `{message}`；写 `logApiAccess` 审计 |
| 鉴权 | 无 Authorization 头仍 200；无效 Bearer token 仍 200；审计日志抛错不阻断登出（仍 200） |
| 边界 | 空 body POST→200；多余 header 不影响结果 |

### 3. `GET /api/csrf/token` — `src/app/api/csrf/token/route.ts`
> 真实实现，不 mock（`src/lib/middleware/csrf.ts` 为纯函数）。

- **鉴权**：无
- **响应**：**200** `{ success:true, data:{ token, headerName:'X-CSRF-Token', cookieName:'csrf_token' }, timestamp }`
- **副作用**：`Set-Cookie: csrf_token=<base64(token:ts)>`，`HttpOnly; SameSite=Strict; Path=/; Max-Age=3600`
- **token 格式**：base64(`<hexToken>:<unix秒>`)，可被 `verifyToken()` 校验
- **覆盖**：成功 6 / 鉴权 3 / 边界 5 = **14**

### 4. `GET|DELETE /api/performance/stats` — `src/app/api/performance/stats/route.ts`
- **鉴权**：无
- **GET**：query `include`（默认 `all`，逗号分隔）、`timeRange`（`1h|24h|7d`）
  → **200** `{ success:true, data:{ cache?, queries?, compression?, overview?, timeRange? } }`
- **DELETE**：query `target`（`all|cache|queries|compression`，默认 all）→ **200** `{ success:true, message:'Statistics reset successfully' }`
- **异常** → 500 `{ success:false, error:'Internal server error' }`
- **覆盖**：GET 12 / DELETE 8 = **20**

### 5. `GET|DELETE|POST /api/performance/cache` — `src/app/api/performance/cache/route.ts`
- **鉴权**：无
- **GET** → **200** `{ success:true, data: CacheStats }`（hits/misses/hitRate/size/memoryUsage/keys/topHitKeys）
- **DELETE**：优先级 `pattern > tenantId > userId > endpoint`，缺省全清
  → **200** `{ success:true, data:{ deletedCount, message } }`；`deletedCount === -1` 表示全清（message `All cache cleared`），否则 `${n} entries deleted`
- **POST**（预热）：body `{ items?: [{keyConfig,value,ttl?}] }` → **200** `{ success:true, data:{ warmedUpCount } }`
- **覆盖**：GET 4 / DELETE 9 / POST 5 = **18**

| 类别 | 用例要点 |
|---|---|
| 非法 | 非法正则 pattern → 500；`items` 为字符串 → 500；未知 query 不报错 |
| 边界 | `pattern=`/`tenantId=` 空串 → 视为未提供 → 全清（-1）；空 items → 0；连续两次 DELETE 均 200 |

### 6. `GET|DELETE|POST /api/performance/queries` — `src/app/api/performance/queries/route.ts`
- **鉴权**：无
- **GET**：query `type`(`SELECT|INSERT|UPDATE|DELETE|BATCH`)、`isN1`、 `minDuration`、`limit`
  → **200** `{ success:true, data:{ logs:[], suggestions:[], stats:{} } }`
  - `limit` 需 `> 0` 才生效；`minDuration` 需 `Number.isFinite`（0 在底层被 `if(minDuration)` 忽略）
- **DELETE**：query `target`（`logs|cache|all`，默认 `logs`）→ **200** `{ success:true, message:'Cleared <target>' }`
- **POST**：body `{ queryFn, query, params?, options? }`；缺 `queryFn`/`query` → **400** `{ success:false, error:'Missing queryFn or query' }`
- **覆盖**：GET 12 / DELETE 7 / POST 8 = **27**

### 7. `GET|POST|DELETE /api/performance/alerts` — `src/app/api/performance/alerts/route.ts`
- **鉴权**：无；模块级全局 `alertRules`/`alerts`
- **GET**：`?check=true` → `{ alerts, newAlerts, rules }`；否则按 `severity`/`acknowledged`/`limit` 过滤 → `{ alerts, rules }`
- **POST** body `{ action:'create'|'update'|'acknowledge', rule?, alertId? }`
  - `create` → 200 新规则（id `rule_xxx`，`notificationChannels` 缺省 `['log']`）
  - `update` 未找到 → **404** `'Rule not found'`；`acknowledge` 未找到 → **404** `'Alert not found'`
  - 其他 action → **400** `'Invalid action'`
- **DELETE** query `type`(`alert|rule`，默认 alert)、`id`（必填）
  - 缺 id → **400** `'Missing id parameter'`；非法 type → **400** `'Invalid type'`；未找到 → 404
  - 成功 → **200** `{ success:true, message:'Alert deleted'|'Rule deleted' }`
- **覆盖**：GET 11 / POST 10 / DELETE 10 = **31**

### 8. `GET|PUT /api/notifications/preferences/[userId]` — `src/app/api/notifications/preferences/[userId]/route.ts`
- **鉴权**：`authenticateJWT(request)`（cookie `auth-token` 或 `Authorization: Bearer`）
  - 未认证 → **401** `{ success:false, error:'Unauthorized', message }`
- **归属校验**：`role !== 'admin' && userId !== params.userId` → **403** `{ success:false, error:'Forbidden', message }`
- **GET 成功**：`createSuccessResponse(preferences)` → **200**；无记录 → 返回默认偏好
- **PUT 成功**：`emailThreshold`/`pushThreshold` 必须 ∈ `{low,medium,high,urgent}`，非法 → **400** `VALIDATION_ERROR`
  → **200** `{ success:true, data:{ ...preferences, message:'Preferences updated successfully' } }`
- **覆盖**：GET 11 / PUT 11 = **22**

### 9. `GET /api/feedback/stats` — `src/app/api/feedback/stats/route.ts`
- **鉴权**：request header `x-user-role`（缺省 `'user'`），非 admin → **403** `{ success:false, error:{ type:'FORBIDDEN', message:'需要管理员权限' } }`
- **成功**：**200** `{ success:true, data:{ stats:{...} }, timestamp }`
- **覆盖**：成功 4 / 鉴权 4 / 边界 4 = **12**

### 10. `GET /api/feedback/export` — `src/app/api/feedback/export/route.ts`
- **鉴权**：同 `x-user-role`，非 admin → **403** FORBIDDEN
- **成功**：返回 **CSV 文本**（非 JSON）
  - `Content-Type: text/csv; charset=utf-8`
  - `Content-Disposition: attachment; filename=feedbacks_<YYYY-MM-DD>.csv`
  - 固定表头：`ID,用户,邮箱,类型,优先级,状态,标题,描述,评分,URL,标签,管理员回复,创建时间,更新时间`
  - CSV 转义：`""` 双写引号、换行压成空格
- **过滤**：`type`/`priority`/`status`，固定 `limit=10000`、`sort={field:'createdAt',order:'desc'}`、`page=1`
- **覆盖**：成功 6 / 鉴权 2 / 边界 6 = **14**

### 11. `GET|HEAD /api/metrics` — `src/app/api/metrics/route.ts`
- **鉴权**：`METRICS_TOKEN` 未配置 → `NODE_ENV !== 'production'` 时 fail-open；production 下 fail-closed
  配了 token → `Authorization: Bearer <t>` 或 `?token=<t>` 匹配才放行
  未授权 → **401**，body 为**纯文本** `unauthorized`
- **成功**：**200**，body 为 Prometheus 文本；`Content-Type: text/plain; version=0.0.4; charset=utf-8`，`Cache-Control: no-cache, no-store, must-revalidate`
- **HEAD**：复用 GET 状态码与 headers，body 为空
- **异常** → **500**，body `Error generating metrics`
- **覆盖**：GET 13 / HEAD 3 = **16**

### 12. `GET /api/analytics/overview` — `src/app/api/analytics/overview/route.ts`
- **鉴权**：`authenticateJWT`；未认证 → **401** `{ success:false, error:{ type:'UNAUTHORIZED', message:'Authentication required' } }`
- **成功**：**200** `{ success:true, data:<OverviewMetrics>, timestamp }`
- **覆盖**：成功 3 / 鉴权 2 / 边界 4 = **9**

### 13. `GET /api/analytics/trends` — `src/app/api/analytics/trends/route.ts`
- **鉴权**：同上 401
- **query**：`days`（`Number()`，非数字/0 → 回落 7）、`status`（缺省 `'all'`，无枚举校验）
- **成功**：**200** `{ success:true, data: WorkflowTrendData[], timestamp }`
- **覆盖**：成功 5 / 鉴权 2 / 边界 7 = **14**

---

## 三、逐文件用例数

| 测试文件 | 用例数 |
|---|---|
| `src/app/api/auth/login/__tests__/route.test.ts` | 10 |
| `src/app/api/auth/logout/__tests__/route.test.ts` | 8 |
| `src/app/api/csrf/token/__tests__/route.test.ts` | 14 |
| `src/app/api/performance/stats/__tests__/route.test.ts` | 20 |
| `src/app/api/performance/cache/__tests__/route.test.ts` | 18 |
| `src/app/api/performance/queries/__tests__/route.test.ts` | 27 |
| `src/app/api/performance/alerts/__tests__/route.test.ts` | 31 |
| `src/app/api/notifications/preferences/[userId]/__tests__/route.test.ts` | 22 |
| `src/app/api/feedback/stats/__tests__/route.test.ts` | 12 |
| `src/app/api/feedback/export/__tests__/route.test.ts` | 14 |
| `src/app/api/metrics/__tests__/route.test.ts` | 16 |
| `src/app/api/analytics/overview/__tests__/route.test.ts` | 9 |
| `src/app/api/analytics/trends/__tests__/route.test.ts` | 14 |
| **合计** | **215** |

Mock 基建复用说明：
- `auth/*` 沿用 `src/app/api/auth/__tests__/route.test.ts` 的 mock 风格（`@/lib/audit/logger`、`@/lib/rate-limit/limiter`、`@/lib/api-rate-limit` 直通）。
- `feedback/*` 沿用 `src/app/api/feedback/__tests__/route.test.ts` 的 `@/lib/db/feedback-storage` mock 风格。
- `performance/*`、`csrf/token` 走**真实实现**（HotDataCache / QueryOptimizer / csrf 中间件均为纯内存无外部依赖），以验证真实契约而非 mock 出来的假象。

---

## 四、实测命令与原始输出

### 4.1 逐目录跑（仅本任务新增路径）

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/app/api/auth/login src/app/api/auth/logout
 ✓ src/app/api/auth/logout/__tests__/route.test.ts (8 tests) 51ms
 ✓ src/app/api/auth/login/__tests__/route.test.ts (10 tests) 99ms
 Test Files  2 passed (2)
      Tests  18 passed (18)

$ npx vitest run src/app/api/csrf/token
 ✓ src/app/api/csrf/token/__tests__/route.test.ts (14 tests) 73ms
 Test Files  1 passed (1)
      Tests  14 passed (14)

$ npx vitest run src/app/api/performance/stats
 ✓ src/app/api/performance/stats/__tests__/route.test.ts (20 tests) 43ms
 Test Files  1 passed (1)
      Tests  20 passed (20)

$ npx vitest run src/app/api/performance/cache src/app/api/performance/queries
 ✓ src/app/api/performance/cache/__tests__/route.test.ts (18 tests) 65ms
 ✓ src/app/api/performance/queries/__tests__/route.test.ts (27 tests) 94ms
 Test Files  2 passed (2)
      Tests  45 passed (45)

$ npx vitest run src/app/api/performance/alerts
 ✓ src/app/api/performance/alerts/__tests__/route.test.ts (31 tests) 116ms
 Test Files  1 passed (1)
      Tests  31 passed (31)

$ npx vitest run "src/app/api/notifications/preferences"
 ✓ src/app/api/notifications/preferences/[userId]/__tests__/route.test.ts (22 tests) 72ms
 Test Files  1 passed (1)
      Tests  22 passed (22)

$ npx vitest run src/app/api/feedback/stats
 ✓ src/app/api/feedback/stats/__tests__/route.test.ts (12 tests) 302ms
 Test Files  1 passed (1)
      Tests  12 passed (12)

$ npx vitest run src/app/api/feedback/export
 ✓ src/app/api/feedback/export/__tests__/route.test.ts (14 tests) 114ms
 Test Files  1 passed (1)
      Tests  14 passed (14)

$ npx vitest run src/app/api/metrics
 ✓ src/app/api/metrics/__tests__/route.test.ts (16 tests) 38ms
 Test Files  1 passed (1)
      Tests  16 passed (16)

$ npx vitest run src/app/api/analytics
 ✓ src/app/api/analytics/overview/__tests__/route.test.ts (9 tests) 50ms
 ✓ src/app/api/analytics/trends/__tests__/route.test.ts (14 tests) 46ms
 Test Files  2 passed (2)
      Tests  23 passed (23)
```

### 4.2 回归（`src/app/api` 全量，未引入新红）

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/app/api
EXIT=0

 Test Files  44 passed (44)
      Tests  550 passed (550)
   Start at  10:35:38
   Duration  36.74s (environment 70%, setup 16%, import 7%, tests 5%, transform 2%, worker 1%)

Environment  jsdom was created 44 times · 60.14s total, 70% of tracked time
```

> 说明：本任务新增 13 个文件、215 个用例；改动前 `src/app/api` 聚合为 31 文件 / 335 用例全绿，改动后 44 文件 / 550 用例全绿。**没有把原本绿的跑红**。

---

## 五、发现的实现缺陷清单（未修改，交主管裁决）

### 🔴 D1（高）CSRF 双提交 token 不匹配 — 后续所有写请求会 403
- **位置**：`src/app/api/csrf/token/route.ts` + `src/lib/middleware/csrf.ts`
- **现象**：`getCSRFToken()` 对 **body** 与 **cookie** 分别调用了 `createSignedToken()`，生成的是**两个不同的明文 token**。
  而 `withCSRF()` 校验时要求 *cookie token 的明文部分 === header token 的明文部分*，否则返回 **403 `CSRF token mismatch`**。
- **影响**：前端从 `/api/csrf/token` 拿到 body token 放进 `X-CSRF-Token` 头，但浏览器带的是另一个 cookie token → 所有受 CSRF 保护的写请求恒定 403。
- **修复方向**：只生成一次 token，body 与 cookie 用同一个值（`createSignedToken()` 结果复用）。
- **当前测试**：`src/app/api/csrf/token/__tests__/route.test.ts` 中 `【已知缺陷】body token 与 cookie token 的明文部分不一致…` 一例按现状断言（`not.toBe`），并附注释指向本节。

### 🔴 D2（高）`POST /api/performance/queries` 的 `queryFn` 无法通过 JSON 传输
- **位置**：`src/app/api/performance/queries/route.ts`（POST 分支）
- **现象**：body 期望 `{ queryFn: Function, query: string }`，但 HTTP body 是 JSON，`JSON.stringify` 会**丢弃函数属性** → 服务端拿到的 `body.queryFn` 恒为 `undefined` → 恒走 400 `Missing queryFn or query`。
- **影响**：该 POST 端点在真实 HTTP 场景下**永远不可用**（200 分支不可达）。
- **修复方向**：改为传「查询标识/名称 + 参数」，由服务端查表拿到实际执行函数；或接受可序列化的 SQL 字符串 + 受控执行器。
- **当前测试**：`src/app/api/performance/queries/__tests__/route.test.ts` 中 `【已知缺陷】JSON body 无法携带函数…` 一例按现状断言。

### 🟡 D3（中）`GET /api/performance/queries` 的 `isN1` 默认值把过滤方向反了
- **位置**：`src/app/api/performance/queries/route.ts`
  ```ts
  isN1: searchParams.get('isN1') === 'true',
  ```
- **现象**：未传 `isN1` 时得到 `false`（**而非 `undefined`**），于是 `getQueryLogs` 里 `filter.isN1 !== undefined` 成立 → 强制只返回 `isN1 === false` 的日志，**所有 N+1 慢查询日志被静默丢弃**。
- **影响**：不传参数时看不到 N+1 查询告警，运维盲区。
- **修复方向**：未传该参数时应传 `undefined`，即
  `isN1: searchParams.has('isN1') ? searchParams.get('isN1') === 'true' : undefined`。
- **当前测试**：`src/app/api/performance/queries/__tests__/route.test.ts` 中 `isN1=notabool 应被当作 false 处理…` 一例按现状断言。

### 🟡 D4（中）`POST /api/performance/alerts` 缺少 `rule` 时抛 500 而非 400
- **位置**：`src/app/api/performance/alerts/route.ts`（`action === 'create'` 分支）
- **现象**：`rule.name` 直接解引用，`rule` 缺失时抛 `TypeError` → 被外层 catch → **500 `Internal server error`**。
- **影响**：客户端参数错误被误报为服务端故障，掩盖真实问题；同时**在服务端日志里留下无意义的 Error 堆栈**。
- **修复方向**：`if (!body.rule || typeof body.rule.name !== 'string') return 400 { success:false, error:'Missing rule' }`。
- **当前测试**：`src/app/api/performance/alerts/__tests__/route.test.ts` 中 `action=create 缺少 rule 字段应返回 500…` 一例按现状断言。

### 补充观察（不单列为缺陷）
- `GET /api/performance/stats` 的 `include=`（空串）会得到 `[""]`，不含 `all` → 返回**空 stats**。文档语义上"空 = 全部"更自然，但当前行为自洽（不报错），仅记录。
- `GET /api/performance/queries` 的 `minDuration=0` 因底层 `if (filter?.minDuration)` 为 falsy 而不生效；`limit` 也有 `> 0` 的下限。行为自洽，仅记录。
- `PUT /api/notifications/preferences/[userId]` 对 `digestFrequency` 无枚举校验（可写入 `'yearly'`），`timezone` 无格式/长度校验。属输入校验宽松，未修改，仅记录。

---

## 六、合规声明

- ✅ 只新增 `__tests__/route.test.ts` 文件，**未修改任何实现文件**
- ✅ 未执行 `git add` / `commit` / `stash` / `checkout --` / `reset`
- ✅ 未删除任何已有测试用例，未使用 `.skip`，未放宽断言来消绿
- ✅ 未跑全量 vitest / 全量 tsc（仅跑 `src/app/api` 聚合 + 本任务新增路径）
