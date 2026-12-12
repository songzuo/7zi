/**
 * v1.12.0 Permissions API - Single Role
 * /api/v2/permissions/roles/[id] - 角色详情 / 更新 / 删除
 */

import { NextRequest, NextResponse } from 'next/server'
import {
  GET_role_by_id,
  PUT_role_by_id,
  DELETE_role_by_id,
} from '@/lib/permissions/v2/api'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/v2/permissions/roles/[id] - 获取单个角色
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { id } = await params
  return GET_role_by_id(request, { params: { id } })
}

/**
 * PUT /api/v2/permissions/roles/[id] - 更新角色
 */
export async function PUT(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { id } = await params
  return PUT_role_by_id(request, { params: { id } })
}

/**
 * DELETE /api/v2/permissions/roles/[id] - 删除角色
 */
export async function DELETE(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { id } = await params
  return DELETE_role_by_id(request, { params: { id } })
}
