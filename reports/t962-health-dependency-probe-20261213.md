# T962 健康检查依赖探针（DB / Redis）

> 日期：2026-12-13
> 范围：`src/lib/monitoring/health.ts`、`src/lib/monitoring/dependency-health.ts`（新增）、`src/app/api/health/detailed/__tests__/T962-dependency-probe.test.ts`（新增）、`src/lib/monitoring/index.ts`
> 依据：`reports/e3-observability-20261213.md` §2 / 缺口 L3 —— 「根仓 `/api/health` 只查内存 + Node 版本，不查 DB/Redis 连接，DB 挂了健康检查仍绿」

---

## 1. 结论表

| 项 | 结论 |
| --- | --- |
| 仓库是否有 DB 客户端 | **有**。`better-sqlite3`，封装在 `src/lib/db/connection.ts`（`getDatabase()`）。`prisma/schema.prisma` 存在但**无 prisma 依赖**，属历史遗留，不使用 |
| 仓库是否有 Redis 客户端 | **有**。`ioredis`，封装在 `src/lib/redis/client.ts`（`getRedisClient()`）。与 T956 报告一致：`redis` 包是未使用候选，真实客户端是 `ioredis` |
| 是否新引入依赖 | **否**。`package.json` / `pnpm-lock.yaml` 未改动 |
| 是否硬编码连接信息 | **否**。全部读 `process.env`；源码中无任何 host/port/连接串/密码字面量 |
| 未配置时的行为 | `not_configured`（**不判定**），**不**计入失败、不拉红顶层 status |
| 探测超时 | 默认 2000ms，可配 `HEALTH_PROBE_TIMEOUT_MS`（上限 10000ms） |
| 探测失败是否拖垮健康检查 | **否**。全部 catch 成 `down` + 脱敏分类；`checkDependencies()` 本身再包一层 catch |
| 响应是否泄露敏感信息 | **否**。只输出 `status` / `latencyMs` / 枚举型 `error` / 枚举型 `reason` |
| 新增测试 | `T962-dependency-probe.test.ts`，**38 例**（要求 ≥20） |
| 定向测试连续两遍 | **全绿**（78 passed × 2，含既有 detailed/route/health 用例） |
| `tsc --noEmit` | **0 error**（基线同为 0） |
| 既有测试回归 | 无回归。`src/app/api/stream/health/route.test.ts` 有 2 例失败，经 `git show HEAD:` 对比确认**为改动前既有失败**，与本轮无关 |

---

## 2. 改前 / 改后对比

### 2.1 响应结构差异

改前（`GET /api/health/detailed`，需 JWT）：

```json
{
  "status": "ok",
  "timestamp": "...",
  "version": "...",
  "uptime": 123,
  "environment": "production",
  "checks": {
    "githubApi":    { "status": "ok", "latency": 12 },
    "emailService": { "status": "ok", "latency": 30, "message": "..." }
  }
}
```

改后（**新增** `dependencies` 维度，既有字段一个不少、一个不改）：

```json
{
  "status": "ok",
  "timestamp": "...",
  "version": "...",
  "uptime": 123,
  "environment": "production",
  "checks": { "...": "同上，语义不变" },
  "dependencies": {
    "status": "degraded",
    "checks": {
      "database": { "status": "up", "latencyMs": 1 },
      "redis":    { "status": "not_configured", "latencyMs": 0, "reason": "env_missing" }
    }
  }
}
```

| 维度 | 改前 | 改后 |
| --- | --- | --- |
| 顶层字段数 | 6 | 7（+`dependencies`） |
| `checks` 子项数 | 2（githubApi、emailService） | 2（**不变**） |
| 依赖维度数 | 0 | **2**（database、redis） |
| 单依赖输出字段 | — | `status` / `latencyMs` / 可选 `error` / 可选 `reason` |
| 依赖维度整体状态 | — | `healthy` / `degraded` / `unhealthy` |

### 2.2 状态映射表

**依赖维度（`dependencies.status`）**

| database | redis | dependencies.status |
| --- | --- | --- |
| up | up | `healthy` |
| up | not_configured | `degraded` |
| not_configured | not_configured | `degraded` |
| not_configured | up | `degraded` |
| **down** | 任意 | **`unhealthy`** |
| 任意 | **down** | **`unhealthy`** |

**顶层 `status`（`HealthStatus.status` ∈ `ok` / `degraded` / `error`）**

| 条件 | 顶层 status | HTTP |
| --- | --- | --- |
| 依赖无 down，且既有 checks 全 ok | `ok` | 200 |
| 依赖无 down，且既有 checks 部分失败 | `degraded`（既有语义不变） | 200 |
| 依赖无 down，且既有 checks 全失败 | `error`（既有语义不变） | 503 |
| **任一依赖 down** | **`error`（强制升级）** | **503** |
| 依赖 `not_configured` | **不影响顶层**（保持既有判定） | 不变 |

### 2.3 响应契约（类型）

```ts
export type DependencyStatus = 'up' | 'down' | 'not_configured'
export type DependencyOverallStatus = 'healthy' | 'degraded' | 'unhealthy'

export interface DependencyCheck {
  status: DependencyStatus
  latencyMs: number
  error?: string    // 脱敏后的枚举分类
  reason?: string   // 仅 not_configured 时的枚举原因
}

export interface DependencyReport {
  checks: Record<string, DependencyCheck>
  status: DependencyOverallStatus
}

export interface HealthStatus {
  status: 'ok' | 'degraded' | 'error'
  timestamp: string
  version: string
  uptime: number
  environment: string
  checks?: Record<string, CheckResult>   // 既有，语义不变
  dependencies?: DependencyReport          // 新增，可选 → 响应结构向后兼容
}
```

---

## 3. 状态判定规则说明

规则写在 `src/lib/monitoring/dependency-health.ts` 文件头与 `detailedHealthCheck()` 内注释中：

1. **依赖维度**
   - 任一依赖 `down` → `unhealthy`
   - 无 down 但存在 `not_configured` → `degraded`
   - 全 `up` → `healthy`

2. **顶层 status（只增不减）**
   - 任一依赖 `down` → 顶层强制 `error`（HTTP 503）——**这是本轮的核心目标**：DB/Redis 真挂了，健康检查不再报绿
   - 依赖 `not_configured` → **只**在依赖维度记 `degraded`，顶层保持原判定
     - 理由：线上大量实例根本没部署 Redis。若把它算进顶层，`/api/health/ready` 的 `ready` 会永远为 false、K8s 会把 Pod 摘掉 —— 这是比假绿更严重的事故
   - 依赖探测整体抛错（理论上不该发生）→ 降级为 `not_configured` + `reason: 'probe_failed'`，**绝不**拖垮整个健康检查

3. **`not_configured` 的触发条件（全部视为「不判定」）**
   - `HEALTH_PROBE_DB=false` / `HEALTH_PROBE_REDIS=false`（显式关闭探测）
   - 测试环境（`NODE_ENV=test`）未显式 `=true`（避免测试进程真的开 SQLite / 连 Redis）
   - Redis：`REDIS_URL` 与 `REDIS_HOST` 都未配置 → `reason: 'env_missing'`
   - 客户端模块加载不了（`ERR_MODULE_NOT_FOUND` / 原生 binding 缺失）→ `reason: 'client_unavailable'`
     - 对应「仓库没有该客户端时不做判定」的退化路径

4. **`down` 的触发条件**
   - DB：`SELECT 1` 查询抛错 / 打开数据库失败（目录不可写、文件损坏等）
   - Redis：PING 抛错 / 超时 / 客户端构造失败

---

## 4. 脱敏策略说明

**核心原则：健康检查响应里绝不出现原始错误消息。**

原始错误消息的危险示例：
- better-sqlite3：`SQLITE_CANTOPEN: unable to open database file /srv/app/data/app.sqlite`
- ioredis：`NOAUTH Authentication required for user default on redis://:supersecret@10.0.0.5:6379`
- 连接错误：`connect ECONNREFUSED 127.0.0.1:6379`（泄露内网拓扑）

**实现**：`classifyDependencyError()`（导出，可单测）把任意错误压成**固定枚举**，只读 `error.code` / `error.name` / `error.message` 的**关键词**，绝不回传 message 原文：

| 分类标签 | 触发条件 |
| --- | --- |
| `timeout` | `ETIMEDOUT` / `AbortError` / `TimeoutError` / message 含 "timed out" |
| `connection_refused` | `ECONNREFUSED` |
| `connection_reset` | `ECONNRESET` / `EPIPE` |
| `dns_resolution_failed` | `ENOTFOUND` / `EAI_AGAIN` |
| `network_unreachable` | `EHOSTUNREACH` / `ENETUNREACH` |
| `auth_failed` | `NOAUTH` / `WRONGPASS` / `ERRAUTH` |
| `database_unavailable` | `SQLITE_CANTOPEN` |
| `database_corrupt` | `SQLITE_CORRUPT` / `SQLITE_NOTADB` |
| `database_locked` | `SQLITE_BUSY` / `SQLITE_LOCKED` |
| `not_configured` | message 含 "not configured" |
| `unknown_error` | 兜底 |

**测试保障**（`T962-dependency-probe.test.ts`）：
- `DB 连接串/密码/主机名不会出现在响应里` —— 断言 `JSON.stringify(result)` 不含 `hunter2` / `/srv/secret` / `password`
- `Redis 连接串/密码不会出现在响应里` —— 断言不含 `supersecret` / `10.0.0.5` / `redis://`
- `error 字段只允许出现脱敏后的分类标签` —— 断言 `error` 匹配 `/^[a-z_]+$/`（不含路径/端口/大写）
- `not_configured 的依赖不携带 error 字段` —— 避免被误读为故障

**日志侧**：脱敏只作用于 HTTP 响应体。详细堆栈仍由既有 `logger` 机制记录在服务端日志里（不随响应外泄）。

---

## 5. 怪癖 / 值得注意的地方

1. **DB 是 SQLite（better-sqlite3），不是网络数据库**
   「DB 挂了」在本仓的具体形态不是「连接超时」，而是：文件被删/被移走、目录不可写、文件损坏、库被独占锁住。`src/lib/db/connection.ts` 自带损坏自愈（`DATABASE_AUTO_REPAIR`），会隔离损坏文件并重建空库 —— 也就是说**损坏场景下 `getDatabase()` 可能自愈成功，探测就报 up**。这是既有设计，本轮未改；本轮能捕获的是「自愈也失败」的情况（目录只读等）。

2. **better-sqlite3 的 `query` 是同步的**
   `getDatabase().query('SELECT 1')` 同步返回。要让它能被超时机制抓住，实现里写成 `await connection.query(...)` —— `await` 一个非 Promise 值等价于直接取值，但保留了「若将来换成异步驱动也能被超时抓住」的兼容性。

3. **探测 DB 会触发首次连接初始化**
   `getDatabase()` 在首次调用时会打开文件并做 `quick_check` + `BEGIN IMMEDIATE/ROLLBACK` 写探针。所以健康检查对 DB 有「首次访问副作用」。这在真实部署里是可接受的（连接本来就会被业务建），但在 CI 里会造成 `/tmp/7zi-database.sqlite` 被创建 —— 因此**测试环境默认关闭探测**，必须显式 `HEALTH_PROBE_DB=true` 才生效。

4. **Redis 客户端是单例**
   `getRedisClient()` 返回进程级单例。探测复用它，**不新建连接**，也就不会给 Redis 额外增加连接数。但它会在 Redis 挂了时给单例挂上 `error` 事件日志（既有 `client.on('error')` 行为），健康检查频繁调用会放大这类日志 —— 已由 2s 超时 + 客户端自身 `retryStrategy` 缓解。

5. **`ioredis` 客户端未连接时 `ping()` 会挂起**
   `enableReadyCheck: true` 下，未 ready 的客户端 `ping()` 不会立刻 reject，而是等到连上或超时。这正是「探测必须带自己的超时」的原因 —— 依赖 ioredis 自身的 `maxRetriesPerRequest: 3` 不够（它只管命令重试，不管首连挂起）。

6. **`/api/health/ready` 复用 `detailedHealthCheck()`**
   所以 DB/Redis down 会让 ready 返回 503 —— 这正是我们要的（readiness 应当在 DB 挂时摘流量）。而 `not_configured` 不会影响 ready，符合「未配置 = 不判定」。

7. **`/api/stream/health`（SSE）也复用 `detailedHealthCheck()`**
   它只取 `status` / `checks` / `uptime` 三个字段，不会把 `dependencies` 推给 SSE 客户端 —— 无需改动。

8. **`/api/health`（公开轻量探活）本轮未动**
   它是 T958 的在制品（`src/app/api/health/route.ts`），且公开无鉴权。**故意不把依赖探针塞进去**：公开端点暴露 DB/Redis 状态等于给攻击者做服务拓扑探测（哪个依赖挂了、连的是什么类型）。依赖状态留在需 JWT 的 `/api/health/detailed`。

---

## 6. 未覆盖 / 后续可做

1. **未加 Prometheus 指标**
   `src/lib/monitoring/prometheus.ts` 尚未导出 `dependency_up` / `dependency_latency` 之类指标。目前只能在 detailed JSON 里看到。属于后续项，不在本轮范围（`src/lib/monitoring/` 下虽在范围内，但会牵动既有指标基线与阈值，另开一轮更稳）。

2. **未做「连续 N 次 down 才判 unhealthy」的抖动抑制**
   当前是单次探测即定生死。DB 短暂锁（`SQLITE_BUSY`）会立刻把健康检查打成 503。生产上建议加个失败计数窗口。**未做是因为它会引入状态机**，需要跨请求共享内存状态，与「无状态、可横向扩展」有张力。

3. **未探测其他依赖**
   仓库里还有 `bull` 队列（Redis 后端）、`@upstash/redis`（配置中心可选后端）、Sentry 等。本轮只做任务书指定的 DB + Redis 两项。

4. **未做数据库迁移状态检查**
   `src/lib/db/migrations.ts` 有 `getDatabaseHealth()`（含 `needsMigration`），本轮没接 —— 它会做较重的 IO，且返回的是「建议」而非「故障」，语义上不适合塞进 status 判定。

5. **`not_configured` 的 `reason` 字段未纳入顶层 status**
   只在依赖维度体现。如果运维希望「未配置」也能告警，需要在告警侧按 `dependencies.status === 'degraded'` 判断。

---

## 7. 合规声明

| 铁律 | 遵守情况 |
| --- | --- |
| 禁止 `git add` / `commit` / `push` / `reset` / `clean` / `stash` / `revert` | ✅ 全程未执行任何 git 写操作（仅 `git show HEAD:` / `git diff` / `git status` 只读命令） |
| 禁止新增 `any` / `@ts-ignore` / `@ts-expect-error` | ✅ `grep` 校验为 0 命中 |
| 禁止硬编码 DB/Redis 地址、连接串、密码 | ✅ 全部 `process.env`；未配置 → `not_configured`，不判失败 |
| 禁止真连数据库 / 真连 Redis | ✅ 测试全程 mock `@/lib/db/connection` 与 `@/lib/redis/client`；测试环境默认关闭探测 |
| 实现必须有超时且失败不拖垮健康检查 | ✅ 默认 2000ms（`HEALTH_PROBE_TIMEOUT_MS` 可配，上限 10000ms）；双层 catch |
| 禁止跑全量 `vitest` | ✅ 仅跑本路定向文件（health 目录 + monitoring health.test + T958 用例） |
| `tsc` 必须带 `NODE_OPTIONS=--max-old-space-size=4096` | ✅ 是，且 **0 error**（基线 0） |
| 禁止 `sleep`，用 fake timers | ✅ 用 `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()` |
| 禁止响应泄露连接串/密码/主机名 | ✅ 仅输出枚举分类；3 条专项断言覆盖 |
| 不改断言迎合实现 | ✅ 断言基于既有 `CheckResult` / `HealthStatus` 类型契约；实现侧为适配断言做了 2 处修正（DB 错误分类增加 `SQLITE_CANTOPEN` 消息匹配、`query` 加 `await` 以支持超时） |
| 独占范围 | ✅ 仅动 `src/lib/monitoring/{health.ts,index.ts,dependency-health.ts}` 与 `src/app/api/health/detailed/__tests__/T962-dependency-probe.test.ts`；**未碰** `src/app/api/health/route.ts`、`src/app/api/health/{live,ready}/**`、`src/app/api/health/__tests__/T958-health-metrics.test.ts`、`src/lib/performance/alerting/**`、`server/**`、`tests/server/**`、`docs/**`、`package.json`、`pnpm-lock.yaml`、`.github/workflows/**`、其他 `reports/*-20261213.md` |

### 验证记录

```
# 本路定向测试（连续两遍）
$ npx vitest run src/app/api/health/detailed/__tests__/ \
    src/app/api/health/route.test.ts src/lib/monitoring/__tests__/health.test.ts
RUN 1: Test Files 4 passed (4) | Tests 78 passed (78)
RUN 2: Test Files 4 passed (4) | Tests 78 passed (78)

# 额外复跑
$ npx vitest run src/app/api/health/            → 11 files passed（含 T958 用例 33 passed）
$ npx vitest run src/app/api/stream/health/      → 2 failed（改动前既有失败，已用 git show HEAD: 验证）

# 类型检查
$ NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit   → 0 error

# Lint
$ npx eslint src/lib/monitoring/dependency-health.ts src/lib/monitoring/health.ts
  → 0 error
```
