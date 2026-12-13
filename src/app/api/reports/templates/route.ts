/**
 * GET /api/reports/templates
 * 获取报表模板列表 API
 * 
 * @version 1.10.0
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'
import { reportGenerator } from '@/lib/ai/reports'
import { ReportLanguage, ReportTemplateType } from '@/lib/ai/reports/types'
import {
  createErrorResponse,
  createSuccessResponse,
  createValidationError,
} from '@/lib/api/error-handler'

/**
 * GET /api/reports/templates
 * 获取所有报表模板
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type')
    const language = searchParams.get('language')

    // T1004：枚举白名单——非法值明确 400（区别于「合法无匹配 → 200 空列表」）
    if (type !== null && !(Object.values(ReportTemplateType) as string[]).includes(type)) {
      return createValidationError('Invalid type parameter', { allowed: Object.values(ReportTemplateType) })
    }
    if (language !== null && !(Object.values(ReportLanguage) as string[]).includes(language)) {
      return createValidationError('Invalid language parameter', { allowed: Object.values(ReportLanguage) })
    }

    // 获取所有模板
    let templates = reportGenerator.getTemplates()

    // 按类型过滤
    if (type) {
      templates = templates.filter(t => t.type === (type as ReportTemplateType))
    }

    // 按语言过滤
    if (language) {
      templates = templates.filter(t => t.supportedLanguages.includes(language as ReportLanguage))
    }

    // 返回模板信息（不包含完整的模板内容）
    const templateSummaries = templates.map(t => ({
      id: t.id,
      type: t.type,
      name: t.name,
      description: t.description,
      version: t.version,
      supportedLanguages: t.supportedLanguages,
      supportedTones: t.supportedTones,
      variables: t.variables.map(v => ({
        key: v.key,
        label: v.label,
        type: v.type,
        required: v.required,
        description: v.description,
      })),
      metadata: t.metadata,
    }))

    return createSuccessResponse({
      templates: templateSummaries,
      total: templateSummaries.length,
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    logger.error('[API] Failed to get templates', error)
    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}