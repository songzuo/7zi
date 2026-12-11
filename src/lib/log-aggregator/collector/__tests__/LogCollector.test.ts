/**
 * LogCollector 子域单元测试（T528）
 *
 * 覆盖：BaseLogCollector 的生命周期 / 缓冲与批量 flush / 统计 / 错误处理 /
 *       FileLogCollector 的文件采集与行解析 / StdoutLogCollector 的 console 劫持 /
 *       LogCollectorFactory 的创建与异常路径。
 *
 * 约定：全部引用生产实现（BaseLogCollector / FileLogCollector /
 *       StdoutLogCollector / LogCollectorFactory），只 mock 外部边界（fs、console）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile, appendFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  BaseLogCollector,
  FileLogCollector,
  HttpLogCollector,
  StdoutLogCollector,
  LogCollectorFactory,
} from '../LogCollector.js';
import type { LogCollectorConfig, LogEntry } from '../../types.js';

/**
 * 测试用具体收集器：把基类的 protected 能力开放出来，
 * 但**不替换**任何被测逻辑（addToBuffer / flushBuffer / createLogEntry
 * / handleError 全部是生产实现）。
 */
class TestCollector extends BaseLogCollector {
  constructor(config: LogCollectorConfig) {
    super(config.id, 'stdout', config);
  }

  async *collect(): AsyncGenerator<LogEntry[], void, unknown> {
    if (this._buffer.length > 0) {
      const entries = [...this._buffer];
      this._buffer = [];
      yield entries;
    }
  }

  protected async doStart(): Promise<void> {
    // 无外部资源
  }

  protected async doStop(): Promise<void> {
    // 无外部资源
  }

  push(entries: LogEntry[]): Promise<void> {
    return this.addToBuffer(entries);
  }

  flush(): Promise<void> {
    return this.flushBuffer();
  }

  makeEntry(message: string, level: LogEntry['level'] = 'info', metadata: LogEntry['metadata'] = {}): LogEntry {
    return this.createLogEntry(message, level, metadata);
  }

  fail(error: Error): void {
    this.handleError(error);
  }
}

function makeConfig(overrides: Partial<LogCollectorConfig> = {}): LogCollectorConfig {
  return {
    id: 'test-collector',
    type: 'stdout',
    enabled: true,
    batchSize: 3,
    flushInterval: 1000,
    retryAttempts: 3,
    retryDelay: 100,
    bufferSize: 100,
    ...overrides,
  };
}

function makeEntry(id: string, message = 'hello'): LogEntry {
  return {
    id,
    timestamp: new Date(),
    level: 'info',
    message,
    source: { type: 'stdout', name: 'test' },
    metadata: {},
    tags: [],
  };
}

describe('LogCollector — BaseLogCollector 生命周期', () => {
  let collector: TestCollector;

  beforeEach(() => {
    collector = new TestCollector(makeConfig());
  });

  it('start 后 isRunning 为 true 并触发 started 事件', async () => {
    const started = vi.fn();
    collector.on('started', started);
    await collector.start();
    expect(collector.getStatus().isRunning).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it('重复 start 抛错（异常路径）', async () => {
    await collector.start();
    await expect(collector.start()).rejects.toThrow('already running');
  });

  it('stop 会把残留缓冲区 flush 出去并触发 stopped', async () => {
    await collector.start();
    const batch = vi.fn();
    collector.on('batch', batch);
    await collector.push([makeEntry('a'), makeEntry('b')]);
    // batchSize=3，未达到批量阈值 → 仍在缓冲
    expect(batch).not.toHaveBeenCalled();
    await collector.stop();
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toHaveLength(2);
    expect(collector.getStatus().isRunning).toBe(false);
  });

  it('未启动时 stop 是无操作（边界路径）', async () => {
    await expect(collector.stop()).resolves.toBeUndefined();
    expect(collector.getStatus().isRunning).toBe(false);
  });

  it('getStatus 暴露 errors / lastError / uptime', async () => {
    const status = collector.getStatus();
    expect(status.errors).toBe(0);
    expect(status.lastError).toBeUndefined();
    expect(status.uptime).toBe(0);

    await collector.start();
    // EventEmitter：没有 'error' 监听器时 emit('error') 会抛 —— 必须先挂监听
    collector.on('error', () => undefined);
    collector.fail(new Error('boom'));
    const after = collector.getStatus();
    expect(after.errors).toBe(1);
    expect(after.lastError).toBe('boom');
  });

  it('getStats 统计 totalCollected / bufferSize / avgBatchSize', async () => {
    await collector.start();
    await collector.push([makeEntry('a'), makeEntry('b')]);
    const stats = collector.getStats();
    expect(stats.totalCollected).toBe(2);
    expect(stats.bufferSize).toBe(2);
    expect(stats.totalErrors).toBe(0);
    expect(stats.lastHourCount).toBe(2);
    expect(stats.throughput).toBeGreaterThanOrEqual(0);
  });

  it('handleError 递增错误计数并触发 error 事件（异常路径）', () => {
    const onError = vi.fn();
    collector.on('error', onError);
    collector.fail(new Error('disk full'));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(collector.getStats().totalErrors).toBe(1);
  });

  it('addEventListener / removeEventListener 可用', async () => {
    const listener = vi.fn();
    collector.addEventListener(listener);
    await collector.push([makeEntry('a'), makeEntry('b'), makeEntry('c')]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ type: 'log_collected', count: 3 });

    collector.removeEventListener(listener);
    await collector.push([makeEntry('d'), makeEntry('e'), makeEntry('f')]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('createLogEntry 生成 16 位十六进制 id 并带上 source 信息', () => {
    const entry = collector.makeEntry('boom', 'error', { service: 'api' });
    expect(entry.id).toMatch(/^[0-9a-f]{16}$/);
    expect(entry.level).toBe('error');
    expect(entry.message).toBe('boom');
    expect(entry.source.name).toBe('test-collector');
    expect(entry.source.service).toBe('api');
    expect(entry.tags).toEqual([]);
  });
});

describe('LogCollector — 缓冲与批量 flush', () => {
  it('达到 batchSize 时自动 flush 并发出 log_collected 事件', async () => {
    const collector = new TestCollector(makeConfig({ batchSize: 2 }));
    const events: unknown[] = [];
    collector.addEventListener((e) => {
      events.push(e);
    });
    await collector.push([makeEntry('a')]);
    expect(collector.getStats().bufferSize).toBe(1);
    // 阈值判定在 push 之后：缓冲先到 3 条再判断 >= batchSize
    await collector.push([makeEntry('b'), makeEntry('c')]);
    expect(collector.getStats().bufferSize).toBe(0);
    expect(events).toHaveLength(1);
    expect((events[0] as { count: number }).count).toBe(3);
  });

  it('刚好凑够 batchSize 也会 flush（边界路径）', async () => {
    const collector = new TestCollector(makeConfig({ batchSize: 2 }));
    const events: unknown[] = [];
    collector.addEventListener((e) => {
      events.push(e);
    });
    await collector.push([makeEntry('a'), makeEntry('b')]);
    expect(collector.getStats().bufferSize).toBe(0);
    expect(events).toHaveLength(1);
    expect((events[0] as { count: number }).count).toBe(2);
  });

  it('空缓冲区 flush 是无操作', async () => {
    const collector = new TestCollector(makeConfig());
    const batch = vi.fn();
    collector.on('batch', batch);
    await collector.flush();
    expect(batch).not.toHaveBeenCalled();
  });

  it('collect() 生成器产出已缓冲的条目', async () => {
    const collector = new TestCollector(makeConfig({ batchSize: 100 }));
    await collector.push([makeEntry('x'), makeEntry('y')]);
    const gen = collector.collect();
    const result = await gen.next();
    expect(result.value).toHaveLength(2);
    await gen.return(undefined);
  });
});

describe('LogCollector — FileLogCollector', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 't528-collector-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('缺少 filePath 时构造抛错（异常路径）', () => {
    expect(() => new FileLogCollector(makeConfig({ type: 'file' }))).toThrow('filePath is required');
  });

  it('文件不存在时 start 会自动创建', async () => {
    const filePath = join(dir, 'created.log');
    const collector = new FileLogCollector(makeConfig({ type: 'file', filePath }));
    await collector.start();
    expect(collector.getStatus().isRunning).toBe(true);
    await collector.stop();
  });

  it('采集新增行：JSON 行解析 level，普通行解析关键字 level', async () => {
    const filePath = join(dir, 'app.log');
    await writeFile(filePath, '', 'utf8');

    const collector = new FileLogCollector(makeConfig({ type: 'file', filePath, batchSize: 100 }));
    await collector.start();

    await appendFile(filePath, '{"message":"json line","level":"error"}\n', 'utf8');
    await appendFile(filePath, 'plain warn message\n', 'utf8');

    // 等待 fs.watch 触发采集
    await vi.waitFor(
      () => {
        expect(collector.getStats().totalCollected).toBeGreaterThanOrEqual(2);
      },
      { timeout: 5000, interval: 50 }
    );

    const batch = vi.fn();
    collector.on('batch', batch);
    await collector.stop();

    expect(batch).toHaveBeenCalledTimes(1);
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[0].level).toBe('error');
    expect(entries[0].message).toBe('json line');
    expect(entries[1].level).toBe('warn');
    expect(entries[1].raw).toBe('plain warn message');
  });
});

describe('LogCollector — StdoutLogCollector', () => {
  const originals = {
    log: console.log,
    error: console.error,
    warn: console.warn,
    info: console.info,
    debug: console.debug,
  };

  afterEach(() => {
    console.log = originals.log;
    console.error = originals.error;
    console.warn = originals.warn;
    console.info = originals.info;
    console.debug = originals.debug;
  });

  it('start 劫持 console.log 并把日志写入缓冲区', async () => {
    const collector = new StdoutLogCollector(makeConfig({ batchSize: 10 }));
    await collector.start();
    console.log('captured message');
    await vi.waitFor(() => {
      expect(collector.getStats().totalCollected).toBe(1);
    });
    expect(collector.getStats().bufferSize).toBe(1);
    await collector.stop();
  });
});

describe('LogCollector — LogCollectorFactory', () => {
  it('按 type 创建对应实现', () => {
    expect(LogCollectorFactory.create(makeConfig({ type: 'stdout' }))).toBeInstanceOf(StdoutLogCollector);
    expect(LogCollectorFactory.create(makeConfig({ type: 'http' }))).toBeInstanceOf(HttpLogCollector);
    expect(
      LogCollectorFactory.create(makeConfig({ type: 'file', filePath: '/tmp/t528-x.log' }))
    ).toBeInstanceOf(FileLogCollector);
  });

  it('不支持的 type 抛错（异常路径）', () => {
    expect(() => LogCollectorFactory.create(makeConfig({ type: 'kafka' }))).toThrow(
      'Unsupported collector type'
    );
  });

  it('createMany 批量创建', () => {
    const list = LogCollectorFactory.createMany([
      makeConfig({ id: 'a', type: 'stdout' }),
      makeConfig({ id: 'b', type: 'http' }),
    ]);
    expect(list).toHaveLength(2);
    expect(list.map((c) => c.id)).toEqual(['a', 'b']);
  });
});
