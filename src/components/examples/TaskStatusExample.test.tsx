/**
 * T750: TaskStatusExample coverage.
 * External boundary: '@/hooks/useWebSocket' (WebSocket) and
 * WebSocketStatusIndicator's own useWebSocket — mocked module returning a
 * controllable getTaskStatus. Component's branch/class logic is real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const mockGetTaskStatus = vi.fn()

vi.mock('@/hooks/useWebSocket', () => ({
  useTaskStatusUpdates: () => ({
    state: { connected: true, connecting: false, authenticated: true },
    taskUpdates: new Map(),
    getTaskStatus: mockGetTaskStatus,
    clearTaskUpdate: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(),
    send: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  }),
  useWebSocket: () => ({
    state: { connected: true, connecting: false, authenticated: true },
    connect: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(),
    send: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  }),
}))

import { TaskStatusExample } from './TaskStatusExample'

const base = {
  taskId: 'task-42',
  status: 'in-progress',
  timestamp: '2026-12-10T04:00:00.000Z',
}

beforeEach(() => mockGetTaskStatus.mockReset())

describe('TaskStatusExample', () => {
  it('renders shell: Task Monitor heading and status indicator area', () => {
    mockGetTaskStatus.mockReturnValue(undefined)
    render(<TaskStatusExample taskId="task-42" />)
    expect(screen.getByText('Task Monitor')).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(mockGetTaskStatus).toHaveBeenCalledWith('task-42')
  })

  it('no data: shows Waiting for task updates... degrade text', () => {
    mockGetTaskStatus.mockReturnValue(undefined)
    render(<TaskStatusExample taskId="task-42" />)
    expect(screen.getByText('Waiting for task updates...')).toBeInTheDocument()
    expect(screen.queryByText('Task ID:')).not.toBeInTheDocument()
  })

  it('empty taskId: still queries hook and degrades to waiting text', () => {
    mockGetTaskStatus.mockReturnValue(undefined)
    render(<TaskStatusExample taskId="" />)
    expect(mockGetTaskStatus).toHaveBeenCalledWith('')
    expect(screen.getByText('Waiting for task updates...')).toBeInTheDocument()
  })

  it('completed state: renders id/status/state with green badge', () => {
    mockGetTaskStatus.mockReturnValue({ ...base, state: 'completed' })
    render(<TaskStatusExample taskId="task-42" />)
    expect(screen.getByText('task-42')).toBeInTheDocument()
    expect(screen.getByText('in-progress')).toBeInTheDocument()
    const badge = screen.getByText('completed')
    expect(badge.className).toContain('bg-green-100')
    expect(badge.className).toContain('text-green-800')
    expect(screen.getByText(/Last Update:/) || document.body.textContent).toBeTruthy()
    expect(document.body.textContent).toContain(new Date(base.timestamp).toLocaleString())
  })

  it('running state: blue badge', () => {
    mockGetTaskStatus.mockReturnValue({ ...base, state: 'running', status: 'working' })
    render(<TaskStatusExample taskId="task-42" />)
    const badge = screen.getByText('running')
    expect(badge.className).toContain('bg-blue-100')
    expect(badge.className).toContain('text-blue-800')
    expect(screen.getByText('working')).toBeInTheDocument()
  })

  it('failed state: red badge', () => {
    mockGetTaskStatus.mockReturnValue({ ...base, state: 'failed', status: 'errored' })
    render(<TaskStatusExample taskId="task-42" />)
    const badge = screen.getByText('failed')
    expect(badge.className).toContain('bg-red-100')
    expect(badge.className).toContain('text-red-800')
  })

  it('unknown/custom state: falls through to zinc badge', () => {
    mockGetTaskStatus.mockReturnValue({ ...base, state: 'queued', status: 'pending' })
    render(<TaskStatusExample taskId="task-42" />)
    const badge = screen.getByText('queued')
    expect(badge.className).toContain('bg-zinc-100')
    expect(badge.className).toContain('text-zinc-800')
    expect(screen.getByText('pending')).toBeInTheDocument()
  })

  it('passes through exact taskId and status strings from hook data', () => {
    mockGetTaskStatus.mockReturnValue({ taskId: 'abc-999', status: 'half-done 50%', state: 'running', timestamp: base.timestamp })
    render(<TaskStatusExample taskId="abc-999" />)
    expect(mockGetTaskStatus).toHaveBeenCalledWith('abc-999')
    expect(screen.getByText('abc-999')).toBeInTheDocument()
    expect(screen.getByText('half-done 50%')).toBeInTheDocument()
    expect(screen.getByText('Task ID:')).toBeInTheDocument()
    expect(screen.getByText('Status:')).toBeInTheDocument()
    expect(screen.getByText('State:')).toBeInTheDocument()
    expect(screen.getByText('Last Update:')).toBeInTheDocument()
  })
})
