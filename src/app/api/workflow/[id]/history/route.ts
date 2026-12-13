/**
 * Workflow History API Route
 * GET /api/workflow/[id]/history - Get workflow history/audit trail
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowHistoryService } from '@/lib/workflow/history'
import type { OperationType } from '@/lib/workflow/history'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import { parseIntParamStrict } from '@/lib/api/pagination'

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * GET /api/workflow/[id]/history
 * Get history/audit trail for a workflow
 * Query params: limit, offset, operation, userId, success, startTime, endTime
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId } = await params
    const { searchParams } = new URL(request.url)

    // Build filter from query params
    const filter: { workflowId?: string; operation?: OperationType; userId?: string; success?: boolean; startTime?: string; endTime?: string; relatedVersionId?: string; relatedInstanceId?: string; relatedNodeId?: string } = {
      workflowId,
    }

    // T1005：operation 13 值白名单，非法值忽略该过滤并 warn
    const OPERATIONS: OperationType[] = [
      'create', 'update', 'delete', 'execute', 'stop', 'pause', 'resume',
      'export', 'import', 'version_create', 'version_rollback',
      'permission_change', 'settings_update',
    ]
    const operationRaw = searchParams.get('operation')
    if (operationRaw && OPERATIONS.includes(operationRaw as OperationType)) {
      filter.operation = operationRaw as OperationType
    } else if (operationRaw) {
      console.warn(`[workflow/history] ignored invalid operation filter: ${operationRaw}`)
    }

    const userId = searchParams.get('userId')
    if (userId) {
      filter.userId = userId
    }

    const success = searchParams.get('success')
    if (success !== null) {
      filter.success = success === 'true'
    }

    const startTime = searchParams.get('startTime')
    if (startTime) {
      filter.startTime = startTime
    }

    const endTime = searchParams.get('endTime')
    if (endTime) {
      filter.endTime = endTime
    }

    const relatedVersionId = searchParams.get('relatedVersionId')
    if (relatedVersionId) {
      filter.relatedVersionId = relatedVersionId
    }

    const relatedInstanceId = searchParams.get('relatedInstanceId')
    if (relatedInstanceId) {
      filter.relatedInstanceId = relatedInstanceId
    }

    const relatedNodeId = searchParams.get('relatedNodeId')
    if (relatedNodeId) {
      filter.relatedNodeId = relatedNodeId
    }

    const limit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: 100 })
    const offset = parseIntParamStrict(searchParams.get('offset'), { defaultValue: 0 })

    if (isNaN(limit) || limit < 1 || limit > 1000) {
      return createValidationError('Limit must be between 1 and 1000')
    }

    if (isNaN(offset) || offset < 0) {
      return createValidationError('Offset must be >= 0')
    }

    const result = await workflowHistoryService.queryHistory(filter, { limit, offset })

    return createSuccessResponse(result)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}