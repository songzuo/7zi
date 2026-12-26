import { NextRequest } from 'next/server'
/**
 * Feedback API endpoints
 */

import { detectSpam } from '@/lib/feedback/anti-spam'
import {
  Feedback,
  FeedbackFilters,
  FeedbackListResponse,
  UpdateFeedbackDto,
  FeedbackType,
  FeedbackStatus,
  FeedbackPriority,
} from '@/types/feedback'
import { getDatabaseAsync, DatabaseConnection } from '@/lib/db/index'
import { logger } from '@/lib/logger'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
  createUnauthorizedError,
  createForbiddenError,
  createNotFoundError,
} from '@/lib/api/error-handler'
import { logRequestStart, logRequestComplete, logRequestError } from '@/lib/api/api-logger'
import { getOptimizedFeedbackStats } from '@/lib/db/query-optimizations'
import { verify } from '@/lib/auth/jwt'
import { resolveOptionalAuth } from '@/lib/api/optional-auth'
import { withRateLimit } from '@/lib/middleware/rate-limit'
import { parseBoundedIntParam } from '@/lib/api/pagination'
import { readJsonBody } from '@/lib/api/read-json-body'

/**
 * R329-B: POST /api/feedback 的 body 形状。
 *
 * 与 CreateFeedbackDto 对齐，但全部字段可选 —— 校验在路由里做（缺字段返回 400）。
 * 用 type 而非 interface，使 body 仍可隐式赋给 Record<string, unknown> 参数。
 */
type FeedbackCreateBody = {
  type?: FeedbackType
  rating?: number
  title?: string
  description?: string
  email?: string
  images?: File[]
  metadata?: Record<string, unknown>
}

/** R329-B: PATCH /api/feedback/[id]（管理员）的 body 形状，与 UpdateFeedbackDto 对齐。 */
type FeedbackUpdateBody = {
  status?: FeedbackStatus
  priority?: FeedbackPriority
  admin_notes?: string
  metadata?: Record<string, unknown>
}

/**
 * GET /api/feedback
 * Get feedback list with filters
 */
/**
 * T988：解析可选的 rating 边界过滤值。
 * - 缺失 / 空串 / 纯空白 -> undefined（不施加该过滤条件）
 * - 非法数字（含 "10abc" 这类尾随垃圾串）-> undefined
 * - 合法数值 -> 截断为整数（不额外钳制，保持既有过滤语义）
 */
function parseOptionalRatingBound(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return undefined
  return Math.trunc(value)
}

export async function GET(request: NextRequest) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const searchParams = request.nextUrl.searchParams

    const sortByParam = searchParams.get('sort_by')
    const allowedSortFields = ['created_at', 'rating', 'helpful_count'] as const
    const sortBy = allowedSortFields.includes(sortByParam as typeof allowedSortFields[number])
      ? (sortByParam as typeof allowedSortFields[number])
      : 'created_at'
    const sortOrderParam = searchParams.get('sort_order')?.toLowerCase()
    const sortOrder = sortOrderParam === 'asc' ? 'asc' : 'desc'
    // T988：统一分页解析（src/lib/api/pagination.ts）。
    // 保持原语义：非法/缺失 -> 默认值；page >= 1；per_page 上限 100。
    // 与原 parseInt 的差异（本次修复目标）："10abc" 这类尾随垃圾串不再被截前缀
    // 当成合法数字，而是回落到默认值，不再带病值进 SQL LIMIT/OFFSET。
    const rawPage = parseBoundedIntParam(searchParams.get('page'), {
      defaultValue: 1,
      min: 0,
      // 原实现对 page 无上限；此处保持不设业务上限（仅挡 NaN / Infinity）。
      max: Number.MAX_SAFE_INTEGER,
    })
    const rawPerPage = parseBoundedIntParam(searchParams.get('per_page'), {
      defaultValue: 20,
      min: 0,
      max: 100,
    })

    // T1005：列表过滤枚举白名单——非法值忽略该过滤并 warn（与 audit sort 同口径）
    const enumFilter = <T extends string>(raw: string | null, values: readonly T[], name: string): T | undefined => {
      if (!raw) return undefined
      if ((values as readonly string[]).includes(raw)) return raw as T
      logger.warn(`[feedback] ignored invalid ${name} filter: ${raw}`)
      return undefined
    }

    // Build filters
    const filters: FeedbackFilters = {
      user_id: searchParams.get('user_id') || undefined,
      type: enumFilter(searchParams.get('type'), Object.values(FeedbackType), 'type'),
      status: enumFilter(searchParams.get('status'), Object.values(FeedbackStatus), 'status'),
      priority: enumFilter(searchParams.get('priority'), Object.values(FeedbackPriority), 'priority'),
      // T988：rating 过滤条件改为严格解析，非法值视为未提供（NaN / "10abc"
      // 不再以带病值的形式进 SQL）。
      rating_min: parseOptionalRatingBound(searchParams.get('rating_min')),
      rating_max: parseOptionalRatingBound(searchParams.get('rating_max')),
      start_date: searchParams.get('start_date') || undefined,
      end_date: searchParams.get('end_date') || undefined,
      search: searchParams.get('search') || undefined,
      sort_by: sortBy,
      sort_order: sortOrder,
      page: rawPage > 0 ? rawPage : 1,
      per_page: rawPerPage > 0 ? Math.min(rawPerPage, 100) : 20,
    }

    const db = await getDatabaseAsync()

    // Build WHERE clause
    const conditions: string[] = []
    const params: unknown[] = []

    if (filters.user_id) {
      conditions.push('user_id = ?')
      params.push(filters.user_id)
    }
    if (filters.type) {
      conditions.push('type = ?')
      params.push(filters.type)
    }
    if (filters.status) {
      conditions.push('status = ?')
      params.push(filters.status)
    }
    if (filters.priority) {
      conditions.push('priority = ?')
      params.push(filters.priority)
    }
    if (filters.rating_min) {
      conditions.push('rating >= ?')
      params.push(filters.rating_min)
    }
    if (filters.rating_max) {
      conditions.push('rating <= ?')
      params.push(filters.rating_max)
    }
    if (filters.start_date) {
      conditions.push('created_at >= ?')
      params.push(filters.start_date)
    }
    if (filters.end_date) {
      conditions.push('created_at <= ?')
      params.push(filters.end_date)
    }
    if (filters.search) {
      conditions.push('(title LIKE ? OR description LIKE ?)')
      params.push(`%${filters.search}%`, `%${filters.search}%`)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    // Count total
    const countResult = db.queryRows(
      `SELECT COUNT(*) as total FROM feedbacks ${whereClause}`,
      params
    )[0] as { total: number }
    const total = countResult.total

    // Get paginated results
    const offset = (filters.page! - 1) * filters.per_page!
    const orderClause =
      filters.sort_by === 'rating'
        ? 'ORDER BY rating DESC, created_at DESC'
        : `ORDER BY ${filters.sort_by} ${filters.sort_order!.toUpperCase()}`

    const feedbacks = db.queryRows(
      `SELECT * FROM feedbacks ${whereClause} ${orderClause} LIMIT ? OFFSET ?`,
      [...params, filters.per_page, offset]
    ) as unknown as Feedback[]

    // Get feedback IDs in a single query for batch loading attachments
    const feedbackIds = feedbacks.map(f => f.id)
    
    // Batch load all attachments in a single query (N+1 optimization)
    const attachmentsMap = await getOptimizedAttachments(db, feedbackIds)

    // Parse metadata JSON and attach attachments in a single pass
    const feedbacksWithParsedMetadata = feedbacks.map(f => ({
      ...f,
      metadata: f.metadata ? JSON.parse(f.metadata as unknown as string) : undefined,
      attachments: attachmentsMap.get(f.id) || [],
    }))

    // Get statistics
    const stats = await getFeedbackStats(db)

    const response = createSuccessResponse<FeedbackListResponse>({
      feedbacks: feedbacksWithParsedMetadata,
      meta: {
        total,
        page: filters.page!,
        per_page: filters.per_page!,
        total_pages: Math.ceil(total / filters.per_page!),
      },
      stats,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/feedback
 * Create new feedback（内部 handler，导出处统一套 IP 限流）
 */
async function handleCreateFeedback(request: NextRequest) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const parsed = await readJsonBody<FeedbackCreateBody>(request)
    if (!parsed.ok) {
      const response = await createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }
    const body = parsed.data

    // Validate request body
    const {
      type,
      rating,
      title,
      description,
      email,
      images,
      metadata: feedbackMetadata,
    } = body

    if (!type || !rating || !title || !description) {
      const response = await createValidationError(
        'type, rating, title, and description are required'
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Validate rating
    if (rating < 1 || rating > 5) {
      const response = await createValidationError('Rating must be between 1 and 5')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Validate title length
    if (title.length > 100) {
      const response = await createValidationError('Title must be less than 100 characters')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Validate description length
    if (description.length > 1000) {
      const response = await createValidationError('Description must be less than 1000 characters')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // 身份只来自已验签的 Bearer token；不信任请求体自报的 user_id。
    // 未认证时归属为 'anonymous'（公开匿名提交语义不变，但无法再伪造他人身份）。
    const identity = await resolveOptionalAuth(request)
    const userId = identity.userId || 'anonymous'

    // Anti-spam check
    const spamCheck = await detectSpam(userId, `${title}\n${description}`, 'feedback')
    if (spamCheck.is_spam) {
      logger.warn('Spam feedback rejected', {
        category: 'feedback',
        userId,
        reason: spamCheck.reason,
        score: spamCheck.score,
      })

      const response = await createUnauthorizedError('Feedback rejected due to spam detection')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const db = await getDatabaseAsync()

    // Create feedback
    const feedbackId = crypto.randomUUID()
    const now = new Date().toISOString()

    db.exec(
      `INSERT INTO feedbacks (id, user_id, type, rating, title, description, email, created_at, updated_at, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        feedbackId,
        userId,
        type,
        rating,
        title,
        description,
        email || null,
        now,
        now,
        feedbackMetadata ? JSON.stringify(feedbackMetadata) : null,
      ]
    )

    // Process image attachments if provided
    if (images && images.length > 0) {
      for (const image of images) {
        // In production, you would upload the image to storage and get a URL
        // For now, we'll just store the filename
        const attachmentId = crypto.randomUUID()
        db.exec(
          `INSERT INTO feedback_attachments (id, feedback_id, filename, url, size, mimetype, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            attachmentId,
            feedbackId,
            image.name || 'image.jpg',
            `/uploads/feedback/${attachmentId}`,
            image.size || 0,
            image.type || 'image/jpeg',
            now,
          ]
        )
      }
    }

    // Get the created feedback
    const feedback = db.queryRows('SELECT * FROM feedbacks WHERE id = ?', [
      feedbackId,
    ])[0] as unknown as Feedback

    const response = createSuccessResponse({
      ...feedback,
      metadata: feedback.metadata ? JSON.parse(feedback.metadata as unknown as string) : undefined,
    })

    logger.info('Feedback created', {
      category: 'feedback',
      feedbackId,
      userId,
      type,
      rating,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

// 公开匿名反馈提交限流：每 IP 每分钟最多 20 次（与 contact 同口径）；
// 限流按 IP 计数（含已登录用户），防批量刷库；业务反垃圾 detectSpam 仍在 handler 内保留。
export const POST = withRateLimit(handleCreateFeedback, {
  windowMs: 60 * 1000,
  maxRequests: 20,
})

/**
 * GET /api/feedback/[id]
 * Get single feedback
 */
export async function GET_FEEDBACK(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const resolvedParams = await params
    const { id } = resolvedParams

    const db = await getDatabaseAsync()

    const feedback = db.queryRows('SELECT * FROM feedbacks WHERE id = ?', [id])[0] as unknown as
      | Feedback
      | undefined

    if (!feedback) {
      const response = await createNotFoundError('Feedback not found')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const response = createSuccessResponse({
      ...feedback,
      metadata: feedback.metadata ? JSON.parse(feedback.metadata as unknown as string) : undefined,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * PATCH /api/feedback/[id]
 * Update feedback (admin only)
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const resolvedParams = await params
    const { id } = resolvedParams

    // Verify JWT token
    const authHeader = request.headers.get('authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      const response = await createUnauthorizedError('Missing or invalid authorization header')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const token = authHeader.substring(7)
    const verifyResult = await verify(token)

    if (!verifyResult.valid || !verifyResult.payload) {
      const response = await createUnauthorizedError('Invalid or expired token')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Check admin permissions
    const payload = verifyResult.payload
    const isAdmin = payload.roles?.includes('admin') || payload.role === 'admin'

    if (!isAdmin) {
      const response = await createForbiddenError('Admin access required')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // 鉴权通过后再解析 body（401/403 语义优先于 body 格式错误）
    const parsed = await readJsonBody<FeedbackUpdateBody>(request)
    if (!parsed.ok) {
      const response = await createValidationError(
        parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }
    const body = parsed.data

    const updates: UpdateFeedbackDto = {
      status: body.status,
      priority: body.priority,
      admin_notes: body.admin_notes,
      metadata: body.metadata,
    }

    const db = await getDatabaseAsync()

    // Check if feedback exists
    const existing = db.queryRows('SELECT * FROM feedbacks WHERE id = ?', [id])[0] as unknown as
      | Feedback
      | undefined

    if (!existing) {
      const response = await createNotFoundError('Feedback not found')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Build update query
    const setStatements: string[] = []
    const updateParams: unknown[] = []

    if (updates.status) {
      setStatements.push('status = ?')
      updateParams.push(updates.status)

      // Update reviewed_at or resolved_at timestamps
      if (updates.status === 'reviewed' && !existing.reviewed_at) {
        setStatements.push('reviewed_at = ?')
        updateParams.push(new Date().toISOString())
      }
      if (updates.status === 'resolved' && !existing.resolved_at) {
        setStatements.push('resolved_at = ?')
        updateParams.push(new Date().toISOString())
      }
    }
    if (updates.priority) {
      setStatements.push('priority = ?')
      updateParams.push(updates.priority)
    }
    if (updates.admin_notes !== undefined) {
      setStatements.push('admin_notes = ?')
      updateParams.push(updates.admin_notes)
    }
    if (updates.metadata) {
      setStatements.push('metadata = ?')
      updateParams.push(JSON.stringify(updates.metadata))
    }

    setStatements.push('updated_at = ?')
    updateParams.push(new Date().toISOString())

    updateParams.push(id)

    db.exec(`UPDATE feedbacks SET ${setStatements.join(', ')} WHERE id = ?`, updateParams)

    // Get updated feedback
    const feedback = db.queryRows('SELECT * FROM feedbacks WHERE id = ?', [
      id,
    ])[0] as unknown as Feedback

    const response = createSuccessResponse({
      ...feedback,
      metadata: feedback.metadata ? JSON.parse(feedback.metadata as unknown as string) : undefined,
    })

    logger.info('Feedback updated', {
      category: 'feedback',
      feedbackId: id,
      adminId: payload.sub,
      updates,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * DELETE /api/feedback/[id]
 * Delete feedback (admin only)
 */
export async function DELETE_FEEDBACK(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const resolvedParams = await params
    const { id } = resolvedParams

    // Verify JWT token (admin only) — 与 PATCH 相同的验签路径；
    // 此前这里只有注释、没有任何鉴权，任何人都能按 id 删除任意反馈。
    const authHeader = request.headers.get('authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      const response = await createUnauthorizedError('Missing or invalid authorization header')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const token = authHeader.substring(7)
    const verifyResult = await verify(token)

    if (!verifyResult.valid || !verifyResult.payload) {
      const response = await createUnauthorizedError('Invalid or expired token')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const payload = verifyResult.payload
    const isAdmin = payload.roles?.includes('admin') || payload.role === 'admin'

    if (!isAdmin) {
      const response = await createForbiddenError('Admin access required')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const db = await getDatabaseAsync()

    // Check if feedback exists
    const existing = db.queryRows('SELECT * FROM feedbacks WHERE id = ?', [id])[0] as unknown as
      | Feedback
      | undefined

    if (!existing) {
      const response = await createNotFoundError('Feedback not found')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Delete feedback
    db.exec('DELETE FROM feedbacks WHERE id = ?', [id])

    const response = createSuccessResponse({
      id,
      message: 'Feedback deleted successfully',
    })

    logger.info('Feedback deleted', {
      category: 'feedback',
      feedbackId: id,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * Helper function to get feedback statistics (optimized)
 */
async function getFeedbackStats(db: DatabaseConnection) {
  // Use optimized query that combines all GROUP BY operations into single query
  return getOptimizedFeedbackStats(db)
}

/**
 * Optimized batch loading of feedback attachments
 * Avoids N+1 queries by fetching all attachments in a single query
 */
async function getOptimizedAttachments(
  db: DatabaseConnection,
  feedbackIds: string[]
): Promise<Map<string, Array<{ id: string; feedback_id: string; filename: string; url: string; size: number; mimetype: string; uploaded_at: string }>>> {
  if (feedbackIds.length === 0) {
    return new Map()
  }

  // Split into batches to avoid SQL query length limits
  const batchSize = 100
  const attachmentsMap = new Map<string, Array<{ id: string; feedback_id: string; filename: string; url: string; size: number; mimetype: string; uploaded_at: string }>>()

  for (let i = 0; i < feedbackIds.length; i += batchSize) {
    const batchIds = feedbackIds.slice(i, i + batchSize)
    const placeholders = batchIds.map(() => '?').join(',')

    const attachments = db.queryRows(
      `SELECT * FROM feedback_attachments WHERE feedback_id IN (${placeholders}) ORDER BY uploaded_at`,
      batchIds
    ) as unknown as Array<{ id: string; feedback_id: string; filename: string; url: string; size: number; mimetype: string; uploaded_at: string }>

    // Group attachments by feedback_id
    for (const attachment of attachments) {
      if (!attachmentsMap.has(attachment.feedback_id)) {
        attachmentsMap.set(attachment.feedback_id, [])
      }
      attachmentsMap.get(attachment.feedback_id)!.push(attachment)
    }
  }

  return attachmentsMap
}
