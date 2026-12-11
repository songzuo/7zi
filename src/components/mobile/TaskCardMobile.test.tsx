/**
 * T737：TaskCardMobile 测试
 * 外部边界桩：@/hooks/useSwipeGestures、@/hooks/useLongPress（触摸几何/计时边界）、next/image。
 * jsdom 限制：无真实触摸布局与长按计时流；手势通过桩 hook 捕获回调后手动驱动，
 * 菜单开关由桩 longPress 回调置位。长按 500ms 真实计时流在 useLongPress 自身测试覆盖。
 */
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { TaskCardMobile } from './TaskCardMobile'
import type { GitHubIssue } from '@/types'

const captured = vi.hoisted(() => ({
  swipeOpts: null as any,
  longPressOpts: null as any,
  swipeState: { isDragging: false, deltaX: 0, deltaY: 0, startX: 0, startY: 0 },
}))
vi.mock('@/hooks/useSwipeGestures', () => ({
  useSwipeGestures: (_ref: any, opts: any) => {
    captured.swipeOpts = opts
    return { swipeState: captured.swipeState }
  },
}))
vi.mock('@/hooks/useLongPress', () => ({
  useLongPress: (opts: any) => {
    captured.longPressOpts = opts
    return {}
  },
}))
vi.mock('next/image', () => ({
  default: (props: any) => {
    const { src, alt, ...rest } = props
    // eslint-disable-next-line jsx-a11y/alt-text
    return <img src={typeof src === 'string' ? src : ''} alt={alt} {...rest} />
  },
}))

const baseIssue: GitHubIssue = {
  id: 1,
  number: 42,
  title: '修复登录页闪烁',
  state: 'open',
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'urgent', color: 'fbca04' },
  ],
  assignee: { login: 'alice', avatar_url: 'https://example.com/a.png' },
  updated_at: new Date().toISOString(),
  html_url: 'https://github.com/o/r/issues/42',
}

beforeEach(() => {
  captured.swipeState = { isDragging: false, deltaX: 0, deltaY: 0, startX: 0, startY: 0 }
  vi.stubGlobal('open', vi.fn())
})

describe('TaskCardMobile 渲染', () => {
  it('open 任务：标题/编号/进行中徽章/负责人/标签渲染', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    expect(screen.getByText('修复登录页闪烁')).toBeInTheDocument()
    expect(screen.getByText('#42')).toBeInTheDocument()
    expect(screen.getByText('🟢 进行中')).toBeInTheDocument()
    expect(screen.getByText('alice')).toBeInTheDocument()
    expect(screen.getByText('bug')).toBeInTheDocument()
    expect(screen.getByText('urgent')).toBeInTheDocument()
    // aria-label 含编号与标题
    expect(screen.getByRole('button', { name: /任务 #42/ })).toBeInTheDocument()
  })

  it('closed 任务：已完成徽章样式（zinc 灰色系）', () => {
    render(<TaskCardMobile issue={{ ...baseIssue, state: 'closed' }} />)
    const badge = screen.getByText('✅ 已完成')
    expect(badge).toBeInTheDocument()
    expect(badge.className).toContain('text-zinc-500')
  })

  it('空字段降级：无 assignee / 空 labels 不渲染对应区块', () => {
    render(<TaskCardMobile issue={{ ...baseIssue, assignee: null, labels: [] }} />)
    expect(screen.queryByText('alice')).toBeNull()
    expect(screen.queryByText('bug')).toBeNull()
    expect(screen.getByText('修复登录页闪烁')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('超过 3 个标签折叠显示 +N', () => {
    const labels = [1, 2, 3, 4, 5].map(i => ({ name: `L${i}`, color: '000000' }))
    render(<TaskCardMobile issue={{ ...baseIssue, labels }} />)
    expect(screen.getByText('+2')).toBeInTheDocument()
    expect(screen.queryByText('L4')).toBeNull()
  })

  it('滑动提示行渲染：完成/归档/长按菜单 hints', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    expect(screen.getAllByText('完成').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('归档').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/长按菜单/)).toBeInTheDocument()
  })
})

describe('TaskCardMobile 手势回调（桩 hook 手动驱动）', () => {
  it('swipeRight 触发 onComplete(issue)', () => {
    const onComplete = vi.fn()
    render(<TaskCardMobile issue={baseIssue} onComplete={onComplete} />)
    captured.swipeOpts.onSwipeRight()
    expect(onComplete).toHaveBeenCalledWith(baseIssue)
  })

  it('swipeLeft 优先 onArchive，未提供时 fallback 到 onDelete', () => {
    const onArchive = vi.fn()
    const onDelete = vi.fn()
    const { rerender } = render(
      <TaskCardMobile issue={baseIssue} onArchive={onArchive} onDelete={onDelete} />,
    )
    captured.swipeOpts.onSwipeLeft()
    expect(onArchive).toHaveBeenCalledWith(baseIssue)
    expect(onDelete).not.toHaveBeenCalled()

    rerender(<TaskCardMobile issue={baseIssue} onDelete={onDelete} />)
    captured.swipeOpts.onSwipeLeft()
    expect(onDelete).toHaveBeenCalledWith(baseIssue)
  })

  it('长按回调打开任务操作菜单，取消按钮关闭菜单', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    expect(screen.queryByText('任务操作')).toBeNull()
    act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))
    expect(screen.getByText('任务操作')).toBeInTheDocument()
    expect(screen.getByText('指派成员')).toBeInTheDocument()
    expect(screen.getByText('归档任务')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('任务操作')).toBeNull()
  })

  it('菜单内「标记为完成」点击触发 onComplete 并关闭菜单；未指派时显示未指派', () => {
    const onComplete = vi.fn()
    render(<TaskCardMobile issue={{ ...baseIssue, assignee: null }} onComplete={onComplete} />)
    act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))
    expect(screen.getByText('未指派')).toBeInTheDocument()
    fireEvent.click(screen.getByText('标记为完成'))
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ number: 42 }))
    expect(screen.queryByText('任务操作')).toBeNull()
  })

  it('菜单内指派按钮触发 onAssign 并关闭菜单', () => {
    const onAssign = vi.fn()
    render(<TaskCardMobile issue={baseIssue} onAssign={onAssign} />)
    act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))
    fireEvent.click(screen.getByText('指派成员'))
    expect(onAssign).toHaveBeenCalledWith(baseIssue)
    expect(screen.queryByText('任务操作')).toBeNull()
  })

  it('菜单内归档按钮触发 onArchive', () => {
    const onArchive = vi.fn()
    render(<TaskCardMobile issue={baseIssue} onArchive={onArchive} />)
    act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))
    fireEvent.click(screen.getByText('归档任务'))
    expect(onArchive).toHaveBeenCalledWith(baseIssue)
  })

  it('closed 任务菜单文案为「重新打开」', () => {
    render(<TaskCardMobile issue={{ ...baseIssue, state: 'closed' }} />)
    act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))
    expect(screen.getAllByText('重新打开').length).toBeGreaterThan(0)
    expect(screen.getByText('重新开始此任务')).toBeInTheDocument()
  })

  it('点击（桩 onClick 回调）用 window.open 打开 html_url 新标签', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    captured.longPressOpts.onClick({} as any)
    expect(vi.mocked(window.open)).toHaveBeenCalledWith(baseIssue.html_url, '_blank')
  })
})
