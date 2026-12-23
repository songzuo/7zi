/**
 * Room Member API Tests — PATCH/DELETE /api/rooms/[id]/members/[memberId]
 *
 * 契约摘要（读 src/app/api/rooms/[id]/members/[memberId]/route.ts + src/lib/api/rooms/store.ts 得到）：
 * - 身份来源：header `x-user-id`，缺省回落为 'dev-user'（无 Bearer / 无 JWT 校验）
 * - 房间不存在 → 404 NOT_FOUND「Room not found」
 * - PATCH：
 *   - 非房主 → 403 FORBIDDEN「Only the room owner can change member roles」
 *   - 成员不存在 → 404 NOT_FOUND「Member not found」
 *   - 目标角色为 owner → 400 BAD_REQUEST「Use ownership transfer to change the owner role」
 *   - body.role 缺失 / 非法 → 400 BAD_REQUEST「Invalid role: expected 'admin' or 'member'」
 *   - body 非法 JSON → 被 .catch(() => null) 兜住 → 400
 *   - 成功 → 200 { success:true, data:{ memberId, role }, timestamp }，并刷新成员 lastActiveAt
 * - DELETE：
 *   - 既非房主也非 admin → 403 FORBIDDEN「Only the room owner or an admin can remove members」
 *   - 成员不存在 → 404 NOT_FOUND「Member not found」
 *   - 目标是房主 → 403 FORBIDDEN「The room owner cannot be removed」
 *   - 操作者是 admin 且目标是 admin → 403 FORBIDDEN「Admins cannot remove other admins」
 *   - 成功 → 200 { success:true, data:{ message:'Member removed successfully' } }
 *   - memberCount 减 1，onlineCount 重算
 *
 * Mock 策略：使用真实 roomStore（内存 Map），通过 createRoom 造房，
 * 用 afterEach 清理 store，避免污染其它测试。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { roomStore } from '@/lib/api/rooms/store'
import { PATCH, DELETE } from '../route'

const OWNER_ID = 'owner-1'
const ADMIN_ID = 'admin-1'
const MEMBER_ID = 'member-1'
const OTHER_MEMBER_ID = 'member-2'

function params(id: string, memberId: string) {
  return { params: Promise.resolve({ id, memberId }) }
}

function memberReq(
  roomId: string,
  memberId: string,
  method: 'PATCH' | 'DELETE',
  opts: { userId?: string; body?: unknown; raw?: string } = {}
) {
  const headers: Record<string, string> = {}
  if (opts.userId !== undefined) headers['x-user-id'] = opts.userId

  return new NextRequest(
    `http://localhost:3000/api/rooms/${roomId}/members/${memberId}`,
    {
      method,
      body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
      headers,
    }
  )
}

function setupRoom() {
  const room = roomStore.createRoom({
    ownerId: OWNER_ID,
    ownerName: '房主',
    name: '测试房间',
    description: '描述',
    password: 'secret',
  })
  roomStore.updateRoom(room.id, {
    members: [
      ...room.members,
      {
        id: ADMIN_ID,
        name: '管理员',
        role: 'admin',
        isOnline: true,
        joinedAt: Date.now(),
        lastActiveAt: Date.now(),
      },
      {
        id: MEMBER_ID,
        name: '成员一',
        role: 'member',
        isOnline: true,
        joinedAt: Date.now(),
        lastActiveAt: Date.now(),
      },
      {
        id: OTHER_MEMBER_ID,
        name: '成员二',
        role: 'member',
        isOnline: false,
        joinedAt: Date.now(),
        lastActiveAt: Date.now(),
      },
    ],
    memberCount: 4,
    onlineCount: 3,
  })
  return room.id
}

afterEach(() => {
  for (const room of roomStore.getAllRooms()) {
    roomStore.deleteRoom(room.id)
  }
})

describe('Room Member API - PATCH /api/rooms/[id]/members/[memberId]', () => {
  // ---------------- 成功路径 ----------------
  it('房主把成员改为 admin 应返回 200 且 success=true', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('成功响应应含 memberId 与新 role', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(data.data.memberId).toBe(MEMBER_ID)
    expect(data.data.role).toBe('admin')
  })

  it('改角色后 store 中成员角色应同步更新', async () => {
    const roomId = setupRoom()

    await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )

    const room = roomStore.getRoomById(roomId)!
    expect(room.members.find(m => m.id === MEMBER_ID)?.role).toBe('admin')
  })

  it('改成 member 也应被接受', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, ADMIN_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, ADMIN_ID)
    )

    expect(response.status).toBe(200)
  })

  // ---------------- 鉴权 / 参数非法路径 ----------------
  it('房间不存在应返回 404 而非 500', async () => {
    const response = await PATCH(
      memberReq('nonexistent', MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'member' } }),
      params('nonexistent', MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.type).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Room not found')
  })

  it('非房主调用应返回 403', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: 'intruder', body: { role: 'member' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner can change member roles')
  })

  it('admin 调用改角色也应返回 403（仅房主可改）', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: ADMIN_ID, body: { role: 'member' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(403)
  })

  it('成员不存在应返回 404 Member not found', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, 'ghost-member', 'PATCH', { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, 'ghost-member')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.message).toBe('Member not found')
  })

  it('不能把房主角色改成 admin（应 400）', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, OWNER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, OWNER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.type).toBe('BAD_REQUEST')
    expect(data.error.message).toBe('Use ownership transfer to change the owner role')
  })

  it('body 缺 role 应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: {} }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe("Invalid role: expected 'admin' or 'member'")
  })

  it('role 为 owner 应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'owner' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('role 为任意字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 'superuser' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('role 为非字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: 123 } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  // ---------------- 边界值 ----------------
  it('空 body（非法 JSON）应被兜住为 400 而非 500', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, raw: 'not-json' }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe("Invalid role: expected 'admin' or 'member'")
  })

  it('role 为空字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { userId: OWNER_ID, body: { role: '' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('缺 x-user-id header 时应回落到 dev-user 并判为非房主 → 403', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      memberReq(roomId, MEMBER_ID, 'PATCH', { body: { role: 'member' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner can change member roles')
  })

  it('房主为 dev-user 时缺 header 也应可改角色', async () => {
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

    const response = await PATCH(
      memberReq(room.id, MEMBER_ID, 'PATCH', { body: { role: 'admin' } }),
      params(room.id, MEMBER_ID)
    )

    expect(response.status).toBe(200)
  })

  it('超长 memberId 应返回 404 而非 500', async () => {
    const roomId = setupRoom()
    const longId = 'x'.repeat(5000)

    const response = await PATCH(
      memberReq(roomId, longId, 'PATCH', { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, longId)
    )

    expect(response.status).toBe(404)
  })
})

describe('Room Member API - DELETE /api/rooms/[id]/members/[memberId]', () => {
  // ---------------- 成功路径 ----------------
  it('房主移除成员应返回 200 且 success=true', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Member removed successfully')
  })

  it('移除后 store 中不应再存在该成员', async () => {
    const roomId = setupRoom()

    await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, MEMBER_ID)
    )

    const room = roomStore.getRoomById(roomId)!
    expect(room.members.find(m => m.id === MEMBER_ID)).toBeUndefined()
  })

  it('移除后 memberCount 应减 1 且 onlineCount 应重算', async () => {
    const roomId = setupRoom()

    await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, MEMBER_ID)
    )

    const room = roomStore.getRoomById(roomId)!
    expect(room.memberCount).toBe(3)
    expect(room.onlineCount).toBe(2)
  })

  it('admin 移除普通成员应被允许', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE', { userId: ADMIN_ID }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(200)
  })

  it('房主移除 admin 成员应被允许', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, ADMIN_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, ADMIN_ID)
    )

    expect(response.status).toBe(200)
  })

  // ---------------- 鉴权 / 参数非法路径 ----------------
  it('房间不存在应返回 404 而非 500', async () => {
    const response = await DELETE(
      memberReq('nonexistent', MEMBER_ID, 'DELETE', { userId: OWNER_ID }),
      params('nonexistent', MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.message).toBe('Room not found')
  })

  it('普通成员调用应返回 403', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, OTHER_MEMBER_ID, 'DELETE', { userId: MEMBER_ID }),
      params(roomId, OTHER_MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner or an admin can remove members')
  })

  it('非成员身份调用应返回 403', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE', { userId: 'intruder' }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(403)
  })

  it('成员不存在应返回 404 Member not found', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, 'ghost-member', 'DELETE', { userId: OWNER_ID }),
      params(roomId, 'ghost-member')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.message).toBe('Member not found')
  })

  it('不能移除房主（应 403）', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, OWNER_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, OWNER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('The room owner cannot be removed')
  })

  it('admin 不能移除其它 admin（应 403）', async () => {
    const roomId = setupRoom()
    roomStore.updateRoom(roomId, {
      members: roomStore.getRoomById(roomId)!.members.map(m =>
        m.id === OTHER_MEMBER_ID ? { ...m, role: 'admin' as const } : m
      ),
    })

    const response = await DELETE(
      memberReq(roomId, OTHER_MEMBER_ID, 'DELETE', { userId: ADMIN_ID }),
      params(roomId, OTHER_MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Admins cannot remove other admins')
  })

  // ---------------- 边界值 ----------------
  it('缺 x-user-id header 时应回落到 dev-user 并判为非权限方 → 403', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, MEMBER_ID, 'DELETE'),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
  })

  it('空 memberId 应返回 404 而非 500', async () => {
    const roomId = setupRoom()

    const response = await DELETE(
      memberReq(roomId, '', 'DELETE', { userId: OWNER_ID }),
      params(roomId, '')
    )

    expect(response.status).toBe(404)
  })

  it('超长 memberId 应返回 404 而非 500', async () => {
    const roomId = setupRoom()
    const longId = 'x'.repeat(5000)

    const response = await DELETE(
      memberReq(roomId, longId, 'DELETE', { userId: OWNER_ID }),
      params(roomId, longId)
    )

    expect(response.status).toBe(404)
  })

  it('移除离线成员后 onlineCount 应保持不变', async () => {
    const roomId = setupRoom()

    await DELETE(
      memberReq(roomId, OTHER_MEMBER_ID, 'DELETE', { userId: OWNER_ID }),
      params(roomId, OTHER_MEMBER_ID)
    )

    const room = roomStore.getRoomById(roomId)!
    expect(room.memberCount).toBe(3)
    expect(room.onlineCount).toBe(3)
  })
})
