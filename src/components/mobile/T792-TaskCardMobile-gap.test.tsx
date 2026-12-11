/**
 * T792：TaskCardMobile 缺口补充（基线 TaskCardMobile.test.tsx 13 条已覆盖渲染/滑动回调优先级/长按菜单基本项）
 * 新增未覆盖：滑动位移派生（transform/指示器opacity/背景色）、navigator.vibrate payload、
 * 标签恰好3个边界、菜单 GitHub 链接/遮罩点击关闭/已指派文案、updated_at title、长标题 line-clamp。
 * 外部边界桩同基线：useSwipeGestures/useLongPress/next/image（手势几何与计时是边界）。
 */
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
    return <img src={typeof src === 'string' ? src : ''} alt={alt} {...rest} />
  },
}))

const baseIssue: GitHubIssue = {
  id: 1, number: 42, title: '修复登录页闪烁', state: 'open',
  labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'urgent', color: 'fbca04' }],
  assignee: { login: 'alice', avatar_url: 'https://example.com/a.png' },
  updated_at: new Date().toISOString(),
  html_url: 'https://github.com/o/r/issues/42',
}
const setSwipe = (isDragging: boolean, deltaX: number) => {
  captured.swipeState = { isDragging, deltaX, deltaY: 0, startX: 0, startY: 0 }
}
const card = () => screen.getByRole('button', { name: /任务 #42/ })
const openMenu = () => act(() => captured.longPressOpts.onLongPress({ preventDefault: () => {} } as any))

beforeEach(() => {
  setSwipe(false, 0)
  vi.stubGlobal('open', vi.fn())
})
afterEach(() => { vi.restoreAllMocks() })

describe('T792 TaskCardMobile 滑动派生', () => {
  it('右滑50px：transform=translateX(50px)，完成指示器opacity=(50-20)/80=0.375，背景绿0.075', () => {
    setSwipe(true, 50)
    const { container } = render(<TaskCardMobile issue={baseIssue} />)
    expect(card().style.transform).toBe('translateX(50px)')
    const ind = [...container.querySelectorAll('div')].find(d => d.style.opacity === '0.375')
    expect(ind).toBeTruthy()
    const overlay = [...container.querySelectorAll('div')].find(d => d.style.backgroundColor.includes('34, 197, 94'))
    expect(overlay!.style.backgroundColor).toContain('0.075')
  })
  it('左滑-50px：transform=-50px，背景红 rgba(239,68,68,0.075)，归档指示器出现', () => {
    setSwipe(true, -50)
    const { container } = render(<TaskCardMobile issue={baseIssue} />)
    expect(card().style.transform).toBe('translateX(-50px)')
    const overlay = [...container.querySelectorAll('div')].find(d => d.style.backgroundColor.includes('239, 68, 68'))
    expect(overlay!.style.backgroundColor).toContain('0.075')
    expect(screen.getAllByText('归档').length).toBeGreaterThanOrEqual(1)
  })
  it('小位移10px(<20)：指示器opacity=0，背景为 transparent 分支', () => {
    setSwipe(true, 10)
    const { container } = render(<TaskCardMobile issue={baseIssue} />)
    expect(card().style.transform).toBe('translateX(10px)')
    const opacities = [...container.querySelectorAll('div')].map(d => d.style.opacity)
    expect(opacities).toContain('0')
    expect(opacities).not.toContain('0.375')
  })
  it('静止态(deltaX=0,非拖拽)：transform=translateX(0)', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    expect(card().style.transform).toBe('translateX(0)')
  })
  it('大位移300px：指示器opacity钳制为1，背景不透明度钳制0.15', () => {
    setSwipe(true, 300)
    const { container } = render(<TaskCardMobile issue={baseIssue} />)
    const ind = [...container.querySelectorAll('div')].find(d => d.style.opacity === '1')
    expect(ind).toBeTruthy()
    const overlay = [...container.querySelectorAll('div')].find(d => d.style.backgroundColor.includes('34, 197, 94'))
    expect(overlay!.style.backgroundColor).toContain('0.15')
  })
  it('closed 任务右滑指示器文案为「重新打开」', () => {
    setSwipe(true, 60)
    render(<TaskCardMobile issue={{ ...baseIssue, state: 'closed' }} />)
    expect(screen.getAllByText('重新打开').length).toBeGreaterThanOrEqual(1)
  })
})

describe('T792 TaskCardMobile 震动 payload', () => {
  const stubVibrate = () => {
    const v = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: v, configurable: true })
    return v
  }
  it('swipeRight 带 onComplete：震动 [30,50,30] 且回调收到原 issue', () => {
    const v = stubVibrate(); const onComplete = vi.fn()
    render(<TaskCardMobile issue={baseIssue} onComplete={onComplete} />)
    captured.swipeOpts.onSwipeRight()
    expect(onComplete).toHaveBeenCalledWith(baseIssue)
    expect(v).toHaveBeenCalledWith([30, 50, 30])
  })
  it('swipeRight 无 onComplete：不震动、不抛错', () => {
    const v = stubVibrate()
    render(<TaskCardMobile issue={baseIssue} />)
    expect(() => captured.swipeOpts.onSwipeRight()).not.toThrow()
    expect(v).not.toHaveBeenCalled()
  })
  it('swipeLeft 既无 archive 又无 delete：仍震动 [50,30,50] 不抛错', () => {
    const v = stubVibrate()
    render(<TaskCardMobile issue={baseIssue} />)
    expect(() => captured.swipeOpts.onSwipeLeft()).not.toThrow()
    expect(v).toHaveBeenCalledWith([50, 30, 50])
  })
  it('长按：震动 50 且菜单打开', () => {
    const v = stubVibrate()
    render(<TaskCardMobile issue={baseIssue} />)
    openMenu()
    expect(v).toHaveBeenCalledWith(50)
    expect(screen.getByText('任务操作')).toBeInTheDocument()
  })
})

describe('T792 TaskCardMobile 渲染边界与菜单细节', () => {
  it('恰好3个标签：全部显示，无 +0 折叠', () => {
    const labels = [1, 2, 3].map(i => ({ name: `L${i}`, color: '112233' }))
    render(<TaskCardMobile issue={{ ...baseIssue, labels }} />)
    expect(screen.getByText('L1')).toBeInTheDocument()
    expect(screen.getByText('L3')).toBeInTheDocument()
    expect(screen.queryByText('+0')).toBeNull()
  })
  it('4个标签：折叠 +1，且 L4 不渲染', () => {
    const labels = [1, 2, 3, 4].map(i => ({ name: `L${i}`, color: '112233' }))
    render(<TaskCardMobile issue={{ ...baseIssue, labels }} />)
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(screen.queryByText('L4')).toBeNull()
  })
  it('标签色派生：style backgroundColor=#<color>20 且 color=#<color>', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    const el = screen.getByText('bug')
    expect(el.style.backgroundColor).toBeTruthy()
    expect(el.style.color).toBeTruthy()
    expect(el.style.color).toBe('rgb(215, 58, 74)') // #d73a4a 归一化
  })
  it('长标题：h3 含 line-clamp-2，aria-label 精确为「任务 #42: <title>」，卡片 tabIndex=0 可聚焦', () => {
    const long = '这是一个非常非常长的标题'.repeat(6)
    render(<TaskCardMobile issue={{ ...baseIssue, title: long }} />)
    const h = screen.getByRole('heading', { name: long })
    expect(h.className).toContain('line-clamp-2')
    const c = screen.getByRole('button', { name: `任务 #42: ${long}` })
    expect(c.getAttribute('tabindex')).toBe('0')
  })
  it('updated_at：title 属性为该时间的 toLocaleString()', () => {
    const iso = '2026-01-02T03:04:05.000Z'
    render(<TaskCardMobile issue={{ ...baseIssue, updated_at: iso }} />)
    const titled = [...document.querySelectorAll('span')].find(s => s.title === new Date(iso).toLocaleString())
    expect(titled).toBeTruthy()
  })
  it('已指派时菜单显示「当前: alice」；菜单头含 #42 与标题', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    openMenu()
    expect(screen.getByText('当前: alice')).toBeInTheDocument()
    expect(screen.getByText(/#42 修复登录页闪烁/)).toBeInTheDocument()
  })
  it('菜单 GitHub 链接 href/target/rel 正确', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    openMenu()
    const link = screen.getByRole('link', { name: /在 GitHub 查看/ })
    expect(link.getAttribute('href')).toBe(baseIssue.html_url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })
  it('点击菜单遮罩关闭菜单；点击菜单面板内部(stopPropagation)不关闭', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    openMenu()
    const header = screen.getByText('任务操作')
    fireEvent.click(header) // 面板内冒泡被 stopPropagation 拦截
    expect(screen.getByText('任务操作')).toBeInTheDocument()
    fireEvent.click(header.parentElement!.parentElement!.parentElement!) // 遮罩层(最外层fixed)
    expect(screen.queryByText('任务操作')).toBeNull()
  })
  it('无回调时点菜单「标记为完成」不抛错且关闭菜单', () => {
    render(<TaskCardMobile issue={baseIssue} />)
    openMenu()
    expect(() => fireEvent.click(screen.getByText('标记为完成'))).not.toThrow()
    expect(screen.queryByText('任务操作')).toBeNull()
  })
  it('searchQuery prop 被忽略：标题不产生 mark 高亮、原样渲染', () => {
    const { container } = render(<TaskCardMobile issue={baseIssue} searchQuery="登录" />)
    expect(screen.getByText('修复登录页闪烁')).toBeInTheDocument()
    expect(container.querySelectorAll('mark').length).toBe(0)
  })
})
