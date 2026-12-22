/**
 * API Route: Rate Limit Statistics
 * API 路由：限流统计
 *
 * GET /api/admin/rate-limit/statistics - Get rate limit statistics
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { repositories } from '@/lib/rate-limit-dashboard/database'
import type {
  RateLimitStatistics,
  TimeRange,
} from '@/lib/rate-limit-dashboard/types'
import { logger } from '@/lib/logger'
import { createErrorResponse, createValidationError } from '@/lib/api/error-handler'
import { checkAdminAuth } from '@/lib/api/admin-auth'

// ============================================================================
// Validation Schemas
// ============================================================================

const statisticsSchema = z.object({
  timeRange: z.enum(['1h', '24h', '7d', '30d']).optional(),
  start: z.coerce.number().int().positive().optional(),
  end: z.coerce.number().int().positive().optional(),
})

// ============================================================================
// Helper Functions
// ============================================================================

function getTimeRange(timeRange?: string): TimeRange {
  const now = Date.now()

  if (timeRange === '1h') {
    return { start: now - 60 * 60 * 1000, end: now }
  } else if (timeRange === '24h') {
    return { start: now - 24 * 60 * 60 * 1000, end: now }
  } else if (timeRange === '7d') {
    return { start: now - 7 * 24 * 60 * 60 * 1000, end: now }
  } else if (timeRange === '30d') {
    return { start: now - 30 * 24 * 60 * 60 * 1000, end: now }
  }

  // Default to 24h
  return { start: now - 24 * 60 * 60 * 1000, end: now }
}

// ============================================================================
// GET Handler - Get Statistics
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const auth = await checkAdminAuth(request)
    if (!auth.success) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status ?? 401 }
      )
    }

    const { searchParams } = new URL(request.url)
    const queryParams = Object.fromEntries(searchParams.entries())

    const validation = statisticsSchema.safeParse(queryParams)
    if (!validation.success) {
      return createValidationError('Invalid query parameters', validation.error.flatten().fieldErrors)
    }

    let timeRange: TimeRange

    if (validation.data.start && validation.data.end) {
      timeRange = {
        start: validation.data.start,
        end: validation.data.end,
      }
    } else {
      timeRange = getTimeRange(validation.data.timeRange)
    }

    // 统计口径全部收口在 repository 层（RateLimitEventsRepository.getStatistics），
    // 路由不再直接摸裸 db handle。
    const statistics: RateLimitStatistics = await repositories.rateLimitEvents.getStatistics(timeRange)

    logger.info('Rate limit statistics retrieved', {
      userId: auth.userId,
      timeRange,
      totalRequests: statistics.totalRequests,
      blockedRequests: statistics.blockedRequests,
      category: 'rate-limit',
    })

    return NextResponse.json({
      success: true,
      data: { statistics },
      timestamp: Date.now(),
    })
  } catch (error) {
    logger.error('Failed to retrieve rate limit statistics', error, { category: 'rate-limit' })
    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  })
}