/**
 * T821 — LogCollector 专项测试 (Base/File/Http/Stdout + Factory)
 * 被测: src/lib/log-aggregator/collector/LogCollector.ts
 * 约定: 不改源码; 源码怪癖只锁定断言 + 报告标注。
 * 怪癖速览 (以源码为准):
 *  Q1 无内容去重: createHash 仅生成条目 id(sha256(time+random+msg)前16hex), 相同行重复采集。
 *  Q2 Stdout doStop 不还原 console.*;
 *  Q3 Http 硬编码 listen 3000, 无入队 API/无鉴权/无批量上限(bufferSize 配置未用);
 *  Q4 File start 时 offset=文件大小(tail 语义, 历史行不采); 缺失文件被创建为空文件;
 *  Q5 File 截断后 offset 不重置: size<=offset 直接 return, 截断内容永不采集(且新数据须越过旧 offset);
 *  Q6 Base.handleError 内 emitEvent 为 async 未 await, error 事件与 emitEvent 监听器并发;
 *  Q7 getStats.avgBatchSize = totalCollected/max(1,buffer.length) (误用当前 buffer 长度作分母)。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { BaseLogCollector, FileLogCollector, HttpLogCollector, StdoutLogCollector, LogCollectorFactory } from '../LogCollector.js';
import type { LogCollectorConfig, LogEntry, LogLevel } from '../../types.js';

function cfg(overrides: Partial<LogCollectorConfig> = {}): LogCollectorConfig {
  return { id: 't821', type: 'stdout', enabled: true, batchSize: 100, flushInterval: 3_600_000, retryAttempts: 3, retryDelay: 100, bufferSize: 1000, ...overrides };
}
async function pollFor(cond: () => boolean, what = 'condition', timeoutMs = 8000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`poll timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
function flatten(batches: LogEntry[][]): LogEntry[] { return batches.flat(); }
function msgs(batches: LogEntry[][]): string[] { return flatten(batches).map((e) => e.message); }

/** 测试用具体 Base 子类: 暴露 createLogEntry/addToBuffer/flushBuffer/handleError/createEntry 包装 */
class TestCollector extends BaseLogCollector {
  async doStart(): Promise<void> {}
  async doStop(): Promise<void> {}
  async *collect(): AsyncGenerator<LogEntry[], void, unknown> { yield []; }
  make(message: string, level: LogLevel = 'info', metadata: Record<string, unknown> = {}, raw?: string): LogEntry { return this.createLogEntry(message, level, metadata, raw); }
  async push(entries: LogEntry[]): Promise<void> { await this.addToBuffer(entries); }
  async flush(): Promise<void> { await this.flushBuffer(); }
  fail(msg: string): void { this.handleError(new Error(msg)); }
  bufferLen(): number { return (this as unknown as { _buffer: unknown[] })._buffer.length; }
}

describe('T821 Factory', () => {
  it('create stdout -> StdoutLogCollector(type=stdout)', () => {
    const c = LogCollectorFactory.create(cfg({ type: 'stdout', id: 'f-stdout' }));
    expect(c).toBeInstanceOf(StdoutLogCollector); expect(c.type).toBe('stdout'); expect(c.id).toBe('f-stdout');
  });
  it('create file -> FileLogCollector(type=file)', () => {
    const c = LogCollectorFactory.create(cfg({ type: 'file', id: 'f-file', filePath: '/tmp/x.log' }));
    expect(c).toBeInstanceOf(FileLogCollector); expect(c.type).toBe('file');
  });
  it('create http -> HttpLogCollector(type=http)', () => {
    const c = LogCollectorFactory.create(cfg({ type: 'http', id: 'f-http' }));
    expect(c).toBeInstanceOf(HttpLogCollector); expect(c.type).toBe('http');
  });
  it('未知类型抛 Unsupported collector type', () => {
    expect(() => LogCollectorFactory.create(cfg({ type: 'kafka' as never }))).toThrow(/Unsupported collector type: kafka/);
    expect(() => LogCollectorFactory.create(cfg({ type: 'syslog' as never }))).toThrow(/Unsupported collector type: syslog/);
  });
  it('createMany 批量创建三类 + 空数组', () => {
    const list = LogCollectorFactory.createMany([cfg({ type: 'stdout', id: 'm1' }), cfg({ type: 'file', id: 'm2', filePath: '/tmp/y.log' }), cfg({ type: 'http', id: 'm3' })]);
    expect(list.map((c) => c.type)).toEqual(['stdout', 'file', 'http']);
    expect(LogCollectorFactory.createMany([])).toEqual([]);
  });
  it('FileLogCollector 缺 filePath 构造抛错', () => {
    expect(() => new FileLogCollector(cfg({ type: 'file' }))).toThrow(/filePath is required/);
  });
});

describe('T821 BaseLogCollector 状态与事件', () => {
  it('start/stop 事件 payload {id,type}, 状态与时间字段', async () => {
    const c = new TestCollector('base-1', 'stdout', cfg({ id: 'base-1' }));
    const started: unknown[] = []; const stopped: unknown[] = [];
    c.on('started', (p: unknown) => started.push(p)); c.on('stopped', (p: unknown) => stopped.push(p));
    expect(c.getStatus().isRunning).toBe(false);
    await c.start();
    expect(started).toEqual([{ id: 'base-1', type: 'stdout' }]);
    const st = c.getStatus(); expect(st.isRunning).toBe(true); expect(st.lastCollection).toBeInstanceOf(Date); expect(st.errors).toBe(0); expect(st.uptime).toBeGreaterThanOrEqual(0);
    await c.stop(); expect(stopped).toEqual([{ id: 'base-1', type: 'stdout' }]); expect(c.getStatus().isRunning).toBe(false);
  });
  it('重复 start 抛 already running; 未运行 stop 不发 stopped 且幂等', async () => {
    const c = new TestCollector('base-2', 'stdout', cfg({ id: 'base-2' }));
    const stopped: unknown[] = []; c.on('stopped', (p: unknown) => stopped.push(p));
    await c.stop(); expect(stopped).toEqual([]);
    await c.start(); await expect(c.start()).rejects.toThrow(/already running/);
    await c.stop(); await c.stop(); expect(stopped).toHaveLength(1);
  });
  it('stop 前 flush 剩余 buffer (started 后 push 未达 batchSize, stop 触发 batch)', async () => {
    const c = new TestCollector('base-3', 'stdout', cfg({ id: 'base-3', batchSize: 1000 }));
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start(); await c.push([c.make('leftover')]); await c.stop();
    expect(flatten(batches).map((e) => e.message)).toEqual(['leftover']);
  });
  it('getStats: totalCollected/lastHourCount/bufferSize/throughput 字段 (Q7 avgBatchSize 怪癖锁定)', async () => {
    const c = new TestCollector('base-4', 'stdout', cfg({ id: 'base-4', batchSize: 1000 }));
    await c.start();
    await c.push([c.make('a'), c.make('b')]);
    let s = c.getStats();
    expect(s.totalCollected).toBe(2); expect(s.lastHourCount).toBe(2); expect(s.bufferSize).toBe(2); expect(s.avgBatchSize).toBe(1); // Q7: 2/max(1,2)
    await c.flush(); s = c.getStats();
    expect(s.bufferSize).toBe(0); expect(s.avgBatchSize).toBe(2); // Q7: 2/max(1,0)=2
    expect(typeof s.throughput).toBe('number'); expect(s.throughput).toBeGreaterThanOrEqual(0);
    await c.stop();
  });
  it('addEventListener/removeEventListener: log_collected payload {type,collectorId,count}', async () => {
    const c = new TestCollector('base-5', 'stdout', cfg({ id: 'base-5', batchSize: 1000 }));
    const seen: unknown[] = []; const listener = vi.fn((e: unknown) => { seen.push(e); });
    c.addEventListener(listener as never); await c.start();
    await c.push([c.make('x'), c.make('y')]); await c.flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(seen[0]).toEqual({ type: 'log_collected', collectorId: 'base-5', count: 2 });
    c.removeEventListener(listener as never);
    await c.push([c.make('z')]); await c.flush();
    expect(listener).toHaveBeenCalledTimes(1);
    await c.stop();
  });
  it('坏监听器抛错被吞, 不影响其他监听器与 flush (emitEvent catch)', async () => {
    const c = new TestCollector('base-6', 'stdout', cfg({ id: 'base-6', batchSize: 1000 }));
    const good = vi.fn(); c.addEventListener((() => { throw new Error('listener-boom'); }) as never); c.addEventListener(good as never);
    // emitEvent 内 catch 用 console.error 输出; 静默之
    const origErr = console.error; console.error = () => {};
    try { await c.start(); await c.push([c.make('ok')]); await c.flush(); } finally { console.error = origErr; }
    expect(good).toHaveBeenCalledTimes(1); await c.stop();
  });
  it('handleError: errorCount/lastError 递增, emit error 事件, emitEvent type=error (Q6 async 未 await)', async () => {
    const c = new TestCollector('base-7', 'stdout', cfg({ id: 'base-7' }));
    const errors: Error[] = []; c.on('error', (e: Error) => errors.push(e));
    const events: Record<string, unknown>[] = []; c.addEventListener(((e: Record<string, unknown>) => { events.push(e); }) as never);
    await c.start();
    const origErr = console.error; console.error = () => {};
    try { c.fail('boom-1'); } finally { console.error = origErr; }
    await pollFor(() => events.some((e) => e.type === 'error'), 'error emitEvent');
    expect(errors).toHaveLength(1); expect(errors[0].message).toBe('boom-1');
    const ev = events.find((e) => e.type === 'error')!;
    expect(ev.component).toBe('collector:base-7'); expect((ev.error as Error).message).toBe('boom-1');
    const st = c.getStatus(); expect(st.errors).toBe(1); expect(st.lastError).toBe('boom-1');
    await c.stop();
  });
});

describe('T821 Base batching 与 createLogEntry', () => {
  it('batchSize 触发 flush: 达阈值即 emit batch, 未达不发', async () => {
    const c = new TestCollector('batch-1', 'stdout', cfg({ id: 'batch-1', batchSize: 3 }));
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start();
    await c.push([c.make('1')]); await c.push([c.make('2')]);
    expect(batches).toHaveLength(0); expect(c.bufferLen()).toBe(2);
    await c.push([c.make('3')]);
    expect(batches).toHaveLength(1); expect(batches[0]).toHaveLength(3); expect(c.bufferLen()).toBe(0);
    await c.stop();
  });
  it('单次 push 超 batchSize 只 flush 一次且含全部条目 (无切片)', async () => {
    const c = new TestCollector('batch-2', 'stdout', cfg({ id: 'batch-2', batchSize: 2 }));
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start(); await c.push([c.make('a'), c.make('b'), c.make('c'), c.make('d')]);
    expect(batches).toHaveLength(1); expect(batches[0]).toHaveLength(4);
    await c.stop();
  });
  it('flushBuffer 空 buffer 幂等不发事件', async () => {
    const c = new TestCollector('batch-3', 'stdout', cfg({ id: 'batch-3' }));
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start(); await c.flush(); await c.flush(); expect(batches).toHaveLength(0); await c.stop();
  });
  it('Q1 无去重: 相同 message 多次 push 全部采集, 且 id 各异(时间+随机)', async () => {
    const c = new TestCollector('dedup-1', 'stdout', cfg({ id: 'dedup-1', batchSize: 1000 }));
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start();
    await c.push([c.make('same-line'), c.make('same-line'), c.make('same-line')]); await c.flush();
    const all = flatten(batches); expect(all).toHaveLength(3); expect(all.every((e) => e.message === 'same-line')).toBe(true);
    expect(new Set(all.map((e) => e.id)).size).toBe(3);
    await c.stop();
  });
  it('createLogEntry 结构: id 16hex/source/metadata/tags/raw/timestamp', async () => {
    const c = new TestCollector('entry-1', 'file', cfg({ id: 'entry-1', type: 'file' }));
    const e = c.make('hello', 'warn', { host: 'h1', service: 'svc', environment: 'prod', extra: 42 }, 'raw-text');
    expect(e.id).toMatch(/^[0-9a-f]{16}$/); expect(e.level).toBe('warn'); expect(e.message).toBe('hello');
    expect(e.timestamp).toBeInstanceOf(Date); expect(e.source).toEqual({ type: 'file', name: 'entry-1', host: 'h1', service: 'svc', environment: 'prod' });
    expect(e.metadata).toEqual({ host: 'h1', service: 'svc', environment: 'prod', extra: 42 });
    expect(e.tags).toEqual([]); expect(e.raw).toBe('raw-text');
  });
  it('createLogEntry 无 metadata.host 时 source.host=undefined, name=config.id', () => {
    const c = new TestCollector('entry-2', 'http', cfg({ id: 'entry-2', type: 'http' }));
    const e = c.make('m');
    expect(e.source.name).toBe('entry-2'); expect(e.source.host).toBeUndefined(); expect(e.raw).toBeUndefined();
  });
});

const ORIG_CONSOLE = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
function restoreConsole(): void { console.log = ORIG_CONSOLE.log; console.error = ORIG_CONSOLE.error; console.warn = ORIG_CONSOLE.warn; console.info = ORIG_CONSOLE.info; console.debug = ORIG_CONSOLE.debug; }

describe('T821 StdoutLogCollector', () => {
  beforeAll(() => restoreConsole());
  afterAll(() => restoreConsole());

  async function withStdout<T>(id: string, overrides: Partial<LogCollectorConfig>, fn: (c: StdoutLogCollector, batches: LogEntry[][]) => Promise<T>): Promise<T> {
    restoreConsole();
    // 静默透传的原始输出, 避免污染测试输出
    const silent = { log: () => {}, error: () => {}, warn: () => {}, info: () => {}, debug: () => {} };
    console.log = silent.log as typeof console.log; console.error = silent.error as typeof console.error; console.warn = silent.warn as typeof console.warn; console.info = silent.info as typeof console.info; console.debug = silent.debug as typeof console.debug;
    const c = new StdoutLogCollector(cfg({ id, type: 'stdout', flushInterval: 100, ...overrides }));
    c.on('error', () => {});
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    try { await c.start(); return await fn(c, batches); }
    finally { try { await c.stop(); } catch { /* 已停 */ } restoreConsole(); }
  }

  it('拦截 console 五通道并映射 level: log/info->info warn->warn error->error debug->debug', async () => {
    await withStdout('so-1', { batchSize: 1000 }, async (_c, batches) => {
      const hooked = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
      console.log('so-log'); console.info('so-info'); console.warn('so-warn'); console.error('so-error'); console.debug('so-debug');
      await pollFor(() => flatten(batches).length >= 5, '5 stdout entries');
      const byMsg = new Map(flatten(batches).map((e) => [e.message, e.level]));
      expect(byMsg.get('so-log')).toBe('info'); expect(byMsg.get('so-info')).toBe('info');
      expect(byMsg.get('so-warn')).toBe('warn'); expect(byMsg.get('so-error')).toBe('error'); expect(byMsg.get('so-debug')).toBe('debug');
      for (const k of ['log', 'error', 'warn', 'info', 'debug'] as const) expect(hooked[k]).not.toBe(ORIG_CONSOLE[k]);
      // stop 时 flush: buffer 已由 poll 触发, 这里 stop 在 finally
    });
  });
  it('对象参数 JSON 序列化进 message 与 metadata.args; 多参数空格拼接', async () => {
    await withStdout('so-2', { batchSize: 1000 }, async (_c, batches) => {
      console.log('prefix', { a: 1 }, 42);
      await pollFor(() => flatten(batches).length >= 1, 'obj entry');
      const e = flatten(batches).find((x) => x.message.includes('prefix'))!;
      expect(e.message).toBe('prefix {"a":1} 42');
      expect((e.metadata.args as string[])).toEqual(['prefix', '{"a":1}', '42']);
      expect(e.source.type).toBe('stdout');
    });
  });
  it('Q2 doStop 不还原 console (锁定): stop 后五通道仍为拦截函数且仍采集', async () => {
    restoreConsole();
    const c = new StdoutLogCollector(cfg({ id: 'so-3', type: 'stdout', batchSize: 1000 }));
    await c.start();
    const hookedLog = console.log;
    expect(hookedLog).not.toBe(ORIG_CONSOLE.log);
    await c.stop();
    expect(console.log).toBe(hookedLog); // Q2: 未还原
    restoreConsole();
  });
  it('stop 后 _flushTimer 清理 (锁定): 运行中 timer 存在, stop 后 undefined', async () => {
    restoreConsole();
    const c = new StdoutLogCollector(cfg({ id: 'so-4', type: 'stdout', batchSize: 1000, flushInterval: 60 }));
    c.on('error', () => {});
    await c.start();
    expect((c as unknown as { _flushTimer?: unknown })._flushTimer).toBeDefined();
    expect(c.getStatus().isRunning).toBe(true);
    await c.stop();
    expect((c as unknown as { _flushTimer?: unknown })._flushTimer).toBeUndefined();
    expect(c.getStatus().isRunning).toBe(false);
    restoreConsole();
  });
  it('batchSize 触发 (stdout 通道): 达阈值即 emit batch', async () => {
    await withStdout('so-5', { batchSize: 2 }, async (_c, batches) => {
      console.info('b1'); console.info('b2');
      await pollFor(() => batches.length >= 1, 'batch at size');
      expect(batches[0]).toHaveLength(2);
    });
  });
  it('flushInterval 触发: 未达 batchSize 时定时器周期 flush', async () => {
    await withStdout('so-6', { batchSize: 1000, flushInterval: 80 }, async (_c, batches) => {
      console.info('interval-line');
      await pollFor(() => flatten(batches).some((e) => e.message === 'interval-line'), 'interval flush');
    });
  });
  it('Q1 无去重: 相同 console 行重复采集多次', async () => {
    await withStdout('so-7', { batchSize: 1000 }, async (_c, batches) => {
      console.log('dup-line'); console.log('dup-line'); console.log('dup-line');
      await pollFor(() => flatten(batches).length >= 3, '3 dup lines');
      expect(msgs(batches).filter((m) => m === 'dup-line')).toHaveLength(3);
    });
  });
  it('collect() 生成器: 运行中 yield buffer 内容后停在 stop', async () => {
    await withStdout('so-8', { batchSize: 1000, flushInterval: 3_600_000 }, async (c, _batches) => {
      console.info('gen-line');
      // collect 是 async generator: while(_isRunning) sleep 1s 后 yield 已有 buffer
      const gen = c.collect();
      const first = await Promise.race([gen.next(), new Promise<{ done: boolean }>((res) => setTimeout(() => res({ done: false }), 3000))]);
      if (!first.done) {
        const val = (first as IteratorResult<LogEntry[]>).value;
        expect(Array.isArray(val)).toBe(true);
        expect(val.some((e) => e.message === 'gen-line')).toBe(true);
      } else {
        // buffer 被 1s 窗口外 drain 干净时可能先 done(下层) -- 至少不应抛错
        expect(first.done).toBe(true);
      }
      await gen.return?.(undefined);
    });
  });
});

describe('T821 FileLogCollector', () => {
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 't821-file-')); });
  afterAll(async () => { await new Promise((r) => setTimeout(r, 400)); await rm(dir, { recursive: true, force: true }); });

  async function withFile<T>(name: string, overrides: Partial<LogCollectorConfig>, fn: (c: FileLogCollector, batches: LogEntry[][], path: string) => Promise<T>): Promise<T> {
    const path = join(dir, name);
    const c = new FileLogCollector(cfg({ id: `fc-${name}`, type: 'file', filePath: path, batchSize: 1000, flushInterval: 120, ...overrides }));
    c.on('error', () => {});
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    try { await c.start(); return await fn(c, batches, path); }
    finally { try { await c.stop(); } catch { /* ignore */ } }
  }

  it('不存在文件 start: 自动创建空文件且不抛 (Q4)', async () => {
    await withFile('missing.log', {}, async (_c, batches, path) => {
      const st = await stat(path); expect(st.isFile()).toBe(true); expect(st.size).toBe(0);
      await appendFile(path, 'after-create line\n');
      await pollFor(() => msgs(batches).includes('after-create line'), 'collect after create');
    });
  });
  it('Q4 tail 语义: start 前已有历史行不采集, 仅 append 后新行', async () => {
    const path = join(dir, 'history.log');
    await writeFile(path, 'historical line\nJSON{"message":"old","level":"error"}\n');
    const c = new FileLogCollector(cfg({ id: 'fc-hist', type: 'file', filePath: path, batchSize: 1000, flushInterval: 120 }));
    const batches: LogEntry[][] = []; c.on('error', () => {}); c.on('batch', (e: LogEntry[]) => batches.push(e));
    try {
      await c.start();
      await appendFile(path, 'fresh line\n');
      await pollFor(() => msgs(batches).includes('fresh line'), 'fresh only');
      expect(msgs(batches)).not.toContain('historical line');
      expect(msgs(batches).filter((m) => m === 'fresh line')).toHaveLength(1);
    } finally { await c.stop(); }
  });
  it('append -> fs.watch 采集 (轮询等待): 纯文本行 level 默认 info, raw=原行', async () => {
    await withFile('plain.log', {}, async (_c, batches, path) => {
      await appendFile(path, 'plain hello\n');
      await pollFor(() => msgs(batches).includes('plain hello'), 'plain line');
      const e = flatten(batches).find((x) => x.message === 'plain hello')!;
      expect(e.level).toBe('info'); expect(e.raw).toBe('plain hello'); expect(e.source.type).toBe('file');
    });
  });
  it('offset 续读不重复: 分两次 append 同一行不重复读已读内容', async () => {
    await withFile('offset.log', {}, async (_c, batches, path) => {
      await appendFile(path, 'line-one\n');
      await pollFor(() => msgs(batches).includes('line-one'), 'first line');
      await appendFile(path, 'line-two\n');
      await pollFor(() => msgs(batches).includes('line-two'), 'second line');
      await new Promise((r) => setTimeout(r, 300)); // 负向窗口: 确认未重复读
      expect(msgs(batches).filter((m) => m === 'line-one')).toHaveLength(1);
      expect(msgs(batches).filter((m) => m === 'line-two')).toHaveLength(1);
    });
  });
  it('JSON 行解析: message/level 取自 JSON, metadata=整 JSON, raw=原行', async () => {
    await withFile('json.log', {}, async (_c, batches, path) => {
      const line = JSON.stringify({ message: 'json-hello', level: 'error', code: 500 });
      await appendFile(path, line + '\n');
      await pollFor(() => msgs(batches).includes('json-hello'), 'json line');
      const e = flatten(batches).find((x) => x.message === 'json-hello')!;
      expect(e.level).toBe('error'); expect(e.raw).toBe(line);
      expect(e.metadata).toEqual(expect.objectContaining({ code: 500 }));
    });
  });
  it('纯文本级别关键字识别: ERROR/WARN 行 level 映射 (大小写不敏感)', async () => {
    await withFile('levels.log', {}, async (_c, batches, path) => {
      await appendFile(path, 'ERROR something failed\nWARN heads up\n');
      await pollFor(() => flatten(batches).length >= 2, 'level lines');
      const byMsg = new Map(flatten(batches).map((e) => [e.message, e.level]));
      expect(byMsg.get('ERROR something failed')).toBe('error'); expect(byMsg.get('WARN heads up')).toBe('warn');
    });
  });
  it('Q5 截断/轮转: 文件截短后新数据被吞 (offset 不重置, size<=offset 直接 return)', async () => {
    await withFile('trunc.log', {}, async (_c, batches, path) => {
      const long1 = 'A'.repeat(200) + '-first\n';
      await appendFile(path, long1);
      await pollFor(() => msgs(batches).some((m) => m.includes('-first')), 'before trunc');
      const before = flatten(batches).length;
      await writeFile(path, 'short\n'); // 截断到 6 字节 < offset
      await new Promise((r) => setTimeout(r, 500)); // 负向窗口
      expect(flatten(batches)).toHaveLength(before); // Q5: 截断内容不采集
      expect(msgs(batches)).not.toContain('short');
    });
  });
  it('空行/空白行被过滤: 仅空白行不产生条目', async () => {
    await withFile('blank.log', {}, async (_c, batches, path) => {
      await appendFile(path, '\n   \nreal-line\n\n');
      await pollFor(() => msgs(batches).includes('real-line'), 'real line');
      await new Promise((r) => setTimeout(r, 300));
      expect(flatten(batches)).toHaveLength(1);
    });
  });
  it('stop 后 watcher 关闭: append 不再采集', async () => {
    const path = join(dir, 'stopped.log');
    const c = new FileLogCollector(cfg({ id: 'fc-stop', type: 'file', filePath: path, batchSize: 1000, flushInterval: 120 }));
    c.on('error', () => {});
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    await c.start();
    await appendFile(path, 'before-stop\n');
    await pollFor(() => msgs(batches).includes('before-stop'), 'pre-stop');
    await c.stop();
    const n = flatten(batches).length;
    await appendFile(path, 'after-stop\n');
    await new Promise((r) => setTimeout(r, 600)); // 负向窗口
    expect(flatten(batches)).toHaveLength(n);
    expect(msgs(batches)).not.toContain('after-stop');
  });
  it('Q1 无去重: 相同行 append 三次采集三次', async () => {
    await withFile('dupfile.log', {}, async (_c, batches, path) => {
      await appendFile(path, 'dupfile-line\n'); await appendFile(path, 'dupfile-line\n'); await appendFile(path, 'dupfile-line\n');
      await pollFor(() => msgs(batches).filter((m) => m === 'dupfile-line').length >= 3, '3 dup file lines');
      expect(msgs(batches).filter((m) => m === 'dupfile-line')).toHaveLength(3);
    });
  });
});

async function port3000Free(): Promise<boolean> {
  const { createServer } = await import('http');
  return new Promise((resolve) => { const p = createServer(); p.once('error', () => resolve(false)); p.listen(3000, () => p.close(() => resolve(true))); });
}
const PORT_FREE = await port3000Free().catch(() => false);
async function httpReq(method: string, path: string, body?: string): Promise<{ status: number; text: string }> {
  const { request } = await import('http');
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: 3000, path, method, agent: false, headers: { 'Content-Type': 'application/json' } }, (res) => {
      const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject); req.end(body);
  });
}

describe.skipIf(!PORT_FREE)('T821 HttpLogCollector (硬编码 3000, Q3)', () => {
  async function withHttp<T>(id: string, overrides: Partial<LogCollectorConfig>, fn: (c: HttpLogCollector, batches: LogEntry[][]) => Promise<T>): Promise<T> {
    const c = new HttpLogCollector(cfg({ id, type: 'http', batchSize: 1000, flushInterval: 120, ...overrides }));
    c.on('error', () => {});
    const batches: LogEntry[][] = []; c.on('batch', (e: LogEntry[]) => batches.push(e));
    try { await c.start(); return await fn(c, batches); }
    finally { try { await c.stop(); } catch { /* ignore */ } }
  }

  it('POST /logs 单对象 -> 200 {success:true,received:1}, 条目入 buffer', async () => {
    await withHttp('http-1', {}, async (_c, batches) => {
      const r = await httpReq('POST', '/logs', JSON.stringify({ message: 'http-one', level: 'warn' }));
      expect(r.status).toBe(200); expect(JSON.parse(r.text)).toEqual({ success: true, received: 1 });
      await pollFor(() => cHas(batches, 'http-one'), 'http-one stored');
    });
    function cHas(b: LogEntry[][], m: string) { return flatten(b).some((e) => e.message === m); }
  });
  it('POST /logs 数组 -> received=N, 每条含 message/level 映射, metadata=原 item', async () => {
    await withHttp('http-2', {}, async (_c, batches) => {
      const r = await httpReq('POST', '/logs', JSON.stringify([{ message: 'arr-1', level: 'error', code: 1 }, { message: 'arr-2' }]));
      expect(r.status).toBe(200); expect(JSON.parse(r.text)).toEqual({ success: true, received: 2 });
      await pollFor(() => flatten(batches).length >= 2, 'array entries');
      const e1 = flatten(batches).find((e) => e.message === 'arr-1')!;
      expect(e1.level).toBe('error'); expect(e1.metadata).toEqual(expect.objectContaining({ code: 1 })); expect(e1.source.type).toBe('http');
      const e2 = flatten(batches).find((e) => e.message === 'arr-2')!;
      expect(e2.level).toBe('info');
    });
  });
  it('非 JSON body 兜底: message=body, level=info, received=1', async () => {
    await withHttp('http-3', {}, async (_c, batches) => {
      const r = await httpReq('POST', '/logs', 'plain-http-body');
      expect(JSON.parse(r.text)).toEqual({ success: true, received: 1 });
      await pollFor(() => flatten(batches).some((e) => e.message === 'plain-http-body'), 'plain body entry');
      expect(flatten(batches).find((e) => e.message === 'plain-http-body')!.level).toBe('info');
    });
  });
  it('JSON 缺 message: message=JSON.stringify(item)', async () => {
    await withHttp('http-4', {}, async (_c, batches) => {
      await httpReq('POST', '/logs', JSON.stringify({ level: 'debug', foo: 'bar' }));
      await pollFor(() => flatten(batches).some((e) => e.level === 'debug'), 'debug entry');
      const e = flatten(batches).find((x) => x.level === 'debug')!;
      expect(e.message).toContain('bar');
    });
  });
  it('错误路径/方法 -> 404 Not Found (Q3: 无鉴权, 任意来源可 POST)', async () => {
    await withHttp('http-5', {}, async () => {
      expect((await httpReq('POST', '/nope', '{}')).status).toBe(404);
      expect((await httpReq('GET', '/logs')).status).toBe(404);
    });
  });
  it('batchSize 触发: 小 batchSize 时 POST 多条即 emit batch', async () => {
    await withHttp('http-6', { batchSize: 2 }, async (_c, batches) => {
      await httpReq('POST', '/logs', JSON.stringify([{ message: 'bs-1' }, { message: 'bs-2' }]));
      await pollFor(() => batches.length >= 1, 'http batch');
      expect(batches[0]).toHaveLength(2);
    });
  });
  it('Q3 无批量上限: 单请求 50 条全部接收 (bufferSize 配置未被源码使用)', async () => {
    await withHttp('http-7', { bufferSize: 1 }, async (_c, batches) => {
      const arr = Array.from({ length: 50 }, (_, i) => ({ message: `bulk-${i}` }));
      const r = await httpReq('POST', '/logs', JSON.stringify(arr));
      expect(JSON.parse(r.text)).toEqual({ success: true, received: 50 });
      await pollFor(() => flatten(batches).length >= 50, '50 bulk');
      expect(msgs(batches).filter((m) => m.startsWith('bulk-'))).toHaveLength(50);
    });
  });
  it('Q1 无去重: 相同消息多次 POST 全部采集', async () => {
    await withHttp('http-8', {}, async (_c, batches) => {
      await httpReq('POST', '/logs', JSON.stringify({ message: 'http-dup' }));
      await httpReq('POST', '/logs', JSON.stringify({ message: 'http-dup' }));
      await pollFor(() => msgs(batches).filter((m) => m === 'http-dup').length >= 2, 'http dup x2');
    });
  });
  it('stop 后端口释放: 再次 POST 连接被拒', async () => {
    const c = new HttpLogCollector(cfg({ id: 'http-9', type: 'http' })); c.on('error', () => {});
    await c.start(); await c.stop();
    await expect(httpReq('POST', '/logs', '{}')).rejects.toThrow();
  });
});
