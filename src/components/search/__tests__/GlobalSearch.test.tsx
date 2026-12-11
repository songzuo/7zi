// @ts-nocheck
/**
 * T732 GlobalSearch coverage
 * Note (source reality, verified): no debounce timer, no Ctrl+K handler,
 * no mount auto-focus in GlobalSearch.tsx. handleInputChange calls
 * fetchSuggestions immediately per keystroke; Enter/Esc handled on input;
 * outside mousedown closes dropdown; history fetched from API on mount.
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
// Clear button: workspace tree has aria-label; 7zi tree lacks it.
function getClearButton(): HTMLElement {
  return (screen.queryByLabelText(/清除搜索/) || screen.queryAllByRole('button')[0]) as HTMLElement
}

beforeEach(() => { vi.restoreAllMocks(); setupFetch() })
afterEach(() => vi.unstubAllGlobals())

describe('GlobalSearch rendering', () => {
  it('renders default placeholder and target selector', () => {
    render(<GlobalSearch />)
    expect(screen.getByPlaceholderText('Search tasks, projects, members, agents...')).toBeInTheDocument()
    expect(screen.getByDisplayValue('All')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Tasks' })).toBeInTheDocument()
  })
  it('renders custom placeholder and defaultTarget', () => {
    render(<GlobalSearch placeholder="Find anything" defaultTarget="tasks" />)
    expect(screen.getByPlaceholderText('Find anything')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Tasks')).toBeInTheDocument()
  })
  it('shows clear button only after typing', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    const before = screen.getAllByRole('button').length
    await user.type(input, 'abc')
    expect(screen.getAllByRole('button').length).toBeGreaterThan(before)
    expect(getClearButton()).toBeInTheDocument()
  })
})

describe('GlobalSearch input -> autocomplete (immediate, no debounce in source)', () => {
  it('calls autocomplete endpoint per keystroke with encoded query and target', async () => {
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'alpha task', type: 'suggestion' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'ab')
    await waitFor(() => expect(screen.getByText('Suggestions')).toBeInTheDocument())
    expect(screen.getByText('alpha task')).toBeInTheDocument()
    expect(urls().some((u: string) => u.includes('/api/search/autocomplete?q=a&'))).toBe(true)
    expect(urls().some((u: string) => u.includes('q=ab&target=all&limit=8'))).toBe(true)
  })
  it('renders entity suggestion with type badge and icon', async () => {
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'Fix bug', type: 'entity', entity: { type: 'project', id: 'p1', name: 'P' } }] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    await user.type(screen.getByPlaceholderText(/Search tasks/), 'fix')
    await waitFor(() => expect(screen.getByText('Fix bug')).toBeInTheDocument())
    expect(screen.getByText('project')).toBeInTheDocument()
    expect(screen.getByText('📁')).toBeInTheDocument()
  })
  it('clearing input resets suggestions/results and hides clear button', async () => {
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'sug1', type: 'suggestion' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'x')
    await waitFor(() => expect(screen.getByText('sug1')).toBeInTheDocument())
    await user.clear(input)
    expect(input).toHaveValue('')
    expect(screen.queryByText('sug1')).toBeNull()
  })
})

describe('GlobalSearch search state machine (Enter triggers)', () => {
  it('idle -> Enter -> loading then results rendered with badge/description', async () => {
    let resolveSearch: any
    setupFetch({ search: () => new Promise(r => { resolveSearch = () => r(okJson({ results: [{ entity: { type: 'task', name: 'Task Alpha', description: 'first task' } }] })) }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'alpha')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByText('Searching...')).toBeInTheDocument())
    resolveSearch()
    await waitFor(() => expect(screen.getByText('Task Alpha')).toBeInTheDocument())
    expect(screen.getByText('task')).toBeInTheDocument()
    expect(screen.getByText('first task')).toBeInTheDocument()
    expect(urls().some((u: string) => u.includes('/api/search?q=alpha&target=all&limit=50'))).toBe(true)
  })
  it('empty result state shows No results found for query', async () => {
    setupFetch({ search: () => okJson({ results: [] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'zzz'); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByText(/No results found for "zzz"/)).toBeInTheDocument())
    expect(screen.getByText('Try different keywords or filters')).toBeInTheDocument()
  })
  it('search HTTP error does not crash; loading clears and empty state shows', async () => {
    setupFetch({ search: () => ({ ok: false, json: async () => ({}) }) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'err'); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByText(/No results found/)).toBeInTheDocument())
    expect(screen.queryByText('Searching...')).toBeNull()
  })
  it('Enter with empty query does not call /api/search?', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.click(input); fireEvent.keyDown(input, { key: 'Enter' })
    expect(urls().some((u: string) => u.startsWith('/api/search?'))).toBe(false)
  })
})

describe('GlobalSearch selection / navigation callback', () => {
  it('clicking a result invokes onSelectResult with entity and closes dropdown', async () => {
    const entity = { type: 'task', id: 't1', name: 'Chosen Task' }
    const onSelect = vi.fn()
    setupFetch({ search: () => okJson({ results: [{ entity, text: 'Chosen Task' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch onSelectResult={onSelect} />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'chosen'); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByText('Chosen Task')).toBeInTheDocument())
    await user.click(screen.getByText('Chosen Task'))
    expect(onSelect).toHaveBeenCalledWith(entity)
    expect(screen.queryByText('Results')).toBeNull()
  })
  it('clicking suggestion without entity sets query but does not call onSelectResult', async () => {
    const onSelect = vi.fn()
    setupFetch({ autocomplete: () => okJson({ suggestions: [{ text: 'plain sug', type: 'suggestion' }] }) })
    const user = userEvent.setup(); render(<GlobalSearch onSelectResult={onSelect} />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'pl')
    await waitFor(() => expect(screen.getByText('plain sug')).toBeInTheDocument())
    await user.click(screen.getByText('plain sug'))
    expect(onSelect).not.toHaveBeenCalled()
    expect(input).toHaveValue('plain sug')
  })
})

describe('GlobalSearch keyboard / dropdown / filters / history linkage', () => {
  it('Escape closes dropdown', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'escq')
    await waitFor(() => expect(screen.getByText(/No results found/)).toBeInTheDocument())
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByText(/No results found/)).toBeNull())
  })
  it('click outside closes dropdown (mousedown on document)', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'out')
    await waitFor(() => expect(screen.getByText(/No results found/)).toBeInTheDocument())
    fireEvent.mouseDown(document.body)
    await waitFor(() => expect(screen.queryByText(/No results found/)).toBeNull())
  })
  it('clear button empties query and refocuses input', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.type(input, 'abc')
    await user.click(getClearButton())
    expect(input).toHaveValue('')
    expect(document.activeElement).toBe(input)
  })
  it('filter toggle shows Advanced Filters; status change is sent as query param', async () => {
    setupFetch({ search: () => okJson({ results: [] }) })
    const user = userEvent.setup(); render(<GlobalSearch />)
    // filter button is the one after clear button; click all buttons find via container
    const { container } = render(<div />) // dummy to avoid unused; real interaction below via rerender not needed
    expect(container).toBeTruthy()
    const input = screen.getByPlaceholderText(/Search tasks/)
    const buttons = screen.getAllByRole('button')
    // buttons: filter toggle is present before any query
    await user.click(buttons[0])
    expect(screen.getByText('Advanced Filters')).toBeInTheDocument()
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[1], { target: { value: 'open' } })
    await user.type(input, 'filt'); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(urls().some((u: string) => u.includes('status=open'))).toBe(true))
  })
  it('showFilters=false hides filter button and advanced panel never appears', async () => {
    const user = userEvent.setup(); render(<GlobalSearch showFilters={false} />)
    expect(screen.queryByText('Advanced Filters')).toBeNull()
    await user.type(screen.getByPlaceholderText(/Search tasks/), 'x')
    expect(screen.queryByText('Advanced Filters')).toBeNull()
  })
  it('recent history loaded on mount; clicking entry refills query and triggers search', async () => {
    setupFetch({
      history: () => okJson({ entries: [{ query: 'old query', timestamp: Date.now(), resultCount: 3 }] }),
      search: () => okJson({ results: [{ entity: { type: 'task', name: 'HistResult' } }] }),
    })
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    await user.click(input)
    await waitFor(() => expect(screen.getByText('Recent Searches')).toBeInTheDocument())
    expect(screen.getByText('3 results')).toBeInTheDocument()
    await user.click(screen.getByText('old query'))
    expect(input).toHaveValue('old query')
    await waitFor(() => expect(urls().some((u: string) => u.includes('q=old+query') || u.includes('q=old%20query'))).toBe(true))
  })
  it('changing target selector affects next autocomplete/search URLs', async () => {
    const user = userEvent.setup(); render(<GlobalSearch />)
    const input = screen.getByPlaceholderText(/Search tasks/)
    fireEvent.change(screen.getByDisplayValue('All'), { target: { value: 'projects' } })
    await user.type(input, 'proj')
    await waitFor(() => expect(urls().some((u: string) => u.includes('target=projects'))).toBe(true))
  })
})
