/**
 * @fileoverview Data Import API 集成测试
 * @description 测试 /api/data/import 端点
 *
 * 契约对齐（T1009）：
 * - 路由受 `requireBearerAuth` 门控 → mock 成 always ok
 * - 路由实际调用 `_importData`（下划线前缀的内部实现），不是 `importData`
 * - 成功响应是 { success, backup, stats, errors, importedAt, message } 平铺结构，
 *   不是 {success,data} 信封
 * - 错误响应是 { success:false, error: string, details? }，error 是字符串不是对象
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GET, POST } from '@/app/api/data/import/route'
import { NextRequest } from 'next/server'
import type { ImportExample } from '@/app/api/data/import/route'

// Mock dependencies
vi.mock('@/lib/data-import-export', async () => {
  const actual = await vi.importActual<typeof import('@/lib/data-import-export')>(
    '@/lib/data-import-export'
  )
  return {
    ...actual,
    _importData: vi.fn(),
    parseCSV: vi.fn(),
    parseJSON: vi.fn(),
    validateImportOptions: vi.fn(),
    createBackup: vi.fn(),
  }
})

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  },
}))

// 鉴权门控：路由首行就是 requireBearerAuth，未鉴权一律 401
vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
}))

import {
  _importData as importData,
  parseCSV,
  parseJSON,
  validateImportOptions,
  createBackup,
} from '@/lib/data-import-export'

describe('/api/data/import', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  // ============================================================================
  // Test Suite: GET /api/data/import
  // ============================================================================

  describe('GET /api/data/import', () => {
    it('should return API information and import modes', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import')
      const response = await GET(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.message).toBe('Data import API')
      expect(data.importModes).toBeDefined()
      expect(data.importModes.insert).toBeDefined()
      expect(data.importModes.update).toBeDefined()
      expect(data.importModes.upsert).toBeDefined()
      expect(data.importModes.replace).toBeDefined()
    })

    it('should include usage documentation', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import')
      const response = await GET(request)
      const data = await response.json()

      expect(data.usage).toBeDefined()
      expect(data.usage.method).toBe('POST')
      expect(data.usage.body).toHaveProperty('format')
      expect(data.usage.body).toHaveProperty('mode')
      expect(data.usage.body).toHaveProperty('dryRun')
      expect(data.usage.body).toHaveProperty('skipDuplicates')
    })

    it('should include example requests', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import')
      const response = await GET(request)
      const data = await response.json()

      expect(data.examples).toBeDefined()
      expect(Array.isArray(data.examples)).toBe(true)
      expect(data.examples.length).toBeGreaterThan(0)

      const jsonExample = data.examples.find((e: ImportExample) => e.body?.format === 'json')
      expect(jsonExample).toBeDefined()

      const csvExample = data.examples.find((e: ImportExample) => e.body?.format === 'csv')
      expect(csvExample).toBeDefined()
    })

    it('should not depend on request body parsing', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import')
      request.json = vi.fn().mockRejectedValue(new Error('Test error'))

      const response = await GET(request)
      const data = await response.json()

      // GET 不读 body，走的是纯元信息分支 → 200
      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - JSON Format
  // ============================================================================

  describe('POST /api/data/import - JSON format', () => {
    it('should import agents data in JSON format with upsert mode', async () => {
      const importDataMock = {
        id: 'agent-1',
        name: 'Test Agent 1',
        type: 'worker',
        provider: 'openai',
        status: 'active',
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-01T00:00:00.000Z',
      }

      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: {
          agents: [importDataMock],
        },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: {
            agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const requestBody = {
        format: 'json',
        mode: 'upsert',
        dryRun: false,
        data: parsedData,
      }

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify(requestBody),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.stats).toBeDefined()
      expect(data.stats.totalRows).toBe(1)
      expect(data.message).toBe('Data imported successfully')

      // T1010：data 传对象形态时不再走 parseJSON（此前无条件 JSON.parse 导致恒 400）
      expect(parseJSON).not.toHaveBeenCalled()
      expect(validateImportOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          format: 'json',
          mode: 'upsert',
          dryRun: false,
        })
      )
      expect(importData).toHaveBeenCalledWith(parsedData, expect.any(Object))
    })

    it('T1010：data 传 JSON 文本时走 parseJSON 解析', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2026-12-14T00:00:00.000Z',
      }
      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(importData).mockResolvedValue({
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2026-12-14T00:00:00.000Z',
      })

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: JSON.stringify(parsedData),
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(parseJSON).toHaveBeenCalledWith(JSON.stringify(parsedData))
      expect(importData).toHaveBeenCalledWith(parsedData, expect.any(Object))
    })

    it('T1010：data 传表映射 { table: rows[] } 时可导入并推导统计', async () => {
      vi.mocked(importData).mockResolvedValue({
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2026-12-14T00:00:00.000Z',
      })

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(importData).toHaveBeenCalledWith(
        expect.objectContaining({
          format: 'json',
          tables: ['agents'],
          data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
          stats: { totalRows: 1, tables: { agents: 1 } },
        }),
        expect.any(Object)
      )
    })

    it('T1010：data 为不合法对象形态时返回 400 解析错误', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: { notATable: 'not-an-array' },
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Failed to parse data')
    })

    it('should import multiple tables in JSON format', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents', 'agent_tokens'],
        data: {
          agents: [{ id: 'agent-1', name: 'Agent 1' }],
          agent_tokens: [{ id: 'token-1', agent_id: 'agent-1' }],
        },
        stats: { totalRows: 2, tables: { agents: 1, agent_tokens: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 2,
          tables: {
            agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
            agent_tokens: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.stats.totalRows).toBe(2)
      expect(data.stats.tables.agents.inserted).toBe(1)
      expect(data.stats.tables.agent_tokens.inserted).toBe(1)
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - CSV Format
  // ============================================================================

  describe('POST /api/data/import - CSV format', () => {
    it('should import agents data in CSV format', async () => {
      const csvData =
        '# Table: agents\n\nid,name,type,provider,status\nagent-1,Agent 1,worker,openai,active\nagent-2,Agent 2,assistant,anthropic,idle'

      const parsedDataResult = {
        agents: [
          { id: 'agent-1', name: 'Agent 1', type: 'worker', provider: 'openai', status: 'active' },
          {
            id: 'agent-2',
            name: 'Agent 2',
            type: 'assistant',
            provider: 'anthropic',
            status: 'idle',
          },
        ],
      }

      const importResult = {
        success: true,
        mode: 'insert' as const,
        dryRun: false,
        stats: {
          totalRows: 2,
          tables: {
            agents: { inserted: 2, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseCSV).mockReturnValue(parsedDataResult)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'csv',
          mode: 'insert',
          data: csvData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.stats.totalRows).toBe(2)
      expect(parseCSV).toHaveBeenCalledWith(csvData)
      // CSV 分支由路由自己拼 ExportResult（tables/stats 来自 parseCSV 结果）
      expect(importData).toHaveBeenCalledWith(
        expect.objectContaining({
          format: 'csv',
          tables: ['agents'],
          stats: expect.objectContaining({ totalRows: 2 }),
        }),
        expect.objectContaining({ format: 'csv', mode: 'insert' })
      )
    })

    it('should handle CSV with header row', async () => {
      const csvData = 'id,name,type,provider,status\nagent-1,Agent 1,worker,openai,active'

      const parsedDataResult = {
        agents: [
          { id: 'agent-1', name: 'Agent 1', type: 'worker', provider: 'openai', status: 'active' },
        ],
      }

      const importResult = {
        success: true,
        mode: 'insert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: {
            agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseCSV).mockReturnValue(parsedDataResult)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'csv',
          mode: 'insert',
          data: csvData,
        }),
      })

      const response = await POST(request)

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.success).toBe(true)
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - Import Modes
  // ============================================================================

  describe('POST /api/data/import - Import Modes', () => {
    it('should import in insert mode', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'insert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'insert',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.stats.tables.agents.inserted).toBe(1)
    })

    it('should import in update mode', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Updated Agent' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'update' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 0, updated: 1, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'update',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.stats.tables.agents.updated).toBe(1)
    })

    it('should import in replace mode', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'New Agent' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'replace' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'replace',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(importData).toHaveBeenCalledWith(
        parsedData,
        expect.objectContaining({ mode: 'replace' })
      )
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - Dry Run
  // ============================================================================

  describe('POST /api/data/import - Dry Run', () => {
    it('should perform dry run without importing data', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: true,
        stats: {
          totalRows: 1,
          tables: {
            agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          dryRun: true,
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.message).toBe('Dry run completed. No data was imported.')
      expect(data.stats).toBeDefined()
      expect(importData).toHaveBeenCalledWith(parsedData, expect.objectContaining({ dryRun: true }))
      expect(createBackup).not.toHaveBeenCalled()
    })

    it('should not create backup when dryRun is true', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: true,
        stats: {
          totalRows: 1,
          tables: {
            agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 },
          },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          dryRun: true,
          createBackup: true,
          data: parsedData,
        }),
      })

      const response = await POST(request)

      expect(response.status).toBe(200)
      expect(createBackup).not.toHaveBeenCalled()
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - Backup
  // ============================================================================

  describe('POST /api/data/import - Backup', () => {
    it('should create backup when createBackup is true', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(createBackup).mockResolvedValue('backup-20240101-120000')
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          dryRun: false,
          createBackup: true,
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.backup).toBe('backup-20240101-120000')
      expect(createBackup).toHaveBeenCalledWith(undefined)
    })

    it('should create backup with custom name', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(createBackup).mockResolvedValue('my-custom-backup')
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          dryRun: false,
          createBackup: true,
          backupName: 'my-custom-backup',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.backup).toBe('my-custom-backup')
      expect(createBackup).toHaveBeenCalledWith('my-custom-backup')
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - Error Handling
  // ============================================================================

  describe('POST /api/data/import - Error Handling', () => {
    it('should handle validation errors', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'xml', // Invalid format
          mode: 'upsert',
          data: {},
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Validation error')
      expect(data.details).toBeDefined()
    })

    it('should handle invalid import options', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [] },
        stats: { totalRows: 0, tables: { agents: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({
        valid: false,
        errors: ['Invalid batch size: must be between 1 and 1000'],
      })

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Invalid import options')
      expect(data.details).toBeDefined()
      expect(importData).not.toHaveBeenCalled()
    })

    it('should reject out-of-range batchSize at schema level', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [] },
        stats: { totalRows: 0, tables: { agents: 0 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          batchSize: 2000, // 超出 schema 上限 1000
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Validation error')
      expect(data.details).toBeDefined()
    })

    it('should handle JSON parse errors', async () => {
      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: 'invalid json{{{',
      })

      // 契约依据：docs/API-ENDPOINTS.md 附录 B「通用请求体语义」——
      // 请求体本身非法 JSON → 400 + 'Invalid JSON body'（请求体层解析失败）；
      // 「Failed to parse data」是 body 合法但 data 字段内层 JSON 解析失败的分支
      // （见下方 T1010 用例）。
      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Invalid JSON body')
    })

    it('should handle import errors', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockRejectedValue(new Error('Database import failed'))

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(500)
      expect(data.success).toBe(false)
      expect(data.error).toBe('Database import failed')
    })

    it('should handle partial success with errors', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: false,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: {
            agents: { inserted: 0, updated: 0, skipped: 1, errors: 1 },
          },
        },
        errors: ['Duplicate key violation'],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.success).toBe(false)
      expect(data.errors).toBeDefined()
      expect(data.errors.length).toBeGreaterThan(0)
      expect(data.message).toBe('Data imported with errors')
    })
  })

  // ============================================================================
  // Test Suite: POST /api/data/import - Options
  // ============================================================================

  describe('POST /api/data/import - Additional Options', () => {
    it('should support skipDuplicates option', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 0, updated: 0, skipped: 1, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          skipDuplicates: true,
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(importData).toHaveBeenCalledWith(
        parsedData,
        expect.objectContaining({ skipDuplicates: true })
      )
    })

    it('should support batchSize option', async () => {
      const parsedData = {
        format: 'json' as const,
        tables: ['agents'],
        data: { agents: [{ id: 'agent-1', name: 'Agent 1' }] },
        stats: { totalRows: 1, tables: { agents: 1 } },
        exportedAt: '2024-01-01T00:00:00.000Z',
      }

      const importResult = {
        success: true,
        mode: 'upsert' as const,
        dryRun: false,
        stats: {
          totalRows: 1,
          tables: { agents: { inserted: 1, updated: 0, skipped: 0, errors: 0 } },
        },
        errors: [],
        importedAt: '2024-01-01T00:00:00.000Z',
      }

      vi.mocked(parseJSON).mockReturnValue(parsedData)
      vi.mocked(validateImportOptions).mockReturnValue({ valid: true, errors: [] })
      vi.mocked(importData).mockResolvedValue(importResult)

      const request = new NextRequest('http://localhost:3000/api/data/import', {
        method: 'POST',
        body: JSON.stringify({
          format: 'json',
          mode: 'upsert',
          batchSize: 50,
          data: parsedData,
        }),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(importData).toHaveBeenCalledWith(
        parsedData,
        expect.objectContaining({ batchSize: 50 })
      )
    })
  })
})
