'use client'

/**
 * 任务看板页面
 * 显示 GitHub Issues 作为任务看板，支持列表和看板两种视图模式
 * 移动端自动切换到卡片视图
 */

export const dynamic = 'force-dynamic'

import { useEffect, useState, useMemo, useCallback } from 'react'
import { TaskBoardSearch } from '@/components/TaskBoardSearch'
import { Card } from '@/components/shared'
import { TaskCardMobile } from '@/components/mobile/TaskCardMobile'
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton'
import type { GitHubIssue } from '@/types'
import { logger } from '@/lib/logger'
import { isBelowBreakpoint } from '@/lib/utils/breakpoints'
import { toast } from '@/stores/uiStore'
import Image from 'next/image'

type ViewMode = 'list' | 'kanban' | 'mobile'

export default function TasksPage() {
  const [issues, setIssues] = useState<GitHubIssue[]>([])
  const [loading, setLoading] = useState(true)
  // T632: 拉取失败三态——loadError 非空时渲染错误条（role="alert"）+ 重试，
  // 与真空（空状态）、加载中（skeleton）区分，不再静默回退到「暂无任务」。
  const [loadError, setLoadError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [isMobile, setIsMobile] = useState(false)
  // T632: 替代原生 prompt()/confirm() 的页内对话框状态。
  const [assignTarget, setAssignTarget] = useState<GitHubIssue | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GitHubIssue | null>(null)

  // Detect mobile screen size (using unified breakpoints)
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(isBelowBreakpoint('md'))
    }

    checkMobile()
    window.addEventListener('resize', checkMobile)

    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  // Auto-switch to mobile view on small screens
  useEffect(() => {
    if (isMobile && viewMode === 'kanban') {
      queueMicrotask(() => setViewMode('mobile'))
    } else if (!isMobile && viewMode === 'mobile') {
      queueMicrotask(() => setViewMode('list'))
    }
  }, [isMobile, viewMode])

  // T632: 抽为可复用拉取函数，支持错误条「重试」与操作后本地刷新（不再整页 reload）。
  // silent=true 时不切 skeleton（操作成功后的静默刷新）。
  const fetchIssues = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setLoading(true)
    try {
      const res = await fetch('/api/github/issues')
      if (!res.ok) {
        // 保留 401/403 等原语义：原代码对非 2xx 静默保持空列表；现显式呈现失败态。
        throw new Error(`Failed to fetch issues (HTTP ${res.status})`)
      }
      const data = await res.json()
      setIssues(data.issues || [])
      setLoadError(null)
    } catch (e) {
      logger.error('Failed to fetch issues', e, { category: 'api' })
      setLoadError('任务加载失败，请重试。/ Failed to load tasks, please retry.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchIssues() // eslint-disable-line react-hooks/set-state-in-effect -- 挂载时拉取数据：fetchIssues 内部含 setState 属预期的数据获取模式，规则误报此调用点
  }, [fetchIssues])

  // 统计信息
  const stats = {
    total: issues.length,
    open: issues.filter(i => i.state === 'open').length,
    closed: issues.filter(i => i.state === 'closed').length,
    progress:
      issues.length > 0
        ? Math.round((issues.filter(i => i.state === 'closed').length / issues.length) * 100)
        : 0,
  }

  // Task handlers —— T632：原生 alert/prompt/confirm 全部移除；
  // 通知走仓内现成 toast（uiStore），指派/删除输入走页内对话框，刷新走本地状态（fetchIssues silent）。

  /** 本地状态刷新：优先局部更新对应 issue，失败/无命中时静默重新拉取。 */
  const refreshIssue = useCallback(
    (number: number, patch?: Partial<GitHubIssue>) => {
      if (patch) {
        setIssues(prev => prev.map(i => (i.number === number ? { ...i, ...patch } : i)))
      }
      void fetchIssues({ silent: true })
    },
    [fetchIssues]
  )

  const handleComplete = async (issue: GitHubIssue) => {
    logger.info(`Complete task: ${issue.number}`, { category: 'user', issueNumber: issue.number })
    const nextState: GitHubIssue['state'] = issue.state === 'open' ? 'closed' : 'open'
    try {
      const response = await fetch(`/api/issues/${issue.number}/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: nextState }),
      })

      if (!response.ok) throw new Error('Failed to update task state')

      refreshIssue(issue.number, { state: nextState })
      toast.success('任务状态已更新 / Task state updated')
    } catch (error) {
      logger.error('Failed to update task state', { error, issueNumber: issue.number })
      toast.error('更新任务状态失败 / Failed to update task state')
    }
  }

  const handleAssign = (issue: GitHubIssue) => {
    setAssignTarget(issue)
  }

  const submitAssign = async (assignee: string) => {
    const issue = assignTarget
    if (!issue) return
    setAssignTarget(null)
    logger.info(`Assign task: ${issue.number}`, { category: 'user', issueNumber: issue.number })
    try {
      const response = await fetch(`/api/issues/${issue.number}/assignees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignees: [assignee] }),
      })

      if (!response.ok) throw new Error('Failed to assign task')

      refreshIssue(issue.number)
      toast.success('已指派任务 / Task assigned')
    } catch (error) {
      logger.error('Failed to assign task', { error, issueNumber: issue.number })
      toast.error('指派失败 / Failed to assign task')
    }
  }

  const handleArchive = async (issue: GitHubIssue) => {
    logger.info(`Archive task: ${issue.number}`, { category: 'user', issueNumber: issue.number })
    try {
      // Archiving is implemented as closing with an "archived" label
      const response = await fetch(`/api/issues/${issue.number}/labels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ labels: ['archived'] }),
      })

      if (!response.ok) throw new Error('Failed to archive task')

      refreshIssue(issue.number)
      toast.success('已归档任务 / Task archived')
    } catch (error) {
      logger.error('Failed to archive task', { error, issueNumber: issue.number })
      toast.error('归档失败 / Failed to archive task')
    }
  }

  const handleDelete = (issue: GitHubIssue) => {
    setDeleteTarget(issue)
  }

  const submitDelete = async () => {
    const issue = deleteTarget
    if (!issue) return
    setDeleteTarget(null)
    logger.info(`Delete task: ${issue.number}`, { category: 'user', issueNumber: issue.number })
    try {
      const response = await fetch(`/api/issues/${issue.number}`, {
        method: 'DELETE',
      })

      if (!response.ok) throw new Error('Failed to delete task')

      setIssues(prev => prev.filter(i => i.number !== issue.number))
      void fetchIssues({ silent: true })
      toast.success('已删除任务 / Task deleted')
    } catch (error) {
      logger.error('Failed to delete task', { error, issueNumber: issue.number })
      toast.error('删除失败 / Failed to delete task')
    }
  }

  if (loading) {
    return (
      <div className="container mx-auto px-4 py-6" aria-busy="true">
        <span className="sr-only">任务加载中… Loading tasks…</span>
        {/* 页面头部 skeleton */}
        <div className="mb-6">
          <div className="mb-2 flex items-center justify-between gap-4">
            <Skeleton variant="text" className="h-8 w-32" />
            <div className="flex items-center gap-2">
              <Skeleton variant="rounded" className="h-8 w-24" />
              <Skeleton variant="rounded" className="h-8 w-24" />
            </div>
          </div>
          <Skeleton variant="text" className="h-4 w-64" />
        </div>

        {/* 统计卡片 skeleton */}
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
              <Skeleton variant="text" className="mb-2 h-7 w-16" />
              <Skeleton variant="text" className="h-4 w-20" />
            </div>
          ))}
        </div>

        {/* 任务列表 skeleton */}
        <div className="space-y-4">
          {/* Filter tabs skeleton */}
          <div className="flex gap-2 pb-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} variant="rounded" className="h-9 w-20" />
            ))}
          </div>

          {/* Task cards skeleton */}
          <SkeletonList items={5} hasAvatar />
        </div>
      </div>
    )
  }

  return (
    <main className="container mx-auto px-4 py-6">
      {/* 页面头部 */}
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between gap-4">
          <h1 className="flex items-center gap-2 text-2xl font-bold text-zinc-900 md:text-3xl dark:text-white">
            <span aria-hidden="true">📋</span>
            <span className="hidden sm:inline">任务看板</span>
            <span className="sm:hidden">任务</span>
          </h1>
          <div className="flex flex-shrink-0 items-center gap-2">
            {/* 视图切换按钮 - Desktop only */}
            {!isMobile && (
              <div role="group" aria-label="视图切换 / View mode" className="flex items-center rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
                <button
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  aria-label="列表视图 / List view"
                  onClick={() => setViewMode('list')}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${
                    viewMode === 'list'
                      ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                  }`}
                  title="列表视图"
                >
                  📄 列表
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'kanban'}
                  aria-label="看板视图 / Kanban view"
                  onClick={() => setViewMode('kanban')}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${
                    viewMode === 'kanban'
                      ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                  }`}
                  title="看板视图"
                >
                  📊 看板
                </button>
              </div>
            )}
          </div>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          管理和追踪 GitHub Issues，支持搜索、过滤和排序
        </p>
      </div>

      {/* T632: 加载失败错误条（真空/无数据时不显示，见下方空状态） */}
      {loadError && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20"
        >
          <p className="flex-1 text-sm text-red-700 dark:text-red-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchIssues()}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-700 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none"
          >
            重试 / Retry
          </button>
        </div>
      )}

      {/* 统计卡片 */}
      {issues.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          <Card hover className="!p-4">
            <div className="text-xl font-bold text-zinc-900 md:text-2xl dark:text-white">
              {stats.total}
            </div>
            <div className="text-xs text-zinc-600 md:text-sm dark:text-zinc-400">全部任务</div>
          </Card>
          <Card hover className="!p-4">
            <div className="text-xl font-bold text-green-600 md:text-2xl dark:text-green-400">
              {stats.open}
            </div>
            <div className="text-xs text-zinc-600 md:text-sm dark:text-zinc-400">进行中</div>
          </Card>
          <Card hover className="!p-4">
            <div className="text-xl font-bold text-zinc-600 md:text-2xl dark:text-zinc-400">
              {stats.closed}
            </div>
            <div className="text-xs text-zinc-600 md:text-sm dark:text-zinc-400">已完成</div>
          </Card>
          <Card hover className="!p-4">
            <div className="text-xl font-bold text-cyan-600 md:text-2xl dark:text-cyan-400">
              {stats.progress}%
            </div>
            <div className="text-xs text-zinc-600 md:text-sm dark:text-zinc-400">完成率</div>
          </Card>
        </div>
      )}

      {/* 任务看板：加载失败时不渲染空状态，避免与真空混淆 */}
      {!loadError &&
        (viewMode === 'mobile' ? (
          <MobileView
            issues={issues}
            onComplete={handleComplete}
            onAssign={handleAssign}
            onArchive={handleArchive}
            onDelete={handleDelete}
          />
        ) : viewMode === 'list' ? (
          <TaskBoardSearch issues={issues} defaultStatus="all" showStats={false} />
        ) : (
          <KanbanView issues={issues} />
        ))}

      {/* T632: 页内对话框（替代原生 prompt/confirm） */}
      <AssignDialog
        issue={assignTarget}
        onCancel={() => setAssignTarget(null)}
        onSubmit={assignee => void submitAssign(assignee)}
      />
      <ConfirmDeleteDialog
        issue={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void submitDelete()}
      />
    </main>
  )
}

// ============================================================================
// T632: 页内对话框（替代原生 prompt/confirm）
// 仓内 uiStore 的 openModal 无渲染宿主、Modal 组件未导出，故用页内受控对话框实现。
// ============================================================================

function AssignDialog({
  issue,
  onCancel,
  onSubmit,
}: {
  issue: GitHubIssue | null
  onCancel: () => void
  onSubmit: (assignee: string) => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  // 每次打开时清空输入（受控对话框打开即重置：setter 仅在 issue 由 null→对象切换时执行，
  // 属与外部打开事件同步而非渲染派生；改写为派生 state 需透传 resetKey，回归风险更高，故局部压制。）
  useEffect(() => {
    if (issue) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 见上：打开事件驱动的重置，非渲染派生 state
      setValue('')
      setError(null)
    }
  }, [issue])

  // T637: Esc 关闭对话框（与 T634 组件层 Modal 的 Esc 模式一致）
  useEffect(() => {
    if (!issue) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [issue, onCancel])

  if (!issue) return null

  const inputId = 'task-assign-username'
  const errorId = 'task-assign-error'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-assign-title"
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-zinc-900"
        onClick={e => e.stopPropagation()}
      >
        <h2 id="task-assign-title" className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
          指派任务 #{issue.number} / Assign task #{issue.number}
        </h2>
        <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
          输入 GitHub 用户名 / Enter GitHub username
        </p>
        <form
          onSubmit={e => {
            e.preventDefault()
            const trimmed = value.trim()
            if (!trimmed) {
              setError('请输入用户名 / Username is required')
              return
            }
            onSubmit(trimmed)
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            GitHub 用户名 / GitHub username
          </label>
          <input
            id={inputId}
            type="text"
            value={value}
            onChange={e => {
              setValue(e.target.value)
              if (error) setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            autoFocus
            className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
          />
          {error && (
            <p id={errorId} role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              取消 / Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none"
            >
              确定 / Confirm
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function ConfirmDeleteDialog({
  issue,
  onCancel,
  onConfirm,
}: {
  issue: GitHubIssue | null
  onCancel: () => void
  onConfirm: () => void
}) {
  // T637: Esc 关闭对话框（与 T634 组件层 Modal 的 Esc 模式一致）
  useEffect(() => {
    if (!issue) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [issue, onCancel])

  if (!issue) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="task-delete-title"
        aria-describedby="task-delete-desc"
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-zinc-900"
        onClick={e => e.stopPropagation()}
      >
        <h2 id="task-delete-title" className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
          删除任务 #{issue.number} / Delete task #{issue.number}
        </h2>
        <p id="task-delete-desc" className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
          确定要删除该任务吗？此操作不可撤销。/ Are you sure you want to delete this task? This cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            取消 / Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none"
          >
            删除 / Delete
          </button>
        </div>
      </div>
    </div>
  )
}

// ============================================================================
// 移动端卡片视图组件
// ============================================================================

interface MobileViewProps {
  issues: GitHubIssue[]
  onComplete: (issue: GitHubIssue) => void
  onAssign: (issue: GitHubIssue) => void
  onArchive: (issue: GitHubIssue) => void
  onDelete: (issue: GitHubIssue) => void
}

function MobileView({ issues, onComplete, onAssign, onArchive, onDelete }: MobileViewProps) {
  // Sort issues: open first, then by updated date
  const sortedIssues = useMemo(() => {
    return [...issues].sort((a, b) => {
      if (a.state !== b.state) {
        return a.state === 'open' ? -1 : 1
      }
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    })
  }, [issues])

  return (
    <div className="pb-safe space-y-3">
      {/* Filter tabs */}
      <div className="hide-scrollbar flex gap-2 overflow-x-auto pb-2">
        <button
          type="button"
          aria-pressed="true"
          aria-label="全部任务 / All tasks"
          className="rounded-full bg-cyan-100 px-4 py-2 text-sm font-medium whitespace-nowrap text-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-cyan-900/30 dark:text-cyan-300"
        >
          全部 ({issues.length})
        </button>
        <button
          type="button"
          aria-pressed="false"
          aria-label="进行中任务 / Open tasks"
          className="rounded-full bg-zinc-100 px-4 py-2 text-sm font-medium whitespace-nowrap text-zinc-700 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-zinc-800 dark:text-zinc-300"
        >
          进行中 ({sortedIssues.filter(i => i.state === 'open').length})
        </button>
        <button
          type="button"
          aria-pressed="false"
          aria-label="已完成任务 / Closed tasks"
          className="rounded-full bg-zinc-100 px-4 py-2 text-sm font-medium whitespace-nowrap text-zinc-700 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none dark:bg-zinc-800 dark:text-zinc-300"
        >
          已完成 ({sortedIssues.filter(i => i.state === 'closed').length})
        </button>
      </div>

      {/* Task cards */}
      <div className="space-y-3">
        {sortedIssues.map(issue => (
          <TaskCardMobile
            key={issue.number}
            issue={issue}
            onComplete={onComplete}
            onAssign={onAssign}
            onArchive={onArchive}
            onDelete={onDelete}
          />
        ))}

        {sortedIssues.length === 0 && (
          <div className="py-12 text-center">
            <div aria-hidden="true" className="mb-4 text-4xl">📭</div>
            <p className="text-zinc-600 dark:text-zinc-400">暂无任务</p>
          </div>
        )}
      </div>

      {/* Swipe hint */}
      {sortedIssues.length > 0 && (
        <div className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-300">
          <div className="flex items-center justify-center gap-4">
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-lg">→</span> 滑动完成
            </span>
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-lg">←</span> 滑动归档
            </span>
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="text-lg">⎋</span> 长按菜单
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================================================
// 看板视图组件
// ============================================================================

interface KanbanViewProps {
  issues: GitHubIssue[]
}

function KanbanView({ issues }: KanbanViewProps) {
  const columns = [
    { id: 'open', title: '进行中', icon: '🟢', color: 'border-green-500' },
    { id: 'closed', title: '已完成', icon: '✅', color: 'border-zinc-500' },
  ] as const

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      {columns.map(column => {
        const columnIssues = issues.filter(issue => issue.state === column.id)

        return (
          <div
            key={column.id}
            className={`rounded-2xl border-t-4 bg-zinc-50 dark:bg-zinc-800/50 ${column.color}`}
          >
            <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-700">
              <h3 className="font-semibold text-zinc-900 dark:text-white">
                <span aria-hidden="true">{column.icon} </span>
                {column.title}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {columnIssues.length} 个任务
              </p>
            </div>
            <div className="max-h-[600px] space-y-3 overflow-y-auto p-4">
              {columnIssues.length === 0 ? (
                <div className="py-8 text-center text-zinc-500 dark:text-zinc-400">
                  <p aria-hidden="true" className="mb-2 text-2xl">📭</p>
                  <p className="text-sm">暂无任务</p>
                </div>
              ) : (
                columnIssues.map(issue => <KanbanCard key={issue.number} issue={issue} />)
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ============================================================================
// 看板卡片组件
// ============================================================================

interface KanbanCardProps {
  issue: GitHubIssue
}

function KanbanCard({ issue }: KanbanCardProps) {
  return (
    <div className="group cursor-pointer rounded-lg bg-white p-4 shadow-sm transition-shadow hover:shadow-md dark:bg-zinc-800">
      <a
        href={issue.html_url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${issue.title} (#${issue.number})`}
        className="block rounded-sm focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none"
      >
        <div className="mb-2 flex items-center gap-2">
          <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
            #{issue.number}
          </span>
        </div>
        <h4 className="mb-3 line-clamp-2 text-sm font-medium text-zinc-900 transition-colors group-hover:text-cyan-600 dark:text-white dark:group-hover:text-cyan-400">
          {issue.title}
        </h4>
        {issue.labels && issue.labels.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-1">
            {issue.labels.slice(0, 3).map((label, idx) => (
              <span
                key={idx}
                className="inline-flex items-center rounded px-2 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: `#${label.color}20`,
                  color: `#${label.color}`,
                }}
              >
                {label.name}
              </span>
            ))}
            {issue.labels.length > 3 && (
              <span className="text-xs text-zinc-600 dark:text-zinc-300">+{issue.labels.length - 3}</span>
            )}
          </div>
        )}
        {issue.assignee?.avatar_url && (
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="h-5 w-5 overflow-hidden rounded-full">
              <Image
                src={issue.assignee.avatar_url}
                alt={issue.assignee.login}
                width={20}
                height={20}
                sizes="20px"
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            </div>
            <span>{issue.assignee.login}</span>
          </div>
        )}
      </a>
    </div>
  )
}
