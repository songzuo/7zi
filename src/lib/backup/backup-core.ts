/**
 * Backup Core Module
 * Core backup and restore functionality
 */

import { getDatabase, getDatabaseSize } from '@/lib/db'
import { logger } from '@/lib/logger'
import { createHash } from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import {
  BackupMetadata,
  BackupStatus,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  RestoreOptions,
  BackupStatistics,
  BackupEventType,
  BackupEvent,
} from './types'
import { compressBackup, decompressBackup } from './compression'
import { encryptBackup, decryptBackup } from './encryption'
import { createSuccessResponse, createErrorResponse } from '@/lib/api/utils'
import { getBackupDir, metadataFilenameFor, BACKUP_FILE_PATTERN } from './paths'

/**
 * 备份目录内的辅助文件 —— 这些不是备份本体，listBackups 必须排除。
 * 之前它们（以及 `<id>.metadata.json` 侧车文件）会被当成备份收进列表，
 * 导致：
 *   - listBackups() 长度虚高（曾达 2700+）；
 *   - getBackup(id) 按 id 命中侧车文件，读出来的是元数据而不是备份体，
 *     于是 backup.metadata 为 undefined；
 *   - getBackupStatistics() 遍历到缺 recordCounts 的条目直接抛 TypeError。
 */
const AUXILIARY_FILENAMES = new Set(['events.json', 'jobs.json', 'schedules.json'])

/**
 * Ensure backup directory exists
 */
async function ensureBackupDir(): Promise<void> {
  try {
    await fs.mkdir(getBackupDir(), { recursive: true })
  } catch (error) {
    logger.error('Failed to create backup directory', error)
    throw error
  }
}

/**
 * Record backup event
 */
async function recordEvent(event: BackupEvent): Promise<void> {
  try {
    await ensureBackupDir()

    const eventsFile = path.join(getBackupDir(), 'events.json')
    let events: BackupEvent[] = []

    try {
      const content = await fs.readFile(eventsFile, 'utf-8')
      const parsed = JSON.parse(content) as BackupEvent[]
      events = Array.isArray(parsed) ? parsed : []
    } catch (error) {
      // File doesn't exist or is invalid, start fresh
    }

    events.push(event)

    // Keep only last 1000 events
    if (events.length > 1000) {
      events = events.slice(-1000)
    }

    await fs.writeFile(eventsFile, JSON.stringify(events, null, 2), 'utf-8')
  } catch (error) {
    logger.error('Failed to record backup event', error)
  }
}

/**
 * Get all backup events
 */
async function getEvents(limit?: number): Promise<BackupEvent[]> {
  try {
    const content = await fs.readFile(path.join(getBackupDir(), 'events.json'), 'utf-8')
    const events = JSON.parse(content) as BackupEvent[]

    return limit ? events.slice(-limit) : events
  } catch (error) {
    return []
  }
}

/**
 * Get list of available backups
 */
export async function listBackups(): Promise<BackupMetadata[]> {
  try {
    await ensureBackupDir()

    const backupDir = getBackupDir()
    const files = await fs.readdir(backupDir)
    const backups: BackupMetadata[] = []

    for (const file of files) {
      // 排除辅助文件（events/jobs/schedules）和元数据侧车文件 —— 它们不是备份本体。
      if (AUXILIARY_FILENAMES.has(file) || file.endsWith('.metadata.json')) {
        continue
      }

      if (!BACKUP_FILE_PATTERN.test(file)) {
        continue
      }

      try {
        const filePath = path.join(backupDir, file)
        const stats = await fs.stat(filePath)

        // Try to read metadata file
        const metadataPath = path.join(backupDir, metadataFilenameFor(file))
        let metadata: BackupMetadata | null = null

        try {
          const metadataContent = await fs.readFile(metadataPath, 'utf-8')
          metadata = JSON.parse(metadataContent) as BackupMetadata
        } catch (error) {
          // Metadata file doesn't exist, try to read from backup file
          try {
            let content = await fs.readFile(filePath, 'utf-8')
            // Handle compressed files
            if (file.endsWith('.gz') || file.endsWith('.br')) {
              content = await decompressBackup(
                content,
                file.endsWith('.gz') ? CompressionAlgorithm.GZIP : CompressionAlgorithm.BROTLI
              )
            }
            const backup = JSON.parse(content) as { metadata?: BackupMetadata }
            metadata = backup.metadata || null
          } catch (error) {
            // Can't read metadata from backup file
          }
        }

        // 侧车元数据可能是损坏/非法 JSON，或缺少必填字段。
        // 这种情况必须跳过，而不是把半成品塞进列表 —— 否则
        // getBackupStatistics() 遍历时会在 recordCounts 上抛 TypeError。
        if (metadata && isValidMetadata(metadata)) {
          backups.push({
            ...metadata,
            filename: file,
            sizeInBytes: stats.size,
            sizeInMB: stats.size / (1024 * 1024),
          })
        } else if (metadata) {
          logger.warn(`Skipping backup with invalid metadata: ${file}`)
        }
      } catch (error) {
        logger.warn(`Failed to read backup file: ${file}`, { error: String(error) })
      }
    }

    // Sort by creation date (newest first)
    return backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  } catch (error) {
    logger.error('Failed to list backups', error)
    return []
  }
}

/**
 * 校验备份元数据的最小完整性。
 * 损坏/非法元数据（缺 id / createdAt / recordCounts）一律视为无效。
 */
function isValidMetadata(metadata: unknown): metadata is BackupMetadata {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return false
  }
  const m = metadata as Partial<BackupMetadata>
  if (typeof m.id !== 'string' || m.id.length === 0) return false
  if (typeof m.createdAt !== 'string' || m.createdAt.length === 0) return false
  if (Number.isNaN(new Date(m.createdAt).getTime())) return false
  if (!m.recordCounts || typeof m.recordCounts !== 'object' || Array.isArray(m.recordCounts)) {
    return false
  }
  if (!Array.isArray(m.tables)) return false
  return true
}

/**
 * Create a full database backup
 */
export async function createBackup(
  options: {
    compression?: CompressionAlgorithm
    encryption?: { algorithm: EncryptionAlgorithm; key: string }
    tables?: string[]
    userId?: string
  } = {}
): Promise<BackupMetadata> {
  const backupId = uuidv4()
  const timestamp = Date.now()
  const compression = options.compression || CompressionAlgorithm.NONE
  const encryption = options.encryption?.algorithm || EncryptionAlgorithm.NONE

  await ensureBackupDir()

  const db = getDatabase()
  const dbSize = getDatabaseSize()

  // Get all tables or filtered tables
  let tables: string[]
  if (options.tables && options.tables.length > 0) {
    tables = options.tables
  } else {
    const tablesResult = (await db.query(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `)) as { name: string }[]
    tables = Array.isArray(tablesResult) ? tablesResult.map(t => t.name) : []
  }

  // Export all tables
  const backupData: Record<string, unknown[]> = {}
  const recordCounts: Record<string, number> = {}

  for (const table of tables) {
    const tableData = await db.query(`SELECT * FROM ${table}`)
    backupData[table] = Array.isArray(tableData) ? tableData : []
    recordCounts[table] = Array.isArray(tableData) ? tableData.length : 0
  }

  // Create backup metadata
  const metadata: BackupMetadata = {
    id: backupId,
    filename: `${backupId}.json${compression === CompressionAlgorithm.GZIP ? '.gz' : compression === CompressionAlgorithm.BROTLI ? '.br' : ''}`,
    version: '2.0.0',
    createdAt: new Date(timestamp).toISOString(),
    updatedAt: new Date(timestamp).toISOString(),
    sizeInBytes: 0, // Will be calculated after saving
    sizeInMB: 0,
    compression,
    encryption,
    checksum: '',
    status: BackupStatus.COMPLETED,
    tables,
    recordCounts,
  }

  // Add database metadata
  const backup = {
    metadata,
    data: backupData,
    _system: {
      databaseSize: dbSize?.sizeInBytes ?? 0,
      exportedAt: new Date().toISOString(),
      platform: process.platform,
      nodeVersion: process.version,
      backupId,
    },
  }

  // Save backup to file
  let content = JSON.stringify(backup, null, 2)

  // Compress if requested
  if (compression !== CompressionAlgorithm.NONE) {
    content = await compressBackup(content, compression)
  }

  // Encrypt if requested
  if (options.encryption && options.encryption.key) {
    content = await encryptBackup(content, options.encryption.algorithm, options.encryption.key)
  }

  const filePath = path.join(getBackupDir(), metadata.filename)
  await fs.writeFile(filePath, content, 'utf-8')

  // Calculate final size and checksum
  const stats = await fs.stat(filePath)
  metadata.sizeInBytes = stats.size
  metadata.sizeInMB = stats.size / (1024 * 1024)

  // Calculate checksum of original content (before encryption)
  const originalContent = JSON.stringify(backup, null, 2)
  metadata.checksum = createHash('sha256').update(originalContent).digest('hex')

  // Save metadata separately for faster listing
  const metadataPath = path.join(getBackupDir(), metadataFilenameFor(metadata.filename))
  await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), 'utf-8')

  // Record event
  await recordEvent({
    type: BackupEventType.BACKUP_CREATED,
    timestamp: new Date().toISOString(),
    data: {
      backupId,
      userId: options.userId,
      metadata: {
        size: metadata.sizeInMB,
        tables: tables.length,
        records: Object.values(recordCounts).reduce((sum, count) => sum + count, 0),
        compression,
        encryption,
      },
    },
  })

  logger.info(`Backup created: ${metadata.filename}`, {
    category: 'backup',
    backupId,
    size: metadata.sizeInMB,
    tables: tables.length,
    records: Object.values(recordCounts).reduce((sum, count) => sum + count, 0),
    compression,
    encryption,
    userId: options.userId,
  })

  return metadata
}

/**
 * 备份文件体（除 metadata 之外的部分）
 */
export interface BackupPayload {
  /** 表数据：表名 -> 行数组 */
  data: Record<string, unknown[]>
  /** 系统信息（导出时的平台/Node 版本/数据库大小等） */
  _system?: Record<string, unknown>
}

/**
 * Get a specific backup by ID
 *
 * 返回 `{ metadata, data }`，其中 `data` 是备份文件的载荷体：
 *   - `data.data`     —— 各表数据
 *   - `data._system`  —— 导出时的系统信息
 * 之前实现把载荷体整个丢弃，只返回 `{ metadata, data: 表数据 }`，
 * 导致 `_system`（系统信息）在读取路径上永久丢失。
 */
export async function getBackup(
  backupId: string
): Promise<{ metadata: BackupMetadata; data: BackupPayload } | null> {
  try {
    const backups = await listBackups()
    const backupMetadata = backups.find(b => b.id === backupId)

    if (!backupMetadata) {
      return null
    }

    const filePath = path.join(getBackupDir(), backupMetadata.filename)
    let content = await fs.readFile(filePath, 'utf-8')

    // Decrypt if encrypted
    if (backupMetadata.encryption !== EncryptionAlgorithm.NONE) {
      // Note: This requires the encryption key, which should be provided
      // For now, we'll throw an error if the backup is encrypted
      throw new Error('Encrypted backups require decryption key')
    }

    // Decompress if compressed
    if (backupMetadata.compression !== CompressionAlgorithm.NONE) {
      content = await decompressBackup(content, backupMetadata.compression)
    }

    const backup = JSON.parse(content) as {
      metadata: BackupMetadata
      data: Record<string, unknown[]>
      _system?: Record<string, unknown>
    }

    return {
      metadata: backup.metadata ?? backupMetadata,
      data: {
        data: backup.data ?? {},
        _system: backup._system,
      },
    }
  } catch (error) {
    logger.error(`Failed to get backup: ${backupId}`, error)
    return null
  }
}

/**
 * 备份完整性校验结果
 */
export interface BackupIntegrityResult {
  /** 备份本体是否与创建时记录的校验和一致 */
  valid: boolean
  /** 元数据中记录的期望校验和（sha256 hex） */
  checksumExpected: string
  /** 本次按 createBackup() 口径重算出来的校验和（sha256 hex） */
  checksumActual: string
  /** 备份文件在磁盘上的字节数 */
  sizeInBytes: number
  /** 校验失败原因（valid=true 时不存在） */
  reason?: string
}

/**
 * 校验备份完整性（重算 sha256 并与元数据比对）
 *
 * 校验和口径（**必须与 createBackup() 完全一致**，否则永远不匹配）：
 *   createBackup() 在写盘之后才计算 `metadata.checksum`：
 *     1. `content = JSON.stringify(backup, null, 2)`（此时 backup.metadata.checksum 仍是 ''）
 *     2. 写文件 -> `metadata.sizeInBytes = stats.size` / `metadata.sizeInMB = stats.size / (1024*1024)`
 *     3. `metadata.checksum = sha256(JSON.stringify(backup, null, 2))`
 *   注意 backup 与 metadata 是**同一个对象引用**，所以第 3 步序列化出来的
 *   `metadata.checksum === ''`，而 `sizeInBytes/sizeInMB` 已经是**写盘后的真实文件大小**。
 *   而磁盘上备份体里保存的 `metadata.sizeInBytes` 仍然是 0（写盘那一刻的值）。
 *
 *   因此复算时必须：
 *     - 读取文件 -> 解压 -> JSON.parse
 *     - 把 metadata.checksum 置为 ''、metadata.sizeInBytes/sizeInMB 置为**当前文件实际大小**
 *     - 再 `JSON.stringify(backup, null, 2)` 取 sha256
 *
 * 语义约定（不抛异常，全部转成结构化结果）：
 *   - 备份不存在        -> valid=false, reason='备份不存在: <id>'
 *   - 加密备份          -> valid=false, reason 说明需要密钥（没有密钥无法校验）
 *   - 文件损坏/解析失败 -> valid=false, reason 明确说明
 *   - 校验和不匹配      -> valid=false, reason 说明期望值与实际值
 */
export async function verifyBackupIntegrity(backupId: string): Promise<BackupIntegrityResult> {
  const fail = (
    reason: string,
    checksumExpected = '',
    sizeInBytes = 0,
    checksumActual = ''
  ): BackupIntegrityResult => ({
    valid: false,
    checksumExpected,
    checksumActual,
    sizeInBytes,
    reason,
  })

  // 1) 定位备份（与 getBackup() 相同的路径解析逻辑：listBackups -> filename）
  let metadata: BackupMetadata | undefined
  try {
    const backups = await listBackups()
    metadata = backups.find(b => b.id === backupId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to list backups for integrity check: ${backupId}`, error)
    return fail(`读取备份列表失败: ${message}`)
  }

  if (!metadata) {
    return fail(`备份不存在: ${backupId}`)
  }

  const filePath = path.join(getBackupDir(), metadata.filename)
  const expected = metadata.checksum || ''

  // 2) 取文件真实大小（校验和口径依赖它）
  let sizeInBytes = metadata.sizeInBytes ?? 0
  try {
    const stats = await fs.stat(filePath)
    sizeInBytes = stats.size
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to stat backup file for integrity check: ${backupId}`, error)
    return fail(`备份文件不存在: ${metadata.filename} (${message})`, expected)
  }

  // 3) 加密备份：没有密钥就无法解密出备份体，无法校验 —— 明确说明，绝不假装通过
  if (metadata.encryption && metadata.encryption !== EncryptionAlgorithm.NONE) {
    return fail(
      `加密备份需要密钥，无法校验 (加密算法: ${metadata.encryption})`,
      expected,
      sizeInBytes
    )
  }

  // 4) 读取 + 解压
  let content: string
  try {
    content = await fs.readFile(filePath, 'utf-8')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to read backup file for integrity check: ${backupId}`, error)
    return fail(`备份文件读取失败: ${message}`, expected, sizeInBytes)
  }

  if (metadata.compression && metadata.compression !== CompressionAlgorithm.NONE) {
    try {
      content = await decompressBackup(content, metadata.compression)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error(`Failed to decompress backup file for integrity check: ${backupId}`, error)
      return fail(`备份文件解压失败，文件可能已损坏: ${message}`, expected, sizeInBytes)
    }
  }

  // 5) 解析 JSON
  let parsed: {
    metadata?: BackupMetadata
    data?: Record<string, unknown[]>
    _system?: Record<string, unknown>
  }
  try {
    parsed = JSON.parse(content) as typeof parsed
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to parse backup JSON for integrity check: ${backupId}`, error)
    return fail(`备份文件损坏，JSON 解析失败: ${message}`, expected, sizeInBytes)
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.metadata) {
    return fail('备份文件损坏，缺少 metadata 字段', expected, sizeInBytes)
  }

  // 6) 按 createBackup() 的口径重算校验和
  const recomputedMetadata = {
    ...parsed.metadata,
    checksum: '',
    sizeInBytes,
    sizeInMB: sizeInBytes / (1024 * 1024),
  }
  const actual = createHash('sha256')
    .update(JSON.stringify({ ...parsed, metadata: recomputedMetadata }, null, 2))
    .digest('hex')

  // 7) 比对
  if (!expected) {
    return {
      valid: false,
      checksumExpected: '',
      checksumActual: actual,
      sizeInBytes,
      reason: '备份元数据缺少校验和，无法验证完整性',
    }
  }

  // 备份体内的 checksum 字段正常情况下恒为 ''；非空说明有人改过备份体本身。
  const embedded = parsed.metadata.checksum
  if (typeof embedded === 'string' && embedded.length > 0 && embedded !== expected) {
    return {
      valid: false,
      checksumExpected: expected,
      checksumActual: actual,
      sizeInBytes,
      reason: `备份体内的校验和与元数据不一致: ${embedded} != ${expected}`,
    }
  }

  if (actual !== expected) {
    return {
      valid: false,
      checksumExpected: expected,
      checksumActual: actual,
      sizeInBytes,
      reason: `校验和不匹配: 期望 ${expected}, 实际 ${actual}`,
    }
  }

  return {
    valid: true,
    checksumExpected: expected,
    checksumActual: actual,
    sizeInBytes,
  }
}

/**
 * Delete a backup
 */
export async function deleteBackup(backupId: string, userId?: string): Promise<boolean> {
  try {
    const backups = await listBackups()
    const backup = backups.find(b => b.id === backupId)

    if (!backup) {
      return false
    }

    const filePath = path.join(getBackupDir(), backup.filename)
    const metadataPath = path.join(getBackupDir(), metadataFilenameFor(backup.filename))

    await fs.unlink(filePath)
    await fs.unlink(metadataPath).catch((error) => {
      if (!error.message?.includes('ENOENT')) {
        logger.error('Failed to delete metadata file', { error, backupId })
      }
    }) // Ignore if metadata file doesn't exist

    await recordEvent({
      type: BackupEventType.BACKUP_DELETED,
      timestamp: new Date().toISOString(),
      data: {
        backupId,
        userId,
        metadata: {
          filename: backup.filename,
          size: backup.sizeInMB,
        },
      },
    })

    logger.info(`Backup deleted: ${backup.filename}`, {
      category: 'backup',
      backupId,
      userId,
    })

    return true
  } catch (error) {
    logger.error(`Failed to delete backup: ${backupId}`, error)
    return false
  }
}

/**
 * Restore a backup
 */
export async function restoreBackup(
  options: RestoreOptions & { userId?: string }
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    let backupData: { metadata: BackupMetadata; data: Record<string, unknown[]> } | null = null

    // 备份文件名后缀（.json / .json.gz / .json.br）由实际归档决定，
    // 不能靠 backupId 猜 —— backupId 只是 uuid，压缩后缀不在 id 里。
    const candidates = [`${options.backupId}.json`, `${options.backupId}.json.gz`, `${options.backupId}.json.br`]

    let filePath: string | null = null
    for (const candidate of candidates) {
      const candidatePath = path.join(getBackupDir(), candidate)
      try {
        await fs.access(candidatePath)
        filePath = candidatePath
        break
      } catch {
        // 试下一个候选
      }
    }

    if (!filePath) {
      logger.warn(`Backup not found for restore: ${options.backupId}`)
      return {
        success: false,
        message: 'Backup not found',
        error: 'BACKUP_NOT_FOUND',
      }
    }

    let content = await fs.readFile(filePath, 'utf-8')

    // Get backup metadata to check encryption
    const metadataPath = path.join(
      getBackupDir(),
      metadataFilenameFor(path.basename(filePath))
    )
    let metadata: BackupMetadata | null = null

    try {
      const metadataContent = await fs.readFile(metadataPath, 'utf-8')
      metadata = JSON.parse(metadataContent) as BackupMetadata
    } catch (error) {
      // Try to read from backup file header
    }

    // Decrypt if encrypted
    if (metadata?.encryption && metadata.encryption !== EncryptionAlgorithm.NONE) {
      if (!options.encryptionKey) {
        return {
          success: false,
          message: 'Backup is encrypted but no decryption key provided',
          error: 'ENCRYPTED_BACKUP_NO_KEY',
        }
      }
      content = await decryptBackup(content, metadata.encryption, options.encryptionKey)
    }

    // Decompress if compressed
    const compression = metadata?.compression || CompressionAlgorithm.NONE
    if (compression !== CompressionAlgorithm.NONE) {
      content = await decompressBackup(content, compression)
    }

    const backup = JSON.parse(content) as {
      metadata: BackupMetadata
      data: Record<string, unknown[]>
    }

    // 损坏的归档：JSON 能解析但结构不对（缺 metadata / tables / data）。
    // 这种必须报明确的错误码，而不是后面在 restoreTables 上抛 TypeError。
    if (!backup || !backup.metadata || !Array.isArray(backup.metadata.tables)) {
      logger.warn(`Corrupted backup archive: ${options.backupId}`)
      return {
        success: false,
        message: 'Backup archive is corrupted or invalid',
        error: 'BACKUP_CORRUPTED',
      }
    }

    backupData = backup

    if (options.dryRun) {
      return {
        success: true,
        message: 'Dry run: Would restore backup',
      }
    }

    const db = getDatabase()

    // Restore tables
    for (const table of backupData.metadata.tables) {
      const tableData = backupData.data[table] || []

      if (options.truncateTables) {
        await db.exec(`DELETE FROM ${table}`)
      }

      // Insert records
      for (const record of tableData) {
        const recordObj = record as Record<string, unknown>
        const columns = Object.keys(recordObj)
        const values = Object.values(recordObj)
        const placeholders = values.map(() => '?').join(', ')

        try {
          await db.exec(
            `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
            values
          )
        } catch (error) {
          if (!options.skipErrors) {
            throw error
          }
          logger.warn(`Failed to insert record into ${table}`, { error: String(error) })
        }
      }
    }

    await recordEvent({
      type: BackupEventType.BACKUP_RESTORED,
      timestamp: new Date().toISOString(),
      data: {
        backupId: options.backupId,
        userId: options.userId,
        metadata: {
          tables: backupData.metadata.tables.length,
          records: Object.values(backupData.data).reduce((sum, records) => sum + records.length, 0),
          truncateTables: options.truncateTables,
        },
      },
    })

    logger.info(`Backup restored: ${options.backupId}`, {
      category: 'backup',
      backupId: options.backupId,
      userId: options.userId,
      truncateTables: options.truncateTables,
    })

    return {
      success: true,
      message: 'Backup restored successfully',
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to restore backup: ${options.backupId}`, error)

    // JSON 解析失败 = 归档损坏，给出明确错误码而不是裸的 SyntaxError 文本。
    if (error instanceof SyntaxError) {
      return {
        success: false,
        message: 'Backup archive is corrupted or invalid',
        error: 'BACKUP_CORRUPTED',
      }
    }

    await recordEvent({
      type: BackupEventType.BACKUP_FAILED,
      timestamp: new Date().toISOString(),
      data: {
        backupId: options.backupId,
        userId: options.userId,
        metadata: {
          error: errorMessage,
        },
      },
    })

    return {
      success: false,
      message: 'Failed to restore backup',
      error: errorMessage,
    }
  }
}

/**
 * Get backup statistics
 */
export async function getBackupStatistics(): Promise<BackupStatistics> {
  const backups = await listBackups()

  if (backups.length === 0) {
    return {
      totalBackups: 0,
      totalSizeInBytes: 0,
      totalSizeInMB: 0,
      totalRecords: 0,
      averageBackupSize: 0,
    }
  }

  const totalSizeInBytes = backups.reduce((sum, b) => sum + (b.sizeInBytes ?? 0), 0)
  const totalSizeInMB = backups.reduce((sum, b) => sum + (b.sizeInMB ?? 0), 0)
  // recordCounts 可能缺失（老版本备份 / 手工写的元数据）—— 缺就当 0 条，
  // 不能让整个统计函数因为一条脏数据抛 TypeError。
  const totalRecords = backups.reduce(
    (sum, b) =>
      sum +
      Object.values(b.recordCounts ?? {}).reduce((s, count) => s + (Number(count) || 0), 0),
    0
  )

  return {
    totalBackups: backups.length,
    totalSizeInBytes,
    totalSizeInMB,
    oldestBackup: backups[backups.length - 1],
    newestBackup: backups[0],
    totalRecords,
    averageBackupSize: totalSizeInBytes / backups.length,
  }
}
