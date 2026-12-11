/**
 * T605 验证脚本：对内存 SQLite 跑通
 *   001_multi_tenant.sql（建 tenants/plans/users 旧表... 注意兼容）
 *   → prisma up migration → seed → 校验 → down → 再 up
 *
 * 用法: node prisma/verify-t605.cjs
 */
const Database = require('better-sqlite3')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const MIG_SQL = fs.readFileSync(
  path.join(ROOT, 'prisma/migrations/20261209000000_init_users_orders_payments/migration.sql'),
  'utf8'
)
const DOWN_SQL = fs.readFileSync(
  path.join(ROOT, 'prisma/migrations/20261209000000_init_users_orders_payments/down.sql'),
  'utf8'
)
const SEED_SQL = fs.readFileSync(path.join(ROOT, 'prisma/seed.sql'), 'utf8')

let failures = 0
function check(name, cond, extra = '') {
  const ok = !!cond
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
  if (!ok) failures++
}

function freshDb() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  // 父表最小种子：tenants(id='default') 与 plans（001_multi_tenant.sql 已建）
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
                          plan TEXT DEFAULT 'starter', status TEXT DEFAULT 'active',
                          isolation_mode TEXT DEFAULT 'shared', database_url TEXT,
                          schema_name TEXT, settings TEXT,
                          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE plans (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
                        price_monthly DECIMAL(10,2), price_yearly DECIMAL(10,2),
                        features TEXT, limits TEXT,
                        created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO tenants (id, name, slug, plan, status) VALUES ('default', 'Default Tenant', 'default', 'professional', 'active');
  `)
  return db
}

function tables(db) {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((r) => r.name)
}

function idxCount(db) {
  // 仅统计本迁移命名索引（idx_* 与 *_key），排除 SQLite 自动索引
  return db
    .prepare(
      "SELECT COUNT(*) c FROM sqlite_master WHERE type='index' AND (name LIKE 'idx_%' OR name LIKE '%_key')"
    )
    .get().c
}

function fkList(db, table) {
  return db.prepare(`PRAGMA foreign_key_list(${table})`).all()
}

// ── Up ──────────────────────────────────────────────────────────
let db = freshDb()
db.exec(MIG_SQL)
check('up: 三表创建', ['orders', 'payment_records', 'users'].every((t) => tables(db).includes(t)), tables(db).join(','))
check('up: 索引数 = 27 (idx_* 23 + *_key unique 4)', idxCount(db) === 27, `actual=${idxCount(db)}`)

const fkOrders = fkList(db, 'orders')
const fkPay = fkList(db, 'payment_records')
const fkUsers = fkList(db, 'users')
check('up: orders.user_id FK → users(id) CASCADE',
  fkOrders.some((f) => f.from === 'user_id' && f.table === 'users' && f.on_delete === 'CASCADE'))
check('up: orders.plan_id FK → plans(id) SET NULL',
  fkOrders.some((f) => f.from === 'plan_id' && f.table === 'plans' && f.on_delete === 'SET NULL'))
check('up: payment_records.order_id FK → orders(id) CASCADE',
  fkPay.some((f) => f.from === 'order_id' && f.table === 'orders' && f.on_delete === 'CASCADE'))
check('up: users.tenant_id FK → tenants(id) SET DEFAULT',
  fkUsers.some((f) => f.from === 'tenant_id' && f.table === 'tenants' && f.on_delete === 'SET DEFAULT'))

// ── Seed ────────────────────────────────────────────────────────
db.exec(SEED_SQL)
db.exec(SEED_SQL) // 幂等再跑一次
check('seed: users=3', db.prepare('SELECT COUNT(*) c FROM users').get().c === 3)
check('seed: orders=4', db.prepare('SELECT COUNT(*) c FROM orders').get().c === 4)
check('seed: payment_records=4', db.prepare('SELECT COUNT(*) c FROM payment_records').get().c === 4)
check('seed: plans=3', db.prepare('SELECT COUNT(*) c FROM plans').get().c === 3)
const joinOk = db
  .prepare(
    `SELECT COUNT(*) c FROM payment_records p
     JOIN orders o ON o.id = p.order_id JOIN users u ON u.id = p.user_id`
  )
  .get().c
check('seed: 支付↔订单↔用户 JOIN 完整', joinOk === 4, `joined=${joinOk}`)
const fkViolations = db.pragma('foreign_key_check')
check('seed: foreign_key_check 为空', fkViolations.length === 0, JSON.stringify(fkViolations))
const integrity = db.pragma('integrity_check', { simple: true })
check('seed: integrity_check ok', integrity === 'ok', String(integrity))

// ── 约束校验 ────────────────────────────────────────────────────
function expectFail(name, fn) {
  try {
    fn()
    check(name, false, 'expected error but succeeded')
  } catch (e) {
    check(name, true, e.message.slice(0, 60))
  }
}
expectFail('check: 非法 orders.status 被拒绝', () =>
  db
    .prepare(
      `INSERT INTO orders (id, order_no, user_id, status, amount_cents) VALUES ('x1','ORD-BAD','usr_demo_member','bogus',100)`
    )
    .run()
)
expectFail('check: 负金额被拒绝', () =>
  db
    .prepare(
      `INSERT INTO orders (id, order_no, user_id, amount_cents) VALUES ('x2','ORD-BAD2','usr_demo_member',-1)`
    )
    .run()
)
expectFail('check: 重复 email 被拒绝', () =>
  db
    .prepare(
      `INSERT INTO users (id, email, password, name) VALUES ('x3','admin@7zi.demo','p','n')`
    )
    .run()
)
expectFail('check: 不存在 user_id 的 FK 被拒绝', () =>
  db
    .prepare(
      `INSERT INTO orders (id, order_no, user_id, amount_cents) VALUES ('x4','ORD-BAD4','no_such_user',100)`
    )
    .run()
)

// ── Down ────────────────────────────────────────────────────────
db.exec(DOWN_SQL)
check('down: 三表删除', !['orders', 'payment_records', 'users'].some((t) => tables(db).includes(t)), tables(db).join(','))
check('down: 索引清零（除自动索引）', idxCount(db) === 0, `actual=${idxCount(db)}`)

// ── 再 Up（可逆）────────────────────────────────────────────────
db.exec(MIG_SQL)
db.exec(SEED_SQL)
check('re-up: 往返迁移后数据完整', db.prepare('SELECT COUNT(*) c FROM payment_records').get().c === 4)
db.close()

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
