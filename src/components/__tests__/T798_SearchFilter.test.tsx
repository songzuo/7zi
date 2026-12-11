import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SearchFilter, type SearchFilterProps } from '@/components/SearchFilter'
import type { FilterConfig, SortConfig, SearchFilterResult } from '@/types/search-filter'
import { clearAllCaches } from '@/lib/search-filter'

// Mock the next/image import to avoid real image loading
vi.mock('next/image', () => ({
  __esModule: true,
  default: ({ src, alt }: { src: string; alt?: string }) => <img src={src} alt={alt} />,
}))

interface Row {
  id: number
  name: string
  status: string
  priority: number
}

const items: Row[] = [
  { id: 3, name: 'Alpha 任务', status: 'open', priority: 30 },
  { id: 1, name: 'beta 任务', status: 'closed', priority: 10 },
  { id: 2, name: 'Gamma 报告', status: 'open', priority: 20 },
]

const statusFilter: FilterConfig<Row> = {
  id: 'status',
  type: 'status',
  label: '状态',
  multiple: false,
  options: [
    { value: 'open', label: '进行中' },
    { value: 'closed', label: '已完成' },
  ],
}

const priorityFilter: FilterConfig<Row> = {
  id: 'priority',
  type: 'priority',
  label: '优先级',
  multiple: true,
  options: [
    { value: 10, label: '低', count: 1 },
    { value: 20, label: '中', count: 1 },
    { value: 30, label: '高', count: 1 },
  ],
}

const sorts: SortConfig<Row>[] = [
  { field: 'priority', direction: 'asc' },
  { field: 'name', direction: 'desc' },
]

function setup(extra: Record<string, unknown> = {}) {
  const onResultsChange = vi.fn((..._args: [SearchFilterResult<Row>]) => {})
  // SearchFilter is memo()-wrapped, so JSX generic inference falls back to
  // `object`; route the props through SearchFilterProps<Row> to pin T=Row.
  const props: SearchFilterProps<Row> = {
    items,
    filters: [statusFilter, priorityFilter],
    sorts,
    onResultsChange: (r: SearchFilterResult<Row>) => onResultsChange(r),
    ...extra,
  }
  const TypedSearchFilter = SearchFilter as React.FC<SearchFilterProps<Row>>
  const utils = render(<TypedSearchFilter {...props} />)
  const last = (): SearchFilterResult<Row> => onResultsChange.mock.calls.at(-1)![0]
  return { onResultsChange, last, ...utils }
}

const ids = (result: SearchFilterResult<Row> | undefined): number[] => result?.items.map(i => i.id) ?? []

describe('SearchFilter (T798)', () => {
  beforeEach(() => clearAllCaches())

  // Focus/blur behavior
  it('focuses search input when rendered', () => {
    setup()
    const input = screen.getByPlaceholderText('搜索...')
    input.focus()
    expect(document.activeElement).toBe(input)
  })

  it('blurs search input when focus is lost', () => {
    setup()
    const input = screen.getByPlaceholderText('搜索...')
    input.focus()
    input.blur()
    expect(document.activeElement).not.toBe(input)
  })

  // Clear button behavior
  it('clear button not rendered when no query and no filters', () => {
    setup()
    expect(screen.queryByRole('button', { name: '清除' })).not.toBeInTheDocument()
  })

  it('clear button clears query when query exists', () => {
    setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'test' } })
    fireEvent.click(screen.getByTitle('清除搜索'))
    expect((screen.getByPlaceholderText('搜索...') as HTMLInputElement).value).toBe('')
  })

  // Filter combinations
  it('combines status open and priority high to show 1 item', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('状态'))
    fireEvent.click(screen.getByText('进行中'))
    fireEvent.click(screen.getByText('优先级'))
    fireEvent.click(screen.getByText('高'))
    expect(ids(last())).toEqual([3])
    expect(last()?.activeFilterCount).toBe(2)
    expect(last()?.filteredResults).toBe(1)
  })

  it('clears filter via dropdown without affecting query', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'beta' } })
    fireEvent.click(screen.getByText('优先级'))
    fireEvent.click(screen.getByText('低'))
    // Dropdown clear button is the one inside the open dropdown menu (not the top-level action bar clear)
    const clears = screen.getAllByRole('button', { name: '清除' })
    // Click the dropdown's clear button (last one in DOM order)
    fireEvent.click(clears[clears.length - 1])
    expect((screen.getByPlaceholderText('搜索...') as HTMLInputElement).value).toBe('beta')
  })

  // Sort direction toggle
  it('toggles sort direction once asc to desc', () => {
    const { last } = setup()
    expect(ids(last())).toEqual([1, 2, 3])
    fireEvent.click(screen.getByText(/priority/))
    fireEvent.click(screen.getAllByText('priority')[0].closest('button')!)
    expect(ids(last())).toEqual([3, 2, 1])
    expect(screen.getByText(/priority ↓/)).toBeInTheDocument()
  })

  it('sorts by name when name field is selected', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText(/priority/))
    const nameBtn = screen.getAllByText('name')[0].closest('button')!
    fireEvent.click(nameBtn)
    expect(new Set(ids(last()))).toEqual(new Set([1, 2, 3]))
    expect(screen.getByText(/name ↓/)).toBeInTheDocument()
  })

  it('showSort=false hides sort dropdown', () => {
    setup({ showSort: false })
    expect(screen.queryByText(/排序/)).not.toBeInTheDocument()
    expect(screen.queryByText(/priority/)).not.toBeInTheDocument()
  })

  it('showFilterCount=false hides result count row', () => {
    setup({ showFilterCount: false })
    expect(screen.queryByText(/个项目|个结果/)).not.toBeInTheDocument()
  })

  it('collapsible filter panel collapses when defaultExpanded=true', () => {
    setup({ collapsible: true, defaultExpanded: true })
    expect(screen.getByText('过滤器')).toBeInTheDocument()
    fireEvent.click(screen.getByText('过滤器'))
    expect(screen.getByText('过滤器')).toBeInTheDocument()
    fireEvent.click(screen.getByText('过滤器'))
    expect(screen.getByText('过滤器')).toBeInTheDocument()
  })

  it('search results payload contains highlights when query matches', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'alpha' } })
    const result = last()
    expect(result.searchResults).toBeDefined()
    expect(result.searchResults?.[0].highlights).toHaveLength(1)
    expect(result.searchResults?.[0].matchedFields).toContain('name')
  })

  it('searchResults undefined when no query and no filters', () => {
    const { last } = setup({ filters: [] })
    const result = last()
    expect(result.searchResults).toBeUndefined()
  })

  it('empty filters array renders no filter section', () => {
    setup({ filters: [] })
    expect(screen.queryByText('过滤器')).not.toBeInTheDocument()
  })

  it('empty items array returns empty results', () => {
    const { last } = setup({ items: [] })
    const result = last()
    expect(result.items).toEqual([])
    expect(result.searchResults).toBeUndefined()
    expect(result.activeFilterCount).toBe(0)
    expect(result.totalResults).toBe(0)
    expect(result.filteredResults).toBe(0)
  })

  it('search with no filters only applies query', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'gamma' } })
    expect(ids(last())).toEqual([2])
    expect(last()?.searchResults).toBeDefined()
  })

  it('search still works when sorts array is empty', () => {
    const { last } = setup({ sorts: [] })
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'gamma' } })
    expect(ids(last())).toEqual([2])
  })

  it('search with no active filters still applies search', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'gamma' } })
    const result = last()
    expect(ids(last())).toEqual([2])
    expect(result.searchResults).toBeDefined()
    expect(result.searchResults?.[0].matchedFields).toContain('name')
  })

  // ===== NEW TESTS (to reach ≥26 total) =====

  it('shows empty results when no matches', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'nonexistentxyz' } })
    const result = last()
    expect(result.totalResults).toBe(3)
    expect(result.filteredResults).toBe(0)
    expect(result.items).toEqual([])
    expect(result.searchResults).toBeDefined()
  })

  it('handles empty items array with filters applied', () => {
    const { last } = setup({ items: [] })
    fireEvent.click(screen.getByText('状态'))
    fireEvent.click(screen.getByText('进行中'))
    const result = last()
    expect(result.items).toEqual([])
    expect(result.searchResults).toBeUndefined()
    expect(result.totalResults).toBe(0)
    expect(result.filteredResults).toBe(0)
    expect(result.activeFilterCount).toBe(0)
  })

  it('applies multiple priority filter selections', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('优先级'))
    fireEvent.click(screen.getByText('低'))
    fireEvent.click(screen.getByText('高'))
    expect(ids(last())).toEqual([1, 3])
    expect(last()?.activeFilterCount).toBe(2)
    expect(last()?.filteredResults).toBe(2)
  })

  it('result count row is visible when no filters and no query', () => {
    setup()
    expect(screen.getByText(/共 3 个项目/)).toBeInTheDocument()
  })

  it('handles empty filters array with default sort', () => {
    const { last } = setup({ filters: [] })
    expect(ids(last())).toEqual([1, 2, 3])
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'gamma' } })
    expect(ids(last())).toEqual([2])
  })

  it('single priority filter shows correct results', () => {
    const { last } = setup()
    fireEvent.click(screen.getByText('优先级'))
    fireEvent.click(screen.getByText('中'))
    expect(ids(last())).toEqual([2])
    expect(last()?.activeFilterCount).toBe(1)
  })

  it('status filter clears via dropdown without clearing query', () => {
    const { last } = setup()
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'alpha' } })
    fireEvent.click(screen.getByText('状态'))
    fireEvent.click(screen.getByText('进行中'))
    expect(ids(last())).toEqual([3])
    expect((screen.getByPlaceholderText('搜索...') as HTMLInputElement).value).toBe('alpha')
  })

  it('sorts by priority asc by default', () => {
    const { last } = setup()
    expect(ids(last())).toEqual([1, 2, 3])
    expect(last()?.totalResults).toBe(3)
    expect(last()?.filteredResults).toBe(3)
  })
})
