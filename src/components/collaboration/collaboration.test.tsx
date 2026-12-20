import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'

import type { ConnectionState, CollaborationRoomUser } from '@/lib/websocket'
import type { CollaborationActions, CollaborationState } from '@/lib/websocket/useCollaboration'

// ---- Mock collaboration boundary (WebSocket hook) only ----
type DocumentUpdateCallback = (document: { content: string; revision: number }) => void

const collab = vi.hoisted(() => ({
  state: null as (CollaborationState & CollaborationActions) | null,
  joinRoom: vi.fn(), leaveRoom: vi.fn(), sendOperation: vi.fn(), moveCursor: vi.fn(),
  setTyping: vi.fn(), reconnect: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
}))

/**
 * onDocumentUpdate 注册的回调。
 * 放在模块作用域（而非 vi.hoisted 内）是因为 vi.mock 工厂在导入时就会执行，
 * 那时模块级的 let 还未初始化，存在 TDZ 风险。
 */
let docCb: DocumentUpdateCallback | null = null
vi.mock('@/lib/websocket', () => ({
  useCollaboration: () => collab.state,
}))
import { ConnectionStatus, UserList, RemoteCursor } from './ConnectionStatus'
import { RemoteSelectionHighlight, SelectionHighlighter, CursorWithSelection, TypingIndicator } from './RemoteSelection'
import { TaskEditor } from './TaskEditor'
import { TaskEditorCollaboration, CollaborationToggle, CollaborationStatus } from './TaskEditorCollaboration'

function baseCollab(over: Partial<CollaborationState & CollaborationActions> = {}) {
  collab.state = {
    connectionState: 'connected', reconnectionState: 'idle', error: null,
    isConnected: true, isInRoom: true, users: [], cursors: new Map(),
    document: { revision: 3, content: 'hello' }, typingUsers: [],
    reconnectAttempts: 0,
    connectionQuality: {
      reconnectAttempts: 0, avgReconnectDelay: 0, successfulConnections: 1,
      failedConnections: 0, totalDowntime: 0, isPageVisible: true,
    },
    connect: collab.connect, disconnect: collab.disconnect, reconnect: collab.reconnect,
    joinRoom: collab.joinRoom, leaveRoom: collab.leaveRoom, sendOperation: collab.sendOperation,
    moveCursor: collab.moveCursor, setTyping: collab.setTyping,
    openDocument: vi.fn(), syncDocument: vi.fn(),
    onDocumentUpdate: (cb) => { docCb = cb; return () => {} },
    onUserJoined: () => () => {}, onUserLeft: () => () => {},
    onCursorUpdate: () => () => {}, onTypingUpdate: () => () => {},
    onError: () => () => {}, onReconnection: () => () => {},
    ...over,
  }
  return collab.state
}
/**
 * 用例里用 `Date.now() - N` 表示时间戳，而 RoomUser.lastActivity 是 Date。
 * 这里统一接受 number | Date 并归一化成 Date。
 */
type RecentUserOverrides = Partial<Omit<CollaborationRoomUser, 'lastActivity'>> & {
  lastActivity?: number | Date
}
const recentUser = (over: RecentUserOverrides = {}): CollaborationRoomUser => {
  const { lastActivity, ...rest } = over
  return {
    id: 'u2', name: 'alice', color: '#f00', joinedAt: new Date(),
    isTyping: false,
    ...rest,
    lastActivity:
      lastActivity === undefined
        ? new Date()
        : lastActivity instanceof Date
          ? lastActivity
          : new Date(lastActivity),
  }
}

/**
 * 触发远端文档更新。onDocumentUpdate 未注册时直接抛错，
 * 避免 null 断言把「没注册」这个真实失败悄悄吞掉。
 */
function emitDocUpdate(doc: { content: string; revision: number }): void {
  if (!docCb) throw new Error('onDocumentUpdate was not registered')
  docCb(doc)
}

beforeEach(() => { vi.clearAllMocks(); docCb = null; baseCollab() })
afterEach(() => { vi.restoreAllMocks(); baseCollab() })

describe('ConnectionStatus', () => {
  it.each<[ConnectionState, string, string]>([
    ['connected', 'Connected', 'bg-green-500'], ['connecting', 'Connecting...', 'bg-yellow-500'],
    ['reconnecting', 'Reconnecting...', 'bg-yellow-500'], ['disconnected', 'Disconnected', 'bg-zinc-400'],
    ['error', 'Connection Error', 'bg-red-500'],
  ])('%s -> text/color', (state, text, cls) => {
    const { container } = render(<ConnectionStatus connectionState={state} />)
    expect(screen.getByText(text)).toBeTruthy()
    expect(container.innerHTML).toContain(cls)
  })
  it('unknown state text', () => {
    render(<ConnectionStatus connectionState={'weird' as unknown as ConnectionState} />)
    expect(screen.getByText('Unknown')).toBeTruthy()
  })
  it('room user count only when in room, singular/plural', () => {
    const { rerender } = render(<ConnectionStatus connectionState="connected" isInRoom users={[recentUser()]} />)
    expect(screen.getByText('1 user')).toBeTruthy()
    rerender(<ConnectionStatus connectionState="connected" isInRoom users={[recentUser(), recentUser({ id: 'u3', name: 'bob' })]} />)
    expect(screen.getByText('2 users')).toBeTruthy()
    rerender(<ConnectionStatus connectionState="connected" users={[recentUser()]} />)
    expect(screen.queryByText(/user/)).toBeNull()
  })
  it('stale user (>5min) not counted', () => {
    render(<ConnectionStatus connectionState="connected" isInRoom users={[recentUser({ lastActivity: Date.now() - 10 * 60000 })]} />)
    expect(screen.getByText('0 users')).toBeTruthy()
  })
  it('typing single named + Reconnect button on error', () => {
    const onReconnect = vi.fn()
    render(<ConnectionStatus connectionState="error" typingUsers={['alice']} onReconnect={onReconnect} />)
    expect(screen.getByText('alice is typing...')).toBeTruthy()
    fireEvent.click(screen.getByText('Reconnect')); expect(onReconnect).toHaveBeenCalled()
  })
  it('typing multiple generic, no reconnect when connected', () => {
    render(<ConnectionStatus connectionState="connected" typingUsers={['a', 'b']} />)
    expect(screen.getByText('2 people are typing...')).toBeTruthy()
    expect(screen.queryByText('Reconnect')).toBeNull()
  })
})

describe('UserList / RemoteCursor (ConnectionStatus file)', () => {
  it('UserList renders initials, avatar img, (you) title; empty->null', () => {
    const { rerender } = render(<UserList users={[recentUser()]} currentUserId="u2" />)
    expect(screen.getByText('A')).toBeTruthy()
    expect(screen.getByTitle('alice (you)')).toBeTruthy()
    rerender(<UserList users={[recentUser({ avatar: '/a.png', name: 'bob' })]} />)
    expect(screen.getByAltText('bob')).toBeTruthy()
    const { container } = render(<UserList users={[]} />)
    expect(container.firstChild).toBeNull()
  })
  it('RemoteCursor renders label+selection, hides own cursor', () => {
    const cur = { userId: 'u2', userName: 'alice', position: 42, color: '#00f', selection: { start: 10, end: 30 } }
    const { rerender } = render(<RemoteCursor cursor={cur} currentUserId="me" />)
    expect(screen.getByText('alice')).toBeTruthy()
    rerender(<RemoteCursor cursor={cur} currentUserId="u2" />)
    expect(screen.queryByText('alice')).toBeNull()
  })
})

describe('RemoteSelection', () => {
  const sel = { userId: 'u2', userName: 'alice', color: '#f00', selection: { start: 6, end: 11 } }
  it('highlight renders hide-own and label', () => {
    const { rerender } = render(<RemoteSelectionHighlight selection={sel} currentUserId="me" />)
    expect(screen.getByText('alice')).toBeTruthy()
    expect(screen.getByTitle('alice is selecting this text')).toBeTruthy()
    rerender(<RemoteSelectionHighlight selection={sel} currentUserId="u2" />)
    expect(screen.queryByText('alice')).toBeNull()
  })
  it('SelectionHighlighter slices selected text, plain when none', () => {
    const { rerender, container } = render(<SelectionHighlighter content="hello world" selections={[sel]} currentUserId="me" />)
    const hl = screen.getByTitle('alice is selecting this text'); expect(hl.textContent).toContain('world'); expect(container.textContent).toContain('hello ')
    rerender(<SelectionHighlighter content="plain" selections={[]} currentUserId="me" className="x" />)
    expect(screen.getByText('plain')).toBeTruthy()
  })
  it('CursorWithSelection + TypingIndicator branches', () => {
    const { rerender } = render(<CursorWithSelection cursor={{ userId: 'u2', userName: 'bob', color: '#0f0', position: 5, selection: { start: 2, end: 9 } }} currentUserId="me" />)
    expect(screen.getByText('bob')).toBeTruthy()
    rerender(<TypingIndicator typingUsers={[{ userId: 'me', userName: 'Me', color: '#000' }]} currentUserId="me" />)
    expect(screen.queryByText(/is typing/)).toBeNull()
    rerender(<TypingIndicator typingUsers={[{ userId: 'u2', userName: 'bob', color: '#0f0' }]} currentUserId="me" />)
    expect(screen.getByText('bob is typing...')).toBeTruthy()
  })
})

describe('TaskEditor (collaboration degradation locked)', () => {
  const props = { taskId: 't1', taskTitle: 'My Task', initialContent: 'hello', token: 'tok', userId: 'me', userName: 'Me' }
  it('disconnected/not-in-room: textarea disabled (degradation)', () => {
    baseCollab({ isConnected: false, isInRoom: false, connectionState: 'disconnected' })
    render(<TaskEditor {...props} />)
    expect(screen.getByText('My Task')).toBeTruthy()
    expect(screen.getByText('Task ID: t1')).toBeTruthy()
    expect(screen.getByPlaceholderText(/Start typing/)).toBeDisabled()
    expect(screen.getByText('Disconnected')).toBeTruthy()
  })
  it('connected: typing sends operation + setTyping, value updates', () => {
    render(<TaskEditor {...props} />)
    const ta = screen.getByPlaceholderText(/Start typing/)
    expect(ta).not.toBeDisabled()
    fireEvent.change(ta, { target: { value: 'helloX' } })
    expect((ta as HTMLTextAreaElement).value).toBe('helloX')
    expect(collab.sendOperation).toHaveBeenCalled()
    expect(collab.sendOperation.mock.calls[0][0].type).toBe('insert')
    expect(collab.setTyping).toHaveBeenCalledWith(true)
  })
  it('footer revision/chars and collaboration banner with 2 users', () => {
    baseCollab({ users: [recentUser({ id: 'me', name: 'Me' }), recentUser()], typingUsers: [] })
    render(<TaskEditor {...props} />)
    expect(screen.getByText('Revision: 3')).toBeTruthy()
    expect(screen.getByText('Characters: 5')).toBeTruthy()
    expect(screen.getByText(/people are collaborating/)).toBeTruthy()
    expect(screen.getByText(/alice/)).toBeTruthy()
  })
  it('remote doc update with higher revision replaces content, stale ignored', () => {
    render(<TaskEditor {...props} />)
    const ta = screen.getByPlaceholderText(/Start typing/)
    act(() => emitDocUpdate({ revision: 2, content: 'stale' }))
    expect((ta as HTMLTextAreaElement).value).toBe('hello')
    act(() => emitDocUpdate({ revision: 9, content: 'remote text' }))
    expect((ta as HTMLTextAreaElement).value).toBe('remote text')
  })
  it('joins room when connected', () => {
    baseCollab({ isConnected: true, isInRoom: false })
    render(<TaskEditor {...props} />)
    expect(collab.joinRoom).toHaveBeenCalledWith('task:t1', 'task', 't1', 'My Task')
  })
})

describe('TaskEditorCollaboration + toggle/status', () => {
  const task = {
    id: 't9',
    number: 9,
    title: 'Collab Task',
    body: 'body text',
    state: 'open',
  } as const
  it('showCollaboration=false: editable offline, header hidden, onTaskUpdate called', () => {
    const onTaskUpdate = vi.fn()
    render(<TaskEditorCollaboration task={task} showCollaboration={false} onTaskUpdate={onTaskUpdate} />)
    expect(screen.queryByText('#9')).toBeNull()
    const ta = screen.getByPlaceholderText('Add task description...')
    expect(ta).not.toBeDisabled()
    fireEvent.change(ta, { target: { value: 'edited body' } })
    expect(onTaskUpdate).toHaveBeenCalledWith('t9', { body: 'edited body' })
    expect(collab.sendOperation).not.toHaveBeenCalled()
  })
  it('connected collaboration: header, typing sends op, cursor move calls moveCursor', () => {
    render(<TaskEditorCollaboration task={task} userId="me" />)
    expect(screen.getByText('Collab Task')).toBeTruthy(); expect(screen.getByText('#9')).toBeTruthy()
    const ta = screen.getByPlaceholderText('Add task description...')
    fireEvent.change(ta, { target: { value: 'body text!' } })
    expect(collab.sendOperation).toHaveBeenCalled()
    fireEvent.click(ta)
    expect(collab.moveCursor).toHaveBeenCalled()
    expect(screen.getByText('Revision: 3')).toBeTruthy()
    expect(screen.getByText('Characters: 10')).toBeTruthy()
  })
  it('remote update notifies parent via onTaskUpdate', () => {
    const onTaskUpdate = vi.fn()
    render(<TaskEditorCollaboration task={task} userId="me" onTaskUpdate={onTaskUpdate} />)
    act(() => emitDocUpdate({ revision: 8, content: 'from peer' }))
    expect(onTaskUpdate).toHaveBeenCalledWith('t9', { body: 'from peer' })
  })
  it('CollaborationToggle states and click', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<CollaborationToggle isCollaborating={false} onToggle={onToggle} userCount={0} />)
    expect(screen.getByText('Enable Collaboration')).toBeTruthy()
    fireEvent.click(screen.getByText(/Enable Collaboration/)); expect(onToggle).toHaveBeenCalled()
    rerender(<CollaborationToggle isCollaborating onToggle={onToggle} userCount={3} />)
    expect(screen.getByText('Collaborating (3)')).toBeTruthy()
  })
  it('CollaborationStatus hidden when disconnected, singular/plural', () => {
    const { rerender, container } = render(<CollaborationStatus isConnected={false} isInRoom={false} userCount={2} />)
    expect(container.firstChild).toBeNull()
    rerender(<CollaborationStatus isConnected isInRoom userCount={1} />)
    expect(screen.getByText('1 user editing')).toBeTruthy()
    rerender(<CollaborationStatus isConnected isInRoom userCount={4} />)
    expect(screen.getByText('4 users editing')).toBeTruthy()
  })
})
