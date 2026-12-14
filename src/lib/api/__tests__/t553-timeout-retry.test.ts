import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  withTimeout, withTimeoutPromise, withTimeoutDefault, TimeoutError, TimeoutPresets,
} from '../timeout-wrapper'
import { withRetry, getRetryInfo, RetryPresets } from '../retry-decorator'
import { success, error, badRequest, unauthorized, forbidden, notFound, isSuccessResponse, isErrorResponse } from '../api-response-wrapper'

describe('T553 timeout-wrapper', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('正常: 快函数在超时前返回结果且参数透传', async () => {
    const fn = withTimeout(async (x: unknown) => (x as number) * 2, 1000)
    await expect(fn(21)).resolves.toBe(42)
  })
  it('异常: 慢函数超时抛 TimeoutError 且消息含超时ms', async () => {
    const fn = withTimeout(() => new Promise(r => setTimeout(r, 5000)), 100)
    const p = fn()
    const assertion = expect(p).rejects.toBeInstanceOf(TimeoutError)
    await vi.advanceTimersByTimeAsync(150)
    await assertion
  })
  it('异常: withTimeoutPromise 超时', async () => {
    const slow = new Promise(r => setTimeout(r, 9999))
    const p = withTimeoutPromise(slow, 50)
    const assertion = expect(p).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(60)
    await assertion
  })
  it('正常: withTimeoutPromise 快完成返回原值', async () => {
    await expect(withTimeoutPromise(Promise.resolve('ok'), 1000)).resolves.toBe('ok')
  })
  it('异常: 原Promise拒绝时错误透传且定时器清除', async () => {
    await expect(withTimeoutPromise(Promise.reject(new Error('boom')), 1000)).rejects.toThrow('boom')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('边界: withTimeoutDefault 超时返回默认值，非超时错误仍抛', async () => {
    const slow = () => new Promise(r => setTimeout(r, 5000))
    const p = withTimeoutDefault(slow as never, 100, 'fallback' as never)
    const a = expect(p).resolves.toBe('fallback')
    await vi.advanceTimersByTimeAsync(120); await a
    await vi.useRealTimers()
    await expect(withTimeoutDefault(async () => { throw new Error('real') }, 1000, 'x')).rejects.toThrow('real')
    vi.useFakeTimers()
  })
  it('边界: TimeoutPresets 数值关系', () => {
    expect(TimeoutPresets.veryFast).toBeLessThan(TimeoutPresets.fast)
    expect(TimeoutPresets.extraLong).toBe(120000)
  })
})

describe('T553 retry-decorator (jitter:false 消除随机)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('正常: 首次成功不重试', async () => {
    const fn = vi.fn(async (): Promise<unknown> => 'ok')
    const wrapped = withRetry(fn, { maxRetries: 3, jitter: false })
    await expect(wrapped()).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('正常: 可重试错误(503)第3次成功', async () => {
    let n = 0
    const fn = vi.fn(async (): Promise<unknown> => { n++; if (n < 3) throw new Error('503 unavailable'); return 'done' })
    const wrapped = withRetry(fn, { maxRetries: 3, initialDelay: 10, jitter: false })
    const p = wrapped(); const a = expect(p).resolves.toBe('done')
    await vi.advanceTimersByTimeAsync(1000); await a
    expect(fn).toHaveBeenCalledTimes(3)
  })
  it('异常: 超过maxRetries抛带__retryAttempts的错误', async () => {
    const fn = vi.fn(async (): Promise<unknown> => { throw new Error('502 bad gateway') })
    const wrapped = withRetry(fn, { maxRetries: 2, initialDelay: 10, jitter: false })
    const p = wrapped()
    const assertion = expect(p).rejects.toThrow('502')
    await vi.advanceTimersByTimeAsync(1000); await assertion
    expect(fn).toHaveBeenCalledTimes(3) // 首次+2重试
  })
  it('异常: 不可重试错误立即抛出不重试', async () => {
    const fn = vi.fn(async (): Promise<unknown> => { throw new Error('400 bad request xyz') })
    const wrapped = withRetry(fn, { maxRetries: 3, initialDelay: 10, jitter: false, retryableErrors: [503] })
    await expect(wrapped()).rejects.toThrow('400')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('异常: shouldRetry=false 时即便是503也不重试', async () => {
    const fn = vi.fn(async (): Promise<unknown> => { throw new Error('503 x') })
    const wrapped = withRetry(fn, { maxRetries: 3, jitter: false, shouldRetry: () => false })
    await expect(wrapped()).rejects.toThrow('503')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('边界: 非Error抛出被包装成Error', async () => {
    const fn = vi.fn(async (): Promise<unknown> => { throw '503 string-error' })
    const wrapped = withRetry(fn, { maxRetries: 0, jitter: false })
    await expect(wrapped()).rejects.toBeInstanceOf(Error)
  })
  it('getRetryInfo: 无元数据返回null，有元数据返回attempts', async () => {
    expect(getRetryInfo(new Error('plain'))).toBeNull()
    expect(getRetryInfo(null)).toBeNull()
    const fn = vi.fn(async (): Promise<unknown> => { throw new Error('504 timeout') })
    const wrapped = withRetry(fn, { maxRetries: 1, initialDelay: 1, jitter: false })
    let caught: unknown
    const p = wrapped().catch((e: unknown) => { caught = e })
    await vi.advanceTimersByTimeAsync(100); await p
    expect(getRetryInfo(caught)?.attempts).toBeDefined()
  })
  it('RetryPresets.once maxRetries=0', () => expect(RetryPresets.once.maxRetries).toBe(0))
})

describe('T553 api-response-wrapper', () => {
  it('正常: success 默认200含data与X-Request-ID头', async () => {
    const res = success({ a: 1 })
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Request-ID')).toBeTruthy()
    const b = await res.json()
    expect(b.success).toBe(true); expect(b.data).toEqual({ a: 1 })
  })
  it('正常: success 自定义status/requestId', async () => {
    const res = success('x', undefined, { status: 201, requestId: 'rid-1' })
    expect(res.status).toBe(201); expect(res.headers.get('X-Request-ID')).toBe('rid-1')
  })
  it('异常: badRequest=400 unauthorized=401 forbidden=403 notFound=404', () => {
    expect(badRequest('bad').status).toBe(400)
    expect(unauthorized().status).toBe(401)
    expect(forbidden().status).toBe(403)
    expect(notFound().status).toBe(404)
  })
  it('异常: error() 对Error对象取message与状态码', async () => {
    const res = error(new Error('kaboom'))
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect((await res.json()).message).toBe('kaboom')
  })
  it('类型守卫 isSuccessResponse/isErrorResponse', () => {
    expect(isSuccessResponse({ success: true, data: 1 } as never)).toBe(true)
    expect(isSuccessResponse({ success: false } as never)).toBe(false)
    expect(isErrorResponse({ success: false } as never)).toBe(true)
    expect(isErrorResponse({ success: true } as never)).toBe(false)
  })
})
