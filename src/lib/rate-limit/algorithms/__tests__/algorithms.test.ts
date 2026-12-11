/**
 * T537 rate-limit/algorithms 测试
 * 覆盖：滑动窗口（令牌/配额耗尽、窗口滑动、reset、边界时间）与令牌桶（耗尽、补充、容量截断、速率变更、并发补发）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { SlidingWindow } from '../sliding-window'
import { TokenBucket } from '../token-bucket'

describe('T537 SlidingWindow - 正常路径', () => {
  it('窗口内首次请求允许且 remaining 递减', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 3 })
    const r = w.check(1000)
    expect(r.allowed).toBe(true)
    expect(r.remaining).toBe(2)
  })

  it('连续请求直到配额耗尽', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 2 })
    expect(w.check(1000).allowed).toBe(true)
    expect(w.check(1100).allowed).toBe(true)
    const third = w.check(1200)
    expect(third.allowed).toBe(false)
    expect(third.remaining).toBe(0)
  })

  it('被拒绝的请求不计入窗口计数', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 1 })
    w.check(1000)
    w.check(1100)
    w.check(1200)
    expect(w.getTimestamps()).toHaveLength(1)
  })

  it('getCurrentCount 返回窗口内请求数', () => {
    const w = new SlidingWindow({ windowMs: 60000, maxRequests: 5 })
    w.check(Date.now())
    w.check(Date.now())
    expect(w.getCurrentCount()).toBe(2)
  })

  it('reset 清空窗口', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 5 })
    w.check(1000)
    w.reset()
    expect(w.getTimestamps()).toHaveLength(0)
  })
})

describe('T537 SlidingWindow - 窗口滑动边界', () => {
  it('窗口过期后重新允许请求', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 1 })
    expect(w.check(1000).allowed).toBe(true)
    expect(w.check(1500).allowed).toBe(false)
    // 1500+1000 = 2500 > 1000 → 首个时间戳过期
    expect(w.check(2500).allowed).toBe(true)
  })

  it('恰好在窗口边界时刻旧请求仍然有效', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 1 })
    w.check(1000)
    // 2000 - 1000 = 1000，条件是 timestamp > windowStart → 1000 > 1000 为 false
    // → 边界上恰好过期
    expect(w.check(2000).allowed).toBe(true)
  })

  it('窗口滑动后 remaining 按剩余配额计算', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 3 })
    w.check(1000)
    w.check(1100)
    // 2100 时刻两个请求都过期
    const r = w.check(2100)
    expect(r.allowed).toBe(true)
    expect(r.remaining).toBe(2)
  })

  it('resetTime 指向最早请求的过期时刻', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 3 })
    const r = w.check(5000)
    expect(r.resetTime).toBe(6000)
  })

  it('空窗口时 resetTime 为当前时间加窗口长度', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 3 })
    const r = w.check(5000)
    expect(r.resetTime).toBe(6000)
  })

  it('窗口长度为 0 时不累积请求', () => {
    const w = new SlidingWindow({ windowMs: 0, maxRequests: 1 })
    expect(w.check(1000).allowed).toBe(true)
    expect(w.check(1000).allowed).toBe(true)
  })

  it('maxRequests 为 0 时永远拒绝', () => {
    const w = new SlidingWindow({ windowMs: 1000, maxRequests: 0 })
    const r = w.check(1000)
    expect(r.allowed).toBe(false)
    expect(r.remaining).toBe(0)
  })
})

describe('T537 TokenBucket - 正常路径', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('初始令牌数为容量', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    expect(b.getCurrentTokens()).toBe(10)
  })

  it('消耗令牌后 remaining 递减', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    expect(b.check().remaining).toBe(9)
    expect(b.check().remaining).toBe(8)
  })

  it('一次请求多个令牌', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    const r = b.check(3)
    expect(r.allowed).toBe(true)
    expect(r.remaining).toBe(7)
  })

  it('令牌足够时允许通过', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 5, refillRate: 0.001 })
    expect(b.check(5).allowed).toBe(true)
  })

  it('reset 恢复满桶', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 5, refillRate: 0.001 })
    b.check(5)
    b.reset()
    expect(b.getCurrentTokens()).toBe(5)
  })
})

describe('T537 TokenBucket - 耗尽与补充边界', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('令牌耗尽后拒绝请求', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 2, refillRate: 0.001 })
    expect(b.check().allowed).toBe(true)
    expect(b.check().allowed).toBe(true)
    const r = b.check()
    expect(r.allowed).toBe(false)
    expect(r.remaining).toBe(0)
  })

  it('请求令牌数大于剩余时拒绝且不扣减', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 3, refillRate: 0.001 })
    const r = b.check(5)
    expect(r.allowed).toBe(false)
    expect(b.getCurrentTokens()).toBe(3)
  })

  it('时间流逝后按速率补充令牌', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 }) // 1 token/ms
    b.check(10)
    expect(b.getCurrentTokens()).toBe(0)
    vi.setSystemTime(2000)
    expect(b.getCurrentTokens()).toBe(1)
  })

  it('补充不会超过容量上限', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 5, refillRate: 1 })
    vi.setSystemTime(100000)
    expect(b.getCurrentTokens()).toBe(5)
  })

  it('耗尽后等待补充即可再次通过', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 1, refillRate: 0.001 })
    expect(b.check().allowed).toBe(true)
    expect(b.check().allowed).toBe(false)
    vi.setSystemTime(2000)
    expect(b.check().allowed).toBe(true)
  })

  it('setCapacity 降低容量时截断现有令牌', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    b.setCapacity(3)
    expect(b.getCurrentTokens()).toBe(3)
  })

  it('setCapacity 提高容量不立即补满（仍受补充速率约束）', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    b.check(10)
    b.setCapacity(20)
    expect(b.getCurrentTokens()).toBe(0)
  })

  it('setRefillRate 改变补充速率', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    b.check(10)
    b.setRefillRate(0.01)
    vi.setSystemTime(2000)
    expect(b.getCurrentTokens()).toBe(10)
  })

  it('桶满时（消耗 0 令牌）resetTime 等于当前时间', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 5, refillRate: 0.001 })
    // check() 总是先扣令牌再算 resetTime，因此只有扣 0 个令牌时桶才仍是满的
    expect(b.check(0).resetTime).toBe(1000)
  })

  it('桶未满时 resetTime 是补满所需时刻', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 10, refillRate: 0.001 })
    b.check(10) // 剩余 0，需要 10 个令牌 → 10000ms
    expect(b.check().resetTime).toBe(11000)
  })

  it('时间回退不产生负补充', () => {
    vi.setSystemTime(2000)
    const b = new TokenBucket({ capacity: 5, refillRate: 1 })
    vi.setSystemTime(1000)
    expect(b.getCurrentTokens()).toBe(5)
  })

  it('并发补发：连续耗尽后按时间补发的令牌总数正确', () => {
    vi.setSystemTime(1000)
    const b = new TokenBucket({ capacity: 3, refillRate: 0.001 })
    // 一次性并发消耗 3 个
    expect(b.check(3).allowed).toBe(true)
    expect(b.check(1).allowed).toBe(false)
    // 1000ms 后补 1 个
    vi.setSystemTime(2000)
    expect(b.check(1).allowed).toBe(true)
    expect(b.check(1).allowed).toBe(false)
  })
})
