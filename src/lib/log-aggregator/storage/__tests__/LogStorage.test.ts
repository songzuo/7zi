/**
 * LogStorage 子域单元测试（T528）
 *
 * 覆盖：MemoryLogStorage 的写入 / 读取 / 过滤 / 分页 / 排序 / 全文检索 /
 *       聚合 / 删除 / 索引 / 容量与保留期清理 / 备份恢复 / 优化；
 *       FileLogStorage 的落盘与工厂降级路径。
 *
 * 约定：全部引用生产实现；只 mock 外部边界（文件系统 IO）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { MemoryLogStorage, FileLogStorage, LogStorageFactory } from '../LogStorage.js';
import type { LogEntry, LogStorageConfig, TimeRange } from '../../types.js';

function makeConfig(overrides: Partial<LogStorageConfig> = {}): LogStorageConfig {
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
    id: `entry-${seq}`,
    timestamp: new Date('2026-01-01T10:00:00.000Z'),
    level: 'info',
    message: `message number ${seq}`,
    source: { type: 'stdout', name: 'svc-a' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

function range(start: string, end: string): TimeRange {
  return { start: new Date(start), end: new Date(end) };
}

const WIDE = range('2026-01-01T00:00:00.000Z', '2026-01-01T23:59:59.999Z');

describe('LogStorage — 写入与统计', () => {
  let storage: MemoryLogStorage;

  beforeEach(() => {
    seq = 0;
    storage = new MemoryLogStorage(makeConfig());
  });

  it('store 返回 stored 计数与 id 列表（正常路径）', async () => {
    const a = makeEntry();
    const b = makeEntry();
    const result = await storage.store([a, b]);
    expect(result.success).toBe(true);
    expect(result.stored).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.ids).toEqual([a.id, b.id]);
    expect(result.errors).toBeUndefined();
  });

  it('getStats 反映条目数与分区数（边界：空存储）', async () => {
    const empty = storage.getStats();
    expect(empty.totalEntries).toBe(0);
    expect(empty.totalSize).toBe(0);
    expect(empty.avgEntrySize).toBe(0);
    expect(empty.oldestEntry).toBeUndefined();

    await storage.store([makeEntry()]);
    const stats = storage.getStats();
    expect(stats.totalEntries).toBe(1);
    expect(stats.totalSize).toBeGreaterThan(0);
    expect(stats.indexCount).toBe(1);
    expect(stats.oldestEntry).toBeInstanceOf(Date);
    expect(stats.newestEntry).toBeInstanceOf(Date);
  });

  it('store 触发 log_stored 事件', async () => {
    const events: unknown[] = [];
    storage.addEventListener((e) => {
      events.push(e);
    });
    await storage.store([makeEntry()]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'log_stored', count: 1 });
  });

  it('removeEventListener 后不再收到事件', async () => {
    const listener = vi.fn();
    storage.addEventListener(listener);
    await storage.store([makeEntry()]);
    expect(listener).toHaveBeenCalledTimes(1);
    storage.removeEventListener(listener);
    await storage.store([makeEntry()]);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('LogStorage — 查询 / 过滤 / 分页 / 排序', () => {
  let storage: MemoryLogStorage;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage(makeConfig());
    await storage.store([
      makeEntry({ level: 'info', message: 'connection established', source: { type: 'stdout', name: 'api' } }),
      makeEntry({ level: 'error', message: 'connection refused', source: { type: 'stdout', name: 'api' } }),
      makeEntry({ level: 'warn', message: 'slow query detected', source: { type: 'stdout', name: 'db' } }),
      makeEntry({
        level: 'error',
        message: 'timeout expired',
        source: { type: 'stdout', name: 'db' },
        metadata: { duration: 1500, statusCode: 500 },
      }),
    ]);
  });

  it('query 返回全部条目与 total', async () => {
    const result = await storage.query({ timeRange: WIDE });
    expect(result.total).toBe(4);
    expect(result.entries).toHaveLength(4);
    expect(result.took).toBeGreaterThanOrEqual(0);
  });

  it('按 level eq 过滤', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'eq', value: 'error' }],
    });
    expect(result.total).toBe(2);
    expect(result.entries.every((e) => e.level === 'error')).toBe(true);
  });

  it('按 level in 过滤', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'in', value: ['error', 'warn'] }],
    });
    expect(result.total).toBe(3);
  });

  it('按 metadata.duration gte 过滤（嵌套字段）', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'metadata.duration', operator: 'gte', value: 1000 }],
    });
    expect(result.total).toBe(1);
    expect(result.entries[0].metadata.duration).toBe(1500);
  });

  it('supports exists / missing 操作符', async () => {
    const exists = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'metadata.duration', operator: 'exists', value: true }],
    });
    expect(exists.total).toBe(1);

    const missing = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'metadata.duration', operator: 'missing', value: true }],
    });
    expect(missing.total).toBe(3);
  });

  it('supports contains / startswith / endswith / regex / wildcard 字符串操作符', async () => {
    const contains = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'message', operator: 'contains', value: 'connection' }],
    });
    expect(contains.total).toBe(2);

    const startswith = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'message', operator: 'startswith', value: 'slow' }],
    });
    expect(startswith.total).toBe(1);

    const endswith = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'message', operator: 'endswith', value: 'expired' }],
    });
    expect(endswith.total).toBe(1);

    const regex = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'message', operator: 'regex', value: '^(slow|timeout)' }],
    });
    expect(regex.total).toBe(2);

    const wildcard = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'message', operator: 'wildcard', value: '*query*' }],
    });
    expect(wildcard.total).toBe(1);
  });

  it('negate 反向过滤', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'eq', value: 'error', negate: true }],
    });
    expect(result.total).toBe(2);
  });

  it('textQuery 走全文索引命中', async () => {
    const result = await storage.query({ timeRange: WIDE, textQuery: 'timeout' });
    expect(result.total).toBe(1);
    expect(result.entries[0].message).toBe('timeout expired');
  });

  it('textQuery 为 "*" 时不过滤（边界路径）', async () => {
    const result = await storage.query({ timeRange: WIDE, textQuery: '*' });
    expect(result.total).toBe(4);
  });

  it('textQuery 全部是短词时不过滤（边界路径）', async () => {
    const result = await storage.query({ timeRange: WIDE, textQuery: 'ab' });
    expect(result.total).toBe(4);
  });

  it('分页 offset / limit 生效且 total 是分页前总数', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      pagination: { offset: 1, limit: 2 },
    });
    expect(result.total).toBe(4);
    expect(result.entries).toHaveLength(2);
  });

  it('排序：level desc / timestamp asc', async () => {
    const byLevel = await storage.query({
      timeRange: WIDE,
      sort: [{ field: 'level', order: 'desc' }],
    });
    expect(byLevel.entries[0].level).toBe('warn');

    const byTs = await storage.query({
      timeRange: WIDE,
      sort: [{ field: 'timestamp', order: 'asc' }],
    });
    expect(byTs.entries).toHaveLength(4);
  });

  it('时间范围精确到条目级（小于一小时也不越界）', async () => {
    const narrow = range('2026-01-01T10:00:00.000Z', '2026-01-01T10:00:00.001Z');
    const result = await storage.query({ timeRange: narrow });
    expect(result.total).toBe(4);

    const outside = range('2026-01-02T00:00:00.000Z', '2026-01-02T01:00:00.000Z');
    const none = await storage.query({ timeRange: outside });
    expect(none.total).toBe(0);
    expect(none.entries).toHaveLength(0);
  });

  it('字段投影只保留指定字段', async () => {
    const result = await storage.query({
      timeRange: WIDE,
      fields: ['message'],
      pagination: { offset: 0, limit: 1 },
    });
    expect(result.entries[0].message).toBeDefined();
    expect((result.entries[0] as unknown as { level?: string }).level).toBeUndefined();
  });
});

describe('LogStorage — 聚合', () => {
  let storage: MemoryLogStorage;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage(makeConfig());
    await storage.store([
      makeEntry({ level: 'info', source: { type: 'stdout', name: 'api' }, metadata: { duration: 100 } }),
      makeEntry({ level: 'error', source: { type: 'stdout', name: 'api' }, metadata: { duration: 300 } }),
      makeEntry({ level: 'error', source: { type: 'stdout', name: 'db' }, metadata: { duration: 500 } }),
    ]);
  });

  it('按 level 分组并按 docCount 倒序', async () => {
    const result = await storage.aggregate({
      timeRange: WIDE,
      groupBy: ['level'],
      aggregations: [{ type: 'count', field: 'id', name: 'total' }],
      granularity: 'hour',
    });
    expect(result.totalBuckets).toBe(2);
    expect(result.buckets[0].docCount).toBe(2);
    expect(result.buckets[0].key.level).toBe('error');
    expect(result.buckets[0].values.total).toBe(2);
  });

  it('avg / max / min 聚合到数值字段', async () => {
    const result = await storage.aggregate({
      timeRange: WIDE,
      groupBy: ['level'],
      aggregations: [
        { type: 'avg', field: 'metadata.duration', name: 'avgDuration' },
        { type: 'max', field: 'metadata.duration', name: 'maxDuration' },
        { type: 'min', field: 'metadata.duration', name: 'minDuration' },
      ],
      granularity: 'hour',
    });
    const bucket = result.buckets.find((b) => b.key.level === 'error');
    expect(bucket?.values.avgDuration).toBe(400);
    expect(bucket?.values.maxDuration).toBe(500);
    expect(bucket?.values.minDuration).toBe(300);
  });

  it('percentile 聚合', async () => {
    const result = await storage.aggregate({
      timeRange: WIDE,
      groupBy: ['source.name'],
      aggregations: [
        { type: 'percentile', field: 'metadata.duration', name: 'p50', percentile: 50 },
      ],
      granularity: 'hour',
    });
    expect(result.buckets.length).toBeGreaterThan(0);
  });

  it('limit 限制桶数量', async () => {
    const result = await storage.aggregate({
      timeRange: WIDE,
      groupBy: ['source.name'],
      aggregations: [{ type: 'count', field: 'id', name: 'total' }],
      granularity: 'hour',
      limit: 1,
    });
    expect(result.buckets).toHaveLength(1);
    expect(result.totalBuckets).toBe(2);
  });
});

describe('LogStorage — 删除与容量清理', () => {
  let storage: MemoryLogStorage;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage(makeConfig());
    await storage.store([
      makeEntry({ level: 'info' }),
      makeEntry({ level: 'error' }),
      makeEntry({ level: 'error' }),
    ]);
  });

  it('delete 按过滤条件删除并更新统计', async () => {
    const result = await storage.delete({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'eq', value: 'error' }],
    });
    expect(result.deleted).toBe(2);
    expect(storage.getStats().totalEntries).toBe(1);
  });

  it('delete 后查询结果不含被删条目（空槽位被过滤）', async () => {
    await storage.delete({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'eq', value: 'error' }],
    });
    const result = await storage.query({ timeRange: WIDE });
    expect(result.total).toBe(1);
    expect(result.entries.every((e) => e !== null)).toBe(true);
  });

  it('cleanup 按 retentionDays 清理过期分区', async () => {
    const old = new Date('2020-01-01T10:00:00.000Z');
    const fresh = new Date();
    const s = new MemoryLogStorage(makeConfig({ retentionDays: 1 }));
    await s.store([makeEntry({ timestamp: old }), makeEntry({ timestamp: fresh })]);
    expect(s.getStats().totalEntries).toBe(2);

    const removed = await s.cleanup();
    expect(removed).toBe(1);
    expect(s.getStats().totalEntries).toBe(1);
  });

  it('cleanup 在没有过期数据时返回 0（边界路径）', async () => {
    // 用"当下"时间戳造一份未过期的数据（上面 beforeEach 里的固定时间戳已超出 7 天保留期）
    const fresh = new MemoryLogStorage(makeConfig({ retentionDays: 7 }));
    await fresh.store([makeEntry({ timestamp: new Date() })]);
    const removed = await fresh.cleanup();
    expect(removed).toBe(0);
    expect(fresh.getStats().totalEntries).toBe(1);
  });

  it('optimize 回收 delete 留下的空洞并保持索引 offset 对齐', async () => {
    await storage.delete({
      timeRange: WIDE,
      filters: [{ field: 'level', operator: 'eq', value: 'error' }],
    });
    await storage.optimize();
    const result = await storage.query({ timeRange: WIDE });
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].level).toBe('info');
  });
});

describe('LogStorage — 备份与恢复', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 't528-storage-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('backup 写出 JSON 并报告条目数', async () => {
    const storage = new MemoryLogStorage(makeConfig());
    await storage.store([makeEntry(), makeEntry()]);
    const path = join(dir, 'backup.json');
    const result = await storage.backup(path);
    expect(result.success).toBe(true);
    expect(result.entries).toBe(2);
    expect(result.size).toBeGreaterThan(0);

    const content = JSON.parse(await readFile(path, 'utf8'));
    expect(content.partitions).toHaveLength(1);
    expect(content.partitions[0].entries).toHaveLength(2);
  });

  it('restore 还原条目且 timestamp 仍是 Date（回归保护）', async () => {
    const source = new MemoryLogStorage(makeConfig());
    await source.store([makeEntry(), makeEntry()]);
    const path = join(dir, 'backup.json');
    await source.backup(path);

    const target = new MemoryLogStorage(makeConfig());
    const restored = await target.restore(path);
    expect(restored.success).toBe(true);
    expect(restored.entries).toBe(2);
    expect(target.getStats().totalEntries).toBe(2);

    const result = await target.query({ timeRange: WIDE });
    expect(result.total).toBe(2);
    expect(result.entries[0].timestamp).toBeInstanceOf(Date);
  });

  it('restore 不存在的文件会抛错（异常路径）', async () => {
    const target = new MemoryLogStorage(makeConfig());
    await expect(target.restore(join(dir, 'missing.json'))).rejects.toThrow();
  });
});

describe('LogStorage — FileLogStorage 与工厂', () => {
  it('工厂按 type 创建对应实现', () => {
    expect(LogStorageFactory.create(makeConfig({ type: 'memory' }))).toBeInstanceOf(MemoryLogStorage);
    expect(LogStorageFactory.create(makeConfig({ type: 'file' }))).toBeInstanceOf(FileLogStorage);
  });

  it('不支持的存储类型降级为内存存储（异常路径）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const created = LogStorageFactory.create(makeConfig({ type: 'elasticsearch' }));
    expect(created).toBeInstanceOf(MemoryLogStorage);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('FileLogStorage.initialize 创建目录并 stop 时落盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 't528-filestorage-'));
    try {
      const storage = new FileLogStorage(makeConfig({ type: 'file', warmStoragePath: join(dir, 'logs') }));
      await storage.initialize();
      await storage.store([makeEntry()]);
      await storage.stop();

      const files = await import('fs/promises').then((fs) => fs.readdir(join(dir, 'logs')));
      expect(files.length).toBeGreaterThan(0);
      expect(files[0]).toMatch(/\.json$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
