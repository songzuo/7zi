/**
 * T926 — src/components/collaboration/ConnectionStatus.tsx 直测
 *
 * 被测对象：ConnectionStatus / UserList / RemoteCursor（ConnectionStatus.tsx 内三个导出）
 * 外部边界：next/image（UserList 头像）、next/navigation（本文件未用，保留 mock 以防间接引入）
 *
 * 锁定当前实际行为（含怪癖）：
 *  - UserList 的 title 模板是 `${user.name} ${isYou ? '(you)' : ''}`，
 *    非当前用户时标题尾部留一个空格（"alice "），此处如实断言。
 *  - activeUsers 过滤依赖 `lastActivity` 且 5 分钟内；缺 lastActivity 一律剔除。
 *  - RemoteCursor 的选区宽度用 `end - start`（不是 abs），负值会被浏览器忽略。
 *  - 未知 connectionState → 文案 "Unknown"、色 class bg-zinc-400。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'

vi.mock('next/image', () => ({
  default: ({
    src,
    alt,
    width,
    height,
    className,
    style,
  }: {
    src: string
    alt: string
    width?: number
    height?: number
    className?: string
    style?: React.CSSProperties
  }) =>
    React.createElement('img', {
      src,
      alt,
      width,
      height,
      className,
      style,
      'data-testid': 'next-image',
    }),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))

import {
  ConnectionStatus,
  UserList,
  RemoteCursor,
} from '../ConnectionStatus'

type ConnState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'

import type { RoomUser } from '@/lib/websocket/types'

type FakeUser = RoomUser

const recentUser = (over: Partial<FakeUser> = {}): FakeUser => ({
  id: 'u2',
  name: 'alice',
  color: '#ff0000',
  lastActivity: Date.now(),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ConnectionStatus（状态文案与色 class）', () => {
  it.each([
    ['connected', 'Connected', 'bg-green-500'],
    ['connecting', 'Connecting...', 'bg-yellow-500'],
    ['reconnecting', 'Reconnecting...', 'bg-yellow-500'],
    ['disconnected', 'Disconnected', 'bg-zinc-400'],
    ['error', 'Connection Error', 'bg-red-500'],
  ] as Array<[ConnState, string, string]>)('%s → 文案 %s / class %s', (state, text, cls) => {
    const { container } = render(<ConnectionStatus connectionState={state} />)
    expect(screen.getByText(text)).toBeTruthy()
    expect(container.innerHTML).toContain(cls)
  })

  it('未知状态回退为 Unknown + bg-zinc-400（怪癖：default 分支）', () => {
    const { container } = render(
      <ConnectionStatus connectionState={'weird' as unknown as ConnState} />
    )
    expect(screen.getByText('Unknown')).toBeTruthy()
    expect(container.innerHTML).toContain('bg-zinc-400')
  })

  it('状态圆点带 animate-pulse 动画 class', () => {
    const { container } = render(<ConnectionStatus connectionState="connected" />)
    expect(container.innerHTML).toContain('animate-pulse')
  })
})

describe('ConnectionStatus（房间人数）', () => {
  it('未加入房间时不渲染人数', () => {
    render(<ConnectionStatus connectionState="connected" users={[recentUser()]} />)
    expect(screen.queryByText(/user/)).toBeNull()
  })

  it('已加入房间：单人用单数 "1 user"', () => {
    render(<ConnectionStatus connectionState="connected" isInRoom users={[recentUser()]} />)
    expect(screen.getByText('1 user')).toBeTruthy()
  })

  it('已加入房间：多人用复数 "2 users"', () => {
    render(
      <ConnectionStatus
        connectionState="connected"
        isInRoom
        users={[recentUser(), recentUser({ id: 'u3', name: 'bob' })]}
      />
    )
    expect(screen.getByText('2 users')).toBeTruthy()
  })

  it('超过 5 分钟未活动的用户不计入（怪癖：硬编码 5 * 60 * 1000）', () => {
    render(
      <ConnectionStatus
        connectionState="connected"
        isInRoom
        users={[recentUser({ lastActivity: Date.now() - 10 * 60 * 1000 })]}
      />
    )
    expect(screen.getByText('0 users')).toBeTruthy()
  })

  it('lastActivity 缺失的用户不计入', () => {
    render(
      <ConnectionStatus
        connectionState="connected"
        isInRoom
        users={[{ id: 'u9', name: 'ghost' }]}
      />
    )
    expect(screen.getByText('0 users')).toBeTruthy()
  })

  it('lastActivity 为 Date 实例时也能正确计入', () => {
    render(
      <ConnectionStatus
        connectionState="connected"
        isInRoom
        users={[recentUser({ lastActivity: new Date() })]}
      />
    )
    expect(screen.getByText('1 user')).toBeTruthy()
  })
})

describe('ConnectionStatus（正在输入提示）', () => {
  it('单人输入显示具名文案', () => {
    render(<ConnectionStatus connectionState="connected" typingUsers={['alice']} />)
    expect(screen.getByText('alice is typing...')).toBeTruthy()
  })

  it('多人输入显示聚合计数文案', () => {
    render(<ConnectionStatus connectionState="connected" typingUsers={['a', 'b']} />)
    expect(screen.getByText('2 people are typing...')).toBeTruthy()
  })

  it('无输入者时不渲染输入区', () => {
    const { container } = render(<ConnectionStatus connectionState="connected" typingUsers={[]} />)
    expect(container.innerHTML).not.toContain('is typing')
  })
})

describe('ConnectionStatus（重连按钮）', () => {
  it('error 状态显示 Reconnect 按钮，点击触发 onReconnect', () => {
    const onReconnect = vi.fn()
    render(<ConnectionStatus connectionState="error" onReconnect={onReconnect} />)
    const btn = screen.getByText('Reconnect')
    fireEvent.click(btn)
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('disconnected 状态同样显示 Reconnect 按钮', () => {
    const onReconnect = vi.fn()
    render(<ConnectionStatus connectionState="disconnected" onReconnect={onReconnect} />)
    fireEvent.click(screen.getByText('Reconnect'))
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('connected 状态不显示 Reconnect 按钮', () => {
    render(<ConnectionStatus connectionState="connected" onReconnect={vi.fn()} />)
    expect(screen.queryByText('Reconnect')).toBeNull()
  })

  it('reconnecting 状态不显示 Reconnect 按钮（怪癖：只有 disconnected/error 显示）', () => {
    render(<ConnectionStatus connectionState="reconnecting" onReconnect={vi.fn()} />)
    expect(screen.queryByText('Reconnect')).toBeNull()
  })
})

describe('UserList', () => {
  it('无活跃用户时整体返回 null', () => {
    const { container } = render(<UserList users={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('仅有过期用户时也返回 null', () => {
    const { container } = render(
      <UserList users={[recentUser({ lastActivity: Date.now() - 10 * 60 * 1000 })]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('无头像时渲染首字母大写圆点', () => {
    render(<UserList users={[recentUser({ name: 'alice' })]} />)
    expect(screen.getByText('A')).toBeTruthy()
  })

  it('首字母取自 name 的第一个字符并转大写', () => {
    render(<UserList users={[recentUser({ name: 'zebra' })]} />)
    expect(screen.getByText('Z')).toBeTruthy()
  })

  it('当前用户标题带 (you)', () => {
    render(<UserList users={[recentUser()]} currentUserId="u2" />)
    expect(screen.getByTitle('alice (you)')).toBeTruthy()
  })

  it('非当前用户标题尾部留空格（怪癖：模板拼接产生 "alice "）', () => {
    const { container } = render(<UserList users={[recentUser()]} currentUserId="someone-else" />)
    const titleAttr = (container.querySelector('[title]') as HTMLElement).getAttribute('title')
    expect(titleAttr).toBe('alice ')
  })

  it('有头像时渲染 next/image 且 alt 为用户名', () => {
    render(<UserList users={[recentUser({ avatar: '/a.png', name: 'bob' })]} />)
    const img = screen.getByAltText('bob')
    expect(img).toBeTruthy()
    expect(img.getAttribute('src')).toBe('/a.png')
  })

  it('头像边框颜色取 user.color', () => {
    render(<UserList users={[recentUser({ avatar: '/a.png', color: '#00ff00' })]} />)
    const img = screen.getByAltText('alice') as HTMLImageElement
    expect(img.style.borderColor).toBe('rgb(0, 255, 0)')
  })

  it('多个用户各渲染一个头像容器', () => {
    const { container } = render(
      <UserList
        users={[recentUser(), recentUser({ id: 'u3', name: 'bob', avatar: '/b.png' })]}
      />
    )
    expect(container.querySelectorAll('[title]')).toHaveLength(2)
  })
})

describe('RemoteCursor（ConnectionStatus.tsx 内）', () => {
  const cursor = {
    userId: 'u2',
    userName: 'alice',
    position: 42,
    color: '#0000ff',
    selection: { start: 10, end: 30 },
  }

  it('渲染远程用户名称标签', () => {
    render(<RemoteCursor cursor={cursor} currentUserId="me" />)
    expect(screen.getByText('alice')).toBeTruthy()
  })

  it('当前用户自己的光标不渲染', () => {
    const { container } = render(<RemoteCursor cursor={cursor} currentUserId="u2" />)
    expect(container.firstChild).toBeNull()
    expect(screen.queryByText('alice')).toBeNull()
  })

  it('光标位置写入 left 的 px 值', () => {
    const { container } = render(<RemoteCursor cursor={cursor} currentUserId="me" />)
    const root = container.firstChild as HTMLElement
    expect(root.style.left).toBe('42px')
  })

  it('选区宽度为 end - start', () => {
    const { container } = render(<RemoteCursor cursor={cursor} currentUserId="me" />)
    const hl = container.querySelector('.opacity-30') as HTMLElement
    expect(hl).toBeTruthy()
    expect(hl.style.width).toBe('20px')
  })

  it('无选区时不渲染高亮块', () => {
    const { container } = render(
      <RemoteCursor
        cursor={{ userId: 'u2', userName: 'alice', position: 1, color: '#0000ff' }}
        currentUserId="me"
      />
    )
    expect(container.querySelector('.opacity-30')).toBeNull()
  })
})
