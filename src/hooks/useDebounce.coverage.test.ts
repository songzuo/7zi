/**
 * @vitest-environment jsdom
 * T731: useDebounce 独占测试（该文件此前无同名 .test，usePerformance.test 仅附带覆盖）
 * 外部边界：定时器（假时钟）。被测逻辑真跑。
 */
import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useDebounce } from './useDebounce'

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers() })

describe('useDebounce (T731)', () => {
  it('初始值立即返回', () => {
    const { result } = renderHook(() => useDebounce('init', 300))
    expect(result.current).toBe('init')
  })
  it('值变化后在 delay 内仍为旧值', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 'a' } })
    rerender({ v: 'b' })
    act(() => { vi.advanceTimersByTime(299) })
    expect(result.current).toBe('a')
  })
  it('delay 到期后更新为新值', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 'a' } })
    rerender({ v: 'b' })
    act(() => { vi.advanceTimersByTime(300) })
    expect(result.current).toBe('b')
  })
  it('连续快速变化只在静默后取最后值', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 'a' } })
    rerender({ v: 'b' }); act(() => { vi.advanceTimersByTime(100) })
    rerender({ v: 'c' }); act(() => { vi.advanceTimersByTime(100) })
    rerender({ v: 'd' }); act(() => { vi.advanceTimersByTime(299) })
    expect(result.current).toBe('a')
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current).toBe('d')
  })
  it('默认 delay 500ms', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v), { initialProps: { v: 1 } })
    rerender({ v: 2 }); act(() => { vi.advanceTimersByTime(499) })
    expect(result.current).toBe(1)
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current).toBe(2)
  })
  it('delay=0 时下个 tick 更新', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 0), { initialProps: { v: 'a' } })
    rerender({ v: 'b' }); act(() => { vi.advanceTimersByTime(0) })
    expect(result.current).toBe('b')
  })
  it('对象引用：未到期保持旧引用，到期切换新引用', () => {
    const a = { x: 1 }, b = { x: 2 }
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 100), { initialProps: { v: a } })
    rerender({ v: b }); expect(result.current).toBe(a)
    act(() => { vi.advanceTimersByTime(100) }); expect(result.current).toBe(b)
  })
  it('同值 rerender 不改变结果', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 100), { initialProps: { v: 's' } })
    rerender({ v: 's' }); act(() => { vi.advanceTimersByTime(200) })
    expect(result.current).toBe('s')
  })
  it('卸载后定时器被清理、不再更新（无错误）', () => {
    const spy = vi.spyOn(global, 'clearTimeout')
    const { rerender, unmount } = renderHook(({ v }) => useDebounce(v, 100), { initialProps: { v: 'a' } })
    rerender({ v: 'b' }); unmount()
    expect(spy).toHaveBeenCalled()
    expect(() => act(() => { vi.advanceTimersByTime(500) })).not.toThrow()
  })
  it('delay 变化后按新 delay 计时', () => {
    const { result, rerender } = renderHook(
      ({ v, d }) => useDebounce(v, d), { initialProps: { v: 'a', d: 500 } })
    rerender({ v: 'b', d: 100 })
    act(() => { vi.advanceTimersByTime(100) })
    expect(result.current).toBe('b')
  })
})
