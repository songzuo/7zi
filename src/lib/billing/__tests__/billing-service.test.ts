/**
 * BillingService 测试
 *
 * 覆盖：计划/订阅/用量/发票/支付/配额的完整语义，以及边界与异常分支。
 *
 * DB 依赖用 `vi.mock('@/lib/db')` 提供**语义化内存 fake**（better-sqlite3），
 * 见 ./billing-fake-db.ts —— 全局假库不支持 SUM/GROUP BY，测不了计量聚合。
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
  PlanType,
} from '../service'
import { seedPlans } from './billing-fake-db'

const TENANT = 'tenant_billing_test'

describe('BillingService', () => {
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
  // 计划
  // ------------------------------------------------------------------
  describe('getPlan / listPlans', () => {
    it('返回计划并把 snake_case 的 limits 归一化为 camelCase', async () => {
      const plan = await service.getPlan('plan_starter')

      expect(plan).not.toBeNull()
      expect(plan!.id).toBe('plan_starter')
      expect(plan!.type).toBe(PlanType.SUBSCRIPTION)
      expect(plan!.priceMonthly).toBe(99)
      expect(plan!.limits).toEqual({ aiCalls: 1000, workflowRuns: 100, storageGB: 10 })
      // 原始 snake_case 键不应残留
      expect(plan!.limits).not.toHaveProperty('ai_calls')
    })

    it('未知计划 id 返回 null（不抛错）', async () => {
      expect(await service.getPlan('plan_not_exist')).toBeNull()
    })

    it('listPlans 返回全部计划且 limits 均已归一化', async () => {
      const plans = await service.listPlans()

      expect(plans).toHaveLength(3)
      expect(plans.map(p => p.id)).toEqual([
        'plan_starter',
        'plan_professional',
        'plan_enterprise',
      ])
      const enterprise = plans.find(p => p.id === 'plan_enterprise')!
      expect(enterprise.limits.aiCalls).toBe('unlimited')
    })
  })

  // ------------------------------------------------------------------
  // 订阅
  // ------------------------------------------------------------------
  describe('createOrUpdateSubscription', () => {
    it('为新租户创建月度订阅，状态 active', async () => {
      const sub = await service.createOrUpdateSubscription(TENANT, 'plan_starter')

      expect(sub.tenantId).toBe(TENANT)
      expect(sub.planId).toBe('plan_starter')
      expect(sub.status).toBe(SubscriptionStatus.ACTIVE)
      expect(sub.cancelAtPeriodEnd).toBe(false)
      expect(sub.id).toMatch(/^sub_/)
    })

    it('计划不存在时抛出 Plan not found', async () => {
      await expect(
        service.createOrUpdateSubscription(TENANT, 'plan_ghost')
      ).rejects.toThrow('Plan not found')
    })

    it('已存在订阅时原地更新（id 不变，切换到新计划）', async () => {
      const first = await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      const second = await service.createOrUpdateSubscription(TENANT, 'plan_professional')

      expect(second.id).toBe(first.id)
      expect(second.planId).toBe('plan_professional')
      expect(second.status).toBe(SubscriptionStatus.ACTIVE)

      const rows = fake.raw<{ id: string }>('SELECT id FROM subscriptions')
      expect(rows).toHaveLength(1)
    })

    it('yearly 周期把结束时间推后一年', async () => {
      const sub = await service.createOrUpdateSubscription(TENANT, 'plan_starter', 'yearly')

      const months =
        (sub.currentPeriodEnd.getFullYear() - sub.currentPeriodStart.getFullYear()) * 12 +
        (sub.currentPeriodEnd.getMonth() - sub.currentPeriodStart.getMonth())

      expect(months).toBeGreaterThanOrEqual(11)
      expect(months).toBeLessThanOrEqual(12)
    })
  })

  describe('getSubscription / cancelSubscription', () => {
    it('没有订阅时 getSubscription 返回 null', async () => {
      expect(await service.getSubscription('tenant_nobody')).toBeNull()
    })

    it('立即取消把状态置为 cancelled', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT, true)

      const sub = await service.getSubscription(TENANT)
      expect(sub!.status).toBe(SubscriptionStatus.CANCELLED)
    })

    it('期末取消只打标记，状态仍为 active', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.cancelSubscription(TENANT)

      const sub = await service.getSubscription(TENANT)
      expect(sub!.status).toBe(SubscriptionStatus.ACTIVE)
      expect(sub!.cancelAtPeriodEnd).toBe(true)
    })

    it('取消不存在的订阅抛出 Subscription not found', async () => {
      await expect(service.cancelSubscription('tenant_nobody')).rejects.toThrow(
        'Subscription not found'
      )
    })
  })

  // ------------------------------------------------------------------
  // 用量（计量累加）
  // ------------------------------------------------------------------
  describe('recordUsage / getMonthlyUsage', () => {
    it('按资源单价计算成本并可多次累加', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 100)
      await service.recordUsage(TENANT, 'ai_calls', 200)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(1)
      expect(usage[0].resourceType).toBe('ai_calls')
      expect(usage[0].totalQuantity).toBe(300)
      expect(usage[0].totalCost).toBeCloseTo(3, 10)
    })

    it('不同资源类型分别聚合（GROUP BY 语义）', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 10)
      await service.recordUsage(TENANT, 'workflow_runs', 2)
      await service.recordUsage(TENANT, 'storage', 1)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage.map(u => u.resourceType).sort()).toEqual([
        'ai_calls',
        'storage',
        'workflow_runs',
      ])
      const storage = usage.find(u => u.resourceType === 'storage')!
      expect(storage.totalCost).toBeCloseTo(0.5, 10)
    })

    it('数量为 0 时写入 0 成本记录', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 0)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(1)
      expect(usage[0].totalQuantity).toBe(0)
      expect(usage[0].totalCost).toBeCloseTo(0, 10)
    })

    it('负数量被拒绝（防止负成本刷发票）', async () => {
      await expect(service.recordUsage(TENANT, 'ai_calls', -5)).rejects.toThrow(
        /quantity/i
      )
      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(0)
    })

    it('未知资源类型单价为 0（现状记录：不会报错）', async () => {
      await service.recordUsage(TENANT, 'unknown_kind' as never, 10)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage[0].unitCost).toBe(0)
      expect(usage[0].totalCost).toBeCloseTo(0, 10)
    })

    it('月度窗口排除上个月的记录', async () => {
      fake.db
        .prepare(
          `INSERT INTO usage_records (id, tenant_id, resource_type, quantity, unit_cost, total_cost, recorded_at)
           VALUES ('usage_old', ?, 'ai_calls', 50, 0.01, 0.5, ?)`
        )
        .run(TENANT, '2020-06-15T00:00:00.000Z')

      await service.recordUsage(TENANT, 'ai_calls', 5)

      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage).toHaveLength(1)
      expect(usage[0].totalQuantity).toBe(5)
    })

    it('并发写入不丢记录（Promise.all 下仍全部落库）', async () => {
      await Promise.all(
        Array.from({ length: 20 }, () => service.recordUsage(TENANT, 'ai_calls', 1))
      )

      expect(fake.raw('SELECT * FROM usage_records')).toHaveLength(20)
      const usage = await service.getMonthlyUsage(TENANT)
      expect(usage[0].totalQuantity).toBe(20)
    })
  })

  // ------------------------------------------------------------------
  // 发票
  // ------------------------------------------------------------------
  describe('generateInvoice / getInvoice / listInvoices', () => {
    it('发票包含订阅费与用量费，金额为两者之和', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 100)

      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.status).toBe(InvoiceStatus.PENDING)
      expect(invoice.currency).toBe('CNY')
      expect(invoice.amount).toBeCloseTo(99 + 1, 10)
      expect(invoice.items).toHaveLength(2)
      expect(invoice.items[0].type).toBe('subscription')
      expect(invoice.items[1].type).toBe('usage')
      expect(invoice.items[1].description).toBe('AI 对话次数')
      expect(invoice.subscriptionId).toBeTruthy()
    })

    it('无订阅时发票只含用量项', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 10)

      const invoice = await service.generateInvoice(TENANT)

      expect(invoice.items).toHaveLength(1)
      expect(invoice.items[0].type).toBe('usage')
      expect(invoice.amount).toBeCloseTo(0.1, 10)
      expect(invoice.subscriptionId).toBeUndefined()
    })

    it('到期日为生成后 7 天', async () => {
      const before = Date.now()
      const invoice = await service.generateInvoice(TENANT)
      const diffDays = (invoice.dueDate.getTime() - before) / (1000 * 60 * 60 * 24)

      expect(diffDays).toBeGreaterThan(6.9)
      expect(diffDays).toBeLessThan(7.1)
    })

    it('未知发票 id 返回 null', async () => {
      expect(await service.getInvoice('inv_not_exist')).toBeNull()
    })

    it('listInvoices 支持 limit / offset 分页', async () => {
      await service.generateInvoice(TENANT)
      await service.generateInvoice(TENANT)
      await service.generateInvoice(TENANT)

      const all = await service.listInvoices(TENANT)
      expect(all).toHaveLength(3)

      const page = await service.listInvoices(TENANT, 1, 1)
      expect(page).toHaveLength(1)
      expect(page[0].id).not.toBe(all[0].id)
    })
  })

  // ------------------------------------------------------------------
  // 支付
  // ------------------------------------------------------------------
  describe('processPayment', () => {
    it('支付成功后发票变更为 paid 并写入支付记录', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 100)
      const invoice = await service.generateInvoice(TENANT)

      const payment = await service.processPayment(invoice.id, PaymentMethod.ALIPAY)

      expect(payment.status).toBe(PaymentStatus.COMPLETED)
      expect(payment.method).toBe(PaymentMethod.ALIPAY)
      expect(payment.amount).toBeCloseTo(invoice.amount, 10)
      expect(payment.transactionId).toMatch(/^txn_/)

      const updated = await service.getInvoice(invoice.id)
      expect(updated!.status).toBe(InvoiceStatus.PAID)
      expect(updated!.paidAt).toBeInstanceOf(Date)
      expect(fake.raw('SELECT * FROM payments')).toHaveLength(1)
    })

    it('已支付发票再次支付被拒绝（幂等保护）', async () => {
      await service.recordUsage(TENANT, 'ai_calls', 100)
      const invoice = await service.generateInvoice(TENANT)
      await service.processPayment(invoice.id, PaymentMethod.STRIPE)

      await expect(
        service.processPayment(invoice.id, PaymentMethod.STRIPE)
      ).rejects.toThrow(/already paid/i)
      expect(fake.raw('SELECT * FROM payments')).toHaveLength(1)
    })

    it('发票不存在时抛出 Invoice not found', async () => {
      await expect(
        service.processPayment('inv_ghost', PaymentMethod.WECHAT)
      ).rejects.toThrow('Invoice not found')
    })
  })

  // ------------------------------------------------------------------
  // 配额（对应"余额不足"语义：额度用尽即拒绝）
  // ------------------------------------------------------------------
  describe('checkUsageLimit', () => {
    it('没有订阅时视为超限（额度 0）', async () => {
      const result = await service.checkUsageLimit('tenant_nobody', 'ai_calls')

      expect(result.exceeded).toBe(true)
      expect(result.limit).toBe(0)
      expect(result.used).toBe(0)
    })

    it('未达上限时不超限', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'ai_calls', 50)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')

      expect(result.exceeded).toBe(false)
      expect(result.used).toBe(50)
      expect(result.limit).toBe(1000)
    })

    it('用量正好等于上限时判定为超限（边界）', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'workflow_runs', 100)

      const result = await service.checkUsageLimit(TENANT, 'workflow_runs')

      expect(result.used).toBe(100)
      expect(result.limit).toBe(100)
      expect(result.exceeded).toBe(true)
    })

    it('unlimited 计划永不超过限', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_enterprise')
      await service.recordUsage(TENANT, 'ai_calls', 999999)

      const result = await service.checkUsageLimit(TENANT, 'ai_calls')

      expect(result.limit).toBe('unlimited')
      expect(result.exceeded).toBe(false)
    })

    it('storage 资源映射到 storageGB 配额键', async () => {
      await service.createOrUpdateSubscription(TENANT, 'plan_starter')
      await service.recordUsage(TENANT, 'storage', 11)

      const result = await service.checkUsageLimit(TENANT, 'storage')

      expect(result.limit).toBe(10)
      expect(result.exceeded).toBe(true)
    })
  })
})
