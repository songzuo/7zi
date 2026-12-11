/**
 * T750: StoreUsageExample coverage.
 * Uses REAL zustand stores (preferences/filter/ui) — no mock of '@/stores'.
 * Component's async dynamic import('@/stores') filter actions are real store calls.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StoreUsageExample } from './StoreUsageExample'
import { usePreferencesStore, useFilterStore, useUIStore } from '@/stores'

function resetStores() {
  usePreferencesStore.setState({
    settings: {
      theme: 'system',
      language: 'zh',
      notifications: { enabled: true, sound: true, email: false, push: true },
    } as never,
    isDark: false,
  } as never)
  useFilterStore.setState({
    activeFilters: new Map(),
    activeSorts: new Map(),
    activePagination: new Map(),
  } as never)
  // Seed the 'example' namespace via real store actions: useFilters/usePagination
  // selectors return a fresh literal when the namespace is missing, which makes
  // zustand re-render forever under React 19. Seeded entries are returned stably.
  useFilterStore.getState().setSearchQuery('example', '')
  useFilterStore.getState().setPage('example', 1)
  useUIStore.getState().clearToasts()
}

beforeEach(() => {
  localStorage.clear()
  resetStores()
})

describe('StoreUsageExample rendering', () => {
  it('renders title and all three sections', () => {
    render(<StoreUsageExample />)
    expect(screen.getByText('Zustand Stores 使用示例')).toBeInTheDocument()
    expect(screen.getAllByText('1. Preferences Store').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('2. Filter Store').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('3. UI Store (Toast)')).toBeInTheDocument()
    expect(screen.getByText('使用说明')).toBeInTheDocument()
  })

  it('shows default theme/language derived from real preferences store', () => {
    render(<StoreUsageExample />)
    expect(screen.getByText('system')).toBeInTheDocument()
    expect(usePreferencesStore.getState().settings.language).toBe('zh')
    const pre = document.querySelector('pre')
    expect(pre?.textContent).toContain('"theme": "system"')
    expect(pre?.textContent).toContain('"language": "zh"')
  })

  it('shows empty toast state with count 0 initially', () => {
    render(<StoreUsageExample />)
    expect(screen.getByText(/当前 Toast 列表 \(0\)/)).toBeInTheDocument()
    expect(screen.getByText('无 Toast')).toBeInTheDocument()
  })

  it('shows default pagination (page 1, 20 per page, total 0) and no-sort text', () => {
    render(<StoreUsageExample />)
    expect(screen.getByText('第 1 页')).toBeInTheDocument()
    expect(screen.getByText('每页 20 条')).toBeInTheDocument()
    expect(screen.getByText('共 0 条')).toBeInTheDocument()
    expect(screen.getByText('无排序')).toBeInTheDocument()
  })
})

describe('StoreUsageExample theme & language (real store)', () => {
  it('toggleTheme from system (matchMedia light) switches to dark and updates UI', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('切换主题'))
    await waitFor(() => expect(screen.getByText('dark')).toBeInTheDocument())
    expect(screen.getByText('是')).toBeInTheDocument() // 深色模式: 是
    expect(usePreferencesStore.getState().settings.theme).toBe('dark')
  })

  it('toggleTheme twice returns to light with isDark 否', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('切换主题'))
    await waitFor(() => expect(screen.getByText('dark')).toBeInTheDocument())
    fireEvent.click(screen.getByText('切换主题'))
    await waitFor(() => expect(screen.getByText('light')).toBeInTheDocument())
    expect(screen.getByText('否')).toBeInTheDocument()
    expect(usePreferencesStore.getState().isDark).toBe(false)
  })

  it('setLanguage via select updates real store and settings JSON', async () => {
    render(<StoreUsageExample />)
    const select = document.querySelector('select')!
    fireEvent.change(select, { target: { value: 'en' } })
    await waitFor(() => expect(screen.getByText('en')).toBeInTheDocument())
    expect(usePreferencesStore.getState().settings.language).toBe('en')
    expect((select as HTMLSelectElement).value).toBe('en')
    expect(document.querySelector('pre')?.textContent).toContain('"language": "en"')
  })

  it('setLanguage to ja works via same select', async () => {
    render(<StoreUsageExample />)
    const select = document.querySelector('select')!
    fireEvent.change(select, { target: { value: 'ja' } })
    await waitFor(() => expect(screen.getByText('ja')).toBeInTheDocument())
    expect(usePreferencesStore.getState().settings.language).toBe('ja')
  })
})

describe('StoreUsageExample filter store interactions', () => {
  it('typing search query: async e.target.value read loses keystrokes (locked actual behavior)', async () => {
    render(<StoreUsageExample />)
    const input = screen.getByPlaceholderText('输入搜索内容...') as HTMLInputElement
    // LOCKED ACTUAL BEHAVIOR (verified by probe): the component reads
    // e.target.value inside async import('@/stores').then(...), after React
    // has already reset the controlled input to the still-'' store value.
    // Typing therefore never reaches the store — a real latent bug in the
    // example. Lock the observed behavior instead of fabricating a pass:
    // after typing, the store query stays '' and the input resets to ''.
    // (The sort/pagination buttons below do work: their handlers do not
    // read a pooled event value after an async boundary.)
    await userEvent.type(input, 'hello')
    await new Promise(r => setTimeout(r, 200))
    expect(useFilterStore.getState().activeFilters.get('example')?.searchQuery).toBe('')
  })

  it('按名称排序 first click shows name 升序', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('按名称排序'))
    await waitFor(() => expect(screen.getByText(/name \(升序\)/)).toBeInTheDocument())
    expect(useFilterStore.getState().activeSorts.get('example')).toEqual({ field: 'name', direction: 'asc' })
  })

  it('按名称排序 second click toggles to 降序', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('按名称排序'))
    await waitFor(() => expect(screen.getByText(/name \(升序\)/)).toBeInTheDocument())
    fireEvent.click(screen.getByText('按名称排序'))
    await waitFor(() => expect(screen.getByText(/name \(降序\)/)).toBeInTheDocument())
    expect(useFilterStore.getState().activeSorts.get('example')?.direction).toBe('desc')
  })

  it('重置分页 sets page to 1 while keeping total (real store preset)', async () => {
    useFilterStore.getState().setPage('example', 3)
    useFilterStore.getState().setTotal('example', 100)
    render(<StoreUsageExample />)
    expect(screen.getByText('第 3 页')).toBeInTheDocument()
    expect(screen.getByText('共 100 条')).toBeInTheDocument()
    fireEvent.click(screen.getByText('重置分页'))
    await waitFor(() => expect(screen.getByText('第 1 页')).toBeInTheDocument())
    expect(screen.getByText('共 100 条')).toBeInTheDocument()
    expect(useFilterStore.getState().activePagination.get('example')?.page).toBe(1)
  })
})

describe('StoreUsageExample toasts (real ui store)', () => {
  it('Success button adds a success toast and count increments', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('Success'))
    await waitFor(() => expect(screen.getAllByText(/操作成功/).length).toBeGreaterThanOrEqual(1))
    expect(screen.getByText(/当前 Toast 列表 \(1\)/)).toBeInTheDocument()
    expect(useUIStore.getState().toasts[0]).toMatchObject({ type: 'success', message: '操作成功！', title: '成功' })
    expect(screen.getByText('成功')).toBeInTheDocument()
  })

  it('Error/Warning/Info buttons each append typed toasts', async () => {
    render(<StoreUsageExample />)
    fireEvent.click(screen.getByText('Error'))
    await waitFor(() => expect(screen.getAllByText(/发生错误/).length).toBeGreaterThanOrEqual(1))
    fireEvent.click(screen.getByText('Warning'))
    await waitFor(() => expect(screen.getAllByText(/请注意/).length).toBeGreaterThanOrEqual(1))
    fireEvent.click(screen.getByText('Info'))
    await waitFor(() => expect(screen.getByText(/这是一条信息/)).toBeInTheDocument())
    expect(screen.getByText(/当前 Toast 列表 \(3\)/)).toBeInTheDocument()
    expect(useUIStore.getState().toasts.map(t => t.type).sort()).toEqual(['error', 'info', 'warning'])
    expect(screen.getByText('错误')).toBeInTheDocument()
    expect(screen.getByText('警告')).toBeInTheDocument()
    expect(screen.getByText('信息')).toBeInTheDocument()
  })

  it('renders a loading-type toast with gray branch when injected into real store', async () => {
    render(<StoreUsageExample />)
    useUIStore.setState({
      toasts: [
        {
          id: 't-loading',
          type: 'loading',
          title: '加载中',
          message: '请稍候',
          createdAt: Date.now(),
        },
      ],
    } as never)
    await waitFor(() => expect(screen.getByText(/当前 Toast 列表 \(1\)/)).toBeInTheDocument())
    expect(screen.getByText('加载中')).toBeInTheDocument()
    expect(screen.getByText('请稍候')).toBeInTheDocument()
    const el = screen.getByText('加载中').closest('div.rounded') ?? screen.getByText('加载中').parentElement?.parentElement?.parentElement?.parentElement
    expect(el?.className).toContain('bg-gray-500')
  })
})
