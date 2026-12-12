/**
 * v1.12.0 Permissions API - Single Permission
 * /api/v2/permissions/[permissionId] - 更新 / 删除权限
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  PUT_permission_by_id,
  DELETE_permission_by_id,
} from '@/lib/permissions/v2/api'

interface RouteContext {
  params: Promise<{ permissionId: string }>
}

/**
 * PUT /api/v2/permissions/[permissionId] - 更新权限
 */
export async function PUT(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { permissionId } = await params
  return PUT_permission_by_id(request, { params: { permissionId } })
}

/**
 * DELETE /api/v2/permissions/[permissionId] - 删除权限
 */
export async function DELETE(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { permissionId } = await params
  return DELETE_permission_by_id(request, { params: { permissionId } })
}
