/**
 * BillingService 扩展测试（计费域补齐）
 *
 * 覆盖既有 billing-service.test.ts 未触及的语义：
 *   - SQL 参数归一化（boolean → 0/1、undefined → null、Date → ISO）
 *   - recordUsage 入参校验（负数 / NaN / Infinity 拒绝，0 与 -0 允许）
 *   - 订阅生命周期（新建 / 续订 / 月度 vs 年度周期 / 期末取消 / 立即取消）
 *   - 用量累计与月度聚合（跨类型、跨租户、月窗口边界）
 *   - 限额与超限（含 unlimited 与未知资源类型映射）
 *   - 发票与取消语义（非 active 订阅不收订阅费）、支付
 *   - 租户隔离
 *
 * DB 依赖用 `vi.mock('@/lib/db')` 注入**语义化内存 fake**（better-sqlite3），
 * 见 ./billing-fake-db.ts —— 真实 SQL 语义（GROUP BY / SUM / 窗口比较）。
 */

import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import type { FakeDb } from './billing-fake-db'

const holder = vi.hoisted(() => ({ fake: null as FakeDb | null }))

vi.mock('@/lib/db', async () => {
  const { createFakeDb, seedPlans } = await import('./billing-fake-db')
  const fake = createFakeDb()
  seedPlans(fake)
  holder.fake = fake
  return { db: fake.db }
})

import {
  BillingService,
  SubscriptionStatus,
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
} from '../service'
import { seedPlans } from './billing-fake-db'

const TENANT = 'tenant_billing_ext'
const OTHER_TENANT = 'tenant_billing_ext_other'

describe('BillingService 扩展（计费域补齐）', () => {
  let service: BillingService
  let fake: FakeDb

  beforeEach(() => {
    fake = holder.fake as unknown as FakeDb
    fake.reset()
    seedPlans(fake)
    service = new BillingService()
  })

  afterAll(() => {
    fake?.close()
  })

  // ------------------------------------------------------------------
  // SQL 参数归一化（回归：修复前的 boolean 绑定崩溃）
  // ------------------------------------------------------------------
  describe('SQL 参数归一化', () => {
    it('期末取消把 cancel_at_period_end 落库为 1（不是 boolean true）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT)

      const row = fake.raw<{ cancel_at_period_end: unknown }>(
        'SELECT cancel_at_period_end FROM subscriptions WHERE tenant_id = ?',
        [TENANT]
      )
      expect(row).toHaveLength(1)
      expect(row[0].cancel_at_period_end).toBe(1)
    })

    it('getSubscription 把库里的 0/1 还原成 boolean（false 而非 0）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      const sub = await service.getSubscription(TENANT)
      expect(sub!.cancelAtPeriodEnd).toBe(false)
      expect(typeof sub!.cancelAtPeriodEnd).toBe('boolean')
    })

    it('订阅周期的时间列以可解析的 ISO 字符串落库', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      const row = fake.raw<{ current_period_start: string; current_period_end: string }>(
        'SELECT current_period_start, current_period_end FROM subscriptions WHERE tenant_id = ?',
        [TENANT]
      )
      expect(Number.isNaN(new Date(row[0].current_period_start).getTime())).toBe(false)
      expect(Number.isNaN(new Date(row[0].current_period_end).getTime())).toBe(false)
    })

    it('recordUsage 的数值列以 number 落库（不是字符串）', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 3)

      const row = fake.raw<{ quantity: unknown; unit_cost: unknown; total_cost: unknown }>(
        'SELECT quantity, unit_cost, total_cost FROM usage_records WHERE tenant_id = ?',
        [TENANT]
      )
      expect(row[0].quantity).toBe(3)
      expect(typeof row[0].quantity).toBe('number')
      expect(typeof row[0].unit_cost).toBe('number')
      expect(typeof row[0].total_cost).toBe('number')
    })
  })

  // ------------------------------------------------------------------
  // recordUsage 入参校验
  // ------------------------------------------------------------------
  describe('recordUsage 入参校验', () => {
    it('负数量被拒绝且不落库', async () => {
      await expect(service.recordUsage(TENANT, 'ai_calls', -5)).rejects.toThrow(/quantity/i)
      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(0)
    })

    it('NaN 数量被拒绝（校验必须命中，不能靠 DB 的 NOT NULL 兜底）', async () => {
      // better-sqlite3 会把 NaN 静默转成 NULL —— 若实现层没有显式校验，
      // 这里会退化成 DB 的 NOT NULL 约束报错而"碰巧"reject，掩盖校验缺失。
      // 因此断言错误文案必须来自实现层的入参校验。
      await expect(service.recordUsage(TENANT, 'ai_calls', NaN)).rejects.toThrow(
        /quantity/i
      )
      await expect(service.recordUsage(TENANT, 'ai_calls', NaN)).rejects.toThrow(
        /non-negative/i
      )
      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(0)
    })

    it('Infinity 数量被拒绝', async () => {
      await expect(service.recordUsage(TENANT, 'ai_calls', Infinity)).rejects.toThrow(
        /quantity/i
      )
      await expect(service.recordUsage(TENANT, 'ai_calls', Infinity)).rejects.toThrow(
        /non-negative/i
      )
      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(0)
    })

    it('-0 与 0 等价，允许写入（边界）', async () => {
      await expect(service.recordUsage(TENANT, 'ai_calls', -0)).resolves.toBeUndefined()

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(1)
      expect(usage[0].totalQuantity).toBe(0)
    })

    it('小数数量按单价精确计费', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 0.001)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage[0].totalQuantity).toBeCloseTo(0.001, 6)
      expect(usage[0].totalCost).toBeCloseTo(0.00001, 8)
    })
  })

  // ------------------------------------------------------------------
  // 订阅生命周期
  // ------------------------------------------------------------------
  describe('订阅生命周期', () => {
    it('新建订阅为 active 且未标记期末取消', async () => {
      const sub = await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      expect(sub.status).toBe(SubscriptionStatus.ACTIVE)
      expect(sub.cancelAtPeriodEnd).toBe(false)
      expect(sub.id).toMatch(/^sub_/)
      expect(sub.tenantId).toBe(TENANT)
    })

    it('重复订阅同租户复用同一条记录（不新增行）', async () => {
      const first = await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const second = await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      expect(second.id).toBe(first.id)
      expect(fake.raw('SELECT * FROM subscriptions WHERE tenant_id = ?', [TENANT])).toHaveLength(1)
    })

    it('monthly 周期结束时间约为一个月后', async () => {
      const sub = await service.createOrUpdateSubscription(TENANT, 'plan_starter', 'monthly')

      const days = (sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()) / 86400000
      expect(days).toBeGreaterThan(27)
      expect(days).toBeLessThan(32)
    })

    it('yearly 周期结束时间约为一年后', async () => {
      const sub = await service.createOrUpdateSubscription(TENANT, 'plan_starter', 'yearly')

      const days = (sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()) / 86400000
      expect(days).toBeGreaterThan(364)
      expect(days).toBeLessThan(367)
    })

    it('yearly 与 monthly 的周期结束时间不同', async () => {
      const monthly = await service.createOrUpdateSubscription(TENANT, 'plan_starter', 'monthly')
      const yearly = await service.createOrUpdateSubscription(TENANT, 'plan_starter', 'yearly')

      expect(yearly.currentPeriodEnd.getTime()).toBeGreaterThan(monthly.currentPeriodEnd.getTime())
    })

    it('切换计划后订阅指向新计划且仍为 active', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const updated = await service.createOrUpdateSubscription(TENANT, 'plan_professional')

      expect(updated.planId).toBe('plan_professional')
      expect(updated.status).toBe(SubscriptionStatus.ACTIVE)
    })

    it('立即取消后状态为 cancelled', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, true)

      expect((await service.getSubscription(TENANT))!.status).toBe(SubscriptionStatus.CANCELLED)
    })

    it('期末取消后状态仍为 active 但标记期末取消', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, false)

      const sub = await service.getSubscription(TENANT)
      expect(sub!.status).toBe(SubscriptionStatus.ACTIVE)
      expect(sub!.cancelAtPeriodEnd).toBe(true)
    })

    it('取消不存在的订阅抛出 Subscription not found', async () => {
      await expect(service.cancelSubscription('tenant_ghost')).rejects.toThrow(
        'Subscription not found'
      )
    })

    it('立即取消后订阅记录仍可读出（状态 cancelled）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, true)

      const sub = await service.getSubscription(TENANT)
      expect(sub).not.toBeNull()
      expect(sub!.planId).toBe('plan_starter')
    })
  })

  // ------------------------------------------------------------------
  // 用量累计与月度聚合
  // ------------------------------------------------------------------
  describe('用量累计与月度聚合', () => {
    it('同类型多次记录累加求和', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 10)
      await service.recordUsage(TENANT, 'ai_calls', 15)
      await service.recordUsage(TENANT, 'ai_calls', 5)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage[0].totalQuantity).toBe(30)
      expect(usage[0].totalCost).toBeCloseTo(0.3, 8)
    })

    it('不同资源类型分组聚合，单价不同', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 10)
      await service.recordUsage(TENANT, 'workflow_runs', 2)
      await service.recordUsage(TENANT, 'storage', 1)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(3)
      const byType = Object.fromEntries(usage.map(u => [u.resourceType, u]))
      expect(byType.ai_calls.totalCost).toBeCloseTo(0.1, 8)
      expect(byType.workflow_runs.totalCost).toBeCloseTo(0.2, 8)
      expect(byType.storage.totalCost).toBeCloseTo(0.5, 8)
    })

    it('不同租户的用量互不干扰（租户隔离）', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 10)
      await service.recordUsage(OTHER_TENANT, 'ai_calls', 99)

      const mine = await service.getMonthlyUsage(TENANT)
      const theirs = await service.getMonthlyUsage(OTHER_TENANT)

      expect(mine[0].totalQuantity).toBe(10)
      expect(theirs[0].totalQuantity).toBe(99)
    })

    it('不同租户的订阅互不干扰（租户隔离）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.createOrUpdateSubscription(OTHER_TENANT, 'plan_professional')

      expect((await service.getSubscription(TENANT))!.planId).toBe('plan_starter')
      expect((await service.getSubscription(OTHER_TENANT))!.planId).toBe('plan_professional')
      expect(fake.raw('SELECT * FROM subscriptions')).toHaveLength(2)
    })

    it('未知租户没有用量记录（返回空数组）', async () => {
      expect(await service.getMonthlyUsage('tenant_nobody')).toEqual([])
    })

    it('月度窗口排除上上个月的记录', async () => {
      const target = new Date(2026, 2, 15) // 2026-03
      fake.db
        .prepare(
          `INSERT INTO usage_records (id, tenant_id, resource_type, quantity, unit_cost, total_cost, recorded_at)
           VALUES ('usage_far', ?, 'ai_calls', 50, 0.01, 0.5, ?)`
        )
        .run(TENANT, new Date(2026, 1, 15).toISOString())

      const usage = await service.getMonthlyUsage(TENANT, target)
      expect(usage).toEqual([])
    })

    it('月度窗口包含月初首瞬时与月末末瞬时（闭区间边界）', async () => {
      const target = new Date(2026, 2, 15)
      const monthStart = new Date(2026, 2, 1)
      const monthEnd = new Date(2026, 2, 31, 23, 59, 59)

      const insert = fake.db.prepare(
        `INSERT INTO usage_records (id, tenant_id, resource_type, quantity, unit_cost, total_cost, recorded_at)
         VALUES (?, ?, 'ai_calls', 1, 0.01, 0.01, ?)`
      )
      insert.run('usage_start', TENANT, monthStart.toISOString())
      insert.run('usage_end', TENANT, monthEnd.toISOString())

      const usage = await service.getMonthlyUsage(TENANT, target)
      expect(usage).toHaveLength(1)
      expect(usage[0].totalQuantity).toBe(2)
    })

    it('未知资源类型单价为 0 但仍被记录', async () => {
      await service.recordUsage(TENANT, 'unknown_kind' as never, 10)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(1)
      expect(usage[0].resourceType).toBe('unknown_kind')
      expect(usage[0].unitCost).toBe(0)
      expect(usage[0].totalCost).toBe(0)
    })
  })

  // ------------------------------------------------------------------
  // 限额与超限
  // ------------------------------------------------------------------
  describe('限额与超限', () => {
    it('没有订阅时视为超限且额度为 0', async () => {
      const result = await service.checkUsageLimit('tenant_ghost', 'ai_calls')

      expect(result).toEqual({ exceeded: true, used: 0, limit: 0 })
    })

    it('用量为 0 时不超限', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 0)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')
      expect(result.used).toBe(0)
      expect(result.limit).toBe(1000)
      expect(result.exceeded).toBe(false)
    })

    it('用量恰好等于上限时判定超限（边界）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 1000)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')
      expect(result.used).toBe(1000)
      expect(result.exceeded).toBe(true)
    })

    it('用量超过上限时判定超限', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 1001)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')
      expect(result.exceeded).toBe(true)
    })

    it('unlimited 额度永不超过限', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_enterprise')
      await service.recordUsage(TENANT, 'ai_calls', 1_000_000)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')
      expect(result.limit).toBe('unlimited')
      expect(result.exceeded).toBe(false)
    })

    it('未知资源类型映射到 aiCalls 配额键', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      const result = await service.checkUsageLimit(TENANT, 'mystery')
      expect(result.limit).toBe(1000)
      expect(result.used).toBe(0)
      expect(result.exceeded).toBe(false)
    })

    it('workflow_runs 与 storage 各自使用独立配额', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'workflow_runs', 10)
      await service.recordUsage(TENANT, 'storage', 1)

      const workflow = await service.checkUsageLimit(TENANT, 'workflow_runs')
      const storage = await service.checkUsageLimit(TENANT, 'storage')

      expect(workflow.limit).toBe(100)
      expect(workflow.used).toBe(10)
      expect(storage.limit).toBe(10)
      expect(storage.used).toBe(1)
    })

    it('租户隔离：用量不计入别的租户', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.createOrUpdateSubscription(OTHER_TENANT, 'plan_starter')
      await service.recordUsage(OTHER_TENANT, 'ai_calls', 1000)

      const mine = await service.checkUsageLimit(TENANT, 'ai_calls')
      const theirs = await service.checkUsageLimit(OTHER_TENANT, 'ai_calls')

      expect(mine.used).toBe(0)
      expect(mine.exceeded).toBe(false)
      expect(theirs.exceeded).toBe(true)
    })
  })

  // ------------------------------------------------------------------
  // 发票与取消语义
  // ------------------------------------------------------------------
  describe('发票与取消语义', () => {
    it('发票金额 = 订阅费 + 用量费，项目各一项', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 100)

      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.status).toBe(InvoiceStatus.PENDING)
      expect(invoice.currency).toBe('CNY')
      expect(invoice.amount).toBeCloseTo(100, 6)
      expect(invoice.items.map(i => i.type).sort()).toEqual(['subscription', 'usage'])
      expect(invoice.subscriptionId).toBeTruthy()
    })

    it('无订阅无用量时生成 0 元空项目发票', async () => {
      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.amount).toBe(0)
      expect(invoice.items).toEqual([])
      expect(invoice.subscriptionId).toBeUndefined()
    })

    it('订阅已被取消时不收取订阅费（取消语义）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, true)

      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.items.some(i => i.type === 'subscription')).toBe(false)
      expect(invoice.amount).toBe(0)
    })

    it('期末取消（仍 active）在周期内仍计订阅费', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, false)

      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.items.some(i => i.type === 'subscription')).toBe(true)
      expect(invoice.amount).toBeCloseTo(99, 6)
    })

    it('发票到期日为生成后 7 天', async () => {
      const before = Date.now()
      const invoice = await service.generateInvoice(TENANT)
      const days = (invoice.dueDate.getTime() - before) / 86400000

      expect(days).toBeGreaterThan(6.9)
      expect(days).toBeLessThan(7.1)
    })

    it('租户隔离：发票只归属本租户', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.createOrUpdateSubscription(OTHER_TENANT, 'plan_professional')

      await service.generateInvoice(TENANT)

      expect(await service.listInvoices(TENANT)).toHaveLength(1)
      expect(await service.listInvoices(OTHER_TENANT)).toHaveLength(0)
    })

    it('listInvoices 按 created_at 倒序且支持 limit/offset', async () => {
      await service.generateInvoice(TENANT)
      await service.generateInvoice(TENANT)
      await service.generateInvoice(TENANT)

      const all = await service.listInvoices(TENANT)
      expect(all).toHaveLength(3)

      const page = await service.listInvoices(TENANT, 2, 1)
      expect(page).toHaveLength(2)
      expect(page.map(i => i.id)).not.toContain(all[0].id)
    })

    it('未知发票 id 返回 null', async () => {
      expect(await service.getInvoice('inv_ghost')).toBeNull()
    })
  })

  // ------------------------------------------------------------------
  // 支付
  // ------------------------------------------------------------------
  describe('支付', () => {
    it('支付成功后写入支付记录并把发票置为 paid', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const invoice = await service.generateInvoice(TENANT)

      const payment = await service.processPayment(invoice.id, PaymentMethod.WECHAT)

      expect(payment.status).toBe(PaymentStatus.COMPLETED)
      expect(payment.method).toBe(PaymentMethod.WECHAT)
      expect(payment.amount).toBeCloseTo(invoice.amount, 6)
      expect(payment.transactionId).toMatch(/^txn_/)
      expect(payment.tenantId).toBe(TENANT)
      expect(payment.invoiceId).toBe(invoice.id)
      expect(fake.raw('SELECT * FROM payments')).toHaveLength(1)
      expect((await service.getInvoice(invoice.id))!.status).toBe(InvoiceStatus.PAID)
    })

    it('已支付发票再次支付被拒绝（异常分支）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const invoice = await service.generateInvoice(TENANT)
      await service.processPayment(invoice.id, PaymentMethod.ALIPAY)

      await expect(service.processPayment(invoice.id, PaymentMethod.ALIPAY)).rejects.toThrow(
        /already/i
      )
      expect(fake.raw('SELECT * FROM payments')).toHaveLength(1)
    })

    it('支付不存在的发票抛出 Invoice not found', async () => {
      await expect(
        service.processPayment('inv_ghost', PaymentMethod.BANK_TRANSFER)
      ).rejects.toThrow('Invoice not found')
    })

    it('支付后发票 paidAt 为有效日期', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const invoice = await service.generateInvoice(TENANT)
      await service.processPayment(invoice.id, PaymentMethod.STRIPE)

      const paid = await service.getInvoice(invoice.id)
      expect(paid!.paidAt).toBeInstanceOf(Date)
      expect(Number.isNaN(paid!.paidAt!.getTime())).toBe(false)
    })
  })

  // ------------------------------------------------------------------
  // 并发
  // ------------------------------------------------------------------
  describe('并发写入', () => {
    it('并发 20 次用量记录全部落库且聚合正确', async () => {
      await Promise.all(
        Array.from({ length: 20 }, () => service.recordUsage(TENANT, 'ai_calls', 1))
      )

      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(20)
      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage[0].totalQuantity).toBe(20)
    })

    it('并发多次订阅请求不产生重复订阅行', async () => {
      await Promise.all(
        Array.from({ length: 5 }, () =>
          service.createOrUpdateSubscription(TENANT, 'plan_starter')
        )
      )

      expect(fake.raw('SELECT * FROM subscriptions WHERE tenant_id = ?', [TENANT])).toHaveLength(1)
    })
  })
})
