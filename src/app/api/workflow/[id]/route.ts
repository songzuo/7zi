/**
 * Workflow [id] API Route
 * GET    /api/workflow/[id] - 获取工作流详情
 * PUT    /api/workflow/[id] - 更新工作流
 * DELETE /api/workflow/[id] - 删除工作流
 */

import { NextRequest } from 'next/server'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { workflowEngine } from '@/lib/workflow/engine'
import type { WorkflowDefinition } from '@/types/workflow'
import { workflowVersionService } from '@/lib/workflow/version-service'
import {
  createSuccessResponse,
  createErrorResponse,
  createValidationError,
  createNotFoundError,
} from '@/lib/api/error-handler'
import { LRUCache } from '@/lib/cache/lru-cache'

// Cache instance for workflows - 5 minute TTL
const workflowCache = new LRUCache<unknown>(500)
const WORKFLOW_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// Tag-based invalidation registry
const cacheTags = new Map<string, Set<string>>()

function registerTag(tag: string, cacheKey: string): void {
  if (!cacheTags.has(tag)) {
    cacheTags.set(tag, new Set())
  }
  cacheTags.get(tag)!.add(cacheKey)
}

function invalidateTag(tag: string): void {
  const keys = cacheTags.get(tag)
  if (keys) {
    for (const key of keys) {
      workflowCache.delete(key)
    }
    cacheTags.delete(tag)
  }
}

function getWorkflowCacheKey(id: string): string {
  return `workflow:${id}`
}

interface RouteParams {
  params: Promise<{ id: string }>
}

/** workflows 表行结构（PUT/GET 共用） */
interface WorkflowRow {
  id: string
  name: string
  description: string | null
  version: number
  status: string
  nodes: string | null
  edges: string | null
  config: string | null
  created_at: string
  updated_at: string
  created_by: string
  updated_by: string
}

/** 容错解析库里的 JSON 列，解析失败时退回默认值（不抛异常，避免 500） */
function parseJsonArray(raw: string | null | undefined): unknown[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * GET /api/workflow/[id]
 * 获取工作流详情 (with 5-min cache)
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const cacheKey = getWorkflowCacheKey(id)

    // Try cache first
    const cached = workflowCache.get(cacheKey)
    if (cached !== null) {
      return createSuccessResponse(cached)
    }

    const { getDatabase } = await import('@/lib/db/connection')
    const db = getDatabase()

    // Fetch workflow from database
    const workflow = db.get<{
      id: string
      name: string
      description: string
      version: number
      status: string
      nodes: string
      edges: string
      config: string
      created_at: string
      updated_at: string
      created_by: string
      updated_by: string
    }>(`
      SELECT * FROM workflows WHERE id = ?
    `, [id])

    if (!workflow) {
      return createNotFoundError('工作流不存在')
    }

    // Parse JSON fields
    const parsedWorkflow = {
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      version: workflow.version,
      status: workflow.status as 'active' | 'draft' | 'archived',
      nodes: workflow.nodes ? JSON.parse(workflow.nodes) : [],
      edges: workflow.edges ? JSON.parse(workflow.edges) : [],
      config: workflow.config ? JSON.parse(workflow.config) : {},
      metadata: {
        createdAt: workflow.created_at,
        updatedAt: workflow.updated_at,
        createdBy: workflow.created_by,
        updatedBy: workflow.updated_by,
      },
    }

    // Cache the result
    workflowCache.set(cacheKey, parsedWorkflow, WORKFLOW_CACHE_TTL)
    registerTag('workflow', cacheKey)

    return createSuccessResponse(parsedWorkflow)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * PUT /api/workflow/[id]
 * 更新工作流 (invalidates cache)
 *
 * 关键约束：**先校验、后落库**（validate-first）。
 * 校验失败时数据库完全不被修改，version 不会被虚增。
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id } = await params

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
      status?: unknown
      nodes?: unknown
      edges?: unknown
      config?: unknown
      changeSummary?: string
    }

    const { getDatabase } = await import('@/lib/db/connection')
    const db = getDatabase()

    // 读取当前行（含当前 version），既是存在性判断也是新值的兜底来源
    const existing = db.get<WorkflowRow>(`
      SELECT * FROM workflows WHERE id = ?
    `, [id])
    if (!existing) {
      return createNotFoundError('工作流不存在')
    }

    // 操作者身份：只认已验签的 token 身份，不采信请求体自报的 userId
    const operatorId = auth.user?.userId || 'unknown'

    const currentVersion = typeof existing.version === 'number' ? existing.version : 1
    const nextVersion = currentVersion + 1

    // 构造「待写入对象」：请求体未提供的字段保留库中原值（不做静默覆盖）
    const candidate = {
      id,
      name: body.name !== undefined && body.name !== null ? body.name : existing.name,
      description:
        body.description !== undefined && body.description !== null
          ? body.description
          : (existing.description ?? ''),
      version: nextVersion,
      status: body.status !== undefined && body.status !== null ? body.status : existing.status,
      nodes:
        body.nodes !== undefined && body.nodes !== null
          ? body.nodes
          : parseJsonArray(existing.nodes),
      edges:
        body.edges !== undefined && body.edges !== null
          ? body.edges
          : parseJsonArray(existing.edges),
      config:
        body.config !== undefined && body.config !== null
          ? body.config
          : parseJsonObject(existing.config),
      metadata: {
        createdAt: existing.created_at,
        updatedAt: new Date().toISOString(),
        createdBy: existing.created_by,
        updatedBy: operatorId,
      },
    }

    // ---- 校验前置：校验通过才允许落库 ----
    const validation = workflowEngine.validateWorkflow(candidate as unknown as WorkflowDefinition)
    if (!validation.valid) {
      // 库完全未被修改，version 未被 +1
      return createValidationError('工作流验证失败', { errors: validation.errors })
    }

    const now = candidate.metadata.updatedAt

    // Update workflow in database（写入值与被校验的 candidate 完全一致）
    // 写入的 version 与被校验的 candidate.version 完全一致（显式赋值，不用 version + 1，
    // 避免「校验的是 A、写入的是 B」以及读写之间的并发漂移）
    db.exec(`
      UPDATE workflows SET
        name = ?,
        description = ?,
        version = ?,
        status = ?,
        nodes = ?,
        edges = ?,
        config = ?,
        updated_at = ?,
        updated_by = ?
      WHERE id = ?
    `, [
      candidate.name,
      candidate.description,
      candidate.version,
      candidate.status,
      JSON.stringify(candidate.nodes),
      JSON.stringify(candidate.edges),
      JSON.stringify(candidate.config),
      now,
      operatorId,
      id,
    ])

    // Invalidate cache
    workflowCache.delete(getWorkflowCacheKey(id))
    invalidateTag('workflow')

    // Get updated workflow
    const updatedWorkflow = db.get(`
      SELECT * FROM workflows WHERE id = ?
    `, [id])

    // Auto-create version snapshot (if enabled)
    const settings = await workflowVersionService.getVersionSettings(id)
    if (settings.autoVersionOnUpdate) {
      try {
        await workflowVersionService.createVersion(updatedWorkflow as unknown as WorkflowDefinition, {
          changeSummary: body.changeSummary || '工作流更新',
          changeType: 'update',
          createdBy: operatorId,
        })
      } catch (versionError) {
        console.error('Failed to create version snapshot:', versionError)
      }
    }

    return createSuccessResponse(updatedWorkflow)
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * DELETE /api/workflow/[id]
 * 删除工作流 (invalidates cache)
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response
  try {
    const { id } = await params

    const { getDatabase } = await import('@/lib/db/connection')
    const db = getDatabase()

    // Check if workflow exists
    const existing = db.get('SELECT id FROM workflows WHERE id = ?', [id])
    if (!existing) {
      return createNotFoundError('工作流不存在')
    }

    // Delete workflow from database
    db.exec('DELETE FROM workflows WHERE id = ?', [id])

    // Delete related workflow instances
    db.exec('DELETE FROM workflow_instances WHERE workflow_id = ?', [id])

    // Delete version history
    try {
      await workflowVersionService.deleteAllVersions(id)
    } catch (versionError) {
      console.error('Failed to delete version history:', versionError)
    }

    // Invalidate cache
    workflowCache.delete(getWorkflowCacheKey(id))
    invalidateTag('workflow')

    return createSuccessResponse({
      id,
      message: '工作流已删除',
    })
  } catch (error) {
    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}
