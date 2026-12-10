/**
 * T705 billing-coverage 新建用例
 * 聚焦既有两份测试未触达的分支：
 *  - 计价精度/大额/小数、-Infinity 与负小数拒绝
 *  - 月度窗口跨年(12月→1月)/闰年2月/AVG 单价聚合
 *  - 发票项标签文案、quantity/unitCost 透传、无税费附加项（实现无 tax/discount 字段，金额恰为订阅+用量之和）
 *  - 非 active 状态(expired/past_due/pending/cancelled)订阅均不收订阅费；yearly 订阅仍按月价开票（现状语义）
 *  - 支付状态机：failed/refunded/cancelled/paid 发票均拒绝支付且错误信息含状态；四种支付方式全枚举
 *  - 计划异常数据：camelCase limits、空 features/limits、null 列、订阅指向不存在计划
 *  - listInvoices limit=0 / offset 越界、getInvoice paidAt 为 undefined
 * DB 边界用语义化内存 fake（./billing-fake-db.ts，真实 better-sqlite3 SQL 语义），被测逻辑真实引用。
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import type { FakeDb } from './billing-fake-db'

const holder = vi.hoisted(() => ({ fake: null as FakeDb | null }))
vi.mock('@/lib/db', async () => {
  const { createFakeDb, seedPlans } = await import('./billing-fake-db')
  const fake = createFakeDb(); seedPlans(fake); holder.fake = fake
  return { db: fake.db }
})
import { BillingService, SubscriptionStatus, InvoiceStatus, PaymentMethod, PaymentStatus } from '../service'
import { seedPlans, seedSubscription } from './billing-fake-db'

const T = 'tenant_t705'
let service: BillingService; let fake: FakeDb
const prep = (sql: string) => (fake.db as any).prepare(sql)

function insertUsage(id: string, tenant: string, type: string, qty: number, unit: number, total: number, at: string) {
  prep(`INSERT INTO usage_records (id, tenant_id, resource_type, quantity, unit_cost, total_cost, recorded_at) VALUES (?,?,?,?,?,?,?)`)
    .run(id, tenant, type, qty, unit, total, at)
}
function insertInvoice(id: string, tenant: string, status: string, amount: number) {
  prep(`INSERT INTO invoices (id, tenant_id, subscription_id, status, amount, currency, due_date, items) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, tenant, null, status, amount, 'CNY', '2030-01-01T00:00:00.000Z', '[]')
}
function insertPlan(id: string, monthly: number, yearly: number, features: unknown, limits: unknown) {
  prep(`INSERT INTO plans (id,name,type,price_monthly,price_yearly,features,limits) VALUES (?,?,?,?,?,?,?)`)
    .run(id, 'Custom', 'subscription', monthly, yearly, features, limits)
}

describe('T705 billing coverage', () => {
  beforeEach(() => { fake = holder.fake as unknown as FakeDb; fake.reset(); seedPlans(fake); service = new BillingService() })
  afterAll(() => fake?.close())

  describe('计价精度与入参校验', () => {
    it('AI 调用 10000 次按 0.01 单价总成本 100', async () => {
      await service.recordUsage(T, 'ai_calls', 10000)
      const rows = await service.getMonthlyUsage(T)
      expect(rows).toHaveLength(1); expect(rows[0].totalCost).toBeCloseTo(100, 6); expect(rows[0].unitCost).toBeCloseTo(0.01, 8)
    })
    it('storage 小数 GB 按 0.5 单价计费', async () => {
      await service.recordUsage(T, 'storage', 2.5)
      const rows = await service.getMonthlyUsage(T)
      expect(rows[0].totalQuantity).toBeCloseTo(2.5, 6); expect(rows[0].totalCost).toBeCloseTo(1.25, 6)
    })
    it('workflow_runs 单价 0.1 且多次累加', async () => {
      await service.recordUsage(T, 'workflow_runs', 3); await service.recordUsage(T, 'workflow_runs', 7)
      const rows = await service.getMonthlyUsage(T)
      expect(rows[0].totalQuantity).toBe(10); expect(rows[0].totalCost).toBeCloseTo(1, 6)
    })
    it('-Infinity 数量被拒绝且不落库', async () => {
      await expect(service.recordUsage(T, 'ai_calls', -Infinity)).rejects.toThrow(/Invalid usage quantity/)
      expect(await service.getMonthlyUsage(T)).toEqual([])
    })
    it('负小数 -0.001 被拒绝', async () => {
      await expect(service.recordUsage(T, 'storage', -0.001)).rejects.toThrow(/non-negative/)
      expect(fake.raw('SELECT COUNT(*) AS c FROM usage_records')[0]).toMatchObject({ c: 0 })
    })
    it('大额用量 1e9 次 ai_calls 成本按单价线性放大不溢出', async () => {
      await service.recordUsage(T, 'ai_calls', 1e9)
      const rows = await service.getMonthlyUsage(T)
      expect(rows[0].totalCost).toBeCloseTo(1e7, 0)
    })
    it('未知资源类型 totalCost 为 0 且 quantity 仍聚合', async () => {
      await service.recordUsage(T, 'unknown_xyz' as any, 42)
      const rows = await service.getMonthlyUsage(T)
      expect(rows[0]).toMatchObject({ resourceType: 'unknown_xyz', totalQuantity: 42, totalCost: 0 })
    })
  })

  describe('月度窗口与聚合', () => {
    it('12 月窗口包含年末末瞬且排除次年 1 月初', async () => {
      insertUsage('u-dec-end', T, 'ai_calls', 5, 0.01, 0.05, '2026-12-31T10:00:00.000Z')
      insertUsage('u-jan-start', T, 'ai_calls', 7, 0.01, 0.07, '2027-01-01T10:00:00.000Z')
      const dec = await service.getMonthlyUsage(T, new Date(2026, 11, 15))
      expect(dec[0].totalQuantity).toBe(5)
      const jan = await service.getMonthlyUsage(T, new Date(2027, 0, 15))
      expect(jan[0].totalQuantity).toBe(7)
    })
    it('闰年 2 月窗口包含 2/29 且排除 3/1', async () => {
      insertUsage('u-leap', T, 'ai_calls', 3, 0.01, 0.03, '2028-02-29T10:00:00.000Z')
      insertUsage('u-mar', T, 'ai_calls', 9, 0.01, 0.09, '2028-03-01T10:00:00.000Z')
      const feb = await service.getMonthlyUsage(T, new Date(2028, 1, 1))
      expect(feb[0].totalQuantity).toBe(3)
    })
    it('AVG unit_cost 反映两条记录不同单价的平均', async () => {
      const now = new Date(); const iso = (d: Date) => d.toISOString()
      insertUsage('u-a', T, 'ai_calls', 10, 0.01, 0.1, iso(now))
      insertUsage('u-b', T, 'ai_calls', 10, 0.03, 0.3, iso(now))
      const rows = await service.getMonthlyUsage(T)
      expect(rows[0].unitCost).toBeCloseTo(0.02, 8); expect(rows[0].totalCost).toBeCloseTo(0.4, 6)
    })
    it('指定未来月份且无记录返回空数组', async () => {
      expect(await service.getMonthlyUsage(T, new Date(2099, 0, 1))).toEqual([])
    })
  })

  describe('发票生成细节', () => {
    it('用量项标签按资源类型映射（ai_calls/workflow_runs/storage），未知类型透传原名', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      await service.recordUsage(T, 'ai_calls', 100); await service.recordUsage(T, 'workflow_runs', 10); await service.recordUsage(T, 'storage', 2)
      const inv = await service.generateInvoice(T)
      const labels = inv.items.filter(i => i.type === 'usage').map(i => i.description)
      expect(labels).toContain('AI 对话次数'); expect(labels).toContain('工作流执行次数'); expect(labels).toContain('存储空间 (GB)')
    })
    it('用量项透传 quantity/unitCost/amount 且发票总额为订阅价+用量和（无额外税费项）', async () => {
      await service.createOrUpdateSubscription(T, 'plan_professional')
      await service.recordUsage(T, 'ai_calls', 1000)
      const inv = await service.generateInvoice(T)
      const usageItem = inv.items.find(i => i.type === 'usage')!
      expect(usageItem.quantity).toBe(1000); expect(usageItem.unitCost).toBeCloseTo(0.01, 8); expect(usageItem.amount).toBeCloseTo(10, 6)
      expect(inv.amount).toBeCloseTo(299 + 10, 6)
      expect(inv.items.every(i => i.type === 'subscription' || i.type === 'usage')).toBe(true)
      expect(inv.currency).toBe('CNY'); expect(inv.status).toBe(InvoiceStatus.PENDING)
    })
    it('expired/past_due/pending 订阅均不收订阅费但仍收用量费', async () => {
      for (const status of ['expired', 'past_due', 'pending']) {
        fake.reset(); seedPlans(fake)
        seedSubscription(fake, { id: `sub-${status}`, tenantId: T, planId: 'plan_starter', status, currentPeriodStart: '2026-01-01T00:00:00.000Z', currentPeriodEnd: '2026-02-01T00:00:00.000Z' })
        await service.recordUsage(T, 'ai_calls', 100)
        const inv = await service.generateInvoice(T)
        expect(inv.items.some(i => i.type === 'subscription')).toBe(false)
        expect(inv.amount).toBeCloseTo(1, 6)
      }
    })
    it('发票 subscriptionId 关联当前订阅 id；无订阅时为 undefined', async () => {
      const sub = await service.createOrUpdateSubscription(T, 'plan_starter')
      const inv1 = await service.generateInvoice(T); expect(inv1.subscriptionId).toBe(sub.id)
      fake.reset(); seedPlans(fake)
      const inv2 = await service.generateInvoice(T); expect(inv2.subscriptionId).toBeUndefined(); expect(inv2.amount).toBe(0)
    })
    it('yearly 订阅开票仍按月价计订阅费（现状语义回归）', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter', 'yearly')
      const inv = await service.generateInvoice(T)
      expect(inv.items.find(i => i.type === 'subscription')!.amount).toBeCloseTo(99, 6)
    })
    it('未支付发票 paidAt 为 undefined 而非 null/Invalid Date', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      const inv = await service.generateInvoice(T)
      expect(inv.paidAt).toBeUndefined()
    })
    it('两次生成发票产生不同 id 且均可独立查回', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      const a = await service.generateInvoice(T); const b = await service.generateInvoice(T)
      expect(a.id).not.toBe(b.id)
      expect((await service.getInvoice(a.id))!.id).toBe(a.id)
      expect((await service.getInvoice(b.id))!.id).toBe(b.id)
    })
  })

  describe('支付状态机', () => {
    it.each(['failed', 'refunded', 'cancelled', 'paid'])('%s 状态发票被支付拒绝且错误信息含该状态', async (status) => {
      insertInvoice(`inv-${status}`, T, status, 50)
      await expect(service.processPayment(`inv-${status}`, PaymentMethod.ALIPAY)).rejects.toThrow(`Invoice already ${status}`)
      expect(fake.raw(`SELECT status FROM invoices WHERE id=?`, [`inv-${status}`])[0]).toMatchObject({ status })
    })
    it.each([PaymentMethod.ALIPAY, PaymentMethod.WECHAT, PaymentMethod.STRIPE, PaymentMethod.BANK_TRANSFER])('支付方式 %s 均可成功且 transactionId 以 txn_ 开头、金额与发票一致', async (method) => {
      insertInvoice(`inv-${method}`, T, 'pending', 123.45)
      const pay = await service.processPayment(`inv-${method}`, method)
      expect(pay.method).toBe(method); expect(pay.status).toBe(PaymentStatus.COMPLETED)
      expect(pay.transactionId).toMatch(/^txn_/); expect(pay.amount).toBeCloseTo(123.45, 6); expect(pay.currency).toBe('CNY')
      expect(fake.raw('SELECT method,status FROM payments WHERE invoice_id=?', [`inv-${method}`])[0]).toMatchObject({ method, status: 'completed' })
    })
    it('0 元发票可被支付并置为 paid', async () => {
      const inv = await service.generateInvoice(T) // 无订阅无用量 = 0 元
      const pay = await service.processPayment(inv.id, PaymentMethod.BANK_TRANSFER)
      expect(pay.amount).toBe(0); expect((await service.getInvoice(inv.id))!.status).toBe(InvoiceStatus.PAID)
    })
  })

  describe('计划异常数据与限额边界', () => {
    it('camelCase limits 的计划同样归一化（双格式兼容）', async () => {
      insertPlan('plan_camel', 10, 100, JSON.stringify({ a: 1 }), JSON.stringify({ aiCalls: 5, workflowRuns: 6, storageGB: 7 }))
      const p = await service.getPlan('plan_camel')
      expect(p!.limits).toEqual({ aiCalls: 5, workflowRuns: 6, storageGB: 7 })
    })
    it('features/limits 为空对象字符串时解析为空对象', async () => {
      insertPlan('plan_empty', 1, 10, '{}', '{}')
      const p = await service.getPlan('plan_empty')
      expect(p!.features).toEqual({}); expect(p!.limits).toEqual({})
    })
    it('features/limits 为 NULL 时回退空对象不抛错', async () => {
      insertPlan('plan_null', 1, 10, null, null)
      const p = await service.getPlan('plan_null')
      expect(p!.features).toEqual({}); expect(p!.limits).toEqual({})
    })
    it('订阅指向不存在计划时 checkUsageLimit 返回超限且额度 0', async () => {
      seedSubscription(fake, { id: 'sub-ghost', tenantId: T, planId: 'plan_missing', status: 'active', currentPeriodStart: '2026-01-01T00:00:00.000Z', currentPeriodEnd: '2026-02-01T00:00:00.000Z' })
      expect(await service.checkUsageLimit(T, 'ai_calls')).toEqual({ exceeded: true, used: 0, limit: 0 })
    })
    it('usage 为上限减一时不超限（下侧边界）', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      await service.recordUsage(T, 'ai_calls', 999)
      const r = await service.checkUsageLimit(T, 'ai_calls')
      expect(r).toEqual({ exceeded: false, used: 999, limit: 1000 })
    })
    it('storage 超限判定走 storageGB 配额（与 ai_calls 互不干扰）', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      await service.recordUsage(T, 'storage', 10)
      expect((await service.checkUsageLimit(T, 'storage')).exceeded).toBe(true)
      expect((await service.checkUsageLimit(T, 'ai_calls')).exceeded).toBe(false)
    })
  })

  describe('分页与订阅周期', () => {
    it('listInvoices limit=0 返回空数组', async () => {
      await service.generateInvoice(T)
      expect(await service.listInvoices(T, 0, 0)).toEqual([])
    })
    it('listInvoices offset 越界返回空数组', async () => {
      await service.generateInvoice(T)
      expect(await service.listInvoices(T, 10, 999)).toEqual([])
    })
    it('非 monthly/yearly 的 billingCycle 走月度分支（兜底语义）', async () => {
      const before = Date.now()
      const sub = await service.createOrUpdateSubscription(T, 'plan_starter', 'weekly' as any)
      const days = (sub.currentPeriodEnd.getTime() - before) / 86400000
      expect(days).toBeGreaterThan(27); expect(days).toBeLessThan(32)
      expect(sub.status).toBe(SubscriptionStatus.ACTIVE)
    })
    it('重订阅已取消订阅后状态恢复 active 且周期刷新', async () => {
      await service.createOrUpdateSubscription(T, 'plan_starter')
      await service.cancelSubscription(T, true)
      expect((await service.getSubscription(T))!.status).toBe(SubscriptionStatus.CANCELLED)
      const again = await service.createOrUpdateSubscription(T, 'plan_professional')
      expect(again.status).toBe(SubscriptionStatus.ACTIVE); expect(again.planId).toBe('plan_professional')
    })
  })
})
