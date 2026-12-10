import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))

vi.mock('../../connection', () => ({
  getDatabaseAsync: async () => {
    if (!state.db) {
      const { default: Database } = await import('better-sqlite3')
      const raw = new Database(':memory:')
      state.db = {
        raw,
        execLog: [] as string[],
        exec(sql: string, params: unknown[] = []) {
          this.execLog.push(sql)
          sql.replace(/\r/g, '').split(';').map((s: string) => s.trim()).filter(Boolean).forEach((s: string) => {
            if (s.startsWith('--')) return
            if (params && params.length) this.raw.prepare(s).run(...params)
            else this.raw.exec(s)
          })
        },
        queryRows(sql: string, params: unknown[] = []) { return this.raw.prepare(sql).all(...params) },
        prepare(sql: string) { return this.raw.prepare(sql) },
        __reset() { raw.close(); const d = new Database(':memory:'); Object.assign(this.raw, d); this.raw = d; this.execLog.length = 0 },
      }
    }
    return state.db
  },
  getDatabase: () => state.db,
  closeDatabase: vi.fn(),
  getDatabaseSize: vi.fn(() => ({ sizeInBytes: 0, sizeInMB: 0, pageCount: 0, pageSize: 0, freePages: 0 })),
  analyzeDatabase: vi.fn(() => []),
  vacuumDatabase: vi.fn(),
}))

import { up as up190, down as down190, verify as verify190 } from '../v190_agent_learning'
import { up as up191, down as down191, verify as verify191 } from '../v191_workflow_versions'
import { up as up1120, down as down1120, verify as verify1120 } from '../v1120_workflow_history'
import { up as up192, down as down192, verify as verify192 } from '../v192_users_orders_payments'
import { MIGRATIONS, migrate, rollback, getCurrentVersion } from '../../migrations'

function db() { return (state.db) }
function tables(): string[] { return db().queryRows("SELECT name FROM sqlite_master WHERE type='table'").map((r: any) => r.name) }
function indexes(): string[] { return db().queryRows("SELECT name,tbl_name FROM sqlite_master WHERE type='index'").map((r: any) => r.name) }
function hasTable(t: string) { return tables().includes(t) }
function rawHasTable(t: string) { return db().raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t) }
function countCol(sql: string, ...p: any[]) { return db().raw.prepare(sql).get(...p)?.c ?? 0 }
async function fresh() { const d = await (await import('../../connection')).getDatabaseAsync(); d.raw.close(); delete require.cache; }

beforeEach(async () => {
  const { getDatabaseAsync } = await import('../../connection')
  const d: any = await getDatabaseAsync()
  // Replace underlying raw db with a fresh :memory: instance
  const { default: Database } = await import('better-sqlite3')
  d.raw.close()
  d.raw = new Database(':memory:')
  d.execLog.length = 0
})

describe('v1120 workflow_history', () => {
  it('up creates workflow_history table', async () => { await up1120(); expect(hasTable('workflow_history')).toBe(true) })
  it('up creates 11 indexes and verify counts them', async () => { await up1120(); const v = await verify1120(); expect(v.indexes).toBe(11) })
  it('up is idempotent', async () => { await up1120(); await up1120(); expect(hasTable('workflow_history')).toBe(true); expect((await verify1120()).indexes).toBe(11) })
  it('down drops table and indexes', async () => { await up1120(); await down1120(); expect(hasTable('workflow_history')).toBe(false); expect(indexes().filter(i => i.startsWith('idx_workflow_history'))).toHaveLength(0) })
  it('down is idempotent on empty db', async () => { await expect(down1120()).resolves.not.toThrow() })
  it('verify reports success when table exists', async () => { await up1120(); const v = await verify1120(); expect(v.success).toBe(true); expect(v.missingTables).toEqual([]) })
  it('verify reports missing when table absent', async () => { const v = await verify1120(); expect(v.success).toBe(false); expect(v.missingTables).toEqual(['workflow_history']) })
  it('up->down->up cycle restores table', async () => { await up1120(); await down1120(); await up1120(); expect(hasTable('workflow_history')).toBe(true) })
  it('applies column defaults', async () => { await up1120(); db().raw.prepare("INSERT INTO workflow_history (id,workflow_id,operation,description,user_id) VALUES ('h1','w1','create','d','u1')").run(); const r = db().raw.prepare("SELECT success,details FROM workflow_history WHERE id='h1'").get(); expect(r.success).toBe(1); expect(r.details).toBe('{}') })
})

describe('v191 workflow_versions', () => {
  it('up creates 3 tables', async () => { await up191(); ['workflow_versions','workflow_version_diffs','workflow_version_settings'].forEach(t => expect(hasTable(t)).toBe(true)) })
  it('verify counts 9 indexes', async () => { await up191(); expect((await verify191()).indexes).toBe(9) })
  it('up is idempotent', async () => { await up191(); await up191(); expect((await verify191()).success).toBe(true) })
  it('down drops all 3 tables', async () => { await up191(); await down191(); ['workflow_versions','workflow_version_diffs','workflow_version_settings'].forEach(t => expect(hasTable(t)).toBe(false)) })
  it('down is idempotent', async () => { await down191(); await expect(down191()).resolves.not.toThrow() })
  it('verify reports missing tables before up', async () => { const v = await verify191(); expect(v.success).toBe(false); expect(v.missingTables).toHaveLength(3) })
  it('enforces UNIQUE(workflow_id, version_number)', async () => { await up191(); const ins = "INSERT INTO workflow_versions (id,workflow_id,version_number,name) VALUES (?,?,?,?)"; db().raw.prepare(ins).run('v1','w',1,'a'); expect(() => db().raw.prepare(ins).run('v2','w',1,'b')).toThrow() })
})

describe('v190 agent_learning', () => {
  const T = ['agent_features','agent_models','task_graphs','a2a_sessions','audit_log_archive','agent_learning_features','workflow_analytics','metrics_time_series']
  it('up creates 8 tables', async () => { await up190(); T.forEach(t => expect(hasTable(t)).toBe(true)) })
  it('verify counts only its own 34 indexes (scoped regression)', async () => { await up190(); db().raw.exec("CREATE TABLE other_t (x TEXT)"); db().raw.exec("CREATE INDEX idx_other_t_x ON other_t(x)"); expect((await verify190()).indexes).toBe(34) })
  it('up is idempotent', async () => { await up190(); await up190(); expect((await verify190()).success).toBe(true) })
  it('down drops all 8 tables', async () => { await up190(); await down190(); T.forEach(t => expect(hasTable(t)).toBe(false)) })
  it('down is idempotent', async () => { await down190(); await expect(down190()).resolves.not.toThrow() })
  it('verify reports missing when absent', async () => { const v = await verify190(); expect(v.success).toBe(false); expect(v.missingTables).toEqual(T) })
})

describe('v192 users/orders/payments', () => {
  it('up creates prerequisites tenants/plans and default tenant (FK regression)', async () => { await up192(); expect(hasTable('tenants')).toBe(true); expect(hasTable('plans')).toBe(true); expect(db().raw.prepare("SELECT id FROM tenants WHERE id='default'").get()).toBeTruthy() })
  it('up creates users/orders/payment_records', async () => { await up192(); ['users','orders','payment_records'].forEach(t => expect(hasTable(t)).toBe(true)) })
  it('up is idempotent', async () => { await up192(); await up192(); expect((await verify192()).success).toBe(true) })
  it('verify counts 23 scoped indexes', async () => { await up192(); expect((await verify192()).indexes).toBe(23) })
  it('insert user/order/payment succeeds with FK prerequisites', async () => { await up192(); const r = db().raw; r.prepare("INSERT INTO users (id,email,password,name) VALUES ('u1','a@b.c','p','n')").run(); r.prepare("INSERT INTO orders (id,order_no,user_id,amount_cents) VALUES ('o1','NO1','u1',100)").run(); r.prepare("INSERT INTO payment_records (id,transaction_no,order_id,user_id,method,amount_cents) VALUES ('p1','T1','o1','u1','alipay',100)").run(); expect(r.prepare("SELECT COUNT(*) AS c FROM users").get().c).toBe(1) })
  it('enforces CHECK on users.role', async () => { await up192(); expect(() => db().raw.prepare("INSERT INTO users (id,email,password,name,role) VALUES ('u2','e@x','p','n','king')").run()).toThrow() })
  it('FK cascade deletes orders when user deleted', async () => { await up192(); const r = db().raw; r.prepare("PRAGMA foreign_keys=ON").run(); r.prepare("INSERT INTO users (id,email,password,name) VALUES ('u1','a@b.c','p','n')").run(); r.prepare("INSERT INTO orders (id,order_no,user_id,amount_cents) VALUES ('o1','NO1','u1',100)").run(); r.prepare("DELETE FROM users WHERE id='u1'").run(); expect(r.prepare("SELECT COUNT(*) AS c FROM orders").get().c).toBe(0) })
  it('up handles pre-existing auth users table without tenant_id (ALTER regression)', async () => { db().raw.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, name TEXT NOT NULL, avatar TEXT, role TEXT NOT NULL DEFAULT 'member', roles TEXT DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active', permissions TEXT DEFAULT '[]', custom_permissions TEXT DEFAULT '[]', metadata TEXT DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT)"); await up192(); const cols = db().raw.prepare("PRAGMA table_info(users)").all().map((c: any) => c.name); expect(cols).toContain('tenant_id') })
  it('down drops its 3 tables but leaves tenants/plans prerequisites', async () => { await up192(); await down192(); ['users','orders','payment_records'].forEach(t => expect(hasTable(t)).toBe(false)); expect(hasTable('tenants')).toBe(true); expect(hasTable('plans')).toBe(true) })
  it('down is idempotent', async () => { await down192(); await expect(down192()).resolves.not.toThrow() })
  it('verify reports missing before up', async () => { const v = await verify192(); expect(v.success).toBe(false); expect(v.missingTables.length).toBeGreaterThan(0) })
})

describe('migration version sequence (migrations.ts)', () => {
  it('MIGRATIONS versions are strictly increasing', () => { const vs = MIGRATIONS.map(m => m.version); for (let i = 1; i < vs.length; i++) expect(vs[i]).toBeGreaterThan(vs[i-1]) })
  it('MIGRATIONS has no duplicate versions', () => { const vs = MIGRATIONS.map(m => m.version); expect(new Set(vs).size).toBe(vs.length) })
  it('MIGRATIONS has no duplicate names and starts at 1', () => { const ns = MIGRATIONS.map(m => m.name); expect(new Set(ns).size).toBe(ns.length); expect(MIGRATIONS[0].version).toBe(1) })
  it('every migration defines up and down functions', () => { MIGRATIONS.forEach(m => { expect(typeof m.up).toBe('function'); expect(typeof m.down).toBe('function') }) })
  it('latest version equals last registered version', () => { expect(MIGRATIONS[MIGRATIONS.length - 1].version).toBe(Math.max(...MIGRATIONS.map(m => m.version))) })
  it('getCurrentVersion returns 0 when migrations table absent', async () => { expect(await getCurrentVersion()).toBe(0) })
  it('migrate() is no-op when already at latest version', async () => { const d = db(); d.raw.exec("CREATE TABLE migrations (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"); d.raw.prepare("INSERT INTO migrations VALUES ('version','8','now')").run(); const before = (MIGRATIONS[7] as any); await expect(migrate()).resolves.not.toThrow(); expect(await getCurrentVersion()).toBe(8); expect(before).toBeDefined() })
  it('rollback() throws when target >= current', async () => { const d = db(); d.raw.exec("CREATE TABLE migrations (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"); d.raw.prepare("INSERT INTO migrations VALUES ('version','8','now')").run(); await expect(rollback(8)).rejects.toThrow() })
  it('rollback(6) runs downs for 7,8 and sets version 6', async () => { await up190(); await up192(); const d = db(); d.raw.exec("CREATE TABLE migrations (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"); d.raw.prepare("INSERT INTO migrations VALUES ('version','8','now')").run(); await rollback(6); expect(await getCurrentVersion()).toBe(6); expect(hasTable('users')).toBe(false); expect(hasTable('agent_features')).toBe(false) })
  it('failed migration triggers down() rollback and rethrows original error', async () => {
    const d = db(); d.raw.exec("CREATE TABLE migrations (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"); d.raw.prepare("INSERT INTO migrations VALUES ('version','8','now')").run()
    let downCalled = false
    const fake = { version: 99, name: 'fake_fail', up: async () => { throw new Error('boom-up') }, down: async () => { downCalled = true } }
    ;(MIGRATIONS as any).push(fake)
    try { await expect(migrate()).rejects.toThrow('boom-up'); expect(downCalled).toBe(true); expect(await getCurrentVersion()).toBe(8) } finally { (MIGRATIONS as any).pop() }
  })
  it('compound error when down() also fails after up() failure', async () => {
    const d = db(); d.raw.exec("CREATE TABLE migrations (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"); d.raw.prepare("INSERT INTO migrations VALUES ('version','8','now')").run()
    const fake = { version: 99, name: 'fake_fail2', up: async () => { throw new Error('boom-up') }, down: async () => { throw new Error('boom-down') } }
    ;(MIGRATIONS as any).push(fake)
    try { await expect(migrate()).rejects.toThrow(/boom-up.*boom-down/) } finally { (MIGRATIONS as any).pop() }
  })
})
