/**
 * Query Performance API
 *
 * 提供查询性能监控和优化建议
 */

import { NextRequest, NextResponse } from 'next/server'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { QueryOptimizer, QueryOptimizerPresets, type QueryType } from '@/lib/db/query-optimizer'

// 全局实例
let queryOptimizer: QueryOptimizer | null = null

/**
 * 获取查询优化器实例
 */
function getQueryOptimizer(): QueryOptimizer {
  if (!queryOptimizer) {
    queryOptimizer = new QueryOptimizer(QueryOptimizerPresets.PRODUCTION)
  }
  return queryOptimizer
}

/**
 * GET /api/performance/queries
 *
 * 获取查询统计和日志
 */
export async function GET(request: NextRequest) {
  try {
    const optimizer = getQueryOptimizer()
    const searchParams = request.nextUrl.searchParams

    const rawType = searchParams.get('type')
    const queryType: QueryType | undefined =
      rawType === 'SELECT' ||
      rawType === 'INSERT' ||
      rawType === 'UPDATE' ||
      rawType === 'DELETE' ||
      rawType === 'BATCH'
        ? rawType
        : undefined
    const rawMinDuration = Number(searchParams.get('minDuration'))
    const rawLimit = Number(searchParams.get('limit'))

    // 获取查询日志
    const logs = optimizer.getQueryLogs({
      type: queryType,
      isN1: searchParams.get('isN1') === 'true',
      minDuration:
        searchParams.get('minDuration') !== null && Number.isFinite(rawMinDuration)
          ? rawMinDuration
          : undefined,
      limit:
        searchParams.get('limit') !== null && Number.isFinite(rawLimit) && rawLimit > 0
          ? rawLimit
          : undefined,
    })

    // 获取优化建议
    const suggestions = optimizer.getOptimizationSuggestions()

    // 获取统计
    const stats = optimizer.getStats()

    return NextResponse.json({
      success: true,
      data: {
        logs,
        suggestions,
        stats,
      },
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/performance/queries
 *
 * 清除查询日志
 */
export async function DELETE(request: NextRequest) {
  try {
    const optimizer = getQueryOptimizer()
    const searchParams = request.nextUrl.searchParams
    const target = searchParams.get('target') || 'logs'

    if (target === 'logs') {
      optimizer.clearLogs()
    } else if (target === 'cache') {
      optimizer.clearCache()
    } else if (target === 'all') {
      optimizer.clearLogs()
      optimizer.clearCache()
      optimizer.resetStats()
    }

    return NextResponse.json({
      success: true,
      message: `Cleared ${target}`,
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    )
  }
}

/**
 * POST /api/performance/queries/execute
 *
 * 执行带优化的查询
 */
export async function POST(request: NextRequest) {
  try {
    const optimizer = getQueryOptimizer()
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, any>>(request)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          success: false,
          error:
            parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body',
        },
        { status: 400 }
      )
    }

    const { queryFn, query, params, options } = parsed.data

    if (!queryFn || !query) {
      return NextResponse.json(
        {
          success: false,
          error: 'Missing queryFn or query',
        },
        { status: 400 }
      )
    }

    // 执行优化后的查询
    const result = await optimizer.executeQuery(queryFn, query, params, options)

    return NextResponse.json({
      success: true,
      data: result,
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    )
  }
}
