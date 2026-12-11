/**
 * useWebVitals — web-vitals 库不可用时的降级路径（T720）
 *
 * 这里的 web-vitals mock 在模块求值时直接抛错，
 * 模拟动态 import('web-vitals') 失败的情形。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

vi.mock('web-vitals', () => {
  throw new Error('web-vitals module unavailable')
})

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

import { logger } from '@/lib/logger'
import { useWebVitals } from '@/lib/hooks/useWebVitals'

describe('useWebVitals — web-vitals 加载失败降级', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('import 失败时记录 warn 且不崩溃', async () => {
    renderHook(() => useWebVitals())
    await waitFor(() => expect(logger.warn).toHaveBeenCalled())
    expect(logger.warn).toHaveBeenCalledWith(
      '[useWebVitals] web-vitals library not available',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('import 失败时不进入采集状态、不产生指标', async () => {
    const { result } = renderHook(() => useWebVitals())
    await waitFor(() => expect(logger.warn).toHaveBeenCalled())
    expect(result.current.isCollecting).toBe(false)
    expect(result.current.metrics).toEqual({})
    expect(result.current.history).toEqual([])
  })

  it('import 失败时不会发起上报请求', async () => {
    const fetchSpy = vi.fn()
    ;(global as any).fetch = fetchSpy
    renderHook(() => useWebVitals())
    await waitFor(() => expect(logger.warn).toHaveBeenCalled())
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
