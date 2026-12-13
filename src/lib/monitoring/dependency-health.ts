/**
 * Dependency Health Probes (T962)
 *
 * 目的：让「DB 挂了 / Redis 挂了，健康检查仍报绿」不再发生。
 *
 * 复用仓库既有客户端，不新引入任何依赖：
 * - DB    → `better-sqlite3` 封装 `@/lib/db/connection`（getDatabase）
 * - Redis → `ioredis` 封装 `@/lib/redis/client`（getRedisClient）
 *
 * 设计约束：
 * 1. 全部连接参数来自 `process.env`，代码里不出现任何主机名/连接串/密码。
 * 2. 未配置 = 「不判定」，绝不因为没配而判失败（否则没部署 Redis 的实例会假红）。
 * 3. 探测带超时（默认 2s，可用 `HEALTH_PROBE_TIMEOUT_MS` 调整），
 *    超时/抛错都不会拖垮整个健康检查 —— 一律 catch 成 down/unavailable。
 * 4. 返回体只含状态、延迟、脱敏后的错误分类；绝不回传原始错误消息
 *    （原始消息里常带 host/port/连接串/密码）。
 *
 * 状态判定规则（供 `detailedHealthCheck()` 使用）：
 * - 任一依赖 `down`                  → 依赖维度 overall = `unhealthy`
 * - 无 down，但有依赖 `not_configured` → 依赖维度 overall = `degraded`
 * - 全部 `up`                          → 依赖维度 overall = `healthy`
 *
 * 注意：`not_configured` 只在「依赖维度」记为 degraded，**不**把顶层
 * status 拉成 degraded —— 否则没部署 Redis 的实例 readiness 永远不 ready。
 * 顶层 status 只在有依赖 `down` 时升级为 error（unhealthy）。
 */

/** 单个依赖的探测状态 */
export type DependencyStatus = 'up' | 'down' | 'not_configured'

/** 依赖维度整体状态 */
export type DependencyOverallStatus = 'healthy' | 'degraded' | 'unhealthy'

/**
 * 单个依赖的探测结果。
 *
 * - `status`：探测结论
 * - `latencyMs`：探测耗时（毫秒）；未配置时为 0
 * - `error`：**脱敏后**的错误分类（如 `connection_refused`、`timeout`），
 *   不含任何原始连接信息
 * - `reason`：仅用于 `not_configured` 时说明「为什么没判定」（安全枚举值）
 */
export interface DependencyCheck {
  status: DependencyStatus
  latencyMs: number
  error?: string
  reason?: string
}

/** 依赖维度汇总 */
export interface DependencyReport {
  checks: Record<string, DependencyCheck>
  status: DependencyOverallStatus
}

/** 默认探测超时（毫秒） */
const DEFAULT_PROBE_TIMEOUT_MS = 2000
/** 超时上限（毫秒）—— 防止有人把超时设成 10 分钟导致健康接口挂死 */
const MAX_PROBE_TIMEOUT_MS = 10_000

/**
 * 读取探测超时（ms）。来源：`HEALTH_PROBE_TIMEOUT_MS`，默认 2000。
 * 非法值 / 越界值一律回落到默认值，绝不让一个坏配置把健康检查拖死。
 */
export function resolveProbeTimeoutMs(): number {
  const raw = process.env.HEALTH_PROBE_TIMEOUT_MS
  if (!raw) return DEFAULT_PROBE_TIMEOUT_MS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PROBE_TIMEOUT_MS
  return Math.min(parsed, MAX_PROBE_TIMEOUT_MS)
}

/**
 * 解析某个依赖的探测开关。
 *
 * - `HEALTH_PROBE_DB=false` / `HEALTH_PROBE_REDIS=false` → 显式关闭
 * - 测试环境（NODE_ENV=test）默认关闭，必须显式 `=true` 才真正发起探测
 *   （避免测试进程真的去开 SQLite 文件 / 连 Redis）
 * - 其余情况默认开启
 */
function resolveProbeEnabled(envKey: string): { enabled: boolean; reason?: string } {
  const raw = process.env[envKey]
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : undefined

  if (normalized === 'false') {
    return { enabled: false, reason: 'probe_disabled' }
  }

  if (process.env.NODE_ENV === 'test' && normalized !== 'true') {
    return { enabled: false, reason: 'probe_disabled' }
  }

  return { enabled: true }
}

/**
 * 把任意错误压成一个**安全的分类标签**。
 *
 * 绝不能把 `error.message` 直接透出：better-sqlite3 / ioredis 的原始
 * 错误里常带文件路径、host:port、甚至认证信息。这里只输出固定枚举。
 */
export function classifyDependencyError(error: unknown): string {
  if (error === null || error === undefined) return 'unknown_error'

  const err = error as {
    code?: unknown
    name?: unknown
    message?: unknown
  }

  const code = typeof err.code === 'string' ? err.code : ''
  const name = typeof err.name === 'string' ? err.name : ''
  const message = typeof err.message === 'string' ? err.message.toLowerCase() : ''

  if (name === 'AbortError' || name === 'TimeoutError') return 'timeout'
  if (code === 'ETIMEDOUT' || message.includes('timed out')) return 'timeout'
  if (code === 'ECONNREFUSED') return 'connection_refused'
  if (code === 'ECONNRESET' || code === 'EPIPE') return 'connection_reset'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns_resolution_failed'
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'network_unreachable'
  if (code === 'NOAUTH' || code === 'WRONGPASS' || code === 'ERRAUTH') return 'auth_failed'
  if (code === 'SQLITE_CANTOPEN' || message.includes('sqlite_cantopen')) {
    return 'database_unavailable'
  }
  if (code === 'SQLITE_CORRUPT' || code === 'SQLITE_NOTADB') return 'database_corrupt'
  if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') return 'database_locked'
  if (message.includes('not configured')) return 'not_configured'
  return 'unknown_error'
}

/**
 * 判断错误是否是「模块/客户端根本不存在」。
 *
 * 仓库里 DB 与 Redis 客户端都存在（better-sqlite3 / ioredis），但加载
 * 仍可能失败（原生模块未编译、路径别名不匹配等）。这类失败**不能**当成
 * 依赖故障 —— 那会让一个纯前端部署的实例假红。
 */
function isModuleUnavailable(error: unknown): boolean {
  if (error === null || error === undefined) return true
  const err = error as { code?: unknown; message?: unknown }
  const code = typeof err.code === 'string' ? err.code : ''
  const message = typeof err.message === 'string' ? err.message.toLowerCase() : ''
  return (
    code === 'ERR_MODULE_NOT_FOUND' ||
    code === 'MODULE_NOT_FOUND' ||
    code === 'ERR_DLOPEN_FAILED' ||
    message.includes('cannot find module') ||
    message.includes('failed to load native binding')
  )
}

/**
 * 给某个 Promise 套上超时。
 *
 * 超时分支返回 `{ ok: false, error: 'timeout' }`；抛错分支返回
 * `{ ok: false, error: classifyDependencyError(err) }`。
 * 原 Promise 的 rejection 会被提前挂上 catch，避免 race 结束后变成
 * unhandled rejection。
 */
async function probeWithTimeout<T>(
  run: () => Promise<T>,
  timeoutMs: number
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeoutPromise = new Promise<{ ok: false; error: string }>(resolve => {
    timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs)
  })

  const work = (async () => ({ ok: true as const, value: await run() }))()
  // race 已经输了（比如超时）时，work 后续仍可能 reject —— 提前吞掉。
  void work.catch(() => undefined)

  try {
    return await Promise.race([work, timeoutPromise])
  } catch (error) {
    return { ok: false, error: classifyDependencyError(error) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 数据库探测（better-sqlite3）。
 *
 * - `HEALTH_PROBE_DB=false` → not_configured（reason: probe_disabled）
 * - DB 客户端模块不可用 → not_configured（reason: client_unavailable）
 *   —— 对应「仓库没有 DB 客户端时不做判定」的退化路径
 * - 查询失败 → down（error: 分类标签）
 */
export async function probeDatabase(
  timeoutMs: number = resolveProbeTimeoutMs()
): Promise<DependencyCheck> {
  const dbSwitch = resolveProbeEnabled('HEALTH_PROBE_DB')
  if (!dbSwitch.enabled) {
    return { status: 'not_configured', latencyMs: 0, reason: dbSwitch.reason ?? 'probe_disabled' }
  }

  const start = Date.now()

  let connection: { query: (sql: string) => unknown } | undefined
  try {
    const mod = await import('@/lib/db/connection')
    connection = mod.getDatabase() as unknown as { query: (sql: string) => unknown }
  } catch (error) {
    // 模块本身加载不了（原生模块缺失等）：无法判定，不算失败。
    if (isModuleUnavailable(error)) {
      return {
        status: 'not_configured',
        latencyMs: Date.now() - start,
        reason: 'client_unavailable',
      }
    }
    // 客户端存在但打开数据库失败（目录不可写 / 文件损坏等）→ 这是真故障。
    return {
      status: 'down',
      latencyMs: Date.now() - start,
      error: classifyDependencyError(error),
    }
  }

  if (!connection || typeof connection.query !== 'function') {
    // 客户端存在但拿不到可用连接句柄 → 无法判定，不算失败。
    return {
      status: 'not_configured',
      latencyMs: Date.now() - start,
      reason: 'client_unavailable',
    }
  }

  const result = await probeWithTimeout(async () => {
    // better-sqlite3 的 query 是同步的，返回数组；这里 await 是为了兼容
    // 可能返回 Promise 的实现，同时让「卡住不返回」能被超时分支抓住。
    await connection.query('SELECT 1')
    return true
  }, timeoutMs)

  const latencyMs = Date.now() - start

  if (result.ok) {
    return { status: 'up', latencyMs }
  }

  return { status: 'down', latencyMs, error: result.error }
}

/**
 * Redis 探测（ioredis）。
 *
 * - `HEALTH_PROBE_REDIS=false` → not_configured（reason: probe_disabled）
 * - `REDIS_URL` / `REDIS_HOST` 都没配 → not_configured（reason: env_missing）
 * - 客户端模块不可用 → not_configured（reason: client_unavailable）
 * - PING 失败 / 超时 → down（error: 分类标签）
 */
export async function probeRedis(
  timeoutMs: number = resolveProbeTimeoutMs()
): Promise<DependencyCheck> {
  const redisSwitch = resolveProbeEnabled('HEALTH_PROBE_REDIS')
  if (!redisSwitch.enabled) {
    return {
      status: 'not_configured',
      latencyMs: 0,
      reason: redisSwitch.reason ?? 'probe_disabled',
    }
  }

  const hasRedisEnv = Boolean(process.env.REDIS_URL) || Boolean(process.env.REDIS_HOST)
  if (!hasRedisEnv) {
    return { status: 'not_configured', latencyMs: 0, reason: 'env_missing' }
  }

  const start = Date.now()

  let client: { ping: () => Promise<unknown> } | undefined
  try {
    const mod = await import('@/lib/redis/client')
    client = mod.getRedisClient() as unknown as { ping: () => Promise<unknown> } | undefined
  } catch (error) {
    if (isModuleUnavailable(error)) {
      return {
        status: 'not_configured',
        latencyMs: Date.now() - start,
        reason: 'client_unavailable',
      }
    }
    return {
      status: 'down',
      latencyMs: Date.now() - start,
      error: classifyDependencyError(error),
    }
  }

  if (!client || typeof client.ping !== 'function') {
    return {
      status: 'not_configured',
      latencyMs: Date.now() - start,
      reason: 'client_unavailable',
    }
  }

  const result = await probeWithTimeout(async () => {
    await client.ping()
    return true
  }, timeoutMs)

  const latencyMs = Date.now() - start

  if (result.ok) {
    return { status: 'up', latencyMs }
  }

  return { status: 'down', latencyMs, error: result.error }
}

/**
 * 探测全部受管依赖并汇总。
 *
 * 整体规则见文件头注释：
 * - 有 down            → unhealthy
 * - 无 down，有未配置 → degraded
 * - 全 up             → healthy
 */
export async function checkDependencies(
  timeoutMs: number = resolveProbeTimeoutMs()
): Promise<DependencyReport> {
  const [database, redis] = await Promise.all([probeDatabase(timeoutMs), probeRedis(timeoutMs)])

  const checks: Record<string, DependencyCheck> = {
    database,
    redis,
  }

  const values = Object.values(checks)
  let status: DependencyOverallStatus = 'healthy'

  if (values.some(c => c.status === 'down')) {
    status = 'unhealthy'
  } else if (values.some(c => c.status === 'not_configured')) {
    status = 'degraded'
  }

  return { checks, status }
}
