/**
 * v1.12.0 Permissions API - Role Permissions
 * /api/v2/permissions/roles/[roleId]/permissions - 角色权限的读取 / 授予 / 撤销
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  GET_role_permissions,
  POST_role_permissions,
  DELETE_role_permissions,
} from '@/lib/permissions/v2/api'

interface RouteContext {
  params: Promise<{ roleId: string }>
}

/**
 * GET /api/v2/permissions/roles/[roleId]/permissions - 获取角色已授予的权限
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return GET_role_permissions(request, { params: { roleId } })
}

/**
 * POST /api/v2/permissions/roles/[roleId]/permissions - 为角色授予权限
 */
export async function POST(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return POST_role_permissions(request, { params: { roleId } })
}

/**
 * DELETE /api/v2/permissions/roles/[roleId]/permissions - 撤销角色的权限
 */
export async function DELETE(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { roleId } = await params
  return DELETE_role_permissions(request, { params: { roleId } })
}
