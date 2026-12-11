/**
 * src/lib/tracing/index.ts 单元测试
 * 覆盖：re-export 完整性、global context storage 的 add/remove/getActiveSpans 行为。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getCurrentTraceContext,
  setCurrentTraceContext,
  clearCurrentTraceContext,
  injectTraceContext,
  extractTraceContext,
  getGlobalContextStorage,
} from '../index'

describe('tracing/index', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearCurrentTraceContext()
  })

  afterEach(() => {
    clearCurrentTraceContext()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('re-export 的 context 函数均可调用且行为与源一致', () => {
    setCurrentTraceContext({ traceId: 't' })
    expect(getCurrentTraceContext()?.traceId).toBe('t')
    expect(injectTraceContext({ traceId: 'a', spanId: 'b' })['traceparent']).toBe('00-a-b-01')
    expect(extractTraceContext({ 'x-trace-id': 'x' })?.traceId).toBe('x')
    clearCurrentTraceContext()
    expect(getCurrentTraceContext()).toBeUndefined()
  })

  it('getGlobalContextStorage 返回带三个方法的对象', () => {
    const storage = getGlobalContextStorage()
    expect(typeof storage.getActiveSpans).toBe('function')
    expect(typeof storage.addSpan).toBe('function')
    expect(typeof storage.removeSpan).toBe('function')
  })

  it('addSpan 后 getActiveSpans 能看到该 span', () => {
    const storage = getGlobalContextStorage()
    const span = { spanId: 's1' }
    storage.addSpan(span)
    expect(storage.getActiveSpans()).toContain(span)
  })

  it('removeSpan 后该 span 消失', () => {
    const storage = getGlobalContextStorage()
    const span = { spanId: 's2' }
    storage.addSpan(span)
    storage.removeSpan(span)
    expect(storage.getActiveSpans()).not.toContain(span)
  })

  it('移除不存在的 span 不抛异常且返回 false', () => {
    const storage = getGlobalContextStorage()
    expect(() => storage.removeSpan({ spanId: 'nope' })).not.toThrow()
    expect(storage.removeSpan({ spanId: 'nope' })).toBe(false)
  })

  it('重复 add 同一对象只保留一份（Set 语义）', () => {
    const storage = getGlobalContextStorage()
    const span = { spanId: 'dup' }
    storage.addSpan(span)
    storage.addSpan(span)
    const all = storage.getActiveSpans().filter((s) => s === span)
    expect(all).toHaveLength(1)
  })

  it('getActiveSpans 返回数组副本，修改不影响内部状态', () => {
    const storage = getGlobalContextStorage()
    const span = { spanId: 's3' }
    storage.addSpan(span)
    const arr = storage.getActiveSpans()
    expect(Array.isArray(arr)).toBe(true)
    arr.push({ spanId: 'ghost' })
    expect(storage.getActiveSpans()).not.toContain({ spanId: 'ghost' })
  })

  it('多次调用 getGlobalContextStorage 共享同一底层存储', () => {
    const a = getGlobalContextStorage()
    const b = getGlobalContextStorage()
    const span = { spanId: 'shared' }
    a.addSpan(span)
    expect(b.getActiveSpans()).toContain(span)
    b.removeSpan(span)
    expect(a.getActiveSpans()).not.toContain(span)
  })

  it('add/remove 成对操作后 active spans 回到基线数量', () => {
    const storage = getGlobalContextStorage()
    const baseline = storage.getActiveSpans().length
    const span = { spanId: 'balanced' }
    storage.addSpan(span)
    expect(storage.getActiveSpans().length).toBe(baseline + 1)
    storage.removeSpan(span)
    expect(storage.getActiveSpans().length).toBe(baseline)
  })
})
