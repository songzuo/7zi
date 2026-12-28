/**
 * Cache Performance API
 *
 * 提供缓存性能监控和管理
 */

import { NextRequest, NextResponse } from 'next/server'
import { readJsonBody } from '@/app/api/_lib/read-json-body'
import { HotDataCache, CachePresets, type CacheKeyConfig } from '@/lib/cache/hot-data-cache'

/** POST /api/performance/cache/warmup 的单个预热条目形状（与 HotDataCache.warmup 对齐）。 */
type CacheWarmupItem = { keyConfig: CacheKeyConfig; value: unknown; ttl?: number }

// 全局实例
let cacheInstance: HotDataCache | null = null

/**
 * 初始化缓存实例
 */
function getCacheInstance(): HotDataCache {
  if (!cacheInstance) {
    cacheInstance = new HotDataCache(CachePresets.MEDIUM)
  }
  return cacheInstance
}

/**
 * GET /api/performance/cache
 *
 * 获取缓存统计信息
 */
export async function GET(_request: NextRequest) {
  try {
    const cache = getCacheInstance()
    const stats = cache.getStats()

    return NextResponse.json({
      success: true,
      data: stats,
    })
  } catch {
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
 * DELETE /api/performance/cache
 *
 * 清除缓存
 */
export async function DELETE(request: NextRequest) {
  try {
    const cache = getCacheInstance()
    const searchParams = request.nextUrl.searchParams
    const pattern = searchParams.get('pattern')
    const tenantId = searchParams.get('tenantId')
    const userId = searchParams.get('userId')
    const endpoint = searchParams.get('endpoint')

    let deletedCount = 0

    if (pattern) {
      deletedCount = cache.deleteByPattern(new RegExp(pattern))
    } else if (tenantId) {
      deletedCount = cache.deleteByTenant(tenantId)
    } else if (userId) {
      deletedCount = cache.deleteByUser(userId)
    } else if (endpoint) {
      deletedCount = cache.deleteByEndpoint(endpoint)
    } else {
      cache.clear()
      deletedCount = -1 // 表示全部清除
    }

    return NextResponse.json({
      success: true,
      data: {
        deletedCount,
        message: deletedCount === -1 ? 'All cache cleared' : `${deletedCount} entries deleted`,
      },
    })
  } catch {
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
 * POST /api/performance/cache/warmup
 *
 * 预热缓存
 */
export async function POST(request: NextRequest) {
  try {
    const cache = getCacheInstance()
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<{ items?: CacheWarmupItem[] }>(request)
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
    const body = parsed.data

    const items = body.items || []
    cache.warmup(items)

    return NextResponse.json({
      success: true,
      data: {
        warmedUpCount: items.length,
      },
    })
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    )
  }
}
