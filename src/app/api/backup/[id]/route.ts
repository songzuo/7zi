/**
 * Backup Detail API Route
 *
 * GET /api/backup/[id] - 下载备份 JSON（对应 BackupList/DataExportPanel 的下载）
 * DELETE /api/backup/[id] - 删除备份（对应 BackupList 的删除）
 *
 * 之前这两个端点只有前端调用、没有服务端路由（404）。
 */

import { NextRequest, NextResponse } from 'next/server'
import { getBackup, deleteBackup } from '@/lib/backup/backup-core'
import { createNotFoundError, createErrorResponse } from '@/lib/api/error-handler'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * GET /api/backup/[id]
 * 直接返回备份文件内容（JSON 下载），与前端 downloadFromUrl 的期望一致。
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const result = await getBackup(id)

    if (!result) {
      return createNotFoundError('Backup not found')
    }

    const payload = {
      metadata: result.metadata,
      data: result.data.data,
      _system: result.data._system,
    }

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${result.metadata.filename}"`,
      },
    })
  } catch (error) {
    logger.error('Failed to download backup', error instanceof Error ? error : undefined)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * DELETE /api/backup/[id]
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const deleted = await deleteBackup(id)

    if (!deleted) {
      return createNotFoundError('Backup not found')
    }

    return NextResponse.json({ success: true, data: { message: 'Backup deleted successfully' } })
  } catch (error) {
    logger.error('Failed to delete backup', error instanceof Error ? error : undefined)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
