/**
 * Core tests for src/lib/permissions.ts (main PermissionManager module).
 * Existing __tests__/permissions.test.ts covers permissions/rbac.ts only.
 * Covers: hasPermission/hasAny/hasAll/hasRole, role level, canAccessResource
 * ownership branch, canExecuteAction, parse/build/isValid permission strings,
 * PermissionDeniedError, PermissionManager register/lookup.
 */
import { describe, it, expect } from 'vitest'
import {
  ResourceType, ActionType, PermissionManager, PermissionDeniedError,
  hasPermission, hasAnyPermission, hasAllPermissions, hasRole,
  getUserMaxLevel, hasRoleLevel, canAccessResource, canExecuteAction,
  parsePermission, buildPermission, isValidPermission, getPermissionDescription,
  SYSTEM_ROLES, SYSTEM_PERMISSIONS, type UserWithRoles, type RoleDefinition,
} from './permissions'

const role = (p: Partial<RoleDefinition> = {}): RoleDefinition => ({
  id: 'r1', name: 'editor', level: 3, permissions: ['user:read', 'user:update'], ...p,
} as RoleDefinition)
const user = (roles: RoleDefinition[] = [role()]): UserWithRoles =>
  ({ id: 'u1', roles } as unknown as UserWithRoles)

describe('permissions.ts has* helpers', () => {
  it('hasPermission across multiple roles, empty roles -> false', () => {
    expect(hasPermission(user(), 'user:read')).toBe(true)
    expect(hasPermission(user(), 'user:delete')).toBe(false)
    expect(hasPermission(user([]), 'user:read')).toBe(false)
    expect(hasPermission(user([role(), role({ id: 'r2', permissions: ['team:read'] })]), 'team:read')).toBe(true)
  })
  it('hasAny/hasAll incl. empty-array semantics (some=false, every=true)', () => {
    expect(hasAnyPermission(user(), ['x:y', 'user:read'])).toBe(true)
    expect(hasAnyPermission(user(), [])).toBe(false)
    expect(hasAllPermissions(user(), ['user:read', 'user:update'])).toBe(true)
    expect(hasAllPermissions(user(), ['user:read', 'user:delete'])).toBe(false)
    expect(hasAllPermissions(user(), [])).toBe(true)
  })
  it('hasRole matches by name or id, case-sensitive', () => {
    expect(hasRole(user(), 'editor' as never)).toBe(true)
    expect(hasRole(user(), 'r1' as never)).toBe(true)
    expect(hasRole(user(), 'Editor' as never)).toBe(false)
    expect(hasRole(user([]), 'editor' as never)).toBe(false)
  })
  it('getUserMaxLevel: max / empty=0; hasRoleLevel inclusive boundary', () => {
    expect(getUserMaxLevel(user([]))).toBe(0)
    expect(getUserMaxLevel(user([role(), role({ id: 'r2', level: 7 })]))).toBe(7)
    expect(hasRoleLevel(user(), 3)).toBe(true)
    expect(hasRoleLevel(user(), 4)).toBe(false)
    expect(hasRoleLevel(user([]), 0)).toBe(true)
  })
})

describe('permissions.ts canAccessResource / canExecuteAction', () => {
  it('allowed when permitted and owner / no owner context', () => {
    const ctx = { userId: 'u1', resourceOwnerId: 'u1' }
    expect(canAccessResource(user(), ResourceType.USER, ActionType.READ, ctx).allowed).toBe(true)
    expect(canAccessResource(user(), ResourceType.USER, ActionType.READ, { userId: 'u1' }).allowed).toBe(true)
  })
  it('denied-not-owner: allowed=false, missingPermissions empty, reason mentions owner', () => {
    const r = canAccessResource(user(), ResourceType.USER, ActionType.READ, { userId: 'u1', resourceOwnerId: 'other' })
    expect(r.allowed).toBe(false); expect(r.missingPermissions).toEqual([]); expect(r.reason).toContain('owner')
  })
  it('denied-no-permission lists required+missing; canExecuteAction reason format', () => {
    const r = canAccessResource(user(), ResourceType.USER, ActionType.DELETE, { userId: 'u1' })
    expect(r).toMatchObject({ allowed: false, requiredPermissions: ['user:delete'], missingPermissions: ['user:delete'] })
    expect(canExecuteAction(user(), ResourceType.USER, ActionType.DELETE).reason).toBe('User does not have permission user:delete')
    expect(canExecuteAction(user(), ResourceType.USER, ActionType.READ)).toMatchObject({ allowed: true, missingPermissions: [] })
  })
})

describe('permissions.ts permission string utils', () => {
  it('buildPermission <-> parsePermission round-trip', () => {
    expect(buildPermission(ResourceType.TEAM, ActionType.CREATE)).toBe('team:create')
    expect(parsePermission('team:create')).toEqual({ resourceType: 'team', actionType: 'create' })
    const p = buildPermission(ResourceType.DATA_EXPORT, ActionType.EXPORT)
    expect(parsePermission(p)).toEqual({ resourceType: ResourceType.DATA_EXPORT, actionType: ActionType.EXPORT })
  })
  it('parsePermission on malformed input yields undefined parts (no throw)', () => {
    expect(parsePermission('nocolon')).toEqual({ resourceType: 'nocolon', actionType: undefined })
    expect(parsePermission('a:b:c').resourceType).toBe('a')
  })
  it('isValidPermission: valid pair, unknown resource/action, wrong arity, empty', () => {
    expect(isValidPermission('user:read')).toBe(true)
    expect(isValidPermission('system:manage')).toBe(true)
    expect(isValidPermission('nope:read')).toBe(false)
    expect(isValidPermission('user:nope')).toBe(false)
    expect(isValidPermission('user')).toBe(false)
    expect(isValidPermission('user:read:extra')).toBe(false)
    expect(isValidPermission('')).toBe(false)
    expect(isValidPermission(':')).toBe(false)
  })
  it('getPermissionDescription falls back to raw permission for unknown', () => {
    const known = SYSTEM_PERMISSIONS[0]
    expect(getPermissionDescription(known.id)).toBe(known.description)
    expect(getPermissionDescription('custom:thing')).toBe('custom:thing')
  })
  it('SYSTEM_ROLES non-empty; SYSTEM_PERMISSIONS mostly valid (3 known id/enum mismatches pinned)', () => {
    expect(SYSTEM_ROLES.length).toBeGreaterThan(0)
    // Known inconsistency in business data (not fixed here): these ids use
    // shorthand not matching ResourceType/ActionType enums, so isValidPermission=false.
    const invalid = SYSTEM_PERMISSIONS.filter(p => !isValidPermission(p.id)).map(p => p.id)
    expect(invalid.sort()).toEqual(['mcp:execute', 'system:config', 'system:log'])
    expect(SYSTEM_PERMISSIONS.length - invalid.length).toBeGreaterThan(10)
  })
})

describe('permissions.ts PermissionManager + error', () => {
  it('system roles/permissions lookup, unknown -> undefined/[]', () => {
    const m = new PermissionManager()
    expect(m.getAllRoles().length).toBeGreaterThanOrEqual(SYSTEM_ROLES.length)
    expect(m.getAllPermissions().length).toBeGreaterThanOrEqual(SYSTEM_PERMISSIONS.length)
    const first = SYSTEM_ROLES[0]
    expect(m.getRoleById(first.id)?.id).toBe(first.id)
    expect(m.getRoleById('__none__')).toBeUndefined()
    expect(m.getPermissionsByRole('__none__')).toEqual([])
  })
  it('PermissionDeniedError carries fields, name, default & custom message', () => {
    const e = new PermissionDeniedError(['user:delete'], ['user:delete'])
    expect(e).toBeInstanceOf(Error); expect(e.name).toBe('PermissionDeniedError'); expect(e.message).toBe('Permission denied')
    expect(e.requiredPermissions).toEqual(['user:delete'])
    expect(new PermissionDeniedError([], [], 'nope').message).toBe('nope')
  })
})
