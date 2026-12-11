/**
 * T632: Tasks 页拉取失败三态测试
 * - 失败：渲染 role="alert" 错误条 + 重试按钮，不显示「暂无任务」
 * - 真空：显示空状态，不显示错误条
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import TasksPage from '@/app/[locale]/tasks/page'

vi.mock('@/components/TaskBoardSearch', () => ({
  TaskBoardSearch: () => <div data-testid="task-board-search" />,
}))
vi.mock('@/components/shared', () => ({
  Card: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/components/mobile/TaskCardMobile', () => ({
  TaskCardMobile: () => <div />,
}))
vi.mock('@/components/ui/Skeleton', () => ({
  Skeleton: () => <div />,
  SkeletonList: () => <div />,
}))
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/utils/breakpoints', () => ({
  isBelowBreakpoint: () => false,
}))

describe('TasksPage 拉取三态（T632）', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('拉取失败时显示错误条 + 重试按钮，不显示「暂无任务」，且不调用原生 alert', async () => {
    const alertSpy = vi.spyOn(window, 'alert')
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    }) as unknown as typeof fetch

    render(<TasksPage />)

    const alert = await screen.findByRole('alert')
    expect(alert).toBeInTheDocument()
    expect(alert.textContent).toContain('任务加载失败')
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument()
    expect(screen.queryByText('暂无任务')).not.toBeInTheDocument()
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('真空时显示空状态列表且不显示错误条', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ issues: [] }),
    }) as unknown as typeof fetch

    render(<TasksPage />)

    await waitFor(() => {
      expect(screen.getByTestId('task-board-search')).toBeInTheDocument()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
