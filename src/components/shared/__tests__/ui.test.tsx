import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import React from 'react'

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, width, height } = props as { src: string; alt: string; width?: number; height?: number }
    // eslint-disable-next-line jsx-a11y/alt-text
    return <img src={typeof src === 'string' ? src : ''} alt={alt} width={width} height={height} />
  },
}))

import { StatusBadge, ProgressBar, Avatar, Card, EmptyState, StatCard, TimeAgo } from '../ui'
import * as barrel from '../index'
import * as ui from '../ui'

describe('shared/ui barrel identity', () => {
  it('index re-exports every ui export identically', () => {
    for (const key of Object.keys(ui)) {
      expect((barrel as Record<string, unknown>)[key]).toBe((ui as Record<string, unknown>)[key])
    }
    expect(Object.keys(barrel).sort()).toEqual(Object.keys(ui).sort())
  })
})

describe('StatusBadge branches not in legacy test', () => {
  it('offline status renders label and gray dot', () => {
    const { container } = render(<StatusBadge status="offline" />)
    expect(container.textContent).toContain('离线')
    expect(container.innerHTML).toContain('bg-gray-300')
  })

  it('working status renders 工作中 with green-100 bg', () => {
    const { container } = render(<StatusBadge status="working" size="md" />)
    expect(container.textContent).toContain('工作中')
    expect(container.firstElementChild?.className).toContain('bg-green-100')
    expect(container.firstElementChild?.className).toContain('text-sm')
  })
})

describe('ProgressBar branches', () => {
  it('warning color + lg size + no animation', () => {
    const { container } = render(<ProgressBar progress={40} color="warning" size="lg" animated={false} />)
    const bar = container.querySelector('[style*="width: 40%"]') as HTMLElement
    expect(bar.className).toContain('from-yellow-500')
    expect(bar.className).toContain('h-3')
    expect(bar.className).not.toContain('transition-all')
    expect(bar.style.width).toBe('40%')
  })

  it('negative progress clamps to 0%, >100 clamps to 100%', () => {
    const { container, rerender } = render(<ProgressBar progress={-5} />)
    const bar = () => container.querySelector('[style*="width:"]') as HTMLElement
    expect(bar().style.width).toBe('0%')
    rerender(<ProgressBar progress={250} />)
    expect(bar().style.width).toBe('100%')
  })
})

describe('Avatar branches', () => {
  it('lowercase name initial is uppercased in fallback', () => {
    render(<Avatar name="alice" />)
    expect(screen.getByText('A')).toBeInTheDocument()
  })

  it('xl fallback size 64px with fontSize 16', () => {
    const { container } = render(<Avatar name="Bob" size="xl" />)
    const fallback = container.querySelector('div.relative > div') as HTMLElement
    expect(fallback.style.width).toBe('64px')
    expect(fallback.style.fontSize).toBe('25.6px') // pixelSize(64)/2.5
  })

  it('status dot hidden when status given but showStatus false', () => {
    const { container } = render(<Avatar name="Bob" status="online" />)
    expect(container.querySelector('.absolute')).toBeNull()
  })

  it('status dot size 16 for xl when showStatus true', () => {
    const { container } = render(<Avatar name="Bob" size="xl" status="busy" showStatus />)
    const dot = container.querySelector('.absolute') as HTMLElement
    expect(dot.style.width).toBe('16px')
    expect(dot.className).toContain('bg-yellow-500')
  })
})

describe('Card / EmptyState / StatCard / TimeAgo branches', () => {
  it('Card padding none adds no padding class, children pass through', () => {
    const { container } = render(<Card padding="none"><span>inner</span></Card>)
    expect(container.textContent).toContain('inner')
    expect(container.firstElementChild?.className).not.toMatch(/\bp-\d\b/)
  })

  it('Card padding lg + hover classes', () => {
    const { container } = render(<Card padding="lg" hover>hi</Card>)
    expect(container.firstElementChild?.className).toContain('p-6')
    expect(container.firstElementChild?.className).toContain('hover:shadow-xl')
  })

  it('EmptyState without description/action renders only title+icon', () => {
    const { container } = render(<EmptyState title="暂无数据" />)
    expect(screen.getByText('暂无数据')).toBeInTheDocument()
    expect(screen.getByText('📭')).toBeInTheDocument()
    expect(container.querySelectorAll('p')).toHaveLength(2)
  })

  it('StatCard purple variant without icon has no leading separator space artifact', () => {
    const { container } = render(<StatCard value={42} label="总数" color="purple" />)
    expect(container.firstElementChild?.className).toContain('from-purple-400')
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('总数')).toBeInTheDocument()
  })

  it('StatCard orange variant with icon prefixes icon+space', () => {
    const { container } = render(<StatCard value="9" label="提醒" icon="🔔" color="orange" />)
    expect(container.firstElementChild?.className).toContain('from-orange-400')
    expect(screen.getByText('🔔 9')).toBeInTheDocument()
  })

  it('TimeAgo renders 刚刚 for a just-created date and applies className', () => {
    const { container } = render(<TimeAgo date={new Date()} className="custom-cls" />)
    expect(container.textContent).toContain('刚刚')
    expect(container.firstElementChild?.className).toContain('custom-cls')
  })

  it('TimeAgo renders minutes/hours buckets from real formatTimeAgo', () => {
    const mins = new Date(Date.now() - 30 * 60000).toISOString()
    const { container, rerender } = render(<TimeAgo date={mins} />)
    expect(container.textContent).toContain('30分钟前')
    rerender(<TimeAgo date={new Date(Date.now() - 5 * 3600000).toISOString()} />)
    expect(container.textContent).toContain('5小时前')
  })
})
