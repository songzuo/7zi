/**
 * Prepared statement 缓存测试 (T631)
 *
 * 测真实 better-sqlite3 + 真实 connection.ts（沿用 connection-self-heal.test.ts
 * 的范式：全局 setup 把 db 整体 mock 了，这里必须 unmock + 每例 resetModules）。
 * 通过 spy Database.prototype.prepare 锁定：
 * - 相同 SQL 重复查询只 prepare 一次，结果不变；
 * - exec 多语句路径同样走缓存；
 * - closeDatabase 后重开新连接不混用旧缓存（新实例重新 prepare）。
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

type ConnectionModule = typeof import('../connection')

function makeTempDbPath(label = 'stmt-cache'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `t631-${label}-`))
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
  try {
    fs.rmdirSync(path.dirname(dbPath))
  } catch {
    // ignore
  }
}

async function freshConnection(dbPath: string): Promise<ConnectionModule> {
  vi.resetModules()
  process.env.DATABASE_PATH = dbPath
  return import('../connection')
}

describe('prepared statement 缓存 (connection.ts, T631)', () => {
  let dbPath: string
  let conn: ConnectionModule

  beforeEach(async () => {
    dbPath = makeTempDbPath()
    conn = await freshConnection(dbPath)
  })

  afterEach(() => {
    conn.closeDatabase()
    cleanupPath(dbPath)
  })

  it('相同 SQL 的重复查询只 prepare 一次，结果不变', () => {
    const db = conn.getDatabase()
    const prepareSpy = vi.spyOn(Database.prototype as any, 'prepare')

    db.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, v TEXT)')
    db.exec('INSERT INTO probe (v) VALUES (?)', ['a'])
    prepareSpy.mockClear()

    db.queryRows('SELECT * FROM probe')
    db.queryRows('SELECT * FROM probe')
    db.query('SELECT COUNT(*) AS c FROM probe')

    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('SELECT * FROM probe')).length).toBe(1)
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('SELECT COUNT(*)')).length).toBe(1)

    const rows = db.queryRows<{ v: string }>('SELECT * FROM probe')
    expect(rows).toEqual([{ id: 1, v: 'a' }])
  })

  it('exec 的多语句路径同样走缓存', () => {
    const db = conn.getDatabase()
    const prepareSpy = vi.spyOn(Database.prototype as any, 'prepare')

    db.exec('CREATE TABLE IF NOT EXISTS multi (a INTEGER); INSERT INTO multi VALUES (1)')
    prepareSpy.mockClear()

    db.exec('CREATE TABLE IF NOT EXISTS multi (a INTEGER); INSERT INTO multi VALUES (1)')
    const rows = db.queryRows<{ a: number }>('SELECT a FROM multi ORDER BY a')

    expect(rows).toEqual([{ a: 1 }, { a: 1 }])
    // 拆分出的 CREATE/INSERT 第二次执行时命中缓存
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('CREATE TABLE IF NOT EXISTS multi')).length).toBe(0)
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('INSERT INTO multi')).length).toBe(0)
  })

  it('关闭后重开新连接不混用旧缓存（新实例重新 prepare）', async () => {
    const db1 = conn.getDatabase()
    const prepareSpy = vi.spyOn(Database.prototype as any, 'prepare')

    db1.exec('CREATE TABLE reopen_probe (x TEXT)')
    db1.exec("INSERT INTO reopen_probe VALUES ('v1')")
    prepareSpy.mockClear()

    db1.queryRows('SELECT * FROM reopen_probe')
    db1.queryRows('SELECT * FROM reopen_probe')
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('SELECT * FROM reopen_probe')).length).toBe(1)

    conn.closeDatabase()
    prepareSpy.mockClear()

    const conn2 = await import('../connection')
    const db2 = conn2.getDatabase()
    db2.exec('CREATE TABLE IF NOT EXISTS reopen_probe (x TEXT)')
    db2.exec('DELETE FROM reopen_probe')
    db2.exec("INSERT INTO reopen_probe VALUES ('v2')")
    prepareSpy.mockClear()

    const rows = db2.queryRows<{ x: string }>('SELECT * FROM reopen_probe')
    expect(rows).toEqual([{ x: 'v2' }])
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('SELECT * FROM reopen_probe')).length).toBe(1)

    db2.queryRows('SELECT * FROM reopen_probe')
    expect(prepareSpy.mock.calls.filter(c => String(c[0]).includes('SELECT * FROM reopen_probe')).length).toBe(1)

    conn2.closeDatabase()
  })
})
