/**
 * Enhanced Notifications API Route
 *
 * Provides endpoints for managing notifications with all delivery channels
 * Requires JWT authentication
 */

import { NextRequest } from 'next/server'
import { enhancedNotificationService } from '@/lib/services/notification-enhanced'
import { NotificationType, NotificationPriority } from '@/lib/services/notification-types'
import { EmailRecipient } from '@/lib/services/email'
import {
  createSuccessResponse,
  createValidationError,
  createErrorResponse,
  createUnauthorizedError,
} from '../../../../lib/api/error-handler'
import { authenticateJWT } from '@/lib/auth/api-auth'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { parseIntParamStrict } from '@/lib/api/pagination'

/**
 * GET /api/notifications/enhanced
 *
 * Get notifications with enhanced features
 * Requires JWT authentication
 */
export async function GET(request: NextRequest) {
  // Authenticate user
  const authResult = await authenticateJWT(request)

  if (!authResult.authenticated) {
    return createUnauthorizedError(authResult.error || 'Authentication required')
  }

  try {
    const searchParams = request.nextUrl.searchParams

    // User can only see their own notifications unless admin
    const userId =
      authResult.role === 'admin' ? searchParams.get('userId') || undefined : authResult.userId

    const teamId = searchParams.get('teamId') || undefined
    const taskId = searchParams.get('taskId') || undefined
    const type = searchParams.get('type') as NotificationType | null
    const priority = searchParams.get('priority') as NotificationPriority | null
    const read =
      searchParams.get('read') === 'true'
        ? true
        : searchParams.get('read') === 'false'
          ? false
          : undefined
    // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
    // 未传 -> undefined / 50（保持原「不传即默认」语义）；
    // 传了但非法 -> NaN（与原 parseInt 行为一致，由下游 service 自行处理）。
    // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是 NaN。
    const since = searchParams.get('since')
      ? parseIntParamStrict(searchParams.get('since'), { defaultValue: Number.NaN })
      : undefined
    const limit = searchParams.get('limit')
      ? parseIntParamStrict(searchParams.get('limit'), { defaultValue: Number.NaN })
      : 50

    const notifications = enhancedNotificationService.getNotifications({
      userId,
      teamId,
      taskId,
      type: type || undefined,
      priority: priority || undefined,
      read,
      since,
      limit,
    })

    const unreadCount = enhancedNotificationService.getUnreadCount(userId)

    return createSuccessResponse({
      notifications,
      meta: {
        count: notifications.length,
        unreadCount,
      },
    })
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/notifications/enhanced
 *
 * Create and send a notification with all delivery channels
 * Requires JWT authentication
 */
export async function POST(request: NextRequest) {
  // Authenticate user
  const authResult = await authenticateJWT(request)

  if (!authResult.authenticated) {
    return createUnauthorizedError(authResult.error || 'Authentication required')
  }

  try {
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, any>>(request)
    if (!parsed.ok) {
      return createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // Validate required fields
    if (!body.title || !body.message) {
      return createValidationError('title and message are required')
    }

    // Prepare delivery options
    const options = {
      skipEmail: body.skipEmail === true,
      skipPush: body.skipPush === true,
      skipStorage: body.skipStorage === true,
      forceEmail: body.forceEmail === true,
      emailRecipients: body.emailRecipients as EmailRecipient[] | undefined,
    }

    // Send notification
    const result = await enhancedNotificationService.notify(
      {
        type: body.type || NotificationType.INFO,
        priority: body.priority || NotificationPriority.MEDIUM,
        title: body.title,
        message: body.message,
        data: body.data,
        userId: body.userId,
        teamId: body.teamId,
        taskId: body.taskId,
        expiresAt: body.expiresAt,
      },
      options
    )

    if (result.success) {
      return createSuccessResponse(
        {
          id: result.notificationId,
          emailSent: result.emailSent,
          message: 'Notification sent',
        },
        201
      )
    } else {
      return createErrorResponse(new Error(result.error || 'Failed to send notification'))
    }
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
