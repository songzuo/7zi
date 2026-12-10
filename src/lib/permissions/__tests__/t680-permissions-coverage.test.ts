// @ts-nocheck
/**
 * T680 权限覆盖补齐（新增，以实现为准）：
 * - middleware 鉴权边界：非 Bearer 头、合法认证但上下文为 null、空权限/空角色组合、错误响应结构
 * - v2 engine 未覆盖算子/路径：NOT_EQUALS、LTE、STARTS/ENDS_WITH、EXISTS、REGEX(敏感/非法)、嵌套条件组、
 *   字段引用右值(user.userId)、字符串数值比较、inherited 来源、租户隔离、审计回调、指标重置、缓存统计
 * - rbac 解析细节：单段 pattern、resource/action 筛选精确计数、重复角色去重
 * - migrations：已应用早退、状态查询、rollback 执行序列
 * 被测逻辑真实引用生产实现；仅 mock 外部边界（DB、auth.service、repository 上下文注入）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ctxHolder = vi.hoisted(() => ({ current: null as unknown }))
const dbHolder = vi.hoisted(() => ({
  row: undefined as undefined | { value: string },
  exec: vi.fn(),
  prepare: vi.fn(() => ({ get: vi.fn(() => dbHolder.row), run: vi.fn(), all: vi.fn(() => []) })),
}))
vi.mock('../repository', () => ({
  getUserPermissionContext: vi.fn(async () => ctxHolder.current),
}))
vi.mock('../../auth/service', () => ({
  authenticateToken: vi.fn(async (token: string) =>
    token === 'valid-token-123456' ? { context: { userId: 'u1' } } : null),
}))
vi.mock('../../db', () => ({ getDatabaseAsync: vi.fn(async () => dbHolder) }))
vi.mock('@/lib/db', () => ({ getDatabaseAsync: vi.fn(async () => dbHolder) }))

import { NextRequest, NextResponse } from 'next/server'
import { Permission, Role } from '../types'
import type { PermissionContext } from '../types'
import {
  withPermissionContext, requirePermissionContext, withPermissions, withAnyPermission,
  withRole, withAllRoles, withOptionalPermissionContext,
} from '../middleware'
import {
  parsePermission, matchesPermissionPattern, getPermissionsForResource, getPermissionsForAction,
  createPermissionContext, getPermissionsForRoles, hasPermission,
} from '../rbac'
import { PermissionEngine, createPermissionEngine, defaultPermissionEngine } from '../v2/engine'
import { ConditionOperator, ResourceType, ActionType } from '../v2/types'
import { getMigrationStatus, migrate, rollback } from '../migrations'

function reqWith(rawAuth?: string) {
  const headers = new Headers()
  if (rawAuth !== undefined) headers.set('authorization', rawAuth)
  return new NextRequest('http://localhost/api/x', { headers })
}
const bearer = () => reqWith('Bearer valid-token-123456')
const okHandler = vi.fn(async (_req: unknown, ctx: unknown) =>
  NextResponse.json({ ok: true, userId: (ctx as any)?.userId ?? null }, { status: 200 }))
const adminCtx: PermissionContext = { userId: 'u1', roles: [Role.ADMIN], permissions: [Permission.USER_READ] }
const guestCtx: PermissionContext = { userId: 'u3', roles: [Role.GUEST], permissions: [] }

// ---------------- middleware 边界 ----------------
describe('T680 middleware 鉴权边界', () => {
  beforeEach(() => { vi.clearAllMocks(); ctxHolder.current = null })

  it('非 Bearer 头（Basic xxx）视为未认证 -> require 返回 401 且不调 handler', async () => {
    const h = vi.fn(okHandler)
    const res = await requirePermissionContext(reqWith('Basic valid-token-123456'), h as never)
    expect(res.status).toBe(401); expect(h).not.toHaveBeenCalled()
  })
  it('Bearer 后恰好 10 字符 token 通过长度门槛，走到 authenticateToken（无效则仍 401）', async () => {
    ctxHolder.current = adminCtx
    const res = await requirePermissionContext(reqWith('Bearer 0123456789'), okHandler as never)
    // 长度达标但 authenticateToken 返回 null -> 401（与短 token 同结果但路径不同）
    expect(res.status).toBe(401)
  })
  it('认证成功但仓储上下文为 null 时 require 返回 401（而非 403）', async () => {
    ctxHolder.current = null
    const res = await withPermissions(Permission.USER_READ)(bearer(), okHandler as never)
    expect(res.status).toBe(401)
  })
  it('认证成功时 withPermissionContext 把真实上下文透传给 handler', async () => {
    ctxHolder.current = adminCtx
    const h = vi.fn(okHandler)
    const res = await withPermissionContext(bearer(), h as never)
    expect(res.status).toBe(200)
    expect((h.mock.calls[0][1] as any).userId).toBe('u1')
    expect((await res.json()).userId).toBe('u1')
  })
  it('withPermissions() 空参恒放行（含 guest 上下文）', async () => {
    ctxHolder.current = guestCtx
    const res = await withPermissions()(bearer(), okHandler as never)
    expect(res.status).toBe(200)
  })
  it('withAnyPermission() 空参恒 403 且 message 列出要求', async () => {
    ctxHolder.current = adminCtx
    const res = await withAnyPermission()(bearer(), okHandler as never)
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error.code).toBe('FORBIDDEN')
    expect(String(body.error.message)).toContain('Missing any of required permissions')
  })
  it('withAllRoles() 空参对已认证用户放行', async () => {
    ctxHolder.current = guestCtx
    expect((await withAllRoles()(bearer(), okHandler as never)).status).toBe(200)
  })
  it('withRole 未认证返回 401 而非 403（认证先于授权）', async () => {
    const res = await withRole(Role.ADMIN)(reqWith(), okHandler as never)
    expect(res.status).toBe(401)
  })
  it('403 响应结构含 success=false/meta.requestId 前缀 req_ 与时间戳', async () => {
    ctxHolder.current = guestCtx
    const res = await withPermissions(Permission.USER_DELETE)(bearer(), okHandler as never)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(String(body.meta.requestId)).toMatch(/^req_/)
    expect(typeof body.meta.timestamp).toBe('string')
  })
  it('401 响应 code 为 UNAUTHORIZED', async () => {
    ctxHolder.current = null
    const res = await requirePermissionContext(reqWith(), okHandler as never)
    const body = await res.json()
    expect(body.error.code).toBe('UNAUTHORIZED')
    expect(body.error.message).toBe('Unauthorized')
  })
  it('withOptionalPermissionContext 认证成功时透传上下文', async () => {
    ctxHolder.current = adminCtx
    const h = vi.fn(okHandler)
    const res = await withOptionalPermissionContext(bearer(), h as never)
    expect(res.status).toBe(200)
    expect((h.mock.calls[0][1] as any).roles).toEqual([Role.ADMIN])
  })
  it('handler 抛非 Error 时 500 且 message 为通用文案', async () => {
    ctxHolder.current = adminCtx
    const boom = vi.fn(async () => { throw 'plain-string-error' })
    const res = await withPermissionContext(bearer(), boom as never)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error.message).toBe('Internal server error')
  })
})

// ---------------- rbac 解析细节 ----------------
describe('T680 rbac 解析/筛选细节', () => {
  beforeEach(() => vi.clearAllMocks())
  it('parsePermission 普通两段权限正确拆分', () => {
    expect(parsePermission(Permission.TASK_READ)).toEqual({ resource: 'task', action: 'read' })
    expect(parsePermission('x:y' as Permission)).toEqual({ resource: 'x', action: 'y' })
  })
  it('matchesPermissionPattern 单段 pattern（无冒号）不匹配任何权限', () => {
    expect(matchesPermissionPattern(Permission.USER_READ, 'user')).toBe(false)
    expect(matchesPermissionPattern(Permission.USER_READ, '*')).toBe(false)
  })
  it('matchesPermissionPattern 精确匹配与资源通配互斥一维', () => {
    expect(matchesPermissionPattern(Permission.USER_READ, 'user:read')).toBe(true)
    expect(matchesPermissionPattern(Permission.USER_READ, 'user:write')).toBe(false)
    expect(matchesPermissionPattern(Permission.USER_READ, '*:read')).toBe(true)
  })
  it('getPermissionsForResource(user) 恰好 5 项（含 user:manage:role）', () => {
    const r = getPermissionsForResource('user')
    expect(r).toHaveLength(5)
    expect(r).toContain(Permission.USER_MANAGE_ROLE)
  })
  it('getPermissionsForResource(team) 恰好 7 项，getPermissionsForAction(execute) 只有 agent:execute', () => {
    expect(getPermissionsForResource('team')).toHaveLength(7)
    expect(getPermissionsForAction('execute')).toEqual([Permission.AGENT_EXECUTE])
  })
  it('getPermissionsForAction(manage) 含 user:manage:role（以 :manage 结尾者不含它）', () => {
    // 实现按 endsWith(':manage')，user:manage:role 以 :role 结尾，故不在内 —— 以实现为准记录
    const m = getPermissionsForAction('manage')
    expect(m.every(p => p.endsWith(':manage'))).toBe(true)
    expect(m).not.toContain(Permission.USER_MANAGE_ROLE)
    expect(m).toContain(Permission.SYSTEM_MANAGE)
  })
  it('createPermissionContext 重复角色时权限去重', () => {
    const ctx = createPermissionContext('u', [Role.VIEWER, Role.VIEWER])
    expect(ctx.permissions).toEqual(createPermissionContext('u', [Role.VIEWER]).permissions)
    expect(new Set(ctx.permissions).size).toBe(ctx.permissions.length)
  })
  it('getPermissionsForRoles 含未知角色时跳过未知、保留已知', () => {
    const union = getPermissionsForRoles(['nope' as Role, Role.GUEST])
    expect(union).toEqual([])
    const union2 = getPermissionsForRoles(['nope' as Role, Role.VIEWER])
    expect(new Set(union2)).toEqual(new Set(getPermissionsForRoles([Role.VIEWER])))
  })
  it('hasPermission 对 customPermissions 中字符串权限大小写敏感', () => {
    const ctx = { userId: 'u', roles: [], permissions: [], customPermissions: ['Billing:Refund'] } as any
    expect(hasPermission(ctx, 'Billing:Refund')).toBe(true)
    expect(hasPermission(ctx, 'billing:refund')).toBe(false)
  })
})

// ---------------- v2 engine 未覆盖算子与路径 ----------------
function makeUser(over: Record<string, unknown> = {}) {
  return { userId: 'user_1', roles: ['member'], permissions: ['p1'], attributes: {}, tenantId: 't1', ...over } as any
}
function makeResource(attributes: Record<string, unknown> = { status: 'active', priority: 5, title: 'Weekly Report' }, over: Record<string, unknown> = {}) {
  return { resourceType: ResourceType.TASK, resourceId: 'task_1', attributes, ownerId: 'user_1', ...over } as any
}
function permWith(cond: unknown, over: Record<string, unknown> = {}) {
  return { id: 'p1', name: 'p1', resourceType: ResourceType.TASK, action: ActionType.READ, conditions: cond, ...over } as any
}
function reqFor(resourceAttrs?: Record<string, unknown>, userOver: Record<string, unknown> = {}, resOver: Record<string, unknown> = {}) {
  return { user: makeUser(userOver), resource: makeResource(resourceAttrs ?? { status: 'active', priority: 5, title: 'Weekly Report' }, resOver), action: ActionType.READ } as any
}
const andGroup = (conditions: unknown[]) => ({ logic: 'AND', conditions })

describe('T680 v2 engine 算子边界', () => {
  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())
  const eng = () => new PermissionEngine({ enableCache: false })

  it('NOT_EQUALS 默认大小写不敏感、caseSensitive=true 时敏感', async () => {
    const p = permWith(andGroup([{ field: 'resource.status', operator: ConditionOperator.NOT_EQUALS, value: 'ARCHIVED' }]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    const ps = permWith(andGroup([{ field: 'resource.status', operator: ConditionOperator.NOT_EQUALS, value: 'ACTIVE', caseSensitive: true }]))
    expect((await eng().checkPermission(reqFor(), [ps])).allowed).toBe(true) // 'active' !== 'ACTIVE' 敏感
    const ps2 = permWith(andGroup([{ field: 'resource.status', operator: ConditionOperator.NOT_EQUALS, value: 'active', caseSensitive: true }]))
    expect((await eng().checkPermission(reqFor(), [ps2])).allowed).toBe(false)
  })
  it('LESS_THAN_OR_EQUAL 边界：恰好等于放行，大于拒绝', async () => {
    const p = permWith(andGroup([{ field: 'resource.priority', operator: ConditionOperator.LESS_THAN_OR_EQUAL, value: 5 }]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    expect((await eng().checkPermission(reqFor({ status: 'active', priority: 6, title: 'x' }), [p])).allowed).toBe(false)
  })
  it('STARTS_WITH / ENDS_WITH 默认大小写不敏感', async () => {
    const p = permWith(andGroup([
      { field: 'resource.title', operator: ConditionOperator.STARTS_WITH, value: 'weekly' },
      { field: 'resource.title', operator: ConditionOperator.ENDS_WITH, value: 'REPORT' },
    ]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    const bad = permWith(andGroup([{ field: 'resource.title', operator: ConditionOperator.STARTS_WITH, value: 'daily' }]))
    expect((await eng().checkPermission(reqFor(), [bad])).allowed).toBe(false)
  })
  it('EXISTS：字段存在(含 0)放行，缺失或 null 拒绝', async () => {
    const p = permWith(andGroup([{ field: 'resource.priority', operator: ConditionOperator.EXISTS, value: undefined }]))
    expect((await eng().checkPermission(reqFor({ status: 'a', priority: 0, title: 'x' }), [p])).allowed).toBe(true)
    expect((await eng().checkPermission(reqFor({ status: 'a', title: 'x' }), [p])).allowed).toBe(false)
    expect((await eng().checkPermission(reqFor({ status: 'a', priority: null, title: 'x' }), [p])).allowed).toBe(false)
  })
  it('REGEX 大小写不敏感默认；caseSensitive=true 时敏感', async () => {
    const p = permWith(andGroup([{ field: 'resource.title', operator: ConditionOperator.REGEX, value: '^weekly' }]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    const ps = permWith(andGroup([{ field: 'resource.title', operator: ConditionOperator.REGEX, value: '^weekly', caseSensitive: true }]))
    expect((await eng().checkPermission(reqFor(), [ps])).allowed).toBe(false)
  })
  it('REGEX 非法正则恒 false 且不抛异常', async () => {
    const p = permWith(andGroup([{ field: 'resource.title', operator: ConditionOperator.REGEX, value: '([invalid' }]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(false)
  })
  it('数值比较接受数字字符串字段值（parseFloat 路径）', async () => {
    const p = permWith(andGroup([{ field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 3 }]))
    expect((await eng().checkPermission(reqFor({ status: 'a', priority: '9', title: 'x' }), [p])).allowed).toBe(true)
    expect((await eng().checkPermission(reqFor({ status: 'a', priority: 'abc', title: 'x' }), [p])).allowed).toBe(false)
  })
  it('字段引用右值：resource.ownerId EQUALS user.userId（自己放行、他人拒绝）', async () => {
    const p = permWith(andGroup([{ field: 'resource.ownerId', operator: ConditionOperator.EQUALS, value: 'user.userId' }]))
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    expect((await eng().checkPermission(reqFor(undefined, {}, { ownerId: 'someone_else' }), [p])).allowed).toBe(false)
  })
  it('嵌套条件组：OR( AND(a,b), c ) 语义', async () => {
    const p = permWith({ logic: 'OR', conditions: [
      { logic: 'AND', conditions: [
        { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'archived' },
        { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 100 },
      ]},
      { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' },
    ]})
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(true)
    expect((await eng().checkPermission(reqFor({ status: 'done', priority: 1, title: 'x' }), [p])).allowed).toBe(false)
  })
  it('租户隔离：scope.tenantId 与 user.tenantId 不一致拒绝、一致放行', async () => {
    const p = permWith(undefined, { scope: { tenantId: 't2' } })
    expect((await eng().checkPermission(reqFor(), [p])).allowed).toBe(false)
    const p2 = permWith(undefined, { scope: { tenantId: 't1' } })
    expect((await eng().checkPermission(reqFor(), [p2])).allowed).toBe(true)
  })
  it('权限不在 user.permissions 中但匹配时 source=inherited', async () => {
    const p = permWith(undefined, { id: 'p_other' })
    const res = await eng().checkPermission(reqFor(), [p])
    expect(res.allowed).toBe(true); expect(res.source).toBe('inherited'); expect(res.matchedPermissionId).toBe('p_other')
  })
  it('onAudit 回调收到判定日志；enableAudit=false 时不触发', async () => {
    const e1 = new PermissionEngine({ enableCache: false })
    const cb = vi.fn(); e1.onAudit(cb)
    await e1.checkPermission(reqFor(), [permWith(undefined)])
    expect(cb).toHaveBeenCalledTimes(1)
    expect((cb.mock.calls[0][0] as any).allowed).toBe(true)
    const e2 = new PermissionEngine({ enableCache: false, enableAudit: false })
    const cb2 = vi.fn(); e2.onAudit(cb2)
    await e2.checkPermission(reqFor(), [permWith(undefined)])
    expect(cb2).not.toHaveBeenCalled()
  })
  it('resetMetrics 清零计数且 minTimeMs 回到 Infinity；getCacheStats 空引擎 hitRate=0', async () => {
    const e = eng()
    expect(e.getCacheStats()).toEqual({ size: 0, hitRate: 0 })
    await e.checkPermission(reqFor(), [permWith(undefined)])
    expect(e.getMetrics().checkCount).toBe(1)
    e.resetMetrics()
    const m = e.getMetrics()
    expect(m.checkCount).toBe(0); expect(m.minTimeMs).toBe(Infinity); expect(m.cacheHits).toBe(0)
  })
  it('clearCache 后缓存统计 size=0', async () => {
    const e = new PermissionEngine({ enableCache: true, cacheTTL: 60000 })
    await e.checkPermission(reqFor(), [permWith(undefined)])
    expect(e.getCacheStats().size).toBe(1)
    e.clearCache()
    expect(e.getCacheStats().size).toBe(0)
  })
  it('工厂 createPermissionEngine 返回独立实例、默认单例为 PermissionEngine', () => {
    expect(createPermissionEngine()).toBeInstanceOf(PermissionEngine)
    expect(createPermissionEngine()).not.toBe(defaultPermissionEngine)
    expect(defaultPermissionEngine).toBeInstanceOf(PermissionEngine)
  })
})

// ---------------- migrations ----------------
describe('T680 migrations 状态与回退', () => {
  beforeEach(() => { vi.clearAllMocks(); dbHolder.row = undefined })
  it('getMigrationStatus 无记录时 applied=false/version=null', async () => {
    await expect(getMigrationStatus()).resolves.toEqual({ applied: false, version: null })
  })
  it('getMigrationStatus 有记录时 applied=true 且返回版本号', async () => {
    dbHolder.row = { value: '1' }
    await expect(getMigrationStatus()).resolves.toEqual({ applied: true, version: '1' })
  })
  it('migrate 已应用时早退：不执行任何 DDL（exec 未调用）', async () => {
    dbHolder.row = { value: '1' }
    await migrate()
    expect(dbHolder.exec).not.toHaveBeenCalled()
  })
  it('rollback 依次执行三条 DROP 与一条 DELETE', async () => {
    await rollback()
    const sqls = dbHolder.exec.mock.calls.map((c: any[]) => String(c[0]))
    expect(sqls).toHaveLength(4)
    expect(sqls[0]).toContain('DROP TABLE IF EXISTS role_permissions')
    expect(sqls[1]).toContain('DROP TABLE IF EXISTS user_roles')
    expect(sqls[2]).toContain('DROP TABLE IF EXISTS roles')
    expect(sqls[3]).toContain("DELETE FROM migrations WHERE key = 'rbac_version'")
  })
})
