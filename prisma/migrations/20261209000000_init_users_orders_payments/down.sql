-- Down migration for 20261209000000_init_users_orders_payments
-- Prisma Migrate 仅支持 up（前向）迁移；本文件提供等价的回滚 SQL，
-- 供人工回滚 / CI 校验 / 运行时 TS 迁移回滚路径使用。
-- 删除顺序：子表 → 父表（payment_records → orders → users）。

-- DropIndex
DROP INDEX IF EXISTS "idx_payment_records_status_created";
DROP INDEX IF EXISTS "idx_payment_records_user_status";
DROP INDEX IF EXISTS "idx_payment_records_order_status";
DROP INDEX IF EXISTS "idx_payment_records_created_at";
DROP INDEX IF EXISTS "idx_payment_records_method";
DROP INDEX IF EXISTS "idx_payment_records_status";
DROP INDEX IF EXISTS "idx_payment_records_tenant_id";
DROP INDEX IF EXISTS "idx_payment_records_user_id";
DROP INDEX IF EXISTS "idx_payment_records_order_id";
DROP INDEX IF EXISTS "payment_records_channel_txn_id_key";
DROP INDEX IF EXISTS "payment_records_transaction_no_key";

-- DropTable
DROP TABLE IF EXISTS "payment_records";

-- DropIndex
DROP INDEX IF EXISTS "idx_orders_status_created";
DROP INDEX IF EXISTS "idx_orders_user_created";
DROP INDEX IF EXISTS "idx_orders_user_status";
DROP INDEX IF EXISTS "idx_orders_created_at";
DROP INDEX IF EXISTS "idx_orders_plan_id";
DROP INDEX IF EXISTS "idx_orders_type";
DROP INDEX IF EXISTS "idx_orders_status";
DROP INDEX IF EXISTS "idx_orders_tenant_id";
DROP INDEX IF EXISTS "idx_orders_user_id";
DROP INDEX IF EXISTS "orders_order_no_key";

-- DropTable
DROP TABLE IF EXISTS "orders";

-- DropIndex
DROP INDEX IF EXISTS "idx_users_last_login";
DROP INDEX IF EXISTS "idx_users_created_at";
DROP INDEX IF EXISTS "idx_users_tenant_id";
DROP INDEX IF EXISTS "idx_users_role";
DROP INDEX IF EXISTS "idx_users_status";
DROP INDEX IF EXISTS "users_email_key";

-- DropTable
DROP TABLE IF EXISTS "users";
