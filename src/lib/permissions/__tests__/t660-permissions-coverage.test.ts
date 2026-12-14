/**
 * T660 权限覆盖补齐：RBAC 越权边界 + v2 继承模式/审计开关
 * 真实引用 rbac.ts / v2/inheritance.ts / v2/audit.ts；仅 mock DB 边界。
 */
import { describe, it, expect, vi } from 'vitest'

const dbMock = vi.hoisted(() => ({
  exec: vi.fn(),
  prepare: vi.fn(() => ({ run: vi.fn(), all: vi.fn(() => []), get: vi.fn(() => ({ total: 0 })) })),
  beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ getDatabaseAsync: vi.fn(async () => dbMock) }))
vi.mock('../../db', () => ({ getDatabaseAsync: vi.fn(async () => dbMock) }))

import {
  Permission, Role, DEFAULT_ROLE_DEFINITIONS, getRoleDefinition, getAllRoleDefinitions,
  getPermissionsForRoles, hasRolePermission, hasPermission, hasAnyPermission, hasAllPermissions,
  hasRole, hasAnyRole, hasAllRoles, isAdmin, isManagerOrAdmin, isMemberOrHigher, isGuest,
  parsePermission, matchesPermissionPattern, getPermissionsForResource, getPermissionsForAction,
  createPermissionContext,
} from '../rbac'
import { InheritanceManager, createInheritanceManager, defaultInheritanceManager } from '../v2/inheritance'
import { AuditLogManager, createAuditLogManager, defaultAuditLogManager } from '../v2/audit'
import { PermissionChangeType, ActionType, ResourceType } from '../v2/types'
import type { FineGrainedPermission } from '../v2/types'
import * as permIndex from '../index'

const role = (id: string, permissions: string[], inheritsFrom: string[] = [], policies?: string[]) =>
  ({ id, name: id, permissions, inheritsFrom, policies, inheritanceDepth: 0, isSystem: false, level: 0, createdAt: new Date(), updatedAt: new Date() } as any)

describe('T660 RBAC 角色越权边界', () => {
  it('GUEST 无任何权限且为系统角色', () => {
    const g = getRoleDefinition(Role.GUEST)!
    expect(g.permissions).toEqual([]); expect(g.isSystem).toBe(true)
    expect(hasRolePermission(Role.GUEST, Permission.USER_READ)).toBe(false)
  })
  it('权限单调链 GUEST ⊆ VIEWER ⊆ MEMBER ⊆ MANAGER ⊆ ADMIN', () => {
    const chain = [Role.GUEST, Role.VIEWER, Role.MEMBER, Role.MANAGER, Role.ADMIN].map(r => new Set(getRoleDefinition(r)!.permissions))
    for (let i = 0; i + 1 < chain.length; i++) for (const p of chain[i]) expect(chain[i + 1].has(p)).toBe(true)
  })
  it('VIEWER 只能读：无 create/update/delete/manage/execute 动作权限', () => {
    for (const p of getRoleDefinition(Role.VIEWER)!.permissions) {
      const action = p.split(':')[1]
      expect(['read', 'view']).toContain(action)
    }
    expect(hasRolePermission(Role.VIEWER, Permission.WALLET_TRANSFER)).toBe(false)
    expect(hasRolePermission(Role.VIEWER, Permission.SYSTEM_MANAGE)).toBe(false)
  })
  it('MEMBER 不得删用户/管系统/转账，但可执行任务与 agent', () => {
    expect(hasRolePermission(Role.MEMBER, Permission.USER_DELETE)).toBe(false)
    expect(hasRolePermission(Role.MEMBER, Permission.USER_CREATE)).toBe(false)
    expect(hasRolePermission(Role.MEMBER, Permission.SYSTEM_MANAGE)).toBe(false)
    expect(hasRolePermission(Role.MEMBER, Permission.WALLET_TRANSFER)).toBe(false)
    expect(hasRolePermission(Role.MEMBER, Permission.TASK_CREATE)).toBe(true)
    expect(hasRolePermission(Role.MEMBER, Permission.AGENT_EXECUTE)).toBe(true)
  })
  it('MANAGER 不得删用户/转账/管钱包，但可审批', () => {
    expect(hasRolePermission(Role.MANAGER, Permission.USER_DELETE)).toBe(false)
    expect(hasRolePermission(Role.MANAGER, Permission.USER_MANAGE_ROLE)).toBe(false)
    expect(hasRolePermission(Role.MANAGER, Permission.WALLET_MANAGE)).toBe(false)
    expect(hasRolePermission(Role.MANAGER, Permission.APPROVAL_APPROVE)).toBe(true)
    expect(hasRolePermission(Role.MANAGER, Permission.APPROVAL_REJECT)).toBe(true)
  })
  it('ADMIN 拥有全部 Permission 枚举', () => {
    const admin = new Set(getRoleDefinition(Role.ADMIN)!.permissions)
    for (const p of Object.values(Permission)) expect(admin.has(p)).toBe(true)
  })
  it('getAllRoleDefinitions 含 5 角色且 id 与键一致、无重复权限', () => {
    const all = getAllRoleDefinitions()
    expect(all).toHaveLength(5)
    expect(new Set(all.map(r => r.id)).size).toBe(5)
    for (const r of all) expect(r.permissions.length).toBe(new Set(r.permissions).size)
  })
  it('DEFAULT_ROLE_DEFINITIONS 与 getRoleDefinition 一致', () => {
    for (const r of Object.values(Role)) expect(getRoleDefinition(r)).toBe(DEFAULT_ROLE_DEFINITIONS[r])
  })
  it('未知角色权限并集为空且不抛错', () => {
    expect(getPermissionsForRoles(['nope' as Role])).toEqual([])
    expect(getPermissionsForRoles([])).toEqual([])
    expect(hasRolePermission('nope' as Role, Permission.USER_READ)).toBe(false)
  })
  it('多角色并集去重：VIEWER+ADMIN == ADMIN 全集', () => {
    const union = getPermissionsForRoles([Role.VIEWER, Role.ADMIN])
    expect(new Set(union).size).toBe(union.length)
    expect(new Set(union)).toEqual(new Set(getRoleDefinition(Role.ADMIN)!.permissions))
  })
})

describe('T660 RBAC 上下文判定边界', () => {
  it('hasAllPermissions 空需求恒真且无 missing/reason', () => {
    const ctx = createPermissionContext('u1', [Role.GUEST])
    expect(hasAllPermissions(ctx, [])).toEqual({ allowed: true })
  })
  it('hasAllPermissions 报出全部缺失项与可读 reason', () => {
    const ctx = createPermissionContext('u1', [Role.VIEWER])
    const res = hasAllPermissions(ctx, [Permission.USER_READ, Permission.USER_DELETE, Permission.SYSTEM_MANAGE])
    expect(res.allowed).toBe(false)
    expect(res.missingPermissions).toEqual([Permission.USER_DELETE, Permission.SYSTEM_MANAGE])
    expect(res.reason).toContain(Permission.USER_DELETE)
  })
  it('hasAnyPermission 空列表为 false，命中任一为 true', () => {
    const ctx = createPermissionContext('u1', [Role.MEMBER])
    expect(hasAnyPermission(ctx, [])).toBe(false)
    expect(hasAnyPermission(ctx, [Permission.USER_DELETE, Permission.TASK_READ])).toBe(true)
    expect(hasAnyPermission(ctx, [Permission.USER_DELETE])).toBe(false)
  })
  it('hasAllRoles 空列表真空成立，hasAnyRole 空列表为 false', () => {
    const ctx = createPermissionContext('u1', [Role.MEMBER])
    expect(hasAllRoles(ctx, [])).toBe(true)
    expect(hasAnyRole(ctx, [])).toBe(false)
    expect(hasAllRoles(ctx, [Role.MEMBER, Role.ADMIN])).toBe(false)
  })
  it('isMemberOrHigher 不授予 VIEWER/GUEST，isManagerOrAdmin 不授予 MEMBER', () => {
    const mk = (r: Role) => createPermissionContext('u', [r])
    expect(isMemberOrHigher(mk(Role.VIEWER))).toBe(false)
    expect(isMemberOrHigher(mk(Role.GUEST))).toBe(false)
    expect(isMemberOrHigher(mk(Role.MEMBER))).toBe(true)
    expect(isManagerOrAdmin(mk(Role.MEMBER))).toBe(false)
    expect(isManagerOrAdmin(mk(Role.MANAGER))).toBe(true)
    expect(isAdmin(mk(Role.ADMIN))).toBe(true); expect(isGuest(mk(Role.GUEST))).toBe(true); expect(isGuest(mk(Role.ADMIN))).toBe(false)
  })
  it('自定义字符串权限可被 hasPermission 命中但不污染角色权限', () => {
    const ctx = { userId: 'u', roles: [Role.VIEWER], permissions: [], customPermissions: ['billing:refund'] }
    expect(hasPermission(ctx as any, 'billing:refund')).toBe(true)
    expect(hasPermission(ctx as any, 'billing:charge')).toBe(false)
  })
  it('createPermissionContext 未知角色保留 roles 但权限为空', () => {
    const ctx = createPermissionContext('u9', ['superuser' as Role])
    expect(ctx.userId).toBe('u9'); expect(ctx.roles).toEqual(['superuser']); expect(ctx.permissions).toEqual([])
  })
  it('createPermissionContext 透传 customPermissions', () => {
    const ctx = createPermissionContext('u', [Role.MEMBER], [Permission.WALLET_TRANSFER])
    expect(ctx.customPermissions).toEqual([Permission.WALLET_TRANSFER])
    expect(hasPermission(ctx, Permission.WALLET_TRANSFER)).toBe(true)
  })
})

describe('T660 权限字符串解析/匹配/按资源动作筛选', () => {
  it('parsePermission 多段权限只取前两段（user:manage:role → user/manage）', () => {
    expect(parsePermission(Permission.USER_MANAGE_ROLE)).toEqual({ resource: 'user', action: 'manage' })
    expect(parsePermission(Permission.TEAM_ADD_MEMBER)).toEqual({ resource: 'team', action: 'add' })
  })
  it('通配匹配：*:* 全通，user:* 与 *:read 各自一维通配', () => {
    expect(matchesPermissionPattern(Permission.USER_DELETE, '*:*')).toBe(true)
    expect(matchesPermissionPattern(Permission.USER_DELETE, 'user:*')).toBe(true)
    expect(matchesPermissionPattern(Permission.USER_DELETE, '*:delete')).toBe(true)
    expect(matchesPermissionPattern(Permission.TASK_READ, 'user:*')).toBe(false)
    expect(matchesPermissionPattern(Permission.TASK_READ, '*:delete')).toBe(false)
    expect(matchesPermissionPattern(Permission.TASK_READ, 'task:read')).toBe(true)
  })
  it('getPermissionsForResource 只返回该资源前缀，未知资源为空', () => {
    const wallet = getPermissionsForResource('wallet')
    expect(wallet).toEqual(expect.arrayContaining([Permission.WALLET_READ, Permission.WALLET_MANAGE, Permission.WALLET_TRANSFER]))
    expect(wallet.every(p => p.startsWith('wallet:'))).toBe(true)
    expect(getPermissionsForResource('nonexistent')).toEqual([])
  })
  it('getPermissionsForAction(delete) 不含 read 类权限且非空', () => {
    const dels = getPermissionsForAction('delete')
    expect(dels.length).toBeGreaterThan(0)
    expect(dels.every(p => p.endsWith(':delete'))).toBe(true)
    expect(dels).toContain(Permission.USER_DELETE)
    expect(dels).not.toContain(Permission.USER_READ)
  })
  it('index.ts 导出面非空（真实引用生产导出）', () => {
    expect(Object.keys(permIndex).length).toBeGreaterThan(0)
  })
})

describe('T660 v2 InheritanceManager 模式与图算法', () => {
  // 构造 FineGrainedPermission Map：显式标注 Map<string, FineGrainedPermission>，
  // 避免 map() 推导成 Map<{}, any> 导致 computeRolePermissions 参数不匹配。
  const perms = (): Map<string, FineGrainedPermission> =>
    new Map(
      (['p1', 'p2', 'p3'] as const).map(id => [
        id,
        { id, name: id, resourceType: ResourceType.TASK, action: ActionType.READ } satisfies FineGrainedPermission,
      ])
    )

  it('extend 模式：子角色权限与父角色并集', async () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'parent', 'extend')
    const roles = new Map([['child', role('child', ['p1'], ['parent'])], ['parent', role('parent', ['p2'])]])
    expect([...await m.computeRolePermissions('child', roles, perms())].sort()).toEqual(['p1', 'p2'])
  })
  it('restrict 模式：只保留与父共同权限', async () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'parent', 'restrict')
    const roles = new Map([['child', role('child', ['p1', 'p2'], ['parent'])], ['parent', role('parent', ['p2', 'p3'])]])
    expect([...await m.computeRolePermissions('child', roles, perms())]).toEqual(['p2'])
  })
  it('override 模式：完全以父权限替换子权限', async () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'parent', 'override')
    const roles = new Map([['child', role('child', ['p1'], ['parent'])], ['parent', role('parent', ['p3'])]])
    expect([...await m.computeRolePermissions('child', roles, perms())]).toEqual(['p3'])
  })
  it('未在图登记模式时默认 extend（仅靠 inheritsFrom 字段）', async () => {
    const m = new InheritanceManager()
    const roles = new Map([['child', role('child', ['p1'], ['parent'])], ['parent', role('parent', ['p2'])]])
    expect([...await m.computeRolePermissions('child', roles, perms())].sort()).toEqual(['p1', 'p2'])
  })
  it('removeInheritance 后模式回退默认且父链断开', async () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'parent', 'restrict'); m.removeInheritance('child', 'parent')
    expect(m.getAllParentRoles('child')).toEqual([])
    const roles = new Map([['child', role('child', ['p1'], ['parent'])], ['parent', role('parent', ['p2'])]])
    // 图已无 restrict 记录 → extend 并集
    expect([...await m.computeRolePermissions('child', roles, perms())].sort()).toEqual(['p1', 'p2'])
  })
  it('模式变更清除缓存：同实例先 extend 后改 restrict 结果随之变化', async () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'parent', 'extend')
    const roles = new Map([['child', role('child', ['p1'], ['parent'])], ['parent', role('parent', ['p2'])]])
    expect([...await m.computeRolePermissions('child', roles, perms())].sort()).toEqual(['p1', 'p2'])
    m.addInheritance('child', 'parent', 'restrict')
    expect([...await m.computeRolePermissions('child', roles, perms())]).toEqual([])
  })
  it('策略附加权限按 metadata.policyId 并入', async () => {
    const m = new InheritanceManager()
    const ps = perms(); ps.set('p9', { id: 'p9', name: 'x', resourceType: ResourceType.TASK, action: ActionType.READ, metadata: { policyId: 'pol1' } })
    const roles = new Map([['r1', role('r1', ['p1'], [], ['pol1'])]])
    expect([...await m.computeRolePermissions('r1', roles, ps)].sort()).toEqual(['p1', 'p9'])
  })
  it('未知角色计算权限为空集；超深 depth 直接抛错', async () => {
    const m = new InheritanceManager()
    expect([...await m.computeRolePermissions('ghost', new Map(), perms())]).toEqual([])
    await expect(m.computeRolePermissions('ghost', new Map(), perms(), 11)).rejects.toThrow(/Maximum inheritance depth/)
  })
  it('父子双向查询与传递性：getAllParentRoles/getAllChildRoles/isInheritedFrom', () => {
    const m = new InheritanceManager(); m.addInheritance('a', 'b'); m.addInheritance('b', 'c')
    expect(new Set(m.getAllParentRoles('a'))).toEqual(new Set(['b', 'c']))
    expect(new Set(m.getAllChildRoles('c'))).toEqual(new Set(['a', 'b']))
    expect(m.isInheritedFrom('a', 'c')).toBe(true)
    expect(m.isInheritedFrom('a', 'a')).toBe(false)
    expect(m.isInheritedFrom('c', 'a')).toBe(false)
  })
  it('循环继承被拒绝抛错', () => {
    const m = new InheritanceManager(); m.addInheritance('a', 'b')
    expect(() => m.addInheritance('b', 'a')).toThrow(/Circular inheritance/)
  })
  it('getAllParentRoles 超过 maxDepth 抛错', () => {
    const m = new InheritanceManager({ maxDepth: 2 })
    m.addInheritance('a', 'b'); m.addInheritance('b', 'c'); m.addInheritance('c', 'd')
    expect(() => m.getAllParentRoles('a')).toThrow(/Maximum inheritance depth/)
  })
  it('继承路径与深度：链 a→b→c 路径与深度正确，叶子路径为自身单点', () => {
    const m = new InheritanceManager(); m.addInheritance('a', 'b'); m.addInheritance('b', 'c')
    expect(m.getInheritancePath('a')).toEqual([['a', 'b', 'c']])
    expect(m.getInheritancePath('c')).toEqual([['c']])
    expect(m.getInheritanceDepth('a')).toBe(2)
    expect(m.getInheritanceDepth('c')).toBe(0)
  })
  it('getInheritanceStats 空管理器全零、非空统计关系数与涉及角色数', () => {
    expect(new InheritanceManager().getInheritanceStats()).toEqual({ totalRoles: 0, totalInheritanceRelations: 0, maxDepth: 0, avgDepth: 0, rolesWithInheritance: 0 })
    const m = new InheritanceManager(); m.addInheritance('a', 'b'); m.addInheritance('b', 'c')
    const s = m.getInheritanceStats()
    expect(s.totalRoles).toBe(2); expect(s.totalInheritanceRelations).toBe(2); expect(s.maxDepth).toBe(2)
  })
  it('validateInheritance 检出不存在的父角色，完整图则 valid', () => {
    const m = new InheritanceManager(); m.addInheritance('child', 'ghost')
    const bad = m.validateInheritance(new Map([['child', role('child', [])]]))
    expect(bad.valid).toBe(false); expect(bad.errors.some(e => e.includes('ghost'))).toBe(true)
    const m2 = new InheritanceManager(); m2.addInheritance('child', 'parent')
    const ok = m2.validateInheritance(new Map([['child', role('child', [])], ['parent', role('parent', [])]]))
    expect(ok.valid).toBe(true); expect(ok.errors).toEqual([])
  })
  it('reset 清空图；工厂每次返回独立实例，默认单例存在', () => {
    const m = createInheritanceManager(); m.addInheritance('a', 'b'); m.reset()
    expect(m.getAllParentRoles('a')).toEqual([]); expect(m.getInheritanceStats().totalRoles).toBe(0)
    expect(createInheritanceManager()).not.toBe(m)
    expect(defaultInheritanceManager).toBeInstanceOf(InheritanceManager)
  })
})

describe('T660 v2 AuditLogManager 开关语义（不落 DB 路径）', () => {
  const change = () => ({ changeType: PermissionChangeType.ROLE_ASSIGNED, operatorId: 'op1', operatorRole: 'admin', targetType: 'user' as const, targetId: 'u1' })
  it('enabled=false 时 logChange 静默跳过且不抛错', async () => {
    const m = new AuditLogManager({ enabled: false })
    await expect(m.logChange(change() as any)).resolves.toBeUndefined()
  })
  it('logPermissionChecks=false（默认）时 logCheck 跳过', async () => {
    const m = new AuditLogManager()
    const req = { user: { userId: 'u1', roles: ['member'] }, resource: { resourceType: ResourceType.TASK, resourceId: 't1', attributes: {} }, action: ActionType.READ } as any
    const res = { allowed: true, source: 'direct', evaluationTimeMs: 1 } as any
    await expect(m.logCheck(req, res)).resolves.toBeUndefined()
  })
  it('空队列 flush/close 不落 DB、不抛错', async () => {
    const m = createAuditLogManager({ enabled: false })
    await expect(m.flush()).resolves.toBeUndefined()
    await expect(m.close()).resolves.toBeUndefined()
  })
  it('工厂返回独立实例且默认单例为 AuditLogManager', () => {
    expect(createAuditLogManager()).toBeInstanceOf(AuditLogManager)
    expect(createAuditLogManager()).not.toBe(defaultAuditLogManager)
    expect(defaultAuditLogManager).toBeInstanceOf(AuditLogManager)
  })
})
