/**
 * T815 — LogAnalysisEngine (src/lib/log-aggregator/analysis/AnalysisEngine.ts)
 *
 * Strategy: real LogAnalysisEngine + real MemoryLogStorage (no mocks of the
 * unit under test). Entries are fed via storage.store(); all engine logic
 * (aggregation, z-score/kmeans/dbscan, trends, report, insights, listener
 * dispatch) runs for real. No clock stubbing: Date.now() is only used for
 * ids/anomaly timestamps, never for time-window decisions (confirmed by
 * reading the full source) — windows are delegated to storage.query().
 *
 * LOCKED QUIRKS (asserted as-is, do NOT "fix" in source):
 *  Q1 errorRate precedence bug: `(levelCounts.error || 0 + levelCounts.fatal || 0)`
 *     parses as `error || (0+fatal) || 0` — error_rate anomaly branch is dead
 *     because _baselineStats is never populated anywhere in the class.
 *  Q2 kmeans always emits an outlier for ANY error count >=1 (threshold is
 *     total*0.1, score=10 constant), severity 'medium'.
 *  Q3 isolation_forest & dbscan are aliases of zscore (duplicate anomalies).
 *  Q4 getTopErrors assumes desc-sorted entries: firstSeen=last element,
 *     lastSeen=first element; trend hard-coded 'stable'.
 *  Q5 Events: engine extends EventEmitter but NEVER emits via it; delivery
 *     is only through addEventListener callbacks with {type:'anomaly_detected'}.
 *  Q6 getTopErrors pagination limit=100 silently caps grouping.
 *  Q7 Tie ordering in topErrors/topSources = Map insertion (first-seen) order.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LogAnalysisEngine } from '../AnalysisEngine.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import { EventEmitter } from 'events';
import type {
  AnalysisEngineConfig,
  LogEntry,
  LogLevel,
  TimeRange,
} from '../../types.js';

function cfg(over: Partial<AnalysisEngineConfig['anomalyDetection']> = {}): AnalysisEngineConfig {
  return {
    enabled: true,
    anomalyDetection: { enabled: true, algorithms: ['zscore'], sensitivity: 2, windowSize: 60, minSamples: 10, ...over },
    trendAnalysis: { enabled: true, methods: ['linear'], forecastHorizon: 24, confidenceLevel: 0.95 },
    statisticalReport: { enabled: true, schedule: '0 0 * * *', metrics: [], comparison: 'previous_period' },
  };
}
const STORAGE_CFG = { type: 'memory' as const, retentionDays: 30, indexPattern: 'logs-*', shardCount: 1, replicaCount: 1, compressionEnabled: false, compressionAlgorithm: 'gzip' as const };

let seq = 0;
function entry(over: Partial<LogEntry> = {}): LogEntry {
  seq++;
  return {
    id: `t815-${seq}`,
    timestamp: new Date('2026-03-01T10:00:00.000Z'),
    level: 'info',
    message: `msg ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...over,
  };
}
const R = (h: number, m = 0): Date => new Date(`2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`);
const WIDE: TimeRange = { start: new Date('2026-03-01T00:00:00.000Z'), end: new Date('2026-03-01T23:59:59.999Z') };

async function seedSpike(storage: MemoryLogStorage, hour = 21, n = 200, level: LogLevel = 'info') {
  for (let h = 0; h < 20; h++) await storage.store([entry({ timestamp: R(h), level: 'info' })]);
  await storage.store(Array.from({ length: n }, () => entry({ timestamp: R(hour), level })));
}

let storage: MemoryLogStorage;
let engine: LogAnalysisEngine;
beforeEach(async () => {
  seq = 0;
  storage = new MemoryLogStorage(STORAGE_CFG);
  engine = new LogAnalysisEngine(cfg(), storage);
});

describe('T815 aggregation: level/source counts in report', () => {
  it('1 counts by level (section Log Level Distribution)', async () => {
    await storage.store([
      entry({ level: 'info' }), entry({ level: 'info' }), entry({ level: 'warn' }),
      entry({ level: 'error' }), entry({ level: 'fatal' }),
    ]);
    const r = await engine.generateReport(WIDE);
    const dist = r.sections.find(s => s.title === 'Log Level Distribution')!.data as Record<string, number>;
    expect(dist).toEqual({ info: 2, warn: 1, error: 1, fatal: 1 });
  });

  it('2 counts by source.name (Source Breakdown section + summary.topSources)', async () => {
    await storage.store([
      entry({ source: { type: 'stdout', name: 'api' } }), entry({ source: { type: 'stdout', name: 'api' } }),
      entry({ source: { type: 'stdout', name: 'db' }, level: 'error' }),
    ]);
    const r = await engine.generateReport(WIDE);
    const bd = r.sections.find(s => s.title === 'Source Breakdown')!.data as Record<string, number>;
    expect(bd).toEqual({ api: 2, db: 1 });
    const db = r.summary.topSources.find(s => s.source === 'db')!;
    expect(db).toMatchObject({ count: 1, errorCount: 1 });
    expect(db.avgSize).toBeGreaterThan(0);
  });

  it('3 summary errorRate = (error+fatal)/total; fatal counts as error', async () => {
    await storage.store([entry({ level: 'info' }), entry({ level: 'error' }), entry({ level: 'fatal' }), entry({ level: 'warn' })]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.totalLogs).toBe(4);
    expect(r.summary.errorRate).toBeCloseTo(0.5, 10);
  });

  it('4 metrics: Total Logs / Error Rate % / Avg Response Time / Unique Sources', async () => {
    await storage.store([
      entry({ metadata: { duration: 100 }, source: { type: 'stdout', name: 'a' } }),
      entry({ level: 'error', metadata: { duration: 300 }, source: { type: 'stdout', name: 'b' } }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.metrics.map(m => m.name)).toEqual(['Total Logs', 'Error Rate', 'Avg Response Time', 'Unique Sources']);
    expect(r.metrics[0]).toMatchObject({ value: 2, unit: 'count', change: 0, trend: 'stable' });
    expect(r.metrics[1].value).toBeCloseTo(50, 10);
    expect(r.metrics[2]).toMatchObject({ value: 200, unit: 'ms' });
    expect(r.metrics[3].value).toBe(2);
  });

  it('5 report identity: id prefix, generatedAt Date, echoed timeRange, 4 sections in order', async () => {
    const r = await engine.generateReport(WIDE);
    expect(r.id).toMatch(/^report-\d+$/);
    expect(r.generatedAt).toBeInstanceOf(Date);
    expect(r.timeRange).toBe(WIDE);
    expect(r.sections.map(s => s.title)).toEqual([
      'Log Level Distribution', 'Log Volume Timeline', 'Top Errors', 'Source Breakdown',
    ]);
    expect(r.sections.map(s => s.type)).toEqual(['chart', 'chart', 'table', 'chart']);
  });

  it('6 timeline section groups by hour, sorted ascending, zero hours omitted', async () => {
    await storage.store([entry({ timestamp: R(2) }), entry({ timestamp: R(2, 30) }), entry({ timestamp: R(0) })]);
    const r = await engine.generateReport(WIDE);
    const tl = r.sections.find(s => s.title === 'Log Volume Timeline')!.data as { time: string; count: number }[];
    expect(tl).toEqual([
      { time: '2026-03-01T00:00:00.000Z', count: 1 },
      { time: '2026-03-01T02:00:00.000Z', count: 2 },
    ]);
  });
});

describe('T815 time-window filtering + boundaries (delegated to storage, inclusive)', () => {
  it('7 entries before start and after end are excluded', async () => {
    await storage.store([
      entry({ timestamp: new Date('2026-02-28T23:59:59.999Z'), level: 'error' }),
      entry({ timestamp: R(12), level: 'info' }),
      entry({ timestamp: new Date('2026-03-02T00:00:00.000Z'), level: 'error' }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.totalLogs).toBe(1);
    expect(r.summary.errorRate).toBe(0);
    expect(r.summary.topErrors).toEqual([]);
  });

  it('8 start boundary is inclusive (ts == start counted)', async () => {
    await storage.store([entry({ timestamp: WIDE.start }), entry({ timestamp: R(1) })]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.totalLogs).toBe(2);
  });

  it('9 end boundary is inclusive (ts == end counted, end+1ms excluded)', async () => {
    await storage.store([
      entry({ timestamp: WIDE.end }),
      entry({ timestamp: new Date(WIDE.end.getTime() + 1) }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.totalLogs).toBe(1);
  });

  it('10 zero-width window [t,t] counts only entries at t', async () => {
    const t = R(10);
    await storage.store([entry({ timestamp: t }), entry({ timestamp: R(10, 1) })]);
    const r = await engine.generateReport({ start: t, end: t });
    expect(r.summary.totalLogs).toBe(1);
  });

  it('11 detectAnomalies respects window: spike outside window not reported', async () => {
    await seedSpike(storage);
    const inside = await engine.detectAnomalies(WIDE);
    expect(inside.length).toBeGreaterThan(0);
    const narrow: TimeRange = { start: R(0), end: R(19, 59) };
    await expect(engine.detectAnomalies(narrow)).resolves.toEqual([]);
  });
});

describe('T815 top errors / sources', () => {
  it('12 topErrors groups by message (first 100 chars), sorted desc by count, error/fatal only', async () => {
    await storage.store([
      entry({ level: 'error', message: 'boom A' }), entry({ level: 'error', message: 'boom A' }),
      entry({ level: 'fatal', message: 'boom A' }), entry({ level: 'error', message: 'boom B' }),
      entry({ level: 'info', message: 'boom A' }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.topErrors.map(e => [e.message, e.count])).toEqual([['boom A', 3], ['boom B', 1]]);
  });

  it('13 Q4/Q7: tie ordering = first-seen order; firstSeen/lastSeen from desc sort; trend stable', async () => {
    await storage.store([
      entry({ level: 'error', message: 'first', timestamp: R(1) }),
      entry({ level: 'error', message: 'second', timestamp: R(2) }),
      entry({ level: 'error', message: 'first', timestamp: R(3) }),
      entry({ level: 'error', message: 'second', timestamp: R(4) }),
    ]);
    const r = await engine.generateReport(WIDE);
    const [a, b] = r.summary.topErrors;
    // desc order: second@04, first@03, second@02, first@01 -> insertion: second, first (locked quirk)
    expect(a.message).toBe('second');
    expect(b.message).toBe('first');
    expect(a.count).toBe(2);
    expect(a.lastSeen.getTime()).toBe(R(4).getTime());
    expect(a.firstSeen.getTime()).toBe(R(2).getTime());
    expect(a.trend).toBe('stable');
  });

  it('14 Q6: getTopErrors caps at 100 entries (pagination) — 150 identical errors report count 100', async () => {
    await storage.store(Array.from({ length: 150 }, () => entry({ level: 'error', message: 'flood' })));
    const r = await engine.generateReport(WIDE);
    expect(r.summary.totalLogs).toBe(150);
    expect(r.summary.topErrors).toEqual([expect.objectContaining({ message: 'flood', count: 100 })]);
  });

  it('15 topSources tie ordering = first-seen order', async () => {
    await storage.store([
      entry({ source: { type: 'stdout', name: 'zeta' } }),
      entry({ source: { type: 'stdout', name: 'alpha' } }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.topSources.map(s => s.source)).toEqual(['zeta', 'alpha']);
  });

  it('16 messages differing only after char 100 are merged into one group', async () => {
    const base = 'x'.repeat(100);
    await storage.store([
      entry({ level: 'error', message: base + 'AAA' }),
      entry({ level: 'error', message: base + 'BBB' }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.topErrors).toHaveLength(1);
    expect(r.summary.topErrors[0].message).toBe(base);
    expect(r.summary.topErrors[0].count).toBe(2);
  });
});

describe('T815 anomalies: algorithms, disabled config, events', () => {
  it('17 zscore spike: field/type/severity/values/context exact', async () => {
    await seedSpike(storage);
    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies).toHaveLength(1);
    const a = anomalies[0];
    expect(a).toMatchObject({ type: 'spike', severity: 'critical', field: 'log_count', actualValue: 200 });
    expect(a.id).toMatch(/^zscore-/);
    expect(a.timestamp.toISOString()).toBe('2026-03-01T21:00:00.000Z');
    expect((a.context as { hour: string }).hour).toBe('2026-03-01T21:00:00.000Z');
    expect(a.expectedValue).toBeCloseTo(220 / 21, 5);
    expect(a.score).toBeGreaterThan(4);
  });

  it('18 disabled anomalyDetection returns [] even on spiky data (no storage read of spike)', async () => {
    const off = new LogAnalysisEngine(cfg({ enabled: false }), storage);
    await seedSpike(storage);
    await expect(off.detectAnomalies(WIDE)).resolves.toEqual([]);
  });

  it('19 Q2 kmeans: any single error yields outlier, score exactly 10, severity medium', async () => {
    const km = new LogAnalysisEngine(cfg({ algorithms: ['kmeans'] }), storage);
    await storage.store([entry({ level: 'error' })]);
    const anomalies = await km.detectAnomalies(WIDE);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toMatchObject({ type: 'outlier', severity: 'medium', field: 'error_count', score: 10, expectedValue: 0.1, actualValue: 1 });
  });

  it('20 kmeans with zero errors returns []', async () => {
    const km = new LogAnalysisEngine(cfg({ algorithms: ['kmeans'] }), storage);
    await storage.store([entry({ level: 'info' })]);
    await expect(km.detectAnomalies(WIDE)).resolves.toEqual([]);
  });

  it('21 Q3 isolation_forest + dbscan are zscore aliases (duplicated anomalies, no dedupe)', async () => {
    const multi = new LogAnalysisEngine(cfg({ algorithms: ['isolation_forest', 'dbscan'] }), storage);
    await seedSpike(storage);
    const anomalies = await multi.detectAnomalies(WIDE);
    expect(anomalies).toHaveLength(2);
    expect(anomalies.every(a => a.field === 'log_count' && a.actualValue === 200)).toBe(true);
  });

  it('22 unknown algorithm name is silently ignored', async () => {
    const weird = new LogAnalysisEngine(cfg({ algorithms: ['nope' as never] }), storage);
    await seedSpike(storage);
    await expect(weird.detectAnomalies(WIDE)).resolves.toEqual([]);
  });

  it('23 Q5 event delivery via addEventListener: payload {type, anomaly} per anomaly', async () => {
    const seen: unknown[] = [];
    engine.addEventListener(e => seen.push(e));
    await seedSpike(storage);
    const anomalies = await engine.detectAnomalies(WIDE);
    expect(seen).toHaveLength(anomalies.length);
    expect(seen[0]).toEqual({ type: 'anomaly_detected', anomaly: anomalies[0] });
  });

  it('24 Q5 engine is an EventEmitter but never emits on it (on() receives nothing)', async () => {
    const onSpy = vi.fn();
    engine.on('anomaly_detected', onSpy);
    await seedSpike(storage);
    await engine.detectAnomalies(WIDE);
    expect(onSpy).not.toHaveBeenCalled();
    expect(engine).toBeInstanceOf(EventEmitter);
    expect(engine.getMaxListeners()).toBe(100);
  });

  it('25 throwing listener is swallowed (console.error) and other listeners still run', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = vi.fn();
    engine.addEventListener(() => { throw new Error('listener boom'); });
    engine.addEventListener(good);
    await seedSpike(storage);
    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies.length).toBeGreaterThan(0);
    expect(good).toHaveBeenCalledTimes(anomalies.length);
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('26 removeEventListener detaches; removing unknown listener is a no-op', async () => {
    const spy = vi.fn();
    engine.addEventListener(spy);
    engine.removeEventListener(spy);
    engine.removeEventListener(() => {}); // absent: no throw
    engine.removeEventListener(spy); // double-remove: no throw
    await seedSpike(storage);
    await engine.detectAnomalies(WIDE);
    expect(spy).not.toHaveBeenCalled();
  });

  it('27 cumulative anomaly history: repeated detectAnomalies re-emits and re-detects (no dedupe/reset API)', async () => {
    const seen: unknown[] = [];
    engine.addEventListener(e => seen.push(e));
    await seedSpike(storage);
    const first = await engine.detectAnomalies(WIDE);
    const second = await engine.detectAnomalies(WIDE);
    expect(second).toHaveLength(first.length);
    expect(seen).toHaveLength(first.length * 2);
    // no reset/clear history method exists on the class (locked: absence asserted)
    expect((engine as unknown as Record<string, unknown>)['reset']).toBeUndefined();
    expect((engine as unknown as Record<string, unknown>)['clearHistory']).toBeUndefined();
  });

  it('28 Q1 dead branch: pure-error flood yields NO error_rate anomaly (baseline never populated)', async () => {
    await seedSpike(storage, 21, 200, 'error');
    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies.every(a => a.field === 'log_count')).toBe(true);
    expect(anomalies.find(a => a.field === 'error_rate')).toBeUndefined();
  });
});

describe('T815 trends', () => {
  it('29 disabled trendAnalysis returns []', async () => {
    const off = new LogAnalysisEngine({ ...cfg(), trendAnalysis: { enabled: false, methods: ['linear'], forecastHorizon: 24, confidenceLevel: 0.95 } }, storage);
    await storage.store([entry({ metadata: { duration: 1 } })]);
    await expect(off.analyzeTrends(WIDE)).resolves.toEqual([]);
  });

  it('30 increasing hourly volume => log_volume up, positive changeRate, confidence=min(1,|rate|*10)', async () => {
    await storage.store([
      ...Array.from({ length: 2 }, () => entry({ timestamp: R(1) })),
      ...Array.from({ length: 4 }, () => entry({ timestamp: R(2) })),
      ...Array.from({ length: 6 }, () => entry({ timestamp: R(3) })),
    ]);
    const trends = await engine.analyzeTrends(WIDE);
    const vol = trends.find(t => t.field === 'log_volume')!;
    expect(vol.direction).toBe('up');
    expect(vol.changeRate).toBeGreaterThan(0.05);
    expect(vol.confidence).toBe(Math.min(1, Math.abs(vol.changeRate) * 10));
    expect(vol.startDate).toBe(WIDE.start);
    expect(vol.endDate).toBe(WIDE.end);
  });

  it('31 flat/single-hour volume => stable, changeRate 0', async () => {
    await storage.store([entry({ timestamp: R(5) }), entry({ timestamp: R(5, 30) })]);
    const trends = await engine.analyzeTrends(WIDE);
    const vol = trends.find(t => t.field === 'log_volume')!;
    expect(vol).toMatchObject({ direction: 'stable', changeRate: 0, confidence: 0 });
  });

  it('32 error_rate trend compares against previous period (same duration, immediately preceding)', async () => {
    // window Mar1 00:00–24:00; previous = Feb28 00:00–Mar1 00:00
    await storage.store([
      entry({ timestamp: new Date('2026-02-28T10:00:00.000Z'), level: 'info' }),
      entry({ timestamp: new Date('2026-02-28T11:00:00.000Z'), level: 'error' }), // prev rate 1/2
      entry({ timestamp: R(10), level: 'error' }), // curr rate 1/1
    ]);
    const trends = await engine.analyzeTrends(WIDE);
    const et = trends.find(t => t.field === 'error_rate')!;
    expect(et.direction).toBe('up');
    expect(et.changeRate).toBeCloseTo(1, 10);
    expect(et.confidence).toBe(0.8);
  });

  it('33 response_time trend present only with numeric durations; confidence 0.75', async () => {
    await storage.store([
      entry({ timestamp: new Date('2026-02-28T10:00:00.000Z'), metadata: { duration: 100 } }),
      entry({ timestamp: R(10), metadata: { duration: 200 } }),
    ]);
    const trends = await engine.analyzeTrends(WIDE);
    const rt = trends.find(t => t.field === 'response_time')!;
    expect(rt.direction).toBe('up');
    expect(rt.changeRate).toBeCloseTo(1, 10);
    expect(rt.confidence).toBe(0.75);
    // no durations at all -> absent
    const s2 = new MemoryLogStorage(STORAGE_CFG);
    await s2.store([entry()]);
    const t2 = await new LogAnalysisEngine(cfg(), s2).analyzeTrends(WIDE);
    expect(t2.find(t => t.field === 'response_time')).toBeUndefined();
    expect(t2.map(t => t.field)).toEqual(['log_volume', 'error_rate']);
  });
});

describe('T815 insights', () => {
  it('34 anomaly insight shape: id/title/description/importance mapping/actionable', async () => {
    await seedSpike(storage);
    const insights = await engine.getInsights(WIDE);
    const ins = insights.find(i => i.type === 'anomaly')!;
    expect(ins.id).toMatch(/^insight-anomaly-zscore-/);
    expect(ins.title).toBe('Anomaly Detected: log_count');
    expect(ins.description).toContain('Expected:');
    expect(ins.importance).toBe('high'); // critical -> high
    expect(ins.actionable).toBe(true);
    expect(ins.suggestedActions).toEqual([
      'Investigate the root cause', 'Check for recent deployments or changes', 'Review related error logs',
    ]);
  });

  it('35 non-stable trend insight: up => actionable + scaling actions; title/desc format', async () => {
    await storage.store([
      ...Array.from({ length: 1 }, () => entry({ timestamp: R(1) })),
      ...Array.from({ length: 3 }, () => entry({ timestamp: R(2) })),
      ...Array.from({ length: 6 }, () => entry({ timestamp: R(3) })),
    ]);
    const insights = await engine.getInsights(WIDE);
    const ins = insights.find(i => i.type === 'trend' && i.title.includes('log_volume'))!;
    expect(ins.id).toBe('insight-trend-log_volume');
    expect(ins.title).toBe('log_volume is up');
    expect(ins.actionable).toBe(true);
    expect(ins.suggestedActions).toContain('Prepare for scaling');
  });

  it('36 stable trends produce no trend insights; correlations always [] (no correlation insights)', async () => {
    await storage.store([entry({ timestamp: R(5) })]);
    const insights = await engine.getInsights(WIDE);
    expect(insights.filter(i => i.type === 'trend')).toEqual([]);
    expect(insights.filter(i => i.type === 'correlation')).toEqual([]);
  });

  it('37 recommendation insight when response_time trend is up', async () => {
    await storage.store([
      entry({ timestamp: new Date('2026-02-28T10:00:00.000Z'), metadata: { duration: 100 } }),
      entry({ timestamp: R(10), metadata: { duration: 400 } }),
    ]);
    const insights = await engine.getInsights(WIDE);
    const rec = insights.find(i => i.type === 'recommendation')!;
    expect(rec.title).toBe('Optimize Response Times');
    expect(rec.importance).toBe('medium');
    expect(rec.suggestedActions).toEqual(['Review slow queries', 'Implement caching', 'Scale infrastructure']);
  });
});

describe('T815 empty input + malformed entries', () => {
  it('38 empty storage: report zeros/empties, metrics zeros, Unique Sources 0', async () => {
    const r = await engine.generateReport(WIDE);
    expect(r.summary).toEqual({ totalLogs: 0, errorRate: 0, avgResponseTime: 0, topErrors: [], topSources: [] });
    expect(r.metrics.map(m => m.value)).toEqual([0, 0, 0, 0]);
    const dist = r.sections[0].data as Record<string, number>;
    expect(dist).toEqual({});
    expect(r.sections[1].data).toEqual([]);
  });

  it('39 empty storage: anomalies [], trends still 2 (log_volume+error_rate stable/0), insights []', async () => {
    await expect(engine.detectAnomalies(WIDE)).resolves.toEqual([]);
    const trends = await engine.analyzeTrends(WIDE);
    expect(trends.map(t => t.field)).toEqual(['log_volume', 'error_rate']);
    expect(trends.every(t => t.direction === 'stable' && t.changeRate === 0)).toBe(true);
    await expect(engine.getInsights(WIDE)).resolves.toEqual([]);
  });

  it('40 missing level (cast) => counted under "unknown" in level distribution, not an error', async () => {
    const bad = entry({ timestamp: R(3) });
    delete (bad as Partial<LogEntry>).level;
    await storage.store([bad, entry({ level: 'info', timestamp: R(3) })]);
    const r = await engine.generateReport(WIDE);
    const dist = r.sections.find(s => s.title === 'Log Level Distribution')!.data as Record<string, number>;
    expect(dist).toEqual({ unknown: 1, info: 1 });
    expect(r.summary.errorRate).toBe(0);
  });

  it('41 missing source.name => "unknown" source bucket; Unique Sources metric excludes it', async () => {
    const bad = entry({ timestamp: R(3) });
    (bad as Partial<LogEntry>).source = undefined;
    await storage.store([bad, entry({ timestamp: R(3), source: { type: 'stdout', name: 'api' } })]);
    const r = await engine.generateReport(WIDE);
    const bd = r.sections.find(s => s.title === 'Source Breakdown')!.data as Record<string, number>;
    expect(bd).toEqual({ unknown: 1, api: 1 });
    expect(r.summary.topSources.find(s => s.source === 'unknown')?.count).toBe(1);
    expect(r.metrics.find(m => m.name === 'Unique Sources')?.value).toBe(1);
  });

  it('42 non-numeric / missing duration ignored in avgResponseTime (no NaN)', async () => {
    await storage.store([
      entry({ metadata: { duration: 'fast' as unknown as number } }),
      entry({ metadata: {} }),
      entry({ metadata: { duration: 300 } }),
    ]);
    const r = await engine.generateReport(WIDE);
    expect(r.summary.avgResponseTime).toBe(300);
    expect(Number.isNaN(r.summary.avgResponseTime)).toBe(false);
  });
});

describe('T815 config exposure', () => {
  it('43 readonly config exposed verbatim; sensitivity scales zscore threshold (low sens catches mild spike)', async () => {
    const c = cfg({ sensitivity: 0.1 }); // threshold 0.2: many hours deviate
    const e2 = new LogAnalysisEngine(c, storage);
    expect(e2.config).toBe(c);
    await seedSpike(storage);
    const anomalies = await e2.detectAnomalies(WIDE);
    expect(anomalies.length).toBeGreaterThan(1);
  });
});
