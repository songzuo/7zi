/**
 * Cache-Aside 存储抽象（T610）
 *
 * 值统一以序列化字符串存储，使内存 fallback 与 Redis 行为一致。
 * 接口刻意最小：业务层不需要知道底层是 Redis 还是内存。
 */
export interface CacheStore {
  /** 存储名称，用于日志/指标区分（如 'redis' / 'memory'） */
  readonly name: string
  /** 是否可用（Redis 客户端未配置/未连接时返回 false） */
  isAvailable(): Promise<boolean>
  get(key: string): Promise<string | null>
  /** ttlSeconds 必须 > 0（TTL 必设原则，见 docs/performance/caching-design.md §2） */
  set(key: string, value: string, ttlSeconds: number): Promise<void>
  delete(key: string): Promise<boolean>
}

export interface CacheAsideMetrics {
  hits: number
  misses: number
  /** 负缓存命中（哨兵值），代表穿透防护生效的次数 */
  negativeHits: number
  /** 实际回源次数 */
  loads: number
  loadErrors: number
  /** 主存或 fallback 存储异常次数 */
  storeErrors: number
  /** 主存不可用/异常、由内存 fallback 命中或承接的次数 */
  fallbackHits: number
  /** 被 singleflight 合并、等待同一次回源的请求数 */
  singleflightJoined: number
}

export interface CacheAsideOptions {
  /** 主存（通常 Redis） */
  store: CacheStore
  /** 主存不可用/异常时的内存 fallback（建议传 MemoryCacheStore） */
  fallback?: CacheStore
  /** key 命名空间，默认 '7zi' */
  namespace?: string
  /** 默认 TTL（秒），默认 60 */
  defaultTtlSeconds?: number
  /** 空值负缓存 TTL（秒），默认 30 */
  negativeTtlSeconds?: number
  /** TTL 抖动比例，默认 0.2（±10%），用于防雪崩 */
  jitterRatio?: number
  /** 可注入的随机源，默认 Math.random（单测用） */
  random?: () => number
}

export interface GetOrLoadOptions {
  /** 本次回填 TTL（秒），未传用默认 TTL */
  ttlSeconds?: number
  /** 是否缓存 null 结果（负缓存防穿透），默认 true。合法的动态 null 场景传 false */
  cacheNull?: boolean
}

/**
 * 给基准 TTL 施加抖动：ttl * (1 - ratio/2 + random * ratio)，结果向下取整且至少 1 秒。
 * 纯函数，便于单测锁定范围。
 */
export function jitteredTtl(
  ttlSeconds: number,
  jitterRatio: number,
  random: () => number = Math.random,
): number {
  if (ttlSeconds <= 0) return 1
  const ratio = Math.max(0, Math.min(jitterRatio, 1))
  const factor = 1 - ratio / 2 + random() * ratio
  return Math.max(1, Math.floor(ttlSeconds * factor))
}
