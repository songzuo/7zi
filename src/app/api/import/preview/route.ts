/**
 * @fileoverview Data Import Preview API
 * @description 文件预览 API 端点
 * @version 1.12.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { dataImportService } from '@/lib/import'
import type { ImportFormat } from '@/lib/import/types'
import { parseBoundedIntParam } from '@/lib/api/pagination'

/**
 * POST /api/import/preview - 预览文件
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const formData = await request.formData()
    const file = formData.get('file') as File

    if (!file) {
      return NextResponse.json({ error: '文件不能为空' }, { status: 400 })
    }

    // 解析格式
    const format = formData.get('format') as ImportFormat | null
    // T993：统一走 pagination 模块（Number() 语义，尾随垃圾/科学计数整串判定）。
    // 语义变化见 reports/t993-remaining-numeric-parse-migration-20261213.md。
    const maxRows = parseBoundedIntParam(formData.get('maxRows') as string | null, {
      defaultValue: 10,
      min: 1,
      max: 1000,
    })

    // format 枚举白名单
    if (format && !['csv', 'xlsx', 'json'].includes(format)) {
      return NextResponse.json({ error: 'format 字段不在支持列表' }, { status: 400 })
    }

    // 检测格式（如果未指定）
    const detectedFormat = format || dataImportService.detectFormat(file.name)

    // 预览文件
    const preview = await dataImportService.previewFile(file, file.name, detectedFormat, maxRows)

    return NextResponse.json({
      success: true,
      preview,
    })
  } catch (error) {
    console.error('文件预览失败:', error)
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '文件预览失败',
      },
      { status: 500 }
    )
  }
}