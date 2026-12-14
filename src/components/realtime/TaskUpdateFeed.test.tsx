import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({
  state: null as any,
  subscribeToTask: vi.fn(() => () => {}), subscribeToProject: vi.fn(() => () => {}),
  subscribeToUser: vi.fn(() => () => {}), clearUpdates: vi.fn(),
}))
vi.mock('@/lib/realtime/useTaskRealtime', () => ({ useTaskRealtime: () => h.state }))
import { TaskUpdateFeed } from './TaskUpdateFeed'

const ts = new Date().toISOString()
function setState(over = {}) {
  h.state = { isConnected: true, connectionState: 'connected', recentUpdates: [], updatesCount: 0,
    clearUpdates: h.clearUpdates, subscribeToTask: h.subscribeToTask,
    subscribeToProject: h.subscribeToProject, subscribeToUser: h.subscribeToUser, ...over }
}
function upd(type: string, data: Record<string, unknown>, over: Record<string, unknown> = {}) {
  return { type, data, timestamp: ts, taskId: 't-42', ...over }
}
beforeEach(() => { vi.clearAllMocks()
  h.subscribeToTask.mockReturnValue(() => {}); h.subscribeToProject.mockReturnValue(() => {}); h.subscribeToUser.mockReturnValue(() => {})
  setState() })

describe('TaskUpdateFeed', () => {
  it('empty state, header count, Clear disabled', () => {
    render(<TaskUpdateFeed />)
    expect(screen.getByText('Task Updates')).toBeTruthy()
    expect(screen.getByText(/connected \(0 updates\)/)).toBeTruthy()
    expect(screen.getByText('No recent updates')).toBeTruthy()
    expect(screen.getByText('Clear')).toBeDisabled()
  })
  it('disconnected dot/state text', () => {
    setState({ isConnected: false, connectionState: 'disconnected' })
    render(<TaskUpdateFeed />)
    expect(screen.getByText(/disconnected \(0 updates\)/)).toBeTruthy()
  })
  it('status_changed message with taskId', () => {
    setState({ updatesCount: 1, recentUpdates: [upd('status_changed', { oldStatus: 'open', newStatus: 'closed' })] })
    render(<TaskUpdateFeed />)
    expect(screen.getByText(/Status changed from "open" to "closed"/)).toBeTruthy()
    expect(screen.getByText('t-42')).toBeTruthy()
    expect(screen.getByText('Clear')).not.toBeDisabled()
  })
  it('assigned message', () => {
    setState({ updatesCount: 1, recentUpdates: [upd('assigned', { assignedTo: { name: 'Alice' }, assignedBy: { name: 'Bob' } })] })
    render(<TaskUpdateFeed />)
    expect(screen.getByText('Assigned to Alice by Bob')).toBeTruthy()
  })
  it('comment message truncates content', () => {
    setState({ updatesCount: 1, recentUpdates: [upd('comment', { author: { name: 'Carol' }, content: 'hello there team' })] })
    render(<TaskUpdateFeed />)
    expect(screen.getByText(/New comment from Carol: "hello there team\.\.\."/)).toBeTruthy()
  })
  it('deleted and updated messages', () => {
    setState({ updatesCount: 2, recentUpdates: [
      upd('deleted', { taskTitle: 'Gone' }), upd('updated', { taskTitle: 'Polished' }, { taskId: 't-43' })] })
    render(<TaskUpdateFeed />)
    expect(screen.getByText('Task "Gone" was deleted')).toBeTruthy()
    expect(screen.getByText('Task "Polished" was updated')).toBeTruthy()
  })
  it('unknown type falls back', () => {
    setState({ updatesCount: 1, recentUpdates: [upd('member_online', { userName: 'X' })] })
    render(<TaskUpdateFeed />)
    expect(screen.getByText('Unknown update')).toBeTruthy()
  })
  it('subscribes to task/project/user and cleans up on unmount', () => {
    const cleanupTask = vi.fn(), cleanupProj = vi.fn()
    h.subscribeToTask.mockReturnValue(cleanupTask); h.subscribeToProject.mockReturnValue(cleanupProj)
    const { unmount } = render(<TaskUpdateFeed taskId="t1" projectId="p1" userId="u1" />)
    expect(h.subscribeToTask).toHaveBeenCalledWith('t1')
    expect(h.subscribeToProject).toHaveBeenCalledWith('p1')
    expect(h.subscribeToUser).toHaveBeenCalledWith('u1')
    unmount(); expect(cleanupTask).toHaveBeenCalled(); expect(cleanupProj).toHaveBeenCalled()
  })
  it('no subscription without ids', () => {
    render(<TaskUpdateFeed />)
    expect(h.subscribeToTask).not.toHaveBeenCalled()
    expect(h.subscribeToUser).not.toHaveBeenCalled()
  })
  it('Clear button calls clearUpdates', () => {
    setState({ updatesCount: 1, recentUpdates: [upd('updated', { taskTitle: 'X' })] })
    render(<TaskUpdateFeed />)
    fireEvent.click(screen.getByText('Clear'))
    expect(h.clearUpdates).toHaveBeenCalledTimes(1)
  })
  it('maxUpdates slices list', () => {
    setState({ updatesCount: 3, recentUpdates: [
      upd('updated', { taskTitle: 'A' }), upd('updated', { taskTitle: 'B' }, { taskId: 't2' }),
      upd('updated', { taskTitle: 'C' }, { taskId: 't3' })] })
    render(<TaskUpdateFeed maxUpdates={2} />)
    expect(screen.queryByText(/Task "C"/)).toBeNull()
    expect(screen.getByText(/Task "A"/)).toBeTruthy()
  })
})
