/**
 * R281-B —— `src/lib/api/timeout-wrapper.ts` 直测覆盖
 *
 * 契约来源：直接阅读生产源码 + 临时探针实测（探针已删除）。
 * 本文件只锁定**现状行为**，不修改任何生产代码。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  withTimeout,
  withTimeoutPromise,
  withTimeoutApi,
  withTimeoutDefault,
  withMeasurement,
  withTimeoutAndMeasurement,
  TimeoutError,
  TimeoutPresets,
} from '../timeout-wrapper'
import { logger } from '../../logger'

describe('R281-B timeout-wrapper', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('TimeoutError', () => {
    it('默认 name 为 TimeoutError，默认消息为 Operation timed out', () => {
      const err = new TimeoutError()
      expect(err.name).toBe('TimeoutError')
      expect(err.message).toBe('Operation timed out')
      expect(err).toBeInstanceOf(Error)
    })

    it('可传入自定义消息', () => {
      expect(new TimeoutError('自定义超时').message).toBe('自定义超时')
    })
  })

  describe('withTimeout', () => {
    it('快函数在超时前返回结果并透传参数', async () => {
      const fn = withTimeout(async (a: unknown, b: unknown) => `${a}-${b}`, 1000)
      await expect(fn('x', 'y')).resolves.toBe('x-y')
    })

    it('成功路径清除挂起的定时器', async () => {
      const fn = withTimeout(async () => 'v', 1000)
      await fn()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('超时抛出 TimeoutError，消息含超时毫秒数', async () => {
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100)
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
    })

    it('超时消息格式为 Operation timed out after <ms>ms', async () => {
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 250)
      const assertion = expect(fn()).rejects.toThrow('Operation timed out after 250ms')
      await vi.advanceTimersByTimeAsync(300)
      await assertion
    })

    it('默认超时为 30000ms', async () => {
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 40000)))
      const assertion = expect(fn()).rejects.toThrow('Operation timed out after 30000ms')
      await vi.advanceTimersByTimeAsync(30050)
      await assertion
    })

    it('超时后原操作仍会继续执行（不中断底层 promise）', async () => {
      const inner = vi.fn(async () => {
        await new Promise(r => setTimeout(r, 500))
        return 'late'
      })
      const fn = withTimeout(inner, 100)
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      await vi.advanceTimersByTimeAsync(500)
      expect(inner).toHaveBeenCalledTimes(1)
    })

    it('非超时错误原样透传且不是 TimeoutError', async () => {
      const fn = withTimeout(async () => {
        throw new Error('业务错误')
      }, 1000)
      await expect(fn()).rejects.toThrow('业务错误')
      await expect(fn()).rejects.not.toBeInstanceOf(TimeoutError)
    })

    it('非超时错误路径也会清除定时器', async () => {
      const fn = withTimeout(async () => {
        throw new Error('e')
      }, 1000)
      await fn().catch(() => undefined)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('超时时记录 logger.warn，携带 timeoutMs 与操作名', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100, 'zh', 'myOp')
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toBe('Operation timed out: myOp')
      expect(warn.mock.calls[0][1]).toMatchObject({ timeoutMs: 100 })
    })

    it('超时时无参数时 logger.warn 不带 args 字段', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100)
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn.mock.calls[0][1]).toMatchObject({ args: undefined })
    })

    it('未显式传 operationName 时使用被包装函数的函数名', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const named = async function fetchData() {
        await new Promise(r => setTimeout(r, 5000))
        return 'v'
      }
      const fn = withTimeout(named, 100)
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn.mock.calls[0][0]).toBe('Operation timed out: fetchData')
    })

    it('超时时 logger.warn 携带调用参数', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withTimeout((a: unknown) => new Promise(r => setTimeout(r, 5000)), 100)
      const assertion = expect(fn('arg-1')).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn.mock.calls[0][1]).toMatchObject({ args: ['arg-1'] })
    })

    it('匿名函数时 logger.warn 的操作名回退为 anonymous', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100)
      const assertion = expect(fn()).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn.mock.calls[0][0]).toBe('Operation timed out: anonymous')
    })
  })

  describe('withTimeoutPromise', () => {
    it('快速完成的 promise 原样 resolve', async () => {
      await expect(withTimeoutPromise(Promise.resolve('ok'), 1000)).resolves.toBe('ok')
    })

    it('完成后清除定时器', async () => {
      await withTimeoutPromise(Promise.resolve('ok'), 1000)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('原 promise 拒绝时错误透传并清除定时器', async () => {
      await expect(withTimeoutPromise(Promise.reject(new Error('boom')), 1000)).rejects.toThrow('boom')
      expect(vi.getTimerCount()).toBe(0)
    })

    it('超时抛 TimeoutError', async () => {
      const slow = new Promise(r => setTimeout(r, 9999))
      const assertion = expect(withTimeoutPromise(slow, 50)).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(60)
      await assertion
    })

    it('超时消息含超时毫秒数', async () => {
      const slow = new Promise(r => setTimeout(r, 9999))
      const assertion = expect(withTimeoutPromise(slow, 80)).rejects.toThrow(
        'Operation timed out after 80ms'
      )
      await vi.advanceTimersByTimeAsync(90)
      await assertion
    })

    it('默认超时为 30000ms', async () => {
      const slow = new Promise(r => setTimeout(r, 40000))
      const assertion = expect(withTimeoutPromise(slow)).rejects.toThrow(
        'Operation timed out after 30000ms'
      )
      await vi.advanceTimersByTimeAsync(30050)
      await assertion
    })
  })

  describe('withTimeoutApi', () => {
    it('成功时原样返回函数结果', async () => {
      const fn = withTimeoutApi(async () => ({ ok: true }), 1000)
      await expect(fn()).resolves.toEqual({ ok: true })
    })

    it('超时返回 503 响应，error.type 为 SERVICE_UNAVAILABLE', async () => {
      const fn = withTimeoutApi(() => new Promise(r => setTimeout(r, 5000)), 100)
      const promise = fn()
      await vi.advanceTimersByTimeAsync(150)
      const res = (await promise) as { status: number; json: () => Promise<unknown> }
      expect(res.status).toBe(503)
      const body = (await res.json()) as {
        success: boolean
        error: { type: string; message: string }
      }
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('SERVICE_UNAVAILABLE')
    })

    it('超时消息中包含超时毫秒数', async () => {
      const fn = withTimeoutApi(() => new Promise(r => setTimeout(r, 5000)), 100)
      const promise = fn()
      await vi.advanceTimersByTimeAsync(150)
      const res = (await promise) as { json: () => Promise<unknown> }
      const body = (await res.json()) as { error: { message: string } }
      expect(body.error.message).toContain('(100ms)')
    })

    it('非超时错误继续抛出而不是转成 503', async () => {
      const fn = withTimeoutApi(async () => {
        throw new Error('other')
      }, 1000)
      await expect(fn()).rejects.toThrow('other')
    })
  })

  describe('withTimeoutDefault', () => {
    it('成功时返回真实结果', async () => {
      await expect(withTimeoutDefault(async () => 'real', 1000, 'fallback')).resolves.toBe('real')
    })

    it('超时返回默认值', async () => {
      const slow = () => new Promise(r => setTimeout(r, 5000))
      const promise = withTimeoutDefault(slow as never, 100, 'fallback' as never)
      const assertion = expect(promise).resolves.toBe('fallback')
      await vi.advanceTimersByTimeAsync(150)
      await assertion
    })

    it('超时时记录 logger.warn', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const slow = () => new Promise(r => setTimeout(r, 5000))
      const promise = withTimeoutDefault(slow as never, 100, 'fallback' as never)
      const assertion = expect(promise).resolves.toBe('fallback')
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn).toHaveBeenCalledWith('Operation timed out, returning default value')
    })

    it('非超时错误仍然抛出', async () => {
      await expect(
        withTimeoutDefault(async () => {
          throw new Error('real')
        }, 1000, 'x')
      ).rejects.toThrow('real')
    })
  })

  describe('withMeasurement', () => {
    it('成功时记录 logger.info 并返回结果', async () => {
      const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined)
      await expect(withMeasurement(async () => 'v', 'op')).resolves.toBe('v')
      expect(info).toHaveBeenCalledTimes(1)
      expect(info.mock.calls[0][0]).toBe('Function op completed')
      expect(info.mock.calls[0][1]).toMatchObject({ durationMs: 0 })
    })

    it('失败时记录 logger.error 并把错误抛出', async () => {
      const err = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
      await expect(
        withMeasurement(async () => {
          throw new Error('bad')
        }, 'op2')
      ).rejects.toThrow('bad')
      expect(err).toHaveBeenCalledTimes(1)
      expect(err.mock.calls[0][0]).toBe('Function op2 failed')
    })
  })

  describe('withTimeoutAndMeasurement', () => {
    it('成功时记录测量日志并返回结果', async () => {
      const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined)
      await expect(withTimeoutAndMeasurement(async () => 'v', 1000, 'op')).resolves.toBe('v')
      expect(info.mock.calls[0][0]).toBe('Function op completed')
    })

    it('超时抛出 TimeoutError 并记录超时告警', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
      const promise = withTimeoutAndMeasurement(
        () => new Promise(r => setTimeout(r, 5000)),
        100,
        'slow'
      )
      const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError)
      await vi.advanceTimersByTimeAsync(150)
      await assertion
      expect(warn.mock.calls[0][0]).toBe('Operation timed out: slow')
    })
  })

  describe('TimeoutPresets', () => {
    it('各档位数值固定', () => {
      expect(TimeoutPresets).toEqual({
        veryFast: 500,
        fast: 2000,
        medium: 10000,
        long: 30000,
        veryLong: 60000,
        extraLong: 120000,
      })
    })

    it('档位按耗时递增', () => {
      expect(TimeoutPresets.veryFast).toBeLessThan(TimeoutPresets.fast)
      expect(TimeoutPresets.fast).toBeLessThan(TimeoutPresets.medium)
      expect(TimeoutPresets.medium).toBeLessThan(TimeoutPresets.long)
      expect(TimeoutPresets.long).toBeLessThan(TimeoutPresets.veryLong)
      expect(TimeoutPresets.veryLong).toBeLessThan(TimeoutPresets.extraLong)
    })
  })
})
