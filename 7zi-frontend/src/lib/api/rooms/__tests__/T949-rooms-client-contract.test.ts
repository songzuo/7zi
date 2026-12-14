/**
 * T949 — roomsClient 与后端 rooms 路由契约回归（R184-B M1/M2/F4/F5）
 * 后端契约：PATCH /:id、DELETE /:id/members/:memberId、PATCH …/members/:memberId/role；
 * 参与者列表由房间详情 members 派生（无 /participants 路由）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { roomsClient } from '../client'

function mockFetchOnce(payload: unknown, ok = true, status = 200) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status,
    json: async () => payload,
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('T949 roomsClient contract', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it('updateRoom uses PATCH /api/rooms/:id', async () => {
    const fetchMock = mockFetchOnce({ id: 'r1', name: '新名' })
    await roomsClient.updateRoom('r1', { name: '新名' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/rooms/r1')
    expect(init.method).toBe('PATCH')
  })

  it('kickParticipant uses DELETE /api/rooms/:id/members/:memberId', async () => {
    const fetchMock = mockFetchOnce({ success: true, data: { message: 'removed' } })
    await expect(roomsClient.kickParticipant('r1', 'u2')).resolves.toBeUndefined()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/rooms/r1/members/u2')
    expect(init.method).toBe('DELETE')
  })

  it('updateParticipantRole uses PATCH …/members/:memberId/role and normalizes success body', async () => {
    const fetchMock = mockFetchOnce({ success: true, data: { memberId: 'u2', role: 'admin' } })
    const result = await roomsClient.updateParticipantRole('r1', 'u2', { role: 'admin' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/rooms/r1/members/u2/role')
    expect(init.method).toBe('PATCH')
    expect(result.id).toBe('u2')
    expect(result.role).toBe('admin')
  })

  it('getParticipants derives from room detail members, never calls /participants', async () => {
    const fetchMock = mockFetchOnce({
      data: {
        members: [
          {
            id: 'u1',
            userId: 'u1',
            name: '甲',
            role: 'owner',
            isOnline: true,
            joinedAt: '2026-01-01',
            lastActiveAt: '2026-01-02',
          },
          { id: 'u2', userId: 'u2', name: '乙', role: 'member', isOnline: false },
        ],
        participantCount: 2,
      },
    })
    const res = await roomsClient.getParticipants('r1')
    const [url] = fetchMock.mock.calls[0] as unknown as [string]
    expect(url).toBe('/api/rooms/r1')
    expect(res.total).toBe(2)
    expect(res.participants).toHaveLength(2)
    expect(res.participants[0]).toMatchObject({
      id: 'u1',
      userName: '甲',
      role: 'owner',
      isOnline: true,
    })
  })

  it('error path rejects with status for standard nested error body', async () => {
    mockFetchOnce({ success: false, error: { type: 'FORBIDDEN', message: '无权操作' } }, false, 403)
    await expect(roomsClient.updateRoom('r1', { name: 'x' })).rejects.toMatchObject({ status: 403 })
  })
})
