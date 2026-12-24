/**
 * POST /api/notifications/test — 测试通知（R184-B F1）
 *
 * 供 websocket-stability-demo 等演示/联调入口发送一条测试通知。
 * 与 POST /api/notifications 同口径：JWT（管理员可为他人发送）+ CSRF，
 * 仅放宽标题/正文缺省值；不新建平行通知逻辑，直接复用 notificationService.notify。
 */

import { NextRequest } from 'next/server'
import {
  notificationService,
  NotificationType,
  NotificationPriority,
} from '@/lib/services/notification'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
  createUnauthorizedError,
  createForbiddenError,
} from '@/lib/api/error-handler'
import { authenticateJWT } from '@/lib/auth/api-auth'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { withCSRF } from '@/lib/middleware/csrf'

const VALID_TYPES = Object.values(NotificationType) as string[]
const VALID_PRIORITIES = Object.values(NotificationPriority) as string[]

export const POST = withCSRF(async (request: NextRequest) => {
  const authResult = await authenticateJWT(request)
  if (!authResult.authenticated) {
    return createUnauthorizedError(authResult.error || 'Authentication required')
  }

  try {
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    const type = typeof body.type === 'string' && body.type ? body.type : NotificationType.INFO
    const priority =
      typeof body.priority === 'string' && body.priority
        ? body.priority
        : NotificationPriority.MEDIUM
    if (!VALID_TYPES.includes(type))
      return createValidationError(`Invalid notification type: ${type}`)
    if (!VALID_PRIORITIES.includes(priority))
      return createValidationError(`Invalid priority: ${priority}`)

    const userId = typeof body.userId === 'string' && body.userId ? body.userId : undefined
    // 非管理员只能给自己发测试通知（与 GET 列表的归属过滤同口径）
    if (userId && authResult.role !== 'admin' && userId !== authResult.userId) {
      return createForbiddenError('Non-admin users can only send test notifications to themselves')
    }

    const notificationId = await notificationService.notify({
      type: type as NotificationType,
      priority: priority as NotificationPriority,
      title: typeof body.title === 'string' && body.title ? body.title : 'Test Notification',
      message:
        typeof body.message === 'string' && body.message
          ? body.message
          : 'This is a test notification',
      data: (body.data as Record<string, unknown> | undefined) ?? { test: true },
      userId,
      teamId: typeof body.teamId === 'string' ? body.teamId : undefined,
      taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
      expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : undefined,
    })

    return createSuccessResponse({ id: notificationId, test: true }, 201)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
})
