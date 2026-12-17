/**
 * R284-C：备份完整性校验 verifyBackupIntegrity
 *
 * 覆盖场景：
 *   - 正常备份 valid=true
 *   - 返回值字段完整
 *   - 数据被篡改 -> valid=false
 *   - 元数据校验和被篡改 -> valid=false
 *   - 备份不存在 -> valid=false, reason='备份不存在: <id>'
 *   - 加密备份 -> valid=false, reason 说明需要密钥
 *   - 备份文件损坏 / JSON 解析失败 -> valid=false
 *   - gzip / brotli 压缩备份可校验
 *   - 校验和与手工复算一致（口径回归）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs/promises'
import path from 'path'
import { createHash } from 'crypto'
import { createBackup, verifyBackupIntegrity, listBackups, deleteBackup } from '../backup-core'
import { getDatabase } from '@/lib/db'
import {
  BackupStatus,
  CompressionAlgorithm,
  EncryptionAlgorithm,
} from '../types'
import { setupIsolatedDirs, IsolatedDirs } from './helpers'

let dirs: IsolatedDirs

// 共享 DB double 的 `query` 是裸 vi.fn()（返回 undefined），备份创建会拿到 0 行/0 表。
// 这里委托给 queryRows（double 真实的 SELECT 实现），跑完恢复。
const db: any = getDatabase() as any
const realExec: any = db.exec
const realQuery: any = db.query

beforeEach(async () => {
  dirs = await setupIsolatedDirs('r284c')
  db.query = vi.fn((sql: string, params?: unknown[]) => db.queryRows(sql, params || []))
  await realExec('DELETE FROM users')
})
afterEach(async () => {
  db.exec = realExec
  db.query = realQuery
  await dirs.cleanup()
})

/** 读取备份体（不解压） */
async function readRawBackup(filename: string): Promise<string> {
  return fs.readFile(path.join(dirs.backupDir, filename), 'utf-8')
}

/** 读取并解压备份体 */
async function readPlainBackup(filename: string, compression: string): Promise<string> {
  const raw = await readRawBackup(filename)
  if (compression === CompressionAlgorithm.GZIP) {
    const { decompressBackup } = await import('../compression')
    return decompressBackup(raw, CompressionAlgorithm.GZIP)
  }
  if (compression === CompressionAlgorithm.BROTLI) {
    const { decompressBackup } = await import('../compression')
    return decompressBackup(raw, CompressionAlgorithm.BROTLI)
  }
  return raw
}

describe('R284-C verifyBackupIntegrity —— 正常路径', () => {
  it('r284c-valid: 正常备份校验通过 (valid=true)', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(true)
    expect(result.reason).toBeUndefined()
  })

  it('r284c-fields: 返回值字段完整（checksumExpected/checksumActual/sizeInBytes 齐备）', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const result = await verifyBackupIntegrity(meta.id)
    expect(result).toHaveProperty('valid')
    expect(result).toHaveProperty('checksumExpected')
    expect(result).toHaveProperty('checksumActual')
    expect(result).toHaveProperty('sizeInBytes')
    expect(result.checksumExpected).toBe(meta.checksum)
    expect(result.checksumActual).toBe(meta.checksum)
    expect(result.checksumExpected).toMatch(/^[0-9a-f]{64}$/)
    expect(result.sizeInBytes).toBeGreaterThan(0)
  })

  it('r284c-caliber: 重算校验和与手工按 createBackup 口径复算的结果一致', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const raw = await readRawBackup(meta.filename)
    const body = JSON.parse(raw)
    const stat = await fs.stat(path.join(dirs.backupDir, meta.filename))
    // createBackup 的口径：metadata.checksum='' 且 sizeInBytes/sizeInMB 取写盘后的真实大小
    const manual = createHash('sha256')
      .update(
        JSON.stringify(
          {
            ...body,
            metadata: {
              ...body.metadata,
              checksum: '',
              sizeInBytes: stat.size,
              sizeInMB: stat.size / (1024 * 1024),
            },
          },
          null,
          2
        )
      )
      .digest('hex')
    expect(manual).toBe(meta.checksum)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.checksumActual).toBe(manual)
  })

  it('r284c-size: sizeInBytes 等于磁盘上文件实际大小', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const stat = await fs.stat(path.join(dirs.backupDir, meta.filename))
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.sizeInBytes).toBe(stat.size)
  })
})

describe('R284-C verifyBackupIntegrity —— 篡改与损坏', () => {
  it('r284c-tampered-data: 备份数据被篡改 -> valid=false 且 reason 可辨识', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const raw = await readRawBackup(meta.filename)
    const body = JSON.parse(raw)
    body.data.users = [{ id: 999999, evil: true }]
    await fs.writeFile(path.join(dirs.backupDir, meta.filename), JSON.stringify(body, null, 2), 'utf-8')

    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('校验和不匹配')
    expect(result.checksumExpected).not.toBe(result.checksumActual)
  })

  it('r284c-tampered-checksum: 元数据校验和被篡改 -> valid=false', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const sidecarPath = path.join(dirs.backupDir, `${meta.id}.metadata.json`)
    const sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf-8'))
    sidecar.checksum = 'b'.repeat(64)
    await fs.writeFile(sidecarPath, JSON.stringify(sidecar, null, 2), 'utf-8')

    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('校验和不匹配')
    expect(result.checksumExpected).toBe('b'.repeat(64))
  })

  it('r284c-broken-json: 备份文件 JSON 损坏 -> valid=false + 明确 reason，不抛异常', async () => {
    const meta = await createBackup({ tables: ['users'] })
    await fs.writeFile(path.join(dirs.backupDir, meta.filename), '{ this is not json', 'utf-8')

    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('JSON 解析失败')
  })

  it('r284c-missing-metadata: 备份体缺少 metadata -> valid=false + 明确 reason', async () => {
    const meta = await createBackup({ tables: ['users'] })
    await fs.writeFile(
      path.join(dirs.backupDir, meta.filename),
      JSON.stringify({ data: { users: [] } }, null, 2),
      'utf-8'
    )
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('缺少 metadata')
  })

  it('r284c-empty-body: 备份体为空文件 -> valid=false，不抛异常', async () => {
    const meta = await createBackup({ tables: ['users'] })
    await fs.writeFile(path.join(dirs.backupDir, meta.filename), '', 'utf-8')
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toBeTruthy()
  })
})

describe('R284-C verifyBackupIntegrity —— 边界', () => {
  it('r284c-not-exist: 备份不存在 -> valid=false 且 reason=备份不存在: <id>', async () => {
    const result = await verifyBackupIntegrity('no-such-backup-id')
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('备份不存在: no-such-backup-id')
    expect(result.checksumExpected).toBe('')
    expect(result.checksumActual).toBe('')
  })

  it('r284c-empty-id: 空 id 不抛异常，返回 valid=false', async () => {
    const result = await verifyBackupIntegrity('')
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('备份不存在')
  })

  it('r284c-deleted: 备份被删除后校验 -> valid=false', async () => {
    const meta = await createBackup({ tables: ['users'] })
    expect(await deleteBackup(meta.id)).toBe(true)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('备份不存在')
  })

  it('r284c-encrypted: 加密备份 -> valid=false 且 reason 说明需要密钥', async () => {
    const meta = await createBackup({
      tables: ['users'],
      encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 'r284c-key-0123456789abcdef0123456789' },
    })
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('加密备份需要密钥')
    expect(result.reason).toContain('aes-256-gcm')
  })

  it('r284c-encrypted-cbc: CBC 加密备份同样明确拒绝校验', async () => {
    const meta = await createBackup({
      tables: ['users'],
      encryption: { algorithm: EncryptionAlgorithm.AES256CBC, key: 'r284c-cbc-0123456789abcdef0123456789' },
    })
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('加密备份需要密钥')
    expect(result.reason).toContain('aes-256-cbc')
  })
})

describe('R284-C verifyBackupIntegrity —— 压缩备份', () => {
  it('r284c-gzip: gzip 压缩备份可校验通过', async () => {
    const meta = await createBackup({ tables: ['users'], compression: CompressionAlgorithm.GZIP })
    expect(meta.filename.endsWith('.json.gz')).toBe(true)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(true)
    expect(result.checksumActual).toBe(meta.checksum)
  })

  it('r284c-brotli: brotli 压缩备份可校验通过', async () => {
    const meta = await createBackup({ tables: ['users'], compression: CompressionAlgorithm.BROTLI })
    expect(meta.filename.endsWith('.json.br')).toBe(true)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(true)
  })

  it('r284c-gzip-tampered: gzip 备份被篡改 -> valid=false', async () => {
    const meta = await createBackup({ tables: ['users'], compression: CompressionAlgorithm.GZIP })
    const plain = await readPlainBackup(meta.filename, CompressionAlgorithm.GZIP)
    const body = JSON.parse(plain)
    body.data.users = [{ id: 123456, tampered: true }]
    const { compressBackup } = await import('../compression')
    const recompressed = await compressBackup(JSON.stringify(body, null, 2), CompressionAlgorithm.GZIP)
    await fs.writeFile(path.join(dirs.backupDir, meta.filename), recompressed, 'utf-8')

    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('校验和不匹配')
  })

  it('r284c-gzip-broken: gzip 内容损坏 -> valid=false 且 reason 提到解压失败', async () => {
    const meta = await createBackup({ tables: ['users'], compression: CompressionAlgorithm.GZIP })
    await fs.writeFile(path.join(dirs.backupDir, meta.filename), 'not-a-valid-gzip-payload', 'utf-8')
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('解压失败')
  })
})

describe('R284-C verifyBackupIntegrity —— 与其它 API 的关系', () => {
  it('r284c-list: 校验通过且能被 listBackups 正常列出（id 一致）', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const list = await listBackups()
    expect(list.map(b => b.id)).toContain(meta.id)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(true)
  })

  it('r284c-missing-checksum: 元数据缺 checksum -> valid=false 且 reason 说明缺校验和', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const sidecarPath = path.join(dirs.backupDir, `${meta.id}.metadata.json`)
    const sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf-8'))
    sidecar.checksum = ''
    await fs.writeFile(sidecarPath, JSON.stringify(sidecar, null, 2), 'utf-8')

    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('缺少校验和')
    expect(result.checksumExpected).toBe('')
    expect(result.checksumActual).toMatch(/^[0-9a-f]{64}$/)
  })

  it('r284c-status-completed: 新建备份状态为 COMPLETED 且校验通过', async () => {
    const meta = await createBackup({ tables: ['users'] })
    expect(meta.status).toBe(BackupStatus.COMPLETED)
    const result = await verifyBackupIntegrity(meta.id)
    expect(result.valid).toBe(true)
  })

  it('r284c-no-throw: 各种异常输入都不会 reject（全部转成结构化结果）', async () => {
    await expect(verifyBackupIntegrity('missing')).resolves.toBeTruthy()
    await expect(verifyBackupIntegrity('../../etc/passwd')).resolves.toBeTruthy()
    await expect(verifyBackupIntegrity('a'.repeat(500))).resolves.toBeTruthy()
  })
})
