/**
 * @fileoverview 通知中心组件
 * @description 展示通知列表，支持标记已读和清空功能。
 *
 * R301-A：接入 R300-C 的类型安全 API 客户端（`src/lib/notifications/api-client.ts`）。
 *
 * 两种模式：
 *
 * 1. **受控模式**（默认，props 传入 `notifications`）—— 纯展示组件，
 *    行为与 R300 之前完全一致（老测试全部保持绿）。
 * 2. **服务端模式**（不传 `notifications`）—— 组件自己从服务端拉取：
 *    - 首屏通过 `useNotificationsApi` 拉取列表；
 *    - 筛选（status / type / priority）与分页全部**走服务端参数**；
 *    - 标记已读 / 删除 / 批量操作都打到服务端，成功后回写列表。
 *
 * 约束：
 * - **组件层绝不传 `user_id`** —— 身份只走 cookie（api-client `credentials: 'include'`）。
 * - zustand store（`@/lib/notifications/store`）保留下来，用作**纯 UI 状态**
 *   （镜像列表 + 未读数），不删、不改其语义。
 */

'use client'

import React, { useState, useMemo, useCallback, useEffect } from 'react'
import { NotificationItem } from './NotificationItem'
import { NotificationBadge } from './NotificationBadge'
import { NotificationFilter } from './NotificationFilter'
import { useNotificationsApi } from './useNotificationsApi'
import { toUiNotifications } from './mapping'
import { buildMarkAllMessage } from './markAll'
import type { MarkAllMessage } from './markAll'
import { useNotificationStore } from '@/lib/notifications/store'
import { NotificationStatus } from '@/types/notifications'
import type { NotificationPriority, NotificationType } from '@/types/notifications'
import type { NotificationCenterProps } from './types'

/** 服务端模式下的每页条数。 */
const DEFAULT_PAGE_SIZE = 20

/** 状态筛选的可选项（与 `NotificationStatus` 对齐）。 */
const STATUS_OPTIONS: Array<{ value: NotificationStatus; label: string }> = [
  { value: NotificationStatus.UNREAD, label: '未读' },
  { value: NotificationStatus.READ, label: '已读' },
  { value: NotificationStatus.ARCHIVED, label: '已归档' },
]

/** 通知中心组件 */
export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  notifications,
  onMarkAsRead,
  onMarkAllAsRead,
  onClearAll,
  onDelete,
  showUnreadBadge = true,
  maxVisible = 10,
  className = '',
  pageSize = DEFAULT_PAGE_SIZE,
}) => {
  const [isOpen, setIsOpen] = useState(false)

  // --------------------------------------------------------------------------
  // 模式判定：不传 notifications → 服务端模式
  // --------------------------------------------------------------------------
  const live = notifications === undefined

  // --------------------------------------------------------------------------
  // 服务端模式的数据层
  // --------------------------------------------------------------------------
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState<NotificationStatus | undefined>(undefined)
  const [typeFilter, setTypeFilter] = useState<NotificationType | undefined>(undefined)
  const [priorityFilter, setPriorityFilter] = useState<NotificationPriority | undefined>(undefined)
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  const {
    notifications: serverNotifications,
    meta,
    loading,
    error,
    load,
    markAsRead,
    remove,
    bulkAction,
    markAllAsRead,
  } = useNotificationsApi({
    autoLoad: live,
    params: { page: 1, per_page: pageSize },
  })

  /** 「全部已读」的结果提示（R303-B）。 */
  const [markAllNotice, setMarkAllNotice] = useState<MarkAllMessage | null>(null)

  // zustand store —— 纯 UI 状态：镜像列表与未读数（不改 store 语义）
  const storeNotifications = useNotificationStore(state => state.notifications)
  const storeUnreadCount = useNotificationStore(state => state.unreadCount)
  const setStoreNotifications = useNotificationStore(state => state.setNotifications)
  const setStoreLoading = useNotificationStore(state => state.setLoading)
  const setStoreError = useNotificationStore(state => state.setError)

  useEffect(() => {
    if (!live) return
    setStoreNotifications(serverNotifications)
  }, [live, serverNotifications, setStoreNotifications])

  useEffect(() => {
    if (!live) return
    setStoreLoading(loading)
  }, [live, loading, setStoreLoading])

  useEffect(() => {
    if (!live) return
    setStoreError(error)
  }, [live, error, setStoreError])

  // 服务端模式下用于渲染的 UI 形状列表
  const liveUiNotifications = useMemo(
    () => toUiNotifications(serverNotifications),
    [serverNotifications]
  )

  /** 最终用于渲染的通知列表。 */
  const displayNotifications = useMemo(
    () => (live ? liveUiNotifications : (notifications ?? [])),
    [live, liveUiNotifications, notifications]
  )

  // 计算未读数量
  // - 服务端模式：优先用服务端 meta.unread_count（不受当前筛选影响），
  //   缺失时回退到本地统计；store 里的未读计数作为兜底。
  // - 受控模式：本地统计（保持 R300 之前的行为不变）
  const unreadCount = useMemo(() => {
    if (live) {
      if (typeof meta?.unread_count === 'number') return meta.unread_count
      if (storeNotifications.length > 0) return storeUnreadCount
      return displayNotifications.filter(n => !n.read).length
    }
    return displayNotifications.filter(n => !n.read).length
  }, [live, meta, storeNotifications.length, storeUnreadCount, displayNotifications])

  // 显示的通知列表（限制数量）
  const visibleNotifications = useMemo(
    () => displayNotifications.slice(0, maxVisible),
    [displayNotifications, maxVisible]
  )

  // 按优先级和时间排序
  const sortedNotifications = useMemo(() => {
    const priorityOrder = { high: 0, medium: 1, low: 2 }
    return [...visibleNotifications].sort((a, b) => {
      const priorityDiff =
        (priorityOrder[a.priority || 'medium'] ?? 1) - (priorityOrder[b.priority || 'medium'] ?? 1)
      if (priorityDiff !== 0) return priorityDiff
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [visibleNotifications])

  // --------------------------------------------------------------------------
  // 服务端模式：筛选 / 分页
  // --------------------------------------------------------------------------

  /** 重新拉取（筛选或分页变更后调用）—— 参数全部走服务端。 */
  const refetch = useCallback(
    (nextPage: number, overrides?: Partial<{
      status: NotificationStatus | undefined
      type: NotificationType | undefined
      priority: NotificationPriority | undefined
    }>) => {
      void load({
        page: nextPage,
        per_page: pageSize,
        status: overrides && 'status' in overrides ? overrides.status : statusFilter,
        type: overrides && 'type' in overrides ? overrides.type : typeFilter,
        priority:
          overrides && 'priority' in overrides ? overrides.priority : priorityFilter,
      })
    },
    [load, pageSize, statusFilter, typeFilter, priorityFilter]
  )

  const handleStatusChange = (value: string) => {
    const next = value === 'all' ? undefined : (value as NotificationStatus)
    setStatusFilter(next)
    setPage(1)
    void load({
      page: 1,
      per_page: pageSize,
      status: next,
      type: typeFilter,
      priority: priorityFilter,
    })
  }

  const handleFilterChange = (filter: {
    type?: NotificationType
    priority?: NotificationPriority
  }) => {
    const nextType = filter.type
    const nextPriority = filter.priority
    setTypeFilter(nextType)
    setPriorityFilter(nextPriority)
    setPage(1)
    void load({
      page: 1,
      per_page: pageSize,
      status: statusFilter,
      type: nextType,
      priority: nextPriority,
    })
  }

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage)
    refetch(nextPage)
  }

  // --------------------------------------------------------------------------
  // 操作
  // --------------------------------------------------------------------------

  // 处理标记全部已读
  //
  // R303-B：旧实现用 `displayNotifications.map(n => n.id)` —— 那是**当前页**
  // （服务端分页，最多 per_page 条）。用户点「全部已读」只标记了第一页，
  // 翻页后依然是未读 → 语义与用户预期不符。
  //
  // 现在服务端模式走 `markAllAsRead()`：
  // - **跨页**收集所有未读 id（受 maxIds / 最大翻页数限制）；
  // - 按 bulk 端点单批上限（100）**分批**提交；
  // - 结果以中文提示透出（成功 / 截断 / 降级 / 失败）。
  //
  // 受控模式（传 `notifications` prop）行为**不变** —— 只回调 `onMarkAllAsRead`。
  const handleMarkAllAsRead = () => {
    if (live) {
      setMarkAllNotice(null)
      void markAllAsRead().then(result => {
        const message = buildMarkAllMessage({
          affected: result.affected,
          batches: result.batches,
          degraded: result.degraded,
          truncated: result.truncated,
          remaining: result.remaining,
          error: result.error,
        })
        setMarkAllNotice(message)
        refetch(page)
      })
      onMarkAllAsRead?.()
      return
    }
    onMarkAllAsRead?.()
  }

  // 处理清空所有
  const handleClearAll = () => {
    if (live) {
      const ids = displayNotifications.map(n => n.id)
      if (ids.length > 0) {
        void bulkAction(ids, 'delete').then(() => {
          refetch(page)
        })
      }
    }
    onClearAll?.()
    setIsOpen(false)
  }

  // 处理单个通知标记已读
  const handleMarkAsRead = (id: string) => {
    if (live) {
      void markAsRead(id).then(() => {
        refetch(page)
      })
    }
    onMarkAsRead?.(id)
  }

  // 处理删除单个通知
  const handleDelete = (id: string) => {
    if (live) {
      void remove(id).then(() => {
        refetch(page)
      })
    }
    onDelete?.(id)
  }

  // 批量操作（服务端模式）
  const handleBulkAction = (action: 'mark_read' | 'delete') => {
    if (!live || selectedIds.length === 0) return
    void bulkAction(selectedIds, action).then(() => {
      setSelectedIds([])
      refetch(page)
    })
  }

  const toggleSelected = (id: string) => {
    setSelectedIds(current =>
      current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    )
  }

  // --------------------------------------------------------------------------
  // 渲染
  // --------------------------------------------------------------------------

  return (
    <div className={`relative ${className}`}>
      {/* 触发按钮 */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="relative rounded-lg p-2 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800"
        aria-label="通知中心"
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        {/* 铃铛图标 */}
        <svg
          className="h-6 w-6 text-zinc-600 dark:text-zinc-300"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>

        {/* 未读徽章 */}
        {showUnreadBadge &&
          (unreadCount > 0 ? (
            <NotificationBadge count={unreadCount} />
          ) : live ? (
            // R303-B：服务端模式下未读数为 0 时，**仍然要给出可访问名称**
            // （否则「0 条未读通知」这个状态完全不可观测 —— 屏幕阅读器与
            // 自动化测试都无法区分「没有未读」与「徽章没渲染出来」）。
            // 受控模式（传 notifications）保持旧行为：0 时不渲染徽章。
            <span role="note" aria-label="0 条未读通知" className="sr-only">
              0 条未读通知
            </span>
          ) : null)}
      </button>

      {/* 下拉面板 */}
      {isOpen && (
        <>
          {/* 遮罩层 */}
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} aria-hidden="true" />

          {/* 通知面板 */}
          <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xl sm:w-96 dark:border-zinc-700 dark:bg-zinc-900">
            {/* 头部 */}
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-700">
              <h3 className="text-lg font-semibold text-zinc-900 dark:text-white">通知中心</h3>
              <div className="flex gap-2">
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllAsRead}
                    className="text-sm text-blue-600 transition-colors hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                  >
                    全部已读
                  </button>
                )}
                {displayNotifications.length > 0 && (
                  <button
                    onClick={handleClearAll}
                    className="text-sm text-red-600 transition-colors hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            {/* 错误提示 */}
            {live && error && (
              <div
                role="alert"
                className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
              >
                {error}
              </div>
            )}

            {/* 「全部已读」结果提示（R303-B） */}
            {live && markAllNotice && (
              <div
                role="status"
                aria-label="全部已读结果"
                className={`border-b px-4 py-2 text-sm ${
                  markAllNotice.tone === 'error'
                    ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                    : markAllNotice.tone === 'warn'
                      ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                }`}
              >
                {markAllNotice.text}
              </div>
            )}

            {/* 加载提示 */}
            {live && loading && (
              <div
                role="status"
                aria-label="通知加载中"
                className="border-b border-zinc-200 px-4 py-2 text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400"
              >
                加载中…
              </div>
            )}

            {/* 服务端模式的筛选栏 */}
            {live && (
              <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-2 dark:border-zinc-700">
                <select
                  value={statusFilter ?? 'all'}
                  onChange={e => handleStatusChange(e.target.value)}
                  aria-label="按状态筛选"
                  className="rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none dark:border-zinc-600 dark:bg-zinc-700"
                >
                  <option value="all">所有状态</option>
                  {STATUS_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>

                <NotificationFilter
                  filter={{
                    type: typeFilter,
                    priority: priorityFilter,
                  }}
                  onChange={handleFilterChange}
                />

                {selectedIds.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleBulkAction('mark_read')}
                      className="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400"
                    >
                      批量已读
                    </button>
                    <button
                      onClick={() => handleBulkAction('delete')}
                      className="text-xs text-red-600 hover:text-red-800 dark:text-red-400"
                    >
                      批量删除
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 通知列表 */}
            <div className="max-h-96 overflow-y-auto">
              {sortedNotifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-zinc-500 dark:text-zinc-400">
                  <svg
                    className="mb-2 h-12 w-12 text-zinc-300 dark:text-zinc-600"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A2 2 0 006.586 13H4"
                    />
                  </svg>
                  <p className="text-sm">暂无通知</p>
                </div>
              ) : (
                <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                  {sortedNotifications.map(notification => (
                    <NotificationItem
                      key={notification.id}
                      notification={notification}
                      onMarkAsRead={handleMarkAsRead}
                      onDelete={handleDelete}
                      leading={
                        live ? (
                          <input
                            type="checkbox"
                            aria-label={`选择通知 ${notification.title}`}
                            checked={selectedIds.includes(notification.id)}
                            onChange={() => toggleSelected(notification.id)}
                            className="mt-1.5"
                          />
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </div>

            {/* 底部 */}
            {!live && displayNotifications.length > maxVisible && (
              <div className="border-t border-zinc-200 bg-zinc-50 px-4 py-2 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                还有 {displayNotifications.length - maxVisible} 条通知
              </div>
            )}

            {/* 服务端模式的分页 */}
            {live && meta && meta.total_pages > 1 && (
              <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50 px-4 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800">
                <button
                  onClick={() => handlePageChange(Math.max(1, page - 1))}
                  disabled={page <= 1}
                  className="text-zinc-600 disabled:opacity-40 dark:text-zinc-400"
                >
                  上一页
                </button>
                <span className="text-zinc-500 dark:text-zinc-400">
                  第 {meta.page} / {meta.total_pages} 页
                </span>
                <button
                  onClick={() => handlePageChange(Math.min(meta.total_pages, page + 1))}
                  disabled={page >= meta.total_pages}
                  className="text-zinc-600 disabled:opacity-40 dark:text-zinc-400"
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export default NotificationCenter
