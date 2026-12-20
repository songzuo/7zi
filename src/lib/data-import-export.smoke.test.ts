/**
 * Simple smoke test for data import/export functionality
 */

import { describe, it, expect } from 'vitest'
import {
  getSupportedTables,
  isValidTable,
  validateExportOptions,
  validateImportOptions,
  parseCSV,
  parseJSON,
  exportToCSV,
  exportToJSON,
} from './data-import-export'

// parseCSV 返回 Record<string, unknown[]>（src/lib/data-import-export.ts:335），
// 行元素运行时是「表头 -> 单元格值」的键值对象；测试需按键取值，
// 故用此助手把 unknown 行收窄为 Record<string, unknown>。
function csvRow(rows: unknown[], index: number): Record<string, unknown> {
  return rows[index] as Record<string, unknown>
}

describe('Data Import/Export - Smoke Tests', () => {
  describe('Basic Functions', () => {
    it('should get supported tables', () => {
      const tables = getSupportedTables()
      expect(Array.isArray(tables)).toBe(true)
      expect(tables.length).toBeGreaterThan(0)
      expect(tables).toContain('agents')
    })

    it('should validate supported tables', () => {
      expect(isValidTable('agents')).toBe(true)
      expect(isValidTable('user_preferences')).toBe(true)
      expect(isValidTable('invalid_table')).toBe(false)
    })

    it('should validate export options', () => {
      const validOptions = validateExportOptions({
        format: 'json',
        tables: ['agents'],
      })
      expect(validOptions.valid).toBe(true)
      expect(validOptions.errors).toHaveLength(0)

      const invalidOptions = validateExportOptions({
        format: 'xml' as any,
        tables: [],
      })
      expect(invalidOptions.valid).toBe(false)
      expect(invalidOptions.errors.length).toBeGreaterThan(0)
    })

    it('should validate import options', () => {
      const validOptions = validateImportOptions({
        format: 'json',
        mode: 'upsert',
      })
      expect(validOptions.valid).toBe(true)
      expect(validOptions.errors).toHaveLength(0)

      const invalidOptions = validateImportOptions({
        format: 'xml' as any,
        mode: 'invalid' as any,
      })
      expect(invalidOptions.valid).toBe(false)
      expect(invalidOptions.errors.length).toBeGreaterThan(0)
    })
  })

  describe('CSV Parsing', () => {
    it('should parse simple CSV', () => {
      const csv = `# Table: test

id,name
1,Alice
2,Bob
`
      const result = parseCSV(csv)
      expect(result).toHaveProperty('test')
      expect(Array.isArray(result.test)).toBe(true)
      expect(result.test).toHaveLength(2)
      expect(result.test[0]).toEqual({ id: '1', name: 'Alice' })
    })

    it('should handle CSV with quoted values', () => {
      const csv = `# Table: test

id,description
1,"Item with, comma"
2,"Normal item"
`
      const result = parseCSV(csv)
      expect(csvRow(result.test, 0).description).toBe('Item with, comma')
      expect(csvRow(result.test, 1).description).toBe('Normal item')
    })
  })

  describe('JSON Parsing', () => {
    it('should parse valid JSON', () => {
      const json = JSON.stringify({
        format: 'json',
        tables: ['test'],
        data: { test: [{ id: '1', name: 'Test' }] },
        stats: { totalRows: 1, tables: { test: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      })
      const result = parseJSON(json)
      expect(result.tables).toEqual(['test'])
      expect(csvRow(result.data.test, 0).name).toBe('Test')
    })
  })

  describe('CSV Export', () => {
    it('should convert data to CSV', () => {
      const data = {
        format: 'json' as const,
        tables: ['test'],
        data: {
          test: [
            { id: '1', name: 'Alice' },
            { id: '2', name: 'Bob' },
          ],
        },
        stats: { totalRows: 2, tables: { test: 2 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      const csv = exportToCSV(data)
      expect(csv).toContain('# Table: test')
      expect(csv).toContain('id,name')
      expect(csv).toContain('1,Alice')
      expect(csv).toContain('2,Bob')
    })

    it('should handle CSV escaping', () => {
      const data = {
        format: 'json' as const,
        tables: ['test'],
        data: {
          test: [{ id: '1', name: 'Name, With, Commas' }],
        },
        stats: { totalRows: 1, tables: { test: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      const csv = exportToCSV(data)
      expect(csv).toContain('"Name, With, Commas"')
    })
  })

  describe('JSON Export', () => {
    it('should convert data to JSON', () => {
      const data = {
        format: 'json' as const,
        tables: ['test'],
        data: { test: [{ id: '1', name: 'Test' }] },
        stats: { totalRows: 1, tables: { test: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      const json = exportToJSON(data)
      const parsed = JSON.parse(json)
      expect(parsed.tables).toEqual(['test'])
      expect(parsed.data.test[0].name).toBe('Test')
    })
  })

  // ==========================================================================
  // R298-C：边界 / 回归用例
  // ==========================================================================

  describe('CSV Edge Cases', () => {
    it('should treat an empty CSV string as an empty result', () => {
      expect(parseCSV('')).toEqual({})
    })

    it('should map empty cells to null', () => {
      const result = parseCSV('# Table: t\n\nid,name\n1,\n')
      expect(result.t).toHaveLength(1)
      expect(csvRow(result.t, 0).name).toBeNull()
    })

    it('should parse JSON-looking cells into objects', () => {
      const result = parseCSV('# Table: t\n\nid,meta\n1,"{""a"":1}"\n')
      expect(csvRow(result.t, 0).meta).toEqual({ a: 1 })
    })

    it('should keep the raw string for malformed JSON-looking cells', () => {
      const result = parseCSV('# Table: t\n\nid,meta\n1,"{oops"\n')
      expect(csvRow(result.t, 0).meta).toBe('{oops')
    })

    it('should register an empty table under its name', () => {
      const result = parseCSV('# Table: t (empty)\n')
      expect(result.t).toEqual([])
    })

    it('should throw on a ragged row with fewer cells than headers (生产缺陷，见报告)', () => {
      expect(() => parseCSV('# Table: t\n\nid,name,type\n1,only\n')).toThrow(TypeError)
    })
  })

  describe('Validation Edge Cases', () => {
    it('should reject a filter on an unsupported table', () => {
      const res = validateExportOptions({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'nope' }],
      })
      expect(res.valid).toBe(false)
      expect(res.errors).toContain('Filter table not supported: nope')
    })

    it('should reject an invalid batch size above the upper bound', () => {
      const res = validateImportOptions({
        format: 'json',
        mode: 'upsert',
        batchSize: 5000,
      })
      expect(res.valid).toBe(false)
      expect(res.errors[0]).toContain('Invalid batchSize: 5000')
    })

    it('should accept the batch size boundaries', () => {
      expect(
        validateImportOptions({ format: 'json', mode: 'upsert', batchSize: 1 }).valid
      ).toBe(true)
      expect(
        validateImportOptions({ format: 'json', mode: 'upsert', batchSize: 1000 }).valid
      ).toBe(true)
    })
  })

  describe('Export Edge Cases', () => {
    it('should escape newline-containing values', () => {
      const data = {
        format: 'json' as const,
        tables: ['t'],
        data: { t: [{ id: '1', note: 'a\nb' }] },
        stats: { totalRows: 1, tables: { t: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      expect(exportToCSV(data)).toContain('"a\nb"')
    })

    it('should render an empty table with the (empty) marker', () => {
      const data = {
        format: 'json' as const,
        tables: ['t'],
        data: { t: [] },
        stats: { totalRows: 0, tables: { t: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      expect(exportToCSV(data)).toContain('# Table: t (empty)')
    })

    it('should serialize an empty export result to valid JSON', () => {
      const data = {
        format: 'json' as const,
        tables: [],
        data: {},
        stats: { totalRows: 0, tables: {} },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      const parsed = JSON.parse(exportToJSON(data))
      expect(parsed.data).toEqual({})
      expect(parsed.stats.totalRows).toBe(0)
    })
  })
})
