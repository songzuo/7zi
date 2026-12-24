/**
 * Room Member API Route
 *
 * PATCH /api/rooms/[id]/members/[memberId]/role - 修改成员角色（仅房主）
 * DELETE /api/rooms/[id]/members/[memberId] - 移除成员（房主或管理员，不能移除房主）
 */

import { NextRequest } from 'next/server'
import { roomStore } from '@/lib/api/rooms/store'
import {
  createSuccessResponse,
  createNotFoundError,
  createForbiddenError,
  createBadRequestError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { createHotDataCache, CachePresets } from '@/lib/cache'
import type { RoomMemberRole } from '@/types/rooms'

// 与详情路由共用缓存键约定，变更后失效
const roomDetailCache = createHotDataCache<unknown>(CachePresets.SHORT)

interface RouteParams {
  params: Promise<{ id: string; memberId: string }>
}

function invalidateRoomCaches(roomId: string) {
  roomDetailCache.delete({ endpoint: 'room-detail', params: { roomId } })
  roomDetailCache.delete({ endpoint: 'rooms-list', params: {} })
}

const VALID_ROLES: RoomMemberRole[] = ['admin', 'member']

/**
 * PATCH /api/rooms/[id]/members/[memberId]/role - 修改成员角色
 *
 * 请求体：{ role: 'admin' | 'member' }
 * 仅房主可操作；不能把他人（或自己）改成 owner，owner 只能通过转让变更。
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, memberId } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    const userId = request.headers.get('x-user-id') || 'dev-user'
    if (room.ownerId !== userId) {
      return createForbiddenError('Only the room owner can change member roles')
    }

    const target = room.members.find(m => m.id === memberId)
    if (!target) {
      return createNotFoundError('Member not found')
    }
    if (target.role === 'owner') {
      return createBadRequestError('Use ownership transfer to change the owner role')
    }

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{ role?: RoomMemberRole }>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data
    const role = body?.role as RoomMemberRole | undefined
    if (!role || !VALID_ROLES.includes(role)) {
      return createBadRequestError("Invalid role: expected 'admin' or 'member'")
    }

    target.role = role
    target.lastActiveAt = Date.now()
    roomStore.updateRoom(id, { members: [...room.members] })

    invalidateRoomCaches(id)
    return createSuccessResponse({ memberId, role })
  } catch (error) {
    console.error('Failed to change member role:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * DELETE /api/rooms/[id]/members/[memberId] - 移除成员
 *
 * 房主或管理员可操作；不能移除房主；
 * 管理员不能移除其他管理员（与前端 RoomPanel 的权限分层保持一致）。
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, memberId } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    const userId = request.headers.get('x-user-id') || 'dev-user'
    const actor = room.members.find(m => m.id === userId)
    const isOwner = room.ownerId === userId
    if (!isOwner && actor?.role !== 'admin') {
      return createForbiddenError('Only the room owner or an admin can remove members')
    }

    const target = room.members.find(m => m.id === memberId)
    if (!target) {
      return createNotFoundError('Member not found')
    }
    if (target.role === 'owner') {
      return createForbiddenError('The room owner cannot be removed')
    }
    if (!isOwner && target.role === 'admin') {
      return createForbiddenError('Admins cannot remove other admins')
    }

    roomStore.updateRoom(id, {
      members: room.members.filter(m => m.id !== memberId),
      memberCount: Math.max(0, room.memberCount - 1),
      onlineCount: room.members.filter(m => m.id !== memberId && m.isOnline).length,
    })

    invalidateRoomCaches(id)
    return createSuccessResponse({ message: 'Member removed successfully' })
  } catch (error) {
    console.error('Failed to remove member:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
