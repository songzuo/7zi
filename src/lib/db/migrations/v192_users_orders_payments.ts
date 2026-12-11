/**
 * v1.9.2 Migration: Users / Orders / Payment Records (T605-database-migration-scripts)
 *
 * 本迁移与 Prisma 迁移
 * `prisma/migrations/20261209000000_init_users_orders_payments/migration.sql`
 * 结构完全一致，专为现行 better-sqlite3 运行时提供：
 * - users: 平台用户（含多租户 tenant_id，FK → tenants）
 * - orders: 平台订单（FK → users / tenants / plans）
 * - payment_records: 支付记录（FK → orders / users / tenants）
 *
 * - 全部索引与外键约束（ON DELETE CASCADE 行为）在 Prisma schema.prisma 同步声明
 * - run seed: 见 prisma/seed.ts 与 prisma/seed.sql（3 用户 / 4 订单 / 4 支付记录）
 * - 回滚: 本文件 down() 与 prisma 迁移目录下的 rollback.sql 等价
 */

import { getDatabaseAsync } from '../connection'
import { logger } from '../../logger'

/**
 * Migration version 8: Add users / orders / payment_records tables
 */
export async function up(): Promise<void> {
  const db = await getDatabaseAsync()

  logger.info('Migration 8: Creating users / orders / payment_records tables', { category: 'db' })

  // Enable foreign keys
  db.exec('PRAGMA foreign_keys = ON')

  // Prerequisites: users/orders reference tenants/plans. Ensure they exist
  // (created by 001_multi_tenant.sql in manual flow, but that file is not
  // executed by the migration runner, so create idempotently here).
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      plan TEXT DEFAULT 'starter',
      status TEXT DEFAULT 'active',
      isolation_mode TEXT DEFAULT 'shared',
      database_url TEXT,
      schema_name TEXT,
      settings TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      price_monthly DECIMAL(10,2),
      price_yearly DECIMAL(10,2),
      features TEXT,
      limits TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  // Seed default tenant so FK with DEFAULT 'default' is satisfiable
  db.exec(`
    INSERT OR IGNORE INTO tenants (id, name, slug, plan, status, isolation_mode)
    VALUES ('default', 'Default Tenant', 'default', 'professional', 'active', 'shared')
  `)

  // Handle pre-existing `users` table (created by initializeUserTables without
  // tenant_id): CREATE TABLE IF NOT EXISTS would silently skip, then creating
  // tenant_id indexes would fail. Add the missing column idempotently.
  const existingUsers = db.queryRows(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='users'"
  )
  if (existingUsers.length > 0) {
    const cols = db
      .queryRows<{ name: string }>('PRAGMA table_info(users)')
      .map((r) => r.name)
    if (!cols.includes('tenant_id')) {
      db.exec("ALTER TABLE users ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'default'")
    }
  }

  // ========================================
  // Table 1: users （平台用户，与 initializeUserTables() 对齐 + tenant_id)
  // ========================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      avatar TEXT,
      role TEXT NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'admin', 'member', 'guest')),
      roles TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive', 'suspended', 'deleted')),
      permissions TEXT NOT NULL DEFAULT '[]',
      custom_permissions TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      tenant_id TEXT NOT NULL DEFAULT 'default',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET DEFAULT ON UPDATE CASCADE
    )
  `)

  // ========================================
  // Table 2: orders（平台订单）
  // ========================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_no TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'default',
      type TEXT NOT NULL DEFAULT 'one_time'
        CHECK (type IN ('subscription', 'one_time', 'usage', 'refund')),
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'completed', 'cancelled', 'refunded', 'expired')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'CNY' CHECK (length(currency) = 3),
      items TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      plan_id TEXT,
      paid_at TEXT,
      cancelled_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET DEFAULT ON UPDATE CASCADE,
      FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL ON UPDATE CASCADE
    )
  `)

  // ========================================
  // Table 3: payment_records（支付记录）
  // ========================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_records (
      id TEXT PRIMARY KEY,
      transaction_no TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'default',
      method TEXT NOT NULL
        CHECK (method IN ('alipay', 'wechat', 'stripe', 'card', 'bank_transfer')),
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'refunded', 'closed')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'CNY' CHECK (length(currency) = 3),
      channel_txn_id TEXT UNIQUE,
      raw_payload TEXT NOT NULL DEFAULT '{}',
      paid_at TEXT,
      refunded_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET DEFAULT ON UPDATE CASCADE
    )
  `)

  // ========================================
  // Indexes
  // ========================================
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_status ON users(status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_tenant_id ON users(tenant_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_last_login ON users(last_login_at DESC)')

  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_tenant_id ON orders(tenant_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(type)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_plan_id ON orders(plan_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_user_status ON orders(user_id, status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC)')

  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_order_id ON payment_records(order_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_user_id ON payment_records(user_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_tenant_id ON payment_records(tenant_id)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_status ON payment_records(status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_method ON payment_records(method)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_created_at ON payment_records(created_at DESC)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_order_status ON payment_records(order_id, status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_user_status ON payment_records(user_id, status)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_records_status_created ON payment_records(status, created_at DESC)')

  logger.info('Migration 8: Created 3 tables with 23 indexes', { category: 'db' })
}

/**
 * Rollback: Drop payment_records / orders / users (child tables first)
 */
export async function down(): Promise<void> {
  const db = await getDatabaseAsync()

  logger.info('Migration 8 rollback: Dropping users / orders / payment_records tables', {
    category: 'db',
  })

  const indexes = [
    'idx_payment_records_status_created',
    'idx_payment_records_user_status',
    'idx_payment_records_order_status',
    'idx_payment_records_created_at',
    'idx_payment_records_method',
    'idx_payment_records_status',
    'idx_payment_records_tenant_id',
    'idx_payment_records_user_id',
    'idx_payment_records_order_id',
    'idx_orders_status_created',
    'idx_orders_user_created',
    'idx_orders_user_status',
    'idx_orders_created_at',
    'idx_orders_plan_id',
    'idx_orders_type',
    'idx_orders_status',
    'idx_orders_tenant_id',
    'idx_orders_user_id',
    'idx_users_last_login',
    'idx_users_created_at',
    'idx_users_tenant_id',
    'idx_users_role',
    'idx_users_status',
  ]

  for (const index of indexes) {
    db.exec(`DROP INDEX IF EXISTS ${index}`)
  }

  // Drop tables in reverse dependency order
  const tables = ['payment_records', 'orders', 'users']

  for (const table of tables) {
    db.exec(`DROP TABLE IF EXISTS ${table}`)
  }

  logger.info('Migration 8 rollback: All tables and indexes removed', { category: 'db' })
}

/**
 * Verify migration success
 */
export async function verify(): Promise<{
  success: boolean
  tables: string[]
  missingTables: string[]
  indexes: number
}> {
  const db = await getDatabaseAsync()

  const expectedTables = ['users', 'orders', 'payment_records']

  const result = db.queryRows(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
  )
  const existingTables = result.map(r => r.name as string)

  const missingTables = expectedTables.filter(t => !existingTables.includes(t))

  const indexResult = db.queryRows(
    "SELECT COUNT(*) as count FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' AND (tbl_name IN ('users', 'orders', 'payment_records'))"
  )
  const indexCount = (indexResult[0]?.count as number) || 0

  return {
    success: missingTables.length === 0,
    tables: existingTables.filter(t => expectedTables.includes(t)),
    missingTables,
    indexes: indexCount,
  }
}

const defaultExport = { up, down, verify }
export default defaultExport
