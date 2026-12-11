/**
 * Log Aggregator - 补充覆盖测试
 *
 * index.test.ts 只覆盖了 index.ts 导出的一小部分；
 * 本文件补齐其余公开 API（Apache/Application/Custom 解析器、解析器工厂、
 * 收集器工厂、存储工厂与分析引擎、告警生命周期、搜索 API 的
 * 聚合/自动补全/统计，以及 utils/helpers 里绝大多数工具函数）。
 *
 * 约定：断言前一律先 grep 实现真实方法名与语义，
 * 不使用 as any / @ts-ignore。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  ApacheLogParser,
  ApplicationLogParser,
  CustomRegexParser,
  LogParserFactory,
  LogCollectorFactory,
  LogStorageFactory,
  LogAnalysisEngine,
  AlertManager,
  LogSearchApi,
  MemoryLogStorage,
  VERSION,
  BUILD_DATE,
} from '../index.js';
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatTimeRange,
  parseLogLevel,
  getLogLevelWeight,
  compareLogLevels,
  meetsLogLevelThreshold,
  createFilter,
  mergeFilters,
  createAggregation,
  calculatePercentile,
  calculateStats,
  parseTimeRange,
  deepMerge,
  generateId,
  isValidJson,
  safeJsonParse,
  escapeRegex,
  truncate,
  groupBy,
  sortBy,
  uniqueBy,
} from '../utils/helpers.js';
import type {
  AlertRuleConfig,
  LogEntry,
  LogParserConfig,
  LogStorageConfig,
  LogCollectorConfig,
  QueryFilter,
  TimeRange,
} from '../types.js';

// ---------------------------------------------------------------------------
// 公共 fixtures
// ---------------------------------------------------------------------------

const memoryStorageConfig = (): LogStorageConfig => ({
  type: 'memory',
  retentionDays: 7,
  indexPattern: 'logs-*',
  shardCount: 1,
  replicaCount: 1,
  compressionEnabled: false,
  compressionAlgorithm: 'gzip',
});

const makeEntry = (overrides: Partial<LogEntry> = {}): LogEntry => ({
  id: 'entry-1',
  timestamp: new Date(),
  level: 'info',
  message: 'Test message',
  source: { type: 'file', name: 'app.log' },
  metadata: {},
  tags: [],
  ...overrides,
});

const wideRange = (): TimeRange => ({
  start: new Date(Date.now() - 60 * 60 * 1000),
  end: new Date(Date.now() + 60 * 60 * 1000),
});

// ---------------------------------------------------------------------------

describe('ApacheLogParser', () => {
  const parser = new ApacheLogParser({ type: 'apache', enabled: true });

  it('parses Apache common log format', async () => {
    const raw =
      '192.168.1.1 - frank [01/Jan/2024:00:00:00 +0000] "GET /index.html HTTP/1.1" 200 2326';

    const result = await parser.parse(raw);

    expect(result).not.toBeNull();
    expect(result?.fields.remote_addr).toBe('192.168.1.1');
    expect(result?.fields.remote_user).toBe('frank');
    expect(result?.fields.status).toBe(200);
    expect(result?.fields.body_bytes_sent).toBe(2326);
    expect(result?.fields.method).toBe('GET');
    expect(result?.fields.path).toBe('/index.html');
    expect(result?.parser).toBe('apache');
  });

  it('maps 5xx to error and 4xx to warn', async () => {
    const err = await parser.parse(
      '10.0.0.1 - - [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" 503 0'
    );
    const warn = await parser.parse(
      '10.0.0.1 - - [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" 404 0'
    );
    const ok = await parser.parse(
      '10.0.0.1 - - [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" 200 0'
    );

    expect(err?.level).toBe('error');
    expect(warn?.level).toBe('warn');
    expect(ok?.level).toBe('info');
  });

  it('detects Apache format and rejects non-Apache', () => {
    expect(
      parser.detectFormat(
        '192.168.1.1 - frank [01/Jan/2024:00:00:00 +0000] "GET / HTTP/1.1" 200 2326'
      )
    ).toBe('apache');
    expect(parser.detectFormat('not a log line')).toBeNull();
  });

  it('returns null for unparsable input', async () => {
    expect(await parser.parse('garbage')).toBeNull();
  });
});

describe('ApplicationLogParser', () => {
  const parser = new ApplicationLogParser({ type: 'application', enabled: true });

  it('parses [timestamp] [level] [logger] message layout', async () => {
    const raw = '[2024-01-01T00:00:00Z] [ERROR] [auth] Login failed';

    const result = await parser.parse(raw);

    expect(result).not.toBeNull();
    expect(result?.fields.level).toBe('ERROR');
    expect(result?.fields.logger).toBe('auth');
    expect(result?.fields.message).toBe('Login failed');
    expect(result?.level).toBe('error');
    expect(result?.timestamp).toBeInstanceOf(Date);
  });

  it('falls back to best-effort parsing for unmatched lines', async () => {
    const result = await parser.parse('2024-01-01T00:00:00Z INFO something happened');

    expect(result).not.toBeNull();
    expect(result?.parser).toBe('application');
    expect(result?.confidence).toBe(0.6);
    expect(result?.level).toBe('info');
  });

  it('detects application format', () => {
    expect(parser.detectFormat('[2024-01-01T00:00:00Z] [ERROR] [auth] x')).toBe(
      'application'
    );
    expect(parser.detectFormat('nothing structured here')).toBeNull();
  });
});

describe('CustomRegexParser', () => {
  it('uses named capture groups when customRegex is provided', async () => {
    const parser = new CustomRegexParser({
      type: 'custom',
      enabled: true,
      customRegex: '^(?<method>\\w+) (?<path>/\\S+) (?<status>\\d{3})$',
    });

    const result = await parser.parse('GET /health 200');

    expect(result).not.toBeNull();
    expect(result?.fields.method).toBe('GET');
    expect(result?.fields.path).toBe('/health');
    expect(result?.fields.status).toBe('200');
    expect(result?.parser).toBe('custom');
  });

  it('returns null without customRegex', async () => {
    const parser = new CustomRegexParser({ type: 'custom', enabled: true });

    expect(await parser.parse('GET /health 200')).toBeNull();
    expect(parser.detectFormat('GET /health 200')).toBeNull();
  });
});

describe('LogParserFactory', () => {
  it('creates the parser matching the config type', () => {
    const types: LogParserConfig['type'][] = [
      'json',
      'nginx',
      'apache',
      'application',
      'custom',
    ];

    for (const type of types) {
      const parser = LogParserFactory.create({ type, enabled: true });
      expect(parser.type).toBe(type);
    }
  });

  it('throws for an unsupported parser type', () => {
    const unsupported = { type: 'nope', enabled: true } as unknown as LogParserConfig;

    expect(() => LogParserFactory.create(unsupported)).toThrow(/Unsupported parser type/);
  });

  it('creates many parsers at once', () => {
    const parsers = LogParserFactory.createMany([
      { type: 'json', enabled: true },
      { type: 'nginx', enabled: true },
    ]);

    expect(parsers.length).toBe(2);
    expect(parsers.map((p) => p.type)).toEqual(['json', 'nginx']);
  });

  it('auto-detects format across parsers', () => {
    expect(
      LogParserFactory.detectFormat(
        '192.168.1.1 - - [01/Jan/2024:00:00:00 +0000] "GET / HTTP/1.1" 200 1234'
      )
    ).toBe('nginx');
    expect(LogParserFactory.detectFormat('{"level":"info"}')).toBe('json');
    expect(LogParserFactory.detectFormat('total nonsense here')).toBeNull();
  });
});

describe('LogCollectorFactory', () => {
  const baseConfig = (type: LogCollectorConfig['type']): LogCollectorConfig => ({
    id: `collector-${type}`,
    type,
    enabled: true,
    batchSize: 10,
    flushInterval: 1000,
    retryAttempts: 1,
    retryDelay: 100,
    bufferSize: 100,
    filePath: '/tmp/does-not-matter.log',
    httpEndpoint: 'http://127.0.0.1:1/logs',
    httpMethod: 'POST',
  });

  it('creates collectors for the supported source types', () => {
    for (const type of ['file', 'http', 'stdout'] as const) {
      const collector = LogCollectorFactory.create(baseConfig(type));
      expect(collector.id).toBe(`collector-${type}`);
      expect(collector.type).toBe(type);
    }
  });

  it('creates many collectors', () => {
    const collectors = LogCollectorFactory.createMany([
      baseConfig('file'),
      baseConfig('stdout'),
    ]);

    expect(collectors.length).toBe(2);
  });
});

describe('LogStorageFactory', () => {
  it('creates a memory storage for the memory type', () => {
    const storage = LogStorageFactory.create(memoryStorageConfig());
    expect(storage).toBeInstanceOf(MemoryLogStorage);
  });
});

describe('LogAnalysisEngine', () => {
  let storage: MemoryLogStorage;
  let engine: LogAnalysisEngine;

  beforeEach(async () => {
    storage = new MemoryLogStorage(memoryStorageConfig());

    const now = Date.now();
    // 全部落在 wideRange()（now ± 1h）之内
    await storage.store([
      makeEntry({ id: 'a1', level: 'info', timestamp: new Date(now - 50 * 60_000) }),
      makeEntry({ id: 'a2', level: 'error', timestamp: new Date(now - 40 * 60_000) }),
      makeEntry({
        id: 'a3',
        level: 'error',
        timestamp: new Date(now - 30 * 60_000),
        metadata: { duration: 250 },
      }),
      makeEntry({
        id: 'a4',
        level: 'warn',
        timestamp: new Date(now - 20 * 60_000),
        metadata: { duration: 100 },
      }),
    ]);

    engine = new LogAnalysisEngine(
      {
        enabled: true,
        anomalyDetection: {
          enabled: true,
          algorithms: ['zscore'],
          sensitivity: 2,
          windowSize: 60,
          minSamples: 1,
        },
        trendAnalysis: {
          enabled: true,
          methods: ['linear'],
          forecastHorizon: 1,
          confidenceLevel: 0.95,
        },
        statisticalReport: {
          enabled: true,
          schedule: '0 0 * * *',
          metrics: ['error_rate'],
          comparison: 'previous_period',
        },
      },
      storage
    );
  });

  it('detects anomalies over a time range', async () => {
    const anomalies = await engine.detectAnomalies(wideRange());

    expect(Array.isArray(anomalies)).toBe(true);
    for (const anomaly of anomalies) {
      expect(anomaly.id).toBeTruthy();
      expect(anomaly.field).toBeTruthy();
    }
  });

  it('analyzes trends and reports one trend per enabled dimension', async () => {
    const trends = await engine.analyzeTrends(wideRange());

    const fields = trends.map((t) => t.field);
    expect(fields).toContain('log_volume');
    expect(fields).toContain('error_rate');
    expect(fields).toContain('response_time');
  });

  it('generates a report with summary, sections and metrics', async () => {
    const report = await engine.generateReport(wideRange());

    expect(report.id).toMatch(/^report-/);
    expect(report.generatedAt).toBeInstanceOf(Date);
    expect(report.summary.totalLogs).toBe(4);
    expect(report.summary.errorRate).toBeCloseTo(0.5, 5);
    expect(report.sections.length).toBeGreaterThan(0);
    expect(report.metrics.length).toBeGreaterThan(0);

    const totalLogsMetric = report.metrics.find((m) => m.name === 'Total Logs');
    expect(totalLogsMetric?.value).toBe(4);
  });

  it('produces insights from trends and anomalies', async () => {
    const insights = await engine.getInsights(wideRange());

    expect(Array.isArray(insights)).toBe(true);
    for (const insight of insights) {
      expect(insight.id).toBeTruthy();
      expect(insight.type).toBeTruthy();
      expect(insight.title).toBeTruthy();
    }
  });
});

describe('AlertManager lifecycle', () => {
  let storage: MemoryLogStorage;
  let alertManager: AlertManager;

  const rule = (overrides: Partial<AlertRuleConfig> = {}): AlertRuleConfig => ({
    id: 'rule-1',
    name: 'Error Rule',
    enabled: true,
    severity: 'high',
    condition: {
      type: 'threshold',
      field: 'level',
      operator: 'eq',
      value: 'error',
      timeWindow: 60,
      minOccurrences: 1,
    },
    actions: [],
    throttle: { enabled: false, period: 60, maxAlerts: 10 },
    notification: { channels: [] },
    tags: [],
    ...overrides,
  });

  beforeEach(() => {
    storage = new MemoryLogStorage(memoryStorageConfig());
    alertManager = new AlertManager(storage);
  });

  it('adds, updates and removes rules', async () => {
    await alertManager.addRule(rule());
    expect((await alertManager.getRules()).length).toBe(1);

    await alertManager.updateRule(rule({ name: 'Renamed Rule' }));
    expect((await alertManager.getRules())[0].name).toBe('Renamed Rule');

    await alertManager.removeRule('rule-1');
    expect((await alertManager.getRules()).length).toBe(0);
  });

  it('does not trigger when the threshold is not met', async () => {
    await alertManager.addRule(
      rule({
        condition: {
          type: 'threshold',
          field: 'level',
          operator: 'eq',
          value: 'error',
          timeWindow: 60,
          minOccurrences: 3,
        },
      })
    );

    const alerts = await alertManager.evaluate([makeEntry({ level: 'error' })]);

    expect(alerts.length).toBe(0);
  });

  it('skips disabled rules', async () => {
    await alertManager.addRule(rule({ enabled: false }));

    const alerts = await alertManager.evaluate([makeEntry({ level: 'error' })]);

    expect(alerts.length).toBe(0);
  });

  it('tracks active alerts and moves resolved ones to history', async () => {
    await alertManager.addRule(rule());

    const alerts = await alertManager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts.length).toBe(1);

    const active = await alertManager.getActiveAlerts();
    expect(active.length).toBe(1);
    expect(active[0].status).toBe('active');
    expect(active[0].ruleId).toBe('rule-1');

    await alertManager.resolve(alerts[0].id, 'tester');

    expect((await alertManager.getActiveAlerts()).length).toBe(0);
    const history = await alertManager.getAlertHistory({});
    expect(history.length).toBe(1);
    expect(history[0].status).toBe('resolved');
  });

  it('acknowledges an alert and emits an event', async () => {
    await alertManager.addRule(rule());

    const acknowledged: string[] = [];
    alertManager.on('alert:acknowledged', (alert: { status: string }) => {
      acknowledged.push(alert.status);
    });

    const alerts = await alertManager.evaluate([makeEntry({ level: 'error' })]);
    await alertManager.acknowledge(alerts[0].id, 'alice');

    // acknowledge() 把 status 改成 'acknowledged'，
    // 而 getActiveAlerts() 只返回 status === 'active' 的告警，
    // 所以确认后它就不再出现在活动告警列表里。
    expect((await alertManager.getActiveAlerts()).length).toBe(0);
    expect(acknowledged).toEqual(['acknowledged']);
  });

  it('throws when acknowledging an unknown alert', async () => {
    await expect(alertManager.acknowledge('missing', 'bob')).rejects.toThrow(
      /Alert not found/
    );
  });

  it('filters history by ruleId and severity', async () => {
    await alertManager.addRule(rule());
    const alerts = await alertManager.evaluate([makeEntry({ level: 'error' })]);
    await alertManager.resolve(alerts[0].id, 'tester');

    expect((await alertManager.getAlertHistory({ ruleId: 'rule-1' })).length).toBe(1);
    expect((await alertManager.getAlertHistory({ ruleId: 'other' })).length).toBe(0);
    expect((await alertManager.getAlertHistory({ severity: ['high'] })).length).toBe(1);
    expect((await alertManager.getAlertHistory({ severity: ['low'] })).length).toBe(0);
  });
});

describe('LogSearchApi extras', () => {
  let storage: MemoryLogStorage;
  let searchApi: LogSearchApi;

  beforeEach(async () => {
    storage = new MemoryLogStorage(memoryStorageConfig());
    searchApi = new LogSearchApi(
      {
        enabled: true,
        port: 3001,
        maxResults: 100,
        timeout: 30,
        cacheEnabled: true,
        cacheTTL: 300,
      },
      storage
    );

    await storage.store([
      makeEntry({ id: 's1', level: 'info', message: 'Application started' }),
      makeEntry({
        id: 's2',
        level: 'error',
        message: 'Database connection failed',
        metadata: { error: 'ECONNREFUSED' },
      }),
    ]);
  });

  afterEach(() => {
    searchApi.stop();
  });

  it('supports wildcard-only queries combined with filters', async () => {
    const result = await searchApi.search({
      query: '*',
      timeRange: wideRange(),
      filters: [{ field: 'level', operator: 'eq', value: 'error' }],
    });

    expect(result.total).toBe(1);
    expect(result.hits[0].entry.level).toBe('error');
  });

  it('validates query syntax', async () => {
    const valid = await searchApi.validate('level:error');
    expect(valid.valid).toBe(true);

    const invalid = await searchApi.validate('level:"unclosed');
    expect(invalid.valid).toBe(false);
    expect(invalid.errors).toBeDefined();
  });

  it('treats an empty query as match-all', async () => {
    // QueryParser.parse('') 返回 text = ''，而 LogStorage.query 只在
    // textQuery 为真值时才走全文过滤，所以空串等价于不过滤。
    const result = await searchApi.search({ query: '', timeRange: wideRange() });

    expect(result.total).toBe(2);
    expect(result.hits.length).toBe(2);
  });

  it('explains why an entry matched', async () => {
    const explained = await searchApi.explain(
      { query: 'Database', timeRange: wideRange() },
      's2'
    );

    expect(explained.score).toBeGreaterThan(0);
    expect(explained.description).toBeTruthy();
    expect(explained.details.length).toBeGreaterThan(0);
  });

  it('explains a missing document', async () => {
    const explained = await searchApi.explain(
      { query: 'Database', timeRange: wideRange() },
      'does-not-exist'
    );

    expect(explained.score).toBe(0);
    expect(explained.description).toBe('Document not found');
  });

  it('suggests completions for a prefix', async () => {
    const suggestion = await searchApi.suggest('Data', 'message');

    expect(suggestion.text).toBe('Data');
    expect(suggestion.offset).toBe(0);
    expect(suggestion.length).toBe(4);
    expect(Array.isArray(suggestion.options)).toBe(true);
  });
});

describe('Utility functions (extended)', () => {
  it('formatBytes scales units', () => {
    expect(formatBytes(0)).toBe('0 Bytes');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1048576)).toBe('1 MB');
  });

  it('formatDuration switches units', () => {
    expect(formatDuration(500)).toBe('500ms');
    expect(formatDuration(1500)).toBe('1.50s');
    expect(formatDuration(90_000)).toBe('1m 30s');
    expect(formatDuration(3_600_000)).toBe('1h 0m');
  });

  it('formatNumber abbreviates large values', () => {
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1500)).toBe('1.5K');
    expect(formatNumber(2_500_000)).toBe('2.5M');
    expect(formatNumber(3_000_000_000)).toBe('3.0B');
  });

  it('formatTimeRange renders a readable range', () => {
    const rendered = formatTimeRange({
      start: new Date('2024-01-01T00:00:00Z'),
      end: new Date('2024-01-01T01:00:00Z'),
    });

    expect(typeof rendered).toBe('string');
    expect(rendered.length).toBeGreaterThan(0);
  });

  it('parseLogLevel normalizes aliases', () => {
    expect(parseLogLevel('INFO')).toBe('info');
    expect(parseLogLevel('warning')).toBe('warn');
    expect(parseLogLevel('critical')).toBe('fatal');
    expect(parseLogLevel('nonsense')).toBe('info');
  });

  it('weights and compares log levels', () => {
    expect(getLogLevelWeight('error')).toBe(4);
    expect(getLogLevelWeight('fatal')).toBe(5);
    expect(compareLogLevels('error', 'info')).toBeGreaterThan(0);
    expect(compareLogLevels('info', 'error')).toBeLessThan(0);
    expect(compareLogLevels('info', 'info')).toBe(0);
    expect(meetsLogLevelThreshold('error', 'warn')).toBe(true);
    expect(meetsLogLevelThreshold('info', 'warn')).toBe(false);
  });

  it('creates and merges filters', () => {
    const f1 = createFilter('level', 'eq', 'error');
    const f2 = createFilter('source.name', 'eq', 'app.log', true);

    expect(f1).toEqual({ field: 'level', operator: 'eq', value: 'error', negate: false });
    expect(f2.negate).toBe(true);

    const merged = mergeFilters([f1], [f2]);
    expect(merged.length).toBe(2);
  });

  it('creates aggregation specs', () => {
    const agg = createAggregation('count', 'id', 'total');

    expect(agg).toEqual({ type: 'count', field: 'id', name: 'total' });
  });

  it('calculatePercentile picks the right bucket', () => {
    expect(calculatePercentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(calculatePercentile([1, 2, 3], 100)).toBe(3);
    expect(calculatePercentile([], 50)).toBe(0);
  });

  it('calculateStats summarizes a numeric series', () => {
    const stats = calculateStats([1, 2, 3, 4, 5]);

    expect(stats.min).toBe(1);
    expect(stats.max).toBe(5);
    expect(stats.avg).toBe(3);
    expect(stats.sum).toBe(15);
    expect(stats.count).toBe(5);
  });

  it('parseTimeRange understands relative ranges', () => {
    const range = parseTimeRange('last 1 hour');

    expect(range.end.getTime()).toBeGreaterThan(range.start.getTime());
    expect(range.end.getTime() - range.start.getTime()).toBe(3600000);
  });

  it('deepMerge overwrites scalar values', () => {
    const merged = deepMerge({ a: 1, b: 2 }, { a: 9 });

    expect(merged).toEqual({ a: 9, b: 2 });
  });

  it('deepMerge merges nested plain objects', () => {
    const merged = deepMerge(
      { a: 1, nested: { x: 1, y: 2 } },
      { b: 2, nested: { y: 3 } }
    );

    expect(merged).toEqual({ a: 1, b: 2, nested: { x: 1, y: 3 } });
  });

  it('generateId returns unique ids', () => {
    const a = generateId();
    const b = generateId();

    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });

  it('isValidJson and safeJsonParse handle malformed input', () => {
    expect(isValidJson('{"a":1}')).toBe(true);
    expect(isValidJson('nope')).toBe(false);

    expect(safeJsonParse('{"a":1}', { a: 0 })).toEqual({ a: 1 });
    expect(safeJsonParse('nope', { a: 0 })).toEqual({ a: 0 });
  });

  it('escapeRegex escapes metacharacters', () => {
    const escaped = escapeRegex('a.b*c');

    expect(escaped).not.toBe('a.b*c');
    expect(new RegExp(escaped).test('a.b*c')).toBe(true);
    expect(new RegExp(escaped).test('axbxc')).toBe(false);
  });

  it('truncate shortens long strings', () => {
    expect(truncate('hello', 10)).toBe('hello');
    // 实现是 substring(0, maxLength - suffix.length) + suffix
    expect(truncate('hello world', 8)).toBe('hello...');
    expect(truncate('hello world', 5)).toBe('he...');
  });

  it('groupBy buckets items by a key', () => {
    const grouped = groupBy([1, 2, 3, 4], (n) => (n % 2 === 0 ? 'even' : 'odd'));

    // groupBy 返回 Map，不是普通对象
    expect(grouped.get('even')?.length).toBe(2);
    expect(grouped.get('odd')?.length).toBe(2);
  });

  it('sortBy sorts by a derived key', () => {
    const sorted = sortBy([{ n: 3 }, { n: 1 }, { n: 2 }], (item) => item.n);

    expect(sorted.map((i) => i.n)).toEqual([1, 2, 3]);
  });

  it('uniqueBy removes duplicates', () => {
    const unique = uniqueBy([{ id: 1 }, { id: 1 }, { id: 2 }], (item) => item.id);

    expect(unique.length).toBe(2);
    expect(unique.map((i) => i.id)).toEqual([1, 2]);
  });
});

describe('MemoryLogStorage query semantics', () => {
  let storage: MemoryLogStorage;

  const tr = (): TimeRange => ({
    start: new Date('2026-01-01T00:00:00Z'),
    end: new Date('2026-01-02T00:00:00Z'),
  });

  beforeEach(async () => {
    storage = new MemoryLogStorage(memoryStorageConfig());
    await storage.store([
      makeEntry({
        id: 'q1',
        level: 'error',
        message: 'boom error',
        timestamp: new Date('2026-01-01T01:00:00Z'),
        metadata: { duration: 250 },
      }),
      makeEntry({
        id: 'q2',
        level: 'warn',
        message: 'hello world',
        timestamp: new Date('2026-01-01T02:00:00Z'),
      }),
      makeEntry({
        id: 'q3',
        level: 'info',
        message: 'hello again',
        timestamp: new Date('2026-01-01T03:00:00Z'),
      }),
    ]);
  });

  it('supports the comparison operators', async () => {
    const count = async (filter: QueryFilter) =>
      (await storage.query({ timeRange: tr(), filters: [filter] })).total;

    expect(await count({ field: 'level', operator: 'eq', value: 'error' })).toBe(1);
    expect(await count({ field: 'level', operator: 'neq', value: 'error' })).toBe(2);
    expect(await count({ field: 'level', operator: 'in', value: ['error', 'warn'] })).toBe(2);
    expect(await count({ field: 'level', operator: 'notin', value: ['error'] })).toBe(2);
    expect(
      await count({ field: 'metadata.duration', operator: 'exists', value: true })
    ).toBe(1);
    expect(
      await count({ field: 'metadata.duration', operator: 'missing', value: true })
    ).toBe(2);
    expect(await count({ field: 'message', operator: 'contains', value: 'hello' })).toBe(2);
    expect(await count({ field: 'message', operator: 'startswith', value: 'hello' })).toBe(2);
    expect(await count({ field: 'message', operator: 'endswith', value: 'again' })).toBe(1);
    expect(await count({ field: 'level', operator: 'wildcard', value: 'err*' })).toBe(1);
    expect(await count({ field: 'message', operator: 'regex', value: '^boom' })).toBe(1);
    expect(await count({ field: 'metadata.duration', operator: 'gt', value: 100 })).toBe(1);
    expect(await count({ field: 'metadata.duration', operator: 'lte', value: 250 })).toBe(1);
  });

  it('applies pagination', async () => {
    const page = await storage.query({
      timeRange: tr(),
      pagination: { offset: 0, limit: 2 },
    });

    expect(page.total).toBe(3);
    expect(page.entries.length).toBe(2);
  });

  it('applies sorting', async () => {
    const sorted = await storage.query({
      timeRange: tr(),
      sort: [{ field: 'timestamp', order: 'desc' }],
    });

    expect(sorted.entries[0].id).toBe('q3');
  });

  it('projects selected fields', async () => {
    const projected = await storage.query({
      timeRange: tr(),
      fields: ['id', 'level'],
    });

    expect(Object.keys(projected.entries[0]).sort()).toEqual(['id', 'level']);
  });

  it('reports statistics', async () => {
    const stats = storage.getStats();

    expect(stats.totalEntries).toBe(3);
    expect(stats.totalSize).toBeGreaterThan(0);
  });

  it('aggregates by a field', async () => {
    const result = await storage.aggregate({
      timeRange: tr(),
      groupBy: ['level'],
      aggregations: [createAggregation('count', 'id', 'total')],
      granularity: 'hour',
    });

    expect(result.buckets.length).toBe(3);
    expect(result.buckets.every((b) => b.docCount === 1)).toBe(true);
    expect(result.totalBuckets).toBe(3);
  });

  it('deletes entries matching a filter', async () => {
    const deleted = await storage.delete({
      timeRange: tr(),
      filters: [{ field: 'id', operator: 'eq', value: 'q1' }],
    });

    expect(deleted.deleted).toBe(1);
    expect((await storage.query({ timeRange: tr() })).total).toBe(2);
  });

  it('never leaks deleted entries as null into results', async () => {
    await storage.delete({
      timeRange: tr(),
      filters: [{ field: 'id', operator: 'eq', value: 'q1' }],
    });

    const result = await storage.query({ timeRange: tr() });

    // delete() 会把数组槽位置 null（保持 offset 对齐），
    // 查询结果必须把这些 null 过滤掉：既不能出现在 entries 里，
    // 也不能算进 total。
    expect(result.total).toBe(2);
    expect(result.entries.length).toBe(2);
    expect(result.entries.every((e) => e !== null)).toBe(true);
    expect(result.entries.map((e) => e.id)).toEqual(['q2', 'q3']);
  });

  it('does not create a phantom null group after deletion', async () => {
    await storage.delete({
      timeRange: tr(),
      filters: [{ field: 'id', operator: 'eq', value: 'q1' }],
    });

    const result = await storage.aggregate({
      timeRange: tr(),
      groupBy: ['level'],
      aggregations: [createAggregation('count', 'id', 'total')],
      granularity: 'hour',
    });

    expect(result.buckets.length).toBe(2);
    expect(result.buckets.some((b) => b.key.level === null)).toBe(false);
  });

  it('does not back up deleted entries', async () => {
    const path = '/tmp/t275r-logagg-backup-deleted.json';

    await storage.delete({
      timeRange: tr(),
      filters: [{ field: 'id', operator: 'eq', value: 'q1' }],
    });
    await storage.backup(path);

    const restored = new MemoryLogStorage(memoryStorageConfig());
    const result = await restored.restore(path);

    expect(result.entries).toBe(2);
    expect((await restored.query({ timeRange: tr() })).total).toBe(2);
  });

  it('applies the time range at entry-level precision', async () => {
    // 分区是小时级的。只按分区选的话，查询 00:00–00:10 会把
    // 同一个小时分区里的 00:59 日志也带出来 —— 时间范围过滤
    // 必须精确到条目时间戳。
    const precise = new MemoryLogStorage(memoryStorageConfig());
    await precise.store([
      makeEntry({
        id: 't1',
        timestamp: new Date('2026-01-01T00:00:00Z'),
      }),
      makeEntry({
        id: 't2',
        timestamp: new Date('2026-01-01T00:59:00Z'),
      }),
    ]);

    const result = await precise.query({
      timeRange: {
        start: new Date('2026-01-01T00:00:00Z'),
        end: new Date('2026-01-01T00:10:00Z'),
      },
    });

    expect(result.total).toBe(1);
    expect(result.entries.map((e) => e.id)).toEqual(['t1']);
  });

  it('excludes entries outside the range boundaries', async () => {
    const result = await storage.query({
      timeRange: {
        start: new Date('2026-01-01T01:30:00Z'),
        end: new Date('2026-01-01T02:30:00Z'),
      },
    });

    expect(result.total).toBe(1);
    expect(result.entries[0].id).toBe('q2');
  });

  it('enforces the retention period on cleanup', async () => {
    const retentionStorage = new MemoryLogStorage({
      ...memoryStorageConfig(),
      retentionDays: 1,
    });

    await retentionStorage.store([
      makeEntry({
        id: 'old',
        timestamp: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      }),
      makeEntry({
        id: 'fresh',
        timestamp: new Date(Date.now() - 60 * 1000),
      }),
    ]);

    const removed = await retentionStorage.cleanup();

    expect(removed).toBe(1);
    expect(retentionStorage.getStats().totalEntries).toBe(1);

    const remaining = await retentionStorage.query({
      timeRange: {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date(Date.now() + 60 * 1000),
      },
    });
    expect(remaining.entries.map((e) => e.id)).toEqual(['fresh']);
  });

  it('treats an all-short-word text query as match-all', async () => {
    // tokenize() 丢弃长度 ≤ 2 的词；整串都是短词时索引里根本没有
    // 对应条目，正确语义是"无可匹配词 → 不过滤"，而不是"零结果"。
    const result = await storage.query({ timeRange: tr(), textQuery: 'co' });

    expect(result.total).toBe(3);
  });

  it('matches multi-word text queries as OR', async () => {
    // 'boom' 只在 q1（"boom error"）里，'again' 只在 q3（"hello again"）里。
    // 全文检索是 OR 语义 → 命中 q1 和 q3，不含 q2（"hello world"）。
    const result = await storage.query({ timeRange: tr(), textQuery: 'boom again' });

    expect(result.total).toBe(2);
    expect(result.entries.map((e) => e.id).sort()).toEqual(['q1', 'q3']);
  });

  it('backs up and restores entries', async () => {
    const path = '/tmp/t275r-logagg-backup.json';

    const backup = await storage.backup(path);
    expect(backup.success).toBe(true);
    expect(backup.entries).toBe(3);
    expect(backup.size).toBeGreaterThan(0);

    const restored = new MemoryLogStorage(memoryStorageConfig());
    const result = await restored.restore(path);

    expect(result.success).toBe(true);
    expect(result.entries).toBe(3);
    expect((await restored.query({ timeRange: tr() })).total).toBe(3);
  });
});

describe('Package metadata', () => {
  it('exposes version and build date', () => {
    expect(typeof VERSION).toBe('string');
    expect(VERSION.length).toBeGreaterThan(0);
    expect(new Date(BUILD_DATE).getTime()).not.toBeNaN();
  });
});
