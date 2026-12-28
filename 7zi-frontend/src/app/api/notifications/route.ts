/**
 * Notifications API Route
 *
 * REST API for managing notifications (CRUD operations)
 * Requires JWT authentication
 */

import { NextRequest } from 'next/server'
import {
  notificationService,
  NotificationType,
  NotificationPriority,
  NotificationFilter,
} from '@/lib/services/notification'
import {
  createSuccessResponse,
  createValidationError,
  createErrorResponse,
  createUnauthorizedError,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { authenticateJWT } from '@/lib/auth/api-auth'
import { withCSRF } from '@/lib/middleware/csrf'
import { createHotDataCache, CachePresets } from '@/lib/cache'
import { parseIntParamStrict } from '@/lib/api/pagination'

// Cache for notifications (short TTL due to frequent updates)
const notificationsCache = createHotDataCache<unknown>(CachePresets.SHORT)

/**
 * GET /api/notifications
 *
 * Get notifications with optional filters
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

    // Parse filters - user can only see their own notifications unless admin
    const filter: NotificationFilter = {
      // Enforce user ownership (non-admin can only see their own notifications)
      userId:
        authResult.role === 'admin' ? searchParams.get('userId') || undefined : authResult.userId,
    }

    // Enum whitelist（非法值回落为「不筛选」，与原 || 默认值语义一致）
    const rawType = searchParams.get('type')
    const validType: NotificationType | null =
      rawType === 'info' ||
      rawType === 'success' ||
      rawType === 'warning' ||
      rawType === 'error' ||
      rawType === 'task_assigned' ||
      rawType === 'task_completed' ||
      rawType === 'task_updated' ||
      rawType === 'message' ||
      rawType === 'system'
        ? rawType
        : null
    if (validType) {
      filter.type = validType
    }

    const rawPriority = searchParams.get('priority')
    const validPriority: NotificationPriority | null =
      rawPriority === 'low' ||
      rawPriority === 'medium' ||
      rawPriority === 'high' ||
      rawPriority === 'urgent'
        ? rawPriority
        : null
    if (validPriority) {
      filter.priority = validPriority
    }

    if (searchParams.get('teamId')) {
      filter.teamId = searchParams.get('teamId')!
    }

    if (searchParams.get('taskId')) {
      filter.taskId = searchParams.get('taskId')!
    }

    if (searchParams.get('read') !== null) {
      filter.read = searchParams.get('read') === 'true'
    }

    // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
    // since：缺失 -> NaN（不设置 filter.since）；非法 -> NaN（同样不设置）。
    // limit：缺失 -> NaN -> 回落默认 50；非法 -> NaN -> 回落默认 50。
    // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是非法值回落。
    const rawSince = parseIntParamStrict(searchParams.get('since'), { defaultValue: Number.NaN })
    if (Number.isFinite(rawSince)) {
      filter.since = rawSince
    }

    const rawLimit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: Number.NaN })
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50

    // Generate cache key (user-specific)
    const cacheKey = {
      userId: authResult.userId!,
      endpoint: 'notifications',
      params: { ...filter, limit },
      version: '1',
    }

    // Check cache first (only for non-filtered queries to keep cache manageable)
    if (!filter.type && !filter.priority && !filter.read && !filter.since) {
      const cachedResult = notificationsCache.get(cacheKey)
      if (cachedResult) {
        return createSuccessResponse(cachedResult)
      }
    }

    // Get notifications
    const notifications = notificationService.getNotifications(filter).slice(0, limit)

    // Get unread count
    const unreadCount = notificationService.getUnreadCount(filter)

    const response = {
      notifications,
      meta: {
        count: notifications.length,
        unreadCount,
      },
    }

    // Cache the response (only for non-filtered queries)
    if (!filter.type && !filter.priority && !filter.read && !filter.since) {
      notificationsCache.set(cacheKey, response)
    }

    return createSuccessResponse(response)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/notifications
 *
 * Create a new notification
 * Requires JWT authentication
 * Requires CSRF protection
 */
export const POST = withCSRF(async (request: NextRequest) => {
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

    // Create notification
    const notificationId = await notificationService.notify({
      type: body.type || NotificationType.INFO,
      priority: body.priority || NotificationPriority.MEDIUM,
      title: body.title,
      message: body.message,
      data: body.data,
      userId: body.userId,
      teamId: body.teamId,
      taskId: body.taskId,
      expiresAt: body.expiresAt,
    })

    // Invalidate user's notification cache since a new notification was added
    if (authResult.userId) {
      notificationsCache.deleteByUser(authResult.userId)
    }

    return createSuccessResponse(
      {
        id: notificationId,
        message: 'Notification created',
      },
      201
    )
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
})
