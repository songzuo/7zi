/**
 * T1023 — RBAC 权限系统 直测补齐
 *
 * 被测实现：`src/lib/permissions.ts`（未修改）
 *
 * 覆盖：角色与权限映射（系统角色常量、PermissionManager 增删改查）、
 * 判定函数（hasPermission / hasAny / hasAll / canExecuteAction / canAccessResource）、
 * 等级判定（getUserMaxLevel / hasRoleLevel）、类型守卫（isValidPermission）与
 * 权限字符串工具（parsePermission / buildPermission / getPermissionDescription）、
 * 中间件与装饰器（createPermissionMiddleware / RequirePermission /
 * RequireAnyPermission / RequireAllPermissions / RequireRoleLevel）、
 * 未知角色/未知权限的默认行为。
 *
 * 契约以真实实现为准；实现中的怪癖（如 canAccessResource 所有权检查对非所有者一律拒绝、
 * 所有权失败时 missingPermissions 为空数组、未知角色返回 undefined / 空权限数组、
 * addCustomRole 对不存在权限直接抛错等）如实断言。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  ActionType,
  ADMIN_ROLE,
  DEVELOPER_ROLE,
  GUEST_ROLE,
  PermissionDeniedError,
  PermissionManager,
  Permissions,
  ResourceType,
  SUPER_ADMIN_ROLE,
  SYSTEM_ROLES,
  TEAM_LEADER_ROLE,
  USER_ROLE,
  buildPermission,
  canAccessResource,
  canExecuteAction,
  createPermissionMiddleware,
  createUserWithRoles,
  getPermissionDescription,
  getUserMaxLevel,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  hasRoleLevel,
  isValidPermission,
  parsePermission,
  permissionManager,
  RequireAllPermissions,
  RequireAnyPermission,
  RequirePermission,
  RequireRoleLevel,
  type Permission,
  type PermissionCheckResult,
  type PermissionContext,
  type RoleDefinition,
  type UserWithRoles,
} from '@/lib/permissions'
import { UserRole, type User } from '@/lib/auth'

// ============================================
// Fixtures
// ============================================

const baseUser: User = {
  id: 'u-1',
  username: 'tester',
  email: 'tester@example.com',
  role: UserRole.USER,
  permissions: [],
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

function makeUserWithRoles(roles: RoleDefinition[], userId = 'u-1'): UserWithRoles {
  return {
    ...baseUser,
    id: userId,
    roleIds: roles.map((r) => r.id),
    roles,
  }
}

const customPermission = {
  id: 'custom:read',
  name: '自定义读取',
  description: '自定义权限',
  resourceType: ResourceType.DATA,
  actionType: ActionType.READ,
  isSystem: false,
}

const customRole: RoleDefinition = {
  id: 'custom_role',
  name: '自定义角色',
  description: '测试用',
  permissions: ['custom:read'],
  isSystem: false,
  level: 5,
}

// ============================================
// 角色与权限映射
// ============================================

describe('T1023 系统角色与权限映射', () => {
  it('SYSTEM_ROLES 按等级从高到低排列 6 个系统角色', () => {
    expect(SYSTEM_ROLES.map((r) => r.id)).toEqual([
      'super_admin',
      'admin',
      'team_leader',
      'developer',
      'user',
      'guest',
    ])
    expect(SYSTEM_ROLES.map((r) => r.level)).toEqual([100, 80, 60, 40, 20, 10])
    expect(SYSTEM_ROLES.every((r) => r.isSystem)).toBe(true)
  })

  it('SUPER_ADMIN_ROLE 拥有全部系统权限', () => {
    expect(SUPER_ADMIN_ROLE.permissions).toContain('user:delete')
    expect(SUPER_ADMIN_ROLE.permissions).toContain('system:config')
    expect(SUPER_ADMIN_ROLE.permissions).toContain('mcp:execute')
    // 实现中共 19 条系统权限（SUPER_ADMIN_ROLE 与 SYSTEM_PERMISSIONS 数量一致）
    expect(SUPER_ADMIN_ROLE.permissions).toHaveLength(19)
  })

  it('ADMIN_ROLE 不含 system:config 与 user:delete', () => {
    expect(ADMIN_ROLE.permissions).not.toContain('system:config')
    expect(ADMIN_ROLE.permissions).not.toContain('user:delete')
    expect(ADMIN_ROLE.permissions).toContain('user:list')
  })

  it('TEAM_LEADER_ROLE / DEVELOPER_ROLE / USER_ROLE / GUEST_ROLE 的权限集合符合实现', () => {
    expect(TEAM_LEADER_ROLE.permissions).toContain('team:manage')
    expect(TEAM_LEADER_ROLE.permissions).not.toContain('project:read')

    expect(DEVELOPER_ROLE.permissions).toEqual(['project:read', 'data:export', 'mcp:execute'])

    expect(USER_ROLE.permissions).toEqual(['user:read', 'project:read', 'team:read'])

    expect(GUEST_ROLE.permissions).toEqual(['project:read'])
  })

  it('Permissions 常量与系统权限 id 一致', () => {
    expect(Permissions.USER_READ).toBe('user:read')
    expect(Permissions.SYSTEM_CONFIG).toBe('system:config')
    expect(Permissions.MCP_EXECUTE).toBe('mcp:execute')
  })
})

describe('T1023 PermissionManager', () => {
  let manager: PermissionManager

  beforeEach(() => {
    manager = new PermissionManager()
  })

  it('getAllPermissions 初始包含 19 条系统权限', () => {
    const all = manager.getAllPermissions()

    expect(all).toHaveLength(19)
    expect(all.every((p) => p.isSystem)).toBe(true)
    expect(all.map((p) => p.id)).toContain('user:read')
  })

  it('getAllRoles 初始等于 SYSTEM_ROLES', () => {
    expect(manager.getAllRoles()).toEqual(SYSTEM_ROLES)
  })

  it('getRoleById 命中系统角色，未知 id 返回 undefined', () => {
    expect(manager.getRoleById('admin')).toBe(ADMIN_ROLE)
    expect(manager.getRoleById('nope')).toBeUndefined()
  })

  it('getPermissionsByRole 对未知角色返回空数组', () => {
    expect(manager.getPermissionsByRole('nope')).toEqual([])
    expect(manager.getPermissionsByRole('guest')).toEqual(['project:read'])
  })

  it('addCustomPermission 添加成功且重复添加返回 false', () => {
    expect(manager.addCustomPermission(customPermission)).toBe(true)
    expect(manager.getAllPermissions()).toHaveLength(20)

    expect(manager.addCustomPermission(customPermission)).toBe(false)
    expect(manager.getAllPermissions()).toHaveLength(20)
  })

  it('addCustomPermission 拒绝 isSystem=true 的权限并抛错', () => {
    expect(() =>
      manager.addCustomPermission({ ...customPermission, id: 'x:y', isSystem: true })
    ).toThrow('Cannot add system permission as custom')
  })

  it('addCustomRole 添加成功，且要求全部权限都已存在', () => {
    expect(manager.addCustomPermission(customPermission)).toBe(true)
    expect(manager.addCustomRole(customRole)).toBe(true)
    expect(manager.getRoleById('custom_role')).toEqual(customRole)
  })

  it('addCustomRole 对不存在的权限抛错', () => {
    expect(() => manager.addCustomRole(customRole)).toThrow('Some permissions do not exist')
    expect(manager.getRoleById('custom_role')).toBeUndefined()
  })

  it('addCustomRole 拒绝 isSystem=true 的角色并抛错', () => {
    expect(() => manager.addCustomRole({ ...customRole, isSystem: true })).toThrow(
      'Cannot add system role as custom'
    )
  })

  it('addCustomRole 拒绝与系统角色同 id 的角色（返回 false）', () => {
    expect(manager.addCustomRole({ ...customRole, id: 'admin' })).toBe(false)
  })

  it('addCustomRole 重复添加同一自定义角色返回 false', () => {
    manager.addCustomPermission(customPermission)
    expect(manager.addCustomRole(customRole)).toBe(true)
    expect(manager.addCustomRole(customRole)).toBe(false)
  })

  it('updateCustomRole 更新字段；未知角色返回 false', () => {
    manager.addCustomPermission(customPermission)
    manager.addCustomRole(customRole)

    expect(manager.updateCustomRole('custom_role', { level: 9 })).toBe(true)
    expect(manager.getRoleById('custom_role')?.level).toBe(9)

    expect(manager.updateCustomRole('nope', { level: 1 })).toBe(false)
  })

  it('updateCustomRole 传入不存在的权限时抛错', () => {
    manager.addCustomPermission(customPermission)
    manager.addCustomRole(customRole)

    expect(() =>
      manager.updateCustomRole('custom_role', { permissions: ['missing:perm'] })
    ).toThrow('Some permissions do not exist')
  })

  it('updateCustomRole 无法修改系统角色（系统角色不在 customRoles 中）', () => {
    expect(manager.updateCustomRole('admin', { level: 1 })).toBe(false)
    expect(ADMIN_ROLE.level).toBe(80)
  })

  it('deleteCustomRole / deleteCustomPermission 返回是否删除成功', () => {
    manager.addCustomPermission(customPermission)
    manager.addCustomRole(customRole)

    expect(manager.deleteCustomRole('custom_role')).toBe(true)
    expect(manager.deleteCustomRole('custom_role')).toBe(false)

    expect(manager.deleteCustomPermission('custom:read')).toBe(true)
    expect(manager.deleteCustomPermission('custom:read')).toBe(false)
  })

  it('全局 permissionManager 单例可读取系统角色', () => {
    expect(permissionManager.getRoleById('super_admin')).toBe(SUPER_ADMIN_ROLE)
    expect(permissionManager.getAllRoles().length).toBeGreaterThanOrEqual(6)
  })
})

// ============================================
// 判定函数
// ============================================

describe('T1023 权限判定函数', () => {
  const guest = makeUserWithRoles([GUEST_ROLE])
  const admin = makeUserWithRoles([ADMIN_ROLE])

  it('hasPermission 命中角色权限', () => {
    expect(hasPermission(guest, 'project:read')).toBe(true)
    expect(hasPermission(guest, 'project:delete')).toBe(false)
  })

  it('hasPermission 在多角色下取并集', () => {
    const multi = makeUserWithRoles([GUEST_ROLE, USER_ROLE])

    expect(hasPermission(multi, 'project:read')).toBe(true)
    expect(hasPermission(multi, 'user:read')).toBe(true)
    expect(hasPermission(multi, 'user:delete')).toBe(false)
  })

  it('hasAnyPermission 空数组返回 false，非空按任一命中', () => {
    expect(hasAnyPermission(admin, [])).toBe(false)
    expect(hasAnyPermission(guest, ['user:delete', 'project:read'])).toBe(true)
    expect(hasAnyPermission(guest, ['user:delete'])).toBe(false)
  })

  it('hasAllPermissions 空数组返回 true，需全部命中', () => {
    expect(hasAllPermissions(guest, [])).toBe(true)
    expect(hasAllPermissions(guest, ['project:read', 'user:read'])).toBe(false)
    expect(hasAllPermissions(admin, ['user:read', 'user:list'])).toBe(true)
  })

  it('canExecuteAction 按 `${resourceType}:${action}` 拼权限', () => {
    const ok = canExecuteAction(admin, ResourceType.USER, ActionType.LIST)
    expect(ok.allowed).toBe(true)
    expect(ok.requiredPermissions).toEqual(['user:list'])
    expect(ok.missingPermissions).toEqual([])

    const denied = canExecuteAction(guest, ResourceType.USER, ActionType.DELETE)
    expect(denied.allowed).toBe(false)
    expect(denied.reason).toBe('User does not have permission user:delete')
    expect(denied.missingPermissions).toEqual(['user:delete'])
  })

  it('canAccessResource 无所有权上下文时只校验权限', () => {
    const context: PermissionContext = { userId: 'u-1' }

    const ok = canAccessResource(admin, ResourceType.PROJECT, ActionType.CREATE, context)
    expect(ok.allowed).toBe(true)

    const denied = canAccessResource(guest, ResourceType.PROJECT, ActionType.CREATE, context)
    expect(denied.allowed).toBe(false)
    expect(denied.reason).toBe('User does not have required permission')
  })

  it('canAccessResource 对非资源所有者一律拒绝，且 missingPermissions 为空数组', () => {
    const context: PermissionContext = { userId: 'u-1', resourceOwnerId: 'u-2' }

    const result = canAccessResource(admin, ResourceType.PROJECT, ActionType.CREATE, context)

    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('User is not the resource owner')
    expect(result.requiredPermissions).toEqual(['project:create'])
    expect(result.missingPermissions).toEqual([])
  })

  it('canAccessResource 资源所有者本人通过', () => {
    const context: PermissionContext = { userId: 'u-1', resourceOwnerId: 'u-1' }

    expect(
      canAccessResource(admin, ResourceType.PROJECT, ActionType.CREATE, context).allowed
    ).toBe(true)
  })

  it('getUserMaxLevel 无角色返回 0，多角色取最大值', () => {
    expect(getUserMaxLevel(makeUserWithRoles([]))).toBe(0)
    expect(getUserMaxLevel(makeUserWithRoles([GUEST_ROLE, SUPER_ADMIN_ROLE]))).toBe(100)
  })

  it('hasRoleLevel 按最高等级比较', () => {
    const admin = makeUserWithRoles([ADMIN_ROLE])

    expect(hasRoleLevel(admin, 80)).toBe(true)
    expect(hasRoleLevel(admin, 81)).toBe(false)
    expect(hasRoleLevel(makeUserWithRoles([]), 0)).toBe(true)
  })
})

// ============================================
// 类型守卫与工具函数
// ============================================

describe('T1023 权限工具函数与类型守卫', () => {
  it('isValidPermission 接受合法组合', () => {
    expect(isValidPermission('user:read')).toBe(true)
    expect(isValidPermission('team:manage')).toBe(true)
    expect(isValidPermission('mcp_tool:execute')).toBe(true)
  })

  it('isValidPermission 拒绝未知资源、未知操作与多余分段', () => {
    expect(isValidPermission('unknown:read')).toBe(false)
    expect(isValidPermission('user:fly')).toBe(false)
    expect(isValidPermission('userread')).toBe(false)
    expect(isValidPermission('user:read:extra')).toBe(false)
  })

  it('parsePermission 拆分为资源与操作', () => {
    expect(parsePermission('user:read')).toEqual({
      resourceType: ResourceType.USER,
      actionType: ActionType.READ,
    })
  })

  it('parsePermission 对缺段字符串不抛错，缺失段为 undefined（首段照原样返回）', () => {
    const parsed = parsePermission('user')

    expect(parsed.resourceType).toBe('user')
    expect(parsed.actionType).toBeUndefined()
  })

  it('buildPermission 与 parsePermission 互逆', () => {
    const id = buildPermission(ResourceType.TEAM, ActionType.UPDATE)

    expect(id).toBe('team:update')
    expect(parsePermission(id)).toEqual({
      resourceType: ResourceType.TEAM,
      actionType: ActionType.UPDATE,
    })
  })

  it('getPermissionDescription 命中系统权限返回描述，未知权限回退为标识符', () => {
    expect(getPermissionDescription('user:read')).toBe('查看用户信息')
    expect(getPermissionDescription('zzz:yyy')).toBe('zzz:yyy')
  })

  it('createUserWithRoles 过滤未知角色 id，保留 roleIds 原样', () => {
    const user = createUserWithRoles(baseUser, ['admin', 'ghost', 'guest'])

    expect(user.roles.map((r) => r.id)).toEqual(['admin', 'guest'])
    expect(user.roleIds).toEqual(['admin', 'ghost', 'guest'])
    expect(user.id).toBe(baseUser.id)
  })

  it('createUserWithRoles 未知角色全部时 roles 为空数组', () => {
    const user = createUserWithRoles(baseUser, ['ghost'])

    expect(user.roles).toEqual([])
  })
})

// ============================================
// 中间件与装饰器
// ============================================

describe('T1023 权限中间件', () => {
  const admin = makeUserWithRoles([ADMIN_ROLE])
  const guest = makeUserWithRoles([GUEST_ROLE])

  it('有权限时中间件放行并透传 next 的返回值', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.LIST,
    })
    const next = vi.fn().mockResolvedValue('ok')

    const result = await middleware({ user: admin }, next)

    expect(result).toBe('ok')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('无权限时抛 PermissionDeniedError 且不调用 next', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
    })
    const next = vi.fn()

    await expect(middleware({ user: guest }, next)).rejects.toThrow(PermissionDeniedError)
    expect(next).not.toHaveBeenCalled()
  })

  it('allowPublic=true 时直接放行（不校验权限）', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
      allowPublic: true,
    })
    const next = vi.fn().mockResolvedValue('public')

    expect(await middleware({ user: guest }, next)).toBe('public')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('PermissionDeniedError 携带 required / missing 权限与消息', () => {
    const error = new PermissionDeniedError(['user:delete'], ['user:delete'], 'nope')

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('PermissionDeniedError')
    expect(error.requiredPermissions).toEqual(['user:delete'])
    expect(error.missingPermissions).toEqual(['user:delete'])
    expect(error.message).toBe('nope')
  })
})

describe('T1023 权限装饰器', () => {
  const admin = makeUserWithRoles([ADMIN_ROLE])
  const guest = makeUserWithRoles([GUEST_ROLE])

  function buildDescriptor(
    decorator: (
      target: unknown,
      propertyKey: string,
      descriptor: PropertyDescriptor
    ) => PropertyDescriptor,
    original: (...args: unknown[]) => unknown
  ): (...args: unknown[]) => Promise<unknown> {
    const descriptor: PropertyDescriptor = { value: original, writable: true }
    const result = decorator(undefined, 'method', descriptor)
    return result.value as (...args: unknown[]) => Promise<unknown>
  }

  it('RequirePermission 有权限时执行原方法', async () => {
    const original = vi.fn().mockResolvedValue('done')
    const method = buildDescriptor(
      RequirePermission(ResourceType.USER, ActionType.LIST),
      original
    )

    expect(await method({ user: admin })).toBe('done')
    expect(original).toHaveBeenCalledTimes(1)
  })

  it('RequirePermission 无权限时抛 PermissionDeniedError', async () => {
    const original = vi.fn()
    const method = buildDescriptor(
      RequirePermission(ResourceType.USER, ActionType.DELETE),
      original
    )

    await expect(method({ user: guest })).rejects.toThrow(PermissionDeniedError)
    expect(original).not.toHaveBeenCalled()
  })

  it('RequirePermission allowPublic=true 时跳过校验', async () => {
    const original = vi.fn().mockResolvedValue('public')
    const method = buildDescriptor(
      RequirePermission(ResourceType.USER, ActionType.DELETE, { allowPublic: true }),
      original
    )

    expect(await method({ user: guest })).toBe('public')
    expect(original).toHaveBeenCalledTimes(1)
  })

  it('RequireAnyPermission 任一权限满足即放行', async () => {
    const original = vi.fn().mockResolvedValue('any')
    const method = buildDescriptor(
      RequireAnyPermission([
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
        { resourceType: ResourceType.PROJECT, action: ActionType.READ },
      ]),
      original
    )

    expect(await method({ user: guest })).toBe('any')
  })

  it('RequireAnyPermission 全部不满足时抛错并汇总缺失权限', async () => {
    const original = vi.fn()
    const method = buildDescriptor(
      RequireAnyPermission([
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
        { resourceType: ResourceType.PROJECT, action: ActionType.DELETE },
      ]),
      original
    )

    await expect(method({ user: guest })).rejects.toThrow(
      'User does not have any of the required permissions'
    )
    expect(original).not.toHaveBeenCalled()
  })

  it('RequireAllPermissions 需全部满足', async () => {
    const original = vi.fn().mockResolvedValue('all')
    const method = buildDescriptor(
      RequireAllPermissions([
        { resourceType: ResourceType.USER, action: ActionType.READ },
        { resourceType: ResourceType.USER, action: ActionType.LIST },
      ]),
      original
    )

    expect(await method({ user: admin })).toBe('all')
  })

  it('RequireAllPermissions 部分不满足时抛 PermissionDeniedError', async () => {
    const original = vi.fn()
    const method = buildDescriptor(
      RequireAllPermissions([
        { resourceType: ResourceType.USER, action: ActionType.READ },
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
      ]),
      original
    )

    await expect(method({ user: guest })).rejects.toThrow(PermissionDeniedError)
    expect(original).not.toHaveBeenCalled()
  })

  it('RequireRoleLevel 等级不足时抛普通 Error（不是 PermissionDeniedError）', async () => {
    const original = vi.fn()
    const method = buildDescriptor(RequireRoleLevel(80), original)

    await expect(method({ user: guest })).rejects.toThrow(
      'User role level (10) is below required level (80)'
    )
    await expect(method({ user: guest })).rejects.not.toThrow(PermissionDeniedError)
    expect(original).not.toHaveBeenCalled()
  })

  it('RequireRoleLevel 等级足够时执行原方法', async () => {
    const original = vi.fn().mockResolvedValue('level-ok')
    const method = buildDescriptor(RequireRoleLevel(10), original)

    expect(await method({ user: guest })).toBe('level-ok')
  })
})

// ============================================
// 未知角色 / 未知权限的默认行为
// ============================================

describe('T1023 未知角色与未知权限的默认行为', () => {
  it('未知角色在 createUserWithRoles 中被静默丢弃', () => {
    const user = createUserWithRoles(baseUser, ['unknown_role'])

    expect(user.roles).toEqual([])
    expect(hasPermission(user, 'project:read')).toBe(false)
    expect(getUserMaxLevel(user)).toBe(0)
  })

  it('未知角色下 canExecuteAction 一律拒绝', () => {
    const user = createUserWithRoles(baseUser, ['unknown_role'])

    const result: PermissionCheckResult = canExecuteAction(
      user,
      ResourceType.PROJECT,
      ActionType.READ
    )

    expect(result.allowed).toBe(false)
    expect(result.requiredPermissions).toEqual(['project:read'])
    expect(result.missingPermissions).toEqual(['project:read'])
  })

  it('未知权限标识符既不合法也不可解析', () => {
    const unknown: Permission = 'zzz:yyy'

    expect(isValidPermission(unknown)).toBe(false)
    expect(getPermissionDescription(unknown)).toBe('zzz:yyy')
  })

  it('ResourceType 中 USER_PROFILE 等复合资源需完整枚举值才合法', () => {
    expect(isValidPermission('user_profile:read')).toBe(true)
    expect(isValidPermission('userprofile:read')).toBe(false)
  })
})
