/**
 * POST /api/reports/custom
 * 自定义报表 API
 * 
 * @version 1.10.0
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'
import { reportGenerator } from '@/lib/ai/reports'
import {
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
import { readJsonBody } from '@/lib/api/read-json-body'

/**
 * POST /api/reports/custom
 * 生成自定义报表
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    // R320-B（Q1）：非法 JSON 属于客户端输入错误 → 400，不再兜底成 500
    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      // R320-B（Q1/Q2）：按 helper 的 reason 分流两条既有文案 ——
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

    // R320-B（Q2）：body 为 null / 非对象 → 400，避免读取 body.title 抛 TypeError
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return createValidationError('Request body must be a JSON object')
    }

    const payload = body as {
      title?: unknown
      description?: unknown
      timeRange?: unknown
      sections?: unknown
      customRange?: unknown
      filters?: unknown
      language?: unknown
      tone?: unknown
    }

    // 验证必需字段
    if (!payload.title) {
      return createValidationError('title is required')
    }

    if (!payload.timeRange) {
      return createValidationError('timeRange is required')
    }

    if (!payload.sections || !Array.isArray(payload.sections) || payload.sections.length === 0) {
      return createValidationError('sections must be a non-empty array')
    }

    logger.info('[API] Generating custom report', {
      title: payload.title,
      sectionsCount: payload.sections.length,
    })

    // 生成自定义报表
    const report = await reportGenerator.generateCustom({
      title: payload.title as string,
      description: payload.description as string | undefined,
      sections: payload.sections as Parameters<typeof reportGenerator.generateCustom>[0]['sections'],
      timeRange: payload.timeRange as TimeRange,
      customRange: payload.customRange as CustomTimeRange | undefined,
      filters: payload.filters as Record<string, unknown> | undefined,
      language: payload.language as ReportLanguage,
      tone: payload.tone as ReportTone,
    })

    // 返回结果
    return createSuccessResponse({
      report,
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    logger.error('[API] Failed to generate custom report', error)
    return createErrorResponse(error instanceof Error ? error : new Error('Internal server error'))
  }
}