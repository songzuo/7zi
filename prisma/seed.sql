-- 7zi 平台种子数据（T605-database-migration-scripts）
-- 作用：为 users / orders / payment_records 三表填充演示数据。
-- 与 prisma/seed.ts 等价（幂等可重复执行）；密码为演示哈希占位，正式环境禁止使用。
--
-- 前置条件（FK 父行必须先存在）：
--   1. tenants 表含 id='default'（001_multi_tenant.sql 已插入）
--   2. plans 表含 plan_starter / plan_professional / plan_enterprise（001 已插入，
--      本文件再次 INSERT OR IGNORE 保证独立运行）
-- 执行顺序：users → orders → payment_records（满足外键）

PRAGMA foreign_keys = ON;

-- ── 1. 订阅计划（幂等）─────────────────────────────────────────────
INSERT OR IGNORE INTO plans (id, name, type, price_monthly, price_yearly, features, limits)
VALUES
  ('plan_starter', 'Starter', 'subscription', 99.00, 990.00,
   '{"agents": 5, "workflows": 10, "storage": 10, "support": "email"}',
   '{"ai_calls": 1000, "workflow_runs": 100, "storage_gb": 10}'),
  ('plan_professional', 'Professional', 'subscription', 299.00, 2990.00,
   '{"agents": 50, "workflows": 100, "storage": 100, "support": "priority"}',
   '{"ai_calls": 10000, "workflow_runs": 1000, "storage_gb": 100}'),
  ('plan_enterprise', 'Enterprise', 'subscription', 999.00, 9990.00,
   '{"agents": "unlimited", "workflows": "unlimited", "storage": "unlimited", "support": "24/7"}',
   '{"ai_calls": "unlimited", "workflow_runs": "unlimited", "storage_gb": "unlimited"}');

-- ── 2. 用户（admin / member / guest 三种角色）──────────────────────
INSERT OR IGNORE INTO users (
  id, email, password, name, avatar, role, roles, status,
  permissions, custom_permissions, metadata, tenant_id,
  created_at, updated_at, last_login_at
) VALUES
  ('usr_demo_admin', 'admin@7zi.demo', '$2b$10$demo.bcrypt.hash.placeholder',
   '平台管理员', NULL, 'admin', '["admin"]', 'active',
   '["users:read","users:write","orders:read","billing:read"]', '[]',
   '{"source":"seed","locale":"zh-CN"}', 'default',
   '2026-12-09 00:00:00', '2026-12-09 00:00:00', '2026-12-09 08:00:00'),
  ('usr_demo_member', 'member@7zi.demo', '$2b$10$demo.bcrypt.hash.placeholder',
   '示例用户', NULL, 'member', '["member"]', 'active',
   '["orders:read","orders:create"]', '[]',
   '{"source":"seed","locale":"zh-CN"}', 'default',
   '2026-12-09 00:00:00', '2026-12-09 00:00:00', '2026-12-09 07:30:00'),
  ('usr_demo_guest', 'guest@7zi.demo', '$2b$10$demo.bcrypt.hash.placeholder',
   '访客用户', NULL, 'guest', '["guest"]', 'active',
   '["orders:read"]', '[]',
   '{"source":"seed","locale":"zh-CN"}', 'default',
   '2026-12-09 00:00:00', '2026-12-09 00:00:00', NULL);

-- ── 3. 订单（覆盖 completed / paid / pending / cancelled 状态）─────
INSERT OR IGNORE INTO orders (
  id, order_no, user_id, tenant_id, type, status, amount_cents, currency,
  items, metadata, plan_id, paid_at, cancelled_at, expires_at,
  created_at, updated_at
) VALUES
  ('ord_demo_001', 'ORD202612090001', 'usr_demo_member', 'default',
   'subscription', 'completed', 29900, 'CNY',
   '[{"plan":"plan_professional","qty":1}]', '{"source":"seed"}',
   'plan_professional', '2026-12-09 01:00:00', NULL, NULL,
   '2026-12-09 00:20:00', '2026-12-09 01:00:00'),
  ('ord_demo_002', 'ORD202612090002', 'usr_demo_member', 'default',
   'one_time', 'paid', 9900, 'CNY',
   '[{"plan":"plan_starter","qty":1}]', '{"source":"seed"}',
   'plan_starter', '2026-12-09 02:00:00', NULL, NULL,
   '2026-12-09 01:30:00', '2026-12-09 02:00:00'),
  ('ord_demo_003', 'ORD202612090003', 'usr_demo_admin', 'default',
   'subscription', 'pending', 99900, 'CNY',
   '[{"plan":"plan_enterprise","qty":1}]', '{"source":"seed"}',
   'plan_enterprise', NULL, NULL, '2026-12-10 00:00:00',
   '2026-12-09 03:00:00', '2026-12-09 03:00:00'),
  ('ord_demo_004', 'ORD202612090004', 'usr_demo_guest', 'default',
   'one_time', 'cancelled', 19900, 'CNY',
   '[{"sku":"addon_workflow_pack","qty":1}]', '{"source":"seed"}',
   NULL, NULL, '2026-12-09 04:00:00', NULL,
   '2026-12-09 03:30:00', '2026-12-09 04:00:00');

-- ── 4. 支付记录（成功 / 失败 / 退款 各一）─────────────────────────
INSERT OR IGNORE INTO payment_records (
  id, transaction_no, order_id, user_id, tenant_id, method, status,
  amount_cents, currency, channel_txn_id, raw_payload,
  paid_at, refunded_at, expires_at, created_at, updated_at
) VALUES
  ('pay_demo_001', 'TXN202612090001', 'ord_demo_001', 'usr_demo_member', 'default',
   'alipay', 'succeeded', 29900, 'CNY', 'ALI202612090001A',
   '{"channel":"alipay","trade_status":"TRADE_SUCCESS"}',
   '2026-12-09 01:00:00', NULL, NULL,
   '2026-12-09 00:59:00', '2026-12-09 01:00:00'),
  ('pay_demo_002', 'TXN202612090002', 'ord_demo_002', 'usr_demo_member', 'default',
   'wechat', 'succeeded', 9900, 'CNY', 'WX202612090002B',
   '{"channel":"wechat","return_code":"SUCCESS"}',
   '2026-12-09 02:00:00', NULL, NULL,
   '2026-12-09 01:59:00', '2026-12-09 02:00:00'),
  ('pay_demo_003', 'TXN202612090003', 'ord_demo_003', 'usr_demo_admin', 'default',
   'stripe', 'failed', 99900, 'CNY', 'pi_demo_202612090003',
   '{"channel":"stripe","error":"card_declined"}',
   NULL, NULL, '2026-12-10 00:00:00',
   '2026-12-09 03:01:00', '2026-12-09 03:05:00'),
  ('pay_demo_004', 'TXN202612090004', 'ord_demo_004', 'usr_demo_guest', 'default',
   'card', 'refunded', 19900, 'CNY', 'ch_demo_202612090004',
   '{"channel":"card","status":"refunded"}',
   '2026-12-09 03:40:00', '2026-12-09 04:00:00', NULL,
   '2026-12-09 03:39:00', '2026-12-09 04:00:00');
