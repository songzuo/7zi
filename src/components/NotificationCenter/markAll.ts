/**
 * @fileoverview 「全部已读」批量提交的纯函数工具（R303-B）
 * @description
 *
 * 服务端模式的「全部已读」需要处理三个硬约束：
 *
 * 1. **服务端 bulk 端点有单批上限** —— `POST /api/notifications/bulk` 校验
 *    `notification_ids.length <= BULK_NOTIFICATION_LIMIT(100)`，超了直接 400。
 *    → 这里用 `BULK_BATCH_SIZE = 100` 切片，**分批提交**。
 * 2. **未读总数可能远大于单页** —— 列表是服务端分页的，一页只有 `per_page` 条。
 *    → 由 `useNotificationsApi.markAllAsRead()` 负责跨页收集未读 id。
 * 3. **收集也可能有上限** —— 防止极端场景下无限翻页。
 *    → `MARK_ALL_MAX_IDS` 限制单次「全部已读」最多提交的 id 数量，
 *      超出部分如实提示用户「仍有 N 条未读」。
 *
 * 本文件**只放纯函数**（无 React、无网络），便于单测。
 */

/** 单批提交上限 —— 与服务端 `BULK_NOTIFICATION_LIMIT` 保持一致。 */
export const BULK_BATCH_SIZE = 100

/**
 * 单次「全部已读」最多提交的 id 数量（= 10 批）。
 *
 * 超过这个量时截断并提示，避免一次点击打出上百个请求。
 */
export const MARK_ALL_MAX_IDS = 1000

/**
 * 把 id 列表切成不超过 `size` 的批次。
 *
 * 空数组 → 空数组（调用方据此跳过请求）。
 */
export function chunkIds(ids: string[], size: number = BULK_BATCH_SIZE): string[][] {
  if (size <= 0) throw new RangeError('chunk size must be > 0')
  if (ids.length === 0) return []
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size))
  }
  return chunks
}

/** 「全部已读」结果的提示语气。 */
export type MarkAllNoticeTone = 'info' | 'warn' | 'error'

/** 「全部已读」结果 → 面向用户的中文提示。 */
export interface MarkAllMessageInput {
  /** 成功标记的条数。 */
  affected: number
  /** 提交的批次数。 */
  batches: number
  /** 服务端不支持按状态批量 —— 已降级为「只标记能拿到的未读」。 */
  degraded: boolean
  /** 因 `MARK_ALL_MAX_IDS` 上限被截断。 */
  truncated: boolean
  /** 截断后仍未被标记的未读条数。 */
  remaining: number
  /** 失败时的错误文案（成功时为 null）。 */
  error: string | null
}

/** 提示文案 + 语气。 */
export interface MarkAllMessage {
  tone: MarkAllNoticeTone
  text: string
}

/**
 * 根据执行结果生成提示文案。
 *
 * - 失败 → 红色告警（tone='error'）
 * - 截断 → 黄色提醒（tone='warn'）
 * - 降级（服务端不支持按状态批量）→ 黄色提醒（tone='warn'）
 * - 分多批 → 普通提示（tone='info'）
 */
export function buildMarkAllMessage(input: MarkAllMessageInput): MarkAllMessage {
  const { affected, batches, degraded, truncated, remaining, error } = input

  if (error) {
    return { tone: 'error', text: `标记未读通知失败：${error}` }
  }
  if (truncated) {
    return {
      tone: 'warn',
      text: `未读通知过多，仅标记了 ${affected} 条，仍有 ${remaining} 条未读`,
    }
  }
  if (degraded) {
    return {
      tone: 'warn',
      text:
        batches > 1
          ? `服务端不支持按状态批量，仅标记了 ${affected} 条未读通知（共 ${batches} 批）`
          : `服务端不支持按状态批量，仅标记了 ${affected} 条未读通知`,
    }
  }
  if (batches > 1) {
    return { tone: 'info', text: `已标记 ${affected} 条未读通知（共 ${batches} 批）` }
  }
  return { tone: 'info', text: `已标记 ${affected} 条未读通知` }
}
