/**
 * T900 — permissions/v2/api.ts 直测（锁定现状，只增测试不改源码）
 * 外部边界 mock：../v2 的 withFineGrainedPermission HOF（透传/拒绝可控）、
 * repository-v2 全部函数、next/server。被测 api.ts 本身真实 import 执行。
 * 怪癖锁定见 T900_报告.md。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  // HOF 控制：'pass' 透传 handler；'deny' 直接返回 403 不调用 handler
  mode: 'pass' as 'pass' | 'deny',
  userContext: { userId: 'op_1', roles: ['manager', 'member'] } as { userId: string; roles: string[] },
  calls: [] as Array<{ resource: string; action: string }>,
  repo: {
    getEnhancedRoles: vi.fn(), createEnhancedRole: vi.fn(), updateEnhancedRole: vi.fn(),
    deleteEnhancedRole: vi.fn(), getEnhancedRoleById: vi.fn(), assignRoleToUser: vi.fn(),
    removeRoleFromUser: vi.fn(), getPermissions: vi.fn(), createPermission: vi.fn(),
    getUserPermissionContextV2: vi.fn(),
  },
}))

vi.mock('@/lib/permissions/v2/index', () => ({
  ResourceType: { SYSTEM: 'system', USER: 'user' },
  ActionType: { READ: 'read', MANAGE: 'manage' },
  withFineGrainedPermission: (resource: string, action: string) => {
    boundary.calls.push({ resource, action })
    return async (_req: unknown, handler: (r: unknown, u: unknown) => Promise<unknown>) => {
      if (boundary.mode === 'deny') return { status: 403, body: { success: false, error: { code: 'FORBIDDEN' } } }
      return handler(_req, boundary.userContext)
    }
  },
}))
vi.mock('@/lib/permissions/v2/repository-v2', () => boundary.repo)
vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200, body,
      json: async () => body,
    }),
  },
  NextRequest: class {},
}))

import {
  GET_roles, POST_roles, GET_role_by_id, PUT_role_by_id, DELETE_role_by_id,
  GET_permissions, POST_permissions, POST_assign_role, POST_remove_role, GET_user_permissions,
} from '../api'

function mkReq(body?: unknown, jsonError?: unknown) {
  return {
    json: async () => { if (jsonError !== undefined) throw jsonError; return body ?? {} },
  } as never
}
const bodyOf = async (r: unknown) => (await (r as { json(): Promise<any> }).json()) as any // eslint-disable-line @typescript-eslint/no-explicit-any
const statusOf = (r: unknown) => (r as { status: number }).status

beforeEach(() => {
  vi.clearAllMocks()
  boundary.mode = 'pass'; boundary.calls.length = 0
  boundary.userContext = { userId: 'op_1', roles: ['manager', 'member'] }
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('GET_roles', () => {
  it('正常：data+count+timestamp，透传 SYSTEM/READ', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }])
    const res = await GET_roles(mkReq())
    const b = await bodyOf(res)
    expect(statusOf(res)).toBe(200); expect(b.data).toHaveLength(2); expect(b.meta.count).toBe(2)
    expect(b.meta.timestamp).toBe('2026-01-02T03:04:05.000Z')
    expect(boundary.calls).toEqual([{ resource: 'system', action: 'read' }])
  })
  it('空态：空数组 count=0 仍 success', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([])
    const b = await bodyOf(await GET_roles(mkReq()))
    expect(b).toMatchObject({ success: true, data: [], meta: { count: 0 } })
  })
  it('错误：repo 抛错 → 500 FETCH_ROLES_ERROR（不泄漏原错信息）', async () => {
    boundary.repo.getEnhancedRoles.mockRejectedValue(new Error('db down secret'))
    const res = await GET_roles(mkReq()); const b = await bodyOf(res)
    expect(statusOf(res)).toBe(500); expect(b.error.code).toBe('FETCH_ROLES_ERROR'); expect(JSON.stringify(b)).not.toContain('secret')
  })
  it('鉴权拒绝：HOF deny → handler 不执行、repo 不调用', async () => {
    boundary.mode = 'deny'
    const res = await GET_roles(mkReq())
    expect(statusOf(res)).toBe(403); expect(boundary.repo.getEnhancedRoles).not.toHaveBeenCalled()
  })
})

describe('POST_roles', () => {
  it('完整 body：默认值 permissions/inheritsFrom=[] level=0 isSystem=false，操作者角色取 roles[0]', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r9', name: 'x' })
    const b = await bodyOf(await POST_roles(mkReq({ name: 'x' })))
    expect(b.success).toBe(true)
    expect(boundary.repo.createEnhancedRole).toHaveBeenCalledWith(
      { name: 'x', description: undefined, permissions: [], inheritsFrom: [], level: 0, isSystem: false, inheritanceDepth: 0 },
      'op_1', 'manager')
    expect(boundary.calls).toEqual([{ resource: 'system', action: 'manage' }])
  })
  it('显式字段透传（含 level=0 falsy 仍 0、permissions 原样）', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r' })
    await POST_roles(mkReq({ name: 'x', description: 'd', permissions: ['p'], inheritsFrom: ['a'], level: 5 }))
    expect(boundary.repo.createEnhancedRole.mock.calls[0][0]).toMatchObject({ permissions: ['p'], inheritsFrom: ['a'], level: 5 })
  })
  it('无 name → 400 VALIDATION_ERROR 且不调 repo', async () => {
    const res = await POST_roles(mkReq({})); const b = await bodyOf(res)
    expect(statusOf(res)).toBe(400); expect(b.error.code).toBe('VALIDATION_ERROR'); expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })
  it('空字符串 name 同样 400（falsy 判断）', async () => {
    expect(statusOf(await POST_roles(mkReq({ name: '' })))).toBe(400)
  })
  it('roles 为空 → 操作者角色 fallback 字面量 admin（怪癖锁定）', async () => {
    boundary.userContext = { userId: 'op_2', roles: [] }
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r' })
    await POST_roles(mkReq({ name: 'x' }))
    expect(boundary.repo.createEnhancedRole.mock.calls[0][2]).toBe('admin')
  })
  it('repo 抛 Error → 500 且 message 透传原错；抛非 Error → 默认文案', async () => {
    boundary.repo.createEnhancedRole.mockRejectedValue(new Error('dup name'))
    let b = await bodyOf(await POST_roles(mkReq({ name: 'x' })))
    expect(b.error).toMatchObject({ code: 'CREATE_ROLE_ERROR', message: 'dup name' })
    boundary.repo.createEnhancedRole.mockRejectedValue('oops')
    b = await bodyOf(await POST_roles(mkReq({ name: 'x' })))
    expect(b.error.message).toBe('Failed to create role')
  })
  it('request.json() 抛错 → 500 CREATE_ROLE_ERROR', async () => {
    const res = await POST_roles(mkReq(undefined, new SyntaxError('bad json'))); const b = await bodyOf(res)
    expect(statusOf(res)).toBe(500); expect(b.error.code).toBe('CREATE_ROLE_ERROR')
  })
})

describe('GET/PUT/DELETE role by id', () => {
  it('GET 正常返回；null → 404 NOT_FOUND；抛错 → 500 FETCH_ROLE_ERROR', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1' })
    expect((await bodyOf(await GET_role_by_id(mkReq(), { params: { id: 'r1' } }))).data.id).toBe('r1')
    boundary.repo.getEnhancedRoleById.mockResolvedValue(null)
    const res = await GET_role_by_id(mkReq(), { params: { id: 'no' } })
    expect(statusOf(res)).toBe(404); expect((await bodyOf(res)).error.code).toBe('NOT_FOUND')
    boundary.repo.getEnhancedRoleById.mockRejectedValue(new Error('x'))
    expect((await bodyOf(await GET_role_by_id(mkReq(), { params: { id: 'r1' } }))).error.code).toBe('FETCH_ROLE_ERROR')
  })
  it('PUT 正常：五字段原样透传（含 undefined 键保留调用）；null → 404', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue({ id: 'r1', name: 'n2' })
    const b = await bodyOf(await PUT_role_by_id(mkReq({ name: 'n2' }), { params: { id: 'r1' } }))
    expect(b.data.name).toBe('n2')
    expect(boundary.repo.updateEnhancedRole.mock.calls[0][1]).toEqual(
      { name: 'n2', description: undefined, permissions: undefined, inheritsFrom: undefined, level: undefined })
    boundary.repo.updateEnhancedRole.mockResolvedValue(null)
    expect(statusOf(await PUT_role_by_id(mkReq({ name: 'n' }), { params: { id: 'no' } }))).toBe(404)
  })
  it('PUT 抛错 → 500 UPDATE_ROLE_ERROR 透传 Error.message', async () => {
    boundary.repo.updateEnhancedRole.mockRejectedValue(new Error('conflict'))
    const b = await bodyOf(await PUT_role_by_id(mkReq({}), { params: { id: 'r1' } }))
    expect(b.error).toMatchObject({ code: 'UPDATE_ROLE_ERROR', message: 'conflict' })
  })
  it('DELETE 成功 → success 无 data；repo 返回 falsy → 400 DELETE_FAILED；抛错 → 500', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(true)
    const b = await bodyOf(await DELETE_role_by_id(mkReq(), { params: { id: 'r1' } }))
    expect(b.success).toBe(true); expect(b.data).toBeUndefined()
    boundary.repo.deleteEnhancedRole.mockResolvedValue(false)
    const res = await DELETE_role_by_id(mkReq(), { params: { id: 'sys' } })
    expect(statusOf(res)).toBe(400); expect((await bodyOf(res)).error.code).toBe('DELETE_FAILED')
    boundary.repo.deleteEnhancedRole.mockRejectedValue(new Error('x'))
    expect((await bodyOf(await DELETE_role_by_id(mkReq(), { params: { id: 'r1' } }))).error.code).toBe('DELETE_ROLE_ERROR')
  })
})

describe('permissions + assign/remove + user context', () => {
  it('GET_permissions 正常带 count；抛错 500 FETCH_PERMISSIONS_ERROR', async () => {
    boundary.repo.getPermissions.mockResolvedValue([{ id: 'p1' }])
    expect((await bodyOf(await GET_permissions(mkReq()))).meta.count).toBe(1)
    boundary.repo.getPermissions.mockRejectedValue(new Error('x'))
    expect((await bodyOf(await GET_permissions(mkReq()))).error.code).toBe('FETCH_PERMISSIONS_ERROR')
  })
  it('POST_permissions 完整：priority/isDeny 默认 0/false，其余透传', async () => {
    boundary.repo.createPermission.mockResolvedValue({ id: 'p9' })
    await POST_permissions(mkReq({ name: 'n', resourceType: 'task', action: 'read' }))
    expect(boundary.repo.createPermission.mock.calls[0][0]).toMatchObject(
      { name: 'n', resourceType: 'task', action: 'read', priority: 0, isDeny: false })
    expect(boundary.calls).toEqual([{ resource: 'system', action: 'manage' }])
  })
  it('POST_permissions 缺任一必填 → 400；isDeny=true/priority=7 透传', async () => {
    for (const body of [{ name: 'n' }, { name: 'n', resourceType: 't' }, { resourceType: 't', action: 'r' }]) {
      expect(statusOf(await POST_permissions(mkReq(body)))).toBe(400)
    }
    expect(boundary.repo.createPermission).not.toHaveBeenCalled()
    boundary.repo.createPermission.mockResolvedValue({ id: 'p' })
    await POST_permissions(mkReq({ name: 'n', resourceType: 't', action: 'r', priority: 7, isDeny: true, scope: 'own' }))
    expect(boundary.repo.createPermission.mock.calls[0][0]).toMatchObject({ priority: 7, isDeny: true, scope: 'own' })
  })
  it('POST_permissions 抛非 Error → 500 默认文案', async () => {
    boundary.repo.createPermission.mockRejectedValue(42)
    const b = await bodyOf(await POST_permissions(mkReq({ name: 'n', resourceType: 't', action: 'r' })))
    expect(b.error).toMatchObject({ code: 'CREATE_PERMISSION_ERROR', message: 'Failed to create permission' })
  })
  it('assign-role：expiresAt 转 Date、tenantId 透传、USER/MANAGE', async () => {
    boundary.repo.assignRoleToUser.mockResolvedValue(undefined)
    const b = await bodyOf(await POST_assign_role(mkReq({ userId: 'u1', roleId: 'r1', tenantId: 't1', expiresAt: '2030-01-01T00:00:00Z' })))
    expect(b.success).toBe(true)
    const [uid, rid, op, tenant, exp] = boundary.repo.assignRoleToUser.mock.calls[0]
    expect([uid, rid, op, tenant]).toEqual(['u1', 'r1', 'op_1', 't1']); expect(exp).toBeInstanceOf(Date)
    expect(boundary.calls).toEqual([{ resource: 'user', action: 'manage' }])
  })
  it('assign-role：无 expiresAt → undefined；缺 userId/roleId → 400 不调 repo；抛错 500', async () => {
    boundary.repo.assignRoleToUser.mockResolvedValue(undefined)
    await POST_assign_role(mkReq({ userId: 'u1', roleId: 'r1' }))
    expect(boundary.repo.assignRoleToUser.mock.calls[0][4]).toBeUndefined()
    expect(boundary.repo.assignRoleToUser.mock.calls[0][3]).toBeUndefined()
    expect(statusOf(await POST_assign_role(mkReq({ userId: 'u1' })))).toBe(400)
    boundary.repo.assignRoleToUser.mockRejectedValue(new Error('fk'))
    const b = await bodyOf(await POST_assign_role(mkReq({ userId: 'u', roleId: 'r' })))
    expect(b.error).toMatchObject({ code: 'ASSIGN_ROLE_ERROR', message: 'fk' })
  })
  it('remove-role：三参调用、USER/MANAGE；缺参 400；抛错 500 REMOVE_ROLE_ERROR', async () => {
    boundary.repo.removeRoleFromUser.mockResolvedValue(undefined)
    await POST_remove_role(mkReq({ userId: 'u1', roleId: 'r1' }))
    expect(boundary.repo.removeRoleFromUser).toHaveBeenCalledWith('u1', 'r1', 'op_1')
    expect(statusOf(await POST_remove_role(mkReq({ roleId: 'r1' })))).toBe(400)
    boundary.repo.removeRoleFromUser.mockRejectedValue(new Error('x'))
    const b = await bodyOf(await POST_remove_role(mkReq({ userId: 'u', roleId: 'r' })))
    expect(b.error.code).toBe('REMOVE_ROLE_ERROR')
  })
  it('GET_user_permissions：正常 data；null → 404 NOT_FOUND；抛错 → 500；USER/READ', async () => {
    boundary.repo.getUserPermissionContextV2.mockResolvedValue({ userId: 'u1', roles: [] })
    expect((await bodyOf(await GET_user_permissions(mkReq(), { params: { id: 'u1' } }))).data.userId).toBe('u1')
    boundary.repo.getUserPermissionContextV2.mockResolvedValue(null)
    const res = await GET_user_permissions(mkReq(), { params: { id: 'no' } })
    expect(statusOf(res)).toBe(404); expect((await bodyOf(res)).error.code).toBe('NOT_FOUND')
    boundary.repo.getUserPermissionContextV2.mockRejectedValue(new Error('x'))
    expect((await bodyOf(await GET_user_permissions(mkReq(), { params: { id: 'u1' } }))).error.code).toBe('FETCH_USER_PERMISSIONS_ERROR')
    expect(boundary.calls[0]).toEqual({ resource: 'user', action: 'read' })
  })
})
