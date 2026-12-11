/**
 * T873 — LogSearchApi 测试
 *
 * 被测：src/lib/log-aggregator/search/SearchApi.ts (LogSearchApi extends EventEmitter)
 *
 * 桩点（仅外部边界）：
 *  1. 底层存储/查询通道 ILogStorage.query —— 源码唯一的外部数据出入口，桩为记录型
 *     fake（记录每次传入的 LogQuery，可配置返回条目/总数/耗时/抛错）。
 *  2. 时钟 —— 源码在 calculateRelevanceScore（recency 加成）、suggest（近 24h 窗口）、
 *     缓存 TTL（Date.now）处读时钟，用 vi.useFakeTimers + setSystemTime 冻结。
 *
 * EventEmitter 不桩：api.on(...) 真订阅（并按源码现状锁定「源码从不 this.emit」这一 quirk）。
 * 无真实 sleep：全部用 fake timers 推进。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LogSearchApi } from '../SearchApi.js';
import type {
  ILogStorage,
  LogEntry,
  LogQuery,
  LogEvent,
  SearchApiConfig,
  TimeRange,
} from '../../types.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const DAY: TimeRange = {
  start: new Date('2026-06-01T00:00:00.000Z'),
  end: new Date('2026-06-01T23:59:59.999Z'),
};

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

function makeEntry(id: string, overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id,
    timestamp: new Date(NOW),
    level: 'info',
    message: 'connection established',
    source: { type: 'stdout', name: 'api' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

interface FakeStorage {
  storage: ILogStorage;
  calls: LogQuery[];
}

function createStorage(
  entries: LogEntry[] = [],
  opts: { total?: number; took?: number; error?: Error; aggregations?: Record<string, unknown> } = {}
): FakeStorage {
  const calls: LogQuery[] = [];
  const storage = {
    config: {},
    async query(query: LogQuery) {
      calls.push(query);
      if (opts.error) throw opts.error;
      return {
        entries,
        total: opts.total ?? entries.length,
        took: opts.took ?? 5,
        aggregations: opts.aggregations ?? { byLevel: { info: entries.length } },
      };
    },
  } as unknown as ILogStorage;
  return { storage, calls };
}

let api: LogSearchApi;

function buildApi(entries: LogEntry[] = [], cfg: Partial<SearchApiConfig> = {}, opts: Parameters<typeof createStorage>[1] = {}): FakeStorage {
  const fake = createStorage(entries, opts);
  api = new LogSearchApi(makeConfig(cfg), fake.storage);
  return fake;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  if (api) api.stop();
  api = undefined as unknown as LogSearchApi;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const search = (query: string, extra: Record<string, unknown> = {}) =>
  api.search({ query, timeRange: DAY, ...extra } as never);

// ============================================================
// 1. 搜索执行：请求 → 存储层 LogQuery 的参数下传
// ============================================================
describe('T873 — 搜索执行与存储层查询参数', () => {
  it('把 timeRange 原样透传给 storage.query', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search('anything');
    expect(calls).toHaveLength(1);
    expect(calls[0].timeRange).toEqual(DAY);
  });

  it('未传 pagination 时使用 maxResults 作为 limit', async () => {
    const { calls } = buildApi([makeEntry('e1')], { maxResults: 42 });
    await search('x');
    expect(calls[0].pagination).toEqual({ offset: 0, limit: 42 });
  });

  it('传了 pagination 时原样透传 offset/limit', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search('x', { pagination: { offset: 20, limit: 5 } });
    expect(calls[0].pagination).toEqual({ offset: 20, limit: 5 });
  });

  it('limit 超过 maxResults 时不做上限钳制（原样下传）—— 锁定源码现状', async () => {
    const { calls } = buildApi([makeEntry('e1')], { maxResults: 10 });
    await search('x', { pagination: { offset: 0, limit: 9999 } });
    expect(calls[0].pagination!.limit).toBe(9999);
  });

  it('请求 filters 与查询串解析出的 filters 合并（解析在前、请求在后）', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search('level:error', { filters: [{ field: 'source.name', operator: 'eq', value: 'api' }] });
    expect(calls[0].filters).toEqual([
      { field: 'level', operator: 'eq', value: 'error' },
      { field: 'source.name', operator: 'eq', value: 'api' },
    ]);
  });

  it('sort 透传给存储层', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search('x', { sort: [{ field: 'timestamp', order: 'desc' }] });
    expect(calls[0].sort).toEqual([{ field: 'timestamp', order: 'desc' }]);
  });

  it('响应形状：took / timedOut / hits / total / aggregations', async () => {
    buildApi([makeEntry('e1'), makeEntry('e2')], {}, { took: 7, total: 2 });
    const r = await search('x');
    expect(r.took).toBe(7);
    expect(r.timedOut).toBe(false);
    expect(r.total).toBe(2);
    expect(r.hits).toHaveLength(2);
    expect(r.aggregations).toEqual({ byLevel: { info: 2 } });
  });

  it.each([
    { took: 29999, expected: false },
    { took: 30000, expected: false },
    { took: 30001, expected: true },
  ])('timedOut 边界：took=$took → $expected', async ({ took, expected }) => {
    buildApi([makeEntry('e1')], { timeout: 30 }, { took });
    const r = await search('x');
    expect(r.timedOut).toBe(expected);
  });

  it('存储层返回空条目时 hits 为空数组', async () => {
    buildApi([]);
    const r = await search('nothing');
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(0);
  });

  it('越界页（offset 超出范围）返回空 hits', async () => {
    buildApi([]);
    const r = await search('x', { pagination: { offset: 999, limit: 10 } });
    expect(r.hits).toEqual([]);
  });
});

// ============================================================
// 2. 查询串解析语义（通过 storage.query 收到的 filters/textQuery 断言）
// ============================================================
describe('T873 — 查询串解析（QueryParser.parse）', () => {
  const parseOf = async (query: string): Promise<LogQuery> => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search(query);
    return calls[0];
  };

  it('纯文本查询 → textQuery 为原文', async () => {
    const q = await parseOf('timeout error');
    expect(q.textQuery).toBe('timeout error');
    expect(q.filters).toEqual([]);
  });

  it('field:value → eq 过滤并从 textQuery 中剔除', async () => {
    const q = await parseOf('level:error');
    expect(q.filters).toEqual([{ field: 'level', operator: 'eq', value: 'error' }]);
    expect(q.textQuery).toBe('');
  });

  it('field:-value → neq 过滤（去掉前导负号）', async () => {
    const q = await parseOf('level:-error');
    expect(q.filters).toEqual([{ field: 'level', operator: 'neq', value: 'error', negate: false }]);
  });

  it.each([
    { token: 'metadata.duration:>100', operator: 'gt', value: 100 },
    { token: 'metadata.duration:>=100', operator: 'gte', value: 100 },
    { token: 'metadata.duration:<100', operator: 'lt', value: 100 },
    { token: 'metadata.duration:<=100', operator: 'lte', value: 100 },
  ])('$token → $operator 数值过滤', async ({ token, operator, value }) => {
    const q = await parseOf(token);
    expect(q.filters).toEqual([{ field: 'metadata.duration', operator, value }]);
  });

  it('含 * 的值 → wildcard 过滤', async () => {
    const q = await parseOf('source.name:api*');
    expect(q.filters).toEqual([{ field: 'source.name', operator: 'wildcard', value: 'api*' }]);
  });

  it('范围查询 field:[a TO b] → gte + lte 两个过滤', async () => {
    const q = await parseOf('metadata.statusCode:[100 TO 200]');
    expect(q.filters).toEqual([
      { field: 'metadata.statusCode', operator: 'gte', value: 100 },
      { field: 'metadata.statusCode', operator: 'lte', value: 200 },
    ]);
  });

  it('范围查询不会额外产生 eq 过滤（方括号值被跳过）', async () => {
    const q = await parseOf('metadata.statusCode:[100 TO 200]');
    expect(q.filters!.some((f) => f.operator === 'eq')).toBe(false);
  });

  it('引号短语 → textQuery 为短语内容', async () => {
    const q = await parseOf('"connection refused"');
    expect(q.textQuery).toBe('connection refused');
  });

  it('文本 + 字段混合：字段被剔除、文本保留', async () => {
    const q = await parseOf('timeout level:error');
    expect(q.textQuery).toBe('timeout');
    expect(q.filters).toEqual([{ field: 'level', operator: 'eq', value: 'error' }]);
  });

  it('比较符后为非数字时该过滤被丢弃（但文本仍被剔除）—— 锁定源码现状', async () => {
    const q = await parseOf('metadata.duration:>abc');
    expect(q.filters).toEqual([]);
    expect(q.textQuery).toBe('');
  });

  it('点号字段名完整保留（metadata.statusCode）', async () => {
    const q = await parseOf('metadata.statusCode:500');
    expect(q.filters).toEqual([{ field: 'metadata.statusCode', operator: 'eq', value: '500' }]);
  });

  it('多个字段查询 → 多个过滤', async () => {
    const q = await parseOf('level:error source.name:api');
    expect(q.filters).toEqual([
      { field: 'level', operator: 'eq', value: 'error' },
      { field: 'source.name', operator: 'eq', value: 'api' },
    ]);
  });
});

// ============================================================
// 3. 相关性评分（search 的 hit.score）
// ============================================================
describe('T873 — 相关性评分', () => {
  it('message 命中关键词 → 文本分 2.0（无过滤、当前时刻）', async () => {
    buildApi([makeEntry('e1', { message: 'connection established' })]);
    const r = await search('connection');
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it('关键词大小写不敏感（message 含 CONNECTION 也命中）', async () => {
    buildApi([makeEntry('e1', { message: 'CONNECTION established' })]);
    const r = await search('connection');
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it('部分词命中 → 文本分为命中词数/总词数', async () => {
    buildApi([makeEntry('e1', { message: 'alpha only' })]);
    const r = await search('alpha beta');
    expect(r.hits[0].score).toBeCloseTo(0.5, 6);
  });

  it('完全不命中 → 文本分 0，总分 0', async () => {
    buildApi([makeEntry('e1', { message: 'nothing here' })]);
    const r = await search('zzz');
    expect(r.hits[0].score).toBe(0);
  });

  it('请求过滤命中 → 乘 1.0', async () => {
    buildApi([makeEntry('e1', { level: 'info' })]);
    const r = await search('x', { filters: [{ field: 'level', operator: 'eq', value: 'info' }] });
    // 1.0(基线) * 1.0(文本分 'x' 未命中→0) ... 用未命中关键字验证过滤乘子
    expect(r.hits[0].score).toBe(0);
  });

  it('请求过滤不命中 → 乘 0.5（可从总分观察）', async () => {
    buildApi([makeEntry('e1', { level: 'info', message: 'connection ok' })]);
    const r = await search('connection', { filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(r.hits[0].score).toBeCloseTo(2.0 * 0.5, 6);
  });

  it('请求过滤命中 → 乘子为 1.0（总分不被折半）', async () => {
    buildApi([makeEntry('e1', { level: 'info', message: 'connection ok' })]);
    const r = await search('connection', { filters: [{ field: 'level', operator: 'eq', value: 'info' }] });
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it.each([
    { label: 'eq 命中', filter: { field: 'level', operator: 'eq' as const, value: 'info' }, expected: 2.0 },
    { label: 'eq 不命中', filter: { field: 'level', operator: 'eq' as const, value: 'error' }, expected: 1.0 },
    { label: 'neq 命中', filter: { field: 'level', operator: 'neq' as const, value: 'error' }, expected: 2.0 },
    { label: 'neq 不命中', filter: { field: 'level', operator: 'neq' as const, value: 'info' }, expected: 1.0 },
    { label: 'in 命中', filter: { field: 'level', operator: 'in' as const, value: ['info', 'warn'] }, expected: 2.0 },
    { label: 'in 不命中', filter: { field: 'level', operator: 'in' as const, value: ['error'] }, expected: 1.0 },
    { label: 'wildcard 命中', filter: { field: 'message', operator: 'wildcard' as const, value: 'conn*' }, expected: 2.0 },
    { label: 'wildcard 不命中', filter: { field: 'message', operator: 'wildcard' as const, value: 'zzz*' }, expected: 1.0 },
    { label: 'contains 命中', filter: { field: 'message', operator: 'contains' as const, value: 'conn' }, expected: 2.0 },
    { label: 'contains 不命中', filter: { field: 'message', operator: 'contains' as const, value: 'zzz' }, expected: 1.0 },
    { label: 'gt 命中（数值）', filter: { field: 'metadata.duration', operator: 'gt' as const, value: 10 }, expected: 2.0 },
    { label: 'gt 不命中（数值）', filter: { field: 'metadata.duration', operator: 'gt' as const, value: 100 }, expected: 1.0 },
    { label: 'eq 不命中（字段不存在）', filter: { field: 'metadata.nope', operator: 'eq' as const, value: 'x' }, expected: 1.0 },
  ])('matchFilter：$label → 过滤乘子 $expected', async ({ filter, expected }) => {
    buildApi([makeEntry('e1', { level: 'info', message: 'connection ok', metadata: { duration: 50 } })]);
    const r = await search('connection', { filters: [filter] });
    expect(r.hits[0].score).toBeCloseTo(expected, 6);
  });

  it('getFieldValue 支持点号路径 metadata.duration', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok', metadata: { duration: 50 } })]);
    const r = await search('connection', {
      filters: [{ field: 'metadata.duration', operator: 'gte', value: 50 }],
    });
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it('未知操作符（如 startswith）默认不匹配 → 乘 0.5 —— 锁定源码现状', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await search('connection', {
      filters: [{ field: 'message', operator: 'startswith' as never, value: 'conn' }],
    });
    expect(r.hits[0].score).toBeCloseTo(1.0, 6);
  });

  it('解析出的 field:value 过滤不参与评分（仅 request.filters 参与）—— 锁定源码现状', async () => {
    buildApi([makeEntry('e1', { level: 'info', message: 'connection ok' })]);
    const r = await search('connection level:error');
    // level:error 解析出的过滤未参与打分 → 分数不被 0.5 折半
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it.each([
    { level: 'error' as const },
    { level: 'fatal' as const },
  ])('level=$level → 1.5 加成', async ({ level }) => {
    buildApi([makeEntry('e1', { level, message: 'connection ok' })]);
    const r = await search('connection');
    expect(r.hits[0].score).toBeCloseTo(2.0 * 1.5, 6);
  });

  it.each([
    { level: 'info' as const },
    { level: 'warn' as const },
  ])('level=$level 不触发加成', async ({ level }) => {
    buildApi([makeEntry('e1', { level, message: 'connection ok' })]);
    const r = await search('connection');
    expect(r.hits[0].score).toBeCloseTo(2.0, 6);
  });

  it('越新的日志分数越高（recency 加成）', async () => {
    buildApi([
      makeEntry('old', { timestamp: new Date(NOW.getTime() - 12 * 3600_000), message: 'connection ok' }),
      makeEntry('new', { timestamp: new Date(NOW), message: 'connection ok' }),
    ]);
    const r = await search('connection');
    const byId = Object.fromEntries(r.hits.map((h) => [h.entry.id, h.score]));
    expect(byId.new!).toBeGreaterThan(byId.old!);
    expect(byId.old!).toBeCloseTo(2.0 * (1 - 12 / 24), 6);
  });

  it('超过 24h 的旧日志 recency 因子下限为 0.5 —— 锁定源码现状', async () => {
    buildApi([makeEntry('old', { timestamp: new Date(NOW.getTime() - 72 * 3600_000), message: 'connection ok' })]);
    const r = await search('connection');
    expect(r.hits[0].score).toBeCloseTo(2.0 * 0.5, 6);
  });

  it('无显式 sort 时按 score 降序排列', async () => {
    buildApi([
      makeEntry('low', { level: 'info', message: 'connection ok' }),
      makeEntry('high', { level: 'error', message: 'connection ok' }),
    ]);
    const r = await search('connection');
    expect(r.hits[0].entry.id).toBe('high');
    expect(r.hits[1].entry.id).toBe('low');
  });

  it('有显式 sort 时不按 score 重排（保持存储层顺序）', async () => {
    buildApi([
      makeEntry('low', { level: 'info', message: 'connection ok' }),
      makeEntry('high', { level: 'error', message: 'connection ok' }),
    ]);
    const r = await search('connection', { sort: [{ field: 'timestamp', order: 'asc' }] });
    expect(r.hits.map((h) => h.entry.id)).toEqual(['low', 'high']);
  });
});

// ============================================================
// 4. 事件派发
// ============================================================
describe('T873 — 事件派发', () => {
  it('addEventListener 注册的监听器在搜索完成后被调用', async () => {
    buildApi([makeEntry('e1')], {}, { total: 3, took: 11 });
    const events: LogEvent[] = [];
    api.addEventListener((e) => { events.push(e); });
    await search('x');
    expect(events).toHaveLength(1);
  });

  it('事件形状为 { type:"query_executed", took, hits }', async () => {
    buildApi([makeEntry('e1')], {}, { total: 3, took: 11 });
    const events: LogEvent[] = [];
    api.addEventListener((e) => { events.push(e); });
    await search('x');
    expect(events[0]).toEqual({ type: 'query_executed', took: 11, hits: 3 });
  });

  it('多个监听器都会被调用（顺序保持注册顺序）', async () => {
    buildApi([makeEntry('e1')]);
    const order: number[] = [];
    api.addEventListener(async () => { order.push(1); });
    api.addEventListener(async () => { order.push(2); });
    await search('x');
    expect(order).toEqual([1, 2]);
  });

  it('removeEventListener 之后不再收到事件', async () => {
    buildApi([makeEntry('e1')]);
    const seen: LogEvent[] = [];
    const listener = (e: LogEvent) => { seen.push(e); };
    api.addEventListener(listener);
    api.removeEventListener(listener);
    await search('x');
    expect(seen).toHaveLength(0);
  });

  it('移除不存在的监听器不抛错', async () => {
    buildApi([makeEntry('e1')]);
    expect(() => api.removeEventListener(() => {})).not.toThrow();
  });

  it('监听器抛错不影响搜索结果（错误被捕获并 console.error）', async () => {
    buildApi([makeEntry('e1')]);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.addEventListener(() => { throw new Error('listener boom'); });
    const r = await search('x');
    expect(r.hits).toHaveLength(1);
    expect(spy).toHaveBeenCalled();
  });

  it('异步监听器会被 await', async () => {
    buildApi([makeEntry('e1')]);
    let done = false;
    api.addEventListener(async () => { await Promise.resolve(); done = true; });
    await search('x');
    expect(done).toBe(true);
  });

  it("api.on('query_executed') 永不被触发 —— 锁定源码现状（源码从不调用 this.emit）", async () => {
    buildApi([makeEntry('e1')]);
    const spy = vi.fn();
    api.on('query_executed', spy);
    await search('x');
    expect(spy).not.toHaveBeenCalled();
  });

  it("api.on 真实可用（手动 api.emit 能被监听到）—— 证明 EventEmitter 未被桩", async () => {
    buildApi([makeEntry('e1')]);
    const spy = vi.fn();
    api.on('probe_event', spy);
    api.emit('probe_event', { ok: true });
    expect(spy).toHaveBeenCalledWith({ ok: true });
  });

  it('每次搜索各派发一次事件', async () => {
    buildApi([makeEntry('e1')]);
    const spy = vi.fn();
    api.addEventListener(spy);
    await search('x');
    await search('y');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('suggest / explain / validate 不派发 query_executed 事件', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const spy = vi.fn();
    api.addEventListener(spy);
    await api.suggest('conn', 'message');
    await api.explain({ query: 'connection', timeRange: DAY } as never, 'e1');
    await api.validate('level:error');
    expect(spy).not.toHaveBeenCalled();
  });
});

// ============================================================
// 5. 缓存
// ============================================================
describe('T873 — 缓存行为', () => {
  it('cacheEnabled=false 时不缓存（两次查询都打到存储层）', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: false });
    await search('x');
    await search('x');
    expect(calls).toHaveLength(2);
  });

  it('cacheEnabled=true 时相同请求命中缓存（不再调用存储层）', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true });
    await search('x');
    await search('x');
    expect(calls).toHaveLength(1);
  });

  it('缓存命中返回同样的 hits 与 total', async () => {
    buildApi([makeEntry('e1'), makeEntry('e2')], { cacheEnabled: true }, { total: 2 });
    const a = await search('x');
    const b = await search('x');
    expect(b.hits.map((h) => h.entry.id)).toEqual(a.hits.map((h) => h.entry.id));
    expect(b.total).toBe(a.total);
  });

  it('缓存命中时 took 被改写为 0（而非原始 took）—— 锁定源码现状', async () => {
    buildApi([makeEntry('e1')], { cacheEnabled: true }, { took: 12 });
    const a = await search('x');
    const b = await search('x');
    expect(a.took).toBe(12);
    expect(b.took).toBe(0);
  });

  it('TTL 未过期时仍命中缓存', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true, cacheTTL: 300 });
    await search('x');
    vi.advanceTimersByTime(299_000);
    await search('x');
    expect(calls).toHaveLength(1);
  });

  it('TTL 过期后重新查询存储层', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true, cacheTTL: 300 });
    await search('x');
    vi.advanceTimersByTime(301_000);
    await search('x');
    expect(calls).toHaveLength(2);
  });

  it('不同 query 使用不同缓存键', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true });
    await search('a');
    await search('b');
    expect(calls).toHaveLength(2);
  });

  it('不同 filters 使用不同缓存键', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true });
    await search('x', { filters: [{ field: 'level', operator: 'eq', value: 'info' }] });
    await search('x', { filters: [{ field: 'level', operator: 'eq', value: 'error' }] });
    expect(calls).toHaveLength(2);
  });

  it('clearCache 后重新查询存储层', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true });
    await search('x');
    api.clearCache();
    await search('x');
    expect(calls).toHaveLength(2);
  });

  it('stop() 会清空缓存', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true });
    await search('x');
    api.stop();
    await search('x');
    expect(calls).toHaveLength(2);
  });
});

// ============================================================
// 6. suggest
// ============================================================
describe('T873 — suggest 建议', () => {
  it('返回 text / offset / length 字段', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await api.suggest('conn', 'message');
    expect(r.text).toBe('conn');
    expect(r.offset).toBe(0);
    expect(r.length).toBe(4);
  });

  it('options 只包含以输入为前缀的字段值', async () => {
    buildApi([
      makeEntry('e1', { message: 'connection ok' }),
      makeEntry('e2', { message: 'timeout error' }),
    ]);
    const r = await api.suggest('conn', 'message');
    expect(r.options.map((o) => o.text)).toEqual(['connection ok']);
  });

  it('前缀匹配大小写不敏感', async () => {
    buildApi([makeEntry('e1', { message: 'Connection OK' })]);
    const r = await api.suggest('conn', 'message');
    expect(r.options.map((o) => o.text)).toEqual(['Connection OK']);
  });

  it('无匹配前缀时 options 为空数组', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await api.suggest('zzz', 'message');
    expect(r.options).toEqual([]);
  });

  it('frequency 为该值出现次数（相同文本计数）', async () => {
    buildApi([
      makeEntry('e1', { message: 'connection ok' }),
      makeEntry('e2', { message: 'connection ok' }),
      makeEntry('e3', { message: 'other' }),
    ]);
    const r = await api.suggest('conn', 'message');
    expect(r.options[0].frequency).toBe(2);
  });

  it('score = frequency / total', async () => {
    buildApi([
      makeEntry('e1', { message: 'connection ok' }),
      makeEntry('e2', { message: 'connection ok' }),
      makeEntry('e3', { message: 'other' }),
    ], {}, { total: 3 });
    const r = await api.suggest('conn', 'message');
    expect(r.options[0].score).toBeCloseTo(2 / 3, 6);
  });

  it('不同文本各自计数为 1（不去重合并）—— 锁定源码现状', async () => {
    buildApi([
      makeEntry('e1', { message: 'connection ok' }),
      makeEntry('e2', { message: 'connection again' }),
    ], {}, { total: 2 });
    const r = await api.suggest('conn', 'message');
    expect(r.options.map((o) => o.frequency)).toEqual([1, 1]);
  });

  it('查询走近 24h 窗口且 limit=1000', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await api.suggest('a', 'message');
    expect(calls[0].pagination).toEqual({ offset: 0, limit: 1000 });
    expect(calls[0].timeRange.start).toEqual(new Date(NOW.getTime() - 24 * 3600_000));
    expect(calls[0].timeRange.end).toEqual(NOW);
  });

  it('非字符串字段值被忽略（只取字符串型字段）', async () => {
    buildApi([makeEntry('e1', { metadata: { duration: 12 } })]);
    const r = await api.suggest('1', 'metadata.duration');
    expect(r.options).toEqual([]);
  });

  it('最多返回 5 条建议', async () => {
    const entries = Array.from({ length: 8 }, (_, i) => makeEntry(`e${i}`, { message: `conn${i}` }));
    buildApi(entries, {}, { total: 8 });
    const r = await api.suggest('conn', 'message');
    expect(r.options.length).toBe(5);
  });
});

// ============================================================
// 7. explain
// ============================================================
describe('T873 — explain 解释', () => {
  it('找不到条目 → score 0 / "Document not found" / details 空', async () => {
    buildApi([]);
    const r = await api.explain({ query: 'x', timeRange: DAY } as never, 'missing');
    expect(r.score).toBe(0);
    expect(r.description).toBe('Document not found');
    expect(r.details).toEqual([]);
  });

  it('按 id 等值查询存储层', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await api.explain({ query: 'x', timeRange: DAY } as never, 'e1');
    expect(calls[0].filters).toEqual([{ field: 'id', operator: 'eq', value: 'e1' }]);
  });

  it('explain 的存储查询不带 textQuery', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await api.explain({ query: 'connection', timeRange: DAY } as never, 'e1');
    expect(calls[0].textQuery).toBeUndefined();
  });

  it('文本命中 → details 含文本分，总分为文本分', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await api.explain({ query: 'connection', timeRange: DAY } as never, 'e1');
    expect(r.score).toBeCloseTo(2.0, 6);
    expect(r.details).toHaveLength(1);
    expect(r.details[0].description).toBe('Text match for "connection"');
  });

  it('查询串中的过滤 → details 含过滤分', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok', level: 'info' })]);
    const r = await api.explain({ query: 'connection level:info', timeRange: DAY } as never, 'e1');
    expect(r.details).toHaveLength(2);
    expect(r.details[1].description).toBe('Filter match for level');
    expect(r.score).toBeCloseTo(2.0 + 1.0, 6);
  });

  it('过滤不命中 → 过滤分 0.5', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok', level: 'info' })]);
    const r = await api.explain({ query: 'connection level:error', timeRange: DAY } as never, 'e1');
    expect(r.score).toBeCloseTo(2.0 + 0.5, 6);
  });

  it('description 为 "Total score: X.XX" 格式', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await api.explain({ query: 'connection', timeRange: DAY } as never, 'e1');
    expect(r.description).toBe(`Total score: ${r.score.toFixed(2)}`);
  });

  it('request.filters 不参与 explain 评分（仅查询串解析出的过滤参与）—— 锁定源码现状', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok', level: 'info' })]);
    const r = await api.explain(
      { query: 'connection', timeRange: DAY, filters: [{ field: 'level', operator: 'eq', value: 'error' }] } as never,
      'e1'
    );
    expect(r.details).toHaveLength(1);
    expect(r.score).toBeCloseTo(2.0, 6);
  });
});

// ============================================================
// 8. validate
// ============================================================
describe('T873 — validate 校验', () => {
  it('合法查询 → valid true 且无 errors/warnings', async () => {
    buildApi();
    const r = await api.validate('level:error');
    expect(r.valid).toBe(true);
    expect(r.errors).toBeUndefined();
    expect(r.warnings).toBeUndefined();
  });

  it('引号不配对 → errors', async () => {
    buildApi();
    const r = await api.validate('"unclosed');
    expect(r.valid).toBe(false);
    expect(r.errors).toContain('Unbalanced quotes in query');
  });

  it('未知字段 → warnings', async () => {
    buildApi();
    const r = await api.validate('unknownField:1');
    expect(r.valid).toBe(true);
    expect(r.warnings).toContain('Unknown field: unknownField');
  });

  it.each(['level', 'source', 'timestamp', 'message', 'metadata'])(
    '字段 %s 被视为合法（无 Unknown field 警告）',
    async (field) => {
      buildApi();
      const r = await api.validate(`${field}:x`);
      expect(r.warnings ?? []).not.toContain(`Unknown field: ${field}`);
    }
  );

  it('过滤超过 10 个 → 性能警告', async () => {
    buildApi();
    const q = Array.from({ length: 11 }, (_, i) => `f${i}:${i}`).join(' ');
    const r = await api.validate(q);
    expect(r.warnings).toContain('Too many filters may impact performance');
  });

  it('过滤恰好 10 个 → 不产生性能警告', async () => {
    buildApi();
    const q = Array.from({ length: 10 }, (_, i) => `f${i}:${i}`).join(' ');
    const r = await api.validate(q);
    expect(r.warnings ?? []).not.toContain('Too many filters may impact performance');
  });

  it('检索词短于 3 字符 → 警告', async () => {
    buildApi();
    const r = await api.validate('ab');
    expect(r.warnings).toContain('Short search terms may return too many results');
  });

  it('检索词长度 ≥3 → 无短词警告', async () => {
    buildApi();
    const r = await api.validate('abc');
    expect(r.warnings ?? []).not.toContain('Short search terms may return too many results');
  });

  it('同时存在错误与警告时两者都返回', async () => {
    buildApi();
    const r = await api.validate('unknownField:1 "unclosed');
    expect(r.valid).toBe(false);
    expect(r.errors).toContain('Unbalanced quotes in query');
    expect(r.warnings).toContain('Unknown field: unknownField');
  });
});

// ============================================================
// 9. 生命周期与错误传播
// ============================================================
describe('T873 — 生命周期与错误传播', () => {
  it('存储层抛错时 search 的 Promise 拒绝（错误向上传播）', async () => {
    buildApi([], {}, { error: new Error('storage down') });
    await expect(search('x')).rejects.toThrow('storage down');
  });

  it('存储层抛错时不派发 query_executed 事件', async () => {
    buildApi([], {}, { error: new Error('storage down') });
    const spy = vi.fn();
    api.addEventListener(spy);
    await expect(search('x')).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it('存储层抛错时 suggest 也拒绝', async () => {
    buildApi([], {}, { error: new Error('storage down') });
    await expect(api.suggest('a', 'message')).rejects.toThrow('storage down');
  });

  it('存储层抛错时 explain 也拒绝', async () => {
    buildApi([], {}, { error: new Error('storage down') });
    await expect(api.explain({ query: 'x', timeRange: DAY } as never, 'e1')).rejects.toThrow('storage down');
  });

  it('validate 不触碰存储层（纯本地解析）', async () => {
    const { calls } = buildApi();
    await api.validate('level:error');
    expect(calls).toHaveLength(0);
  });

  it('cacheEnabled=true 时构造出清理定时器', async () => {
    buildApi([makeEntry('e1')], { cacheEnabled: true });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('stop() 后清理定时器被清除', async () => {
    buildApi([makeEntry('e1')], { cacheEnabled: true });
    api.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cacheEnabled=false 时不创建清理定时器', async () => {
    buildApi([makeEntry('e1')], { cacheEnabled: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('定时器推进 60s 触发缓存清理不影响后续查询', async () => {
    const { calls } = buildApi([makeEntry('e1')], { cacheEnabled: true, cacheTTL: 300 });
    await search('x');
    vi.advanceTimersByTime(60_000);
    await search('x');
    expect(calls).toHaveLength(1);
  });

  it('highlight.enabled=true 时给 hit 附加 highlight 对象，但因源码传入空搜索词而恒为空对象 —— 锁定源码现状（高亮功能实际不生效）', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await search('connection', { highlight: { enabled: true, fields: ['message'] } });
    expect(r.hits[0].highlight).toEqual({});
  });

  it('highlight.enabled=false 时不附加 highlight', async () => {
    buildApi([makeEntry('e1', { message: 'connection ok' })]);
    const r = await search('connection', { highlight: { enabled: false, fields: ['message'] } });
    expect(r.hits[0].highlight).toBeUndefined();
  });

  it('highlight 字段非字符串时不产生高亮项', async () => {
    buildApi([makeEntry('e1', { metadata: { duration: 5 } })]);
    const r = await search('x', { highlight: { enabled: true, fields: ['metadata.duration'] } });
    expect(r.hits[0].highlight).toEqual({});
  });

  it('搜索结果 entry 与存储层条目一一对应（同一对象引用）', async () => {
    const e = makeEntry('e1');
    buildApi([e]);
    const r = await search('connection');
    expect(r.hits[0].entry).toBe(e);
  });

  it('空查询串 → textQuery 为空串且仍会查询存储层', async () => {
    const { calls } = buildApi([makeEntry('e1')]);
    await search('');
    expect(calls).toHaveLength(1);
    expect(calls[0].textQuery).toBe('');
  });
});
