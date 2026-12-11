// @ts-nocheck
/**
 * T791 GlobalSearch gap coverage (baseline T732 19 cases in GlobalSearch.test.tsx).
 * Baseline covered: placeholder/defaultTarget, clear visibility, autocomplete
 * per-keystroke (+entity project badge), clear-input reset, Enter search
 * loading/results/empty/HTTP-error/empty-query, result click onSelect,
 * plain suggestion click, Escape/outside-click close, clear refocus,
 * status filter param, showFilters=false, history click->search, target change.
 * This file only adds uncovered branches: entity icon/color mapping for
 * member/agent/unknown + default icon, history-type suggestion, entity
 * suggestion click, priority/assignee filters, cleared filter exclusion,
 * maxResults limit, showHistory=false, empty/error history payloads,
 * autocomplete failure/missing-field/AbortError, whitespace query,
 * special-char encoding, ArrowDown no-op, suggestions+results grouping.
 * NOTE source reality: no debounce/keyboard list navigation — ArrowDown is a no-op.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GlobalSearch } from '../GlobalSearch'

const okJson = (data: any) => ({ ok: true, json: async () => data })
let fetchMock: any
function setupFetch(overrides: Record<string, any> = {}) {
  fetchMock = vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('/api/search/autocomplete')) return overrides.autocomplete ? overrides.autocomplete(u) : okJson({ suggestions: [] })
    if (u.includes('/api/search/history')) return overrides.history ? overrides.history(u) : okJson({ entries: [] })
    if (u.includes('/api/search?')) return overrides.search ? overrides.search(u) : okJson({ results: [] })
    return okJson({})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const urls = () => fetchMock.mock.calls.map((c: any) => String(c[0]))
const input = () => screen.getByPlaceholderText(/Search tasks/)
async function openFilters(user: any) {
  const btns = screen.getAllByRole('button')
  await user.click(btns[0]) // filter toggle (first button before typing)
  expect(screen.getByText('Advanced Filters')).toBeInTheDocument()
}

beforeEach(() => { vi.restoreAllMocks(); setupFetch() })
afterEach(() => vi.unstubAllGlobals())

describe('T791 GlobalSearch entity icon/color derivation', () => {
  it('maps member/agent/unknown entity types to icon+color in results', async () => {
    setupFetch({ search: () => okJson({ results: [
      { entity: { type: 'member', name: 'Mem One' } },
      { entity: { type: 'agent', name: 'Agent One' } },
      { entity: { type: 'weird', name: 'Unknown One' } },
    ] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'q'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(screen.getByText('Unknown One')).toBeInTheDocument())
    expect(screen.getByText('👤')).toBeInTheDocument()
    expect(screen.getByText('🤖')).toBeInTheDocument()
    expect(screen.getByText('🔍')).toBeInTheDocument()
    expect(screen.getByText('member').className).toContain('text-green-600')
    expect(screen.getByText('agent').className).toContain('text-orange-600')
    expect(screen.getByText('weird').className).toContain('text-zinc-600')
    expect(screen.getByText('Results')).toBeInTheDocument()
  })

  it('entity suggestion without entity.type defaults to task icon 📋', async () => {
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'NoTypeEnt', type: 'entity', entity: { id: 'x1', name: 'X' } }] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'no')
    await waitFor(() => expect(screen.getByText('NoTypeEnt')).toBeInTheDocument())
    expect(screen.getByText('📋')).toBeInTheDocument()
  })

  it('history-type suggestion renders Clock icon and click sets query without onSelect', async () => {
    const onSelect = vi.fn()
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'hist sugg', type: 'history' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch onSelectResult={onSelect} />)
    await user.type(input(), 'hi')
    await waitFor(() => expect(screen.getByText('hist sugg')).toBeInTheDocument())
    expect(document.querySelector('[data-lucide="Clock"]')).not.toBeNull()
    await user.click(screen.getByText('hist sugg'))
    expect(input()).toHaveValue('hist sugg')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clicking entity suggestion calls onSelectResult with its entity and closes suggestions', async () => {
    const entity = { type: 'member', id: 'm9', name: 'Mary' }
    const onSelect = vi.fn()
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'Mary Member', type: 'entity', entity }] }) })
    const user = userEvent.setup(); render(<GlobalSearch onSelectResult={onSelect} />)
    await user.type(input(), 'mar')
    await waitFor(() => expect(screen.getByText('Mary Member')).toBeInTheDocument())
    await user.click(screen.getByText('Mary Member'))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(entity)
    expect(input()).toHaveValue('Mary Member')
    expect(screen.queryByText('Suggestions')).toBeNull()
  })

  it('suggestions and results groups coexist after Enter search', async () => {
    setupFetch({
      autocomplete: () => okJson({ suggestions: [{ text: 'group sug', type: 'suggestion' }] }),
      search: () => okJson({ results: [{ entity: { type: 'task', name: 'Group Result' } }] }),
    })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'grp'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(screen.getByText('Group Result')).toBeInTheDocument())
    expect(screen.getByText('Suggestions')).toBeInTheDocument()
    expect(screen.getByText('group sug')).toBeInTheDocument()
    expect(screen.getByText('Results')).toBeInTheDocument()
  })
})

describe('T791 GlobalSearch filters / limits / history switches', () => {
  it('priority filter is sent as priority=high in search URL', async () => {
    setupFetch({ search: () => okJson({ results: [] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await openFilters(user)
    fireEvent.change(screen.getAllByRole('combobox')[2], { target: { value: 'high' } })
    await user.type(input(), 'prio'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('/api/search?') && u.includes('priority=high'))).toBe(true))
  })

  it('assignee text filter is sent as assignee=alice', async () => {
    setupFetch({ search: () => okJson({ results: [] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await openFilters(user)
    await user.type(screen.getByPlaceholderText('Filter by assignee'), 'alice')
    await user.type(input(), 'asg'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('assignee=alice'))).toBe(true))
  })

  it('status set then cleared: source appends empty status= (array [] is truthy) — recorded defect', async () => {
    setupFetch({ search: () => okJson({ results: [] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await openFilters(user)
    const statusSel = screen.getAllByRole('combobox')[1]
    fireEvent.change(statusSel, { target: { value: 'open' } })
    fireEvent.change(statusSel, { target: { value: '' } })
    await user.type(input(), 'clr'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('/api/search?'))).toBe(true))
    const searchUrl = urls().filter((u: string) => u.startsWith('/api/search?')).pop()!
    expect(searchUrl).toContain('status=')
    expect(searchUrl).not.toContain('status=open')
  })

  it('maxResults=7 sets limit=7 on search but autocomplete stays limit=8', async () => {
    const user = userEvent.setup(); render(<GlobalSearch maxResults={7} />)
    await user.type(input(), 'lim'); fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('limit=7'))).toBe(true))
    expect(urls().some((u: string) => u.includes('/autocomplete') && u.includes('limit=8'))).toBe(true)
  })

  it('showHistory=false never fetches history and shows no Recent Searches on focus', async () => {
    setupFetch({ history: () => okJson({ entries: [{ query: 'secret hist', timestamp: 1, resultCount: 2 }] }) })
    const user = userEvent.setup(); render(<GlobalSearch showHistory={false} />)
    await user.click(input())
    // flush microtasks
    await waitFor(() => expect(urls().some((u: string) => u.includes('/api/search/history'))).toBe(false))
    expect(screen.queryByText('Recent Searches')).toBeNull()
    expect(screen.queryByText('secret hist')).toBeNull()
  })

  it('history payload without entries field renders no Recent section; history URL is limit=5&type=recent once', async () => {
    setupFetch({ history: () => okJson({}) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.click(input())
    await waitFor(() => expect(urls().some((u: string) => u.includes('/api/search/history?limit=5&type=recent'))).toBe(true))
    expect(urls().filter((u: string) => u.includes('/api/search/history')).length).toBe(1)
    expect(screen.queryByText('Recent Searches')).toBeNull()
  })

  it('history HTTP error does not crash and shows no Recent section', async () => {
    setupFetch({ history: () => ({ ok: false, json: async () => ({}) }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.click(input())
    await waitFor(() => expect(urls().some((u: string) => u.includes('/api/search/history'))).toBe(true))
    expect(screen.queryByText('Recent Searches')).toBeNull()
    expect(input()).toBeInTheDocument()
  })
})

describe('T791 GlobalSearch failure / encoding / keyboard edges', () => {
  it('autocomplete HTTP failure logs error and falls back to empty state', async () => {
    setupFetch({ autocomplete: () => ({ ok: false, json: async () => ({}) }) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'boom')
    await waitFor(() => expect(screen.getByText(/No results found for "boom"/)).toBeInTheDocument())
    expect(console.error).toHaveBeenCalled()
  })

  it('autocomplete payload missing suggestions field is treated as empty', async () => {
    setupFetch({ autocomplete: () => okJson({}) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'nofield')
    await waitFor(() => expect(screen.getByText(/No results found for "nofield"/)).toBeInTheDocument())
  })

  it('AbortError from autocomplete is swallowed without console.error', async () => {
    setupFetch({ autocomplete: () => { const e: any = new Error('aborted'); e.name = 'AbortError'; throw e } })
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'abq')
    await waitFor(() => expect(screen.getByText(/No results found for "abq"/)).toBeInTheDocument())
    expect(errSpy.mock.calls.some((c: any[]) => String(c[0]).includes('Error fetching suggestions'))).toBe(false)
  })

  it('whitespace-only query triggers neither autocomplete nor search', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    fireEvent.change(input(), { target: { value: '   ' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(urls().some((u: string) => u.includes('/api/search/autocomplete'))).toBe(false)
    expect(urls().some((u: string) => u.startsWith('/api/search?'))).toBe(false)
    expect(screen.queryByText(/No results found/)).toBeNull()
  })

  it('special characters are URL-encoded in autocomplete and search URLs', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    fireEvent.change(input(), { target: { value: 'a&b=c' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('q=a%26b%3Dc'))).toBe(true))
    expect(urls().some((u: string) => u.includes('/api/search?') && u.includes('q=a%26b%3Dc'))).toBe(true)
  })

  it('ArrowDown key is a no-op: suggestions stay, no search fired', async () => {
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'arrow sug', type: 'suggestion' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(input(), 'arr')
    await waitFor(() => expect(screen.getByText('arrow sug')).toBeInTheDocument())
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'Tab' })
    expect(screen.getByText('arrow sug')).toBeInTheDocument()
    expect(urls().some((u: string) => u.startsWith('/api/search?'))).toBe(false)
  })
})
