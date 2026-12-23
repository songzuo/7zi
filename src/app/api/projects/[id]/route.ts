/**
 * Projects Detail API Route - 项目详情
 *
 * GET /api/projects/[id] - 获取单个项目
 * DELETE /api/projects/[id] - 删除项目
 *
 * 认证：Bearer Token (requireBearerAuth)
 * 权限：
 *   GET: 需 project:read；返回项目记录 + isOwner
 *   DELETE: 需 project:manage；删除后返回 success
 */

import { NextRequest, NextResponse } from 'next/server'
import { getProjectService, deleteProjectService, ProjectServiceError } from '@/lib/projects'
import { createNotFoundError, createSuccessResponse, createErrorResponse } from '@/lib/api/error-handler'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { logger } from '@/lib/logger'

interface RouteParams {
  params: Promise<{ id: string }>
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response

  try {
    const { id } = await params
    const project = getProjectService({ id: auth.user.userId, permissions: auth.user.permissions }, id)
    return createSuccessResponse(project, 200)
  } catch (error) {
    logger.error('Failed to get project', error instanceof Error ? error : undefined)

    if (error instanceof ProjectServiceError) {
      if (error.code === 'NOT_FOUND') {
        return createNotFoundError(error.message)
      }
      if (error.code === 'FORBIDDEN') {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 403 }
        )
      }
    }

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) return auth.response

  try {
    const { id } = await params
    const deleted = deleteProjectService({ id: auth.user.userId, permissions: auth.user.permissions }, id)

    if (!deleted) {
      return createNotFoundError(`Project not found: ${id}`)
    }

    return NextResponse.json({ success: true, data: { message: 'Project deleted successfully' } })
  } catch (error) {
    logger.error('Failed to delete project', error instanceof Error ? error : undefined)

    if (error instanceof ProjectServiceError) {
      if (error.code === 'FORBIDDEN') {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 403 }
        )
      }
    }

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
}