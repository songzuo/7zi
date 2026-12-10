/**
 * @fileoverview 导出 API 路由 - 查询任务列表
 * @description GET /api/export/jobs - 查询导出任务列表
 * @version 1.0.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { ExportService } from '@/lib/export/service/export-service'
import { authMiddleware } from '@/middleware/auth.middleware'
import { logger } from '@/lib/logger'

// ============================================================================
// 导出服务实例
// ============================================================================

let exportService: ExportService

/**
 * 获取导出服务实例
 */
function getExportService(): ExportService {
  if (!exportService) {
    exportService = new ExportService({
      maxConcurrentExports: 3,
      enableQueue: true,
    })
  }
  return exportService
}

/**
 * GET /api/export/jobs - 查询导出任务列表
 */
export async function GET(request: NextRequest) {
  // 认证检查
  const authResponse = await authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  try {
    const searchParams = request.nextUrl.searchParams
    const statusParam = searchParams.get('status')
    const status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | undefined =
      statusParam === 'pending' || statusParam === 'processing' || statusParam === 'completed' ||
      statusParam === 'failed' || statusParam === 'cancelled'
        ? statusParam
        : undefined
    // T638：分页上限收口（原实现无上限且非数字得 NaN 会穿透到切片逻辑）。
    // 默认 20 / 上限 1000，与导出仓储 fetchTasks（默认 100/上限 1000）同族口径；
    // 上限取 1000 是为了兼容该端点「列表浏览」语义下一次取回较多 job 的既有用法。
    const rawPage = parseInt(searchParams.get('page') || '1', 10)
    const page = Math.max(1, Number.isFinite(rawPage) ? rawPage : 1)
    const rawPageSize = parseInt(searchParams.get('pageSize') || '20', 10)
    const pageSize = Math.min(1000, Math.max(1, Number.isFinite(rawPageSize) ? rawPageSize : 20))

    // 查询任务列表
    const service = getExportService()
    const result = await service.queryJobs({
      status,
      page,
      pageSize,
    })

    return NextResponse.json({
      success: true,
      jobs: result.jobs,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
    })
  } catch (error) {
    logger.error('[Export API] 查询任务列表失败', {
      error: error instanceof Error ? error.message : '未知错误',
    })

    return NextResponse.json(
      { error: '查询任务列表失败' },
      { status: 500 }
    )
  }
}