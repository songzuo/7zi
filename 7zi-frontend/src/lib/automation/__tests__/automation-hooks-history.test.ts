/**
 * useRuleExecutionHistory 未接线行为回归（R203）
 *
 * 执行历史尚未接入持久化存储时，Hook 必须显式暴露
 * isHistoryWired=false 与 historyError，不得用空数组冒充已加载。
 */

import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useRuleExecutionHistory } from '../automation-hooks'

describe('useRuleExecutionHistory', () => {
  it('未接线时暴露 isHistoryWired=false、historyError 与空历史', () => {
    const { result } = renderHook(() => useRuleExecutionHistory('rule-1'))

    expect(result.current.loading).toBe(false)
    expect(result.current.history).toEqual([])
    expect(result.current.isHistoryWired).toBe(false)
    expect(result.current.historyError).toContain('持久化存储')
  })
})
