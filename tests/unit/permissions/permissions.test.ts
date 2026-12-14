/**
 * Permissions Module Tests
 * Tests for src/lib/permissions.ts
 *
 * 契约口径（R258-C / R257-B 结论）：
 * - 本文件此前是一份「从未与任何实现对齐过」的孤儿规格（2026-03-21 新增当天即红）：
 *   它期望 `checkPermission` / `checkPermissions` / `getUserPermissions` / `getRolePermissions`
 *   四个导出 —— 经 `git log --all -S` 核查，这四个名字在根仓历史上**从未存在过**；
 *   并把 `hasPermission` / `hasAllPermissions` / `hasAnyPermission` 的参数顺序写反了
 *   （实现签名是 `(user, permission)`，测试传的是 `(permission, user)`）。
 * - 实现侧是正确的（`src/lib/permissions.ts` 第 536/550/557 行），
 *   决策型检查 API 的真实对应物是 `canAccessResource(user, resourceType, action, context)`
 *   （返回 `PermissionCheckResult{allowed, reason, requiredPermissions, missingPermissions}`，
 *   与原测试期望的语义 1:1 对应）。
 * - 因此本轮**只改测试期望、不新增任何导出、不改动生产权限语义**。
 *
 * 事实依据（每处断言改动均在下方注释中标注出处）：
 * - `src/lib/permissions.ts`：`SYSTEM_PERMISSIONS`（17 条）、`SYSTEM_ROLES`（6 个，名称已 i18n 化）、
 *   `hasPermission(user, permission)`、`hasAnyPermission(user, permissions[])`、
 *   `hasAllPermissions(user, permissions[])`、`canAccessResource(...)`、`canExecuteAction(...)`、
 *   `PermissionManager.getPermissionsByRole(roleId)`、`createUserWithRoles(user, roleIds)`。
 * - 角色/权限判定只依据 `user.roles[].permissions`（`RoleDefinition`），**不读** `user.permissions` 字段。
 */

import { describe, it, expect } from 'vitest'
import {
  ResourceType,
  ActionType,
  SYSTEM_PERMISSIONS,
  SYSTEM_ROLES,
  ADMIN_ROLE,
  USER_ROLE,
  hasPermission,
  hasAllPermissions,
  hasAnyPermission,
  canAccessResource,
  permissionManager,
  createUserWithRoles,
  type Permission,
  type PermissionCheckResult,
  type PermissionContext,
  type RoleDefinition,
  type UserWithRoles,
} from '@/lib/permissions'
import { UserRole, UserStatus } from '@/lib/auth/types'

/**
 * 构造符合 `UserWithRoles` 契约的测试用户。
 * 依据 `src/lib/permissions.ts` 第 528 行：
 * `UserWithRoles = Omit<User, 'roles'> & { roleIds: string[]; roles: RoleDefinition[] }`
 * —— 权限判定只走 `roles[].permissions`。
 */
function createUser(roleIds: string[], overrides: Partial<UserWithRoles> = {}): UserWithRoles {
  const roles = roleIds
    .map(id => SYSTEM_ROLES.find(r => r.id === id))
    .filter((r): r is RoleDefinition => r !== undefined)

  return {
    id: 'user-1',
    email: 'user-1@example.com',
    password: 'hashed-placeholder',
    name: 'Test User',
    role: UserRole.MEMBER,
    status: UserStatus.ACTIVE,
    permissions: [],
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
    roleIds,
    roles,
    ...overrides,
  }
}

describe('Permissions Module', () => {
  describe('ResourceType enum', () => {
    it('should have USER resource type', () => {
      expect(ResourceType.USER).toBe('user')
    })

    it('should have TEAM resource type', () => {
      expect(ResourceType.TEAM).toBe('team')
    })

    it('should have PROJECT resource type', () => {
      expect(ResourceType.PROJECT).toBe('project')
    })

    it('should have SYSTEM resource type', () => {
      expect(ResourceType.SYSTEM).toBe('system')
    })
  })

  describe('ActionType enum', () => {
    it('should have CREATE action type', () => {
      expect(ActionType.CREATE).toBe('create')
    })

    it('should have READ action type', () => {
      expect(ActionType.READ).toBe('read')
    })

    it('should have UPDATE action type', () => {
      expect(ActionType.UPDATE).toBe('update')
    })

    it('should have DELETE action type', () => {
      expect(ActionType.DELETE).toBe('delete')
    })

    it('should have MANAGE action type', () => {
      expect(ActionType.MANAGE).toBe('manage')
    })
  })

  describe('SYSTEM_PERMISSIONS', () => {
    it('should have user permissions', () => {
      const userPermissions = SYSTEM_PERMISSIONS.filter(p => p.resourceType === ResourceType.USER)

      expect(userPermissions.length).toBeGreaterThan(0)
      expect(userPermissions.some(p => p.id === 'user:read')).toBe(true)
      expect(userPermissions.some(p => p.id === 'user:create')).toBe(true)
      expect(userPermissions.some(p => p.id === 'user:update')).toBe(true)
      expect(userPermissions.some(p => p.id === 'user:delete')).toBe(true)
    })

    it('should have team permissions', () => {
      const teamPermissions = SYSTEM_PERMISSIONS.filter(p => p.resourceType === ResourceType.TEAM)

      expect(teamPermissions.length).toBeGreaterThan(0)
      expect(teamPermissions.some(p => p.id === 'team:create')).toBe(true)
      expect(teamPermissions.some(p => p.id === 'team:manage')).toBe(true)
    })

    it('should have project permissions', () => {
      const projectPermissions = SYSTEM_PERMISSIONS.filter(
        p => p.resourceType === ResourceType.PROJECT
      )

      expect(projectPermissions.length).toBeGreaterThan(0)
      expect(projectPermissions.some(p => p.id === 'project:create')).toBe(true)
      expect(projectPermissions.some(p => p.id === 'project:delete')).toBe(true)
    })

    it('should mark system permissions as system', () => {
      const nonSystemPermissions = SYSTEM_PERMISSIONS.filter(p => !p.isSystem)

      expect(nonSystemPermissions.length).toBe(0)
    })
  })

  describe('SYSTEM_ROLES', () => {
    it('should have ADMIN role', () => {
      const adminRole = SYSTEM_ROLES.find(r => r.id === 'admin')

      expect(adminRole).toBeDefined()
      // 角色名早已 i18n 化（`ADMIN_ROLE.name` = '管理员'，src/lib/permissions.ts 第 307 行）。
      // 此处断言「与实现导出的常量一致」而非硬编码中文/英文文本，避免 i18n 再次漂移。
      expect(adminRole?.name).toBe(ADMIN_ROLE.name)
      expect(adminRole?.level).toBeGreaterThan(0)
    })

    it('should have USER role', () => {
      const userRole = SYSTEM_ROLES.find(r => r.id === 'user')

      expect(userRole).toBeDefined()
      // 同上：`USER_ROLE.name` = '普通用户'（src/lib/permissions.ts 第 364 行）。
      expect(userRole?.name).toBe(USER_ROLE.name)
    })

    it('should have permissions assigned to roles', () => {
      SYSTEM_ROLES.forEach(role => {
        expect(Array.isArray(role.permissions)).toBe(true)
      })
    })

    it('should mark system roles as system', () => {
      const nonSystemRoles = SYSTEM_ROLES.filter(r => !r.isSystem)

      expect(nonSystemRoles.length).toBe(0)
    })
  })

  // 原 `checkPermission` describe：
  // 该导出在根仓历史上从未存在。真实等价物是 `canAccessResource(user, resourceType, action, context)`
  // （src/lib/permissions.ts 第 571 行），返回结构与原期望的
  // `{allowed, reason, requiredPermissions, missingPermissions}` 完全一致。
  describe('canAccessResource', () => {
    // admin 角色含 user:read / user:create / user:update，不含 user:delete
    // （src/lib/permissions.ts 第 306 行 `ADMIN_ROLE.permissions`）。
    const mockUser = createUser(['admin'])

    it('should allow access when user has permission', () => {
      const context: PermissionContext = {
        userId: 'user-1',
        resourceType: ResourceType.USER,
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.READ, context)

      expect(result.allowed).toBe(true)
    })

    it('should deny access when user lacks permission', () => {
      const context: PermissionContext = {
        userId: 'user-1',
        resourceType: ResourceType.USER,
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.DELETE, context)

      expect(result.allowed).toBe(false)
      expect(result.missingPermissions).toContain('user:delete')
    })

    it('should allow resource owner access', () => {
      const context: PermissionContext = {
        userId: 'user-1',
        resourceOwnerId: 'user-1',
        resourceType: ResourceType.USER,
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.UPDATE, context)

      // 实现先校验权限、再校验所有权（第 576-601 行）：持有 user:update 且为资源所有者 → 允许。
      expect(result.allowed).toBe(true)
    })

    it('should deny non-owner access to user resources', () => {
      const context: PermissionContext = {
        userId: 'user-2',
        resourceOwnerId: 'user-1',
        resourceType: ResourceType.USER,
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.UPDATE, context)

      expect(result.allowed).toBe(false)
    })
  })

  // 原 `checkPermissions` describe：批量检查的真实 API 是
  // `hasAllPermissions(user, permissions[])` / `hasAnyPermission(user, permissions[])`。
  describe('hasAllPermissions / hasAnyPermission', () => {
    const mockUser = createUser(['admin'])

    it('should check multiple permissions', () => {
      // admin 角色含 user:read / user:update（第 306 行）；不含 user:create
      const permissions: Permission[] = ['user:read', 'user:update']

      expect(hasAllPermissions(mockUser, permissions)).toBe(true)
      expect(hasAnyPermission(mockUser, permissions)).toBe(true)
    })

    it('should identify missing permissions', () => {
      // admin 角色不含 user:delete
      const permissions: Permission[] = ['user:read', 'user:delete']

      expect(hasAllPermissions(mockUser, permissions)).toBe(false)
      expect(hasAnyPermission(mockUser, permissions)).toBe(true)
    })

    it('should handle empty permission list', () => {
      // 实现语义：`[].every(...)` → true；`[].some(...)` → false
      // （src/lib/permissions.ts 第 550-560 行）
      expect(hasAllPermissions(mockUser, [])).toBe(true)
      expect(hasAnyPermission(mockUser, [])).toBe(false)
    })
  })

  describe('hasPermission', () => {
    // 参数顺序按实现签名 `(user, permission)`（src/lib/permissions.ts 第 536 行）。
    const mockUser = createUser(['admin'])

    it('should return true when user has permission', () => {
      expect(hasPermission(mockUser, 'user:read')).toBe(true)
    })

    it('should return false when user lacks permission', () => {
      expect(hasPermission(mockUser, 'user:delete')).toBe(false)
    })

    it('should handle users without permissions array', () => {
      // guest 角色权限集为 ['project:read']（src/lib/permissions.ts 第 375 行）
      const guestUser = createUser(['guest'])

      expect(hasPermission(guestUser, 'user:read')).toBe(false)
    })
  })

  describe('hasAllPermissions', () => {
    // 参数顺序按实现签名 `(user, permissions[])`（src/lib/permissions.ts 第 557 行）。
    const mockUser = createUser(['admin'])

    it('should return true when user has all permissions', () => {
      // admin 角色含 user:read / user:update（第 306 行）
      const permissions: Permission[] = ['user:read', 'user:update']

      expect(hasAllPermissions(mockUser, permissions)).toBe(true)
    })

    it('should return false when user missing some permissions', () => {
      const permissions: Permission[] = ['user:read', 'user:create', 'user:delete']

      expect(hasAllPermissions(mockUser, permissions)).toBe(false)
    })

    it('should handle empty permission list', () => {
      expect(hasAllPermissions(mockUser, [])).toBe(true)
    })
  })

  describe('hasAnyPermission', () => {
    // 参数顺序按实现签名 `(user, permissions[])`（src/lib/permissions.ts 第 550 行）。
    const mockUser = createUser(['admin'])

    it('should return true when user has at least one permission', () => {
      const permissions: Permission[] = ['user:read', 'user:delete']

      expect(hasAnyPermission(mockUser, permissions)).toBe(true)
    })

    it('should return false when user has no permissions', () => {
      // admin 角色不含 user:delete / task:delete（第 306 行）
      const permissions: Permission[] = ['user:delete', 'task:delete']

      expect(hasAnyPermission(mockUser, permissions)).toBe(false)
    })

    it('should handle empty permission list', () => {
      expect(hasAnyPermission(mockUser, [])).toBe(false)
    })
  })

  // 原 `getUserPermissions` / `getRolePermissions` describe：
  // 两个导出在根仓历史上从未存在过。真实的「按角色取权限」API 是
  // `PermissionManager.getPermissionsByRole(roleId)`（src/lib/permissions.ts 第 447 行）。
  describe('getPermissionsByRole', () => {
    it('should get permissions for admin role', () => {
      const permissions = permissionManager.getPermissionsByRole('admin')

      expect(Array.isArray(permissions)).toBe(true)
      expect(permissions.length).toBeGreaterThan(0)
      expect(permissions).toEqual(ADMIN_ROLE.permissions)
    })

    it('should get permissions for user role', () => {
      const permissions = permissionManager.getPermissionsByRole('user')

      expect(Array.isArray(permissions)).toBe(true)
      expect(permissions).toContain('user:read')
    })

    it('should return empty array for unknown role', () => {
      const permissions = permissionManager.getPermissionsByRole('unknown-role')

      expect(Array.isArray(permissions)).toBe(true)
      expect(permissions).toHaveLength(0)
    })
  })

  describe('createUserWithRoles', () => {
    it('should hydrate roles from role ids', () => {
      const baseUser = {
        id: 'user-1',
        email: 'user-1@example.com',
        password: 'hashed-placeholder',
        name: 'Test User',
        role: UserRole.MEMBER,
        roles: [],
        status: UserStatus.ACTIVE,
        permissions: [],
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }

      const user = createUserWithRoles(baseUser, ['admin'])

      expect(user.roleIds).toEqual(['admin'])
      expect(user.roles).toHaveLength(1)
      expect(user.roles[0].id).toBe('admin')
      // 判定走 roles[].permissions，而非 user.permissions 字段（src/lib/permissions.ts 第 536 行）
      expect(hasPermission(user, 'user:read')).toBe(true)
    })
  })

  describe('permission check edge cases', () => {
    const mockUser = createUser(['admin'])

    it('should require a context object', () => {
      // 实现签名 `canAccessResource(user, rt, action, context)` 中 context 是必填参数，
      // 且第 589 行直接访问 `context.resourceOwnerId` → 传 undefined 会抛 TypeError。
      // 这里锁定真实契约（而非伪造一个「容错」实现）。
      expect(() =>
        canAccessResource(mockUser, ResourceType.USER, ActionType.READ, undefined as any)
      ).toThrow()
    })

    it('should handle context without userId', () => {
      const context = {} as PermissionContext

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.READ, context)

      expect(result).toBeDefined()
      expect(result.allowed).toBe(true)
    })

    it('should handle system resources', () => {
      const context: PermissionContext = {
        userId: 'user-1',
        resourceType: ResourceType.SYSTEM,
      }

      const result = canAccessResource(mockUser, ResourceType.SYSTEM, ActionType.READ, context)

      expect(result).toBeDefined()
      expect(result.allowed).toBe(false)
      expect(result.missingPermissions).toContain('system:read')
    })
  })

  describe('permission patterns', () => {
    it('should allow super admin to access all system permissions', () => {
      // 超管角色权限 = SYSTEM_PERMISSIONS 全集（src/lib/permissions.ts 第 294 行）
      const superAdmin = createUser(['super_admin'])

      SYSTEM_PERMISSIONS.forEach(p => {
        expect(hasPermission(superAdmin, p.id)).toBe(true)
      })
    })

    it('should not grant permissions that are not in the system permission table', () => {
      // 'system:manage' 不在 SYSTEM_PERMISSIONS 17 条清单中（表内只有 system:config / system:log），
      // 因此文件版实现不做隐式通配放行 —— 这是精确匹配语义。
      const superAdmin = createUser(['super_admin'])

      expect(hasPermission(superAdmin, 'system:manage')).toBe(false)
    })

    it('should use exact matching rather than wildcard patterns', () => {
      // 文件版 `hasPermission` 用 `role.permissions.includes(permission)` 精确匹配，
      // 不解析 'user:*' 这样的通配（通配解析在根仓目录版 `src/lib/permissions/rbac.ts`
      // 的 `matchesPermissionPattern`，属另一套体系，不在本文件职责内）。
      const adminUser = createUser(['admin'])

      expect(hasPermission(adminUser, 'user:*')).toBe(false)
      expect(hasPermission(adminUser, 'user:read')).toBe(true)
    })
  })

  describe('permission reason messages', () => {
    const mockUser = createUser(['user'])

    it('should provide reason for denied access', () => {
      const context: PermissionContext = {
        userId: 'user-1',
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.DELETE, context)

      expect(result.allowed).toBe(false)
      expect(result.reason).toBeDefined()
    })

    it('should list required permissions', () => {
      const context: PermissionContext = {
        userId: 'user-1',
      }

      const result = canAccessResource(mockUser, ResourceType.USER, ActionType.DELETE, context)

      expect(result.requiredPermissions).toContain('user:delete')
    })
  })

  describe('resource access patterns', () => {
    it('should allow read access to own project', () => {
      // 普通用户角色含 project:read（src/lib/permissions.ts 第 363 行）
      const mockUser = createUser(['user'])
      const context: PermissionContext = {
        userId: 'user-1',
        resourceOwnerId: 'user-1',
        resourceType: ResourceType.PROJECT,
      }

      const result = canAccessResource(mockUser, ResourceType.PROJECT, ActionType.READ, context)

      expect(result.allowed).toBe(true)
    })

    it('should allow update access to own project', () => {
      // 开发者角色含 project:update（src/lib/permissions.ts 第 351 行）
      const mockUser = createUser(['developer'])
      const context: PermissionContext = {
        userId: 'user-1',
        resourceOwnerId: 'user-1',
        resourceType: ResourceType.PROJECT,
      }

      const result = canAccessResource(mockUser, ResourceType.PROJECT, ActionType.UPDATE, context)

      expect(result.allowed).toBe(true)
    })

    it('should deny update access to others project', () => {
      const mockUser = createUser(['developer'])
      const context: PermissionContext = {
        userId: 'user-1',
        resourceOwnerId: 'user-2',
        resourceType: ResourceType.PROJECT,
      }

      const result = canAccessResource(mockUser, ResourceType.PROJECT, ActionType.UPDATE, context)

      expect(result.allowed).toBe(false)
    })
  })

  describe('PermissionCheckResult shape', () => {
    it('should always expose required and missing permission arrays', () => {
      const mockUser = createUser(['admin'])
      const context: PermissionContext = { userId: 'user-1' }

      const allowed: PermissionCheckResult = canAccessResource(
        mockUser,
        ResourceType.USER,
        ActionType.READ,
        context
      )
      const denied: PermissionCheckResult = canAccessResource(
        mockUser,
        ResourceType.USER,
        ActionType.DELETE,
        context
      )

      expect(Array.isArray(allowed.requiredPermissions)).toBe(true)
      expect(Array.isArray(allowed.missingPermissions)).toBe(true)
      expect(denied.requiredPermissions).toContain('user:delete')
      expect(denied.missingPermissions).toContain('user:delete')
    })
  })
})
