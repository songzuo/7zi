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

    // R323-B：非法 JSON 属于客户端输入错误 → 400（此前被 .catch(() => ({})) 静默吞掉，
    // 非对象 body 也会在读 body.userId 时抛 TypeError → 500）。
    // 向后兼容：完全没有 body（Content-Length 为 0 / 无 body）仍按空对象处理 → 走成功路径。
    let parsed: unknown = {}
    const rawBody = await request.text()
    if (rawBody.trim() !== '') {
      try {
        parsed = JSON.parse(rawBody)
      } catch {
        return createValidationError('请求体不是合法的 JSON')
      }
      // null / 数组 / 标量 body → 400，避免读取 body.userId 抛 TypeError
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createValidationError('请求体必须是 JSON 对象')
      }
    }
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