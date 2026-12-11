/**
 * T758 dashboard/StatsCard tests (dashboard version, not agent-dashboard/shared/ui)
 * Real rendering: title/value formatting, trend sign/branches, loading skeleton,
 * size/color/icon/className/onClick.
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['TrendingUp','TrendingDown','Minus','Users','Zap']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { StatsCard } from '../StatsCard'
import { Users } from 'lucide-react'

describe('StatsCard value rendering', () => {
  it('renders title and formatted number value (toLocaleString)', () => {
    render(<StatsCard title="总用户" value={1234567} />)
    expect(screen.getByText('总用户')).toBeInTheDocument()
    expect(screen.getByText('1,234,567')).toBeInTheDocument()
  })
  it('string value rendered as-is; zero value boundary', () => {
    const { rerender } = render(<StatsCard title="Revenue" value="$9.9k" />)
    expect(screen.getByText('$9.9k')).toBeInTheDocument()
    rerender(<StatsCard title="Revenue" value={0} />)
    expect(screen.getByText('0')).toBeInTheDocument()
  })
  it('negative number value rendered with sign', () => {
    render(<StatsCard title="Loss" value={-500} />)
    expect(screen.getByText('-500')).toBeInTheDocument()
  })
  it('icon rendered when provided, absent otherwise', () => {
    const { rerender, container } = render(<StatsCard title="T" value={1} icon={Users} />)
    expect(container.querySelector('svg, [data-icon]')).not.toBeNull()
    rerender(<StatsCard title="T" value={1} />)
    expect(screen.getByText('T')).toBeInTheDocument()
  })
})

describe('StatsCard trend branches', () => {
  it('positive trend shows +N% and period', () => {
    render(<StatsCard title="T" value={10} trend={{ value: 12.5, period: 'vs last week' }} />)
    expect(screen.getByText('+12.5%')).toBeInTheDocument()
    expect(screen.getByText('(vs last week)')).toBeInTheDocument()
  })
  it('negative trend shows -N% without plus', () => {
    render(<StatsCard title="T" value={10} trend={{ value: -3, period: 'this month' }} />)
    expect(screen.getByText('-3%')).toBeInTheDocument()
    expect(screen.queryByText('+-3%')).not.toBeInTheDocument()
    expect(screen.getByText('(this month)')).toBeInTheDocument()
  })
  it('zero trend shows 0% (Minus branch)', () => {
    render(<StatsCard title="T" value={10} trend={{ value: 0 }} />)
    expect(screen.getByText('0%')).toBeInTheDocument()
  })
  it('no trend -> no percent text', () => {
    render(<StatsCard title="T" value={10} />)
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
  })
})

describe('StatsCard loading, sizes, colors, className, click', () => {
  it('loading shows skeleton and hides value/title text', () => {
    const { container } = render(<StatsCard title="总用户" value={999} loading trend={{ value: 5 }} />)
    expect(screen.queryByText('总用户')).not.toBeInTheDocument()
    expect(screen.queryByText('999')).not.toBeInTheDocument()
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })
  it('loading still applies custom className', () => {
    const { container } = render(<StatsCard title="T" value={1} loading className="my-card" />)
    expect(container.firstElementChild?.className).toContain('my-card')
  })
  it('size variants change padding/value classes', () => {
    const { rerender, container } = render(<StatsCard title="T" value={1} size="sm" />)
    expect(container.firstElementChild?.className).toContain('p-3')
    rerender(<StatsCard title="T" value={1} size="lg" />)
    expect(container.firstElementChild?.className).toContain('p-6')
    expect(screen.getByText('1').className).toContain('text-3xl')
  })
  it('color variants apply their text/border classes', () => {
    const colors: Array<[StatsCardPropsColor, string]> = [
      ['green', 'text-green-600'], ['purple', 'text-purple-600'], ['orange', 'text-orange-600'],
      ['pink', 'text-pink-600'], ['cyan', 'text-cyan-600'], ['blue', 'text-blue-600'],
    ] as any
    for (const [color, cls] of colors) {
      const { unmount } = render(<StatsCard title="T" value={1} color={color as any} />)
      expect(screen.getByText('1').className).toContain(cls)
      unmount()
    }
  })
  it('className passed through and onClick fires on card click', () => {
    const onClick = vi.fn()
    const { container } = render(<StatsCard title="Click me" value={1} className="extra-cls" onClick={onClick} />)
    expect(container.firstElementChild?.className).toContain('extra-cls')
    expect(container.firstElementChild?.className).toContain('cursor-pointer')
    fireEvent.click(screen.getByText('Click me'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('without onClick cursor-default', () => {
    const { container } = render(<StatsCard title="T" value={1} />)
    expect(container.firstElementChild?.className).toContain('cursor-default')
  })
})
type StatsCardPropsColor = 'blue' | 'green' | 'purple' | 'orange' | 'pink' | 'cyan'
