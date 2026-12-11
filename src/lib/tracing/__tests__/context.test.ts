/**
 * src/lib/tracing/context.ts 单元测试
 * 覆盖：上下文读写清除、injectTraceContext 三种格式、extractTraceContext 多种头解析。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getCurrentTraceContext,
  setCurrentTraceContext,
  clearCurrentTraceContext,
  injectTraceContext,
  extractTraceContext,
} from '../context'

describe('tracing/context', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearCurrentTraceContext()
  })

  afterEach(() => {
    clearCurrentTraceContext()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('上下文存取', () => {
    it('初始状态没有当前上下文', () => {
      expect(getCurrentTraceContext()).toBeUndefined()
    })

    it('setCurrentTraceContext 后能读到同一个对象引用', () => {
      const ctx = { traceId: 't1', spanId: 's1' }
      setCurrentTraceContext(ctx)
      expect(getCurrentTraceContext()).toBe(ctx)
    })

    it('重复设置会覆盖旧值', () => {
      setCurrentTraceContext({ traceId: 'old' })
      setCurrentTraceContext({ traceId: 'new' })
      expect(getCurrentTraceContext()?.traceId).toBe('new')
    })

    it('clearCurrentTraceContext 后回到 undefined', () => {
      setCurrentTraceContext({ traceId: 't1' })
      clearCurrentTraceContext()
      expect(getCurrentTraceContext()).toBeUndefined()
    })

    it('在未设置时调用 clear 不抛异常', () => {
      expect(() => clearCurrentTraceContext()).not.toThrow()
      expect(getCurrentTraceContext()).toBeUndefined()
    })
  })

  describe('injectTraceContext', () => {
    it('context 为 undefined 时返回空对象', () => {
      expect(injectTraceContext(undefined)).toEqual({})
      expect(injectTraceContext(undefined, 'b3')).toEqual({})
    })

    it('w3c 格式生成 traceparent 头', () => {
      const h = injectTraceContext({ traceId: 'abc', spanId: 'def' }, 'w3c')
      expect(h).toEqual({ traceparent: '00-abc-def-01' })
    })

    it('w3c 缺 spanId 时使用全 0 占位', () => {
      const h = injectTraceContext({ traceId: 'abc' }, 'w3c')
      expect(h['traceparent']).toBe('00-abc-0000000000000000-01')
    })

    it('默认格式为 w3c', () => {
      const h = injectTraceContext({ traceId: 'abc', spanId: 'def' })
      expect(h['traceparent']).toBe('00-abc-def-01')
    })

    it('b3 格式生成 b3 头', () => {
      const h = injectTraceContext({ traceId: 'abc', spanId: 'def' }, 'b3')
      expect(h).toEqual({ b3: 'abc-def-1' })
    })

    it('sentry 格式生成 sentry-trace 头', () => {
      const h = injectTraceContext({ traceId: 'abc', spanId: 'def' }, 'sentry')
      expect(h).toEqual({ 'sentry-trace': 'abc-def-1' })
    })

    it('sampled 为 false 时标志位为 0', () => {
      const ctx = { traceId: 'abc', spanId: 'def', sampled: false }
      expect(injectTraceContext(ctx, 'b3')['b3']).toBe('abc-def-0')
      expect(injectTraceContext(ctx, 'sentry')['sentry-trace']).toBe('abc-def-0')
    })

    it('sampled 为 undefined 时视为已采样（1）', () => {
      const ctx = { traceId: 'abc', spanId: 'def' }
      expect(injectTraceContext(ctx, 'b3')['b3']).toBe('abc-def-1')
    })

    it('traceId 为空字符串时不生成任何头', () => {
      expect(injectTraceContext({ traceId: '' }, 'w3c')).toEqual({})
      expect(injectTraceContext({ traceId: '' }, 'b3')).toEqual({})
      expect(injectTraceContext({ traceId: '' }, 'sentry')).toEqual({})
    })

    it('非字符串 traceId 会被强制转成字符串', () => {
      const ctx = { traceId: 12345 as unknown as string, spanId: 678 as unknown as string }
      expect(injectTraceContext(ctx, 'w3c')['traceparent']).toBe('00-12345-678-01')
    })
  })

  describe('extractTraceContext', () => {
    it('无任何相关头时返回 undefined', () => {
      expect(extractTraceContext({ 'content-type': 'application/json' })).toBeUndefined()
      expect(extractTraceContext({})).toBeUndefined()
    })

    it('解析小写 traceparent', () => {
      const ctx = extractTraceContext({ traceparent: '00-tid-sid-01' })
      expect(ctx).toEqual({ traceId: 'tid', spanId: 'sid', sampled: true })
    })

    it('解析首字母大写的 Traceparent', () => {
      const ctx = extractTraceContext({ Traceparent: '00-tid-sid-00' })
      expect(ctx?.traceId).toBe('tid')
      expect(ctx?.sampled).toBe(false)
    })

    it('traceparent 段数不足 3 时回退到后续格式', () => {
      const ctx = extractTraceContext({ traceparent: '00-tid' })
      expect(ctx).toBeUndefined()
    })

    it('解析 sentry-trace', () => {
      const ctx = extractTraceContext({ 'sentry-trace': 'tid-sid-1' })
      expect(ctx).toEqual({ traceId: 'tid', spanId: 'sid', sampled: true })
    })

    it('解析 Sentry-Trace 头', () => {
      const ctx = extractTraceContext({ 'Sentry-Trace': 'tid-sid-0' })
      expect(ctx?.sampled).toBe(false)
    })

    it('sentry-trace 段数不足 2 时回退', () => {
      expect(extractTraceContext({ 'sentry-trace': 'tid' })).toBeUndefined()
    })

    it('解析 x-trace-id 与 x-span-id', () => {
      const ctx = extractTraceContext({ 'x-trace-id': 'ctid', 'x-span-id': 'csid' })
      expect(ctx).toEqual({ traceId: 'ctid', spanId: 'csid' })
    })

    it('解析 X-Trace-Id 大写形式，缺 span 时 spanId 为 undefined', () => {
      const ctx = extractTraceContext({ 'X-Trace-Id': 'ctid' })
      expect(ctx?.traceId).toBe('ctid')
      expect(ctx?.spanId).toBeUndefined()
    })

    it('traceparent 优先于 sentry-trace', () => {
      const ctx = extractTraceContext({
        traceparent: '00-w3c-w3cspan-01',
        'sentry-trace': 'st-stspan-1',
      })
      expect(ctx?.traceId).toBe('w3c')
    })

    it('sentry-trace 优先于 x-trace-id', () => {
      const ctx = extractTraceContext({
        'sentry-trace': 'st-stspan-1',
        'x-trace-id': 'ctid',
      })
      expect(ctx?.traceId).toBe('st')
    })

    it('注入后能再次提取（round-trip）', () => {
      const original = { traceId: 'tid', spanId: 'sid', sampled: true }
      const headers = injectTraceContext(original, 'w3c')
      const back = extractTraceContext(headers)
      expect(back?.traceId).toBe('tid')
      expect(back?.spanId).toBe('sid')
      expect(back?.sampled).toBe(true)
    })
  })
})
