/**
 * T554 新增覆盖（permissions 域，此前零覆盖）：
 * - middleware.ts：无 Authorization -> 401；handler 抛错 -> 500；
 *   withPermissions/withAnyPermission/withRole/withAnyRole/withAllRoles/
 *   withPermissionOrRole/withPermissionAndRole 的放行与 403 路径
 *   （通过 mock repository.getUserPermissionContext 注入上下文，auth.service 边界 mock）
 * - v2/engine.ts：deny 优先于 allow、过期生效时间、IN/NOT_IN/CONTAINS(case-insensitive)、
 *   属性过滤器、AND/OR 条件组、未知操作符、缓存失效（属性变化不串味）
 * 被测逻辑真实引用生产实现；仅 mock 外部边界（DB 仓储、auth 服务、日志）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// --- 外部边界 mock（在 import 被测模块前声明）--------------------------
const ctxHolder: { current: unknown } = { current: null }
vi.mock('../repository', () => ({
  getUserPermissionContext: vi.fn(async () => ctxHolder.current),
}))
vi.mock('../../auth/service', () => ({
  authenticateToken: vi.fn(async (token: string) =>
    token === 'valid-token-123456'
      ? { context: { userId: 'u1' }, user: { id: 'u1' } }
      : null,
  ),
}))

import { Permission, Role } from '../types'
import type { PermissionContext } from '../types'
import {
  withPermissionContext,
  requirePermissionContext,
  withPermissions,
  withAnyPermission,
  withRole,
  withAnyRole,
  withAllRoles,
  withAdmin,
  withManagerOrAdmin,
  withMemberOrHigher,
  withPermissionOrRole,
  withPermissionAndRole,
  withOptionalPermissionContext,
} from '../middleware'
import { NextRequest } from 'next/server'

function reqWith(token?: string) {
  const headers = new Headers()
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`)
  return new NextRequest('http://localhost/api/x', { headers })
}

const adminCtx: PermissionContext = {
  userId: 'u1',
  roles: [Role.ADMIN],
  permissions: [Permission.USER_READ, Permission.TASK_READ],
}
const memberCtx: PermissionContext = {
  userId: 'u2',
  roles: [Role.MEMBER],
  permissions: [Permission.TASK_READ],
}
const guestCtx: PermissionContext = {
  userId: 'u3',
  roles: [Role.GUEST],
  permissions: [],
}

const okHandler = vi.fn(async (req: unknown, ctx: unknown) => {
  const { NextResponse } = await import('next/server')
  return NextResponse.json({ ok: true, userId: (ctx as any)?.userId ?? null }, { status: 200 })
})

describe('permissions middleware（未认证/异常路径）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ctxHolder.current = null
  })

  it('无 Authorization 头时 requirePermissionContext 返回 401 且不调 handler', async () => {
    const handler = vi.fn(okHandler)
    const res = await requirePermissionContext(reqWith(), handler as never)
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('Bearer 后 token 过短(<10)视为未认证 -> 401', async () => {
    ctxHolder.current = adminCtx
    const res = await requirePermissionContext(reqWith('short'), okHandler as never)
    expect(res.status).toBe(401)
  })

  it('token 无效(authenticateToken 返回 null) -> 401', async () => {
    ctxHolder.current = adminCtx
    const res = await requirePermissionContext(reqWith('invalid-token-xyz'), okHandler as never)
    expect(res.status).toBe(401)
  })

  it('withPermissionContext 无 context 时把 null 传给 handler 且不报错', async () => {
    const handler = vi.fn(okHandler)
    const res = await withPermissionContext(reqWith(), handler as never)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][1]).toBeNull()
  })

  it('handler 抛错时 withPermissionContext 返回 500', async () => {
    ctxHolder.current = adminCtx
    const boom = vi.fn(async () => {
      throw new Error('handler boom')
    })
    const res = await withPermissionContext(reqWith('valid-token-123456'), boom as never)
    expect(res.status).toBe(500)
    const body = (await res.json()) as any
    expect(body.success).toBe(false)
    expect(body.error.code).toBe('INTERNAL_ERROR')
  })

  it('withOptionalPermissionContext 无认证时放行（context=null）', async () => {
    const res = await withOptionalPermissionContext(reqWith(), okHandler as never)
    expect(res.status).toBe(200)
  })
})

describe('permissions middleware（授权通过/403）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('withPermissions：全部权限齐备放行，缺一返回 403 且 reason 含缺失权限', async () => {
    ctxHolder.current = adminCtx
    const good = await withPermissions(Permission.USER_READ, Permission.TASK_READ)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(good.status).toBe(200)

    const bad = await withPermissions(Permission.USER_READ, Permission.USER_DELETE)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(bad.status).toBe(403)
    const body = (await bad.json()) as any
    expect(String(body.error.message)).toContain(Permission.USER_DELETE)
  })

  it('withAnyPermission：任一命中放行，全不命中 403', async () => {
    ctxHolder.current = memberCtx
    const ok = await withAnyPermission(Permission.USER_CREATE, Permission.TASK_READ)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(ok.status).toBe(200)
    const no = await withAnyPermission(Permission.USER_CREATE, Permission.USER_DELETE)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(no.status).toBe(403)
  })

  it('customPermissions 也算命中（hasPermission 自定义路径）', async () => {
    ctxHolder.current = {
      userId: 'u9',
      roles: [Role.GUEST],
      permissions: [],
      customPermissions: [Permission.SETTINGS_READ],
    } as PermissionContext
    const res = await withPermissions(Permission.SETTINGS_READ)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(res.status).toBe(200)
  })

  it('withRole / withAnyRole / withAllRoles 三态', async () => {
    ctxHolder.current = adminCtx
    expect((await withRole(Role.ADMIN)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(200)
    expect((await withRole(Role.MANAGER)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
    expect((await withAnyRole(Role.MANAGER, Role.ADMIN)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(200)
    expect((await withAnyRole(Role.MANAGER, Role.MEMBER)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
    expect((await withAllRoles(Role.ADMIN)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(200)
    expect((await withAllRoles(Role.ADMIN, Role.MANAGER)(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
  })

  it('withAdmin / withManagerOrAdmin / withMemberOrHigher 便捷组合', async () => {
    ctxHolder.current = memberCtx
    expect((await withAdmin(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
    expect((await withManagerOrAdmin(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
    expect((await withMemberOrHigher(reqWith('valid-token-123456'), okHandler as never)).status).toBe(200)

    ctxHolder.current = guestCtx
    expect((await withMemberOrHigher(reqWith('valid-token-123456'), okHandler as never)).status).toBe(403)
  })

  it('withPermissionOrRole：有权限无角色放行、有角色无权限放行、两者皆无 403', async () => {
    ctxHolder.current = memberCtx // 有 TASK_READ 无 MANAGER
    expect(
      (await withPermissionOrRole(Permission.TASK_READ, Role.MANAGER)(reqWith('valid-token-123456'), okHandler as never)).status,
    ).toBe(200)
    ctxHolder.current = { userId: 'u4', roles: [Role.MANAGER], permissions: [] } as PermissionContext
    expect(
      (await withPermissionOrRole(Permission.TASK_READ, Role.MANAGER)(reqWith('valid-token-123456'), okHandler as never)).status,
    ).toBe(200)
    ctxHolder.current = guestCtx
    expect(
      (await withPermissionOrRole(Permission.TASK_READ, Role.MANAGER)(reqWith('valid-token-123456'), okHandler as never)).status,
    ).toBe(403)
  })

  it('withPermissionAndRole：缺权限报权限错、缺角色报角色错、齐备放行', async () => {
    ctxHolder.current = { userId: 'u5', roles: [Role.MEMBER], permissions: [] } as PermissionContext
    const noPerm = await withPermissionAndRole(Permission.TASK_READ, Role.MEMBER)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(noPerm.status).toBe(403)
    expect(String(((await noPerm.json()) as any).error.message)).toContain('permission')

    ctxHolder.current = memberCtx // 有权限无 MANAGER 角色
    const noRole = await withPermissionAndRole(Permission.TASK_READ, Role.MANAGER)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(noRole.status).toBe(403)
    expect(String(((await noRole.json()) as any).error.message)).toContain('role')

    ctxHolder.current = { userId: 'u5', roles: [Role.MANAGER], permissions: [Permission.TASK_READ] } as PermissionContext
    const ok = await withPermissionAndRole(Permission.TASK_READ, Role.MANAGER)(
      reqWith('valid-token-123456'),
      okHandler as never,
    )
    expect(ok.status).toBe(200)
  })
})

// ============================================================================
// v2 PermissionEngine 边界
// ============================================================================
import { PermissionEngine } from '../v2/engine'
import { ConditionOperator, ResourceType, ActionType } from '../v2/types'
import type { FineGrainedPermission, PermissionCheckRequest } from '../v2/types'

function makeUser(over: Partial<PermissionCheckRequest['user']> = {}) {
  return {
    userId: 'user_1',
    roles: ['member'],
    permissions: ['p_read'],
    attributes: {},
    tenantId: 't1',
    ...over,
  }
}

function makeResource(over: Partial<PermissionCheckRequest['resource']> = {}) {
  return {
    resourceType: ResourceType.TASK,
    resourceId: 'task_1',
    attributes: { status: 'active', priority: 5 },
    ownerId: 'user_1',
    ...over,
  }
}

function makePerm(over: Partial<FineGrainedPermission> = {}): FineGrainedPermission {
  return {
    id: 'p_read',
    name: 'read',
    resourceType: ResourceType.TASK,
    action: ActionType.READ,
    ...over,
  } as FineGrainedPermission
}

function makeReq(over: Partial<PermissionCheckRequest> = {}): PermissionCheckRequest {
  return {
    user: makeUser(),
    resource: makeResource(),
    action: ActionType.READ,
    ...over,
  }
}

describe('v2 PermissionEngine allow/deny 优先级与边界', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('显式 deny 优先于 direct allow（同资源同动作）', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const allow = makePerm({ id: 'p_read' })
    const deny = makePerm({ id: 'p_deny', isDeny: true })
    const res = await engine.checkPermission(makeReq(), [allow, deny])
    expect(res.allowed).toBe(false)
    expect(res.source).toBe('deny')
    expect(res.matchedPermissionId).toBe('p_deny')
  })

  it('deny 权限条件不满足时不拦截，继续走 direct allow', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const allow = makePerm({ id: 'p_read' })
    const deny = makePerm({
      id: 'p_deny',
      isDeny: true,
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'archived' }],
      },
    })
    const res = await engine.checkPermission(makeReq(), [allow, deny])
    expect(res.allowed).toBe(true)
    expect(res.source).toBe('direct')
  })

  it('effectiveFrom 在未来 / effectiveUntil 在过去的权限均不生效 -> 无匹配 deny', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const future = makePerm({ effectiveFrom: new Date(Date.now() + 3600_000) })
    const past = makePerm({ id: 'p_past', effectiveUntil: new Date(Date.now() - 1000) })
    const res = await engine.checkPermission(makeReq(), [future, past])
    expect(res.allowed).toBe(false)
    expect(res.denyReason).toContain('No matching permission')
  })

  it('effectiveFrom 已过、effectiveUntil 未到时权限生效', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      effectiveFrom: new Date(Date.now() - 1000),
      effectiveUntil: new Date(Date.now() + 3600_000),
    })
    const res = await engine.checkPermission(makeReq(), [perm])
    expect(res.allowed).toBe(true)
  })

  it('IN 操作符：resource.status 在集合内放行、不在集合内拒绝', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: ConditionOperator.IN, value: ['active', 'pending'] }],
      },
    })
    expect((await engine.checkPermission(makeReq(), [perm])).allowed).toBe(true)
    const res = await engine.checkPermission(
      makeReq({ resource: makeResource({ attributes: { status: 'done' } }) }),
      [perm],
    )
    expect(res.allowed).toBe(false)
  })

  it('NOT_IN / GREATER_THAN_OR_EQUAL / LESS_THAN 数值边界（恰好等于）', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.NOT_IN, value: ['banned'] },
          { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN_OR_EQUAL, value: 5 },
          { field: 'resource.priority', operator: ConditionOperator.LESS_THAN, value: 10 },
        ],
      },
    })
    // priority=5 恰好 >=5 放行
    expect((await engine.checkPermission(makeReq(), [perm])).allowed).toBe(true)
    // priority=4 不满足 -> 拒绝
    const low = await engine.checkPermission(
      makeReq({ resource: makeResource({ attributes: { status: 'active', priority: 4 } }) }),
      [perm],
    )
    expect(low.allowed).toBe(false)
    // priority=10 不满足 <10 -> 拒绝
    const hi = await engine.checkPermission(
      makeReq({ resource: makeResource({ attributes: { status: 'active', priority: 10 } }) }),
      [perm],
    )
    expect(hi.allowed).toBe(false)
  })

  it('CONTAINS 默认大小写不敏感、caseSensitive=true 时敏感', async () => {
    const insensitive = new PermissionEngine({ enableCache: false })
    const p1 = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.title', operator: ConditionOperator.CONTAINS, value: 'REPORT' }],
      },
    })
    const res1 = await insensitive.checkPermission(
      makeReq({ resource: makeResource({ attributes: { title: 'weekly report' } }) }),
      [p1],
    )
    expect(res1.allowed).toBe(true)

    const sensitive = new PermissionEngine({ enableCache: false })
    const p2 = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.title', operator: ConditionOperator.CONTAINS, value: 'REPORT', caseSensitive: true },
        ],
      },
    })
    const res2 = await sensitive.checkPermission(
      makeReq({ resource: makeResource({ attributes: { title: 'weekly report' } }) }),
      [p2],
    )
    expect(res2.allowed).toBe(false)
  })

  it('OR 条件组：任一子条件成立即通过；AND 组全部成立才通过', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const orPerm = makePerm({
      conditions: {
        logic: 'OR',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'archived' },
          { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 3 },
        ],
      },
    })
    expect((await engine.checkPermission(makeReq(), [orPerm])).allowed).toBe(true)

    const andPerm = makePerm({
      id: 'p_and',
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'archived' },
          { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 3 },
        ],
      },
    })
    expect(
      (await engine.checkPermission(makeReq({ user: makeUser({ permissions: ['p_and'] }) }), [andPerm])).allowed,
    ).toBe(false)
  })

  it('scope.attributeFilters 不满足时拒绝', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      scope: {
        attributeFilters: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' },
        ],
      } as never,
    })
    expect((await engine.checkPermission(makeReq(), [perm])).allowed).toBe(true)
    const res = await engine.checkPermission(
      makeReq({ resource: makeResource({ attributes: { status: 'done' } }) }),
      [perm],
    )
    expect(res.allowed).toBe(false)
  })

  it('缓存：同一请求第二次命中缓存(cacheHit)；属性变化后缓存键变化不串味', async () => {
    const engine = new PermissionEngine({ enableCache: true, cacheTTL: 60_000 })
    const perm = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' }],
      },
    })
    const first = await engine.checkPermission(makeReq(), [perm])
    expect(first.allowed).toBe(true)
    const second = await engine.checkPermission(makeReq(), [perm])
    expect(second.allowed).toBe(true)
    expect(engine.getMetrics().cacheHits).toBeGreaterThanOrEqual(1)
    // 属性变了 -> 不能复用旧的 allowed
    const changed = await engine.checkPermission(
      makeReq({ resource: makeResource({ attributes: { status: 'done' } }) }),
      [perm],
    )
    expect(changed.allowed).toBe(false)
  })

  it('未知操作符条件恒不成立 -> 拒绝（不抛异常）', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: 'bogus-op' as never, value: 'active' }],
      },
    })
    const res = await engine.checkPermission(makeReq(), [perm])
    expect(res.allowed).toBe(false)
  })

  it('资源 ID 模式不匹配时拒绝（scope.resourceIdPattern）', async () => {
    const engine = new PermissionEngine({ enableCache: false })
    const perm = makePerm({
      scope: { resourceIdPattern: 'task_*' } as never,
    })
    expect((await engine.checkPermission(makeReq(), [perm])).allowed).toBe(true)
    const res = await engine.checkPermission(
      makeReq({ resource: makeResource({ resourceId: 'doc_1' }) }),
      [perm],
    )
    expect(res.allowed).toBe(false)
  })
})
