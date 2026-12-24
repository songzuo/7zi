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

    // R323-B：非法 JSON 属于客户端输入错误 → 400（不再兜底成 500）
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return createValidationError('请求体不是合法的 JSON')
    }
    // null / 数组 / 标量 body → 400，避免读取 body.maxVersions 抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createValidationError('请求体必须是 JSON 对象')
    }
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