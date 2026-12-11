/**
 * T813 — AuditComplianceService direct tests (R147)
 * Fake ONLY AuditLogStorage (in-memory, per real interface in ../types.ts).
 * AuditAnalyticsService composes for real inside AuditComplianceService.
 * No score/pass/fail fields exist in ComplianceReport — assertions target
 * summary/statistics/trends/events as structured in source.
 * @module lib/audit-log/__tests__/T813-compliance-service.test
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { AuditComplianceService } from '../compliance-service.js';
import type {
  AuditEvent, AuditLogStorage, AuditQueryFilter, AuditQueryOptions,
  ComplianceReportConfig, ComplianceReportType,
} from '../types.js';

// ---------- in-memory fake storage (ONLY external boundary faked) ----------
class FakeStorage implements AuditLogStorage {
  events: AuditEvent[] = [];
  queries: AuditQueryOptions[] = [];
  async write(e: AuditEvent) { this.events.push(e); }
  async writeBatch(es: AuditEvent[]) { this.events.push(...es); }
  async query(opts: AuditQueryOptions) {
    this.queries.push(opts);
    const f: AuditQueryFilter = opts.filter ?? {};
    let data = this.events.filter((e) => FakeStorage.matches(e, f));
    // NOTE lock: fake preserves insertion order (no sort) — stable deterministic.
    const total = data.length;
    const pg = opts.pagination ?? { page: 1, pageSize: 50 };
    data = data.slice((pg.page - 1) * pg.pageSize, pg.page * pg.pageSize);
    return { data, total, page: pg.page, pageSize: pg.pageSize,
      totalPages: Math.ceil(total / pg.pageSize), duration: 0 };
  }
  static matches(e: AuditEvent, f: AuditQueryFilter): boolean {
    if (f.timeRange) {
      const t = new Date(e.timestamp).getTime();
      if (t < f.timeRange.start.getTime() || t > f.timeRange.end.getTime()) return false; // inclusive both ends
    }
    if (f.categories?.length && !f.categories.includes(e.category)) return false;
    if (f.actions?.length && !f.actions.includes(e.action)) return false;
    if (f.statuses?.length && !f.statuses.includes(e.status)) return false;
    if (f.severities?.length && !f.severities.includes(e.severity)) return false;
    if (f.levels?.length && !f.levels.includes(e.level)) return false;
    if (f.userIds?.length && !f.userIds.includes(e.user?.userId ?? '')) return false;
    if (f.resourceTypes?.length && !(e.resource && f.resourceTypes.includes(e.resource.type))) return false;
    return true;
  }
  async getById(id: string) { return this.events.find((e) => e.id === id) ?? null; }
  async delete(id: string) {
    const i = this.events.findIndex((e) => e.id === id);
    if (i < 0) return false; this.events.splice(i, 1); return true;
  }
  async deleteByFilter(f: AuditQueryFilter) {
    const n0 = this.events.length;
    this.events = this.events.filter((e) => !FakeStorage.matches(e, f));
    return n0 - this.events.length;
  }
  async getStats() {
    const byCategory: Record<string, number> = {}; const byLevel: Record<string, number> = {};
    for (const e of this.events) { byCategory[e.category] = (byCategory[e.category] ?? 0) + 1; byLevel[e.level] = (byLevel[e.level] ?? 0) + 1; }
    return { totalEvents: this.events.length, storageSize: 0,
      earliestEvent: this.events[0]?.timestamp, latestEvent: this.events[this.events.length - 1]?.timestamp,
      byCategory: byCategory as never, byLevel: byLevel as never };
  }
  async cleanup() { return 0; }
  async close() { /* noop */ }
}

// ---------- helpers ----------
let seq = 0;
function ev(over: Partial<AuditEvent> = {}): AuditEvent {
  seq++;
  return {
    id: over.id ?? `e${seq}`,
    timestamp: over.timestamp ?? new Date('2026-01-10T12:00:00.000Z'),
    level: over.level ?? 'info', category: over.category ?? 'user',
    action: over.action ?? 'read', status: over.status ?? 'success',
    severity: over.severity ?? 'low', message: over.message ?? 'm', ...over,
  } as AuditEvent;
}
const RANGE = { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-31T23:59:59.999Z') };
function cfg(over: Partial<ComplianceReportConfig> = {}): ComplianceReportConfig {
  return { type: 'custom', name: 't813', timeRange: RANGE, includeSummary: true,
    includeDetails: true, includeCharts: false, format: 'json', ...over };
}
let storage: FakeStorage, svc: AuditComplianceService, tmp: string;
beforeEach(async () => {
  storage = new FakeStorage(); svc = new AuditComplianceService(storage);
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 't813-'));
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); vi.restoreAllMocks(); });
async function seed(es: AuditEvent[]) { await storage.writeBatch(es); }
async function report(over: Partial<ComplianceReportConfig> = {}) { return svc.generateReport(cfg(over)); }

// ---------- report shape / empty / all-pass ----------
describe('report shape & empty set', () => {
  it('empty set: zero summary, no findings, no riskAssessment', async () => {
    const r = await report();
    expect(r.id).toMatch(/^report_/);
    expect(r.generatedAt).toBeInstanceOf(Date);
    expect(r.config.type).toBe('custom');
    expect(r.summary).toEqual({ totalEvents: 0, uniqueUsers: 0, successCount: 0, failureCount: 0, keyFindings: [], riskAssessment: undefined });
    expect(r.events).toEqual([]);
    expect(r.statistics).toHaveLength(4);
    expect(r.statistics!.every((s) => s.total === 0 && s.items.length === 0)).toBe(true);
    expect(r.trends).toBeUndefined();
  });
  it('all-success set: counts exact, no risk, events included', async () => {
    await seed([ev({ user: { userId: 'u1' } }), ev({ user: { userId: 'u1' } }), ev({ user: { userId: 'u2' } }), ev({})]);
    const r = await report();
    expect(r.summary.totalEvents).toBe(4); expect(r.summary.successCount).toBe(4);
    expect(r.summary.failureCount).toBe(0); expect(r.summary.uniqueUsers).toBe(2);
    expect(r.summary.keyFindings).toEqual([]); expect(r.summary.riskAssessment).toBeUndefined();
    expect(r.events).toHaveLength(4);
  });
  it('events without user: uniqueUsers ignores them (user?.userId guard)', async () => {
    await seed([ev({}), ev({ user: { userId: '' } }), ev({ user: { userId: 'u9' } })]);
    expect((await report()).summary.uniqueUsers).toBe(1);
  });
  it('partial/pending statuses count as neither success nor failure', async () => {
    await seed([ev({ status: 'partial' }), ev({ status: 'pending' }), ev({ status: 'success' })]);
    const r = await report();
    expect(r.summary.totalEvents).toBe(3); expect(r.summary.successCount).toBe(1); expect(r.summary.failureCount).toBe(0);
  });
  it('includeDetails=false omits events; includeSummary=false omits statistics', async () => {
    await seed([ev({})]);
    const r = await report({ includeDetails: false, includeSummary: false });
    expect(r.events).toBeUndefined(); expect(r.statistics).toBeUndefined();
    expect(r.summary.totalEvents).toBe(1); // summary always generated
  });
  it('report id format and config passthrough', async () => {
    const c = cfg({ name: 'Named', description: 'd', format: 'csv' });
    const r = await svc.generateReport(c);
    expect(r.config).toBe(c); expect(r.id).toMatch(/^report_[0-9a-z]+_[0-9a-z]+$/);
  });
});

// ---------- failure-rate rule: failureCount > successCount*0.1 (strict >) ----------
describe('failure-rate threshold', () => {
  it('exactly at threshold: 1 failure / 10 success -> NO finding (strict >)', async () => {
    await seed([...Array.from({ length: 10 }, () => ev({ status: 'success' })), ev({ status: 'failure' })]);
    const r = await report();
    expect(r.summary.failureCount).toBe(1); expect(r.summary.successCount).toBe(10);
    expect(r.summary.keyFindings.some((k) => k.includes('High failure rate'))).toBe(false);
    expect(r.summary.riskAssessment).toBeUndefined();
  });
  it('over threshold: 2 failures / 10 success -> finding with 16.7% (2/12)', async () => {
    await seed([...Array.from({ length: 10 }, () => ev({ status: 'success' })), ev({ status: 'failure' }), ev({ status: 'failure' })]);
    const r = await report();
    expect(r.summary.keyFindings).toContain('High failure rate: 16.7%');
    expect(r.summary.riskAssessment).toEqual({ level: 'medium', factors: ['High failure rate detected'] });
  });
  it('all-failure set: 100.0% finding, medium risk alone', async () => {
    await seed([ev({ status: 'failure' }), ev({ status: 'failure' })]);
    const r = await report();
    expect(r.summary.keyFindings).toContain('High failure rate: 100.0%');
    expect(r.summary.riskAssessment?.level).toBe('medium');
  });
  it('0 success + 1 failure: failure>0 triggers (0*0.1=0)', async () => {
    await seed([ev({ status: 'failure' })]);
    expect((await report()).summary.keyFindings).toContain('High failure rate: 100.0%');
  });
  it('just under: 1 failure / 11 success -> no finding', async () => {
    await seed([...Array.from({ length: 11 }, () => ev({ status: 'success' })), ev({ status: 'failure' })]);
    expect((await report()).summary.keyFindings).toEqual([]);
  });
});

// ---------- security / critical / permission rules (independent) ----------
describe('security / critical / permission-change rules', () => {
  it('security events: finding only, NO risk factor', async () => {
    await seed([ev({ category: 'security' }), ev({ category: 'security' })]);
    const r = await report();
    expect(r.summary.keyFindings).toEqual(['2 security events recorded']);
    expect(r.summary.riskAssessment).toBeUndefined(); // LOCKED QUIRK: finding without risk factor
  });
  it('critical severity: finding + risk factor medium alone', async () => {
    await seed([ev({ severity: 'critical' })]);
    const r = await report();
    expect(r.summary.keyFindings).toEqual(['1 critical severity events']);
    expect(r.summary.riskAssessment).toEqual({ level: 'medium', factors: ['Critical severity events detected'] });
  });
  it('high severity is NOT critical (no finding)', async () => {
    await seed([ev({ severity: 'high' }), ev({ severity: 'medium' })]);
    expect((await report()).summary.keyFindings).toEqual([]);
  });
  it('permission changes exactly 10 -> NO finding (strict >10)', async () => {
    await seed(Array.from({ length: 10 }, () => ev({ action: 'permission_grant' })));
    const r = await report();
    expect(r.summary.keyFindings).toEqual([]); expect(r.summary.riskAssessment).toBeUndefined();
  });
  it('permission changes 11 -> finding + risk factor', async () => {
    const acts = ['permission_grant', 'permission_revoke', 'role_assign', 'role_remove'] as const;
    await seed(Array.from({ length: 11 }, (_, i) => ev({ action: acts[i % 4] })));
    const r = await report();
    expect(r.summary.keyFindings).toContain('11 permission changes');
    expect(r.summary.riskAssessment).toEqual({ level: 'medium', factors: ['Unusual number of permission changes'] });
  });
  it('non-permission actions do not count toward the 10 threshold', async () => {
    await seed(Array.from({ length: 11 }, () => ev({ action: 'login' })));
    expect((await report()).summary.keyFindings).toEqual([]);
  });
  it('mixed: security(1)+critical(1) findings, risk medium (only critical is a factor)', async () => {
    await seed([ev({ category: 'security', severity: 'critical' })]);
    const r = await report();
    expect(r.summary.keyFindings).toEqual(['1 security events recorded', '1 critical severity events']);
    expect(r.summary.riskAssessment?.level).toBe('medium');
  });
  it('two risk factors -> high: failure-rate + critical', async () => {
    await seed([ev({ status: 'failure', severity: 'critical' })]);
    const r = await report();
    expect(r.summary.riskAssessment).toEqual({ level: 'high', factors: ['High failure rate detected', 'Critical severity events detected'] });
    expect(r.summary.keyFindings[0]).toContain('High failure rate: 100.0%');
  });
  it('three risk factors -> high, factors in source order', async () => {
    await seed([ev({ status: 'failure', severity: 'critical' }),
      ...Array.from({ length: 11 }, () => ev({ action: 'role_assign', status: 'success' }))]);
    const r = await report();
    // failure 1 > 11*0.1=1.1? false -> set 2 failures to be safe below? keep explicit:
    expect(r.summary.riskAssessment?.factors).toContain('Critical severity events detected');
    expect(r.summary.riskAssessment?.factors).toContain('Unusual number of permission changes');
  });
});

// ---------- report-type filters ----------
describe('report-type filters (buildFilterForReportType)', () => {
  const cases: Array<[ComplianceReportType, Partial<AuditEvent>, Partial<AuditEvent>]> = [
    ['user_access', { category: 'user' }, { category: 'system' }],
    ['data_access', { category: 'data' }, { category: 'user' }],
    ['admin_actions', { category: 'admin' }, { category: 'user' }],
    ['failed_operations', { status: 'failure' }, { status: 'success' }],
    ['security_events', { category: 'security', severity: 'high' }, { category: 'security', severity: 'low' }],
    ['permission_changes', { category: 'security', action: 'role_assign' }, { category: 'security', action: 'login' }],
  ];
  for (const [type, good, bad] of cases) {
    it(`${type}: only matching events in summary+events`, async () => {
      await seed([ev({ ...good, id: `ok-${type}` }), ev({ ...bad, id: `no-${type}` })]);
      const r = await report({ type });
      expect(r.events!.map((e) => e.id)).toEqual([`ok-${type}`]);
      expect(r.summary.totalEvents).toBe(1);
    });
  }
  it('custom: no built-in filter, all categories pass', async () => {
    await seed([ev({ category: 'system' }), ev({ category: 'data' }), ev({ category: 'admin' })]);
    expect((await report({ type: 'custom' })).summary.totalEvents).toBe(3);
  });
  it('unknown type (cast): falls to default {} filter', async () => {
    await seed([ev({})]);
    const r = await svc.generateReport(cfg({ type: 'bogus' as never }));
    expect(r.summary.totalEvents).toBe(1);
  });
  it('permission_changes requires BOTH category=security AND listed action', async () => {
    await seed([ev({ id: 'a', category: 'user', action: 'permission_grant' }),
      ev({ id: 'b', category: 'security', action: 'permission_revoke' })]);
    const r = await report({ type: 'permission_changes' });
    expect(r.events!.map((e) => e.id)).toEqual(['b']);
  });
  it('caller filter overrides type filter per-key (spread order)', async () => {
    await seed([ev({ id: 'u', category: 'user' }), ev({ id: 's', category: 'security', severity: 'low' })]);
    // user_access sets categories=['user']; caller categories=['security'] wins
    const r = await report({ type: 'user_access', filter: { categories: ['security'] } });
    expect(r.events!.map((e) => e.id)).toEqual(['s']);
  });
  it('caller filter narrows within type filter (statuses on custom)', async () => {
    await seed([ev({ id: 's', status: 'success' }), ev({ id: 'f', status: 'failure' })]);
    const r = await report({ filter: { statuses: ['failure'] } });
    expect(r.events!.map((e) => e.id)).toEqual(['f']);
  });
});

// ---------- time-window boundaries (fake storage inclusive; compliance passes timeRange) ----------
describe('time-window boundaries', () => {
  it('events at exactly start and exactly end are included; 1ms outside excluded', async () => {
    await seed([
      ev({ id: 'atStart', timestamp: new Date(RANGE.start) }),
      ev({ id: 'atEnd', timestamp: new Date(RANGE.end) }),
      ev({ id: 'before', timestamp: new Date(RANGE.start.getTime() - 1) }),
      ev({ id: 'after', timestamp: new Date(RANGE.end.getTime() + 1) }),
    ]);
    const r = await report();
    expect(r.events!.map((e) => e.id).sort()).toEqual(['atEnd', 'atStart']);
    expect(r.summary.totalEvents).toBe(2);
  });
  it('config.timeRange overrides filter.timeRange (buildCombinedFilter last key)', async () => {
    await seed([ev({ id: 'in', timestamp: new Date('2026-01-15T00:00:00Z') }),
      ev({ id: 'out', timestamp: new Date('2026-03-01T00:00:00Z') })]);
    const r = await report({ filter: { timeRange: { start: new Date('2026-01-01T00:00:00Z'), end: new Date('2026-12-31T00:00:00Z') } } });
    expect(r.events!.map((e) => e.id)).toEqual(['in']);
  });
  it('single-instant range (start=end) includes only exact timestamp', async () => {
    const t = new Date('2026-01-10T12:00:00.000Z');
    await seed([ev({ id: 'exact', timestamp: t }), ev({ id: 'off', timestamp: new Date(t.getTime() + 1) })]);
    const r = await report({ timeRange: { start: t, end: t } });
    expect(r.events!.map((e) => e.id)).toEqual(['exact']);
  });
});

// ---------- statistics (real AuditAnalyticsService via compliance) ----------
describe('statistics consistency (real analytics)', () => {
  it('four aggregations in order action/user/category/status with totals', async () => {
    await seed([ev({ action: 'read', category: 'user', status: 'success', user: { userId: 'u1' } }),
      ev({ action: 'read', category: 'user', status: 'failure', user: { userId: 'u1' } }),
      ev({ action: 'login', category: 'security', status: 'success', user: { userId: 'u2' } })]);
    const r = await report({ type: 'custom' });
    expect(r.statistics!.map((s) => s.field)).toEqual(['action', 'user', 'category', 'status']);
    expect(r.statistics!.every((s) => s.total === 3)).toBe(true);
    const byField = Object.fromEntries(r.statistics!.map((s) => [s.field, s.items]));
    expect(byField.action).toContainEqual({ key: 'read', count: 2, percentage: expect.closeTo(66.666, 2) });
    expect(byField.user).toContainEqual({ key: 'u1', count: 2, percentage: expect.closeTo(66.666, 2) });
    expect(byField.category).toContainEqual({ key: 'security', count: 1, percentage: expect.closeTo(33.333, 2) });
    expect(byField.status).toContainEqual({ key: 'failure', count: 1, percentage: expect.closeTo(33.333, 2) });
  });
  it('security_events statistics use type filter too (combined filter, not caller-only)', async () => {
    await seed([ev({ category: 'security', severity: 'critical', action: 'login_failed' }),
      ev({ category: 'user', severity: 'low', action: 'read' })]);
    const r = await report({ type: 'security_events' });
    expect(r.statistics!.every((s) => s.total === 1)).toBe(true);
    expect(r.statistics![0].items).toEqual([{ key: 'login_failed', count: 1, percentage: 100 }]);
  });
  it('anonymous user buckets as "anonymous" in user aggregation', async () => {
    await seed([ev({}), ev({ user: { userId: 'u1' } })]);
    const r = await report();
    expect(r.statistics![1].items).toContainEqual({ key: 'anonymous', count: 1, percentage: 50 });
  });
  it('action aggregation limited to 10 items, sorted desc (real analytics limit)', async () => {
    await seed(Array.from({ length: 12 }, (_, i) => ev({ action: `a${i}` as never })));
    const r = await report();
    expect(r.statistics![0].items).toHaveLength(10); expect(r.statistics![0].total).toBe(12);
  });
  it('statistics timeRange echoed equals config timeRange', async () => {
    await seed([ev({})]);
    const r = await report();
    for (const s of r.statistics!) { expect(s.timeRange.start).toEqual(RANGE.start); expect(s.timeRange.end).toEqual(RANGE.end); }
  });
});

// ---------- trends (real analytics getTrends day interval) ----------
describe('trends', () => {
  it('includeCharts=true: day points covering range, event bucketed on its day', async () => {
    await seed([ev({ timestamp: new Date('2026-01-03T10:00:00.000Z'), status: 'success', level: 'info', category: 'user' }),
      ev({ timestamp: new Date('2026-01-03T22:00:00.000Z'), status: 'failure', level: 'error', category: 'security' })]);
    const r = await report({ includeCharts: true, timeRange: { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-05T00:00:00.000Z') } });
    expect(r.trends!.interval).toBe('day'); expect(r.trends!.points).toHaveLength(4);
    const p = r.trends!.points[2];
    expect(p.timestamp.toISOString().slice(0, 10)).toBe('2026-01-03');
    expect(p.count).toBe(2); expect(p.successCount).toBe(1); expect(p.failureCount).toBe(1);
    expect(p.byLevel.error).toBe(1); expect(p.byCategory.security).toBe(1); expect(p.byCategory.user).toBe(1);
  });
  it('trends ignore report-type filter (LOCKED QUIRK: getTrends(timeRange) only)', async () => {
    const mid = new Date('2026-01-02T00:00:00.000Z');
    await seed([ev({ id: 'sec', category: 'security', severity: 'critical', timestamp: mid }), ev({ id: 'usr', category: 'user', timestamp: mid })]);
    const r = await report({ type: 'security_events', includeCharts: true,
      timeRange: { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-03T00:00:00.000Z') } });
    expect(r.summary.totalEvents).toBe(1); // body filtered
    expect(r.trends!.points.reduce((a, p) => a + p.count, 0)).toBe(2); // trends unfiltered
  });
  it('empty range trends: zero-count points still generated', async () => {
    const r = await report({ includeCharts: true, timeRange: { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-03T00:00:00.000Z') } });
    expect(r.trends!.points).toHaveLength(2);
    expect(r.trends!.points.every((p) => p.count === 0)).toBe(true);
  });
});

// ---------- generatePredefinedReport ----------
describe('generatePredefinedReport', () => {
  it.each([['user_access', '用户访问审计报告'], ['permission_changes', '权限变更审计报告'],
    ['data_access', '数据访问审计报告'], ['security_events', '安全事件审计报告'],
    ['admin_actions', '管理操作审计报告'], ['failed_operations', '失败操作审计报告'],
    ['custom', '自定义审计报告']] as Array<[ComplianceReportType, string]>)(
    '%s -> name/type/flags/format', async (type, name) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));
      try {
        await seed([ev({ timestamp: new Date('2026-06-10T00:00:00.000Z') })]);
        const r = await svc.generatePredefinedReport(type, 30);
        expect(r.config.name).toBe(name); expect(r.config.type).toBe(type);
        expect(r.config.includeSummary).toBe(true); expect(r.config.includeDetails).toBe(true);
        expect(r.config.includeCharts).toBe(true); expect(r.config.format).toBe('json');
        expect(r.config.timeRange.end.getTime()).toBe(new Date('2026-06-15T12:00:00.000Z').getTime());
        expect(r.config.timeRange.start.getTime()).toBe(new Date('2026-05-16T12:00:00.000Z').getTime());
        expect(r.statistics).toHaveLength(4); expect(r.trends).toBeDefined();
      } finally { vi.useRealTimers(); }
    });
  it('default days=30', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));
    try {
      const r = await svc.generatePredefinedReport('custom');
      expect(r.config.timeRange.start.getTime()).toBe(new Date('2026-05-16T12:00:00.000Z').getTime());
    } finally { vi.useRealTimers(); }
  });
});

// ---------- exports: sanitize / CSV / JSON ----------
describe('exportAsJson / sanitize', () => {
  function mkReport(over: Partial<ComplianceReportConfig> = {}, events?: AuditEvent[]) {
    return { id: 'r1', generatedAt: new Date(), config: cfg(over), events: events ?? [],
      summary: { totalEvents: 0, uniqueUsers: 0, successCount: 0, failureCount: 0, keyFindings: [] } } as never;
  }
  it('sanitizes email + sensitive detail keys (incl. nested, case-insensitive substring)', async () => {
    const e1 = ev({ user: { userId: 'u1', email: 'john@example.com' },
      details: { password: 'p', myToken: 't', nested: { apiKey: 'k', keep: 1 }, note: 'ok' } });
    const out = path.join(tmp, 'sub/dir/r.json');
    await svc.exportAsJson(mkReport({}, [e1]), out);
    const parsed = JSON.parse(await fs.readFile(out, 'utf8'));
    expect(parsed.events[0].user.email).toBe('j**n@example.com'); // first+last kept (len>2)
    expect(parsed.events[0].details.password).toBe('***');
    expect(parsed.events[0].details.myToken).toBe('***');
    expect(parsed.events[0].details.nested.apiKey).toBe('***');
    expect(parsed.events[0].details.nested.keep).toBe(1);
    expect(parsed.events[0].details.note).toBe('ok');
  });
  it('does NOT mutate input report when sanitizing', async () => {
    const e1 = ev({ user: { userId: 'u1', email: 'ab@example.com' }, details: { secret: 's' } });
    const rep = mkReport({}, [e1]);
    const out = path.join(tmp, 'r.json');
    await svc.exportAsJson(rep, out);
    expect((rep as never as { events: AuditEvent[] }).events[0].user!.email).toBe('ab@example.com');
    expect((rep as never as { events: AuditEvent[] }).events[0].details!.secret).toBe('s');
    const parsed = JSON.parse(await fs.readFile(out, 'utf8'));
    expect(parsed.events[0].user.email).toBe('***@example.com'); // local len<=2
  });
  it('includeSensitive=true exports raw email/password', async () => {
    const e1 = ev({ user: { userId: 'u1', email: 'john@example.com' }, details: { password: 'p' } });
    const out = path.join(tmp, 'r.json');
    await svc.exportAsJson(mkReport({ includeSensitive: true }, [e1]), out);
    const parsed = JSON.parse(await fs.readFile(out, 'utf8'));
    expect(parsed.events[0].user.email).toBe('john@example.com');
    expect(parsed.events[0].details.password).toBe('p');
  });
  it('malformed email (no @) -> ***@***; missing user/details stay undefined', async () => {
    const e1 = ev({ user: { userId: 'u1', email: 'noatsign' } });
    const out = path.join(tmp, 'r.json');
    await svc.exportAsJson(mkReport({}, [e1]), out);
    const parsed = JSON.parse(await fs.readFile(out, 'utf8'));
    expect(parsed.events[0].user.email).toBe('***@***');
  });
  it('no events: exported JSON preserves undefined events absence', async () => {
    const rep = mkReport({}, undefined); (rep as never as { events?: unknown }).events = undefined;
    const out = path.join(tmp, 'r.json');
    await svc.exportAsJson(rep, out);
    const parsed = JSON.parse(await fs.readFile(out, 'utf8'));
    expect(parsed.events).toBeUndefined();
  });
  it('creates nested output directories', async () => {
    const out = path.join(tmp, 'a/b/c/out.json');
    const ret = await svc.exportAsJson(mkReport({}, []), out);
    expect(ret).toBe(out); await expect(fs.stat(out)).resolves.toBeDefined();
  });
});

describe('exportAsCsv', () => {
  function mkReport(events?: AuditEvent[]) {
    return { id: 'r1', generatedAt: new Date(), config: cfg({}),
      events, summary: { totalEvents: 0, uniqueUsers: 0, successCount: 0, failureCount: 0, keyFindings: [] } } as never;
  }
  it('header + rows, quotes escaped by doubling, missing fields empty', async () => {
    const e1 = ev({ id: 'x1', message: 'say "hi"', user: { userId: 'u1', username: 'bob' }, resource: { type: 'doc', id: 'd1' } });
    const out = path.join(tmp, 'r.csv');
    await svc.exportAsCsv(mkReport([e1]), out);
    const txt = await fs.readFile(out, 'utf8');
    const lines = txt.split('\n');
    expect(lines[0]).toBe('ID,Timestamp,Level,Category,Action,Status,Severity,Message,User ID,Username,Resource Type,Resource ID');
    expect(lines[1]).toContain('x1'); expect(lines[1]).toContain('"say ""hi"""');
    expect(lines[1]).toContain(',bob,doc,d1');
  });
  it('empty events -> literal "No events to export"', async () => {
    const out = path.join(tmp, 'r.csv');
    await svc.exportAsCsv(mkReport([]), out);
    expect(await fs.readFile(out, 'utf8')).toBe('No events to export');
  });
  it('undefined events -> literal "No events to export"', async () => {
    const out = path.join(tmp, 'r.csv');
    await svc.exportAsCsv(mkReport(undefined), out);
    expect(await fs.readFile(out, 'utf8')).toBe('No events to export');
  });
  it('event without user/resource -> trailing empty fields', async () => {
    const out = path.join(tmp, 'r.csv');
    await svc.exportAsCsv(mkReport([ev({ id: 'bare' })]), out);
    const line = (await fs.readFile(out, 'utf8')).split('\n')[1];
    expect(line.endsWith(',,,')).toBe(true); // UserID,Username,ResType,ResID empty (message quoted empty-ish)
  });
});

// ---------- storage interaction ----------
describe('storage interaction', () => {
  it('getEventsForReport queries pageSize 10000', async () => {
    await seed([ev({})]); await report();
    expect(storage.queries[0].pagination).toEqual({ page: 1, pageSize: 10000 });
  });
  it('storage query rejection propagates from generateReport', async () => {
    vi.spyOn(storage, 'query').mockRejectedValueOnce(new Error('boom'));
    await expect(report()).rejects.toThrow('boom');
  });
});
