# R317-A 后端 API 契约测试报告

- **任务**：R317-A —— 为后端 10 个「零测试」路由补契约测试
- **执行人**：R317-A 执行工程师（子代理）
- **日期**：2026-12-23
- **仓库**：`/root/.openclaw/workspace`（后端根仓，Next.js 16 + vitest 4.1.12）
- **产出**：10 个新增测试文件，共 **158** 条用例，**全部通过**
- **实现文件改动**：**0**（本轮只新增测试，未触碰任何实现文件）

---

## 1. 目标路由与覆盖结果

| # | 路由 | 方法 | 实现文件 | 新增测试文件 | 用例数 | 前 | 后 |
|---|------|------|----------|--------------|--------|----|----|
| 1 | `/api/auth/me` | GET | `src/app/api/auth/me/route.ts` | `src/app/api/auth/me/__tests__/route.test.ts` | 10 | 0 | 10 |
| 2 | `/api/auth/refresh` | POST | `src/app/api/auth/refresh/route.ts` | `src/app/api/auth/refresh/__tests__/route.test.ts` | 9 | 0 | 9 |
| 3 | `/api/auth/audit-logs` | GET | `src/app/api/auth/audit-logs/route.ts` | `src/app/api/auth/audit-logs/__tests__/route.test.ts` | 20 | 0 | 20 |
| 4 | `/api/audit/logs/[id]` | GET | `src/app/api/audit/logs/[id]/route.ts` | `src/app/api/audit/logs/[id]/__tests__/route.test.ts` | 10 | 0 | 10 |
| 5 | `/api/search/autocomplete` | GET | `src/app/api/search/autocomplete/route.ts` | `src/app/api/search/autocomplete/__tests__/route.test.ts` | 17 | 0 | 17 |
| 6 | `/api/search/history` | GET/POST/DELETE | `src/app/api/search/history/route.ts` | `src/app/api/search/history/__tests__/route.test.ts` | 24 | 0 | 24 |
| 7 | `/api/search/v2` | GET/POST | `src/app/api/search/v2/route.ts` | `src/app/api/search/v2/__tests__/route.test.ts` | 22 | 0 | 22 |
| 8 | `/api/export/async` | POST | `src/app/api/export/async/route.ts` | `src/app/api/export/async/__tests__/route.test.ts` | 17 | 0 | 17 |
| 9 | `/api/export/jobs/[jobId]` | GET/DELETE | `src/app/api/export/jobs/[jobId]/route.ts` | `src/app/api/export/jobs/[jobId]/__tests__/route.test.ts` | 14 | 0 | 14 |
| 10 | `/api/import/[taskId]` | GET/DELETE | `src/app/api/import/[taskId]/route.ts` | `src/app/api/import/[taskId]/__tests__/route.test.ts` | 15 | 0 | 15 |
| | | | | **合计** | **158** | **0** | **158** |

> 统计口径：`grep -c "^\s*it(" <file>` 统计 `it(...)` 用例数（不含 `describe`）；
> 与 vitest `--reporter=json` 的 `assertionResults` 计数逐文件一致。
> 汇总运行输出显示 `177 passed` —— 差额 19 条来自同前缀的既有文件
> `src/app/api/export/jobs/[jobId]/download/__tests__/route.test.ts`（19 条，含 2 条 `it.each` 展开）
> 被 vitest 一并收集（同一次运行内共 11 个 test file）。单跑 `src/app/api/export/jobs/[jobId]`
> 时也会多带该文件（输出 `2 passed` / `33 passed`）。

---

## 2. 覆盖审计脚本复核

任务前这 10 个路由在 `scripts/audit-api-test-coverage.mjs` 的零测试清单中；本轮后已全部消失。

```bash
cd /root/.openclaw/workspace && node scripts/audit-api-test-coverage.mjs
```

原始输出（节选）：

```
API 路由契约测试覆盖审计：/root/.openclaw/workspace
总计 196 个路由｜已覆盖 174｜零测试 22（覆盖率 88.8%）
  · 后端根仓（src/app/api）：138 个路由，已覆盖 116，零测试 22
  · 前端子应用（7zi-frontend/src/app/api）：58 个路由，已覆盖 58，零测试 0
零测试路由清单（按子树分组）：
  [后端根仓 src/app/api]
    - a2a/ （3）
    - issues/ （4）
    - performance/ （2）
    - rca/ （3）
    - reports/ （3）
    - v2/ （6）
    - workflow/ （1）
```

复核（R317-A 的 10 个目标路由均已不在零测试清单）：

```bash
cd /root/.openclaw/workspace && node scripts/audit-api-test-coverage.mjs 2>&1 \
  | grep -E "auth/me|auth/refresh|auth/audit-logs|audit/logs/\[id\]|search/autocomplete|search/history|search/v2|export/async|export/jobs|import/\[taskId\]"
# → （10 个目标路由均已不在零测试清单）
```

---

## 3. 实测命令 + 原始输出节选

### 3.1 汇总运行（10 个目标目录）

```bash
cd /root/.openclaw/workspace && npx vitest run \
  src/app/api/auth/me \
  src/app/api/auth/refresh \
  src/app/api/auth/audit-logs \
  "src/app/api/audit/logs/[id]" \
  src/app/api/search/autocomplete \
  src/app/api/search/history \
  src/app/api/search/v2 \
  src/app/api/export/async \
  "src/app/api/export/jobs/[jobId]" \
  "src/app/api/import/[taskId]" \
  --reporter=dot
```

原始输出（尾部）：

```
 Test Files  11 passed (11)
      Tests  177 passed (177)
   Start at  22:40:43
   Duration  15.26s (transform 3.26s, setup 8.12s, import 3.56s, tests 1.23s, environment 23.00s)
```

> stderr 中的 `Autocomplete API error: Error: engine down` / `获取导入任务失败: Error: store down`
> 等行是**用例刻意触发的异常分支**的真实日志（路由内部 `logger.error` / `console.error` 输出），不是失败。

### 3.2 逐文件单跑

```bash
cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/me --reporter=dot
#  Test Files  1 passed (1)
#       Tests  10 passed (10)

cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/refresh --reporter=dot
#  Test Files  1 passed (1)
#       Tests  9 passed (9)

cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/audit-logs --reporter=dot
#  Test Files  1 passed (1)
#       Tests  20 passed (20)

cd /root/.openclaw/workspace && npx vitest run "src/app/api/audit/logs/[id]" --reporter=dot
#  Test Files  1 passed (1)
#       Tests  10 passed (10)

cd /root/.openclaw/workspace && npx vitest run src/app/api/search/autocomplete --reporter=dot
#  Test Files  1 passed (1)
#       Tests  17 passed (17)

cd /root/.openclaw/workspace && npx vitest run src/app/api/search/history --reporter=dot
#  Test Files  1 passed (1)
#       Tests  24 passed (24)

cd /root/.openclaw/workspace && npx vitest run src/app/api/search/v2 --reporter=dot
#  Test Files  1 passed (1)
#       Tests  22 passed (22)

cd /root/.openclaw/workspace && npx vitest run src/app/api/export/async --reporter=dot
#  Test Files  1 passed (1)
#       Tests  17 passed (17)

cd /root/.openclaw/workspace && npx vitest run "src/app/api/export/jobs/[jobId]" --reporter=dot
#  Test Files  2 passed (2)
#       Tests  33 passed (33)      ← 14（本轮新增）+ 19（既有 download 子路由测试文件）

cd /root/.openclaw/workspace && npx vitest run "src/app/api/import/[taskId]" --reporter=dot
#  Test Files  1 passed (1)
#       Tests  15 passed (15)
```

### 3.3 类型检查（路径限定）

```bash
cd /root/.openclaw/workspace && cat > tsconfig.r317a.tmp.json <<'EOF'
{
  "compilerOptions": {
    "target": "ES2018", "lib": ["dom", "dom.iterable", "esnext"], "allowJs": true,
    "skipLibCheck": true, "strict": true, "noEmit": true, "esModuleInterop": true,
    "module": "esnext", "moduleResolution": "bundler", "resolveJsonModule": true,
    "isolatedModules": true, "jsx": "react-jsx", "types": ["vitest/globals"],
    "paths": { "@/*": ["./src/*"] }, "baseUrl": "."
  },
  "include": [
    "src/vitest.d.ts",
    "src/app/api/auth/me/__tests__/route.test.ts",
    "src/app/api/auth/refresh/__tests__/route.test.ts",
    "src/app/api/auth/audit-logs/__tests__/route.test.ts",
    "src/app/api/audit/logs/[id]/__tests__/route.test.ts",
    "src/app/api/search/autocomplete/__tests__/route.test.ts",
    "src/app/api/search/history/__tests__/route.test.ts",
    "src/app/api/search/v2/__tests__/route.test.ts",
    "src/app/api/export/async/__tests__/route.test.ts",
    "src/app/api/export/jobs/[jobId]/__tests__/route.test.ts",
    "src/app/api/import/[taskId]/__tests__/route.test.ts"
  ]
}
EOF
npx tsc -p tsconfig.r317a.tmp.json
# → 无输出（0 error）
rm -f tsconfig.r317a.tmp.json
```

**类型检查通过，0 error。** 临时 tsconfig 已删除；未使用 `@ts-ignore` / `@ts-nocheck` / `any` 掩盖类型问题
（唯一一处 `unknown[]` 出现在 `vi.hoisted` mock 的参数转发签名上，是 mock 边界的必要写法，不是对被测类型的逃逸）。

---

## 4. 契约要点（以实现为准，逐路由核对）

| 路由 | 鉴权口径 | 参数校验 | 成功响应形状 | 错误码分布 |
|------|----------|----------|--------------|-----------|
| `/api/auth/me` | `withProtectedSecurity` + `withUserAuth`（Bearer，token≥10 位） | 无入参 | `{ success, data: { user } }`，剥离 `password` | 401 / 404（用户不存在或 `status=deleted`）/ 500 |
| `/api/auth/refresh` | 无内建鉴权（靠 refreshToken 自身验签） | 缺 `refreshToken` → 400；长度<10 → 400 | `{ success, data: { token, refreshToken, expiresAt } }` + cookie | 400 / 401（验签失败或服务拒绝）/ 500 |
| `/api/auth/audit-logs` | `verify(token)` + 管理员判定（`access:audit_log` / `admin:*` / `*:*` / `role=admin`） | `result`/`export`/枚举/日期非法 → 400；limit 1..1000，offset ≥0 | `{ logs, total, stats? }`；export 时为附件响应 | 400 / 401 / 403 / 500 |
| `/api/audit/logs/[id]` | `requireAuditAdmin`（Bearer + verify + 管理员） | id 为空 → 400 | 直接返回日志对象（**不包** `success/data`） | 400 / 401 / 403 / 404 / 500 |
| `/api/search/autocomplete` | `requireBearerAuth` | target 白名单回落 all；limit 1..100 | `{ suggestions, query, count, hasMore }` | 401 / 500 |
| `/api/search/history` | `requireBearerAuth`（GET/POST/DELETE 三方法各自校验） | POST `query` 必填字符串 → 400；GET type/target 白名单回落 | `{ success, data: { entries, type, limit, total } }` 等 | 400 / 401 / 500 |
| `/api/search/v2` | `requireBearerAuth` | limit 1..1000，offset 0..1000，engine 白名单回落 fuse，fuzzyThreshold 钳制 [0,1] | `{ success, data: { results, pagination, statistics, query, filters, sort, engine } }` | 401 / 500 |
| `/api/export/async` | `authMiddleware`（Bearer，token≥10 位） | 缺 format/filename → 400；format 白名单 csv/json/xlsx/excel | `{ success, jobId, status, requestId, message, expiresAt, rowCount, degraded, ... }` | 400 / 401 / 500 |
| `/api/export/jobs/[jobId]` | `authMiddleware` | jobId 为空 → 400 | `{ success, jobId, status, requestId, message, progress, resultUrl, expiresAt }` | 400 / 401 / 404 / 500 |
| `/api/import/[taskId]` | `requireBearerAuth` | 无独立校验（空 id → 404/400 由服务层语义决定） | `{ success, task, progress }` | 400 / 401 / 404 / 500 |

**统一 mock 边界约定**（保证断言检验的是路由行为，而不是 mock 自身）：

- 鉴权链路的**真实判定逻辑**在测试内按 `src/lib/auth/middleware-rbac.ts` / `src/middleware/auth.ts` /
  `src/lib/auth/require-bearer.ts` / `src/lib/audit/route-guards.ts` 复刻，只替换最底层的
  `authenticateToken` / `verify` / `getUserById` 等 IO 边界。
- **注意**：全局 setup（`src/test/vi-mocks.ts`）把 `middleware-rbac` 的 `withUserAuth` 换成了「无脑放行」桩，
  直接用会使 401 分支退化成自证。因此 `/api/auth/me` 的测试文件显式 `vi.mock('@/lib/auth/middleware')`
  复刻真实语义。
- `AuditEventType` / `AuditSeverity` 枚举**保留真实实现**（`importOriginal` 展开），避免手写子集把合法枚举值判成非法。
- `/api/export/async` 使用 `src/app/api/export/__tests__/helpers/fake-task-db.ts` 的**真实 better-sqlite3 内存库**，
  让 SQL 的 WHERE / ORDER BY / LIMIT 真的被 SQLite 执行。

---

## 5. 待裁决缺陷清单

以下均为**实现侧疑似缺陷**，本轮未修改任何实现文件；测试以「断言当前实际行为 + 注释说明该行为可疑」的方式锁定现状。

### D1 —— `/api/auth/audit-logs` 的 `total` 是本页条数，不是命中总条数（分页语义失效）

- **严重度**：中
- **位置**：`src/app/api/auth/audit-logs/route.ts`（`total: logs.length`）
- **现象**：`queryAuditLogs` 已被 `limit` 截断，`total` 却取截断后的 `logs.length`，
  前端无法据此算出总页数 / 总条数。例：命中 3 条、`limit=1` 时 `total === 1`。
- **锁定用例**：`src/app/api/auth/audit-logs/__tests__/route.test.ts`
  → `【可疑行为】total 取的是本页条数而非命中总条数（limit=1 时 total=1）`
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/audit-logs --reporter=dot
  ```
  原始输出：
  ```
   Test Files  1 passed (1)
        Tests  20 passed (20)
  ```
- **建议裁决方向**：让 `queryAuditLogs` 额外返回命中总数，或把 `total` 语义改名为 `returned`；
  若确认当前语义为「本页条数」，建议在响应里补 `hasMore` / `offset` 以便前端分页。

### D2 —— `/api/auth/audit-logs` 的 export 路径静默丢弃 `eventTypes` / `severity` / `result` 过滤条件

- **严重度**：中
- **位置**：`src/app/api/auth/audit-logs/route.ts` → `exportAuditLogs({ format, startDate, endDate, userId, agentId })`
- **现象**：这三个过滤参数只在非 export 分支传给 `queryAuditLogs`；走 export 时完全不生效，
  导出结果是「全量」而非用户请求的过滤结果，且**响应中无任何提示**。
  下游 `src/lib/auth/audit-logger.ts:498` 的 `exportAuditLogs` 签名本身也不接受这三个参数
  （内部固定 `limit: 10000`）。
- **锁定用例**：`src/app/api/auth/audit-logs/__tests__/route.test.ts`
  → `【可疑行为】export 路径丢弃 eventTypes/severity/result 过滤条件`
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/audit-logs --reporter=dot
  ```
  原始输出同上（20 passed）。
- **建议裁决方向**：扩展 `exportAuditLogs` 参数以透传过滤条件；或对 export 分支显式拒绝带过滤参数的请求（400）。

### D3 —— `/api/auth/me` 在 RBAC 权限上下文查询失败时返回 500（而非降级为 200）

- **严重度**：低
- **位置**：`src/lib/auth/middleware-rbac.ts`（`getUserPermissionContext` 抛错 → `withUserAuth` catch 分支）
- **现象**：RBAC 上下文只是「增强信息」，但其查询失败会让整个 `/api/auth/me` 变成 500，
  用户即使 token 有效也拿不到自己的资料。`withUserAuth` 的 catch 分支按错误消息里是否含
  `token/auth/JWT/signature` 关键词决定 401 还是 500 —— RBAC 存储故障落到 500 分支。
- **锁定用例**：`src/app/api/auth/me/__tests__/route.test.ts`
  → `RBAC 权限上下文查询抛错 → 500（withUserAuth 未捕获异常分支）`
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run src/app/api/auth/me --reporter=dot
  ```
  原始输出：
  ```
   Test Files  1 passed (1)
        Tests  10 passed (10)
  ```
- **建议裁决方向**：RBAC 上下文获取失败时降级为 `permissionContext: undefined` 继续放行，
  仅在真正鉴权失败时 401。

### D4 —— `/api/import/[taskId]` 未对空 `taskId` 做显式校验

- **严重度**：低
- **位置**：`src/app/api/import/[taskId]/route.ts`
- **现象**：GET 侧空 id 会落到 `getTask('')` → undefined → 404；DELETE 侧空 id 会落到
  `cancelTask('')` → false → 400。同族路由 `/api/export/jobs/[jobId]` 与 `/api/audit/logs/[id]`
  都有显式的「缺少参数」400 分支，此处口径不一致。
- **锁定用例**：
  - `src/app/api/import/[taskId]/__tests__/route.test.ts`
    → `空 taskId → 视为不存在 → 404（路由未单独判空）`
    → `空 taskId → cancelTask 收到空串，返回 false → 400`
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run "src/app/api/import/[taskId]" --reporter=dot
  ```
  原始输出：
  ```
   Test Files  1 passed (1)
        Tests  15 passed (15)
  ```
- **建议裁决方向**：与同族路由对齐，GET/DELETE 都补 `if (!taskId) → 400 { error: '缺少 taskId 参数' }`。

### D5 —— `/api/search/autocomplete` 的 `hasMore` 判定为「切片前长度 > 切片后长度」

- **严重度**：低（信息）
- **位置**：`src/app/api/search/autocomplete/route.ts`
- **现象**：`hasMore` 由「引擎返回条数 > 截断后条数」推导，因此当引擎恰好返回 `limit` 条时
  `hasMore === false`（前端会以为没有更多）。这取决于引擎是否多返回一条作探测，语义偏弱。
- **锁定用例**：`src/app/api/search/autocomplete/__tests__/route.test.ts`
  → `hasMore 依据切片前后的长度差（引擎恰好返回 limit 条时为 false）`
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run src/app/api/search/autocomplete --reporter=dot
  ```
  原始输出：
  ```
   Test Files  1 passed (1)
        Tests  17 passed (17)
  ```
- **建议裁决方向**：让引擎固定多取一条做探测，或改为 `hasMore = 原始长度 >= limit`。

### D6 —— `/api/search/v2` 的 GET 与 POST 在 `engine` 校验上口径不一致

- **严重度**：低
- **位置**：`src/app/api/search/v2/route.ts`
- **现象**：GET 分支对 `engine` 做白名单校验（非法值回落 `fuse` 并 warn）；POST 分支直接
  `body.engine || 'fuse'` 透传，**不做白名单校验**，非法 engine 会被原样传给搜索管理器。
- **锁定用例**：`src/app/api/search/v2/__tests__/route.test.ts`
  → `非法 engine → 回落 fuse（不 400）`（GET 侧）
  → `body 完整 → 200，参数按 body 透传`（POST 侧 `engine: 'memory'`）
  （POST 侧非法 engine 当前无专门用例，因实现就是「透传」；差异在此披露）
- **复现命令**：
  ```bash
  cd /root/.openclaw/workspace && npx vitest run src/app/api/search/v2 --reporter=dot
  ```
  原始输出：
  ```
   Test Files  1 passed (1)
        Tests  22 passed (22)
  ```
- **建议裁决方向**：POST 分支补齐与 GET 一致的白名单回落。

---

## 5.1 同族回归（本轮触及子树整体跑）

为确认新增 mock 未污染同目录既有测试，对本轮覆盖到的 5 个子树整体跑了一遍：

```bash
cd /root/.openclaw/workspace && npx vitest run src/app/api/auth src/app/api/audit \
  src/app/api/search src/app/api/export src/app/api/import --reporter=dot
```

原始输出：

```
 Test Files  44 passed (44)
      Tests  853 passed (853)
```

**全部通过**，既有测试未受影响。

---

## 6. 纪律遵守说明

- **未修改任何实现文件**：`git status` 中本轮新增的 10 个 `??` 目录全部是 `__tests__/` 下的新测试文件。
- **未执行** `git add` / `commit` / `stash` / `reset` / `checkout --`（提交由主管统一做）。
- **未触碰独占范围以外的文件**：本轮未改动 `src/app/api/projects/**`、`src/lib/projects/**`、
  `docs/API-ENDPOINTS.md`、`7zi-frontend/**`、`scripts/**`、`CHANGELOG.md`、`docs/INDEX.md`。
- **未跑全量 vitest**：所有运行均为路径限定（单目录或本任务 10 个目录）。
- **未跑全仓 `tsc --noEmit`**：使用路径限定的临时 tsconfig（已删除）。
- **无放宽断言**：所有失败分支都断言了具体状态码与响应体字段；未使用 `@ts-ignore` / `@ts-nocheck` / `any`。
- **未删改任何既有用例**：本轮全部为新增文件，与既有测试无交集。

---

## 7. 报告路径

`/root/.openclaw/workspace/docs/reports/2026-12-23-R317-A-backend-api-contract-tests.md`
