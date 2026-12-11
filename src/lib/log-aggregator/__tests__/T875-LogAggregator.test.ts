/**
 * T875 — src/lib/log-aggregator/LogAggregator.ts 正式单元测试
 *
 * 约定：
 *  - 被测对象：LogAggregator 自身的编排逻辑（生命周期 / 队列 / 解析合并 / 事件 / 健康判定）
 *    全部真跑，不 mock 任何内部实现。
 *  - 只桩外部边界通道：collector / parser / storage / analysis / alert / search 六个工厂与
 *    构造类（LogAggregator 在构造函数内部直接 new，源码未提供注入点，故按任务书用
 *    vi.mock 替换这些模块）。同时桩掉 console 与时钟（vi.useFakeTimers）。
 *  - 私有方法（processBatch / processQueue / parseEntries / emitEvent）通过类型断言访问，
 *    与源码现状一致（TS private，运行期可访问）。
 *  - 禁止真实 sleep：定时相关一律 vi.useFakeTimers + advanceTimersByTimeAsync。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import type {
  LogAggregatorConfig,
  LogEntry,
  LogEvent,
  LogLevel,
  LogMetadata,
  LogSource,
} from '../types.js';

// ---------------------------------------------------------------------------
// 桩状态（vi.hoisted：在 vi.mock 工厂里可用）
// ---------------------------------------------------------------------------

const H = vi.hoisted(() => {
  interface StoreCall {
    entries: unknown[];
  }
  const state = {
    /** 每次 LogStorageFactory.create 的入参 */
    storageFactoryCalls: [] as unknown[],
    /** 每次 LogCollectorFactory.create 的入参 */
    collectorFactoryCalls: [] as unknown[],
    /** 每次 LogParserFactory.create 的入参 */
    parserFactoryCalls: [] as unknown[],
    /** storage 实例数组（每次构造一个） */
    storages: [] as any[],
    /** collector 实例数组 */
    collectors: [] as any[],
    /** parser 实例数组 */
    parsers: [] as any[],
    /** alertManager 实例 */
    alertManager: null as any,
    /** searchApi 实例 */
    searchApi: null as any,
    /** analysisEngine 实例 */
    analysisEngine: null as any,
    /** storage 是否以 EventEmitter 身份存在（决定是否触发 storage 'batch' 转发） */
    storageAsEventEmitter: true,
    /** LogParserFactory.detectFormat 的可编程实现 */
    detectFormatImpl: (raw: string): string | null =>
      raw.trim().startsWith('{') ? 'json' : 'application',
    /** 构造期注入的构造器实例（供测试读取调用痕迹） */
    lastStorage: null as any,
  };
  return { state };
});

vi.mock('../collector/LogCollector.js', async () => {
  const { EventEmitter: EE } = await import('events');
  class FakeCollector extends EE {
    id: string;
    type: string;
    config: any;
    startCount = 0;
    stopCount = 0;
    constructor(config: any) {
      super();
      this.config = config;
      this.id = config.id;
      this.type = config.type;
    }
    async start(): Promise<void> {
      this.startCount += 1;
    }
    async stop(): Promise<void> {
      this.stopCount += 1;
    }
    async *collect(): AsyncGenerator<LogEntry[], void, unknown> {
      // 空流
    }
    getStatus() {
      return { isRunning: this.startCount > 0 && this.stopCount === 0, errors: 0 };
    }
    getStats() {
      return { totalEntries: 0, totalSize: 0, errors: 0 };
    }
  }
  return {
    LogCollectorFactory: {
      create(config: any) {
        H.state.collectorFactoryCalls.push(config);
        const c = new FakeCollector(config);
        H.state.collectors.push(c);
        return c;
      },
      createMany(configs: any[]) {
        return configs.map((c: any) => (this as any).create(c));
      },
    },
  };
});

vi.mock('../parser/LogParser.js', async () => {
  class FakeParser {
    type: string;
    config: any;
    parseImpl: (raw: string) => Promise<any> = async () => ({
      fields: {},
      parser: 'fake',
      confidence: 1,
    });
    validateImpl: (parsed: any) => boolean = () => true;
    constructor(config: any) {
      this.config = config;
      this.type = config.type;
    }
    async parse(raw: string) {
      return this.parseImpl(raw);
    }
    detectFormat(raw: string) {
      return H.state.detectFormatImpl(raw);
    }
    validate(parsed: any) {
      return this.validateImpl(parsed);
    }
  }
  return {
    LogParserFactory: {
      create(config: any) {
        H.state.parserFactoryCalls.push(config);
        const p = new FakeParser(config);
        H.state.parsers.push(p);
        return p;
      },
      createMany(configs: any[]) {
        return configs.map((c: any) => (this as any).create(c));
      },
      detectFormat(raw: string) {
        return H.state.detectFormatImpl(raw);
      },
    },
  };
});

vi.mock('../storage/LogStorage.js', async () => {
  const { EventEmitter: EE } = await import('events');
  class FakeStorage extends EE {
    config: any;
    storeCalls: any[][] = [];
    storeImpl: (entries: any[]) => Promise<any> = async (entries) => ({
      success: true,
      stored: entries.length,
      failed: 0,
    });
    queryCalls: any[] = [];
    aggregateCalls: any[] = [];
    constructor(config: any) {
      super();
      this.config = config;
    }
    async store(entries: any[]) {
      this.storeCalls.push(entries);
      return this.storeImpl(entries);
    }
    async query(q: any) {
      this.queryCalls.push(q);
      return { entries: [], total: 0, took: 1, aggregations: {} };
    }
    async aggregate(q: any) {
      this.aggregateCalls.push(q);
      return { buckets: [], total: 0, took: 1 };
    }
    async delete() {
      return { deleted: 0 };
    }
    getStats() {
      return {
        totalEntries: this.storeCalls.reduce((n, c) => n + c.length, 0),
        totalSize: 0,
        partitions: 1,
        indexes: 4,
      };
    }
    async optimize() {}
    async cleanup() {
      return 0;
    }
    async backup() {
      return { success: true, path: '/tmp/x' };
    }
    async restore() {
      return { success: true, restored: 0 };
    }
  }
  class PlainStorage {
    // 非 EventEmitter 版本：用于验证 setupEventForwarding 的 instanceof 分支
    config: any;
    storeCalls: any[][] = [];
    storeImpl: (entries: any[]) => Promise<any> = async (entries) => ({
      success: true,
      stored: entries.length,
      failed: 0,
    });
    queryCalls: any[] = [];
    constructor(config: any) {
      this.config = config;
    }
    async store(entries: any[]) {
      this.storeCalls.push(entries);
      return this.storeImpl(entries);
    }
    async query(q: any) {
      this.queryCalls.push(q);
      return { entries: [], total: 0, took: 1, aggregations: {} };
    }
    async aggregate() {
      return { buckets: [], total: 0, took: 1 };
    }
    async delete() {
      return { deleted: 0 };
    }
    getStats() {
      return { totalEntries: 0, totalSize: 0, partitions: 0, indexes: 0 };
    }
    async optimize() {}
    async cleanup() {
      return 0;
    }
    async backup() {
      return { success: true, path: '/tmp/x' };
    }
    async restore() {
      return { success: true, restored: 0 };
    }
  }
  return {
    LogStorageFactory: {
      create(config: any) {
        H.state.storageFactoryCalls.push(config);
        const s = H.state.storageAsEventEmitter ? new FakeStorage(config) : new PlainStorage(config);
        H.state.storages.push(s);
        H.state.lastStorage = s;
        return s;
      },
    },
  };
});

vi.mock('../analysis/AnalysisEngine.js', async () => {
  const { EventEmitter: EE } = await import('events');
  class FakeAnalysisEngine extends EE {
    config: any;
    storage: any;
    constructor(config: any, storage: any) {
      super();
      this.config = config;
      this.storage = storage;
      H.state.analysisEngine = this;
    }
    async detectAnomalies() {
      return [];
    }
    async analyze() {
      return { summary: {}, trends: [], anomalies: [] };
    }
    async getStats() {
      return { totalLogs: 0, errorRate: 0, avgResponseTime: 0 };
    }
    async generateReport() {
      return { generatedAt: new Date(0), stats: {} };
    }
    addEventListener() {}
    removeEventListener() {}
  }
  return { LogAnalysisEngine: FakeAnalysisEngine };
});

vi.mock('../alerting/AlertManager.js', async () => {
  const { EventEmitter: EE } = await import('events');
  class FakeAlertManager extends EE {
    storage: any;
    evaluateCalls: any[][] = [];
    periodicInterval: number | undefined;
    periodicStopped = false;
    evaluateImpl: (logs: any[]) => Promise<any[]> = async () => [];
    constructor(storage: any) {
      super();
      this.storage = storage;
      H.state.alertManager = this;
    }
    async addRule() {}
    async updateRule() {}
    async removeRule() {}
    async getRules() {
      return [];
    }
    async evaluate(logs: any[]) {
      this.evaluateCalls.push(logs);
      return this.evaluateImpl(logs);
    }
    async getActiveAlerts() {
      return [];
    }
    async acknowledge() {}
    async resolve() {}
    async getAlertHistory() {
      return [];
    }
    startPeriodicEvaluation(intervalMs?: number) {
      this.periodicInterval = intervalMs;
    }
    stopPeriodicEvaluation() {
      this.periodicStopped = true;
    }
  }
  return { AlertManager: FakeAlertManager };
});

vi.mock('../search/SearchApi.js', async () => {
  class FakeSearchApi {
    config: any;
    storage: any;
    stopCount = 0;
    searchCalls: any[] = [];
    constructor(config: any, storage: any) {
      this.config = config;
      this.storage = storage;
      H.state.searchApi = this;
    }
    async search(request: any) {
      this.searchCalls.push(request);
      return { entries: [], total: 0, took: 1, tookMs: 1 };
    }
    async suggest() {
      return { suggestions: [], terms: [] };
    }
    async explain() {
      return { score: 0, description: '', details: [] };
    }
    async validate() {
      return { valid: true, errors: [], warnings: [] };
    }
    stop() {
      this.stopCount += 1;
    }
  }
  return { LogSearchApi: FakeSearchApi };
});

// 被测模块（必须在 mock 之后 import）
import {
  LogAggregator,
  createLogAggregator,
  getDefaultConfig,
} from '../LogAggregator.js';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

let seq = 0;

function makeConfig(overrides: Partial<LogAggregatorConfig> = {}): LogAggregatorConfig {
  const base = getDefaultConfig() as LogAggregatorConfig;
  return {
    ...base,
    collectors: [],
    parser: [],
    ...overrides,
  };
}

function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `t875-${seq}`,
    timestamp: new Date('2026-04-01T10:00:00.000Z'),
    level: 'info' as LogLevel,
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' } as LogSource,
    metadata: {} as LogMetadata,
    tags: [],
    ...overrides,
  };
}

interface Internals {
  processBatch(entries: LogEntry[]): Promise<void>;
  processQueue(): Promise<void>;
  parseEntries(entries: LogEntry[]): Promise<LogEntry[]>;
  emitEvent(event: LogEvent): Promise<void>;
  _processingQueue: LogEntry[];
  _isRunning: boolean;
  _processingTimer?: NodeJS.Timeout;
}

function internalsOf(agg: LogAggregator): Internals {
  return agg as unknown as Internals;
}

beforeEach(() => {
  seq = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-04-01T10:00:00.000Z'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  H.state.storageFactoryCalls = [];
  H.state.collectorFactoryCalls = [];
  H.state.parserFactoryCalls = [];
  H.state.storages = [];
  H.state.collectors = [];
  H.state.parsers = [];
  H.state.alertManager = null;
  H.state.searchApi = null;
  H.state.analysisEngine = null;
  H.state.storageAsEventEmitter = true;
  H.state.detectFormatImpl = (raw: string): string | null =>
    raw.trim().startsWith('{') ? 'json' : 'application';
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. 构造与只读访问器
// ===========================================================================

describe('T875 LogAggregator — 构造与访问器', () => {
  it('构造函数用 config.storage 创建 storage，并把 config 暴露为只读访问器', () => {
    const cfg = makeConfig();
    const agg = new LogAggregator(cfg);
    expect(agg.config).toBe(cfg);
    expect(H.state.storageFactoryCalls).toHaveLength(1);
    expect(H.state.storageFactoryCalls[0]).toBe(cfg.storage);
    expect(agg.storage).toBe(H.state.lastStorage);
  });

  it('构造函数创建的 analysis / alert / search 组件均绑定同一个 storage 实例', () => {
    const agg = new LogAggregator(makeConfig());
    expect(agg.analysisEngine).toBe(H.state.analysisEngine);
    expect(agg.alertManager).toBe(H.state.alertManager);
    expect(agg.searchApi).toBe(H.state.searchApi);
    expect(H.state.analysisEngine.storage).toBe(agg.storage);
    expect(H.state.alertManager.storage).toBe(agg.storage);
    expect(H.state.searchApi.storage).toBe(agg.storage);
  });

  it('collectors / parsers 映射初始为空', () => {
    const agg = new LogAggregator(makeConfig());
    expect(agg.collectors.size).toBe(0);
    expect(agg.parsers.size).toBe(0);
  });

  it('createLogAggregator 返回 LogAggregator 实例且携带同一 config', () => {
    const cfg = makeConfig();
    const agg = createLogAggregator(cfg);
    expect(agg).toBeInstanceOf(LogAggregator);
    expect(agg.config).toBe(cfg);
  });

  it('getDefaultConfig 返回 collectors/parser/storage/search 的默认结构', () => {
    const d = getDefaultConfig();
    expect(d.collectors?.[0]).toMatchObject({ type: 'stdout', enabled: true });
    expect(d.parser?.map((p) => p.type)).toEqual(['json', 'nginx', 'apache', 'application']);
    expect(d.storage).toMatchObject({ type: 'memory', retentionDays: 7 });
    expect(d.performance?.batchSize).toBe(100);
  });

  it('getDefaultConfig 的 search 配置默认开启缓存与限流', () => {
    const d = getDefaultConfig();
    expect(d.search).toMatchObject({ enabled: true, cacheEnabled: true, cacheTTL: 300 });
    expect(d.search?.rateLimit?.enabled).toBe(true);
  });
});

// ===========================================================================
// 2. 生命周期
// ===========================================================================

describe('T875 LogAggregator — 生命周期', () => {
  it('start() 之后 isRunning 为 true 并触发 started 事件', async () => {
    const agg = new LogAggregator(makeConfig());
    const started = vi.fn();
    agg.on('started', started);
    await agg.start();
    expect(internalsOf(agg)._isRunning).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
    expect(agg.getStatus().isRunning).toBe(true);
  });

  it('start() 重复调用抛出 already running 错误', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    await expect(agg.start()).rejects.toThrow('LogAggregator is already running');
  });

  it('stop() 之后 isRunning 为 false 并触发 stopped 事件', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    const stopped = vi.fn();
    agg.on('stopped', stopped);
    await agg.stop();
    expect(internalsOf(agg)._isRunning).toBe(false);
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  it('stop() 在未启动时是空操作（不触发 stopped）', async () => {
    const agg = new LogAggregator(makeConfig());
    const stopped = vi.fn();
    agg.on('stopped', stopped);
    await agg.stop();
    expect(stopped).not.toHaveBeenCalled();
    expect(H.state.searchApi.stopCount).toBe(0);
  });

  it('stop() 会停止所有 collector 并调用 alertManager.stopPeriodicEvaluation 与 searchApi.stop', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'c1',
          type: 'stdout',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
        {
          id: 'c2',
          type: 'file',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    await agg.stop();
    expect(H.state.collectors.every((c: any) => c.stopCount === 1)).toBe(true);
    expect(H.state.alertManager.periodicStopped).toBe(true);
    expect(H.state.searchApi.stopCount).toBe(1);
  });

  it('stop() 之后可以再次 start()（生命周期可重复）', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    await agg.stop();
    await agg.start();
    expect(internalsOf(agg)._isRunning).toBe(true);
    await agg.stop();
  });

  it('start() 为每个 enabled collector 调用工厂并启动实例，映射以 id 为键', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'c1',
          type: 'stdout',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
        {
          id: 'c2',
          type: 'http',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    expect(H.state.collectorFactoryCalls).toHaveLength(2);
    expect(H.state.collectors.every((c: any) => c.startCount === 1)).toBe(true);
    expect([...agg.collectors.keys()]).toEqual(['c1', 'c2']);
    await agg.stop();
  });

  it.each([
    ['file', 'file'],
    ['http', 'http'],
    ['stdout', 'stdout'],
  ] as const)('start() 对 type=%s 的 collector 用对应配置调用工厂', async (type, expected) => {
    const cfg = makeConfig({
      collectors: [
        {
          id: `c-${expected}`,
          type: type as any,
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    expect(H.state.collectorFactoryCalls[0]).toMatchObject({ type: expected });
    await agg.stop();
  });

  it('start() 跳过 disabled 的 collector（不调用工厂、不入映射）', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'off',
          type: 'stdout',
          enabled: false,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    expect(H.state.collectorFactoryCalls).toHaveLength(0);
    expect(agg.collectors.size).toBe(0);
    await agg.stop();
  });

  it('start() 只为 enabled 的 parser 建工厂实例并以 type 为键登记', async () => {
    const cfg = makeConfig({
      parser: [
        { type: 'json', enabled: true },
        { type: 'nginx', enabled: true },
        { type: 'application', enabled: false },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    expect(H.state.parserFactoryCalls.map((c: any) => c.type)).toEqual(['json', 'nginx']);
    expect([...agg.parsers.keys()]).toEqual(['json', 'nginx']);
    await agg.stop();
  });

  it.each([
    ['json'],
    ['nginx'],
    ['apache'],
    ['application'],
  ] as const)('start() 为 enabled parser type=%s 创建实例', async (type) => {
    const cfg = makeConfig({ parser: [{ type, enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    expect(H.state.parserFactoryCalls).toEqual([{ type, enabled: true }]);
    expect(agg.parsers.get(type)).toBeDefined();
    await agg.stop();
  });

  it('start() 以 60000ms 周期启动告警定期评估', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    expect(H.state.alertManager.periodicInterval).toBe(60000);
    await agg.stop();
  });

  it('stop() 清掉处理定时器（推进时间不再触发处理）', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    await internalsOf(agg).processBatch([makeEntry()]);
    expect(agg.getStatus().queueSize).toBe(1);
    await agg.stop();
    const storeCallsBefore = H.state.lastStorage.storeCalls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(H.state.lastStorage.storeCalls.length).toBe(storeCallsBefore);
  });
});

// ===========================================================================
// 3. 日志摄取链路（队列 → 解析 → 存储 → 告警 → 事件）
// ===========================================================================

describe('T875 LogAggregator — 摄取链路', () => {
  it('processBatch 只入队，队列长度反映在 getStatus().queueSize', async () => {
    const agg = new LogAggregator(makeConfig());
    await internalsOf(agg).processBatch([makeEntry(), makeEntry()]);
    expect(agg.getStatus().queueSize).toBe(2);
    expect(H.state.lastStorage.storeCalls).toHaveLength(0);
  });

  it('processBatch 在队列长度达到 batchSize 时立即处理队列', async () => {
    const cfg = makeConfig({ performance: { ...getDefaultConfig()!.performance!, batchSize: 2 } });
    const agg = new LogAggregator(cfg);
    await internalsOf(agg).processBatch([makeEntry(), makeEntry()]);
    expect(agg.getStatus().queueSize).toBe(0);
    expect(H.state.lastStorage.storeCalls).toHaveLength(1);
  });

  it('processQueue 把队列条目交给 storage.store（参数逐项一致）', async () => {
    const agg = new LogAggregator(makeConfig());
    const entry = makeEntry({ message: 'hello' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(H.state.lastStorage.storeCalls).toHaveLength(1);
    expect(H.state.lastStorage.storeCalls[0][0]).toBe(entry);
    expect(agg.getStatus().queueSize).toBe(0);
  });

  it('processQueue 在队列为空时不调用 storage.store', async () => {
    const agg = new LogAggregator(makeConfig());
    await internalsOf(agg).processQueue();
    expect(H.state.lastStorage.storeCalls).toHaveLength(0);
  });

  it('processQueue 存储成功后向自定义监听器派发 log_stored 事件（count/size 逐项）', async () => {
    const agg = new LogAggregator(makeConfig());
    const events: LogEvent[] = [];
    agg.addEventListener((e) => {
      events.push(e);
    });
    await internalsOf(agg).processBatch([makeEntry(), makeEntry()]);
    await internalsOf(agg).processQueue();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: 'log_stored', count: 2, size: 0 });
  });

  it('processQueue 在 stored>0 时触发告警评估，参数为已存储条目', async () => {
    const agg = new LogAggregator(makeConfig());
    const entry = makeEntry();
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(H.state.alertManager.evaluateCalls).toHaveLength(1);
    expect(H.state.alertManager.evaluateCalls[0][0]).toBe(entry);
  });

  it('processQueue 在 stored=0 时不触发告警评估', async () => {
    const agg = new LogAggregator(makeConfig());
    H.state.lastStorage.storeImpl = async () => ({ success: false, stored: 0, failed: 1 });
    await internalsOf(agg).processBatch([makeEntry()]);
    await internalsOf(agg).processQueue();
    expect(H.state.alertManager.evaluateCalls).toHaveLength(0);
  });

  it('processQueue 存储抛错时降级：不抛出，并向监听器派发 error 事件', async () => {
    const agg = new LogAggregator(makeConfig());
    const events: LogEvent[] = [];
    agg.addEventListener((e) => {
      events.push(e);
    });
    H.state.lastStorage.storeImpl = async () => {
      throw new Error('disk full');
    };
    await internalsOf(agg).processBatch([makeEntry()]);
    await expect(internalsOf(agg).processQueue()).resolves.toBeUndefined();
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('error');
    expect((events[0] as any).component).toBe('log-aggregator');
    expect((events[0] as any).error.message).toBe('disk full');
  });

  it('处理定时器每 1000ms 触发一次队列处理', async () => {
    const agg = new LogAggregator(makeConfig());
    await agg.start();
    await internalsOf(agg).processBatch([makeEntry()]);
    expect(H.state.lastStorage.storeCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(H.state.lastStorage.storeCalls).toHaveLength(1);
    await agg.stop();
  });

  it('collector 的 batch 事件把条目送入聚合器队列并最终落库', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'c1',
          type: 'stdout',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
      performance: { ...getDefaultConfig()!.performance!, batchSize: 1 },
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const entry = makeEntry();
    H.state.collectors[0].emit('batch', [entry]);
    await vi.advanceTimersByTimeAsync(0);
    expect(H.state.lastStorage.storeCalls).toHaveLength(1);
    expect(H.state.lastStorage.storeCalls[0][0]).toBe(entry);
    await agg.stop();
  });
});

// ===========================================================================
// 4. raw 解析与字段合并
// ===========================================================================

describe('T875 LogAggregator — raw 解析合并', () => {
  it('带 raw 的条目：解析成功后覆盖 timestamp/level/message', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const parser = H.state.parsers[0];
    parser.parseImpl = async () => ({
      fields: {},
      timestamp: new Date('2026-04-01T12:00:00.000Z'),
      level: 'error' as LogLevel,
      message: 'parsed message',
      parser: 'json',
      confidence: 0.9,
    });
    const entry = makeEntry({ message: 'placeholder', raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.timestamp.toISOString()).toBe('2026-04-01T12:00:00.000Z');
    expect(entry.level).toBe('error');
    expect(entry.message).toBe('parsed message');
    expect(entry.parsed).toMatchObject({ parser: 'json', confidence: 0.9 });
    await agg.stop();
  });

  it('带 raw 的条目：解析结果的 fields 合并进 metadata 且保留原有键', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    H.state.parsers[0].parseImpl = async () => ({
      fields: { extra: 'v', userId: 'u-1' },
      parser: 'json',
      confidence: 1,
    });
    const entry = makeEntry({ metadata: { keep: 'yes' }, raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.metadata.keep).toBe('yes');
    expect(entry.metadata.extra).toBe('v');
    expect(entry.metadata.userId).toBe('u-1');
    await agg.stop();
  });

  it('解析器返回 null 时条目原样落库（不做任何合并）', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    H.state.parsers[0].parseImpl = async () => null;
    const entry = makeEntry({ message: 'unchanged', raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.message).toBe('unchanged');
    expect(entry.parsed).toBeUndefined();
    expect(H.state.lastStorage.storeCalls[0][0]).toBe(entry);
    await agg.stop();
  });

  it('解析器 validate 返回 false 时不合并字段', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    H.state.parsers[0].validateImpl = () => false;
    H.state.parsers[0].parseImpl = async () => ({
      fields: { extra: 'v' },
      message: 'should-not-apply',
      parser: 'json',
      confidence: 1,
    });
    const entry = makeEntry({ metadata: { keep: 'yes' }, raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.message).not.toBe('should-not-apply');
    expect(entry.metadata.extra).toBeUndefined();
    await agg.stop();
  });

  it('detectFormat 返回 null 时跳过解析直接落库', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    H.state.detectFormatImpl = () => null;
    const entry = makeEntry({ raw: 'not a log' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.parsed).toBeUndefined();
    expect(H.state.lastStorage.storeCalls).toHaveLength(1);
    await agg.stop();
  });

  it('detectFormat 命中的 parser 未注册时跳过解析', async () => {
    const cfg = makeConfig({ parser: [] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const entry = makeEntry({ raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.parsed).toBeUndefined();
    await agg.stop();
  });

  it('没有 raw 字段的条目不做解析', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const entry = makeEntry();
    await internalsOf(agg).processBatch([entry]);
    await internalsOf(agg).processQueue();
    expect(entry.parsed).toBeUndefined();
    await agg.stop();
  });

  it('parseEntries 保持条目顺序并逐条返回', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const a = makeEntry({ id: 'a' });
    const b = makeEntry({ id: 'b' });
    const c = makeEntry({ id: 'c' });
    const out = await internalsOf(agg).parseEntries([a, b, c]);
    expect(out.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    await agg.stop();
  });

  it('解析器抛错时 processQueue 走 error 降级路径（不抛出）', async () => {
    const cfg = makeConfig({ parser: [{ type: 'json', enabled: true }] });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const events: LogEvent[] = [];
    agg.addEventListener((e) => {
      events.push(e);
    });
    H.state.parsers[0].parseImpl = async () => {
      throw new Error('parse boom');
    };
    const entry = makeEntry({ raw: '{"a":1}' });
    await internalsOf(agg).processBatch([entry]);
    await expect(internalsOf(agg).processQueue()).resolves.toBeUndefined();
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('error');
    await agg.stop();
  });
});

// ===========================================================================
// 5. 事件转发与监听器管理
// ===========================================================================

describe('T875 LogAggregator — 事件与监听器', () => {
  it('storage 的 batch 事件被转发为聚合器 batch 事件', async () => {
    const agg = new LogAggregator(makeConfig());
    const batch = vi.fn();
    agg.on('batch', batch);
    const entries = [makeEntry()];
    H.state.lastStorage.emit('batch', entries);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toBe(entries);
  });

  it('storage 非 EventEmitter 时不转发 batch 事件', async () => {
    H.state.storageAsEventEmitter = false;
    const agg = new LogAggregator(makeConfig());
    const batch = vi.fn();
    agg.on('batch', batch);
    // PlainStorage 无 emit 能力，这里验证聚合器未注册任何 batch 监听
    expect((H.state.lastStorage as any).on).toBeUndefined();
    expect(batch).not.toHaveBeenCalled();
    expect(agg).toBeInstanceOf(LogAggregator);
  });

  it.each([
    ['alert:created'],
    ['alert:acknowledged'],
    ['alert:resolved'],
  ] as const)('告警事件 %s 被转发为同名聚合器事件', (evt) => {
    const agg = new LogAggregator(makeConfig());
    const spy = vi.fn();
    agg.on(evt, spy);
    const payload = { id: 'a-1', ruleId: 'r-1' };
    H.state.alertManager.emit(evt, payload);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe(payload);
  });

  it('removeEventListener 后对应监听器不再被调用', async () => {
    const agg = new LogAggregator(makeConfig());
    const listener = vi.fn();
    agg.addEventListener(listener);
    agg.removeEventListener(listener);
    await internalsOf(agg).emitEvent({ type: 'log_stored', count: 1, size: 0 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('removeEventListener 对未注册的监听器是安全空操作', () => {
    const agg = new LogAggregator(makeConfig());
    expect(() => agg.removeEventListener(() => undefined)).not.toThrow();
  });

  it('emitEvent 按注册顺序依次调用全部监听器', async () => {
    const agg = new LogAggregator(makeConfig());
    const order: string[] = [];
    agg.addEventListener(() => {
      order.push('first');
    });
    agg.addEventListener(() => {
      order.push('second');
    });
    await internalsOf(agg).emitEvent({ type: 'log_stored', count: 1, size: 0 });
    expect(order).toEqual(['first', 'second']);
  });

  it('emitEvent 等待异步监听器完成', async () => {
    const agg = new LogAggregator(makeConfig());
    let done = false;
    agg.addEventListener(async () => {
      await Promise.resolve();
      done = true;
    });
    await internalsOf(agg).emitEvent({ type: 'log_stored', count: 1, size: 0 });
    expect(done).toBe(true);
  });

  it('单个监听器抛错不影响其它监听器（错误被吞掉并记录）', async () => {
    const agg = new LogAggregator(makeConfig());
    const good = vi.fn();
    agg.addEventListener(() => {
      throw new Error('listener boom');
    });
    agg.addEventListener(good);
    await expect(
      internalsOf(agg).emitEvent({ type: 'log_stored', count: 1, size: 0 })
    ).resolves.toBeUndefined();
    expect(good).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });

  it('多个监听器各自收到同一事件对象', async () => {
    const agg = new LogAggregator(makeConfig());
    const seen: LogEvent[] = [];
    agg.addEventListener((e) => {
      seen.push(e);
    });
    agg.addEventListener((e) => {
      seen.push(e);
    });
    const ev: LogEvent = { type: 'log_stored', count: 3, size: 9 };
    await internalsOf(agg).emitEvent(ev);
    expect(seen).toEqual([ev, ev]);
  });
});

// ===========================================================================
// 6. 状态与健康
// ===========================================================================

describe('T875 LogAggregator — 状态与健康', () => {
  it('getStatus 汇总 collector 列表（id/type/status）与 storage 统计', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'c1',
          type: 'stdout',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const status = agg.getStatus();
    expect(status.collectors).toHaveLength(1);
    expect(status.collectors[0]).toMatchObject({ id: 'c1', type: 'stdout' });
    expect(status.storage).toMatchObject({ totalEntries: 0 });
    expect(status.queueSize).toBe(0);
    await agg.stop();
  });

  it('getStatus 的 queueSize 随入队变化', async () => {
    const agg = new LogAggregator(makeConfig());
    await internalsOf(agg).processBatch([makeEntry()]);
    expect(agg.getStatus().queueSize).toBe(1);
    await internalsOf(agg).processQueue();
    expect(agg.getStatus().queueSize).toBe(0);
  });

  it('getHealth 在运行时且有 collector 时返回 healthy', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'c1',
          type: 'stdout',
          enabled: true,
          batchSize: 10,
          flushInterval: 1000,
          retryAttempts: 1,
          retryDelay: 100,
          bufferSize: 10,
        },
      ],
    });
    const agg = new LogAggregator(cfg);
    await agg.start();
    const h = await agg.getHealth();
    expect(h.status).toBe('healthy');
    expect(h.checks).toEqual({ running: true, collectors: true, storage: true, queue: true });
    await agg.stop();
  });

  it('getHealth 未启动且无 collector 时返回 degraded', async () => {
    const agg = new LogAggregator(makeConfig());
    const h = await agg.getHealth();
    expect(h.status).toBe('degraded');
    expect(h.checks.running).toBe(false);
    expect(h.checks.collectors).toBe(false);
  });

  it('getHealth 在队列超过 10000 时返回 unhealthy', async () => {
    const cfg = makeConfig({
      performance: { ...getDefaultConfig()!.performance!, batchSize: 20000 },
    });
    const agg = new LogAggregator(cfg);
    const many = Array.from({ length: 10000 }, () => makeEntry());
    await internalsOf(agg).processBatch(many);
    const h = await agg.getHealth();
    expect(h.checks.queue).toBe(false);
    expect(h.status).toBe('unhealthy');
  });

  it('getHealth 返回固定四项检查项', async () => {
    const agg = new LogAggregator(makeConfig());
    const h = await agg.getHealth();
    expect(Object.keys(h.checks).sort()).toEqual(['collectors', 'queue', 'running', 'storage']);
  });
});
