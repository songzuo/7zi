/**
 * T845 — PaymentService / WalletService / PricingService 深度补强
 * 只桩网关（外部边界）；订单/退款/锁/校验真跑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { PaymentService } from '../payment'
import type { IPaymentGateway } from '../payment'
import type { PaymentOrder } from '../types'
import { WalletService, assertCents, assertCentsNonNegative } from '../wallet'
import { PricingService } from '../pricing'
import type { ServicePricing } from '../types'

class StubGateway implements IPaymentGateway {
  verifySuccess = true
  refundSuccess = true
  createCount = 0
  verifyCount = 0
  refundCount = 0
  refundAmounts: number[] = []
  failVerifyOnce = false
  failRefundOnce = false
  async createPayment(_o: PaymentOrder) {
    this.createCount++
    return { paymentId: `pay_${this.createCount}`, paymentUrl: `https://gw/${this.createCount}`, clientSecret: 's' }
  }
  async verifyPayment(pid: string) {
    this.verifyCount++
    if (this.failVerifyOnce) { this.failVerifyOnce = false; return { success: false } }
    return this.verifySuccess ? { success: true, transactionId: `txn_${pid}` } : { success: false }
  }
  async processRefund(_tid: string, amount: number) {
    this.refundCount++; this.refundAmounts.push(amount)
    if (this.failRefundOnce) { this.failRefundOnce = false; return { success: false } }
    return this.refundSuccess ? { success: true, refundTransactionId: `rf_${this.refundCount}` } : { success: false }
  }
  async getPaymentStatus() { return { status: 'pending' as const } }
}

function mkPayment() {
  const gw = new StubGateway()
  const svc = new PaymentService(undefined, new Map([['stripe' as const, gw]]))
  return { gw, svc }
}
async function paidOrder(svc: PaymentService, amount = 1000) {
  const { order } = await svc.createOrder('cust1', 'agent1', 'svc1', amount, 'CNY', {}, 30)
  await svc.initiatePayment(order.id, 'stripe')
  await svc.verifyAndCompletePayment(order.id, 'stripe')
  return svc.getOrder(order.id)
}

describe('T845 assertCents 金额精度边界', () => {
  it('拒绝 0/负数/浮点/NaN/Infinity/非number', () => {
    for (const v of [0, -1, -100, 1.5, 0.1, NaN, Infinity, -Infinity, '100' as any, undefined as any]) {
      expect(() => assertCents(v as any)).toThrow()
    }
  })
  it('接受 1 分、MAX_SAFE_INTEGER 分', () => {
    expect(() => assertCents(1)).not.toThrow()
    expect(() => assertCents(Number.MAX_SAFE_INTEGER)).not.toThrow()
  })
  it('NonNegative 接受 0、拒绝 -1 与 0.5', () => {
    expect(() => assertCentsNonNegative(0)).not.toThrow()
    expect(() => assertCentsNonNegative(-1)).toThrow()
    expect(() => assertCentsNonNegative(0.5)).toThrow()
  })
})

describe('T845 PaymentService 订单状态机与幂等', () => {
  let svc: PaymentService; let gw: StubGateway
  beforeEach(() => { const m = mkPayment(); svc = m.svc; gw = m.gw })

  it('createOrder 非法入参：空ID/0/负/浮点/过期分钟<=0', async () => {
    await expect(svc.createOrder('', 'a', 's', 100, 'CNY')).rejects.toThrow()
    await expect(svc.createOrder('c', 'a', 's', 0, 'CNY')).rejects.toThrow()
    await expect(svc.createOrder('c', 'a', 's', -5, 'CNY')).rejects.toThrow()
    await expect(svc.createOrder('c', 'a', 's', 9.99, 'CNY')).rejects.toThrow()
    await expect(svc.createOrder('c', 'a', 's', 100, 'CNY', {}, 0)).rejects.toThrow()
    await expect(svc.createOrder('c', 'a', 's', 100, 'CNY', {}, -1)).rejects.toThrow()
  })
  it('重复发起同一支付方式幂等复用（网关只调一次）', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 500, 'CNY')
    const p1 = await svc.initiatePayment(order.id, 'stripe')
    const p2 = await svc.initiatePayment(order.id, 'stripe')
    expect(gw.createCount).toBe(1)
    expect(p2.paymentId).toBe(p1.paymentId)
    const o = await svc.getOrder(order.id)
    expect(o.transactions.filter(t => t.type === 'payment')).toHaveLength(1)
  })
  it('不存在订单 initiate/verify/cancel 抛错', async () => {
    await expect(svc.initiatePayment('nope', 'stripe')).rejects.toThrow('订单不存在')
    await expect(svc.verifyAndCompletePayment('nope', 'stripe')).rejects.toThrow('订单不存在')
    await expect(svc.cancelOrder('nope')).rejects.toThrow('订单不存在')
  })
  it('已完成订单重复 verify 幂等且不再调网关', async () => {
    const o = await paidOrder(svc, 800)
    const before = gw.verifyCount
    const again = await svc.verifyAndCompletePayment(o.id, 'stripe')
    expect(again.status).toBe('completed')
    expect(gw.verifyCount).toBe(before)
  })
  it('非法迁移：已完成订单禁止 cancel；已取消订单禁止 initiate（状态错误）', async () => {
    const o = await paidOrder(svc, 300)
    await expect(svc.cancelOrder(o.id)).rejects.toThrow('只能取消待支付订单')
    const c = await svc.createOrder('c', 'a', 's', 300, 'CNY')
    await svc.cancelOrder(c.order.id)
    await expect(svc.initiatePayment(c.order.id, 'stripe')).rejects.toThrow('订单状态错误')
  })
  it('不支持的支付方式抛错', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 100, 'CNY')
    await expect(svc.initiatePayment(order.id, 'crypto_usdt' as any)).rejects.toThrow('不支持的支付方式')
  })
  it('过期订单 initiate 时置 cancelled 并抛“已过期”', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const { order } = await svc.createOrder('c', 'a', 's', 100, 'CNY', {}, 1)
      vi.setSystemTime(new Date('2026-01-01T00:02:00Z'))
      await expect(svc.initiatePayment(order.id, 'stripe')).rejects.toThrow('订单已过期')
      // 系统时间已推进，getOrder 不依赖计时器
      vi.useRealTimers()
      expect((await svc.getOrder(order.id)).status).toBe('cancelled')
    } finally { vi.useRealTimers() }
  })
  it('验证失败：交易 failed 且订单 failed', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 100, 'CNY')
    await svc.initiatePayment(order.id, 'stripe')
    gw.verifySuccess = false
    await expect(svc.verifyAndCompletePayment(order.id, 'stripe')).rejects.toThrow('支付验证失败')
    const o = await svc.getOrder(order.id)
    expect(o.status).toBe('failed')
    expect(o.transactions.find(t => t.type === 'payment')?.status).toBe('failed')
  })
  it('balance 支付直接完成订单', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 250, 'CNY')
    const r = await svc.initiatePayment(order.id, 'balance')
    expect(r.paymentId).toBeTruthy()
    expect((await svc.getOrder(order.id)).status).toBe('completed')
  })
  it('getCustomerOrders 仅返回本客户订单（越权隔离）', async () => {
    await svc.createOrder('custA', 'ag', 's', 100, 'CNY')
    await svc.createOrder('custB', 'ag', 's', 100, 'CNY')
    const a = await svc.getCustomerOrders('custA')
    expect(a).toHaveLength(1); expect(a[0].customerId).toBe('custA')
    expect(await svc.getCustomerOrders('nobody')).toEqual([])
  })
})

describe('T845 PaymentService 退款：回滚/幂等/并发/非法金额', () => {
  let svc: PaymentService; let gw: StubGateway
  beforeEach(() => { const m = mkPayment(); svc = m.svc; gw = m.gw })
  const req = (orderId: string, amount: number, reason = 'r', by = 'op1') => ({ orderId, amount, reason, requestedBy: by })

  it('未支付（pending）订单退款被拒“状态不允许退款”', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 1000, 'CNY')
    expect(await svc.requestRefund(req(order.id, 100))).toMatchObject({ success: false, error: '订单状态不允许退款' })
  })
  it('不存在订单退款返回“订单不存在”', async () => {
    expect(await svc.requestRefund(req('nope', 100))).toMatchObject({ success: false, error: '订单不存在' })
  })
  it('非法金额：负数/浮点/NaN 被拒且不调网关', async () => {
    const o = await paidOrder(svc, 1000)
    expect((await svc.requestRefund(req(o.id, -1))).error).toContain('不能为负数')
    expect((await svc.requestRefund(req(o.id, 1.5))).error).toContain('整数分')
    expect((await svc.requestRefund(req(o.id, NaN))).error).toContain('退款金额非法')
    expect(gw.refundCount).toBe(0)
    expect((await svc.getOrder(o.id)).status).toBe('completed')
  })
  it('超可退金额被拒，状态不变', async () => {
    const o = await paidOrder(svc, 1000)
    const r = await svc.requestRefund(req(o.id, 1001))
    expect(r).toMatchObject({ success: false, error: '退款金额超过订单可退金额' })
    expect((await svc.getOrder(o.id)).status).toBe('completed')
  })
  it('部分退款 -> partial_refunded；再全额退余 -> refunded；再退幂等拒绝', async () => {
    const o = await paidOrder(svc, 1000)
    expect(await svc.requestRefund(req(o.id, 300))).toMatchObject({ success: true, refundAmount: 300, remainingAmount: 700 })
    expect((await svc.getOrder(o.id)).status).toBe('partial_refunded')
    expect(await svc.requestRefund(req(o.id, 0, 'r2'))).toMatchObject({ success: true, refundAmount: 700, remainingAmount: 0 })
    expect((await svc.getOrder(o.id)).status).toBe('refunded')
    expect(await svc.requestRefund(req(o.id, 1, 'r3'))).toMatchObject({ success: false, error: '订单已全额退款' })
  })
  it('网关退款失败回滚：不写退款交易、状态仍 completed、可重试成功', async () => {
    const o = await paidOrder(svc, 1000)
    gw.refundSuccess = false
    expect(await svc.requestRefund(req(o.id, 400))).toMatchObject({ success: false, error: '退款处理失败' })
    const mid = await svc.getOrder(o.id)
    expect(mid.status).toBe('completed')
    expect(mid.transactions.filter(t => t.type === 'refund')).toHaveLength(0)
    gw.refundSuccess = true
    expect(await svc.requestRefund(req(o.id, 400))).toMatchObject({ success: true, refundAmount: 400 })
  })
  it('并发相同退款指纹去重：仅一笔成功进入网关', async () => {
    const o = await paidOrder(svc, 1000)
    const dup = req(o.id, 300)
    const [r1, r2] = await Promise.all([svc.requestRefund(dup), svc.requestRefund({ ...dup })])
    const succ = [r1, r2].filter(r => r.success)
    const dupErr = [r1, r2].filter(r => !r.success && r.error?.includes('重复'))
    expect(succ).toHaveLength(1); expect(dupErr).toHaveLength(1)
    expect(gw.refundCount).toBe(1)
  })
  it('并发不同金额退款串行不超退：1000 订单并发 5x300 至多 3 笔成功', async () => {
    const o = await paidOrder(svc, 1000)
    const results = await Promise.all([0, 1, 2, 3, 4].map(i => svc.requestRefund(req(o.id, 300, `r${i}`, `op${i}`))))
    const ok = results.filter(r => r.success)
    expect(ok.length).toBeLessThanOrEqual(3)
    expect(ok.reduce((s, r) => s + r.refundAmount, 0)).toBeLessThanOrEqual(1000)
    const final = await svc.getOrder(o.id)
    const refundedSum = final.transactions.filter(t => t.type === 'refund' && t.status === 'completed').reduce((s, t) => s + t.amount, 0)
    expect(refundedSum).toBeLessThanOrEqual(1000)
    expect(gw.refundAmounts.reduce((a, b) => a + b, 0)).toBe(refundedSum)
  })
  it('已取消订单退款被拒（状态机非法）', async () => {
    const { order } = await svc.createOrder('c', 'a', 's', 500, 'CNY')
    await svc.cancelOrder(order.id)
    expect(await svc.requestRefund(req(order.id, 100))).toMatchObject({ success: false, error: '订单状态不允许退款' })
  })
})

describe('T845 WalletService 并发扣费/退款回滚/越权', () => {
  let w: WalletService
  beforeEach(() => { w = new WalletService() })

  it('charge/pay 非法金额：0/负/浮点/NaN 抛错且余额不变', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000)
    for (const v of [0, -100, 10.5, NaN, Infinity]) {
      await expect(w.charge('a1', v as any)).rejects.toThrow()
      await expect(w.pay('a1', v as any, 'x')).rejects.toThrow()
    }
    expect((await w.getBalance('a1')).total).toBe(1000)
  })
  it('pay 超余额抛 Insufficient 且不产生交易/不扣费', async () => {
    await w.createWallet('a1'); await w.charge('a1', 500)
    await expect(w.pay('a1', 501, 'x')).rejects.toThrow(/Insufficient/)
    expect((await w.getBalance('a1')).total).toBe(500)
    expect((await w.getTransactions('a1')).filter(t => t.type === 'payment')).toHaveLength(0)
  })
  it('并发扣费不超扣：余额1000，并发20笔200分，至多5笔成功、余额>=0且账实相符', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000)
    const res = await Promise.allSettled(Array.from({ length: 20 }, () => w.pay('a1', 200, 'pay')))
    const ok = res.filter(r => r.status === 'fulfilled').length
    expect(ok).toBe(5)
    const bal = (await w.getBalance('a1')).total
    expect(bal).toBe(0)
    const pays = (await w.getTransactions('a1')).filter(t => t.type === 'payment')
    expect(pays).toHaveLength(5)
    expect(pays.reduce((s, t) => s + Math.abs(t.amount), 0)).toBe(1000)
  })
  it('并发充值不丢失更新：50笔各100分余额=5000', async () => {
    await w.createWallet('a1')
    await Promise.all(Array.from({ length: 50 }, () => w.charge('a1', 100)))
    expect((await w.getBalance('a1')).total).toBe(5000)
  })
  it('冻结额度不可消费：冻结900后仅剩100可用，pay 101 失败、pay 100 成功', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000); await w.freeze('a1', 900)
    await expect(w.pay('a1', 101, 'x')).rejects.toThrow(/Insufficient/)
    await w.pay('a1', 100, 'x')
    const b = await w.getBalance('a1')
    expect(b.total).toBe(900); expect(b.available).toBe(0); expect(b.frozen).toBe(900)
  })
  it('解冻超额抛错；解冻后可用恢复', async () => {
    await w.createWallet('a1'); await w.charge('a1', 500); await w.freeze('a1', 200)
    await expect(w.unfreeze('a1', 201)).rejects.toThrow(/Insufficient frozen/)
    await w.unfreeze('a1', 200)
    expect((await w.getBalance('a1')).available).toBe(500)
  })
  it('冻结钱包 charge/pay 均拒绝，解冻后恢复', async () => {
    await w.createWallet('a1'); await w.charge('a1', 500)
    await w.freezeWallet('a1', 'risk')
    await expect(w.charge('a1', 100)).rejects.toThrow(/frozen/)
    await expect(w.pay('a1', 100, 'x')).rejects.toThrow(/frozen/)
    await w.unfreezeWallet('a1')
    await w.charge('a1', 100)
    expect((await w.getBalance('a1')).total).toBe(600)
  })
  it('退款越权：退他人钱包交易抛 does not belong；退不存在交易抛 not found', async () => {
    await w.createWallet('a1'); await w.createWallet('a2')
    await w.charge('a1', 1000)
    const tx = await w.pay('a1', 400, 'x')
    await expect(w.refund('a2', tx.id)).rejects.toThrow(/does not belong/)
    await expect(w.refund('a1', 'nonexistent')).rejects.toThrow(/not found/)
    expect((await w.getBalance('a1')).total).toBe(600)
  })
  it('退款只能退 payment 交易：退 charge 交易被拒', async () => {
    await w.createWallet('a1')
    const ch = await w.charge('a1', 800)
    await expect(w.refund('a1', ch.id)).rejects.toThrow(/Can only refund payment/)
  })
  it('部分退款累计不超原额；全额退后重复退款被拒（幂等防刷）', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000)
    const tx = await w.pay('a1', 600, 'x')
    await w.refund('a1', tx.id, 250)
    await expect(w.refund('a1', tx.id, 400)).rejects.toThrow(/exceeds refundable/)
    await w.refund('a1', tx.id) // 默认退剩余 350
    expect((await w.getBalance('a1')).total).toBe(1000)
    await expect(w.refund('a1', tx.id, 1)).rejects.toThrow(/already fully refunded/)
  })
  it('退款非法金额：0/负/浮点被拒', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000)
    const tx = await w.pay('a1', 300, 'x')
    for (const v of [0, -5, 1.5]) await expect(w.refund('a1', tx.id, v)).rejects.toThrow()
    expect((await w.getBalance('a1')).total).toBe(700)
  })
  it('并发重复退款不刷余额：同一交易并发全额退款，总回补不超过原额', async () => {
    await w.createWallet('a1'); await w.charge('a1', 1000)
    const tx = await w.pay('a1', 500, 'x')
    const res = await Promise.allSettled(Array.from({ length: 5 }, () => w.refund('a1', tx.id)))
    const ok = res.filter(r => r.status === 'fulfilled').length
    expect(ok).toBe(1)
    expect((await w.getBalance('a1')).total).toBe(1000)
  })
  it('重复建钱包抛 already exists；查不存在钱包抛 not found', async () => {
    await w.createWallet('a1')
    await expect(w.createWallet('a1')).rejects.toThrow(/already exists/)
    await expect(w.getWallet('ghost')).rejects.toThrow(/not found/)
    await expect(w.charge('ghost', 100)).rejects.toThrow(/not found/)
  })
})

describe('T845 PricingService 金额精度/舍入/优惠券上限', () => {
  let p: PricingService
  beforeEach(() => { p = new PricingService() })
  async function pricing(basePrice: number, model: ServicePricing['pricingModel'] = 'per_call'): Promise<ServicePricing> {
    return p.createServicePricing('ag', 'svc', 'S', model, basePrice)
  }
  it('整数分乘法无浮点误差：333分 x 3 = 999分', async () => {
    const pr = await pricing(333)
    const r = await p.calculatePrice({ pricing: pr, quantity: 3 })
    expect(r.originalPrice).toBe(999); expect(r.finalPrice).toBe(999)
  })
  it('数量折扣 >=10 触发 10% 且向下取整（floor）', async () => {
    const pr = await pricing(333)
    const r = await p.calculatePrice({ pricing: pr, quantity: 10 })
    // 3330 * 0.1 = 333.000... floor 333
    expect(r.originalPrice).toBe(3330)
    expect(r.breakdown.quantityDiscount).toBe(Math.floor(3330 * 0.1))
    expect(r.finalPrice).toBe(3330 - Math.floor(3330 * 0.1))
  })
  it('quantity>=50 为15%、>=100 为20%', async () => {
    const pr = await pricing(100)
    const r50 = await p.calculatePrice({ pricing: pr, quantity: 50 })
    expect(r50.breakdown.quantityDiscount).toBe(Math.floor(5000 * 0.15))
    const r100 = await p.calculatePrice({ pricing: pr, quantity: 100 })
    expect(r100.breakdown.quantityDiscount).toBe(Math.floor(10000 * 0.2))
  })
  it('数量边界：负数/浮点/NaN/Infinity 抛错；0 量价格为0', async () => {
    const pr = await pricing(100)
    for (const q of [-1, 1.5, NaN, Infinity]) await expect(p.calculatePrice({ pricing: pr, quantity: q as any })).rejects.toThrow()
    expect((await p.calculatePrice({ pricing: pr, quantity: 0 })).finalPrice).toBe(0)
  })
  it('per_result 失败不收费（resultSuccess=false => 0）', async () => {
    const pr = await pricing(500, 'per_result')
    expect((await p.calculatePrice({ pricing: pr, quantity: 4, resultSuccess: false })).originalPrice).toBe(0)
    expect((await p.calculatePrice({ pricing: pr, quantity: 4, resultSuccess: true })).originalPrice).toBe(2000)
  })
  it('百分比券向下取整 + maxDiscount 封顶', async () => {
    const pr = await pricing(333)
    const from = new Date(Date.now() - 1000); const until = new Date(Date.now() + 86400000)
    await p.createCoupon('P10', 'percentage', 10, from, until, { maxDiscount: 999999 })
    // 单价333 x1 -> 10% = 33.3 floor 33
    const r = await p.calculatePrice({ pricing: pr, quantity: 1, discountCode: 'P10' })
    expect(r.breakdown.couponDiscount).toBe(33)
    await p.createCoupon('CAP', 'percentage', 50, from, until, { maxDiscount: 100 })
    const r2 = await p.calculatePrice({ pricing: pr, quantity: 10, discountCode: 'CAP' })
    expect(r2.breakdown.couponDiscount).toBe(100)
  })
  it('固定券不超过购买额；free_trial 全免', async () => {
    const pr = await pricing(200)
    const from = new Date(Date.now() - 1000); const until = new Date(Date.now() + 86400000)
    await p.createCoupon('F500', 'fixed', 500, from, until)
    expect((await p.calculatePrice({ pricing: pr, quantity: 1, discountCode: 'F500' })).finalPrice).toBe(0)
    await p.createCoupon('FREE', 'free_trial', 0, from, until)
    expect((await p.calculatePrice({ pricing: pr, quantity: 2, discountCode: 'FREE' })).finalPrice).toBe(0)
  })
  it('券校验：不存在/未生效/已过期/未达门槛/不适用服务均无效', async () => {
    const pr = await pricing(1000)
    const past = new Date(Date.now() - 86400000); const now = new Date()
    const future = new Date(Date.now() + 86400000)
    expect((await p.validateCoupon('NOPE', 'svc', 1000)).valid).toBe(false)
    await p.createCoupon('LATER', 'fixed', 100, future, new Date(Date.now() + 2 * 86400000))
    expect((await p.validateCoupon('LATER', 'svc', 1000)).valid).toBe(false)
    await p.createCoupon('OLD', 'fixed', 100, past, new Date(Date.now() - 1000))
    expect((await p.validateCoupon('OLD', 'svc', 1000)).valid).toBe(false)
    await p.createCoupon('MIN', 'fixed', 100, past, future, { minPurchase: 2000 })
    expect((await p.validateCoupon('MIN', 'svc', 1000)).valid).toBe(false)
    await p.createCoupon('OTHERSVC', 'fixed', 100, past, future, { applicableServices: ['other'] })
    expect((await p.validateCoupon('OTHERSVC', 'svc', 1000)).valid).toBe(false)
    expect(pr.serviceId).toBe('svc')
  })
  it('券使用上限：recordCouponUsage 达上限抛错防超量', async () => {
    const from = new Date(Date.now() - 1000); const until = new Date(Date.now() + 86400000)
    const c = await p.createCoupon('ONCE', 'fixed', 100, from, until, { usageLimit: 1 })
    await p.recordCouponUsage('ONCE', 'cust', 'ord1', 100)
    expect(await p.getActiveCoupons().then(a => a.find(x => x.code === 'ONCE')?.usedCount)).toBe(1)
    await expect(p.recordCouponUsage('ONCE', 'cust', 'ord2', 100)).rejects.toThrow(/limit reached/)
    expect(c.code).toBe('ONCE')
  })
  it('重复券码（大小写不敏感）抛 already exists；百分比>100 抛错', async () => {
    const from = new Date(Date.now() - 1000); const until = new Date(Date.now() + 86400000)
    await p.createCoupon('DUP', 'fixed', 100, from, until)
    await expect(p.createCoupon('dup', 'fixed', 100, from, until)).rejects.toThrow(/already exists/)
    await expect(p.createCoupon('BIG', 'percentage', 101, from, until)).rejects.toThrow(/must not exceed/)
    await expect(p.createCoupon('NEG', 'fixed', -1, from, until)).rejects.toThrow()
  })
  it('createServicePricing 非法：0价/浮点/重复定价', async () => {
    await expect(p.createServicePricing('ag', 's2', 'S', 'per_call', 0)).rejects.toThrow()
    await expect(p.createServicePricing('ag', 's3', 'S', 'per_call', 1.5)).rejects.toThrow()
    await pricing(100)
    await expect(p.createServicePricing('ag', 'svc', 'S2', 'per_call', 200)).rejects.toThrow(/already exists/)
  })
})
