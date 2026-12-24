/**
 * Feedback Response API
 *
 * POST /api/feedback/response - Add admin response to feedback
 */

import { NextRequest } from 'next/server'
import { feedbackStorage } from '@/lib/db/feedback-storage'
import { validateAndSanitizeBody, sanitizeHtml } from '@/lib/validation-schemas'
import { z } from 'zod'
import {
  createSuccessResponse,
  createForbiddenError,
  createBadRequestError,
  createNotFoundError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { withCSRF } from '@/lib/middleware/csrf'

/**
 * Initialize feedback storage
 */
feedbackStorage.initialize()

/**
 * Response submission schema
 */
const responseSubmissionSchema = z.object({
  feedbackId: z.string(),
  response: z.string().min(1, '回复内容不能为空'),
  adminId: z.string(),
  adminName: z.string(),
})

/**
 * Helper: Extract user info from request headers
 */
function getUserInfo(request: NextRequest) {
  const userId = request.headers.get('x-user-id') || 'anonymous'
  const userName = request.headers.get('x-user-name') || 'Anonymous User'
  const userEmail = request.headers.get('x-user-email') || 'anonymous@example.com'
  const userRole = request.headers.get('x-user-role') || 'user'

  return { userId, userName, userEmail, userRole }
}

/**
 * POST /api/feedback/response - Add admin response
 */
export const POST = withCSRF(async (request: NextRequest) => {
  try {
    const { userId: _userId, userName: _userName, userEmail, userRole } = getUserInfo(request)

    // Check admin permission
    if (userRole !== 'admin') {
      return createForbiddenError('需要管理员权限')
    }

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // Validate input
    const validationResult = await validateAndSanitizeBody(body, responseSubmissionSchema)

    if (!validationResult.success) {
      return createBadRequestError('Validation Error', {
        errors: validationResult.errors.map((err: z.ZodIssue) => ({
          field: err.path.join('.'),
          message: err.message,
        })),
      })
    }

    const { feedbackId, response, adminId, adminName } = validationResult.data

    // Update feedback with admin response
    const updated = feedbackStorage.updateFeedback(feedbackId, {
      adminResponse: sanitizeHtml(response),
      adminId,
      adminName,
      status: 'in_progress',
    })

    if (!updated) {
      return createNotFoundError('反馈不存在')
    }

    // Add comment
    feedbackStorage.addComment(feedbackId, adminId, adminName, userEmail, response, true)

    return createSuccessResponse({
      message: '回复已发送',
      data: updated,
    })
  } catch (error) {
    console.error('[Feedback Response API] POST error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
})
