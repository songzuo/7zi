/**
 * Room Detail API Route
 *
 * GET /api/rooms/[id] - 获取房间详情
 * PATCH /api/rooms/[id] - 更新房间设置（仅房主/管理员）
 * DELETE /api/rooms/[id] - 删除房间（仅创建者）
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

// Cache for room details (short TTL due to frequent updates)
const roomDetailCache = createHotDataCache<unknown>(CachePresets.SHORT)

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * GET /api/rooms/[id] - 获取房间详情
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params

    // Check cache first
    const cacheKey = {
      endpoint: 'room-detail',
      params: { roomId: id },
      version: '1',
    }
    const cachedResult = roomDetailCache.get(cacheKey)
    if (cachedResult) {
      return createSuccessResponse(cachedResult)
    }

    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    // 获取当前用户
    const userId = request.headers.get('x-user-id') || 'dev-user'

    // 过滤敏感信息
    const publicRoom = {
      id: room.id,
      name: room.name,
      description: room.description,
      ownerId: room.ownerId,
      ownerName: room.ownerName,
      inviteCode: room.inviteCode,
      memberCount: room.memberCount,
      onlineCount: room.onlineCount,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      hasPassword: !!room.password,
      isOwner: userId === room.ownerId,
    }

    // 过滤成员敏感信息
    const participants = room.members.map(member => ({
      id: member.id,
      name: member.name,
      avatar: member.avatar,
      role: member.role,
      isOnline: member.isOnline,
      joinedAt: member.joinedAt,
    }))

    const response = { room: publicRoom, participants }

    // Cache the response
    roomDetailCache.set(cacheKey, response)

    return createSuccessResponse(response)
  } catch (error) {
    console.error('Failed to get room:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * PATCH /api/rooms/[id] - 更新房间设置
 *
 * 请求体与前端 RoomPanel/RoomDetail 的 settingsForm 一致：
 * { name?, description?, password?, maxMembers?, isPublic? }
 * 仅房主或管理员可修改；返回更新后的房间（剥离密码字段），
 * 与前端 `updateRoom(room.id, await response.json())` 期望一致。
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    const userId = request.headers.get('x-user-id') || 'dev-user'
    const actor = room.members.find(m => m.id === userId)
    if (room.ownerId !== userId && actor?.role !== 'admin') {
      return createForbiddenError('Only the room owner or an admin can update room settings')
    }

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{
      name?: string
      description?: string
      password?: string
    }>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    const updates: Partial<typeof room> = {}
    if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim()
    if (typeof body.description === 'string') updates.description = body.description
    // 空字符串表示不改密码（前端表单初始值即 ''），避免把密码清空
    if (typeof body.password === 'string' && body.password !== '') updates.password = body.password

    const updated = roomStore.updateRoom(id, updates)
    if (!updated) {
      return createErrorResponse(new Error('Failed to update room'), 500)
    }

    roomDetailCache.delete({ endpoint: 'room-detail', params: { roomId: id } })
    roomDetailCache.delete({ endpoint: 'rooms-list', params: {} })

    const { password: _password, ...publicRoom } = updated
    return createSuccessResponse(publicRoom)
  } catch (error) {
    console.error('Failed to update room:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * DELETE /api/rooms/[id] - 删除房间
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    // 获取当前用户
    const userId = request.headers.get('x-user-id') || 'dev-user'

    // 检查是否是房主
    if (room.ownerId !== userId) {
      return createForbiddenError('Only the room owner can delete the room')
    }

    const deleted = roomStore.deleteRoom(id)

    if (!deleted) {
      return createErrorResponse(new Error('Failed to delete room'), 500)
    }

    // Invalidate caches
    roomDetailCache.delete({ endpoint: 'room-detail', params: { roomId: id } })
    roomDetailCache.delete({ endpoint: 'rooms-list', params: {} })

    return createSuccessResponse({ message: 'Room deleted successfully' })
  } catch (error) {
    console.error('Failed to delete room:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
