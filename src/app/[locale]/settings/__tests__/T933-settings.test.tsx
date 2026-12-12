import { act, cleanup, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import SettingsPage from '../page'

vi.mock('@/components/DataExportPanel', () => ({ DataExportPanel: () => <div data-testid="data-export-panel-mock" /> }))
vi.mock('@/components/BackupList', () => ({ BackupList: () => <div data-testid="backup-list-mock" /> }))

async function renderLoadedSettingsPage() {
  render(<SettingsPage />)
  // 页面以 500ms setTimeout 结束 loading skeleton；必须在 act 内推进假计时器。
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
}

describe('T933 Settings Page Tests', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('renders successfully', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  })

  it('shows loading state initially', async () => {
    render(<SettingsPage />)
    // 当前实现没有 progressbar：loading 阶段是 Skeleton 占位（无可访问角色、无 animate-pulse 类）。
    expect(screen.queryByRole('heading', { name: 'Settings' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('data-export-panel-mock')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('Export Tips')
  })

  it('renders DataExportPanel component', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByTestId('data-export-panel-mock')).toBeInTheDocument()
  })

  it('renders BackupList component', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByTestId('backup-list-mock')).toBeInTheDocument()
  })

  it('shows export tips section', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByText(/Export Tips/)).toBeInTheDocument()
    expect(screen.getByText(/JSON format preserves all data and structure/)).toBeInTheDocument()
    expect(screen.getByText(/CSV format is ideal for spreadsheets/)).toBeInTheDocument()
  })

  it('shows backup importance notes', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByText(/Important Notes/)).toBeInTheDocument()
    expect(screen.getByText(/Backups are stored on the server/)).toBeInTheDocument()
    expect(screen.getByText(/Download backups for safe local storage/)).toBeInTheDocument()
  })

  it('has correct page heading', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  })

  it('has correct paragraph text', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByText('Manage your data exports, backups, and platform settings')).toBeInTheDocument()
  })

  it('grid layout shows two columns', async () => {
    await renderLoadedSettingsPage()
    // 当前实现没有 role="region"：布局容器是普通 div，用类名锁定 lg:grid-cols-2 现行结构。
    const grid = document.querySelector('.lg\\:grid-cols-2')
    expect(grid).not.toBeNull()
    expect(grid?.className).toContain('grid-cols-1')
  })

  it('has DataExportPanel and BackupList side by side', async () => {
    await renderLoadedSettingsPage()
    expect(screen.getByTestId('data-export-panel-mock')).toBeInTheDocument()
    expect(screen.getByTestId('backup-list-mock')).toBeInTheDocument()
  })
})
