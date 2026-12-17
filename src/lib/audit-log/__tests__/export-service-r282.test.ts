/**
 * R282-A 回归测试 —— 审计日志导出服务 Bug 修复
 *
 * 覆盖 R282 任务书「任务 A」中逐条验证过的缺陷：
 *  1. CSV 公式注入（OWASP CSV Injection）
 *  2. 输出路径未收敛（路径穿越）
 *  3. CSV 解析丢行（引号内含换行）
 *  4. 重复检测语义（批内重复 + 跨批重复）
 *  5. skipInvalid 计数与 errors 抑制一致性
 *  6. 附带：压缩导出返回路径错误、xlsx+compress 崩溃、JSON 解析失败不计 failed
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { AuditExportService } from '@/lib/audit-log/export-service'
import { AuditSignatureHandler } from '@/lib/audit-log/signature-handler'
import type { AuditEvent, AuditLogStorage } from '@/lib/audit-log/types'

const SECRET = 'r282-export-signing-key'

function createEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'evt-1',
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    level: 'info',
    category: 'user',
    action: 'create',
    status: 'success',
    severity: 'low',
    message: 'Test event',
    ...overrides,
  } as AuditEvent
}

function createStorage(overrides: Partial<AuditLogStorage> = {}): AuditLogStorage {
  return {
    query: vi.fn().mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 10 }),
    write: vi.fn().mockResolvedValue(undefined),
    writeBatch: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn().mockResolvedValue(null),
    delete: vi.fn().mockResolvedValue(undefined),
    cleanup: vi.fn().mockResolvedValue(0),
    ...overrides,
  } as unknown as AuditLogStorage
}

function storageWithEvents(events: AuditEvent[]): AuditLogStorage {
  return createStorage({
    query: vi.fn().mockResolvedValue({
      data: events,
      total: events.length,
      page: 1,
      pageSize: 10,
    }),
  } as unknown as Partial<AuditLogStorage>)
}

describe('R282-A AuditExportService 回归', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-export-r282-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  // ---------------------------------------------------------------------
  // 1. CSV 公式注入
  // ---------------------------------------------------------------------
  describe('CSV 公式注入防护', () => {
    it('以 = + - @ 开头的字段应被加前缀中和', async () => {
      const storage = storageWithEvents([
        createEvent({
          message: '=cmd|calc',
          user: {
            userId: 'u1',
            username: '@SUM(1)',
            email: '+1-1',
            sessionId: '-2+3',
          } as unknown as AuditEvent['user'],
        }),
      ])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'inject.csv')

      await service.export({
        format: 'csv',
        outputPath,
        includeSensitive: true,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      const content = await fs.readFile(outputPath, 'utf8')
      const line = content.split('\n')[1]!

      // 危险字符后必须紧跟单引号前缀
      expect(line).toContain("'=cmd|calc")
      expect(line).toContain("'@SUM(1)")
      expect(line).toContain("'+1-1")
      expect(line).toContain("'-2+3")
      // 不应出现裸露的公式起始
      expect(line).not.toMatch(/(^|,)=/)
      expect(line).not.toMatch(/(^|,)@/)
    })

    it('普通值不应被加前缀', async () => {
      const storage = storageWithEvents([
        createEvent({ message: 'normal message', user: { userId: 'u2', username: 'alice', email: 'a@b.com', sessionId: 's1' } as unknown as AuditEvent['user'] }),
      ])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'safe.csv')

      await service.export({
        format: 'csv',
        outputPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      const content = await fs.readFile(outputPath, 'utf8')
      expect(content).toContain('normal message')
      expect(content).not.toContain("'normal")
    })

    it('含逗号/引号的字段应按 RFC4180 转义（修复列错位）', async () => {
      const storage = storageWithEvents([
        createEvent({
          resource: { type: 'a,b', id: 'x', name: 'q"z' } as unknown as AuditEvent['resource'],
        }),
      ])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'comma.csv')

      await service.export({
        format: 'csv',
        outputPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      const content = await fs.readFile(outputPath, 'utf8')
      expect(content).toContain('"a,b"')
      expect(content).toContain('"q""z"')
    })
  })

  // ---------------------------------------------------------------------
  // 2. 输出路径未收敛
  // ---------------------------------------------------------------------
  describe('输出路径收敛（防路径穿越）', () => {
    it('含 .. 的 outputPath 应被拒绝', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)

      await expect(
        service.export({
          format: 'json',
          outputPath: `${tmpDir}/../escaped-r282.json`,
          filter: {},
          timeRange: { start: new Date(0), end: new Date() },
        })
      ).rejects.toThrow(/path traversal/i)

      // 不应落地到父目录
      await expect(
        fs.access(path.join(path.dirname(tmpDir), 'escaped-r282.json'))
      ).rejects.toBeTruthy()
    })

    it('相对路径穿越写法应被拒绝', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)

      await expect(
        service.export({
          format: 'json',
          outputPath: '../../etc/evil.json',
          filter: {},
          timeRange: { start: new Date(0), end: new Date() },
        })
      ).rejects.toThrow(/path traversal/i)
    })

    it('含 NUL 字节的 outputPath 应被拒绝', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)

      await expect(
        service.export({
          format: 'json',
          outputPath: `${tmpDir}/evil\0.json`,
          filter: {},
          timeRange: { start: new Date(0), end: new Date() },
        })
      ).rejects.toThrow(/NUL/i)
    })

    it('指定 exportBaseDir 时，越界路径应被拒绝', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage, undefined, tmpDir)

      await expect(
        service.export({
          format: 'json',
          outputPath: path.join(path.dirname(tmpDir), 'outside.json'),
          filter: {},
          timeRange: { start: new Date(0), end: new Date() },
        })
      ).rejects.toThrow(/must be inside/i)

      // 目录内的合法路径应放行
      const okPath = path.join(tmpDir, 'inside.json')
      const result = await service.export({
        format: 'json',
        outputPath: okPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })
      expect(result).toBe(okPath)
      await fs.access(okPath)
    })

    it('合法路径仍可正常导出（向后兼容）', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'ok.json')

      const result = await service.export({
        format: 'json',
        outputPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      expect(result).toBe(outputPath)
      await fs.access(outputPath)
    })
  })

  // ---------------------------------------------------------------------
  // 3. CSV 解析丢行
  // ---------------------------------------------------------------------
  describe('CSV 解析：引号内含换行', () => {
    const csvWithMultiline = [
      'ID,Timestamp,Level,Category,Action,Status,Severity,Message',
      'evt-1,2026-01-01T00:00:00.000Z,info,user,create,success,low,"line1',
      'line2"',
    ].join('\n')

    it('多行字段应被解析为单个事件，且不算失败', async () => {
      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'multi.csv')
      await fs.writeFile(inputPath, csvWithMultiline, 'utf8')

      const result = await service.import(inputPath, 'csv')

      expect(result.imported).toBe(1)
      expect(result.failed).toBe(0)
      expect(result.errors).toHaveLength(0)

      const written = (storage.writeBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as AuditEvent[]
      expect(written).toHaveLength(1)
      expect(written[0]!.message).toBe('line1\nline2')
    })

    it('导出后再导入应能还原多行 message（往返一致）', async () => {
      const storage = storageWithEvents([
        createEvent({ message: 'first\nsecond' }),
      ])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'rt.csv')
      await service.export({
        format: 'csv',
        outputPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      const importStorage = createStorage()
      const importService = new AuditExportService(importStorage)
      const result = await importService.import(outputPath, 'csv')

      expect(result.imported).toBe(1)
      expect(result.failed).toBe(0)
      const written = (importStorage.writeBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as AuditEvent[]
      expect(written[0]!.message).toBe('first\nsecond')
    })

    it('多条记录中仅一条含换行时，其余记录不应错位', async () => {
      const csv = [
        'ID,Timestamp,Level,Category,Action,Status,Severity,Message',
        'evt-a,2026-01-01T00:00:00.000Z,info,user,create,success,low,"multi',
        'line"',
        'evt-b,2026-01-02T00:00:00.000Z,warn,system,delete,success,high,plain',
      ].join('\n')

      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'multi2.csv')
      await fs.writeFile(inputPath, csv, 'utf8')

      const result = await service.import(inputPath, 'csv')

      expect(result.imported).toBe(2)
      expect(result.failed).toBe(0)
      const written = (storage.writeBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as AuditEvent[]
      expect(written.map((e) => e.id)).toEqual(['evt-a', 'evt-b'])
      expect(written[0]!.message).toBe('multi\nline')
      expect(written[1]!.message).toBe('plain')
    })
  })

  // ---------------------------------------------------------------------
  // 4. 重复检测语义
  // ---------------------------------------------------------------------
  describe('重复检测', () => {
    it('同一文件内的重复 ID 应被去重（只写一条，其余计 skipped）', async () => {
      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'dup.json')
      await fs.writeFile(inputPath, JSON.stringify([createEvent({ id: 'dup' }), createEvent({ id: 'dup' })]), 'utf8')

      const result = await service.import(inputPath, 'json')

      expect(result.imported).toBe(1)
      expect(result.skipped).toBe(1)
      expect(result.failed).toBe(0)

      const written = (storage.writeBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as AuditEvent[]
      expect(written).toHaveLength(1)
      expect(written[0]!.id).toBe('dup')
    })

    it('存储中已存在的 ID 应被跳过且不写入', async () => {
      const storage = createStorage({
        getById: vi.fn().mockResolvedValue(createEvent({ id: 'exists' })),
      } as unknown as Partial<AuditLogStorage>)
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'exists.json')
      await fs.writeFile(inputPath, JSON.stringify([createEvent({ id: 'exists' })]), 'utf8')

      const result = await service.import(inputPath, 'json')

      expect(result.imported).toBe(0)
      expect(result.skipped).toBe(1)
      expect(storage.writeBatch).not.toHaveBeenCalled()
    })

    it('overwrite=true 时不去重', async () => {
      const storage = createStorage({
        getById: vi.fn().mockResolvedValue(createEvent({ id: 'exists' })),
      } as unknown as Partial<AuditLogStorage>)
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'ow.json')
      await fs.writeFile(inputPath, JSON.stringify([createEvent({ id: 'exists' })]), 'utf8')

      const result = await service.import(inputPath, 'json', { overwrite: true })

      expect(result.imported).toBe(1)
      expect(result.skipped).toBe(0)
      expect(storage.writeBatch).toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------
  // 5. skipInvalid 计数 / errors 抑制一致性
  // ---------------------------------------------------------------------
  describe('skipInvalid 与 failed 计数', () => {
    it('skipInvalid=true 时失败计数正确但抑制错误明细', async () => {
      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'bad.json')
      await fs.writeFile(inputPath, JSON.stringify([{ id: 'bad' }]), 'utf8')

      const result = await service.import(inputPath, 'json', { skipInvalid: true })

      expect(result.failed).toBe(1)
      expect(result.imported).toBe(0)
      expect(result.errors).toHaveLength(0)
    })

    it('skipInvalid=false 时失败计数与错误明细一致', async () => {
      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'bad2.json')
      await fs.writeFile(inputPath, JSON.stringify([{ id: 'bad' }]), 'utf8')

      const result = await service.import(inputPath, 'json', { skipInvalid: false })

      expect(result.failed).toBe(1)
      expect(result.errors?.length).toBe(1)
    })

    it('签名校验失败的事件应计入 failed 且不写入', async () => {
      const handler = new AuditSignatureHandler(true, SECRET)
      const storage = createStorage()
      const service = new AuditExportService(storage, handler)

      const signed = handler.sign(createEvent({ id: 'signed' }))
      signed.message = 'Tampered'
      const inputPath = path.join(tmpDir, 'sig.json')
      await fs.writeFile(inputPath, JSON.stringify([signed]), 'utf8')

      const result = await service.import(inputPath, 'json', { verifySignature: true })

      expect(result.failed).toBe(1)
      expect(result.imported).toBe(0)
      expect(result.errors?.[0]?.error).toContain('Signature verification failed')
      expect(storage.writeBatch).not.toHaveBeenCalled()
    })

    it('skipInvalid=true 时签名失败也应抑制错误明细但保留 failed', async () => {
      const handler = new AuditSignatureHandler(true, SECRET)
      const storage = createStorage()
      const service = new AuditExportService(storage, handler)

      const signed = handler.sign(createEvent({ id: 'signed2' }))
      signed.message = 'Tampered2'
      const inputPath = path.join(tmpDir, 'sig2.json')
      await fs.writeFile(inputPath, JSON.stringify([signed]), 'utf8')

      const result = await service.import(inputPath, 'json', { verifySignature: true, skipInvalid: true })

      expect(result.failed).toBe(1)
      expect(result.imported).toBe(0)
      expect(result.errors).toHaveLength(0)
      expect(storage.writeBatch).not.toHaveBeenCalled()
    })

    it('JSON 完全无法解析时应计入 failed', async () => {
      const storage = createStorage()
      const service = new AuditExportService(storage)
      const inputPath = path.join(tmpDir, 'broken.json')
      await fs.writeFile(inputPath, '{not json', 'utf8')

      const result = await service.import(inputPath, 'json')

      expect(result.imported).toBe(0)
      expect(result.failed).toBe(1)
      expect(result.errors?.length).toBe(1)
    })
  })

  // ---------------------------------------------------------------------
  // 6. 附带修复：压缩/xlsx 导出
  // ---------------------------------------------------------------------
  describe('压缩与 xlsx 导出', () => {
    it('compress=true 时返回的路径应是真实存在的 .gz 文件', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'z.json')

      const result = await service.export({
        format: 'json',
        outputPath,
        compress: true,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      expect(result).toBe(`${outputPath}.gz`)
      await fs.access(result)
    })

    it('xlsx + compress 不应因 rename 不存在的 .csv 而崩溃', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'x.xlsx')

      const result = await service.export({
        format: 'xlsx',
        outputPath,
        compress: true,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      expect(result).toBe(outputPath)
      await fs.access(outputPath)
    })

    it('xlsx 不压缩时仍可导出', async () => {
      const storage = storageWithEvents([createEvent()])
      const service = new AuditExportService(storage)
      const outputPath = path.join(tmpDir, 'x2.xlsx')

      const result = await service.export({
        format: 'xlsx',
        outputPath,
        filter: {},
        timeRange: { start: new Date(0), end: new Date() },
      })

      expect(result).toBe(outputPath)
      await fs.access(outputPath)
    })
  })
})
