-- CreateTable
CREATE TABLE IF NOT EXISTS "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "avatar" TEXT,
    "role" TEXT NOT NULL DEFAULT 'member' CHECK ("role" IN ('owner', 'admin', 'member', 'guest')),
    "roles" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'inactive', 'suspended', 'deleted')),
    "permissions" TEXT NOT NULL DEFAULT '[]',
    "custom_permissions" TEXT NOT NULL DEFAULT '[]',
    "metadata" TEXT NOT NULL DEFAULT '{}',
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_login_at" DATETIME,
    CONSTRAINT "users_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET DEFAULT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "orders" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "order_no" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "type" TEXT NOT NULL DEFAULT 'one_time' CHECK ("type" IN ('subscription', 'one_time', 'usage', 'refund')),
    "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'paid', 'completed', 'cancelled', 'refunded', 'expired')),
    "amount_cents" INTEGER NOT NULL CHECK ("amount_cents" >= 0),
    "currency" TEXT NOT NULL DEFAULT 'CNY' CHECK (length("currency") = 3),
    "items" TEXT NOT NULL DEFAULT '[]',
    "metadata" TEXT NOT NULL DEFAULT '{}',
    "plan_id" TEXT,
    "paid_at" DATETIME,
    "cancelled_at" DATETIME,
    "expires_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "orders_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "orders_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET DEFAULT ON UPDATE CASCADE,
    CONSTRAINT "orders_plan_fk" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "payment_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transaction_no" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "method" TEXT NOT NULL CHECK ("method" IN ('alipay', 'wechat', 'stripe', 'card', 'bank_transfer')),
    "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'processing', 'succeeded', 'failed', 'refunded', 'closed')),
    "amount_cents" INTEGER NOT NULL CHECK ("amount_cents" >= 0),
    "currency" TEXT NOT NULL DEFAULT 'CNY' CHECK (length("currency") = 3),
    "channel_txn_id" TEXT,
    "raw_payload" TEXT NOT NULL DEFAULT '{}',
    "paid_at" DATETIME,
    "refunded_at" DATETIME,
    "expires_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_records_order_fk" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "payment_records_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "payment_records_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET DEFAULT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_users_status" ON "users"("status");

-- CreateIndex
CREATE INDEX "idx_users_role" ON "users"("role");

-- CreateIndex
CREATE INDEX "idx_users_tenant_id" ON "users"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_users_created_at" ON "users"("created_at");

-- CreateIndex
CREATE INDEX "idx_users_last_login" ON "users"("last_login_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "orders_order_no_key" ON "orders"("order_no");

-- CreateIndex
CREATE INDEX "idx_orders_user_id" ON "orders"("user_id");

-- CreateIndex
CREATE INDEX "idx_orders_tenant_id" ON "orders"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_orders_status" ON "orders"("status");

-- CreateIndex
CREATE INDEX "idx_orders_type" ON "orders"("type");

-- CreateIndex
CREATE INDEX "idx_orders_plan_id" ON "orders"("plan_id");

-- CreateIndex
CREATE INDEX "idx_orders_created_at" ON "orders"("created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_orders_user_status" ON "orders"("user_id", "status");

-- CreateIndex
CREATE INDEX "idx_orders_user_created" ON "orders"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_orders_status_created" ON "orders"("status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "payment_records_transaction_no_key" ON "payment_records"("transaction_no");

-- CreateIndex
CREATE UNIQUE INDEX "payment_records_channel_txn_id_key" ON "payment_records"("channel_txn_id");

-- CreateIndex
CREATE INDEX "idx_payment_records_order_id" ON "payment_records"("order_id");

-- CreateIndex
CREATE INDEX "idx_payment_records_user_id" ON "payment_records"("user_id");

-- CreateIndex
CREATE INDEX "idx_payment_records_tenant_id" ON "payment_records"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_payment_records_status" ON "payment_records"("status");

-- CreateIndex
CREATE INDEX "idx_payment_records_method" ON "payment_records"("method");

-- CreateIndex
CREATE INDEX "idx_payment_records_created_at" ON "payment_records"("created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_payment_records_order_status" ON "payment_records"("order_id", "status");

-- CreateIndex
CREATE INDEX "idx_payment_records_user_status" ON "payment_records"("user_id", "status");

-- CreateIndex
CREATE INDEX "idx_payment_records_status_created" ON "payment_records"("status", "created_at" DESC);
