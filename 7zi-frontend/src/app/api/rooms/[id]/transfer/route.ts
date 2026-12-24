/**
 * Room Ownership Transfer API Route
 *
 * POST /api/rooms/[id]/transfer - 转让房主（仅当前房主）
 * 请求体：{ newOwnerId: string }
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

const roomDetailCache = createHotDataCache<unknown>(CachePresets.SHORT)

interface RouteParams {
  params: Promise<{ id: string }>
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    const userId = request.headers.get('x-user-id') || 'dev-user'
    if (room.ownerId !== userId) {
      return createForbiddenError('Only the room owner can transfer ownership')
    }

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{ newOwnerId?: string }>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data
    const newOwnerId = typeof body?.newOwnerId === 'string' ? body.newOwnerId : ''
    if (!newOwnerId) {
      return createBadRequestError('newOwnerId is required')
    }
    if (newOwnerId === userId) {
      return createBadRequestError('Cannot transfer ownership to yourself')
    }

    const newOwner = room.members.find(m => m.id === newOwnerId)
    if (!newOwner) {
      return createBadRequestError('New owner must be a room member')
    }

    const previousOwner = room.members.find(m => m.id === userId)
    if (previousOwner) previousOwner.role = 'admin'
    newOwner.role = 'owner'

    const updated = roomStore.updateRoom(id, {
      ownerId: newOwnerId,
      ownerName: newOwner.name,
      members: [...room.members],
    })
    if (!updated) {
      return createErrorResponse(new Error('Failed to transfer ownership'), 500)
    }

    roomDetailCache.delete({ endpoint: 'room-detail', params: { roomId: id } })
    roomDetailCache.delete({ endpoint: 'rooms-list', params: {} })

    const { password: _password, ...publicRoom } = updated
    return createSuccessResponse(publicRoom)
  } catch (error) {
    console.error('Failed to transfer room ownership:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
