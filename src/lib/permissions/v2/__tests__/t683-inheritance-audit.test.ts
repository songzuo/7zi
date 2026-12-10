/**
 * T683 — 权限 v2 继承 / 角色映射 / 审计写入 覆盖补齐
 *
 * 直接引用生产实现 inheritance.ts 与 audit.ts。
 * 仅 mock 外部边界：数据库 client（../../db 的 getDatabaseAsync）。
 * 定时器用 fake timers，不 mock 被测逻辑。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  EnhancedRoleDefinition,
  FineGrainedPermission,
  PermissionChangeType,
  ResourceType,
  ActionType,
  PermissionCheckRequest,
  PermissionCheckResultV2,
} from '../types'
import { InheritanceManager, createInheritanceManager } from '../inheritance'
import { AuditLogManager, createAuditLogManager } from '../audit'

const dbMock = vi.hoisted(() => {
  const state = {
    runs: [] as Array<{ sql: string; params: unknown[] }>,
    allRows: [] as Array<Record<string, unknown>>,
    allParams: [] as Array<unknown[]>,
    failOnInsert: false,
    stmtRun: vi.fn(),
    stmtAll: vi.fn(),
    prepare: vi.fn(),
    exec: vi.fn(),
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    getDatabaseAsync: vi.fn(),
  }
  state.stmtRun = vi.fn((...params: unknown[]) => {
    if (state.failOnInsert && params.length > 10) {
      throw new Error('audit insert failed')
    }
    state.runs.push({ sql: '', params })
  })
  state.prepare = vi.fn((sql: string) => ({
    run: (...params: unknown[]) => {
      if (state.failOnInsert && state.runs.length >= 0 && sql.includes('INSERT')) {
        throw new Error('audit insert failed')
      }
      state.runs.push({ sql, params })
    },
    all: (...params: unknown[]) => {
      state.allParams.push(params)
      return state.allRows
    },
  }))
  state.getDatabaseAsync = vi.fn(async () => ({
    prepare: state.prepare,
    exec: state.exec,
    beginTransaction: state.beginTransaction,
    commit: state.commit,
    rollback: state.rollback,
  }))
  return state
})

vi.mock('../../../db', () => ({
  getDatabaseAsync: dbMock.getDatabaseAsync,
}))

function mkRole(
  id: string,
  overrides: Partial<EnhancedRoleDefinition> = {}
): EnhancedRoleDefinition {
  const now = new Date('2026-06-01T00:00:00.000Z')
  return {
    id,
    name: id,
    permissions: [`perm_${id}`],
    inheritanceDepth: 0,
    isSystem: false,
    level: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function mkPerm(id: string, overrides: Partial<FineGrainedPermission> = {}): FineGrainedPermission {
  return {
    id,
    name: id,
    resourceType: ResourceType.TASK,
    action: ActionType.READ,
    ...overrides,
  }
}

describe('T683 InheritanceManager 继承图遍历', () => {
  let manager: InheritanceManager

  beforeEach(() => {
    manager = createInheritanceManager()
  })

  it('getAllParentRoles 递归返回全部祖先', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('parent', 'grandparent')
    expect(manager.getAllParentRoles('child')).toEqual(
      expect.arrayContaining(['parent', 'grandparent'])
    )
  })

  it('无继承关系时 getAllParentRoles 返回空数组', () => {
    expect(manager.getAllParentRoles('orphan')).toEqual([])
  })

  it('getAllChildRoles 返回全部后代', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('grandchild', 'child')
    expect(manager.getAllChildRoles('parent')).toEqual(
      expect.arrayContaining(['child', 'grandchild'])
    )
  })

  it('isInheritedFrom=true 当祖先在链上，false 当不在', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('parent', 'grandparent')
    expect(manager.isInheritedFrom('child', 'grandparent')).toBe(true)
    expect(manager.isInheritedFrom('child', 'stranger')).toBe(false)
  })

  it('addInheritance 检测直接循环并抛出', () => {
    manager.addInheritance('role_a', 'role_b')
    expect(() => manager.addInheritance('role_b', 'role_a')).toThrow(
      'Circular inheritance detected'
    )
  })

  it('addInheritance 检测三环循环并抛出', () => {
    manager.addInheritance('a', 'b')
    manager.addInheritance('b', 'c')
    expect(() => manager.addInheritance('c', 'a')).toThrow(
      'Circular inheritance detected'
    )
  })

  it('removeInheritance 后祖先查询不再包含该父角色', () => {
    manager.addInheritance('child', 'parent')
    manager.removeInheritance('child', 'parent')
    expect(manager.getAllParentRoles('child')).toEqual([])
  })

  it('getInheritancePath 返回从自身到根的路径', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('parent', 'root')
    const paths = manager.getInheritancePath('child')
    expect(paths).toEqual([['child', 'parent', 'root']])
  })

  it('getInheritanceDepth 计算最大继承深度', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('parent', 'root')
    expect(manager.getInheritanceDepth('child')).toBe(2)
  })

  it('getInheritanceStats 统计关系数与深度', () => {
    manager.addInheritance('child', 'parent')
    manager.addInheritance('parent', 'root')
    const stats = manager.getInheritanceStats()
    expect(stats.totalRoles).toBe(2)
    expect(stats.totalInheritanceRelations).toBe(2)
    expect(stats.maxDepth).toBe(2)
    expect(stats.rolesWithInheritance).toBe(2)
  })

  it('超 maxDepth 的链在递归查询时抛出', () => {
    const shallow = createInheritanceManager({ maxDepth: 1 })
    shallow.addInheritance('l1', 'l2')
    shallow.addInheritance('l2', 'l3')
    expect(() => shallow.getAllParentRoles('l1')).toThrow(
      'Maximum inheritance depth exceeded'
    )
  })

  it('validateInheritance 报告不存在的父角色', () => {
    manager.addInheritance('child', 'ghost')
    const roles = new Map([['child', mkRole('child')]])
    const result = manager.validateInheritance(roles)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toContain('ghost')
  })

  it('validateInheritance 全部存在时 valid=true', () => {
    manager.addInheritance('child', 'parent')
    const roles = new Map([
      ['child', mkRole('child')],
      ['parent', mkRole('parent')],
    ])
    expect(manager.validateInheritance(roles)).toEqual({ valid: true, errors: [] })
  })

  it('reset 后图为空', () => {
    manager.addInheritance('child', 'parent')
    manager.reset()
    expect(manager.getAllParentRoles('child')).toEqual([])
    expect(manager.getInheritanceStats().totalInheritanceRelations).toBe(0)
  })
})

describe('T683 InheritanceManager computeRolePermissions 模式语义', () => {
  function setup() {
    const manager = createInheritanceManager()
    const child = mkRole('child', { permissions: ['perm_child'], inheritsFrom: ['parent'] })
    const parent = mkRole('parent', { permissions: ['perm_parent', 'shared'] })
    const roles = new Map<string, EnhancedRoleDefinition>([
      ['child', child],
      ['parent', parent],
    ])
    const perms = new Map<string, FineGrainedPermission>()
    return { manager, child, parent, roles, perms }
  }

  it('extend 模式（默认）合并父子权限', async () => {
    const { manager, roles, perms } = setup()
    manager.addInheritance('child', 'parent', 'extend')
    const result = await manager.computeRolePermissions('child', roles, perms)
    expect([...result].sort()).toEqual(['perm_child', 'perm_parent', 'shared'])
  })

  it('restrict 模式只保留父子共同权限', async () => {
    const manager = createInheritanceManager()
    const child = mkRole('child', { permissions: ['shared', 'child_only'], inheritsFrom: ['parent'] })
    const parent = mkRole('parent', { permissions: ['shared', 'parent_only'] })
    const roles = new Map<string, EnhancedRoleDefinition>([
      ['child', child],
      ['parent', parent],
    ])
    manager.addInheritance('child', 'parent', 'restrict')
    const result = await manager.computeRolePermissions('child', roles, new Map())
    expect([...result]).toEqual(['shared'])
  })

  it('override 模式用父权限覆盖子权限', async () => {
    const manager = createInheritanceManager()
    const child = mkRole('child', { permissions: ['child_only'], inheritsFrom: ['parent'] })
    const parent = mkRole('parent', { permissions: ['perm_parent'] })
    const roles = new Map<string, EnhancedRoleDefinition>([
      ['child', child],
      ['parent', parent],
    ])
    manager.addInheritance('child', 'parent', 'override')
    const result = await manager.computeRolePermissions('child', roles, new Map())
    expect([...result]).toEqual(['perm_parent'])
  })

  it('角色不存在时 computeRolePermissions 返回空集合', async () => {
    const manager = createInheritanceManager()
    const result = await manager.computeRolePermissions('missing', new Map(), new Map())
    expect(result.size).toBe(0)
  })

  it('policies 附加权限按 metadata.policyId 并入', async () => {
    const manager = createInheritanceManager()
    const child = mkRole('child', { permissions: ['perm_child'], policies: ['pol_1'] })
    const roles = new Map<string, EnhancedRoleDefinition>([['child', child]])
    const perms = new Map<string, FineGrainedPermission>([
      ['p_policy', mkPerm('p_policy', { metadata: { policyId: 'pol_1' } })],
      ['p_other', mkPerm('p_other', { metadata: { policyId: 'pol_2' } })],
    ])
    const result = await manager.computeRolePermissions('child', roles, perms)
    expect(result.has('p_policy')).toBe(true)
    expect(result.has('p_other')).toBe(false)
  })

  it('三级继承链权限传递到底', async () => {
    const manager = createInheritanceManager()
    const roles = new Map<string, EnhancedRoleDefinition>([
      ['leaf', mkRole('leaf', { permissions: ['p_leaf'], inheritsFrom: ['mid'] })],
      ['mid', mkRole('mid', { permissions: ['p_mid'], inheritsFrom: ['root'] })],
      ['root', mkRole('root', { permissions: ['p_root'] })],
    ])
    manager.addInheritance('leaf', 'mid', 'extend')
    manager.addInheritance('mid', 'root', 'extend')
    const result = await manager.computeRolePermissions('leaf', roles, new Map())
    expect([...result].sort()).toEqual(['p_leaf', 'p_mid', 'p_root'])
  })
})

describe('T683 AuditLogManager 写入语义（mock db client）', () => {
  beforeEach(() => {
    dbMock.runs.length = 0
    dbMock.allRows.length = 0
    dbMock.allParams.length = 0
    dbMock.failOnInsert = false
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function baseLog(overrides: object = {}) {
    return {
      changeType: PermissionChangeType.ROLE_ASSIGNED,
      operatorId: 'admin_1',
      operatorRole: 'admin',
      targetType: 'user' as const,
      targetId: 'user_9',
      beforeValue: { roles: [] },
      afterValue: { roles: ['editor'] },
      reason: 'promotion',
      permissionIds: ['perm_a', 'perm_b'],
      roleIds: ['editor'],
      tenantId: 'tenant_1',
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
      metadata: { source: 'test' },
      ...overrides,
    }
  }

  it('同步模式 logChange 立即 INSERT 且参数按序拼接', async () => {
    const mgr = createAuditLogManager({ enabled: true, asyncWrite: false })
    await mgr.logChange(baseLog())
    const inserts = dbMock.runs.filter(r => r.sql.includes('INSERT'))
    expect(inserts.length).toBe(1)
    const params = inserts[0].params
    expect(params[1]).toBe(PermissionChangeType.ROLE_ASSIGNED)
    expect(params[2]).toBe('admin_1')
    expect(params[8]).toBe('promotion')
    expect(params[9]).toBe('perm_a,perm_b')
    expect(params[10]).toBe('editor')
    expect(params[12]).toBe('127.0.0.1')
    expect(params[13]).toBe('vitest')
    expect(JSON.parse(params[6] as string)).toEqual({ roles: [] })
    expect(JSON.parse(params[7] as string)).toEqual({ roles: ['editor'] })
  })

  it('enabled=false 时 logChange 不写库', async () => {
    const mgr = createAuditLogManager({ enabled: false, asyncWrite: false })
    await mgr.logChange(baseLog())
    expect(dbMock.runs.filter(r => r.sql.includes('INSERT')).length).toBe(0)
  })

  it('includeFullDetails=false 时 before/after/metadata 不落库', async () => {
    const mgr = createAuditLogManager({
      enabled: true,
      asyncWrite: false,
      includeFullDetails: false,
    })
    await mgr.logChange(baseLog())
    const insert = dbMock.runs.find(r => r.sql.includes('INSERT'))!
    expect(insert.params[6]).toBeUndefined()
    expect(insert.params[7]).toBeUndefined()
    expect(insert.params[14]).toBeUndefined()
  })

  it('异步模式 1 秒定时器后 flush 批量写入同一事务', async () => {
    const mgr = createAuditLogManager({ enabled: true, asyncWrite: true, batchSize: 100 })
    await mgr.logChange(baseLog())
    expect(dbMock.runs.filter(r => r.sql.includes('INSERT')).length).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    const inserts = dbMock.runs.filter(r => r.sql.includes('INSERT'))
    expect(inserts.length).toBe(1)
    expect(dbMock.beginTransaction).toHaveBeenCalled()
    expect(dbMock.commit).toHaveBeenCalled()
  })

  it('异步模式达到 batchSize 立即 flush', async () => {
    const mgr = createAuditLogManager({ enabled: true, asyncWrite: true, batchSize: 2 })
    await mgr.logChange(baseLog({ targetId: 'u1' }))
    await mgr.logChange(baseLog({ targetId: 'u2' }))
    const inserts = dbMock.runs.filter(r => r.sql.includes('INSERT'))
    expect(inserts.length).toBe(2)
  })

  it('批量写入失败时回滚并把日志重新入队', async () => {
    const mgr = createAuditLogManager({ enabled: true, asyncWrite: true, batchSize: 1 })
    dbMock.failOnInsert = true
    await expect(mgr.logChange(baseLog())).rejects.toThrow('audit insert failed')
    expect(dbMock.rollback).toHaveBeenCalled()
    // 失败后仍可再次 flush（队列未丢）
    dbMock.failOnInsert = false
    dbMock.runs.length = 0
    await mgr.flush()
    expect(dbMock.runs.filter(r => r.sql.includes('INSERT')).length).toBe(1)
  })

  it('logCheck 在 logPermissionChecks=false 时不落库', async () => {
    const mgr = createAuditLogManager({
      enabled: true,
      asyncWrite: false,
      logPermissionChecks: false,
    })
    const req: PermissionCheckRequest = {
      user: { userId: 'u1', roles: ['member'], permissions: [], attributes: {} },
      resource: { resourceType: ResourceType.TASK, resourceId: 't1', attributes: {} },
      action: ActionType.READ,
    }
    const res: PermissionCheckResultV2 = {
      allowed: true,
      source: 'direct',
      matchedPermissionId: 'p1',
      evaluationTimeMs: 1,
    }
    await mgr.logCheck(req, res)
    expect(dbMock.runs.filter(r => r.sql.includes('INSERT')).length).toBe(0)
  })

  it('logCheck 开启时以 permission_check 类型落库且 operator 取首角色', async () => {
    const mgr = createAuditLogManager({
      enabled: true,
      asyncWrite: false,
      logPermissionChecks: true,
    })
    const req: PermissionCheckRequest = {
      user: { userId: 'u1', roles: ['editor', 'member'], permissions: [], attributes: {} },
      resource: { resourceType: ResourceType.TASK, resourceId: 't1', attributes: {} },
      action: ActionType.DELETE,
    }
    const res: PermissionCheckResultV2 = {
      allowed: false,
      source: 'deny',
      denyReason: 'No matching permission found',
      evaluationTimeMs: 2,
    }
    await mgr.logCheck(req, res)
    const insert = dbMock.runs.find(r => r.sql.includes('INSERT'))!
    expect(insert.params[1]).toBe('permission_check')
    expect(insert.params[3]).toBe('editor')
    expect(JSON.parse(insert.params[7] as string)).toEqual({ allowed: false, source: 'deny' })
  })

  it('queryLogs 按 changeType/operatorId/tenantId 拼 WHERE 与分页参数', async () => {
    dbMock.allRows = [
      {
        id: 'audit_1',
        change_type: 'role_assigned',
        operator_id: 'admin_1',
        operator_role: 'admin',
        target_type: 'user',
        target_id: 'user_9',
        before_value: JSON.stringify({ roles: [] }),
        after_value: JSON.stringify({ roles: ['editor'] }),
        reason: 'promotion',
        permission_ids: 'perm_a,perm_b',
        role_ids: 'editor',
        tenant_id: 'tenant_1',
        ip_address: '127.0.0.1',
        user_agent: 'vitest',
        metadata: JSON.stringify({ source: 'test' }),
        created_at: '2026-06-01T00:00:00.000Z',
      },
    ]
    const mgr = createAuditLogManager({ enabled: true })
    const logs = await mgr.queryLogs({
      changeType: PermissionChangeType.ROLE_ASSIGNED,
      operatorId: 'admin_1',
      tenantId: 'tenant_1',
      limit: 10,
      offset: 20,
    })
    const params = dbMock.allParams[dbMock.allParams.length - 1]
    expect(params).toContain(PermissionChangeType.ROLE_ASSIGNED)
    expect(params).toContain('admin_1')
    expect(params).toContain('tenant_1')
    expect(params.slice(-2)).toEqual([10, 20])
    expect(logs.length).toBe(1)
    expect(logs[0].id).toBe('audit_1')
    expect(logs[0].permissionIds).toEqual(['perm_a', 'perm_b'])
    expect(logs[0].afterValue).toEqual({ roles: ['editor'] })
    // T683 回归：行里是 snake_case 列名（tenant_id / user_agent），
    // 原实现读 row.tenantId / row.userAgent（camelCase）→ 恒为 undefined，
    // 读回来的日志丢租户与 UA。
    expect(logs[0].tenantId).toBe('tenant_1')
    expect(logs[0].ipAddress).toBe('127.0.0.1')
    expect(logs[0].userAgent).toBe('vitest')
  })

  it('getChangeHistory 委托 queryLogs 按 target 过滤', async () => {
    const mgr = createAuditLogManager({ enabled: true })
    await mgr.getChangeHistory('user_9', 'user', 5)
    const params = dbMock.allParams[dbMock.allParams.length - 1]
    expect(params).toContain('user_9')
    expect(params).toContain('user')
    expect(params[params.length - 2]).toBe(5)
  })

  it('flush 空队列不触库', async () => {
    const mgr = createAuditLogManager({ enabled: true })
    await mgr.flush()
    expect(dbMock.prepare).not.toHaveBeenCalled()
  })
})
