/**
 * Projects API Route
 * GET  /api/projects - 获取项目列表
 * POST /api/projects - 创建新项目
 *
 * 认证：使用 Bearer Token（通过 requireBearerAuth 鉴权）
 * 响应格式：{ success: true, data, timestamp }（createSuccessResponse）
 *
 * 权限模型：
 * - GET：需拥有 project:read 权限；可列出所有可见项目（isOwner 标记归属）
 * - POST：需拥有 project:create 权限；体参经 Zod 校验后落库
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSuccessResponse } from '@/lib/api/error-handler'
import { requireBearerAuth } from '@/lib/auth/require-bearer'
import { readJsonBody } from '@/lib/api/read-json-body'
import {
  listProjectsService,
  createProjectService,
  ProjectServiceError,
} from '@/lib/projects'
import { logger } from '@/lib/logger'

/**
 * POST /api/projects body schema
 * 注意：Zod v4 的校验错误在 `error.issues`（v3 的 `error.errors` 已移除）
 */
const CreateProjectSchema = z.object({
  name: z.string().transform(v => v.trim()).pipe(z.string().min(1, 'Name is required')),
  description: z.string().optional().transform(v => v?.trim()),
})

/**
 * GET /api/projects - 获取项目列表
 *
 * 权限：任何拥有 project:read 权限的已认证用户均可列出项目；
 * 每个项目的 `isOwner` 字段标记所有权。
 * 未认证（缺少 Authorization: Bearer <token>）返回 401；
 * 无权限返回 403。
 */
export async function GET(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) {
    return auth.response
  }

  try {
    const projectList = listProjectsService({
      id: auth.user.userId,
      permissions: auth.user.permissions,
    })
    return createSuccessResponse(projectList)
  } catch (error) {
    logger.error('Failed to list projects', error instanceof Error ? error : undefined)

    if (error instanceof ProjectServiceError) {
      if (error.code === 'FORBIDDEN') {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 403 }
        )
      }
    }

    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/projects - 创建新项目
 *
 * 权限：拥有 `project:create` 权限的用户可创建项目。
 * 名称/描述首尾空白自动去除。
 * 返回创建的项目记录（201）。
 *
 * 错误响应：
 * - 401：缺少/无效的 Authorization 头
 * - 403：缺少 project:create 权限
 * - 400：body 非法（数组、null、缺少 name 等）
 * - 500：解析 JSON 失败
 */
export async function POST(request: NextRequest) {
  const auth = await requireBearerAuth(request)
  if (!auth.ok) {
    return auth.response
  }

  try {
    const parsedBody = await readJsonBody<Record<string, unknown>>(request)
    if (!parsedBody.ok) {
      return NextResponse.json(
        {
          success: false,
          error:
            parsedBody.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body',
        },
        { status: 400 }
      )
    }
    const parsed = CreateProjectSchema.safeParse(parsedBody.data)

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues.map(e => e.message).join(', '),
        },
        { status: 400 }
      )
    }

    const { name, description } = parsed.data

    const record = createProjectService(
      { id: auth.user.userId, permissions: auth.user.permissions },
      { name, description: description ?? '' }
    )

    return createSuccessResponse(record, 201)
  } catch (error) {
    logger.error('Failed to create project', error instanceof Error ? error : undefined)

    if (error instanceof ProjectServiceError) {
      if (error.code === 'FORBIDDEN') {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 403 }
        )
      }
    }

    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}