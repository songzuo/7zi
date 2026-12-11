// @ts-nocheck
/**
 * T732 SearchHistory coverage. NOTE: this component persists via fetch API
 * (/api/search/history), NOT localStorage — tests assert the API boundary
 * (method+url) and resulting local state, which is the real persistence path.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SearchHistory } from '../SearchHistory'

let fetchMock: any
const ok = (data: any) => ({ ok: true, json: async () => data })
function setup(entries: any[] = [], opts: any = {}) {
  fetchMock = vi.fn(async (url: string, init?: any) => {
    const u = String(url)
    if (init?.method === 'DELETE') return opts.onDelete ? opts.onDelete(u) : ok({})
    if (u.includes('/api/search/history')) return ok({ entries })
    return ok({})
  })
  vi.stubGlobal('fetch', fetchMock)
}
const entry = (q: string, minutesAgo: number, target = 'tasks', n = 5) => ({
  query: q, timestamp: Date.now() - minutesAgo * 60000, resultCount: n, target,
})
beforeEach(() => vi.restoreAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('SearchHistory rendering', () => {
  it('fetches recent tab on mount and renders entries with target/resultCount/time', async () => {
    setup([entry('deploy docs', 2), entry('budget', 180, 'projects', 12)])
    render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('deploy docs')).toBeInTheDocument())
    expect(screen.getByText('budget')).toBeInTheDocument()
    expect(screen.getByText('2m ago')).toBeInTheDocument()
    expect(screen.getByText('12 results')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toContain('/api/search/history?limit=10&type=recent')
  })
  it('empty history state', async () => {
    setup([])
    render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('No search history yet')).toBeInTheDocument())
    expect(screen.getByText('Start searching to see your history here')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Clear All/ })).toBeNull()
  })
  it('time formatting branches: Just now / hours / days / old date', async () => {
    setup([entry('a', 0), entry('b', 125), entry('c', 60 * 72), entry('d', 60 * 24 * 20)])
    render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('a')).toBeInTheDocument())
    expect(screen.getByText('Just now')).toBeInTheDocument()
    expect(screen.getByText('2h ago')).toBeInTheDocument()
    expect(screen.getByText('3d ago')).toBeInTheDocument()
    // >=7d branch renders locale date string, not "Nd ago"
    expect(screen.queryByText('20d ago')).toBeNull()
    expect(screen.getByText('d')).toBeInTheDocument()
    expect(screen.getAllByText(/results/).length).toBe(4)
  })
  it('defaultTab=popular requests type=popular on mount', async () => {
    setup([])
    render(<SearchHistory defaultTab="popular" />)
    await waitFor(() => expect(fetchMock.mock.calls[0][0]).toContain('type=popular'))
  })
})

describe('SearchHistory interactions & persistence boundary (API)', () => {
  it('clicking entry calls onSelectHistory with full entry', async () => {
    const e = entry('pick me', 5); setup([e]); const cb = vi.fn()
    const user = userEvent.setup(); render(<SearchHistory onSelectHistory={cb} />)
    await waitFor(() => expect(screen.getByText('pick me')).toBeInTheDocument())
    await user.click(screen.getByText('pick me'))
    expect(cb).toHaveBeenCalledWith(e)
  })
  it('single delete: DELETE ?query=..., entry removed from list, others remain', async () => {
    setup([entry('del-one', 1), entry('keep-two', 2)])
    const user = userEvent.setup(); render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('del-one')).toBeInTheDocument())
    const row = screen.getByText('del-one').closest('button')!
    const delBtn = row.querySelectorAll('button')[0]
    await user.click(delBtn)
    await waitFor(() => expect(screen.queryByText('del-one')).toBeNull())
    expect(screen.getByText('keep-two')).toBeInTheDocument()
    const delCall = fetchMock.mock.calls.find((c: any) => c[1]?.method === 'DELETE')
    expect(String(delCall[0])).toContain('query=del-one')
  })
  it('delete does not trigger onSelectHistory (stopPropagation)', async () => {
    setup([entry('only', 1)]); const cb = vi.fn()
    const user = userEvent.setup(); render(<SearchHistory onSelectHistory={cb} />)
    await waitFor(() => expect(screen.getByText('only')).toBeInTheDocument())
    const row = screen.getByText('only').closest('button')!
    await user.click(row.querySelectorAll('button')[0])
    expect(cb).not.toHaveBeenCalled()
  })
  it('clear all: confirm=false aborts (no DELETE /api/search/history bare)', async () => {
    setup([entry('x', 1)])
    vi.stubGlobal('confirm', vi.fn(() => false))
    const user = userEvent.setup(); render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('x')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Clear All/ }))
    expect(fetchMock.mock.calls.some((c: any) => c[1]?.method === 'DELETE')).toBe(false)
    expect(screen.getByText('x')).toBeInTheDocument()
  })
  it('clear all: confirm=true issues bare DELETE and empties list to empty state', async () => {
    setup([entry('x', 1), entry('y', 2)])
    vi.stubGlobal('confirm', vi.fn(() => true))
    const user = userEvent.setup(); render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('x')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Clear All/ }))
    await waitFor(() => expect(screen.getByText('No search history yet')).toBeInTheDocument())
    const del = fetchMock.mock.calls.find((c: any) => c[1]?.method === 'DELETE')
    expect(String(del[0])).toBe('/api/search/history')
  })
  it('tab switch refetches with new type param', async () => {
    setup([entry('r', 1)])
    const user = userEvent.setup(); render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('r')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /Trending/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any) => String(c[0]).includes('type=trending'))).toBe(true))
    await user.click(screen.getByRole('button', { name: /Popular/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any) => String(c[0]).includes('type=popular'))).toBe(true))
  })
  it('showDelete=false hides Clear All and per-entry delete buttons', async () => {
    setup([entry('vis', 1)])
    render(<SearchHistory showDelete={false} />)
    await waitFor(() => expect(screen.getByText('vis')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Clear All/ })).toBeNull()
    const row = screen.getByText('vis').closest('button')!
    expect(row.querySelectorAll('button').length).toBe(0)
  })
  it('fetch failure leaves empty state (no crash)', async () => {
    fetchMock = vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<SearchHistory />)
    await waitFor(() => expect(screen.getByText('No search history yet')).toBeInTheDocument())
  })
})
