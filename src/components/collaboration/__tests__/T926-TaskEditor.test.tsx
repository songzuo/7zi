/**
 * T926 — src/components/collaboration/TaskEditor.tsx 直测
 *
 * 被测对象：TaskEditor / TaskEditorPage
 * 外部边界 mock：@/lib/websocket（useCollaboration）、next/image（UserList 头像）、next/navigation、全局 fetch
 *
 * 锁定当前实际行为（含怪癖）：
 *  - joinRoom 仅在 isConnected && !isInRoom 时调用，参数为 (task:<taskId>, 'task', taskId, taskTitle)。
 *  - 卸载时若 isInRoom 为真则调用 leaveRoom。
 *  - calculateOperation 的插入位置取 **state 里的 cursorPosition**（默认 0），
 *    与真实插入点无关 —— 在未触发 select/keyup/click 前光标恒为 0（怪癖）。
 *  - 输入后 setTyping(true)，3 秒后 setTyping(false)（用假定时器推进，禁止 sleep）。
 *  - 远端光标浮层只有在 textarea ref 就绪后才渲染（state 保存 ref 节点）。
 *  - 文案里协作横幅为 "<n> people are collaborating on this task"，参与者名单后恒接 " and you"。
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
}))

vi.mock('@/lib/websocket', () => ({
  useCollaboration: (config: unknown) => {
    collab.config = config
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

import { TaskEditor, TaskEditorPage } from '../TaskEditor'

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
}

function baseState(over: Partial<CollabState> = {}): CollabState {
  return {
    connectionState: 'connected',
    isConnected: true,
    isInRoom: true,
    users: [],
    cursors: new Map(),
    document: { revision: 3, content: 'hello' },
    typingUsers: [],
    ...over,
  }
}

function setState(over: Partial<CollabState> = {}) {
  collab.state = {
    ...baseState(),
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
  return collab.state
}

const defaultProps = {
  taskId: 'T-1',
  taskTitle: 'Fix the build',
  initialContent: 'hello',
  token: 'tok',
  userId: 'me',
  userName: 'Me',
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

describe('TaskEditor 基本渲染', () => {
  it('渲染任务标题与任务 ID', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText('Fix the build')).toBeTruthy()
    expect(screen.getByText(/Task ID: T-1/)).toBeTruthy()
  })

  it('textarea 初始值为 initialContent', () => {
    render(<TaskEditor {...defaultProps} />)
    expect((screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).value).toBe(
      'hello'
    )
  })

  it('textarea 有 placeholder', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByPlaceholderText('Start typing to edit the task...')).toBeTruthy()
  })

  it('连接状态区渲染 "Connected"', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText('Connected')).toBeTruthy()
  })

  it('页脚显示 revision 与字符数', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText(/Revision: 3/)).toBeTruthy()
    expect(screen.getByText(/Characters: 5/)).toBeTruthy()
  })

  it('无 document 时页脚不显示 revision/字符数', () => {
    setState({ document: null })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.queryByText(/Revision:/)).toBeNull()
    expect(screen.queryByText(/Characters:/)).toBeNull()
  })

  it('传给 useCollaboration 的配置包含 roomType/documentId/autoConnect', () => {
    render(<TaskEditor {...defaultProps} userAvatar="/a.png" />)
    const cfg = collab.config as Record<string, unknown>
    expect(cfg.roomType).toBe('task')
    expect(cfg.documentId).toBe('T-1')
    expect(cfg.autoConnect).toBe(true)
    expect(cfg.token).toBe('tok')
    expect(cfg.userId).toBe('me')
    expect(cfg.userName).toBe('Me')
    expect(cfg.userAvatar).toBe('/a.png')
  })

  it('无 NEXT_PUBLIC_WS_URL 时回退到 http://localhost:3000', () => {
    render(<TaskEditor {...defaultProps} />)
    expect((collab.config as Record<string, unknown>).url).toBe('http://localhost:3000')
  })
})

describe('TaskEditor 房间加入与离开', () => {
  it('已连接且未入房时调用 joinRoom，参数正确', () => {
    setState({ isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(collab.joinRoom).toHaveBeenCalledWith('task:T-1', 'task', 'T-1', 'Fix the build')
  })

  it('已在房间内时不重复调用 joinRoom', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(collab.joinRoom).not.toHaveBeenCalled()
  })

  it('未连接时不调用 joinRoom', () => {
    setState({ isConnected: false, isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(collab.joinRoom).not.toHaveBeenCalled()
  })

  it('卸载时（在房间内）调用 leaveRoom', () => {
    const { unmount } = render(<TaskEditor {...defaultProps} />)
    unmount()
    expect(collab.leaveRoom).toHaveBeenCalled()
  })

  it('卸载时（不在房间内）不调用 leaveRoom', () => {
    setState({ isInRoom: false })
    const { unmount } = render(<TaskEditor {...defaultProps} />)
    unmount()
    expect(collab.leaveRoom).not.toHaveBeenCalled()
  })
})

describe('TaskEditor 输入与操作计算', () => {
  it('输入新字符发送 insert 操作', () => {
    render(<TaskEditor {...defaultProps} initialContent="" />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...')
    fireEvent.change(ta, { target: { value: 'abc' } })
    expect(collab.sendOperation).toHaveBeenCalledWith({
      type: 'insert',
      position: 0,
      content: 'abc',
    })
  })

  it('删除字符发送 delete 操作', () => {
    render(<TaskEditor {...defaultProps} initialContent="abcd" />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...')
    fireEvent.change(ta, { target: { value: 'ab' } })
    expect(collab.sendOperation).toHaveBeenCalledWith({
      type: 'delete',
      position: 0,
      length: 2,
    })
  })

  it('内容未变化时不发送操作', () => {
    render(<TaskEditor {...defaultProps} initialContent="hello" />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...')
    fireEvent.change(ta, { target: { value: 'hello' } })
    expect(collab.sendOperation).not.toHaveBeenCalled()
  })

  it('输入后本地内容立即更新', () => {
    render(<TaskEditor {...defaultProps} initialContent="" />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement
    fireEvent.change(ta, { target: { value: 'xyz' } })
    expect(ta.value).toBe('xyz')
  })

  it('输入后调用 setTyping(true)', () => {
    render(<TaskEditor {...defaultProps} initialContent="" />)
    fireEvent.change(screen.getByPlaceholderText('Start typing to edit the task...'), {
      target: { value: 'a' },
    })
    expect(collab.setTyping).toHaveBeenCalledWith(true)
  })

  it('3 秒后调用 setTyping(false)（假定时器）', () => {
    vi.useFakeTimers()
    render(<TaskEditor {...defaultProps} initialContent="" />)
    fireEvent.change(screen.getByPlaceholderText('Start typing to edit the task...'), {
      target: { value: 'a' },
    })
    expect(collab.setTyping).not.toHaveBeenCalledWith(false)
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(collab.setTyping).toHaveBeenCalledWith(false)
  })

  it('3 秒内不调用 setTyping(false)', () => {
    vi.useFakeTimers()
    render(<TaskEditor {...defaultProps} initialContent="" />)
    fireEvent.change(screen.getByPlaceholderText('Start typing to edit the task...'), {
      target: { value: 'a' },
    })
    act(() => {
      vi.advanceTimersByTime(2999)
    })
    expect(collab.setTyping).not.toHaveBeenCalledWith(false)
  })
})

describe('TaskEditor 光标与选区', () => {
  it('select 事件触发 moveCursor，携带位置与归一化选区', () => {
    render(<TaskEditor {...defaultProps} />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement
    ta.setSelectionRange(2, 4)
    fireEvent.select(ta)
    expect(collab.moveCursor).toHaveBeenCalledWith(2, { start: 2, end: 4 })
  })

  it('keyup 事件同样触发 moveCursor', () => {
    render(<TaskEditor {...defaultProps} />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement
    ta.setSelectionRange(1, 1)
    fireEvent.keyUp(ta)
    expect(collab.moveCursor).toHaveBeenCalledWith(1, { start: 1, end: 1 })
  })

  it('click 事件同样触发 moveCursor', () => {
    render(<TaskEditor {...defaultProps} />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement
    ta.setSelectionRange(3, 3)
    fireEvent.click(ta)
    expect(collab.moveCursor).toHaveBeenCalledWith(3, { start: 3, end: 3 })
  })

  it('未建立选区时 moveCursor 的 start/end 相等', () => {
    render(<TaskEditor {...defaultProps} />)
    const ta = screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement
    ta.setSelectionRange(0, 0)
    fireEvent.select(ta)
    const call = collab.moveCursor.mock.calls[0]
    expect(call[1]).toEqual({ start: 0, end: 0 })
  })
})

describe('TaskEditor 远端文档更新驱动状态流转', () => {
  it('revision 更高时用远端内容覆盖本地', () => {
    render(<TaskEditor {...defaultProps} initialContent="local" />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 9 })
    })
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).value
    ).toBe('remote')
  })

  it('revision 不高于当前时不覆盖本地内容', () => {
    render(<TaskEditor {...defaultProps} initialContent="local" />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 2 })
    })
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).value
    ).toBe('local')
  })

  it('revision 等于当前值时也不覆盖', () => {
    render(<TaskEditor {...defaultProps} initialContent="local" />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 3 })
    })
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).value
    ).toBe('local')
  })

  it('无 document 时 revision 0 的更新也会被应用（怪癖：document 为 null 时比较基准是 0）', () => {
    setState({ document: null })
    render(<TaskEditor {...defaultProps} initialContent="local" />)
    act(() => {
      collab.docCb?.({ content: 'remote', revision: 1 })
    })
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).value
    ).toBe('remote')
  })

  it('卸载时调用 onDocumentUpdate 返回的取消函数', () => {
    const { unmount } = render(<TaskEditor {...defaultProps} />)
    unmount()
    expect(collab.unsubscribe).toHaveBeenCalled()
  })
})

describe('TaskEditor 断线 / 错误状态', () => {
  it('未连接时 textarea 被禁用', () => {
    setState({ isConnected: false, isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).disabled
    ).toBe(true)
  })

  it('未入房时 textarea 被禁用', () => {
    setState({ isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).disabled
    ).toBe(true)
  })

  it('已连接且已入房时 textarea 可编辑', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(
      (screen.getByPlaceholderText('Start typing to edit the task...') as HTMLTextAreaElement).disabled
    ).toBe(false)
  })

  it('断线状态显示 Disconnected 文案', () => {
    setState({ connectionState: 'disconnected', isConnected: false, isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText('Disconnected')).toBeTruthy()
  })

  it('错误状态显示 Connection Error 且出现 Reconnect 按钮', async () => {
    const user = userEvent.setup()
    setState({ connectionState: 'error', isConnected: false, isInRoom: false })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText('Connection Error')).toBeTruthy()
    await user.click(screen.getByText('Reconnect'))
    expect(collab.reconnect).toHaveBeenCalled()
  })
})

describe('TaskEditor 协作横幅与远端光标', () => {
  it('多于 1 人时渲染协作横幅', () => {
    setState({
      users: [
        { id: 'me', name: 'Me', color: '#f00', lastActivity: Date.now() },
        { id: 'u2', name: 'alice', color: '#0f0', lastActivity: Date.now() },
      ],
    })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText(/people are collaborating on this task/)).toBeTruthy()
  })

  it('仅 1 人时不渲染协作横幅', () => {
    setState({ users: [{ id: 'me', name: 'Me', color: '#f00', lastActivity: Date.now() }] })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.queryByText(/people are collaborating on this task/)).toBeNull()
  })

  it('远端光标标签渲染远端用户名', () => {
    setState({
      cursors: new Map([
        ['u2', { userId: 'u2', userName: 'alice', position: 3, color: '#00f' }],
      ]),
    })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getByText('alice')).toBeTruthy()
  })

  it('自己的光标不渲染在浮层里', () => {
    setState({
      cursors: new Map([
        ['me', { userId: 'me', userName: 'Me', position: 3, color: '#00f' }],
      ]),
    })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.queryByText('Me')).toBeNull()
  })

  it('单个远端用户输入时显示具名提示', () => {
    setState({ typingUsers: ['alice'] })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getAllByText('alice is typing...').length).toBeGreaterThan(0)
  })

  it('多个远端用户输入时显示聚合计数', () => {
    setState({ typingUsers: ['alice', 'bob'] })
    render(<TaskEditor {...defaultProps} />)
    expect(screen.getAllByText('2 people are typing...').length).toBeGreaterThan(0)
  })

  it('无输入者时不显示输入提示', () => {
    render(<TaskEditor {...defaultProps} />)
    expect(screen.queryByText(/is typing/)).toBeNull()
  })
})

describe('TaskEditorPage', () => {
  it('渲染与 TaskEditor 相同的标题与编辑区', () => {
    render(<TaskEditorPage {...defaultProps} />)
    expect(screen.getByText('Fix the build')).toBeTruthy()
    expect(screen.getByPlaceholderText('Start typing to edit the task...')).toBeTruthy()
  })

  it('TaskEditorPage 同样触发 joinRoom', () => {
    setState({ isInRoom: false })
    render(<TaskEditorPage {...defaultProps} />)
    expect(collab.joinRoom).toHaveBeenCalledWith('task:T-1', 'task', 'T-1', 'Fix the build')
  })
})
