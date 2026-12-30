// 自动生成于 R352（2026-12-29）：hooks/useDepsVersion.ts 行为测试
import { act, renderHook } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { useDepsVersion } from '../useDepsVersion'

function hookVersion(deps: unknown[]) {
  return renderHook((d: unknown[]) => useDepsVersion(d), { initialProps: deps })
}

describe('useDepsVersion', () => {
  it('首次渲染版本为 0', () => {
    const { result } = hookVersion([1, 2])
    expect(result.current).toBe(0)
  })

  it('相同 deps 重渲染版本保持不变', () => {
    const { result, rerender } = hookVersion([1, 2])
    act(() => rerender([1, 2]))
    expect(result.current).toBe(0)
  })

  it('deps 元素变更则版本递增', () => {
    const { result, rerender } = hookVersion([1, 2])
    act(() => rerender([1, 3]))
    expect(result.current).toBe(1)
  })

  it('deps 长度变化则版本递增', () => {
    const { result, rerender } = hookVersion([1])
    act(() => rerender([1, 2]))
    expect(result.current).toBe(1)
  })

  it('NaN 语义：两次 [NaN] 视为相同，版本不递增', () => {
    const { result, rerender } = hookVersion([NaN])
    act(() => rerender([NaN]))
    expect(result.current).toBe(0)
  })

  it('0 与 -0 视为不同（Object.is），版本递增', () => {
    const { result, rerender } = hookVersion([0])
    act(() => rerender([-0]))
    expect(result.current).toBe(1)
  })

  it('对象引用变更则版本递增', () => {
    const obj = {}
    const { result, rerender } = hookVersion([obj])
    act(() => rerender([{ ...obj }]))
    expect(result.current).toBe(1)
  })

  it('多次连续变更版本累加', () => {
    const { result, rerender } = hookVersion([])
    act(() => rerender([1]))
    act(() => rerender([1, 2]))
    act(() => rerender([1, 2, 3]))
    expect(result.current).toBe(3)
  })
})
