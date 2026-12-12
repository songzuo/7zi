import React from 'react'
import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PerformanceAlertToastListener } from '../MonitoringProvider'
import ToastProvider from '@/components/ui/feedback/ToastProvider'
import type { PerformanceAlert } from '@/lib/performance/alerting/types'

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}))

vi.mock('@/components/ui/feedback/ToastProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/ui/feedback/ToastProvider')>()
  return {
    ...actual,
    default: actual.default,
    useToast: () => toastMocks,
  }
})

vi.mock('@/lib/monitoring', () => ({
  monitor: {},
}))

vi.mock('@/lib/performance', () => ({
  customMetricsTracker: {},
}))

function makeAlert(overrides: Partial<PerformanceAlert> = {}): PerformanceAlert {
  return {
    id: 'alert-1',
    timestamp: 1,
    severity: 'error',
    metric: 'responseTime',
    message: 'Response time is high',
    value: 1200,
    threshold: 1000,
    ...overrides,
  }
}

function dispatchPerformanceAlert(detail: unknown) {
  fireEvent(
    window,
    new CustomEvent('performance-alert', { detail })
  )
}

describe('PerformanceAlertToastListener', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['critical', 'error'],
    ['error', 'error'],
    ['warning', 'warning'],
    ['info', 'info'],
  ] as const)('maps %s severity to %s toast', (severity, method) => {
    render(
      <ToastProvider>
        <PerformanceAlertToastListener />
      </ToastProvider>
    )

    dispatchPerformanceAlert(makeAlert({ severity }))

    expect(toastMocks[method]).toHaveBeenCalledTimes(1)
    expect(toastMocks[method]).toHaveBeenCalledWith(
      'Response time is high',
      '性能告警：responseTime'
    )
  })

  it('uses alert title when present', () => {
    render(
      <ToastProvider>
        <PerformanceAlertToastListener />
      </ToastProvider>
    )

    dispatchPerformanceAlert(makeAlert({ severity: 'warning', title: '慢响应' }))

    expect(toastMocks.warning).toHaveBeenCalledWith('Response time is high', '慢响应')
  })

  it('ignores malformed performance-alert payloads', () => {
    render(
      <ToastProvider>
        <PerformanceAlertToastListener />
      </ToastProvider>
    )

    dispatchPerformanceAlert(null)
    dispatchPerformanceAlert({ metric: 123, message: 'bad', severity: 'error', timestamp: 1 })
    dispatchPerformanceAlert({ metric: 'cpu', message: 'bad', severity: 'error' })

    expect(toastMocks.error).not.toHaveBeenCalled()
    expect(toastMocks.warning).not.toHaveBeenCalled()
    expect(toastMocks.info).not.toHaveBeenCalled()
  })

  it('removes the window listener on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(
      <ToastProvider>
        <PerformanceAlertToastListener />
      </ToastProvider>
    )

    unmount()
    dispatchPerformanceAlert(makeAlert())

    expect(removeSpy).toHaveBeenCalledWith('performance-alert', expect.any(Function))
    expect(toastMocks.error).not.toHaveBeenCalled()
  })
})
