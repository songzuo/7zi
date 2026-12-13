/**
 * T985：前端 auth feature 补测（7zi-frontend/src/features/auth）
 *
 * 背景：`reports/d2-test-discovery-20261213.md` §5 指出 features/auth 下 4 个文件零测试。
 * 本文件覆盖 lib/auth.ts（凭证校验/权限/会话/令牌/密码强度）与 lib/permissions.ts
 * （RBAC 模型 + PermissionManager + 权限检查函数 + 中间件/装饰器）。
 *
 * 纪律：
 * - 不改任何被测源文件；
 * - 只 mock 外部世界（此处 auth/permissions 均为纯函数，无外部依赖，无需 mock）；
 * - 禁止 sleep，全部用 fake timers；
 * - 断言钉住「当前真实行为」，怪癖如实记录（见 T985_报告.md）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  validateCredentials,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  isSessionExpired,
  isSessionExpiringSoon,
  isValidToken,
  generateToken,
  createSession,
  refreshSession,
  getPasswordStrength,
  canAccessResource,
  getDefaultPermissions,
  createMockUser,
  validateRegistration,
  generateSecurePassword,
  UserRole,
  Permission,
  type User,
  type Session,
} from '../lib/auth'

import {
  PermissionManager,
  SYSTEM_PERMISSIONS,
  SYSTEM_ROLES,
  SUPER_ADMIN_ROLE,
  ADMIN_ROLE,
  TEAM_LEADER_ROLE,
  DEVELOPER_ROLE,
  USER_ROLE,
  GUEST_ROLE,
  permissionManager,
  hasPermission as hasRbacPermission,
  hasAnyPermission as hasAnyRbacPermission,
  hasAllPermissions as hasAllRbacPermission,
  canAccessResource as canAccessRbacResource,
  canExecuteAction,
  getUserMaxLevel,
  hasRoleLevel,
  PermissionDeniedError,
  createPermissionMiddleware,
  RequirePermission,
  RequireAnyPermission,
  RequireAllPermissions,
  RequireRoleLevel,
  createUserWithRoles,
  parsePermission,
  buildPermission,
  getPermissionDescription,
  isValidPermission,
  Permissions,
  ResourceType,
  ActionType,
  type UserWithRoles,
} from '../lib/permissions'

// ==================== lib/auth.ts ====================
describe('T985 · auth · validateCredentials', () => {
  it('合法用户名 + 6 位密码 → valid', () => {
    const r = validateCredentials({ username: 'alice', password: 'secret1' })
    expect(r.valid).toBe(true)
    expect(r.errors).toEqual([])
  })

  it('非法用户名 → 报「用户名或邮箱格式无效」', () => {
    const r = validateCredentials({ username: 'a', password: 'secret1' })
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('用户名或邮箱格式无效')
  })

  it('空密码 → 报「密码不能为空」', () => {
    const r = validateCredentials({ username: 'alice', password: '' })
    expect(r.errors).toContain('密码不能为空')
  })

  it('密码长度 < 6 → 报「密码长度至少为6位」', () => {
    const r = validateCredentials({ username: 'alice', password: '12345' })
    expect(r.errors).toContain('密码长度至少为6位')
  })

  it('用户名与密码同时非法 → 两条错误并存', () => {
    const r = validateCredentials({ username: '', password: '' })
    expect(r.errors).toEqual(['用户名或邮箱格式无效', '密码不能为空'])
  })
})

describe('T985 · auth · 权限检查', () => {
  const user = createMockUser({ role: UserRole.USER, permissions: [Permission.READ] })

  it('hasPermission: 用户拥有该权限 → true', () => {
    expect(hasPermission(user, Permission.READ)).toBe(true)
  })

  it('hasPermission: 用户不含该权限 → false', () => {
    expect(hasPermission(user, Permission.DELETE)).toBe(false)
  })

  it('hasPermission: 管理员对任意权限均返回 true', () => {
    const admin = createMockUser({ role: UserRole.ADMIN, permissions: [] })
    expect(hasPermission(admin, Permission.DELETE)).toBe(true)
    expect(hasPermission(admin, Permission.ADMIN)).toBe(true)
  })

  it('hasAnyPermission: 空数组 → false（every/some 语义）', () => {
    expect(hasAnyPermission(user, [])).toBe(false)
  })

  it('hasAnyPermission: 任一命中 → true', () => {
    expect(hasAnyPermission(user, [Permission.DELETE, Permission.READ])).toBe(true)
  })

  it('hasAllPermissions: 空数组 → true（every 空集语义，怪癖）', () => {
    expect(hasAllPermissions(user, [])).toBe(true)
  })

  it('hasAllPermissions: 全部命中 → true；缺一 → false', () => {
    expect(hasAllPermissions(user, [Permission.READ])).toBe(true)
    expect(hasAllPermissions(user, [Permission.READ, Permission.DELETE])).toBe(false)
  })

  it('hasAllPermissions: 管理员对任意组合均 true', () => {
    const admin = createMockUser({ role: UserRole.ADMIN, permissions: [] })
    expect(hasAllPermissions(admin, [Permission.READ, Permission.DELETE])).toBe(true)
  })
})

describe('T985 · auth · 会话与令牌', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('isSessionExpired: 过期会话 → true', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s: Session = {
      token: 't',
      userId: 'u1',
      expiresAt: new Date('2025-12-31T23:00:00Z'),
      createdAt: new Date('2025-12-31T22:00:00Z'),
    }
    expect(isSessionExpired(s)).toBe(true)
  })

  it('isSessionExpired: 未过期会话 → false', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s: Session = {
      token: 't',
      userId: 'u1',
      expiresAt: new Date('2026-01-01T01:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }
    expect(isSessionExpired(s)).toBe(false)
  })

  it('isSessionExpiringSoon: 5 分钟内到期 → true', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s: Session = {
      token: 't',
      userId: 'u1',
      expiresAt: new Date('2026-01-01T00:03:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }
    expect(isSessionExpiringSoon(s)).toBe(true)
  })

  it('isSessionExpiringSoon: 早已过期 → false（now < expiry 不成立，怪癖）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s: Session = {
      token: 't',
      userId: 'u1',
      expiresAt: new Date('2025-12-31T23:00:00Z'),
      createdAt: new Date('2025-12-31T22:00:00Z'),
    }
    expect(isSessionExpiringSoon(s)).toBe(false)
  })

  it('isSessionExpiringSoon: minutes 参数可自定义窗口', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s: Session = {
      token: 't',
      userId: 'u1',
      expiresAt: new Date('2026-01-01T00:30:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }
    expect(isSessionExpiringSoon(s, 5)).toBe(false)
    expect(isSessionExpiringSoon(s, 60)).toBe(true)
  })

  it('isValidToken: 合法字符 → true；空串 / 含非法字符 → false', () => {
    expect(isValidToken('abc-123_XYZ.9')).toBe(true)
    expect(isValidToken('')).toBe(false)
    expect(isValidToken('has space')).toBe(false)
    expect(isValidToken('bad!char')).toBe(false)
  })

  it('generateToken: 默认长度 32，且只含字母数字', () => {
    const t = generateToken()
    expect(t).toHaveLength(32)
    expect(/^[a-zA-Z0-9]+$/.test(t)).toBe(true)
  })

  it('generateToken: 自定义长度生效；length=0 → 空串', () => {
    expect(generateToken(8)).toHaveLength(8)
    expect(generateToken(0)).toBe('')
  })

  it('generateToken: 两次调用结果不同（随机性）', () => {
    expect(generateToken()).not.toBe(generateToken())
  })

  it('createSession: 默认 60 分钟到期，token 合法', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s = createSession('u1')
    expect(s.userId).toBe('u1')
    expect(s.expiresAt.getTime() - s.createdAt.getTime()).toBe(60 * 60 * 1000)
    expect(isValidToken(s.token)).toBe(true)
  })

  it('createSession: 自定义 expiresInMinutes 生效', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const s = createSession('u1', 5)
    expect(s.expiresAt.getTime() - s.createdAt.getTime()).toBe(5 * 60 * 1000)
  })

  it('refreshSession: 换新 token、顺延到期，但保留 userId/createdAt', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const old = createSession('u1', 10)
    vi.setSystemTime(new Date('2026-01-01T00:05:00Z'))
    const next = refreshSession(old, 20)
    expect(next.token).not.toBe(old.token)
    expect(next.userId).toBe('u1')
    expect(next.createdAt).toBe(old.createdAt)
    // 怪癖：refreshSession 的 expiresAt 以「刷新时刻 now」为基准，
    // 不是以原 createdAt 为基准 → expiresAt - createdAt = 20min + 已过去 5min。
    expect(next.expiresAt.getTime() - Date.now()).toBe(20 * 60 * 1000)
    expect(next.expiresAt.getTime() - next.createdAt.getTime()).toBe(25 * 60 * 1000)
  })
})

describe('T985 · auth · 密码强度与注册校验', () => {
  it('getPasswordStrength: 强密码 → strong 且 score>=5', () => {
    const r = getPasswordStrength('Abcdef12!@#$%')
    expect(r.strength).toBe('strong')
    expect(r.score).toBeGreaterThanOrEqual(5)
    expect(r.feedback).toEqual([])
  })

  it('getPasswordStrength: 弱密码 → weak 且有反馈', () => {
    const r = getPasswordStrength('abc')
    expect(r.strength).toBe('weak')
    expect(r.feedback.length).toBeGreaterThan(0)
    expect(r.feedback).toContain('密码长度至少为8位')
  })

  it('getPasswordStrength: 中等密码 → medium', () => {
    const r = getPasswordStrength('Abcdefgh12')
    expect(r.strength).toBe('medium')
  })

  it('getPasswordStrength: 空串 → weak', () => {
    const r = getPasswordStrength('')
    expect(r.strength).toBe('weak')
    expect(r.score).toBe(0)
  })

  it('validateRegistration: 全部合法 → valid', () => {
    const r = validateRegistration({
      username: 'alice_1',
      email: 'alice@example.com',
      password: 'Abcdef12',
      confirmPassword: 'Abcdef12',
    })
    expect(r.valid).toBe(true)
    expect(r.errors).toEqual([])
  })

  it('validateRegistration: 两次密码不一致 → 报错', () => {
    const r = validateRegistration({
      username: 'alice_1',
      email: 'alice@example.com',
      password: 'Abcdef12',
      confirmPassword: 'Different12',
    })
    expect(r.errors).toContain('两次输入的密码不一致')
  })

  it('validateRegistration: 邮箱非法 → 报错', () => {
    const r = validateRegistration({
      username: 'alice_1',
      email: 'not-an-email',
      password: 'Abcdef12',
      confirmPassword: 'Abcdef12',
    })
    expect(r.errors).toContain('邮箱格式无效')
  })

  it('generateSecurePassword: 长度正确且四类字符齐全', () => {
    const p = generateSecurePassword(20)
    expect(p).toHaveLength(20)
    expect(/[a-z]/.test(p)).toBe(true)
    expect(/[A-Z]/.test(p)).toBe(true)
    expect(/[0-9]/.test(p)).toBe(true)
    expect(/[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/.test(p)).toBe(true)
  })

  it('generateSecurePassword: length < 4 时返回长度仍为 4（怪癖：先拼 4 类字符）', () => {
    const p = generateSecurePassword(2)
    expect(p).toHaveLength(4)
  })

  it('generateSecurePassword: length=0 → 仍返回 4 字符（怪癖）', () => {
    expect(generateSecurePassword(0)).toHaveLength(4)
  })
})

describe('T985 · auth · canAccessResource / getDefaultPermissions / createMockUser', () => {
  it('canAccessResource: 管理员 → true（无需是所有者）', () => {
    const admin = createMockUser({ id: 'admin-1', role: UserRole.ADMIN, permissions: [] })
    expect(canAccessResource(admin, 'other', Permission.DELETE)).toBe(true)
  })

  it('canAccessResource: 有权限但非所有者 → false（怪癖：所有者检查在权限检查之后）', () => {
    const u = createMockUser({ id: 'u1', role: UserRole.USER, permissions: [Permission.READ] })
    expect(canAccessResource(u, 'other', Permission.READ)).toBe(false)
  })

  it('canAccessResource: 有权限且是所有者 → true', () => {
    const u = createMockUser({ id: 'u1', role: UserRole.USER, permissions: [Permission.READ] })
    expect(canAccessResource(u, 'u1', Permission.READ)).toBe(true)
  })

  it('canAccessResource: 访客无 DELETE 权限 → false', () => {
    const g = createMockUser({ id: 'g1', role: UserRole.GUEST, permissions: [Permission.READ] })
    expect(canAccessResource(g, 'g1', Permission.DELETE)).toBe(false)
  })

  it('getDefaultPermissions: admin/user/guest/未知角色', () => {
    expect(getDefaultPermissions(UserRole.ADMIN)).toEqual([
      Permission.READ,
      Permission.WRITE,
      Permission.DELETE,
      Permission.ADMIN,
    ])
    expect(getDefaultPermissions(UserRole.USER)).toEqual([Permission.READ, Permission.WRITE])
    expect(getDefaultPermissions(UserRole.GUEST)).toEqual([Permission.READ])
    expect(getDefaultPermissions('nope' as UserRole)).toEqual([])
  })

  it('createMockUser: 默认值 + overrides 覆盖', () => {
    const u = createMockUser()
    expect(u.id).toBe('user-123')
    expect(u.username).toBe('testuser')
    expect(u.role).toBe(UserRole.USER)
    const u2 = createMockUser({ id: 'x', role: UserRole.ADMIN })
    expect(u2.id).toBe('x')
    expect(u2.role).toBe(UserRole.ADMIN)
  })
})

// ==================== lib/permissions.ts ====================
describe('T985 · rbac · 系统模型', () => {
  it('SYSTEM_PERMISSIONS 非空且每项 id 唯一', () => {
    expect(SYSTEM_PERMISSIONS.length).toBeGreaterThan(0)
    const ids = SYSTEM_PERMISSIONS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('SYSTEM_ROLES 含 6 个系统角色，level 递减', () => {
    expect(SYSTEM_ROLES.map((r) => r.id)).toEqual([
      'super_admin',
      'admin',
      'team_leader',
      'developer',
      'user',
      'guest',
    ])
    expect(SUPER_ADMIN_ROLE.level).toBe(100)
    expect(ADMIN_ROLE.level).toBe(80)
    expect(TEAM_LEADER_ROLE.level).toBe(60)
    expect(DEVELOPER_ROLE.level).toBe(40)
    expect(USER_ROLE.level).toBe(20)
    expect(GUEST_ROLE.level).toBe(10)
  })

  it('超级管理员拥有全部系统权限', () => {
    expect(SUPER_ADMIN_ROLE.permissions).toHaveLength(SYSTEM_PERMISSIONS.length)
  })

  it('系统角色均为 isSystem=true', () => {
    expect(SYSTEM_ROLES.every((r) => r.isSystem)).toBe(true)
  })
})

describe('T985 · rbac · PermissionManager', () => {
  it('addCustomPermission: 非系统权限添加成功；重复 id → false', () => {
    const pm = new PermissionManager()
    const def = {
      id: 'custom:read',
      name: '自定义',
      description: 'x',
      resourceType: ResourceType.DATA,
      actionType: ActionType.READ,
      isSystem: false,
    }
    expect(pm.addCustomPermission(def)).toBe(true)
    expect(pm.addCustomPermission(def)).toBe(false)
    expect(pm.getAllPermissions().some((p) => p.id === 'custom:read')).toBe(true)
  })

  it('addCustomPermission: isSystem=true → 抛错', () => {
    const pm = new PermissionManager()
    expect(() =>
      pm.addCustomPermission({
        id: 'x:y',
        name: 'n',
        description: 'd',
        resourceType: ResourceType.DATA,
        actionType: ActionType.READ,
        isSystem: true,
      })
    ).toThrow('Cannot add system permission as custom')
  })

  it('addCustomRole: 权限全存在 → true；含未知权限 → 抛错', () => {
    const pm = new PermissionManager()
    const ok = pm.addCustomRole({
      id: 'custom_role',
      name: '自定义角色',
      description: 'd',
      permissions: ['user:read'],
      isSystem: false,
      level: 5,
    })
    expect(ok).toBe(true)

    expect(() =>
      pm.addCustomRole({
        id: 'bad_role',
        name: '坏角色',
        description: 'd',
        permissions: ['nope:nope'],
        isSystem: false,
        level: 5,
      })
    ).toThrow('Some permissions do not exist')
  })

  it('addCustomRole: isSystem=true → 抛错；与系统角色 id 冲突 → false', () => {
    const pm = new PermissionManager()
    expect(() =>
      pm.addCustomRole({
        id: 'sys_like',
        name: 'n',
        description: 'd',
        permissions: [],
        isSystem: true,
        level: 1,
      })
    ).toThrow('Cannot add system role as custom')

    expect(
      pm.addCustomRole({
        id: 'admin',
        name: 'dup',
        description: 'd',
        permissions: [],
        isSystem: false,
        level: 1,
      })
    ).toBe(false)
  })

  it('updateCustomRole: 不存在 → false；存在 → 合并更新', () => {
    const pm = new PermissionManager()
    expect(pm.updateCustomRole('nope', { level: 1 })).toBe(false)
    pm.addCustomRole({
      id: 'r1',
      name: 'R1',
      description: 'd',
      permissions: ['user:read'],
      isSystem: false,
      level: 5,
    })
    expect(pm.updateCustomRole('r1', { level: 9 })).toBe(true)
    expect(pm.getRoleById('r1')?.level).toBe(9)
  })

  it('updateCustomRole: 传入不存在权限 → 抛错', () => {
    const pm = new PermissionManager()
    pm.addCustomRole({
      id: 'r1',
      name: 'R1',
      description: 'd',
      permissions: ['user:read'],
      isSystem: false,
      level: 5,
    })
    expect(() => pm.updateCustomRole('r1', { permissions: ['bad:perm'] })).toThrow(
      'Some permissions do not exist'
    )
  })

  it('deleteCustomRole / deleteCustomPermission: 删除存在 → true，不存在 → false', () => {
    const pm = new PermissionManager()
    pm.addCustomRole({
      id: 'r1',
      name: 'R1',
      description: 'd',
      permissions: [],
      isSystem: false,
      level: 5,
    })
    expect(pm.deleteCustomRole('r1')).toBe(true)
    expect(pm.deleteCustomRole('r1')).toBe(false)

    pm.addCustomPermission({
      id: 'c:read',
      name: 'n',
      description: 'd',
      resourceType: ResourceType.DATA,
      actionType: ActionType.READ,
      isSystem: false,
    })
    expect(pm.deleteCustomPermission('c:read')).toBe(true)
    expect(pm.deleteCustomPermission('c:read')).toBe(false)
  })

  it('getRoleById / getPermissionsByRole: 系统角色与未知角色', () => {
    const pm = new PermissionManager()
    expect(pm.getRoleById('admin')?.id).toBe('admin')
    expect(pm.getRoleById('nope')).toBeUndefined()
    expect(pm.getPermissionsByRole('guest')).toEqual(['project:read'])
    expect(pm.getPermissionsByRole('nope')).toEqual([])
  })

  it('模块级 permissionManager 单例可用', () => {
    expect(permissionManager).toBeInstanceOf(PermissionManager)
    expect(permissionManager.getAllRoles().length).toBeGreaterThanOrEqual(SYSTEM_ROLES.length)
  })
})

describe('T985 · rbac · 权限检查函数', () => {
  const userWith = (roleIds: string[]): UserWithRoles =>
    createUserWithRoles(
      {
        id: 'u1',
        username: 'alice',
        email: 'a@b.c',
        role: 'user',
        permissions: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      } as never,
      roleIds
    )

  it('createUserWithRoles: 解析角色并保留 roleIds', () => {
    const u = userWith(['admin', 'nope'])
    expect(u.roles.map((r) => r.id)).toEqual(['admin'])
    expect(u.roleIds).toEqual(['admin', 'nope'])
  })

  it('hasRbacPermission: 超级管理员对任意权限 true；admin 角色不含 user:delete（怪癖）', () => {
    const superAdmin = userWith(['super_admin'])
    expect(hasRbacPermission(superAdmin, 'user:delete')).toBe(true)
    // 怪癖：admin 角色的权限表里没有 user:delete（只有 read/list/update）
    const admin = userWith(['admin'])
    expect(hasRbacPermission(admin, 'user:delete')).toBe(false)
    expect(hasRbacPermission(admin, 'user:read')).toBe(true)
    const guest = userWith(['guest'])
    expect(hasRbacPermission(guest, 'user:delete')).toBe(false)
    expect(hasRbacPermission(guest, 'project:read')).toBe(true)
  })

  it('hasAnyRbacPermission / hasAllRbacPermission', () => {
    const guest = userWith(['guest'])
    expect(hasAnyRbacPermission(guest, ['user:read', 'project:read'])).toBe(true)
    expect(hasAllRbacPermission(guest, ['user:read', 'project:read'])).toBe(false)
  })

  it('canAccessRbacResource: 无权限 → allowed=false 且 missing 非空', () => {
    const guest = userWith(['guest'])
    const r = canAccessRbacResource(guest, ResourceType.USER, ActionType.DELETE, {
      userId: 'u1',
    })
    expect(r.allowed).toBe(false)
    expect(r.missingPermissions).toEqual(['user:delete'])
    expect(r.reason).toBeTruthy()
  })

  it('canAccessRbacResource: 有权限但非所有者 → allowed=false（怪癖：所有权检查硬拦截）', () => {
    const admin = userWith(['admin'])
    const r = canAccessRbacResource(admin, ResourceType.USER, ActionType.READ, {
      userId: 'u1',
      resourceOwnerId: 'someone-else',
    })
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe('User is not the resource owner')
  })

  it('canAccessRbacResource: 有权限且是所有者 → allowed=true', () => {
    const admin = userWith(['admin'])
    const r = canAccessRbacResource(admin, ResourceType.USER, ActionType.READ, {
      userId: 'u1',
      resourceOwnerId: 'u1',
    })
    expect(r.allowed).toBe(true)
  })

  it('canExecuteAction: 允许 / 拒绝两条路径', () => {
    const admin = userWith(['admin'])
    expect(canExecuteAction(admin, ResourceType.USER, ActionType.READ).allowed).toBe(true)
    const guest = userWith(['guest'])
    const r = canExecuteAction(guest, ResourceType.USER, ActionType.DELETE)
    expect(r.allowed).toBe(false)
    expect(r.reason).toContain('user:delete')
  })

  it('getUserMaxLevel: 无角色 → 0；多角色 → 取最大', () => {
    expect(getUserMaxLevel(userWith([]))).toBe(0)
    expect(getUserMaxLevel(userWith(['guest', 'admin']))).toBe(80)
  })

  it('hasRoleLevel: 等级达标与不达标', () => {
    expect(hasRoleLevel(userWith(['admin']), 80)).toBe(true)
    expect(hasRoleLevel(userWith(['admin']), 81)).toBe(false)
  })
})

describe('T985 · rbac · 中间件与装饰器', () => {
  const ctx = (roleIds: string[]) => ({
    user: createUserWithRoles(
      {
        id: 'u1',
        username: 'alice',
        email: 'a@b.c',
        role: 'user',
        permissions: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      } as never,
      roleIds
    ),
  })

  it('createPermissionMiddleware: 有权限 → 调用 next', async () => {
    const mw = createPermissionMiddleware({ resourceType: ResourceType.USER, action: ActionType.READ })
    const next = vi.fn(async () => 'ok')
    await expect(mw(ctx(['admin']), next)).resolves.toBe('ok')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('createPermissionMiddleware: 无权限 → 抛 PermissionDeniedError', async () => {
    const mw = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
    })
    const next = vi.fn(async () => 'ok')
    await expect(mw(ctx(['guest']), next)).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(next).not.toHaveBeenCalled()
  })

  it('createPermissionMiddleware: allowPublic=true → 无权限也放行', async () => {
    const mw = createPermissionMiddleware({
      resourceType: ResourceType.USER,
      action: ActionType.DELETE,
      allowPublic: true,
    })
    const next = vi.fn(async () => 'ok')
    await expect(mw(ctx(['guest']), next)).resolves.toBe('ok')
  })

  it('PermissionDeniedError 携带 required/missing/message', () => {
    const e = new PermissionDeniedError(['a:b'], ['a:b'], 'nope')
    expect(e.name).toBe('PermissionDeniedError')
    expect(e.requiredPermissions).toEqual(['a:b'])
    expect(e.missingPermissions).toEqual(['a:b'])
    expect(e.message).toBe('nope')
    expect(e).toBeInstanceOf(Error)
  })

  it('RequirePermission 装饰器：有权限放行，无权限抛错', async () => {
    const target = {
      async run(this: unknown, _c: unknown) {
        return 'ran'
      },
    }
    const descriptor: PropertyDescriptor = {
      value: target.run,
      writable: true,
      configurable: true,
      enumerable: false,
    }
    RequirePermission(ResourceType.USER, ActionType.READ)(
      target,
      'run',
      descriptor
    )
    const fn = descriptor.value as (c: unknown) => Promise<string>

    await expect(fn(ctx(['admin']))).resolves.toBe('ran')
    await expect(fn(ctx(['guest']))).rejects.toBeInstanceOf(PermissionDeniedError)
  })

  it('RequireAnyPermission: 任一满足即放行', async () => {
    const mk = (fn: unknown): PropertyDescriptor => ({
      value: fn,
      writable: true,
      configurable: true,
      enumerable: false,
    })
    const d = mk(async () => 'ran')
    RequireAnyPermission([
      { resourceType: ResourceType.USER, action: ActionType.DELETE },
      { resourceType: ResourceType.PROJECT, action: ActionType.READ },
    ])({}, 'm', d)
    const fn = d.value as (c: unknown) => Promise<string>
    await expect(fn(ctx(['guest']))).resolves.toBe('ran')
  })

  it('RequireAnyPermission: 全不满足 → 汇总 missing 抛错', async () => {
    const d: PropertyDescriptor = {
      value: async () => 'ran',
      writable: true,
      configurable: true,
      enumerable: false,
    }
    RequireAnyPermission([
      { resourceType: ResourceType.USER, action: ActionType.DELETE },
      { resourceType: ResourceType.PROJECT, action: ActionType.DELETE },
    ])({}, 'm', d)
    const fn = d.value as (c: unknown) => Promise<string>
    await expect(fn(ctx(['guest']))).rejects.toBeInstanceOf(PermissionDeniedError)
  })

  it('RequireAllPermissions: 缺一即拒', async () => {
    const d: PropertyDescriptor = {
      value: async () => 'ran',
      writable: true,
      configurable: true,
      enumerable: false,
    }
    RequireAllPermissions([
      { resourceType: ResourceType.PROJECT, action: ActionType.READ },
      { resourceType: ResourceType.PROJECT, action: ActionType.DELETE },
    ])({}, 'm', d)
    const fn = d.value as (c: unknown) => Promise<string>
    await expect(fn(ctx(['guest']))).rejects.toBeInstanceOf(PermissionDeniedError)
  })

  it('RequireRoleLevel: 等级不足 → 抛普通 Error 并带等级信息', async () => {
    const d: PropertyDescriptor = {
      value: async () => 'ran',
      writable: true,
      configurable: true,
      enumerable: false,
    }
    RequireRoleLevel(90)({}, 'm', d)
    const fn = d.value as (c: unknown) => Promise<string>
    await expect(fn(ctx(['admin']))).rejects.toThrow(/is below required level/)
  })
})

describe('T985 · rbac · 辅助函数', () => {
  it('buildPermission / parsePermission 互逆', () => {
    const p = buildPermission(ResourceType.USER, ActionType.DELETE)
    expect(p).toBe('user:delete')
    expect(parsePermission(p)).toEqual({
      resourceType: ResourceType.USER,
      actionType: ActionType.DELETE,
    })
  })

  it('getPermissionDescription: 已知权限返回描述；未知返回原串', () => {
    expect(getPermissionDescription('user:read')).not.toBe('user:read')
    expect(getPermissionDescription('nope:nope')).toBe('nope:nope')
  })

  it('isValidPermission: 合法 / 非法 / 段数不为 2', () => {
    expect(isValidPermission('user:read')).toBe(true)
    expect(isValidPermission('user:nope')).toBe(false)
    expect(isValidPermission('nope:read')).toBe(false)
    expect(isValidPermission('userread')).toBe(false)
    expect(isValidPermission('a:b:c')).toBe(false)
  })

  it('Permissions 常量表可读；3 个常量不符合 ResourceType/ActionType 枚举（怪癖）', () => {
    expect(Permissions.USER_READ).toBe('user:read')
    // 怪癖：以下常量的分段不在 ResourceType / ActionType 枚举内 → isValidPermission 为 false。
    //   system:config → 正确应为 'system_config:manage'
    //   system:log    → 正确应为 'system_log:read'
    //   mcp:execute   → 正确应为 'mcp_tool:execute'
    // 这 3 个 id 同时也是 SYSTEM_PERMISSIONS 里的真实 id —— 系统权限表自身不自洽。
    expect(isValidPermission(Permissions.SYSTEM_CONFIG)).toBe(false)
    expect(isValidPermission(Permissions.SYSTEM_LOG)).toBe(false)
    expect(isValidPermission(Permissions.MCP_EXECUTE)).toBe(false)

    // 其余常量格式合法
    expect(isValidPermission(Permissions.USER_READ)).toBe(true)
    expect(isValidPermission(Permissions.PROJECT_CREATE)).toBe(true)
    expect(isValidPermission(Permissions.DATA_EXPORT)).toBe(true)
    expect(isValidPermission(Permissions.TEAM_MANAGE)).toBe(true)
  })
})

// ==================== index.ts 导出面 ====================
describe('T985 · auth · index 导出面', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('index 导出 hasPermission/getDefaultPermissions/UserRole 与 AuthPermission 别名', async () => {
    const mod = await import('../index')
    expect(typeof mod.hasPermission).toBe('function')
    expect(typeof mod.hasAnyPermission).toBe('function')
    expect(typeof mod.hasAllPermissions).toBe('function')
    expect(typeof mod.getDefaultPermissions).toBe('function')
    expect(mod.UserRole.ADMIN).toBe('admin')
    // AuthPermission 与 permissions 模块的 Permission 同名但走别名导出，避免冲突
    expect(mod.AuthPermission.READ).toBe('read')
  })

  it('index 导出 permissions 模块的 ResourceType / ActionType / PermissionManager', async () => {
    const mod = await import('../index')
    expect(mod.ResourceType.USER).toBe('user')
    expect(mod.ActionType.DELETE).toBe('delete')
    expect(typeof mod.PermissionManager).toBe('function')
  })

  it('index 导出 jwt 模块的 generateJWT / verifyJWT / decodeJWT', async () => {
    const mod = await import('../index')
    expect(typeof mod.generateJWT).toBe('function')
    expect(typeof mod.verifyJWT).toBe('function')
    expect(typeof mod.decodeJWT).toBe('function')
  })
})
