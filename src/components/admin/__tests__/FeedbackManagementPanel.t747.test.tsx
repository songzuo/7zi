/**
 * T747 — FeedbackManagementPanel coverage (<domain src/components/admin/**>)
 *
 * Mock boundary: global fetch only (+ window.confirm/alert in jsdom).
 * Component state derivation, filtering params, PATCH/DELETE payloads and
 * rendering are the REAL component code under test.
 * Actual source behaviour locked here:
 *  - statuses: pending/reviewed/approved/rejected/resolved (FeedbackStatus enum)
 *  - priorities: low/medium/high/urgent; types from FeedbackType enum
 *  - NO pagination UI and NO batch-select UI exist in the source; filters send
 *    page/per_page/sort params to /api/feedback.
 *  - fetch failure surfaces no error UI (list stays empty, spinner stops).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { FeedbackManagementPanel } from '../FeedbackManagementPanel'

const fb = (over: Record<string, unknown> = {}) => ({
  id: 'f1',
  user_id: 'alice',
  type: 'bug',
  rating: 4,
  title: 'Export crashes',
  description: 'Crash on CSV export',
  email: 'alice@example.com',
  status: 'pending',
  priority: 'high',
  helpful_count: 3,
  not_helpful_count: 1,
  admin_notes: 'existing note',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over,
})
const fb2 = fb({ id: 'f2', user_id: 'bob', title: 'Love it', description: 'Great app', type: 'compliment', status: 'resolved', priority: 'low', rating: 5, email: undefined })

const stats = {
  total: 42,
  average_rating: 4.26,
  by_status: { pending: 7, reviewed: 3, approved: 1, rejected: 2, resolved: 29 },
  by_type: {}, by_priority: {}, rating_distribution: {},
}

const listRes = (feedbacks: unknown[] = [fb(), fb2], st: unknown = stats) => ({
  ok: true,
  json: async () => ({ success: true, data: { feedbacks, stats: st } }),
})
const okRes = (data: unknown) => ({ ok: true, json: async () => ({ success: true, data }) })

let fetchMock: ReturnType<typeof vi.fn>
function installFetch(handler: (url: string, opts?: any) => any) {
  fetchMock = vi.fn(async (url: string, opts?: any) => handler(String(url), opts))
  global.fetch = fetchMock as never
}
const defaultHandler = (url: string, opts?: any) => {
  if (opts?.method === 'PATCH') return okRes(fb({ status: 'resolved' }))
  if (opts?.method === 'DELETE') return okRes({})
  return listRes()
}

beforeEach(() => {
  installFetch(defaultHandler)
  vi.spyOn(window, 'confirm').mockImplementation(() => true)
  vi.spyOn(window, 'alert').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('T747 FeedbackManagementPanel list & stats', () => {
  it('renders rows: title/description/type/rating/status/priority/date', async () => {
    render(<FeedbackManagementPanel />)
    expect(await screen.findByText('Export crashes')).toBeTruthy()
    expect(screen.getByText('Crash on CSV export')).toBeTruthy()
    expect(screen.getAllByText('bug').length).toBeGreaterThan(0)
    expect(screen.getByText('Love it')).toBeTruthy()
    expect(screen.getAllByText('resolved').length).toBeGreaterThan(0)
    expect(screen.getAllByText('high').length).toBeGreaterThan(0)
    expect(screen.getByText('5')).toBeTruthy()
    // initial fetch carries default sort/page params
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toContain('/api/feedback?')
    expect(url).toContain('page=1'); expect(url).toContain('per_page=20')
    expect(url).toContain('sort_by=created_at'); expect(url).toContain('sort_order=desc')
  })

  it('renders stat cards with derived values (average_rating toFixed(1))', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    expect(screen.getByText('总反馈数')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('平均评分')).toBeTruthy()
    expect(screen.getByText('4.3')).toBeTruthy() // 4.26 → 4.3
    expect(screen.getByText('待处理')).toBeTruthy(); expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByText('已解决')).toBeTruthy(); expect(screen.getByText('29')).toBeTruthy()
  })

  it('stats=null hides stat cards but list still renders', async () => {
    installFetch(() => listRes([fb()], null))
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    expect(screen.queryByText('总反馈数')).toBeNull()
    expect(screen.queryByText('平均评分')).toBeNull()
  })

  it('loading spinner shown while first fetch pending', () => {
    installFetch(() => new Promise(() => {}))
    const { container } = render(<FeedbackManagementPanel />)
    expect(container.querySelector('.animate-spin')).toBeTruthy()
  })

  it('empty feedback list: headers render, no rows, no crash', async () => {
    installFetch(() => listRes([]))
    render(<FeedbackManagementPanel />)
    await waitFor(() => expect(screen.getByPlaceholderText('标题或描述...')).toBeTruthy())
    expect(screen.queryByText('Export crashes')).toBeNull()
    expect(document.querySelectorAll('tbody tr').length).toBe(0)
  })

  it('fetch rejects: no error UI in source — spinner stops, filters visible, empty table', async () => {
    installFetch(() => Promise.reject(new Error('network down')))
    const { container } = render(<FeedbackManagementPanel />)
    await waitFor(() => expect(screen.getByPlaceholderText('标题或描述...')).toBeTruthy())
    expect(container.querySelector('.animate-spin')).toBeNull()
    expect(document.querySelectorAll('tbody tr').length).toBe(0)
  })

  it('success=false payload leaves list empty (no error surfaced)', async () => {
    installFetch(() => ({ ok: true, json: async () => ({ success: false }) }))
    render(<FeedbackManagementPanel />)
    await waitFor(() => expect(screen.getByPlaceholderText('标题或描述...')).toBeTruthy())
    expect(document.querySelectorAll('tbody tr').length).toBe(0)
  })
})

describe('T747 FeedbackManagementPanel filters (real param derivation)', () => {
  it('search input refetches with search param + page reset to 1', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fetchMock.mockClear()
    fireEvent.change(screen.getByPlaceholderText('标题或描述...'), { target: { value: 'crash' } })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c: any[]) => String(c[0]))
      expect(urls.some(u => u.includes('search=crash'))).toBe(true)
      expect(urls.some(u => u.includes('page=1'))).toBe(true)
    })
  })

  it('status select sends status param; empty option sends no status key value', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    const selects = screen.getAllByRole('combobox') // type, status, priority
    fireEvent.change(selects[1], { target: { value: 'resolved' } })
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any[]) => String(c[0]).includes('status=resolved'))).toBe(true))
    fetchMock.mockClear()
    fireEvent.change(selects[1], { target: { value: '' } })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0))
    const last = String(fetchMock.mock.calls.at(-1)![0])
    expect(last).not.toContain('status=resolved')
  })

  it('type and priority selects send their params', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'bug' } })
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any[]) => String(c[0]).includes('type=bug'))).toBe(true))
    fireEvent.change(selects[2], { target: { value: 'urgent' } })
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any[]) => String(c[0]).includes('priority=urgent'))).toBe(true))
  })

  it('filter dropdowns list the real enum values', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    const selects = screen.getAllByRole('combobox')
    expect([...selects[1].querySelectorAll('option')].map(o => (o as HTMLOptionElement).value))
      .toEqual(['', 'pending', 'reviewed', 'approved', 'rejected', 'resolved'])
    expect([...selects[2].querySelectorAll('option')].map(o => (o as HTMLOptionElement).value))
      .toEqual(['', 'low', 'medium', 'high', 'urgent'])
    expect([...selects[0].querySelectorAll('option')].map(o => (o as HTMLOptionElement).value))
      .toContain('compliment')
  })
})

describe('T747 FeedbackManagementPanel detail modal & mutations', () => {
  it('row click opens detail: user initial, email, stars, notes', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('反馈详情')).toBeTruthy()
    expect(within(dialog).getByText('用户ID: alice')).toBeTruthy()
    expect(within(dialog).getByText('A')).toBeTruthy()
    expect(within(dialog).getByText('alice@example.com')).toBeTruthy()
    expect(within(dialog).getByText('⭐⭐⭐⭐')).toBeTruthy() // rating 4 stars
    expect((within(dialog).getByPlaceholderText('添加管理员备注...') as HTMLTextAreaElement).value).toBe('existing note')
  })

  it('detail without email renders no email line (optional branch)', async () => {
    installFetch((url, opts) => (opts?.method ? okRes(fb2) : listRes([fb2])))
    render(<FeedbackManagementPanel />)
    fireEvent.click(await screen.findByText('Love it'))
    // eslint-disable-next-line
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('用户ID: bob')).toBeTruthy()
    expect(within(dialog).queryByText(/@/)).toBeNull()
  })

  it('status select in modal PATCHes {status} then refetches list', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    const modalSelects = within(dialog).getAllByRole('combobox') // status, priority
    fetchMock.mockClear()
    fireEvent.change(modalSelects[0], { target: { value: 'resolved' } })
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find((c: any[]) => c[1]?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(String(patch![0])).toContain('/api/feedback/f1')
      expect(JSON.parse(patch![1].body)).toEqual({ status: 'resolved' })
    })
    // success path refreshes the list (GET /api/feedback?…)
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any[]) => String(c[0]).includes('/api/feedback?'))).toBe(true))
  })

  it('priority select in modal PATCHes {priority}', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getAllByRole('combobox')[1], { target: { value: 'urgent' } })
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find((c: any[]) => c[1]?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(JSON.parse(patch![1].body)).toEqual({ priority: 'urgent' })
    })
  })

  it('save admin notes PATCHes {admin_notes} from edited textarea', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByPlaceholderText('添加管理员备注...'), { target: { value: 'handled today' } })
    fireEvent.click(within(dialog).getByText('保存备注'))
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find((c: any[]) => c[1]?.method === 'PATCH')
      expect(JSON.parse(patch![1].body)).toEqual({ admin_notes: 'handled today' })
    })
  })

  it('PATCH failure alerts 更新失败', async () => {
    installFetch((url, opts) => {
      if (opts?.method === 'PATCH') return Promise.reject(new Error('patch boom'))
      return listRes()
    })
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getAllByRole('combobox')[0], { target: { value: 'approved' } })
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('更新失败'))
  })

  it('close button (aria-label) and footer 关闭 dismiss the modal', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialogEl = await screen.findByRole('dialog')
    fireEvent.click(dialogEl.querySelector('button')!) // header close (first button in dialog)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('关闭'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('row 删除 with confirm=true DELETEs and removes row locally', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getAllByText('删除')[0])
    await waitFor(() => {
      const del = fetchMock.mock.calls.find((c: any[]) => c[1]?.method === 'DELETE')
      expect(del).toBeTruthy(); expect(String(del![0])).toContain('/api/feedback/f1')
    })
    await waitFor(() => expect(screen.queryByText('Export crashes')).toBeNull())
    expect(screen.getByText('Love it')).toBeTruthy()
    expect(window.confirm).toHaveBeenCalledWith('确定要删除这条反馈吗？')
  })

  it('row 删除 with confirm=false sends no DELETE', async () => {
    vi.spyOn(window, 'confirm').mockImplementation(() => false)
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getAllByText('删除')[0])
    expect(fetchMock.mock.calls.some((c: any[]) => c[1]?.method === 'DELETE')).toBe(false)
    expect(screen.getByText('Export crashes')).toBeTruthy()
  })

  it('modal 删除 button DELETEs and closes modal for selected feedback', async () => {
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getByText('Export crashes'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('删除'))
    await waitFor(() => expect(fetchMock.mock.calls.some((c: any[]) => c[1]?.method === 'DELETE')).toBe(true))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.queryByText('Export crashes')).toBeNull())
  })

  it('DELETE failure alerts 删除失败 and keeps row', async () => {
    installFetch((url, opts) => {
      if (opts?.method === 'DELETE') return Promise.reject(new Error('del boom'))
      return listRes()
    })
    render(<FeedbackManagementPanel />)
    await screen.findByText('Export crashes')
    fireEvent.click(screen.getAllByText('删除')[0])
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('删除失败'))
    expect(screen.getByText('Export crashes')).toBeTruthy()
  })
})
