/**
 * Projects API Route
 * GET  /api/projects - 获取项目列表
 * POST /api/projects - 创建新项目
 *
 * 认证：使用 x-user-id 头（对应 store.ts 中的 findUser）
 * 响应格式：{ success, data?, error?, timestamp }
 */

import { NextRequest, NextResponse } from 'next/server'
import { findUser, hasPermission, listProjects, createProject } from '@/app/api/projects/store'
import { logger } from '@/lib/logger'

/**
 * GET /api/projects - 获取项目列表
 *
 * 权限：任何已认证用户均可列出所有项目；
 * 每个项目的 `isOwner` 字段标记所有权。
 * 未认证（缺少 x-user-id 头）返回 401。
 */
export async function GET(request: NextRequest) {
  const userId = request.headers.get('x-user-id')

  if (!userId) {
    return NextResponse.json(
      { success: false, error: 'User not found' },
      { status: 401 }
    )
  }

  const user = findUser(userId)
  if (!user) {
    return NextResponse.json(
      { success: false, error: `User not found: ${userId}` },
      { status: 401 }
    )
  }

  try {
    const projectList = listProjects(user)
    return NextResponse.json(
      { success: true, data: projectList, timestamp: new Date().toISOString() },
      { status: 200 }
    )
  } catch (error) {
    logger.error('Failed to list projects', error instanceof Error ? error : undefined)
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 }
    )
  }
}

/**
 * POST /api/projects - 创建新项目
 *
 * 权限：拥有 `project:create` 权限的用户可创建项目。
 * 名称/描述首尾空白自动去除。
 * 返回创建的项目记录。
 *
 * 错误响应：
 * - 401：缺少/未知用户
 * - 403：缺少 project:create 权限
 * - 400：body 非法（数组、null、缺少 name 等）
 * - 500：解析 JSON 失败
 */
export async function POST(request: NextRequest) {
  const userId = request.headers.get('x-user-id')

  if (!userId) {
    return NextResponse.json(
      { success: false, error: 'User not found' },
      { status: 401 }
    )
  }

  const user = findUser(userId)
  if (!user) {
    return NextResponse.json(
      { success: false, error: `User not found: ${userId}` },
      { status: 401 }
    )
  }

  if (!hasPermission(user, 'project:create')) {
    return NextResponse.json(
      { success: false, error: 'Permission denied: project:create' },
      { status: 403 }
    )
  }

  try {
    const body = await request.json()
    // body 非法：必须是对象，不能是数组或 null
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400 }
      )
    }

    const { name, description } = body

    // name 必须是非空字符串（trim 后不能为空）
    if (typeof name !== 'string' || name.trim() === '') {
      return NextResponse.json(
        { success: false, error: 'Name is required' },
        { status: 400 }
      )
    }

    // description 如果提供了且不是字符串，返回 400
    if (description !== undefined && typeof description !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Description must be a string' },
        { status: 400 }
      )
    }

    const record = createProject(user, {
      name: name.trim(),
      description: (description ?? '').trim(),
    })

    return NextResponse.json(
      { success: true, data: record, timestamp: new Date().toISOString() },
      { status: 200 }
    )
  } catch (error) {
    logger.error('Failed to create project', error instanceof Error ? error : undefined)
    return NextResponse.json(
      { success: false, error: String(error) },
      { status: 500 }
    )
  }
}