/**
 * Room Ownership Transfer API Tests — POST /api/rooms/[id]/transfer
 *
 * 契约摘要（读 src/app/api/rooms/[id]/transfer/route.ts + src/lib/api/rooms/store.ts 得到）：
 * - 身份来源：header `x-user-id`，缺省回落为 'dev-user'（无 Bearer / 无 JWT 校验）
 * - 房间不存在 → 404 NOT_FOUND「Room not found」
 * - 非房主调用 → 403 FORBIDDEN「Only the room owner can transfer ownership」
 * - body 缺 newOwnerId / 非字符串 → 400 BAD_REQUEST「newOwnerId is required」
 * - newOwnerId === 当前用户 → 400「Cannot transfer ownership to yourself」
 * - newOwnerId 不在 members 中 → 400「New owner must be a room member」
 * - 成功 → 200 { success:true, data: Room（去掉 password 字段）, timestamp }
 *   - 原房主 role 降级为 'admin'，新房主 role 变为 'owner'，ownerId/ownerName 更新
 * - body 非法 JSON → 被 .catch(() => null) 兜住 → 400（不是 500）
 *
 * Mock 策略：使用真实 roomStore（内存 Map），通过 createRoom 造房，
 * 用 afterEach 清理 store，避免污染其他测试。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { roomStore } from '@/lib/api/rooms/store'
import { POST } from '../route'

const OWNER_ID = 'owner-1'
const MEMBER_ID = 'member-1'

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function transferRequest(roomId: string, body: unknown, opts: { userId?: string; raw?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.userId !== undefined) headers['x-user-id'] = opts.userId

  return new NextRequest(`http://localhost:3000/api/rooms/${roomId}/transfer`, {
    method: 'POST',
    body: opts.raw ?? JSON.stringify(body),
    headers,
  })
}

function setupRoom() {
  const room = roomStore.createRoom({
    ownerId: OWNER_ID,
    ownerName: '房主',
    name: '测试房间',
    description: '描述',
    password: 'secret',
  })
  // 追加一个普通成员
  roomStore.updateRoom(room.id, {
    members: [
      ...room.members,
      {
        id: MEMBER_ID,
        name: '成员一',
        role: 'member',
        isOnline: true,
        joinedAt: Date.now(),
        lastActiveAt: Date.now(),
      },
    ],
  })
  return room.id
}

afterEach(() => {
  for (const room of roomStore.getAllRooms()) {
    roomStore.deleteRoom(room.id)
  }
})

describe('Room Transfer API - POST /api/rooms/[id]/transfer', () => {
  // ---------------- 成功路径 ----------------
  it('房主转让给成员应返回 200 且 success=true', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeDefined()
  })

  it('成功响应中 ownerId/ownerName 应更新为新房主', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(data.data.ownerId).toBe(MEMBER_ID)
    expect(data.data.ownerName).toBe('成员一')
  })

  it('新房主 role 应变为 owner，原房主降级为 admin', async () => {
    const roomId = setupRoom()

    await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )

    const room = roomStore.getRoomById(roomId)!
    const newOwner = room.members.find(m => m.id === MEMBER_ID)
    const previousOwner = room.members.find(m => m.id === OWNER_ID)
    expect(newOwner?.role).toBe('owner')
    expect(previousOwner?.role).toBe('admin')
  })

  it('成功响应不应泄露 password 字段', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(data.data.password).toBeUndefined()
  })

  it('成功响应应保留 Room 契约字段', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(typeof data.data.id).toBe('string')
    expect(typeof data.data.name).toBe('string')
    expect(typeof data.data.inviteCode).toBe('string')
    expect(Array.isArray(data.data.members)).toBe(true)
    expect(typeof data.data.memberCount).toBe('number')
  })

  // ---------------- 鉴权 / 参数非法路径 ----------------
  it('房间不存在应返回 404 而非 500', async () => {
    const response = await POST(
      transferRequest('nonexistent-room', { newOwnerId: MEMBER_ID }, { userId: OWNER_ID }),
      params('nonexistent-room')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.message).toBe('Room not found')
  })

  it('非房主调用应返回 403', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: OWNER_ID }, { userId: 'intruder' }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner can transfer ownership')
  })

  it('缺 newOwnerId 应返回 400', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, {}, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('newOwnerId is required')
  })

  it('newOwnerId 为非字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: 123 }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('newOwnerId is required')
  })

  it('转让给自己应返回 400', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: OWNER_ID }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Cannot transfer ownership to yourself')
  })

  it('新房主不是成员应返回 400', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: 'not-a-member' }, { userId: OWNER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('New owner must be a room member')
  })

  // ---------------- 边界值 ----------------
  it('空 body（非法 JSON）应被兜住为 400 而非 500', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, undefined, { userId: OWNER_ID, raw: 'not-json' }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('newOwnerId is required')
  })

  it('newOwnerId 为空字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: '' }, { userId: OWNER_ID }),
      params(roomId)
    )

    expect(response.status).toBe(400)
  })

  it('超长 newOwnerId 应返回 400 而非 500', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: 'x'.repeat(50000) }, { userId: OWNER_ID }),
      params(roomId)
    )

    expect(response.status).toBe(400)
    expect(response.status).not.toBe(500)
  })

  it('缺 x-user-id header 时应回落到 dev-user 并判为非房主 → 403', async () => {
    const roomId = setupRoom()

    const response = await POST(
      transferRequest(roomId, { newOwnerId: MEMBER_ID }),
      params(roomId)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner can transfer ownership')
  })

  it('房主为 dev-user 时缺 header 也应可转让', async () => {
    const room = roomStore.createRoom({
      ownerId: 'dev-user',
      ownerName: '开发者',
      name: '开发房',
    })
    roomStore.updateRoom(room.id, {
      members: [
        ...room.members,
        {
          id: MEMBER_ID,
          name: '成员一',
          role: 'member',
          isOnline: true,
          joinedAt: Date.now(),
          lastActiveAt: Date.now(),
        },
      ],
    })

    const response = await POST(
      transferRequest(room.id, { newOwnerId: MEMBER_ID }),
      params(room.id)
    )

    expect(response.status).toBe(200)
  })
})
