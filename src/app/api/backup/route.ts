/**
 * Backup API Route
 *
 * GET /api/backup - 列出备份（对应前端 BackupList 的 GET /api/backup）
 * POST /api/backup - 创建备份（对应前端 DataExportPanel 的 POST /api/backup）
 *
 * 之前这两个端点只有前端调用、没有服务端路由（404），
 * 设置页的备份列表与「创建备份并下载」一直不可用。
 * 数据层复用已有的 src/lib/backup/backup-core.ts。
 */

import { NextRequest, NextResponse } from 'next/server'
import { createBackup, listBackups } from '@/lib/backup/backup-core'
import { createSuccessResponse, createErrorResponse } from '@/lib/api/error-handler'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'

/**
 * GET /api/backup
 * 返回 { success, data: { backups } } —— 与 BackupList.tsx 的
 * `setBackups(data.data.backups)` 期望一致。
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const backups = await listBackups()
    return createSuccessResponse({ backups })
  } catch (error) {
    logger.error('Failed to list backups', error instanceof Error ? error : undefined)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/backup
 * 返回 { success, data: { backup } } —— 与 DataExportPanel.tsx 的
 * `backupData.data.backup.id` 期望一致。
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    // userId 以 token 上下文为准，不再信任请求体自报（防冒充他人身份创建备份）
    const userId = auth.user.userId
    void request

    const backup = await createBackup(userId ? { userId } : {})
    return NextResponse.json(
      { success: true, data: { backup } },
      { status: 201 }
    )
  } catch (error) {
    logger.error('Failed to create backup', error instanceof Error ? error : undefined)
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
