/**
 * T885 — R165-B repository-v2 直测（锁定现状）
 *
 * 真实 import被测模块，数据库用 :memory:（同 index-analyzer.test.ts 惯例）。
 * 只 mock 外部边界：无（全走真实 SQLite in-memory + 真实 audit/inheritance）。
 * 注意现状怪癖（均已在断言中锁定）：
 * 1. getUserPermissionContextV2 会查 team_members 表（本模块未建此表），
 *    测试里手动建一张空表才能跑通其余逻辑 —— 这是源码缺陷，记报告。
 * 2. auditManager 异步批量写入（1s timer），这里不校验审计落盘，只验不抛错。
 * 3. createPermission/updatePermission 成功后返回的 id 由 Date.now+random 生成。
 * 4. getPermissions 按 effective 窗口过滤，过期/未生效权限不可见。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// 本文件测真实 better-sqlite3 实现（真表、真 ORDER BY、真 IS NULL）。
// 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/*' 整体替换成了解析能力有限的
// 内存假库：不认 `effective_from IS NULL OR ...`、不认 fg_roles 的 ORDER BY level，
// 于是窗口过滤、排序与 INNER JOIN 上下文查询恒为空。这里按仓内既有范式
// （如 db/__tests__/batch-operations.test.ts）显式 unmock 真实连接层。
vi.unmock('@/lib/db')
vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../../../db')
import { getDatabaseAsync, closeDatabase } from '../../../db'
import {
  initializeFineGrainedTables,
  getPermissions,
  getPermissionsByResourceAction,
  createPermission,
  updatePermission,
  deletePermission,
  getPermissionById,
  getEnhancedRoles,
  getEnhancedRoleWithComputedPermissions,
  createEnhancedRole,
  updateEnhancedRole,
  deleteEnhancedRole,
  getEnhancedRoleById,
  getUserPermissionContextV2,
  assignRoleToUser,
  removeRoleFromUser,
} from '../repository-v2'
import { ResourceType, ActionType } from '../types'

const OP = { id: 'op_1', role: 'admin' } as const

let seq = 0
const uniq = (p: string) => `${p}_${Date.now()}_${++seq}`

function mkPermission(overrides: Partial<Parameters<typeof createPermission>[0]> = {}): Parameters<typeof createPermission>[0] {
  return {
    name: uniq('perm'),
    description: 'test perm',
    resourceType: ResourceType.TASK,
    action: ActionType.READ,
    priority: 1,
    isDeny: false,
    ...overrides,
  } as Parameters<typeof createPermission>[0]
}

function mkRole(overrides: Partial<Parameters<typeof createEnhancedRole>[0]> = {}): Parameters<typeof createEnhancedRole>[0] {
  return {
    name: uniq('role'),
    permissions: [],
    inheritsFrom: [],
    inheritanceDepth: 0,
    isSystem: false,
    level: 1,
    ...overrides,
  } as Parameters<typeof createEnhancedRole>[0]
}

beforeEach(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  const db = await getDatabaseAsync()
  // 现状怪癖1：getUserPermissionContextV2 查 team_members，但本模块不建此表
  db.exec(`CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, team_id TEXT NOT NULL,
    UNIQUE(user_id, team_id))`)
  await initializeFineGrainedTables()
})

afterEach(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

describe('initializeFineGrainedTables', () => {
  it('幂等：连续调用不抛错', async () => {
    await expect(initializeFineGrainedTables()).resolves.toBeUndefined()
    await expect(initializeFineGrainedTables()).resolves.toBeUndefined()
  })

  it('建表后 getPermissions 初始为空数组', async () => {
    await expect(getPermissions()).resolves.toEqual([])
  })
})

describe('createPermission / getPermissionById', () => {
  it('创建后回读字段一致且 id 前缀为 perm_', async () => {
    const created = await createPermission(mkPermission({ priority: 5 }), OP.id, OP.role)
    expect(created.id).toMatch(/^perm_/)
    expect(created.priority).toBe(5)
    expect(created.resourceType).toBe(ResourceType.TASK)
    expect(created.action).toBe(ActionType.READ)
    const fetched = await getPermissionById(created.id)
    expect(fetched?.id).toBe(created.id)
    expect(fetched?.name).toBe(created.name)
    expect(fetched?.priority).toBe(5)
    expect(fetched?.isDeny).toBe(false)
    expect(fetched?.description).toBe('test perm')
  })

  it('conditions/scope/metadata 以 JSON 往返', async () => {
    const created = await createPermission(
      mkPermission({
        conditions: {
          logic: 'AND',
          conditions: [{ field: 'status', operator: 'eq' as never, value: 'open' }],
        },
        scope: { resourceType: ResourceType.TASK, tenantId: 't1' },
        metadata: { tag: 'x' },
      }),
      OP.id, OP.role,
    )
    const fetched = await getPermissionById(created.id)
    expect(fetched?.conditions?.logic).toBe('AND')
    expect((fetched?.conditions?.conditions?.[0] as { value?: unknown })?.value).toBe('open')
    expect(fetched?.scope?.tenantId).toBe('t1')
    expect(fetched?.metadata).toEqual({ tag: 'x' })
  })

  it('isDeny=true 往返为 true', async () => {
    const created = await createPermission(mkPermission({ isDeny: true }), OP.id, OP.role)
    expect((await getPermissionById(created.id))?.isDeny).toBe(true)
  })

  it('getPermissionById 不存在返回 null', async () => {
    await expect(getPermissionById('perm_does_not_exist')).resolves.toBeNull()
  })
})

describe('getPermissions 窗口与排序', () => {
  it('过期与尚未生效的权限不可见，未设窗口的可见', async () => {
    const now = Date.now()
    await createPermission(mkPermission({ name: uniq('expired'), effectiveFrom: new Date(now - 10000), effectiveUntil: new Date(now - 5000) }), OP.id, OP.role)
    await createPermission(mkPermission({ name: uniq('future'), effectiveFrom: new Date(now + 60_000) }), OP.id, OP.role)
    const visibleName = uniq('visible')
    await createPermission(mkPermission({ name: visibleName }), OP.id, OP.role)

    const all = await getPermissions()
    const names = all.map((p) => p.name)
    expect(names).toContain(visibleName)
    expect(names.some((n) => n.startsWith('expired'))).toBe(false)
    expect(names.some((n) => n.startsWith('future'))).toBe(false)
  })

  it('按 priority DESC 排序', async () => {
    const low = uniq('low'); const high = uniq('high')
    await createPermission(mkPermission({ name: low, priority: 1 }), OP.id, OP.role)
    await createPermission(mkPermission({ name: high, priority: 99 }), OP.id, OP.role)
    const names = (await getPermissions()).map((p) => p.name)
    expect(names.indexOf(high)).toBeLessThan(names.indexOf(low))
  })

  it('getPermissionsByResourceAction 只返回匹配 resource+action', async () => {
    await createPermission(mkPermission({ resourceType: ResourceType.TASK, action: ActionType.READ }), OP.id, OP.role)
    await createPermission(mkPermission({ resourceType: ResourceType.TASK, action: ActionType.DELETE }), OP.id, OP.role)
    await createPermission(mkPermission({ resourceType: ResourceType.USER, action: ActionType.READ }), OP.id, OP.role)
    const rows = await getPermissionsByResourceAction(ResourceType.TASK, ActionType.READ)
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.every((p) => p.resourceType === ResourceType.TASK && p.action === ActionType.READ)).toBe(true)
    await expect(getPermissionsByResourceAction(ResourceType.TASK, ActionType.EXPORT)).resolves.toEqual([])
  })
})

describe('updatePermission', () => {
  it('更新 name/priority/isDeny 后回读一致', async () => {
    const created = await createPermission(mkPermission({ priority: 1 }), OP.id, OP.role)
    const updated = await updatePermission(created.id, { name: 'renamed', priority: 7, isDeny: true } as unknown as Parameters<typeof updatePermission>[1], OP.id, OP.role)
    expect(updated?.name).toBe('renamed')
    expect(updated?.priority).toBe(7)
    expect(updated?.isDeny).toBe(true)
    expect((await getPermissionById(created.id))?.name).toBe('renamed')
  })

  it('不存在的 id 返回 null（不抛错）', async () => {
    await expect(updatePermission('perm_nope', { name: 'x' } as unknown as Parameters<typeof updatePermission>[1], OP.id, OP.role)).resolves.toBeNull()
  })

  it('只传部分字段时其余字段保持不变', async () => {
    const created = await createPermission(mkPermission({ priority: 3, description: 'keepme' }), OP.id, OP.role)
    const updated = await updatePermission(created.id, { priority: 4 } as unknown as Parameters<typeof updatePermission>[1], OP.id, OP.role)
    expect(updated?.priority).toBe(4)
    expect(updated?.description).toBe('keepme')
    expect(updated?.name).toBe(created.name)
  })
})

describe('deletePermission', () => {
  it('删除已有权限返回 true 且回读为 null', async () => {
    const created = await createPermission(mkPermission(), OP.id, OP.role)
    await expect(deletePermission(created.id, OP.id, OP.role)).resolves.toBe(true)
    await expect(getPermissionById(created.id)).resolves.toBeNull()
  })

  it('删除不存在返回 false', async () => {
    await expect(deletePermission('perm_nope', OP.id, OP.role)).resolves.toBe(false)
  })
})

describe('EnhancedRole CRUD', () => {
  it('创建角色回读：permissions/inheritsFrom/level/isSystem', async () => {
    const perm = await createPermission(mkPermission(), OP.id, OP.role)
    const role = await createEnhancedRole(mkRole({ permissions: [perm.id], level: 3 }), OP.id, OP.role)
    expect(role.id).toMatch(/^role_/)
    const fetched = await getEnhancedRoleById(role.id)
    expect(fetched?.permissions).toEqual([perm.id])
    expect(fetched?.level).toBe(3)
    expect(fetched?.isSystem).toBe(false)
    expect(fetched?.inheritanceDepth).toBe(0)
  })

  it('getEnhancedRoleById 不存在返回 null', async () => {
    await expect(getEnhancedRoleById('role_nope')).resolves.toBeNull()
  })

  it('getEnhancedRoles 按 level DESC', async () => {
    const loName = uniq('role_lo'); const hiName = uniq('role_hi')
    await createEnhancedRole(mkRole({ name: loName, level: 1 }), OP.id, OP.role)
    await createEnhancedRole(mkRole({ name: hiName, level: 9 }), OP.id, OP.role)
    const names = (await getEnhancedRoles()).map((r) => r.name)
    expect(names.indexOf(hiName)).toBeLessThan(names.indexOf(loName))
  })

  it('updateEnhancedRole 更新 name/level/permissions', async () => {
    const role = await createEnhancedRole(mkRole({ level: 1 }), OP.id, OP.role)
    const updated = await updateEnhancedRole(role.id, { name: 'new-name', level: 5, permissions: ['p_new'] } as unknown as Parameters<typeof updateEnhancedRole>[1], OP.id, OP.role)
    expect(updated?.name).toBe('new-name')
    expect(updated?.level).toBe(5)
    expect(updated?.permissions).toEqual(['p_new'])
  })

  it('updateEnhancedRole 不存在返回 null', async () => {
    await expect(updateEnhancedRole('role_nope', { name: 'x' } as unknown as Parameters<typeof updateEnhancedRole>[1], OP.id, OP.role)).resolves.toBeNull()
  })

  it('deleteEnhancedRole 删除非系统角色返回 true；系统角色返回 false', async () => {
    const normal = await createEnhancedRole(mkRole(), OP.id, OP.role)
    await expect(deleteEnhancedRole(normal.id, OP.id, OP.role)).resolves.toBe(true)
    await expect(getEnhancedRoleById(normal.id)).resolves.toBeNull()

    const sys = await createEnhancedRole(mkRole({ isSystem: true }), OP.id, OP.role)
    await expect(deleteEnhancedRole(sys.id, OP.id, OP.role)).resolves.toBe(false)
    expect(await getEnhancedRoleById(sys.id)).not.toBeNull()
  })

  it('deleteEnhancedRole 不存在返回 false', async () => {
    await expect(deleteEnhancedRole('role_nope', OP.id, OP.role)).resolves.toBe(false)
  })
})

describe('继承与 computedPermissions', () => {
  it('子角色 computedPermissions 包含自身与父角色权限（extend）', async () => {
    const pParent = await createPermission(mkPermission({ name: uniq('pp') }), OP.id, OP.role)
    const pChild = await createPermission(mkPermission({ name: uniq('pc') }), OP.id, OP.role)
    const parent = await createEnhancedRole(mkRole({ permissions: [pParent.id] }), OP.id, OP.role)
    const child = await createEnhancedRole(mkRole({ permissions: [pChild.id], inheritsFrom: [parent.id] }), OP.id, OP.role)

    const withComputed = await getEnhancedRoleWithComputedPermissions(child.id)
    expect(withComputed?.computedPermissions).toContain(pChild.id)
    expect(withComputed?.computedPermissions).toContain(pParent.id)
  })

  it('getEnhancedRoleWithComputedPermissions 不存在返回 null', async () => {
    await expect(getEnhancedRoleWithComputedPermissions('role_nope')).resolves.toBeNull()
  })

  it('无继承的角色 computedPermissions 等于自身 permissions', async () => {
    const p = await createPermission(mkPermission(), OP.id, OP.role)
    const role = await createEnhancedRole(mkRole({ permissions: [p.id] }), OP.id, OP.role)
    const withComputed = await getEnhancedRoleWithComputedPermissions(role.id)
    expect(withComputed?.computedPermissions).toEqual([p.id])
  })
})

describe('getUserPermissionContextV2 / 角色分配', () => {
  it('无角色用户返回 null', async () => {
    await expect(getUserPermissionContextV2('user_nobody')).resolves.toBeNull()
  })

  it('分配角色后上下文包含该角色且 permissions 为该角色权限并集', async () => {
    const p = await createPermission(mkPermission(), OP.id, OP.role)
    const role = await createEnhancedRole(mkRole({ permissions: [p.id] }), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, role.id, OP.id)
    const ctx = await getUserPermissionContextV2(userId)
    expect(ctx?.userId).toBe(userId)
    expect(ctx?.roles).toContain(role.id)
    expect(ctx?.permissions).toContain(p.id)
  })

  it('重复分配同一角色不抛错，但并不去重（现状怪癖：唯一约束含可空 tenant_id，NULL 不触发冲突）', async () => {
    const role = await createEnhancedRole(mkRole(), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, role.id, OP.id)
    await expect(assignRoleToUser(userId, role.id, OP.id)).resolves.toBeUndefined()
    const ctx = await getUserPermissionContextV2(userId)
    // 现状锁定：fg_user_roles UNIQUE(user_id, role_id, tenant_id)，tenant_id 为 NULL 时
    // SQLite 视为互不相等，重复分配真的插入了两行；上下文 roles 也随之出现两次。
    expect(ctx?.roles.filter((r) => r === role.id)).toHaveLength(2)
  })

  it('tenantId 在分配时记录，上下文可读回首个租户', async () => {
    const role = await createEnhancedRole(mkRole(), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, role.id, OP.id, 'tenant_alpha')
    const ctx = await getUserPermissionContextV2(userId)
    expect(ctx?.tenantId).toBe('tenant_alpha')
  })

  it('同一用户跨租户分配两角色：tenantId 取首个（现状怪癖：Set 取 [0]）', async () => {
    const r1 = await createEnhancedRole(mkRole(), OP.id, OP.role)
    const r2 = await createEnhancedRole(mkRole(), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, r1.id, OP.id, 'tenant_one')
    await assignRoleToUser(userId, r2.id, OP.id, 'tenant_two')
    const ctx = await getUserPermissionContextV2(userId)
    expect(ctx?.roles).toHaveLength(2)
    // 现状：只暴露 first tenant，不校验具体哪一个（DISTINCT 无序）
    expect(['tenant_one', 'tenant_two']).toContain(ctx?.tenantId)
  })

  it('removeRoleFromUser 后上下文不再包含该角色；全移除后返回 null', async () => {
    const role = await createEnhancedRole(mkRole(), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, role.id, OP.id)
    await removeRoleFromUser(userId, role.id, OP.id)
    await expect(getUserPermissionContextV2(userId)).resolves.toBeNull()
  })

  it('removeRoleFromUser 对不存在的分配不抛错', async () => {
    await expect(removeRoleFromUser('user_x', 'role_x', OP.id)).resolves.toBeUndefined()
  })

  it('继承角色分配给用户时上下文 permissions 含父权限', async () => {
    const pParent = await createPermission(mkPermission(), OP.id, OP.role)
    const parent = await createEnhancedRole(mkRole({ permissions: [pParent.id] }), OP.id, OP.role)
    const child = await createEnhancedRole(mkRole({ permissions: [], inheritsFrom: [parent.id] }), OP.id, OP.role)
    const userId = uniq('user')
    await assignRoleToUser(userId, child.id, OP.id)
    const ctx = await getUserPermissionContextV2(userId)
    expect(ctx?.permissions).toContain(pParent.id)
  })
})
