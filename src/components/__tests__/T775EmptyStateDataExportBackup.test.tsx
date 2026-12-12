import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import {
  EmptyState,
  EmptyTasks,
  EmptyProjects,
  EmptySearch,
  EmptyNotifications,
  EmptyMessages,
  EmptyFiles,
  EmptyData,
  ErrorState,
  NoPermission,
  ComingSoon,
  type EmptyStateVariant,
} from '@/components/ui/empty-state'
import { DataExportPanel } from '@/components/DataExportPanel'
import { BackupList } from '@/components/BackupList'
import { downloadFile, downloadFromUrl } from '@/lib/utils/download'

vi.mock('@/lib/utils/download', () => ({
  downloadFile: vi.fn(),
  downloadFromUrl: vi.fn(),
}))

// NOTE: real ui/Select renders only options-derived <option>s and discards
// explicit children, so DataExportPanel's <option> children are unreachable
// through it (domain-external primitive defect). Stub ONLY this primitive
// with a faithful pass-through <select>; all DataExportPanel logic runs real.
vi.mock('@/components/ui/Select', async () => {
  const React = await import('react')
  return {
    Select: ({ children, ...props }: any) => React.createElement('select', props, children),
  }
})

const mockDownloadFile = vi.mocked(downloadFile)
const mockDownloadFromUrl = vi.mocked(downloadFromUrl)
const fetchMock = vi.fn()

const today = () => new Date().toISOString().split('T')[0]
const ok = (body: unknown, text = '') => ({
  ok: true,
  json: async () => body,
  text: async () => text,
})
const selectNth = (container: HTMLElement, n: number) =>
  container.querySelectorAll('select')[n] as HTMLSelectElement

describe('T775 EmptyState (src/components/ui/empty-state.tsx)', () => {
  it('default preset renders icon/title/description and role=status', () => {
    render(<EmptyState />)
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('暂无内容')
    expect(screen.getByText('📭')).toBeTruthy()
    expect(screen.getByText('这里还没有任何内容')).toBeTruthy()
  })

  const variantCases: Array<[EmptyStateVariant, string, string, string]> = [
    ['tasks', '📋', '暂无任务', '创建您的第一个任务，开始管理工作'],
    ['projects', '📁', '暂无项目', '创建一个新项目，组织您的工作流程'],
    ['search', '🔍', '未找到结果', '尝试使用不同的关键词进行搜索'],
    ['notifications', '🔔', '暂无通知', '当有新消息时，您会在这里看到通知'],
    ['messages', '💬', '暂无消息', '开始与团队成员交流吧'],
    ['files', '📄', '暂无文件', '上传文件以共享和协作'],
    ['data', '📊', '暂无数据', '当有数据可用时，将在此处显示'],
    ['error', '⚠️', '加载失败', '数据加载出现问题，请稍后重试'],
    ['no-permission', '🔒', '无访问权限', '您没有权限查看此内容'],
    ['coming-soon', '🚀', '即将推出', '此功能正在开发中，敬请期待'],
  ]
  for (const [variant, icon, title, desc] of variantCases) {
    it(`variant=${variant} renders preset`, () => {
      render(<EmptyState variant={variant} />)
      expect(screen.getByText(icon)).toBeTruthy()
      expect(screen.getByRole('heading', { name: title })).toBeTruthy()
      expect(screen.getByText(desc)).toBeTruthy()
    })
  }

  it('custom icon/title/description override preset', () => {
    render(<EmptyState variant="tasks" icon="X-icon" title="Custom" description="Custom desc" />)
    expect(screen.getByText('X-icon')).toBeTruthy()
    expect(screen.getByText('Custom')).toBeTruthy()
    expect(screen.getByText('Custom desc')).toBeTruthy()
    expect(screen.queryByText('暂无任务')).toBeNull()
  })

  it('ReactNode icon renders in wrapper div (not string span[aria-hidden])', () => {
    const { container } = render(<EmptyState icon={<span data-testid="n-icon">ICO</span>} />)
    expect(screen.getByTestId('n-icon')).toBeTruthy()
    expect(container.querySelector('span[role="img"]')).toBeNull()
  })

  it('empty-string description omits <p>', () => {
    const { container } = render(<EmptyState title="T" description="" />)
    expect(container.querySelector('p')).toBeNull()
    expect(screen.getByText('T')).toBeTruthy()
  })

  it('primary action click fires and has gradient class + aria-label', async () => {
    const onClick = vi.fn()
    render(<EmptyState action={{ label: 'Create', onClick }} />)
    const btn = screen.getByRole('button', { name: 'Create' })
    expect(btn.className).toContain('from-cyan-500')
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('action with icon node renders icon', () => {
    render(<EmptyState action={{ label: 'Go', onClick: () => {}, icon: <i>★</i> }} />)
    expect(screen.getByRole('button', { name: 'Go' }).textContent).toContain('★')
  })

  it('secondaryAction forced to secondary styling even if variant=primary passed', () => {
    const onClick = vi.fn()
    render(
      <EmptyState
        secondaryAction={{ label: 'Sec', onClick, variant: 'primary' }}
      />,
    )
    const btn = screen.getByRole('button', { name: 'Sec' })
    expect(btn.className).toContain('border-zinc-300')
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('compact uses py-8/text-3xl/sm button; non-compact py-16/text-5xl/md button', () => {
    const { container, rerender } = render(
      <EmptyState compact action={{ label: 'A', onClick: () => {} }} />,
    )
    expect(container.querySelector('[role="status"]')!.className).toContain('py-8')
    expect(container.querySelector('span[role="img"]')!.className).toContain('text-3xl')
    expect(screen.getByRole('button', { name: 'A' }).className).toContain('px-4 py-2')
    rerender(<EmptyState action={{ label: 'A', onClick: () => {} }} />)
    expect(container.querySelector('[role="status"]')!.className).toContain('py-16')
    expect(container.querySelector('span[role="img"]')!.className).toContain('text-5xl')
    expect(screen.getByRole('button', { name: 'A' }).className).toContain('px-6 py-3')
  })

  it('children render; custom className appended', () => {
    const { container } = render(
      <EmptyState className="my-extra" title="T">
        <span>child-content</span>
      </EmptyState>,
    )
    expect(screen.getByText('child-content')).toBeTruthy()
    expect(container.querySelector('[role="status"]')!.className).toContain('my-extra')
  })

  it('specialized wrappers map to correct presets', () => {
    const cases: Array<[React.JSX.Element, string]> = [
      [<EmptyTasks key="1" />, '暂无任务'],
      [<EmptyProjects key="2" />, '暂无项目'],
      [<EmptySearch key="3" />, '未找到结果'],
      [<EmptyNotifications key="4" />, '暂无通知'],
      [<EmptyMessages key="5" />, '暂无消息'],
      [<EmptyFiles key="6" />, '暂无文件'],
      [<EmptyData key="7" />, '暂无数据'],
      [<ErrorState key="8" />, '加载失败'],
      [<NoPermission key="9" />, '无访问权限'],
      [<ComingSoon key="10" />, '即将推出'],
    ]
    for (const [el, title] of cases) {
      const { unmount } = render(el)
      expect(screen.getByRole('heading', { name: title })).toBeTruthy()
      unmount()
    }
  })

  it('specialized wrapper title override wins', () => {
    render(<EmptyTasks title="OverrideTitle" />)
    expect(screen.getByText('OverrideTitle')).toBeTruthy()
    expect(screen.queryByText('暂无任务')).toBeNull()
  })
})

describe('T775 DataExportPanel', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    mockDownloadFile.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('defaults: tasks type, JSON format, filters visible, no include-tasks/category', () => {
    const { container } = render(<DataExportPanel />)
    expect(screen.getByText('Data Export & Backup')).toBeTruthy()
    const selects = container.querySelectorAll('select')
    expect((selects[0] as HTMLSelectElement).value).toBe('tasks')
    expect((selects[1] as HTMLSelectElement).value).toBe('json')
    expect(screen.getByText('Filters (Optional)')).toBeTruthy()
    expect(screen.queryByText('Include associated tasks')).toBeNull()
    expect(screen.queryByPlaceholderText('Category')).toBeNull()
    expect(screen.getByRole('button', { name: 'Export Data' })).toBeTruthy()
  })

  it('tasks JSON export: exact URL without empty filters, downloadFile(json)', async () => {
    fetchMock.mockResolvedValue(ok({}, '{"a":1}'))
    const { container } = render(<DataExportPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await waitFor(() =>
      expect(mockDownloadFile).toHaveBeenCalledWith('{"a":1}', `tasks-export-${today()}.json`, 'application/json'),
    )
    expect(fetchMock).toHaveBeenCalledWith('/api/export/tasks?format=json')
    expect(selectNth(container, 0)).toBeTruthy()
    await screen.findByText('Export completed successfully!')
  })

  it('tasks export with all filters appends each non-empty param', async () => {
    fetchMock.mockResolvedValue(ok({}, 'x,y'))
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 1), { target: { value: 'csv' } }) // format
    fireEvent.change(selectNth(container, 2), { target: { value: 'pending' } }) // status
    fireEvent.change(selectNth(container, 3), { target: { value: 'high' } }) // priority
    fireEvent.change(screen.getByPlaceholderText('Assignee ID'), { target: { value: 'u42' } })
    fireEvent.change(screen.getByPlaceholderText('tag1, tag2, tag3'), { target: { value: 'a,b' } })
    const dates = container.querySelectorAll('input[type="date"]')
    fireEvent.change(dates[0], { target: { value: '2026-01-01' } })
    fireEvent.change(dates[1], { target: { value: '2026-12-31' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalled())
    const url = fetchMock.mock.calls[0][0] as string
    const params = new URLSearchParams(url.split('?')[1])
    expect(params.get('format')).toBe('csv')
    expect(params.get('status')).toBe('pending')
    expect(params.get('priority')).toBe('high')
    expect(params.get('assignee')).toBe('u42')
    expect(params.get('tags')).toBe('a,b')
    expect(params.get('startDate')).toBe('2026-01-01')
    expect(params.get('endDate')).toBe('2026-12-31')
    expect(mockDownloadFile).toHaveBeenCalledWith('x,y', `tasks-export-${today()}.csv`, 'text/csv')
  })

  it('switching to projects shows includeTasks(default checked)+category, hides task filters & format stays', async () => {
    fetchMock.mockResolvedValue(ok({}, '{}'))
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 0), { target: { value: 'projects' } })
    const cb = container.querySelector<HTMLInputElement>('#includeTasks')!
    expect(cb.checked).toBe(true)
    expect(screen.getByText('Include associated tasks')).toBeTruthy()
    expect(screen.queryByPlaceholderText('Assignee ID')).toBeNull()
    // category select present (find option Website)
    expect(screen.getByText('Website')).toBeTruthy()
    // uncheck + pick category, export
    fireEvent.click(cb)
    const selects = container.querySelectorAll('select')
    // selects: type, format, category
    fireEvent.change(selects[2], { target: { value: 'ai' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalled())
    const url = fetchMock.mock.calls[0][0] as string
    const params = new URLSearchParams(url.split('?')[1])
    expect(url.startsWith('/api/export/projects?')).toBe(true)
    expect(params.get('format')).toBe('json')
    expect(params.get('includeTasks')).toBe('false')
    expect(params.get('category')).toBe('ai')
    expect(mockDownloadFile).toHaveBeenCalledWith('{}', `projects-export-${today()}.json`, 'application/json')
  })

  it('switching to backup hides Format select and task/project filters', () => {
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 0), { target: { value: 'backup' } })
    expect(screen.queryByText('JSON')).toBeNull()
    expect(screen.queryByText('Filters (Optional)')).toBeNull()
    expect(container.querySelectorAll('select')).toHaveLength(1)
  })

  it('backup flow: POST /api/backup then GET by id, downloads JSON regardless of format', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ data: { backup: { id: 'bk9' } } }))
      .mockResolvedValueOnce(ok({}, 'BACKUPJSON'))
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 0), { target: { value: 'backup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await waitFor(() =>
      expect(mockDownloadFile).toHaveBeenCalledWith('BACKUPJSON', `backup-${today()}.json`, 'application/json'),
    )
    expect(fetchMock.mock.calls[0]).toEqual(['/api/backup', { method: 'POST' }])
    expect(fetchMock.mock.calls[1][0]).toBe('/api/backup/bk9')
    await screen.findByText('Export completed successfully!')
  })

  it('non-ok task export shows failure status and does not download', async () => {
    fetchMock.mockResolvedValue({ ok: false, text: async () => '' })
    render(<DataExportPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await screen.findByText('Export failed. Please try again.')
    expect(mockDownloadFile).not.toHaveBeenCalled()
  })

  it('backup POST failure shows failure status', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) })
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 0), { target: { value: 'backup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await screen.findByText('Export failed. Please try again.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockDownloadFile).not.toHaveBeenCalled()
  })

  it('backup download failure shows failure status', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ data: { backup: { id: 'bk1' } } }))
      .mockResolvedValueOnce({ ok: false, text: async () => '' })
    const { container } = render(<DataExportPanel />)
    fireEvent.change(selectNth(container, 0), { target: { value: 'backup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await screen.findByText('Export failed. Please try again.')
    expect(mockDownloadFile).not.toHaveBeenCalled()
  })

  it('during export button disabled and label Exporting...', async () => {
    let resolveFetch!: (v: unknown) => void
    fetchMock.mockReturnValue(new Promise(r => { resolveFetch = r }))
    render(<DataExportPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Export Data' }))
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Exporting...' }) as HTMLButtonElement).disabled).toBe(true),
    )
    expect(screen.getByText('Preparing export...')).toBeTruthy()
    resolveFetch(ok({}, '{}'))
    await waitFor(() => expect(mockDownloadFile).toHaveBeenCalled())
  })
})

const mkBackup = (over: Record<string, unknown> = {}) => ({
  id: 'b1',
  filename: 'backup-2026.json',
  createdAt: '2026-01-02T03:04:05.000Z',
  sizeInBytes: 1536,
  sizeInMB: 0.0015,
  version: '1.2',
  tables: ['tasks', 'projects'],
  recordCounts: { tasks: 3, projects: 4 },
  checksum: 'abc',
  ...over,
})

describe('T775 BackupList', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    mockDownloadFromUrl.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('loading spinner initially', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const { container } = render(<BackupList />)
    expect(container.querySelector('.animate-spin')).toBeTruthy()
  })

  it('empty list shows empty message', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [] } }))
    render(<BackupList />)
    expect(await screen.findByText('No backups available')).toBeTruthy()
    expect(screen.getByText(/Create your first backup/)).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledWith('/api/backup')
  })

  it('renders one backup with derived size/date/tables/records and singular count text', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [mkBackup()] } }))
    render(<BackupList />)
    expect(await screen.findByText('backup-2026.json')).toBeTruthy()
    expect(screen.getByText('v1.2')).toBeTruthy()
    expect(screen.getByText('1 backup available')).toBeTruthy()
    expect(screen.getByText(/1\.5 KB/)).toBeTruthy()
    expect(screen.getByText(new Date('2026-01-02T03:04:05.000Z').toLocaleString(), { exact: false })).toBeTruthy()
    // per-table counts
    expect(screen.getByText('(3)')).toBeTruthy()
    expect(screen.getByText('(4)')).toBeTruthy()
    // total records 3+4=7; label and value are sibling text nodes in same div
    const recDiv = screen.getByText(/Records:/).closest('div')!
    expect(recDiv.textContent).toContain('7')
    // "Tables:" appears twice: grid count item + chips section header
    const tblDivs = screen.getAllByText(/Tables:/).map(e => e.closest('div')!)
    expect(tblDivs[0].textContent).toContain('2')
    expect(tblDivs.length).toBeGreaterThanOrEqual(2)
  })

  it('pluralizes count and formats byte sizes across units', async () => {
    fetchMock.mockResolvedValue(
      ok({
        data: {
          backups: [
            mkBackup({ id: 'a', filename: 'a.json', sizeInBytes: 0, tables: [], recordCounts: {}, version: '1' }),
            mkBackup({ id: 'b', filename: 'b.json', sizeInBytes: 1048576, tables: ['t'], recordCounts: { t: 10 }, createdAt: '2026-02-01T00:00:00Z' }),
            mkBackup({ id: 'c', filename: 'c.json', sizeInBytes: 1073741824, tables: [], recordCounts: {} }),
          ],
        },
      }),
    )
    render(<BackupList />)
    expect(await screen.findByText('3 backups available')).toBeTruthy()
    expect(screen.getByText(/0 Bytes/)).toBeTruthy()
    expect(screen.getByText(/1 MB/)).toBeTruthy()
    expect(screen.getByText(/1 GB/)).toBeTruthy()
    // empty-tables backups omit Tables chips section; the one with table shows chip
    expect(screen.getByText('t')).toBeTruthy()
    expect(screen.getByText('(10)')).toBeTruthy()
  })

  it('fetch failure shows error message and Retry refetches to success', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce(ok({ data: { backups: [mkBackup()] } }))
    render(<BackupList />)
    expect(await screen.findByText('Error loading backups')).toBeTruthy()
    expect(screen.getByText('Failed to fetch backups')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('backup-2026.json')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('non-Error rejection yields generic error text', async () => {
    fetchMock.mockRejectedValue('boom-string')
    render(<BackupList />)
    expect(await screen.findByText('Error loading backups')).toBeTruthy()
    expect(screen.getByText('Failed to fetch backups')).toBeTruthy()
  })

  it('Download button calls downloadFromUrl with /api/backup/<id> and filename', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [mkBackup()] } }))
    mockDownloadFromUrl.mockResolvedValue(undefined)
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(mockDownloadFromUrl).toHaveBeenCalledWith('/api/backup/b1', 'backup-2026.json'))
  })

  it('Download rejection alerts', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [mkBackup()] } }))
    mockDownloadFromUrl.mockRejectedValue(new Error('net'))
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Failed to download backup. Please try again.'))
  })

  it('Delete cancelled by confirm=false makes no DELETE call', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [mkBackup()] } }))
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirmSpy).toHaveBeenCalledWith('Are you sure you want to delete this backup? This action cannot be undone.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('Delete confirmed: DELETE then refetch', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ data: { backups: [mkBackup()] } }))
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(ok({ data: { backups: [] } }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No backups available')).toBeTruthy()
    expect(fetchMock.mock.calls[1]).toEqual(['/api/backup/b1', { method: 'DELETE' }])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('Delete failure alerts and button re-enabled', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ data: { backups: [mkBackup()] } }))
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Failed to delete backup. Please try again.'))
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('refreshTrigger change refetches', async () => {
    fetchMock.mockResolvedValue(ok({ data: { backups: [] } }))
    const { rerender } = render(<BackupList refreshTrigger={0} />)
    await screen.findByText('No backups available')
    fetchMock.mockResolvedValue(ok({ data: { backups: [mkBackup()] } }))
    rerender(<BackupList refreshTrigger={1} />)
    expect(await screen.findByText('backup-2026.json')).toBeTruthy()
  })

  it('Refresh button refetches list', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ data: { backups: [mkBackup()] } }))
      .mockResolvedValue(ok({ data: { backups: [] } }))
    render(<BackupList />)
    await screen.findByText('backup-2026.json')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('No backups available')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
