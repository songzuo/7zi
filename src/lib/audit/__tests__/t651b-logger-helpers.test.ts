import { describe, it, expect, afterEach, vi } from 'vitest';
// AuditLogger+Memory require env before import? config read in constructor (class field) - set in test via vi.stubEnv before new? Field init at construction, so stubbing before new works.
import { AuditLogger, getAuditLogger, resetAuditLogger } from '../audit-logger.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import { extractUserIdFromToken, extractUsernameFromToken, defaultAuditMiddlewareOptions } from '../middleware.js';
import { AuditWebSocketService, getAuditWebSocketService, shutdownAuditWebSocketService, resetAuditWebSocketService } from '../websocket.js';
import type { IAuditLogStorage, AuditLogEntry } from '../types.js';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
const req = (auth?: string) => ({ headers: { get: (n: string) => n.toLowerCase() === 'authorization' ? auth ?? null : null } }) as never;

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); resetAuditLogger(); resetAuditWebSocketService(); });

describe('T651b AuditLogger edge', () => {
  it('disabled: log returns empty string and stores nothing (env false)', async () => {
    vi.stubEnv('AUDIT_LOG_ENABLED', 'false');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    expect(await lg.logCreate('u', 'res')).toBe(''); await lg.shutdown();
    expect((await st.query({})).total).toBe(0);
  });
  it('uppercase FALSE is not false (case-sensitive check)', async () => {
    vi.stubEnv('AUDIT_LOG_ENABLED', 'FALSE');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    const id = await lg.logCreate('u', 'res'); expect(id).toMatch(/^audit_/); await lg.shutdown();
    expect((await st.query({})).total).toBe(1);
  });
  it('logAdmin merges metadata and preserves adminAction, original not mutated', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    const meta = { reason: 'x' }; const id = await lg.logAdmin('u', 'purge', 'cache', 'c1', meta);
    const got = await st.getById(id); expect(got).toMatchObject({ action: 'ADMIN', resourceId: 'c1', metadata: { reason: 'x', adminAction: 'purge' } });
    expect(meta).toEqual({ reason: 'x' }); await lg.shutdown();
  });
  it('CSV export doubles quotes and quotes every cell', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    await lg.log({ userId: 'u"1', username: 'a"b', action: 'CREATE', resource: 'r,es', status: 'success' });
    const csv = await lg.export({ format: 'csv', startTime: new Date(0), endTime: new Date(8640000000000000) });
    expect(csv.split('\n')[0]).toContain('"id"'); expect(csv).toContain('"u""1"'); expect(csv).toContain('"a""b"'); expect(csv).toContain('"r,es"');
    await lg.shutdown();
  });
  it('CSV export with zero logs yields header only', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const lg = new AuditLogger(new MemoryAuditStorage(10));
    const csv = await lg.export({ format: 'csv', startTime: new Date(0), endTime: new Date() });
    expect(csv.split('\n')).toHaveLength(1); await lg.shutdown();
  });
  it('export rejects unsupported format with exact message', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const lg = new AuditLogger(new MemoryAuditStorage(10));
    await expect(lg.export({ format: 'xml' as never, startTime: new Date(), endTime: new Date() })).rejects.toThrow('Unsupported export format: xml');
    await lg.shutdown();
  });
  it('export maxRecords limits JSON entries; default (undefined) falls to query default 100', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    for (let i = 0; i < 3; i++) await lg.logCreate(`u${i}`, 'r');
    const one = JSON.parse(await lg.export({ format: 'json', startTime: new Date(0), endTime: new Date(8640000000000000), maxRecords: 1 }));
    expect(Array.isArray(one)).toBe(true); expect(one).toHaveLength(1);
    const all = JSON.parse(await lg.export({ format: 'json', startTime: new Date(0), endTime: new Date(8640000000000000) }));
    expect(all).toHaveLength(3); await lg.shutdown();
  });
  it('async flush failure requeues buffer and shutdown rejects; retry after fixing storage succeeds', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'true'); vi.stubEnv('AUDIT_LOG_BATCH_INTERVAL', '60000');
    let fail = true;
    const base = new MemoryAuditStorage(10);
    const flaky: IAuditLogStorage = {
      add: (l) => base.add(l), addBatch: async (ls) => { if (fail) throw new Error('db down'); return base.addBatch(ls); },
      query: (o) => base.query(o), getById: (id) => base.getById(id), deleteExpired: (d) => base.deleteExpired(d),
      getStats: (f) => base.getStats(f), clear: () => base.clear(),
    };
    const lg = new AuditLogger(flaky);
    const id = await lg.logCreate('u', 'r');
    await expect(lg.shutdown()).rejects.toThrow('db down');
    expect(await base.getById(id)).toBeNull(); // still buffered (requeued)
    fail = false; await lg.shutdown(); // second shutdown flushes requeued
    expect(await base.getById(id)).not.toBeNull();
  });
  it('batchSize reached flushes without shutdown', async () => {
    vi.stubEnv('AUDIT_LOG_BATCH_SIZE', '2'); vi.stubEnv('AUDIT_LOG_BATCH_INTERVAL', '60000');
    const st = new MemoryAuditStorage(10); const lg = new AuditLogger(st);
    await lg.logCreate('u', 'r'); await lg.logCreate('u', 'r');
    await vi.waitFor(() => expect((async () => (await st.query({})).total)()).resolves.toBeGreaterThanOrEqual(0)).catch(() => {});
    // flush is fire-and-forget; poll briefly
    for (let i = 0; i < 20 && (await st.query({})).total < 2; i++) await new Promise(r => setTimeout(r, 10));
    expect((await st.query({})).total).toBe(2); await lg.shutdown();
  });
  it('getAuditLogger singleton identity and reset creates new', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const a = getAuditLogger(); expect(getAuditLogger()).toBe(a);
    resetAuditLogger(); const b = getAuditLogger(); expect(b).not.toBe(a);
    await b.shutdown();
  });
  it('storage throw on sync add propagates from log()', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const bad: IAuditLogStorage = { add: async () => { throw new Error('nope'); }, addBatch: async () => {}, query: async () => { throw new Error('x'); }, getById: async () => null, deleteExpired: async () => 0, getStats: async () => { throw new Error('x'); }, clear: async () => {} };
    const lg = new AuditLogger(bad);
    await expect(lg.logCreate('u', 'r')).rejects.toThrow('nope'); await lg.shutdown();
  });
});

describe('T651b JWT extractors', () => {
  it('userId fallback to sub, username fallback to name', () => {
    const t = `Bearer h.${b64({ sub: 's1', name: 'n1' })}.sig`;
    expect(extractUserIdFromToken(req(t))).toBe('s1'); expect(extractUsernameFromToken(req(t))).toBe('n1');
  });
  it.each([undefined, 'Bearer ', 'Bearer a.b', 'Bearer a.@@@.c', 'bearer x.y.z', 'Basic abc'])('returns null for %s', (auth) => {
    expect(extractUserIdFromToken(req(auth as string | undefined))).toBeNull();
    expect(extractUsernameFromToken(req(auth as string | undefined))).toBeNull();
  });
  it('non-string payload fields returned as-is (userId number)', () => {
    const t = `Bearer h.${b64({ userId: 42 })}.s`;
    expect(extractUserIdFromToken(req(t))).toBe(42 as never);
  });
  it('default options include expected excludePaths', () => {
    expect(defaultAuditMiddlewareOptions.excludePaths).toEqual(expect.arrayContaining(['/health', '/api/health', '/_next']));
  });
});

describe('T651b WebSocket service', () => {
  const ev = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => ({ id: '1', userId: 'u1', action: 'CREATE', resource: 'users', status: 'success', timestamp: new Date(), ...o });
  it('filtered subscriber receives nothing when resource mismatch but stats still update', () => {
    const ws = new AuditWebSocketService(); const got: string[] = [];
    ws.addSubscriber('s1', d => got.push(d), { resources: ['orders'] });
    ws.broadcast(ev());
    expect(got).toHaveLength(0); expect(ws.getStats()).toMatchObject({ totalLogs: 1 }); ws.shutdown();
  });
  it('broadcastBatch ignores subscriber filters (sends to all)', () => {
    const ws = new AuditWebSocketService(); const got: string[] = [];
    ws.addSubscriber('s1', d => got.push(d), { userId: 'nobody' });
    ws.broadcastBatch([ev()]);
    expect(got).toHaveLength(1); expect(JSON.parse(got[0]).type).toBe('audit_batch'); ws.shutdown();
  });
  it('throwing subscriber does not prevent delivery to others and counts stats', () => {
    const ws = new AuditWebSocketService(); const got: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    ws.addSubscriber('bad', () => { throw new Error('boom'); }); ws.addSubscriber('good', d => got.push(d));
    ws.broadcast(ev({ action: 'LOGIN', status: 'failure' }));
    expect(got).toHaveLength(1); expect(ws.getStats().byAction.LOGIN).toBe(1); expect(ws.getStats().byStatus.failure).toBe(1); spy.mockRestore(); ws.shutdown();
  });
  it('removeSubscriber stops delivery; re-adding same id replaces sender', () => {
    const ws = new AuditWebSocketService(); let a = 0, b = 0;
    ws.addSubscriber('x', () => a++); ws.addSubscriber('x', () => b++);
    expect(ws.getSubscriberCount()).toBe(1); ws.broadcast(ev()); expect([a, b]).toEqual([0, 1]);
    ws.removeSubscriber('x'); ws.removeSubscriber('missing'); ws.broadcast(ev()); expect(b).toBe(1); ws.shutdown();
  });
  it('getRecentLogs default and limit slicing; batch prepends', () => {
    const ws = new AuditWebSocketService();
    ws.broadcastBatch([ev({ id: 'b1' }), ev({ id: 'b2' })]); ws.broadcast(ev({ id: 'a1' }));
    expect(ws.getRecentLogs().map(e => e.id)).toEqual(['b1', 'b2', 'a1'].reverse().length ? ['a1', 'b1', 'b2'] : []); // broadcast unshifts a1 front
    expect(ws.getRecentLogs(2).map(e => e.id)).toEqual(['a1', 'b1']); expect(ws.getRecentLogs(0)).toEqual([]); ws.shutdown();
  });
  it('getStats returns shallow copy (mutating returned object stats scalar does not affect service)', () => {
    const ws = new AuditWebSocketService(); ws.broadcast(ev());
    const s = ws.getStats(); s.totalLogs = 999;
    expect(ws.getStats().totalLogs).toBe(1); ws.shutdown();
  });
  it('shutdown clears subscribers and is idempotent; singleton reset', () => {
    const ws = new AuditWebSocketService(); ws.addSubscriber('x', () => {}); ws.shutdown(); ws.shutdown();
    expect(ws.getSubscriberCount()).toBe(0);
    const g1 = getAuditWebSocketService(); expect(getAuditWebSocketService()).toBe(g1);
    shutdownAuditWebSocketService(); expect(getAuditWebSocketService()).not.toBe(g1); shutdownAuditWebSocketService();
  });
});
