/**
 * Minimal smoke tests for src/lib/permissions.ts core entry points.
 * No new dependencies; runs under existing vitest config (src/** include).
 * Complements permissions-core.test.ts: covers exported singleton,
 * system role levels ordering, createUserWithRoles, and PermissionManager.
 */
import { describe, it, expect } from 'vitest'
import {
  PermissionManager, permissionManager, createUserWithRoles,
  SYSTEM_ROLES, SUPER_ADMIN_ROLE, ADMIN_ROLE, USER_ROLE, GUEST_ROLE,
  hasPermission, type User,
} from './permissions'

describe('permissions smoke: exported singleton & system roles', () => {
  it('permissionManager singleton is a PermissionManager with system roles', () => {
    expect(permissionManager).toBeInstanceOf(PermissionManager)
    expect(permissionManager.getAllRoles().length).toBeGreaterThanOrEqual(SYSTEM_ROLES.length)
    expect(permissionManager.getRoleById(SUPER_ADMIN_ROLE.id)?.id).toBe(SUPER_ADMIN_ROLE.id)
  })

  it('system role levels are strictly ordered super > admin > user > guest', () => {
    expect(SUPER_ADMIN_ROLE.level).toBeGreaterThan(ADMIN_ROLE.level)
    expect(ADMIN_ROLE.level).toBeGreaterThan(USER_ROLE.level)
    expect(USER_ROLE.level).toBeGreaterThan(GUEST_ROLE.level)
    const ids = SYSTEM_ROLES.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length) // unique ids
  })
})

describe('permissions smoke: createUserWithRoles', () => {
  const baseUser = { id: 'u-smoke', email: 'a@b.c' } as unknown as User

  it('resolves known role ids, drops unknown ids, preserves user fields', () => {
    const u = createUserWithRoles(baseUser, [SUPER_ADMIN_ROLE.id, '__nope__'])
    expect(u.id).toBe('u-smoke')
    expect(u.roles.map(r => r.id)).toEqual([SUPER_ADMIN_ROLE.id])
    expect(u.roleIds).toEqual([SUPER_ADMIN_ROLE.id, '__nope__'])
  })

  it('empty roleIds -> empty roles, and hasPermission is false', () => {
    const u = createUserWithRoles(baseUser, [])
    expect(u.roles).toEqual([])
    expect(hasPermission(u, 'user:read')).toBe(false)
  })

  it('super admin user has a system permission (smoke of hasPermission path)', () => {
    const u = createUserWithRoles(baseUser, [SUPER_ADMIN_ROLE.id])
    const firstPerm = SUPER_ADMIN_ROLE.permissions[0]
    if (firstPerm) expect(hasPermission(u, firstPerm)).toBe(true)
  })
})
