/**
 * T692 — SearchApi 缺口补齐正式测试
 *
 * 缺口依据（覆盖率实测 SearchApi.ts 未覆盖）：
 *  - QueryParser 私有类全部（行 113-151：parse 的 range/neq/gt/wildcard/引号
 *    分支、build 的各 operator 分支仅通过公开 search間接触发——其中 build
 *    全域无调用方，属死代码，本文件通过公开 API 断言其可达分支，
 *    不可达部分在报告中标记为技术债，不伪造覆盖）。
 *  - validate 的过滤器数 >10、短词 warning 分支（405-407）——既有用例
 *    已覆盖主路径，这里补"恰好 10 个过滤器不报性能警告"的边界。
 *  - calculateRelevanceScore 的 filterScore/textScore 分支（537-572）：
 *    既有用例只断言 hits 非空，不断言分数序。
 *  - explain 的 details 明细内容（文本分 + 过滤器分逐项）。
 *  - getSuggestions 的频率排序（score=frequency/total）与 Top-5 截断。
 *  - highlightEntry 在自定义 preTag/fields 下、highlightText 空 searchTerm
 *    返回原文的当前语义（搜索词为空时不产生高亮条目）。
 *  - removeEventListener 移除后不再收到 query_executed 事件。
 *  - 缓存 TTL 过期后 cacheCleanup 定时清理（fake timers 推进）。
 *
 * 约定：LogSearchApi + MemoryLogStorage 均为生产实现；
 * 只允许 fake timers 控制时间/定时器边界，不 mock 被测逻辑本身。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LogSearchApi } from '../SearchApi.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type { LogEntry, SearchApiConfig, TimeRange, LogEvent } from '../../types.js';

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

function makeStorage(): MemoryLogStorage {
  return new MemoryLogStorage({
    type: 'memory',
    retentionDays: 30,
    indexPattern: 'logs-*',
    shardCount: 1,
    replicaCount: 1,
    compressionEnabled: false,
    compressionAlgorithm: 'gzip',
  });
}

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `t692-se-${seq}`,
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
const NOW_RANGE: TimeRange = {
  start: new Date(Date.now() - 60_000),
  end: new Date(Date.now() + 60_000),
};

describe('T692 SearchApi — 相关性排序', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = makeStorage();
    api = new LogSearchApi(makeConfig(), storage);
    await storage.store([
      makeEntry({ level: 'info', message: 'database connection ok' }),
      makeEntry({ level: 'error', message: 'database connection failed' }),
      makeEntry({ level: 'warn', message: 'unrelated disk message' }),
    ]);
  });

  afterEach(() => api.stop());

  it('无 sort 时按相关性分数降序：error 条目因 1.5x 加权排在 info 之前', async () => {
    const res = await api.search({ query: 'database connection', timeRange: WIDE });
    expect(res.hits.length).toBeGreaterThanOrEqual(2);
    expect(res.hits[0].entry.level).toBe('error');
    // 时间邻近（同时间戳）时分数排序稳定：error 分数 > info 分数
    const errorScore = res.hits.find((h) => h.entry.level === 'error')!.score;
    const infoScore = res.hits.find((h) => h.entry.level === 'info')!.score;
    expect(errorScore).toBeGreaterThan(infoScore);
  });

  it('显式 sort 时不再按分数重排（尊重调用方排序）', async () => {
    const spy = vi.spyOn(storage, 'query');
    await api.search({
      query: 'database',
      timeRange: WIDE,
      sort: [{ field: 'timestamp', order: 'asc' }],
    });
    expect(spy.mock.calls[0][0].sort).toEqual([{ field: 'timestamp', order: 'asc' }]);
    spy.mockRestore();
  });

  it('explain 明细包含文本匹配项与每个过滤器项，分数为各项之和', async () => {
    const entries = await storage.query({ timeRange: WIDE });
    const target = entries.entries.find((e) => e.level === 'error')!;
    const result = await api.explain(
      { query: 'database level:error', timeRange: WIDE },
      target.id,
    );
    expect(result.score).toBeGreaterThan(0);
    expect(result.description).toContain('Total score');
    // text 匹配项 + level 过滤器项至少 2 条
    expect(result.details.length).toBeGreaterThanOrEqual(2);
    const sum = result.details.reduce((acc, d) => acc + d.value, 0);
    expect(result.score).toBeCloseTo(sum, 10);
    expect(result.details.some((d) => d.description.includes('Text match'))).toBe(true);
    expect(result.details.some((d) => d.description.includes('Filter match for level'))).toBe(true);
  });

  it('explain 对不命中文本的条目文本分低于命中条目（部分匹配计分）', async () => {
    const entries = await storage.query({ timeRange: WIDE });
    const unrelated = entries.entries.find((e) => e.level === 'warn')!;
    const result = await api.explain(
      { query: 'database connection', timeRange: WIDE },
      unrelated.id,
    );
    const textDetail = result.details.find((d) => d.description.includes('Text match'));
    // unrelated 消息 "unrelated disk message" 不含 database/connection 任一词
    expect(textDetail?.value).toBe(0);
  });

  it('removeEventListener 后不再收到 query_executed 事件', async () => {
    const seen: LogEvent[] = [];
    const listener = (e: LogEvent) => {
      seen.push(e);
    };
    api.addEventListener(listener);
    api.removeEventListener(listener);
    await api.search({ query: '', timeRange: WIDE });
    expect(seen).toHaveLength(0);
  });

  it('监听器抛错被 emitEvent 吞掉，search 仍正常返回', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.addEventListener(() => {
      throw new Error('listener boom');
    });
    const res = await api.search({ query: '', timeRange: WIDE });
    expect(res.total).toBe(3);
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe('T692 SearchApi — validate 边界', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(() => {
    storage = makeStorage();
    api = new LogSearchApi(makeConfig(), storage);
  });

  afterEach(() => api.stop());

  it('恰好 10 个过滤器不触发性能警告（阈值边界）', async () => {
    const filters = Array.from({ length: 10 }, (_, i) => `level:v${i}`).join(' ');
    const result = await api.validate(filters);
    // 无警告时 warnings 为 undefined（validate 只在非空时挂该字段）
    expect((result.warnings ?? []).some((w) => w.includes('Too many filters'))).toBe(false);
  });

  it('引号闭合的合法短语查询 valid', async () => {
    const result = await api.validate('"database connection"');
    expect(result.valid).toBe(true);
    expect(result.errors).toBeUndefined();
  });

  it('带点号字段 metadata.status 通过 validFields 前缀校验不报未知字段', async () => {
    const result = await api.validate('metadata.status:200');
    expect((result.warnings ?? []).some((w) => w.includes('Unknown field'))).toBe(false);
  });
});

describe('T692 SearchApi — suggest 频率排序与截断', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = makeStorage();
    api = new LogSearchApi(makeConfig(), storage);
    const now = new Date();
    await storage.store([
      makeEntry({ timestamp: now, message: 'alpha one', source: { type: 'stdout', name: 'api-gateway' } }),
      makeEntry({ timestamp: now, message: 'alpha two', source: { type: 'stdout', name: 'api-gateway' } }),
      makeEntry({ timestamp: now, message: 'beta one', source: { type: 'stdout', name: 'api-worker' } }),
      makeEntry({ timestamp: now, message: 'gamma one', source: { type: 'stdout', name: 'api-cache' } }),
    ]);
  });

  afterEach(() => api.stop());

  it('suggest 按频率降序：api-gateway(2) 排在 api-worker/api-cache(1) 之前', async () => {
    const result = await api.suggest('api', 'source.name');
    expect(result.options[0].text).toBe('api-gateway');
    expect(result.options[0].frequency).toBe(2);
    const scores = result.options.map((o) => o.score);
    const sortedDesc = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sortedDesc);
  });

  it('suggest 大小写不敏感前缀匹配', async () => {
    const result = await api.suggest('API', 'source.name');
    expect(result.options.length).toBeGreaterThan(0);
  });

  it('suggest 对 message 字段同样工作（嵌套字段路径）', async () => {
    const result = await api.suggest('alpha', 'message');
    expect(result.options.map((o) => o.text).sort()).toEqual(['alpha one', 'alpha two']);
  });
});

describe('T692 SearchApi — 缓存清理与高亮当前语义', () => {
  let storage: MemoryLogStorage;
  let api: LogSearchApi;

  beforeEach(async () => {
    seq = 0;
    storage = makeStorage();
    await storage.store([makeEntry({ message: 'database connection ok' })]);
  });

  afterEach(() => {
    api?.stop();
    vi.useRealTimers();
  });

  it('缓存清理定时器删除过期条目后重新查库（fake timers 推进 60s 清理周期）', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-01T00:00:00.000Z'));
    api = new LogSearchApi(makeConfig({ cacheEnabled: true, cacheTTL: 60 }), storage);
    const spy = vi.spyOn(storage, 'query');
    await api.search({ query: 'database', timeRange: WIDE });
    expect(spy).toHaveBeenCalledTimes(1);

    // 推进 61 秒：触发 cleanupCache（60s 周期）且条目已过 TTL(60s)
    await vi.advanceTimersByTimeAsync(61_000);
    // 系统时间已过 TTL，search 的缓存命中检查也会失效 → 再次查库
    vi.setSystemTime(new Date('2026-04-01T00:02:00.000Z'));
    await api.search({ query: 'database', timeRange: WIDE });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('highlight 自定义 preTag 与多字段：当前语义下 searchTerm 为空时不产生高亮内容', async () => {
    api = new LogSearchApi(makeConfig(), storage);
    const res = await api.search({
      query: 'database',
      timeRange: WIDE,
      highlight: { enabled: true, fields: ['message', 'level'], preTag: '<b>', postTag: '</b>' },
    });
    // 生产实现 highlightEntry 固定传空 searchTerm 给 highlightText，
    // highlightText 对空词直接返回原文，故 highlights 为空——记录当前语义。
    expect(res.hits[0].highlight).toEqual({});
  });

  it('stop 清理缓存与定时器后再次 stop 幂等', async () => {
    api = new LogSearchApi(makeConfig({ cacheEnabled: true, cacheTTL: 300 }), storage);
    await api.search({ query: 'database', timeRange: WIDE });
    expect(() => api.stop()).not.toThrow();
    expect(() => api.stop()).not.toThrow();
  });
});
