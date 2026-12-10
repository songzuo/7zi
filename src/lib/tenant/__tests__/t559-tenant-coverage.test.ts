/**
 * T559 新增覆盖（tenant/service）
 *
 * 覆盖此前零/弱覆盖面：配额计算与剩余钳制、plan limits 映射、无变更更新短路、
 * 租户不存在时 getTenantQuota 抛错、成员角色对应关系、stats 月度聚合字段。
 *
 * 外部边界：@/lib/db 用内存替身（与既有 billing-tenant-regression.test.ts 同一口径）；
 * 被测的 TenantService 实现真实运行，未被 mock。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const dbMock = vi.hoisted(() => ({
  get: vi.fn(),
  queryRows: vi.fn(),
  query: vi.fn(),
  exec: vi.fn(),
  transaction: vi.fn(),
}))

vi.mock('@/lib/db', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/db')>()
  return { ...actual, db: dbMock, default: dbMock }
})

import { TenantService } from '../service'
import { TenantPlan, TenantMemberRole, TenantStatus } from '../types'

function tenantRow(over: Record<string, unknown> = {}) {
  return {
    id: 'tenant-1',
    name: 'Acme',
    slug: 'acme',
    plan: 'starter',
    status: 'active',
    isolation_mode: 'shared',
    database_url: null,
    schema_name: null,
    settings: null,
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-01T00:00:00.000Z',
    ...over,
  }
}

describe('T559 TenantService 配额与统计', () => {
  let svc: TenantService

  beforeEach(() => {
    vi.clearAllMocks()
    svc = new TenantService()
    dbMock.get.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM tenants')) return tenantRow()
      if (sql.includes('tenant_members')) return { count: 3 }
      if (sql.includes('FROM agents')) return { count: 40 }
      if (sql.includes('FROM workflows')) return { count: 25 }
      if (sql.includes('FROM conversations')) return { count: 7 }
      return null
    })
    dbMock.queryRows.mockResolvedValue([
      { resource_type: 'ai_calls', total_quantity: 42 },
      { resource_type: 'storage', total_quantity: 3 },
    ])
  })

  it('getTenantQuota：starter 上限映射且当前用量来自 stats', async () => {
    const quota = await svc.getTenantQuota('tenant-1')
    expect(quota.maxUsers).toBe(5)
    expect(quota.maxAgents).toBe(10)
    expect(quota.current.users).toBe(3)
    expect(quota.current.agents).toBe(40)
    expect(quota.remaining.users).toBe(2)
  })

  it('getTenantQuota：用量超过上限时 remaining 钳制为 0（边界）', async () => {
    const quota = await svc.getTenantQuota('tenant-1')
    // agents 40 > maxAgents 10
    expect(quota.remaining.agents).toBe(0)
    expect(quota.remaining.workflows).toBe(0)
  })

  it('getTenantQuota：租户不存在时抛错（异常）', async () => {
    dbMock.get.mockResolvedValue(null)
    await expect(svc.getTenantQuota('ghost')).rejects.toThrow(/not found/)
  })

  it('getTenantStats：monthlyUsage 按 resource_type 聚合', async () => {
    const stats = await svc.getTenantStats('tenant-1')
    expect(stats.totalUsers).toBe(3)
    expect(stats.totalAgents).toBe(40)
    expect(stats.monthlyUsage.aiCalls).toBe(42)
    expect(stats.monthlyUsage.storageGB).toBe(3)
    expect(stats.monthlyUsage.workflowRuns).toBe(0) // 未聚合到的类型为 0
    // T621：storageUsed 与 monthlyUsage.storageGB 同源（本月 storage 累计量），
    // 不再硬编码 0 —— 配额页据此显示已用存储
    expect(stats.storageUsed).toBe(3)
    expect(stats.storageUsed).toBe(stats.monthlyUsage.storageGB)
  })

  it('getTenantStats：计数为 null 时回退 0（异常边界）', async () => {
    dbMock.get.mockResolvedValue(null)
    dbMock.queryRows.mockResolvedValue([])
    const stats = await svc.getTenantStats('tenant-1')
    expect(stats.totalUsers).toBe(0)
    expect(stats.totalAgents).toBe(0)
    expect(stats.monthlyUsage.aiCalls).toBe(0)
  })

  it('enterprise plan 上限更高', async () => {
    dbMock.get.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM tenants')) return tenantRow({ plan: 'enterprise' })
      if (sql.includes('tenant_members')) return { count: 1 }
      if (sql.includes('FROM agents')) return { count: 1 }
      if (sql.includes('FROM workflows')) return { count: 1 }
      if (sql.includes('FROM conversations')) return { count: 1 }
      return null
    })
    const quota = await svc.getTenantQuota('tenant-1')
    expect(quota.maxUsers).toBe(1000)
    expect(quota.maxAgents).toBe(10000)
    expect(quota.remaining.users).toBe(999)
  })

  it('updateTenant 无任何字段变更时不执行 UPDATE（边界）', async () => {
    const tenant = await svc.updateTenant('tenant-1', {})
    expect(dbMock.exec).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE tenants'),
      expect.anything()
    )
    expect(tenant).not.toBeNull()
  })

  it('updateTenant 只更新 plan 时 SQL 仅含 plan 列', async () => {
    await svc.updateTenant('tenant-1', { plan: TenantPlan.PROFESSIONAL })
    const updateCall = dbMock.exec.mock.calls.find((c: any[]) =>
      String(c[0]).includes('UPDATE tenants')
    )
    expect(updateCall).toBeDefined()
    const sql = String(updateCall![0])
    expect(sql).toContain('plan = ?')
    expect(sql).not.toContain('settings = ?')
    expect(updateCall![1]).toContain('professional')
  })

  it('getTenantContext：非成员返回 null（隔离边界）', async () => {
    dbMock.get.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM tenants')) return tenantRow()
      return null // 无成员记录
    })
    expect(await svc.getTenantContext('outsider', 'tenant-1')).toBeNull()
  })

  it('listUserTenants：某租户查不到时其余租户角色不错位', async () => {
    // T631：改为一条 JOIN。租户行缺失时 INNER JOIN 不产生该行，
    // 存活行自带 role，不存在旧 1+N 实现按索引取 role 的错位可能。
    dbMock.queryRows.mockResolvedValue([
      { ...tenantRow({ id: 'tenant-2', slug: 'two' }), role: 'member' },
    ])
    const list = await svc.listUserTenants('user-1')
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('tenant-2')
    expect(list[0].role).toBe(TenantMemberRole.MEMBER) // 不是错位的 owner
    // 单次 JOIN 查询，不再有 1+N 的逐行 getTenant
    expect(dbMock.queryRows).toHaveBeenCalledTimes(1)
    expect(String(dbMock.queryRows.mock.calls[0][0])).toContain('JOIN')
  })

  it('deleteTenant 执行软删除（status=deleted）', async () => {
    await svc.deleteTenant('tenant-1')
    const call = dbMock.exec.mock.calls.find((c: any[]) =>
      String(c[0]).includes('UPDATE tenants SET status')
    )
    expect(call).toBeDefined()
    expect(call![1][0]).toBe(TenantStatus.DELETED)
  })
})
