/**
 * Socket.IO Setup API Route
 *
 * Initializes the Socket.IO server for real-time notifications.
 * Requires JWT authentication with admin role for initialization.
 */

import { NextRequest, NextResponse } from 'next/server'
import { notificationService } from '@/lib/services/notification'
import { logger } from '@/lib/logger'
import { createServer } from 'http'
import {
  createSuccessResponse,
  createErrorResponse,
  createUnauthorizedError,
  createForbiddenError,
} from '../../../../lib/api/error-handler'
import { authenticateJWT } from '@/lib/auth/api-auth'

/**
 * 解析 Socket.IO 服务端口。
 *
 * 契约：返回值恒为 number —— 环境变量不存在 / 非法时回落默认值 3001。
 * 修复前此处直接取 `process.env.NOTIFICATION_SOCKET_PORT || 3001`，
 * 导致响应里的 `port` 字段在 string（'4321'）与 number（3001）之间漂移。
 */
const DEFAULT_SOCKET_PORT = 3001

/**
 * 本路由实际监听过的端口（用于「已初始化」分支回填 port 字段）。
 * 修复前该分支根本不返回 port，导致 port 在不同响应中时有时无。
 */
let activeSocketPort: number | null = null

function resolveSocketPort(): number {
  const raw = process.env.NOTIFICATION_SOCKET_PORT

  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_SOCKET_PORT
  }

  const parsed = Number(raw)

  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    logger.warn(
      `[Socket.IO] Invalid NOTIFICATION_SOCKET_PORT "${raw}", fallback to ${DEFAULT_SOCKET_PORT}`
    )
    return DEFAULT_SOCKET_PORT
  }

  return parsed
}

/**
 * GET /api/notifications/socket
 *
 * Returns Socket.IO server status and configuration
 * Requires admin role
 */
export async function GET(request: NextRequest) {
  // Authenticate user
  const authResult = await authenticateJWT(request)

  if (!authResult.authenticated) {
    return createUnauthorizedError(authResult.error || 'Authentication required')
  }

  // Only admin can view socket status
  if (authResult.role !== 'admin') {
    return createForbiddenError('Admin role required to view socket status')
  }

  const io = notificationService.getIO()

  return createSuccessResponse({
    initialized: !!io,
    message: io ? 'Socket.IO server is running' : 'Socket.IO server not initialized yet',
  })
}

/**
 * POST /api/notifications/socket
 *
 * Initialize Socket.IO server (typically called on server startup)
 * Requires admin role
 */
export async function POST(request: NextRequest) {
  // Authenticate user
  const authResult = await authenticateJWT(request)

  if (!authResult.authenticated) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unauthorized',
        message: authResult.error || 'Authentication required',
      },
      { status: 401 }
    )
  }

  // Only admin can initialize socket server
  if (authResult.role !== 'admin') {
    return createForbiddenError('Admin role required to initialize socket server')
  }

  try {
    const io = notificationService.getIO()

    if (io) {
      return createSuccessResponse({
        message: 'Socket.IO server already initialized',
        port: activeSocketPort ?? resolveSocketPort(),
      })
    }

    // Create a simple HTTP server for Socket.IO
    const httpServer = createServer()

    // 【修复后】initialize() 是 async，必须 await：
    // 1) 否则初始化失败不会落入下方 catch，接口会误报 200「已初始化」；
    // 2) 否则产生的 rejected Promise 无 catch，会触发 unhandledRejection。
    await notificationService.initialize(httpServer)

    // Start the server on a different port（端口恒为 number，见 resolveSocketPort）
    const SOCKET_PORT = resolveSocketPort()
    httpServer.listen(SOCKET_PORT, () => {
      logger.debug(`[Socket.IO] Server listening on port ${SOCKET_PORT}`)
    })
    activeSocketPort = SOCKET_PORT

    // Set up periodic cleanup
    setInterval(
      () => {
        notificationService.cleanupExpired()
      },
      5 * 60 * 1000
    ) // Every 5 minutes

    return createSuccessResponse({
      message: 'Socket.IO server initialized',
      port: SOCKET_PORT,
    })
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
