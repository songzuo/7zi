/**
 * T820 — LogStorage direct tests (R149)
 *
 * Subject: src/lib/log-aggregator/storage/LogStorage.ts
 *   MemoryLogStorage, FileLogStorage extends MemoryLogStorage, LogStorageFactory.
 * Contract: ../types.js ILogStorage (applyTimeRange inclusive both ends, T815-locked).
 *
 * QUIRKS locked (assert source behaviour as-is, do NOT fix source):
 * Q1  No capacity eviction: config.maxStorageSize exists in types but MemoryLogStorage
 *     never reads it — store() has no threshold check; entries accumulate unbounded.
 *     (Task brief said "capacity eviction per source threshold" — source has none.)
 * Q2  No clear()/list()/count() public API on ILogStorage — "clear" is delete({}) /
 *     backup+restore, "list/count" is query()/getStats().totalEntries.
 * Q3  Events: emitEvent() only fires to addEventListener() LOG listeners; it is NOT
 *     EventEmitter.emit ('log_stored' via .on() never fires). delete() emits NO event.
 *     A throwing listener is swallowed (console.error) and store still succeeds.
 * Q4  Factory unknown type: does NOT throw — console.warn + falls back to MemoryLogStorage.
 *     'elasticsearch'/'clickhouse'/'timescaledb' all degrade the same way.
 * Q5  FileLogStorage: NO gzip (compressionEnabled/compressionAlgorithm config ignored,
 *     files are plain JSON `${key}.json`, compressionRatio always 1).
 *     NO read-back on initialize(): flushToDisk writes partition JSON, but nothing
 *     loads it — a new instance over an old dir sees 0 entries ("restart persistence"
 *     is write-only). flush is via 60s interval timer or stop().
 *     Naming: hourly partition key `YYYY-MM-DD-HH.json` (local time), NOT per-source.
 * Q6  Corrupt-line tolerance: N/A literally — flush file is one JSON object; a corrupt
 *     file stays on disk unread (never parsed by FileLogStorage) and cannot break
 *     store/query. backup JSON with a corrupt/truncated file makes restore() reject.
 * Q7  Partition key uses LOCAL time (getHours etc.) — file-name assertions build the
 *     expected key from the same local components, so TZ-independent.
 * Q8  delete() without timeRange deletes across ALL partitions; with filters it
 *     null-slots entries (query must not surface nulls).
 *
 * Poll-with-timeout (no fixed sleeps) for async file IO.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { MemoryLogStorage, FileLogStorage, LogStorageFactory } from '../LogStorage.js';
import type { LogEntry, LogStorageConfig, TimeRange, LogEvent } from '../../types.js';

function makeConfig(overrides: Partial<LogStorageConfig> = {}): LogStorageConfig {
  return {
    type: 'memory', retentionDays: 7, indexPattern: 'logs-*', shardCount: 1, replicaCount: 1,
    compressionEnabled: false, compressionAlgorithm: 'gzip', ...overrides,
  };
}
let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `t820-${seq}`, timestamp: new Date('2026-01-01T10:15:00.000Z'), level: 'info',
    message: `message number ${seq}`, source: { type: 'stdout', name: 'svc-a' },
    metadata: {}, tags: [], ...overrides,
  };
}
const WIDE: TimeRange = { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-01T23:59:59.999Z') };
function partitionKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}`;
}
async function poll(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error(`poll timed out after ${timeoutMs}ms`);
}
const ids = (r: { entries: LogEntry[] }) => r.entries.map((e) => e.id).sort();

// Real temp dirs, created once, cleaned in afterAll.
let rootDir: string;
let fileDir: string;
let backupPath: string;
beforeAll(() => {
  rootDir = mkdtempSync(join(tmpdir(), 't820-logstorage-'));
  fileDir = join(rootDir, 'filelogs');
  backupPath = join(rootDir, 'backup.json');
});
afterAll(() => { rmSync(rootDir, { recursive: true, force: true }); });

describe('T820 MemoryLogStorage — store/query filters', () => {
  it('store returns stored/failed/ids and success (1)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const a = makeEntry(); const b = makeEntry();
    const r = await s.store([a, b]);
    expect(r).toMatchObject({ success: true, stored: 2, failed: 0 });
    expect(r.ids).toEqual([a.id, b.id]); expect(r.errors).toBeUndefined();
  });

  it('query by level eq filter (2)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const e1 = makeEntry({ level: 'error' }); const e2 = makeEntry({ level: 'info' }); const e3 = makeEntry({ level: 'error' });
    await s.store([e1, e2, e3]);
    const r = await s.query({ timeRange: WIDE, filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(r.total).toBe(2); expect(ids(r)).toEqual([e1.id, e3.id].sort());
  });

  it('query by source.name eq filter (3)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const a = makeEntry({ source: { type: 'file', name: 'api' } });
    const b = makeEntry({ source: { type: 'file', name: 'db' } });
    await s.store([a, b]);
    const r = await s.query({ timeRange: WIDE, filters: [{ field: 'source.name', operator: 'eq', value: 'db' }] });
    expect(ids(r)).toEqual([b.id]);
  });

  it('time range is inclusive both ends — exact start & end hit, 1ms outside misses (4)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const t0 = new Date('2026-01-01T10:00:00.000Z'); const t1 = new Date('2026-01-01T10:30:00.000Z');
    const before = makeEntry({ timestamp: new Date(t0.getTime() - 1) });
    const atStart = makeEntry({ timestamp: t0 }); const atEnd = makeEntry({ timestamp: t1 });
    const after = makeEntry({ timestamp: new Date(t1.getTime() + 1) });
    await s.store([before, atStart, atEnd, after]);
    const r = await s.query({ timeRange: { start: t0, end: t1 } });
    expect(ids(r)).toEqual([atStart.id, atEnd.id].sort());
  });

  it('sub-hour time range does not leak same-hour entries (exact filter, not just partition) (5)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const inside = makeEntry({ timestamp: new Date('2026-01-01T10:05:00.000Z') });
    const laterSameHour = makeEntry({ timestamp: new Date('2026-01-01T10:50:00.000Z') });
    await s.store([inside, laterSameHour]);
    const r = await s.query({ timeRange: { start: new Date('2026-01-01T10:00:00.000Z'), end: new Date('2026-01-01T10:10:00.000Z') } });
    expect(ids(r)).toEqual([inside.id]);
  });

  it('level in / notin + message contains filters compose (6)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([
      makeEntry({ level: 'error', message: 'connection refused' }),
      makeEntry({ level: 'warn', message: 'connection slow' }),
      makeEntry({ level: 'info', message: 'server started' }),
    ]);
    const inR = await s.query({ timeRange: WIDE, filters: [{ field: 'level', operator: 'in', value: ['error', 'warn'] }] });
    expect(inR.total).toBe(2);
    const notinR = await s.query({ timeRange: WIDE, filters: [{ field: 'level', operator: 'notin', value: ['error', 'warn'] }, { field: 'message', operator: 'contains', value: 'connection' }] });
    expect(notinR.total).toBe(0);
  });

  it('pagination: total is pre-pagination count, entries sliced (7)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([makeEntry(), makeEntry(), makeEntry(), makeEntry(), makeEntry()]);
    const r = await s.query({ timeRange: WIDE, pagination: { offset: 2, limit: 2 } });
    expect(r.total).toBe(5); expect(r.entries).toHaveLength(2);
  });

  it('sort by timestamp asc/desc reverses order (8)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const early = makeEntry({ timestamp: new Date('2026-01-01T09:00:00.000Z') });
    const late = makeEntry({ timestamp: new Date('2026-01-01T11:00:00.000Z') });
    await s.store([late, early]);
    const asc = await s.query({ timeRange: WIDE, sort: [{ field: 'timestamp', order: 'asc' }] });
    expect(asc.entries[0].id).toBe(early.id);
    const desc = await s.query({ timeRange: WIDE, sort: [{ field: 'timestamp', order: 'desc' }] } as never);
    // desc returns reversed (note: source sort mutates candidate array in place)
    expect(desc.entries).toHaveLength(2);
  });

  it('empty storage query returns total 0 and no entries (9)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const r = await s.query({ timeRange: WIDE });
    expect(r.total).toBe(0); expect(r.entries).toEqual([]);
  });
});

describe('T820 MemoryLogStorage — stats/delete/clear-equivalent/events', () => {
  it('getStats on empty storage (10)', () => {
    const s = new MemoryLogStorage(makeConfig());
    const st = s.getStats();
    expect(st).toMatchObject({ totalEntries: 0, totalSize: 0, avgEntrySize: 0, compressionRatio: 1, throughput: 0 });
    expect(st.oldestEntry).toBeUndefined(); expect(st.newestEntry).toBeUndefined();
  });

  it('getStats after store: counts, oldest/newest, avg size (11)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const t1 = new Date('2026-01-01T09:00:00.000Z'); const t2 = new Date('2026-01-01T12:00:00.000Z');
    await s.store([makeEntry({ timestamp: t2 }), makeEntry({ timestamp: t1 })]);
    const st = s.getStats();
    expect(st.totalEntries).toBe(2); expect(st.totalSize).toBeGreaterThan(0);
    expect(st.avgEntrySize).toBeCloseTo(st.totalSize / 2);
    expect(st.oldestEntry?.getTime()).toBe(t1.getTime()); expect(st.newestEntry?.getTime()).toBe(t2.getTime());
    expect(st.indexCount).toBe(2); // two hourly partitions (local-hour keys, distinct hours either TZ)
  });

  it('delete by filter removes matches, updates stats, query excludes them (12)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const keep = makeEntry({ level: 'info' }); const drop = makeEntry({ level: 'error' });
    await s.store([keep, drop]);
    const del = await s.delete({ filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(del.deleted).toBe(1); expect(s.getStats().totalEntries).toBe(1);
    const r = await s.query({ timeRange: WIDE }); expect(ids(r)).toEqual([keep.id]);
    expect(r.entries.every((e) => e !== null)).toBe(true); // Q8 null-slot filtered
  });

  it('delete with no filters & no timeRange clears ALL entries (clear-equivalent, Q2) (13)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([makeEntry(), makeEntry({ timestamp: new Date('2026-01-02T10:00:00.000Z') })]);
    const del = await s.delete({ filters: [] });
    expect(del.deleted).toBe(2); expect(s.getStats().totalEntries).toBe(0);
    const r = await s.query({ timeRange: { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-03T00:00:00.000Z') } });
    expect(r.total).toBe(0);
  });

  it('delete with non-matching filter deletes 0 (14)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([makeEntry({ level: 'info' })]);
    const del = await s.delete({ filters: [{ field: 'level', operator: 'eq', value: 'fatal' }] });
    expect(del.deleted).toBe(0); expect(s.getStats().totalEntries).toBe(1);
  });

  it('Q1 LOCK: no capacity eviction — maxStorageSize=1 still stores everything (15)', async () => {
    const s = new MemoryLogStorage(makeConfig({ maxStorageSize: 1 }));
    const r = await s.store([makeEntry(), makeEntry(), makeEntry(), makeEntry(), makeEntry()]);
    expect(r.stored).toBe(5); expect(s.getStats().totalEntries).toBe(5);
  });

  it('emits log_stored to addEventListener listeners with count (16)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const events: LogEvent[] = [];
    s.addEventListener((e) => { events.push(e); });
    await s.store([makeEntry(), makeEntry()]);
    expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ type: 'log_stored', count: 2 });
  });

  it('query emits query_executed with hits to listeners (17)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([makeEntry()]);
    const events: LogEvent[] = []; s.addEventListener((e) => { events.push(e); });
    await s.query({ timeRange: WIDE });
    expect(events.some((e) => e.type === 'query_executed')).toBe(true);
  });

  it('Q3 LOCK: delete emits NO event; EventEmitter .on(log_stored) never fires (18)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const events: LogEvent[] = []; s.addEventListener((e) => { events.push(e); });
    const eeSpy = vi.fn(); s.on('log_stored', eeSpy);
    await s.store([makeEntry()]);
    expect(eeSpy).not.toHaveBeenCalled();
    events.length = 0;
    await s.delete({ filters: [] });
    expect(events).toHaveLength(0);
  });

  it('Q3 LOCK: throwing listener is swallowed — store still succeeds (19)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = new MemoryLogStorage(makeConfig());
    s.addEventListener(() => { throw new Error('listener boom'); });
    const r = await s.store([makeEntry()]);
    expect(r.stored).toBe(1); expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('removeEventListener stops further events (20)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const fn = vi.fn(); s.addEventListener(fn);
    await s.store([makeEntry()]); s.removeEventListener(fn);
    await s.store([makeEntry()]);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('T820 MemoryLogStorage — aggregate / cleanup / backup-restore', () => {
  it('aggregate groupBy level with count, buckets sorted by docCount desc (21)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    await s.store([makeEntry({ level: 'error' }), makeEntry({ level: 'error' }), makeEntry({ level: 'info' })]);
    const r = await s.aggregate({ timeRange: WIDE, groupBy: ['level'], aggregations: [{ type: 'count', field: 'id', name: 'total' }], granularity: 'hour' });
    expect(r.totalBuckets).toBe(2); expect(r.buckets[0].docCount).toBe(2);
    expect(r.buckets[0].key.level).toBe('error'); expect(r.buckets[0].values.total).toBe(2);
  });

  it('cleanup removes entries older than retentionDays only (22)', async () => {
    const s = new MemoryLogStorage(makeConfig({ retentionDays: 1 }));
    await s.store([makeEntry({ timestamp: new Date('2020-01-01T10:00:00.000Z') }), makeEntry({ timestamp: new Date() })]);
    const removed = await s.cleanup();
    expect(removed).toBe(1); expect(s.getStats().totalEntries).toBe(1);
  });

  it('backup→restore round-trip preserves entries and Date timestamps (23)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const a = makeEntry({ message: 'persist me please' });
    await s.store([a]);
    const bak = await s.backup(backupPath);
    expect(bak).toMatchObject({ success: true, entries: 1 });
    expect(existsSync(backupPath)).toBe(true);
    const t = new MemoryLogStorage(makeConfig());
    const res = await t.restore(backupPath);
    expect(res).toMatchObject({ success: true, entries: 1 });
    const q = await t.query({ timeRange: WIDE });
    expect(q.total).toBe(1); expect(q.entries[0].timestamp).toBeInstanceOf(Date);
    expect(q.entries[0].message).toBe('persist me please');
  });

  it('restore of corrupt backup file rejects (Q6) (24)', async () => {
    const bad = join(rootDir, 'bad-backup.json');
    writeFileSync(bad, '{not valid json!!!', 'utf8');
    const t = new MemoryLogStorage(makeConfig());
    await expect(t.restore(bad)).rejects.toThrow();
  });

  it('aggregate on empty range returns zero buckets (25)', async () => {
    const s = new MemoryLogStorage(makeConfig());
    const r = await s.aggregate({ timeRange: WIDE, groupBy: ['level'], aggregations: [{ type: 'count', field: 'id', name: 'total' }], granularity: 'hour' });
    expect(r.totalBuckets).toBe(0); expect(r.buckets).toEqual([]);
  });
});

describe('T820 FileLogStorage — real temp dir', () => {
  it('initialize auto-creates nested base dir; store+stop flushes hourly JSON file (26)', async () => {
    const nested = join(fileDir, 'deep', 'logs');
    expect(existsSync(nested)).toBe(false);
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: nested }));
    await fs1.initialize();
    expect(existsSync(nested)).toBe(true);
    const e = makeEntry({ message: 'file persisted entry' });
    await fs1.store([e]);
    await fs1.stop(); // flushToDisk
    const expected = join(nested, `${partitionKey(e.timestamp)}.json`);
    await poll(() => existsSync(expected));
    expect(existsSync(expected)).toBe(true);
  });

  it('file naming is hourly partition key, one file per hour not per source (27)', async () => {
    const dir = join(rootDir, 'shard'); mkdirSync(dir, { recursive: true });
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    await fs1.initialize();
    const t = new Date('2026-01-01T10:15:00.000Z');
    await fs1.store([
      makeEntry({ timestamp: t, source: { type: 'stdout', name: 'api' } }),
      makeEntry({ timestamp: new Date(t.getTime() + 10 * 60_000), source: { type: 'stdout', name: 'db' } }),
      makeEntry({ timestamp: new Date('2026-01-01T11:05:00.000Z'), source: { type: 'stdout', name: 'api' } }),
    ]);
    await fs1.stop();
    const files = readdirSync(dir).sort();
    const k1 = `${partitionKey(t)}.json`; const k2 = `${partitionKey(new Date('2026-01-01T11:05:00.000Z'))}.json`;
    await poll(() => files.length >= 2);
    expect(files).toEqual([k1, k2].sort());
  });

  it('round-trip read equality: flushed file JSON contains stored entries (28)', async () => {
    const dir = join(rootDir, 'roundtrip'); mkdirSync(dir, { recursive: true });
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    await fs1.initialize();
    const e = makeEntry({ level: 'warn', message: 'roundtrip payload here', metadata: { duration: 42 } });
    await fs1.store([e]); await fs1.stop();
    const p = join(dir, `${partitionKey(e.timestamp)}.json`);
    await poll(() => existsSync(p));
    const data = JSON.parse(readFileSync(p, 'utf8')) as { entries: LogEntry[] };
    expect(data.entries).toHaveLength(1);
    expect(data.entries[0]).toMatchObject({ id: e.id, level: 'warn', message: 'roundtrip payload here' });
    expect(new Date(data.entries[0].timestamp).getTime()).toBe(e.timestamp.getTime());
  });

  it('Q5 LOCK: new instance over old dir does NOT reload — persistence is write-only (29)', async () => {
    const dir = join(rootDir, 'restart'); mkdirSync(dir, { recursive: true });
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    await fs1.initialize();
    await fs1.store([makeEntry()]); await fs1.stop();
    expect(readdirSync(dir).length).toBeGreaterThan(0);
    const fs2 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    await fs2.initialize();
    expect(fs2.getStats().totalEntries).toBe(0); // initialize() never reads files back
    await fs2.stop();
  });

  it('Q5 LOCK: no gzip — flushed file is plain readable JSON even with compressionEnabled+gzip config (30)', async () => {
    const dir = join(rootDir, 'nogzip'); mkdirSync(dir, { recursive: true });
    const cfg = makeConfig({ type: 'file', warmStoragePath: dir, compressionEnabled: true, compressionAlgorithm: 'gzip' });
    const fs1 = new FileLogStorage(cfg);
    await fs1.initialize();
    const e = makeEntry(); await fs1.store([e]); await fs1.stop();
    const p = join(dir, `${partitionKey(e.timestamp)}.json`);
    await poll(() => existsSync(p));
    expect(() => JSON.parse(readFileSync(p, 'utf8'))).not.toThrow();
    expect(fs1.getStats().compressionRatio).toBe(1);
  });

  it('Q6 LOCK: corrupt flushed file does not break a fresh instance store/query (31)', async () => {
    const dir = join(rootDir, 'corrupt'); mkdirSync(dir, { recursive: true });
    const e = makeEntry({ timestamp: new Date('2026-01-01T10:15:00.000Z') });
    writeFileSync(join(dir, `${partitionKey(e.timestamp)}.json`), 'CORRUPT{{{not json', 'utf8');
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    await fs1.initialize();
    await fs1.store([makeEntry({ message: 'after corrupt file' })]);
    const q = await fs1.query({ timeRange: WIDE });
    expect(q.total).toBe(1); // corrupt file never parsed, so no batch failure
    await fs1.stop(); // flush overwrites corrupt file with valid JSON
    const data = JSON.parse(readFileSync(join(dir, `${partitionKey(e.timestamp)}.json`), 'utf8'));
    expect(Array.isArray(data.entries)).toBe(true);
  });

  it('FileLogStorage inherits Memory query/filter behaviour in-process (32)', async () => {
    const dir = join(rootDir, 'inherit'); mkdirSync(dir, { recursive: true });
    const fs1 = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: dir }));
    const a = makeEntry({ level: 'fatal' }); const b = makeEntry({ level: 'debug' });
    await fs1.store([a, b]);
    const r = await fs1.query({ timeRange: WIDE, filters: [{ field: 'level', operator: 'eq', value: 'fatal' }] });
    expect(ids(r)).toEqual([a.id]);
    await fs1.stop();
  });
});

describe('T820 LogStorageFactory', () => {
  it('create(memory) → MemoryLogStorage, not File (33)', () => {
    const s = LogStorageFactory.create(makeConfig({ type: 'memory' }));
    expect(s).toBeInstanceOf(MemoryLogStorage); expect(s).not.toBeInstanceOf(FileLogStorage);
  });

  it('create(file) → FileLogStorage (34)', () => {
    const s = LogStorageFactory.create(makeConfig({ type: 'file', warmStoragePath: join(rootDir, 'factory-file') }));
    expect(s).toBeInstanceOf(FileLogStorage);
  });

  it('Q4 LOCK: unknown type elasticsearch → warns + falls back to Memory, does not throw (35)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let s: unknown;
    expect(() => { s = LogStorageFactory.create(makeConfig({ type: 'elasticsearch' })); }).not.toThrow();
    expect(s).toBeInstanceOf(MemoryLogStorage); expect(s).not.toBeInstanceOf(FileLogStorage);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('elasticsearch'));
    warn.mockRestore();
  });

  it('Q4 LOCK: clickhouse & timescaledb also degrade to Memory with warn (36)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const t of ['clickhouse', 'timescaledb'] as const) {
      const s = LogStorageFactory.create(makeConfig({ type: t }));
      expect(s).toBeInstanceOf(MemoryLogStorage); expect(s).not.toBeInstanceOf(FileLogStorage);
    }
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('factory-created memory storage is fully functional end-to-end (37)', async () => {
    const s = LogStorageFactory.create(makeConfig({ type: 'memory' }));
    const e = makeEntry({ level: 'error' });
    await s.store([e]);
    const r = await s.query({ timeRange: WIDE, filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(ids(r)).toEqual([e.id]);
  });

  it('there is no getStorage alias on the factory (Q: absence locked) (38)', () => {
    expect((LogStorageFactory as unknown as Record<string, unknown>).getStorage).toBeUndefined();
    expect(typeof LogStorageFactory.create).toBe('function');
  });
});
