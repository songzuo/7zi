/**
 * T819 — LogAggregator 全链路集成测试
 *
 * 覆盖：getDefaultConfig 逐字段默认、createLogAggregator 部分配置合并、
 * 真实链路（文件源：临时文件写 JSON 行 → FileLogCollector(watch+周期 flush)
 * → LogAggregator.processBatch/queue → JsonLogParser → MemoryLogStorage
 * → AlertManager.evaluate → log_stored 事件 → LogSearchApi.search / AnalysisEngine）。
 *
 * 无任何 mock 依赖注入；仅 console 沉默/恢复是 StdoutLogCollector 副作用的
 * 对冲。动态等待一律用自定义 poll（轮询+超时），不写固定 sleep。
 * 注意源码事件通道有三条，不要混淆：
 *  - Aggregator 的 addEventListener 回调链（emitEvent）：log_stored / error；
 *  - Aggregator 本身的 EventEmitter 事件：started / stopped / batch(对 storage 'batch' 转发)；
 *  - AlertManager 的 EventEmitter 事件 alert:created 由 Aggregator 原样转发到自身。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { LogAggregator, createLogAggregator, getDefaultConfig } from '../LogAggregator.js';
import { MemoryLogStorage } from '../storage/LogStorage.js';
import { LogAnalysisEngine } from '../analysis/AnalysisEngine.js';
import { AlertManager } from '../alerting/AlertManager.js';
import { LogSearchApi } from '../search/SearchApi.js';
import { StdoutLogCollector } from '../collector/LogCollector.js';
import type {
  LogAggregatorConfig,
  LogEntry,
  LogEvent,
  AlertRuleConfig,
} from '../types.js';

const CONSOLE_METHODS = ['log', 'error', 'warn', 'info', 'debug'] as const;
let savedConsole: Record<string, unknown> = {};

function saveConsole(): void {
  savedConsole = Object.fromEntries(CONSOLE_METHODS.map((m) => [m, console[m]]));
}
function restoreConsole(): void {
  for (const m of CONSOLE_METHODS) {
    (console as unknown as Record<string, unknown>)[m] = savedConsole[m];
  }
}
function silenceConsole(): void {
  for (const m of CONSOLE_METHODS) {
    vi.spyOn(console, m).mockImplementation(() => undefined);
  }
}

/** 轮询等待谓词成立，超时抛错（每 50ms 探一次）。 */
async function pollFor(
  check: () => boolean | Promise<boolean>,
  opts: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const intervalMs = opts.intervalMs ?? 50;
  const label = opts.label ?? 'condition';
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`pollFor timed out after ${timeoutMs}ms waiting for: ${label}`);
}

function wideRange(): { start: Date; end: Date } {
  return { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 3_600_000) };
}

/** 默认 config 的深拷贝基座（Partial → 完整类型，便于逐字段覆盖） */
function baseConfig(overrides: Partial<LogAggregatorConfig> = {}): LogAggregatorConfig {
  return { ...(JSON.parse(JSON.stringify(getDefaultConfig())) as LogAggregatorConfig), ...overrides };
}

function collectorCfg(id = 'file-collector') {
  return {
    id,
    type: 'file' as const,
    enabled: true,
    batchSize: 1,
    flushInterval: 50,
    retryAttempts: 1,
    retryDelay: 10,
    bufferSize: 100,
  };
}

// 数值字段规则（metadata.statusCode gte 1）：在新旧两版 AlertManager 阈值语义下都成立。
// 工作区版（权威源，commit 89e4d02）：触发判定只看 count >= minOccurrences；
// 部署树旧版：额外要求 compareValue(count, operator, value) —— value=1 时 count=1 恰好满足。
// 字符串字段规则（level eq 'error'）仅在工作区版触发，部署树旧版有 typeof==='number' 门挡掉，
// 该语义差异在 T819_报告.md 作为部署树源滞后记录，不在此改源码。
function statusCodeAlertRule(id = 'r-statuscode'): AlertRuleConfig {
  return {
    id,
    name: 'http error status seen',
    enabled: true,
    severity: 'high',
    condition: {
      type: 'threshold',
      field: 'metadata.statusCode',
      operator: 'gte',
      value: 1,
      timeWindow: 60,
      minOccurrences: 1,
    },
    actions: [{ type: 'log', config: {} }],
    throttle: { enabled: false, period: 0, maxAlerts: 0 },
    notification: { channels: [] },
    tags: [],
  };
}

let tmpDirs: string[] = [];

function makeTmpFile(initialLines: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 't819-'));
  tmpDirs.push(dir);
  const file = join(dir, 'app.log');
  writeFileSync(file, initialLines.length ? initialLines.join('\n') + '\n' : '', 'utf8');
  return file;
}

/** 收集一条真实链路用的 JSON 日志行 */
function jsonLine(message: string, level = 'error', extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ timestamp: new Date().toISOString(), level, message, ...extra });
}

async function queryAll(agg: LogAggregator): Promise<LogEntry[]> {
  const res = await agg.storage.query({ timeRange: wideRange() });
  return res.entries;
}

/** 启一个文件源 aggregator：默认大小=1 保证写入后立即进队列。 */
async function startFileAggregator(
  file: string,
  overrides: Partial<LogAggregatorConfig> = {},
): Promise<LogAggregator> {
  const cfg = baseConfig({
    collectors: [{ ...collectorCfg(), filePath: file }],
    performance: { ...(baseConfig().performance), batchSize: 1 },
    ...overrides,
  });
  const agg = createLogAggregator(cfg);
  await agg.start();
  return agg;
}

describe('T819 — getDefaultConfig 逐字段默认', () => {
  const d = getDefaultConfig() as LogAggregatorConfig;

  it('collectors: 恰一个启用的 stdout 收集器且字段齐备', () => {
    expect(d.collectors).toHaveLength(1);
    const c = d.collectors[0];
    expect(c.id).toBe('stdout-collector');
    expect(c.type).toBe('stdout');
    expect(c.enabled).toBe(true);
    expect(c.batchSize).toBe(100);
    expect(c.flushInterval).toBe(5000);
    expect(c.retryAttempts).toBe(3);
    expect(c.retryDelay).toBe(1000);
    expect(c.bufferSize).toBe(1000);
  });

  it('parser: 恰 json/nginx/apache/application 四个且全启用', () => {
    expect(d.parser.map((p) => p.type)).toEqual(['json', 'nginx', 'apache', 'application']);
    expect(d.parser.every((p) => p.enabled)).toBe(true);
  });

  it('storage: memory / 7 天 / logs-* / 1 shard / 1 replica / gzip', () => {
    expect(d.storage.type).toBe('memory');
    expect(d.storage.retentionDays).toBe(7);
    expect(d.storage.indexPattern).toBe('logs-*');
    expect(d.storage.shardCount).toBe(1);
    expect(d.storage.replicaCount).toBe(1);
    expect(d.storage.compressionEnabled).toBe(true);
    expect(d.storage.compressionAlgorithm).toBe('gzip');
  });

  it('analysis: 三段子配置字段齐备', () => {
    expect(d.analysis.enabled).toBe(true);
    expect(d.analysis.anomalyDetection.enabled).toBe(true);
    expect(d.analysis.anomalyDetection.algorithms).toEqual(['zscore']);
    expect(d.analysis.anomalyDetection.sensitivity).toBe(2);
    expect(d.analysis.anomalyDetection.windowSize).toBe(60);
    expect(d.analysis.anomalyDetection.minSamples).toBe(10);
    expect(d.analysis.trendAnalysis.enabled).toBe(true);
    expect(d.analysis.trendAnalysis.methods).toEqual(['linear']);
    expect(d.analysis.trendAnalysis.forecastHorizon).toBe(24);
    expect(d.analysis.trendAnalysis.confidenceLevel).toBe(0.95);
    expect(d.analysis.statisticalReport.enabled).toBe(true);
    expect(d.analysis.statisticalReport.schedule).toBe('0 0 * * *');
    expect(d.analysis.statisticalReport.metrics).toEqual([
      'total_logs',
      'error_rate',
      'avg_response_time',
    ]);
    expect(d.analysis.statisticalReport.comparison).toBe('previous_period');
  });

  it('alerting 为空数组；search 字段齐备', () => {
    expect(d.alerting).toEqual([]);
    expect(d.search.enabled).toBe(true);
    expect(d.search.port).toBe(3001);
    expect(d.search.maxResults).toBe(100);
    expect(d.search.timeout).toBe(30);
    expect(d.search.cacheEnabled).toBe(true);
    expect(d.search.cacheTTL).toBe(300);
    expect(d.search.rateLimit).toEqual({ enabled: true, requestsPerMinute: 60, burstSize: 10 });
  });

  it('performance 与 monitoring 字段齐备', () => {
    expect(d.performance).toEqual({
      maxMemoryMB: 512,
      workerCount: 4,
      batchSize: 100,
      queueSize: 10000,
      processingTimeout: 30000,
    });
    expect(d.monitoring).toEqual({
      enabled: true,
      metricsPort: 9090,
      healthCheckPort: 8080,
      prometheusEnabled: true,
    });
  });

  it('两次调用返回独立对象（改一个不影响另一个）', () => {
    const a = getDefaultConfig() as LogAggregatorConfig;
    const b = getDefaultConfig() as LogAggregatorConfig;
    expect(a).not.toBe(b);
    expect(a.storage).not.toBe(b.storage);
    a.storage.retentionDays = 999;
    expect(b.storage.retentionDays).toBe(7);
  });
});

describe('T819 — createLogAggregator 部分配置合并', () => {
  it('覆盖 storage.type=memory 之外的标量时只改目标字段，其余保持默认', () => {
    const agg = createLogAggregator(
      baseConfig({ storage: { ...baseConfig().storage, retentionDays: 30 } }),
    );
    expect(agg.config.storage.retentionDays).toBe(30);
    expect(agg.config.storage.indexPattern).toBe('logs-*');
    expect(agg.config.performance.batchSize).toBe(100);
  });

  it('完全替换 collectors 数组', () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    expect(agg.config.collectors).toHaveLength(0);
  });

  it('组件转发：真实工厂造的实例类型', () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    expect(agg).toBeInstanceOf(LogAggregator);
    expect(agg.storage).toBeInstanceOf(MemoryLogStorage);
    expect(agg.analysisEngine).toBeInstanceOf(LogAnalysisEngine);
    expect(agg.alertManager).toBeInstanceOf(AlertManager);
    expect(agg.searchApi).toBeInstanceOf(LogSearchApi);
    expect(agg.config.search.port).toBe(3001);
  });

  it('每个实例有独立的 storage（不共享内存存储）', () => {
    const a = createLogAggregator(baseConfig({ collectors: [] }));
    const b = createLogAggregator(baseConfig({ collectors: [] }));
    expect(a.storage).not.toBe(b.storage);
  });

  it('锁定怪癖：未支持的 storage.type 不抛错，工厂回退到 MemoryLogStorage', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const agg = createLogAggregator(
        baseConfig({ storage: { ...baseConfig().storage, type: 'elasticsearch' as never } }),
      );
      expect(agg.storage).toBeInstanceOf(MemoryLogStorage);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('未支持的 collector.type 在 start 时抛错', async () => {
    saveConsole();
    silenceConsole();
    try {
      const agg = createLogAggregator(
        baseConfig({
          collectors: [
            {
              id: 'bad',
              type: 'kafka' as never,
              enabled: true,
              batchSize: 1,
              flushInterval: 50,
              retryAttempts: 1,
              retryDelay: 1,
              bufferSize: 10,
            },
          ],
        }),
      );
      await expect(agg.start()).rejects.toThrow(/Unsupported collector type/);
    } finally {
      restoreConsole();
      vi.restoreAllMocks();
    }
  });
});

describe('T819 — 启停语义与幂等', () => {
  beforeEach(() => {
    saveConsole();
    silenceConsole();
  });
  afterEach(async () => {
    restoreConsole();
    vi.restoreAllMocks();
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    tmpDirs = [];
  });

  it('未 start 时 stop 是无操作', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    await expect(agg.stop()).resolves.toBeUndefined();
    expect(agg.getStatus().isRunning).toBe(false);
  });

  it('start 后 getStatus.isRunning=true 且 parsers 按 type 注册', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    await agg.start();
    expect(agg.getStatus().isRunning).toBe(true);
    expect(agg.parsers.has('json')).toBe(true);
    expect(agg.parsers.has('nginx')).toBe(true);
    expect(agg.parsers.has('apache')).toBe(true);
    expect(agg.parsers.has('application')).toBe(true);
    await agg.stop();
  });

  it('disabled 的 parser 不被注册；disabled 的 collector 不被创建', async () => {
    const agg = createLogAggregator(
      baseConfig({
        collectors: [
          {
            id: 'off-collector',
            type: 'stdout',
            enabled: false,
            batchSize: 1,
            flushInterval: 50,
            retryAttempts: 1,
            retryDelay: 1,
            bufferSize: 10,
          },
        ],
        parser: [
          { type: 'json', enabled: true },
          { type: 'nginx', enabled: false },
        ],
      }),
    );
    await agg.start();
    expect(agg.collectors.size).toBe(0);
    expect(agg.parsers.has('json')).toBe(true);
    expect(agg.parsers.has('nginx')).toBe(false);
    await agg.stop();
  });

  it('重复 start 抛 "already running"', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    await agg.start();
    await expect(agg.start()).rejects.toThrow('LogAggregator is already running');
    await agg.stop();
  });

  it('start 发射 started 事件恰一次，stop 发射 stopped 事件恰一次', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    const onStarted = vi.fn();
    const onStopped = vi.fn();
    agg.on('started', onStarted);
    agg.on('stopped', onStopped);
    await agg.start();
    await agg.stop();
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('stop 后再次 start 可重新运行（start/stop 可复用）', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    await agg.start();
    await agg.stop();
    await agg.start();
    expect(agg.getStatus().isRunning).toBe(true);
    await agg.stop();
    expect(agg.getStatus().isRunning).toBe(false);
  });

  it('重复 stop 幂等：第二次 stop 不再发射 stopped', async () => {
    const agg = createLogAggregator(baseConfig({ collectors: [] }));
    const onStopped = vi.fn();
    agg.on('stopped', onStopped);
    await agg.start();
    await agg.stop();
    await agg.stop();
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('getStatus 形状：collectors/storage/queueSize 字段齐备', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const st = agg.getStatus();
    expect(st.isRunning).toBe(true);
    expect(st.collectors).toHaveLength(1);
    expect(st.collectors[0]).toMatchObject({ id: 'file-collector', type: 'file' });
    expect(st.collectors[0].status).toBeDefined();
    expect((st.storage as { totalEntries: number }).totalEntries).toBe(0);
    expect(typeof st.queueSize).toBe('number');
    await agg.stop();
  });

  it('getHealth：运行中且有 collector 时 healthy', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const h = await agg.getHealth();
    expect(h.checks).toEqual({ running: true, collectors: true, storage: true, queue: true });
    expect(h.status).toBe('healthy');
    await agg.stop();
  });

  it('锁定怪癖：stop 后 getHealth 中 collectors 仍为 true（collectors Map 从不清空）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    await agg.stop();
    expect(agg.collectors.size).toBe(1);
    const h = await agg.getHealth();
    expect(h.checks.collectors).toBe(true);
    expect(h.checks.running).toBe(false);
    expect(h.status).toBe('degraded');
  });
});

describe('T819 — 端到端真链路（文件源 → parse → store → 事件）', () => {
  beforeEach(() => {
    saveConsole();
    silenceConsole();
  });
  afterEach(async () => {
    restoreConsole();
    vi.restoreAllMocks();
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    tmpDirs = [];
  });

  it('追加一行 JSON 日志 → 落入存储，level/message/timestamp 被 parser 覆写', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(file, jsonLine('hello-t819', 'error', { markerField: 'MF1' }) + '\n', 'utf8');

      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored entry' });

      const entries = await queryAll(agg);
      const hit = entries.find((e) => e.message.includes('hello-t819'));
      expect(hit).toBeDefined();
      expect(hit!.level).toBe('error');
      // parser 把 JSON 字段合并进 metadata（parseEntries 的 ...parsedData.fields）
      expect((hit!.metadata as { markerField?: unknown }).markerField).toBe('MF1');
      expect(hit!.timestamp).toBeInstanceOf(Date);
      expect(hit!.parsed?.parser).toBe('json');
      expect(agg.getStatus().queueSize).toBe(0);
    } finally {
      await agg.stop();
    }
  });

  it('addEventListener 收到 log_stored，payload 的 count 等于本批落库数', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const events: LogEvent[] = [];
    agg.addEventListener((e) => {
      events.push(e);
    });
    try {
      appendFileSync(file, jsonLine('evt-t819') + '\n', 'utf8');
      await pollFor(
        () => events.some((e) => e.type === 'log_stored'),
        { label: 'log_stored event' },
      );
      const evt = events.find((e) => e.type === 'log_stored') as Extract<LogEvent, { type: 'log_stored' }>;
      expect(evt.count).toBeGreaterThanOrEqual(1);
      expect(evt.size).toBe(0); // 锁定怪癖：processQueue 硬编码 size: 0
    } finally {
      await agg.stop();
    }
  });

  it('批量追加两行 → 存储条数 ≥2 且两条都在（轮询等齐，不假设合批/分批）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(
        file,
        jsonLine('batch-one-t819', 'info') + '\n' + jsonLine('batch-two-t819', 'warn') + '\n',
        'utf8',
      );
      await pollFor(async () => (await queryAll(agg)).length >= 2, { label: 'two entries stored' });
      const msgs = (await queryAll(agg)).map((e) => e.message);
      expect(msgs.some((m) => m.includes('batch-one-t819'))).toBe(true);
      expect(msgs.some((m) => m.includes('batch-two-t819'))).toBe(true);
    } finally {
      await agg.stop();
    }
  });

  it('普通文本行（非 JSON）→ application parser 兜底处理后也能落库', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(file, 'plain text line t819-no-json\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, {
        label: 'plain entry stored',
      });
      const hit = (await queryAll(agg))[0];
      expect(hit.message).toContain('t819-no-json');
    } finally {
      await agg.stop();
    }
  });

  it('removeEventListener 后不再收到 log_stored', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const listener = vi.fn();
    try {
      agg.addEventListener(listener);
      agg.removeEventListener(listener);
      appendFileSync(file, jsonLine('removed-listener-t819') + '\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored anyway' });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      await agg.stop();
    }
  });

  it('坏的事件监听器抛错不中断处理（emitEvent 内部 catch）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      agg.addEventListener(() => {
        throw new Error('listener boom T819');
      });
      appendFileSync(file, jsonLine('bad-listener-t819') + '\n', 'utf8');
      // 若监听器异常穿透，条目会丢/事件链断；能落库即证明被吞
      await pollFor(async () => (await queryAll(agg)).length >= 1, {
        label: 'stored despite throwing listener',
      });
    } finally {
      await agg.stop();
    }
  });

  it('stop 后不再处理新写入（文件 watcher 已关；轮询窗口内条数不变）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    appendFileSync(file, jsonLine('before-stop-t819') + '\n', 'utf8');
    await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored before stop' });
    await agg.stop();

    const before = (await queryAll(agg)).length;
    appendFileSync(file, jsonLine('after-stop-t819') + '\n', 'utf8');
    // 短窗口轮询：若 watcher 还活着条数就会变；等 1.5s 窗口仍不变才放行
    const start = Date.now();
    while (Date.now() - start < 1500) {
      expect((await queryAll(agg)).length).toBe(before);
      await new Promise((r) => setTimeout(r, 100));
    }
  });
});

describe('T819 — 端到端：analyze / search / alert（真实子组件）', () => {
  beforeEach(() => {
    saveConsole();
    silenceConsole();
  });
  afterEach(async () => {
    restoreConsole();
    vi.restoreAllMocks();
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    tmpDirs = [];
  });

  it('落库后经 searchApi 搜到该条（query 关键词 + total 断言）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(file, jsonLine('searchable-t819-needle') + '\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored' });

      const resp = await agg.searchApi.search({
        query: 'searchable-t819-needle',
        timeRange: wideRange(),
      });
      expect(resp.total).toBeGreaterThanOrEqual(1);
      expect(resp.hits.length).toBeGreaterThanOrEqual(1);
      expect(resp.hits.some((h) => h.entry.message.includes('searchable-t819-needle'))).toBe(true);
      expect(resp.timedOut).toBe(false);
    } finally {
      await agg.stop();
    }
  });

  it('analysisEngine.generateReport 对已落库做真分析（summary.totalLogs>0）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(file, jsonLine('report-t819', 'error') + '\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored' });

      const report = await agg.analysisEngine.generateReport(wideRange());
      expect(report.generatedAt).toBeInstanceOf(Date);
      expect(report.timeRange).toBeDefined();
      expect(report.summary.totalLogs).toBeGreaterThanOrEqual(1);
      expect(report.summary.errorRate).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(report.sections)).toBe(true);
      expect(Array.isArray(report.metrics)).toBe(true);
    } finally {
      await agg.stop();
    }
  });

  it('analysisEngine.detectAnomalies / analyzeTrends 可运行并返回数组', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    try {
      appendFileSync(file, jsonLine('anomaly-src-t819', 'info') + '\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored' });

      const anomalies = await agg.analysisEngine.detectAnomalies(wideRange());
      expect(Array.isArray(anomalies)).toBe(true);
      const trends = await agg.analysisEngine.analyzeTrends(wideRange());
      expect(Array.isArray(trends)).toBe(true);
    } finally {
      await agg.stop();
    }
  });

  it('规则 metadata.statusCode>=1 触发 alert:created（Aggregator 转发事件 + payload 字段）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const created: unknown[] = [];
    agg.on('alert:created', (a) => created.push(a));
    try {
      await agg.alertManager.addRule(statusCodeAlertRule());
      appendFileSync(file, jsonLine('alertme-t819-err', 'error', { statusCode: 503 }) + '\n', 'utf8');

      await pollFor(() => created.length >= 1, { label: 'alert:created forwarded' });
      const alert = created[0] as {
        id: string;
        ruleId: string;
        severity: string;
        status: string;
        title: string;
      };
      expect(alert.ruleId).toBe('r-statuscode');
      expect(alert.severity).toBe('high');
      expect(alert.status).toBe('active');
      expect(typeof alert.id).toBe('string');
      expect(alert.id.length).toBeGreaterThan(0);
      expect(alert.title.length).toBeGreaterThan(0);

      const active = await agg.alertManager.getActiveAlerts();
      expect(active.some((a) => a.id === alert.id)).toBe(true);
    } finally {
      await agg.stop();
    }
  });

  it('同一链路 statusCode=0 不满足规则（evaluate 不误报）', async () => {
    const file = makeTmpFile();
    const agg = await startFileAggregator(file);
    const created: unknown[] = [];
    agg.on('alert:created', (a) => created.push(a));
    try {
      await agg.alertManager.addRule(statusCodeAlertRule('r-zero-check'));
      appendFileSync(file, jsonLine('just-info-t819', 'info', { statusCode: 0 }) + '\n', 'utf8');
      await pollFor(async () => (await queryAll(agg)).length >= 1, { label: 'stored' });
      // 再给 evaluate 一点窗口：落库后的 evaluate 是同步链的一环，短轮询确认无告警
      const start = Date.now();
      while (Date.now() - start < 800) {
        expect(created).toHaveLength(0);
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(await agg.alertManager.getActiveAlerts()).toHaveLength(0);
    } finally {
      await agg.stop();
    }
  });
});

describe('T819 — stdout 源真链路（最简可注入入口）', () => {
  beforeEach(() => {
    saveConsole();
  });
  afterEach(async () => {
    restoreConsole();
    vi.restoreAllMocks();
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    tmpDirs = [];
  });

  it('console.log 一行 → StdoutLogCollector 捕获 → 落入内存存储', async () => {
    const cfg = baseConfig({
      collectors: [
        {
          id: 'stdout-collector',
          type: 'stdout',
          enabled: true,
          batchSize: 1,
          flushInterval: 50,
          retryAttempts: 1,
          retryDelay: 10,
          bufferSize: 100,
        },
      ],
      performance: { ...baseConfig().performance, batchSize: 1 },
    });
    const agg = createLogAggregator(cfg);
    const evaluateSpy = vi.spyOn(agg.alertManager, 'evaluate');
    silenceConsole(); // 必须在 start 后 silence？ collector 在 startup 捕获当前 console.log
    await agg.start();
    // StdoutLogCollector.start 钩走当前 console；上一步 spy 已替换为 no-op，
    // collector 捕获到 spy 的 no-op 作为 original → 不再向真实 stdout 打字
    console.log('stdout-chain-t819');
    try {
      // 注意：start() 自己的 console.log（如 "Started collector: ..."）也会被
      // collector 捕获落库 —— 按消息内容定位本行，而非取 [0]
      await pollFor(
        async () => (await queryAll(agg)).some((e) => e.message.includes('stdout-chain-t819')),
        { label: 'stdout entry stored' },
      );
      const hit = (await queryAll(agg)).find((e) => e.message.includes('stdout-chain-t819'));
      expect(hit).toBeDefined();
      expect(hit!.message).toContain('stdout-chain-t819');
      expect(hit!.source.type).toBe('stdout');
      expect(evaluateSpy).toHaveBeenCalled();
    } finally {
      await agg.stop();
      // 锁定怪癖：StdoutLogCollector.doStop 不还原被钩的 console.* 方法 ——
      // 下面的 restoreConsole 负责把测试环境恢复
    }
  });

  it('collector 实例类型经由工厂为 StdoutLogCollector', () => {
    const cfg = baseConfig({
      collectors: [
        {
          id: 'stdout-collector',
          type: 'stdout',
          enabled: true,
          batchSize: 1,
          flushInterval: 50,
          retryAttempts: 1,
          retryDelay: 10,
          bufferSize: 100,
        },
      ],
    });
    const agg = createLogAggregator(cfg);
    return agg.start().then(async () => {
      const c = agg.collectors.get('stdout-collector');
      expect(c).toBeInstanceOf(StdoutLogCollector);
      await agg.stop();
    });
  });
});
