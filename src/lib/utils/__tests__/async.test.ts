/**
 * Tests for async utility functions
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { debounce, throttle, memoize, sleep, retry, LRUCache, createCache } from '../async'
import { LRUCache as DirectLRUCache } from '@/lib/cache/lru-cache'

/** 兼容层返回值归一化：区分成功/失败两种结算结果 */
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }

/**
 * 把一个 promise 归一化成永不 reject 的结算结果，
 * 便于在 fake timers 下安全地推进时间后再断言。
 */
function toSettled<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    value => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  )
}

/** 冲刷微任务队列（fake timers 下推进时间前必须先让 promise 链推进到挂定时器那一步） */
async function flushMicrotasks(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
}

/**
 * 断言函数：把具体签名的 mock 收窄到 `memoize` 要求的泛型约束
 * `(...args: unknown[]) => unknown` 之下。
 *
 * 背景：`memoize<T extends (...args: unknown[]) => unknown>` 的约束对参数是
 * 逆变的，具体签名（如 `(x: number) => number`）在 TypeScript 里**不满足**
 * `(...args: unknown[]) => unknown`（unknown 不能赋给 number）。
 * 但运行时二者都是普通函数，行为一致。
 * 这里用类型谓词做一次显式收窄，既不引入 `as any`，
 * 也能让 `Parameters<T>` / `ReturnType<T>` 继续推断出**具体签名**，
 * 从而保住 `memoized(5)` 这类调用的参数与返回值类型。
 */
function assertMemoizable<T extends (...args: never[]) => unknown>(
  fn: T
): asserts fn is ((...args: unknown[]) => unknown) & T {
  if (typeof fn !== 'function') {
    throw new TypeError('memoize expects a function')
  }
}

/**
 * 在 fake timers 下驱动一个 promise 直到结算：
 * 反复推进虚拟时间，让 retry 内部的退避定时器得以触发。
 * 每次最多推进 1000ms，步数上限避免死循环。
 */
async function driveTimers<T>(promise: Promise<T>): Promise<Settled<T>> {
  let done = false
  let result: Settled<T> | undefined

  const tracked = promise.then(
    value => {
      result = { ok: true, value }
      done = true
    },
    (error: unknown) => {
      result = { ok: false, error }
      done = true
    }
  )

  for (let step = 0; step < 100 && !done; step++) {
    await vi.advanceTimersByTimeAsync(1000)
  }

  await tracked

  if (!result) {
    throw new Error('promise did not settle within the allotted fake-time budget')
  }
  return result
}

describe('async utilities', () => {
  describe('sleep', () => {
    it('should delay execution for specified milliseconds', async () => {
      vi.useFakeTimers()
      try {
        let done = false
        const p = sleep(100).then(() => {
          done = true
        })
        expect(done).toBe(false)
        await vi.advanceTimersByTimeAsync(99)
        expect(done).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        await p
        expect(done).toBe(true)
      } finally {
        vi.useRealTimers()
      }
    })

    it('should resolve with void', async () => {
      const result = await sleep(10)
      expect(result).toBeUndefined()
    })
  })

  describe('debounce', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should debounce function calls', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('arg1')
      debounced('arg2')
      debounced('arg3')

      expect(fn).not.toHaveBeenCalled()

      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('arg3')
    })

    it('should cancel pending execution', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('arg1')
      debounced.cancel()

      vi.advanceTimersByTime(100)

      expect(fn).not.toHaveBeenCalled()
    })

    it('should flush pending execution', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('arg1')
      debounced.flush()

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('arg1')
    })

    it('should report pending status correctly', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      expect(debounced.pending()).toBe(false)

      debounced('arg1')

      expect(debounced.pending()).toBe(true)

      vi.advanceTimersByTime(100)

      expect(debounced.pending()).toBe(false)
    })

    it('should call with latest arguments', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('arg1', 'extra1')
      debounced('arg2', 'extra2')

      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledWith('arg2', 'extra2')
    })

    it('should handle multiple debounces independently', () => {
      const fn1 = vi.fn()
      const fn2 = vi.fn()
      const debounced1 = debounce(fn1, 100)
      const debounced2 = debounce(fn2, 200)

      debounced1('fn1')
      debounced2('fn2')

      vi.advanceTimersByTime(100)

      expect(fn1).toHaveBeenCalled()
      expect(fn2).not.toHaveBeenCalled()

      vi.advanceTimersByTime(100)

      expect(fn2).toHaveBeenCalled()
    })
  })

  describe('throttle', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should throttle function calls', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('arg1')
      expect(fn).toHaveBeenCalledTimes(1)

      throttled('arg2')
      expect(fn).toHaveBeenCalledTimes(1) // 窗口内：仅缓冲，不调用

      vi.advanceTimersByTime(100)

      // 尾随调用：窗口结束时以缓冲的最新参数 arg2 触发
      expect(fn).toHaveBeenCalledTimes(2)
      expect(fn).toHaveBeenNthCalledWith(1, 'arg1')
      expect(fn).toHaveBeenNthCalledWith(2, 'arg2')

      // arg3 紧随其后进入尾随窗口并缓冲，窗口结束时尾随触发
      throttled('arg3')
      expect(fn).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(100)
      expect(fn).toHaveBeenCalledTimes(3)
      expect(fn).toHaveBeenNthCalledWith(3, 'arg3')
    })

    it('should call with first arguments within throttle window', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('arg1')
      throttled('arg2')
      throttled('arg3')

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('arg1')
    })

    it('should call with trailing arguments after wait time', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('arg1')
      vi.advanceTimersByTime(50)
      throttled('arg2')
      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(2)
      expect(fn).toHaveBeenNthCalledWith(1, 'arg1')
      expect(fn).toHaveBeenNthCalledWith(2, 'arg2')
    })

    it('should handle multiple throttles independently', () => {
      const fn1 = vi.fn()
      const fn2 = vi.fn()
      const throttled1 = throttle(fn1, 100)
      const throttled2 = throttle(fn2, 200)

      throttled1('fn1')
      throttled2('fn2')

      throttled1('fn1-again')
      throttled2('fn2-again')

      vi.advanceTimersByTime(100)

      expect(fn1).toHaveBeenCalledTimes(2)
      expect(fn2).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(100)

      expect(fn2).toHaveBeenCalledTimes(2)
    })
  })

  describe('memoize', () => {
    it('should memoize function results', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(5)).toBe(10)
      expect(memoized(5)).toBe(10)

      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should handle multiple arguments', () => {
      const fn = vi.fn((a: number, b: number) => a + b)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(3, 4)).toBe(7)
      expect(memoized(3, 4)).toBe(7)

      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should cache different arguments separately', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(5)).toBe(10)
      expect(memoized(10)).toBe(20)
      expect(memoized(5)).toBe(10)

      expect(fn).toHaveBeenCalledTimes(2)
    })

    it('should support custom cache key function', () => {
      const fn = vi.fn((obj: { id: number }) => obj.id * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn, {
        key: obj => String(obj.id),
      })

      const obj1 = { id: 5 }
      const obj2 = { id: 5 }

      expect(memoized(obj1)).toBe(10)
      expect(memoized(obj2)).toBe(10)

      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should support custom cache', () => {
      const fn = vi.fn((x: number) => x * 2)
      const cache = new Map()
      assertMemoizable(fn)
      const memoized = memoize(fn, { cache })

      expect(memoized(5)).toBe(10)
      expect(memoized(5)).toBe(10)

      expect(cache.size).toBe(1)
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should support TTL', () => {
      vi.useFakeTimers()

      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn, { ttl: 1000 })

      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(500)
      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(1) // Still cached

      vi.advanceTimersByTime(600)
      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(2) // Cache expired

      vi.useRealTimers()
    })

    it('should support max cache size', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn, { maxSize: 3 })

      memoized(1)
      memoized(2)
      memoized(3)
      memoized(4)

      expect(fn).toHaveBeenCalledTimes(4)

      memoized(1)
      expect(fn).toHaveBeenCalledTimes(5) // Evicted
    })

    it('should handle errors', () => {
      const fn = vi.fn((_x: number) => {
        throw new Error('Function error')
      })
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(() => memoized(1)).toThrow('Function error')
      expect(() => memoized(1)).toThrow('Function error')

      expect(fn).toHaveBeenCalledTimes(2) // Errors are not cached by default
    })

    it('should support caching errors when enabled', () => {
      const fn = vi.fn((_x: number) => {
        throw new Error('Function error')
      })
      assertMemoizable(fn)
      const memoized = memoize(fn, { cacheErrors: true })

      expect(() => memoized(1)).toThrow('Function error')
      expect(() => memoized(1)).toThrow('Function error')

      expect(fn).toHaveBeenCalledTimes(1) // Error is cached
    })

    it('should clear cache', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(1)

      memoized.clear()

      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(2)
    })

    it('should get cache size', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized.size).toBe(0)

      memoized(1)
      memoized(2)
      memoized(3)

      expect(memoized.size).toBe(3)
    })

    it('should check if value is cached', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized.has(5)).toBe(false)

      memoized(5)

      expect(memoized.has(5)).toBe(true)
    })

    it('should delete cached value', () => {
      const fn = vi.fn((x: number) => x * 2)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      memoized(5)
      expect(memoized.has(5)).toBe(true)

      memoized.delete(5)
      expect(memoized.has(5)).toBe(false)

      memoized(5)
      expect(fn).toHaveBeenCalledTimes(2)
    })

    it('should handle async functions', async () => {
      const fn = vi.fn(async (x: number) => {
        await sleep(10)
        return x * 2
      })
      assertMemoizable(fn)
      const memoized = memoize(fn)

      const result1 = await memoized(5)
      const result2 = await memoized(5)

      expect(result1).toBe(10)
      expect(result2).toBe(10)
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should handle functions with this context', function () {
      const obj = {
        multiplier: 3,
        multiply: function (x: number) {
          return x * this.multiplier
        },
      }

      const boundMultiply = obj.multiply.bind(obj)
      assertMemoizable(boundMultiply)
      const memoized = memoize(boundMultiply)

      expect(memoized(5)).toBe(15)
      expect(memoized(5)).toBe(15)
    })
  })

  describe('retry (兼容转发层)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should not retry when the first attempt succeeds', async () => {
      const fn = vi.fn(async () => 'ok')
      const onRetry = vi.fn()

      const settled = await retry(fn, 3, 100, 30000, onRetry)

      expect(settled).toBe('ok')
      expect(fn).toHaveBeenCalledTimes(1)
      expect(onRetry).not.toHaveBeenCalled()
    })

    it('should treat maxRetries as total attempts (maxRetries=3 -> 3 calls)', async () => {
      const fn = vi.fn(async () => {
        throw new Error('always fails')
      })

      const settled = await driveTimers(retry(fn, 3, 100))

      expect(settled.ok).toBe(false)
      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('should perform a single attempt when maxRetries=1', async () => {
      const fn = vi.fn(async () => {
        throw new Error('always fails')
      })

      await driveTimers(retry(fn, 1, 100))

      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should throw the original error instance when all attempts fail', async () => {
      const originalError = new Error('boom')
      const fn = vi.fn(async () => {
        throw originalError
      })

      const settled = await driveTimers(retry(fn, 3, 100))

      expect(settled.ok).toBe(false)
      if (settled.ok) throw new Error('unreachable')
      // 必须是原始实例，不是被包装过的错误
      expect(settled.error).toBe(originalError)
    })

    it('should call onRetry with (error, attempt) in legacy order, attempt starting at 1', async () => {
      const firstError = new Error('first')
      const secondError = new Error('second')
      let call = 0
      const fn = vi.fn(async () => {
        call += 1
        throw call === 1 ? firstError : secondError
      })
      const onRetry = vi.fn()

      await driveTimers(retry(fn, 3, 100, 30000, onRetry))

      expect(onRetry).toHaveBeenCalledTimes(2)
      expect(onRetry).toHaveBeenNthCalledWith(1, firstError, 1)
      expect(onRetry).toHaveBeenNthCalledWith(2, secondError, 2)
      // 参数顺序必须是 (error, attempt) —— retry.ts 的 (attempt, error, delay) 顺序不适用
      const firstArgs = onRetry.mock.calls[0]
      expect(firstArgs[0]).toBeInstanceOf(Error)
      expect(typeof firstArgs[1]).toBe('number')
    })

    it('should use deterministic exponential delay of delay * 2^(attempt-1)', async () => {
      const callTimes: number[] = []
      const fn = vi.fn(async () => {
        callTimes.push(Date.now())
        throw new Error('boom')
      })

      const settled = toSettled(retry(fn, 3, 100))

      // 第一次尝试同步发生
      expect(fn).toHaveBeenCalledTimes(1)
      await flushMicrotasks()

      // 第 1 次重试延迟 = 100
      await vi.advanceTimersByTimeAsync(99)
      expect(fn).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(fn).toHaveBeenCalledTimes(2)

      // 第 2 次重试延迟 = 200
      await vi.advanceTimersByTimeAsync(199)
      expect(fn).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(fn).toHaveBeenCalledTimes(3)

      const result = await settled
      expect(result.ok).toBe(false)

      const base = callTimes[0]
      expect(callTimes[1] - base).toBe(100)
      expect(callTimes[2] - base).toBe(300)
    })

    it('should cap the delay at maxDelay', async () => {
      const callTimes: number[] = []
      const fn = vi.fn(async () => {
        callTimes.push(Date.now())
        throw new Error('boom')
      })

      const settled = toSettled(retry(fn, 3, 1000, 1500))

      await flushMicrotasks()
      // 第 1 次重试延迟 = min(1000, 1500) = 1000
      await vi.advanceTimersByTimeAsync(1000)
      expect(fn).toHaveBeenCalledTimes(2)
      // 第 2 次重试延迟 = min(2000, 1500) = 1500（被 maxDelay 截断）
      await vi.advanceTimersByTimeAsync(1499)
      expect(fn).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(fn).toHaveBeenCalledTimes(3)

      await settled

      const base = callTimes[0]
      expect(callTimes[1] - base).toBe(1000)
      expect(callTimes[2] - base).toBe(2500)
    })

    it('should retry non-network errors unconditionally (legacy behaviour)', async () => {
      // 旧实现对任何失败都重试；retry.ts 的默认策略只对网络类错误重试，
      // 兼容层必须显式覆盖这一差异。
      const fn = vi.fn(async () => {
        throw new Error('boom')
      })

      await driveTimers(retry(fn, 3, 100))

      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('should retry non-Error throwables as well', async () => {
      const fn = vi.fn(async () => {
        throw 'string failure'
      })
      const onRetry = vi.fn()

      const settled = await driveTimers(retry(fn, 2, 100, 30000, onRetry))

      expect(settled.ok).toBe(false)
      expect(fn).toHaveBeenCalledTimes(2)
      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(onRetry.mock.calls[0][0]).toBe('string failure')
      expect(onRetry.mock.calls[0][1]).toBe(1)
    })
  })

  describe('LRUCache / createCache 再导出', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('should support basic read and write', () => {
      const cache = new LRUCache<string>(10)

      expect(cache.get('missing')).toBeNull()
      expect(cache.has('missing')).toBe(false)

      cache.set('a', 'value-a')

      expect(cache.get('a')).toBe('value-a')
      expect(cache.has('a')).toBe(true)
      expect(cache.size).toBe(1)
      expect(cache.getCacheSize()).toBe(1)
    })

    it('should delete and clear entries', () => {
      const cache = new LRUCache<string>(10)
      cache.set('a', '1')
      cache.set('b', '2')

      cache.delete('a')
      expect(cache.get('a')).toBeNull()
      expect(cache.size).toBe(1)

      cache.clear()
      expect(cache.size).toBe(0)
      expect(cache.get('b')).toBeNull()
    })

    it('should expire entries after their TTL', () => {
      const cache = new LRUCache<string>(10)
      cache.set('a', 'value-a', 1000)

      vi.advanceTimersByTime(500)
      expect(cache.get('a')).toBe('value-a')

      vi.advanceTimersByTime(501)
      expect(cache.get('a')).toBeNull()
      expect(cache.has('a')).toBe(false)
    })

    it('should evict the least recently used entry when size limit is reached', () => {
      const cache = new LRUCache<string>(2)
      cache.set('a', 'A')
      cache.set('b', 'B')

      // 访问 a，使 b 成为 LRU
      expect(cache.get('a')).toBe('A')

      cache.set('c', 'C')

      expect(cache.get('b')).toBeNull()
      expect(cache.get('a')).toBe('A')
      expect(cache.get('c')).toBe('C')
      expect(cache.size).toBe(2)
    })

    it('should never exceed the configured size limit', () => {
      const cache = new LRUCache<string>(3)
      cache.set('a', 'A')
      cache.set('b', 'B')
      cache.set('c', 'C')
      cache.set('d', 'D')

      expect(cache.size).toBe(3)
      expect(cache.get('a')).toBeNull()
      expect(cache.get('d')).toBe('D')
    })

    it('should behave identically to the direct @/lib/cache/lru-cache implementation', () => {
      const viaAsync = new LRUCache<string>(2)
      const viaDirect = new DirectLRUCache<string>(2)

      const script = (cache: LRUCache<string>): unknown[] => {
        cache.set('a', 'A')
        cache.set('b', 'B')
        const afterSet = [cache.get('a'), cache.get('b'), cache.size]
        cache.set('c', 'C')
        const afterEvict = [cache.get('a'), cache.get('b'), cache.get('c'), cache.size]
        cache.delete('c')
        const afterDelete = [cache.get('c'), cache.size]
        return [...afterSet, ...afterEvict, ...afterDelete]
      }

      expect(script(viaAsync)).toEqual(script(viaDirect))
    })

    it('should create a cache with a fixed TTL through createCache', () => {
      const cache = createCache<string>(1000)
      const key = 'async-retry-create-cache-key'

      cache.set(key, 'value-a')

      expect(cache.get(key)).toBe('value-a')
      expect(cache.has(key)).toBe(true)

      vi.advanceTimersByTime(1001)

      expect(cache.get(key)).toBeNull()
      expect(cache.has(key)).toBe(false)

      cache.delete(key)
      expect(cache.size).toBeGreaterThanOrEqual(0)
    })
  })

  describe('integration tests', () => {
    it('should work with debounce and memoize together', () => {
      vi.useFakeTimers()

      const fn = vi.fn((x: string) => x.toUpperCase())
      assertMemoizable(fn)
      const memoized = memoize(fn)
      const debounced = debounce(memoized, 100)

      debounced('hello')
      debounced('world')

      expect(fn).not.toHaveBeenCalled()

      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('world')

      vi.useRealTimers()
    })

    it('should work with throttle and memoize together', () => {
      vi.useFakeTimers()

      const fn = vi.fn((x: string) => x.toUpperCase())
      assertMemoizable(fn)
      const memoized = memoize(fn)
      const throttled = throttle(memoized, 100)

      throttled('hello')
      expect(fn).toHaveBeenCalledTimes(1)

      throttled('hello')
      expect(fn).toHaveBeenCalledTimes(1) // 窗口内：throttle 缓冲（尚未进 memoize）

      vi.advanceTimersByTime(100)

      // 窗口结束的尾随调用再次进入 memoize('hello')，命中缓存不执行 fn
      expect(fn).toHaveBeenCalledTimes(1)

      throttled('world')
      // 'world' 在尾随窗口内，仅缓冲
      expect(fn).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(100)
      // 尾随调用执行 memoize('world')，fn 第二次执行
      expect(fn).toHaveBeenCalledTimes(2)

      vi.useRealTimers()
    })

    it('should handle rapid successive calls with debounce', () => {
      vi.useFakeTimers()

      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      for (let i = 0; i < 100; i++) {
        debounced(i)
      }

      expect(fn).not.toHaveBeenCalled()

      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith(99)

      vi.useRealTimers()
    })
  })

  describe('edge cases', () => {
    it('should handle undefined arguments', () => {
      const fn = vi.fn((x?: number) => x ?? 0)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(undefined)).toBe(0)
      expect(memoized(undefined)).toBe(0)
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should handle null arguments', () => {
      const fn = vi.fn((x: any) => x)
      assertMemoizable(fn)
      const memoized = memoize(fn)

      expect(memoized(null)).toBe(null)
      expect(memoized(null)).toBe(null)
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should handle function arguments', () => {
      const fn = vi.fn((func: () => string) => func())
      assertMemoizable(fn)
      const memoized = memoize(fn)

      const func = () => 'hello'

      expect(memoized(func)).toBe('hello')
      expect(memoized(func)).toBe('hello')
      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('should handle zero wait time for debounce', () => {
      vi.useFakeTimers()

      const fn = vi.fn()
      const debounced = debounce(fn, 0)

      debounced('arg')

      expect(fn).not.toHaveBeenCalled()

      vi.advanceTimersByTime(0)

      expect(fn).toHaveBeenCalledTimes(1)

      vi.useRealTimers()
    })

    it('should handle zero wait time for throttle', () => {
      vi.useFakeTimers()

      const fn = vi.fn()
      const throttled = throttle(fn, 0)

      throttled('arg1')
      expect(fn).toHaveBeenCalledTimes(1)

      throttled('arg2')
      expect(fn).toHaveBeenCalledTimes(2) // No throttling with 0ms

      vi.useRealTimers()
    })
  })
})
