/**
 * T845 — BillingService 深度补强（真实 sqlite 内存库，只桩 db 客户端边界）
 * 覆盖：金额精度累加、用量边界（0/负/NaN/Inf/超大）、配额边界、
 * 重复订阅幂等、并发订阅不重复建行、发票状态机（重复支付拒绝）、
 * 支付失败不落库、租户隔离（越权不可见）、取消语义。
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import type { FakeDb } from './billing-fake-db'

const holder = vi.hoisted(() => ({ fake: null as FakeDb | null }))
vi.mock('@/lib/db', async () => {
  const { createFakeDb, seedPlans } = await import('./billing-fake-db')
  const fake = createFakeDb(); seedPlans(fake); holder.fake = fake
  return { db: fake.db }
})

import { BillingService, SubscriptionStatus, InvoiceStatus, PaymentMethod } from '../service'
import { seedPlans } from './billing-fake-db'

const T = 'tenant_t845'
let service: BillingService
let fake: FakeDb

beforeEach(() => {
  fake = holder.fake as unknown as FakeDb
  fake.reset(); seedPlans(fake)
  service = new BillingService()
})
afterAll(() => { fake?.close() })

describe('T845 金额精度与用量累加', () => {
  it('小数单价精确计费：ai_calls 150 次 x 0.01 = 1.5', async () => {
    await service.recordUsage(T, 'ai_calls', 150)
    const usage = await service.getMonthlyUsage(T)
    const ai = usage.find(u => u.resourceType === 'ai_calls')!
    expect(ai.totalQuantity).toBe(150)
    expect(ai.totalCost).toBeCloseTo(1.5, 10)
  })
  it('多次记录累加：workflow_runs 3+7 次单价0.1 合计约1.0', async () => {
    await service.recordUsage(T, 'workflow_runs', 3)
    await service.recordUsage(T, 'workflow_runs', 7)
    const wf = (await service.getMonthlyUsage(T)).find(u => u.resourceType === 'workflow_runs')!
    expect(wf.totalQuantity).toBe(10)
    expect(wf.totalCost).toBeCloseTo(1.0, 10)
  })
  it('storage 按 GB 计：2 x 0.5 = 1.0', async () => {
    await service.recordUsage(T, 'storage', 2)
    const st = (await service.getMonthlyUsage(T)).find(u => u.resourceType === 'storage')!
    expect(st.totalCost).toBeCloseTo(1.0, 10)
  })
  it('非法用量被拒且不落库：负数/NaN/Infinity/-Infinity', async () => {
    for (const q of [-1, -0.001, NaN, Infinity, -Infinity]) {
      await expect(service.recordUsage(T, 'ai_calls', q)).rejects.toThrow(/Invalid usage/)
    }
    expect(await service.getMonthlyUsage(T)).toEqual([])
    expect(fake.raw('SELECT COUNT(*) c FROM usage_records')[0].c).toBe(0)
  })
  it('0 用量合法落库（0成本语义）', async () => {
    await service.recordUsage(T, 'ai_calls', 0)
    const rows = fake.raw('SELECT quantity,total_cost FROM usage_records')
    expect(rows[0].quantity).toBe(0); expect(rows[0].total_cost).toBe(0)
  })
  it('超大量级不溢出/不抛错：1e9 次 ai_calls', async () => {
    await service.recordUsage(T, 'ai_calls', 1e9)
    const ai = (await service.getMonthlyUsage(T)).find(u => u.resourceType === 'ai_calls')!
    expect(ai.totalQuantity).toBe(1e9)
    expect(Number.isFinite(ai.totalCost)).toBe(true)
  })
  it('不同资源类型分别聚合、未知类型单价0（现状记录）', async () => {
    await service.recordUsage(T, 'ai_calls', 100)
    await service.recordUsage(T, 'storage', 4)
    await service.recordUsage(T, 'stt_seconds' as any, 60)
    const usage = await service.getMonthlyUsage(T)
    expect(new Set(usage.map(u => u.resourceType))).toEqual(new Set(['ai_calls', 'storage', 'stt_seconds']))
    expect(usage.find(u => u.resourceType === 'stt_seconds')!.totalCost).toBe(0)
  })
  it('租户隔离：另一租户看不到本租户用量（越权不可见）', async () => {
    await service.recordUsage(T, 'ai_calls', 500)
    expect(await service.getMonthlyUsage('tenant_other')).toEqual([])
    expect((await service.getMonthlyUsage(T)).find(u => u.resourceType === 'ai_calls')!.totalQuantity).toBe(500)
  })
})

describe('T845 订阅幂等与并发', () => {
  it('重复下单幂等：同租户两次 createOrUpdate 复用同一行', async () => {
    const a = await service.createOrUpdateSubscription(T, 'plan_starter')
    const b = await service.createOrUpdateSubscription(T, 'plan_starter')
    expect(b.id).toBe(a.id)
    expect(fake.raw('SELECT COUNT(*) c FROM subscriptions WHERE tenant_id=?', [T])[0].c).toBe(1)
  })
  it('并发20次订阅不产生重复行，最终仅1条', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => service.createOrUpdateSubscription(T, 'plan_starter')))
    expect(new Set(results.map(r => r.id)).size).toBe(1)
    expect(fake.raw('SELECT COUNT(*) c FROM subscriptions WHERE tenant_id=?', [T])[0].c).toBe(1)
  })
  it('取消不存在订阅抛 Subscription not found（未授权/不存在分支）', async () => {
    await expect(service.cancelSubscription('tenant_ghost')).rejects.toThrow('Subscription not found')
  })
  it('立即取消后状态 cancelled；再订阅恢复 active（状态机迁移）', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    await service.cancelSubscription(T, true)
    expect((await service.getSubscription(T))!.status).toBe(SubscriptionStatus.CANCELLED)
    const again = await service.createOrUpdateSubscription(T, 'plan_professional')
    expect(again.status).toBe(SubscriptionStatus.ACTIVE)
    expect(again.planId).toBe('plan_professional')
  })
  it('期末取消仅标记 cancel_at_period_end=1 且状态仍 active', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    await service.cancelSubscription(T, false)
    const sub = (await service.getSubscription(T))!
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE)
    expect(sub.cancelAtPeriodEnd).toBe(true)
    const row = fake.raw('SELECT cancel_at_period_end FROM subscriptions')[0]
    expect(row.cancel_at_period_end).toBe(1)
  })
  it('未知计划订阅抛 Plan not found 且不建行（回滚）', async () => {
    await expect(service.createOrUpdateSubscription(T, 'plan_ghost')).rejects.toThrow('Plan not found')
    expect(await service.getSubscription(T)).toBeNull()
  })
})

describe('T845 发票金额与支付状态机', () => {
  it('发票金额=订阅费+用量费，项目构成正确', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter') // 99
    await service.recordUsage(T, 'ai_calls', 1000) // x0.01=10
    const inv = await service.generateInvoice(T)
    expect(inv.amount).toBeCloseTo(109, 10)
    expect(inv.items).toHaveLength(2)
    expect(inv.items[0].type).toBe('subscription')
    expect(inv.items[1].type).toBe('usage')
    expect(inv.status).toBe(InvoiceStatus.PENDING)
  })
  it('无订阅无用量生成0元发票', async () => {
    const inv = await service.generateInvoice(T)
    expect(inv.amount).toBe(0); expect(inv.items).toEqual([])
  })
  it('已取消订阅不收订阅费（仅用量）', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    await service.cancelSubscription(T, true)
    await service.recordUsage(T, 'ai_calls', 100)
    const inv = await service.generateInvoice(T)
    expect(inv.amount).toBeCloseTo(1, 10)
    expect(inv.items.every(i => i.type === 'usage')).toBe(true)
  })
  it('重置期取消（仍active）周期内仍收订阅费', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    await service.cancelSubscription(T, false)
    const inv = await service.generateInvoice(T)
    expect(inv.items[0].type).toBe('subscription')
    expect(inv.amount).toBeCloseTo(99, 10)
  })
  it('支付成功：发票 paid、paidAt 非空、payments 落一行且金额一致', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    const inv = await service.generateInvoice(T)
    const pay = await service.processPayment(inv.id, PaymentMethod.ALIPAY)
    expect(pay.amount).toBe(inv.amount)
    const after = (await service.getInvoice(inv.id))!
    expect(after.status).toBe(InvoiceStatus.PAID)
    expect(after.paidAt).toBeInstanceOf(Date)
    expect(fake.raw('SELECT COUNT(*) c FROM payments WHERE invoice_id=?', [inv.id])[0].c).toBe(1)
  })
  it('重复支付幂等保护：第二次抛 Invoice already paid 且不新增支付行', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    const inv = await service.generateInvoice(T)
    await service.processPayment(inv.id, PaymentMethod.STRIPE)
    await expect(service.processPayment(inv.id, PaymentMethod.STRIPE)).rejects.toThrow(/Invoice already paid/)
    expect(fake.raw('SELECT COUNT(*) c FROM payments WHERE invoice_id=?', [inv.id])[0].c).toBe(1)
  })
  it('支付不存在发票抛 Invoice not found；getInvoice 返回 null', async () => {
    await expect(service.processPayment('inv_ghost', PaymentMethod.ALIPAY)).rejects.toThrow('Invoice not found')
    expect(await service.getInvoice('inv_ghost')).toBeNull()
    expect(fake.raw('SELECT COUNT(*) c FROM payments')[0].c).toBe(0)
  })
  it('listInvoices 仅本租户且按时间倒序分页', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    await service.generateInvoice(T)
    await service.generateInvoice(T)
    await service.generateInvoice('tenant_other')
    const mine = await service.listInvoices(T, 10, 0)
    expect(mine).toHaveLength(2); expect(mine.every(i => i.tenantId === T)).toBe(true)
    const page = await service.listInvoices(T, 1, 1)
    expect(page).toHaveLength(1); expect(page[0].id).not.toBe(mine[0].id)
    const other = await service.listInvoices('tenant_other')
    expect(other).toHaveLength(1)
  })
  it('到期日为生成后7天', async () => {
    const before = Date.now()
    const inv = await service.generateInvoice(T)
    const diff = inv.dueDate.getTime() - before
    expect(diff).toBeGreaterThan(6.9 * 86400000)
    expect(diff).toBeLessThan(7.1 * 86400000)
  })
})

describe('T845 配额检查边界', () => {
  it('无订阅视为超限且额度0', async () => {
    expect(await service.checkUsageLimit('tenant_ghost', 'ai_calls')).toEqual({ exceeded: true, used: 0, limit: 0 })
  })
  it('未达上限不超限；恰达上限判超限（>= 边界）；超限判超限', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter') // aiCalls=1000
    await service.recordUsage(T, 'ai_calls', 999)
    expect((await service.checkUsageLimit(T, 'ai_calls')).exceeded).toBe(false)
    await service.recordUsage(T, 'ai_calls', 1) // 恰 1000
    const at = await service.checkUsageLimit(T, 'ai_calls')
    expect(at.used).toBe(1000); expect(at.exceeded).toBe(true); expect(at.limit).toBe(1000)
    await service.recordUsage(T, 'ai_calls', 1)
    expect((await service.checkUsageLimit(T, 'ai_calls')).exceeded).toBe(true)
  })
  it('unlimited 计划永不超限', async () => {
    await service.createOrUpdateSubscription(T, 'plan_enterprise')
    await service.recordUsage(T, 'ai_calls', 1e9)
    const r = await service.checkUsageLimit(T, 'ai_calls')
    expect(r.exceeded).toBe(false); expect(r.limit).toBe('unlimited')
  })
  it('各资源独立配额：workflow/storage 与 ai_calls 互不干扰', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter') // wf=100, storageGB=10
    await service.recordUsage(T, 'ai_calls', 2000)
    expect((await service.checkUsageLimit(T, 'workflow_runs')).exceeded).toBe(false)
    expect((await service.checkUsageLimit(T, 'storage')).limit).toBe(10)
    await service.recordUsage(T, 'storage', 10)
    expect((await service.checkUsageLimit(T, 'storage')).exceeded).toBe(true)
  })
  it('未知资源类型映射 aiCalls 配额键（现状）', async () => {
    await service.createOrUpdateSubscription(T, 'plan_starter')
    const r = await service.checkUsageLimit(T, 'mystery_type')
    expect(r.limit).toBe(1000); expect(r.exceeded).toBe(false)
  })
  it('并发50次用量记录全部落库且聚合正确（并发扣费不丢失）', async () => {
    await service.createOrUpdateSubscription(T, 'plan_professional')
    await Promise.all(Array.from({ length: 50 }, () => service.recordUsage(T, 'ai_calls', 10)))
    const ai = (await service.getMonthlyUsage(T)).find(u => u.resourceType === 'ai_calls')!
    expect(ai.totalQuantity).toBe(500)
    expect(fake.raw('SELECT COUNT(*) c FROM usage_records')[0].c).toBe(50)
  })
})
