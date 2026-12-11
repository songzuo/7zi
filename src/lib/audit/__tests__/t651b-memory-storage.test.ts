import { describe, it, expect, afterEach, vi } from 'vitest';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import type { AuditLogEntry } from '../types.js';

const entry = (over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'a1', userId: 'u1', username: 'alice', action: 'CREATE', resource: 'users',
  resourceId: 'r1', status: 'success', ipAddress: '1.2.3.4',
  timestamp: new Date('2026-01-01T10:00:00Z'), ...over,
});

afterEach(() => vi.useRealTimers());

describe('T651b MemoryAuditStorage', () => {
  it('addBatch empty is no-op query total 0', async () => {
    const s = new MemoryAuditStorage(10); await s.addBatch([]);
    expect(await s.query({})).toMatchObject({ total: 0, logs: [], offset: 0, limit: 100 });
  });
  it('duplicate id: map overwrites but time list duplicates (documented actual)', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry()); await s.add(entry({ resource: 'changed' }));
    const r = await s.query({});
    expect(r.total).toBe(2); // logsByTimestamp pushes again
    expect(await s.getById('a1')).toMatchObject({ resource: 'changed' });
  });
  it('maxLogs eviction evicts oldest by timestamp', async () => {
    const s = new MemoryAuditStorage(2);
    await s.add(entry({ id: 'old', timestamp: new Date('2026-01-01T00:00:00Z') }));
    await s.add(entry({ id: 'mid', timestamp: new Date('2026-01-02T00:00:00Z') }));
    await s.add(entry({ id: 'new', timestamp: new Date('2026-01-03T00:00:00Z') }));
    expect(await s.getById('old')).toBeNull();
    expect((await s.query({})).total).toBe(2);
  });
  it('maxLogs=0 evicts everything', async () => {
    const s = new MemoryAuditStorage(0); await s.add(entry());
    expect(await s.getById('a1')).toBeNull(); expect((await s.query({})).total).toBe(0);
  });
  it('limit=0 falls back to 100 via ||', async () => {
    const s = new MemoryAuditStorage(10); await s.add(entry());
    const r = await s.query({ limit: 0 }); expect(r.limit).toBe(100); expect(r.logs).toHaveLength(1);
  });
  it('offset beyond total returns empty but total preserved', async () => {
    const s = new MemoryAuditStorage(10); await s.add(entry());
    const r = await s.query({ offset: 99, limit: 5 });
    expect(r).toMatchObject({ total: 1, offset: 99, limit: 5, logs: [] });
  });
  it('combined filters intersect', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1', userId: 'u1', action: 'CREATE', status: 'success' }),
      entry({ id: '2', userId: 'u1', action: 'DELETE', status: 'success' }),
      entry({ id: '3', userId: 'u2', action: 'CREATE', status: 'failure' })]);
    expect((await s.query({ userId: 'u1', action: 'CREATE' })).total).toBe(1);
    expect((await s.query({ userId: 'u1', action: 'CREATE', status: 'failure' })).total).toBe(0);
  });
  it('start/end inclusive boundaries', async () => {
    const s = new MemoryAuditStorage(10); const t = new Date('2026-01-01T10:00:00Z'); await s.add(entry({ timestamp: t }));
    expect((await s.query({ startTime: t, endTime: t })).total).toBe(1);
    expect((await s.query({ startTime: new Date(t.getTime() + 1) })).total).toBe(0);
    expect((await s.query({ endTime: new Date(t.getTime() - 1) })).total).toBe(0);
  });
  it('sortBy userId/action asc & desc', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1', userId: 'b', action: 'READ' }), entry({ id: '2', userId: 'a', action: 'CREATE' })]);
    expect((await s.query({ sortBy: 'userId', sortOrder: 'asc' })).logs.map(l => l.id)).toEqual(['2', '1']);
    expect((await s.query({ sortBy: 'userId', sortOrder: 'desc' })).logs.map(l => l.id)).toEqual(['1', '2']);
    expect((await s.query({ sortBy: 'action', sortOrder: 'asc' })).logs.map(l => l.id)).toEqual(['2', '1']);
  });
  it('search matches metadata JSON and is case-insensitive; no-match returns 0', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry({ metadata: { Foo: 'BarBaz' } }));
    expect((await s.query({ search: 'BARBAZ' })).total).toBe(1);
    expect((await s.query({ search: 'nonexistentxyz' })).total).toBe(0);
  });
  it('search does not match error field (only user/username/resource/resourceId/metadata)', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry({ error: 'uniqueerrtok' })); // base entry has none of these fields with token
    expect((await s.query({ search: 'uniqueerrtok' })).total).toBe(0);
  });
  it('getStats empty initializes all byAction/byStatus keys to 0', async () => {
    const st = await new MemoryAuditStorage(10).getStats();
    expect(st.totalLogs).toBe(0); expect(st.byAction).toEqual({ CREATE:0,READ:0,UPDATE:0,DELETE:0,LOGIN:0,LOGOUT:0,EXPORT:0,ADMIN:0 });
    expect(st.byStatus).toEqual({ success: 0, failure: 0 }); expect(st.topUsers).toEqual([]); expect(st.byResource).toEqual({});
  });
  it('getStats filters by action/status leave other counters zero', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1', action: 'LOGIN', status: 'failure' }), entry({ id: '2', action: 'CREATE', status: 'success' })]);
    const st = await s.getStats({ action: 'LOGIN', status: 'failure' });
    expect(st.totalLogs).toBe(1); expect(st.byAction.LOGIN).toBe(1); expect(st.byAction.CREATE).toBe(0);
  });
  it('getStats topUsers capped at 10 sorted desc', async () => {
    const s = new MemoryAuditStorage(100);
    for (let i = 0; i < 12; i++) await s.add(entry({ id: `id${i}`, userId: `user${i}` }));
    // make user0 most frequent
    await s.add(entry({ id: 'extra', userId: 'user0' }));
    const st = await s.getStats();
    expect(st.topUsers).toHaveLength(10); expect(st.topUsers[0]).toMatchObject({ userId: 'user0', count: 2 });
  });
  it('deleteExpired(0) deletes only strictly past entries, keeps exactly-now/future', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: 'past', timestamp: new Date('2026-06-15T11:59:59Z') }),
      entry({ id: 'now', timestamp: new Date('2026-06-15T12:00:00Z') }),
      entry({ id: 'future', timestamp: new Date('2026-06-15T12:00:01Z') })]);
    expect(await s.deleteExpired(0)).toBe(1);
    expect(await s.getById('past')).toBeNull(); expect(await s.getById('now')).not.toBeNull();
  });
  it('clear then query/getById/stats all empty; adding after clear works', async () => {
    const s = new MemoryAuditStorage(10); await s.add(entry()); await s.clear();
    expect((await s.query({})).total).toBe(0); expect(await s.getById('a1')).toBeNull(); expect((await s.getStats()).totalLogs).toBe(0);
    await s.add(entry({ id: 'b' })); expect((await s.query({})).total).toBe(1);
  });
  it('addBatch eviction when batch exceeds maxLogs keeps newest', async () => {
    const s = new MemoryAuditStorage(2);
    await s.addBatch([1,2,3].map(i => entry({ id: `b${i}`, timestamp: new Date(`2026-01-0${i}T00:00:00Z`) })));
    expect((await s.query({})).logs.map(l => l.id).sort()).toEqual(['b2', 'b3']);
  });
});
