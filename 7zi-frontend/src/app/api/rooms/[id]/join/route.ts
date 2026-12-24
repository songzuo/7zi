/**
 * Room Join API Route
 *
 * POST /api/rooms/[id]/join - 加入房间
 */

import { NextRequest } from 'next/server'
import { roomStore } from '@/lib/api/rooms/store'
import {
  withErrorHandling,
  createSuccessResponse,
  createNotFoundError,
  createBadRequestError,
  createUnauthorizedError,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { logger } from '@/lib/logger'
import { withCSRF } from '@/lib/middleware/csrf'

/**
 * POST /api/rooms/[id]/join - 加入房间
 * Requires CSRF protection
 */
export const POST = withErrorHandling(
  withCSRF(async (request: NextRequest, ...args: unknown[]) => {
    const { params } = args[0] as { params: Promise<{ id: string }> }
    const { id } = await params
    const room = roomStore.getRoomById(id)

    if (!room) {
      return createNotFoundError('Room not found')
    }

    // 获取当前用户
    const userId = request.headers.get('x-user-id') || 'dev-user'
    const userName = request.headers.get('x-user-name') || 'Developer'

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{ inviteCode?: string; password?: string }>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // 验证邀请码（如果提供）
    if (body.inviteCode && body.inviteCode !== room.inviteCode) {
      return createBadRequestError('Invalid invite code')
    }

    // 验证密码（如果房间有密码）
    if (room.password && !body.password && room.password !== body.password) {
      // 检查是否是房间成员
      const isMember = room.members.some(m => m.id === userId)
      if (!isMember) {
        return createUnauthorizedError('Password required')
      }
    }

    try {
      const updatedRoom = roomStore.joinRoom(id, { id: userId, name: userName }, body.password)

      if (!updatedRoom) {
        logger.error('Failed to join room', new Error('Room update failed'), { roomId: id, userId })
        throw new Error('Failed to join room')
      }

      return createSuccessResponse({
        room: {
          id: updatedRoom.id,
          name: updatedRoom.name,
          inviteCode: updatedRoom.inviteCode,
        },
      })
    } catch (error) {
      if (error instanceof Error && error.message === 'Incorrect password') {
        return createUnauthorizedError('Incorrect password')
      }
      throw error
    }
  })
)
