/**
 * Workflow Version Settings API Route
 * GET  /api/workflow/[id]/versions/settings - Get version settings
 * PUT  /api/workflow/[id]/versions/settings - Update version settings
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowVersionService } from '@/lib/workflow/version-service'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/lib/api/read-json-body'

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * GET /api/workflow/[id]/versions/settings
 * Get version settings for a workflow
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId } = await params

    const settings = await workflowVersionService.getVersionSettings(workflowId)

    return createSuccessResponse(settings)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * PUT /api/workflow/[id]/versions/settings
 * Update version settings for a workflow
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId } = await params

    // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      return createValidationError(
        parsedResult.reason === 'invalid-json' ? '请求体不是合法的 JSON' : '请求体必须是 JSON 对象'
      )
    }
    const parsed = parsedResult.data as unknown
    const body = parsed as {
      maxVersions?: unknown
      autoVersionOnUpdate?: unknown
      retentionDays?: unknown
    }

    // Validate settings
    if (body.maxVersions !== undefined) {
      if (typeof body.maxVersions !== 'number' || body.maxVersions < 1 || body.maxVersions > 1000) {
        return createValidationError('maxVersions must be a number between 1 and 1000')
      }
    }

    if (body.retentionDays !== undefined) {
      if (typeof body.retentionDays !== 'number' || body.retentionDays < 1 || body.retentionDays > 365) {
        return createValidationError('retentionDays must be a number between 1 and 365')
      }
    }

    const settings = await workflowVersionService.updateVersionSettings(workflowId, {
      maxVersions: body.maxVersions as number | undefined,
      autoVersionOnUpdate: body.autoVersionOnUpdate as boolean | undefined,
      retentionDays: body.retentionDays as number | undefined,
    })

    return createSuccessResponse(settings)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}