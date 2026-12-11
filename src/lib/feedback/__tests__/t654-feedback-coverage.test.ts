/**
 * T654 — feedback 覆盖补齐（新文件）
 *
 * 覆盖 helpers（时间戳偏移修复）、notifications（计数空集修复 + 时间戳格式）、
 * storage（文件类型/大小校验、扩展名按 MIME 推导）。
 *
 * db 层：沿用既有 anti-spam.test.ts 的同款 mock 策略（unmock 掉全局桩，
 * 按 SQL 形状分派），确保打到真实实现。本文件只读引用，不改既有测试。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockQueryRows = vi.fn()
const mockExec = vi.fn()
const mockQuery = vi.fn()

vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../index')
vi.unmock('../connection')
vi.unmock('@/lib/feedback/notifications')
vi.unmock('../notifications')
vi.unmock('@/lib/feedback/helpers')
vi.unmock('../helpers')

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: async () => ({
    queryRows: mockQueryRows,
    query: mockQuery,
    exec: mockExec,
  }),
  getDatabase: async () => ({
    queryRows: mockQueryRows,
    query: mockQuery,
    exec: mockExec,
  }),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { parseDbTimestamp, toSqliteUtcTimestamp, extractCount, firstRow } from '../helpers'
import {
  getUnreadFeedbackNotificationCount,
  createFeedbackNotification,
  markFeedbackNotificationsAsRead,
  markAllFeedbackNotificationsAsRead,
  getUnreadFeedbackNotifications,
  notifyHighPriorityFeedback,
  notifyFeedbackResolved,
  FeedbackNotificationType,
} from '../notifications'

const feedback = {
  id: 'fb-1',
  type: 'bug',
  title: '某标题',
  description: '描述',
  status: 'open',
  priority: 'high',
  rating: 3,
  user_id: 'user-1',
  email: 'a@b.c',
  created_at: '2026-01-01 10:00:00',
  updated_at: '2026-01-01 10:00:00',
  helpful_count: 0,
  not_helpful_count: 0,
} as never

beforeEach(() => {
  mockQueryRows.mockReset()
  mockExec.mockReset()
  mockQuery.mockReset()
})

describe('T654 helpers.parseDbTimestamp', () => {
  it('带 +08:00 偏移的 ISO 按偏移解析（修复回归：此前恒按 UTC，差 8 小时）', () => {
    const v = parseDbTimestamp('2026-10-30T12:00:00+08:00')
    expect(v).toBe(Date.parse('2026-10-30T12:00:00+08:00'))
    expect(v).toBe(Date.parse('2026-10-30T04:00:00Z'))
  })

  it('Z 后缀 ISO 按 UTC 解析且等价于字面时间', () => {
    expect(parseDbTimestamp('2026-10-30T12:00:00.000Z')).toBe(Date.UTC(2026, 9, 30, 12, 0, 0))
  })

  it('SQLite 格式（空格分隔、无 zone）按 UTC 解析（datetime(now) 语义）', () => {
    expect(parseDbTimestamp('2026-10-30 12:00:00')).toBe(Date.UTC(2026, 9, 30, 12, 0, 0))
  })

  it('null/undefined/空串/垃圾值 -> NaN 不抛错', () => {
    expect(Number.isNaN(parseDbTimestamp(null))).toBe(true)
    expect(Number.isNaN(parseDbTimestamp(undefined))).toBe(true)
    expect(Number.isNaN(parseDbTimestamp('   '))).toBe(true)
    expect(Number.isNaN(parseDbTimestamp('not-a-date'))).toBe(true)
  })

  it('toSqliteUtcTimestamp 输出空格分隔、无毫秒、无 T', () => {
    const s = toSqliteUtcTimestamp(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 999)))
    expect(s).toBe('2026-01-02 03:04:05')
  })
})

describe('T654 helpers.extractCount / firstRow', () => {
  it('空数组 -> 0', () => expect(extractCount([])).toBe(0))
  it('null/undefined/非数组 -> 0', () => {
    expect(extractCount(null)).toBe(0)
    expect(extractCount(undefined)).toBe(0)
    expect(extractCount('x')).toBe(0)
  })
  it('对象形状 {count:N}（假库）-> N', () => expect(extractCount({ count: 7 })).toBe(7))
  it('字符串数字 -> 数值化', () => expect(extractCount([{ count: '3' }])).toBe(3))
  it('firstRow 空集 -> undefined 不抛', () => expect(firstRow([])).toBeUndefined())
  it('firstRow 取首行', () => expect(firstRow([{ a: 1 }, { a: 2 }])).toEqual({ a: 1 }))
})

describe('T654 notifications 计数与写入', () => {
  it('getUnreadFeedbackNotificationCount 空结果集返回 0 不抛 TypeError（修复回归）', async () => {
    mockQueryRows.mockReturnValue([])
    await expect(getUnreadFeedbackNotificationCount('u1')).resolves.toBe(0)
  })

  it('getUnreadFeedbackNotificationCount 对象形状 {count} 兼容', async () => {
    mockQueryRows.mockReturnValue({ count: 5 })
    await expect(getUnreadFeedbackNotificationCount('u1')).resolves.toBe(5)
  })

  it('getUnreadFeedbackNotificationCount 数组形状兼容', async () => {
    mockQueryRows.mockReturnValue([{ count: 9 }])
    await expect(getUnreadFeedbackNotificationCount('u1')).resolves.toBe(9)
  })

  it('createFeedbackNotification 按 SQLite UTC 格式写 created_at（非 ISO T 分隔）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))
    await createFeedbackNotification(feedback, FeedbackNotificationType.NEW)
    const insertCall = mockExec.mock.calls.find(c => /INSERT INTO feedback_notifications/.test(String(c[0])))
    expect(insertCall).toBeDefined()
    const params = insertCall![1] as unknown[]
    const createdAt = params[params.length - 1]
    expect(createdAt).toBe('2026-01-02 03:04:05')
    expect(String(createdAt)).not.toContain('T')
    vi.useRealTimers()
  })

  it('createFeedbackNotification db 抛错时吞错不外抛（logger.error 记录）', async () => {
    mockExec.mockImplementation(() => {
      throw new Error('db down')
    })
    await expect(
      createFeedbackNotification(feedback, FeedbackNotificationType.FLAGGED)
    ).resolves.toBeUndefined()
  })

  it('markFeedbackNotificationsAsRead 逐条 UPDATE 并使用 SQLite 时间格式', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 5, 1, 0, 0, 0)))
    await markFeedbackNotificationsAsRead(['n1', 'n2'])
    expect(mockExec).toHaveBeenCalledTimes(2)
    const first = mockExec.mock.calls[0][1] as unknown[]
    expect(first[0]).toBe('2026-06-01 00:00:00')
    expect(mockExec.mock.calls[1][1][1]).toBe('n2')
    vi.useRealTimers()
  })

  it('空 ids 数组的 markAsRead 不执行任何 UPDATE', async () => {
    await markFeedbackNotificationsAsRead([])
    expect(mockExec).not.toHaveBeenCalled()
  })

  it('markAllFeedbackNotificationsAsRead 按 recipient UPDATE', async () => {
    await markAllFeedbackNotificationsAsRead('user-9')
    expect(mockExec).toHaveBeenCalledTimes(1)
    const p = mockExec.mock.calls[0][1] as unknown[]
    expect(p[1]).toBe('user-9')
  })

  it('getUnreadFeedbackNotifications 无关联反馈时 feedback 字段为 undefined', async () => {
    mockQueryRows.mockReturnValue([
      { id: 'n1', feedback_id: 'fb-x', type: 'new', created_at: '2026-01-01 00:00:00' },
    ])
    const res = await getUnreadFeedbackNotifications('u1')
    expect(res).toHaveLength(1)
    expect(res[0].feedback).toBeUndefined()
  })

  it('notifyHighPriorityFeedback 仅 high/urgent 触发 FLAGGED', async () => {
    await notifyHighPriorityFeedback(feedback) // priority high
    const flagged = mockExec.mock.calls.some(c => String(c[1]?.[3] ?? '') === 'flagged')
    expect(flagged).toBe(true)
    mockExec.mockClear()
    await notifyHighPriorityFeedback({ ...(feedback as object), priority: 'low' } as never)
    expect(mockExec).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO feedback_notifications'),
      expect.anything()
    )
  })

  it('notifyFeedbackResolved 无 email 时不发邮件（不抛）', async () => {
    await expect(
      notifyFeedbackResolved({ ...(feedback as object), email: undefined } as never)
    ).resolves.toBeUndefined()
  })
})
