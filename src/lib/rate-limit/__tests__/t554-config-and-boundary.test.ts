/**
 * T554 新增覆盖（rate-limit 域）：
 * - config.ts 环境变量解析 / validate / merge（此前零覆盖）
 * - MemoryRateLimitStore 边界：恰好超限、窗口恰好过期、cleanup/getStats、close 后数据清空
 * - token-bucket memory 路径恰好未超/恰好超限、恰好补充一个令牌
 * 时间相关一律 fake timers，禁止真实 sleep。被测逻辑真实引用生产实现。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getRateLimitEnvConfig,
  validateRateLimitConfig,
  getDefaultRateLimitConfig,
  mergeRateLimitConfig,
} from '../config'
import { MemoryRateLimitStore } from '../memory-store'
import { checkTokenBucket, getTokenBucketStatus } from '../token-bucket'
import { checkSlidingWindow, getSlidingWindowStatus, resetSlidingWindow } from '../sliding-window'

const ENV_KEYS = [
  'RATE_LIMIT_WINDOW_MS',
  'RATE_LIMIT_MAX_REQUESTS',
  'ENABLE_REDIS_RATE_LIMIT',
  'RATE_LIMIT_BY',
  'RATE_LIMIT_FAIL_OPEN',
  'RATE_LIMIT_CACHE_TTL',
] as const

describe('config.ts 环境变量解析', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k]
      delete process.env[k]
    }
  })

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('无环境变量时返回文档默认值', () => {
    expect(getRateLimitEnvConfig()).toEqual({
      windowMs: 60000,
      maxRequests: 100,
      useRedis: false,
      limitBy: 'ip',
      failOpen: true,
      cacheTTL: 3600,
    })
  })

  it('RATE_LIMIT_FAIL_OPEN=false 时 failOpen 为 false，其余非 false 值均为 true', () => {
    process.env.RATE_LIMIT_FAIL_OPEN = 'false'
    expect(getRateLimitEnvConfig().failOpen).toBe(false)
    process.env.RATE_LIMIT_FAIL_OPEN = '0'
    expect(getRateLimitEnvConfig().failOpen).toBe(true)
    process.env.RATE_LIMIT_FAIL_OPEN = 'FALSE'
    expect(getRateLimitEnvConfig().failOpen).toBe(true)
  })

  it('ENABLE_REDIS_RATE_LIMIT 严格等于 true 才开启', () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    expect(getRateLimitEnvConfig().useRedis).toBe(true)
    process.env.ENABLE_REDIS_RATE_LIMIT = '1'
    expect(getRateLimitEnvConfig().useRedis).toBe(false)
    process.env.ENABLE_REDIS_RATE_LIMIT = 'TRUE'
    expect(getRateLimitEnvConfig().useRedis).toBe(false)
  })

  it('数值环境变量按十进制解析', () => {
    process.env.RATE_LIMIT_WINDOW_MS = '5000'
    process.env.RATE_LIMIT_MAX_REQUESTS = '7'
    process.env.RATE_LIMIT_CACHE_TTL = '42'
    const cfg = getRateLimitEnvConfig()
    expect(cfg.windowMs).toBe(5000)
    expect(cfg.maxRequests).toBe(7)
    expect(cfg.cacheTTL).toBe(42)
  })

  it('RATE_LIMIT_BY 透传 userId/both', () => {
    process.env.RATE_LIMIT_BY = 'userId'
    expect(getRateLimitEnvConfig().limitBy).toBe('userId')
    process.env.RATE_LIMIT_BY = 'both'
    expect(getRateLimitEnvConfig().limitBy).toBe('both')
  })
})

describe('validateRateLimitConfig / mergeRateLimitConfig', () => {
  it('默认配置合法', () => {
    const r = validateRateLimitConfig(getDefaultRateLimitConfig())
    expect(r.valid).toBe(true)
    expect(r.errors).toEqual([])
  })

  it('windowMs<=0 时报错且只报该项', () => {
    const r = validateRateLimitConfig({ ...getDefaultRateLimitConfig(), windowMs: 0 })
    expect(r.valid).toBe(false)
    expect(r.errors).toEqual(['RATE_LIMIT_WINDOW_MS must be greater than 0'])
  })

  it('maxRequests/cacheTTL<=0 与非法 limitBy 多项累积报错', () => {
    const r = validateRateLimitConfig({
      ...getDefaultRateLimitConfig(),
      maxRequests: -1,
      cacheTTL: 0,
      limitBy: 'banana' as never,
    })
    expect(r.valid).toBe(false)
    expect(r.errors).toHaveLength(3)
    expect(r.errors.join(' ')).toContain('RATE_LIMIT_MAX_REQUESTS')
    expect(r.errors.join(' ')).toContain('RATE_LIMIT_CACHE_TTL')
    expect(r.errors.join(' ')).toContain('RATE_LIMIT_BY')
  })

  it('merge 优先级：显式覆盖 > 环境 > 默认', () => {
    process.env.RATE_LIMIT_MAX_REQUESTS = '55'
    try {
      expect(mergeRateLimitConfig().maxRequests).toBe(55)
      expect(mergeRateLimitConfig({ maxRequests: 9 }).maxRequests).toBe(9)
      expect(mergeRateLimitConfig({ useRedis: true }).useRedis).toBe(true)
    } finally {
      delete process.env.RATE_LIMIT_MAX_REQUESTS
    }
  })

  it('merge 不修改默认配置对象', () => {
    const a = mergeRateLimitConfig({ maxRequests: 1 })
    const b = getDefaultRateLimitConfig()
    expect(a.maxRequests).toBe(1)
    expect(b.maxRequests).toBe(100)
  })
})

describe('MemoryRateLimitStore 窗口/令牌桶边界（fake timers）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('滑动窗口：恰好达到 limit 时最后一个请求仍放行（newCount===limit）', () => {
    const s = new MemoryRateLimitStore(false)
    expect(s.incrementSlidingWindow('k', 3, 60).allowed).toBe(true)
    expect(s.incrementSlidingWindow('k', 3, 60).allowed).toBe(true)
    const third = s.incrementSlidingWindow('k', 3, 60)
    expect(third.allowed).toBe(true)
    expect(third.remaining).toBe(0)
    expect(third.currentCount).toBe(3)
  })

  it('滑动窗口：超过 limit 被拒且计数不回写（currentCount 仍为试图值但存储不变）', () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('k', 2, 60)
    s.incrementSlidingWindow('k', 2, 60)
    const denied = s.incrementSlidingWindow('k', 2, 60)
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(0)
    expect(s.getSlidingWindowStatus('k')?.count).toBe(2)
  })

  it('滑动窗口：在 resetTime 前 1ms 仍算窗口内，恰好到达 resetTime 视为过期并重置', () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('k', 1, 10) // resetTime = t+10s
    vi.setSystemTime(new Date(Date.now() + 9999))
    const stillInside = s.incrementSlidingWindow('k', 1, 10)
    expect(stillInside.allowed).toBe(false)
    vi.setSystemTime(new Date(Date.now() + 1)) // 恰好 resetTime
    const afterReset = s.incrementSlidingWindow('k', 1, 10)
    expect(afterReset.allowed).toBe(true)
    expect(afterReset.currentCount).toBe(1)
  })

  it('getSlidingWindowStatus 对已过期条目删除并返回 null', () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('k', 5, 10)
    vi.setSystemTime(new Date(Date.now() + 10000))
    expect(s.getSlidingWindowStatus('k')).toBeNull()
    expect(s.getStats().totalEntries).toBe(0)
  })

  it('cleanup 只清过期条目并返回数量；getStats active/expired 分开统计', () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('old', 5, 5)
    s.incrementSlidingWindow('fresh', 5, 600)
    vi.setSystemTime(new Date(Date.now() + 6000))
    const stats = s.getStats()
    expect(stats).toEqual({ totalEntries: 2, activeEntries: 1, expiredEntries: 1 })
    expect(s.cleanup()).toBe(1)
    expect(s.cleanup()).toBe(0)
    expect(s.getSlidingWindowStatus('fresh')).not.toBeNull()
  })

  it('reset 删除指定键，不影响其他键', () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('a', 5, 60)
    s.incrementSlidingWindow('b', 5, 60)
    s.reset('a')
    expect(s.getSlidingWindowStatus('a')).toBeNull()
    expect(s.getSlidingWindowStatus('b')?.count).toBe(1)
  })

  it('令牌桶：capacity=2 时第 1、2 次放行（恰好用完），第 3 次拒绝', () => {
    const s = new MemoryRateLimitStore(false)
    expect(s.checkTokenBucket('tb', 2, 1, 60).allowed).toBe(true)
    const second = s.checkTokenBucket('tb', 2, 1, 60)
    expect(second.allowed).toBe(true)
    expect(second.remaining).toBe(0)
    expect(s.checkTokenBucket('tb', 2, 1, 60).allowed).toBe(false)
  })

  it('令牌桶：恰好补充 1 个令牌的时间后可再次放行一次', () => {
    const s = new MemoryRateLimitStore(false)
    s.checkTokenBucket('tb', 1, 1, 60) // 用完唯一令牌 (1/s)
    expect(s.checkTokenBucket('tb', 1, 1, 60).allowed).toBe(false)
    vi.setSystemTime(new Date(Date.now() + 999)) // 不足 1s -> 0.999 个，不足 1
    expect(s.checkTokenBucket('tb', 1, 1, 60).allowed).toBe(false)
    vi.setSystemTime(new Date(Date.now() + 1)) // 累计恰好 1s -> 补满 1 个
    expect(s.checkTokenBucket('tb', 1, 1, 60).allowed).toBe(true)
  })

  it('令牌桶：长时间空置后补充不超过 capacity', () => {
    const s = new MemoryRateLimitStore(false)
    s.checkTokenBucket('tb', 3, 100, 60)
    vi.setSystemTime(new Date(Date.now() + 60_000))
    const r = s.checkTokenBucket('tb', 3, 100, 60)
    expect(r.tokensAvailable).toBeLessThanOrEqual(3)
    expect(r.allowed).toBe(true)
  })

  it('close() 停止清理定时器并清空全部数据', async () => {
    const s = new MemoryRateLimitStore(false)
    s.incrementSlidingWindow('k', 5, 60)
    await s.close()
    expect(s.getStats().totalEntries).toBe(0)
    expect(s.getSlidingWindowStatus('k')).toBeNull()
  })

  it('checkTokenBucket(forceMemory) 三次边界与 getTokenBucketStatus 回读一致', async () => {
    const key = `t554-tb-${Math.random()}`
    const r1 = await checkTokenBucket({ key, capacity: 2, refillRate: 0, window: 60, forceMemory: true })
    expect(r1).toMatchObject({ allowed: true, remaining: 1, storage: 'memory' })
    const r2 = await checkTokenBucket({ key, capacity: 2, refillRate: 0, window: 60, forceMemory: true })
    expect(r2.allowed).toBe(true)
    const r3 = await checkTokenBucket({ key, capacity: 2, refillRate: 0, window: 60, forceMemory: true })
    expect(r3.allowed).toBe(false)
    const st = await getTokenBucketStatus(key)
    expect(st.storage).toBe('memory')
    expect(st.tokens).toBe(0)
  })

  it('checkSlidingWindow(forceMemory) 超限拒绝、reset 后恢复、状态回读', async () => {
    const key = `t554-sw-${Math.random()}`
    const a = await checkSlidingWindow({ key, limit: 1, window: 60, forceMemory: true })
    expect(a.allowed).toBe(true)
    const b = await checkSlidingWindow({ key, limit: 1, window: 60, forceMemory: true })
    expect(b.allowed).toBe(false)
    const st = await getSlidingWindowStatus(key, 60)
    expect(st.count).toBe(1)
    expect(st.oldestRequest).not.toBeNull()
    await resetSlidingWindow(key)
    const st2 = await getSlidingWindowStatus(key, 60)
    expect(st2.count).toBe(0)
    const c = await checkSlidingWindow({ key, limit: 1, window: 60, forceMemory: true })
    expect(c.allowed).toBe(true)
  })
})
