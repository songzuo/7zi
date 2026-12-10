/**
 * 配额键名归一化 + 租户角色索引对齐 的回归测试
 *
 * 1. billing：seed 的 plans.limits 是 snake_case，Plan.limits 类型是 camelCase，
 *    归一化前 `plan.limits['aiCalls']` 恒为 undefined → 配额检查形同虚设。
 * 2. tenant：listUserTenants 之前先 filter 再用 rows[index] 取 role，
 *    租户缺失时角色会张冠李戴。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// 必须在被测模块之前 mock 掉 @/lib/db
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

// ---------------------------------------------------------------------------
// 1. 配额键名归一化
// ---------------------------------------------------------------------------

describe('billing 配额键名归一化', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('snake_case 的 seed limits 应被归一到 camelCase', async () => {
    const { BillingService } = await import('@/lib/billing/service')

    dbMock.get.mockResolvedValue({
      id: 'plan_starter',
      name: 'Starter',
      type: 'subscription',
      price_monthly: 99,
      price_yearly: 990,
      features: '{}',
      // 来自 src/lib/db/migrations/001_multi_tenant.sql 的真实 seed
      limits: '{"ai_calls": 1000, "workflow_runs": 100, "storage_gb": 10}',
    })

    const plan = await new BillingService().getPlan('plan_starter')

    expect(plan).not.toBeNull()
    expect(plan?.limits).toMatchObject({
      aiCalls: 1000,
      workflowRuns: 100,
      storageGB: 10,
    })
  })

  it('camelCase 的 limits 也应被接受（幂等）', async () => {
    const { BillingService } = await import('@/lib/billing/service')

    dbMock.get.mockResolvedValue({
      id: 'plan_x',
      name: 'X',
      type: 'subscription',
      price_monthly: 1,
      price_yearly: 1,
      features: '{}',
      limits: '{"aiCalls": 5, "workflowRuns": 6, "storageGB": 7}',
    })

    const plan = await new BillingService().getPlan('plan_x')

    expect(plan?.limits).toMatchObject({
      aiCalls: 5,
      workflowRuns: 6,
      storageGB: 7,
    })
  })

  it('归一化后配额比较不再恒为 false', async () => {
    const { BillingService } = await import('@/lib/billing/service')

    dbMock.get.mockResolvedValue({
      id: 'plan_starter',
      name: 'Starter',
      type: 'subscription',
      price_monthly: 99,
      price_yearly: 990,
      features: '{}',
      limits: '{"ai_calls": 1000, "workflow_runs": 100, "storage_gb": 10}',
    })

    const plan = await new BillingService().getPlan('plan_starter')
    const limit = plan?.limits.aiCalls

    // 归一化前这里是 undefined，`used >= undefined` 恒为 false
    expect(limit).toBe(1000)
    expect(999 >= (limit as number)).toBe(false)
    expect(1000 >= (limit as number)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 2. listUserTenants 角色索引对齐
// ---------------------------------------------------------------------------

describe('listUserTenants 角色对齐', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // T631：listUserTenants 改为一条 JOIN（tenant_members × tenants）。
  // 旧 1+N 实现中"租户缺失"表现为 getTenant 返回 null 被过滤；
  // JOIN 后等价语义是该行根本不出现（INNER JOIN）。下方两个用例按 JOIN
  // 的行形状（t.* + role 同行）mock，断言不变：role 与租户行一一对应。
  const joinRow = (id: string, role: string) => ({
    id,
    name: 'T',
    slug: 't',
    plan: 'starter',
    status: 'active',
    isolation_mode: 'shared',
    database_url: null,
    schema_name: null,
    settings: null,
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-01T00:00:00.000Z',
    role,
  })

  it('某个租户查不到时（JOIN 不产生该行），其余租户的角色仍应与行一一对应', async () => {
    const { TenantService } = await import('@/lib/tenant/service')

    // 成员 t-missing 在 tenants 中无对应行 → JOIN 结果只有 t-present 一行，
    // 且它自带 role=member，不可能取到已消失行的 owner（旧实现索引错位场景）。
    dbMock.queryRows.mockResolvedValue([joinRow('t-present', 'member')])

    const svc = new TenantService()
    const result = await svc.listUserTenants('user-1')

    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('t-present')
    expect(result[0].role).toBe('member')

    // JOIN 必须是单次查询（1+N 已消除：不再逐行 getTenant）
    expect(dbMock.queryRows).toHaveBeenCalledTimes(1)
    expect(dbMock.queryRows.mock.calls[0][0]).toContain('JOIN')
    expect(dbMock.queryRows.mock.calls[0][0]).toContain('tenant_members')
  })

  it('全部租户都可查到时，角色顺序应与行一致', async () => {
    const { TenantService } = await import('@/lib/tenant/service')

    dbMock.queryRows.mockResolvedValue([
      joinRow('t1', 'owner'),
      joinRow('t2', 'member'),
    ])

    const svc = new TenantService()
    const result = await svc.listUserTenants('user-1')

    expect(result.map(r => r.role)).toEqual(['owner', 'member'])
    expect(result.map(r => r.id)).toEqual(['t1', 't2'])
  })
})
