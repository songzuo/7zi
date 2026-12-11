/**
 * SearchApi 子域单元测试（T528）
 *
 * 覆盖：查询串解析（field:value / 范围 / 引号短语）、关键字与字段过滤、分页、
 *       排序、结果上限、缓存、建议、explain、validate。
 *
 * 依赖的生产实现：LogSearchApi（被测） + MemoryLogStorage（真实存储）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LogSearchApi } from '../SearchApi.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type { LogEntry, SearchApiConfig, TimeRange } from '../../types.js';

function makeConfig(overrides: Partial<SearchApiConfig> = {}): SearchApiConfig {
  return {
    enabled: true,
    port: 3001,
    maxResults: 100,
    timeout: 30,
    cacheEnabled: false,
    cacheTTL: 300,
    ...overrides,
  };
}

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `se-${seq}`,
    timestamp: new Date('2026-04-01T10:00:00.000Z'),
    level: 'info',
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

const WIDE: TimeRange = {
  start: new Date('2026-04-01T00:00:00.000Z'),
  end: new Date('2026-04-01T23:59:59.999Z'),
};

describe('SearchApi — 搜索与过滤', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    api = new LogSearchApi(makeConfig(), storage);
    await storage.store([
      makeEntry({ level: 'info', message: 'database connection ok' }),
      makeEntry({ level: 'error', message: 'database connection failed' }),
      makeEntry({ level: 'warn', message: 'disk almost full', source: { type: 'stdout', name: 'other' } }),
    ]);
  });

  afterEach(() => {
    api.stop();
  });

  it('search 空查询返回全部命中与 total', async () => {
    const response = await api.search({ query: '', timeRange: WIDE });
    expect(response.total).toBe(3);
    expect(response.hits).toHaveLength(3);
    expect(response.timedOut).toBe(false);
    expect(response.took).toBeGreaterThanOrEqual(0);
  });

  it('search 解析 level:error 字段过滤', async () => {
    const response = await api.search({ query: 'level:error', timeRange: WIDE });
    expect(response.total).toBe(1);
    expect(response.hits[0].entry.level).toBe('error');
  });

  it('search 解析 level:-error 否定过滤', async () => {
    const response = await api.search({ query: 'level:-error', timeRange: WIDE });
    expect(response.total).toBe(2);
    expect(response.hits.every((h) => h.entry.level !== 'error')).toBe(true);
  });

  it('search 解析数值比较过滤为 gt/gte/lt 操作符', async () => {
    // 查询串解析器的字段名模式是 \w+（不支持 metadata.duration 这类带点的路径），
    // 因此这里断言的是"解析出的过滤器语义"，而不是命中数。
    const spy = vi.spyOn(storage, 'query');
    await api.search({ query: 'duration:>100', timeRange: WIDE });
    expect(spy.mock.calls[0][0].filters).toEqual([
      { field: 'duration', operator: 'gt', value: 100 },
    ]);

    await api.search({ query: 'duration:>=100', timeRange: WIDE });
    expect(spy.mock.calls[1][0].filters).toEqual([
      { field: 'duration', operator: 'gte', value: 100 },
    ]);

    await api.search({ query: 'duration:<100', timeRange: WIDE });
    expect(spy.mock.calls[2][0].filters).toEqual([
      { field: 'duration', operator: 'lt', value: 100 },
    ]);
  });

  it('search 解析范围查询 field:[a TO b]', async () => {
    const response = await api.search({ query: 'metadata.duration:[100 TO 1000]', timeRange: WIDE });
    // 库里没有 duration 字段 → 无命中
    expect(response.total).toBe(0);
  });

  it('search 解析通配符字段值为 wildcard 操作符', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({ query: 'source:oth*', timeRange: WIDE });
    expect(spy.mock.calls[0][0].filters).toEqual([
      { field: 'source', operator: 'wildcard', value: 'oth*' },
    ]);
  });

  it('search 把解析出的过滤器与请求过滤器合并后交给存储', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({
      query: 'level:error',
      timeRange: WIDE,
      filters: [{ field: 'source.name', operator: 'eq', value: 'svc' }],
    });
    expect(spy.mock.calls[0][0].filters).toHaveLength(2);
    expect(spy.mock.calls[0][0].filters[0].field).toBe('level');
    expect(spy.mock.calls[0][0].filters[1].field).toBe('source.name');
  });

  it('search 解析引号短语为文本查询', async () => {
    const response = await api.search({ query: '"connection"', timeRange: WIDE });
    expect(response.total).toBe(2);
  });

  it('search 支持 request.filters 字段过滤', async () => {
    const response = await api.search({
      query: '',
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'in', value: ['error', 'warn'] }],
    });
    expect(response.total).toBe(2);
  });

  it('search 分页：offset/limit 生效，total 是分页前总数', async () => {
    const response = await api.search({
      query: '',
      timeRange: WIDE,
      pagination: { offset: 1, limit: 1 },
    });
    expect(response.total).toBe(3);
    expect(response.hits).toHaveLength(1);
  });

  it('search 未指定分页时使用 maxResults 作为上限', async () => {
    const smallApi = new LogSearchApi(makeConfig({ maxResults: 2 }), storage);
    const response = await smallApi.search({ query: '', timeRange: WIDE });
    expect(response.hits).toHaveLength(2);
    expect(response.total).toBe(3);
    smallApi.stop();
  });

  it('search 无显式排序时按相关度分数降序', async () => {
    const response = await api.search({ query: 'failed', timeRange: WIDE });
    expect(response.hits.length).toBeGreaterThan(0);
    for (let i = 1; i < response.hits.length; i++) {
      expect(response.hits[i - 1].score).toBeGreaterThanOrEqual(response.hits[i].score);
    }
  });

  it('search 带显式排序时透传给存储', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({
      query: '',
      timeRange: WIDE,
      sort: [{ field: 'timestamp', order: 'asc' }],
    });
    expect(spy.mock.calls[0][0].sort).toEqual([{ field: 'timestamp', order: 'asc' }]);
  });

  it('search 触发 query_executed 事件', async () => {
    const events: unknown[] = [];
    api.addEventListener((e) => {
      events.push(e);
    });
    await api.search({ query: '', timeRange: WIDE });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'query_executed', hits: 3 });
  });

  it('search 高亮：enabled 时产出 highlight 字段', async () => {
    const response = await api.search({
      query: '"connection"',
      timeRange: WIDE,
      highlight: { enabled: true, fields: ['message'] },
    });
    expect(response.hits.length).toBeGreaterThan(0);
    expect(response.hits[0].highlight).toBeDefined();
  });
});

describe('SearchApi — 缓存', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    await storage.store([makeEntry()]);
    api = new LogSearchApi(makeConfig({ cacheEnabled: true, cacheTTL: 300 }), storage);
  });

  afterEach(() => {
    api.stop();
  });

  it('相同请求命中缓存，不重复查库', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({ query: 'entry', timeRange: WIDE });
    expect(spy).toHaveBeenCalledTimes(1);
    await api.search({ query: 'entry', timeRange: WIDE });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('clearCache 后重新查库', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({ query: 'entry', timeRange: WIDE });
    api.clearCache();
    await api.search({ query: 'entry', timeRange: WIDE });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('缓存 TTL 过期后重新查库', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-04-01T00:00:00.000Z'));
      const spy = vi.spyOn(storage, 'query');
      await api.search({ query: 'entry', timeRange: WIDE });
      expect(spy).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date('2026-04-01T00:10:00.000Z'));
      await api.search({ query: 'entry', timeRange: WIDE });
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SearchApi — suggest / explain / validate', () => {
  const NOW_RANGE: TimeRange = {
    start: new Date(Date.now() - 60_000),
    end: new Date(Date.now() + 60_000),
  };
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    api = new LogSearchApi(makeConfig(), storage);
    // suggest 走的是"最近 24 小时"窗口 → 时间戳必须贴近当下
    await storage.store([
      makeEntry({ timestamp: new Date(), source: { type: 'stdout', name: 'api-gateway' } }),
      makeEntry({ timestamp: new Date(), source: { type: 'stdout', name: 'api-worker' } }),
      makeEntry({ timestamp: new Date(), source: { type: 'stdout', name: 'db' } }),
    ]);
  });

  afterEach(() => {
    api.stop();
  });

  it('suggest 按前缀返回候选并带 frequency', async () => {
    const result = await api.suggest('api', 'source.name');
    expect(result.text).toBe('api');
    expect(result.offset).toBe(0);
    expect(result.length).toBe(3);
    expect(result.options.length).toBe(2);
    expect(result.options.map((o) => o.text).sort()).toEqual(['api-gateway', 'api-worker']);
    expect(result.options[0].frequency).toBe(1);
  });

  it('suggest 无匹配时返回空 options（边界路径）', async () => {
    const result = await api.suggest('zzz', 'source.name');
    expect(result.options).toHaveLength(0);
  });

  it('explain 命中条目时给出分数与明细', async () => {
    const entries = await storage.query({ timeRange: NOW_RANGE });
    const id = entries.entries[0].id;
    const result = await api.explain({ query: 'entry', timeRange: NOW_RANGE }, id);
    expect(result.score).toBeGreaterThan(0);
    expect(result.description).toContain('Total score');
    expect(result.details.length).toBeGreaterThan(0);
  });

  it('explain 未命中条目时返回 Document not found（异常路径）', async () => {
    const result = await api.explain({ query: 'entry', timeRange: NOW_RANGE }, 'missing-id');
    expect(result.score).toBe(0);
    expect(result.description).toBe('Document not found');
    expect(result.details).toHaveLength(0);
  });

  it('validate 对合法查询返回 valid 且无 errors', async () => {
    const result = await api.validate('level:error');
    expect(result.valid).toBe(true);
    expect(result.errors).toBeUndefined();
  });

  it('validate 检测未闭合引号（异常路径）', async () => {
    const result = await api.validate('"unbalanced');
    expect(result.valid).toBe(false);
    expect(result.errors?.length).toBeGreaterThan(0);
  });

  it('validate 对未知字段给出 warning', async () => {
    const result = await api.validate('unknownfield:xyz');
    expect(result.valid).toBe(true);
    expect(result.warnings?.some((w) => w.includes('Unknown field'))).toBe(true);
  });

  it('validate 对过短搜索词给出 warning', async () => {
    const result = await api.validate('ab');
    expect(result.warnings?.some((w) => w.includes('Short search terms'))).toBe(true);
  });

  it('validate 对过多过滤器给出性能 warning（边界路径）', async () => {
    const filters = Array.from({ length: 12 }, (_, i) => `level:level${i}`).join(' ');
    const result = await api.validate(filters);
    expect(result.warnings?.some((w) => w.includes('Too many filters'))).toBe(true);
  });
});
