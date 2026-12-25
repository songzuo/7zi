/**
 * Workflow Version Rollback API Route
 * POST /api/workflow/[id]/versions/[versionId]/rollback - Rollback to a specific version
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowVersionService } from '@/lib/workflow/version-service'
import {
  createSuccessResponse,
  createErrorResponse,
  createNotFoundError,
  createValidationError,
} from '@/lib/api/error-handler'
import { readJsonBody } from '@/lib/api/read-json-body'

interface RouteParams {
  params: Promise<{ id: string; versionId: string }>
}

/**
 * POST /api/workflow/[id]/versions/[versionId]/rollback
 * Rollback workflow to a specific version
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId, versionId } = await params

    // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）。
    // 向后兼容：完全没有 body（Content-Length 为 0 / 无 body）仍按空对象处理 → 走成功路径。
    const parsedResult = await readJsonBody(request, { allowEmpty: true })
    if (!parsedResult.ok) {
      return createValidationError(
        parsedResult.reason === 'invalid-json' ? '请求体不是合法的 JSON' : '请求体必须是 JSON 对象'
      )
    }
    const parsed = parsedResult.data as unknown
    const body = parsed as { userId?: string }

    const version = await workflowVersionService.getVersion(versionId)

    if (!version || version.workflowId !== workflowId) {
      return createNotFoundError('Version not found')
    }

    // Perform rollback
    const newVersion = await workflowVersionService.rollbackToVersion(workflowId, versionId, {
      createdBy: body.userId || 'system',
    })

    return createSuccessResponse({
      message: `Successfully rolled back to version ${version.versionNumber}`,
      rollbackFromVersion: version.versionNumber,
      newVersion: newVersion.versionNumber,
      newVersionId: newVersion.id,
      restoredData: {
        nodes: version.nodes,
        edges: version.edges,
        config: version.config,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('not found')) {
      return createNotFoundError(message)
    }
    return createErrorResponse(error instanceof Error ? error : new Error(message))
  }
}