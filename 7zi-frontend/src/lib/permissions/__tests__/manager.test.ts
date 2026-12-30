/**
 * PermissionManager — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/index.ts` 的 `PermissionManager` 类（生产代码零改动）。
 *
 * 覆盖：全部公开方法的正常路径 / 边界值 / 异常路径 / 幂等语义
 * - getAllPermissions / getAllRoles / getRoleById / getPermissionsByRole
 * - addCustomPermission（重复添加幂等、系统权限抛错）
 * - addCustomRole（系统角色抛错、重复返回 false、非法权限抛错）
 * - updateCustomRole（不存在角色返回 false、非法权限抛错、覆盖字段）
 * - deleteCustomRole / deleteCustomPermission（删除不存在返回 false、幂等）
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { PermissionManager } from '../index'
import { SYSTEM_PERMISSIONS, SYSTEM_ROLES } from '../constants'
import { ActionType, ResourceType, type PermissionDefinition, type RoleDefinition } from '../types'

// ── fixtures ────────────────────────────────────────────────────────────────

const customPermission: PermissionDefinition = {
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
  description: '测试用角色',
  permissions: ['custom:read'],
  isSystem: false,
  level: 5,
}

describe('PermissionManager', () => {
  let manager: PermissionManager

  beforeEach(() => {
    // 每个用例一份干净实例，避免用例间互相污染
    manager = new PermissionManager()
  })

  // ── getAllPermissions / getAllRoles ─────────────────────────────────────
  describe('getAllPermissions / getAllRoles', () => {
    it('初始状态下返回的权限就是系统权限（顺序一致）', () => {
      expect(manager.getAllPermissions()).toEqual([...SYSTEM_PERMISSIONS])
      expect(manager.getAllPermissions()).toHaveLength(SYSTEM_PERMISSIONS.length)
    })

    it('初始状态下返回的角色就是系统角色', () => {
      expect(manager.getAllRoles()).toEqual([...SYSTEM_ROLES])
      expect(manager.getAllRoles()).toHaveLength(SYSTEM_ROLES.length)
    })

    it('新增自定义权限/角色后追加在系统项之后', () => {
      manager.addCustomPermission(customPermission)
      manager.addCustomRole(customRole)

      const perms = manager.getAllPermissions()
      const roles = manager.getAllRoles()

      expect(perms).toHaveLength(SYSTEM_PERMISSIONS.length + 1)
      expect(perms[perms.length - 1].id).toBe('custom:read')
      expect(roles).toHaveLength(SYSTEM_ROLES.length + 1)
      expect(roles[roles.length - 1].id).toBe('custom_role')
    })

    it('返回的是新数组，外部修改不影响内部状态', () => {
      const perms = manager.getAllPermissions()
      perms.pop()
      expect(manager.getAllPermissions()).toHaveLength(SYSTEM_PERMISSIONS.length)
    })
  })

  // ── getRoleById / getPermissionsByRole ──────────────────────────────────
  describe('getRoleById / getPermissionsByRole', () => {
    it('能按 id 取到系统角色', () => {
      expect(manager.getRoleById('super_admin')?.level).toBe(100)
      expect(manager.getRoleById('guest')?.id).toBe('guest')
    })

    it('未知 roleId 返回 undefined（不抛错）', () => {
      expect(manager.getRoleById('does_not_exist')).toBeUndefined()
      expect(manager.getRoleById('')).toBeUndefined()
    })

    it('getPermissionsByRole 对未知角色返回空数组', () => {
      expect(manager.getPermissionsByRole('does_not_exist')).toEqual([])
      expect(manager.getPermissionsByRole('')).toEqual([])
    })

    it('getPermissionsByRole 返回系统角色所引用的权限', () => {
      expect(manager.getPermissionsByRole('guest')).toEqual(['project:read'])
      expect(manager.getPermissionsByRole('super_admin')).toContain('user:delete')
    })

    it('新增自定义角色后可按 id 取到并读出其权限', () => {
      manager.addCustomPermission(customPermission)
      manager.addCustomRole(customRole)

      expect(manager.getRoleById('custom_role')?.name).toBe('自定义角色')
      expect(manager.getPermissionsByRole('custom_role')).toEqual(['custom:read'])
    })
  })

  // ── addCustomPermission ─────────────────────────────────────────────────
  describe('addCustomPermission', () => {
    it('新增成功返回 true，权限可被查到', () => {
      expect(manager.addCustomPermission(customPermission)).toBe(true)
      expect(manager.getAllPermissions().some(p => p.id === 'custom:read')).toBe(true)
    })

    it('重复添加同一 id 返回 false（幂等，不抛错、不覆盖）', () => {
      expect(manager.addCustomPermission(customPermission)).toBe(true)
      const second = manager.addCustomPermission({ ...customPermission, name: '改名了' })

      expect(second).toBe(false)
      expect(manager.getAllPermissions().filter(p => p.id === 'custom:read')).toHaveLength(1)
      expect(manager.getAllPermissions().find(p => p.id === 'custom:read')?.name).toBe('自定义读取')
    })

    it('isSystem 为 true 时抛错（系统权限不能作为自定义权限加入）', () => {
      expect(() => manager.addCustomPermission({ ...customPermission, isSystem: true })).toThrow(
        'Cannot add system permission as custom'
      )
      expect(manager.getAllPermissions()).toHaveLength(SYSTEM_PERMISSIONS.length)
    })
  })

  // ── addCustomRole ───────────────────────────────────────────────────────
  describe('addCustomRole', () => {
    it('新增成功返回 true', () => {
      // 角色引用的权限必须先存在于权限表，否则 addCustomRole 会抛 'Some permissions do not exist'
      manager.addCustomPermission(customPermission)
      expect(manager.addCustomRole(customRole)).toBe(true)
      expect(manager.getRoleById('custom_role')).toBeDefined()
    })

    it('isSystem 为 true 时抛错', () => {
      expect(() => manager.addCustomRole({ ...customRole, isSystem: true })).toThrow(
        'Cannot add system role as custom'
      )
    })

    it('id 与系统角色重复时返回 false（不覆盖系统角色）', () => {
      expect(manager.addCustomRole({ ...customRole, id: 'admin' })).toBe(false)
      expect(manager.getRoleById('admin')?.id).toBe('admin')
      expect(manager.getRoleById('admin')?.isSystem).toBe(true)
    })

    it('id 与已有自定义角色重复时返回 false（幂等）', () => {
      manager.addCustomPermission(customPermission)
      expect(manager.addCustomRole(customRole)).toBe(true)
      expect(manager.addCustomRole({ ...customRole, name: '另一个' })).toBe(false)
      expect(manager.getRoleById('custom_role')?.name).toBe('自定义角色')
    })

    it('引用了不存在的权限时抛错，且角色不入库', () => {
      expect(() =>
        manager.addCustomRole({ ...customRole, permissions: ['custom:read', 'not_exist:read'] })
      ).toThrow('Some permissions do not exist')
      expect(manager.getRoleById('custom_role')).toBeUndefined()
    })

    it('空权限数组的角色是合法的', () => {
      expect(manager.addCustomRole({ ...customRole, id: 'empty_role', permissions: [] })).toBe(true)
      expect(manager.getPermissionsByRole('empty_role')).toEqual([])
    })

    it('可引用系统权限', () => {
      expect(
        manager.addCustomRole({ ...customRole, id: 'sys_ref', permissions: ['user:read'] })
      ).toBe(true)
      expect(manager.getPermissionsByRole('sys_ref')).toEqual(['user:read'])
    })
  })

  // ── updateCustomRole ────────────────────────────────────────────────────
  describe('updateCustomRole', () => {
    beforeEach(() => {
      manager.addCustomPermission(customPermission)
      manager.addCustomRole(customRole)
    })

    it('更新已存在角色返回 true 并生效', () => {
      expect(manager.updateCustomRole('custom_role', { name: '改名', level: 9 })).toBe(true)
      expect(manager.getRoleById('custom_role')?.name).toBe('改名')
      expect(manager.getRoleById('custom_role')?.level).toBe(9)
    })

    it('更新不存在的角色返回 false', () => {
      expect(manager.updateCustomRole('nope', { name: 'x' })).toBe(false)
    })

    it('更新系统角色返回 false（系统角色不可被自定义更新）', () => {
      expect(manager.updateCustomRole('admin', { name: 'x' })).toBe(false)
      expect(manager.getRoleById('admin')?.name).toBe('管理员')
    })

    it('更新时替换权限列表', () => {
      expect(manager.updateCustomRole('custom_role', { permissions: ['user:read'] })).toBe(true)
      expect(manager.getPermissionsByRole('custom_role')).toEqual(['user:read'])
    })

    it('更新为包含不存在权限的列表时抛错，且旧值保留', () => {
      expect(() => manager.updateCustomRole('custom_role', { permissions: ['nope:read'] })).toThrow(
        'Some permissions do not exist'
      )
      expect(manager.getPermissionsByRole('custom_role')).toEqual(['custom:read'])
    })

    it('更新时传入空权限数组等价于清空权限', () => {
      expect(manager.updateCustomRole('custom_role', { permissions: [] })).toBe(true)
      expect(manager.getPermissionsByRole('custom_role')).toEqual([])
    })
  })

  // ── deleteCustomRole / deleteCustomPermission ───────────────────────────
  describe('deleteCustomRole / deleteCustomPermission', () => {
    beforeEach(() => {
      manager.addCustomPermission(customPermission)
      manager.addCustomRole(customRole)
    })

    it('删除已存在的自定义角色返回 true，之后查不到', () => {
      expect(manager.deleteCustomRole('custom_role')).toBe(true)
      expect(manager.getRoleById('custom_role')).toBeUndefined()
    })

    it('重复删除同一角色返回 false（幂等）', () => {
      expect(manager.deleteCustomRole('custom_role')).toBe(true)
      expect(manager.deleteCustomRole('custom_role')).toBe(false)
    })

    it('删除不存在的角色返回 false', () => {
      expect(manager.deleteCustomRole('never_existed')).toBe(false)
      expect(manager.deleteCustomRole('')).toBe(false)
    })

    it('删除系统角色返回 false，系统角色不受影响', () => {
      expect(manager.deleteCustomRole('admin')).toBe(false)
      expect(manager.getRoleById('admin')).toBeDefined()
    })

    it('删除自定义权限返回 true，之后查不到', () => {
      expect(manager.deleteCustomPermission('custom:read')).toBe(true)
      expect(manager.getAllPermissions().some(p => p.id === 'custom:read')).toBe(false)
    })

    it('重复删除自定义权限返回 false（幂等）', () => {
      expect(manager.deleteCustomPermission('custom:read')).toBe(true)
      expect(manager.deleteCustomPermission('custom:read')).toBe(false)
    })

    it('删除系统权限 id 返回 false（系统权限不受影响）', () => {
      expect(manager.deleteCustomPermission('user:read')).toBe(false)
      expect(manager.getAllPermissions().some(p => p.id === 'user:read')).toBe(true)
    })
  })

  // ── 全局单例 ────────────────────────────────────────────────────────────
  describe('全局单例 permissionManager', () => {
    it('是 PermissionManager 的实例', async () => {
      const { permissionManager } = await import('../index')
      expect(permissionManager).toBeInstanceOf(PermissionManager)
      expect(permissionManager.getAllPermissions().length).toBeGreaterThanOrEqual(
        SYSTEM_PERMISSIONS.length
      )
    })
  })
})
