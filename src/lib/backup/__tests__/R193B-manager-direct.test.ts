/**
 * R193-B: `src/lib/backup/manager.ts`（BackupManager 门面）的直接公开行为覆盖。
 *
 * 与 `t656-manager-paths-types.test.ts` 的区别：t656 只"顺带"碰了几个方法，
 * 这里对 BackupManager 的**每一个 public 静态方法**给出成功用例 + 每个错误分支
 * （错误分支用 `rejects.toThrow(<具体消息>)` / 返回值里的具体 error 码断言）。
 *
 * 隔离与确定性：
 *   - 备份/导出目录指向 `os.tmpdir()` 下的临时目录（helpers.setupIsolatedDirs），
 *     绝不写真实仓库路径；
 *   - 数据库用 `vi.mock('@/lib/db')` 注入语义化 fake（表名 + 行数据固定），
 *     不连真实 SQLite；
 *   - 时间用 `vi.useFakeTimers({ toFake: ['Date'] })` 固定，只冻结 Date，
 *     定时器仍是真实的（scrypt / zlib 不受影响）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import path from 'path'

// ---------------------------------------------------------------------------
// DB fake：必须在 import manager 之前声明（vi.mock 会被提升）
// ---------------------------------------------------------------------------
const dbState = vi.hoisted(() => ({
  execCalls: [] as Array<{ sql: string; params: unknown[] }>,
  reset: () => {
    dbState.execCalls.length = 0
  },
}))

vi.mock('@/lib/db', () => {
  const fakeDb = {
    query: (sql: string): unknown[] => {
      if (sql.includes('sqlite_master')) {
        return [{ name: 'users' }, { name: 'tasks' }]
      }
      if (sql.includes('FROM users')) {
        return [
          { id: 1, name: 'alice' },
          { id: 2, name: 'bob' },
        ]
      }
      if (sql.includes('FROM tasks')) {
        return [{ id: 10, title: 'first task' }]
      }
      return []
    },
    exec: (sql: string, params: unknown[] = []) => {
      dbState.execCalls.push({ sql, params })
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
    getDatabaseSize: () => ({
      pageSize: 4096,
      pageCount: 2,
      freePages: 0,
      sizeInBytes: 8192,
      sizeInMB: 8192 / (1024 * 1024),
    }),
    db: fakeDb,
  }
})

import { BackupManager } from '../manager'
import {
  BackupFrequency,
  BackupStatus,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  ExportFormat,
} from '../types'
import { setupIsolatedDirs, IsolatedDirs } from './helpers'

const FIXED_NOW = new Date('2026-05-04T12:00:00.000Z')

/** 合法的 schedule 配置（缺 id，createSchedule 自己生成） */
function scheduleConfig(name: string, frequency: BackupFrequency) {
  return {
    name,
    frequency,
    retentionDays: 7,
    compression: CompressionAlgorithm.NONE,
    encryption: EncryptionAlgorithm.NONE,
    enabled: true,
    notificationEnabled: false,
  }
}

describe('R193B BackupManager: 备份生命周期', () => {
  let dirs: IsolatedDirs

  beforeEach(async () => {
    dirs = await setupIsolatedDirs('R193B-manager')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED_NOW)
    dbState.reset()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await dirs.cleanup()
  })

  describe('createBackup', () => {
    it('默认参数：明文、无压缩、无加密，文件名以 .json 结尾', async () => {
      const meta = await BackupManager.createBackup()
      expect(meta.id).toBeTruthy()
      expect(meta.filename).toBe(`${meta.id}.json`)
      expect(meta.compression).toBe(CompressionAlgorithm.NONE)
      expect(meta.encryption).toBe(EncryptionAlgorithm.NONE)
      expect(meta.status).toBe(BackupStatus.COMPLETED)
      expect(meta.checksum).toMatch(/^[0-9a-f]{64}$/)
      expect(meta.createdAt).toBe(FIXED_NOW.toISOString())
      expect(meta.sizeInBytes).toBeGreaterThan(0)
      expect(meta.tables).toEqual(['users', 'tasks'])
      expect(meta.recordCounts).toEqual({ users: 2, tasks: 1 })
    })

    it('GZIP 压缩：文件名后缀 .json.gz 且压缩算法被记录', async () => {
      const meta = await BackupManager.createBackup({ compression: CompressionAlgorithm.GZIP })
      expect(meta.filename).toBe(`${meta.id}.json.gz`)
      expect(meta.compression).toBe(CompressionAlgorithm.GZIP)
    })

    it('BROTLI 压缩：文件名后缀 .json.br', async () => {
      const meta = await BackupManager.createBackup({ compression: CompressionAlgorithm.BROTLI })
      expect(meta.filename).toBe(`${meta.id}.json.br`)
    })

    it('显式 tables 只导出指定表', async () => {
      const meta = await BackupManager.createBackup({ tables: ['users'] })
      expect(meta.tables).toEqual(['users'])
      expect(meta.recordCounts).toEqual({ users: 2 })
    })

    it('加密：元数据记录算法，但备份体不可直接读出明文', async () => {
      const meta = await BackupManager.createBackup({
        encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'pw' },
      })
      expect(meta.encryption).toBe(EncryptionAlgorithm.AES256GCM)
      const raw = await fs.readFile(path.join(dirs.backupDir, meta.filename), 'utf-8')
      expect(raw).not.toContain('alice')
    })

    it('每次调用生成不同的 id（幂等边界：互不影响）', async () => {
      const a = await BackupManager.createBackup()
      const b = await BackupManager.createBackup()
      expect(a.id).not.toBe(b.id)
      expect((await BackupManager.listBackups()).length).toBe(2)
    })
  })

  describe('listBackups / getBackup', () => {
    it('listBackups 排除辅助文件与 .metadata.json 侧车文件', async () => {
      await BackupManager.createBackup()
      await fs.writeFile(path.join(dirs.backupDir, 'events.json'), '[]', 'utf-8')
      await fs.writeFile(path.join(dirs.backupDir, 'jobs.json'), '[]', 'utf-8')
      await fs.writeFile(path.join(dirs.backupDir, 'schedules.json'), '[]', 'utf-8')
      await fs.writeFile(path.join(dirs.backupDir, 'ghost.metadata.json'), '{}', 'utf-8')

      const list = await BackupManager.listBackups()
      expect(list).toHaveLength(1)
      expect(list[0].filename).toMatch(/\.json$/)
    })

    it('getBackup 返回 metadata 与载荷体（含表数据与系统信息）', async () => {
      const meta = await BackupManager.createBackup()
      const fetched = await BackupManager.getBackup(meta.id)
      expect(fetched).not.toBeNull()
      expect(fetched?.metadata.id).toBe(meta.id)
      expect(fetched?.data.data.users).toHaveLength(2)
      expect(fetched?.data._system).toBeDefined()
    })

    it('getBackup 对不存在的 id 返回 null（不抛错）', async () => {
      await expect(BackupManager.getBackup('does-not-exist')).resolves.toBeNull()
    })

    it('getBackup 对加密备份返回 null（当前实现不支持带密钥读取，锁定现状）', async () => {
      const meta = await BackupManager.createBackup({
        encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'pw' },
      })
      await expect(BackupManager.getBackup(meta.id)).resolves.toBeNull()
    })
  })

  describe('deleteBackup', () => {
    it('删除后列表不再包含它，重复删除返回 false（幂等）', async () => {
      const meta = await BackupManager.createBackup()
      expect(await BackupManager.deleteBackup(meta.id)).toBe(true)
      expect(await BackupManager.deleteBackup(meta.id)).toBe(false)
      expect((await BackupManager.listBackups()).map(b => b.id)).not.toContain(meta.id)
    })

    it('删除不存在的 id 返回 false', async () => {
      await expect(BackupManager.deleteBackup('nope')).resolves.toBe(false)
    })
  })

  describe('restoreBackup', () => {
    it('正常恢复：返回成功消息并向 DB 写入记录', async () => {
      const meta = await BackupManager.createBackup()
      const result = await BackupManager.restoreBackup({ backupId: meta.id })
      expect(result.success).toBe(true)
      expect(result.message).toBe('Backup restored successfully')
      expect(dbState.execCalls.some(c => c.sql.startsWith('INSERT INTO users'))).toBe(true)
    })

    it('dryRun：只校验不写库', async () => {
      const meta = await BackupManager.createBackup()
      const result = await BackupManager.restoreBackup({ backupId: meta.id, dryRun: true })
      expect(result.success).toBe(true)
      expect(result.message).toBe('Dry run: Would restore backup')
      expect(dbState.execCalls.length).toBe(0)
    })

    it('truncateTables：先 DELETE 再 INSERT', async () => {
      const meta = await BackupManager.createBackup()
      await BackupManager.restoreBackup({ backupId: meta.id, truncateTables: true })
      const deletes = dbState.execCalls.filter(c => c.sql.startsWith('DELETE FROM'))
      expect(deletes.length).toBe(2)
    })

    it('备份不存在：返回 BACKUP_NOT_FOUND', async () => {
      const result = await BackupManager.restoreBackup({ backupId: 'missing-id' })
      expect(result.success).toBe(false)
      expect(result.message).toBe('Backup not found')
      expect(result.error).toBe('BACKUP_NOT_FOUND')
    })

    it('加密备份缺密钥：返回 ENCRYPTED_BACKUP_NO_KEY', async () => {
      const meta = await BackupManager.createBackup({
        encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'pw' },
      })
      const result = await BackupManager.restoreBackup({ backupId: meta.id })
      expect(result.success).toBe(false)
      expect(result.message).toBe('Backup is encrypted but no decryption key provided')
      expect(result.error).toBe('ENCRYPTED_BACKUP_NO_KEY')
    })

    it('加密备份带正确密钥：恢复成功', async () => {
      const meta = await BackupManager.createBackup({
        encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'pw' },
      })
      const result = await BackupManager.restoreBackup({ backupId: meta.id, encryptionKey: 'pw' })
      expect(result.success).toBe(true)
    })

    it('归档损坏（非法 JSON）：返回 BACKUP_CORRUPTED', async () => {
      await fs.writeFile(path.join(dirs.backupDir, 'corrupt-1.json'), '{not-json', 'utf-8')
      const result = await BackupManager.restoreBackup({ backupId: 'corrupt-1' })
      expect(result.success).toBe(false)
      expect(result.message).toBe('Backup archive is corrupted or invalid')
      expect(result.error).toBe('BACKUP_CORRUPTED')
    })

    it('归档结构非法（缺 metadata.tables）：返回 BACKUP_CORRUPTED', async () => {
      await fs.writeFile(
        path.join(dirs.backupDir, 'corrupt-2.json'),
        JSON.stringify({ metadata: { id: 'corrupt-2' }, data: {} }),
        'utf-8'
      )
      const result = await BackupManager.restoreBackup({ backupId: 'corrupt-2' })
      expect(result.success).toBe(false)
      expect(result.error).toBe('BACKUP_CORRUPTED')
    })
  })

  describe('getStatistics', () => {
    it('无备份时返回全零统计', async () => {
      const stats = await BackupManager.getStatistics()
      expect(stats.totalBackups).toBe(0)
      expect(stats.totalSizeInBytes).toBe(0)
      expect(stats.totalRecords).toBe(0)
      expect(stats.averageBackupSize).toBe(0)
      expect(stats.oldestBackup).toBeUndefined()
      expect(stats.newestBackup).toBeUndefined()
    })

    it('有备份时统计条数、记录数与平均大小', async () => {
      await BackupManager.createBackup()
      await BackupManager.createBackup()
      const stats = await BackupManager.getStatistics()
      expect(stats.totalBackups).toBe(2)
      expect(stats.totalRecords).toBe(6)
      expect(stats.totalSizeInBytes).toBeGreaterThan(0)
      expect(stats.averageBackupSize).toBeCloseTo(stats.totalSizeInBytes / 2, 6)
      expect(stats.newestBackup?.id).toBeTruthy()
    })
  })

  describe('quickBackup / quickRestore', () => {
    it('quickBackup 使用 GZIP 压缩', async () => {
      const meta = await BackupManager.quickBackup('user-1')
      expect(meta.compression).toBe(CompressionAlgorithm.GZIP)
      expect(meta.filename).toMatch(/\.json\.gz$/)
    })

    it('quickRestore 对存在的备份成功', async () => {
      const meta = await BackupManager.quickBackup()
      const result = await BackupManager.quickRestore(meta.id)
      expect(result.success).toBe(true)
    })

    it('quickRestore 对缺失的备份返回失败而不抛错', async () => {
      const result = await BackupManager.quickRestore('missing')
      expect(result.success).toBe(false)
      expect(result.error).toBe('BACKUP_NOT_FOUND')
    })
  })
})

describe('R193B BackupManager: 计划任务（schedule）', () => {
  let dirs: IsolatedDirs

  beforeEach(async () => {
    dirs = await setupIsolatedDirs('R193B-manager-sched')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED_NOW)
    dbState.reset()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await dirs.cleanup()
  })

  it('createSchedule 生成 id 与 nextRunAt；listSchedules 能读回', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    expect(cfg.id).toBeTruthy()
    expect(cfg.nextRunAt).toBeTruthy()
    const list = await BackupManager.listSchedules()
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('daily')
  })

  it('MANUAL 频率的 nextRunAt 为空字符串', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('manual', BackupFrequency.MANUAL))
    expect(cfg.nextRunAt).toBe('')
  })

  it('重复 createSchedule 产生两条独立记录（不互相覆盖）', async () => {
    const a = await BackupManager.createSchedule(scheduleConfig('a', BackupFrequency.DAILY))
    const b = await BackupManager.createSchedule(scheduleConfig('b', BackupFrequency.DAILY))
    expect(a.id).not.toBe(b.id)
    expect(await BackupManager.listSchedules()).toHaveLength(2)
  })

  it('updateSchedule 更新字段并保留未传的字段', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    const updated = await BackupManager.updateSchedule(cfg.id, { name: 'renamed', retentionDays: 99 })
    expect(updated?.name).toBe('renamed')
    expect(updated?.retentionDays).toBe(99)
    expect(updated?.frequency).toBe(BackupFrequency.DAILY)
  })

  it('updateSchedule 显式传 nextRunAt 时不被吞掉', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    const target = '2026-05-04T12:30:00.000Z'
    const updated = await BackupManager.updateSchedule(cfg.id, { nextRunAt: target })
    expect(updated?.nextRunAt).toBe(target)
  })

  it('updateSchedule 对不存在的 id 返回 null', async () => {
    await expect(BackupManager.updateSchedule('nope', { name: 'x' })).resolves.toBeNull()
  })

  it('cancelSchedule 删除一次，重复取消返回 false（幂等）', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    expect(await BackupManager.cancelSchedule(cfg.id)).toBe(true)
    expect(await BackupManager.cancelSchedule(cfg.id)).toBe(false)
    expect(await BackupManager.listSchedules()).toHaveLength(0)
  })

  it('triggerBackup 对已存在的计划产生一个 job，getJobs 能查到', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    const job = await BackupManager.triggerBackup(cfg.id)
    expect(job).not.toBeNull()
    expect(job?.configId).toBe(cfg.id)
    expect(job?.status).toBe(BackupStatus.COMPLETED)
    const jobs = await BackupManager.getJobs(10)
    expect(jobs.some(j => j.id === job?.id)).toBe(true)
  })

  it('triggerBackup 对不存在的计划返回 null', async () => {
    await expect(BackupManager.triggerBackup('nope')).resolves.toBeNull()
  })

  it('getJobs 默认 limit=50；显式 limit 生效', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('daily', BackupFrequency.DAILY))
    await BackupManager.triggerBackup(cfg.id)
    await BackupManager.triggerBackup(cfg.id)
    expect(await BackupManager.getJobs()).toHaveLength(2)
    expect(await BackupManager.getJobs(1)).toHaveLength(1)
  })

  it('runScheduledBackups 只跑已到期且 enabled 的计划', async () => {
    const due = await BackupManager.createSchedule(scheduleConfig('due', BackupFrequency.DAILY))
    const notDue = await BackupManager.createSchedule(scheduleConfig('later', BackupFrequency.DAILY))
    await BackupManager.updateSchedule(due.id, { nextRunAt: '2026-05-04T11:00:00.000Z' })
    await BackupManager.updateSchedule(notDue.id, { nextRunAt: '2026-05-05T02:00:00.000Z' })

    const jobs = await BackupManager.runScheduledBackups()
    expect(jobs).toHaveLength(1)
    expect(jobs[0].configId).toBe(due.id)
  })

  it('runScheduledBackups 跳过 disabled 的计划', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('off', BackupFrequency.DAILY))
    await BackupManager.updateSchedule(cfg.id, {
      enabled: false,
      nextRunAt: '2026-05-04T11:00:00.000Z',
    })
    expect(await BackupManager.runScheduledBackups()).toHaveLength(0)
  })

  it('getScheduleSummary 按频率计数', async () => {
    await BackupManager.createSchedule(scheduleConfig('d', BackupFrequency.DAILY))
    await BackupManager.createSchedule(scheduleConfig('w', BackupFrequency.WEEKLY))
    await BackupManager.createSchedule(scheduleConfig('m', BackupFrequency.MONTHLY))
    await BackupManager.createSchedule(scheduleConfig('x', BackupFrequency.MANUAL))
    expect(await BackupManager.getScheduleSummary()).toEqual({
      daily: 1,
      weekly: 1,
      monthly: 1,
      manual: 1,
    })
  })
})

describe('R193B BackupManager: 导入导出', () => {
  let dirs: IsolatedDirs

  beforeEach(async () => {
    dirs = await setupIsolatedDirs('R193B-manager-export')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED_NOW)
    dbState.reset()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await dirs.cleanup()
  })

  it('exportData JSON：返回文件名/路径/大小，文件真实落盘', async () => {
    const result = await BackupManager.exportData({ format: ExportFormat.JSON })
    expect(result.filename).toMatch(/^export-.*\.json$/)
    expect(result.size).toBeGreaterThan(0)
    await expect(fs.stat(result.path)).resolves.toBeDefined()
  })

  it('exportData CSV：产出目录（含 manifest.json）', async () => {
    const result = await BackupManager.exportData({ format: ExportFormat.CSV })
    expect(result.path).toBeTruthy()
    const files = await fs.readdir(result.path)
    expect(files).toContain('manifest.json')
    expect(files).toContain('users.csv')
  })

  it('exportData 不支持的格式：抛出 Unsupported export format', async () => {
    await expect(BackupManager.exportData({ format: ExportFormat.SQL })).rejects.toThrow(
      'Unsupported export format: sql'
    )
  })

  it('listExports 能列出 JSON 与 CSV 导出', async () => {
    await BackupManager.exportData({ format: ExportFormat.JSON })
    await BackupManager.exportData({ format: ExportFormat.CSV })
    const list = await BackupManager.listExports()
    expect(list.length).toBeGreaterThanOrEqual(2)
    expect(list.some(e => e.format === 'json')).toBe(true)
    expect(list.some(e => e.format === 'csv')).toBe(true)
  })

  it('deleteExport 删除一次，重复删除返回 false（幂等）', async () => {
    const exp = await BackupManager.exportData({ format: ExportFormat.JSON })
    expect(await BackupManager.deleteExport(exp.filename)).toBe(true)
    expect(await BackupManager.deleteExport(exp.filename)).toBe(false)
  })

  it('deleteExport 对不存在的文件返回 false', async () => {
    await expect(BackupManager.deleteExport('missing.json')).resolves.toBe(false)
  })

  it('importData JSON：导入刚导出的文件', async () => {
    const exp = await BackupManager.exportData({ format: ExportFormat.JSON })
    const result = await BackupManager.importData(exp.filename, { format: ExportFormat.JSON })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(3)
  })

  it('importData JSON dryRun：报告条数但不写库', async () => {
    const exp = await BackupManager.exportData({ format: ExportFormat.JSON })
    dbState.reset()
    const result = await BackupManager.importData(exp.filename, {
      format: ExportFormat.JSON,
      dryRun: true,
    })
    expect(result.success).toBe(true)
    expect(result.importedRecords).toBe(3)
    expect(dbState.execCalls.length).toBe(0)
  })

  it('importData 文件不存在：返回失败且带 error', async () => {
    const result = await BackupManager.importData('no-such-file.json', { format: ExportFormat.JSON })
    expect(result.success).toBe(false)
    expect(result.error).toBeTruthy()
  })

  it('importData 不支持的格式：返回 UNSUPPORTED_FORMAT 而不是抛错', async () => {
    const result = await BackupManager.importData('whatever.sql', { format: ExportFormat.SQL })
    expect(result.success).toBe(false)
    expect(result.message).toBe('Unsupported import format: sql')
    expect(result.error).toBe('UNSUPPORTED_FORMAT')
  })

  it('importData CSV：导入刚导出的 CSV 目录', async () => {
    const exp = await BackupManager.exportData({ format: ExportFormat.CSV })
    const result = await BackupManager.importData(exp.filename, { format: ExportFormat.CSV })
    expect(result.success).toBe(true)
  })
})

describe('R193B BackupManager: 压缩/加密委托与健康状态', () => {
  let dirs: IsolatedDirs

  beforeEach(async () => {
    dirs = await setupIsolatedDirs('R193B-manager-misc')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED_NOW)
    dbState.reset()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await dirs.cleanup()
  })

  it('compress/decompress 往返一致（GZIP）', async () => {
    const payload = 'backup payload '.repeat(50)
    const compressed = await BackupManager.compress(payload, CompressionAlgorithm.GZIP)
    expect(compressed).not.toBe(payload)
    await expect(BackupManager.decompress(compressed, CompressionAlgorithm.GZIP)).resolves.toBe(payload)
  })

  it('compress/decompress 往返一致（BROTLI / DEFLATE）', async () => {
    for (const algorithm of [CompressionAlgorithm.BROTLI, CompressionAlgorithm.DEFLATE]) {
      const compressed = await BackupManager.compress('hello', algorithm)
      await expect(BackupManager.decompress(compressed, algorithm)).resolves.toBe('hello')
    }
  })

  it('NONE 算法时压缩/解压都是恒等', async () => {
    await expect(BackupManager.compress('abc', CompressionAlgorithm.NONE)).resolves.toBe('abc')
    await expect(BackupManager.decompress('abc', CompressionAlgorithm.NONE)).resolves.toBe('abc')
  })

  it('未知压缩算法：compress 抛 Compression failed: Unsupported compression algorithm', async () => {
    await expect(
      BackupManager.compress('abc', 'lzma' as unknown as CompressionAlgorithm)
    ).rejects.toThrow('Compression failed: Unsupported compression algorithm: lzma')
  })

  it('未知压缩算法：decompress 抛 Decompression failed: Unsupported compression algorithm', async () => {
    await expect(
      BackupManager.decompress('abc', 'lzma' as unknown as CompressionAlgorithm)
    ).rejects.toThrow('Decompression failed: Unsupported compression algorithm: lzma')
  })

  it('encrypt/decrypt 往返一致，且密文不含明文', async () => {
    const encrypted = await BackupManager.encrypt('secret', EncryptionAlgorithm.AES256GCM, 'pw')
    expect(encrypted).not.toContain('secret')
    await expect(BackupManager.decrypt(encrypted, EncryptionAlgorithm.AES256GCM, 'pw')).resolves.toBe(
      'secret'
    )
  })

  it('NONE 加密算法：密文即明文', async () => {
    await expect(BackupManager.encrypt('plain', EncryptionAlgorithm.NONE, 'pw')).resolves.toBe('plain')
  })

  it('未知加密算法：encrypt 抛 Encryption failed: Unsupported encryption algorithm', async () => {
    await expect(
      BackupManager.encrypt('secret', 'rot13' as unknown as EncryptionAlgorithm, 'pw')
    ).rejects.toThrow('Encryption failed: Unsupported encryption algorithm: rot13')
  })

  it('未知加密算法：decrypt 抛 Decryption failed: Unsupported encryption algorithm', async () => {
    await expect(
      BackupManager.decrypt('secret', 'rot13' as unknown as EncryptionAlgorithm, 'pw')
    ).rejects.toThrow('Decryption failed: Unsupported encryption algorithm: rot13')
  })

  it('generateKey 返回 64 位十六进制且每次不同', () => {
    const key = BackupManager.generateKey()
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(BackupManager.generateKey()).not.toBe(key)
  })

  it('getHealthStatus：无备份无计划时为 healthy', async () => {
    const health = await BackupManager.getHealthStatus()
    expect(health.status).toBe('healthy')
    expect(health.schedules).toEqual({ total: 0, enabled: 0, disabled: 0 })
  })

  it('getHealthStatus：有启用的计划但没有备份时为 warning', async () => {
    await BackupManager.createSchedule(scheduleConfig('d', BackupFrequency.DAILY))
    const health = await BackupManager.getHealthStatus()
    expect(health.status).toBe('warning')
    expect(health.schedules).toEqual({ total: 1, enabled: 1, disabled: 0 })
  })

  it('getHealthStatus：存在失败 job 时为 error，并带上 lastScheduledRun', async () => {
    await fs.writeFile(
      path.join(dirs.backupDir, 'jobs.json'),
      JSON.stringify([
        {
          id: 'job-1',
          configId: 'cfg-1',
          scheduledAt: '2026-05-04T11:00:00.000Z',
          status: BackupStatus.FAILED,
          error: 'boom',
        },
      ]),
      'utf-8'
    )
    const health = await BackupManager.getHealthStatus()
    expect(health.status).toBe('error')
    expect(health.lastScheduledRun).toBe('2026-05-04T11:00:00.000Z')
  })

  it('getHealthStatus：禁用计划计入 disabled', async () => {
    const cfg = await BackupManager.createSchedule(scheduleConfig('d', BackupFrequency.DAILY))
    await BackupManager.updateSchedule(cfg.id, { enabled: false })
    const health = await BackupManager.getHealthStatus()
    expect(health.schedules).toEqual({ total: 1, enabled: 0, disabled: 1 })
  })
})
