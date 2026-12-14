/**
 * R193-B: `src/lib/backup/types.ts` 的 Zod schema 校验矩阵（直接覆盖）。
 *
 * 与 `t656-manager-paths-types.test.ts` 的区别：t656 是"顺带"覆盖，
 * 这里对 **每一个导出 schema** 给出成体系的校验矩阵：
 *   合法输入通过 / 缺必填字段失败 / 类型错误失败 /
 *   数值边界（最小/最大/超界）/ 字符串长度边界 /
 *   enum 非法值失败 / 默认值注入正确 / 未知键剥离。
 *
 * 不涉及文件系统、不涉及数据库 —— 纯函数级断言，100% 确定性。
 */

import { describe, it, expect } from 'vitest'
import {
  BackupConfigSchema,
  RestoreOptionsSchema,
  ExportOptionsSchema,
  BackupFrequency,
  BackupStatus,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  ExportFormat,
  BackupEventType,
} from '../types'

/** 合法的最小 BackupConfig（所有必填字段齐备） */
const validConfig = {
  name: 'nightly',
  frequency: BackupFrequency.DAILY,
  retentionDays: 30,
  compression: CompressionAlgorithm.GZIP,
  encryption: EncryptionAlgorithm.NONE,
  enabled: true,
  notificationEnabled: false,
}

/** 取某个 schema 的第一条错误信息（用于断言具体失败原因） */
function firstIssueMessage(error: unknown): string {
  const e = error as { issues?: Array<{ message?: string }> }
  return e.issues?.[0]?.message ?? ''
}

/** 取某个 schema 的第一条错误字段路径（用于断言"是哪个字段没过"） */
function firstIssuePath(error: unknown): string {
  const e = error as { issues?: Array<{ path?: Array<string | number> }> }
  return (e.issues?.[0]?.path ?? []).join('.')
}

describe('R193B types: enum 取值契约', () => {
  it('BackupFrequency 恰好四个取值', () => {
    expect(BackupFrequency.DAILY).toBe('daily')
    expect(BackupFrequency.WEEKLY).toBe('weekly')
    expect(BackupFrequency.MONTHLY).toBe('monthly')
    expect(BackupFrequency.MANUAL).toBe('manual')
    expect(Object.values(BackupFrequency)).toEqual(['daily', 'weekly', 'monthly', 'manual'])
  })

  it('BackupStatus 恰好五个取值', () => {
    expect(BackupStatus.PENDING).toBe('pending')
    expect(BackupStatus.RUNNING).toBe('running')
    expect(BackupStatus.COMPLETED).toBe('completed')
    expect(BackupStatus.FAILED).toBe('failed')
    expect(BackupStatus.CANCELLED).toBe('cancelled')
    expect(Object.values(BackupStatus)).toHaveLength(5)
  })

  it('CompressionAlgorithm 恰好四个取值', () => {
    expect(CompressionAlgorithm.NONE).toBe('none')
    expect(CompressionAlgorithm.GZIP).toBe('gzip')
    expect(CompressionAlgorithm.BROTLI).toBe('brotli')
    expect(CompressionAlgorithm.DEFLATE).toBe('deflate')
    expect(Object.values(CompressionAlgorithm)).toHaveLength(4)
  })

  it('EncryptionAlgorithm 恰好三个取值', () => {
    expect(EncryptionAlgorithm.NONE).toBe('none')
    expect(EncryptionAlgorithm.AES256GCM).toBe('aes-256-gcm')
    expect(EncryptionAlgorithm.AES256CBC).toBe('aes-256-cbc')
    expect(Object.values(EncryptionAlgorithm)).toHaveLength(3)
  })

  it('ExportFormat 恰好三个取值', () => {
    expect(ExportFormat.JSON).toBe('json')
    expect(ExportFormat.CSV).toBe('csv')
    expect(ExportFormat.SQL).toBe('sql')
    expect(Object.values(ExportFormat)).toHaveLength(3)
  })

  it('BackupEventType 覆盖八种事件', () => {
    expect(Object.values(BackupEventType)).toEqual([
      'backup_created',
      'backup_deleted',
      'backup_restored',
      'backup_failed',
      'schedule_created',
      'schedule_deleted',
      'export_completed',
      'import_completed',
    ])
  })
})

describe('R193B BackupConfigSchema', () => {
  it('合法最小配置通过', () => {
    const result = BackupConfigSchema.safeParse(validConfig)
    expect(result.success).toBe(true)
  })

  it('合法配置 + 全部可选字段通过并被保留', () => {
    const result = BackupConfigSchema.safeParse({
      ...validConfig,
      encryptionKey: 'secret-key',
      tables: ['users', 'tasks'],
      schedule: '0 2 * * *',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.encryptionKey).toBe('secret-key')
      expect(result.data.tables).toEqual(['users', 'tasks'])
      expect(result.data.schedule).toBe('0 2 * * *')
    }
  })

  it.each([
    ['name', 'name'],
    ['frequency', 'frequency'],
    ['retentionDays', 'retentionDays'],
    ['compression', 'compression'],
    ['encryption', 'encryption'],
    ['enabled', 'enabled'],
    ['notificationEnabled', 'notificationEnabled'],
  ] as const)('缺必填字段 %s 校验失败', (_label, key) => {
    const broken: Record<string, unknown> = { ...validConfig }
    delete broken[key]
    const result = BackupConfigSchema.safeParse(broken)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(firstIssuePath(result.error)).toBe(key)
      expect(firstIssueMessage(result.error)).toContain('expected')
    }
  })

  it.each([
    // 每个字段给一个"类型不对"的值（retentionDays 是 number，给字符串）
    ['name', 42],
    ['frequency', 42],
    ['retentionDays', 'thirty'],
    ['compression', 42],
    ['encryption', 42],
    ['enabled', 'yes'],
    ['notificationEnabled', 'yes'],
  ] as const)('字段 %s 类型错误校验失败', (key, badValue) => {
    const broken: Record<string, unknown> = { ...validConfig }
    broken[key] = badValue
    const result = BackupConfigSchema.safeParse(broken)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(firstIssuePath(result.error)).toBe(key)
    }
  })

  it('name 长度边界：1 通过、100 通过、0 失败、101 失败', () => {
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: 'a' }).success).toBe(true)
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: 'a'.repeat(100) }).success).toBe(true)
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: '' }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, name: 'a'.repeat(101) }).success).toBe(false)
  })

  it('retentionDays 数值边界：1 通过、3650 通过、0 失败、3651 失败、小数失败', () => {
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 1 }).success).toBe(true)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 3650 }).success).toBe(true)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 0 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 3651 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: 1.5 }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, retentionDays: '30' }).success).toBe(false)
  })

  it.each([
    ['frequency', 'hourly'],
    ['compression', 'zip'],
    ['encryption', 'rot13'],
  ] as const)('%s 的 enum 非法值 %s 校验失败', (key, badValue) => {
    const broken: Record<string, unknown> = { ...validConfig }
    broken[key] = badValue
    const result = BackupConfigSchema.safeParse(broken)
    expect(result.success).toBe(false)
  })

  it('frequency 接受全部四个合法枚举值', () => {
    for (const frequency of Object.values(BackupFrequency)) {
      expect(BackupConfigSchema.safeParse({ ...validConfig, frequency }).success).toBe(true)
    }
  })

  it('compression / encryption 接受全部合法枚举值', () => {
    for (const compression of Object.values(CompressionAlgorithm)) {
      expect(BackupConfigSchema.safeParse({ ...validConfig, compression }).success).toBe(true)
    }
    for (const encryption of Object.values(EncryptionAlgorithm)) {
      expect(BackupConfigSchema.safeParse({ ...validConfig, encryption }).success).toBe(true)
    }
  })

  it('tables 必须是字符串数组；非数组 / 含非字符串元素都失败', () => {
    expect(BackupConfigSchema.safeParse({ ...validConfig, tables: 'users' }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, tables: ['users', 7] }).success).toBe(false)
    expect(BackupConfigSchema.safeParse({ ...validConfig, tables: [] }).success).toBe(true)
  })

  it('未知键被剥离而不是报错', () => {
    const result = BackupConfigSchema.safeParse({ ...validConfig, bogusField: 'x' })
    expect(result.success).toBe(true)
    if (result.success) {
      expect('bogusField' in result.data).toBe(false)
    }
  })
})

describe('R193B RestoreOptionsSchema', () => {
  it('仅 backupId 通过，三个布尔默认值全部为 false', () => {
    const result = RestoreOptionsSchema.safeParse({ backupId: 'b-1' })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data).toEqual({
        backupId: 'b-1',
        truncateTables: false,
        skipErrors: false,
        dryRun: false,
      })
    }
  })

  it('缺 backupId 校验失败', () => {
    const result = RestoreOptionsSchema.safeParse({})
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(firstIssuePath(result.error)).toBe('backupId')
    }
  })

  it('backupId 类型错误校验失败', () => {
    expect(RestoreOptionsSchema.safeParse({ backupId: 123 }).success).toBe(false)
    expect(RestoreOptionsSchema.safeParse({ backupId: null }).success).toBe(false)
  })

  it('backupId 为空串仍然通过（schema 未设 min，锁定当前行为）', () => {
    const result = RestoreOptionsSchema.safeParse({ backupId: '' })
    expect(result.success).toBe(true)
  })

  it('显式传入 true 的布尔值被保留', () => {
    const result = RestoreOptionsSchema.parse({
      backupId: 'b-1',
      truncateTables: true,
      skipErrors: true,
      dryRun: true,
    })
    expect(result.truncateTables).toBe(true)
    expect(result.skipErrors).toBe(true)
    expect(result.dryRun).toBe(true)
  })

  it('显式传入 false 覆盖默认值为 false', () => {
    const result = RestoreOptionsSchema.parse({
      backupId: 'b-1',
      truncateTables: false,
      skipErrors: false,
      dryRun: false,
    })
    expect(result.truncateTables).toBe(false)
    expect(result.skipErrors).toBe(false)
    expect(result.dryRun).toBe(false)
  })

  it('布尔字段类型错误校验失败', () => {
    expect(RestoreOptionsSchema.safeParse({ backupId: 'b', truncateTables: 'yes' }).success).toBe(false)
    expect(RestoreOptionsSchema.safeParse({ backupId: 'b', dryRun: 1 }).success).toBe(false)
  })

  it('encryptionKey 可选且为字符串', () => {
    expect(RestoreOptionsSchema.safeParse({ backupId: 'b', encryptionKey: 'k' }).success).toBe(true)
    expect(RestoreOptionsSchema.safeParse({ backupId: 'b', encryptionKey: 5 }).success).toBe(false)
  })
})

describe('R193B ExportOptionsSchema', () => {
  it('仅 format 通过，其余默认值：includeMetadata=true、compress=false', () => {
    const result = ExportOptionsSchema.safeParse({ format: ExportFormat.JSON })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.format).toBe('json')
      expect(result.data.includeMetadata).toBe(true)
      expect(result.data.compress).toBe(false)
      expect(result.data.tables).toBeUndefined()
      expect(result.data.encryption).toBeUndefined()
    }
  })

  it('缺 format 校验失败', () => {
    const result = ExportOptionsSchema.safeParse({})
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(firstIssuePath(result.error)).toBe('format')
    }
  })

  it('format 类型错误 / 非法枚举值校验失败', () => {
    expect(ExportOptionsSchema.safeParse({ format: 1 }).success).toBe(false)
    expect(ExportOptionsSchema.safeParse({ format: 'xml' }).success).toBe(false)
    expect(ExportOptionsSchema.safeParse({ format: 'JSON' }).success).toBe(false)
  })

  it('format 接受全部三个合法枚举值', () => {
    for (const format of Object.values(ExportFormat)) {
      expect(ExportOptionsSchema.safeParse({ format }).success).toBe(true)
    }
  })

  it('tables 可选，且必须是字符串数组', () => {
    expect(ExportOptionsSchema.safeParse({ format: ExportFormat.CSV, tables: ['users'] }).success).toBe(
      true
    )
    expect(ExportOptionsSchema.safeParse({ format: ExportFormat.CSV, tables: 'users' }).success).toBe(
      false
    )
    expect(ExportOptionsSchema.safeParse({ format: ExportFormat.CSV, tables: [1] }).success).toBe(false)
  })

  it('includeMetadata / compress 类型错误校验失败', () => {
    expect(ExportOptionsSchema.safeParse({ format: ExportFormat.JSON, includeMetadata: 'yes' }).success).toBe(
      false
    )
    expect(ExportOptionsSchema.safeParse({ format: ExportFormat.JSON, compress: 1 }).success).toBe(false)
  })

  it('显式传入 false 覆盖 includeMetadata / compress 默认值', () => {
    const result = ExportOptionsSchema.parse({
      format: ExportFormat.JSON,
      includeMetadata: false,
      compress: true,
    })
    expect(result.includeMetadata).toBe(false)
    expect(result.compress).toBe(true)
  })

  it('encryption 块：合法时保留，缺 key / 非法算法 / 类型错误都失败', () => {
    const ok = ExportOptionsSchema.parse({
      format: ExportFormat.JSON,
      encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'pw' },
    })
    expect(ok.encryption?.algorithm).toBe('aes-256-gcm')
    expect(ok.encryption?.key).toBe('pw')

    expect(
      ExportOptionsSchema.safeParse({
        format: ExportFormat.JSON,
        encryption: { algorithm: EncryptionAlgorithm.AES256GCM },
      }).success
    ).toBe(false)

    expect(
      ExportOptionsSchema.safeParse({
        format: ExportFormat.JSON,
        encryption: { algorithm: 'rot13', key: 'pw' },
      }).success
    ).toBe(false)

    expect(
      ExportOptionsSchema.safeParse({
        format: ExportFormat.JSON,
        encryption: { algorithm: EncryptionAlgorithm.NONE, key: 42 },
      }).success
    ).toBe(false)
  })

  it('encryption 块可整体缺省', () => {
    const result = ExportOptionsSchema.safeParse({ format: ExportFormat.JSON })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.encryption).toBeUndefined()
    }
  })
})
