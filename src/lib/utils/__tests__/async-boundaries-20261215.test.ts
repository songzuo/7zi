/**
 * @fileoverview R279-B — async.ts 覆盖缺口补齐
 *
 * 覆盖率实测（async.test.ts + T889 + r197b 三套既有用例）：
 * async.ts 92.3% 语句 / 80.6% 分支；format.ts、math.ts 均已 100%。
 * 未覆盖语句集中在 throttle.cancel（行 151-159）、
 * memoize.has() 的 TTL 过期路径（行 309-310）等分支。
 * 本文件只补这些明确缺口，不重复 async.test.ts 已测的主干行为。
 */
import { describe, it, expect, vi } from 'vitest'
import { debounce, throttle, memoize as memoizeSync } from '../async'

type AnyFn = (...args: never[]) => unknown

function assertMemoizable<T extends (...args: never[]) => unknown>(
  fn: T,
): asserts fn is ((...args: unknown[]) => unknown) & T {
  if (typeof fn !== 'function') {
    throw new TypeError('memoize expects a function')
  }
}

describe('R279-B throttle.cancel', () => {
  it('cancel 后 pending() 为 false，缓冲的尾随调用被丢弃', () => {
    // 对应 async.ts 未覆盖语句 151-156 / 159（throttled.cancel 函数体）
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const throttled = throttle((x: string) => { calls.push(x) }, 100)
      throttled('a')
      throttled('b') // 窗口内缓冲，等尾随执行
      expect(throttled.pending()).toBe(true)
      throttled.cancel()
      expect(throttled.pending()).toBe(false)
      vi.advanceTimersByTime(200)
      // 'b' 的尾随调用被 cancel 丢弃后，'a' 是窗口内唯一的立即执行
      expect(calls).toEqual(['a'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancel 后下一次调用立即执行并开启新窗口（不被旧窗口状态阻挡）', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const throttled = throttle((x: string) => { calls.push(x) }, 100)
      throttled('a')
      throttled.cancel()
      throttled('c')
      expect(calls).toEqual(['a', 'c'])
      expect(throttled.pending()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('重复 cancel 是无害的（第二次调用不翻转状态、不抛错）', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const throttled = throttle((x: string) => { calls.push(x) }, 100)
      throttled('a')
      expect(() => { throttled.cancel(); throttled.cancel() }).not.toThrow()
      const before = calls.length
      throttled('b')
      expect(calls.length).toBe(before + 1) // cancel 后新窗口走立即执行
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancel 发生在第二窗口（尾随已启动新窗口）时同样丢弃缓冲', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const throttled = throttle((x: string) => { calls.push(x) }, 100)
      throttled('a')
      throttled('b')
      vi.advanceTimersByTime(100) // 'b' 尾随执行并开启第二窗口
      throttled('c') // 第二窗口内缓冲
      throttled.cancel()
      vi.advanceTimersByTime(300)
      expect(calls).toEqual(['a', 'b'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('R279-B throttle 第二窗口尾随', () => {
  it('每个窗口内不断缓冲时，每个窗口都产生一次尾随执行', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const throttled = throttle((x: string) => { calls.push(x) }, 100)
      throttled('1'); throttled('2')
      vi.advanceTimersByTime(100)
      expect(calls).toEqual(['1', '2'])
      throttled('3'); throttled('4')
      vi.advanceTimersByTime(100)
      expect(calls).toEqual(['1', '2', '4'])
      throttled('5')
      vi.advanceTimersByTime(100)
      expect(calls).toEqual(['1', '2', '4', '5'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('R279-B debounce 空闲操作', () => {
  it('从未调用 / 已结束后 flush() 是无害空操作，pending() 为 false', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const debounced = debounce((x: string) => { calls.push(x) }, 100)
      expect(debounced.pending()).toBe(false)
      expect(() => debounced.flush()).not.toThrow()
      expect(calls).toEqual([])
      debounced('a')
      vi.advanceTimersByTime(100)
      expect(debounced.pending()).toBe(false)
      // 已触发完毕后再次 flush 不重复执行
      debounced.flush()
      expect(calls).toEqual(['a'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancel 后 flush() 不执行（lastArgs 已被清空）', () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const debounced = debounce((x: string) => { calls.push(x) }, 100)
      debounced('a')
      debounced.cancel()
      debounced.flush()
      vi.advanceTimersByTime(200)
      expect(calls).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('R279-B memoize.has() 的 TTL 过期路径', () => {
  it('条目超过 TTL 后 has() 返回 false 且把条目从缓存里删掉（size 归零）', () => {
    // 对应 async.ts 未覆盖语句 309-310（has 内部的 TTL 过期删除分支）
    vi.useFakeTimers()
    try {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoizeSync(fn, { ttl: 1000 })
      expect(memoized(5)).toBe(10)
      expect(memoized.has(5)).toBe(true)
      vi.advanceTimersByTime(500)
      expect(memoized.has(5)).toBe(true)
      vi.advanceTimersByTime(600)
      expect(memoized.has(5)).toBe(false)
      expect(memoized.size).toBe(0)
      const before = fn.mock.calls.length
      expect(memoized(5)).toBe(10) // 过期后重新计算
      expect(fn.mock.calls.length).toBe(before + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('无 TTL 配置的条目永不因时间失效，has() 恒为 true', () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoizeSync(fn)
      memoized(1)
      vi.advanceTimersByTime(10_000)
      expect(memoized.has(1)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('R279-B memoize LRU 淘汰语义', () => {
  it('按 lastAccess 最旧淘汰，而非按插入顺序：被再次访问的键不会被淘汰', () => {
    // 对应 async.ts 内 memoize 的 LRU 选择逻辑（按 lastAccess 找 oldestKey）
    vi.useFakeTimers()
    try {
      const fn = vi.fn((x: number) => x)
      assertMemoizable(fn)
      const memoized = memoizeSync(fn, { maxSize: 2 })
      memoized(1)
      vi.advanceTimersByTime(1)
      memoized(2)
      vi.advanceTimersByTime(1)
      memoized(1) // 刷新 1 的 lastAccess
      vi.advanceTimersByTime(1)
      memoized(3) // 淘汰 lastAccess 最小的 2，而不是最先插入的 1
      expect(memoized.size).toBe(2)
      expect(memoized.has(1)).toBe(true)
      expect(memoized.has(2)).toBe(false)
      expect(memoized.has(3)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('delete() 删除不存在的键是无害的，has() 恒为 false', () => {
    const fn = vi.fn((x: number) => x)
    assertMemoizable(fn)
    const memoized = memoizeSync(fn)
    expect(() => memoized.delete(999)).not.toThrow()
    expect(memoized.has(999)).toBe(false)
    expect(memoized.size).toBe(0)
  })

  it('custom cache + ttl：过期后重新计算并以新条目写入外部 cache', () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn((x: number) => x + 1)
      assertMemoizable(fn)
      const cache = new Map<string, { value: number; lastAccess: number; expiresAt?: number }>()
      const memoized = memoizeSync(fn, { cache, ttl: 100 })
      expect(memoized(10)).toBe(11)
      expect(cache.size).toBe(1)
      vi.advanceTimersByTime(150)
      expect(memoized(10)).toBe(11)
      expect(fn).toHaveBeenCalledTimes(2)
      expect(cache.size).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
