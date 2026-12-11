/**
 * T676 审计覆盖补齐 — 真实引用生产实现，仅 mock 外部边界（JWT 验签、时钟）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockVerify = vi.fn();
vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}));

import { AuditLogger, getAuditLogger, resetAuditLogger } from '../audit-logger.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import {
  createAuditMiddleware,
  wrapResponseForAudit,
  extractUserIdFromToken,
  extractUsernameFromToken,
} from '../middleware.js';
import { AuditWebSocketService } from '../websocket.js';
import { requireAuditAdmin, parseBoundedIntParam } from '../route-guards.js';
import type { AuditLogEntry } from '../types.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  mockVerify.mockReset();
  resetAuditLogger();
});

const entry = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'e1', userId: 'u1', username: 'alice', action: 'CREATE', resource: 'doc',
  resourceId: 'd1', status: 'success', ipAddress: '1.2.3.4', userAgent: 'UA',
  metadata: { k: 'v-secret-word' }, timestamp: new Date('2026-01-01T00:00:00Z'), ...o,
});

async function syncLogger(storage = new MemoryAuditStorage(100)) {
  vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
  const lg = new AuditLogger(storage);
  return { lg, storage };
}

describe('T676 MemoryAuditStorage query filters (retention-adjacent)', () => {
  it('filters by username exactly, not case-insensitive', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1', username: 'Alice' }), entry({ id: '2', username: 'alice' })]);
    expect((await s.query({ username: 'alice' })).logs.map((l) => l.id)).toEqual(['2']);
    expect((await s.query({ username: 'ALICE' })).total).toBe(0);
  });
  it('filters by resourceId and ipAddress independently', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1' }), entry({ id: '2', resourceId: 'd2', ipAddress: '9.9.9.9' })]);
    expect((await s.query({ resourceId: 'd2' })).logs[0].id).toBe('2');
    expect((await s.query({ ipAddress: '1.2.3.4' })).logs[0].id).toBe('1');
    expect((await s.query({ ipAddress: '9.9.9.9', resourceId: 'd1' })).total).toBe(0);
  });
  it('search hits username/resourceId substrings case-insensitively', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry());
    expect((await s.query({ search: 'ALI' })).total).toBe(1);
    expect((await s.query({ search: 'D1' })).total).toBe(1);
    expect((await s.query({ search: 'nope' })).total).toBe(0);
  });
  it('time window excludes entries outside [start,end] inclusively', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([
      entry({ id: 'before', timestamp: new Date('2025-12-31T23:59:59Z') }),
      entry({ id: 'in', timestamp: new Date('2026-01-01T12:00:00Z') }),
      entry({ id: 'after', timestamp: new Date('2026-01-02T00:00:01Z') }),
    ]);
    const r = await s.query({ startTime: new Date('2026-01-01T00:00:00Z'), endTime: new Date('2026-01-02T00:00:00Z') });
    expect(r.logs.map((l) => l.id)).toEqual(['in']);
  });
  it('sortBy timestamp asc reverses default desc order', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([
      entry({ id: 'new', timestamp: new Date('2026-01-03') }),
      entry({ id: 'old', timestamp: new Date('2026-01-01') }),
    ]);
    expect((await s.query({ sortBy: 'timestamp', sortOrder: 'asc' })).logs.map((l) => l.id)).toEqual(['old', 'new']);
    expect((await s.query({})).logs.map((l) => l.id)).toEqual(['new', 'old']);
  });
  it('getStats counts failure status and resources; topUsers keeps username', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([
      entry({ id: '1', status: 'failure', resource: 'doc' }),
      entry({ id: '2', resource: 'img' }),
      entry({ id: '3', resource: 'doc' }),
    ]);
    const st = await s.getStats();
    expect(st.byStatus).toEqual({ success: 2, failure: 1 });
    expect(st.byResource).toEqual({ doc: 2, img: 1 });
    expect(st.topUsers[0]).toMatchObject({ userId: 'u1', username: 'alice', count: 3 });
  });
  it('deleteExpired with large days deletes nothing; clear-then-readd works', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry({ timestamp: new Date() }));
    expect(await s.deleteExpired(36500)).toBe(0);
    await s.clear();
    await s.add(entry({ id: 'after-clear' }));
    expect((await s.query({})).logs[0].id).toBe('after-clear');
  });
  it('getById returns the exact stored entry object fields incl. metadata/error', async () => {
    const s = new MemoryAuditStorage(10);
    const e = entry({ status: 'failure', error: 'boom' });
    await s.add(e);
    const got = await s.getById('e1');
    expect(got?.error).toBe('boom');
    expect(got?.metadata).toEqual({ k: 'v-secret-word' });
    expect(await s.getById('missing')).toBeNull();
  });
});

describe('T676 AuditLogger sync paths & export windows', () => {
  it('log() preserves failure status, error, metadata and userAgent verbatim', async () => {
    const { lg, storage } = await syncLogger();
    const id = await lg.log({ userId: 'u9', action: 'DELETE', resource: 'doc', status: 'failure', error: 'denied', metadata: { reason: 'test' }, userAgent: 'bot' });
    const got = await storage.getById(id);
    expect(got).toMatchObject({ status: 'failure', error: 'denied', userAgent: 'bot', metadata: { reason: 'test' } });
    await lg.shutdown();
  });
  it('logRead/logUpdate default success with given metadata; username undefined', async () => {
    const { lg, storage } = await syncLogger();
    const a = await lg.logRead('u', 'doc', 'd7', { verbose: true });
    const b = await lg.logUpdate('u', 'doc', 'd7');
    expect(await storage.getById(a)).toMatchObject({ action: 'READ', status: 'success', metadata: { verbose: true } });
    expect((await storage.getById(b))?.metadata).toBeUndefined();
    await lg.shutdown();
  });
  it('export JSON respects userId filter and time window; empty yields []', async () => {
    const { lg } = await syncLogger();
    await lg.logCreate('alice', 'doc');
    const empty = await lg.export({ format: 'json', userId: 'nobody', startTime: new Date(0), endTime: new Date(8640000000000000) });
    expect(JSON.parse(empty)).toEqual([]);
    const hit = await lg.export({ format: 'json', userId: 'alice', startTime: new Date(0), endTime: new Date(8640000000000000) });
    expect(JSON.parse(hit)[0].userId).toBe('alice');
    await lg.shutdown();
  });
  it('export CSV emits ISO timestamp and empty cells for absent optional fields', async () => {
    const { lg } = await syncLogger();
    await lg.logCreate('u1', 'doc');
    const csv = await lg.export({ format: 'csv', startTime: new Date(0), endTime: new Date(8640000000000000) });
    const row = csv.split('\n')[1];
    expect(row).toContain('"u1"');
    expect(row).toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(row.split(',')[2]).toBe('""'); // username cell empty, quoted
    expect(row.split(',')[5]).toBe('""'); // resourceId cell empty, quoted
    await lg.shutdown();
  });
  it('deleteExpired on logger uses configured retentionDays=0 (past only)', async () => {
    vi.stubEnv('AUDIT_LOG_RETENTION_DAYS', '0');
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await st.add(entry({ id: 'old', timestamp: new Date(Date.now() - 1000) }));
    await st.add(entry({ id: 'future', timestamp: new Date(Date.now() + 100000) }));
    expect(await lg.deleteExpired()).toBe(1);
    expect((await st.query({})).logs.map((l) => l.id)).toEqual(['future']);
    await lg.shutdown();
  });
  it('clear() then query/getStats reflect empty; shutdown twice is safe', async () => {
    const { lg } = await syncLogger();
    await lg.logCreate('u', 'r');
    await lg.clear();
    expect((await lg.query({})).total).toBe(0);
    expect((await lg.getStats()).totalLogs).toBe(0);
    await lg.shutdown(); await lg.shutdown();
  });
  it('getStats(filter) delegates action filter to storage', async () => {
    const { lg } = await syncLogger();
    await lg.logCreate('u', 'r'); await lg.logDelete('u', 'r');
    const st = await lg.getStats({ action: 'DELETE' });
    expect(st.totalLogs).toBe(1); expect(st.byAction.DELETE).toBe(1); expect(st.byAction.CREATE).toBe(0);
    await lg.shutdown();
  });
});

describe('T676 middleware', () => {
  const req = (pathname: string, method = 'GET', headers: Record<string, string> = {}, userId: string | null = 'u1') => ({
    nextUrl: { pathname }, method, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    clone: () => ({ json: async () => ({ big: 'x'.repeat(5000) }) }),
    _userId: userId,
  }) as never;
  it('disabled middleware returns null even for auditable path with user', async () => {
    const mw = createAuditMiddleware({ enabled: false, extractUserId: async () => 'u1' });
    expect(await mw(req('/api/docs'))).toBeNull();
  });
  it('excluded exact path and wildcard prefix return null without calling extractor', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ excludePaths: ['/health', '/static/*'], extractUserId: extract });
    expect(await mw(req('/health'))).toBeNull();
    expect(await mw(req('/static/app.js'))).toBeNull();
    expect(extract).not.toHaveBeenCalled();
  });
  it('includePaths whitelist: non-match skips extractor, match+user passes (null) and reads body only for POST with logging', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ includePaths: ['/api/docs/*'], extractUserId: extract, logRequestBody: true });
    expect(await mw(req('/api/other'))).toBeNull();
    expect(extract).not.toHaveBeenCalled();
    expect(await mw(req('/api/docs/123', 'POST'))).toBeNull();
    expect(extract).toHaveBeenCalledTimes(1);
  });
  it('no userId from extractor returns null (skip audit)', async () => {
    const mw = createAuditMiddleware({ extractUserId: async () => null });
    expect(await mw(req('/api/docs'))).toBeNull();
  });
  it('logRequestBody with non-JSON body does not throw', async () => {
    const bad = { nextUrl: { pathname: '/api/x' }, method: 'POST', headers: { get: () => null }, clone: () => ({ json: async () => { throw new SyntaxError('bad json'); } }) } as never;
    const mw = createAuditMiddleware({ extractUserId: async () => 'u', logRequestBody: true });
    expect(await mw(bad)).toBeNull();
  });
  it('JWT extractors prefer userId/username over sub/name; 4-part token null', () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
    const r = (t: string) => ({ headers: { get: () => t } }) as never;
    const both = `Bearer h.${b64({ userId: 'primary', sub: 'fallback', username: 'prim-name', name: 'fb-name' })}.s`;
    expect(extractUserIdFromToken(r(both))).toBe('primary');
    expect(extractUsernameFromToken(r(both))).toBe('prim-name');
    expect(extractUserIdFromToken(r(both + '.extra'))).toBeNull();
  });
});

describe('T676 wrapResponseForAudit', () => {
  async function flush() { for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res)); }
  it('logs success with status metadata and returns same response object', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    resetAuditLogger();
    const resp = NextResponse.json({ ok: true }, { status: 201 });
    const out = wrapResponseForAudit(resp, { userId: 'u5', action: 'CREATE', resource: 'doc', resourceId: 'd9', metadata: { src: 't676' } });
    expect(out).toBe(resp);
    await flush();
    const logs = (await getAuditLogger().query({})).logs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ userId: 'u5', status: 'success', resourceId: 'd9' });
    expect(logs[0].metadata).toMatchObject({ status: 201, src: 't676' });
    await getAuditLogger().shutdown();
  });
  it('non-ok response logs failure with HTTP error and optional body capture', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    resetAuditLogger();
    const resp = NextResponse.json({ err: 'no' }, { status: 403 });
    wrapResponseForAudit(resp, { userId: 'u5', action: 'READ', resource: 'doc' }, { logResponseBody: true });
    await flush();
    const [log] = (await getAuditLogger().query({})).logs;
    expect(log).toMatchObject({ status: 'failure', error: 'HTTP 403' });
    // production only captures body when ok — 403 body must be absent
    expect((log.metadata as Record<string, unknown>).responseBody).toBeUndefined();
    await getAuditLogger().shutdown();
  });
});

describe('T676 AuditWebSocketService filters & timers', () => {
  const ev = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => entry({ id: 'w1', ...o });
  it('userId+actions combined filter requires both to match', () => {
    const ws = new AuditWebSocketService(); const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d), { userId: 'u1', actions: ['CREATE'] });
    ws.broadcast(ev({ action: 'DELETE' })); // user matches, action not
    ws.broadcast(ev({ userId: 'other' })); // action matches, user not
    ws.broadcast(ev()); // both match
    expect(got).toHaveLength(1);
    const msg = JSON.parse(got[0]);
    expect(msg.type).toBe('audit_event');
    expect(msg.data).toMatchObject({ id: 'w1', action: 'CREATE' });
    expect(typeof msg.timestamp).toBe('number');
    ws.shutdown();
  });
  it('initial stats are zero for every action/status', () => {
    const ws = new AuditWebSocketService();
    const s = ws.getStats();
    expect(s.totalLogs).toBe(0); expect(s.recentLogs).toBe(0);
    expect(Object.values(s.byAction).every((v) => v === 0)).toBe(true);
    expect(s.byStatus).toEqual({ success: 0, failure: 0 });
    ws.shutdown();
  });
  it('broadcastBatch([]) sends empty batch message and adds no stats', () => {
    const ws = new AuditWebSocketService(); const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d));
    ws.broadcastBatch([]);
    expect(JSON.parse(got[0])).toMatchObject({ type: 'audit_batch', data: [] });
    expect(ws.getStats().totalLogs).toBe(0);
    ws.shutdown();
  });
  it('fake timers: 10s stats_update broadcast; 60s resets recentLogs only', () => {
    vi.useFakeTimers();
    const ws = new AuditWebSocketService(); const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d));
    ws.broadcast(ev());
    expect(ws.getStats().recentLogs).toBe(1);
    vi.advanceTimersByTime(10000);
    const types = got.map((g) => JSON.parse(g).type);
    expect(types).toContain('stats_update');
    expect(ws.getStats().recentLogs).toBe(1); // not yet 60s
    vi.advanceTimersByTime(50000);
    expect(ws.getStats().recentLogs).toBe(0);
    expect(ws.getStats().totalLogs).toBe(1); // total not reset
    ws.shutdown();
  });
  it('recent queue caps at 1000 keeping newest first', () => {
    const ws = new AuditWebSocketService();
    for (let i = 0; i < 1005; i++) ws.broadcast(ev({ id: `id-${i}` }));
    const recent = ws.getRecentLogs(2000);
    expect(recent).toHaveLength(1000);
    expect(recent[0].id).toBe('id-1004');
    expect(recent[recent.length - 1].id).toBe('id-5');
    ws.shutdown();
  });
});

describe('T676 parseBoundedIntParam', () => {
  const opts = { defaultValue: 50, min: 1, max: 100 };
  it.each([
    [null, 50], ['', 1], ['abc', 50], ['Infinity', 50], ['-Infinity', 50], ['NaN', 50], // '' -> Number('')=0 finite -> clamp to min
    ['0', 1], ['-5', 1], ['1', 1], ['100', 100], ['101', 100], ['9999', 100],
    ['42.9', 42], ['-3.7', 1], [' 7 ', 7],
  ])('raw=%s -> %s', (raw, expected) => {
    expect(parseBoundedIntParam(raw as string | null, opts)).toBe(expected);
  });
  it('custom default/min/max respected', () => {
    expect(parseBoundedIntParam(null, { defaultValue: 0, min: 0, max: 10 })).toBe(0);
    expect(parseBoundedIntParam('99', { defaultValue: 0, min: 0, max: 10 })).toBe(10);
  });
});

describe('T676 requireAuditAdmin', () => {
  const mkReq = (auth?: string) => {
    const headers = new Headers();
    if (auth) headers.set('authorization', auth);
    return new NextRequest('http://localhost/api/audit', { headers });
  };
  it('missing/non-Bearer header -> 401 and verify not called', async () => {
    expect((await requireAuditAdmin(mkReq()))?.status).toBe(401);
    expect((await requireAuditAdmin(mkReq('Basic x')))?.status).toBe(401);
    expect(mockVerify).not.toHaveBeenCalled();
  });
  it('invalid token and valid-but-no-payload -> 401', async () => {
    mockVerify.mockResolvedValueOnce({ valid: false });
    expect((await requireAuditAdmin(mkReq('Bearer bad')))?.status).toBe(401);
    mockVerify.mockResolvedValueOnce({ valid: true, payload: null });
    expect((await requireAuditAdmin(mkReq('Bearer ok')))?.status).toBe(401);
  });
  it('valid non-admin -> 403 with error body', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { role: 'user', permissions: ['read:doc'] } });
    const res = await requireAuditAdmin(mkReq('Bearer tok'));
    expect(res?.status).toBe(403);
    await expect(res!.json()).resolves.toMatchObject({ error: 'Admin access required' });
  });
  it.each([
    ['access:audit_log', { permissions: ['access:audit_log'] }],
    ['admin:*', { permissions: ['admin:*'] }],
    ['*:*', { permissions: ['*:*'] }],
    ['role admin', { role: 'admin' }],
    ['role admin with undefined permissions', { role: 'admin', permissions: undefined }],
  ])('grants admin via %s -> null', async (_label, payload) => {
    mockVerify.mockResolvedValue({ valid: true, payload });
    expect(await requireAuditAdmin(mkReq('Bearer tok'))).toBeNull();
  });
  it('role ADMIN (uppercase) is not admin -> 403', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { role: 'ADMIN', permissions: [] } });
    expect((await requireAuditAdmin(mkReq('Bearer tok')))?.status).toBe(403);
  });
});
