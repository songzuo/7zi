import { NextRequest } from 'next/server'
/**
 * POST /api/ratings/[id]/helpful
 * Mark rating as helpful or not helpful
 *
 * R310-A：唯一权威实现。
 * - 投票去重落 `helpful_votes` 表：同一 (rating_id, user_id) 只保留一票；
 *   重复提交同一方向 → 幂等（计数不变）；提交相反方向 → 先减旧方向再新方向（净额正确）。
 * - 身份只来自已验签的 Bearer token（`resolveOptionalAuth`），匿名落 'anonymous' 桶。
 * - 请求体字段向后兼容：同时接受 `helpful` 与 `is_helpful`（语义等价）。
 * - 计数不越界：减法一律走 `MAX(0, ...)`。
 */

import { getDatabaseAsync } from '@/lib/db/index'
import {
  createSuccessResponse,
  createErrorResponse,
  createNotFoundError,
  createValidationError,
} from '@/lib/api/error-handler'
import { logRequestStart, logRequestComplete, logRequestError } from '@/lib/api/api-logger'
import { resolveOptionalAuth } from '@/lib/api/optional-auth'

/** 匿名投票归属桶：与 ratings POST / DELETE 的匿名语义保持一致 */
const ANONYMOUS_USER_ID = 'anonymous'

interface RatingRow {
  id: string
  helpful_count: number
  not_helpful_count: number
  metadata?: unknown
  verified?: unknown
  [key: string]: unknown
}

interface HelpfulVoteRow {
  rating_id: string
  user_id: string
  is_helpful: number | boolean
  created_at?: string
}

/**
 * 把数据库里存成 INTEGER(0/1) 的 is_helpful 规整成 boolean。
 * 兼容部分驱动返回 boolean 的情况；无法识别时返回 undefined（视为数据异常，按“未知方向”处理）。
 */
function normalizeVoteFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (value === 0) return false
  if (value === 1) return true
  return undefined
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const startTime = Date.now()
  const metadata = logRequestStart(request)

  try {
    const { id } = await params

    // 解析请求体；非法 JSON 直接按校验错误处理（而不是掉进 500）。
    let body: unknown
    try {
      body = await request.json()
    } catch {
      const response = await createValidationError('Request body must be valid JSON')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      const response = await createValidationError(
        'helpful (or is_helpful) must be a boolean'
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }

    const payload = body as Record<string, unknown>
    const hasHelpful = 'helpful' in payload
    const hasIsHelpful = 'is_helpful' in payload

    // Validate input：两个字段名任一出现即视为已提供，但值必须是 boolean。
    // 用 createValidationError 而不是 createErrorResponse(err, 400)：
    // 后者走普通 Error 分支，error.type 会是 INTERNAL_ERROR，与 400 语义不符。
    if (!hasHelpful && !hasIsHelpful) {
      const response = await createValidationError(
        'helpful (or is_helpful) must be a boolean',
        { helpful: payload.helpful, is_helpful: payload.is_helpful }
      )
      logRequestComplete(metadata, response, startTime)
      return response
    }

    if (hasHelpful && typeof payload.helpful !== 'boolean') {
      const response = await createValidationError('helpful must be a boolean', {
        helpful: payload.helpful,
      })
      logRequestComplete(metadata, response, startTime)
      return response
    }

    if (hasIsHelpful && typeof payload.is_helpful !== 'boolean') {
      const response = await createValidationError('is_helpful must be a boolean', {
        is_helpful: payload.is_helpful,
      })
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // 两个字段同时给出时以 `helpful` 为准（向后兼容旧客户端）。
    const isHelpful = (hasHelpful ? payload.helpful : payload.is_helpful) as boolean

    // 投票身份只来自已验签 token；匿名投票归入 'anonymous' 桶。
    const identity = await resolveOptionalAuth(request)
    const userId = identity.userId || ANONYMOUS_USER_ID

    const db = await getDatabaseAsync()

    // Check if rating exists
    const rating = db.queryRows<RatingRow>('SELECT * FROM ratings WHERE id = ?', [id])[0]

    if (!rating) {
      const response = await createNotFoundError('Rating not found')
      logRequestComplete(metadata, response, startTime)
      return response
    }

    // Check if user already voted（去重键：rating_id + user_id）
    const existingVote = db.queryRows<HelpfulVoteRow>(
      'SELECT * FROM helpful_votes WHERE rating_id = ? AND user_id = ?',
      [id, userId]
    )[0]

    if (existingVote) {
      const previous = normalizeVoteFlag(existingVote.is_helpful)

      if (previous === undefined || previous === isHelpful) {
        // 同方向重复投票 → 幂等，计数保持不变。
        // previous === undefined 表示历史脏数据（方向不可识别），同样不重复计数。
      } else {
        // 改票：先减旧方向（MAX(0, ...) 防止减成负数），再加新方向。
        if (previous) {
          db.exec('UPDATE ratings SET helpful_count = MAX(0, helpful_count - 1) WHERE id = ?', [id])
        } else {
          db.exec(
            'UPDATE ratings SET not_helpful_count = MAX(0, not_helpful_count - 1) WHERE id = ?',
            [id]
          )
        }

        if (isHelpful) {
          db.exec('UPDATE ratings SET helpful_count = helpful_count + 1 WHERE id = ?', [id])
        } else {
          db.exec('UPDATE ratings SET not_helpful_count = not_helpful_count + 1 WHERE id = ?', [id])
        }

        db.exec('UPDATE helpful_votes SET is_helpful = ? WHERE rating_id = ? AND user_id = ?', [
          isHelpful ? 1 : 0,
          id,
          userId,
        ])
      }
    } else {
      // Create new vote
      db.exec(
        'INSERT INTO helpful_votes (id, rating_id, user_id, is_helpful, created_at) VALUES (?, ?, ?, ?, ?)',
        [crypto.randomUUID(), id, userId, isHelpful ? 1 : 0, new Date().toISOString()]
      )

      // Update rating counts
      if (isHelpful) {
        db.exec('UPDATE ratings SET helpful_count = helpful_count + 1 WHERE id = ?', [id])
      } else {
        db.exec('UPDATE ratings SET not_helpful_count = not_helpful_count + 1 WHERE id = ?', [id])
      }
    }

    // Get updated rating
    const updatedRating = db.queryRows<RatingRow>('SELECT * FROM ratings WHERE id = ?', [id])[0]

    const response = createSuccessResponse({
      ...(updatedRating ?? rating),
      metadata: updatedRating?.metadata
        ? JSON.parse(updatedRating.metadata as unknown as string)
        : undefined,
      verified: Boolean((updatedRating ?? rating).verified),
      user_vote: isHelpful,
    })

    logRequestComplete(metadata, response, startTime)
    return response
  } catch (error) {
    logRequestError(metadata, error, startTime)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
