/**
 * Feedback API Routes
 *
 * Provides endpoints for feedback management:
 * - POST /api/feedback - Submit feedback
 * - GET /api/feedback - List feedbacks (with filters)
 * - GET /api/feedback/stats - Get statistics
 * - PATCH /api/feedback - Update feedback status/response
 * - DELETE /api/feedback - Delete feedback
 * - POST /api/feedback/response - Add admin response
 * - GET /api/feedback/export - Export feedbacks
 *
 * Rate limits applied to sensitive endpoints
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  feedbackStorage,
  type Feedback,
  type FeedbackFilter,
  type FeedbackRating,
} from '@/lib/db/feedback-storage'
import { validateAndSanitizeBody, sanitizeHtml } from '@/lib/validation-schemas'
import { z } from 'zod'
import { withAdmin, withAuth, type AuthResult } from '@/lib/auth/api-auth'
import { withRateLimit, RATE_LIMIT_PRESETS } from '@/lib/api-rate-limit'
import {
  createSuccessResponse,
  createBadRequestError,
  createNotFoundError,
  createErrorResponse,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { withCSRF } from '@/lib/middleware/csrf'
import { parseIntParamStrict } from '@/lib/api/pagination'

/**
 * Initialize feedback storage
 */
feedbackStorage.initialize()

/**
 * Feedback submission schema
 */
const feedbackSubmissionSchema = z.object({
  type: z.enum(['bug', 'feature', 'improvement', 'complaint', 'praise', 'other']),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  title: z.string().min(1, '标题不能为空').max(100, '标题最多100个字符'),
  description: z.string().min(10, '描述至少10个字符').max(1000, '描述最多1000个字符'),
  url: z.string().url().optional().or(z.literal('')),
  email: z.string().email().optional(),
  attachments: z.array(z.string().max(500)).max(5, '最多上传5个附件').optional(),
  tags: z.array(z.string()).max(10, '最多10个标签').optional(),
  rating: z.number().int().min(1).max(5).optional(),
})

/**
 * Feedback update schema
 */
const feedbackUpdateSchema = z.object({
  feedbackId: z.string(),
  status: z.enum(['pending', 'in_progress', 'resolved', 'closed', 'rejected']).optional(),
  adminResponse: z.string().optional(),
  adminId: z.string().optional(),
  adminName: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
})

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
 * GET /api/feedback - List feedbacks
 */
async function handleGET(request: NextRequest, context: { user: AuthResult }) {
  try {
    const { userId, role: userRole } = context.user
    const { searchParams } = new URL(request.url)

    // R347-A：裸 parseInt 收敛到 @/lib/api/pagination。
    // page/limit：缺失 -> 默认值；非法 -> NaN -> 下方 isFinite 守卫回落默认值（不钳制，
    // 以保留原 page<1 / limit<1 / limit>100 的 400 边界语义）。
    // rating/dateFrom/dateTo：缺失或非法 -> NaN，由下方 Number.isFinite 守卫跳过入 filter。
    // 语义差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀当成 10，而是非法值回落。
    const rawPage = parseIntParamStrict(searchParams.get('page'), { defaultValue: 1 })
    const rawLimit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: 20 })
    const rawRating = parseIntParamStrict(searchParams.get('rating'), { defaultValue: Number.NaN })
    const rawDateFrom = parseIntParamStrict(searchParams.get('dateFrom'), {
      defaultValue: Number.NaN,
    })
    const rawDateTo = parseIntParamStrict(searchParams.get('dateTo'), { defaultValue: Number.NaN })
    const page = Number.isFinite(rawPage) ? rawPage : 1
    const limit = Number.isFinite(rawLimit) ? rawLimit : 20
    const searchQuery = searchParams.get('q')

    // Validate pagination（保留原 400 语义；NaN 经上面的回落不再绕过边界检查）
    if (page < 1 || limit < 1 || limit > 100) {
      return createBadRequestError('Invalid pagination parameters')
    }

    // Enum whitelist（非法值回落为「不筛选」，与原 || 默认值语义一致）
    const rawType = searchParams.get('type')
    const type: Feedback['type'] | null =
      rawType === 'bug' ||
      rawType === 'feature' ||
      rawType === 'improvement' ||
      rawType === 'complaint' ||
      rawType === 'praise' ||
      rawType === 'other'
        ? rawType
        : null
    const rawPriority = searchParams.get('priority')
    const priority: Feedback['priority'] | null =
      rawPriority === 'low' ||
      rawPriority === 'medium' ||
      rawPriority === 'high' ||
      rawPriority === 'urgent'
        ? rawPriority
        : null
    const rawStatus = searchParams.get('status')
    const status: Feedback['status'] | null =
      rawStatus === 'pending' ||
      rawStatus === 'in_progress' ||
      rawStatus === 'resolved' ||
      rawStatus === 'closed' ||
      rawStatus === 'rejected'
        ? rawStatus
        : null

    // Build filter
    const filter: FeedbackFilter = {}

    // Non-admin users can only see their own feedbacks
    if (userRole !== 'admin') {
      filter.userId = userId
    }

    if (type) filter.type = type
    if (priority) filter.priority = priority
    if (status) filter.status = status
    if (Number.isFinite(rawRating) && rawRating >= 1 && rawRating <= 5) {
      filter.rating = rawRating as FeedbackRating
    }
    if (searchQuery) filter.searchQuery = searchQuery
    if (Number.isFinite(rawDateFrom)) filter.dateFrom = rawDateFrom
    if (Number.isFinite(rawDateTo)) filter.dateTo = rawDateTo

    // Fetch feedbacks
    const result = feedbackStorage.getFeedbacks(
      filter,
      { field: 'createdAt', order: 'desc' },
      page,
      limit
    )

    return createSuccessResponse(result)
  } catch (error) {
    console.error('[Feedback API] GET error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const GET = withAuth(handleGET)

/**
 * POST /api/feedback - Submit feedback
 *
 * Rate limit: 10 requests per minute
 */
async function handlePOST(request: NextRequest, context: { user: AuthResult }) {
  try {
    const userId = context.user.userId!
    const username = context.user.username!

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // Validate input
    const validationResult = await validateAndSanitizeBody(body, feedbackSubmissionSchema, 'html')

    if (!validationResult.success) {
      return NextResponse.json(
        {
          success: false,
          errors: validationResult.errors.map(err => ({
            field: err.path.join('.'),
            message: err.message,
          })),
        },
        { status: 400 }
      )
    }

    const { type, priority, title, description, url, attachments, tags, rating } =
      validationResult.data

    // Create feedback
    const feedback = feedbackStorage.createFeedback({
      userId,
      userName: username,
      userEmail: `${userId}@example.com`,
      type,
      priority: priority ?? 'medium',
      status: 'pending',
      title: sanitizeHtml(title),
      description: sanitizeHtml(description),
      url: url || undefined,
      attachments: attachments || [],
      tags: tags || [],
      rating: rating as FeedbackRating,
    })

    return NextResponse.json(
      {
        success: true,
        message: `感谢您提交反馈！我们会尽快处理您的${type === 'bug' ? '问题报告' : type === 'feature' ? '功能建议' : '反馈'}。`,
        data: {
          id: feedback.id,
          type: feedback.type,
          title: feedback.title,
          status: feedback.status,
          createdAt: feedback.createdAt,
        },
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('[Feedback API] POST error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

// Apply both authentication and rate limiting to POST, with CSRF protection
// TODO: Fix middleware chain type compatibility - withAuth expects context but withRateLimit doesn't pass it
export const POST = withAuth(
  withRateLimit(RATE_LIMIT_PRESETS.moderate, withCSRF(handlePOST)) as any
)

/**
 * PATCH /api/feedback - Update feedback
 * Requires admin authentication
 */
async function handlePATCH(request: NextRequest, context: { user: AuthResult }) {
  try {
    const { userId, username: userName } = context.user

    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createBadRequestError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
    }
    const body = parsed.data

    // Validate input
    const validationResult = await validateAndSanitizeBody(body, feedbackUpdateSchema)

    if (!validationResult.success) {
      return createBadRequestError('Validation Error', {
        errors: validationResult.errors.map(err => ({
          field: err.path.join('.'),
          message: err.message,
        })),
      })
    }

    const { feedbackId, status, adminResponse, adminId, adminName, priority } =
      validationResult.data

    // Build updates
    const updates: Partial<Feedback> = {}

    if (status) {
      updates.status = status

      // Set resolved_at or closed_at
      if (status === 'resolved') {
        updates.resolvedAt = Date.now()
      } else if (status === 'closed') {
        updates.closedAt = Date.now()
      }
    }

    if (adminResponse) {
      updates.adminResponse = sanitizeHtml(adminResponse)
      updates.adminId = adminId || userId
      updates.adminName = adminName || userName
    }

    if (priority) {
      updates.priority = priority
    }

    // Update feedback
    const updated = feedbackStorage.updateFeedback(feedbackId, updates)

    if (!updated) {
      return createNotFoundError('反馈不存在')
    }

    // Add comment if admin response is provided
    if (adminResponse && adminId && adminName) {
      feedbackStorage.addComment(
        feedbackId,
        adminId,
        adminName,
        `${adminId}@example.com`,
        adminResponse,
        true
      )
    }

    return createSuccessResponse({
      message: '反馈已更新',
      data: updated,
    })
  } catch (error) {
    console.error('[Feedback API] PATCH error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const PATCH = withAdmin(withCSRF(handlePATCH))

/**
 * DELETE /api/feedback - Delete feedback
 * Requires admin authentication
 */
async function handleDELETE(request: NextRequest, _context: { user: AuthResult }) {
  try {
    const { searchParams } = new URL(request.url)
    const feedbackId = searchParams.get('id')

    if (!feedbackId) {
      return createBadRequestError('缺少反馈 ID')
    }

    // Delete feedback
    const deleted = feedbackStorage.deleteFeedback(feedbackId)

    if (!deleted) {
      return createNotFoundError('反馈不存在')
    }

    return createSuccessResponse({ message: '反馈已删除' })
  } catch (error) {
    console.error('[Feedback API] DELETE error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const DELETE = withAdmin(withCSRF(handleDELETE))

/**
 * GET /api/feedback/stats - Get statistics
 * Requires admin authentication
 */
async function handleGET_STATS(_request: NextRequest, _context: { user: AuthResult }) {
  try {
    // Get stats
    const stats = feedbackStorage.getStats()

    return createSuccessResponse({ stats })
  } catch (error) {
    console.error('[Feedback API] GET_STATS error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const GET_STATS = withAdmin(handleGET_STATS)

/**
 * POST /api/feedback/response - Add admin response
 * Requires admin authentication
 */
async function handlePOST_RESPONSE(request: NextRequest, context: { user: AuthResult }) {
  try {
    const { userId: _userId } = context.user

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
        errors: validationResult.errors.map(err => ({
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
    feedbackStorage.addComment(
      feedbackId,
      adminId,
      adminName,
      `${adminId}@example.com`,
      response,
      true
    )

    return createSuccessResponse({
      message: '回复已发送',
      data: updated,
    })
  } catch (error) {
    console.error('[Feedback API] POST_RESPONSE error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const POST_RESPONSE = withAdmin(withCSRF(handlePOST_RESPONSE))

/**
 * GET /api/feedback/export - Export feedbacks as CSV
 * Requires admin authentication
 */
async function handleGET_EXPORT(request: NextRequest, _context: { user: AuthResult }) {
  try {
    const { searchParams } = new URL(request.url)
    const rawType = searchParams.get('type')
    const type: Feedback['type'] | null =
      rawType === 'bug' ||
      rawType === 'feature' ||
      rawType === 'improvement' ||
      rawType === 'complaint' ||
      rawType === 'praise' ||
      rawType === 'other'
        ? rawType
        : null
    const rawPriority = searchParams.get('priority')
    const priority: Feedback['priority'] | null =
      rawPriority === 'low' ||
      rawPriority === 'medium' ||
      rawPriority === 'high' ||
      rawPriority === 'urgent'
        ? rawPriority
        : null
    const rawStatus = searchParams.get('status')
    const status: Feedback['status'] | null =
      rawStatus === 'pending' ||
      rawStatus === 'in_progress' ||
      rawStatus === 'resolved' ||
      rawStatus === 'closed' ||
      rawStatus === 'rejected'
        ? rawStatus
        : null

    // Build filter
    const filter: FeedbackFilter = {}
    if (type) filter.type = type
    if (priority) filter.priority = priority
    if (status) filter.status = status

    // Fetch all feedbacks
    const result = feedbackStorage.getFeedbacks(
      filter,
      { field: 'createdAt', order: 'desc' },
      1,
      10000
    )

    // Generate CSV
    const headers = [
      'ID',
      '用户',
      '邮箱',
      '类型',
      '优先级',
      '状态',
      '标题',
      '描述',
      '评分',
      'URL',
      '标签',
      '创建时间',
    ]
    const rows = result.feedbacks.map(f => [
      f.id,
      f.userName,
      f.userEmail,
      f.type,
      f.priority,
      f.status,
      `"${f.title.replace(/"/g, '""')}"`,
      `"${f.description.replace(/"/g, '""').replace(/\n/g, ' ')}"`,
      f.rating || '',
      f.url || '',
      f.tags.join('; '),
      new Date(f.createdAt).toISOString(),
    ])

    const csv = [headers.join(','), ...rows.map(row => row.join(','))].join('\n')

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename=feedbacks_${new Date().toISOString().split('T')[0]}.csv`,
      },
    })
  } catch (error) {
    console.error('[Feedback API] GET_EXPORT error:', error)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export const GET_EXPORT = withAdmin(handleGET_EXPORT)
