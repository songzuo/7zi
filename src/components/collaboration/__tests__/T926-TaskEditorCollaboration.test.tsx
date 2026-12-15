/**
 * T926 — src/components/collaboration/TaskEditorCollaboration.tsx 直测
 *
 * 被测对象：TaskEditorCollaboration / CollaborationToggle / CollaborationStatus
 * 外部边界 mock：@/lib/websocket（useCollaboration）、next/image、next/navigation、全局 fetch
 *
 * 锁定当前实际行为（含怪癖）：
 *  - useEffect 依赖数组里含整个 `collaboration` 对象（每次渲染都是新对象），
 *    因此 effect 每次渲染都会 cleanup → 在房间里时**每次重渲染都会调用 leaveRoom()**（怪癖）。
 *  - 同样因为依赖 `collaboration`，onDocumentUpdate 每次渲染都会重新订阅（旧订阅的
 *    unsubscribe 也会被调用）。
 *  - showCollaboration=false 时 textarea 永不 disabled，且不发送操作/不 setTyping，
 *    但 onTaskUpdate 依旧被调用。
 *  - CollaborationStatus 在未连接/未入房时返回 null。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'

const collab = vi.hoisted(() => ({
  state: null as unknown,
  joinRoom: vi.fn(),
  leaveRoom: vi.fn(),
  sendOperation: vi.fn(),
  moveCursor: vi.fn(),
  setTyping: vi.fn(),
  reconnect: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  docCb: null as ((doc: { content: string; revision: number }) => void) | null,
  unsubscribe: vi.fn(),
  config: null as unknown,
  factory: null as null | (() => unknown),
}))

vi.mock('@/lib/websocket', () => ({
  useCollaboration: (config: unknown) => {
    collab.config = config
    if (collab.factory) return collab.factory()
    return collab.state
  },
}))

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
  TaskEditorCollaboration,
  CollaborationToggle,
  CollaborationStatus,
} from '../TaskEditorCollaboration'

interface CollabState {
  connectionState: string
  isConnected: boolean
  isInRoom: boolean
  users: Array<{ id: string; name: string; color?: string; lastActivity?: number }>
  cursors: Map<
    string,
    { userId: string; userName: string; position: number; color: string; selection?: { start: number; end: number } }
  >
  document: { content: string; revision: number } | null
  typingUsers: string[]
  connect: () => void
  disconnect: () => void
  reconnect: () => void
  joinRoom: (...args: unknown[]) => void
  leaveRoom: () => void
  sendOperation: (...args: unknown[]) => void
  moveCursor: (...args: unknown[]) => void
  setTyping: (isTyping: boolean) => void
  onDocumentUpdate: (cb: (doc: { content: string; revision: number }) => void) => () => void
}

function setState(over: Partial<CollabState> = {}): CollabState {
  const state: CollabState = {
    connectionState: 'connected',
    isConnected: true,
    isInRoom: true,
    users: [],
    cursors: new Map(),
    document: { revision: 2, content: 'body' },
    typingUsers: [],
    ...over,
    connect: collab.connect,
    disconnect: collab.disconnect,
    reconnect: collab.reconnect,
    joinRoom: collab.joinRoom,
    leaveRoom: collab.leaveRoom,
    sendOperation: collab.sendOperation,
    moveCursor: collab.moveCursor,
    setTyping: collab.setTyping,
    onDocumentUpdate: (cb: (doc: { content: string; revision: number }) => void) => {
      collab.docCb = cb
      return collab.unsubscribe
    },
  }
  collab.state = state
  return state
}

interface Task {
  id: string
  number: number
  title: string
  body: string
  state: 'open' | 'closed'
  assignee?: string
  labels?: Array<{ name: string; color: string }>
}

const task: Task = {
  id: '42',
  number: 7,
  title: 'Ship feature',
  body: 'body text',
  state: 'open',
}

beforeEach(() => {
  vi.clearAllMocks()
  collab.docCb = null
  setState()
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as unknown as typeof fetch
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('TaskEditorCollaboration 基本渲染', () => {
  it('渲染任务标题与编号', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(screen.getByText('Ship feature')).toBeTruthy()
    expect(screen.getByText('#7')).toBeTruthy()
  })

  it('textarea 初始值为 task.body', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).value
    ).toBe('body text')
  })

  it('task.body 为空串时 textarea 为空', () => {
    render(<TaskEditorCollaboration task={{ ...task, body: '' }} />)
    expect((screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).value).toBe('')
  })

  it('渲染连接状态', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(screen.getByText('Connected')).toBeTruthy()
  })

  it('页脚显示 revision 与字符数', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(screen.getByText(/Revision: 2/)).toBeTruthy()
    expect(screen.getByText(/Characters: 9/)).toBeTruthy()
  })

  it('无 document 时页脚信息不渲染', () => {
    setState({ document: null })
    render(<TaskEditorCollaboration task={task} />)
    expect(screen.queryByText(/Revision:/)).toBeNull()
  })

  it('showCollaboration=false 时不渲染协作头部', () => {
    render(<TaskEditorCollaboration task={task} showCollaboration={false} />)
    expect(screen.queryByText('Ship feature')).toBeNull()
    expect(screen.queryByText('Connected')).toBeNull()
  })

  it('useCollaboration 配置使用默认 token/userId/userName', () => {
    render(<TaskEditorCollaboration task={task} />)
    const cfg = collab.config as Record<string, unknown>
    expect(cfg.token).toBe('')
    expect(cfg.userId).toBe('guest')
    expect(cfg.userName).toBe('Guest User')
    expect(cfg.documentId).toBe('42')
    expect(cfg.roomType).toBe('task')
  })

  it('useCollaboration 的 autoConnect 跟随 showCollaboration', () => {
    render(<TaskEditorCollaboration task={task} showCollaboration={false} />)
    expect((collab.config as Record<string, unknown>).autoConnect).toBe(false)
  })
})

describe('TaskEditorCollaboration 房间加入/离开', () => {
  it('已连接未入房时调用 joinRoom，documentId 为字符串化的 task.id', () => {
    setState({ isInRoom: false })
    render(<TaskEditorCollaboration task={task} />)
    expect(collab.joinRoom).toHaveBeenCalledWith('task:42', 'task', '42', 'Ship feature')
  })

  it('已在房间时不调用 joinRoom', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(collab.joinRoom).not.toHaveBeenCalled()
  })

  it('showCollaboration=false 时不调用 joinRoom', () => {
    setState({ isInRoom: false })
    render(<TaskEditorCollaboration task={task} showCollaboration={false} />)
    expect(collab.joinRoom).not.toHaveBeenCalled()
  })

  it('卸载时调用 leaveRoom', () => {
    const { unmount } = render(<TaskEditorCollaboration task={task} />)
    unmount()
    expect(collab.leaveRoom).toHaveBeenCalled()
  })

  it('useCollaboration 每次返回新对象时，每次重渲染都会 leaveRoom（怪癖：effect 依赖整个 collaboration 对象）', () => {
    collab.factory = () => ({
      ...setState(),
      joinRoom: collab.joinRoom,
      leaveRoom: collab.leaveRoom,
      sendOperation: collab.sendOperation,
      moveCursor: collab.moveCursor,
      setTyping: collab.setTyping,
      reconnect: collab.reconnect,
      onDocumentUpdate: () => collab.unsubscribe,
    })
    const { rerender } = render(<TaskEditorCollaboration task={task} />)
    expect(collab.leaveRoom).not.toHaveBeenCalled()
    rerender(<TaskEditorCollaboration task={task} />)
    expect(collab.leaveRoom).toHaveBeenCalled()
    collab.factory = null
  })
})

describe('TaskEditorCollaboration 输入与回调', () => {
  it('输入触发 onTaskUpdate(task.id, { body })', () => {
    const onTaskUpdate = vi.fn()
    render(<TaskEditorCollaboration task={task} onTaskUpdate={onTaskUpdate} />)
    const ta = screen.getByPlaceholderText('Add task description...')
    fireEvent.change(ta, { target: { value: 'changed' } })
    expect(onTaskUpdate).toHaveBeenCalledWith('42', { body: 'changed' })
  })

  it('输入发送 insert 操作', () => {
    render(<TaskEditorCollaboration task={{ ...task, body: '' }} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'abc' },
    })
    expect(collab.sendOperation).toHaveBeenCalledWith({
      type: 'insert',
      position: 0,
      content: 'abc',
    })
  })

  it('删除字符发送 delete 操作', () => {
    render(<TaskEditorCollaboration task={{ ...task, body: 'abcd' }} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'ab' },
    })
    expect(collab.sendOperation).toHaveBeenCalledWith({
      type: 'delete',
      position: 0,
      length: 2,
    })
  })

  it('内容未变时不发送操作', () => {
    render(<TaskEditorCollaboration task={task} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'body text' },
    })
    expect(collab.sendOperation).not.toHaveBeenCalled()
  })

  it('输入后 setTyping(true)', () => {
    render(<TaskEditorCollaboration task={task} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'x' },
    })
    expect(collab.setTyping).toHaveBeenCalledWith(true)
  })

  it('3 秒后 setTyping(false)（假定时器）', () => {
    vi.useFakeTimers()
    render(<TaskEditorCollaboration task={task} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'x' },
    })
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(collab.setTyping).toHaveBeenCalledWith(false)
  })

  it('未连接时不发送操作但仍回调 onTaskUpdate', () => {
    const onTaskUpdate = vi.fn()
    setState({ isConnected: false, isInRoom: false })
    render(<TaskEditorCollaboration task={task} onTaskUpdate={onTaskUpdate} />)
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'x' },
    })
    expect(collab.sendOperation).not.toHaveBeenCalled()
    expect(onTaskUpdate).toHaveBeenCalledWith('42', { body: 'x' })
  })

  it('showCollaboration=false 时不发送操作但仍回调 onTaskUpdate', () => {
    const onTaskUpdate = vi.fn()
    render(
      <TaskEditorCollaboration
        task={task}
        showCollaboration={false}
        onTaskUpdate={onTaskUpdate}
      />
    )
    fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
      target: { value: 'x' },
    })
    expect(collab.sendOperation).not.toHaveBeenCalled()
    expect(onTaskUpdate).toHaveBeenCalledWith('42', { body: 'x' })
  })

  it('没有 onTaskUpdate 时输入不报错', () => {
    render(<TaskEditorCollaboration task={task} />)
    expect(() =>
      fireEvent.change(screen.getByPlaceholderText('Add task description...'), {
        target: { value: 'x' },
      })
    ).not.toThrow()
  })
})

describe('TaskEditorCollaboration 光标与远端文档', () => {
  it('select 事件触发 moveCursor', () => {
    render(<TaskEditorCollaboration task={task} />)
    const ta = screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement
    ta.setSelectionRange(2, 5)
    fireEvent.select(ta)
    expect(collab.moveCursor).toHaveBeenCalledWith(2, { start: 2, end: 5 })
  })

  it('showCollaboration=false 时不调用 moveCursor', () => {
    render(<TaskEditorCollaboration task={task} showCollaboration={false} />)
    const ta = screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement
    ta.setSelectionRange(2, 5)
    fireEvent.select(ta)
    expect(collab.moveCursor).not.toHaveBeenCalled()
  })

  it('远端 revision 更高时覆盖本地内容并回调 onTaskUpdate', () => {
    const onTaskUpdate = vi.fn()
    render(<TaskEditorCollaboration task={task} onTaskUpdate={onTaskUpdate} />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 11 })
    })
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).value
    ).toBe('remote')
    expect(onTaskUpdate).toHaveBeenCalledWith('42', { body: 'remote' })
  })

  it('远端 revision 不更高时不覆盖', () => {
    render(<TaskEditorCollaboration task={task} />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 1 })
    })
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).value
    ).toBe('body text')
  })

  it('卸载时调用 onDocumentUpdate 返回的取消函数', () => {
    const { unmount } = render(<TaskEditorCollaboration task={task} />)
    unmount()
    expect(collab.unsubscribe).toHaveBeenCalled()
  })
})

describe('TaskEditorCollaboration 禁用/断线渲染', () => {
  it('未连接时 textarea 禁用', () => {
    setState({ isConnected: false, isInRoom: false })
    render(<TaskEditorCollaboration task={task} />)
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).disabled
    ).toBe(true)
  })

  it('未入房时 textarea 禁用', () => {
    setState({ isInRoom: false })
    render(<TaskEditorCollaboration task={task} />)
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).disabled
    ).toBe(true)
  })

  it('showCollaboration=false 时 textarea 永不禁用（怪癖）', () => {
    setState({ isConnected: false, isInRoom: false })
    render(<TaskEditorCollaboration task={task} showCollaboration={false} />)
    expect(
      (screen.getByPlaceholderText('Add task description...') as HTMLTextAreaElement).disabled
    ).toBe(false)
  })

  it('断线时显示 Disconnected 与 Reconnect 按钮', async () => {
    const user = userEvent.setup()
    setState({ connectionState: 'disconnected', isConnected: false, isInRoom: false })
    render(<TaskEditorCollaboration task={task} />)
    expect(screen.getByText('Disconnected')).toBeTruthy()
    await user.click(screen.getByText('Reconnect'))
    expect(collab.reconnect).toHaveBeenCalled()
  })

  it('远端光标在已连接时渲染远端用户名', () => {
    setState({
      cursors: new Map([
        ['u2', { userId: 'u2', userName: 'alice', position: 1, color: '#00f' }],
      ]),
    })
    render(<TaskEditorCollaboration task={task} userId="me" />)
    expect(screen.getByText('alice')).toBeTruthy()
  })

  it('自己的光标不渲染', () => {
    setState({
      cursors: new Map([
        ['me', { userId: 'me', userName: 'Me', position: 1, color: '#00f' }],
      ]),
    })
    render(<TaskEditorCollaboration task={task} userId="me" />)
    expect(screen.queryByText('Me')).toBeNull()
  })

  it('typingUsers 命中用户列表时显示输入提示', () => {
    setState({
      users: [{ id: 'u2', name: 'alice', color: '#0f0', lastActivity: Date.now() }],
      typingUsers: ['u2'],
    })
    render(<TaskEditorCollaboration task={task} userId="me" />)
    expect(screen.getByText('alice is typing...')).toBeTruthy()
  })
})

describe('CollaborationToggle', () => {
  it('未协作时显示 "Enable Collaboration"', () => {
    render(<CollaborationToggle isCollaborating={false} onToggle={vi.fn()} />)
    expect(screen.getByText('Enable Collaboration')).toBeTruthy()
  })

  it('协作中显示人数', () => {
    render(<CollaborationToggle isCollaborating onToggle={vi.fn()} userCount={3} />)
    expect(screen.getByText('Collaborating (3)')).toBeTruthy()
  })

  it('userCount 缺省为 0', () => {
    render(<CollaborationToggle isCollaborating onToggle={vi.fn()} />)
    expect(screen.getByText('Collaborating (0)')).toBeTruthy()
  })

  it('点击触发 onToggle', async () => {
    const onToggle = vi.fn()
    const user = userEvent.setup()
    render(<CollaborationToggle isCollaborating={false} onToggle={onToggle} />)
    await user.click(screen.getByRole('button'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('title 属性随状态切换', () => {
    const { rerender } = render(
      <CollaborationToggle isCollaborating={false} onToggle={vi.fn()} />
    )
    expect(screen.getByTitle('Enable collaboration')).toBeTruthy()
    rerender(<CollaborationToggle isCollaborating onToggle={vi.fn()} />)
    expect(screen.getByTitle('Disable collaboration')).toBeTruthy()
  })
})

describe('CollaborationStatus', () => {
  it('已连接且已入房时显示 "1 user editing"', () => {
    render(<CollaborationStatus isConnected isInRoom userCount={1} />)
    expect(screen.getByText('1 user editing')).toBeTruthy()
  })

  it('多用户时显示复数 "3 users editing"', () => {
    render(<CollaborationStatus isConnected isInRoom userCount={3} />)
    expect(screen.getByText('3 users editing')).toBeTruthy()
  })

  it('未连接时不渲染', () => {
    const { container } = render(
      <CollaborationStatus isConnected={false} isInRoom userCount={3} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('未入房时不渲染', () => {
    const { container } = render(
      <CollaborationStatus isConnected isInRoom={false} userCount={3} />
    )
    expect(container.firstChild).toBeNull()
  })
})
