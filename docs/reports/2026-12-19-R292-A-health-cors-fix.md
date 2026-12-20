# R292-A：数据库健康检查接口生产环境 CORS 误封 — 修复报告

日期：2026-12-19
范围：`src/app/api/database/health/route.ts` + 新增测试
性质：Bug 修复（生产环境跨域误封）

---

## 1. 根因

`src/app/api/database/health/route.ts` 原来的导出是：

```ts
export const GET = withCors(
  withRateLimit((request: Request) => GETHandler(request), { windowMs: 60000, maxRequests: 50 })
)
```

`withCors(handler)` **没有传 `origin`**，于是走 `src/middleware/cors.ts` 的
`DEFAULT_CORS_CONFIG.origin = ['http://localhost:3000', 'http://localhost:3001']`。

再看 `sanitizeConfigForEnv()`：生产环境（`NODE_ENV=production`）只有在
`origin` 里出现 `'*'` 时才会替换成生产白名单（`CORS_ALLOWED_ORIGINS`）。
本路由传的是数组 localhost，**不含 `*`** → 生产的最终 origin 列表仍然是
`['http://localhost:3000','http://localhost:3001']`。

结果：生产环境任何真实跨域来源（监控探针、外部看板、第三方前端）访问
`/api/database/health` 都会命中 `isOriginAllowed() === false` → 直接 403
`CORS_ERROR`，读不到健康数据。同时该路由也**没有导出 OPTIONS**，浏览器
预检直接失败。

仓库里其实已经备好了修复件（`src/middleware/cors.ts`）：
`corsPolicies.strict(allowedOrigins)` 与 `getEnvironmentOrigins()`
（生产读 `CORS_ALLOWED_ORIGINS`，开发/测试读 `CORS_DEV_ORIGINS` 或 localhost 列表），
只是这个路由没用上。

---

## 2. 修改文件与 diff 要点

### 2.1 `src/app/api/database/health/route.ts`（修改）

| 要点 | 说明 |
|---|---|
| 引入 `getEnvironmentOrigins` | `import { withCors, getEnvironmentOrigins } from '@/middleware/cors'` |
| `resolveAllowedOrigins()` | 调 `getEnvironmentOrigins()`；生产且白名单为空时 `logger.error` 提示 fail-closed |
| `productionCorsGuard()` | 生产环境的跨域门禁：带 Origin 且不在白名单 → 403 + **可诊断 body**（`reason` / `allowedOrigins` / `message`）+ `Vary: Origin` + `logger.warn` |
| `GET` 改为显式导出 | 用 `withCors(healthHandler, { origin: allowedOrigins, credentials: true, exposedHeaders: HEALTH_EXPOSED_HEADERS })` 包裹，等价于 `corsPolicies.strict(getEnvironmentOrigins())` 的 origin/credentials 策略（差别是这里套的是真实 handler，而不是 `NextResponse.next()`） |
| 新增 `OPTIONS` 导出 | 预检请求 → 204 + 完整 CORS 头（`Access-Control-Allow-Origin/Methods/Headers/Max-Age`、`Vary: Origin`） |
| 限流保留 | `withRateLimit(..., { windowMs: 60000, maxRequests: 50 })` 原样保留，顺序仍是「先 CORS 门禁 → 再限流 → 再业务」 |
| 限流头暴露 | `exposedHeaders` 显式包含 `X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset` / `Retry-After` |

行为契约（**重要**）：

- 生产 + 白名单内 Origin → 200，`access-control-allow-origin: <origin>`
- 生产 + 白名单外 Origin → 403，body 含 `error.reason = 'ORIGIN_NOT_ALLOWED'`
- 生产 + **未配置** `CORS_ALLOWED_ORIGINS` → fail-closed，带 Origin 的请求 403，
  `error.reason = 'CORS_ALLOWED_ORIGINS_NOT_CONFIGURED'`；同时打 `logger.error`
- 生产 + **无 Origin 头**（同源 / curl / 服务端探针）→ **不拦截**，正常 200
  （沿用 `isOriginAllowed()` 的既有契约：无 Origin 视为非跨域）
- 开发/测试 → localhost / `CORS_DEV_ORIGINS` 放行，非本地来源 403

### 2.2 `src/app/api/database/health/__tests__/cors-health.test.ts`（新增，16 条用例）

覆盖：

**生产（NODE_ENV=production，CORS_ALLOWED_ORIGINS=https://7zi.com,https://monitor.7zi.com）**
1. 白名单内 origin → 200 + `access-control-allow-origin`
2. 白名单内第二个 origin → 200 + 正确回显
3. 白名单外 origin → 403 + `error.type=CORS_ERROR` + `error.reason=ORIGIN_NOT_ALLOWED`
4. 403 响应**不含** `access-control-allow-origin`
5. 未配置白名单 → fail-closed 403 + `reason=CORS_ALLOWED_ORIGINS_NOT_CONFIGURED`
6. 未配置白名单时 body 带 `allowedOrigins: []` 与可读 message
7. **无 Origin 头 → 200**（记录实际契约：不拦截）
8. `X-RateLimit-Limit/Remaining/Reset` 仍存在，且 `access-control-expose-headers` 含 `X-RateLimit-Remaining`
9. 预检 OPTIONS → 204 + `access-control-allow-origin` + `access-control-allow-methods` 含 GET
10. 预检 OPTIONS 白名单外 origin → 403

**开发（NODE_ENV=development）**
11. `http://localhost:3000` → 放行 200 + 回显
12. `http://127.0.0.1:3000` → 放行 200 + 回显
13. `CORS_DEV_ORIGINS` 覆盖默认 localhost 列表（配的放行、未配的 403）
14. 开发环境非本地 origin → 403
15. 开发环境限流头仍暴露
16. 开发环境预检 OPTIONS → 204 + CORS 头

### 2.3 未改动

- `src/middleware/cors.ts` —— **完全未修改**（公共件，影响面大）
- `src/app/api/**` 下其它路由 —— 未修改
- 未触碰 `src/app/api/security/**`、`src/app/api/tenant/**`、`7zi-frontend/**`、
  `README.md`、`HEARTBEAT.md`、`docs/INDEX.md`、`tmp/**`
- 未执行任何 `git checkout/reset/clean/add/commit`（工作区他人未提交在制品原样保留）

---

## 3. 验证结果（真实输出）

### 3.1 新测试文件

```
$ npx vitest run src/app/api/database/health/__tests__/cors-health.test.ts

 RUN  v4.1.12 /root/.openclaw/workspace

 ✓ src/app/api/database/health/__tests__/cors-health.test.ts (16 tests) 127ms

 Test Files  1 passed (1)
      Tests  16 passed (16)
   Duration  3.21s
```
→ **exit 0，16/16 通过**

### 3.2 相关既有测试（数据库路由 + CORS 公共件）无回归

```
$ npx vitest run src/app/api/database src/middleware/__tests__/cors.test.ts

 ✓ src/app/api/database/health/route.test.ts (22 tests) 102ms
 ✓ src/app/api/database/health/__tests__/route.test.ts (29 tests) 591ms
 ✓ src/app/api/database/optimize/__tests__/route.test.ts (28 tests) 481ms
 ✓ src/app/api/database/health/__tests__/cors-health.test.ts (16 tests) 62ms
 ✓ src/middleware/__tests__/cors.test.ts (23 tests) 79ms
 ✓ src/app/api/database/optimize/route.test.ts (11 tests) 89ms
 ✓ src/app/api/database/optimize/__tests__/T960-get-admin-gate.test.ts (2 tests) 39ms

 Test Files  7 passed (7)
      Tests  131 passed (131)
```
→ **exit 0，131/131 通过**（含本次改动前既有的两个 health 测试文件，均未受影响）

### 3.3 TypeScript 类型检查

```
$ npx tsc --noEmit -p tsconfig.json
EXIT=0
```
→ **exit 0，无类型错误**

### 3.4 `src/app/api` 全量回归

```
$ npx vitest run src/app/api
 Test Files  16 failed | 202 passed (218)
      Tests  252 failed | 3389 passed (3641)
   Duration  262.45s
```

失败文件清单（全部与本次改动无关）：

```
src/app/api/__tests__/t739-misc-api.test.ts
src/app/api/admin/__tests__/t742-admin-rca-coverage.test.ts
src/app/api/analytics/__tests__/api.test.ts
src/app/api/auth/permissions/__tests__/T846-auth-permissions.test.ts
src/app/api/performance/alerts/route.t746-coverage.test.ts
src/app/api/projects/__tests__/route.test.ts
src/app/api/ratings/[id]/__tests__/t735-coverage.test.ts
src/app/api/revalidate/__tests__/route.test.ts
src/app/api/stream/health/route.test.ts
src/app/api/workflow/[id]/run/__tests__/t743-coverage.test.ts
src/app/api/workflow/[id]/stream/__tests__/t743-coverage.test.ts
src/app/api/workflow/[id]/versions/__tests__/t734-coverage.test.ts
```

**归因说明**：这 16 个失败文件中没有任何一个 import `src/app/api/database/health/route.ts`
（已用 grep 逐一核对：`grep -rn "database/health" src/app/api --include=*.test.ts` 除本目录外**零命中**）。
失败症状是各路由自身的鉴权/环境问题（例如 `t734-coverage.test.ts` 期望 404/500 实得 401，
即请求在进入业务 handler 前就被鉴权中间件拦掉），与 CORS 无关。
这些是**仓库既有的失败基线**（工作区当前有大量他人未提交在制品），非本次改动引入。

---

## 4. 已知风险 / 需主人裁决

1. **【需裁决】生产 `CORS_ALLOWED_ORIGINS` 是否已配置？**
   本次修复采用 fail-closed：生产环境若**没有**配置 `CORS_ALLOWED_ORIGINS`，
   任何带 `Origin` 头的跨域请求都会收到 403（`reason=CORS_ALLOWED_ORIGINS_NOT_CONFIGURED`），
   并在日志里打 `logger.error`。这是安全优先的设计，但如果生产环境**目前没有配**这个变量，
   上线后外部看板/探针会从「403 但原因不明」变成「403 且日志明确提示缺配置」——
   行为面没变宽，但需要主人在部署前确认 `.env.production` 里已写入正确的白名单
   （至少包含实际调用方 origin，如 `https://7zi.com`）。
   → **请主人确认生产 `CORS_ALLOWED_ORIGINS` 已配置；未配置则本路由对所有跨域来源关闭。**

2. **无 Origin 头不拦截**：服务端探针（curl / k8s httpGet / 监控 agent）通常不带 Origin，
   本次保持既有契约（放行）。若主人希望探针也必须带签名/来源标识，需要另加鉴权方案
   （本次未做，避免超出任务范围）。

3. **凭据模式**：`credentials: true` 与显式 origin 白名单组合是安全的（不回退 `*`）。
   若健康检查将来被第三方前端带 cookie 调用，需确认 origin 白名单已含该前端域名。

4. **限流仍是进程内内存计数**（`withRateLimit` 的 LRU store）：多副本部署下配额是
   **每副本各算各的**，实际总量 = 副本数 × 50/min。本次未改动限流实现，仅保留现状。

5. **未修改公共件**：`src/middleware/cors.ts` 一行未动。若未来有其它 API 路由存在同样
   的「未传 origin 导致生产只放行 localhost」问题，建议由主人指派一个独立任务
   统一收敛（本次只修了 health 一个路由，按任务约束不顺手改公共件）。

---

## 5. 改动文件清单

| 文件 | 状态 |
|---|---|
| `src/app/api/database/health/route.ts` | 修改 |
| `src/app/api/database/health/__tests__/cors-health.test.ts` | 新增（16 用例） |
| `docs/reports/2026-12-19-R292-A-health-cors-fix.md` | 新增（本报告） |
