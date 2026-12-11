/**
 * Prisma 种子脚本（T605-database-migration-scripts）
 *
 * 覆盖用户 / 订单 / 支付记录三张表，与 prisma/seed.sql 数据一一对应。
 * 全部使用 upsert，重复执行幂等。
 *
 * 运行方式（安装 prisma 后）：
 *   npx prisma db seed
 * 或：
 *   npx tsx prisma/seed.ts
 *
 * 注意：密码字段使用演示 bcrypt 占位哈希；正式环境必须替换为真实哈希，
 * 且不得将本文件用于生产种子。
 */

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const DEMO_PASSWORD_HASH = '$2b$10$demo.bcrypt.hash.placeholder'

async function main(): Promise<void> {
  // ── 1. 用户 ──────────────────────────────────────────────────
  const users = [
    {
      id: 'usr_demo_admin',
      email: 'admin@7zi.demo',
      password: DEMO_PASSWORD_HASH,
      name: '平台管理员',
      role: 'admin',
      roles: '["admin"]',
      status: 'active',
      permissions: '["users:read","users:write","orders:read","billing:read"]',
      metadata: '{"source":"seed","locale":"zh-CN"}',
      tenantId: 'default',
    },
    {
      id: 'usr_demo_member',
      email: 'member@7zi.demo',
      password: DEMO_PASSWORD_HASH,
      name: '示例用户',
      role: 'member',
      roles: '["member"]',
      status: 'active',
      permissions: '["orders:read","orders:create"]',
      metadata: '{"source":"seed","locale":"zh-CN"}',
      tenantId: 'default',
    },
    {
      id: 'usr_demo_guest',
      email: 'guest@7zi.demo',
      password: DEMO_PASSWORD_HASH,
      name: '访客用户',
      role: 'guest',
      roles: '["guest"]',
      status: 'active',
      permissions: '["orders:read"]',
      metadata: '{"source":"seed","locale":"zh-CN"}',
      tenantId: 'default',
    },
  ]

  for (const user of users) {
    await prisma.user.upsert({
      where: { email: user.email },
      update: {},
      create: user,
    })
  }

  // ── 2. 订单 ──────────────────────────────────────────────────
  const orders = [
    {
      id: 'ord_demo_001',
      orderNo: 'ORD202612090001',
      userId: 'usr_demo_member',
      tenantId: 'default',
      type: 'subscription',
      status: 'completed',
      amountCents: 29900,
      currency: 'CNY',
      items: '[{"planId":"plan_professional","quantity":1}]',
      metadata: '{"source":"seed"}',
      planId: 'plan_professional',
      paidAt: new Date('2026-12-09T01:00:00Z'),
    },
    {
      id: 'ord_demo_002',
      orderNo: 'ORD202612090002',
      userId: 'usr_demo_member',
      tenantId: 'default',
      type: 'one_time',
      status: 'paid',
      amountCents: 9900,
      currency: 'CNY',
      items: '[{"sku":"addon_storage_10gb","quantity":1}]',
      metadata: '{"source":"seed"}',
      planId: null,
      paidAt: new Date('2026-12-09T02:00:00Z'),
    },
    {
      id: 'ord_demo_003',
      orderNo: 'ORD202612090003',
      userId: 'usr_demo_admin',
      tenantId: 'default',
      type: 'subscription',
      status: 'pending',
      amountCents: 9900,
      currency: 'CNY',
      items: '[{"planId":"plan_starter","quantity":1}]',
      metadata: '{"source":"seed"}',
      planId: 'plan_starter',
      expiresAt: new Date('2026-12-10T00:00:00Z'),
    },
    {
      id: 'ord_demo_004',
      orderNo: 'ORD202612090004',
      userId: 'usr_demo_guest',
      tenantId: 'default',
      type: 'one_time',
      status: 'cancelled',
      amountCents: 19900,
      currency: 'CNY',
      items: '[{"sku":"addon_workflow_pack","quantity":1}]',
      metadata: '{"source":"seed"}',
      planId: null,
      cancelledAt: new Date('2026-12-09T04:00:00Z'),
    },
  ]

  for (const order of orders) {
    await prisma.order.upsert({
      where: { orderNo: order.orderNo },
      update: {},
      create: order,
    })
  }

  // ── 3. 支付记录 ──────────────────────────────────────────────
  const payments = [
    {
      id: 'pay_demo_001',
      transactionNo: 'TXN202612090001',
      orderId: 'ord_demo_001',
      userId: 'usr_demo_member',
      tenantId: 'default',
      method: 'alipay',
      status: 'succeeded',
      amountCents: 29900,
      currency: 'CNY',
      channelTxnId: 'ALI-DEMO-20261209-001',
      rawPayload: '{"channel":"alipay","trade_status":"TRADE_SUCCESS"}',
      paidAt: new Date('2026-12-09T01:00:00Z'),
    },
    {
      id: 'pay_demo_002',
      transactionNo: 'TXN202612090002',
      orderId: 'ord_demo_002',
      userId: 'usr_demo_member',
      tenantId: 'default',
      method: 'wechat',
      status: 'succeeded',
      amountCents: 9900,
      currency: 'CNY',
      channelTxnId: 'WX-DEMO-20261209-002',
      rawPayload: '{"channel":"wechat","return_code":"SUCCESS"}',
      paidAt: new Date('2026-12-09T02:00:00Z'),
    },
    {
      id: 'pay_demo_003',
      transactionNo: 'TXN202612090003',
      orderId: 'ord_demo_003',
      userId: 'usr_demo_admin',
      tenantId: 'default',
      method: 'stripe',
      status: 'failed',
      amountCents: 9900,
      currency: 'CNY',
      channelTxnId: 'STRIPE-DEMO-20261209-003',
      rawPayload: '{"channel":"stripe","error":"card_declined"}',
      expiresAt: new Date('2026-12-10T00:00:00Z'),
    },
    {
      id: 'pay_demo_004',
      transactionNo: 'TXN202612090004',
      orderId: 'ord_demo_004',
      userId: 'usr_demo_guest',
      tenantId: 'default',
      method: 'card',
      status: 'refunded',
      amountCents: 19900,
      currency: 'CNY',
      channelTxnId: 'CARD-DEMO-20261209-004',
      rawPayload: '{"channel":"card","refund_id":"REF-DEMO-004"}',
      paidAt: new Date('2026-12-09T03:40:00Z'),
      refundedAt: new Date('2026-12-09T04:00:00Z'),
    },
  ]

  for (const payment of payments) {
    await prisma.payment.upsert({
      where: { transactionNo: payment.transactionNo },
      update: {},
      create: payment,
    })
  }

  const [userCount, orderCount, paymentCount] = await Promise.all([
    prisma.user.count(),
    prisma.order.count(),
    prisma.payment.count(),
  ])

  console.log(
    `[seed] done — users=${userCount} orders=${orderCount} payment_records=${paymentCount}`
  )
}

main()
  .catch((error) => {
    console.error('[seed] failed', error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
