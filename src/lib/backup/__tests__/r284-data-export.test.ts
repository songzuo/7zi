/**
 * R284-B — src/lib/backup/data-export.ts 语句 / 分支覆盖补齐
 *
 * 目标（任务书 B）：data-export.ts 语句覆盖 ≥95%（基线 90.43%）。
 *
 * 基线未覆盖的语句集中在以下几处，本文件逐条补齐：
 *   1. ensureExportDir 的 catch（导出目录不可创建）；
 *   2. exportToCSV 的 null/undefined 字段 → 空串、含逗号/引号/换行字段 → 加引号转义；
 *   3. importData：data 里缺某张表 → 跳过；truncateTables → DELETE；插入失败
 *      （skipErrors 开 / 关两种路径）；
 *   4. importFromCSV：manifest 用裸表名（不带 .csv）；CSV 解析里的空字段 → null、
 *      带引号字段 → 去引号、含转义双引号字段、含逗号字段；truncateTables → DELETE；
 *      插入失败（skipErrors 开 / 关）；只有表头的空文件 → 跳过；
 *   5. listExports：目录项不是合法导出 / 目录里没有 manifest / 目录里还有子目录
 *      （getDirectorySize 递归）；listExports 整体抛错 → 返回 []；
 *   6. deleteExport：文件名既不是 .json 也不是 export- 前缀 → 返回 false。
 *
 * 数据库用 `vi.mock('@/lib/db')` 注入语义化 fake（与 R193-B 的做法一致），
 * 不连真实 SQLite，可精确控制「某张表的行数据」「插入时报错」。
 * 导出目录用 EXPORT_DIR 环境变量指向临时目录，绝不污染仓库 exports/。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'

// ---------------------------------------------------------------------------
// DB fake：必须在 import 被测模块之前声明（vi.mock 会被提升）
// ---------------------------------------------------------------------------
interface FakeRow {
  [key: string]: unknown
}

const dbState = vi.hoisted(() => ({
  tables: ['users', 'empty', 'notes'] as string[],
  rows: {} as Record<string, FakeRow[]>,
  execCalls: [] as Array<{ sql: string; params: unknown[] }>,
  failInsertTables: [] as string[],
  reset: () => {
    dbState.rows = {}
    dbState.execCalls.length = 0
    dbState.failInsertTables.length = 0
  },
}))

vi.mock('@/lib/db', () => {
  const fakeDb = {
    query: (sql: string): unknown[] => {
      if (sql.includes('sqlite_master')) {
        return dbState.tables.map(name => ({ name }))
      }
      const match = /SELECT \* FROM (\w+)/.exec(sql)
      if (match) {
        return dbState.rows[match[1]] ?? []
      }
      return []
    },
    exec: (sql: string, params: unknown[] = []) => {
      dbState.execCalls.push({ sql, params })
      const insert = /INSERT INTO (\w+)/.exec(sql)
      if (insert && dbState.failInsertTables.includes(insert[1])) {
        throw new Error(`insert into ${insert[1]} failed`)
      }
      return { changes: 1, lastInsertRowid: 1 }
    },
    get: () => null,
    prepare: () => ({ all: () => [], get: () => null, run: () => ({ changes: 0 }) }),
    beginTransaction: () => undefined,
    commit: () => undefined,
    rollback: () => undefined,
    isInTransaction: () => false,
  }

  return {
    getDatabase: () => fakeDb,
    getDatabaseAsync: async () => fakeDb,
    db: fakeDb,
  }
})

import {
  exportData,
  exportToCSV,
  importData,
  importFromCSV,
  listExports,
  deleteExport,
} from '../data-export'
import { ExportFormat } from '../types'

let exportDir: string
let tmpRoot: string
let previousExportDir: string | undefined

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'r284-b-export-'))
  exportDir = path.join(tmpRoot, 'exports')
  await fs.mkdir(exportDir, { recursive: true })
  previousExportDir = process.env.EXPORT_DIR
  process.env.EXPORT_DIR = exportDir
  dbState.reset()
})

afterEach(async () => {
  if (previousExportDir === undefined) delete process.env.EXPORT_DIR
  else process.env.EXPORT_DIR = previousExportDir
  await fs.rm(tmpRoot, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('R284-B data-export / exportData (JSON)', () => {
  it('未指定 tables 时导出全部表并写入 metadata', async () => {
    dbState.rows.users = [{ id: 1, name: 'alice' }]
    dbState.rows.notes = [{ id: 2, title: 'n' }]

    const result = await exportData({ format: ExportFormat.JSON, includeMetadata: true })

    expect(result.filename).toMatch(/^export-.*\.json$/)
    expect(result.size).toBeGreaterThan(0)

    const content = JSON.parse(await fs.readFile(result.path, 'utf-8'))
    expect(content.format).toBe('json')
    expect(content.tables).toEqual(['users', 'empty', 'notes'])
    expect(content.data.users).toEqual([{ id: 1, name: 'alice' }])
    expect(content.data.empty).toEqual([])
    expect(content.metadata).toBeDefined()
    expect(content.metadata.exportId).toBeTruthy()
  })

  it('未指定 tables 且 includeMetadata 为 false 时不写 metadata 字段', async () => {
    const result = await exportData({ format: ExportFormat.JSON, includeMetadata: false })
    const content = JSON.parse(await fs.readFile(result.path, 'utf-8'))
    expect(content.metadata).toBeUndefined()
  })

  it('指定 tables 时只导出这些表', async () => {
    dbState.rows.users = [{ id: 1 }]
    const result = await exportData({ format: ExportFormat.JSON, tables: ['users'] })
    const content = JSON.parse(await fs.readFile(result.path, 'utf-8'))
    expect(content.tables).toEqual(['users'])
    expect(Object.keys(content.data)).toEqual(['users'])
  })
})

describe('R284-B data-export / exportToCSV (CSV)', () => {
  it('null / undefined 字段写成空串', async () => {
    dbState.rows.users = [{ id: 1, name: null, nick: undefined, age: 30 }]
    dbState.tables = ['users']

    const result = await exportToCSV({ format: ExportFormat.CSV, tables: ['users'] })
    const csv = await fs.readFile(path.join(result.path, 'users.csv'), 'utf-8')

    expect(csv.split('\n')[0]).toBe('id,name,nick,age')
    expect(csv.split('\n')[1]).toBe('1,,,30')
  })

  it('含逗号 / 双引号 / 换行的字段被加引号并转义双引号', async () => {
    dbState.rows.users = [{ id: 1, note: 'a,b', quote: 'say "hi"', multi: 'line1\nline2' }]
    dbState.tables = ['users']

    const result = await exportToCSV({ format: ExportFormat.CSV, tables: ['users'] })
    const csv = await fs.readFile(path.join(result.path, 'users.csv'), 'utf-8')

    expect(csv).toContain('"a,b"')
    expect(csv).toContain('"say ""hi"""')
    expect(csv).toContain('"line1\nline2"')
  })

  it('空表不生成 CSV 文件，只生成 manifest', async () => {
    dbState.tables = ['empty']
    dbState.rows.empty = []

    const result = await exportToCSV({ format: ExportFormat.CSV, tables: ['empty'] })
    const files = await fs.readdir(result.path)

    expect(files).toContain('manifest.json')
    expect(files).not.toContain('empty.csv')
    const manifest = JSON.parse(await fs.readFile(path.join(result.path, 'manifest.json'), 'utf-8'))
    expect(manifest.tables).toEqual([])
    expect(manifest.format).toBe('csv')
  })

  it('多张表各自生成 CSV 文件', async () => {
    dbState.tables = ['users', 'notes']
    dbState.rows.users = [{ id: 1 }]
    dbState.rows.notes = [{ id: 2 }]

    const result = await exportToCSV({ format: ExportFormat.CSV })
    const files = await fs.readdir(result.path)

    expect(files).toContain('users.csv')
    expect(files).toContain('notes.csv')
    expect(result.size).toBeGreaterThan(0)
  })
})

describe('R284-B data-export / importData (JSON)', () => {
  /** 手工写一个 JSON 导出文件（比 exportData 更可控）。 */
  async function writeJsonExport(name: string, obj: unknown): Promise<string> {
    const filePath = path.join(exportDir, name)
    await fs.writeFile(filePath, JSON.stringify(obj, null, 2), 'utf-8')
    return name
  }

  it('缺少 data / tables 字段时返回 INVALID_FORMAT', async () => {
    const name = await writeJsonExport('bad-format.json', { version: '1.0.0' })
    const result = await importData(name, { format: ExportFormat.JSON })
    expect(result.success).toBe(false)
    expect(result.error).toBe('INVALID_FORMAT')
    expect(result.message).toBe('Invalid import file format')
  })

  it('dryRun 模式只统计不写库', async () => {
    const name = await writeJsonExport('dry.json', {
      tables: ['users'],
      data: { users: [{ id: 1 }, { id: 2 }] },
    })
    const result = await importData(name, { format: ExportFormat.JSON, dryRun: true })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(2)
    expect(result.message).toContain('Dry run')
    expect(dbState.execCalls).toHaveLength(0)
  })

  it('data 里缺少某张表的数据时跳过该表', async () => {
    const name = await writeJsonExport('ghost.json', {
      tables: ['users', 'ghost'],
      data: { users: [{ id: 1 }] },
    })
    const result = await importData(name, { format: ExportFormat.JSON })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(1)
    // ghost 表没有数据 → 不应产生 INSERT
    expect(dbState.execCalls.filter(c => c.sql.includes('INSERT INTO ghost'))).toHaveLength(0)
  })

  it('truncateTables 为 true 时先 DELETE 再 INSERT', async () => {
    const name = await writeJsonExport('trunc.json', {
      tables: ['users'],
      data: { users: [{ id: 1, name: 'a' }] },
    })
    const result = await importData(name, { format: ExportFormat.JSON, truncateTables: true })

    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(1)
    const deleteCall = dbState.execCalls.find(c => c.sql.startsWith('DELETE FROM users'))
    expect(deleteCall).toBeDefined()
    expect(dbState.execCalls.find(c => c.sql.includes('INSERT INTO users'))).toBeDefined()
  })

  it('插入失败且 skipErrors 为 false 时整体失败并带错误信息', async () => {
    dbState.failInsertTables = ['users']
    const name = await writeJsonExport('fail.json', {
      tables: ['users'],
      data: { users: [{ id: 1 }] },
    })
    const result = await importData(name, { format: ExportFormat.JSON, skipErrors: false })
    expect(result.success).toBe(false)
    expect(result.message).toBe('Failed to import data')
    expect(result.error).toContain('insert into users failed')
  })

  it('插入失败且 skipErrors 为 true 时跳过该行继续', async () => {
    dbState.failInsertTables = ['users']
    const name = await writeJsonExport('skip.json', {
      tables: ['users'],
      data: { users: [{ id: 1 }] },
    })
    const result = await importData(name, { format: ExportFormat.JSON, skipErrors: true })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(0)
  })

  it('文件不存在时返回失败而不是抛异常', async () => {
    const result = await importData('does-not-exist.json', { format: ExportFormat.JSON })
    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })
})

describe('R284-B data-export / importFromCSV (CSV)', () => {
  /** 建一个 CSV 导出目录（manifest + csv 文件）。 */
  async function makeCsvExport(
    dirName: string,
    manifest: unknown,
    files: Record<string, string>
  ): Promise<string> {
    const dirPath = path.join(exportDir, dirName)
    await fs.mkdir(dirPath, { recursive: true })
    await fs.writeFile(path.join(dirPath, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8')
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(dirPath, name), content, 'utf-8')
    }
    return dirName
  }

  it('manifest 缺少 tables 字段时返回 INVALID_MANIFEST', async () => {
    const dirName = await makeCsvExport('export-bad-manifest', { version: '1.0.0' }, {})
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV })
    expect(result.success).toBe(false)
    expect(result.error).toBe('INVALID_MANIFEST')
  })

  it('dryRun 模式只报告不写库', async () => {
    const dirName = await makeCsvExport(
      'export-dry',
      { tables: ['users.csv'] },
      { 'users.csv': 'id,name\n1,a\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV, dryRun: true })
    expect(result.success).toBe(true)
    expect(result.message).toContain('Dry run')
    expect(dbState.execCalls).toHaveLength(0)
  })

  it('manifest 用裸表名（不带 .csv）时仍能找到文件并正确取表名', async () => {
    const dirName = await makeCsvExport(
      'export-bare-name',
      { tables: ['users'] },
      { 'users.csv': 'id,name\n1,alice\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV })

    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(1)
    const insert = dbState.execCalls.find(c => c.sql.includes('INSERT INTO users'))
    expect(insert).toBeDefined()
  })

  it('解析：数字字段转数字、空字段转 null、带引号字段去引号并还原转义双引号', async () => {
    const dirName = await makeCsvExport(
      'export-parse',
      { tables: ['users.csv'] },
      { 'users.csv': 'id,name,score,note\n1,"Smith, John",95.5,"He said ""hi"""\n2,Plain,10,\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV })

    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(2)

    const inserts = dbState.execCalls.filter(c => c.sql.includes('INSERT INTO users'))
    expect(inserts).toHaveLength(2)
    expect(inserts[0].params).toEqual([1, 'Smith, John', 95.5, 'He said "hi"'])
    expect(inserts[1].params).toEqual([2, 'Plain', 10, null])
  })

  it('truncateTables 为 true 时先 DELETE 再 INSERT', async () => {
    const dirName = await makeCsvExport(
      'export-trunc',
      { tables: ['users.csv'] },
      { 'users.csv': 'id,name\n1,a\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV, truncateTables: true })

    expect(result.success).toBe(true)
    expect(dbState.execCalls.some(c => c.sql === 'DELETE FROM users')).toBe(true)
  })

  it('只有表头的空文件被跳过', async () => {
    const dirName = await makeCsvExport(
      'export-header-only',
      { tables: ['users.csv', 'empty.csv'] },
      { 'users.csv': 'id,name\n1,a\n', 'empty.csv': 'id,name\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV })

    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(1)
    expect(dbState.execCalls.some(c => c.sql.includes('INSERT INTO empty'))).toBe(false)
  })

  it('插入失败且 skipErrors 为 false 时整体失败', async () => {
    dbState.failInsertTables = ['users']
    const dirName = await makeCsvExport(
      'export-fail',
      { tables: ['users.csv'] },
      { 'users.csv': 'id,name\n1,a\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV, skipErrors: false })
    expect(result.success).toBe(false)
    expect(result.message).toBe('Failed to import CSV data')
    expect(result.error).toContain('insert into users failed')
  })

  it('插入失败且 skipErrors 为 true 时跳过该行继续', async () => {
    dbState.failInsertTables = ['users']
    const dirName = await makeCsvExport(
      'export-skip',
      { tables: ['users.csv'] },
      { 'users.csv': 'id,name\n1,a\n' }
    )
    const result = await importFromCSV(dirName, { format: ExportFormat.CSV, skipErrors: true })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(0)
  })

  it('目录不存在时返回失败而不是抛异常', async () => {
    const result = await importFromCSV('export-does-not-exist', { format: ExportFormat.CSV })
    expect(result.success).toBe(false)
    expect(result.error).toBeDefined()
  })
})

describe('R284-B data-export / listExports', () => {
  it('空目录返回空数组', async () => {
    expect(await listExports()).toEqual([])
  })

  it('列出 JSON 导出与 CSV 导出目录', async () => {
    await exportData({ format: ExportFormat.JSON })
    await exportToCSV({ format: ExportFormat.CSV })

    const exports = await listExports()
    expect(exports.some(e => e.format === 'json')).toBe(true)
    expect(exports.some(e => e.format === 'csv')).toBe(true)
  })

  it('忽略非 export- 前缀的目录', async () => {
    await fs.mkdir(path.join(exportDir, 'not-an-export'), { recursive: true })
    await fs.writeFile(path.join(exportDir, 'not-an-export', 'manifest.json'), '{}', 'utf-8')

    const exports = await listExports()
    expect(exports.find(e => e.filename === 'not-an-export')).toBeUndefined()
  })

  it('忽略没有 manifest.json 的 export- 目录', async () => {
    await fs.mkdir(path.join(exportDir, 'export-no-manifest'), { recursive: true })
    await fs.writeFile(path.join(exportDir, 'export-no-manifest', 'x.csv'), 'a\n', 'utf-8')

    const exports = await listExports()
    expect(exports.find(e => e.filename === 'export-no-manifest')).toBeUndefined()
  })

  it('CSV 导出目录里含子目录时统计总大小会递归', async () => {
    const dirPath = path.join(exportDir, 'export-nested')
    await fs.mkdir(path.join(dirPath, 'inner'), { recursive: true })
    await fs.writeFile(path.join(dirPath, 'manifest.json'), JSON.stringify({ tables: [] }), 'utf-8')
    await fs.writeFile(path.join(dirPath, 'users.csv'), 'id\n1\n', 'utf-8')
    await fs.writeFile(path.join(dirPath, 'inner', 'extra.csv'), 'id\n1\n', 'utf-8')

    const exports = await listExports()
    const csvExport = exports.find(e => e.filename === 'export-nested')
    expect(csvExport).toBeDefined()
    expect(csvExport!.size).toBeGreaterThan(0)
  })

  it('导出目录不可用时返回空数组而不是抛异常', async () => {
    // 把 EXPORT_DIR 指向一个普通文件 → mkdir / readdir 都会失败
    const blocker = path.join(tmpRoot, 'blocker')
    await fs.writeFile(blocker, 'not a directory', 'utf-8')
    process.env.EXPORT_DIR = blocker

    expect(await listExports()).toEqual([])
  })
})

describe('R284-B data-export / deleteExport', () => {
  it('删除 JSON 导出', async () => {
    const created = await exportData({ format: ExportFormat.JSON })
    expect(await deleteExport(created.filename)).toBe(true)
    expect((await listExports()).find(e => e.filename === created.filename)).toBeUndefined()
  })

  it('删除 CSV 导出目录', async () => {
    const created = await exportToCSV({ format: ExportFormat.CSV })
    expect(await deleteExport(created.filename)).toBe(true)
    expect((await listExports()).find(e => e.filename === created.filename)).toBeUndefined()
  })

  it('文件名既不是 .json 也不是 export- 前缀时返回 false', async () => {
    expect(await deleteExport('something.txt')).toBe(false)
  })

  it('删除不存在的文件时返回 false', async () => {
    expect(await deleteExport('missing.json')).toBe(false)
  })
})
