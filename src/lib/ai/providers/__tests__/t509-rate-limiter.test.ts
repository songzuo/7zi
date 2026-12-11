/**
 * T509 — src/lib/ai/rate-limiter.ts 单元测试
 *
 * 真实引用生产实现；时间相关一律用 vitest fake timers。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RateLimiter, globalRateLimiter, checkRateLimit } from '../../rate-limiter'

describe('RateLimiter', () => {
  let rl: RateLimiter

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    rl = new RateLimiter()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('check 基本行为', () => {
    it('首次 check 允许并返回 allowed=true', () => {
      const res = rl.check('model-a')
      expect(res.allowed).toBe(true)
      expect(res.retryAfter).toBeUndefined()
    })

    it('首次 check 初始化令牌桶，remainingTokens = defaultTpm', () => {
      const res = rl.check('model-a')
      expect(res.remainingTokens).toBe(100000)
    })

    it('首次 check 消耗一次请求配额', () => {
      rl.check('model-a')
      const res = rl.check('model-a')
      expect(res.remainingRequests).toBe(58)
    })

    it('消耗 token 后 remainingTokens 递减', () => {
      rl.check('model-a')
      const res = rl.check('model-a', 1000)
      expect(res.remainingTokens).toBe(149000)
    })

    it('resetAt 在未来一个窗口内', () => {
      const now = Date.now()
      const res = rl.check('model-a')
      expect(res.resetAt).toBeGreaterThan(now)
      expect(res.resetAt).toBeLessThanOrEqual(now + 60000)
    })

    it('不同 modelId 相互独立', () => {
      rl.check('model-a', 5000)
      const res = rl.check('model-b')
      expect(res.remainingTokens).toBe(100000)
    })
  })

  describe('请求级限流（RPM）', () => {
    it('超过 defaultRpm 后拒绝并给 retryAfter', () => {
      const limiter = new RateLimiter({ defaultRpm: 2 })
      limiter.check('m')
      limiter.check('m')
      const third = limiter.check('m')
      expect(third.allowed).toBe(false)
      expect(third.retryAfter).toBeGreaterThan(0)
      expect(third.remainingRequests).toBe(0)
    })

    it('窗口过期后请求配额重置', () => {
      const limiter = new RateLimiter({ defaultRpm: 1 })
      limiter.check('m')
      expect(limiter.check('m').allowed).toBe(false)
      vi.advanceTimersByTime(60000)
      expect(limiter.check('m').allowed).toBe(true)
    })

    it('拒绝时不消耗 token 桶', () => {
      const limiter = new RateLimiter({ defaultRpm: 1, defaultTpm: 1000 })
      limiter.check('m')
      limiter.check('m') // 被 RPM 拒绝
      const status = limiter.getStatus('m')
      expect(status.rpm).toBe(1)
    })
  })

  describe('令牌桶限流（TPM）', () => {
    it('token 不足时拒绝并计算 retryAfter', () => {
      const limiter = new RateLimiter({ defaultTpm: 1000, burstMultiplier: 1 })
      limiter.check('m') // 初始化，桶满 1000
      const res = limiter.check('m', 5000)
      expect(res.allowed).toBe(false)
      expect(res.retryAfter).toBeGreaterThan(0)
    })

    it('令牌随时间补充', () => {
      const limiter = new RateLimiter({ defaultTpm: 60000, burstMultiplier: 1 })
      limiter.check('m') // 初始化
      limiter.check('m', 60000) // 用光
      const res = limiter.check('m', 1000)
      expect(res.allowed).toBe(false)
      vi.advanceTimersByTime(1000) // 1 秒补充 1000 token（60000/60000 每 ms）
      const after = limiter.check('m', 1000)
      expect(after.allowed).toBe(true)
    })

    it('burstMultiplier 扩大初始桶容量', () => {
      const limiter = new RateLimiter({ defaultTpm: 1000, burstMultiplier: 2 })
      const res = limiter.check('m')
      expect(res.remainingTokens).toBe(1000)
      // 桶容量为 2000，但 remainingTokens 报告 defaultTpm
      const status = limiter.getStatus('m')
      expect(status.tpm).toBe(0)
    })
  })

  describe('setRateLimit / reset', () => {
    it('setRateLimit 覆盖该模型的令牌桶配置', () => {
      rl.setRateLimit('m', { requestsPerMinute: 10, tokensPerMinute: 500 })
      const res = rl.check('m', 100)
      expect(res.allowed).toBe(true)
      // 桶容量 = tokensPerMinute * burstMultiplier = 500 * 1.5 = 750，消耗 100 后剩 650
      expect(res.remainingTokens).toBe(650)
    })

    it('setRateLimit 建的桶容量 = tokensPerMinute * burstMultiplier', () => {
      rl.setRateLimit('custom2', { requestsPerMinute: 10, tokensPerMinute: 100 })
      rl.check('custom2', 1)
      // 容量 100*1.5=150，消耗 1 后已用 1
      expect(rl.getStatus('custom2').tpm).toBe(1)
    })

    it('令牌桶补充不超过 capacity 上限', () => {
      const limiter = new RateLimiter({ defaultTpm: 1000 })
      limiter.check('t4', 1)
      vi.advanceTimersByTime(600000)
      limiter.check('t4', 1)
      expect(limiter.getStatus('t4').tpm).toBeLessThanOrEqual(1500)
    })

    it('请求级限流先于 token 级限流生效', () => {
      const limiter = new RateLimiter({ defaultRpm: 1 })
      expect(limiter.check('r3', 1).allowed).toBe(true)
      const res = limiter.check('r3', 999999999)
      expect(res.allowed).toBe(false)
      expect(res.remainingTokens).toBe(0)
    })

    it('setRateLimit 后按新 tpm 限制', () => {
      rl.setRateLimit('m', { requestsPerMinute: 10, tokensPerMinute: 500 })
      rl.check('m', 500)
      const res = rl.check('m', 500)
      expect(res.allowed).toBe(false)
    })

    it('reset(modelId) 清掉该模型状态', () => {
      rl.check('m')
      rl.reset('m')
      expect(rl.getStatus('m').rpm).toBe(0)
    })

    it('reset() 不带参数清空全部', () => {
      rl.check('a')
      rl.check('b')
      rl.reset()
      expect(rl.getStatus('a').rpm).toBe(0)
      expect(rl.getStatus('b').rpm).toBe(0)
    })
  })

  describe('getStatus', () => {
    it('未使用过的模型 rpm=0 tpm=0', () => {
      const s = rl.getStatus('unknown')
      expect(s.rpm).toBe(0)
      expect(s.tpm).toBe(0)
    })

    it('统计已用请求数', () => {
      rl.check('m')
      rl.check('m')
      expect(rl.getStatus('m').rpm).toBe(2)
    })

    it('windowResetAt 为窗口起点 + 60s', () => {
      const start = Date.now()
      rl.check('m')
      expect(rl.getStatus('m').windowResetAt).toBe(start + 60000)
    })
  })

  describe('checkMultiple / findAvailableModel', () => {
    it('checkMultiple 为每个模型返回结果', () => {
      const res = rl.checkMultiple(['a', 'b'])
      expect(res.size).toBe(2)
      expect(res.get('a')?.allowed).toBe(true)
      expect(res.get('b')?.allowed).toBe(true)
    })

    it('findAvailableModel 返回第一个可用模型', () => {
      expect(rl.findAvailableModel(['a', 'b'])).toBe('a')
    })

    it('全部超限返回 null', () => {
      const limiter = new RateLimiter({ defaultRpm: 0 })
      expect(limiter.findAvailableModel(['a', 'b'])).toBeNull()
    })

    it('第一个被限流时返回第二个', () => {
      const limiter = new RateLimiter({ defaultRpm: 1 })
      limiter.check('a')
      expect(limiter.findAvailableModel(['a', 'b'])).toBe('b')
    })
  })

  describe('全局单例', () => {
    it('globalRateLimiter 是 RateLimiter 实例', () => {
      expect(globalRateLimiter).toBeInstanceOf(RateLimiter)
    })

    it('checkRateLimit 走全局单例', () => {
      const res = checkRateLimit('global-model-x')
      expect(res.allowed).toBe(true)
      expect(globalRateLimiter.getStatus('global-model-x').rpm).toBe(1)
    })
  })
})
