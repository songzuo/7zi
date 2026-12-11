import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Skeleton, MetricCardSkeleton, ChartSkeleton, LoadingOverlay, MetricsGridSkeleton } from '../Skeleton'

describe('T912 Skeleton', () => {
  it('default: text variant pulse classes + role status', () => {
    const { container } = render(<Skeleton />)
    const el = container.firstChild as HTMLElement
    expect(el.getAttribute('role')).toBe('status')
    expect(el.getAttribute('aria-label')).toBe('Loading')
    expect(el.className).toContain('h-4'); expect(el.className).toContain('rounded'); expect(el.className).toContain('animate-pulse')
  })
  it('sr-only Loading... text present', () => {
    render(<Skeleton />); expect(screen.getByText('Loading...')).toBeTruthy()
  })
  it('circular variant', () => {
    const { container } = render(<Skeleton variant="circular" />)
    expect((container.firstChild as HTMLElement).className).toContain('rounded-full')
  })
  it('rectangular variant', () => {
    const { container } = render(<Skeleton variant="rectangular" />)
    expect((container.firstChild as HTMLElement).className).toContain('rounded-lg')
  })
  it('numeric width/height -> px', () => {
    const { container } = render(<Skeleton width={40} height={20} />)
    const el = container.firstChild as HTMLElement
    expect(el.style.width).toBe('40px'); expect(el.style.height).toBe('20px')
  })
  it('string width/height verbatim', () => {
    const { container } = render(<Skeleton width="50%" height="2rem" />)
    const el = container.firstChild as HTMLElement
    expect(el.style.width).toBe('50%'); expect(el.style.height).toBe('2rem')
  })
  it('width=0 is falsy -> style width omitted (quirk)', () => {
    const { container } = render(<Skeleton width={0} height={0} />)
    const el = container.firstChild as HTMLElement
    expect(el.style.width).toBe(''); expect(el.style.height).toBe('')
  })
  it('wave animation class', () => {
    const { container } = render(<Skeleton animation="wave" />)
    expect((container.firstChild as HTMLElement).className).toContain('animate-[wave_1.5s_infinite]')
  })
  it('none animation -> no animate class', () => {
    const { container } = render(<Skeleton animation="none" />)
    expect((container.firstChild as HTMLElement).className).not.toContain('animate-')
  })
  it('custom className appended', () => {
    const { container } = render(<Skeleton className="mb-2 extra" />)
    expect((container.firstChild as HTMLElement).className).toContain('mb-2 extra')
  })
  it('base bg classes always present', () => {
    const { container } = render(<Skeleton variant="circular" animation="none" />)
    const c = (container.firstChild as HTMLElement).className
    expect(c).toContain('bg-zinc-200'); expect(c).toContain('dark:bg-zinc-700')
  })
})

describe('T912 MetricCardSkeleton / ChartSkeleton / LoadingOverlay / MetricsGridSkeleton', () => {
  it('MetricCardSkeleton renders skeletons', () => {
    const { container } = render(<MetricCardSkeleton />)
    expect(container.querySelectorAll('[role="status"]').length).toBeGreaterThanOrEqual(3)
  })
  it('ChartSkeleton default height 350', () => {
    const { container } = render(<ChartSkeleton />)
    expect((container.firstChild as HTMLElement).style.height).toBe('350px')
  })
  it('ChartSkeleton custom height', () => {
    const { container } = render(<ChartSkeleton height={200} />)
    expect((container.firstChild as HTMLElement).style.height).toBe('200px')
  })
  it('ChartSkeleton height 0 -> style 0px (no default applied, truthy check only on undefined)', () => {
    const { container } = render(<ChartSkeleton height={0} />)
    expect((container.firstChild as HTMLElement).style.height).toBe('0px')
  })
  it('LoadingOverlay default message', () => { render(<LoadingOverlay />); expect(screen.getByText('Loading...')).toBeTruthy() })
  it('LoadingOverlay custom message', () => { render(<LoadingOverlay message="Please wait" />); expect(screen.getByText('Please wait')).toBeTruthy() })
  it('LoadingOverlay empty-string message falls back (|| quirk)', () => { render(<LoadingOverlay message="" />); expect(screen.getByText('Loading...')).toBeTruthy() })
  it('MetricsGridSkeleton default count 4 cards', () => {
    const { container } = render(<MetricsGridSkeleton />)
    expect(container.firstChild?.childNodes.length).toBe(4)
  })
  it('MetricsGridSkeleton count 0 -> empty grid', () => {
    const { container } = render(<MetricsGridSkeleton count={0} />)
    expect(container.firstChild?.childNodes.length).toBe(0)
  })
  it('MetricsGridSkeleton count 7', () => {
    const { container } = render(<MetricsGridSkeleton count={7} />)
    expect(container.firstChild?.childNodes.length).toBe(7)
  })
})
