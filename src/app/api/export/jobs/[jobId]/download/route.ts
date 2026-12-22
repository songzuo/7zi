/**
 * @fileoverview 导出 API 路由 - 下载导出文件
 * @description GET /api/export/jobs/[jobId]/download - 下载导出文件
 * @version 1.0.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { promises as fs } from 'fs'
import path from 'path'
import { authMiddleware } from '@/middleware/auth.middleware'
import { logger } from '@/lib/logger'

// ============================================================================
// T644: jobId 严格格式校验（路径穿越防护）
// ============================================================================
// 合法 jobId 仅由 ExportService.submitExportJob 生成（export-service.ts:294）：
//   `export_${Date.now()}_${Math.random().toString(36).substring(7)}`
// 即 `export_` + 数字时间戳 + `_` + 小写 base36 随机段（长度随时间戳位数变化，
// 故不锁死总长，仅约束字符集与结构）。任何含 `/`、`\\`、`..`、URL 编码残留
// （`%`）、NUL、扩展名尾缀等的输入一律在文件访问前拒绝，从源头消除穿越面。
const EXPORT_DIR = '/tmp/exports'
const JOB_ID_PATTERN = /^export_\d+_[0-9a-z]+$/

/**
 * 校验 jobId 是否为合法导出任务 ID。
 * 纵深防御：先做字面量危险字符拦截（含未解码的 `%xx` 编码形式），
 * 再用严格正则匹配生成器实际产出的格式。
 */
function isValidJobId(jobId: unknown): jobId is string {
  if (typeof jobId !== 'string' || jobId.length === 0) return false
  if (jobId.includes('/') || jobId.includes('\\') || jobId.includes('..')) return false
  if (jobId.includes('%') || jobId.includes('\0')) return false
  return JOB_ID_PATTERN.test(jobId)
}

/**
 * 将 jobId 解析为导出目录内的绝对文件路径，校验最终路径未逃逸导出目录。
 * 返回 null 表示路径非法（调用方应拒绝在文件读取前返回 400）。
 */
function resolveExportFilePath(jobId: string): string | null {
  const resolvedDir = path.resolve(EXPORT_DIR)
  const resolvedPath = path.resolve(resolvedDir, `${jobId}.xlsx`)
  const relative = path.relative(resolvedDir, resolvedPath)
  if (
    relative === '' ||
    relative.startsWith(`..${path.sep}`) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    return null
  }
  return resolvedPath
}

/**
 * GET /api/export/jobs/[jobId]/download - 下载导出文件
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  // 认证检查
  const authResponse = await authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  try {
    const { jobId } = await params

    if (!jobId) {
      return NextResponse.json(
        { error: '缺少 jobId 参数' },
        { status: 400 }
      )
    }

    // T644: 严格格式校验在任何文件访问前完成，拒绝穿越/编码/绝对路径等载荷
    if (!isValidJobId(jobId)) {
      return NextResponse.json(
        { error: 'jobId 参数格式非法' },
        { status: 400 }
      )
    }

    // 构建文件路径（解析后校验仍位于导出目录内，纵深防御）
    const filePath = resolveExportFilePath(jobId)
    if (!filePath) {
      return NextResponse.json(
        { error: 'jobId 参数格式非法' },
        { status: 400 }
      )
    }

    // 检查文件是否存在，并校验真实路径（realpath）未逃逸导出目录，
    // 防止目录内 symlink 指向目录外文件时被跟随读取。
    let realExportDir: string
    let realFilePath: string
    try {
      realExportDir = await fs.realpath(EXPORT_DIR)
      realFilePath = await fs.realpath(filePath)
    } catch {
      return NextResponse.json(
        { error: '文件不存在或已过期' },
        { status: 404 }
      )
    }
    const realRelative = path.relative(realExportDir, realFilePath)
    if (
      realRelative === '' ||
      realRelative.startsWith(`..${path.sep}`) ||
      realRelative === '..' ||
      path.isAbsolute(realRelative)
    ) {
      return NextResponse.json(
        { error: 'jobId 参数格式非法' },
        { status: 400 }
      )
    }

    // 读取文件（使用已通过目录内校验的真实路径）
    const fileBuffer = await fs.readFile(realFilePath)
    const fileStats = await fs.stat(realFilePath)

    // 确定文件类型
    const ext = path.extname(filePath)
    const mimeTypes: Record<string, string> = {
      '.csv': 'text/csv',
      '.json': 'application/json',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.xls': 'application/vnd.ms-excel',
    }
    const mimeType = mimeTypes[ext] || 'application/octet-stream'

    // 返回文件
    const headers = new Headers()
    headers.set('Content-Type', mimeType)
    headers.set('Content-Length', String(fileStats.size))
    headers.set('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`)
    headers.set('Cache-Control', 'no-cache')

    return new NextResponse(fileBuffer, {
      status: 200,
      headers,
    })
  } catch (error) {
    logger.error('[Export API] 下载文件失败', {
      error: error instanceof Error ? error.message : '未知错误',
    })

    return NextResponse.json(
      { error: '下载文件失败' },
      { status: 500 }
    )
  }
}