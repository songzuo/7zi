/**
 * Workflow History Export API Route
 * POST /api/workflow/history/export - Export audit logs to CSV or JSON
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowHistoryService } from '@/lib/workflow/history'
import type { HistoryQueryFilter } from '@/lib/workflow/history'
import {
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/lib/api/read-json-body'

/**
 * POST /api/workflow/history/export
 * Export audit logs to CSV or JSON
 * Body: { format: 'csv' | 'json', filter: {...} }
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      return createValidationError(
        parsedResult.reason === 'invalid-json'
          ? 'Request body must be valid JSON'
          : 'Request body must be a JSON object'
      )
    }
    const parsed = parsedResult.data as unknown
    const body = parsed as { format?: string; filter?: HistoryQueryFilter }
    const format = body.format || 'json'
    const filter = body.filter || {}

    // Validate format
    if (format !== 'csv' && format !== 'json') {
      return createValidationError('Format must be "csv" or "json"')
    }

    if (format === 'csv') {
      const result = await workflowHistoryService.exportToCSV(filter)

      // Return as CSV file download
      return new Response(result.csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="${result.filename}"`,
          'X-Record-Count': result.recordCount.toString(),
        },
      })
    } else {
      const result = await workflowHistoryService.exportToJSON(filter)

      // Return as JSON file download
      return new Response(result.json, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="${result.filename}"`,
          'X-Record-Count': result.recordCount.toString(),
        },
      })
    }
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
