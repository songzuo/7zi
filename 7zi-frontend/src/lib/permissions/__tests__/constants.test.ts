/**
 * 权限常量契约 — 规范单元测试（R355-B）
 *
 * 被测实现：`src/lib/permissions/constants.ts`（生产代码零改动）。
 *
 * 契约维度：
 * - SYSTEM_PERMISSIONS：id 唯一、resourceType/actionType 均为枚举成员、isSystem 全为 true
 * - SYSTEM_ROLES：id 唯一、level 唯一、每个角色引用的权限必须真实存在于 SYSTEM_PERMISSIONS
 * - Permissions 快捷常量：值必须与 SYSTEM_PERMISSIONS 的 id 对齐
 *
 * ⚠️ 已发现但**未修改**的生产实现不自洽（详见报告「疑似生产 Bug」章节）：
 * 部分 SYSTEM_PERMISSIONS 的 id 与其自身 `${resourceType}:${actionType}` 不一致
 * （system:config / system:log / mcp:execute）。本文件按**现状如实断言**，
 * 以便该缺陷一旦被修复时立刻暴露。
 */

import { describe, it, expect } from 'vitest'
import {
  SYSTEM_PERMISSIONS,
  SYSTEM_ROLES,
  SUPER_ADMIN_ROLE,
  ADMIN_ROLE,
  TEAM_LEADER_ROLE,
  DEVELOPER_ROLE,
  USER_ROLE,
  GUEST_ROLE,
  Permissions,
} from '../constants'
import { ResourceType, ActionType, type RoleDefinition, type UserWithRoles } from '../types'
import { isValidPermission, canExecuteAction } from '../index'
import { UserRole, type User } from '../../auth'

const baseUser: User = {
  id: 'u-contract',
  username: 'contract',
  email: 'contract@example.com',
  role: UserRole.ADMIN,
  permissions: [],
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

const resourceTypeValues = new Set<string>(Object.values(ResourceType))
const actionTypeValues = new Set<string>(Object.values(ActionType))
const permissionIds = new Set<string>(SYSTEM_PERMISSIONS.map(p => p.id))

// ── SYSTEM_PERMISSIONS ─────────────────────────────────────────────────────

describe('SYSTEM_PERMISSIONS 契约', () => {
  it('非空且 id 唯一', () => {
    expect(SYSTEM_PERMISSIONS.length).toBeGreaterThan(0)
    const ids = SYSTEM_PERMISSIONS.map(p => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('每条权限的 resourceType 都是 ResourceType 枚举成员', () => {
    for (const p of SYSTEM_PERMISSIONS) {
      expect(resourceTypeValues.has(p.resourceType), `${p.id} 的 resourceType 非法`).toBe(true)
    }
  })

  it('每条权限的 actionType 都是 ActionType 枚举成员', () => {
    for (const p of SYSTEM_PERMISSIONS) {
      expect(actionTypeValues.has(p.actionType), `${p.id} 的 actionType 非法`).toBe(true)
    }
  })

  it('每条权限的 isSystem 均为 true', () => {
    for (const p of SYSTEM_PERMISSIONS) {
      expect(p.isSystem, `${p.id} 的 isSystem 应为 true`).toBe(true)
    }
  })

  it('每条权限都有非空 id / name / description', () => {
    for (const p of SYSTEM_PERMISSIONS) {
      expect(p.id).toBeTruthy()
      expect(p.name).toBeTruthy()
      expect(p.description).toBeTruthy()
    }
  })

  it('权限 id 形如 `resource:action`（两段、单冒号）', () => {
    for (const p of SYSTEM_PERMISSIONS) {
      expect(p.id.split(':'), `${p.id} 段数异常`).toHaveLength(2)
    }
  })

  it('id 的 action 段是合法 ActionType（现状断言：system:config / system:log 不合法）', () => {
    const invalidActionIds = new Set<string>()
    for (const p of SYSTEM_PERMISSIONS) {
      const [, action] = p.id.split(':')
      if (!actionTypeValues.has(action)) {
        invalidActionIds.add(p.id)
      }
    }
    // 'config' / 'log' 都不是 ActionType 成员 → isValidPermission('system:config') 为 false
    expect([...invalidActionIds].sort()).toEqual(['system:config', 'system:log'])
  })

  it('不自洽的三条在 isValidPermission / canExecuteAction 下均判定为不合法（现状断言，见报告「疑似生产 Bug」）', () => {
    // 实测：isValidPermission('system:config'|'system:log'|'mcp:execute') === false
    expect(isValidPermission('system:config')).toBe(false)
    expect(isValidPermission('system:log')).toBe(false)
    expect(isValidPermission('mcp:execute')).toBe(false)

    // 即使 super_admin 拥有这三个权限 id，用枚举组合算出的权限串也对不上 → 一律拒绝
    const superAdmin: UserWithRoles = {
      ...baseUser,
      roleIds: ['super_admin'],
      roles: [SUPER_ADMIN_ROLE as RoleDefinition],
    }
    expect(canExecuteAction(superAdmin, ResourceType.SYSTEM_CONFIG, ActionType.MANAGE).allowed).toBe(
      false
    )
    expect(canExecuteAction(superAdmin, ResourceType.SYSTEM_LOG, ActionType.READ).allowed).toBe(false)
    expect(canExecuteAction(superAdmin, ResourceType.MCP_TOOL, ActionType.EXECUTE).allowed).toBe(false)
  })

  it('id 的 resource 段是合法 ResourceType（现状断言：mcp:execute 的 mcp 不合法）', () => {
    const invalidResourceIds = new Set<string>()
    for (const p of SYSTEM_PERMISSIONS) {
      const [resource] = p.id.split(':')
      if (!resourceTypeValues.has(resource)) {
        invalidResourceIds.add(p.id)
      }
    }
    expect([...invalidResourceIds]).toEqual(['mcp:execute'])
  })

  it('已知不自洽项如实断言：id 前缀与 resourceType 不一致的三条', () => {
    // 现状：这三条的 id 前缀与声明的 resourceType 枚举值对不上，
    // 导致 canExecuteAction(user, ResourceType.SYSTEM_CONFIG, ActionType.MANAGE)
    // 计算出的 'system_config:manage' 永远匹配不到 id 'system:config'。
    const mismatched = SYSTEM_PERMISSIONS.filter(
      p => `${p.resourceType}:${p.actionType}` !== p.id
    )
    expect(mismatched.map(p => p.id)).toEqual(['system:config', 'system:log', 'mcp:execute'])
  })

  it('其余权限的 id 与 `${resourceType}:${actionType}` 自洽', () => {
    const mismatchedIds = new Set(['system:config', 'system:log', 'mcp:execute'])
    for (const p of SYSTEM_PERMISSIONS) {
      if (mismatchedIds.has(p.id)) continue
      expect(`${p.resourceType}:${p.actionType}`, `${p.id} 不自洽`).toBe(p.id)
    }
  })
})

// ── SYSTEM_ROLES ───────────────────────────────────────────────────────────

describe('SYSTEM_ROLES 契约', () => {
  it('非空且 id 唯一', () => {
    expect(SYSTEM_ROLES.length).toBeGreaterThan(0)
    const ids = SYSTEM_ROLES.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('level 唯一', () => {
    const levels = SYSTEM_ROLES.map(r => r.level)
    expect(new Set(levels).size).toBe(levels.length)
  })

  it('每个角色的 isSystem 均为 true 且有非空 name / description', () => {
    for (const r of SYSTEM_ROLES) {
      expect(r.isSystem, `${r.id} 的 isSystem 应为 true`).toBe(true)
      expect(r.name).toBeTruthy()
      expect(r.description).toBeTruthy()
    }
  })

  it('每个角色引用的权限都真实存在于 SYSTEM_PERMISSIONS', () => {
    for (const r of SYSTEM_ROLES) {
      for (const perm of r.permissions) {
        expect(permissionIds.has(perm), `${r.id} 引用了不存在的权限 ${perm}`).toBe(true)
      }
    }
  })

  it('角色内权限列表无重复', () => {
    for (const r of SYSTEM_ROLES) {
      expect(new Set(r.permissions).size, `${r.id} 权限列表有重复`).toBe(r.permissions.length)
    }
  })

  it('SYSTEM_ROLES 内容与导出的单角色常量一致（顺序也一致）', () => {
    expect(SYSTEM_ROLES).toEqual([
      SUPER_ADMIN_ROLE,
      ADMIN_ROLE,
      TEAM_LEADER_ROLE,
      DEVELOPER_ROLE,
      USER_ROLE,
      GUEST_ROLE,
    ])
  })

  it('level 由高到低递减', () => {
    const levels = SYSTEM_ROLES.map(r => r.level)
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]).toBeLessThan(levels[i - 1])
    }
  })

  it('各角色的具体权限集合（现状断言）', () => {
    expect(SUPER_ADMIN_ROLE.permissions).toHaveLength(SYSTEM_PERMISSIONS.length)
    expect(ADMIN_ROLE.permissions).toContain('user:update')
    expect(ADMIN_ROLE.permissions).not.toContain('system:config')
    expect(TEAM_LEADER_ROLE.permissions).toEqual([
      'team:update',
      'team:manage',
      'project:create',
      'project:update',
      'project:delete',
      'data:export',
      'mcp:execute',
    ])
    expect(DEVELOPER_ROLE.permissions).toEqual(['project:read', 'data:export', 'mcp:execute'])
    expect(USER_ROLE.permissions).toEqual(['user:read', 'project:read', 'team:read'])
    expect(GUEST_ROLE.permissions).toEqual(['project:read'])
  })

  it('各角色 level 依次为 100 / 80 / 60 / 40 / 20 / 10', () => {
    expect([
      SUPER_ADMIN_ROLE.level,
      ADMIN_ROLE.level,
      TEAM_LEADER_ROLE.level,
      DEVELOPER_ROLE.level,
      USER_ROLE.level,
      GUEST_ROLE.level,
    ]).toEqual([100, 80, 60, 40, 20, 10])
  })
})

// ── Permissions 快捷常量 ──────────────────────────────────────────────────

describe('Permissions 快捷常量', () => {
  it('所有取值都对应一个真实存在的系统权限 id', () => {
    for (const [key, value] of Object.entries(Permissions)) {
      expect(permissionIds.has(value), `${key} = ${value} 不在 SYSTEM_PERMISSIONS 中`).toBe(true)
    }
  })

  it('快捷常量与系统权限一一覆盖（无遗漏）', () => {
    const shortcutValues = new Set(Object.values(Permissions))
    for (const p of SYSTEM_PERMISSIONS) {
      expect(shortcutValues.has(p.id), `快捷常量缺少 ${p.id}`).toBe(true)
    }
  })

  it('典型取值断言', () => {
    expect(Permissions.USER_READ).toBe('user:read')
    expect(Permissions.TEAM_MANAGE).toBe('team:manage')
    expect(Permissions.PROJECT_DELETE).toBe('project:delete')
    expect(Permissions.DATA_EXPORT).toBe('data:export')
    expect(Permissions.DATA_IMPORT).toBe('data:import')
    expect(Permissions.SYSTEM_CONFIG).toBe('system:config')
    expect(Permissions.SYSTEM_LOG).toBe('system:log')
    expect(Permissions.MCP_EXECUTE).toBe('mcp:execute')
  })

  it('快捷常量取值无重复', () => {
    const values = Object.values(Permissions)
    expect(new Set(values).size).toBe(values.length)
  })
})
