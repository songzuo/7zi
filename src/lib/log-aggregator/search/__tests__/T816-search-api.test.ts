/**
 * T816 — LogSearchApi 测试
 *
 * 被测：src/lib/log-aggregator/search/SearchApi.ts (LogSearchApi)
 * 存储：真实 MemoryLogStorage，灌入固定 LogEntry 集，不 mock 存储。
 * 时钟：fake timers + setSystemTime 固定在 2026-01-01T12:00Z——源码在
 *   相关性评分 (calculateRelevanceScore 用 Date.now 算 recency)、
 *   suggest (用 new Date() 算近24h窗)、缓存 TTL 上都读时钟，故冻结。
 *   shouldAdvanceTime:true 保证真实异步 (storage.query 的 await) 不被卡死。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LogSearchApi } from '../SearchApi.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type { LogEntry, SearchApiConfig, TimeRange, LogEvent } from '../../../types.js';

const NOW = new Date('2026-01-01T12:00:00.000Z');
const DAY: TimeRange = { start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2026-01-01T23:59:59.999Z') };

function makeConfig(overrides: Partial<SearchApiConfig> = {}): SearchApiConfig {
  return { enabled: true, port: 3001, maxResults: 100, timeout: 30, cacheEnabled: false, cacheTTL: 300, ...overrides };
}

function entry(id: string, time: string, level: LogEntry['level'], message: string, svc: string, metadata: LogEntry['metadata'] = {}): LogEntry {
  return { id, timestamp: new Date(`2026-01-01T${time}.000Z`), level, message, source: { type: 'stdout', name: svc }, metadata, tags: [] };
}

// 固定数据集（时间在冻结窗内，suggest 近24h 窗可达）
const ENTRIES: LogEntry[] = [
  entry('e1', '08:00:00', 'info', 'connection established', 'api', { statusCode: 200, duration: 12 }),
  entry('e2', '09:00:00', 'error', 'connection refused by server', 'api', { statusCode: 500, duration: 3 }),
  entry('e3', '10:00:00', 'warn', 'slow query detected on database', 'db', { statusCode: 200, duration: 950 }),
  entry('e4', '11:00:00', 'error', 'request timeout after 30 seconds', 'api', { statusCode: 504, duration: 30000 }),
  entry('e5', '07:00:00', 'info', 'timeout retry succeeded', 'worker', { statusCode: 200, duration: 45 }),
];
const ids = (r: { hits: { entry: LogEntry }[] }) => r.hits.map((h) => h.entry.id);

let storage: MemoryLogStorage;
let api: LogSearchApi;

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  storage = new MemoryLogStorage({ type: 'memory', retentionDays: 7, indexPattern: 'logs-*', shardCount: 1, replicaCount: 1, compressionEnabled: false, compressionAlgorithm: 'gzip' } as never);
  await storage.store(ENTRIES.map((e) => ({ ...e, source: { ...e.source }, metadata: { ...e.metadata } })));
  api = new LogSearchApi(makeConfig(), storage);
});
afterEach(() => { api.stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

const search = (query: string, extra: object = {}) => api.search({ query, timeRange: DAY, ...extra } as never);

describe('T816 — 关键词/字段过滤（源码语义）', () => {
  it('纯文本关键词命中 message 全文索引', async () => {
    const r = await search('connection');
    expect(r.total).toBe(2);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e2']));
  });

  it('引号短语覆盖 text（phrases.join 后整串作 textQuery）', async () => {
    const r = await search('"connection refused"');
    expect(r.total).toBe(2); // storage applyTextQuery 按词 OR 并集：connection|refused → e1,e2
    expect(ids(r)).toContain('e2');
  });

  it('field:value 等值过滤 level:error（eq）', async () => {
    const r = await search('level:error');
    expect(r.total).toBe(2);
    expect(new Set(ids(r))).toEqual(new Set(['e2', 'e4']));
  });

  it('点路径字段 source.name:api', async () => {
    const r = await search('source.name:api');
    expect(r.total).toBe(3);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e2', 'e4']));
  });

  it('裸字段名 source:api 不匹配（source 是对象，eq 恒 false）— 锁定语义', async () => {
    const r = await search('source:api');
    expect(r.total).toBe(0);
    expect(r.hits).toEqual([]);
  });

  it('数值比较 metadata.duration:>900', async () => {
    const r = await search('metadata.duration:>900');
    expect(new Set(ids(r))).toEqual(new Set(['e3', 'e4']));
  });

  it('数值范围 metadata.statusCode:[200 TO 299]', async () => {
    const r = await search('metadata.statusCode:[200 TO 299]');
    expect(r.total).toBe(3);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e3', 'e5']));
  });

  it('通配符 message:*timeout*（storage wildcard 锚定全串）', async () => {
    const r = await search('message:*timeout*');
    expect(new Set(ids(r))).toEqual(new Set(['e4', 'e5']));
  });

  it('否定值 level:-error 解析为 neq', async () => {
    const r = await search('level:-error');
    expect(r.total).toBe(3);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e3', 'e5']));
  });

  it('请求级 filters 与查询串过滤 AND 组合', async () => {
    const r = await search('connection', { filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(ids(r)).toEqual(['e2']);
  });

  it('文本 + 字段过滤组合：timeout level:info', async () => {
    const r = await search('timeout level:info');
    expect(ids(r)).toEqual(['e5']);
  });
});

describe('T816 — 时间窗边界', () => {
  it('timeRange 双端闭区间（含 start 与 end 时刻）', async () => {
    const r = await api.search({ query: '', timeRange: { start: new Date('2026-01-01T08:00:00.000Z'), end: new Date('2026-01-01T10:00:00.000Z') } } as never);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e2', 'e3'])); // 08:00 与 10:00 均含
  });

  it('窗外条目被排除（窗结束于 09:59:59 时 e3 10:00 出局）', async () => {
    const r = await api.search({ query: '', timeRange: { start: DAY.start, end: new Date('2026-01-01T09:59:59.000Z') } } as never);
    expect(new Set(ids(r))).toEqual(new Set(['e1', 'e2', 'e5']));
  });

  it('空时间窗（start=end 且无条目时刻）→ 空结果', async () => {
    const r = await api.search({ query: '', timeRange: { start: new Date('2026-01-01T12:00:00.000Z'), end: new Date('2026-01-01T12:00:00.000Z') } } as never);
    expect(r.total).toBe(0);
    expect(r.hits).toEqual([]);
  });
});

describe('T816 — 排序与评分', () => {
  it('无显式 sort：按相关性分数降序（error 加权 1.5 × recency）', async () => {
    const r = await search('connection');
    // e2: 2.0(text) × (1-3/24) × 1.5(error) = 2.625; e1: 2.0 × (1-4/24) = 1.6667
    expect(ids(r)).toEqual(['e2', 'e1']);
    expect(r.hits[0].score).toBeCloseTo(2.625, 6);
    expect(r.hits[1].score).toBeCloseTo(2 * (1 - 4 / 24), 6);
  });

  it('无文本全量评分序：e4 > e2 > e3 > e1 > e5', async () => {
    const r = await search('');
    expect(ids(r)).toEqual(['e4', 'e2', 'e3', 'e1', 'e5']);
    expect(r.hits[0].score).toBeCloseTo((1 - 1 / 24) * 1.5, 6);
    expect(r.hits[4].score).toBeCloseTo(1 - 5 / 24, 6);
  });

  it('显式 sort timestamp desc 时不再按分数重排', async () => {
    const r = await search('', { sort: [{ field: 'timestamp', order: 'desc' }] });
    expect(ids(r)).toEqual(['e4', 'e3', 'e2', 'e1', 'e5']);
  });

  it('显式 sort timestamp asc', async () => {
    const r = await search('', { sort: [{ field: 'timestamp', order: 'asc' }] });
    expect(ids(r)).toEqual(['e5', 'e1', 'e2', 'e3', 'e4']);
  });

  it('请求级 filters 参与评分乘子：不匹配的 filter 使分数 ×0.5', async () => {
    const r = await search('', { filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(ids(r)).toEqual(['e4', 'e2']); // 只有 error 条目进入结果，评分路径仍走通
    expect(r.hits[0].score).toBeCloseTo((1 - 1 / 24) * 1.5, 6); // 命中 filter → ×1.0
  });
});

describe('T816 — 分页边界', () => {
  it('limit/offset 切片', async () => {
    const r = await search('', { sort: [{ field: 'timestamp', order: 'asc' }], pagination: { offset: 1, limit: 2 } });
    expect(ids(r)).toEqual(['e1', 'e2']);
    expect(r.total).toBe(5); // total 是分页前总数
  });

  it('limit:0 → hits 空但 total 仍为全量', async () => {
    const r = await search('', { pagination: { offset: 0, limit: 0 } });
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(5);
  });

  it('offset 超界 → hits 空、total 不变', async () => {
    const r = await search('', { pagination: { offset: 999, limit: 10 } });
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(5);
  });

  it('offset 恰达末尾 → 空页', async () => {
    const r = await search('', { pagination: { offset: 5, limit: 10 } });
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(5);
  });

  it('无 pagination 时默认 limit=maxResults', async () => {
    api.stop();
    api = new LogSearchApi(makeConfig({ maxResults: 2 }), storage);
    const r = await search('');
    expect(r.hits).toHaveLength(2);
    expect(r.total).toBe(5);
  });
});

describe('T816 — 空结果与畸形参数', () => {
  it('无匹配关键词 → total 0、hits []', async () => {
    const r = await search('nonexistentword');
    expect(r.total).toBe(0);
    expect(r.hits).toEqual([]);
  });

  it('空查询串 → 全量时间窗内条目（text 空不过滤）', async () => {
    const r = await search('');
    expect(r.total).toBe(5);
  });

  it('未知字段过滤 foo:bar → eq 对 undefined 恒 false → 0 命中', async () => {
    const r = await search('foo:bar');
    expect(r.total).toBe(0);
  });

  it('"level:" 无值不构成过滤，残留文本 "level:" 走全文 → 0 命中（锁定）', async () => {
    const r = await search('level:');
    expect(r.total).toBe(0);
  });

  it('短词 "co"（tokenize 丢弃 ≤2 词）→ 不过滤、返回全量（锁定 storage 语义）', async () => {
    const r = await search('co');
    expect(r.total).toBe(5);
  });
});

describe('T816 — 结果结构逐字段', () => {
  it('SearchResponse 形状：took/timedOut/hits/total/aggregations', async () => {
    const r = await search('level:error');
    expect(typeof r.took).toBe('number');
    expect(r.timedOut).toBe(false); // took(~ms) 未超 timeout*1000
    expect(Array.isArray(r.hits)).toBe(true);
    expect(r.total).toBe(2);
    expect(r.aggregations).toBeUndefined(); // storage.query 不产聚合时透传 undefined
    const hit = r.hits[0];
    expect(hit.entry.id).toBe(r.hits[0].entry.id);
    expect(hit.entry).toMatchObject({ level: 'error' });
    expect(typeof hit.score).toBe('number');
    expect(hit.highlight).toBeUndefined(); // 未开启 highlight
  });

  it('timedOut 在 timeout 配为负数时恒 true（took > timeout*1000 判定）— 锁定', async () => {
    api.stop();
    api = new LogSearchApi(makeConfig({ timeout: -1 }), storage);
    const r = await search('');
    expect(r.timedOut).toBe(true);
  });

  it('highlight 开启但源码以空 searchTerm 调 highlightText → 高亮恒空对象（锁定怪癖）', async () => {
    const r = await search('connection', { highlight: { enabled: true, fields: ['message'] } });
    expect(r.hits.length).toBeGreaterThan(0);
    for (const h of r.hits) expect(h.highlight).toEqual({});
  });
});

describe('T816 — 事件', () => {
  it('每次 search 发射 query_executed（payload: type/took/hits=total）', async () => {
    const events: LogEvent[] = [];
    api.addEventListener((e) => { events.push(e); });
    await search('level:error');
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('query_executed');
    expect(events[0]).toMatchObject({ hits: 2 });
    expect(typeof (events[0] as { took?: unknown }).took).toBe('number');
  });

  it('removeEventListener 后不再收到', async () => {
    const listener = vi.fn();
    api.addEventListener(listener);
    await search('');
    api.removeEventListener(listener);
    await search('');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('监听器抛错被 emitEvent 捕获，不中断 search 返回', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.addEventListener(() => { throw new Error('boom'); });
    const r = await search('level:error');
    expect(r.total).toBe(2);
  });
});

describe('T816 — 缓存', () => {
  it('cacheEnabled 时二次相同查询命中缓存（存储新增条目不反映）— 锁定陈旧语义', async () => {
    api.stop();
    api = new LogSearchApi(makeConfig({ cacheEnabled: true, cacheTTL: 300 }), storage);
    const r1 = await search('level:error');
    expect(r1.total).toBe(2);
    await storage.store([entry('e6', '11:30:00', 'error', 'late error arrived', 'api')]);
    const r2 = await search('level:error');
    expect(r2.total).toBe(2); // 缓存内的旧 total
  });

  it('clearCache 后查询重新打到存储', async () => {
    api.stop();
    api = new LogSearchApi(makeConfig({ cacheEnabled: true, cacheTTL: 300 }), storage);
    await search('level:error');
    await storage.store([entry('e6', '11:30:00', 'error', 'late error arrived', 'api')]);
    api.clearCache();
    const r = await search('level:error');
    expect(r.total).toBe(3);
  });
});

describe('T816 — suggest / explain / validate', () => {
  it('suggest 按前缀匹配字段值并计频率（近24h 窗）', async () => {
    const r = await api.suggest('ap', 'source.name');
    expect(r.text).toBe('ap');
    expect(r.offset).toBe(0);
    expect(r.length).toBe(2);
    expect(r.options).toHaveLength(1);
    expect(r.options[0]).toMatchObject({ text: 'api' });
    expect(r.options[0].frequency).toBe(3); // e1,e2,e4
    expect(r.options[0].score).toBeCloseTo(3 / 5, 6); // 近24h 窗内 total=5
  });

  it('suggest 无前缀匹配 → options 空', async () => {
    const r = await api.suggest('zzz', 'source.name');
    expect(r.options).toEqual([]);
  });

  it('suggest 空文本 → 全部取值按频率降序 top5', async () => {
    const r = await api.suggest('', 'source.name');
    expect(r.options[0].text).toBe('api');
    expect(r.options.map((o) => o.frequency)).toEqual([3, 1, 1]);
  });

  it('explain 命中条目：details 含文本分与每个 parser filter 分，score 为总和', async () => {
    const r = await api.explain({ query: 'connection level:error', timeRange: DAY } as never, 'e2');
    expect(r.description).toMatch(/^Total score: /);
    expect(r.details.length).toBeGreaterThanOrEqual(2); // text + level filter
    expect(r.details[0].description).toContain('Text match');
    expect(r.score).toBeGreaterThan(0);
  });

  it('explain 未命中 id → score 0 / Document not found', async () => {
    const r = await api.explain({ query: 'x', timeRange: DAY } as never, 'no-such-id');
    expect(r).toMatchObject({ score: 0, description: 'Document not found', details: [] });
  });

  it('validate 正常查询 → valid 且无 errors/warnings', async () => {
    const r = await api.validate('connection level:error');
    expect(r.valid).toBe(true);
    expect(r.errors).toBeUndefined();
    expect(r.warnings).toBeUndefined();
  });

  it('validate 引号不平衡 → error', async () => {
    const r = await api.validate('"unbalanced');
    expect(r.valid).toBe(false);
    expect(r.errors).toContain('Unbalanced quotes in query');
  });

  it('validate 未知字段 → warning（以 validFields 前缀判定）', async () => {
    const r = await api.validate('foo:bar');
    expect(r.valid).toBe(true);
    expect(r.warnings).toContain('Unknown field: foo');
  });

  it('validate 短文本（<3）→ warning', async () => {
    const r = await api.validate('ab');
    expect(r.warnings).toContain('Short search terms may return too many results');
  });

  it('validate 空串 → valid，无 errors/warnings', async () => {
    const r = await api.validate('');
    expect(r.valid).toBe(true);
    expect(r.errors).toBeUndefined();
    expect(r.warnings).toBeUndefined();
  });

  it('validate >10 个 filter → 性能 warning', async () => {
    const q = Array.from({ length: 11 }, (_, i) => `level:v${i}`).join(' ');
    const r = await api.validate(q);
    expect(r.warnings).toContain('Too many filters may impact performance');
  });
});
