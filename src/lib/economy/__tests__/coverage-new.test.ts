/**
 * 经济系统 - T701 新增覆盖（边界/仓储索引/跨域联动）
 * @module economy/__tests__/coverage-new.test
 *
 * 基线 238 条已全绿；本文件只补既有未覆盖的真实边界：
 * assertCents 直测、仓储 delete 清索引、分页 offset、日期过滤、
 * 定价阈值（9/49 次）、券 usageLimit=0 无限次、信用卡等级临界、
 * 支付仓储 limit=0 语义、计价→订单→钱包结算→退款的跨域金额守恒。
 * 只用生产实现（InMemory 仓储为生产类本身），不 mock 被测逻辑。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  WalletService,
  InMemoryWalletRepository,
  InMemoryTransactionRepository,
  assertCents,
  assertCentsNonNegative,
} from '../wallet'
import { PricingService, InMemoryPricingRepository, InMemoryCouponRepository } from '../pricing'
import { CreditScoreService, DEFAULT_WEIGHTS } from '../credit'
import { PaymentService, InMemoryPaymentRepository, MockPaymentGateway } from '../payment'
import type { IPaymentGateway } from '../payment'
import type { PaymentMethod, ServicePricing } from '../types'

// ---------- assertCents / assertCentsNonNegative 直测 ----------
describe('assertCents 校验函数', () => {
  it('正整数分通过（1 分最小正额）', () => {
    expect(() => assertCents(1)).not.toThrow()
    expect(() => assertCents(999999999)).not.toThrow()
  })
  it('0 被拒且错误信息含默认 label', () => {
    expect(() => assertCents(0)).toThrow('Amount must be positive')
  })
  it('自定义 label 出现在错误信息中', () => {
    expect(() => assertCents(-5, 'Refund amount')).toThrow('Refund amount must be positive')
  })
  it('非数字类型被拒（字符串绕过）', () => {
    expect(() => assertCents('100' as unknown as number)).toThrow(/finite number/)
  })
  it('NonNegative：0 通过、负数被拒、小数被拒', () => {
    expect(() => assertCentsNonNegative(0)).not.toThrow()
    expect(() => assertCentsNonNegative(-1)).toThrow(/must not be negative/)
    expect(() => assertCentsNonNegative(1.5)).toThrow(/integer number of cents/)
    expect(() => assertCentsNonNegative(Number.NaN)).toThrow(/finite number/)
  })
})

// ---------- 钱包仓储索引清理与交易仓储分页 ----------
describe('仓储索引与分页（T701 新增）', () => {
  let walletRepo: InMemoryWalletRepository
  let txnRepo: InMemoryTransactionRepository
  let service: WalletService

  beforeEach(() => {
    walletRepo = new InMemoryWalletRepository()
    txnRepo = new InMemoryTransactionRepository()
    service = new WalletService(walletRepo, txnRepo)
  })

  it('delete 钱包后 agent/address 索引同步清理，可重建同 agent 钱包', async () => {
    const w = await service.createWallet('agent-del')
    await service.charge('agent-del', 500)
    expect(await walletRepo.delete(w.id)).toBe(true)
    expect(await walletRepo.findByAgentId('agent-del')).toBeNull()
    expect(await walletRepo.findByAddress(w.address)).toBeNull()
    expect(await walletRepo.delete(w.id)).toBe(false) // 二次删除返回 false 不抛错
    const recreated = await service.createWallet('agent-del')
    expect(recreated.agentId).toBe('agent-del')
    expect((await service.getBalance('agent-del')).total).toBe(0)
  })

  it('前缀相同的 agentId 地址互不相同（地址哈希覆盖全串回归）', async () => {
    const a = await service.createWallet('agent-aaa-1')
    const b = await service.createWallet('agent-aaa-2')
    const c = await service.createWallet('agent-aaa-3')
    expect(new Set([a.address, b.address, c.address]).size).toBe(3)
    expect((await walletRepo.findByAddress(b.address))?.agentId).toBe('agent-aaa-2')
  })

  it('getTransactions：未来 startDate 过滤为空、offset 越界为空', async () => {
    await service.createWallet('agent-q')
    await service.charge('agent-q', 100)
    await service.charge('agent-q', 200)
    expect(await service.getTransactions('agent-q', { startDate: new Date(Date.now() + 60000) })).toEqual([])
    expect(await service.getTransactions('agent-q', { offset: 99 })).toEqual([])
    expect(await service.getTransactions('agent-q', { endDate: new Date(0) })).toEqual([])
  })

  it('交易仓储 offset/limit 分页切片不重叠且并集为全集', async () => {
    const w = await service.createWallet('agent-page')
    await service.charge('agent-page', 10)
    await service.charge('agent-page', 20)
    await service.charge('agent-page', 30)
    const page1 = await txnRepo.findByWalletId(w.id, { limit: 2 })
    const page2 = await txnRepo.findByWalletId(w.id, { limit: 2, offset: 2 })
    expect(page1).toHaveLength(2)
    expect(page2).toHaveLength(1)
    const ids = new Set([...page1, ...page2].map(t => t.id))
    expect(ids.size).toBe(3)
  })

  it('交易仓储 update 忽略伪造的 id（主键不可改）且保留金额', async () => {
    const w = await service.createWallet('agent-upd')
    const tx = await service.charge('agent-upd', 777)
    const updated = await txnRepo.update(tx.id, { id: 'txn_forged', status: 'cancelled' })
    expect(updated.id).toBe(tx.id)
    expect(updated.amount).toBe(777)
    expect(updated.status).toBe('cancelled')
    expect(await txnRepo.findById('txn_forged')).toBeNull()
    expect(await txnRepo.findByOrderId('no-such-order')).toEqual([])
  })

  it('钱包冻结后退款仍可入账（refund 不以 frozen 为门禁，与 charge/pay 不同）', async () => {
    await service.createWallet('agent-fr')
    await service.charge('agent-fr', 1000)
    const payTx = await service.pay('agent-fr', 400, 'svc')
    await service.freezeWallet('agent-fr', '风控复核')
    const refundTx = await service.refund('agent-fr', payTx.id, 400)
    expect(refundTx.amount).toBe(400)
    expect((await service.getBalance('agent-fr')).total).toBe(1000)
  })

  it('冻结恰好等于可用余额后可用余额为 0，解冻恰好全额恢复', async () => {
    await service.createWallet('agent-fz')
    await service.charge('agent-fz', 500)
    await service.freeze('agent-fz', 500)
    let bal = await service.getBalance('agent-fz')
    expect(bal).toEqual({ total: 500, available: 0, frozen: 0 + 500, currency: 'CNY' })
    await expect(service.pay('agent-fz', 1, 'x')).rejects.toThrow(/Insufficient balance/)
    await service.unfreeze('agent-fz', 500)
    bal = await service.getBalance('agent-fz')
    expect(bal.available).toBe(500)
    expect(bal.frozen).toBe(0)
  })
})

// ---------- 定价：阈值临界与券边界 ----------
describe('定价阈值临界（T701 新增）', () => {
  let pricing: PricingService
  let pricingRepo: InMemoryPricingRepository
  let couponRepo: InMemoryCouponRepository

  beforeEach(() => {
    pricingRepo = new InMemoryPricingRepository()
    couponRepo = new InMemoryCouponRepository()
    pricing = new PricingService(pricingRepo, couponRepo)
  })

  const mkPricing = (over: Partial<ServicePricing> = {}): ServicePricing => ({
    id: 'p-1', agentId: 'ag', serviceId: 'svc', serviceName: 'S',
    pricingModel: 'per_call', basePrice: 1000, currency: 'CNY', isActive: true,
    createdAt: new Date(), updatedAt: new Date(), ...over,
  })

  it('数量折扣阈值：9 次无折扣、49 次为 10%、99 次为 15%', async () => {
    const p = mkPricing()
    expect((await pricing.calculatePrice({ pricing: p, quantity: 9 })).discount).toBe(0)
    expect((await pricing.calculatePrice({ pricing: p, quantity: 49 })).breakdown.quantityDiscount).toBe(Math.floor(49000 * 0.1))
    expect((await pricing.calculatePrice({ pricing: p, quantity: 99 })).breakdown.quantityDiscount).toBe(Math.floor(99000 * 0.15))
    expect((await pricing.calculatePrice({ pricing: p, quantity: 100 })).breakdown.quantityDiscount).toBe(20000)
  })

  it('per_call 结果失败仍收费（只有 per_result 失败免费）', async () => {
    const r = await pricing.calculatePrice({ pricing: mkPricing(), quantity: 3, resultSuccess: false })
    expect(r.finalPrice).toBe(3000)
    const ok = await pricing.calculatePrice({ pricing: mkPricing({ pricingModel: 'per_result' }), quantity: 3, resultSuccess: true })
    expect(ok.finalPrice).toBe(3000)
  })

  it('basePrice 为 0 的 freemium 定价可算价（NonNegative 允许 0）且结果为 0', async () => {
    const r = await pricing.calculatePrice({ pricing: mkPricing({ basePrice: 0, pricingModel: 'freemium' }), quantity: 5 })
    expect(r.originalPrice).toBe(0)
    expect(r.finalPrice).toBe(0)
  })

  it('仓库 delete 定价后索引清理，同 agent+service 可重建', async () => {
    const created = await pricing.createServicePricing('ag-x', 'svc-x', 'X', 'per_call', 100)
    expect(await pricingRepo.delete(created.id)).toBe(true)
    expect(await pricingRepo.findByAgentAndService('ag-x', 'svc-x')).toBeNull()
    const again = await pricing.createServicePricing('ag-x', 'svc-x', 'X', 'per_call', 200)
    expect(again.basePrice).toBe(200)
  })

  it('updateServicePricing 关停后 getServicePricing 抛 inactive', async () => {
    await pricing.createServicePricing('ag-y', 'svc-y', 'Y', 'per_call', 100)
    await pricing.updateServicePricing('ag-y', 'svc-y', { isActive: false })
    await expect(pricing.getServicePricing('ag-y', 'svc-y')).rejects.toThrow(/inactive/)
  })

  it('空白券码（纯空格）被拒', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    await expect(pricing.createCoupon('   ', 'fixed', 100, now, later)).rejects.toThrow(/non-empty/)
  })

  it('百分比券 100% 合法：全额抵扣（不超购买额）', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    await pricing.createCoupon('ALL100', 'percentage', 100, now, later)
    const p = mkPricing()
    const r = await pricing.applyCoupon('ALL100', p, 'cust', 12345)
    expect(r.discountAmount).toBe(12345)
  })

  it('usageLimit=0 表示不限次：recordUsage 连记 3 次仍有效', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    const coupon = await pricing.createCoupon('UNLIMIT', 'fixed', 100, now, later, { usageLimit: 0 })
    for (let i = 0; i < 3; i++) {
      await pricing.recordCouponUsage('UNLIMIT', 'cust', `order-${i}`, 100)
    }
    expect(await couponRepo.getUsageCount(coupon.id)).toBe(3)
    const v = await pricing.validateCoupon('UNLIMIT', 'svc', 1000)
    expect(v.valid).toBe(true)
  })

  it('free_trial 券受 maxDiscount 封顶（非无限全额）', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    await pricing.createCoupon('TRIALCAP', 'free_trial', 0, now, later, { maxDiscount: 500 })
    const r = await pricing.applyCoupon('TRIALCAP', mkPricing(), 'cust', 9999)
    expect(r.discountAmount).toBe(500)
  })

  it('数量为 0 + 优惠券：折扣 0、最终价 0（金额守恒不为负）', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    await pricing.createCoupon('ZEROQ', 'percentage', 50, now, later)
    const r = await pricing.calculatePrice({ pricing: mkPricing(), quantity: 0, discountCode: 'ZEROQ', customerId: 'c1' })
    expect(r.finalPrice).toBe(0)
    expect(r.discount).toBe(0)
  })
})

// ---------- 信用：等级临界与资格等值 ----------
describe('信用等级临界（T701 新增）', () => {
  it('恰好 800 分 = excellent（minScore 含界），折扣率 15%', async () => {
    const svc = new CreditScoreService(undefined, { ...DEFAULT_WEIGHTS, taskCompletionRate: 1.2, responseSpeed: 0, userRating: 0, onTimeDeliveryRate: 0, repeatCustomerRate: 0, disputeRate: 0 })
    const s = await svc.calculateCreditScore('ag800', { taskCompletionRate: 100 })
    expect(s.score).toBe(800)
    expect(s.level).toBe('excellent')
    expect(await svc.getCreditDiscountRate('ag800')).toBe(0.15)
  })

  it('799 分 = good 而非 excellent', async () => {
    const svc = new CreditScoreService(undefined, { ...DEFAULT_WEIGHTS, taskCompletionRate: 1.196, responseSpeed: 0, userRating: 0, onTimeDeliveryRate: 0, repeatCustomerRate: 0, disputeRate: 0 })
    const s = await svc.calculateCreditScore('ag799', { taskCompletionRate: 100 })
    expect(s.score).toBe(799)
    expect(s.level).toBe('good')
    expect(await svc.getCreditDiscountRate('ag799')).toBe(0.1)
  })

  it('399 分 = poor（fair 下界 400 之下），折扣率 0', async () => {
    const svc = new CreditScoreService(undefined, { ...DEFAULT_WEIGHTS, taskCompletionRate: 0.404, responseSpeed: 0, userRating: 0, onTimeDeliveryRate: 0, repeatCustomerRate: 0, disputeRate: 0 })
    const s = await svc.calculateCreditScore('ag399', { taskCompletionRate: 0 })
    expect(s.score).toBe(399)
    expect(s.level).toBe('poor')
    expect(await svc.getCreditDiscountRate('ag399')).toBe(0)
  })

  it('资格等值通过：score 恰等于 minimumScore、level 恰等于 minimumLevel', async () => {
    const svc = new CreditScoreService()
    await svc.getOrCreateCreditScore('ag-eq') // 默认 500 / fair
    expect(await svc.checkServiceEligibility('ag-eq', undefined, 500)).toEqual({ eligible: true })
    expect(await svc.checkServiceEligibility('ag-eq', 'fair')).toEqual({ eligible: true })
    expect((await svc.checkServiceEligibility('ag-eq', undefined, 501)).eligible).toBe(false)
  })

  it('用户评分平滑序列：5 星后 50→65，再 1 星 → 52', async () => {
    const svc = new CreditScoreService()
    const after5 = await svc.recordUserRating('ag-rate', 5)
    expect(after5.factors.userRating).toBe(65) // round(50*.7+100*.3)
    const after1 = await svc.recordUserRating('ag-rate', 1)
    expect(after1.factors.userRating).toBe(52) // round(65*.7+20*.3)=round(51.5)
  })

  it('响应时间 NaN 落入最慢档（20 分档）：responseSpeed 由 50 平滑到 41', async () => {
    const svc = new CreditScoreService()
    const s = await svc.recordTaskCompletion('ag-nan', true, true, Number.NaN)
    expect(s.factors.responseSpeed).toBe(41) // round(50*.7+20*.3)
  })

  it('calculateCreditScore 传空因子：分数不变但写一条历史', async () => {
    const svc = new CreditScoreService()
    const s = await svc.calculateCreditScore('ag-empty', {})
    expect(s.score).toBe(500)
    expect(s.history).toHaveLength(1)
    expect(s.history[0].change).toBe(0)
    expect(s.history[0].reason).toBe('定期信用评分更新')
  })
})

// ---------- 支付：仓储语义与无网关 ----------
describe('支付仓储与网关缺失（T701 新增）', () => {
  it('findByCustomerId limit=0 返回全部（falsy limit 不切片的既有语义）', async () => {
    const repo = new InMemoryPaymentRepository()
    const svc = new PaymentService(repo)
    for (let i = 0; i < 3; i++) {
      await svc.createOrder('cust-lim', 'ag-lim', 'svc', 100 + i, 'CNY')
    }
    expect(await repo.findByCustomerId('cust-lim', 0)).toHaveLength(3)
    expect(await repo.findByCustomerId('cust-lim', 2)).toHaveLength(2)
    expect(await repo.findByAgentId('nobody')).toEqual([])
  })

  it('订单 expiresAt ≈ now + expiresInMinutes 且 metadata 原样保留', async () => {
    const svc = new PaymentService()
    const before = Date.now()
    const { order } = await svc.createOrder('c1', 'a1', 's1', 500, 'USD', { couponCode: 'X10', quantity: 2 }, 45)
    const after = Date.now()
    expect(order.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 45 * 60000)
    expect(order.expiresAt.getTime()).toBeLessThanOrEqual(after + 45 * 60000)
    expect(order.metadata).toEqual({ couponCode: 'X10', quantity: 2 })
    expect(order.status).toBe('pending')
    expect(order.transactions).toEqual([])
  })

  it('已取消订单再次 initiatePayment 抛订单状态错误', async () => {
    const svc = new PaymentService()
    const { order } = await svc.createOrder('c2', 'a2', 's1', 500, 'CNY')
    await svc.cancelOrder(order.id)
    await expect(svc.initiatePayment(order.id, 'stripe')).rejects.toThrow(/订单状态错误/)
  })

  it('未注册网关：initiate 与 verify 均抛不支持的支付方式', async () => {
    const svc = new PaymentService(new InMemoryPaymentRepository(), new Map<PaymentMethod, IPaymentGateway>())
    const { order } = await svc.createOrder('c3', 'a3', 's1', 500, 'CNY')
    await expect(svc.initiatePayment(order.id, 'stripe')).rejects.toThrow(/不支持的支付方式/)
    await expect(svc.verifyAndCompletePayment(order.id, 'alipay')).rejects.toThrow(/不支持的支付方式/)
  })

  it('MockPaymentGateway：未知 paymentId 状态为 pending、验证失败', async () => {
    const gw = new MockPaymentGateway()
    expect(await gw.getPaymentStatus('nope')).toEqual({ status: 'pending' })
    expect(await gw.verifyPayment('nope')).toEqual({ success: false })
  })

  it('getPaymentRepo 暴露同一仓储实例（注入后可互查）', async () => {
    const repo = new InMemoryPaymentRepository()
    const svc = new PaymentService(repo)
    expect(svc.getPaymentRepo()).toBe(repo)
    const { order } = await svc.createOrder('c4', 'a4', 's1', 100, 'CNY')
    expect((await repo.findById(order.id))?.id).toBe(order.id)
  })
})

// ---------- 跨域联动：计价 → 订单 → 钱包结算 → 退款金额守恒 ----------
describe('跨域联动结算（T701 新增）', () => {
  it('计价结果即订单金额，钱包扣款与订单完成、双退款三处金额一致', async () => {
    const pricing = new PricingService()
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    const svcPricing = await pricing.createServicePricing('agent-z', 'svc-z', 'Z', 'per_call', 1000)
    await pricing.createCoupon('LINK10', 'percentage', 10, now, later)
    const priced = await pricing.calculatePrice({ pricing: svcPricing, quantity: 10, discountCode: 'LINK10', customerId: 'cust-z' })
    // 1000*10=10000；数量折扣10% =>1000；券10% of 9000 =>900；final=8100
    expect(priced.originalPrice).toBe(10000)
    expect(priced.finalPrice).toBe(8100)

    const wallet = new WalletService()
    await wallet.createWallet('agent-z')
    await wallet.charge('agent-z', 8100)
    const payTx = await wallet.pay('agent-z', priced.finalPrice, 'svc-z', { orderId: 'ord-link' })
    expect((await wallet.getBalance('agent-z')).available).toBe(0)

    const payments = new PaymentService()
    const { order } = await payments.createOrder('cust-z', 'agent-z', 'svc-z', priced.finalPrice, 'CNY', { couponCode: 'LINK10' })
    await payments.initiatePayment(order.id, 'balance')
    expect((await payments.getOrder(order.id)).status).toBe('completed')

    // 订单侧全额退款 + 钱包侧同一金额退款，余额恢复、订单两侧状态一致
    const refund = await payments.requestRefund({ orderId: order.id, amount: 0, reason: '联动测试', requestedBy: 'tester' })
    expect(refund).toMatchObject({ success: true, refundAmount: 8100, remainingAmount: 0 })
    expect((await payments.getOrder(order.id)).status).toBe('refunded')
    const walletRefund = await wallet.refund('agent-z', payTx.id, refund.refundAmount)
    expect(walletRefund.amount).toBe(8100)
    expect((await wallet.getBalance('agent-z')).total).toBe(8100)
  })

  it('信用折扣率与定价券折扣可叠加换算：excellent 15% 折扣后价格与券 15% 一致', async () => {
    const credit = new CreditScoreService(undefined, { ...DEFAULT_WEIGHTS, taskCompletionRate: 1.2, responseSpeed: 0, userRating: 0, onTimeDeliveryRate: 0, repeatCustomerRate: 0, disputeRate: 0 })
    await credit.calculateCreditScore('agent-z2', { taskCompletionRate: 100 })
    const rate = await credit.getCreditDiscountRate('agent-z2')
    expect(rate).toBe(0.15)

    const pricing = new PricingService()
    const now = new Date(); const later = new Date(now.getTime() + 86400000)
    const sp = await pricing.createServicePricing('agent-z2', 'svc-z2', 'Z2', 'per_call', 10000)
    await pricing.createCoupon('CR15', 'percentage', 15, now, later)
    const r = await pricing.calculatePrice({ pricing: sp, quantity: 1, discountCode: 'CR15', customerId: 'c' })
    expect(r.finalPrice).toBe(Math.floor(10000 * (1 - rate)))
  })
})
