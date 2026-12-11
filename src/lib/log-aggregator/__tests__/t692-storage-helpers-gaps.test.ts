/**
 * T692（第二批）— helpers 时间范围 / storage 异常路径与排序投影 / File flush 定时器
 *
 * 缺口依据（覆盖率实测残留）：
 *  - helpers.ts [53,54]：ISO 范围与单日解析分支。
 *  - LogStorage.ts [132]：store() 逐条 try/catch 的异常路径（errors 数组）。
 *  - [724,743]：matchFilter 对非字符串值走 regex/wildcard 返回 false。
 *  - [811]：applySort 的字符串/数值比较分支；[872,883]：projectFields 嵌套投影。
 *  - [982,989]：calculateAggregation 的 percentile/cardinality 分支。
 *  - [1014]：FileLogStorage.initialize 的 60s flush 定时器回调。
 *
 * 约定：全部生产实现；只用 fake timers 控制时间边界，fs 用真实临时目录。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseTimeRange, formatTimeRange } from '../utils/helpers.js';
import { MemoryLogStorage, FileLogStorage } from '../storage/LogStorage.js';
import type { LogEntry, LogStorageConfig, TimeRange } from '../types.js';

function makeStorageConfig(overrides: Partial<LogStorageConfig> = {}): LogStorageConfig {
  return {
    type: 'memory',
    retentionDays: 7,
    indexPattern: 'logs-*',
    shardCount: 1,
    replicaCount: 1,
    compressionEnabled: false,
    compressionAlgorithm: 'gzip',
    ...overrides,
  };
}

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `t692b-${seq}`,
    timestamp: new Date('2026-04-01T10:00:00.000Z'),
    level: 'info',
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

const RANGE: TimeRange = {
  start: new Date('2026-03-31T00:00:00.000Z'),
  end: new Date('2026-04-02T00:00:00.000Z'),
};

// ---------------------------------------------------------------------------
// helpers.parseTimeRange — ISO 范围与单日
// ---------------------------------------------------------------------------

describe('T692 parseTimeRange — ISO 范围/单日', () => {
  it("ISO 范围用 '/' 分隔解析为 [start, end]（' - ' 分隔不被识别，见 round-trip 用例）", () => {
    const range = parseTimeRange('2026-04-01T00:00:00.000Z/2026-04-02T23:59:59.999Z');
    expect(range.start.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-04-02T23:59:59.999Z');
  });

  it('formatTimeRange 输出与 parseTimeRange 不可直接 round-trip（当前语义）', () => {
    const formatted = formatTimeRange({
      start: new Date('2026-04-01T10:00:00.000Z'),
      end: new Date('2026-04-01T12:00:00.000Z'),
    });
    // format 用 ' - ' 分隔且空格代替 T；parse 只认 '/' 分隔
    expect(formatted).toContain(' - ');
    expect(() => parseTimeRange(formatted)).toThrow('Invalid time range');
  });

  it('单日字符串扩展为当天 00:00:00.000 – 23:59:59.999（本地时区）', () => {
    const range = parseTimeRange('2026-04-01');
    expect(range.start.getFullYear()).toBe(2026);
    expect(range.start.getMonth()).toBe(3);
    expect(range.start.getDate()).toBe(1);
    expect(range.start.getHours()).toBe(0);
    expect(range.end.getHours()).toBe(23);
    expect(range.end.getMinutes()).toBe(59);
  });

  it("'last 1 week' 回退 7 天（相对范围真实时钟版）", () => {
    const before = Date.now();
    const range = parseTimeRange('last 1 week');
    const after = Date.now();
    expect(range.end.getTime()).toBeGreaterThanOrEqual(before);
    expect(range.end.getTime()).toBeLessThanOrEqual(after);
    expect(range.end.getTime() - range.start.getTime()).toBe(7 * 24 * 3600 * 1000);
  });
});

// ---------------------------------------------------------------------------
// MemoryLogStorage — store 异常路径 / 过滤器非字符串 / 排序 / 投影 / 聚合
// ---------------------------------------------------------------------------

describe('T692 MemoryLogStorage — 异常与查询分支', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('store 中单条损坏条目进入 errors 且 success=false，其余条目正常落库', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    const circular: Record<string, unknown> = {};
    circular.self = circular; // JSON.stringify 抛 TypeError → 走 catch 分支
    const broken = makeEntry({ message: 'broken', metadata: circular as LogEntry['metadata'] });

    const result = await storage.store([
      broken,
      makeEntry({ message: 'good one' }),
    ]);
    expect(result.success).toBe(false);
    expect(result.stored).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.errors).toBeDefined();
    expect(result.errors![0]).toContain('Failed to store entry');
    expect(storage.getStats().totalEntries).toBe(1);
  });

  it('regex/wildcard 对非字符串字段值返回 false（数值字段不命中）', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    await storage.store([makeEntry({ message: 'sized', metadata: { size: 42 } })]);

    const regexResult = await storage.query({
      timeRange: RANGE,
      filters: [{ field: 'metadata.size', operator: 'regex', value: '.*' }],
    });
    expect(regexResult.total).toBe(0);

    const wildcardResult = await storage.query({
      timeRange: RANGE,
      filters: [{ field: 'metadata.size', operator: 'wildcard', value: '*' }],
    });
    expect(wildcardResult.total).toBe(0);
  });

  it('applySort 数值字段升序/降序', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    await storage.store([
      makeEntry({ message: 's30', metadata: { size: 30 } }),
      makeEntry({ message: 's10', metadata: { size: 10 } }),
      makeEntry({ message: 's20', metadata: { size: 20 } }),
    ]);
    const asc = await storage.query({
      timeRange: RANGE,
      sort: [{ field: 'metadata.size', order: 'asc' }],
    });
    expect(asc.entries.map((e) => e.message)).toEqual(['s10', 's20', 's30']);

    const desc = await storage.query({
      timeRange: RANGE,
      sort: [{ field: 'metadata.size', order: 'desc' }],
    });
    expect(desc.entries.map((e) => e.message)).toEqual(['s30', 's20', 's10']);
  });

  it('applySort 字符串字段排序', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    await storage.store([
      makeEntry({ message: 'banana' }),
      makeEntry({ message: 'apple' }),
      makeEntry({ message: 'cherry' }),
    ]);
    const result = await storage.query({
      timeRange: RANGE,
      sort: [{ field: 'message', order: 'asc' }],
    });
    expect(result.entries.map((e) => e.message)).toEqual(['apple', 'banana', 'cherry']);
  });

  it('fields 投影：嵌套路径重建为嵌套对象', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    await storage.store([makeEntry({ message: 'proj', metadata: { size: 99, other: 'x' } })]);
    const result = await storage.query({
      timeRange: RANGE,
      fields: ['message', 'metadata.size'],
    });
    expect(result.total).toBe(1);
    const projected = result.entries[0] as unknown as {
      id: string;
      message?: string;
      metadata?: { size?: number; other?: string };
    };
    expect(projected.message).toBe('proj');
    expect(projected.metadata?.size).toBe(99);
    expect(projected.metadata?.other).toBeUndefined();
  });

  it('aggregate percentile 与 count/sum', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig());
    await storage.store([
      makeEntry({ message: 'p', metadata: { size: 10 } }),
      makeEntry({ message: 'p', metadata: { size: 20 } }),
      makeEntry({ message: 'p', metadata: { size: 30 } }),
    ]);
    const result = await storage.aggregate({
      timeRange: RANGE,
      groupBy: [],
      aggregations: [
        { type: 'percentile', field: 'metadata.size', name: 'p50', percentile: 50 },
        { type: 'count', field: 'metadata.size', name: 'cnt' },
        { type: 'sum', field: 'metadata.size', name: 'totalSize' },
      ],
      granularity: 'hour',
    });
    // percentile50：ceil(0.5*3)-1 = 1 → 排序后 [10,20,30][1] = 20
    expect(result.buckets[0].values.p50).toBe(20);
    expect(result.buckets[0].values.cnt).toBe(3);
    expect(result.buckets[0].values.totalSize).toBe(60);
  });

  it('retentionDays=0 时构造回退为 7 天（|| 7 语义）：3 天前条目不被 cleanup 删除', async () => {
    const storage = new MemoryLogStorage(makeStorageConfig({ retentionDays: 0 }));
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await storage.store([makeEntry({ timestamp: threeDaysAgo, message: 'three days old' })]);
    // 若 0 被当真值：cutoff=now，条目会被删；回退 7 天则保留
    expect(await storage.cleanup()).toBe(0);
    expect(storage.getStats().totalEntries).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// FileLogStorage — 60s flush 定时器真实落盘
// ---------------------------------------------------------------------------

describe('T692 FileLogStorage — flush 定时器', () => {
  let dir: string;

  beforeEach(async () => {
    seq = 0;
    dir = await mkdtemp(join(tmpdir(), 't692b-fstorage-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  it('initialize 后 60 秒定时器自动 flush 到磁盘（无需 stop）', async () => {
    vi.useFakeTimers();
    const storage = new FileLogStorage(makeStorageConfig({ warmStoragePath: dir }));
    await storage.initialize();
    await storage.store([makeEntry({ message: 'timer flushed' })]);

    // 定时器回调里是真实 fs 写；推进 60s 并等微任务/IO 完成
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();

    // 文件系统是真实的，给一次真实事件循环让 writeFile 完成
    await vi.waitFor(() => expect(true).toBe(true));
    const files = await readdir(dir);
    expect(files.length).toBeGreaterThan(0);

    await storage.stop();
  });
});
