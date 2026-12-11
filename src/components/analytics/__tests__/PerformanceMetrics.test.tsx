import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: any) => <span data-icon className={className} />
  return { Activity: Icon, Clock: Icon, Layout: Icon, MousePointer: Icon, Zap: Icon, TrendingUp: Icon, AlertTriangle: Icon, CheckCircle: Icon }
})

import { PerformanceMetrics } from '../PerformanceMetrics'

const allGood = { LCP: 2000, FID: 50, CLS: 0.05, INP: 100, FCP: 1000, TTFB: 500 }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('PerformanceMetrics states', () => {
  it('empty metrics -> Collecting... (en)', () => {
    render(<PerformanceMetrics metrics={{}} />)
    expect(screen.getByText('Collecting...')).toBeTruthy()
  })
  it('empty metrics zh -> 收集中...', () => {
    render(<PerformanceMetrics metrics={{}} locale="zh" />)
    expect(screen.getByText('收集中...')).toBeTruthy()
  })
  it('empty state applies className', () => {
    const { container } = render(<PerformanceMetrics metrics={{}} className="my-cls" />)
    expect((container.firstChild as HTMLElement).className).toContain('my-cls')
  })
  it('normal state applies className to wrapper', () => {
    const { container } = render(<PerformanceMetrics metrics={allGood} className="wrap-cls" />)
    expect((container.firstChild as HTMLElement).className).toContain('wrap-cls')
  })
})

describe('values & formatting derivation', () => {
  it('renders all 6 labels en with exact formatted values', () => {
    render(<PerformanceMetrics metrics={allGood} />)
    expect(screen.getByText('Largest Contentful Paint')).toBeTruthy()
    expect(screen.getByText('2000 ms')).toBeTruthy()
    expect(screen.getByText('50 ms')).toBeTruthy() // FID
    expect(screen.getByText('0.050')).toBeTruthy() // CLS toFixed(3), trailing space trimmed in text match? check contains
    expect(screen.getByText('100 ms')).toBeTruthy() // INP
    expect(screen.getByText('1000 ms')).toBeTruthy() // FCP
    expect(screen.getByText('500 ms')).toBeTruthy() // TTFB
  })
  it('CLS formatting: 0.1234 -> 0.124 , 0.1 -> 0.100', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ CLS: 0.1236 }} />)
    expect(screen.getByText(/0\.124/)).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ CLS: 0.1 }} />)
    expect(screen.getByText(/0\.100/)).toBeTruthy()
  })
  it('rounding ms values: 1234.56 -> 1235 ms', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1234.56 }} />)
    expect(screen.getByText('1235 ms')).toBeTruthy()
  })
  it('only defined metrics rendered (undefined filtered)', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000, CLS: 0.02 }} />)
    expect(screen.getByText('1000 ms')).toBeTruthy()
    expect(screen.queryByText('First Input Delay')).toBeNull()
    expect(screen.queryByText('Interaction to Next Paint')).toBeNull()
  })
  it('zero metric is included and rated good (not filtered)', () => {
    render(<PerformanceMetrics metrics={{ LCP: 0 }} />)
    expect(screen.getByText('0 ms')).toBeTruthy()
    expect(screen.getByText('Overall Good')).toBeTruthy()
  })
  it('zh labels', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000, FID: 10 }} locale="zh" />)
    expect(screen.getByText('最大内容绘制')).toBeTruthy()
    expect(screen.getByText('首次输入延迟')).toBeTruthy()
    expect(screen.getByText('性能指标')).toBeTruthy()
  })
  it('en title & subtitle', () => {
    render(<PerformanceMetrics metrics={allGood} />)
    expect(screen.getByText('Performance Metrics')).toBeTruthy()
    expect(screen.getByText('Web Vitals Core Metrics')).toBeTruthy()
  })
})

describe('rating thresholds & overall derivation', () => {
  it('LCP boundaries: 2500 good, 2501 needs, 4000 needs, 4001 poor', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ LCP: 2500 }} />)
    expect(screen.getByText('Overall Good')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 2501 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 4000 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 4001 }} />)
    expect(screen.getByText('Needs Improvement')).toBeTruthy()
  })
  it('CLS boundaries: 0.1 good, 0.11 needs, 0.25 needs, 0.26 poor', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ CLS: 0.1 }} />)
    expect(screen.getByText('Overall Good')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ CLS: 0.11 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ CLS: 0.25 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ CLS: 0.26 }} />)
    expect(screen.getByText('Needs Improvement')).toBeTruthy()
  })
  it('FID/TTFB thresholds spot-check', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ FID: 100 }} />)
    expect(screen.getByText('Overall Good')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ FID: 101 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ TTFB: 1801 }} />)
    expect(screen.getByText('Needs Improvement')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ INP: 201 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ FCP: 3001 }} />)
    expect(screen.getByText('Needs Improvement')).toBeTruthy()
  })
  it('overall priority: any poor beats needs-improvement beats good', () => {
    render(<PerformanceMetrics metrics={{ LCP: 3000, FID: 999 }} />) // needs + poor
    expect(screen.getByText('Needs Improvement')).toBeTruthy()
  })
  it('overall needs when mixed good+needs', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000, FID: 200 }} />)
    expect(screen.getByText('Needs Optimization')).toBeTruthy()
  })
  it('per-card rating pill texts en: Good / Needs-improvement / Poor', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ LCP: 1000 }} />)
    expect(screen.getByText('Good')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 3000 }} />)
    expect(screen.getByText('Needs-improvement')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 9000 }} />)
    expect(screen.getByText('Poor')).toBeTruthy()
  })
  it('per-card pill red class for poor, green for good', () => {
    const { rerender, container } = render(<PerformanceMetrics metrics={{ LCP: 1000 }} />)
    expect(container.innerHTML).toContain('text-green-600')
    rerender(<PerformanceMetrics metrics={{ LCP: 9000 }} />)
    expect(container.innerHTML).toContain('text-red-600')
  })
  it('zh overall & pill texts', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ LCP: 1000 }} locale="zh" />)
    expect(screen.getByText('整体良好')).toBeTruthy(); expect(screen.getByText('良好')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 3000 }} locale="zh" />)
    expect(screen.getByText('需优化')).toBeTruthy(); expect(screen.getByText('需改进')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 9000 }} locale="zh" />)
    expect(screen.getByText('需要改进')).toBeTruthy(); expect(screen.getByText('差')).toBeTruthy()
  })
})

describe('props / refresh derivation (no internal timer)', () => {
  it('rerender with new metrics value updates formatted output (refresh via prop)', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{ LCP: 1000 }} />)
    expect(screen.getByText('1000 ms')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 2222 }} />)
    expect(screen.getByText('2222 ms')).toBeTruthy()
    expect(screen.queryByText('1000 ms')).toBeNull()
  })
  it('showRating=false still renders cards and rating pill text', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000 }} showRating={false} />)
    expect(screen.getByText('1000 ms')).toBeTruthy()
    expect(screen.getByText('Good')).toBeTruthy()
  })
  it('showRating=true (default) renders card', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000 }} />)
    expect(screen.getByText('Largest Contentful Paint')).toBeTruthy()
  })
  it('no internal refresh timer: advancing fake timers does not change output', () => {
    render(<PerformanceMetrics metrics={{ LCP: 1000 }} />)
    vi.advanceTimersByTime(60000)
    expect(screen.getByText('1000 ms')).toBeTruthy()
  })
  it('empty -> populated transition via rerender', () => {
    const { rerender } = render(<PerformanceMetrics metrics={{}} />)
    expect(screen.getByText('Collecting...')).toBeTruthy()
    rerender(<PerformanceMetrics metrics={{ LCP: 1500 }} />)
    expect(screen.getByText('1500 ms')).toBeTruthy()
  })
})
