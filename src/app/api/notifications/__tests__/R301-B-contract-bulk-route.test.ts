/**
 * R301-B · POST /api/notifications/bulk 方法级契约测试
 *
 * 只 mock 两个外部边界：DB 数据函数（保留真实 BULK_NOTIFICATION_LIMIT）与 jwt.verify。
 * 路由内部逻辑（action/ids 校验、越权剔除、状态映射、affected 计算）全真跑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/notifications')>()
  return {
    ...actual,
    findOwnedNotificationIds: vi.fn(async () => []),
    bulkMarkNotifications: vi.fn(async () => 0),
    bulkDeleteNotifications: vi.fn(async () => 0),
  }
})

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { POST } from '../bulk/route'
import {
  findOwnedNotificationIds,
  bulkMarkNotifications,
  bulkDeleteNotifications,
  BULK_NOTIFICATION_LIMIT,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationStatus } from '@/types/notifications'

const mockedFindOwned = vi.mocked(findOwnedNotificationIds)
const mockedBulkMark = vi.mocked(bulkMarkNotifications)
const mockedBulkDelete = vi.mocked(bulkDeleteNotifications)
const mockedVerify = vi.mocked(verify)

const USER = 'user-token-subject'
const OTHER_USER = 'attacker-user-id'

function bulkRequest(body: unknown) {
  return new NextRequest(new URL('/api/notifications/bulk', 'http://localhost:3000'), {
    method: 'POST',
    headers: {
      Authorization: 'Bearer valid-token',
      'Content-Type': 'application/json',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('R301-B contract · POST /api/notifications/bulk', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: {
        sub: USER,
        email: 'u@example.com',
        role: 'user',
        type: 'user',
      },
    })
    mockedFindOwned.mockResolvedValue([])
    mockedBulkMark.mockResolvedValue(0)
    mockedBulkDelete.mockResolvedValue(0)
  })

  it('非法 action → 400，错误文案指明字段 action', async () => {
    const res = await POST(bulkRequest({ action: 'explode', notification_ids: ['n-1'] }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: action' })
    expect(mockedFindOwned).not.toHaveBeenCalled()
  })

  it(`ids 超过 BULK_NOTIFICATION_LIMIT(${BULK_NOTIFICATION_LIMIT}) → 400`, async () => {
    const ids = Array.from({ length: BULK_NOTIFICATION_LIMIT + 1 }, (_, i) => `n-${i}`)
    const res = await POST(bulkRequest({ action: 'mark_read', notification_ids: ids }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: notification_ids' })
    expect(mockedFindOwned).not.toHaveBeenCalled()
    expect(mockedBulkMark).not.toHaveBeenCalled()
  })

  it('空 ids → 400，错误文案指明字段 notification_ids', async () => {
    const res = await POST(bulkRequest({ action: 'mark_read', notification_ids: [] }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: notification_ids' })
    expect(mockedFindOwned).not.toHaveBeenCalled()
  })

  it('非法 JSON → 400，错误文案明确', async () => {
    const res = await POST(bulkRequest('{oops'))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Invalid request body: body must be valid JSON',
    })
    expect(mockedFindOwned).not.toHaveBeenCalled()
  })

  it('body 里的 user_id 被忽略：DB 层收到令牌主体', async () => {
    mockedFindOwned.mockResolvedValue(['n-1'])
    await POST(
      bulkRequest({ action: 'mark_read', notification_ids: ['n-1'], user_id: OTHER_USER })
    )
    expect(mockedFindOwned).toHaveBeenCalledWith(['n-1'], USER)
    const args = mockedFindOwned.mock.calls[0]
    expect(args[1]).not.toBe(OTHER_USER)
  })

  it('mark_read 成功 → 200，返回受影响条数与逐条结果', async () => {
    mockedFindOwned.mockResolvedValue(['n-1', 'n-2'])
    mockedBulkMark.mockResolvedValue(2)
    const res = await POST(bulkRequest({ action: 'mark_read', notification_ids: ['n-1', 'n-2', 'n-x'] }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.action).toBe('mark_read')
    expect(body.affected).toBe(2)
    expect(body.results).toEqual([
      { id: 'n-1', ok: true },
      { id: 'n-2', ok: true },
      { id: 'n-x', ok: false },
    ])
  })

  it('mark_read 走 bulkMarkNotifications(status=read)，且只用归属当前用户的 id', async () => {
    mockedFindOwned.mockResolvedValue(['n-1'])
    mockedBulkMark.mockResolvedValue(1)
    await POST(bulkRequest({ action: 'mark_read', notification_ids: ['n-1', 'n-2'] }))
    expect(mockedBulkMark).toHaveBeenCalledWith(['n-1'], USER, NotificationStatus.READ)
    expect(mockedBulkDelete).not.toHaveBeenCalled()
  })

  it('delete action 走 bulkDeleteNotifications', async () => {
    mockedFindOwned.mockResolvedValue(['n-1', 'n-2'])
    mockedBulkDelete.mockResolvedValue(2)
    const res = await POST(bulkRequest({ action: 'delete', notification_ids: ['n-1', 'n-2'] }))
    expect(res.status).toBe(200)
    expect(mockedBulkDelete).toHaveBeenCalledWith(['n-1', 'n-2'], USER)
    expect(mockedBulkMark).not.toHaveBeenCalled()
    const body = await res.json()
    expect(body.action).toBe('delete')
    expect(body.affected).toBe(2)
  })

  it('archive action 映射为 archived 状态', async () => {
    mockedFindOwned.mockResolvedValue(['n-1'])
    await POST(bulkRequest({ action: 'archive', notification_ids: ['n-1'] }))
    expect(mockedBulkMark).toHaveBeenCalledWith(['n-1'], USER, NotificationStatus.ARCHIVED)
  })
})
