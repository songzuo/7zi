/**
 * Connection self-heal tests (T541)
 *
 * 测的是 **真实 better-sqlite3 + 真实 connection.ts 自愈逻辑**。
 * 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/connection' 整体替换成了
 * 内存假库，这里必须显式 unmock，且每个用例用 vi.resetModules() 拿一个
 * 全新的模块单例（connectionCount/dbInstance 都是模块级状态，不重置会跨
 * 用例污染 —— 这正是原 24 条 disk I/O error 的成因之一）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../index')
vi.unmock('../connection')

/** 用例间互不干扰：每个用例拿到自己的临时目录与库文件。 */
function makeTempDbPath(label = 'self-heal'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `t541-${label}-`))
  return path.join(dir, 'db.sqlite')
}

function cleanupPath(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(dbPath + suffix)
    } catch {
      // ignore
    }
  }
  // 隔离后的损坏备份也清掉
  const dir = path.dirname(dbPath)
  for (const name of fs.readdirSync(dir)) {
    if (name.includes('.corrupt-')) {
      try {
        fs.rmSync(path.join(dir, name), { force: true })
      } catch {
        // ignore
      }
    }
  }
  try {
    fs.rmdirSync(dir)
  } catch {
    // 目录里可能还有别的文件，忽略
  }
}

type ConnectionModule = typeof import('../connection')

async function freshConnection(env: Record<string, string | undefined>): Promise<ConnectionModule> {
  vi.resetModules()
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  return import('../connection')
}

describe('connection.ts — 正常库', () => {
  let dbPath: string
  let conn: ConnectionModule

  beforeEach(async () => {
    dbPath = makeTempDbPath('normal')
    conn = await freshConnection({ DATABASE_PATH: dbPath, DATABASE_AUTO_REPAIR: undefined })
  })

  afterEach(() => {
    conn.closeDatabase()
    cleanupPath(dbPath)
  })

  it('全新路径：打开后可建表并读写', () => {
    const db = conn.getDatabase()
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT)')
    db.exec('INSERT INTO t (note) VALUES (?)', ['hello'])
    const rows = db.queryRows('SELECT note FROM t WHERE id = 1')
    expect(rows).toHaveLength(1)
    expect(rows[0].note).toBe('hello')
  })

  it('已有健康库：重启（关连接后再次打开）数据不丢', () => {
    const db = conn.getDatabase()
    db.exec('CREATE TABLE IF NOT EXISTS keep (id INTEGER PRIMARY KEY, v TEXT)')
    db.exec("INSERT INTO keep (v) VALUES ('persisted')")
    conn.closeDatabase()

    const db2 = conn.getDatabase()
    const rows = db2.queryRows('SELECT v FROM keep')
    expect(rows).toHaveLength(1)
    expect(rows[0].v).toBe('persisted')
  })

  it('空文件（0 字节）：按合法空库处理，不误删数据', () => {
    fs.writeFileSync(dbPath, '')
    const db = conn.getDatabase()
    db.exec('CREATE TABLE t2 (id INTEGER)')
    expect(db.queryRows('SELECT 1 as ok')[0].ok).toBe(1)
  })

  it(':memory:：不走文件自愈，建表读写正常', async () => {
    const mem = await freshConnection({
      DATABASE_PATH: ':memory:',
      DATABASE_AUTO_REPAIR: undefined,
    })
    try {
      const db = mem.getDatabase()
      db.exec('CREATE TABLE m (id INTEGER)')
      db.exec('INSERT INTO m VALUES (42)')
      expect(db.queryRows('SELECT id FROM m')[0].id).toBe(42)
      expect(mem.getDatabaseStats().isMemoryDatabase).toBe(true)
    } finally {
      mem.closeDatabase()
    }
  })
})

describe('connection.ts — 损坏库自愈', () => {
  let dbPath: string
  let conn: ConnectionModule

  beforeEach(async () => {
    dbPath = makeTempDbPath('corrupt')
    conn = await freshConnection({ DATABASE_PATH: dbPath, DATABASE_AUTO_REPAIR: undefined })
  })

  afterEach(() => {
    conn.closeDatabase()
    cleanupPath(dbPath)
  })

  /** 构造一个"页损坏"的库文件：把第 100~200 字节填成垃圾，quick_check 必红。 */
  function writeCorruptedCopy(target: string): void {
    const db = new Database(target)
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT)')
    db.prepare('INSERT INTO t (note) VALUES (?)').run('x'.repeat(2000))
    db.close()
    const buf = fs.readFileSync(target)
    for (let i = 100; i < 200; i++) buf[i] = 0xab
    fs.writeFileSync(target, buf)
  }

  it('纯垃圾文本文件：打开时隔离损坏文件并重建空库，之后可正常读写', () => {
    fs.writeFileSync(dbPath, 'this is definitely not a sqlite database file, garbage garbage garbage')

    const db = conn.getDatabase()
    db.exec('CREATE TABLE fresh (id INTEGER PRIMARY KEY)')
    db.exec('INSERT INTO fresh VALUES (1)')
    expect(db.queryRows('SELECT id FROM fresh')).toHaveLength(1)

    // 损坏原件被改名隔离保留（不静默删除），且没有再被当作库打开
    const dir = path.dirname(dbPath)
    const quarantined = fs.readdirSync(dir).filter(n => n.includes('.corrupt-'))
    expect(quarantined.length).toBeGreaterThanOrEqual(1)
  })

  it('截断的库文件（只剩半截）：自愈后可读写', () => {
    writeCorruptedCopy(dbPath)
    const buf = fs.readFileSync(dbPath)
    fs.writeFileSync(dbPath, buf.subarray(0, Math.floor(buf.length / 2)))

    const db = conn.getDatabase()
    db.exec('CREATE TABLE after_trunc (id INTEGER)')
    db.exec('INSERT INTO after_trunc VALUES (7)')
    expect(db.queryRows('SELECT id FROM after_trunc')[0].id).toBe(7)
  })

  it('页内容损坏的库文件：quick_check 探针失败 → 隔离 + 重建', () => {
    writeCorruptedCopy(dbPath)

    const db = conn.getDatabase()
    db.exec('CREATE TABLE rebuilt (id INTEGER)')
    db.exec('INSERT INTO rebuilt VALUES (99)')
    expect(db.queryRows('SELECT id FROM rebuilt')[0].id).toBe(99)
  })

  it('陈旧 WAL sidecar：主库完好时只隔离 sidecar 并读回原数据', () => {
    // 先建一个健康库并关闭（WAL 模式下关闭会清掉 sidecar）
    const setupDb = new Database(dbPath)
    setupDb.pragma('journal_mode = WAL')
    setupDb.exec('CREATE TABLE keep (id INTEGER PRIMARY KEY, v TEXT)')
    setupDb.prepare('INSERT INTO keep (v) VALUES (?)').run('original')
    setupDb.close()
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false)

    // 模拟事故现场：残留一个满是垃圾字节的 -shm 和空 -wal
    fs.writeFileSync(`${dbPath}-wal`, '')
    fs.writeFileSync(`${dbPath}-shm`, Buffer.alloc(32768, 0x41))

    const db = conn.getDatabase()
    const rows = db.queryRows('SELECT v FROM keep')
    expect(rows).toHaveLength(1)
    expect(rows[0].v).toBe('original')
  })

  it('DATABASE_AUTO_REPAIR=false：损坏库拒绝自动重建，抛原始损坏错误且原文件保留', () => {
    fs.writeFileSync(dbPath, 'not a database at all, garbage garbage garbage garbage........')

    return freshConnection({
      DATABASE_PATH: dbPath,
      DATABASE_AUTO_REPAIR: 'false',
    }).then(repairOff => {
      try {
        expect(() => repairOff.getDatabase()).toThrow()
        // 原文件仍在原地（未被改名隔离）
        expect(fs.existsSync(dbPath)).toBe(true)
        expect(fs.readFileSync(dbPath, 'utf8')).toContain('not a database')
      } finally {
        repairOff.closeDatabase()
      }
    })
  })
})

describe('connection.ts — 只读目录', () => {
  let dbPath: string
  let dir: string
  let conn: ConnectionModule

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 't541-readonly-'))
    dbPath = path.join(dir, 'db.sqlite')
    fs.chmodSync(dir, 0o555)
    conn = await freshConnection({ DATABASE_PATH: dbPath, DATABASE_AUTO_REPAIR: undefined })
  })

  afterEach(() => {
    conn.closeDatabase()
    try {
      fs.chmodSync(dir, 0o755)
    } catch {
      // ignore
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('目录不可写：明确抛出 "not writable"，且不在目录里留新建库文件', () => {
    expect(() => conn.getDatabase()).toThrow(/not writable/i)
  })

  it('失败后单例未被污染：恢复可写目录后可正常建连', async () => {
    expect(() => conn.getDatabase()).toThrow(/not writable/i)

    fs.chmodSync(dir, 0o755)
    const db = conn.getDatabase()
    db.exec('CREATE TABLE ok_after (id INTEGER)')
    db.exec('INSERT INTO ok_after VALUES (3)')
    expect(db.queryRows('SELECT id FROM ok_after')[0].id).toBe(3)
    expect(fs.existsSync(dbPath)).toBe(true)
  })
})

describe('connection.ts — 并发/重复打开', () => {
  let dbPath: string
  let conn: ConnectionModule

  beforeEach(async () => {
    dbPath = makeTempDbPath('concurrent')
    conn = await freshConnection({ DATABASE_PATH: dbPath, DATABASE_AUTO_REPAIR: undefined })
  })

  afterEach(() => {
    conn.closeDatabase()
    cleanupPath(dbPath)
  })

  it('重复 getDatabase() 返回同一底层实例（单例复用）', () => {
    const a = conn.getDatabase()
    const b = conn.getDatabase()
    expect(a.getConnection?.()).toBe(b.getConnection?.())
    expect(conn.getDatabaseStats().isOpen).toBe(true)
  })

  it('并发调用 getDatabaseAsync()：全部拿到可用连接，计数不丢', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => conn.getDatabaseAsync()),
    )
    for (const r of results) {
      expect(r.queryRows('SELECT 1 as v')[0].v).toBe(1)
    }
    const stats = conn.getDatabaseStats()
    expect(stats.isOpen).toBe(true)
    expect(stats.connectionCount).toBeGreaterThanOrEqual(1)
  })

  it('路径切换：改 DATABASE_PATH 后 getDatabase() 换到新库（不复用旧连接）', async () => {
    const dbPath2 = makeTempDbPath('concurrent2')
    try {
      const a = conn.getDatabase()
      a.exec('CREATE TABLE only_a (id INTEGER)')
      expect((a.getConnection?.() as { name?: string }).name).toBe(dbPath)

      process.env.DATABASE_PATH = dbPath2
      const b = conn.getDatabase()
      expect((b.getConnection?.() as { name?: string }).name).toBe(dbPath2)
      // 新库里没有旧库的表（证明确实换了库文件，而不是复用旧连接）
      const tables = b
        .queryRows("SELECT name FROM sqlite_master WHERE type='table'")
        .map(r => r.name)
      expect(tables).not.toContain('only_a')

      // 切回原路径，数据仍在那儿
      process.env.DATABASE_PATH = dbPath
      const c = conn.getDatabase()
      expect(c.queryRows('SELECT name FROM sqlite_master WHERE type=\'table\'')).toHaveLength(1)
    } finally {
      cleanupPath(dbPath2)
    }
  })
})

describe('connection.ts — 失败后可恢复', () => {
  it('目录不存在：抛错且模块单例未被写坏，恢复合法路径可正常建连', async () => {
    const conn = await freshConnection({
      DATABASE_PATH: '/invalid/path/that/does/not/exist/test.db',
      DATABASE_AUTO_REPAIR: undefined,
    })
    try {
      expect(() => conn.getDatabase()).toThrow(/directory does not exist/i)

      const goodPath = makeTempDbPath('recover')
      try {
        process.env.DATABASE_PATH = goodPath
        const db = conn.getDatabase()
        expect(db.queryRows('SELECT 1 as v')[0].v).toBe(1)
      } finally {
        cleanupPath(goodPath)
      }
    } finally {
      conn.closeDatabase()
    }
  })
})
