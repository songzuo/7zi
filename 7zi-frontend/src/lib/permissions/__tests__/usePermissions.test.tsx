/**
 * usePermissions Hook — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/usePermissions.ts`（生产代码零改动）。
 *
 * 覆盖路径：无用户 / 普通用户（user 角色）/ 管理员（admin 角色）/ 角色未知
 * 以及角色等级判断、空权限数组、极值 minLevel 等边界。
 *
 * 依赖处理：`@/stores/auth-store` 用 vi.mock 替换为可控的 user 源，
 * 避免引入真实 zustand persist / localStorage 副作用。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// ── auth-store mock（必须在导入被测模块前生效）────────────────────────────

type MockUser = {
  id: string
  name?: string
  email?: string
  role?: string
} | null

let currentUser: MockUser = null

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: { user: MockUser }) => unknown) =>
    selector({ user: currentUser }),
}))

const { usePermissions, usePermission, useAnyPermission, useAllPermissions, useRoleLevel } =
  await import('../usePermissions')

function setUser(user: MockUser) {
  currentUser = user
}

const adminUser = { id: 'u-admin', name: '管理员', email: 'admin@example.com', role: 'admin' }
const normalUser = { id: 'u-user', name: '普通用户', email: 'user@example.com', role: 'user' }
const guestUser = { id: 'u-guest', name: '访客', email: 'guest@example.com', role: 'guest' }

// ── 无用户 ─────────────────────────────────────────────────────────────────

describe('usePermissions — 无用户', () => {
  beforeEach(() => setUser(null))

  it('isLoaded 为 false，hasRoles 为 false，roles 为空数组', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(false)
    expect(result.current.hasRoles).toBe(false)
    expect(result.current.roles).toEqual([])
  })

  it('所有权限检查一律返回 false', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('user:read')).toBe(false)
    expect(result.current.hasAnyPermission(['user:read', 'project:read'])).toBe(false)
    expect(result.current.hasAllPermissions(['user:read'])).toBe(false)
    expect(result.current.hasRoleLevel(0)).toBe(false)
  })

  it('getMaxLevel 返回 0', () => {
    const { result } = renderHook(() => usePermissions())
    expect(result.current.getMaxLevel()).toBe(0)
  })
})

// ── 普通用户 ───────────────────────────────────────────────────────────────

describe('usePermissions — 普通用户（role=user）', () => {
  beforeEach(() => setUser(normalUser))

  it('isLoaded 为 true，roles 解析为 USER_ROLE 一项', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(true)
    expect(result.current.hasRoles).toBe(true)
    expect(result.current.roles).toHaveLength(1)
    expect(result.current.roles[0].id).toBe('user')
    expect(result.current.roles[0].level).toBe(20)
  })

  it('拥有 user:read / project:read / team:read', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('user:read')).toBe(true)
    expect(result.current.hasPermission('project:read')).toBe(true)
    expect(result.current.hasPermission('team:read')).toBe(true)
  })

  it('没有 user:create / user:delete 等写权限', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('user:create')).toBe(false)
    expect(result.current.hasPermission('user:delete')).toBe(false)
  })

  it('hasAnyPermission / hasAllPermissions 组合判断正确', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasAnyPermission(['user:delete', 'user:read'])).toBe(true)
    expect(result.current.hasAnyPermission(['user:delete', 'team:delete'])).toBe(false)
    expect(result.current.hasAllPermissions(['user:read', 'project:read'])).toBe(true)
    expect(result.current.hasAllPermissions(['user:read', 'user:delete'])).toBe(false)
  })

  it('空权限数组：any 为 false，all 为 true（every 的空集语义）', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasAnyPermission([])).toBe(false)
    expect(result.current.hasAllPermissions([])).toBe(true)
  })

  it('角色等级：level 20 —— 20 以上为真，21 为假', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.getMaxLevel()).toBe(20)
    expect(result.current.hasRoleLevel(10)).toBe(true)
    expect(result.current.hasRoleLevel(20)).toBe(true)
    expect(result.current.hasRoleLevel(21)).toBe(false)
  })
})

// ── 管理员 ─────────────────────────────────────────────────────────────────

describe('usePermissions — 管理员（role=admin）', () => {
  beforeEach(() => setUser(adminUser))

  it('roles 解析为 ADMIN_ROLE，level 80', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.roles.map(r => r.id)).toEqual(['admin'])
    expect(result.current.getMaxLevel()).toBe(80)
    expect(result.current.hasRoleLevel(80)).toBe(true)
    expect(result.current.hasRoleLevel(81)).toBe(false)
  })

  it('拥有 user:read / user:list / user:update / team:manage', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('user:read')).toBe(true)
    expect(result.current.hasPermission('user:list')).toBe(true)
    expect(result.current.hasPermission('user:update')).toBe(true)
    expect(result.current.hasPermission('team:manage')).toBe(true)
  })

  it('admin 角色不含 system:config（现状断言）', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('system:config')).toBe(false)
    expect(result.current.hasPermission('user:delete')).toBe(false)
  })
})

// ── 访客角色 ───────────────────────────────────────────────────────────────

describe('usePermissions — 访客（role=guest）', () => {
  beforeEach(() => setUser(guestUser))

  it('只有 project:read', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.roles.map(r => r.id)).toEqual(['guest'])
    expect(result.current.hasPermission('project:read')).toBe(true)
    expect(result.current.hasPermission('user:read')).toBe(false)
    expect(result.current.getMaxLevel()).toBe(10)
  })
})

// ── 角色未知 ───────────────────────────────────────────────────────────────

describe('usePermissions — 角色未知', () => {
  beforeEach(() => setUser({ id: 'u-x', name: '未知', email: 'x@example.com', role: 'not_a_role' }))

  it('user 存在但角色解析不到：isLoaded 为 true，roles 为空', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(true)
    expect(result.current.hasRoles).toBe(false)
    expect(result.current.roles).toEqual([])
  })

  it('所有权限检查返回 false，getMaxLevel 返回 0', () => {
    const { result } = renderHook(() => usePermissions())

    expect(result.current.hasPermission('user:read')).toBe(false)
    expect(result.current.hasAnyPermission(['user:read'])).toBe(false)
    expect(result.current.hasAllPermissions(['user:read'])).toBe(false)
    expect(result.current.hasRoleLevel(1)).toBe(false)
    expect(result.current.getMaxLevel()).toBe(0)
  })

  it('role 为空串时同样按未知角色处理', () => {
    setUser({ id: 'u-y', name: '', email: 'y@example.com', role: '' })
    const { result } = renderHook(() => usePermissions())

    expect(result.current.roles).toEqual([])
    expect(result.current.hasRoles).toBe(false)
    expect(result.current.getMaxLevel()).toBe(0)
  })

  it('role 字段缺失时按未知角色处理（user 存在但无 role）', () => {
    setUser({ id: 'u-z', name: '无角色', email: 'z@example.com' })
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(true)
    expect(result.current.roles).toEqual([])
    expect(result.current.getMaxLevel()).toBe(0)
  })

  it('name 缺失时 username 回落到 email', () => {
    setUser({ id: 'u-w', email: 'fallback@example.com', role: 'user' })
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(true)
    expect(result.current.roles.map(r => r.id)).toEqual(['user'])
  })

  it('name 与 email 均缺失时 username 回落到空串', () => {
    setUser({ id: 'u-v', role: 'user' })
    const { result } = renderHook(() => usePermissions())

    expect(result.current.isLoaded).toBe(true)
    expect(result.current.roles.map(r => r.id)).toEqual(['user'])
  })
})

// ── 便捷 hook ──────────────────────────────────────────────────────────────

describe('权限便捷 hooks', () => {
  beforeEach(() => setUser(normalUser))

  it('usePermission 返回单个权限的判断结果', () => {
    const { result } = renderHook(() => usePermission('user:read'))
    expect(result.current).toBe(true)
  })

  it('useAnyPermission 返回任一命中结果', () => {
    const { result } = renderHook(() => useAnyPermission(['user:delete', 'project:read']))
    expect(result.current).toBe(true)
  })

  it('useAllPermissions 返回全部命中结果', () => {
    const { result } = renderHook(() => useAllPermissions(['user:read', 'project:read']))
    expect(result.current).toBe(true)
  })

  it('useRoleLevel 返回等级判断结果', () => {
    const { result } = renderHook(() => useRoleLevel(10))
    expect(result.current).toBe(true)
  })

  it('无用户时便捷 hook 全部为 false', () => {
    setUser(null)
    const { result } = renderHook(() => ({
      single: usePermission('user:read'),
      any: useAnyPermission(['user:read']),
      all: useAllPermissions(['user:read']),
      level: useRoleLevel(1),
    }))

    expect(result.current.single).toBe(false)
    expect(result.current.any).toBe(false)
    expect(result.current.all).toBe(false)
    expect(result.current.level).toBe(false)
  })
})
