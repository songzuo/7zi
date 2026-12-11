/**
 * T812 — AuditAnalyticsService (analytics-service.ts) real-behavior tests.
 * In-memory fake AuditLogStorage per types.ts interface; analytics logic runs for real.
 * Quirks locked + noted inline. See T812_报告.md.
 */
import { describe, it, expect } from 'vitest';
import { AuditAnalyticsService } from '../analytics-service.js';
import type {
  AuditEvent, AuditLogStorage, AuditQueryOptions, AuditQueryResult,
  AuditQueryFilter, AuditStorageStats, TimeRange,
} from '../types.js';

class FakeStorage implements AuditLogStorage {
  constructor(public events: AuditEvent[] = []) {}
  async write(e: AuditEvent) { this.events.push(e); }
  async writeBatch(es: AuditEvent[]) { this.events.push(...es); }
  async query(options: AuditQueryOptions): Promise<AuditQueryResult> {
    const f = options.filter ?? {};
    // timeRange: inclusive both ends (>=start && <=end) — matches real MemoryAuditStorage (lines 208-211)
    let out = [...this.events];
    if (f.timeRange) {
      const s = f.timeRange.start.getTime(), en = f.timeRange.end.getTime();
      out = out.filter(e => { const t = new Date(e.timestamp).getTime(); return t >= s && t <= en; });
    }
    if (f.userIds?.length) out = out.filter(e => e.user?.userId !== undefined && f.userIds!.includes(e.user.userId));
    if (f.levels?.length) out = out.filter(e => f.levels!.includes(e.level));
    if (f.categories?.length) out = out.filter(e => f.categories!.includes(e.category));
    if (f.actions?.length) out = out.filter(e => f.actions!.includes(e.action));
    if (f.statuses?.length) out = out.filter(e => f.statuses!.includes(e.status));
    if (f.severities?.length) out = out.filter(e => f.severities!.includes(e.severity));
    if (f.resourceTypes?.length) out = out.filter(e => e.resource?.type !== undefined && f.resourceTypes!.includes(e.resource.type));
    if (f.resourceIds?.length) out = out.filter(e => e.resource?.id !== undefined && f.resourceIds!.includes(e.resource.id));
    const total = out.length;
    const p = options.pagination;
    const page = p?.page ?? 1, pageSize = p?.pageSize ?? total;
    const sliced = p ? out.slice((page - 1) * pageSize, page * pageSize) : out;
    return { data: sliced, total, page, pageSize, totalPages: pageSize ? Math.ceil(total / pageSize) : 1, duration: 0 };
  }
  async getById(id: string) { return this.events.find(e => e.id === id) ?? null; }
  async delete(_id: string) { return false; }
  async deleteByFilter(_f: AuditQueryFilter) { return 0; }
  async getStats(): Promise<AuditStorageStats> {
    return { totalEvents: this.events.length, storageSize: 0, byCategory: {} as never, byLevel: {} as never };
  }
  async cleanup() { return 0; }
  async close() {}
}

let seq = 0;
function ev(over: Partial<AuditEvent> = {}): AuditEvent {
  seq++;
  return {
    id: `e${seq}`, timestamp: new Date('2026-01-05T10:00:00.000Z'),
    level: 'info', category: 'user', action: 'read', status: 'success',
    severity: 'low', message: 'm', ...over,
  };
}
const svc = (events: AuditEvent[]) => new AuditAnalyticsService(new FakeStorage(events));
const range = (s: string, e: string): TimeRange => ({ start: new Date(s), end: new Date(e) });

// Fixed shared set: 8 events
const SET: AuditEvent[] = [
  ev({ id: 'a1', timestamp: new Date('2026-01-05T10:15:00Z'), level: 'info', category: 'user', action: 'login', status: 'success', severity: 'low', user: { userId: 'u1', username: 'alice' }, resource: { type: 'doc', id: 'd1' } }),
  ev({ id: 'a2', timestamp: new Date('2026-01-05T11:00:00Z'), level: 'info', category: 'user', action: 'read', status: 'success', severity: 'low', user: { userId: 'u1', username: 'alice' }, resource: { type: 'doc', id: 'd1' } }),
  ev({ id: 'a3', timestamp: new Date('2026-01-06T09:00:00Z'), level: 'error', category: 'security', action: 'login_failed', status: 'failure', severity: 'high', user: { userId: 'u2', username: 'bob' }, resource: { type: 'auth' } }),
  ev({ id: 'a4', timestamp: new Date('2026-01-06T12:00:00Z'), level: 'warn', category: 'data', action: 'update', status: 'success', severity: 'medium', user: { userId: 'u2' }, resource: { type: 'doc', id: 'd2' } }),
  ev({ id: 'a5', timestamp: new Date('2026-01-07T08:00:00Z'), level: 'critical', category: 'system', action: 'delete', status: 'failure', severity: 'critical', user: { userId: 'u3', username: 'carol' }, resource: { type: 'db' } }),
  ev({ id: 'a6', timestamp: new Date('2026-01-07T09:30:00Z'), level: 'info', category: 'user', action: 'read', status: 'partial', severity: 'low' }),
  ev({ id: 'a7', timestamp: new Date('2026-01-08T10:00:00Z'), level: 'debug', category: 'business', action: 'create', status: 'pending', severity: 'low', user: { userId: 'u1' }, resource: { type: 'doc' } }),
  ev({ id: 'a8', timestamp: new Date('2026-01-12T10:00:00Z'), level: 'info', category: 'admin', action: 'export', status: 'success', severity: 'medium', user: { userId: 'u2' }, resource: { type: 'report' } }),
];
const JAN = range('2026-01-01T00:00:00Z', '2026-01-31T23:59:59Z');

describe('T812 aggregate: counts by dimension', () => {
  it('by level: exact counts, desc order, percentages', async () => {
    const r = await svc(SET).aggregate({ field: 'level', timeRange: JAN });
    expect(r.field).toBe('level'); expect(r.total).toBe(8); expect(r.timeRange).toBe(JAN);
    expect(r.items).toEqual([
      { key: 'info', count: 4, percentage: 50 },
      { key: 'error', count: 1, percentage: 12.5 },
      { key: 'warn', count: 1, percentage: 12.5 },
      { key: 'critical', count: 1, percentage: 12.5 },
      { key: 'debug', count: 1, percentage: 12.5 },
    ]);
  });
  it('by category', async () => {
    const r = await svc(SET).aggregate({ field: 'category', timeRange: JAN });
    expect(r.items[0]).toEqual({ key: 'user', count: 3, percentage: 37.5 });
    expect(r.items.map(i => i.key)).toContain('security');
    expect(r.items.reduce((s, i) => s + i.count, 0)).toBe(8);
  });
  it('by action', async () => {
    const r = await svc(SET).aggregate({ field: 'action', timeRange: JAN });
    const byKey = Object.fromEntries(r.items.map(i => [i.key, i.count]));
    expect(byKey).toMatchObject({ login: 1, read: 2, login_failed: 1, update: 1, delete: 1, create: 1, export: 1 });
  });
  it('by status', async () => {
    const r = await svc(SET).aggregate({ field: 'status', timeRange: JAN });
    expect(r.items).toEqual([
      { key: 'success', count: 4, percentage: 50 },
      { key: 'failure', count: 2, percentage: 25 },
      { key: 'partial', count: 1, percentage: 12.5 },
      { key: 'pending', count: 1, percentage: 12.5 },
    ]);
  });
  it('by severity', async () => {
    const r = await svc(SET).aggregate({ field: 'severity', timeRange: JAN });
    expect(r.items[0]).toEqual({ key: 'low', count: 4, percentage: 50 });
    expect(r.items.map(i => [i.key, i.count])).toContainEqual(['medium', 2]);
  });
  it('by user: anonymous bucket for missing user (a6)', async () => {
    const r = await svc(SET).aggregate({ field: 'user', timeRange: JAN });
    const byKey = Object.fromEntries(r.items.map(i => [i.key, i.count]));
    expect(byKey).toMatchObject({ u1: 3, u2: 3, u3: 1, anonymous: 1 });
  });
  it('by resource_type: none bucket for missing resource', async () => {
    const r = await svc(SET).aggregate({ field: 'resource_type', timeRange: JAN });
    const byKey = Object.fromEntries(r.items.map(i => [i.key, i.count]));
    expect(byKey).toMatchObject({ doc: 4, auth: 1, db: 1, report: 1, none: 1 });
  });
  it('QUIRK tie-order: equal counts keep first-insertion (Map) order, no secondary key sort', async () => {
    // error(3rd event) before warn(4th) before critical(5th) before debug(7th) among count=1
    const r = await svc(SET).aggregate({ field: 'level', timeRange: JAN });
    expect(r.items.slice(1).map(i => i.key)).toEqual(['error', 'warn', 'critical', 'debug']);
  });
  it('limit truncates after desc sort', async () => {
    const r = await svc(SET).aggregate({ field: 'level', timeRange: JAN, limit: 2 });
    expect(r.items.map(i => i.key)).toEqual(['info', 'error']); expect(r.items).toHaveLength(2);
  });
  it('QUIRK limit=0 is falsy -> no truncation', async () => {
    const r = await svc(SET).aggregate({ field: 'action', timeRange: JAN, limit: 0 });
    expect(r.items.length).toBeGreaterThan(1);
  });
  it('unknown field value passes through as action string (default case unreachable via typed field, but unknown level string kept)', async () => {
    const weird = ev({ level: 'bogus' as never });
    const r = await svc([weird]).aggregate({ field: 'level', timeRange: JAN });
    expect(r.items).toEqual([{ key: 'bogus', count: 1, percentage: 100 }]);
  });
});

describe('T812 aggregate: time fields (hour/day/week/month) + filtering', () => {
  it('by day bucket key YYYY-MM-DD', async () => {
    const r = await svc(SET).aggregate({ field: 'day', timeRange: JAN });
    const byKey = Object.fromEntries(r.items.map(i => [i.key, i.count]));
    expect(byKey).toMatchObject({ '2026-01-05': 2, '2026-01-06': 2, '2026-01-07': 2, '2026-01-08': 1, '2026-01-12': 1 });
  });
  it('by hour bucket key YYYY-MM-DDTHH:00:00', async () => {
    const r = await svc(SET).aggregate({ field: 'hour', timeRange: JAN });
    expect(r.items.map(i => i.key)).toContain('2026-01-05T10:00:00');
    expect(r.items.reduce((s, i) => s + i.count, 0)).toBe(8);
  });
  it('by month bucket YYYY-MM', async () => {
    const r = await svc(SET).aggregate({ field: 'month', timeRange: JAN });
    expect(r.items).toEqual([{ key: '2026-01', count: 8, percentage: 100 }]);
  });
  it('by week bucket = Sunday-start date (2026-01-05 Mon -> 2026-01-04 Sun)', async () => {
    const r = await svc(SET).aggregate({ field: 'week', timeRange: JAN });
    expect(r.items.map(i => i.key)).toContain('2026-01-04');
  });
  it('timeRange filters events outside window', async () => {
    const narrow = range('2026-01-05T00:00:00Z', '2026-01-06T23:59:59Z');
    const r = await svc(SET).aggregate({ field: 'level', timeRange: narrow });
    expect(r.total).toBe(4);
  });
  it('boundary inclusivity: event exactly at start and exactly at end both included', async () => {
    const edge = range('2026-01-05T10:15:00Z', '2026-01-12T10:00:00Z'); // a1 start, a8 end
    const r = await svc(SET).aggregate({ field: 'status', timeRange: edge });
    expect(r.total).toBe(8);
  });
  it('boundary exclusivity outside: 1ms before start / 1ms after end excluded', async () => {
    const edge = range('2026-01-05T10:15:00.001Z', '2026-01-12T09:59:59.999Z');
    const r = await svc(SET).aggregate({ field: 'status', timeRange: edge });
    expect(r.total).toBe(6); // a1, a8 excluded
  });
  it('QUIRK unknown aggregation field (cast) -> getFieldValue default returns \'unknown\'', async () => {
    const r = await svc(SET).aggregate({ field: 'bogus' as never, timeRange: JAN });
    expect(r.items).toEqual([{ key: 'unknown', count: 8, percentage: 100 }]);
  });
  it('extra filter (levels) combines with timeRange', async () => {
    const r = await svc(SET).aggregate({ field: 'action', timeRange: JAN, filter: { levels: ['info'] } });
    expect(r.total).toBe(4);
  });
});

describe('T812 getTrends', () => {
  it('day interval: point count, counts, success/failure, byLevel/byCategory', async () => {
    const tr = range('2026-01-05T00:00:00Z', '2026-01-08T00:00:00Z');
    const r = await svc(SET).getTrends(tr, 'day');
    expect(r.interval).toBe('day'); expect(r.timeRange).toBe(tr);
    expect(r.points).toHaveLength(3);
    expect(r.points.map(p => p.count)).toEqual([2, 2, 2]);
    expect(r.points[0].successCount).toBe(2); expect(r.points[0].failureCount).toBe(0);
    expect(r.points[0].byLevel).toMatchObject({ info: 2 });
    expect(r.points[0].byCategory).toMatchObject({ user: 2 });
    expect(r.points[1].failureCount).toBe(1); // a3
    expect(r.points[2].byLevel.critical).toBe(1); // a5
  });
  it('hour interval buckets within hour; partial status counts neither in first window', async () => {
    const tr = range('2026-01-05T10:00:00Z', '2026-01-05T12:00:00Z');
    const r = await svc(SET).getTrends(tr, 'hour');
    expect(r.points).toHaveLength(2);
    expect(r.points.map(p => p.count)).toEqual([1, 1]);
  });
  it('week interval', async () => {
    const tr = range('2026-01-04T00:00:00Z', '2026-01-25T00:00:00Z');
    const r = await svc(SET).getTrends(tr, 'week');
    expect(r.interval).toBe('week'); expect(r.points).toHaveLength(3);
    expect(r.points[0].count).toBe(7); // a1..a7 (Mon Jan5 - Sun Jan11 window from Jan4)
    expect(r.points[1].count).toBe(1); // a8 Jan12
  });
  it('default interval is day', async () => {
    const r = await svc(SET).getTrends(range('2026-01-05T00:00:00Z', '2026-01-06T00:00:00Z'));
    expect(r.interval).toBe('day'); expect(r.points).toHaveLength(1);
  });
  it('empty range (start>=end) yields zero points (while current<end)', async () => {
    const r = await svc(SET).getTrends(range('2026-01-05T00:00:00Z', '2026-01-05T00:00:00Z'), 'day');
    expect(r.points).toEqual([]);
  });
  it('QUIRK event at exact end boundary falls outside last bucket [point, point+duration) and is dropped', async () => {
    const tr = range('2026-01-05T00:00:00Z', '2026-01-06T00:00:00Z');
    // a1/a2 on Jan5 inside; no event exactly at Jan6 00:00 in SET, add one:
    const atEnd = ev({ timestamp: new Date('2026-01-06T00:00:00Z') });
    const r = await svc([...SET, atEnd]).getTrends(tr, 'day');
    expect(r.points).toHaveLength(1); expect(r.points[0].count).toBe(2);
  });
});

describe('T812 getUserActivityStats / getResourceAccessStats / getActive*', () => {
  it('user stats: totals, success/failed (partial/pending excluded from both), lastActivity, username from first event', async () => {
    const r = await svc(SET).getUserActivityStats('u1', JAN);
    expect(r.userId).toBe('u1'); expect(r.username).toBe('alice');
    expect(r.totalActions).toBe(3); expect(r.successActions).toBe(2); expect(r.failedActions).toBe(0);
    expect(r.lastActivity.toISOString()).toBe('2026-01-08T10:00:00.000Z');
    expect(r.topActions[0]).toEqual({ action: 'login', count: 1 });
    expect(r.topResources).toEqual([{ type: 'doc', count: 3 }]);
  });
  it('user stats: topActions capped at 5, desc order', async () => {
    const many = [...SET, ev({ user: { userId: 'u9' }, action: 'create' }), ev({ user: { userId: 'u9' }, action: 'create' }), ev({ user: { userId: 'u9' }, action: 'delete' })];
    const r = await svc(many).getUserActivityStats('u9');
    expect(r.topActions[0]).toEqual({ action: 'create', count: 2 });
    expect(r.topActions).toHaveLength(2);
  });
  it('QUIRK username taken from first event only (u2 first event has username bob)', async () => {
    const r = await svc(SET).getUserActivityStats('u2', JAN);
    expect(r.username).toBe('bob'); expect(r.failedActions).toBe(1); expect(r.successActions).toBe(2);
  });
  it('resource stats: read/write/delete classification (create+update=write), uniqueUsers, lastAccess', async () => {
    const r = await svc(SET).getResourceAccessStats('doc', undefined, JAN);
    expect(r.totalAccess).toBe(4); expect(r.readCount).toBe(1); expect(r.writeCount).toBe(2); expect(r.deleteCount).toBe(0);
    expect(r.uniqueUsers).toBe(2); // u1,u2 (a7 u1)
    expect(r.lastAccess.toISOString()).toBe('2026-01-08T10:00:00.000Z');
    expect(r.resourceId).toBeUndefined();
  });
  it('resource stats with resourceId filter narrows to d1', async () => {
    const r = await svc(SET).getResourceAccessStats('doc', 'd1', JAN);
    expect(r.totalAccess).toBe(2); expect(r.readCount).toBe(1); expect(r.uniqueUsers).toBe(1);
  });
  it('getActiveUsers: counts, desc, limit, tie keeps insertion order', async () => {
    const r = await svc(SET).getActiveUsers(JAN, 2);
    expect(r).toEqual([
      { userId: 'u1', username: 'alice', count: 3 },
      { userId: 'u2', username: 'bob', count: 3 },
    ]);
  });
  it('getActiveUsers default limit 10 returns all 3 users', async () => {
    const r = await svc(SET).getActiveUsers(JAN);
    expect(r.map(x => x.userId)).toEqual(['u1', 'u2', 'u3']);
  });
  it('getActiveResources: counts by type, limit', async () => {
    const r = await svc(SET).getActiveResources(JAN, 1);
    expect(r).toEqual([{ resourceType: 'doc', count: 4 }]);
  });
});

describe('T812 getErrorRate', () => {
  it('error = failure OR level error/critical (union, no double count)', async () => {
    const r = await svc(SET).getErrorRate(JAN);
    expect(r.totalOperations).toBe(8);
    // failures: a3(fail+error), a5(fail+critical); level-error/critical adds none new -> 2
    expect(r.errorCount).toBe(2); expect(r.errorRate).toBe(25);
    expect(r.byLevel).toEqual({ debug: 1, info: 4, warn: 1, error: 1, critical: 1 });
  });
  it('level=error with status=success still counts as error', async () => {
    const r = await svc([ev({ level: 'error', status: 'success' })]).getErrorRate();
    expect(r.errorCount).toBe(1); expect(r.errorRate).toBe(100);
  });
  it('status=failure with level=info counts as error', async () => {
    const r = await svc([ev({ level: 'info', status: 'failure' })]).getErrorRate();
    expect(r.errorCount).toBe(1);
  });
  it('precision: 1/3 -> 33.333...%', async () => {
    const r = await svc([ev({ status: 'failure' }), ev(), ev()]).getErrorRate();
    expect(r.errorRate).toBeCloseTo(100 / 3, 10);
  });
});

describe('T812 empty / singleton edge cases', () => {
  it('empty aggregate: total 0, items []', async () => {
    const r = await svc([]).aggregate({ field: 'level', timeRange: JAN });
    expect(r.total).toBe(0); expect(r.items).toEqual([]);
  });
  it('empty aggregate without timeRange returns epoch fallback timeRange', async () => {
    const r = await svc([]).aggregate({ field: 'level' });
    expect(r.timeRange.start.getTime()).toBe(0);
    expect(r.timeRange.end.getTime()).toBeGreaterThan(0);
  });
  it('empty error rate: 0 total, rate 0 (no NaN), zeroed byLevel', async () => {
    const r = await svc([]).getErrorRate();
    expect(r).toEqual({ totalOperations: 0, errorCount: 0, errorRate: 0, byLevel: { debug: 0, info: 0, warn: 0, error: 0, critical: 0 } });
  });
  it('empty user stats: zeros, no username (undefined key present), lastActivity ~now', async () => {
    const before = Date.now();
    const r = await svc([]).getUserActivityStats('ghost');
    expect(r.totalActions).toBe(0); expect(r.successActions).toBe(0); expect(r.failedActions).toBe(0);
    expect(r.username).toBeUndefined(); expect(r.topActions).toEqual([]); expect(r.topResources).toEqual([]);
    expect(r.lastActivity.getTime()).toBeGreaterThanOrEqual(before);
  });
  it('empty resource stats: zeros, lastAccess ~now', async () => {
    const r = await svc([]).getResourceAccessStats('doc');
    expect(r.totalAccess).toBe(0); expect(r.uniqueUsers).toBe(0); expect(r.lastAccess).toBeInstanceOf(Date);
  });
  it('empty active users/resources: []', async () => {
    expect(await svc([]).getActiveUsers()).toEqual([]);
    expect(await svc([]).getActiveResources()).toEqual([]);
  });
  it('empty trends in window: all-zero points with full byLevel/byCategory zero maps', async () => {
    const r = await svc([]).getTrends(range('2026-02-01T00:00:00Z', '2026-02-03T00:00:00Z'), 'day');
    expect(r.points).toHaveLength(2);
    expect(r.points[0].count).toBe(0);
    expect(r.points[0].byLevel).toEqual({ debug: 0, info: 0, warn: 0, error: 0, critical: 0 });
    expect(r.points[0].byCategory).toEqual({ user: 0, system: 0, business: 0, security: 0, compliance: 0, data: 0, admin: 0 });
  });
  it('singleton aggregate: 100% single bucket', async () => {
    const r = await svc([ev({})]).aggregate({ field: 'status' });
    expect(r.items).toEqual([{ key: 'success', count: 1, percentage: 100 }]); expect(r.total).toBe(1);
  });
  it('QUIRK singleton error-rate with unknown level: byLevel[unknown]++ yields NaN entry growth but errorCount unaffected ', async () => {
    const r = await svc([ev({ level: 'bogus' as never, status: 'success' })]).getErrorRate();
    expect(r.totalOperations).toBe(1); expect(r.errorCount).toBe(0);
    // byLevel.bogus = undefined++ => NaN, stored as extra key
    expect((r.byLevel as Record<string, number>)['bogus']).toBeNaN();
  });
});
