/**
 * v1.12.0 Permissions API - Single Role
 * /api/v2/permissions/roles/[roleId] - 角色详情 / 更新 / 删除
 *
 * 动态段命名说明（T986）：
 *   此前本路由目录名为 `[id]`，而其同级子目录 `[roleId]/permissions` 用了另一个
 *   动态段名。Next.js 要求同一层级的动态段名一致，否则
 *   `getSortedRoutes` 抛 "You cannot use different slug names for the same
 *   dynamic path"，**整个应用启动即崩溃**（dev 与 next start 皆然），
 *   表现为 GET /zh 稳定 500 / webServer 120s 超时。
 *   现统一为 `[roleId]`，与仓库既有的 `src/app/api/rbac/roles/[roleId]/`
 *   路由族保持同一约定。
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  GET_role_by_id,
  PUT_role_by_id,
  DELETE_role_by_id,
} from '@/lib/permissions/v2/api'

interface RouteContext {
  params: Promise<{ roleId: string }>
}

/**
 * GET /api/v2/permissions/roles/[roleId] - 获取单个角色
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return GET_role_by_id(request, { params: { id: roleId } })
}

/**
 * PUT /api/v2/permissions/roles/[roleId] - 更新角色
 */
export async function PUT(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return PUT_role_by_id(request, { params: { id: roleId } })
}

/**
 * DELETE /api/v2/permissions/roles/[roleId] - 删除角色
 */
export async function DELETE(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return DELETE_role_by_id(request, { params: { id: roleId } })
}
