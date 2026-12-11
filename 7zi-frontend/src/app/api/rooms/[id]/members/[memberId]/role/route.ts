/**
 * 修改成员角色的显式子路由，与前端调用
 * PATCH /api/rooms/[id]/members/[memberId]/role 对应。
 *
 * 实现复用同级 [memberId]/route.ts 的 PATCH 处理器，避免逻辑重复。
 */

import { NextRequest } from 'next/server'
import { PATCH as patchMemberRole } from '../route'

interface RouteParams {
  params: Promise<{ id: string; memberId: string }>
}

export function PATCH(request: NextRequest, context: RouteParams) {
  return patchMemberRole(request, context)
}
