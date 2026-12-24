/**
 * Workflow API Route
 * GET  /api/workflow - 获取工作流列表
 * POST /api/workflow - 创建工作流
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { WorkflowEngine } from '@/lib/workflow/engine'
import { WorkflowStatus, WorkflowNode, WorkflowEdge } from '@/types/workflow'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
} from '@/lib/api/error-handler'
import {
  parseBoundedIntParam,
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  API_MIN_LIMIT,
  API_MIN_OFFSET,
} from '@/lib/api/pagination'

const workflowEngine = new WorkflowEngine()

/**
 * POST /api/workflow
 * 创建工作流
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    // R323-B：非法 JSON 属于客户端输入错误 → 400（不再兜底成 500）
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return createValidationError('请求体不是合法的 JSON')
    }
    // null / 数组 / 标量 body → 400，避免读取 body.name 抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createValidationError('请求体必须是 JSON 对象')
    }
    const body = parsed as {
      name?: unknown
      description?: unknown
      nodes?: unknown
      edges?: unknown
      config?: {
        timeout?: number
        retryPolicy?: { maxRetries: number; backoff: 'exponential'; interval: number }
        variables?: Record<string, unknown>
      }
      metadata?: unknown
      userId?: string
    }

    // 验证必需字段
    if (!body.name) {
      return createValidationError('工作流名称不能为空')
    }

    // 创建工作流定义
    const workflow = {
      id: `workflow_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      name: body.name as string,
      description: body.description as string | undefined,
      version: 1,
      status: WorkflowStatus.DRAFT,
      nodes: (body.nodes as WorkflowNode[]) || [],
      edges: (body.edges as WorkflowEdge[]) || [],
      config: {
        timeout: body.config?.timeout || 3600,
        retryPolicy: body.config?.retryPolicy || {
          maxRetries: 3,
          backoff: 'exponential' as const,
          interval: 5,
        },
        variables: body.config?.variables || {},
      },
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: body.userId || 'system',
        updatedBy: body.userId || 'system',
      },
    }

    // 验证工作流
    const validation = workflowEngine.validateWorkflow(workflow)
    if (!validation.valid) {
      return createValidationError('工作流验证失败', { errors: validation.errors })
    }

    // 注册工作流
    workflowEngine.registerWorkflow(workflow)

    return createSuccessResponse(workflow, 201)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * GET /api/workflow
 * 获取工作流列表
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { searchParams } = new URL(request.url)
    // T1005：status 白名单（WorkflowStatus 值域），非法值忽略该过滤
    const statusRaw = searchParams.get('status')
    const status = statusRaw && (Object.values(WorkflowStatus) as string[]).includes(statusRaw)
      ? statusRaw as WorkflowStatus
      : null
    if (statusRaw && !status) {
      console.warn(`[workflow] ignored invalid status filter: ${statusRaw}`)
    }
    const limit = parseBoundedIntParam(searchParams.get('limit'), {
      defaultValue: 50,
      min: API_MIN_LIMIT,
      max: API_MAX_LIMIT,
    })
    const offset = parseBoundedIntParam(searchParams.get('offset'), {
      defaultValue: 0,
      min: API_MIN_OFFSET,
      max: API_MAX_OFFSET,
    })

    // 模拟数据 - 实际实现应该从数据库读取
    const workflows = [
      {
        id: 'workflow_1',
        name: '示例工作流',
        description: '一个简单的示例工作流',
        version: 1,
        status: 'active' as const,
        nodes: [
          {
            id: 'node_1',
            type: 'start' as const,
            name: '开始',
            position: { x: 100, y: 100 },
          },
          {
            id: 'node_2',
            type: 'agent' as const,
            name: '执行 Agent',
            position: { x: 350, y: 100 },
            agentConfig: {
              agentId: 'agent_1',
              agentType: 'assistant',
            },
          },
          {
            id: 'node_3',
            type: 'end' as const,
            name: '结束',
            position: { x: 600, y: 100 },
          },
        ],
        edges: [
          {
            id: 'edge_1',
            source: 'node_1',
            target: 'node_2',
            type: 'sequence' as const,
          },
          {
            id: 'edge_2',
            source: 'node_2',
            target: 'node_3',
            type: 'sequence' as const,
          },
        ],
        config: {
          timeout: 3600,
        },
        metadata: {
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          createdBy: 'user_1',
          updatedBy: 'user_1',
        },
      },
    ]

    // 过滤
    let filtered = workflows
    if (status) {
      filtered = filtered.filter(w => w.status === status)
    }

    // 分页
    const paginated = filtered.slice(offset, offset + limit)

    return createSuccessResponse({
      workflows: paginated,
      total: filtered.length,
      limit,
      offset,
    })
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
