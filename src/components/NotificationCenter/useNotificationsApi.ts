/**
 * @fileoverview 通知中心数据层 Hook（R301-A）
 * @description 把 `src/lib/notifications/api-client.ts`（R300-C）接到组件层。
 *
 * 五个动作：**加载列表 / 标记已读 / 删除 / 批量操作 / 加载统计**。
 *
 * 约束：
 * 1. **身份只走 cookie** —— `api-client` 已 `credentials: 'include'`；
 *    本层（以及组件层）**永不**传 `user_id`，服务端以令牌主体为准。
 * 2. **错误统一归一化** —— 所有失败路径都收敛成 `NotificationApiError`：
 *    已知 api-client 错误直接取 `.error` 文案；未知异常兜底成通用文案，
 *    绝不把原始异常类型泄漏到组件层。
 * 3. 本层**不含 UI 逻辑**（无 JSX），只负责数据与状态。
 */

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  NotificationApiError,
  bulkNotificationAction,
  deleteNotification,
  fetchNotifications,
  updateNotification,
} from '@/lib/notifications/api-client'
import type {
  BulkNotificationActionResponse,
  BulkNotificationActionType,
  FetchNotificationsParams,
} from '@/lib/notifications/api-client'
import { NotificationStatus } from '@/types/notifications'
import type { Notification, NotificationListResponse } from '@/types/notifications'

import { BULK_BATCH_SIZE, MARK_ALL_MAX_IDS, chunkIds } from './markAll'

// ============================================================================
// Types
// ============================================================================

/** 列表响应的分页/统计元信息（服务端 `meta`）。 */
export type NotificationMeta = NotificationListResponse['meta']

/**
 * 统计快照。
 *
 * **注意**：服务端目前**没有独立的 stats 端点**（api-client 也未提供
 * `fetchNotificationStats` 入口），因此统计由列表响应的 `meta`
 * （`total` / `unread_count`）派生而来。详见 R301-A 报告的「遗留问题」。
 */
export interface NotificationApiStats {
  total: number
  unread: number
  page: number
  per_page: number
  total_pages: number
}

/** 批量操作可用的动作（与 api-client 的 `BulkNotificationActionType` 一致）。 */
export type { BulkNotificationActionType }

/** Hook 对外暴露的形状。 */
export interface UseNotificationsApiOptions {
  /** 首次加载用的查询参数（page / per_page / status / type / priority / search）。 */
  params?: FetchNotificationsParams
  /** 是否在挂载时自动拉取首屏数据，默认 true。 */
  autoLoad?: boolean
}

export interface UseNotificationsApiResult {
  /** 当前列表（服务端形状，未做 UI 映射）。 */
  notifications: Notification[]
  /** 分页 / 未读数元信息；尚未加载时为 null。 */
  meta: NotificationMeta | null
  /** 统计快照；尚未加载时为 null。 */
  stats: NotificationApiStats | null
  /** 是否有请求在途。 */
  loading: boolean
  /** 归一化后的错误文案；无错误时为 null。 */
  error: string | null
  /** 加载列表（筛选 / 分页参数全部走服务端）。 */
  load: (params?: FetchNotificationsParams) => Promise<void>
  /** 标记单条为已读。成功返回 true。 */
  markAsRead: (id: string) => Promise<boolean>
  /** 删除单条。成功返回 true。 */
  remove: (id: string) => Promise<boolean>
  /** 批量操作（mark_read / mark_unread / archive / delete）。成功返回服务端响应。 */
  bulkAction: (
    ids: string[],
    action: BulkNotificationActionType
  ) => Promise<BulkNotificationActionResponse | null>
  /** 「全部已读」：跨页收集未读 id 后分批标记。 */
  markAllAsRead: (options?: MarkAllAsReadOptions) => Promise<MarkAllAsReadResult>
  /** 加载统计快照。成功返回统计对象。 */
  loadStats: () => Promise<NotificationApiStats | null>
  /** 清除错误文案。 */
  clearError: () => void
}

// ============================================================================
// Constants
// ============================================================================

/** 未知异常（非 `NotificationApiError`）的兜底文案。 */
const UNKNOWN_ERROR_MESSAGE = '通知服务暂时不可用，请稍后重试'

/** 统计用的最小拉取条数（统计只取 meta，不需要正文）。 */
const STATS_PAGE_SIZE = 1

/**
 * 「全部已读」收集未读 id 时使用的每页条数。
 *
 * 服务端 bulk 端点单批上限是 100（BULK_NOTIFICATION_LIMIT），
 * 这里用 100/批，即「一页一批」，避免额外的分页往返。
 */
const MARK_ALL_FETCH_PAGE_SIZE = BULK_BATCH_SIZE

/** 「全部已读」的最大翻页数（防御服务端返回异常元信息时的死循环）。 */
const MARK_ALL_MAX_PAGES = 50

// ============================================================================
// Mark-all-as-read types
// ============================================================================

/** 「全部已读」的行为选项。 */
export interface MarkAllAsReadOptions {
  /**
   * 服务端是否支持「按状态批量标记」（例如 `POST /api/notifications/bulk` 带
   * `status=unread` 而非 id 列表）。
   *
   * **当前后端不支持** —— bulk 端点只接受 `notification_ids`。
   * 保留这个开关是为了将来后端支持时无需改动组件层。
   */
  supportsStatusBulk?: boolean
  /** 每页拉取条数（默认 100 —— 与 bulk 单批上限一致）。 */
  perPage?: number
  /** 最多提交多少个 id（默认 1000）。超出部分会被截断并在 `remaining` 里报出。 */
  maxIds?: number
}

/** 「全部已读」的执行结果。 */
export interface MarkAllAsReadResult {
  /** 成功被标记为已读的条数。 */
  affected: number
  /** 提交的批次数。 */
  batches: number
  /** 实际提交的 id 数量。 */
  submitted: number
  /** 是否因 `maxIds` 上限被截断。 */
  truncated: boolean
  /** 截断后仍未被标记的未读条数（>0 表示还有未读）。 */
  remaining: number
  /** 服务端不支持按状态批量 —— 已降级为「按 id 逐批标记」。 */
  degraded: boolean
  /** 失败时的错误文案（成功时为 null）。 */
  error: string | null
}

// ============================================================================
// Internals
// ============================================================================

/**
 * 归一化异常 → 可展示文案。
 *
 * - `NotificationApiError` → 直接用 `.error`（服务端文案或客户端兜底文案）
 * - 其他 `Error` → 用 `.message`
 * - 非 Error → 通用兜底文案
 */
export function toErrorMessage(error: unknown): string {
  if (error instanceof NotificationApiError) {
    return error.error
  }
  if (error instanceof Error && error.message.trim() !== '') {
    return error.message
  }
  return UNKNOWN_ERROR_MESSAGE
}

/** 从列表响应的 meta 派生统计快照。 */
function metaToStats(meta: NotificationMeta | null): NotificationApiStats | null {
  if (!meta) return null
  return {
    total: meta.total,
    unread: meta.unread_count,
    page: meta.page,
    per_page: meta.per_page,
    total_pages: meta.total_pages,
  }
}

/** 批量动作 → 目标状态（delete 走删除分支，无状态映射）。 */
const ACTION_TO_STATUS: Record<
  Exclude<BulkNotificationActionType, 'delete'>,
  NotificationStatus
> = {
  mark_read: NotificationStatus.READ,
  mark_unread: NotificationStatus.UNREAD,
  archive: NotificationStatus.ARCHIVED,
}

// ============================================================================
// Hook
// ============================================================================

/**
 * 通知中心数据层 Hook。
 *
 * @example
 * ```tsx
 * const { notifications, meta, loading, error, load, markAsRead, remove, bulkAction } =
 *   useNotificationsApi({ params: { page: 1, per_page: 20 } })
 * ```
 */
export function useNotificationsApi(
  options: UseNotificationsApiOptions = {}
): UseNotificationsApiResult {
  const { params, autoLoad = true } = options

  const [notifications, setNotifications] = useState<Notification[]>([])
  const [meta, setMeta] = useState<NotificationMeta | null>(null)
  const [stats, setStats] = useState<NotificationApiStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * 默认查询参数 —— 放 ref 里，避免父组件每次渲染传入新字面量导致
   * `load` 的身份漂移（进而让首屏 effect 反复触发）。
   * ref 只在 effect 里写，不在 render 里写。
   */
  const paramsRef = useRef<FetchNotificationsParams>(params ?? {})
  useEffect(() => {
    paramsRef.current = params ?? {}
  }, [params])

  /** 防止组件卸载后 setState（React 18 也会警告）。 */
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // --------------------------------------------------------------------------
  // 加载列表
  // --------------------------------------------------------------------------

  const load = useCallback(async (override?: FetchNotificationsParams) => {
    // 合并默认参数与本次覆盖参数；默认参数走 ref —— load 的身份保持稳定，
    // 不会因为父组件每次渲染传入新的字面量对象而漂移。
    const query: FetchNotificationsParams = { ...paramsRef.current, ...override }
    setLoading(true)
    setError(null)
    try {
      const response = await fetchNotifications(query)
      if (!mountedRef.current) return
      setNotifications(response.notifications ?? [])
      setMeta(response.meta ?? null)
      setStats(metaToStats(response.meta ?? null))
    } catch (err) {
      if (!mountedRef.current) return
      setError(toErrorMessage(err))
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  // --------------------------------------------------------------------------
  // 首屏加载
  // --------------------------------------------------------------------------

  useEffect(() => {
    if (!autoLoad) return
    // 放进微任务里执行：`load()` 会同步 setState（loading=true），
    // 直接在 effect body 里调用会触发级联渲染告警。
    void Promise.resolve().then(() => {
      void load()
    })
    // 只在挂载时触发一次；后续筛选/分页由组件显式调用 load()
  }, [autoLoad, load])

  // --------------------------------------------------------------------------
  // 标记已读
  // --------------------------------------------------------------------------

  const markAsRead = useCallback(async (id: string) => {
    setLoading(true)
    setError(null)
    try {
      const updated = await updateNotification(id, { status: NotificationStatus.READ })
      if (mountedRef.current) {
        // 注意：`updated` 是**服务端形状**（content / created_at / status），
        // 不能整条覆盖 UI 列表项（message / createdAt / read）——
        // 这里只取服务端确认的状态与已读时间戳。
        const readAt = typeof updated?.read_at === 'string' ? updated.read_at : undefined
        setNotifications(current =>
          current.map(item =>
            item.id === id
              ? {
                  ...item,
                  status: NotificationStatus.READ,
                  read_at: readAt ?? item.read_at ?? new Date().toISOString(),
                }
              : item
          )
        )
      }
      return true
    } catch (err) {
      if (mountedRef.current) setError(toErrorMessage(err))
      return false
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  // --------------------------------------------------------------------------
  // 删除单条
  // --------------------------------------------------------------------------

  const remove = useCallback(async (id: string) => {
    setLoading(true)
    setError(null)
    try {
      await deleteNotification(id)
      if (mountedRef.current) {
        setNotifications(current => current.filter(item => item.id !== id))
      }
      return true
    } catch (err) {
      if (mountedRef.current) setError(toErrorMessage(err))
      return false
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  // --------------------------------------------------------------------------
  // 批量操作
  // --------------------------------------------------------------------------

  const bulkAction = useCallback(
    async (ids: string[], action: BulkNotificationActionType) => {
      if (ids.length === 0) return null
      setLoading(true)
      setError(null)
      try {
        const response = await bulkNotificationAction(ids, action)
        if (mountedRef.current) {
          const okIds = new Set(
            (response.results ?? []).filter(item => item.ok).map(item => item.id)
          )
          setNotifications(current => {
            if (action === 'delete') {
              return current.filter(item => !okIds.has(item.id))
            }
            const status = ACTION_TO_STATUS[action]
            return current.map(item => {
              if (!okIds.has(item.id)) return item
              if (status === 'read') {
                return {
                  ...item,
                  status,
                  read_at: item.read_at ?? new Date().toISOString(),
                }
              }
              // 未读 / 已归档 —— 清掉 read_at
              const next = { ...item, status }
              delete next.read_at
              return next
            })
          })
        }
        return response
      } catch (err) {
        if (mountedRef.current) setError(toErrorMessage(err))
        return null
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    []
  )

  // --------------------------------------------------------------------------
  // 加载统计
  // --------------------------------------------------------------------------

  const loadStats = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetchNotifications({ page: 1, per_page: STATS_PAGE_SIZE })
      if (!mountedRef.current) return null
      const next = metaToStats(response.meta ?? null)
      setStats(next)
      return next
    } catch (err) {
      if (mountedRef.current) setError(toErrorMessage(err))
      return null
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  const clearError = useCallback(() => {
    setError(null)
  }, [])

  // --------------------------------------------------------------------------
  // 「全部已读」（R303-B）
  // --------------------------------------------------------------------------

  /**
   * 「全部已读」—— **跨页**收集所有未读 id，再分批提交 `mark_read`。
   *
   * 背景（R303-B 修的真实 bug）：旧实现只用 `displayNotifications.map(n => n.id)`，
   * 而那是**当前页**（服务端分页，最多 `per_page` 条）——
   * 用户点「全部已读」只标记了第一页，翻到第 2 页仍然是未读。
   *
   * 现在的流程：
   * 1. 用 `status=unread` 反复拉取列表，直到把未读 id 收集齐
   *    （受 `maxIds` 与最大翻页数限制）；
   * 2. 按 `BULK_BATCH_SIZE(100)` 切片，**分批**调用 bulk 端点
   *    （服务端对单批 id 数有硬上限，超了会 400）；
   * 3. 汇总成功条数；任一批失败即中止并回传错误文案。
   *
   * 降级路径：当前后端**不支持**「按 status 批量标记」
   * （bulk 端点只接受 `notification_ids`），因此
   * `supportsStatusBulk` 默认 false —— 语义降级为
   * 「把能收集到的全部未读 id 逐批标记」，`degraded` 字段标记这一点。
   */
  const markAllAsRead = useCallback(
    async (options: MarkAllAsReadOptions = {}): Promise<MarkAllAsReadResult> => {
      const {
        supportsStatusBulk = false,
        perPage = MARK_ALL_FETCH_PAGE_SIZE,
        maxIds = MARK_ALL_MAX_IDS,
      } = options

      const emptyResult: MarkAllAsReadResult = {
        affected: 0,
        batches: 0,
        submitted: 0,
        truncated: false,
        remaining: 0,
        degraded: !supportsStatusBulk,
        error: null,
      }

      setLoading(true)
      setError(null)

      try {
        // --- 1. 跨页收集未读 id --------------------------------------------
        const unreadIds: string[] = []
        const seen = new Set<string>()
        let page = 1
        let totalUnread = 0
        // 是否因为撞到 `maxIds` 上限而提前停止收集
        let hitLimit = false

        while (page <= MARK_ALL_MAX_PAGES) {
          const response = await fetchNotifications({
            page,
            per_page: perPage,
            status: NotificationStatus.UNREAD,
          })
          if (!mountedRef.current) return emptyResult

          const items = response?.notifications ?? []
          totalUnread = response?.meta?.unread_count ?? totalUnread

          for (const item of items) {
            if (!item?.id) continue
            if (seen.has(item.id)) continue
            seen.add(item.id)
            unreadIds.push(item.id)
          }

          // 已经收满 —— 不再翻页
          if (unreadIds.length >= maxIds) {
            hitLimit = true
            break
          }
          // 本页为空 —— 收齐了
          if (items.length === 0) break
          // 服务端没有给出分页信息 —— 视为只有一页（不再盲翻）
          const totalPages = response?.meta?.total_pages ?? 0
          if (totalPages <= 0) break
          if (page >= totalPages) break
          page += 1
        }

        // 截断判定：优先看服务端给出的未读总数，其次看实际收集到的条数
        const truncated =
          hitLimit ||
          (totalUnread > 0 && totalUnread > maxIds) ||
          unreadIds.length > maxIds
        const submitIds = truncated ? unreadIds.slice(0, maxIds) : unreadIds
        // 未读总数未知（meta 缺失）时，无法断言「还剩多少」
        const remaining =
          totalUnread > 0 ? Math.max(0, totalUnread - submitIds.length) : 0

        if (submitIds.length === 0) {
          return { ...emptyResult, remaining, truncated }
        }

        // --- 2. 分批提交 ---------------------------------------------------
        const batches = chunkIds(submitIds, BULK_BATCH_SIZE)
        let affected = 0

        for (const batch of batches) {
          let response: Awaited<ReturnType<typeof bulkNotificationAction>>
          try {
            response = await bulkNotificationAction(batch, 'mark_read')
          } catch (err) {
            const message = toErrorMessage(err)
            if (mountedRef.current) setError(message)
            return {
              ...emptyResult,
              affected,
              batches: batches.length,
              submitted: submitIds.length,
              truncated,
              remaining,
              degraded: !supportsStatusBulk,
              error: message,
            }
          }
          if (!mountedRef.current) return emptyResult
          if (!response) {
            // bulk 端点返回空体 —— 视为失败
            const message = '通知服务暂时不可用，请稍后重试'
            if (mountedRef.current) setError(message)
            return {
              ...emptyResult,
              affected,
              batches: batches.length,
              submitted: submitIds.length,
              truncated,
              remaining,
              degraded: !supportsStatusBulk,
              error: message,
            }
          }
          affected += response.affected ?? (response.results ?? []).filter(r => r.ok).length
        }

        // --- 3. 本地列表同步为「已读」 --------------------------------------
        if (mountedRef.current) {
          const okIds = new Set(submitIds)
          setNotifications(current =>
            current.map(item =>
              okIds.has(item.id)
                ? {
                    ...item,
                    status: NotificationStatus.READ,
                    read_at: item.read_at ?? new Date().toISOString(),
                  }
                : item
            )
          )
        }

        return {
          affected,
          batches: batches.length,
          submitted: submitIds.length,
          truncated,
          remaining,
          degraded: !supportsStatusBulk,
          error: null,
        }
      } catch (err) {
        if (mountedRef.current) setError(toErrorMessage(err))
        return { ...emptyResult, degraded: !supportsStatusBulk, error: toErrorMessage(err) }
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    []
  )

  return {
    notifications,
    meta,
    stats,
    loading,
    error,
    load,
    markAsRead,
    remove,
    bulkAction,
    markAllAsRead,
    loadStats,
    clearError,
  }
}

export default useNotificationsApi
