/**
 * Tests for Data Import/Export Module
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  exportData,
  exportToCSV,
  exportToJSON,
  importData,
  parseCSV,
  parseJSON,
  getSupportedTables,
  isValidTable,
  validateExportOptions,
  validateImportOptions,
  getTableSchema,
  EXPORT_DEFAULT_LIMIT,
  EXPORT_MAX_ROWS,
} from '@/lib/data-import-export'

// Mock database
vi.mock('@/lib/db', () => ({
  getDatabaseAsync: vi.fn(),
}))

const { getDatabaseAsync } = await import('@/lib/db')

/** 构造一个可控的假数据库 */
function makeDb(overrides: Record<string, unknown> = {}) {
  return {
    queryRows: vi.fn(() => [] as Record<string, unknown>[]),
    exec: vi.fn(),
    ...overrides,
  }
}

/** 把 schema 查询（PRAGMA table_info）与普通查询区分开 */
function queryRowsRouter(
  rows: Record<string, unknown>[],
  schemaRows: Record<string, unknown>[] = []
) {
  return vi.fn((sql: string) => {
    if (sql.includes('PRAGMA table_info')) return schemaRows
    return rows
  })
}

describe('Data Import/Export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  describe('getSupportedTables', () => {
    it('should return list of supported tables', () => {
      const tables = getSupportedTables()
      expect(tables).toEqual([
        'agents',
        'agent_tokens',
        'agent_data_access',
        'user_preferences',
        'audit_logs',
      ])
    })
  })

  describe('isValidTable', () => {
    it('should return true for supported tables', () => {
      expect(isValidTable('agents')).toBe(true)
      expect(isValidTable('user_preferences')).toBe(true)
    })

    it('should return false for unsupported tables', () => {
      expect(isValidTable('unsupported_table')).toBe(false)
      expect(isValidTable('')).toBe(false)
    })
  })

  describe('validateExportOptions', () => {
    it('should validate correct export options', () => {
      const options = {
        format: 'json',
        tables: ['agents'],
      }

      const result = validateExportOptions(options)
      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('should reject invalid format', () => {
      const options = {
        format: 'xml',
        tables: ['agents'],
      }

      const result = validateExportOptions(options)
      expect(result.valid).toBe(false)
      expect(result.errors).toContain("Invalid format: xml. Must be 'csv' or 'json'")
    })

    it('should reject empty tables array', () => {
      const options = {
        format: 'json',
        tables: [],
      }

      const result = validateExportOptions(options)
      expect(result.valid).toBe(false)
      expect(result.errors).toContain('At least one table must be specified')
    })

    it('should reject unsupported table', () => {
      const options = {
        format: 'json',
        tables: ['unsupported_table'],
      }

      const result = validateExportOptions(options)
      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('Unsupported table: unsupported_table')
    })
  })

  describe('validateImportOptions', () => {
    it('should validate correct import options', () => {
      const options = {
        format: 'json',
        mode: 'upsert',
      }

      const result = validateImportOptions(options)
      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('should reject invalid mode', () => {
      const options = {
        format: 'json',
        mode: 'invalid',
      }

      const result = validateImportOptions(options)
      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('Invalid mode: invalid')
    })

    it('should reject invalid batch size', () => {
      const options = {
        format: 'json',
        mode: 'upsert',
        batchSize: 2000,
      }

      const result = validateImportOptions(options)
      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('Invalid batchSize: 2000')
    })
  })

  describe('parseCSV', () => {
    it('should parse simple CSV with one table', () => {
      const csv = `# Table: agents

id,name,type
agent-1,Agent 1,worker
agent-2,Agent 2,worker
`

      const result = parseCSV(csv)

      expect(result).toHaveProperty('agents')
      expect(result.agents).toHaveLength(2)
      expect(result.agents[0]).toEqual({
        id: 'agent-1',
        name: 'Agent 1',
        type: 'worker',
      })
    })

    it('should handle quoted values with commas', () => {
      const csv = `# Table: agents

id,name,description
agent-1,Agent 1,"Agent with, comma"
agent-2,Agent 2,"Normal description"
`

      const result = parseCSV(csv)

      expect(result.agents[0]).toEqual({
        id: 'agent-1',
        name: 'Agent 1',
        description: 'Agent with, comma',
      })
    })

    it('should handle quoted values with quotes', () => {
      const csv = `# Table: agents

id,name,description
agent-1,Agent 1,"Agent with ""quotes"""
`

      const result = parseCSV(csv)

      expect(result.agents[0]).toEqual({
        id: 'agent-1',
        name: 'Agent 1',
        description: 'Agent with "quotes"',
      })
    })

    it('should handle multiple tables', () => {
      const csv = `# Table: agents

id,name
agent-1,Agent 1

# Table: user_preferences

id,key,value
pref-1,theme,dark
`

      const result = parseCSV(csv)

      expect(result).toHaveProperty('agents')
      expect(result).toHaveProperty('user_preferences')
      expect(result.agents).toHaveLength(1)
      expect(result.user_preferences).toHaveLength(1)
    })

    it('should handle empty tables', () => {
      const csv = `# Table: agents (empty)
`

      const result = parseCSV(csv)

      expect(result).toHaveProperty('agents')
      expect(result.agents).toHaveLength(0)
    })
  })

  describe('parseJSON', () => {
    it('should parse valid JSON export', () => {
      const json = JSON.stringify({
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent 1', type: 'worker' }],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      })

      const result = parseJSON(json)

      expect(result.format).toBe('json')
      expect(result.tables).toEqual(['agents'])
      expect(result.data.agents).toHaveLength(1)
      expect(result.data.agents[0].id).toBe('agent-1')
    })

    it('should throw on invalid JSON', () => {
      const json = 'invalid json'

      expect(() => parseJSON(json)).toThrow()
    })
  })

  describe('exportToCSV', () => {
    it('should convert export result to CSV format', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [
            { id: 'agent-1', name: 'Agent 1', type: 'worker' },
            { id: 'agent-2', name: 'Agent 2', type: 'assistant' },
          ],
        },
        stats: { totalRows: 2, tables: { agents: 2 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const csv = exportToCSV(data)

      expect(csv).toContain('# Table: agents')
      expect(csv).toContain('id,name,type')
      expect(csv).toContain('agent-1,Agent 1,worker')
      expect(csv).toContain('agent-2,Agent 2,assistant')
    })

    it('should handle empty tables', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [],
        },
        stats: { totalRows: 0, tables: { agents: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const csv = exportToCSV(data)

      expect(csv).toContain('# Table: agents (empty)')
    })

    it('should escape values with commas', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent, With, Commas', type: 'worker' }],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const csv = exportToCSV(data)

      expect(csv).toContain('"Agent, With, Commas"')
    })

    it('should escape values with quotes', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent "With Quotes"', type: 'worker' }],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const csv = exportToCSV(data)

      expect(csv).toContain('"Agent ""With Quotes"""')
    })

    it('should handle null values', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent 1', description: null }],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const csv = exportToCSV(data)

      expect(csv).toContain('agent-1,Agent 1,')
    })
  })

  describe('exportToJSON', () => {
    it('should convert export result to JSON format', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent 1', type: 'worker' }],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const json = exportToJSON(data)

      const parsed = JSON.parse(json)
      expect(parsed.format).toBe('json')
      expect(parsed.tables).toEqual(['agents'])
      expect(parsed.data.agents).toHaveLength(1)
    })

    it('should produce valid JSON', () => {
      const data = {
        format: 'json',
        tables: ['agents'],
        data: { agents: [] },
        stats: { totalRows: 0, tables: { agents: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const json = exportToJSON(data)

      expect(() => JSON.parse(json)).not.toThrow()
    })
  })

  // ==========================================================================
  // R298-C：边界 / 回归用例
  // ==========================================================================

  describe('validateExportOptions — 边界', () => {
    it('should reject a filter table that is not supported', () => {
      const result = validateExportOptions({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'not_a_table' }],
      })
      expect(result.valid).toBe(false)
      expect(result.errors).toContain('Filter table not supported: not_a_table')
    })

    it('should accept a filter on a supported table', () => {
      const result = validateExportOptions({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'agents', where: 'id = ?', params: ['x'] }],
      })
      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('should report every invalid table, not only the first', () => {
      const result = validateExportOptions({
        format: 'json',
        tables: ['bad1', 'bad2'],
      })
      expect(result.errors).toHaveLength(2)
      expect(result.errors[0]).toContain('bad1')
      expect(result.errors[1]).toContain('bad2')
    })
  })

  describe('validateImportOptions — 边界', () => {
    it('should reject batchSize 1001 (above the upper bound)', () => {
      const res = validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1001 })
      expect(res.valid).toBe(false)
      expect(res.errors[0]).toContain('Invalid batchSize: 1001')
    })

    it('should accept batchSize 0 (falsy -> skipped by the guard,记录实际行为)', () => {
      // 生产实现用 `if (options.batchSize && ...)` 判断，0 是 falsy 因此被跳过，
      // 校验通过；后续 _importData 用 `options.batchSize || 100` 回落到 100。
      // 这是实际行为，列为需裁决项（batchSize=0 静默变 100）。
      const res = validateImportOptions({ format: 'json', mode: 'insert', batchSize: 0 })
      expect(res.valid).toBe(true)
      expect(res.errors).toHaveLength(0)
    })

    it('should reject a negative batchSize', () => {
      const res = validateImportOptions({ format: 'json', mode: 'insert', batchSize: -5 })
      expect(res.valid).toBe(false)
      expect(res.errors[0]).toContain('Invalid batchSize: -5')
    })

    it('should accept the batchSize boundaries 1 and 1000', () => {
      expect(
        validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1 }).valid
      ).toBe(true)
      expect(
        validateImportOptions({ format: 'json', mode: 'insert', batchSize: 1000 }).valid
      ).toBe(true)
    })
  })

  describe('exportData — 边界', () => {
    beforeEach(() => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({ queryRows: queryRowsRouter([]) }) as never
      )
    })

    it('should throw a descriptive error for invalid options before touching the DB', async () => {
      await expect(exportData({ format: 'xml' as never, tables: [] })).rejects.toThrow(
        /Invalid export options/
      )
      expect(vi.mocked(getDatabaseAsync)).not.toHaveBeenCalled()
    })

    it('should return empty data for a supported table with zero rows', async () => {
      const result = await exportData({ format: 'json', tables: ['agents'] })
      expect(result.data.agents).toEqual([])
      expect(result.stats.tables.agents).toBe(0)
      expect(result.stats.totalRows).toBe(0)
      expect(result.tables).toEqual(['agents'])
      expect(result.format).toBe('json')
    })

    it('should apply the default row limit (EXPORT_DEFAULT_LIMIT) when no filter limit is given', async () => {
      await exportData({ format: 'json', tables: ['agents'] })
      const db = await vi.mocked(getDatabaseAsync).mock.results[0].value
      const [sql, params] = db.queryRows.mock.calls[0]
      expect(sql).toContain('LIMIT ?')
      expect(params).toEqual([EXPORT_DEFAULT_LIMIT])
    })

    it('should cap an oversized filter limit at EXPORT_MAX_ROWS', async () => {
      await exportData({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'agents', limit: 999999 }],
      })
      const db = await vi.mocked(getDatabaseAsync).mock.results[0].value
      const [, params] = db.queryRows.mock.calls[0]
      expect(params).toEqual([EXPORT_MAX_ROWS])
    })

    it('should ignore a non-positive filter limit and fall back to the default', async () => {
      await exportData({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'agents', limit: 0 }],
      })
      const db = await vi.mocked(getDatabaseAsync).mock.results[0].value
      const [, params] = db.queryRows.mock.calls[0]
      expect(params).toEqual([EXPORT_DEFAULT_LIMIT])
    })

    it('should append the WHERE clause and its params before the LIMIT', async () => {
      await exportData({
        format: 'json',
        tables: ['agents'],
        filters: [{ table: 'agents', where: 'type = ?', params: ['worker'] }],
      })
      const db = await vi.mocked(getDatabaseAsync).mock.results[0].value
      const [sql, params] = db.queryRows.mock.calls[0]
      expect(sql).toContain('WHERE type = ?')
      expect(params).toEqual(['worker', EXPORT_DEFAULT_LIMIT])
    })

    it('should count rows per table and in total', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({
          queryRows: vi.fn((sql: string) =>
            sql.includes('PRAGMA') ? [] : [{ id: 'a' }, { id: 'b' }]
          ),
        }) as never
      )
      const result = await exportData({ format: 'json', tables: ['agents', 'audit_logs'] })
      expect(result.stats.tables.agents).toBe(2)
      expect(result.stats.tables.audit_logs).toBe(2)
      expect(result.stats.totalRows).toBe(4)
    })

    it('should wrap a table query failure with the table name in the error message', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({
          queryRows: vi.fn(() => {
            throw new Error('SQLITE_READONLY')
          }),
        }) as never
      )
      await expect(exportData({ format: 'json', tables: ['agents'] })).rejects.toThrow(
        'Failed to export table agents: SQLITE_READONLY'
      )
    })

    it('should include the schema only when includeSchema is requested', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({
          queryRows: queryRowsRouter([], [
            { name: 'id', type: 'TEXT', notnull: 1, pk: 1 },
            { name: 'type', type: '', notnull: 0, pk: 0 },
          ]),
        }) as never
      )
      const withSchema = await exportData({
        format: 'json',
        tables: ['agents'],
        includeSchema: true,
      })
      expect(withSchema.schema).toBeDefined()
      expect(JSON.parse(withSchema.schema!.agents)).toEqual({
        id: 'TEXT NOT NULL PRIMARY KEY',
        type: 'TEXT',
      })

      const withoutSchema = await exportData({ format: 'json', tables: ['agents'] })
      expect(withoutSchema.schema).toBeUndefined()
    })
  })

  describe('getTableSchema — 边界', () => {
    it('should return an empty schema for a table with no columns', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({ queryRows: queryRowsRouter([], []) }) as never
      )
      expect(await getTableSchema('agents')).toEqual({})
    })
  })

  describe('importData — 边界', () => {
    it('should reject invalid import options with a descriptive error', async () => {
      await expect(
        importData('{"tables":[],"data":{}}', { format: 'json', mode: 'invalid' as never })
      ).rejects.toThrow(/Invalid import options/)
    })

    it('should reject malformed JSON input with a parse error', async () => {
      await expect(
        importData('not json', { format: 'json', mode: 'insert' })
      ).rejects.toThrow()
    })

    it('should report unsupported tables as errors instead of throwing', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({ queryRows: queryRowsRouter([], []) }) as never
      )
      const result = await importData(
        JSON.stringify({
          format: 'json',
          tables: ['evil_table'],
          data: { evil_table: [{ id: '1' }] },
          stats: { totalRows: 1, tables: { evil_table: 1 } },
          exportedAt: '2024-01-01T00:00:00.000Z',
        }),
        { format: 'json', mode: 'insert' }
      )
      expect(result.success).toBe(false)
      expect(result.errors).toContain('Unsupported table: evil_table')
    })

    it('should skip empty tables without counting them in the stats', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({ queryRows: queryRowsRouter([], []) }) as never
      )
      const result = await importData(
        JSON.stringify({
          format: 'json',
          tables: ['agents'],
          data: { agents: [] },
          stats: { totalRows: 0, tables: { agents: 0 } },
          exportedAt: '2024-01-01T00:00:00.000Z',
        }),
        { format: 'json', mode: 'insert' }
      )
      expect(result.success).toBe(true)
      expect(result.stats.totalRows).toBe(0)
      expect(result.stats.tables.agents).toBeUndefined()
    })

    it('should count dry-run inserts without touching the database', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({ queryRows: queryRowsRouter([], []) }) as never
      )
      const result = await importData(
        JSON.stringify({
          format: 'json',
          tables: ['agents'],
          data: { agents: [{ id: '1' }, { id: '2' }] },
          stats: { totalRows: 2, tables: { agents: 2 } },
          exportedAt: '2024-01-01T00:00:00.000Z',
        }),
        { format: 'json', mode: 'insert', dryRun: true }
      )
      expect(result.success).toBe(true)
      expect(result.dryRun).toBe(true)
      expect(result.stats.tables.agents!.inserted).toBe(2)
      expect(result.stats.totalRows).toBe(2)
      const db = await vi.mocked(getDatabaseAsync).mock.results[0].value
      expect(db.exec).not.toHaveBeenCalled()
    })

    it('should record a per-row error and keep success=false when a row fails', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({
          queryRows: queryRowsRouter([], []),
          exec: vi.fn(() => {
            throw new Error('UNIQUE constraint failed: agents.id')
          }),
        }) as never
      )
      const result = await importData(
        JSON.stringify({
          format: 'json',
          tables: ['agents'],
          data: { agents: [{ id: '1' }] },
          stats: { totalRows: 1, tables: { agents: 1 } },
          exportedAt: '2024-01-01T00:00:00.000Z',
        }),
        { format: 'json', mode: 'insert' }
      )
      expect(result.success).toBe(false)
      expect(result.errors.some(e => e.includes('UNIQUE constraint failed'))).toBe(true)
      expect(result.stats.tables.agents!.errors).toBe(1)
      expect(result.stats.tables.agents!.inserted).toBe(0)
    })

    it('should refuse update mode when the table has no primary key', async () => {
      vi.mocked(getDatabaseAsync).mockResolvedValue(
        makeDb({
          queryRows: queryRowsRouter([], [{ name: 'id', type: 'TEXT', notnull: 0, pk: 0 }]),
        }) as never
      )
      const result = await importData(
        JSON.stringify({
          format: 'json',
          tables: ['agents'],
          data: { agents: [{ id: '1', name: 'x' }] },
          stats: { totalRows: 1, tables: { agents: 1 } },
          exportedAt: '2024-01-01T00:00:00.000Z',
        }),
        { format: 'json', mode: 'update' }
      )
      expect(result.success).toBe(false)
      expect(result.errors.some(e => e.includes('requires a primary key'))).toBe(true)
    })
  })

  describe('parseCSV — 边界', () => {
    it('should treat an empty string as an empty result', () => {
      expect(parseCSV('')).toEqual({})
    })

    it('should map empty CSV cells to null', () => {
      const result = parseCSV('# Table: agents\n\nid,name\n1,\n')
      expect(result.agents).toHaveLength(1)
      expect((result.agents[0] as Record<string, unknown>).name).toBeNull()
    })

    it('should parse JSON-looking cell values as structured data', () => {
      const result = parseCSV('# Table: agents\n\nid,meta\n1,"{""a"":1}"\n')
      expect((result.agents[0] as Record<string, unknown>).meta).toEqual({ a: 1 })
    })

    it('should fall back to the raw string when a JSON-looking cell is malformed', () => {
      const result = parseCSV('# Table: agents\n\nid,meta\n1,"{not json"\n')
      expect((result.agents[0] as Record<string, unknown>).meta).toBe('{not json')
    })

    it('should keep the table name when the "(empty)" suffix is present', () => {
      const result = parseCSV('# Table: agents (empty)\n')
      expect(result.agents).toEqual([])
    })

    it('should throw when a data row has fewer cells than the header (生产缺陷，见报告)', () => {
      // 生产实现 parseCSV 直接对 values[i] 调用 startsWith()，列数不足时
      // values[i] 为 undefined -> TypeError: Cannot read properties of undefined
      // 这里断言实际行为（抛错），缺陷记录在 R298-C 报告的「需裁决项」。
      expect(() => parseCSV('# Table: agents\n\nid,name,type\n1,only\n')).toThrow(TypeError)
    })
  })

  describe('exportToCSV — 边界', () => {
    it('should escape values containing newlines', () => {
      const data = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: '1', name: 'line1\nline2' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      const csv = exportToCSV(data)
      expect(csv).toContain('"line1\nline2"')
    })

    it('should emit an "(empty)" marker for a table with no rows', () => {
      const data = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [] },
        stats: { totalRows: 0, tables: { agents: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }
      expect(exportToCSV(data)).toContain('# Table: agents (empty)')
    })
  })
})
