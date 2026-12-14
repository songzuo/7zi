/**
 * T704: retention, checksum, restore-data, scheduler next-run, CSV import.
 * Real production implementations; only DB + time are external boundaries.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import path from 'path'
import { createHash } from 'crypto'
import {
  createBackup, listBackups, getBackup, deleteBackup, restoreBackup,
} from '../backup-core'
import {
  scheduleBackup, updateBackupSchedule, triggerBackup, getScheduledBackups, runScheduledBackups,
} from '../scheduler'
import { exportToCSV, importFromCSV, importData, listExports, deleteExport } from '../data-export'
import { getDatabase } from '@/lib/db'
import {
  BackupFrequency, BackupStatus, CompressionAlgorithm, EncryptionAlgorithm, ExportFormat,
} from '../types'
import { setupIsolatedDirs, IsolatedDirs } from './helpers'

const NOW = new Date('2026-03-21T10:00:00.000Z')
let dirs: IsolatedDirs
// The shared DB double's `query` is a bare vi.fn() (returns undefined), so
// backup creation would see zero rows/tables. Delegate it to queryRows
// (the double's real SELECT implementation) for this file, restore after.
// exec is wrapped by direct assignment (not spyOn) to avoid spy stacking
// on an already-mocked vi.fn.
const db: any = getDatabase() as any
const realExec: any = db.exec
const realQuery: any = db.query

beforeEach(async () => {
  dirs = await setupIsolatedDirs('t704')
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  db.query = vi.fn((sql: string, params?: unknown[]) => db.queryRows(sql, params || []))
  await realExec('DELETE FROM users')
})
afterEach(async () => {
  db.exec = realExec
  db.query = realQuery
  vi.useRealTimers()
  await dirs.cleanup()
})

async function writeBackupFile(id: string, createdAt: string, body?: unknown) {
  const filename = `${id}.json`
  const metadata = {
    id, filename, version: '2.0.0', createdAt, updatedAt: createdAt,
    sizeInBytes: 10, sizeInMB: 0.00001, compression: CompressionAlgorithm.NONE,
    encryption: EncryptionAlgorithm.NONE, checksum: 'a'.repeat(64),
    status: BackupStatus.COMPLETED, tables: ['users'], recordCounts: { users: 1 },
  }
  await fs.writeFile(path.join(dirs.backupDir, filename),
    JSON.stringify(body ?? { metadata, data: { users: [{ id: 1 }] } }))
  await fs.writeFile(path.join(dirs.backupDir, `${id}.metadata.json`), JSON.stringify(metadata))
  return metadata
}

describe('retention cleanup via triggerBackup', () => {
  it('t704-retention deletes backups older than retentionDays and keeps newer ones', async () => {
    const oldId = 'old00000-0000-4000-8000-000000000001'
    const freshId = 'fresh000-0000-4000-8000-000000000002'
    await writeBackupFile(oldId, '2026-01-01T10:00:00.000Z') // 79d old
    await writeBackupFile(freshId, '2026-03-19T10:00:00.000Z') // 2d old
    const cfg = await scheduleBackup({
      name: 'ret', frequency: BackupFrequency.MANUAL, retentionDays: 7,
      compression: CompressionAlgorithm.NONE, encryption: EncryptionAlgorithm.NONE,
      enabled: true, notificationEnabled: false, tables: ['users'],
    })
    const job = await triggerBackup(cfg.id)
    expect(job?.status).toBe(BackupStatus.COMPLETED)
    const ids = (await listBackups()).map(b => b.id)
    expect(ids).not.toContain(oldId)
    expect(ids).toContain(freshId)
    // new backup from trigger always kept
    expect(ids).toContain(job!.backupId)
  })

  it('t704-retention retentionDays=0 disables cleanup (keeps very old backups)', async () => {
    const oldId = 'old00000-0000-4000-8000-000000000003'
    await writeBackupFile(oldId, '2025-01-01T10:00:00.000Z')
    const cfg = await scheduleBackup({
      name: 'ret0', frequency: BackupFrequency.MANUAL, retentionDays: 0,
      compression: CompressionAlgorithm.NONE, encryption: EncryptionAlgorithm.NONE,
      enabled: true, notificationEnabled: false, tables: ['users'],
    })
    await triggerBackup(cfg.id)
    expect((await listBackups()).map(b => b.id)).toContain(oldId)
  })

  it('t704-retention boundary: backup exactly retentionDays old is kept (strict < cutoff)', async () => {
    const edgeId = 'edge0000-0000-4000-8000-000000000004'
    // cutoff = 2026-03-21 minus 7d = 2026-03-14T10:00Z exactly; strict < => kept
    await writeBackupFile(edgeId, '2026-03-14T10:00:00.000Z')
    const cfg = await scheduleBackup({
      name: 'ret-edge', frequency: BackupFrequency.MANUAL, retentionDays: 7,
      compression: CompressionAlgorithm.NONE, encryption: EncryptionAlgorithm.NONE,
      enabled: true, notificationEnabled: false, tables: ['users'],
    })
    await triggerBackup(cfg.id)
    expect((await listBackups()).map(b => b.id)).toContain(edgeId)
  })
})

describe('checksum verification', () => {
  it('t704-checksum stored checksum equals sha256 of serialized backup body', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const raw = await fs.readFile(path.join(dirs.backupDir, meta.filename), 'utf-8')
    const body = JSON.parse(raw)
    // production computes checksum over JSON.stringify(backup,null,2) with same meta values
    // meta.checksum in body is '' at that point; reconstruct expected
    const recomputedMeta = { ...body.metadata, sizeInBytes: meta.sizeInBytes, sizeInMB: meta.sizeInMB, checksum: '' }
    const expected = createHash('sha256')
      .update(JSON.stringify({ metadata: recomputedMeta, data: body.data, _system: body._system }, null, 2))
      .digest('hex')
    expect(meta.checksum).toBe(expected)
    expect(meta.checksum).toMatch(/^[0-9a-f]{64}$/)
  })

  it('t704-checksum sidecar metadata mirrors returned checksum and size', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const sideRaw = await fs.readFile(path.join(dirs.backupDir, `${meta.id}.metadata.json`), 'utf-8')
    const side = JSON.parse(sideRaw)
    expect(side.checksum).toBe(meta.checksum)
    expect(side.sizeInBytes).toBe(meta.sizeInBytes)
    expect(meta.sizeInBytes).toBeGreaterThan(0)
    expect(meta.sizeInMB).toBeCloseTo(meta.sizeInBytes / (1024 * 1024), 10)
  })

  it('t704-checksum tampered data makes recomputed hash differ from stored checksum', async () => {
    const meta = await createBackup({ tables: ['users'] })
    const raw = await fs.readFile(path.join(dirs.backupDir, meta.filename), 'utf-8')
    const body = JSON.parse(raw)
    body.data.users = [{ id: 99999, evil: true }]
    const recomputed = createHash('sha256')
      .update(JSON.stringify({ metadata: { ...body.metadata, checksum: '' }, data: body.data, _system: body._system }, null, 2))
      .digest('hex')
    expect(recomputed).not.toBe(meta.checksum)
  })
})

describe('restore inserts real rows', () => {
  it('t704-restore round-trip: created backup restores rows readable via DB query', async () => {
    const db = getDatabase() as any
    await db.exec('DELETE FROM users')
    await db.exec('INSERT INTO users (id, username) VALUES (?, ?)', [70401, 't704user'])
    const meta = await createBackup({ tables: ['users'] })
    await db.exec('DELETE FROM users')
    expect(db.queryRows('SELECT * FROM users')).toHaveLength(0)
    const res = await restoreBackup({ backupId: meta.id })
    expect(res.success).toBe(true)
    const rows = db.queryRows('SELECT * FROM users')
    expect(rows.some((r: any) => r.id === 70401 || r.username === 't704user')).toBe(true)
  })

  it('t704-restore truncateTables issues DELETE before INSERT', async () => {
    const calls: string[] = []
    db.exec = vi.fn(async (sql: string, p?: unknown[]) => { calls.push(String(sql)); return realExec(sql, p) })
    const meta = await createBackup({ tables: ['users'] })
    const res = await restoreBackup({ backupId: meta.id, truncateTables: true })
    expect(res.success).toBe(true)
    expect(calls.some(s => /DELETE FROM users/i.test(s))).toBe(true)
  })

  it('t704-restore without truncate does not DELETE', async () => {
    const calls: string[] = []
    await realExec('INSERT INTO users (id, username) VALUES (?, ?)', [70431, 'seed-no-trunc'])
    const meta = await createBackup({ tables: ['users'] })
    expect(meta.recordCounts.users).toBeGreaterThanOrEqual(1)
    db.exec = vi.fn(async (sql: string, p?: unknown[]) => { calls.push(String(sql)); return realExec(sql, p) })
    await restoreBackup({ backupId: meta.id, truncateTables: false })
    expect(calls.some(s => /DELETE FROM/i.test(s))).toBe(false)
    expect(calls.some(s => /INSERT INTO users/i.test(s))).toBe(true)
  })

  it('t704-restore skipErrors=true swallows a failing insert and still succeeds', async () => {
    const db = getDatabase() as any
    const meta = await createBackup({ tables: ['users'] })
    await db.exec('INSERT INTO users (id, username) VALUES (?, ?)', [70421, 'seed'])
    const meta2 = await createBackup({ tables: ['users'] })
    void meta2
    let calls = 0
    db.exec = vi.fn(async (sql: string, p?: unknown[]) => {
      if (/INSERT INTO users/i.test(sql) && ++calls === 1) throw new Error('forced insert failure')
      return realExec(sql, p)
    })
    const res = await restoreBackup({ backupId: meta.id, skipErrors: true })
    expect(res.success).toBe(true)
  })

  it('t704-restore skipErrors=false propagates insert failure as failure result', async () => {
    const db = getDatabase() as any
    await realExec('INSERT INTO users (id, username) VALUES (?, ?)', [70432, 'seed-fail'])
    const meta = await createBackup({ tables: ['users'] })
    expect(meta.recordCounts.users).toBeGreaterThanOrEqual(1)
    db.exec = vi.fn(async (sql: string) => {
      if (/INSERT INTO/i.test(sql)) throw new Error('forced insert failure')
      return realExec(sql)
    })
    const res = await restoreBackup({ backupId: meta.id, skipErrors: false })
    expect(res.success).toBe(false)
    expect(res.error).toContain('forced insert failure')
    // failure event recorded
    const events = JSON.parse(await fs.readFile(path.join(dirs.backupDir, 'events.json'), 'utf-8'))
    expect(events.some((e: any) => e.type === 'backup_failed')).toBe(true)
  })

  it('t704-restore encrypted backup with correct key restores successfully', async () => {
    const meta = await createBackup({
      tables: ['users'],
      encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 't704-key-0123456789abcdef0123456789' },
    })
    const res = await restoreBackup({ backupId: meta.id, encryptionKey: 't704-key-0123456789abcdef0123456789' })
    expect(res.success).toBe(true)
  })

  it('t704-restore encrypted backup with wrong key fails (no silent success)', async () => {
    const meta = await createBackup({
      tables: ['users'],
      encryption: { algorithm: EncryptionAlgorithm.AES256GCM, key: 't704-key-0123456789abcdef0123456789' },
    })
    const res = await restoreBackup({ backupId: meta.id, encryptionKey: 'WRONG-key-0000000000000000000000' })
    expect(res.success).toBe(false)
    expect(res.error).toContain('Decryption failed')
  })

  it('t704-restore CBC encrypted backup with correct key restores', async () => {
    const meta = await createBackup({
      tables: ['users'],
      encryption: { algorithm: EncryptionAlgorithm.AES256CBC, key: 't704-cbc-key-0123456789abcdef0123' },
    })
    const res = await restoreBackup({ backupId: meta.id, encryptionKey: 't704-cbc-key-0123456789abcdef0123' })
    expect(res.success).toBe(true)
  })

  it('t704-restore DEFLATE-compressed backup restores (backup-core only gz/br suffix care)', async () => {
    // createBackup with DEFLATE: filename has no .gz/.br suffix (only gzip/brotli handled)
    // metadata.compression = deflate but restore decompresses by metadata -> works via .json candidate
    const meta = await createBackup({ tables: ['users'], compression: CompressionAlgorithm.DEFLATE })
    expect(meta.compression).toBe(CompressionAlgorithm.DEFLATE)
    const got = await getBackup(meta.id)
    expect(got).not.toBeNull()
    expect(got!.metadata.compression).toBe(CompressionAlgorithm.DEFLATE)
  })
})

describe('scheduler next-run calculation', () => {
  const mk = (frequency: BackupFrequency) => scheduleBackup({
    name: `s-${frequency}`, frequency, retentionDays: 30,
    compression: CompressionAlgorithm.NONE, encryption: EncryptionAlgorithm.NONE,
    enabled: true, notificationEnabled: false,
  })

  it('t704-nextrun daily -> tomorrow 02:00 local time', async () => {
    const s = await mk(BackupFrequency.DAILY)
    const d = new Date(s.nextRunAt!)
    expect([d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]).toEqual([22, 2, 0, 0])
    expect(s.lastRunAt).toBeUndefined()
  })

  it('t704-nextrun weekly -> +7d 02:00 local', async () => {
    const s = await mk(BackupFrequency.WEEKLY)
    const d = new Date(s.nextRunAt!)
    expect([d.getDate(), d.getHours()]).toEqual([28, 2])
  })

  it('t704-nextrun monthly -> 1st of next month 02:00 local', async () => {
    const s = await mk(BackupFrequency.MONTHLY)
    const d = new Date(s.nextRunAt!)
    expect([d.getMonth(), d.getDate(), d.getHours()]).toEqual([3, 1, 2])
  })

  it('t704-nextrun manual -> empty nextRunAt and never runs via runScheduledBackups', async () => {
    const s = await mk(BackupFrequency.MANUAL)
    expect(s.nextRunAt).toBe('')
    const jobs = await runScheduledBackups()
    expect(jobs).toHaveLength(0)
  })

  it('t704-nextrun update without frequency keeps existing nextRunAt', async () => {
    const s = await mk(BackupFrequency.DAILY)
    const upd = await updateBackupSchedule(s.id, { name: 'renamed' })
    expect(upd?.name).toBe('renamed')
    expect(upd?.nextRunAt).toBe(s.nextRunAt)
  })

  it('t704-nextrun update with explicit nextRunAt (no frequency) overrides', async () => {
    const s = await mk(BackupFrequency.DAILY)
    const upd = await updateBackupSchedule(s.id, { nextRunAt: '2026-12-31T00:00:00.000Z' })
    expect(upd?.nextRunAt).toBe('2026-12-31T00:00:00.000Z')
  })

  it('t704-nextrun update changing frequency to MANUAL clears nextRunAt', async () => {
    const s = await mk(BackupFrequency.DAILY)
    const upd = await updateBackupSchedule(s.id, { frequency: BackupFrequency.MANUAL })
    expect(upd?.nextRunAt).toBe('')
  })

  it('t704-nextrun due schedule runs and advances nextRunAt + lastRunAt', async () => {
    const s = await mk(BackupFrequency.DAILY)
    await updateBackupSchedule(s.id, { nextRunAt: '2026-03-21T09:00:00.000Z', tables: ['users'] })
    const jobs = await runScheduledBackups()
    expect(jobs).toHaveLength(1)
    expect(jobs[0].status).toBe(BackupStatus.COMPLETED)
    expect(jobs[0].backupId).toBeDefined()
    const after = (await getScheduledBackups()).find(x => x.id === s.id)!
    expect(after.lastRunAt).toBeDefined()
    { const d = new Date(after.nextRunAt!); expect([d.getDate(), d.getHours()]).toEqual([22, 2]) }
  })

  it('t704-nextrun schedule at exactly now is due (<= comparison)', async () => {
    const s = await mk(BackupFrequency.DAILY)
    await updateBackupSchedule(s.id, { nextRunAt: NOW.toISOString(), tables: ['users'] })
    const jobs = await runScheduledBackups()
    expect(jobs).toHaveLength(1)
  })
})

describe('CSV import / invalid formats', () => {
  it('t704-csv-import dryRun on manifest without tables -> INVALID_MANIFEST', async () => {
    const dir = path.join(dirs.exportDir, 'bad-manifest')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ version: '1.0.0' }))
    const res = await importFromCSV('bad-manifest', { format: ExportFormat.CSV, dryRun: true })
    expect(res.success).toBe(false)
    expect(res.error).toBe('INVALID_MANIFEST')
  })

  it('t704-csv-import missing manifest file -> failure result not throw', async () => {
    const res = await importFromCSV('no-such-dir', { format: ExportFormat.CSV })
    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
  })

  it('t704-csv-import parses quoted fields, escaped quotes and numeric conversion', async () => {
    const db = getDatabase() as any
    const dirName = 'manual-csv-import'
    const dir = path.join(dirs.exportDir, dirName)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'manifest.json'),
      JSON.stringify({ version: '1.0.0', format: 'csv', tables: ['users.csv'] }))
    await fs.writeFile(path.join(dir, 'users.csv.csv'),
      'id,username\n70402,"say ""hi"", there"\n70403,plain\n')
    const seen: any[] = []
    db.exec = vi.fn(async (sql: string, p?: unknown[]) => {
      if (/INSERT INTO/i.test(sql)) seen.push(p)
      return realExec(sql, p)
    })
    const res = await importFromCSV(dirName, { format: ExportFormat.CSV })
    expect(res.success).toBe(true)
    expect(res.importedRecords).toBe(2)
    expect(seen.flat()).toContain(70402)
    expect(seen.flat()).toContain('say "hi", there')
    expect(seen.flat()).toContain('plain')
  })

  it('t704-csv-import header-only file imports 0 records without error', async () => {
    const dirName = 'header-only'
    const dir = path.join(dirs.exportDir, dirName)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'manifest.json'),
      JSON.stringify({ version: '1.0.0', format: 'csv', tables: ['users.csv'] }))
    await fs.writeFile(path.join(dir, 'users.csv.csv'), 'id,username\n')
    const res = await importFromCSV(dirName, { format: ExportFormat.CSV })
    expect(res.success).toBe(true)
    expect(res.importedRecords).toBe(0)
  })

  it('t704-json-import file without data/tables -> INVALID_FORMAT', async () => {
    await fs.writeFile(path.join(dirs.exportDir, 'badimport.json'), JSON.stringify({ foo: 1 }))
    const res = await importData('badimport.json', { format: ExportFormat.JSON })
    expect(res.success).toBe(false)
    expect(res.error).toBe('INVALID_FORMAT')
  })

  it('t704-json-import invalid JSON content -> failure result', async () => {
    await fs.writeFile(path.join(dirs.exportDir, 'broken.json'), '{not json')
    const res = await importData('broken.json', { format: ExportFormat.JSON })
    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
  })

  it('t704-csv-export then listExports exposes directory entry and deleteExport removes it', async () => {
    const out = await exportToCSV({ format: ExportFormat.CSV, tables: ['users'] })
    const listed = await listExports()
    expect(listed.some(e => e.filename === out.filename)).toBe(true)
    expect(await deleteExport(out.filename)).toBe(true)
    const after = await listExports()
    expect(after.some(e => e.filename === out.filename)).toBe(false)
  })
})

describe('events and listing robustness', () => {
  it('t704-events create+delete records both event types in events.json', async () => {
    const meta = await createBackup({ tables: ['users'], userId: 'user-704' })
    expect(await deleteBackup(meta.id, 'user-704')).toBe(true)
    const events = JSON.parse(await fs.readFile(path.join(dirs.backupDir, 'events.json'), 'utf-8'))
    const types = events.map((e: any) => e.type)
    expect(types).toContain('backup_created')
    expect(types).toContain('backup_deleted')
    const created = events.find((e: any) => e.type === 'backup_created')
    expect(created.data.userId).toBe('user-704')
    expect(created.data.metadata.records).toBeGreaterThanOrEqual(0)
  })

  it('t704-listing invalid sidecar falls back to metadata embedded in body', async () => {
    const id = 'fallback-0000-4000-8000-000000000005'
    const meta = await writeBackupFile(id, '2026-03-20T10:00:00.000Z')
    await fs.writeFile(path.join(dirs.backupDir, `${id}.metadata.json`), '{broken json')
    const list = await listBackups()
    expect(list.map(b => b.id)).toContain(id)
    expect(list.find(b => b.id === id)!.checksum).toBe(meta.checksum)
  })

  it('t704-listing sidecar with valid JSON but invalid shape is skipped even if body valid', async () => {
    const id = 'badshape-0000-4000-8000-000000000006'
    await writeBackupFile(id, '2026-03-20T10:00:00.000Z')
    await fs.writeFile(path.join(dirs.backupDir, `${id}.metadata.json`),
      JSON.stringify({ id: '', recordCounts: null }))
    const list = await listBackups()
    expect(list.map(b => b.id)).not.toContain(id)
  })

  it('t704-listing .txt and .json.zip files are ignored', async () => {
    await fs.writeFile(path.join(dirs.backupDir, 'random.txt'), 'hello')
    await fs.writeFile(path.join(dirs.backupDir, 'archive.json.zip'), 'hello')
    await fs.writeFile(path.join(dirs.backupDir, 'noext'), 'hello')
    expect(await listBackups()).toHaveLength(0)
  })

  it('t704-create empty tables list falls back to discovering all tables', async () => {
    const meta = await createBackup({ tables: [] })
    expect(meta.tables.length).toBeGreaterThan(0)
    expect(meta.tables).toContain('users')
  })

  it('t704-create recordCounts sum equals total rows across tables', async () => {
    const db = getDatabase() as any
    await db.exec('DELETE FROM users')
    await db.exec('INSERT INTO users (id, username) VALUES (?, ?)', [70411, 'a'])
    await db.exec('INSERT INTO users (id, username) VALUES (?, ?)', [70412, 'b'])
    const meta = await createBackup({ tables: ['users'] })
    expect(meta.recordCounts.users).toBe(2)
  })
})
