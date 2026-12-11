/**
 * T889 — utils/async.retry 兼容转发等价性直测（R165-C utils 收敛）
 *
 * 唯一实现位于 utils/retry（对象参数版）；utils/async.retry 为旧签名转发层。
 * 本文件锁定转发的语义等价性（按旧内联实现的独立预期推导，不改源码）：
 * 1. maxRetries 是总尝试次数（含首次）：旧实现 for(attempt<maxRetries)，
 *    retry.ts 为 maxRetries+1 次尝试，故转发须 maxRetries-1。
 * 2. 旧实现对任何失败无条件重试（不按错误类型/状态码过滤）。
 * 3. 旧实现延迟确定性 delay*2^attempt（无抖动），转发 jitter=false；
 *    且 onRetry 收到的是当前失败次序（attempt 从 1 起），参数序 (error, attempt)。
 * 4. 达到上限后抛原始错误（不包装）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { retry } from '../async'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('async.retry 兼容转发（等价旧内联实现）', () => {
  it('首次成功不重试', async () => {
    const fn = vi.fn().mockResolvedValue('ok')
    await expect(retry(fn, 3, 1000)).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('maxRetries 是总尝试次数：传 3 至多调用 3 次（非 4 次）', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('boom'))
    const p = retry(fn, 3, 1000)
    p.catch(() => undefined)
    // 旧延迟序列（attempt 从 0）：1000, 2000
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(p).rejects.toThrow('boom')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('maxRetries=1 只尝试 1 次且不等待', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('once'))
    const p = retry(fn, 1, 1000)
    const assertion = expect(p).rejects.toThrow('once')
    await vi.advanceTimersByTimeAsync(0)
    await assertion
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('对任意错误都无条件重试（含不可重试类错误文案）', async () => {
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls < 3) throw new Error('validation failed: bad input')
      return 'recovered'
    })
    const p = retry(fn, 3, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(p).resolves.toBe('recovered')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('延迟序列为确定性 delay*2^n 且受 maxDelay 钳制（无抖动）', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('x'))
    const p = retry(fn, 4, 1000, 2500)
    p.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(999)
    expect(fn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1) // t=1000 第 1 次重试
    expect(fn).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fn).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1) // t=3000（+2000）第 2 次重试
    expect(fn).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(2499)
    expect(fn).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1) // t=5500（+2500 钳制：min(4000,2500)）第 3 次重试=第 4 次尝试
    expect(fn).toHaveBeenCalledTimes(4)
    await expect(p).rejects.toThrow('x')
  })

  it('onRetry 按 (error, attempt) 顺序回调，attempt 从 1 起，仅在会重试时触发', async () => {
    const onRetry = vi.fn()
    const fn = vi.fn().mockRejectedValue(new Error('nope'))
    const p = retry(fn, 3, 1000, 30000, onRetry)
    p.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(p).rejects.toThrow('nope')
    // 总 3 次尝试 -> 2 次重试回调，最后一次失败不回调
    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect((onRetry.mock.calls[0]?.[0] as Error).message).toBe('nope')
    expect(onRetry.mock.calls[0]?.[1]).toBe(1)
    expect(onRetry.mock.calls[1]?.[1]).toBe(2)
  })

  it('前两次失败第三次成功时 onRetry 不在成功后触发', async () => {
    const onRetry = vi.fn()
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls < 3) throw new Error('flaky')
      return 42
    })
    const p = retry(fn, 3, 100, 30000, onRetry)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(200)
    await expect(p).resolves.toBe(42)
    expect(onRetry).toHaveBeenCalledTimes(2)
  })

  it('默认值：不传参时总尝试 3 次、初始延迟 1000', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('dflt'))
    const p = retry(fn)
    p.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fn).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fn).toHaveBeenCalledTimes(3)
    await expect(p).rejects.toThrow('dflt')
  })
})
