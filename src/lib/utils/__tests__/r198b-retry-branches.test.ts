/**
 * R198-B — utils/retry 未覆盖分支补齐测试
 *
 * 既有覆盖：maxRetries 上限语义（retry-max-retries.test.ts）、
 * retry/retryWithResult/retryFetch/RetryCache 的主干路径
 * （src/lib/__tests__/utils-retry.test.ts，均用 fake timers）。
 *
 * 本文件锁定尚未被用例触达的分支（全部用真实极小延迟或 fake timers 跑通）：
 * - defaultShouldRetry 的状态码正则分支：message 含 `status NNN` 时
 *   408/429/5xx 子集可重试、其余状态码不可重试（含 `status503` 无空格形态）；
 * - defaultShouldRetry 的关键字分支：fetch / ECONNRESET / ETIMEDOUT；
 * - 以 Response 对象本身作为抛出错误时的可重试性判定；
 * - maxRetries 为负数时钳制为 0（只尝试一次）；
 * - timeout 选项：超时错误信息命中 `timeout` 关键字故默认可重试，
 *   以及「首次超时、再次成功」路径；
 * - AbortSignal：预取消时在 fn 调用后、await 前抛出 Operation cancelled；
 *   退避等待期间中止 → delay 以 `Delay cancelled` 拒绝并冒泡出 retry；
 *   withTimeout 等待期间中止 → 以 `Operation cancelled` 拒绝且不重试；
 * - 回调契约（retry.ts 选项形态）：onRetry 的 (attempt, error, delayMs)
 *   参数序与精确退避值（含 jitter 时 delay = floor(random * capped)）、
 *   onSuccess 的 (result, attempt)、onFailure 的 (error, attempts)；
 * - retryWithResult 在负 maxRetries 下的真实 attempts 计数；
 * - retryFetch 的 503 重试成功、503 耗尽后拒绝且错误携带 response、
 *   fetch 抛出不可重试普通错误时只调用一次；
 * - RetryCache：过期错误条目被重新执行、cleanup 只清过期条目保留新鲜条目、
 *   缓存错误以同一实例抛出。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RetryCache, retry, retryFetch, retryWithResult } from '../retry'

/** 极小延迟 + 关闭抖动，让真实计时器路径快速稳定 */
const FAST = { initialDelay: 1, maxDelay: 2, backoffFactor: 1, jitter: false } as const

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 始终抛出给定消息错误的可重试计数函数 */
function failingWith(message: string) {
  return vi.fn(async () => {
    throw new Error(message)
  })
}

describe('R198-B defaultShouldRetry — message 中的状态码正则分支', () => {
  it.each(['Request failed with status 503', 'upstream returned status 500', 'status503'])(
    '可重试状态码（%s）在 maxRetries 内会重试',
    async message => {
      const fn = failingWith(message)

      await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toThrow(message)
      expect(fn).toHaveBeenCalledTimes(3)
    }
  )

  it.each(['Request failed with status 404', 'bad request status 400', 'status 401 unauthorized'])(
    '不可重试状态码（%s）只尝试 1 次',
    async message => {
      const fn = failingWith(message)

      await expect(retry(fn, { maxRetries: 10, ...FAST })).rejects.toThrow(message)
      expect(fn).toHaveBeenCalledTimes(1)
    }
  )

  it('429 状态码可重试', async () => {
    const fn = failingWith('rate limited, status 429')

    await expect(retry(fn, { maxRetries: 1, ...FAST })).rejects.toThrow('status 429')
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

describe('R198-B defaultShouldRetry — 网络关键字分支', () => {
  it.each(['fetch failed', 'Network Error'])(
    '小写关键字错误（%s）可重试',
    async message => {
      const fn = failingWith(message)

      await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toThrow(message)
      expect(fn).toHaveBeenCalledTimes(3)
    }
  )

  // 已知缺陷（R198-B 报告，不在本轮修复）：defaultShouldRetry 先对 message
  // 做 toLowerCase()，再用大写字面量 'ECONNRESET' / 'ETIMEDOUT' 做 includes，
  // 恒不命中 —— 真实 Node.js 网络错误码（大写）当前不会被默认策略重试。
  // 本用例锁定现行行为，待实现改为大小写不敏感或比对小写后需同步更新。
  it.each(['read ECONNRESET', 'connect ETIMEDOUT'])(
    '已知缺陷：大写错误码（%s）现行行为为不重试（toLowerCase 后比对大写字面量恒不命中）',
    async message => {
      const fn = failingWith(message)

      await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toThrow(message)
      expect(fn).toHaveBeenCalledTimes(1)
    }
  )
})

describe('R198-B defaultShouldRetry — Response 对象作为错误', () => {
  it('抛出 503 Response 时可重试至上限', async () => {
    const fn = vi.fn(async () => {
      throw new Response(null, { status: 503 })
    })

    await expect(retry(fn, { maxRetries: 2, ...FAST })).rejects.toBeInstanceOf(Response)
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('抛出 404 Response 时不重试', async () => {
    const fn = vi.fn(async () => {
      throw new Response(null, { status: 404 })
    })

    await expect(retry(fn, { maxRetries: 5, ...FAST })).rejects.toBeInstanceOf(Response)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('R198-B retry() — maxRetries 负数钳制', () => {
  it('maxRetries: -5 → 钳制为 0，只尝试 1 次', async () => {
    const fn = failingWith('network error')

    await expect(retry(fn, { maxRetries: -5, ...FAST })).rejects.toThrow('network error')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('R198-B retry() — timeout 选项分支', () => {
  it('永不落定的 fn 在每次尝试超时后按默认策略重试并最终拒绝', async () => {
    const fn = vi.fn(() => new Promise<string>(() => {}))

    await expect(retry(fn, { maxRetries: 2, timeout: 5, ...FAST })).rejects.toThrow(
      'Timeout after 5ms'
    )
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('首次超时、第二次成功时返回成功结果', async () => {
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls === 1) {
        return new Promise<string>(() => {})
      }
      return 'late ok'
    })

    await expect(retry(fn, { maxRetries: 2, timeout: 5, ...FAST })).resolves.toBe('late ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('永不超时（很快成功）时 timeout 不影响结果', async () => {
    const fn = vi.fn(async () => 'fast')

    await expect(retry(fn, { maxRetries: 0, timeout: 1000, ...FAST })).resolves.toBe('fast')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('R198-B retry() — AbortSignal 分支', () => {
  it('信号预先中止：抛出 Operation cancelled 且 onFailure 收到 (error, 1)', async () => {
    const controller = new AbortController()
    controller.abort()
    const onFailure = vi.fn()
    const fn = failingWith('network error')

    await expect(
      retry(fn, { maxRetries: 5, ...FAST, signal: controller.signal, onFailure })
    ).rejects.toThrow('Operation cancelled')

    // 现行实现先调用 fn() 再检查 signal，fn 被调用 1 次后即以 cancelled 拒绝、不再重试
    expect(fn).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(onFailure.mock.calls[0]?.[1]).toBe(1)
    expect((onFailure.mock.calls[0]?.[0] as Error).message).toBe('Operation cancelled')
  })

  it('退避等待期间中止：以 Delay cancelled 拒绝，fn 只被调用 1 次', async () => {
    const controller = new AbortController()
    const fn = failingWith('network error')

    const promise = retry(fn, {
      maxRetries: 5,
      initialDelay: 200,
      maxDelay: 200,
      backoffFactor: 1,
      jitter: false,
      signal: controller.signal,
    })
    // 在退避等待窗口内中止
    const abortTimer = setTimeout(() => controller.abort(), 10)

    await expect(promise).rejects.toThrow('Delay cancelled')
    clearTimeout(abortTimer)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('withTimeout 等待期间中止：以 Operation cancelled 拒绝且不重试', async () => {
    const controller = new AbortController()
    const fn = vi.fn(() => new Promise<string>(() => {}))

    const promise = retry(fn, {
      maxRetries: 3,
      timeout: 1000,
      signal: controller.signal,
      ...FAST,
    })
    const abortTimer = setTimeout(() => controller.abort(), 10)

    await expect(promise).rejects.toThrow('Operation cancelled')
    clearTimeout(abortTimer)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('未中止信号不影响正常成功路径', async () => {
    const controller = new AbortController()
    const fn = vi.fn(async () => 'ok')

    await expect(retry(fn, { maxRetries: 2, signal: controller.signal, ...FAST })).resolves.toBe(
      'ok'
    )
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('R198-B retry() — 回调契约（attempt, error, delayMs）', () => {
  it('onRetry 按 (attempt, error, delay) 顺序回调，退避值精确（无抖动）', async () => {
    const onRetry = vi.fn()
    const onSuccess = vi.fn()
    const onFailure = vi.fn()
    let calls = 0
    const boom = new Error('network down')
    const fn = vi.fn(async () => {
      calls++
      if (calls < 3) throw boom
      return 'done'
    })

    const result = await retry(fn, {
      maxRetries: 5,
      initialDelay: 10,
      maxDelay: 1000,
      backoffFactor: 2,
      jitter: false,
      onRetry,
      onSuccess,
      onFailure,
    })

    expect(result).toBe('done')
    expect(onRetry).toHaveBeenCalledTimes(2)
    // attempt 1: 10 * 2^0 = 10；attempt 2: 10 * 2^1 = 20
    expect(onRetry).toHaveBeenNthCalledWith(1, 1, boom, 10)
    expect(onRetry).toHaveBeenNthCalledWith(2, 2, boom, 20)
    expect(onSuccess).toHaveBeenCalledWith('done', 3)
    expect(onFailure).not.toHaveBeenCalled()
  })

  it('jitter 开启时 delay = floor(random * cappedDelay)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const onRetry = vi.fn()
    const fn = failingWith('network error')

    await expect(
      retry(fn, {
        maxRetries: 1,
        initialDelay: 100,
        maxDelay: 1000,
        backoffFactor: 2,
        jitter: true,
        onRetry,
      })
    ).rejects.toThrow('network error')

    // capped = min(100 * 2^0, 1000) = 100；floor(0.5 * 100) = 50
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onRetry.mock.calls[0]?.[2]).toBe(50)
  })

  it('耗尽重试时 onFailure 收到 (error, 总尝试次数) 且只触发一次', async () => {
    const onFailure = vi.fn()
    const onSuccess = vi.fn()
    const boom = new Error('network error')
    const fn = vi.fn(async () => {
      throw boom
    })

    await expect(
      retry(fn, { maxRetries: 2, ...FAST, onFailure, onSuccess })
    ).rejects.toThrow('network error')

    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(onFailure).toHaveBeenCalledWith(boom, 3)
    expect(onSuccess).not.toHaveBeenCalled()
  })
})

describe('R198-B retryWithResult — 计数分支', () => {
  it('负 maxRetries 时 attempts 为真实次数 1', async () => {
    const fn = failingWith('network error')

    const result = await retryWithResult(fn, { maxRetries: -3, ...FAST })

    expect(result.success).toBe(false)
    expect(result.attempts).toBe(1)
    expect(result.error).toBeInstanceOf(Error)
    expect(typeof result.totalTime).toBe('number')
  })

  it('重试后成功时 attempts 统计到成功那一次', async () => {
    let calls = 0
    const fn = vi.fn(async () => {
      calls++
      if (calls < 3) throw new Error('timeout')
      return 42
    })

    const result = await retryWithResult(fn, { maxRetries: 5, ...FAST })

    expect(result.success).toBe(true)
    expect(result.result).toBe(42)
    expect(result.attempts).toBe(3)
  })
})

describe('R198-B retryFetch — 分支补齐', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('503 后 200：重试并返回 200 响应', async () => {
    let calls = 0
    const fetchMock = vi.fn(async () => {
      calls++
      if (calls === 1) {
        return { ok: false, status: 503, statusText: 'Service Unavailable' } as Response
      }
      return { ok: true, status: 200, statusText: 'OK' } as Response
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await retryFetch('https://api.example.com/x', {}, { maxRetries: 2, ...FAST })

    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('持续 503：耗尽重试后拒绝，错误携带 response 且其 status 为 503', async () => {
    const fetchMock = vi.fn(
      async () =>
        ({ ok: false, status: 503, statusText: 'Service Unavailable' }) as Response
    )
    vi.stubGlobal('fetch', fetchMock)

    let caught: unknown
    try {
      await retryFetch('https://api.example.com/x', {}, { maxRetries: 2, ...FAST })
    } catch (error) {
      caught = error
    }

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(caught).toBeInstanceOf(Error)
    const withResponse = caught as Error & { response?: Response }
    expect(withResponse.response?.status).toBe(503)
  })

  it('fetch 抛出不可重试普通错误时只调用一次', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('boom')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      retryFetch('https://api.example.com/x', {}, { maxRetries: 5, ...FAST })
    ).rejects.toThrow('boom')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fetch 抛出网络错误（fetch failed）时按默认策略重试', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('fetch failed')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      retryFetch('https://api.example.com/x', {}, { maxRetries: 1, ...FAST })
    ).rejects.toThrow('fetch failed')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('R198-B RetryCache — 过期错误与 cleanup 选择性清理', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('缓存错误以同一实例抛出、fn 只被调用一次', async () => {
    const cache = new RetryCache(60000)
    const cachedError = new Error('network down')
    const fn = vi.fn(async () => {
      throw cachedError
    })

    await expect(cache.execute('k', fn, { maxRetries: 0 })).rejects.toBe(cachedError)
    await expect(cache.execute('k', fn, { maxRetries: 0 })).rejects.toBe(cachedError)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('错误条目过期后重新执行 fn（不再抛出缓存错误）', async () => {
    const cache = new RetryCache(1000)
    const failing = vi.fn(async () => {
      throw new Error('network down')
    })

    await expect(cache.execute('k', failing, { maxRetries: 0 })).rejects.toThrow('network down')

    await vi.advanceTimersByTimeAsync(1500)

    const succeeding = vi.fn(async () => 'recovered')
    await expect(cache.execute('k', succeeding, { maxRetries: 0 })).resolves.toBe('recovered')
    expect(succeeding).toHaveBeenCalledTimes(1)
  })

  it('cleanup 只删除过期条目，保留仍在 TTL 内的条目', async () => {
    const cache = new RetryCache(1000)
    const fn1 = vi.fn(async () => 'v1')
    const fn2 = vi.fn(async () => 'v2')

    await cache.execute('old', fn1)
    // 推进 600ms：old 条目存活年龄 600ms
    await vi.advanceTimersByTimeAsync(600)
    await cache.execute('fresh', fn2)
    // 再推进 600ms：old 年龄 1200ms（过期），fresh 年龄 600ms（未过期）
    await vi.advanceTimersByTimeAsync(600)
    cache.cleanup()

    const againFresh = vi.fn(async () => 'v2-new')
    const againOld = vi.fn(async () => 'v1-new')

    await expect(cache.execute('fresh', againFresh)).resolves.toBe('v2')
    expect(againFresh).not.toHaveBeenCalled()

    await expect(cache.execute('old', againOld)).resolves.toBe('v1-new')
    expect(againOld).toHaveBeenCalledTimes(1)
  })

  it('返回值 undefined 时不走缓存结果命中（与 null/0 区分由调用方承担）', async () => {
    const cache = new RetryCache(60000)
    const fn = vi.fn(async () => undefined)

    await cache.execute('k', fn)
    await cache.execute('k', fn)

    // execute 命中判定为 cached.result !== undefined，undefined 结果不命中 → 再次执行
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('睡眠真实毫秒后条目按真实时间过期（real timer 路径）', async () => {
    vi.useRealTimers()
    const cache = new RetryCache(20)
    const fn = vi.fn(async () => 'v')

    await cache.execute('k', fn)
    await sleep(30)

    const fn2 = vi.fn(async () => 'v2')
    await expect(cache.execute('k', fn2)).resolves.toBe('v2')
    expect(fn2).toHaveBeenCalledTimes(1)
  })
})
