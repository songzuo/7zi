/**
 * T825 — src/lib/db/index-unified.ts 直测
 *
 * 策略：
 * - 真 better-sqlite3：DATABASE_PATH 指向 os.tmpdir() 下唯一临时文件（源码
 *   initializeDatabase() 读取 process.env.DATABASE_PATH，否则回退
 *   /tmp/7zi-database.sqlite）。afterAll closeDatabase() 并删临时文件（含 -wal/-shm）。
 * - 仅桩：../logger（静默记录桩）、../middleware/db-performance
 *   的 withPerformanceLogging（透传桩，记录调用）。被测逻辑与 better-sqlite3 全真跑。
 * - 另桩 ./migrations：源码 import 的 migrate/optimize/health 三件套不在本任务
 *   覆盖清单内，且其真实实现会经 connection.ts 另开一份全局连接、污染隔离；
 *   这里仅提供可控返回值的边界桩，不触及被测模块自身的连接/查询逻辑。
 *   （migrate/optimize/health 的透传与错误包装在末尾专节直测。）
 */
import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { loggerMock, perfMock, migrationsMock } = vi.hoisted(() => ({
  loggerMock: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  perfMock: vi.fn((db: unknown) => db),
  migrationsMock: {
    migrate: vi.fn(async () => undefined as void),
    optimizeDatabase: vi.fn(async () => ({ vacuumed: true }) as unknown),
    getDatabaseHealth: vi.fn(async () => ({ status: 'ok' }) as unknown),
  },
}))
vi.mock('../../logger', () => ({ logger: loggerMock }))
vi.mock('../../middleware/db-performance', () => ({ withPerformanceLogging: perfMock }))
vi.mock('../migrations', () => migrationsMock)

import {
  getDatabase,
  getDatabaseAsync,
  closeDatabase,
  getDatabaseStats,
  vacuumDatabase,
  analyzeDatabase,
  getDatabaseSize,
  migrate,
  optimizeDatabase,
  getDatabaseHealth,
} from '../index-unified'
import { UnifiedAppError } from '../../errors/unified-error'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't825-db-'))
const dbPath = path.join(tmpDir, 't825.sqlite')
const savedPath = process.env.DATABASE_PATH
const savedNodeEnv = process.env.NODE_ENV
const savedPerf = process.env.ENABLE_DB_PERFORMANCE_LOGGING

function cleanupFiles() {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true })
    } catch {
      /* ignore */
    }
  }
}

beforeAll(() => {
  process.env.DATABASE_PATH = dbPath
  delete process.env.ENABLE_DB_PERFORMANCE_LOGGING
  env.NODE_ENV = 'test'
})

afterAll(() => {
  try {
    closeDatabase()
  } catch {
    /* ignore */
  }
  if (savedPath === undefined) delete process.env.DATABASE_PATH
  else process.env.DATABASE_PATH = savedPath
  if (savedNodeEnv === undefined) delete env.NODE_ENV
  else env.NODE_ENV = savedNodeEnv
  if (savedPerf === undefined) delete process.env.ENABLE_DB_PERFORMANCE_LOGGING
  else process.env.ENABLE_DB_PERFORMANCE_LOGGING = savedPerf
  cleanupFiles()
  try {
    fs.rmdirSync(tmpDir)
  } catch {
    /* ignore */
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  // performance passthrough default implementation restored (clearAllMocks keeps impl)
  perfMock.mockImplementation((db: unknown) => db)
})

/** 建一张标准 items 表（幂等）并返回连接 */
function setupTable() {
  const db = getDatabase()
  db.exec('CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT UNIQUE, qty INTEGER NOT NULL DEFAULT 0)')
  return db
}

describe('getDatabaseStats / getDatabaseSize — 未初始化状态', () => {
  it('close 后 stats: connectionCount=0, isOpen=false, isMemoryDatabase=false（文件库）', () => {
    closeDatabase()
    expect(getDatabaseStats()).toEqual({
      connectionCount: 0,
      isOpen: false,
      isMemoryDatabase: false,
    })
  })

  it('close 后 getDatabaseSize() 返回 null（源码 if (!dbInstance) return null）', () => {
    closeDatabase()
    expect(getDatabaseSize()).toBeNull()
  })
})

describe('getDatabase 单例语义与连接计数', () => {
  it('首次 getDatabase 后 stats: isOpen=true, connectionCount=1', () => {
    closeDatabase()
    getDatabase()
    const s = getDatabaseStats()
    expect(s.isOpen).toBe(true)
    expect(s.connectionCount).toBe(1)
    expect(s.isMemoryDatabase).toBe(false)
  })

  it('重复 getDatabase 返回同一底层连接实例（getConnection 恒等），wrapper 对象每次新建', () => {
    const a = getDatabase()
    const b = getDatabase()
    expect(a).not.toBe(b) // wrapper 每次新建（源码字面量）
    expect(a.getConnection!()).toBe(b.getConnection!()) // 底层单例
  })

  it('重复调用使 connectionCount 递增（源码：已存在实例时 connectionCount++，且从不递减）', () => {
    closeDatabase()
    getDatabase()
    const c1 = getDatabaseStats().connectionCount
    expect(c1).toBe(1)
    getDatabase()
    getDatabase()
    expect(getDatabaseStats().connectionCount).toBe(c1 + 2)
  })

  it('getConnection() 返回底层 better-sqlite3 Database 且 .open=true', () => {
    const raw = getDatabase().getConnection!() as { open: boolean; pragma: Function }
    expect(raw.open).toBe(true)
    expect(typeof raw.pragma).toBe('function')
  })

  it('init 时已设置的 pragma 生效：journal_mode=wal（经 wrapper pragma(name) 全形读取）', () => {
    const db = getDatabase()
    // 注：db.pragma('journal_mode()', {simple:true}) 在 better-sqlite3 下会拼
    // `PRAGMA journal_mode()` 触发 syntax error（实测 SqliteError near ")")，
    // 故这里读全形 —— pragma 的断言以源码现状为准。
    const rows = db.pragma('journal_mode') as Array<Record<string, unknown>>
    expect(Array.isArray(rows)).toBe(true)
    expect(rows[0].journal_mode).toBe('wal')
  })

  it('getDatabaseAsync() 解析为同一底层连接', async () => {
    const a = getDatabase()
    const b = await getDatabaseAsync()
    expect(b.getConnection!()).toBe(a.getConnection!())
  })
})

describe('建表与 CRUD（query / queryRows / exec / prepare）', () => {
  it('exec 建表返回 changes 数字（DDL 的 changes 为 0）', () => {
    closeDatabase()
    const db = getDatabase()
    const r = db.exec('CREATE TABLE items2 (id INTEGER PRIMARY KEY, name TEXT UNIQUE, qty INTEGER NOT NULL DEFAULT 0)')
    expect(typeof r.changes).toBe('number')
    expect(r.changes).toBe(0)
  })

  it('exec INSERT 返回 changes=1 且 lastInsertRowid 为数字', () => {
    const db = setupTable()
    const r = db.exec('INSERT INTO items (name, qty) VALUES (?, ?)', ['alpha', 3])
    expect(r.changes).toBe(1)
    expect(typeof r.lastInsertRowid).toBe('number')
  })

  it('query(SELECT …) 返回行数组且参数绑定生效', () => {
    const db = setupTable()
    db.exec('INSERT OR IGNORE INTO items (name, qty) VALUES (?, ?)', ['beta', 7])
    const rows = db.query('SELECT name, qty FROM items WHERE name = ?', ['beta']) as Array<Record<string, unknown>>
    expect(Array.isArray(rows)).toBe(true)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: 'beta', qty: 7 })
  })

  it('query(非 SELECT) 返回 {changes, lastInsertRowid} 结构', () => {
    const db = setupTable()
    const r = db.query('INSERT INTO items (name, qty) VALUES (?, ?)', ['gamma', 1]) as { changes: number; lastInsertRowid?: number }
    expect(r.changes).toBe(1)
    expect(typeof r.lastInsertRowid).toBe('number')
  })

  it('queryRows 返回行数组（无参形式）', () => {
    const db = setupTable()
    const rows = db.queryRows('SELECT name FROM items ORDER BY id')
    expect(Array.isArray(rows)).toBe(true)
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows[0]).toHaveProperty('name')
  })

  it('prepare().run/.get/.all 三件套可用', () => {
    const db = setupTable()
    const ins = db.prepare('INSERT INTO items (name, qty) VALUES (?, ?)')
    const r = ins.run('delta', 9)
    expect(r.changes).toBe(1)
    expect(typeof r.lastInsertRowid).toBe('number')

    const sel = db.prepare('SELECT qty FROM items WHERE name = ?')
    expect(sel.get('delta')).toMatchObject({ qty: 9 })
    // 锁定现状：better-sqlite3 的 stmt.get() 无行时返回 undefined（非 null），
    // wrapper 的 prepare.get 直接透传该值 —— 与接口声明 `| null` 不完全一致（Quirk Q1）。
    expect(sel.get('__nope__')).toBeUndefined()
    expect(sel.all('delta')).toHaveLength(1)
    expect(sel.all('__nope__')).toHaveLength(0)
  })

  it('UPDATE / DELETE 经 exec 生效（changes 计数）', () => {
    const db = setupTable()
    db.exec("INSERT OR IGNORE INTO items (name, qty) VALUES ('epsilon', 2)")
    expect(db.exec("UPDATE items SET qty = qty + 10 WHERE name = 'epsilon'").changes).toBe(1)
    expect(db.queryRows('SELECT qty FROM items WHERE name = ?', ['epsilon'])[0].qty).toBe(12)
    expect(db.exec("DELETE FROM items WHERE name = 'epsilon'").changes).toBe(1)
    expect(db.queryRows("SELECT id FROM items WHERE name = 'epsilon'")).toHaveLength(0)
  })

  it('pragma() 透传底层 simple 形式：page_size 为正数', () => {
    const db = setupTable()
    const ps = db.pragma('page_size', { simple: true }) as number
    expect(typeof ps).toBe('number')
    expect(ps).toBeGreaterThan(0)
  })
})

describe('batch 事务语义', () => {
  it('batch 全部成功：逐条返回结果数组且数据落库', async () => {
    const db = setupTable()
    db.exec('DELETE FROM items')
    const results = await db.batch([
      { sql: 'INSERT INTO items (name, qty) VALUES (?, ?)', params: ['b1', 1] },
      { sql: 'INSERT INTO items (name, qty) VALUES (?, ?)', params: ['b2', 2] },
    ])
    expect(results).toHaveLength(2)
    expect(results.every((r) => r.changes === 1)).toBe(true)
    expect(db.queryRows('SELECT name FROM items ORDER BY name').map((r) => r.name)).toEqual(['b1', 'b2'])
  })

  it('batch 中途约束失败整批回滚（源码 db.transaction 原生回滚）且抛 UnifiedAppError', async () => {
    const db = setupTable()
    db.exec('DELETE FROM items')
    db.exec("INSERT INTO items (name, qty) VALUES ('seed', 0)")
    // 锁定现状（Quirk Q2）：batch 声明为 async，但源码是同步 try/catch 同步 throw，
    // 因此错误是「同步抛出」而非 Promise reject。
    let err: unknown
    try {
      db.batch([
        { sql: "INSERT INTO items (name, qty) VALUES ('tx1', 1)" },
        { sql: "INSERT INTO items (name, qty) VALUES ('seed', 2)" }, // UNIQUE 冲突
      ])
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(UnifiedAppError)
    // 锁定现状（Quirk Q3）：message 为 "UNIQUE constraint failed: …"，源码按
    // 'SQLITE_CONSTRAINT' 子串匹配 message 永不命中（真实 code 是
    // SQLITE_CONSTRAINT_UNIQUE 且只在 err.code 上），故落到通用 internal 分支。
    expect((err as Error).message).toContain('Database batch failed: UNIQUE constraint failed:')
    // tx1 已回滚，仅剩 seed —— 事务回滚语义本身成立
    expect(db.queryRows("SELECT name FROM items WHERE name = 'tx1'")).toHaveLength(0)
    expect(db.queryRows('SELECT COUNT(*) AS c FROM items')[0].c).toBe(1)
  })

  it('batch 空数组同步返回空数组（锁定现状：同步函数，见下行注释）', () => {
    const db = setupTable()
    // Quirk Q2：batch 同步返回（非 Promise）—— await 对非 Promise 值同样成立，
    // 这里直接断言同步返回值以锁定该语义。
    const r = db.batch([]) as unknown
    expect(r).toEqual([])
  })
})

describe('错误路径（UnifiedAppError 映射）', () => {
  it('查询不存在的表（queryRows）→ 锁定现状：落通用 internal 分支（Quirk Q4）', () => {
    const db = setupTable()
    let err: unknown
    try {
      db.queryRows('SELECT * FROM __no_such_table_xyz__')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(UnifiedAppError)
    // Quirk Q4：queryRows 没有 'no such table' 分支（只有 query 有），
    // 故 message 是通用的 "Database query failed: no such table: …"。
    expect((err as Error).message).toContain('Database query failed: no such table:')
    expect((err as UnifiedAppError).statusCode).toBe(500)
  })

  it('查询不存在的表（query 的 SELECT 路径）→ "Database schema error" 分支命中', () => {
    const db = setupTable()
    let err: unknown
    try {
      db.query('SELECT * FROM __no_such_table_xyz__')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(UnifiedAppError)
    expect((err as Error).message).toContain('Database schema error: no such table:')
  })

  it('UNIQUE 约束冲突（exec）→ 锁定现状：落通用 internal（500）而非 conflict（409）（Quirk Q3）', () => {
    const db = setupTable()
    db.exec("INSERT OR IGNORE INTO items (name, qty) VALUES ('dup', 1)")
    let err: unknown
    try {
      db.exec("INSERT INTO items (name, qty) VALUES ('dup', 2)")
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(UnifiedAppError)
    // Quirk Q3：真实错误 message 是 "UNIQUE constraint failed: items.name"、
    // code=SQLITE_CONSTRAINT_UNIQUE；源码以 message.includes('SQLITE_CONSTRAINT')
    // 匹配永假，故走通用 internal —— 409 分支为死代码（query/exec/prepare.run/batch/queryRows 全路径同此）。
    expect(err).toMatchObject({ statusCode: 500 })
    expect((err as Error).message).toContain('Database exec failed: UNIQUE constraint failed:')
  })

  it('语法错误 SQL → internal 错误且 message 以 "Database query failed" 开头（query 路径）', () => {
    const db = setupTable()
    expect(() => db.query('SELEC oops FROM items')).toThrowError(UnifiedAppError)
    try {
      db.query('SELEC oops FROM items')
    } catch (e) {
      expect((e as Error).message).toMatch(/^Database query failed:/)
    }
  })

  it('prepare() 对不存在的表在编译期即抛原生 SqliteError（不经 UnifiedAppError 包装）（Quirk Q5）', () => {
    const db = setupTable()
    // Quirk Q5：wrapper 的 prepare(sql) 直接 prepareCached→db.prepare(sql)，
    // 无 try/catch；SQL 语法/表不存在错误在 prepare 阶段以原生 SqliteError 逸出，
    // 与 run/get/all 内的 UnifiedAppError 包装不一致。
    let err: unknown
    try {
      db.prepare('INSERT INTO __missing_xyz__ (name) VALUES (?)')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(UnifiedAppError)
    expect((err as Error).message).toContain('no such table')
    expect((err as Error).name).toBe('SqliteError')
  })

  it('prepare().run 执行期错误包装为 "Database prepare.run failed:"（表被删场景）', () => {
    const db = setupTable()
    db.exec('DROP TABLE IF EXISTS temp_stmt_t')
    db.exec('CREATE TABLE temp_stmt_t (id INTEGER PRIMARY KEY, name TEXT)')
    const stmt = db.prepare('INSERT INTO temp_stmt_t (name) VALUES (?)')
    db.exec('DROP TABLE temp_stmt_t')
    let err: unknown
    try {
      stmt.run('x')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(UnifiedAppError)
    expect((err as Error).message).toContain('Database prepare.run failed:')
  })

  it('出错时 logger.error 被调用（源码各 catch 均记录）', () => {
    const db = setupTable()
    loggerMock.error.mockClear()
    expect(() => db.queryRows('SELECT * FROM __nope2__')).toThrowError(UnifiedAppError)
    expect(loggerMock.error).toHaveBeenCalled()
    const firstArg = loggerMock.error.mock.calls[0][0]
    expect(String(firstArg)).toContain('Database QueryRows Error')
  })

  it('出错后 DB 仍可用（错误不毒化连接/语句缓存）', () => {
    const db = setupTable()
    expect(() => db.exec('INSERT INTO __missing_xyz__ (a) VALUES (1)')).toThrowError(UnifiedAppError)
    const r = db.exec("INSERT INTO items (name, qty) VALUES ('after-err', 5)")
    expect(r.changes).toBe(1)
  })

  it('初始化失败：DATABASE_PATH 指向不存在的目录 → UnifiedAppError("Failed to initialize database: …")', () => {
    closeDatabase()
    const prev = process.env.DATABASE_PATH
    process.env.DATABASE_PATH = path.join(tmpDir, 'no-such-dir', 'x.sqlite')
    try {
      expect(() => getDatabase()).toThrowError(UnifiedAppError)
      try {
        getDatabase()
      } catch (e) {
        expect((e as Error).message).toContain('Failed to initialize database:')
      }
      // 失败后仍未初始化
      expect(getDatabaseStats().isOpen).toBe(false)
    } finally {
      process.env.DATABASE_PATH = prev
    }
  })
})

describe('getDatabaseSize 字段', () => {
  it('已初始化时返回完整结构且 sizeInBytes = pageSize*pageCount', () => {
    setupTable()
    const s = getDatabaseSize()
    expect(s).not.toBeNull()
    expect(s!.pageSize).toBeGreaterThan(0)
    expect(s!.pageCount).toBeGreaterThan(0)
    expect(typeof s!.freePages).toBe('number')
    expect(s!.freePages).toBeGreaterThanOrEqual(0)
    expect(s!.sizeInBytes).toBe(s!.pageSize * s!.pageCount)
    expect(s!.sizeInMB).toBeCloseTo(s!.sizeInBytes / (1024 * 1024), 10)
  })

  it('close 后回 null（与首节呼应，独立复核）', () => {
    closeDatabase()
    expect(getDatabaseSize()).toBeNull()
  })
})

describe('vacuum / analyze', () => {
  it('未初始化时 vacuumDatabase 抛 UnifiedAppError("Database not initialized")', () => {
    closeDatabase()
    expect(() => vacuumDatabase()).toThrowError(UnifiedAppError)
    try {
      vacuumDatabase()
    } catch (e) {
      expect((e as Error).message).toBe('Database not initialized')
    }
  })

  it('未初始化时 analyzeDatabase 同样抛 "Database not initialized"', () => {
    closeDatabase()
    expect(() => analyzeDatabase()).toThrowError(/Database not initialized/)
  })

  it('已初始化时 vacuum 不抛错且 DB 仍可读写', () => {
    const db = setupTable()
    expect(() => vacuumDatabase()).not.toThrow()
    const r = db.exec("INSERT INTO items (name, qty) VALUES ('post-vacuum', 1)")
    expect(r.changes).toBe(1)
    expect(db.queryRows("SELECT name FROM items WHERE name = 'post-vacuum'")).toHaveLength(1)
  })

  it('已初始化时 analyze 不抛错且 DB 仍可读写', () => {
    const db = setupTable()
    expect(() => analyzeDatabase()).not.toThrow()
    expect(db.queryRows('SELECT COUNT(*) AS c FROM items')[0].c).toBeGreaterThanOrEqual(1)
  })
})

describe('close 后再 reopen', () => {
  it('closeDatabase 后 stats 复位；再次 getDatabase 可正常读写且数据持久化', () => {
    const db1 = setupTable()
    db1.exec("INSERT OR IGNORE INTO items (name, qty) VALUES ('persist', 42)")
    closeDatabase()
    expect(getDatabaseStats()).toEqual({ connectionCount: 0, isOpen: false, isMemoryDatabase: false })

    const db2 = getDatabase()
    expect(getDatabaseStats().connectionCount).toBe(1)
    const rows = db2.queryRows("SELECT qty FROM items WHERE name = 'persist'")
    expect(rows).toHaveLength(1)
    expect(rows[0].qty).toBe(42)
  })

  it('重复 closeDatabase 幂等不抛错', () => {
    closeDatabase()
    expect(() => closeDatabase()).not.toThrow()
    expect(getDatabaseStats().isOpen).toBe(false)
  })

  it('close 后旧 wrapper 的底层连接已关闭：经旧 getConnection().open 为 false', () => {
    const db = setupTable()
    const raw = db.getConnection!() as { open: boolean }
    closeDatabase()
    expect(raw.open).toBe(false)
  })
})

describe('性能日志包装分支（withPerformanceLogging 透传桩）', () => {
  it('ENABLE_DB_PERFORMANCE_LOGGING=true 时 getDatabase 经 withPerformanceLogging 包装且透传结果可用', () => {
    closeDatabase()
    process.env.ENABLE_DB_PERFORMANCE_LOGGING = 'true'
    try {
      const db = getDatabase()
      expect(perfMock).toHaveBeenCalledTimes(1)
      // 透传：传入的正是 baseConnection（其 query 为函数）
      const passed = perfMock.mock.calls[0][0] as { query: unknown }
      expect(typeof passed.query).toBe('function')
      expect(db.queryRows('SELECT 1 AS one')[0].one).toBe(1)
    } finally {
      delete process.env.ENABLE_DB_PERFORMANCE_LOGGING
    }
  })

  it('NODE_ENV=development 同样走包装分支', () => {
    closeDatabase()
    const prev = process.env.NODE_ENV
    env.NODE_ENV = 'development'
    try {
      getDatabase()
      expect(perfMock).toHaveBeenCalled()
    } finally {
      env.NODE_ENV = prev
    }
  })

  it('既非 development 又未开 ENABLE 时不调用 withPerformanceLogging', () => {
    closeDatabase()
    delete process.env.ENABLE_DB_PERFORMANCE_LOGGING
    env.NODE_ENV = 'test'
    getDatabase()
    expect(perfMock).not.toHaveBeenCalled()
  })

  it('withPerformanceLogging 抛错时降级返回 baseConnection（源码 catch 兜底）且可用', () => {
    closeDatabase()
    perfMock.mockImplementationOnce(() => {
      throw new Error('perf unavailable')
    })
    process.env.ENABLE_DB_PERFORMANCE_LOGGING = 'true'
    try {
      const db = getDatabase()
      expect(db.queryRows('SELECT 2 AS two')[0].two).toBe(2)
    } finally {
      delete process.env.ENABLE_DB_PERFORMANCE_LOGGING
    }
  })
})

describe('migrate / optimizeDatabase / getDatabaseHealth 透传与错误包装', () => {
  it('migrate 成功透传（返回 undefined）', async () => {
    await expect(migrate()).resolves.toBeUndefined()
    expect(migrationsMock.migrate).toHaveBeenCalledTimes(1)
  })

  it('optimizeDatabase 返回底层结果', async () => {
    await expect(optimizeDatabase()).resolves.toEqual({ vacuumed: true })
  })

  it('getDatabaseHealth 返回底层结果', async () => {
    await expect(getDatabaseHealth()).resolves.toEqual({ status: 'ok' })
  })

  it('底层抛错时 migrate 包装为 UnifiedAppError("Database migration failed: …")', async () => {
    migrationsMock.migrate.mockRejectedValueOnce(new Error('boom-mig'))
    await expect(migrate()).rejects.toBeInstanceOf(UnifiedAppError)
    await expect(
      (async () => {
        migrationsMock.migrate.mockRejectedValueOnce(new Error('boom-mig2'))
        await migrate()
      })()
    ).rejects.toThrowError(/Database migration failed: boom-mig2/)
  })

  it('底层抛错时 optimizeDatabase 包装为 UnifiedAppError', async () => {
    migrationsMock.optimizeDatabase.mockRejectedValueOnce(new Error('boom-opt'))
    await expect(optimizeDatabase()).rejects.toThrowError(/Database optimization failed: boom-opt/)
  })

  it('底层抛错时 getDatabaseHealth 包装为 UnifiedAppError', async () => {
    migrationsMock.getDatabaseHealth.mockRejectedValueOnce(new Error('boom-health'))
    await expect(getDatabaseHealth()).rejects.toThrowError(/Database health check failed: boom-health/)
  })
})

describe('默认导出对象', () => {
  it('default export 汇集核心函数（同引用）', async () => {
    const mod = await import('../index-unified')
    const d = mod.default as Record<string, unknown>
    expect(d.getDatabase).toBe(mod.getDatabase)
    expect(d.closeDatabase).toBe(mod.closeDatabase)
    expect(d.getDatabaseStats).toBe(mod.getDatabaseStats)
    expect(d.vacuumDatabase).toBe(mod.vacuumDatabase)
    expect(d.analyzeDatabase).toBe(mod.analyzeDatabase)
    expect(d.getDatabaseSize).toBe(mod.getDatabaseSize)
    expect(d.migrate).toBe(mod.migrate)
    expect(d.optimizeDatabase).toBe(mod.optimizeDatabase)
    expect(d.getDatabaseHealth).toBe(mod.getDatabaseHealth)
  })
})
