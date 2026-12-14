/**
 * T-A — utils/retry 的 maxRetries 上限回归测试
 *
 * 缺陷：defaultShouldRetry 内部硬编码 `attempt > 3` 提前 return false，
 * 导致调用方传入的 maxRetries 完全失效：
 *   - 传大值（如 10）时上限被吞掉，只尝试 1 次；
 *   - 传小值（如 0/1）时仍会重试到 3 次。
 *
 * 契约（本文件锁定）：
 *   - maxRetries = 首次失败后最多再试次数 → 总尝试次数 = maxRetries + 1；
 *   - 上限以 options.maxRetries 为唯一权威（默认 3）；
 *   - 显式传入 shouldRetry 时完全尊重调用方策略，但 maxRetries 上限仍兜底。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { retry } from '../retry'

/** 极小延迟 + 关闭抖动，让测试快速稳定 */
const FAST = { initialDelay: 1, maxDelay: 2, backoffFactor: 1, jitter: false } as const

afterEach(() => {
  vi.useRealTimers()
})

/** 统计调用次数并始终抛出可重试的网络错误 */
function makeFailingFn(message = 'network error') {
  return vi.fn(async () => {
    throw new Error(message)
  })
}

describe('retry() — maxRetries 是唯一权威上限', () => {
  it('maxRetries: 10 → 恰好尝试 11 次（1 次首发 + 10 次重试）', async () => {
    const fn = makeFailingFn()

    await expect(retry(fn, { maxRetries: 10, ...FAST })).rejects.toThrow('network error')

    expect(fn).toHaveBeenCalledTimes(11)
  })

  it('maxRetries: 0 → 恰好尝试 1 次，不做任何重试', async () => {
    const fn = makeFailingFn()

    await expect(retry(fn, { maxRetries: 0, ...FAST })).rejects.toThrow('network error')

    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('maxRetries: 1 → 恰好尝试 2 次', async () => {
    const fn = makeFailingFn()

    await expect(retry(fn, { maxRetries: 1, ...FAST })).rejects.toThrow('network error')

    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('maxRetries: 3（默认路径）→ 恰好尝试 4 次', async () => {
    const fn = makeFailingFn()

    await expect(retry(fn, { maxRetries: 3, ...FAST })).rejects.toThrow('network error')

    expect(fn).toHaveBeenCalledTimes(4)
  })

  it('不传 options → 使用默认 maxRetries=3，恰好尝试 4 次', async () => {
    const fn = makeFailingFn()

    await expect(retry(fn, { ...FAST })).rejects.toThrow('network error')

    expect(fn).toHaveBeenCalledTimes(4)
  })

  it('成功路径不受 maxRetries 影响：第 2 次成功即返回', async () => {
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls < 2) throw new Error('timeout while connecting')
      return 'ok'
    })

    await expect(retry(fn, { maxRetries: 5, ...FAST })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

describe('retry() — 可重试性判定与上限的关系', () => {
  it('网络类错误（message 含 network）在 maxRetries 范围内会重试', async () => {
    const fn = makeFailingFn('network unreachable')

    await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toThrow('network unreachable')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('超时类错误（message 含 timeout）在 maxRetries 范围内会重试', async () => {
    const fn = makeFailingFn('timeout exceeded')

    await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toThrow('timeout exceeded')
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('不可重试错误（普通 Error "boom"）不重试，只尝试 1 次', async () => {
    const fn = makeFailingFn('boom')

    await expect(retry(fn, { maxRetries: 10, ...FAST })).rejects.toThrow('boom')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('显式传入 shouldRetry: () => false 时不重试', async () => {
    const fn = makeFailingFn('network error')

    await expect(
      retry(fn, { maxRetries: 10, ...FAST, shouldRetry: () => false })
    ).rejects.toThrow('network error')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('显式传入 shouldRetry: () => true 时遵守 maxRetries 上限', async () => {
    const fn = makeFailingFn('boom')

    await expect(
      retry(fn, { maxRetries: 4, ...FAST, shouldRetry: () => true })
    ).rejects.toThrow('boom')
    expect(fn).toHaveBeenCalledTimes(5)
  })

  it('显式传入的 shouldRetry 收到当前错误与尝试序号', async () => {
    const fn = makeFailingFn('network error')
    const shouldRetry = vi.fn((_error: unknown, _attempt: number) => true)

    await expect(retry(fn, { maxRetries: 2, ...FAST, shouldRetry })).rejects.toThrow()

    expect(shouldRetry).toHaveBeenCalledTimes(3)
    expect(shouldRetry.mock.calls[0][1]).toBe(1)
    expect(shouldRetry.mock.calls[2][1]).toBe(3)
  })

  it('AbortError 不重试', async () => {
    const fn = vi.fn(() => {
      throw new DOMException('Aborted', 'AbortError')
    })

    await expect(retry(fn, { maxRetries: 10, ...FAST })).rejects.toThrow()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('AbortError（name 命中，不依赖 DOMException 构造）同样不重试', async () => {
    const err = new Error('aborted')
    err.name = 'AbortError'
    const fn = vi.fn(async () => {
      throw err
    })

    await expect(retry(fn, { maxRetries: 10, ...FAST })).rejects.toThrow('aborted')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
