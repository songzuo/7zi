/**
 * @fileoverview Data Import API - Task Endpoints
 * @description 导入任务相关 API 端点
 * @version 1.12.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { dataImportService } from '@/lib/import'

/**
 * GET /api/import/[taskId] - 获取任务详情
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ taskId: string }> }
) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { taskId } = await params
    // R318-B (D4): 与同族路由（/api/export/jobs/[jobId]、/api/audit/logs/[id]）口径对齐：
    // 缺少 taskId 显式 400，而不是继续下沉到服务层变成 404 / 400 的隐式语义。
    if (!taskId) {
      return NextResponse.json({ error: '缺少 taskId 参数' }, { status: 400 })
    }
    const task = dataImportService.getTask(taskId)

    if (!task) {
      return NextResponse.json({ error: '任务不存在' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      task,
      progress: dataImportService.getProgress(taskId),
    })
  } catch (error) {
    console.error('获取导入任务失败:', error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '获取导入任务失败',
      },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/import/[taskId] - 取消任务
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ taskId: string }> }
) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { taskId } = await params
    // R318-B (D4): 与同族路由口径对齐，缺少 taskId 显式 400。
    if (!taskId) {
      return NextResponse.json({ error: '缺少 taskId 参数' }, { status: 400 })
    }
    const cancelled = dataImportService.cancelTask(taskId)

    if (!cancelled) {
      return NextResponse.json({ error: '无法取消任务' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      message: '任务已取消',
    })
  } catch (error) {
    console.error('取消导入任务失败:', error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '取消导入任务失败',
      },
      { status: 500 }
    )
  }
}