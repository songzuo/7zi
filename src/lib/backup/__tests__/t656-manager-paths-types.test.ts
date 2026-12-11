/**
 * T656: BackupManager / paths / zod schemas / barrel exports 覆盖补齐
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import path from 'path'
import { BackupManager } from '../manager'
import {
  getBackupDir,
  getExportDir,
  BACKUP_FILE_PATTERN,
  METADATA_FILE_SUFFIX,
  metadataFilenameFor,
  backupIdFromFilename,
} from '../paths'
import {
  BackupConfigSchema,
  RestoreOptionsSchema,
  ExportOptionsSchema,
  BackupFrequency,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  ExportFormat,
} from '../types'
import * as backupIndex from '../index'
import { setupIsolatedDirs, IsolatedDirs } from './helpers'

describe('T656 paths', () => {
  const prevB = process.env.BACKUP_DIR
  const prevE = process.env.EXPORT_DIR
  afterEach(() => {
    if (prevB === undefined) delete process.env.BACKUP_DIR; else process.env.BACKUP_DIR = prevB
    if (prevE === undefined) delete process.env.EXPORT_DIR; else process.env.EXPORT_DIR = prevE
  })

  it('env override is honoured verbatim', () => {
    process.env.BACKUP_DIR = '/tmp/custom-backups'
    process.env.EXPORT_DIR = '/tmp/custom-exports'
    expect(getBackupDir()).toBe('/tmp/custom-backups')
    expect(getExportDir()).toBe('/tmp/custom-exports')
  })

  it('empty-string env falls back to cwd defaults', () => {
    process.env.BACKUP_DIR = ''
    process.env.EXPORT_DIR = ''
    expect(getBackupDir()).toBe(path.join(process.cwd(), 'backups'))
    expect(getExportDir()).toBe(path.join(process.cwd(), 'exports'))
  })

  it('unset env falls back to cwd defaults', () => {
    delete process.env.BACKUP_DIR
    delete process.env.EXPORT_DIR
    expect(getBackupDir()).toBe(path.join(process.cwd(), 'backups'))
    expect(getExportDir()).toBe(path.join(process.cwd(), 'exports'))
  })

  it('metadataFilenameFor strips .json/.gz/.br then adds suffix', () => {
    expect(metadataFilenameFor('a-b.json')).toBe(`a-b${METADATA_FILE_SUFFIX}`)
    expect(metadataFilenameFor('a-b.json.gz')).toBe(`a-b${METADATA_FILE_SUFFIX}`)
    expect(metadataFilenameFor('a-b.json.br')).toBe(`a-b${METADATA_FILE_SUFFIX}`)
  })

  it('backupIdFromFilename strips all recognised extensions', () => {
    expect(backupIdFromFilename('x.json')).toBe('x')
    expect(backupIdFromFilename('x.json.gz')).toBe('x')
    expect(backupIdFromFilename('x.json.br')).toBe('x')
    expect(backupIdFromFilename('x.txt')).toBe('x.txt')
  })

  it('BACKUP_FILE_PATTERN matches only backup-like names', () => {
    expect(BACKUP_FILE_PATTERN.test('b.json')).toBe(true)
    expect(BACKUP_FILE_PATTERN.test('b.json.gz')).toBe(true)
    expect(BACKUP_FILE_PATTERN.test('b.json.br')).toBe(true)
    expect(BACKUP_FILE_PATTERN.test('b.json.zip')).toBe(false)
    expect(BACKUP_FILE_PATTERN.test('b.txt')).toBe(false)
    // metadata sidecar itself matches .json (documented behaviour relied on by listBackups filtering elsewhere)
    expect(BACKUP_FILE_PATTERN.test('b.metadata.json')).toBe(true)
  })
})

describe('T656 backup zod schemas', () => {
  const validConfig = {
    name: 'nightly', frequency: BackupFrequency.DAILY, retentionDays: 30,
    compression: CompressionAlgorithm.GZIP, encryption: EncryptionAlgorithm.NONE,
    enabled: true, notificationEnabled: false,
  }

  it('BackupConfigSchema accepts a valid config and optional fields', () => {
    const r = BackupConfigSchema.safeParse({ ...validConfig, tables: ['users'], encryptionKey: 'k', schedule: '0 3 * * *' })
    expect(r.success).toBe(true)
  })

  it('BackupConfigSchema rejects empty name, retention 0, non-int and >3650', () => {
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: '' }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 0 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 1.5 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 3651 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: 'x'.repeat(101) }).success).toBe(false)
  })

  it('BackupConfigSchema rejects invalid enum values and missing enabled', () => {
    expect(BackupConfigSchema.safeParse({ ...validConfig, frequency: 'hourly' }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, compression: 'zip' }).success).toBe(false)
    const { enabled, ...rest } = validConfig as any
    expect(BackupConfigSchema.safeParse(rest).success).toBe(false)
  })

  it('RestoreOptionsSchema defaults all booleans to false', () => {
    const r = RestoreOptionsSchema.parse({ backupId: 'b1' })
    expect(r).toEqual({ backupId: 'b1', truncateTables: false, skipErrors: false, dryRun: false })
  })

  it('RestoreOptionsSchema preserves explicit true flags', () => {
    const r = RestoreOptionsSchema.parse({ backupId: 'b1', truncateTables: true, dryRun: true })
    expect(r.truncateTables).toBe(true)
    expect(r.dryRun).toBe(true)
    expect(r.skipErrors).toBe(false)
  })

  it('ExportOptionsSchema defaults includeMetadata=true, compress=false', () => {
    const r = ExportOptionsSchema.parse({ format: ExportFormat.JSON })
    expect(r.includeMetadata).toBe(true)
    expect(r.compress).toBe(false)
  })

  it('ExportOptionsSchema rejects unknown format; accepts encryption block', () => {
    expect(ExportOptionsSchema.safeParse({ format: 'xml' }).success).toBe(false)
    const ok = ExportOptionsSchema.parse({ format: ExportFormat.CSV, encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'p' } })
    expect(ok.encryption?.key).toBe('p')
  })
})

describe('T656 BackupManager facade', () => {
  let dirs: IsolatedDirs
  const scheduleCfg = (name: string, frequency: BackupFrequency) => ({
    name, frequency, retentionDays: 7, compression: CompressionAlgorithm.NONE,
    encryption: EncryptionAlgorithm.NONE, enabled: true, notificationEnabled: false,
  })

  beforeEach(async () => { dirs = await setupIsolatedDirs('t656-manager') })
  afterEach(async () => { await dirs.cleanup() })

  it('quickBackup creates a retrievable gzip backup; statistics count it', async () => {
    const meta = await BackupManager.quickBackup('user-1')
    expect(meta.id).toBeTruthy()
    expect(meta.compression).toBe(CompressionAlgorithm.GZIP)
    const fetched = await BackupManager.getBackup(meta.id)
    expect(fetched?.metadata.id).toBe(meta.id)
    const stats = await BackupManager.getStatistics()
    expect(stats.totalBackups).toBe(1)
    expect(stats.totalRecords).toBeGreaterThanOrEqual(0)
    expect((await BackupManager.listBackups()).map(b => b.id)).toContain(meta.id)
  })

  it('createBackup defaults to no compression/encryption', async () => {
    const meta = await BackupManager.createBackup()
    expect(meta.compression).toBe(CompressionAlgorithm.NONE)
    expect(meta.encryption).toBe(EncryptionAlgorithm.NONE)
  })

  it('deleteBackup removes it once, second delete is false; getBackup then null', async () => {
    const meta = await BackupManager.createBackup({ userId: 'u' })
    expect(await BackupManager.deleteBackup(meta.id)).toBe(true)
    expect(await BackupManager.deleteBackup(meta.id)).toBe(false)
    expect(await BackupManager.getBackup(meta.id)).toBeNull()
  })

  it('compress/decompress and encrypt/decrypt delegate correctly', async () => {
    const gz = await BackupManager.compress('hello world '.repeat(20), CompressionAlgorithm.GZIP)
    expect(await BackupManager.decompress(gz, CompressionAlgorithm.GZIP)).toBe('hello world '.repeat(20))
    const enc = await BackupManager.encrypt('secret-data', EncryptionAlgorithm.AES256GCM, 'pw')
    expect(enc).not.toContain('secret-data')
    expect(await BackupManager.decrypt(enc, EncryptionAlgorithm.AES256GCM, 'pw')).toBe('secret-data')
    const none = await BackupManager.encrypt('plain', EncryptionAlgorithm.NONE, 'ignored')
    expect(none).toBe('plain')
  })

  it('generateKey delegates to a 64-hex-char key', () => {
    const k = BackupManager.generateKey()
    expect(k).toMatch(/^[0-9a-f]{64}$/)
    expect(BackupManager.generateKey()).not.toBe(k)
  })

  it('schedule lifecycle: create/list/summary/update/cancel/trigger/getJobs', async () => {
    const daily = await BackupManager.createSchedule(scheduleCfg('d', BackupFrequency.DAILY))
    await BackupManager.createSchedule(scheduleCfg('w', BackupFrequency.WEEKLY))
    await BackupManager.createSchedule(scheduleCfg('m', BackupFrequency.MONTHLY))
    await BackupManager.createSchedule(scheduleCfg('man', BackupFrequency.MANUAL))
    expect((await BackupManager.listSchedules()).length).toBe(4)
    expect(await BackupManager.getScheduleSummary()).toEqual({ daily: 1, weekly: 1, monthly: 1, manual: 1 })

    const updated = await BackupManager.updateSchedule(daily.id, { name: 'renamed', retentionDays: 99 })
    expect(updated?.name).toBe('renamed')
    expect(updated?.retentionDays).toBe(99)

    const job = await BackupManager.triggerBackup(daily.id)
    expect(job).not.toBeNull()
    expect(job!.configId).toBe(daily.id)
    const jobs = await BackupManager.getJobs(10)
    expect(jobs.some(j => j.id === job!.id)).toBe(true)

    expect(await BackupManager.cancelSchedule(daily.id)).toBe(true)
    expect((await BackupManager.listSchedules()).some(s => s.id === daily.id)).toBe(false)
  })

  it('getHealthStatus: warning with enabled schedule but no backups, healthy after backup', async () => {
    await BackupManager.createSchedule(scheduleCfg('d', BackupFrequency.DAILY))
    const warn = await BackupManager.getHealthStatus()
    expect(warn.status).toBe('warning')
    expect(warn.schedules).toEqual({ total: 1, enabled: 1, disabled: 0 })
    await BackupManager.quickBackup()
    const ok = await BackupManager.getHealthStatus()
    expect(ok.status).toBe('healthy')
    expect(ok.backups.totalBackups).toBe(1)
  })

  it('exportData rejects unsupported SQL format; importData returns UNSUPPORTED_FORMAT', async () => {
    await expect(BackupManager.exportData({ format: ExportFormat.SQL })).rejects.toThrow(/Unsupported export format/)
    const res = await BackupManager.importData('whatever.sql', { format: ExportFormat.SQL })
    expect(res.success).toBe(false)
    expect(res.error).toBe('UNSUPPORTED_FORMAT')
  })

  it('export/list/deleteExport round-trip via JSON format', async () => {
    const exp = await BackupManager.exportData({ format: ExportFormat.JSON })
    expect(exp.filename).toBeTruthy()
    const list = await BackupManager.listExports()
    expect(list.some(e => e.filename === exp.filename)).toBe(true)
    expect(await BackupManager.deleteExport(exp.filename)).toBe(true)
    expect(await BackupManager.deleteExport(exp.filename)).toBe(false)
  })

  it('quickRestore on missing backup reports failure rather than throwing', async () => {
    const res = await BackupManager.quickRestore('definitely-missing-id')
    expect(res.success).toBe(false)
  })

  it('runScheduledBackups with no due schedules returns array (possibly empty)', async () => {
    const jobs = await BackupManager.runScheduledBackups()
    expect(Array.isArray(jobs)).toBe(true)
  })
})

describe('T656 backup barrel exports', () => {
  it('re-exports core functions', () => {
    for (const k of ['createBackup', 'listBackups', 'getBackup', 'deleteBackup', 'restoreBackup',
      'scheduleBackup', 'getScheduledBackups', 'cancelScheduledBackup', 'runScheduledBackups',
      'exportData', 'importData', 'exportToCSV', 'importFromCSV', 'compressBackup', 'decompressBackup',
      'encryptBackup', 'decryptBackup', 'BackupManager'] as const) {
      expect((backupIndex as any)[k]).toBeTypeOf(k === 'BackupManager' ? 'function' : 'function')
    }
    expect(backupIndex.BackupManager).toBe(BackupManager)
  })
})
