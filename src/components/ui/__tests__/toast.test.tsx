import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

const mockRemove = vi.fn()
let mockToasts: any[] = []

vi.mock('@/stores/uiStore', () => ({
  useToasts: () => mockToasts,
  useToastActions: () => ({ removeToast: mockRemove }),
}))

import ToastContainerDefault, { ToastContainer, PositionedToastContainer } from '../toast'
import type { Toast } from '@/stores/uiStore'

const mk = (over: Partial<Toast> = {}): Toast => ({
  id: 't1', type: 'success', title: '标题', message: '消息内容', createdAt: 0, ...over,
})

beforeEach(() => { mockToasts = []; mockRemove.mockClear(); vi.useFakeTimers() })
afterEach(() => vi.useRealTimers())

describe('ToastContainer', () => {
  it('empty -> renders null', () => {
    const { container } = render(<ToastContainer />)
    expect(container.firstChild).toBeNull()
  })
  it('default export is ToastContainer', () => {
    expect(ToastContainerDefault).toBe(ToastContainer)
  })
  it.each([
    ['success', 'bg-green-50', 'text-green-500', 'bg-green-500'],
    ['error', 'bg-red-50', 'text-red-500', 'bg-red-500'],
    ['warning', 'bg-yellow-50', 'text-yellow-500', 'bg-yellow-500'],
    ['info', 'bg-blue-50', 'text-blue-500', 'bg-blue-500'],
    ['loading', 'bg-zinc-50', 'text-zinc-500', 'bg-zinc-500'],
  ] as const)('%s variant container/icon/progress classes', (type, c, icon, prog) => {
    mockToasts = [mk({ type, duration: 3000 })]
    render(<ToastContainer />)
    const alert = screen.getByRole('alert')
    expect(alert.className).toContain(c)
    expect(alert.querySelector(`.${icon.replace(':', '\\:')}`) || alert.innerHTML).toBeTruthy()
    expect(alert.innerHTML).toContain(icon)
    if (type !== 'loading') expect(alert.innerHTML).toContain(prog)
  })
  it('loading icon svg has animate-spin', () => {
    mockToasts = [mk({ type: 'loading' })]
    const { container } = render(<ToastContainer />)
    expect(container.querySelector('svg.animate-spin')).toBeTruthy()
  })
  it('renders title and message exactly', () => {
    mockToasts = [mk({ title: '保存成功', message: '文件已保存' })]
    render(<ToastContainer />)
    expect(screen.getByText('保存成功')).toBeTruthy()
    expect(screen.getByText('文件已保存')).toBeTruthy()
  })
  it('title omitted when undefined', () => {
    mockToasts = [mk({ title: undefined, message: '仅消息' })]
    render(<ToastContainer />)
    expect(screen.getByText('仅消息')).toBeTruthy()
    expect(screen.queryByText('标题')).toBeNull()
  })
  it('aria: role=alert aria-live=polite container aria-label=通知', () => {
    mockToasts = [mk()]
    render(<ToastContainer />)
    const alert = screen.getByRole('alert')
    expect(alert.getAttribute('aria-live')).toBe('polite')
    expect(screen.getByLabelText('通知')).toBeTruthy()
  })
  it('close button aria-label and click calls removeToast(id)', () => {
    mockToasts = [mk({ id: 'abc' })]
    render(<ToastContainer />)
    fireEvent.click(screen.getByLabelText('关闭通知'))
    expect(mockRemove).toHaveBeenCalledWith('abc')
  })
  it('loading toast has no close button', () => {
    mockToasts = [mk({ type: 'loading' })]
    render(<ToastContainer />)
    expect(screen.queryByLabelText('关闭通知')).toBeNull()
  })
  it('action button calls onClick then removeToast', () => {
    const onClick = vi.fn()
    mockToasts = [mk({ id: 'a1', action: { label: '撤销', onClick } })]
    render(<ToastContainer />)
    fireEvent.click(screen.getByText('撤销'))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(mockRemove).toHaveBeenCalledWith('a1')
  })
  it('no action -> no action button', () => {
    mockToasts = [mk()]
    render(<ToastContainer />)
    expect(screen.getAllByRole('button')).toHaveLength(1) // only close
  })
  it('progress bar animationDuration = duration ms', () => {
    mockToasts = [mk({ duration: 2500 })]
    const { container } = render(<ToastContainer />)
    const bar = container.querySelector('.animate-shrink') as HTMLElement
    expect(bar).toBeTruthy()
    expect(bar.style.animationDuration).toBe('2500ms')
  })
  it.each([[0], [undefined], [-1]])('no progress bar when duration=%s', (duration) => {
    mockToasts = [mk({ duration: duration as any })]
    const { container } = render(<ToastContainer />)
    expect(container.querySelector('.animate-shrink')).toBeNull()
  })
  it('loading with duration has no progress bar', () => {
    mockToasts = [mk({ type: 'loading', duration: 1000 })]
    const { container } = render(<ToastContainer />)
    expect(container.querySelector('.animate-shrink')).toBeNull()
  })
  it('stacks multiple toasts in order', () => {
    mockToasts = [mk({ id: '1', message: '第一' }), mk({ id: '2', type: 'error', message: '第二' }), mk({ id: '3', type: 'info', message: '第三' })]
    render(<ToastContainer />)
    expect(screen.getAllByRole('alert')).toHaveLength(3)
    expect(screen.getByText('第一')).toBeTruthy(); expect(screen.getByText('第二')).toBeTruthy()
  })
  it('each close removes only its own id', () => {
    mockToasts = [mk({ id: 'x1', message: '甲' }), mk({ id: 'x2', message: '乙' })]
    render(<ToastContainer />)
    fireEvent.click(screen.getAllByLabelText('关闭通知')[1])
    expect(mockRemove).toHaveBeenCalledWith('x2')
    expect(mockRemove).not.toHaveBeenCalledWith('x1')
  })
  it('no internal auto-dismiss timer: advancing fake timers does not call removeToast (store owned)', () => {
    mockToasts = [mk({ duration: 100 })]
    render(<ToastContainer />)
    vi.advanceTimersByTime(100000)
    expect(mockRemove).not.toHaveBeenCalled()
  })
})

describe('PositionedToastContainer', () => {
  it('empty -> null', () => {
    const { container } = render(<PositionedToastContainer />)
    expect(container.firstChild).toBeNull()
  })
  it('default position top-right classes', () => {
    mockToasts = [mk()]
    render(<PositionedToastContainer />)
    const c = screen.getByLabelText('通知')
    expect(c.className).toContain('top-4'); expect(c.className).toContain('right-4')
  })
  it.each([
    ['top-left', ['top-4', 'left-4']], ['bottom-right', ['bottom-4', 'right-4']],
    ['bottom-left', ['bottom-4', 'left-4']], ['top-center', ['top-4', 'left-1/2', '-translate-x-1/2']],
    ['bottom-center', ['bottom-4', 'left-1/2', '-translate-x-1/2']], ['top-right', ['top-4', 'right-4']],
  ] as const)('%s position classes', (pos, classes) => {
    mockToasts = [mk()]
    render(<PositionedToastContainer position={pos} />)
    const c = screen.getByLabelText('通知')
    classes.forEach(cl => expect(c.className).toContain(cl))
  })
  it('renders toasts and close works same as container', () => {
    mockToasts = [mk({ id: 'p1' })]
    render(<PositionedToastContainer position="bottom-center" />)
    fireEvent.click(screen.getByLabelText('关闭通知'))
    expect(mockRemove).toHaveBeenCalledWith('p1')
  })
})
