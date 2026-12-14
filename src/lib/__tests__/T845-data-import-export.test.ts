/**
 * T845 — src/lib/data-import-export.ts 未覆盖面直测
 * 与既有 src/lib/data-import-export.test.ts 分工：既有覆盖 getSupportedTables/isValidTable 基础、
 * validate 基础合法/非法、parseCSV 基础、exportToCSV/JSON 基础、parseJSON。
 * 本文件聚焦：常量、getTableSchema 映射、validate 边界/累积错误/怪癖、exportData 编排与 LIMIT 口径、
 * importData 各 mode 编排、createBackup、getExportFileName、CSV 序列化/解析边界。
 * 只桩 DB 通道（../db 的 getDatabaseAsync → queryRows/exec）与 logger；校验/序列化逻辑真跑。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  EXPORT_DEFAULT_LIMIT, EXPORT_MAX_ROWS,
  getTableSchema, getSupportedTables, isValidTable,
  validateExportOptions, validateImportOptions,
  _exportData, exportData, _importData, importData,
  exportToCSV, exportToJSON, parseCSV, parseJSON,
  createBackup, getExportFileName,
} from '../data-import-export'

const h = vi.hoisted(() => ({
  queryRows: vi.fn(),
  exec: vi.fn(),
  getDatabaseAsync: vi.fn(),
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}))
vi.mock('../db', () => ({ getDatabaseAsync: h.getDatabaseAsync }))
vi.mock('../logger', () => ({ logger: h.logger }))

const PK_PRAGMA = [
  { name: 'id', type: 'INTEGER', notnull: 0, pk: 1 },
  { name: 'name', type: 'TEXT', notnull: 1, pk: 0 },
  { name: 'note', type: '', notnull: 0, pk: 0 },
]
const NOPK_PRAGMA = [{ name: 'name', type: 'TEXT', notnull: 1, pk: 0 }]

function setupDb(opts: { pragma?: any[]; rowsByTable?: Record<string, any[]>; select1?: any[]; execThrows?: string; queryThrowsOn?: string } = {}) {
  const pragma = opts.pragma ?? PK_PRAGMA
  h.queryRows.mockImplementation((sql: string, _params?: unknown[]) => {
    if (opts.queryThrowsOn && sql.includes(opts.queryThrowsOn)) throw new Error('db boom')
    if (sql.includes('PRAGMA')) return pragma
    if (sql.includes('SELECT 1')) return opts.select1 ?? []
    if (opts.rowsByTable) {
      const m = sql.match(/FROM\s+(\w+)/)
      return m ? (opts.rowsByTable[m[1]] ?? []) : []
    }
    return [{ id: '1', name: 'A' }]
  })
  h.exec.mockImplementation(() => { if (opts.execThrows) throw new Error(opts.execThrows) })
  h.getDatabaseAsync.mockResolvedValue({ queryRows: h.queryRows, exec: h.exec })
}
beforeEach(() => { vi.clearAllMocks(); setupDb() })
function lastQueryCall(): { sql: string; params: unknown[] } {
  const call = h.queryRows.mock.calls.at(-1)
  if (!call) throw new Error('queryRows not called')
  return { sql: String(call[0]), params: call[1] as unknown[] }
}
function lastExecSql(): string { const c = h.exec.mock.calls.at(-1); if (!c) throw new Error('exec not called'); return String(c[0]) }
function findExecCall(pred: (sql: string) => boolean): { sql: string; params: unknown[] } {
  const call = h.exec.mock.calls.find((c: unknown[]) => pred(String(c[0])))
  if (!call) throw new Error('exec call not found')
  return { sql: String(call[0]), params: call[1] as unknown[] }
}


const mkExport = (data: any, tables = Object.keys(data)) => ({
  format: 'json' as const, tables, data,
  stats: { totalRows: 0, tables: {} }, exportedAt: '2024-01-01T00:00:00.000Z',
})

describe('常量与表清单', () => {
  it('EXPORT_DEFAULT_LIMIT=100 / EXPORT_MAX_ROWS=1000', () => {
    expect(EXPORT_DEFAULT_LIMIT).toBe(100); expect(EXPORT_MAX_ROWS).toBe(1000)
  })
  it('isValidTable 五表逐项 true', () => {
    for (const t of ['agents', 'agent_tokens', 'agent_data_access', 'user_preferences', 'audit_logs'])
      expect(isValidTable(t)).toBe(true)
  })
  it('isValidTable 大小写/空白敏感', () => {
    expect(isValidTable('Agents')).toBe(false); expect(isValidTable(' agents')).toBe(false)
    expect(isValidTable('agents ')).toBe(false); expect(isValidTable('agent')).toBe(false)
  })
  it('getSupportedTables 返回副本，外部修改不回污染', () => {
    const a = getSupportedTables(); a.push('hacked')
    expect(getSupportedTables()).toHaveLength(5); expect(isValidTable('hacked')).toBe(false)
  })
})

describe('getTableSchema', () => {
  it('映射 type/NOT NULL/PRIMARY KEY，空 type 回退 TEXT', async () => {
    await expect(getTableSchema('agents')).resolves.toEqual({
      id: 'INTEGER PRIMARY KEY', name: 'TEXT NOT NULL', note: 'TEXT',
    })
    expect(h.queryRows.mock.calls[0][0]).toContain('PRAGMA table_info(agents)')
  })
  it('notnull+pk 同真时两者拼接', async () => {
    setupDb({ pragma: [{ name: 'id', type: 'INTEGER', notnull: 1, pk: 1 }] })
    await expect(getTableSchema('agents')).resolves.toEqual({ id: 'INTEGER NOT NULL PRIMARY KEY' })
  })
  it('未知表不校验、空列返回 {}', async () => {
    setupDb({ pragma: [] })
    await expect(getTableSchema('no_such_table')).resolves.toEqual({})
    expect(h.queryRows.mock.calls[0][0]).toContain('table_info(no_such_table)')
  })
})

describe('validate 边界（既有测试外）', () => {
  it('validateExport: csv 合法、filters 合法表通过、includeSchema 不影响', () => {
    const r = validateExportOptions({ format: 'csv', tables: ['agents'], includeSchema: true, filters: [{ table: 'audit_logs', where: 'x=1' }] } as any)
    expect(r).toEqual({ valid: true, errors: [] })
  })
  it('validateExport: 非法 filter 表错误文案', () => {
    const r = validateExportOptions({ format: 'json', tables: ['agents'], filters: [{ table: 'secrets' }] } as any)
    expect(r.valid).toBe(false); expect(r.errors).toContain('Filter table not supported: secrets')
  })
  it('validateExport: 多错误累积且顺序 format→tables→filters', () => {
    const r = validateExportOptions({ format: 'XML', tables: ['bad1', 'bad2'], filters: [{ table: 'bad3' }] } as any)
    expect(r.errors).toHaveLength(4)
    expect(r.errors[0]).toContain('Invalid format: XML')
    expect(r.errors[1]).toContain('Unsupported table: bad1')
    expect(r.errors[2]).toContain('Unsupported table: bad2')
    expect(r.errors[3]).toBe('Filter table not supported: bad3')
    expect(r.errors[1]).toContain('Supported tables: agents, agent_tokens, agent_data_access, user_preferences, audit_logs')
  })
  it('怪癖锁定: tables=undefined 先记错后 for-of 抛 TypeError', () => {
    expect(() => validateExportOptions({ format: 'csv', tables: undefined } as any)).toThrow(TypeError)
  })
  it('validateImport: 四种合法 mode 逐项', () => {
    for (const mode of ['insert', 'update', 'upsert', 'replace'])
      expect(validateImportOptions({ format: 'csv', mode } as any)).toEqual({ valid: true, errors: [] })
  })
  it('validateImport: batchSize 边界 1/1000 合法，1001 与负数非法', () => {
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1 }).valid).toBe(true)
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1000 }).valid).toBe(true)
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1001 }).errors)
      .toContain('Invalid batchSize: 1001. Must be between 1 and 1000')
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: -5 }).valid).toBe(false)
  })
  it('怪癖锁定: batchSize=0/NaN 因 falsy 短路被判合法', () => {
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: 0 }).valid).toBe(true)
    expect(validateImportOptions({ format: 'json', mode: 'insert', batchSize: NaN }).valid).toBe(true)
  })
  it('validateImport: format 与 mode 双非法累积两条', () => {
    const r = validateImportOptions({ format: 'yaml', mode: 'merge' } as any)
    expect(r.errors).toEqual([
      "Invalid format: yaml. Must be 'csv' or 'json'",
      "Invalid mode: merge. Must be 'insert', 'update', 'upsert', or 'replace'",
    ])
  })
})

describe('exportData 编排与 LIMIT 口径', () => {
  it('默认 LIMIT ?=100 参数化追加、无 where 时 SQL 干净', async () => {
    const r = await exportData({ format: 'json', tables: ['agents'] })
    const { sql, params } = lastQueryCall()
    expect(sql).toBe('SELECT * FROM agents LIMIT ?'); expect(params).toEqual([100])
    expect(r.stats).toEqual({ totalRows: 1, tables: { agents: 1 } })
    expect(r.data.agents).toEqual([{ id: '1', name: 'A' }])
    expect(new Date(r.exportedAt).toISOString()).toBe(r.exportedAt)
    expect(r.schema).toBeUndefined()
  })
  it('filter where+params 拼入，显式 limit=5 生效', async () => {
    await exportData({ format: 'csv', tables: ['agents'], filters: [{ table: 'agents', where: 'type = ?', params: ['worker'], limit: 5 }] })
    const { sql, params } = lastQueryCall()
    expect(sql).toBe('SELECT * FROM agents WHERE type = ? LIMIT ?'); expect(params).toEqual(['worker', 5])
  })
  it('limit 超上限截断 1000、小数 floor', async () => {
    await exportData({ format: 'json', tables: ['agents'], filters: [{ table: 'agents', limit: 5000 }] })
    expect(lastQueryCall().params).toEqual([1000])
    await exportData({ format: 'json', tables: ['agents'], filters: [{ table: 'agents', limit: 5.9 }] })
    expect(lastQueryCall().params).toEqual([5])
  })
  it.each([0, -3, NaN, Infinity])('limit=%s 非正/非有限 → 回退默认 100', async (limit) => {
    await _exportData({ format: 'json', tables: ['agents'], filters: [{ table: 'agents', limit: limit as number }] })
    expect(lastQueryCall().params).toEqual([100])
  })
  it('多表 stats/totalRows 汇总，includeSchema 时 schema 为 JSON 字符串', async () => {
    setupDb({ rowsByTable: { agents: [{ id: '1' }, { id: '2' }], audit_logs: [{ id: 'x' }] } })
    const r = await exportData({ format: 'json', tables: ['agents', 'audit_logs'], includeSchema: true })
    expect(r.stats).toEqual({ totalRows: 3, tables: { agents: 2, audit_logs: 1 } })
    expect(JSON.parse(r.schema!.agents)).toEqual({ id: 'INTEGER PRIMARY KEY', name: 'TEXT NOT NULL', note: 'TEXT' })
    expect(r.schema!.audit_logs).toContain('"id"')
  })
  it('非法选项直接抛错且不触达 DB', async () => {
    await expect(exportData({ format: 'xml', tables: ['agents'] } as any)).rejects.toThrow(/Invalid export options: Invalid format: xml/)
    expect(h.getDatabaseAsync).not.toHaveBeenCalled()
  })
  it('单表查询抛错 → Failed to export table <t>: <msg>', async () => {
    setupDb({ queryThrowsOn: 'FROM agents' })
    await expect(exportData({ format: 'json', tables: ['agents'] })).rejects.toThrow('Failed to export table agents: db boom')
  })
})

describe('importData 编排', () => {
  const insertOpts = { format: 'json', mode: 'insert' } as const
  it('insert 成功: exec INSERT 占位符与值逐项、stats inserted/totalRows', async () => {
    const r = await importData(JSON.stringify(mkExport({ agents: [{ id: '1', name: 'A' }] })), insertOpts)
    expect(r.success).toBe(true); expect(r.dryRun).toBe(false); expect(r.errors).toEqual([])
    expect(r.stats).toEqual({ totalRows: 1, tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } } })
    const call = findExecCall(s => s.includes('INSERT'))
    expect(call.sql).toBe('INSERT INTO agents (id, name) VALUES (?, ?)'); expect(call.params).toEqual(['1', 'A'])
    expect(new Date(r.importedAt).toISOString()).toBe(r.importedAt)
  })
  it('dryRun: 不执行写、统计仍按模式simulate、dryRun=true', async () => {
    const r = await _importData(mkExport({ agents: [{ id: '1' }, { id: '2' }] }), { ...insertOpts, dryRun: true })
    expect(h.exec).not.toHaveBeenCalled(); expect(r.dryRun).toBe(true)
    expect(r.stats.tables.agents!.inserted).toBe(2); expect(r.stats.totalRows).toBe(2)
  })
  it('replace 非 dryRun 先 DELETE 清表后 INSERT；dryRun 不清表', async () => {
    await _importData(mkExport({ agents: [{ id: '1' }] }), { format: 'json', mode: 'replace' })
    expect(h.exec.mock.calls[0][0]).toBe('DELETE FROM agents')
    expect(String(h.exec.mock.calls[1][0])).toContain('INSERT INTO agents')
    vi.clearAllMocks(); setupDb()
    await _importData(mkExport({ agents: [{ id: '1' }] }), { format: 'json', mode: 'replace', dryRun: true })
    expect(h.exec).not.toHaveBeenCalled()
  })
  it('update: SET 排除主键、参数顺序 [set..., pk]', async () => {
    const r = await _importData(mkExport({ agents: [{ id: '9', name: 'B', note: 'n' }] }), { format: 'json', mode: 'update' })
    const call = findExecCall(s => s.includes('UPDATE'))
    expect(call.sql).toBe('UPDATE agents SET name = ?, note = ? WHERE id = ?'); expect(call.params).toEqual(['B', 'n', '9'])
    expect(r.stats.tables.agents!.updated).toBe(1)
  })
  it('update/upsert 无主键 → 每行错误收口、success=false（不抛）', async () => {
    setupDb({ pragma: NOPK_PRAGMA })
    const r = await _importData(mkExport({ agents: [{ name: 'B' }] }), { format: 'json', mode: 'update' })
    expect(r.success).toBe(false); expect(r.stats.tables.agents!.errors).toBe(1)
    expect(r.errors[0]).toContain('Failed to import row into agents: Update mode requires a primary key')
    const r2 = await _importData(mkExport({ agents: [{ name: 'B' }] }), { format: 'json', mode: 'upsert' })
    expect(r2.errors[0]).toContain('Upsert mode requires a primary key')
  })
  it('upsert: 已存在走 UPDATE、不存在走 INSERT', async () => {
    setupDb({ select1: [{ '1': 1 }] })
    await _importData(mkExport({ agents: [{ id: '1', name: 'B' }] }), { format: 'json', mode: 'upsert' })
    expect(lastExecSql()).toContain('UPDATE agents SET')
    vi.clearAllMocks(); setupDb({ select1: [] })
    await _importData(mkExport({ agents: [{ id: '1', name: 'B' }] }), { format: 'json', mode: 'upsert' })
    expect(lastExecSql()).toContain('INSERT INTO agents')
  })
  it('insert+skipDuplicates 命中重复 → Duplicate record 收口为行错误', async () => {
    setupDb({ select1: [{ '1': 1 }] })
    const r = await _importData(mkExport({ agents: [{ id: '1', name: 'B' }] }), { ...insertOpts, skipDuplicates: true })
    expect(r.success).toBe(false); expect(r.errors[0]).toContain('Duplicate record')
    expect(r.stats.tables.agents!.errors).toBe(1); expect(r.stats.totalRows).toBe(0)
  })
  it('不支持的表: 记 Unsupported table 且 stats 无该表条目', async () => {
    const r = await _importData(mkExport({ secrets: [{ id: '1' }] }, ['secrets']), insertOpts)
    expect(r.success).toBe(false); expect(r.errors).toEqual(['Unsupported table: secrets'])
    expect(r.stats.tables).toEqual({})
  })
  it('空行表跳过: 无 stats 条目、无 totalRows', async () => {
    const r = await _importData(mkExport({ agents: [] }), insertOpts)
    expect(r.success).toBe(true); expect(r.stats).toEqual({ totalRows: 0, tables: {} })
  })
  it('非法 import 选项经 importData 抛错（先 JSON.parse 后校验）', async () => {
    await expect(importData(JSON.stringify(mkExport({ agents: [] })), { format: 'json', mode: 'merge' } as any))
      .rejects.toThrow(/Invalid import options: Invalid mode: merge/)
    expect(h.getDatabaseAsync).not.toHaveBeenCalled()
  })
  it('batchSize 分批: 3 行 batchSize=2 → 3 次 INSERT 且 totalRows=3', async () => {
    const r = await _importData(mkExport({ agents: [{ id: '1' }, { id: '2' }, { id: '3' }] }), { ...insertOpts, batchSize: 2 })
    expect(h.exec.mock.calls.filter(c => String(c[0]).includes('INSERT'))).toHaveLength(3)
    expect(r.stats.totalRows).toBe(3)
  })
})

describe('CSV/JSON 序列化边界', () => {
  it('exportToCSV: 含换行值加引号、undefined→空、数字/布尔 String 化', () => {
    const csv = exportToCSV(mkExport({ agents: [{ id: 42, ok: true, bio: 'a\nb', x: undefined }] }))
    expect(csv).toContain('id,ok,bio,x'); expect(csv).toContain('42,true,"a\nb",')
  })
  it('exportToCSV: 非数组行值按空表标记，多表逐段', () => {
    const csv = exportToCSV(mkExport({ agents: undefined, audit_logs: [{ id: '1' }] } as any))
    expect(csv).toContain('# Table: agents (empty)'); expect(csv).toContain('# Table: audit_logs\n\nid\n1')
  })
  it('exportToJSON 两空格缩进且可往返 parseJSON 深相等', () => {
    const data = mkExport({ agents: [{ id: '1' }] }); data.stats.totalRows = 1
    const json = exportToJSON(data)
    expect(json).toContain('\n  "format"'); expect(parseJSON(json)).toEqual(data)
  })
  it('parseCSV: JSON 对象/数组值解析、坏 JSON 保原串、空值→null', () => {
    const csv = '# Table: agents\n\nid,meta,tags,empty,bad\n1,"{""a"":1}","[1,2]",,"{oops"'
    const r = parseCSV(csv)
    expect(r.agents[0]).toEqual({ id: '1', meta: { a: 1 }, tags: [1, 2], empty: null, bad: '{oops' })
  })
  it('parseCSV: 空串→{}；表头后无数据行→该表空数组', () => {
    expect(parseCSV('')).toEqual({})
    expect(parseCSV('# Table: agents\n\nid,name\n')).toEqual({ agents: [] })
  })
  it('怪癖锁定: 数据行短于表头时 values[i]=undefined 触发 startsWith 抛错', () => {
    expect(() => parseCSV('# Table: agents\n\nid,name\nonly-one')).toThrow(TypeError)
  })
  it('往返: exportToCSV → parseCSV 含逗号/引号/空值字段还原', () => {
    const csv = exportToCSV(mkExport({ agents: [{ id: '1', name: 'A, "B"', note: null }] }))
    expect(parseCSV(csv)).toEqual({ agents: [{ id: '1', name: 'A, "B"', note: null }] })
  })
})

describe('createBackup / getExportFileName', () => {
  it('createBackup 自定义名: VACUUM INTO 路径与返回值', async () => {
    await expect(createBackup('mybak')).resolves.toBe('mybak')
    expect(h.exec).toHaveBeenCalledWith("VACUUM INTO '/tmp/mybak.db'")
  })
  it('createBackup 默认名: backup-<ISO时间戳替换冒号点>', async () => {
    const name = await createBackup()
    expect(name).toMatch(/^backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/)
    expect(h.exec).toHaveBeenCalledWith(`VACUUM INTO '/tmp/${name}.db'`)
  })
  it('createBackup exec 抛错 → Failed to create backup: <msg>', async () => {
    setupDb({ execThrows: 'disk full' })
    await expect(createBackup('x')).rejects.toThrow('Failed to create backup: disk full')
  })
  it('getExportFileName: ≤3 表连名、>3 表用 N-tables、扩展名随 format', () => {
    expect(getExportFileName('csv', ['agents', 'audit_logs'])).toMatch(/^agents-audit_logs-export-.+\.csv$/)
    expect(getExportFileName('json', ['a', 'b', 'c', 'd', 'e'])).toMatch(/^5-tables-export-.+\.json$/)
    expect(getExportFileName('json', ['agents'])).toMatch(/^agents-export-.+\.json$/)
  })
})
