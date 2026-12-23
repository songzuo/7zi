/**
 * Room Member Role API Tests — PATCH /api/rooms/[id]/members/[memberId]/role
 *
 * 契约摘要（读 src/app/api/rooms/[id]/members/[memberId]/role/route.ts 得到）：
 * - 该子路由只导出 PATCH，且直接复用同级 [memberId]/route.ts 的 PATCH 处理器
 *   （`export function PATCH(request, context) { return patchMemberRole(request, context) }`），
 *   因此契约与 /api/rooms/[id]/members/[memberId] 的 PATCH 完全一致：
 *   - 身份来源：header `x-user-id`，缺省回落 'dev-user'（无 JWT 校验）
 *   - 房间不存在 → 404 NOT_FOUND「Room not found」
 *   - 非房主 → 403 FORBIDDEN「Only the room owner can change member roles」
 *   - 成员不存在 → 404 NOT_FOUND「Member not found」
 *   - 目标是 owner → 400 BAD_REQUEST「Use ownership transfer to change the owner role」
 *   - body.role 缺失/非法 → 400 BAD_REQUEST「Invalid role: expected 'admin' or 'member'」
 *   - 成功 → 200 { success:true, data:{ memberId, role }, timestamp }
 *
 * Mock 策略：使用真实 roomStore（内存 Map），通过 createRoom 造房，
 * 用 afterEach 清理 store，避免污染其它测试。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

import { roomStore } from '@/lib/api/rooms/store'
import { PATCH } from '../route'

const OWNER_ID = 'owner-1'
const MEMBER_ID = 'member-1'

function params(id: string, memberId: string) {
  return { params: Promise.resolve({ id, memberId }) }
}

function roleReq(
  roomId: string,
  memberId: string,
  opts: { userId?: string; body?: unknown; raw?: string } = {}
) {
  const headers: Record<string, string> = {}
  if (opts.userId !== undefined) headers['x-user-id'] = opts.userId

  return new NextRequest(
    `http://localhost:3000/api/rooms/${roomId}/members/${memberId}/role`,
    {
      method: 'PATCH',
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
    memberCount: 2,
    onlineCount: 2,
  })
  return room.id
}

afterEach(() => {
  for (const room of roomStore.getAllRooms()) {
    roomStore.deleteRoom(room.id)
  }
})

describe('Room Member Role API - PATCH /api/rooms/[id]/members/[memberId]/role', () => {
  // ---------------- 成功路径 ----------------
  it('房主把成员改为 admin 应返回 200 且 success=true', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('成功响应应含 memberId 与新 role', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(data.data.memberId).toBe(MEMBER_ID)
    expect(data.data.role).toBe('admin')
  })

  it('改角色后 store 中成员角色应同步更新', async () => {
    const roomId = setupRoom()

    await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )

    const room = roomStore.getRoomById(roomId)!
    expect(room.members.find(m => m.id === MEMBER_ID)?.role).toBe('admin')
  })

  it('改成 member 也应被接受', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(200)
  })

  it('成功响应应带 timestamp', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'admin' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
  })

  // ---------------- 鉴权 / 参数非法路径 ----------------
  it('房间不存在应返回 404 而非 500', async () => {
    const response = await PATCH(
      roleReq('nonexistent', MEMBER_ID, { userId: OWNER_ID, body: { role: 'member' } }),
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
      roleReq(roomId, MEMBER_ID, { userId: 'intruder', body: { role: 'member' } }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.message).toBe('Only the room owner can change member roles')
  })

  it('成员不存在应返回 404 Member not found', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, 'ghost-member', { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, 'ghost-member')
    )
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.message).toBe('Member not found')
  })

  it('不能把房主角色改掉（应 400）', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, OWNER_ID, { userId: OWNER_ID, body: { role: 'admin' } }),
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
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: {} }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe("Invalid role: expected 'admin' or 'member'")
  })

  it('role 为 owner 应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'owner' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('role 为任意字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 'superuser' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('role 为非字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: 123 } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  // ---------------- 边界值 ----------------
  it('空 body（非法 JSON）应被兜住为 400 而非 500', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, raw: 'not-json' }),
      params(roomId, MEMBER_ID)
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe("Invalid role: expected 'admin' or 'member'")
  })

  it('role 为空字符串应返回 400', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { userId: OWNER_ID, body: { role: '' } }),
      params(roomId, MEMBER_ID)
    )

    expect(response.status).toBe(400)
  })

  it('缺 x-user-id header 时应回落到 dev-user 并判为非房主 → 403', async () => {
    const roomId = setupRoom()

    const response = await PATCH(
      roleReq(roomId, MEMBER_ID, { body: { role: 'member' } }),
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
      roleReq(room.id, MEMBER_ID, { body: { role: 'admin' } }),
      params(room.id, MEMBER_ID)
    )

    expect(response.status).toBe(200)
  })

  it('超长 memberId 应返回 404 而非 500', async () => {
    const roomId = setupRoom()
    const longId = 'x'.repeat(5000)

    const response = await PATCH(
      roleReq(roomId, longId, { userId: OWNER_ID, body: { role: 'member' } }),
      params(roomId, longId)
    )

    expect(response.status).toBe(404)
  })
})
