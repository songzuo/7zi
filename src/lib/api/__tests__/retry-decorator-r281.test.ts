/**
 * R281-B —— `src/lib/api/retry-decorator.ts` 直测覆盖
 *
 * 契约来源：直接阅读生产源码 + 临时探针实测（探针已删除）。
 * 本文件只锁定**现状行为**，不修改任何生产代码。
 *
 * 注意：`withRetry` 的默认 `retryableErrors` 走「错误 message / stack 子串匹配」，
 * 因此测试里用 '503'、'ECONNRESET' 这类可命中默认列表的关键词来驱动重试。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { withRetry, getRetryInfo, RetryPresets } from '../retry-decorator'
import { logger } from '../../logger'

/** 关闭抖动，便于断言确定的退避时长 */
const noJitter = { jitter: false } as const

describe('R281-B retry-decorator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('withRetry — 成功路径', () => {
    it('首次即成功时直接返回结果，且不记录重试日志', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined)
      const fn = withRetry(async () => 'ok', { ...noJitter })
      await expect(fn()).resolves.toBe('ok')
      expect(warn).not.toHaveBeenCalled()
      expect(info).not.toHaveBeenCalled()
    })

    it('透传调用参数', async () => {
      const fn = withRetry(async (a: unknown, b: unknown) => `${a}+${b}`, { ...noJitter })
      await expect(fn(1, 2)).resolves.toBe('1+2')
    })

    it('中途成功：重试到第 3 次返回结果', async () => {
      const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined)
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          if (calls < 3) throw new Error('ECONNRESET down')
          return 'ok'
        },
        { maxRetries: 5, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await expect(promise).resolves.toBe('ok')
      expect(calls).toBe(3)
      expect(info).toHaveBeenCalledTimes(1)
      expect(info.mock.calls[0][0]).toBe('Retry succeeded on attempt 3')
      expect(info.mock.calls[0][1]).toMatchObject({ attempts: 3, totalDelay: 30 })
    })

    it('中途成功：退避时长按 2 的幂递增（10 → 20）', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          if (calls < 3) throw new Error('503 x')
          return 'ok'
        },
        { maxRetries: 5, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await promise
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      expect(delays).toEqual([10, 20])
    })
  })

  describe('withRetry — 耗尽后抛出', () => {
    it('重试次数为 maxRetries + 1 次后抛出原始错误', async () => {
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('HTTP 503 down')
        },
        { maxRetries: 2, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await expect(promise).rejects.toThrow('HTTP 503 down')
      expect(calls).toBe(3)
    })

    it('抛出的错误带 __retryAttempts 与 __retryConfig 元数据', async () => {
      const fn = withRetry(async () => {
        throw new Error('HTTP 503 down')
      }, { maxRetries: 2, initialDelay: 10, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      const err = (await settled) as Error & {
        __retryAttempts?: number
        __retryConfig?: Record<string, unknown>
      }
      expect(err.__retryAttempts).toBe(2)
      expect(err.__retryConfig).toEqual({
        maxRetries: 2,
        initialDelay: 10,
        backoffMultiplier: 2,
      })
    })

    it('耗尽时记录 logger.warn（重试提示 + 达到上限）', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('HTTP 503 down')
      }, { maxRetries: 2, initialDelay: 10, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await settled
      const messages = warn.mock.calls.map(c => c[0])
      expect(messages).toEqual(['Retry attempt 1/3', 'Retry attempt 2/3', 'Max retries reached'])
      expect(warn.mock.calls[0][1]).toMatchObject({ error: 'HTTP 503 down', delayMs: 10 })
      expect(warn.mock.calls[2][1]).toMatchObject({ maxRetries: 2, finalError: 'HTTP 503 down' })
    })

    it('maxRetries = 0 时只调用一次并立即抛出', async () => {
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('503 x')
        },
        { maxRetries: 0, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      await expect(promise).rejects.toThrow('503 x')
      expect(calls).toBe(1)
    })

    it('退避时长受 maxDelay 上限约束', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 3, initialDelay: 1000, maxDelay: 1500, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(20000)
      await settled
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      expect(delays).toEqual([1000, 1500, 1500])
    })

    it('backoffMultiplier 可自定义退避基数', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 2, initialDelay: 100, backoffMultiplier: 3, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(20000)
      await settled
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      expect(delays).toEqual([100, 300])
    })
  })

  describe('withRetry — 不可重试错误', () => {
    it('错误信息不含任何可重试关键词时立即停止', async () => {
      const debug = vi.spyOn(logger, 'debug').mockImplementation(() => undefined)
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('nope')
        },
        { maxRetries: 3, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      await expect(promise).rejects.toThrow('nope')
      expect(calls).toBe(1)
      expect(debug).toHaveBeenCalledWith('Error is not retryable', expect.any(Object))
    })

    it('不可重试错误同样带 __retryAttempts = 0', async () => {
      const fn = withRetry(async () => {
        throw new Error('nope')
      }, { maxRetries: 3, initialDelay: 10, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      const err = (await settled) as Error & { __retryAttempts?: number }
      expect(err.__retryAttempts).toBe(0)
    })

    it('shouldRetry 返回 false 时不重试', async () => {
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('503 x')
        },
        { maxRetries: 3, initialDelay: 10, ...noJitter, shouldRetry: () => false }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      await expect(promise).rejects.toThrow('503 x')
      expect(calls).toBe(1)
    })

    it('shouldRetry 收到当前 attempt（0 起）', async () => {
      const seen: number[] = []
      const fn = withRetry(
        async () => {
          throw new Error('503 x')
        },
        {
          maxRetries: 2,
          initialDelay: 10,
          ...noJitter,
          shouldRetry: (_e, attempt) => {
            seen.push(attempt)
            return true
          },
        }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await settled
      expect(seen).toEqual([0, 1, 2])
    })

    it('自定义 retryableErrors 可命中其它状态码', async () => {
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('HTTP 418 teapot')
        },
        { maxRetries: 2, initialDelay: 10, ...noJitter, retryableErrors: [418] }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await settled
      expect(calls).toBe(3)
    })

    it('stack 中含可重试关键词时也会重试', async () => {
      const err = new Error('weird')
      err.stack = 'Error: weird\n    at ETIMEDOUT somewhere'
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw err
        },
        { maxRetries: 1, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await settled
      expect(calls).toBe(2)
    })

    it('错误没有 stack 时不影响可重试判定', async () => {
      const err = new Error('503 x')
      err.stack = undefined
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw err
        },
        { maxRetries: 1, initialDelay: 10, ...noJitter }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      await settled
      expect(calls).toBe(2)
    })

    it('抛出非 Error 值时被包装成 Error', async () => {
      const fn = withRetry(
        async () => {
          throw 'string-err'
        },
        { maxRetries: 0 }
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      const err = (await settled) as Error & { __retryAttempts?: number }
      expect(err).toBeInstanceOf(Error)
      expect(err.message).toBe('string-err')
      expect(err.__retryAttempts).toBe(0)
    })
  })

  describe('withRetry — 抖动', () => {
    it('jitter 开启时退避时长落在 ±10% 区间内', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 1, initialDelay: 1000, jitter: true })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(5000)
      await settled
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      // maxRetries=1 → 共 2 次尝试，只有 1 次退避
      expect(delays).toHaveLength(1)
      for (const d of delays) {
        expect(d).toBeGreaterThanOrEqual(900)
        expect(d).toBeLessThanOrEqual(1100)
      }
    })

    it('Math.random = 1 时退避取上界 +10%', async () => {
      const rand = vi.spyOn(Math, 'random').mockReturnValue(1)
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 1, initialDelay: 1000, jitter: true })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(5000)
      await settled
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      expect(delays[0]).toBe(1100)
      rand.mockRestore()
    })

    it('Math.random = 0 时退避取下界 -10%（不为负）', async () => {
      const rand = vi.spyOn(Math, 'random').mockReturnValue(0)
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 1, initialDelay: 1000, jitter: true })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(5000)
      await settled
      const delays = warn.mock.calls
        .map(c => (c[1] as { delayMs?: number }).delayMs)
        .filter((d): d is number => typeof d === 'number')
      expect(delays[0]).toBe(900)
      rand.mockRestore()
    })
  })

  describe('getRetryInfo', () => {
    it('带重试元数据的错误可取出 attempts 与 config', async () => {
      const fn = withRetry(async () => {
        throw new Error('503 x')
      }, { maxRetries: 2, initialDelay: 10, ...noJitter })
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1000)
      const err = (await settled) as Error
      expect(getRetryInfo(err)).toEqual({
        attempts: 2,
        config: { maxRetries: 2, initialDelay: 10, backoffMultiplier: 2 },
      })
    })

    it('普通 Error / 字符串 / null 都返回 null', () => {
      expect(getRetryInfo(new Error('x'))).toBeNull()
      expect(getRetryInfo('str')).toBeNull()
      expect(getRetryInfo(null)).toBeNull()
    })
  })

  describe('RetryPresets', () => {
    it('预设内容固定', () => {
      expect(RetryPresets.conservative).toEqual({
        maxRetries: 5,
        initialDelay: 2000,
        maxDelay: 30000,
        backoffMultiplier: 2,
        jitter: true,
      })
      expect(RetryPresets.aggressive).toEqual({
        maxRetries: 3,
        initialDelay: 500,
        maxDelay: 5000,
        backoffMultiplier: 1.5,
        jitter: true,
      })
      expect(RetryPresets.rateLimited).toEqual({
        maxRetries: 5,
        initialDelay: 3000,
        maxDelay: 60000,
        backoffMultiplier: 2,
        retryableErrors: [429, 503, 502, 504],
        jitter: true,
      })
      expect(RetryPresets.once).toEqual({ maxRetries: 0 })
    })

    it('once 预设不重试', async () => {
      let calls = 0
      const fn = withRetry(
        async () => {
          calls++
          throw new Error('503 x')
        },
        RetryPresets.once
      )
      const promise = fn()
      const settled = promise.catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(100)
      await expect(promise).rejects.toThrow('503 x')
      expect(calls).toBe(1)
    })
  })
})
