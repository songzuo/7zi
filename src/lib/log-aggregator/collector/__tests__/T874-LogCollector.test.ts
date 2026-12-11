/**
 * T874 — LogCollector 专项测试
 * 被测: src/lib/log-aggregator/collector/LogCollector.ts (635 行)
 *
 * 约定: 不改源码；源码怪癖只锁定断言 + 报告标注。
 * 只桩外部边界: fs / fs-promises (FileLogCollector)、http (HttpLogCollector)、
 *               console.* (StdoutLogCollector)；缓冲/解析/分发逻辑全部真跑。
 * 定时器一律 vi.useFakeTimers()，无固定 sleep。
 *
 * 怪癖速览 (以源码为准):
 *  Q1  createLogEntry 的 id = sha256(`${Date.now()}-${Math.random()}-${message}`) 前 16 hex,
 *      同一条 message 两次采集 => 两个不同 id (不去重)。
 *  Q2  getStats().avgBatchSize = totalCollected / max(1, buffer.length)
 *      —— 分母用的是「当前缓冲区长度」而非批次数, 语义错误, 锁定断言。
 *  Q3  getStats() 中 hourElapsed 判断为 `now - _lastHourReset > 3600000`,
 *      超过 1 小时后 lastHourCount 被清零。
 *  Q4  BaseLogCollector 继承 EventEmitter: emit('error') 无监听器会抛未捕获异常。
 *  Q5  handleError() 内部 emitEvent 未 await (fire-and-forget), 断言需自行 flush 微任务。
 *  Q6  FileLogCollector 是 tail 语义: start 时 _currentOffset = 文件当前大小,
 *      历史行不采集; 文件不存在会被创建成空文件。
 *  Q7  FileLogCollector 截断/清空后 size <= offset 直接 return, 内容永不采集。
 *  Q8  HttpLogCollector 硬编码 listen(3000), 不读 config.httpEndpoint; 无鉴权/无批量上限;
 *      config.bufferSize 完全未使用。
 *  Q9  HttpLogCollector 的 body 解析失败时兜底为 info 级条目, raw = 原始 body。
 *  Q10 StdoutLogCollector.doStop 不还原 console.* (钩子泄漏到全局)。
 *  Q11 StdoutLogCollector 捕获对象参数时用 JSON.stringify。
 *  Q12 LogCollectorFactory 对未知 type 抛 `Unsupported collector type: xxx`。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import {
  BaseLogCollector,
  FileLogCollector,
  HttpLogCollector,
  StdoutLogCollector,
  LogCollectorFactory,
} from '../LogCollector.js';
import type { LogCollectorConfig, LogEntry, LogLevel } from '../../types.js';

// ---------------------------------------------------------------------------
// 手写记录型桩状态
// ---------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writeFileCalls: [] as string[],
  openCalls: [] as string[],
  accessCalls: [] as string[],
  watchers: [] as Array<{ path: string; cb: (eventType: string) => void | Promise<void> }>,
  closedWatchers: 0,
  closedHandles: 0,
  readShouldThrow: false,
  httpHandler: null as null | ((req: unknown, res: unknown) => Promise<void>),
  httpListenPort: null as number | null,
  httpServerClosed: false,
}));

vi.mock('fs/promises', () => ({
  access: vi.fn(async (p: string) => {
    state.accessCalls.push(p);
    if (!state.files.has(p)) {
      const err = new Error(`ENOENT: no such file or directory, access '${p}'`);
      (err as NodeJS.ErrnoException).code = 'ENOENT';
      throw err;
    }
  }),
  writeFile: vi.fn(async (p: string, data: string) => {
    state.writeFileCalls.push(p);
    state.files.set(p, data);
  }),
  open: vi.fn(async (p: string, _flag: string) => {
    state.openCalls.push(p);
    return {
      read: vi.fn(async (buffer: Buffer, offset: number, length: number, position: number) => {
        if (state.readShouldThrow) throw new Error('EIO: simulated read failure');
        const buf = Buffer.from(state.files.get(p) ?? '', 'utf8');
        const slice = buf.subarray(position, position + length);
        slice.copy(buffer, offset);
        return { bytesRead: slice.length };
      }),
      close: vi.fn(async () => {
        state.closedHandles += 1;
      }),
    };
  }),
  stat: vi.fn(async (p: string) => {
    const buf = Buffer.from(state.files.get(p) ?? '', 'utf8');
    return { size: buf.length, isFile: () => true };
  }),
}));

vi.mock('fs', () => ({
  watch: vi.fn((p: string, cb: (eventType: string) => void | Promise<void>) => {
    state.watchers.push({ path: p, cb });
    return {
      close: vi.fn(() => {
        state.closedWatchers += 1;
      }),
    };
  }),
}));

vi.mock('http', () => ({
  createServer: vi.fn((handler: (req: unknown, res: unknown) => Promise<void>) => {
    state.httpHandler = handler;
    return {
      listen: vi.fn((port: number, cb?: () => void) => {
        state.httpListenPort = port;
        cb?.();
      }),
      on: vi.fn(),
      close: vi.fn((cb?: () => void) => {
        state.httpServerClosed = true;
        cb?.();
      }),
    };
  }),
}));

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
function cfg(overrides: Partial<LogCollectorConfig> = {}): LogCollectorConfig {
  return {
    id: 't874',
    type: 'stdout',
    enabled: true,
    batchSize: 100,
    flushInterval: 1_000,
    retryAttempts: 3,
    retryDelay: 100,
    bufferSize: 1000,
    ...overrides,
  };
}

/** 读取真实子类内部的缓冲区 (源码中 _buffer 为 protected) */
function bufOf(c: unknown): LogEntry[] {
  return (c as unknown as { _buffer: LogEntry[] })._buffer;
}

/** 测试用具体 Base 子类: 暴露受保护成员, 被测逻辑仍走真实实现 */
class TestCollector extends BaseLogCollector {
  async doStart(): Promise<void> {}
  async doStop(): Promise<void> {}
  async *collect(): AsyncGenerator<LogEntry[], void, unknown> {
    while (this._isRunning) {
      await new Promise((r) => setTimeout(r, 1000));
      if (this._buffer.length > 0) {
        const entries = [...this._buffer];
        this._buffer = [];
        yield entries;
      }
    }
  }
  make(message: string, level: LogLevel = 'info', metadata: Record<string, unknown> = {}, raw?: string): LogEntry {
    return this.createLogEntry(message, level, metadata, raw);
  }
  async push(entries: LogEntry[]): Promise<void> {
    await this.addToBuffer(entries);
  }
  async flush(): Promise<void> {
    await this.flushBuffer();
  }
  fail(msg: string): void {
    this.handleError(new Error(msg));
  }
  get buffer(): LogEntry[] {
    return this._buffer;
  }
}

function fakeRes() {
  const res = {
    status: 0,
    headers: {} as Record<string, unknown>,
    body: '',
    writeHead(status: number, headers?: Record<string, unknown>) {
      res.status = status;
      if (headers) res.headers = headers;
    },
    end(payload?: string) {
      res.body = payload ?? '';
    },
  };
  return res;
}

function fakeReq(method: string, url: string) {
  const req = new EventEmitter() as EventEmitter & { method: string; url: string };
  req.method = method;
  req.url = url;
  return req;
}

async function driveHttp(method: string, url: string, body?: string) {
  const req = fakeReq(method, url);
  const res = fakeRes();
  const p = state.httpHandler!(req, res);
  if (body !== undefined) req.emit('data', Buffer.from(body, 'utf8'));
  req.emit('end');
  await p;
  return res;
}

const ORIGINAL_CONSOLE = {
  log: console.log,
  error: console.error,
  warn: console.warn,
  info: console.info,
  debug: console.debug,
};

beforeEach(() => {
  state.files.clear();
  state.writeFileCalls.length = 0;
  state.openCalls.length = 0;
  state.accessCalls.length = 0;
  state.watchers.length = 0;
  state.closedWatchers = 0;
  state.closedHandles = 0;
  state.readShouldThrow = false;
  state.httpHandler = null;
  state.httpListenPort = null;
  state.httpServerClosed = false;
});

afterEach(() => {
  vi.useRealTimers();
  console.log = ORIGINAL_CONSOLE.log;
  console.error = ORIGINAL_CONSOLE.error;
  console.warn = ORIGINAL_CONSOLE.warn;
  console.info = ORIGINAL_CONSOLE.info;
  console.debug = ORIGINAL_CONSOLE.debug;
  vi.restoreAllMocks();
});

// ===========================================================================
describe('T874 LogCollectorFactory', () => {
  it.each([
    ['file', FileLogCollector, 'file'],
    ['http', HttpLogCollector, 'http'],
    ['stdout', StdoutLogCollector, 'stdout'],
  ] as const)('create(%s) 返回对应子类实例', (type, Klass, expectedType) => {
    const c = LogCollectorFactory.create(cfg({ type, id: `f-${type}`, filePath: '/tmp/f.log' }));
    expect(c).toBeInstanceOf(Klass);
    expect(c.type).toBe(expectedType);
    expect(c.id).toBe(`f-${type}`);
  });

  it('未知 type 抛 Unsupported collector type (Q12)', () => {
    expect(() => LogCollectorFactory.create(cfg({ type: 'kafka' as never }))).toThrow(
      /Unsupported collector type: kafka/
    );
  });

  it('createMany 返回多个实例并保持顺序', () => {
    const list = LogCollectorFactory.createMany([
      cfg({ type: 'stdout', id: 'a' }),
      cfg({ type: 'http', id: 'b' }),
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toBeInstanceOf(StdoutLogCollector);
    expect(list[1]).toBeInstanceOf(HttpLogCollector);
    expect(list.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('createMany 空数组返回空数组', () => {
    expect(LogCollectorFactory.createMany([])).toEqual([]);
  });
});

// ===========================================================================
describe('T874 BaseLogCollector 生命周期', () => {
  it('start() 置 isRunning=true 并派发 started 事件 {id,type}', async () => {
    const c = new TestCollector('lc-1', 'stdout', cfg({ id: 'lc-1' }));
    const started = vi.fn();
    c.on('started', started);
    await c.start();
    expect(c.getStatus().isRunning).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
    expect(started.mock.calls[0][0]).toEqual({ id: 'lc-1', type: 'stdout' });
  });

  it('重复 start() 抛 already running', async () => {
    const c = new TestCollector('lc-2', 'stdout', cfg());
    await c.start();
    await expect(c.start()).rejects.toThrow(/Collector lc-2 is already running/);
  });

  it('stop() 后 isRunning=false 并派发 stopped 事件', async () => {
    const c = new TestCollector('lc-3', 'stdout', cfg());
    const stopped = vi.fn();
    c.on('stopped', stopped);
    await c.start();
    await c.stop();
    expect(c.getStatus().isRunning).toBe(false);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(stopped.mock.calls[0][0]).toEqual({ id: 'lc-3', type: 'stdout' });
  });

  it('未 start 直接 stop() 是 no-op (不派发 stopped)', async () => {
    const c = new TestCollector('lc-4', 'stdout', cfg());
    const stopped = vi.fn();
    c.on('stopped', stopped);
    await c.stop();
    expect(stopped).not.toHaveBeenCalled();
    expect(c.getStatus().isRunning).toBe(false);
  });

  it('stop() 会把残留缓冲区 flush 出去 (batch 事件)', async () => {
    const c = new TestCollector('lc-5', 'stdout', cfg({ batchSize: 1000 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    await c.push([c.make('a'), c.make('b')]);
    expect(batch).not.toHaveBeenCalled();
    await c.stop();
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0][0] as LogEntry[]).map((e) => e.message)).toEqual(['a', 'b']);
    expect(c.buffer).toHaveLength(0);
  });

  it('start() 会重置统计计数 (errorCount/total/lastHour)', async () => {
    const c = new TestCollector('lc-6', 'stdout', cfg());
    c.on('error', () => {});
    await c.start();
    c.fail('boom');
    await c.push([c.make('x')]);
    expect(c.getStats().totalErrors).toBe(1);
    await c.stop();
    await c.start();
    const s = c.getStats();
    expect(s.totalErrors).toBe(0);
    expect(s.totalCollected).toBe(0);
    expect(s.lastHourCount).toBe(0);
  });
});

// ===========================================================================
describe('T874 BaseLogCollector 状态与统计', () => {
  it('未 start 时 getStatus(): isRunning=false, uptime=0, 无 lastCollection', () => {
    const c = new TestCollector('st-1', 'stdout', cfg());
    const s = c.getStatus();
    expect(s.isRunning).toBe(false);
    expect(s.uptime).toBe(0);
    expect(s.lastCollection).toBeUndefined();
    expect(s.errors).toBe(0);
    expect(s.lastError).toBeUndefined();
  });

  it('start 后 getStatus() 带 lastCollection=Date 且 uptime>=0', async () => {
    const c = new TestCollector('st-2', 'stdout', cfg());
    await c.start();
    const s = c.getStatus();
    expect(s.lastCollection).toBeInstanceOf(Date);
    expect(s.uptime).toBeGreaterThanOrEqual(0);
  });

  it('getStats() 初始全为 0', () => {
    const c = new TestCollector('st-3', 'stdout', cfg());
    expect(c.getStats()).toEqual({
      totalCollected: 0,
      totalErrors: 0,
      avgBatchSize: 0,
      throughput: 0,
      bufferSize: 0,
      lastHourCount: 0,
    });
  });

  it('getStats() 统计 totalCollected / bufferSize / lastHourCount', async () => {
    const c = new TestCollector('st-4', 'stdout', cfg({ batchSize: 1000 }));
    await c.start();
    await c.push([c.make('a'), c.make('b'), c.make('c')]);
    const s = c.getStats();
    expect(s.totalCollected).toBe(3);
    expect(s.bufferSize).toBe(3);
    expect(s.lastHourCount).toBe(3);
  });

  it('Q2: avgBatchSize 分母用当前 buffer.length (totalCollected/max(1,buffer.length))', async () => {
    const c = new TestCollector('st-5', 'stdout', cfg({ batchSize: 1000 }));
    await c.start();
    await c.push([c.make('a'), c.make('b'), c.make('c'), c.make('d')]);
    expect(c.getStats().avgBatchSize).toBe(1); // 4 / max(1,4)
    await c.flush();
    expect(c.getStats().avgBatchSize).toBe(4); // 4 / max(1,0)
  });

  it('Q3: 超过 1 小时后 lastHourCount 被清零', async () => {
    vi.useFakeTimers();
    const c = new TestCollector('st-6', 'stdout', cfg({ batchSize: 1000 }));
    await c.start();
    await c.push([c.make('a')]);
    expect(c.getStats().lastHourCount).toBe(1);
    await vi.advanceTimersByTimeAsync(3_600_001);
    expect(c.getStats().lastHourCount).toBe(0);
  });

  it('getStats() throughput = totalCollected / uptime秒', async () => {
    vi.useFakeTimers();
    const c = new TestCollector('st-7', 'stdout', cfg({ batchSize: 1000 }));
    await c.start();
    await vi.advanceTimersByTimeAsync(2000);
    await c.push([c.make('a'), c.make('b')]);
    expect(c.getStats().throughput).toBeCloseTo(1, 5); // 2 条 / 2 秒
  });
});

// ===========================================================================
describe('T874 BaseLogCollector 事件与监听', () => {
  it('flush 后 emitEvent 派发 log_collected {collectorId,count}', async () => {
    const c = new TestCollector('ev-1', 'stdout', cfg({ batchSize: 1000 }));
    const seen: unknown[] = [];
    c.addEventListener((e) => {
      seen.push(e);
    });
    await c.start();
    await c.push([c.make('a'), c.make('b')]);
    await c.flush();
    expect(seen).toEqual([{ type: 'log_collected', collectorId: 'ev-1', count: 2 }]);
  });

  it('removeEventListener 后不再收到事件', async () => {
    const c = new TestCollector('ev-2', 'stdout', cfg({ batchSize: 1000 }));
    const listener = vi.fn();
    c.addEventListener(listener);
    c.removeEventListener(listener);
    await c.start();
    await c.push([c.make('a')]);
    await c.flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it('监听器抛错被吞掉且不影响 flush (console.error 被调用)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = new TestCollector('ev-3', 'stdout', cfg({ batchSize: 1000 }));
    c.addEventListener(() => {
      throw new Error('listener boom');
    });
    const ok = vi.fn();
    c.addEventListener(ok);
    await c.start();
    await c.push([c.make('a')]);
    await c.flush();
    expect(errSpy).toHaveBeenCalled();
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('handleError 累加 errorCount / 记录 lastError / 派发 error 事件', () => {
    const c = new TestCollector('ev-4', 'stdout', cfg());
    const onError = vi.fn();
    c.on('error', onError);
    c.fail('disk on fire');
    const s = c.getStatus();
    expect(s.errors).toBe(1);
    expect(s.lastError).toBe('disk on fire');
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0][0] as Error).message).toBe('disk on fire');
  });

  it('handleError 同时派发 error 类型的 LogEvent (Q5: 需自行 flush 微任务)', async () => {
    const c = new TestCollector('ev-5', 'stdout', cfg());
    c.on('error', () => {});
    const seen: unknown[] = [];
    c.addEventListener((e) => {
      seen.push(e);
    });
    c.fail('nope');
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    const evt = seen[0] as { type: string; component: string; error: Error };
    expect(evt.type).toBe('error');
    expect(evt.component).toBe('collector:ev-5');
    expect(evt.error.message).toBe('nope');
  });

  it('Q1: id 为 16 位十六进制, 同 message 两次生成不同 id (不去重)', () => {
    const c = new TestCollector('id-1', 'stdout', cfg());
    const a = c.make('same message');
    const b = c.make('same message');
    expect(a.id).toMatch(/^[0-9a-f]{16}$/);
    expect(b.id).toMatch(/^[0-9a-f]{16}$/);
    expect(a.id).not.toBe(b.id);
  });

  it('createLogEntry 的 source 由 type + config.id + metadata 派生', () => {
    const c = new TestCollector('src-1', 'file', cfg({ id: 'src-1' }));
    const e = c.make('m', 'warn', { host: 'h1', service: 'svc', environment: 'prod' });
    expect(e.source).toEqual({ type: 'file', name: 'src-1', host: 'h1', service: 'svc', environment: 'prod' });
    expect(e.level).toBe('warn');
    expect(e.tags).toEqual([]);
    expect(e.timestamp).toBeInstanceOf(Date);
  });

  it('createLogEntry 无 metadata 时 source 的 host/service/environment 为 undefined', () => {
    const c = new TestCollector('src-2', 'stdout', cfg({ id: 'src-2' }));
    const e = c.make('m');
    expect(e.source.host).toBeUndefined();
    expect(e.source.service).toBeUndefined();
    expect(e.source.environment).toBeUndefined();
    expect(e.raw).toBeUndefined();
  });

  it('createLogEntry 保留 raw 原文', () => {
    const c = new TestCollector('src-3', 'stdout', cfg());
    expect(c.make('m', 'info', {}, 'RAW LINE').raw).toBe('RAW LINE');
  });

  it('addToBuffer 达到 batchSize 阈值即自动 flush (batch 事件)', async () => {
    const c = new TestCollector('bf-1', 'stdout', cfg({ batchSize: 2 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    await c.push([c.make('a')]);
    expect(batch).not.toHaveBeenCalled();
    await c.push([c.make('b')]);
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0][0] as LogEntry[]).length).toBe(2);
    expect(c.buffer).toHaveLength(0);
  });

  it('flushBuffer 在缓冲区为空时不派发任何事件', async () => {
    const c = new TestCollector('bf-2', 'stdout', cfg());
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    await c.flush();
    expect(batch).not.toHaveBeenCalled();
  });

  it('Q8: config.bufferSize 未生效, 超过 bufferSize 也不丢弃条目', async () => {
    const c = new TestCollector('bf-3', 'stdout', cfg({ batchSize: 1000, bufferSize: 2 }));
    await c.start();
    await c.push([c.make('a'), c.make('b'), c.make('c'), c.make('d')]);
    expect(c.buffer).toHaveLength(4);
    expect(c.getStats().bufferSize).toBe(4);
  });
});

// ===========================================================================
describe('T874 FileLogCollector', () => {
  it('缺少 filePath 时构造抛错', () => {
    expect(() => new FileLogCollector(cfg({ type: 'file' }))).toThrow(/filePath is required/);
  });

  it('Q6: 文件不存在时 doStart 创建空文件', async () => {
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/app.log', batchSize: 100 }));
    await c.start();
    expect(state.writeFileCalls).toContain('/logs/app.log');
    expect(state.files.get('/logs/app.log')).toBe('');
    await c.stop();
  });

  it('Q6: tail 语义 —— start 时历史行不采集, 只记录当前 offset', async () => {
    state.files.set('/logs/tail.log', 'old line 1\nold line 2\n');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/tail.log', batchSize: 100 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    expect(c.getStats().totalCollected).toBe(0);
    expect(batch).not.toHaveBeenCalled();
    await c.stop();
  });

  it('watch 触发 change 后采集新增行并解析为日志条目', async () => {
    state.files.set('/logs/app2.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/app2.log', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/app2.log', 'hello world\n');
    await state.watchers[0].cb('change');
    expect(c.getStats().totalCollected).toBe(1);
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries[0].message).toBe('hello world');
    expect(entries[0].level).toBe('info');
    expect(entries[0].source.type).toBe('file');
    await c.stop();
  });

  it('新增内容被切分为多行, 空行/空白行被过滤', async () => {
    state.files.set('/logs/app3.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/app3.log', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/app3.log', 'line A\n\n   \nline B\n');
    await state.watchers[0].cb('change');
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries.map((e) => e.message)).toEqual(['line A', 'line B']);
    await c.stop();
  });

  it('JSON 行按 json.message / json.level 解析, metadata 为整个 json', async () => {
    state.files.set('/logs/app4.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/app4.log', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/app4.log', '{"message":"json msg","level":"error","userId":"u1"}\n');
    await state.watchers[0].cb('change');
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries[0].message).toBe('json msg');
    expect(entries[0].level).toBe('error');
    expect(entries[0].metadata.userId).toBe('u1');
    expect(entries[0].raw).toContain('json msg');
    await c.stop();
  });

  it.each([
    ['ERROR something failed', 'error'],
    ['WARN disk almost full', 'warn'],
    ['DEBUG cache hit', 'debug'],
    ['TRACE enter fn', 'trace'],
    ['plain message no level', 'info'],
  ])('纯文本行按级别关键字解析: %s => %s', async (line, level) => {
    state.files.set('/logs/lvl.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/lvl.log', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/lvl.log', `${line}\n`);
    await state.watchers[0].cb('change');
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries[0].level).toBe(level);
    expect(entries[0].message).toBe(line);
    await c.stop();
  });

  it('非法 JSON 行 (以 { 开头) 兜底为 info 级, raw 为原行', async () => {
    state.files.set('/logs/bad.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/bad.log', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/bad.log', '{not-json\n');
    await state.watchers[0].cb('change');
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries[0].level).toBe('info');
    expect(entries[0].message).toBe('{not-json');
    expect(entries[0].raw).toBe('{not-json');
    await c.stop();
  });

  it('读取失败时走 handleError, errorCount 递增且派发 error 事件', async () => {
    state.files.set('/logs/err.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/err.log', batchSize: 100 }));
    const onError = vi.fn();
    c.on('error', onError);
    await c.start();
    state.readShouldThrow = true;
    state.files.set('/logs/err.log', 'x\n');
    await state.watchers[0].cb('change');
    expect(c.getStatus().errors).toBe(1);
    expect(c.getStatus().lastError).toMatch(/simulated read failure/);
    expect(onError).toHaveBeenCalled();
    await c.stop();
  });

  it('Q7: 文件被截断 (size <= offset) 时直接 return, 新内容不采集', async () => {
    state.files.set('/logs/trunc.log', 'aaaa\nbbbb\n');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/trunc.log', batchSize: 100 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/trunc.log', 'aa\n');
    await state.watchers[0].cb('change');
    expect(batch).not.toHaveBeenCalled();
    expect(c.getStats().totalCollected).toBe(0);
    await c.stop();
  });

  it('flushInterval 到期自动 flush 缓冲区', async () => {
    vi.useFakeTimers();
    state.files.set('/logs/tick.log', '');
    const c = new FileLogCollector(
      cfg({ type: 'file', filePath: '/logs/tick.log', batchSize: 1000, flushInterval: 500 })
    );
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    state.files.set('/logs/tick.log', 'tick line\n');
    await state.watchers[0].cb('change');
    expect(batch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0][0] as LogEntry[])[0].message).toBe('tick line');
    await c.stop();
  });

  it('doStop 关闭 watcher / 文件句柄并清除定时器', async () => {
    state.files.set('/logs/stop.log', '');
    const c = new FileLogCollector(cfg({ type: 'file', filePath: '/logs/stop.log', batchSize: 100 }));
    await c.start();
    await c.stop();
    expect(state.closedWatchers).toBe(1);
    expect(state.closedHandles).toBe(1);
    expect(c.getStatus().isRunning).toBe(false);
  });
});

// ===========================================================================
describe('T874 HttpLogCollector', () => {
  it('Q8: doStart 硬编码监听 3000 端口 (不读 config.httpEndpoint)', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', httpEndpoint: 'http://example.com/ingest' }));
    await c.start();
    expect(state.httpListenPort).toBe(3000);
    await c.stop();
  });

  it('POST /logs 单条 JSON => 200 {success:true,received:1}', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    await c.start();
    const res = await driveHttp('POST', '/logs', '{"message":"http msg","level":"warn"}');
    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(res.body)).toEqual({ success: true, received: 1 });
    expect(c.getStats().totalCollected).toBe(1);
    await c.stop();
  });

  it('POST /logs 数组 body => received 为数组长度', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    await c.start();
    const res = await driveHttp('POST', '/logs', '[{"message":"a"},{"message":"b","level":"error"}]');
    expect(JSON.parse(res.body)).toEqual({ success: true, received: 2 });
    await c.stop();
  });

  it('数组 body 的元素分别解析 message / level / metadata', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    await driveHttp('POST', '/logs', '[{"message":"a"},{"message":"b","level":"error"}]');
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries.map((e) => e.level)).toEqual(['info', 'error']);
    expect(entries[0].message).toBe('a');
    await c.stop();
  });

  it('Q9: 非法 JSON body 兜底为 info 级单条, raw 为原 body', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 1 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    const res = await driveHttp('POST', '/logs', 'not-json-body');
    expect(JSON.parse(res.body)).toEqual({ success: true, received: 1 });
    const entries = batch.mock.calls[0][0] as LogEntry[];
    expect(entries[0].level).toBe('info');
    expect(entries[0].message).toBe('not-json-body');
    expect(entries[0].raw).toBe('not-json-body');
    await c.stop();
  });

  it('GET /logs => 404 Not Found', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    await c.start();
    const res = await driveHttp('GET', '/logs');
    expect(res.status).toBe(404);
    expect(res.body).toBe('Not Found');
    expect(c.getStats().totalCollected).toBe(0);
    await c.stop();
  });

  it('POST 其他路径 => 404 Not Found', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    await c.start();
    const res = await driveHttp('POST', '/other', '{"message":"x"}');
    expect(res.status).toBe(404);
    await c.stop();
  });

  it('请求流报错 => 500 Internal Server Error 且 errorCount 递增', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    c.on('error', () => {});
    await c.start();
    const req = fakeReq('POST', '/logs');
    const res = fakeRes();
    const p = state.httpHandler!(req, res);
    req.emit('error', new Error('socket reset'));
    await p;
    expect(res.status).toBe(500);
    expect(res.body).toBe('Internal Server Error');
    expect(c.getStatus().errors).toBe(1);
    await c.stop();
  });

  it('flushInterval 到期自动 flush 缓冲区', async () => {
    vi.useFakeTimers();
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 1000, flushInterval: 500 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    await driveHttp('POST', '/logs', '{"message":"ticking"}');
    expect(batch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(batch).toHaveBeenCalledTimes(1);
    await c.stop();
  });

  it('doStop 关闭 server 并清除定时器', async () => {
    const c = new HttpLogCollector(cfg({ type: 'http', batchSize: 100 }));
    await c.start();
    await c.stop();
    expect(state.httpServerClosed).toBe(true);
    expect(c.getStatus().isRunning).toBe(false);
  });
});

// ===========================================================================
describe('T874 StdoutLogCollector', () => {
  it.each([
    ['log', 'info'],
    ['error', 'error'],
    ['warn', 'warn'],
    ['info', 'info'],
    ['debug', 'debug'],
  ] as const)('console.%s 被劫持并按 %s 级别采集', async (method, level) => {
    const recorded: unknown[][] = [];
    (console as unknown as Record<string, (...a: unknown[]) => void>)[method] = (...a: unknown[]) => {
      recorded.push(a);
    };
    const c = new StdoutLogCollector(cfg({ type: 'stdout', batchSize: 1000 }));
    await c.start();
    (console as unknown as Record<string, (...a: unknown[]) => void>)[method]('hello stdout');
    expect(recorded).toEqual([['hello stdout']]);
    expect(c.getStats().totalCollected).toBe(1);
    const entries = bufOf(c);
    expect(entries[0].level).toBe(level);
    expect(entries[0].message).toBe('hello stdout');
    expect(entries[0].source.type).toBe('stdout');
    await c.stop();
  });

  it('对象参数被 JSON.stringify 后拼进 message', async () => {
    console.log = () => {};
    const c = new StdoutLogCollector(cfg({ type: 'stdout', batchSize: 1000 }));
    await c.start();
    console.log('payload:', { a: 1 });
    const entries = bufOf(c);
    expect(entries[0].message).toBe('payload: {"a":1}');
    expect(entries[0].metadata.args).toEqual(['payload:', '{"a":1}']);
    await c.stop();
  });

  it('多个参数以空格连接, metadata.args 保留逐项字符串', async () => {
    console.log = () => {};
    const c = new StdoutLogCollector(cfg({ type: 'stdout', batchSize: 1000 }));
    await c.start();
    console.log('a', 1, true);
    const entries = bufOf(c);
    expect(entries[0].message).toBe('a 1 true');
    expect(entries[0].metadata.args).toEqual(['a', '1', 'true']);
    await c.stop();
  });

  it('采集到的条目在 flushInterval 到期后被 flush', async () => {
    vi.useFakeTimers();
    console.log = () => {};
    const c = new StdoutLogCollector(cfg({ type: 'stdout', batchSize: 1000, flushInterval: 500 }));
    const batch = vi.fn();
    c.on('batch', batch);
    await c.start();
    console.log('periodic');
    expect(batch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0][0] as LogEntry[])[0].message).toBe('periodic');
    await c.stop();
  });

  it('Q10: doStop 不会还原 console.* (钩子残留, 需手工还原)', async () => {
    console.log = () => {};
    const c = new StdoutLogCollector(cfg({ type: 'stdout', batchSize: 1000 }));
    await c.start();
    const hooked = console.log;
    await c.stop();
    expect(console.log).toBe(hooked);
  });
});
