/**
 * Workflow Versions API Route
 * GET    /api/workflow/[id]/versions - Get version list
 * POST   /api/workflow/[id]/versions - Create new version
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowVersionService } from '@/lib/workflow/version-service'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import { parseIntParamStrict } from '@/lib/api/pagination'
import { WorkflowStatus } from '@/types/workflow'
import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '@/types/workflow'
import { readJsonBody } from '@/lib/api/read-json-body'

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * GET /api/workflow/[id]/versions
 * Get version list for a workflow
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id: workflowId } = await params
    const { searchParams } = new URL(request.url)
    const limit = parseIntParamStrict(searchParams.get('limit'), { defaultValue: 50 })
    const offset = parseIntParamStrict(searchParams.get('offset'), { defaultValue: 0 })

    if (isNaN(limit) || limit < 1 || limit > 1000) {
      return createValidationError('Limit must be between 1 and 1000')
    }

    if (isNaN(offset) || offset < 0) {
      return createValidationError('Offset must be >= 0')
    }

    const result = await workflowVersionService.getVersions(workflowId, { limit, offset })

    // 回显分页参数，供客户端确认当前页对应的分片区间
    return createSuccessResponse({
      ...result,
      limit,
      offset,
    })
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * POST /api/workflow/[id]/versions
 * Create a new version snapshot
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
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
      name?: string
      description?: string
      version?: number
      status?: WorkflowStatus
      nodes?: WorkflowNode[]
      edges?: WorkflowEdge[]
      config?: WorkflowDefinition['config']
      metadata?: { createdAt?: string; createdBy?: string }
      changeSummary?: string
      changeType?: 'create' | 'update' | 'rollback' | 'restore'
      parentVersionId?: string
      userId?: string
    }

    // Validate workflow data
    if (!body.name) {
      return createValidationError('Workflow name is required')
    }

    if (!Array.isArray(body.nodes)) {
      return createValidationError('Workflow nodes must be an array')
    }

    if (!Array.isArray(body.edges)) {
      return createValidationError('Workflow edges must be an array')
    }

    // Create version
    const version = await workflowVersionService.createVersion(
      {
        id: workflowId,
        name: body.name,
        description: body.description,
        version: body.version || 1,
        status: body.status || WorkflowStatus.DRAFT,
        nodes: body.nodes,
        edges: body.edges,
        config: body.config || {},
        metadata: {
          createdAt: body.metadata?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          createdBy: body.metadata?.createdBy || 'system',
          updatedBy: body.userId || 'system',
        },
      },
      {
        changeSummary: body.changeSummary,
        changeType: body.changeType || 'update',
        createdBy: body.userId || 'system',
        parentVersionId: body.parentVersionId,
      }
    )

    return createSuccessResponse(version, 201)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}