/**
 * T926 — src/components/collaboration/RemoteSelection.tsx 直测
 *
 * 被测对象：RemoteSelectionHighlight / SelectionHighlighter / CursorWithSelection /
 *          SelectionManager / TypingIndicator
 *
 * 锁定当前实际行为（含怪癖）：
 *  - SelectionHighlighter 的分段算法用 lastIndex = sel.selection.end 单向推进，
 *    **重叠选区** 会导致后一段 start < lastIndex 时 slice 出空串/重复前缀（此处如实断言）。
 *  - 选区越界（start/end 超出 content 长度）不会报错，只会切出短文本。
 *  - backgroundColor 使用 `${color}33`（8 位 hex，20% 透明）。
 *  - TypingIndicator 过滤掉当前用户；单人具名，多人聚合计数。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))

import {
  RemoteSelectionHighlight,
  SelectionHighlighter,
  CursorWithSelection,
  SelectionManager,
  TypingIndicator,
  type RemoteSelection,
} from '../RemoteSelection'

const sel = (over: Partial<RemoteSelection> = {}): RemoteSelection => ({
  userId: 'u2',
  userName: 'alice',
  color: '#ff0000',
  selection: { start: 6, end: 11 },
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('RemoteSelectionHighlight', () => {
  it('渲染远端选区并显示用户名标签', () => {
    render(<RemoteSelectionHighlight selection={sel()} currentUserId="me" />)
    expect(screen.getByText('alice')).toBeTruthy()
  })

  it('title 提示文案为 "<name> is selecting this text"', () => {
    render(<RemoteSelectionHighlight selection={sel()} currentUserId="me" />)
    expect(screen.getByTitle('alice is selecting this text')).toBeTruthy()
  })

  it('当前用户的选区不渲染', () => {
    const { container } = render(
      <RemoteSelectionHighlight selection={sel()} currentUserId="u2" />
    )
    expect(container.firstChild).toBeNull()
    expect(screen.queryByText('alice')).toBeNull()
  })

  it('背景色为 color + 33（8 位 hex，20% 透明）', () => {
    const { container } = render(
      <RemoteSelectionHighlight selection={sel()} currentUserId="me" />
    )
    const root = container.firstChild as HTMLElement
    expect(root.style.backgroundColor).toBe('rgba(255, 0, 0, 0.2)')
  })

  it('底部边框颜色取 selection.color', () => {
    const { container } = render(
      <RemoteSelectionHighlight selection={sel()} currentUserId="me" />
    )
    const root = container.firstChild as HTMLElement
    expect(root.style.borderBottom).toBe('2px solid rgb(255, 0, 0)')
  })
})

describe('SelectionHighlighter', () => {
  it('无远端选区时原样输出 content', () => {
    render(<SelectionHighlighter content="hello world" selections={[]} currentUserId="me" />)
    expect(screen.getByText('hello world')).toBeTruthy()
  })

  it('无远端选区时输出自定义 className', () => {
    const { container } = render(
      <SelectionHighlighter
        content="hello world"
        selections={[]}
        currentUserId="me"
        className="my-cls"
      />
    )
    expect((container.firstChild as HTMLElement).className).toContain('my-cls')
  })

  it('仅含当前用户的选区时也按“无远端选区”处理', () => {
    render(
      <SelectionHighlighter
        content="hello world"
        selections={[sel({ userId: 'me' })]}
        currentUserId="me"
      />
    )
    expect(screen.getByText('hello world')).toBeTruthy()
    expect(screen.queryByTitle('alice is selecting this text')).toBeNull()
  })

  it('高亮片段文本为 selection 区间内容', () => {
    render(
      <SelectionHighlighter
        content="hello world"
        selections={[sel()]}
        currentUserId="me"
      />
    )
    const hl = screen.getByTitle('alice is selecting this text')
    expect(hl.textContent).toContain('world')
  })

  it('高亮前后文本完整保留', () => {
    const { container } = render(
      <SelectionHighlighter
        content="hello world"
        selections={[sel()]}
        currentUserId="me"
      />
    )
    expect(container.textContent).toContain('hello ')
  })

  it('多选区按 start 升序渲染', () => {
    const { container } = render(
      <SelectionHighlighter
        content="abcdefghij"
        selections={[
          sel({ userId: 'u3', userName: 'bob', selection: { start: 0, end: 2 } }),
          sel({ userId: 'u2', userName: 'alice', selection: { start: 5, end: 7 } }),
        ]}
        currentUserId="me"
      />
    )
    const titles = Array.from(container.querySelectorAll('[title]')).map(el =>
      el.getAttribute('title')
    )
    expect(titles).toEqual([
      'bob is selecting this text',
      'alice is selecting this text',
    ])
  })

  it('多个远端用户各有独立标签', () => {
    render(
      <SelectionHighlighter
        content="abcdefghij"
        selections={[
          sel({ userId: 'u3', userName: 'bob', selection: { start: 0, end: 2 } }),
          sel({ userId: 'u4', userName: 'carol', selection: { start: 5, end: 7 } }),
        ]}
        currentUserId="me"
      />
    )
    expect(screen.getByText('bob')).toBeTruthy()
    expect(screen.getByText('carol')).toBeTruthy()
  })

  it('选区 start 越界时切出空串但不崩溃', () => {
    render(
      <SelectionHighlighter
        content="abc"
        selections={[sel({ selection: { start: 99, end: 120 } })]}
        currentUserId="me"
      />
    )
    expect(screen.getByTitle('alice is selecting this text')).toBeTruthy()
  })

  it('选区 end 小于 start 时 slice 结果为空串（怪癖：未做 normalize）', () => {
    const { container } = render(
      <SelectionHighlighter
        content="abcdef"
        selections={[sel({ selection: { start: 4, end: 2 } })]}
        currentUserId="me"
      />
    )
    const hl = screen.getByTitle('alice is selecting this text')
    // 选区文本为空串，容器内只剩 tooltip 里的用户名
    expect(hl.textContent).toBe('alice')
    // 怪癖：end(2) 小于 start(4) 时，前段按 start 切出 "abcd"、尾段按 end 切出 "cdef"，
    // 内容出现重复；中间还夹着 tooltip 的用户名 "alice"。原样记录。
    expect(container.textContent).toBe('abcdalicecdef')
  })

  it('重叠选区时后一段被截断（怪癖：lastIndex 单向推进）', () => {
    render(
      <SelectionHighlighter
        content="abcdefghij"
        selections={[
          sel({ userId: 'u3', userName: 'bob', selection: { start: 0, end: 6 } }),
          sel({ userId: 'u2', userName: 'alice', selection: { start: 2, end: 4 } }),
        ]}
        currentUserId="me"
      />
    )
    // alice 段 start(2) < lastIndex(6)，slice(2,4) 仍按原始 content 取值 → "cd"
    const alice = screen.getByTitle('alice is selecting this text')
    expect(alice.textContent).toContain('cd')
  })

  it('className 会应用到最外层容器', () => {
    const { container } = render(
      <SelectionHighlighter
        content="hello"
        selections={[sel()]}
        currentUserId="me"
        className="wrapper-cls"
      />
    )
    expect((container.firstChild as HTMLElement).className).toContain('wrapper-cls')
  })
})

describe('CursorWithSelection', () => {
  const cursor = {
    userId: 'u2',
    userName: 'bob',
    color: '#00ff00',
    position: 5,
    selection: { start: 2, end: 9 },
  }

  it('渲染远端光标用户名', () => {
    render(<CursorWithSelection cursor={cursor} currentUserId="me" />)
    expect(screen.getByText('bob')).toBeTruthy()
  })

  it('当前用户光标不渲染', () => {
    const { container } = render(
      <CursorWithSelection cursor={cursor} currentUserId="u2" />
    )
    expect(container.firstChild).toBeNull()
  })

  it('光标 left 由 position 决定', () => {
    const { container } = render(
      <CursorWithSelection cursor={cursor} currentUserId="me" />
    )
    const caret = container.querySelector('.pointer-events-none') as HTMLElement
    expect(caret.style.left).toBe('5px')
  })

  it('选区使用 min/max 归一化 left 与宽度取绝对差', () => {
    const { container } = render(
      <CursorWithSelection
        cursor={{ ...cursor, selection: { start: 9, end: 2 } }}
        currentUserId="me"
      />
    )
    const sel = container.querySelector('.opacity-30') as HTMLElement
    expect(sel.style.left).toBe('2px')
    expect(sel.style.width).toBe('7px')
  })

  it('无选区时不渲染高亮块', () => {
    const { container } = render(
      <CursorWithSelection
        cursor={{ userId: 'u2', userName: 'bob', color: '#00ff00', position: 5 }}
        currentUserId="me"
      />
    )
    expect(container.querySelector('.opacity-30')).toBeNull()
  })
})

describe('SelectionManager', () => {
  const makeMap = () =>
    new Map([
      [
        'u2',
        { userId: 'u2', userName: 'bob', color: '#00ff00', position: 5, selection: { start: 1, end: 3 } },
      ],
      [
        'u3',
        { userId: 'u3', userName: 'carol', color: '#0000ff', position: 9 },
      ],
    ])

  it('渲染所有远端光标', () => {
    render(<SelectionManager cursors={makeMap()} currentUserId="me" />)
    expect(screen.getByText('bob')).toBeTruthy()
    expect(screen.getByText('carol')).toBeTruthy()
  })

  it('过滤掉当前用户的光标', () => {
    render(<SelectionManager cursors={makeMap()} currentUserId="u2" />)
    expect(screen.queryByText('bob')).toBeNull()
    expect(screen.getByText('carol')).toBeTruthy()
  })

  it('空 Map 时渲染空容器', () => {
    const { container } = render(
      <SelectionManager cursors={new Map()} currentUserId="me" />
    )
    expect(container.firstChild).not.toBeNull()
    expect((container.firstChild as HTMLElement).childElementCount).toBe(0)
  })
})

describe('TypingIndicator', () => {
  it('单个远端用户显示具名文案', () => {
    render(
      <TypingIndicator
        typingUsers={[{ userId: 'u2', userName: 'bob', color: '#0f0' }]}
        currentUserId="me"
      />
    )
    expect(screen.getByText('bob is typing...')).toBeTruthy()
  })

  it('多个远端用户显示聚合计数', () => {
    render(
      <TypingIndicator
        typingUsers={[
          { userId: 'u2', userName: 'bob', color: '#0f0' },
          { userId: 'u3', userName: 'carol', color: '#00f' },
        ]}
        currentUserId="me"
      />
    )
    expect(screen.getByText('2 people are typing...')).toBeTruthy()
  })

  it('只有当前用户在输入时不渲染', () => {
    const { container } = render(
      <TypingIndicator
        typingUsers={[{ userId: 'me', userName: 'Me', color: '#000' }]}
        currentUserId="me"
      />
    )
    expect(container.firstChild).toBeNull()
  })

  it('无人输入时不渲染', () => {
    const { container } = render(
      <TypingIndicator typingUsers={[]} currentUserId="me" />
    )
    expect(container.firstChild).toBeNull()
  })

  it('渲染 3 个动画点（怪癖：固定 3 个）', () => {
    const { container } = render(
      <TypingIndicator
        typingUsers={[{ userId: 'u2', userName: 'bob', color: '#0f0' }]}
        currentUserId="me"
      />
    )
    expect(container.querySelectorAll('.animate-bounce')).toHaveLength(3)
  })
})
