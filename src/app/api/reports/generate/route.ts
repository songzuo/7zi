/**
 * POST /api/reports/generate
 * 生成报表 API
 * 
 * @version 1.10.0
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'
import { reportGenerator } from '@/lib/ai/reports'
import {
  ReportGenerateRequest,
  ReportTemplateType,
  ReportLanguage,
  ReportTone,
  TimeRange,
  CustomTimeRange,
} from '@/lib/ai/reports/types'
import {
  createErrorResponse,
  createSuccessResponse,
  createValidationError,
} from '@/lib/api/error-handler'

/**
 * POST /api/reports/generate
 * 生成报表
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    // R320-B（Q3，同类缺陷）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      // R320-B（Q1/Q3）：按 helper 的 reason 分流两条既有文案 ——
      //   invalid-json（语法错误 / 空 body） → 'Invalid JSON body'
      //   invalid-body（null / 数组 / 标量） → 'Request body must be a JSON object'
      // 依据：docs/reports/2026-12-24-R320-B-reports-json-validation-fix.md §3 契约表。
      return createValidationError(
        json.reason === 'invalid-json'
          ? 'Invalid JSON body'
          : 'Request body must be a JSON object'
      )
    }
    const body = json.data

    // R320-B（Q3，同类缺陷）：body 为 null / 非对象 → 400，避免读取 body.timeRange 抛 TypeError
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return createValidationError('Request body must be a JSON object')
    }

    const payload = body as {
      templateId?: unknown
      templateType?: unknown
      timeRange?: unknown
      customRange?: unknown
      language?: unknown
      tone?: unknown
      variables?: unknown
      filters?: unknown
      includeCharts?: unknown
      includeRawData?: unknown
      includeInsights?: unknown
      maxSections?: unknown
    }

    // 验证必需字段
    if (!payload.timeRange) {
      return createValidationError('timeRange is required')
    }

    // 构建请求
    const reportRequest: ReportGenerateRequest = {
      templateId: payload.templateId as string | undefined,
      templateType: payload.templateType as ReportTemplateType,
      timeRange: payload.timeRange as TimeRange,
      customRange: payload.customRange as CustomTimeRange | undefined,
      language: payload.language as ReportLanguage,
      tone: payload.tone as ReportTone,
      variables: payload.variables as Record<string, unknown> | undefined,
      filters: payload.filters as Record<string, unknown> | undefined,
      options: {
        includeCharts: payload.includeCharts as boolean | undefined,
        includeRawData: payload.includeRawData as boolean | undefined,
        includeInsights: payload.includeInsights as boolean | undefined,
        maxSections: payload.maxSections as number | undefined,
      },
    }

    logger.info('[API] Generating report', {
      templateType: reportRequest.templateType,
      timeRange: reportRequest.timeRange,
    })

    // 生成报表
    const report = await reportGenerator.generate(reportRequest)

    // 返回结果
    return createSuccessResponse({
      report,
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    logger.error('[API] Failed to generate report', error)
    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}

/**
 * GET /api/reports/generate
 * 获取支持的报表类型和选项
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const supportedTypes = reportGenerator.getSupportedTemplateTypes()
    const templates = reportGenerator.getTemplates()

    return createSuccessResponse({
      supportedTypes,
      templates: templates.map(t => ({
        id: t.id,
        type: t.type,
        name: t.name,
        description: t.description,
        supportedLanguages: t.supportedLanguages,
        supportedTones: t.supportedTones,
      })),
      options: {
        timeRanges: ['today', 'week', 'month', 'quarter', 'year', 'custom'],
        languages: ['zh-CN', 'en-US', 'zh-TW', 'ja-JP'],
        tones: ['formal', 'concise', 'detailed', 'casual', 'technical'],
      },
    })
  } catch (error) {
    logger.error('[API] Failed to get report options', error)
    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}