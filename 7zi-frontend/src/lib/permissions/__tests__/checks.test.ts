/**
 * 权限检查函数 + 中间件/装饰器 — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/index.ts`（生产代码零改动）。
 *
 * 覆盖：
 * - hasPermission / hasAnyPermission / hasAllPermissions
 * - canAccessResource / canExecuteAction
 * - getUserMaxLevel / hasRoleLevel
 * - PermissionDeniedError / createPermissionMiddleware
 * - RequirePermission / RequireAnyPermission / RequireAllPermissions / RequireRoleLevel
 * - createUserWithRoles / parsePermission / buildPermission / getPermissionDescription / isValidPermission
 *
 * 契约以真实实现为准：所有权检查对非所有者一律拒绝、所有权失败时 missingPermissions 为空数组、
 * 未知角色返回 undefined / 空权限数组等怪癖如实断言。
 */

import { describe, it, expect } from 'vitest'
import {
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  canAccessResource,
  canExecuteAction,
  getUserMaxLevel,
  hasRoleLevel,
  createUserWithRoles,
  parsePermission,
  buildPermission,
  getPermissionDescription,
  isValidPermission,
  createPermissionMiddleware,
  RequirePermission,
  RequireAnyPermission,
  RequireAllPermissions,
  RequireRoleLevel,
  PermissionDeniedError,
  permissionManager,
} from '../index'
import { ActionType, ResourceType, type Permission, type RoleDefinition, type UserWithRoles } from '../types'
import { UserRole, type User } from '../../auth'

// ── fixtures ────────────────────────────────────────────────────────────────

const baseUser: User = {
  id: 'u-1',
  username: 'tester',
  email: 'tester@example.com',
  role: UserRole.USER,
  permissions: [],
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

function makeUser(roles: RoleDefinition[], userId = 'u-1'): UserWithRoles {
  return {
    ...baseUser,
    id: userId,
    roleIds: roles.map(r => r.id),
    roles,
  }
}

const adminRole: RoleDefinition = {
  id: 'admin_like',
  name: '类管理员',
  description: '拥有 user:read 与 user:create',
  permissions: ['user:read', 'user:create'],
  isSystem: false,
  level: 50,
}

const viewerRole: RoleDefinition = {
  id: 'viewer',
  name: '只读',
  description: '只有 user:read',
  permissions: ['user:read'],
  isSystem: false,
  level: 10,
}

const emptyRole: RoleDefinition = {
  id: 'nobody',
  name: '无权限',
  description: '没有任何权限',
  permissions: [],
  isSystem: false,
  level: 0,
}

// ── hasPermission ──────────────────────────────────────────────────────────

describe('hasPermission', () => {
  it('角色列表中任一角色含该权限即返回 true', () => {
    const user = makeUser([adminRole, viewerRole])
    expect(hasPermission(user, 'user:read')).toBe(true)
    expect(hasPermission(user, 'user:create')).toBe(true)
  })

  it('所有角色都不含该权限时返回 false', () => {
    expect(hasPermission(makeUser([viewerRole]), 'user:delete')).toBe(false)
  })

  it('角色列表为空时返回 false', () => {
    expect(hasPermission(makeUser([]), 'user:read')).toBe(false)
  })

  it('空字符串权限不会被误判为存在', () => {
    expect(hasPermission(makeUser([adminRole]), '')).toBe(false)
  })
})

// ── hasAnyPermission / hasAllPermissions ──────────────────────────────────

describe('hasAnyPermission / hasAllPermissions', () => {
  it('hasAnyPermission：命中任一即 true', () => {
    const user = makeUser([viewerRole])
    expect(hasAnyPermission(user, ['user:delete', 'user:read'])).toBe(true)
  })

  it('hasAnyPermission：全不命中返回 false', () => {
    expect(hasAnyPermission(makeUser([viewerRole]), ['user:delete', 'user:update'])).toBe(false)
  })

  it('hasAnyPermission：空数组返回 false（some 的空集语义）', () => {
    expect(hasAnyPermission(makeUser([adminRole]), [])).toBe(false)
  })

  it('hasAllPermissions：全部命中返回 true', () => {
    const user = makeUser([adminRole, viewerRole])
    expect(hasAllPermissions(user, ['user:read', 'user:create'])).toBe(true)
  })

  it('hasAllPermissions：缺一个即 false', () => {
    const user = makeUser([viewerRole])
    expect(hasAllPermissions(user, ['user:read', 'user:create'])).toBe(false)
  })

  it('hasAllPermissions：空数组返回 true（every 的空集语义）', () => {
    expect(hasAllPermissions(makeUser([viewerRole]), [])).toBe(true)
  })
})

// ── canAccessResource ──────────────────────────────────────────────────────

describe('canAccessResource', () => {
  it('权限满足且是资源属主时允许', () => {
    const user = makeUser([adminRole])
    const result = canAccessResource(user, ResourceType.USER, ActionType.READ, {
      userId: 'u-1',
      resourceOwnerId: 'u-1',
    })

    expect(result.allowed).toBe(true)
    expect(result.requiredPermissions).toEqual(['user:read'])
    expect(result.missingPermissions).toEqual([])
  })

  it('权限不满足时拒绝，并给出缺失权限', () => {
    const result = canAccessResource(makeUser([viewerRole]), ResourceType.USER, ActionType.DELETE, {
      userId: 'u-1',
    })

    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('User does not have required permission')
    expect(result.requiredPermissions).toEqual(['user:delete'])
    expect(result.missingPermissions).toEqual(['user:delete'])
  })

  it('权限满足但不是属主时拒绝（missingPermissions 为空数组）', () => {
    const result = canAccessResource(makeUser([adminRole]), ResourceType.USER, ActionType.READ, {
      userId: 'u-1',
      resourceOwnerId: 'u-2',
    })

    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('User is not the resource owner')
    expect(result.missingPermissions).toEqual([])
  })

  it('上下文未提供 resourceOwnerId 时不做属主校验', () => {
    const result = canAccessResource(makeUser([adminRole]), ResourceType.USER, ActionType.READ, {
      userId: 'u-1',
    })
    expect(result.allowed).toBe(true)
  })
})

// ── canExecuteAction ───────────────────────────────────────────────────────

describe('canExecuteAction', () => {
  it('有权限时允许', () => {
    const result = canExecuteAction(makeUser([adminRole]), ResourceType.USER, ActionType.CREATE)
    expect(result.allowed).toBe(true)
    expect(result.requiredPermissions).toEqual(['user:create'])
    expect(result.missingPermissions).toEqual([])
  })

  it('无权限时拒绝，reason 中带出所需权限', () => {
    const result = canExecuteAction(makeUser([viewerRole]), ResourceType.USER, ActionType.CREATE)
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('User does not have permission user:create')
    expect(result.missingPermissions).toEqual(['user:create'])
  })

  it('未知 action 拼出的权限串不会被命中', () => {
    const result = canExecuteAction(makeUser([adminRole]), ResourceType.USER, 'fly' as ActionType)
    expect(result.allowed).toBe(false)
  })
})

// ── getUserMaxLevel / hasRoleLevel ─────────────────────────────────────────

describe('getUserMaxLevel / hasRoleLevel', () => {
  it('返回所有角色中的最高等级', () => {
    expect(getUserMaxLevel(makeUser([adminRole, viewerRole]))).toBe(50)
  })

  it('无角色时等级为 0', () => {
    expect(getUserMaxLevel(makeUser([]))).toBe(0)
  })

  it('hasRoleLevel：等级高于等于门槛返回 true', () => {
    expect(hasRoleLevel(makeUser([adminRole]), 50)).toBe(true)
    expect(hasRoleLevel(makeUser([adminRole]), 40)).toBe(true)
  })

  it('hasRoleLevel：等级低于门槛返回 false', () => {
    expect(hasRoleLevel(makeUser([viewerRole]), 50)).toBe(false)
  })

  it('hasRoleLevel：无角色且门槛为 0 时返回 true', () => {
    expect(hasRoleLevel(makeUser([]), 0)).toBe(true)
  })
})

// ── PermissionDeniedError ──────────────────────────────────────────────────

describe('PermissionDeniedError', () => {
  it('携带 required/missing 权限并默认消息为 Permission denied', () => {
    const err = new PermissionDeniedError(['user:create'], ['user:create'])
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('PermissionDeniedError')
    expect(err.message).toBe('Permission denied')
    expect(err.requiredPermissions).toEqual(['user:create'])
    expect(err.missingPermissions).toEqual(['user:create'])
  })

  it('自定义消息生效', () => {
    const err = new PermissionDeniedError([], [], '自定义原因')
    expect(err.message).toBe('自定义原因')
  })
})

// ── createPermissionMiddleware ─────────────────────────────────────────────

describe('createPermissionMiddleware', () => {
  it('权限足够时调用 next 并透传返回值', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.CREATE,
    })
    const next = vi.fn().mockResolvedValue('ok')

    const result = await middleware({ user: makeUser([adminRole]) }, next)

    expect(result).toBe('ok')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('权限不足时抛出 PermissionDeniedError 且不调用 next', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
    })
    const next = vi.fn()

    await expect(middleware({ user: makeUser([viewerRole]) }, next)).rejects.toBeInstanceOf(
      PermissionDeniedError
    )
    expect(next).not.toHaveBeenCalled()
  })

  it('allowPublic 为 true 时跳过检查直接放行', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
      allowPublic: true,
    })
    const next = vi.fn().mockResolvedValue('public')

    const result = await middleware({ user: makeUser([emptyRole]) }, next)

    expect(result).toBe('public')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('next 抛错时错误向外传播', async () => {
    const middleware = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.READ,
    })
    const next = vi.fn().mockRejectedValue(new Error('boom'))

    await expect(middleware({ user: makeUser([adminRole]) }, next)).rejects.toThrow('boom')
  })
})

// ── 装饰器 ─────────────────────────────────────────────────────────────────

/** 把装饰器工厂应用到对象方法上，返回包装后的方法 */
function applyDecorator(
  decorator: (
    target: unknown,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) => PropertyDescriptor,
  impl: (...args: unknown[]) => unknown
): (...args: unknown[]) => Promise<unknown> {
  const descriptor: PropertyDescriptor = { value: impl, writable: true, configurable: true }
  decorator({}, 'method', descriptor)
  return descriptor.value as (...args: unknown[]) => Promise<unknown>
}

describe('RequirePermission 装饰器', () => {
  it('权限足够时原方法被调用', async () => {
    // 装饰器把全部 args 原样透传给原方法：args[0] 是 ctx，args[1] 是业务参数
    const fn = applyDecorator(
      RequirePermission(ResourceType.USER, ActionType.CREATE),
      function (this: unknown, ...args: unknown[]) {
        return `called:${args[1]}`
      }
    )

    await expect(fn({ user: makeUser([adminRole]) }, 'ctx')).resolves.toBe('called:ctx')
  })

  it('权限不足时抛 PermissionDeniedError', async () => {
    const fn = applyDecorator(
      RequirePermission(ResourceType.USER, ActionType.DELETE),
      function () {
        return 'never'
      }
    )

    await expect(fn({ user: makeUser([viewerRole]) })).rejects.toBeInstanceOf(PermissionDeniedError)
  })

  it('allowPublic 时跳过权限检查', async () => {
    const fn = applyDecorator(
      RequirePermission(ResourceType.USER, ActionType.DELETE, { allowPublic: true }),
      function () {
        return 'public'
      }
    )

    await expect(fn({ user: makeUser([emptyRole]) })).resolves.toBe('public')
  })
})

describe('RequireAnyPermission 装饰器', () => {
  it('命中任一权限即放行', async () => {
    const fn = applyDecorator(
      RequireAnyPermission([
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
        { resourceType: ResourceType.USER, action: ActionType.READ },
      ]),
      function () {
        return 'ok'
      }
    )

    await expect(fn({ user: makeUser([viewerRole]) })).resolves.toBe('ok')
  })

  it('全不命中时抛错，required 汇总所有需求', async () => {
    const fn = applyDecorator(
      RequireAnyPermission([
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
        { resourceType: ResourceType.TEAM, action: ActionType.DELETE },
      ]),
      function () {
        return 'never'
      }
    )

    await expect(fn({ user: makeUser([viewerRole]) })).rejects.toThrow(
      'User does not have any of the required permissions'
    )

    try {
      await fn({ user: makeUser([viewerRole]) })
    } catch (e) {
      const err = e as PermissionDeniedError
      expect(err.requiredPermissions).toEqual(['user:delete', 'team:delete'])
      expect(err.missingPermissions).toEqual(['user:delete', 'team:delete'])
    }
  })

  it('需求列表为空时一律拒绝', async () => {
    const fn = applyDecorator(RequireAnyPermission([]), function () {
      return 'never'
    })
    await expect(fn({ user: makeUser([adminRole]) })).rejects.toBeInstanceOf(PermissionDeniedError)
  })
})

describe('RequireAllPermissions 装饰器', () => {
  it('全部命中时放行', async () => {
    const fn = applyDecorator(
      RequireAllPermissions([
        { resourceType: ResourceType.USER, action: ActionType.READ },
        { resourceType: ResourceType.USER, action: ActionType.CREATE },
      ]),
      function () {
        return 'ok'
      }
    )

    await expect(fn({ user: makeUser([adminRole]) })).resolves.toBe('ok')
  })

  it('缺一个即拒绝，reason 为首个不满足项的原因', async () => {
    const fn = applyDecorator(
      RequireAllPermissions([
        { resourceType: ResourceType.USER, action: ActionType.READ },
        { resourceType: ResourceType.USER, action: ActionType.DELETE },
      ]),
      function () {
        return 'never'
      }
    )

    try {
      await fn({ user: makeUser([viewerRole]) })
      throw new Error('should have thrown')
    } catch (e) {
      const err = e as PermissionDeniedError
      expect(err).toBeInstanceOf(PermissionDeniedError)
      expect(err.requiredPermissions).toEqual(['user:delete'])
      expect(err.missingPermissions).toEqual(['user:delete'])
    }
  })
})

describe('RequireRoleLevel 装饰器', () => {
  it('等级达标时放行', async () => {
    const fn = applyDecorator(RequireRoleLevel(40), function () {
      return 'ok'
    })
    await expect(fn({ user: makeUser([adminRole]) })).resolves.toBe('ok')
  })

  it('等级不足时抛普通 Error，消息含当前等级与门槛', async () => {
    const fn = applyDecorator(RequireRoleLevel(80), function () {
      return 'never'
    })

    await expect(fn({ user: makeUser([viewerRole]) })).rejects.toThrow(
      'User role level (10) is below required level (80)'
    )
    await expect(fn({ user: makeUser([viewerRole]) })).rejects.not.toBeInstanceOf(
      PermissionDeniedError
    )
  })
})

// ── 辅助函数 ───────────────────────────────────────────────────────────────

describe('createUserWithRoles', () => {
  it('按 roleIds 解析出角色并保留原始用户字段', () => {
    const user = createUserWithRoles(baseUser, ['guest', 'admin'])

    expect(user.roleIds).toEqual(['guest', 'admin'])
    expect(user.roles.map(r => r.id)).toEqual(['guest', 'admin'])
    expect(user.id).toBe('u-1')
    expect(user.username).toBe('tester')
  })

  it('未知 roleId 被过滤掉，不抛错', () => {
    const user = createUserWithRoles(baseUser, ['nope', 'guest'])
    expect(user.roles.map(r => r.id)).toEqual(['guest'])
    expect(user.roleIds).toEqual(['nope', 'guest'])
  })

  it('空 roleIds 得到空角色数组', () => {
    const user = createUserWithRoles(baseUser, [])
    expect(user.roles).toEqual([])
  })
})

describe('parsePermission / buildPermission', () => {
  it('parsePermission 拆出资源与操作类型', () => {
    expect(parsePermission('user:create')).toEqual({
      resourceType: ResourceType.USER,
      actionType: ActionType.CREATE,
    })
  })

  it('parsePermission 对畸形串返回 undefined 字段', () => {
    expect(parsePermission('user')).toEqual({
      resourceType: 'user',
      actionType: undefined,
    })
  })

  it('buildPermission 与 parsePermission 互为逆运算', () => {
    const p = buildPermission(ResourceType.TEAM, ActionType.MANAGE)
    expect(p).toBe('team:manage')
    expect(parsePermission(p)).toEqual({
      resourceType: ResourceType.TEAM,
      actionType: ActionType.MANAGE,
    })
  })
})

describe('getPermissionDescription', () => {
  it('系统权限返回其中文描述', () => {
    expect(getPermissionDescription('user:read')).toBe('查看用户信息')
  })

  it('未知权限原样返回', () => {
    expect(getPermissionDescription('custom:nope')).toBe('custom:nope')
    expect(getPermissionDescription('')).toBe('')
  })
})

describe('isValidPermission', () => {
  it('合法的资源:操作组合返回 true', () => {
    expect(isValidPermission('user:read')).toBe(true)
    expect(isValidPermission('project_task:update')).toBe(true)
  })

  it('未知资源类型返回 false', () => {
    expect(isValidPermission('unknown_thing:read')).toBe(false)
  })

  it('未知操作类型返回 false', () => {
    expect(isValidPermission('user:fly')).toBe(false)
  })

  it('缺少冒号或段数过多返回 false', () => {
    expect(isValidPermission('user')).toBe(false)
    expect(isValidPermission('user:read:extra')).toBe(false)
    expect(isValidPermission('')).toBe(false)
  })
})

// ── 全局单例的可用性 ───────────────────────────────────────────────────────

describe('全局 permissionManager 的角色查询', () => {
  it('能取到系统角色 guest', () => {
    expect(permissionManager.getRoleById('guest')?.id).toBe('guest')
    expect(permissionManager.getPermissionsByRole('guest')).toEqual(['project:read'])
  })

  it('类型收窄：Permission 是 string 别名', () => {
    const p: Permission = 'user:read'
    expect(typeof p).toBe('string')
  })
})
