/**
 * T656: JSONParser / ExcelParser / DataImportService / import barrel 覆盖补齐
 * 仅 mock 外部边界（DB）；被测解析/任务逻辑全部真实引用。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { JSONParser, jsonParser } from '../parsers/json-parser'
import { ExcelParser, excelParser } from '../parsers/excel-parser'
import { DataImportService, dataImportService } from '../import-service'
import * as importIndex from '../index'
import type { ImportOptions } from '../types'

const validOptions = (over: Partial<ImportOptions> = {}): ImportOptions => ({
  format: 'json',
  mode: 'insert',
  targetTable: 'users',
  fieldMappings: [{ sourceField: 'name', targetField: 'name' }] as any,
  ...over,
})

describe('T656 JSONParser.parse (array)', () => {
  const p = new JSONParser()

  it('parses a standard JSON array and unions fields', async () => {
    const r = await p.parse(JSON.stringify([{ a: 1, b: 2 }, { b: 3, c: 4 }]), { format: 'json' })
    expect(r.success).toBe(true)
    expect(r.data).toHaveLength(2)
    expect([...r.fields].sort()).toEqual(['a', 'b', 'c'])
    expect(r.totalRows).toBe(2)
  })

  it('empty array succeeds with no fields', async () => {
    const r = await p.parse('[]', { format: 'json' })
    expect(r.success).toBe(true)
    expect(r.data).toEqual([])
    expect(r.totalRows).toBe(0)
  })

  it('non-array JSON object fails with the Chinese message', async () => {
    const r = await p.parse('{"a":1}', { format: 'json' })
    expect(r.success).toBe(false)
    expect(r.errors[0].message).toContain('必须是数组')
    expect(r.data).toEqual([])
  })

  it('scalar / null JSON fails', async () => {
    expect((await p.parse('42', { format: 'json' })).success).toBe(false)
    expect((await p.parse('null', { format: 'json' })).success).toBe(false)
    expect((await p.parse('"hi"', { format: 'json' })).success).toBe(false)
  })

  it('malformed JSON fails and surfaces an error message', async () => {
    const r = await p.parse('{not json', { format: 'json' })
    expect(r.success).toBe(false)
    expect(r.errors[0].message).toBeTruthy()
  })

  it('maxRows truncates data but totalRows reports the full length', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ n: i }))
    const r = await p.parse(JSON.stringify(rows), { format: 'json', maxRows: 2 })
    expect(r.data).toHaveLength(2)
    expect(r.totalRows).toBe(5)
  })

  it('array containing non-objects still succeeds; fields only from objects', async () => {
    const r = await p.parse('[1, {"a":1}, "x", null]', { format: 'json' })
    expect(r.success).toBe(true)
    expect(r.data).toHaveLength(4)
    expect(r.fields).toEqual(['a'])
  })
})

describe('T656 JSONParser JSON-Lines + stream + preview', () => {
  const p = new JSONParser()

  it('parses JSON Lines (one object per line)', async () => {
    const content = '{"a":1}\n{"a":2,"b":3}\n{"b":4}'
    const r = await p.parse(content, { format: 'json' })
    expect(r.success).toBe(true)
    expect(r.data).toHaveLength(3)
    expect([...r.fields].sort()).toEqual(['a', 'b'])
    expect(r.totalRows).toBe(3)
  })

  it('JSON-Lines honours maxRows', async () => {
    const content = '{"a":1}\n{"a":2}\n{"a":3}\n{"a":4}'
    const r = await p.parse(content, { format: 'json', maxRows: 2 })
    expect(r.data).toHaveLength(2)
  })

  it('single-line object is NOT treated as JSON-Lines (falls to array check, fails)', async () => {
    const r = await p.parse('{"a":1}', { format: 'json' })
    expect(r.success).toBe(false)
  })

  it('parseStream yields batches of batchSize and skips bad/blank lines', async () => {
    const content = '{"n":0}\nnot-json\n\n{"n":1}\n{"n":2}\n{"n":3}'
    const batches: any[] = []
    for await (const b of p.parseStream(content, { format: 'json', batchSize: 2 })) batches.push(b)
    expect(batches.flat().map((o: any) => o.n)).toEqual([0, 1, 2, 3])
    expect(batches[0]).toHaveLength(2)
  })

  it('parseStream yields nothing for empty content', async () => {
    const batches: any[] = []
    for await (const b of p.parseStream('', { format: 'json' })) batches.push(b)
    expect(batches).toEqual([])
  })

  it('preview returns fields/data/totalRows capped at maxRows (default 10)', async () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ n: i }))
    const preview = await p.preview(JSON.stringify(rows))
    expect(preview.data).toHaveLength(10)
    expect(preview.totalRows).toBe(15)
    expect(preview.fields).toEqual(['n'])
  })

  it('singleton jsonParser is a JSONParser instance', () => {
    expect(jsonParser).toBeInstanceOf(JSONParser)
  })
})

describe('T656 ExcelParser with real exceljs round-trip', () => {
  const p = new ExcelParser()

  async function buildWorkbook(): Promise<ArrayBuffer> {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Users')
    ws.addRow(['name', 'age', 'active', 'score'])
    ws.addRow(['John', 30, true, 95.5])
    ws.addRow(['Jane', '25', 'false', '88'])
    ws.addRow(['Bob', null, null, '{"k":1}'])
    const buf = await wb.xlsx.writeBuffer()
    return buf as unknown as ArrayBuffer
  }

  it('parses headers+rows and coerces typed cell strings (parseValue)', async () => {
    const buf = await buildWorkbook()
    const r = await p.parse(buf, { format: 'xlsx', skipHeader: true })
    expect(r.success).toBe(true)
    expect(r.fields).toEqual(['name', 'age', 'active', 'score'])
    expect(r.data).toHaveLength(3)
    expect(r.data[0]).toMatchObject({ name: 'John', age: 30, active: true, score: 95.5 })
    expect(r.data[1].age).toBe(25) // numeric string coerced
    expect(r.data[1].active).toBe(false) // 'false' string coerced
    expect(r.data[2].age).toBeNull()
    expect(r.data[2].score).toEqual({ k: 1 }) // JSON string parsed
  })

  it('getSheetNames lists worksheets; preview returns fields/data/sheets', async () => {
    const buf = await buildWorkbook()
    expect(await p.getSheetNames(buf)).toEqual(['Users'])
    const preview = await p.preview(buf, 2)
    expect(preview.fields).toEqual(['name', 'age', 'active', 'score'])
    expect(preview.data).toHaveLength(2)
    expect(preview.sheets).toEqual(['Users'])
  })

  it('missing sheet name yields 工作表不存在 failure', async () => {
    const buf = await buildWorkbook()
    const r = await p.parse(buf, { format: 'xlsx', sheetName: 'Nope', skipHeader: true })
    expect(r.success).toBe(false)
    expect(r.errors[0].message).toContain('工作表不存在')
  })

  it('parseStream yields all rows in batches', async () => {
    const buf = await buildWorkbook()
    const batches: any[] = []
    for await (const b of p.parseStream(buf, { format: 'xlsx', skipHeader: true, batchSize: 2 })) batches.push(b)
    expect(batches.flat()).toHaveLength(3)
  })

  it('garbage buffer fails gracefully (parse/preview/getSheetNames do not throw)', async () => {
    const junk = new TextEncoder().encode('not an xlsx').buffer
    const r = await p.parse(junk, { format: 'xlsx' })
    expect(r.success).toBe(false)
    expect(await p.getSheetNames(junk)).toEqual([])
    expect((await p.preview(junk)).totalRows).toBe(0)
  })

  it('singleton excelParser is an ExcelParser instance', () => {
    expect(excelParser).toBeInstanceOf(ExcelParser)
  })
})

describe('T656 DataImportService — options validation & task bookkeeping', () => {
  let svc: DataImportService
  beforeEach(() => { svc = new DataImportService() })

  it('createTask stores pending task with computed fileSize (Buffer)', async () => {
    const t = await svc.createTask(Buffer.from('a,b\n1,2'), 'x.csv', validOptions({ format: 'csv' }))
    expect(t.status).toBe('pending')
    expect(t.fileSize).toBeGreaterThan(0)
    expect(t.progress).toBe(0)
    expect(svc.getTask(t.id)).toBe(t)
  })

  it('createTask measures ArrayBuffer size', async () => {
    const t = await svc.createTask(new ArrayBuffer(7), 'x.json', validOptions())
    expect(t.fileSize).toBe(7)
  })

  it('createTask rejects unsupported format', async () => {
    await expect(svc.createTask(Buffer.from('x'), 'x.xml', validOptions({ format: 'xml' as any }))).rejects.toThrow(/不支持的格式/)
  })

  it('createTask rejects unsupported mode', async () => {
    await expect(svc.createTask(Buffer.from('x'), 'x.json', validOptions({ mode: 'merge' as any }))).rejects.toThrow(/不支持的模式/)
  })

  it('createTask rejects empty targetTable', async () => {
    await expect(svc.createTask(Buffer.from('x'), 'x.json', validOptions({ targetTable: '' }))).rejects.toThrow(/目标表名不能为空/)
  })

  it('createTask rejects empty/missing fieldMappings', async () => {
    await expect(svc.createTask(Buffer.from('x'), 'x.json', validOptions({ fieldMappings: [] }))).rejects.toThrow(/字段映射不能为空/)
    await expect(svc.createTask(Buffer.from('x'), 'x.json', validOptions({ fieldMappings: undefined as any }))).rejects.toThrow(/字段映射不能为空/)
  })

  it('accepts every documented mode', async () => {
    for (const mode of ['insert', 'update', 'upsert', 'replace'] as const) {
      const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions({ mode }))
      expect(t.status).toBe('pending')
    }
  })

  it('getTask/getProgress return undefined for unknown ids', () => {
    expect(svc.getTask('nope')).toBeUndefined()
    expect(svc.getProgress('nope')).toBeUndefined()
  })

  it('getProgress mirrors task counters', async () => {
    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions())
    const prog = svc.getProgress(t.id)!
    expect(prog).toMatchObject({ taskId: t.id, status: 'pending', progress: 0, totalRows: 0 })
  })

  it('cancelTask: pending→cancelled true; repeat cancel false; unknown false', async () => {
    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions())
    expect(svc.cancelTask(t.id)).toBe(true)
    expect(svc.getTask(t.id)!.status).toBe('cancelled')
    expect(svc.cancelTask(t.id)).toBe(false)
    expect(svc.cancelTask('unknown')).toBe(false)
  })

  it('executeTask on unknown task throws 任务不存在', async () => {
    await expect(svc.executeTask('missing-id')).rejects.toThrow(/任务不存在/)
  })

  it('executeTask fails (and marks task failed) because parseFile receives empty content stub', async () => {
    // NOTE: current implementation parses '' rather than the uploaded bytes —
    // characterised here as-is; this is listed as tech debt in the report.
    const t = await svc.createTask(Buffer.from('[{"a":1}]'), 'x.json', validOptions({ format: 'json' }))
    const err = await svc.executeTask(t.id).then(() => null, (e: any) => e)
    expect(err).toBeInstanceOf(Error)
    expect(svc.getTask(t.id)!.status).toBe('failed')
    expect(svc.getTask(t.id)!.errors.some(e => e.type === 'system')).toBe(true)
  })

  it('registerProgressCallback fires during executeTask and swallows callback throws', async () => {
    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions({ format: 'json' }))
    const seen: number[] = []
    svc.registerProgressCallback(t.id, (p) => { seen.push(p.progress) })
    svc.registerProgressCallback(t.id, () => { throw new Error('cb boom') })
    await svc.executeTask(t.id).catch(() => {})
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toBe(10) // first updateProgress(10,'parsing')
  })

  it('progress callbacks registered for other tasks are not fired', async () => {
    const t = await svc.createTask(Buffer.from('x'), 'x.json', validOptions({ format: 'json' }))
    const other = vi.fn()
    svc.registerProgressCallback('some-other-task', other)
    await svc.executeTask(t.id).catch(() => {})
    expect(other).not.toHaveBeenCalled()
  })

  it('detectFormat maps extensions case-insensitively and throws on unknown', () => {
    expect(svc.detectFormat('a.csv')).toBe('csv')
    expect(svc.detectFormat('a.XLSX')).toBe('xlsx')
    expect(svc.detectFormat('a.xls')).toBe('xlsx')
    expect(svc.detectFormat('a.JSON')).toBe('json')
    expect(svc.detectFormat('dir.name/file.csv')).toBe('csv')
    expect(() => svc.detectFormat('a.txt')).toThrow(/无法检测文件格式/)
    expect(() => svc.detectFormat('noext')).toThrow(/无法检测文件格式/)
  })

  it('previewFile json branch returns empty preview for stub content (characterised)', async () => {
    const preview = await svc.previewFile(Buffer.from('[{"a":1}]'), 'x.json', 'json', 5)
    expect(preview.fileName).toBe('x.json')
    expect(preview.format).toBe('json')
    expect(preview.fileSize).toBeGreaterThan(0)
    expect(preview.data).toEqual([]) // '' stub parses to no rows
  })

  it('previewFile rejects unsupported format', async () => {
    await expect(svc.previewFile(Buffer.from('x'), 'x.xml', 'xml' as any)).rejects.toThrow(/不支持的格式/)
  })

  it('singleton dataImportService is a DataImportService instance', () => {
    expect(dataImportService).toBeInstanceOf(DataImportService)
  })
})

describe('T656 import barrel exports', () => {
  it('re-exports parsers, validator, transformer, service and default module', () => {
    expect(importIndex.csvParser).toBeTypeOf('object')
    expect(importIndex.excelParser).toBe(excelParser)
    expect(importIndex.jsonParser).toBe(jsonParser)
    expect(importIndex.importValidator).toBeTypeOf('object')
    expect(importIndex.fieldTransformer).toBeTypeOf('object')
    expect(importIndex.dataImportService).toBe(dataImportService)
    expect(importIndex.default.service).toBe(dataImportService)
    expect(importIndex.default.parsers.json).toBe(jsonParser)
    expect(importIndex.default.parsers.csv).toBe(importIndex.csvParser)
    expect(importIndex.default.parsers.excel).toBe(excelParser)
    expect(importIndex.default.validator).toBe(importIndex.importValidator)
    expect(importIndex.default.transformer).toBe(importIndex.fieldTransformer)
  })
})
