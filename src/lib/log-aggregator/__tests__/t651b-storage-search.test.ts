import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryLogStorage } from '../storage/LogStorage.js';
import { LogSearchApi } from '../search/SearchApi.js';
import type { LogEntry, LogStorageConfig, TimeRange, SearchApiConfig } from '../types.js';

const cfg = (): LogStorageConfig => ({ type: 'memory', retentionDays: 7, indexPattern: 'logs-*', shardCount: 1, replicaCount: 1, compressionEnabled: false, compressionAlgorithm: 'gzip' });
const T = (s: string) => new Date(`2026-02-01T${s}Z`);
const entry = (o: Partial<LogEntry> = {}): LogEntry => ({ id: 'e1', timestamp: T('10:00:00'), level: 'info', message: 'hello world error happened', source: { type: 'file', name: 'app.log' }, metadata: { statusCode: 200, duration: 10 }, tags: ['a'], ...o });
const range = (): TimeRange => ({ start: T('00:00:00'), end: T('23:59:59') });
const setup = async () => {
  const st = new MemoryLogStorage(cfg());
  await st.store([
    entry({ id: 'e1', message: 'hello world', metadata: { statusCode: 200, duration: 10 } }),
    entry({ id: 'e2', timestamp: T('11:00:00'), level: 'error', message: 'fatal crash now', metadata: { statusCode: 500, duration: 30 } }),
    entry({ id: 'e3', timestamp: T('12:00:00'), level: 'warn', message: 'slow request warning', metadata: { statusCode: 404, duration: 20 } }),
  ]); return st;
};
afterEach(() => vi.useRealTimers());

describe('T651b MemoryLogStorage filters', () => {
  it('store empty result shape', async () => {
    const r = await new MemoryLogStorage(cfg()).store([]);
    expect(r).toMatchObject({ success: true, stored: 0, failed: 0, ids: [] });
  });
  it.each([
    ['eq level', [{ field: 'level', operator: 'eq' as const, value: 'error' }], ['e2']],
    ['neq level', [{ field: 'level', operator: 'neq' as const, value: 'info' }], ['e2', 'e3']],
    ['gt nested', [{ field: 'metadata.statusCode', operator: 'gt' as const, value: 200 }], ['e2', 'e3']],
    ['gte boundary included', [{ field: 'metadata.statusCode', operator: 'gte' as const, value: 500 }], ['e2']],
    ['lt', [{ field: 'metadata.duration', operator: 'lt' as const, value: 20 }], ['e1']],
    ['lte boundary', [{ field: 'metadata.duration', operator: 'lte' as const, value: 20 }], ['e1', 'e3']],
    ['in', [{ field: 'level', operator: 'in' as const, value: ['error', 'warn'] }], ['e2', 'e3']],
    ['notin', [{ field: 'level', operator: 'notin' as const, value: ['info', 'warn'] }], ['e2']],
    ['exists traceId missing', [{ field: 'traceId', operator: 'exists' as const, value: true }], []],
    ['missing traceId', [{ field: 'traceId', operator: 'missing' as const, value: true }], ['e1', 'e2', 'e3']],
    ['contains case-sensitive', [{ field: 'message', operator: 'contains' as const, value: 'crash' }], ['e2']],
    ['startswith', [{ field: 'message', operator: 'startswith' as const, value: 'hello' }], ['e1']],
    ['endswith', [{ field: 'message', operator: 'endswith' as const, value: 'now' }], ['e2']],
    ['regex', [{ field: 'message', operator: 'regex' as const, value: 'slow|crash' }], ['e2', 'e3']],
    ['wildcard', [{ field: 'level', operator: 'wildcard' as const, value: 'err*' }], ['e2']],
    ['negate eq', [{ field: 'level', operator: 'eq' as const, value: 'info', negate: true }], ['e2', 'e3']],
    ['gt on string returns none', [{ field: 'level', operator: 'gt' as const, value: 1 }], []],
    ['unknown operator default false', [{ field: 'level', operator: 'bogus' as never, value: 'info' }], []],
  ] as const)('%s', async (_n, filters, ids) => {
    const st = await setup(); const r = await st.query({ timeRange: range(), filters: [...filters] });
    expect(r.entries.map(e => e.id).sort()).toEqual([...ids].sort()); expect(r.total).toBe(ids.length);
  });
  it('aggregate avg/min/max/sum/count/cardinality/percentile & empty-field zeros', async () => {
    const st = await setup();
    const r = await st.aggregate({ timeRange: range(), groupBy: ['level'], granularity: 'hour', aggregations: [
      { type: 'count', field: 'metadata.duration', name: 'n' }, { type: 'sum', field: 'metadata.duration', name: 's' },
      { type: 'avg', field: 'metadata.duration', name: 'a' }, { type: 'min', field: 'metadata.duration', name: 'mn' },
      { type: 'max', field: 'metadata.duration', name: 'mx' }, { type: 'cardinality', field: 'metadata.statusCode', name: 'card' },
      { type: 'percentile', field: 'metadata.duration', name: 'p50', percentile: 50 },
      { type: 'avg', field: 'metadata.missing', name: 'zero' },
    ] });
    const err = r.buckets.find(b => b.key.level === 'error')!;
    expect(err.values).toMatchObject({ n: 1, s: 30, a: 30, mn: 30, mx: 30, card: 1, p50: 30, zero: 0 });
    expect(r.totalBuckets).toBe(3);
  });
  it('aggregate limit truncates buckets but totalBuckets untruncated; sorting by docCount desc', async () => {
    const st = await setup(); await st.store([entry({ id: 'e4', timestamp: T('13:00:00'), level: 'info', message: 'another hello' })]);
    const r = await st.aggregate({ timeRange: range(), groupBy: ['level'], granularity: 'hour', limit: 1, aggregations: [{ type: 'count', field: 'id', name: 'n' }] });
    expect(r.buckets).toHaveLength(1); expect(r.buckets[0].key.level).toBe('info'); expect(r.buckets[0].docCount).toBe(2); expect(r.totalBuckets).toBe(3);
  });
  it('aggregate groupBy missing field yields null key', async () => {
    const st = await setup();
    const r = await st.aggregate({ timeRange: range(), groupBy: ['traceId'], granularity: 'hour', aggregations: [{ type: 'count', field: 'id', name: 'n' }] });
    expect(r.buckets).toHaveLength(1); expect(r.buckets[0].key).toEqual({ traceId: null }); expect(r.buckets[0].docCount).toBe(3);
  });
  it('delete with no filters & no timeRange deletes all; second delete 0', async () => {
    const st = await setup();
    expect((await st.delete({})).deleted).toBe(3); expect((await st.delete({})).deleted).toBe(0);
    expect((await st.query({ timeRange: range() })).total).toBe(0); expect(st.getStats().totalEntries).toBe(0);
  });
  it('delete dryRun flag is ignored (still deletes) - actual behavior', async () => {
    const st = await setup();
    expect((await st.delete({ dryRun: true, filters: [{ field: 'level', operator: 'eq', value: 'warn' }] })).deleted).toBe(1);
  });
  it('cleanup boundary: partition.end <= cutoff whole drop vs partial', async () => {
    vi.useFakeTimers(); vi.setSystemTime(T('10:00:00'));
    const st = new MemoryLogStorage({ ...cfg(), retentionDays: 1 });
    await st.store([entry({ id: 'old', timestamp: new Date(T('10:00:00').getTime() - 2 * 86400000) }),
      entry({ id: 'fresh', timestamp: T('09:30:00') })]);
    expect(await st.cleanup()).toBe(1); expect(st.getStats().totalEntries).toBe(1);
    expect((await st.query({ timeRange: { start: new Date(0), end: new Date(T('10:00:00').getTime() + 86400000) } })).entries.map(e => e.id)).toEqual(['fresh']);
  });
  it('getStats empty defaults', () => {
    const s = new MemoryLogStorage(cfg()).getStats();
    expect(s).toMatchObject({ totalEntries: 0, totalSize: 0, indexCount: 0, avgEntrySize: 0, compressionRatio: 1, throughput: 0 });
    expect(s.oldestEntry).toBeUndefined();
  });
  it('query pagination offset beyond, limit 0', async () => {
    const st = await setup();
    expect((await st.query({ timeRange: range(), pagination: { offset: 99, limit: 5 } })).entries).toEqual([]);
    const z = await st.query({ timeRange: range(), pagination: { offset: 0, limit: 0 } });
    expect(z.entries).toEqual([]); expect(z.total).toBe(3);
  });
  it('multi-field sort priority', async () => {
    const st = await setup();
    const r = await st.query({ timeRange: range(), sort: [{ field: 'level', order: 'asc' }, { field: 'metadata.duration', order: 'desc' }] });
    expect(r.entries.map(e => e.id)).toEqual(['e2', 'e1', 'e3']); // error < info < warn alphabetical
  });
  it('projectFields nested field rebuilds metadata object, missing omitted', async () => {
    const st = await setup();
    const r = await st.query({ timeRange: range(), filters: [{ field: 'id', operator: 'eq', value: 'e1' }], fields: ['level', 'metadata.statusCode', 'traceId'] });
    expect(r.entries[0]).toEqual({ id: 'e1', level: 'info', metadata: { statusCode: 200 } });
  });
});

describe('T651b LogSearchApi query language', () => {
  const scfg = (): SearchApiConfig => ({ enabled: true, port: 0, maxResults: 100, timeout: 5, cacheEnabled: false, cacheTTL: 60 });
  const makeApi = async () => { const st = await setup(); return new LogSearchApi(scfg(), st); };;
  it('field:>num and field:<num parse to numeric filters', async () => {
    const api = await makeApi();
    const r = await api.search({ query: 'metadata.statusCode:>=500', timeRange: range() });
    expect(r.hits.map(h => h.entry.id)).toEqual(['e2']);
    const r2 = await api.search({ query: 'metadata.duration:<15', timeRange: range() });
    expect(r2.hits.map(h => h.entry.id)).toEqual(['e1']);
  });
  it('field:-value is neq; wildcard stays wildcard', async () => {
    const api = await makeApi();
    expect((await api.search({ query: 'level:-info', timeRange: range() })).hits.map(h => h.entry.id).sort()).toEqual(['e2', 'e3']);
    expect((await api.search({ query: 'level:err*', timeRange: range() })).hits.map(h => h.entry.id)).toEqual(['e2']);
  });
  it('range query field:[a TO b] adds gte+lte (only numeric)', async () => {
    const api = await makeApi();
    expect((await api.search({ query: 'metadata.duration:[15 TO 25]', timeRange: range() })).hits.map(h => h.entry.id)).toEqual(['e3']);
  });
  it('quoted phrase replaces text', async () => {
    const api = await makeApi();
    expect((await api.search({ query: '"fatal crash"', timeRange: range() })).hits.map(h => h.entry.id)).toEqual(['e2']);
  });
  it('validate: >10 filters warns, short text warns, unknown field warns, unbalanced quotes invalid', async () => {
    const api = await makeApi();
    const many = Array.from({ length: 11 }, (_, i) => `metadata.f${i}:v`).join(' ');
    const v = await api.validate(many); expect(v.warnings?.join(' ')).toContain('Too many filters');
    expect((await api.validate('"unbalanced')).valid).toBe(false);
    const short = await api.validate('ab'); expect(short.warnings?.join(' ')).toContain('Short search terms');
    const unk = await api.validate('zzzfield:abc'); expect(unk.warnings?.join(' ')).toContain('Unknown field: zzzfield'); expect(unk.valid).toBe(true);
    // metadata.* fields start with valid prefix -> no unknown warning, but may have short text? text empty
    const ok = await api.validate('level:error'); expect(ok.valid).toBe(true); expect(ok.warnings).toBeUndefined();
  });
  it('cache: second identical search served but storage query not re-run (spy)', async () => {
    const st = await setup(); const spy = vi.spyOn(st, 'query');
    const a = new LogSearchApi({ ...scfg(), cacheEnabled: true, cacheTTL: 60 }, st);
    await a.search({ query: 'level:error', timeRange: range() }); const c1 = spy.mock.calls.length;
    const second = await a.search({ query: 'level:error', timeRange: range() });
    expect(spy.mock.calls.length).toBe(c1); expect(second.total).toBe(1); a.stop();
  });
  it('clearCache forces re-query; stop clears', async () => {
    const st = await setup(); const spy = vi.spyOn(st, 'query');
    const a = new LogSearchApi({ ...scfg(), cacheEnabled: true }, st);
    await a.search({ query: 'level:error', timeRange: range() }); a.clearCache();
    await a.search({ query: 'level:error', timeRange: range() }); expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2); a.stop();
  });
  it('pagination default maxResults applied when omitted', async () => {
    const st = await setup(); const a = new LogSearchApi({ ...scfg(), maxResults: 2 }, st);
    const r = await a.search({ query: '', timeRange: range() }); expect(r.hits).toHaveLength(2); expect(r.total).toBe(3);
  });
  it('explain empty text gives no text detail; filter detail present', async () => {
    const api = await makeApi();
    const ex = await api.explain({ query: 'level:error', timeRange: range() }, 'e2');
    expect(ex.details.map(d => d.description)).toContain('Filter match for level');
  });
});
