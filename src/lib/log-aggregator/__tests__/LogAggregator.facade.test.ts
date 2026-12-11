/**
 * LogAggregator 门面单元测试（T528）
 *
 * 覆盖：门面转发（storage / analysisEngine / alertManager / searchApi / collectors / parsers）、
 *       统一入口（start / stop / 队列处理 / 事件转发 / 健康检查）。
 *
 * 约定：引用生产实现 LogAggregator；只 mock 外部边界（console 日志 sink）。
 *       注意：index.test.ts 已覆盖基础 start/stop，本文件聚焦**子组件转发**与
 *       **统一入口的数据流**（采集 → 解析 → 存储 → 告警）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LogAggregator, createLogAggregator, getDefaultConfig } from '../LogAggregator.js';
import { MemoryLogStorage } from '../storage/LogStorage.js';
import { LogAnalysisEngine } from '../analysis/AnalysisEngine.js';
import { AlertManager } from '../alerting/AlertManager.js';
import { LogSearchApi } from '../search/SearchApi.js';
import type { LogAggregatorConfig, LogEntry } from '../types.js';

function makeConfig(overrides: Partial<LogAggregatorConfig> = {}): LogAggregatorConfig {
  const base = getDefaultConfig() as LogAggregatorConfig;
  return {
    ...base,
    // 收集器全部关闭 —— 本文件只测门面转发与统一入口，不去真实起文件/HTTP 收集器
    collectors: [],
    ...overrides,
  };
}

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `agg-${seq}`,
    timestamp: new Date(),
    level: 'info',
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

describe('LogAggregator — 门面转发', () => {
  let aggregator: LogAggregator;

  beforeEach(() => {
    seq = 0;
    aggregator = createLogAggregator(makeConfig());
  });

  afterEach(async () => {
    await aggregator.stop();
  });

  it('createLogAggregator 返回 LogAggregator 实例', () => {
    expect(aggregator).toBeInstanceOf(LogAggregator);
  });

  it('config getter 返回构造时的配置', () => {
    expect(aggregator.config.storage.type).toBe('memory');
    expect(aggregator.config.performance.batchSize).toBe(100);
  });

  it('storage 转发到 MemoryLogStorage 实例', () => {
    expect(aggregator.storage).toBeInstanceOf(MemoryLogStorage);
  });

  it('analysisEngine 转发到 LogAnalysisEngine 实例', () => {
    expect(aggregator.analysisEngine).toBeInstanceOf(LogAnalysisEngine);
  });

  it('alertManager 转发到 AlertManager 实例', () => {
    expect(aggregator.alertManager).toBeInstanceOf(AlertManager);
  });

  it('searchApi 转发到 LogSearchApi 实例', () => {
    expect(aggregator.searchApi).toBeInstanceOf(LogSearchApi);
  });

  it('collectors / parsers 在 start 前为空映射', () => {
    expect(aggregator.collectors.size).toBe(0);
    expect(aggregator.parsers.size).toBe(0);
  });

  it('getStatus 暴露运行状态与存储统计', () => {
    const status = aggregator.getStatus();
    expect(status.isRunning).toBe(false);
    expect(status.collectors).toHaveLength(0);
    expect(status.queueSize).toBe(0);
    expect((status.storage as { totalEntries: number }).totalEntries).toBe(0);
  });

  it('getHealth 在未运行时为 degraded/unhealthy（边界路径）', async () => {
    const health = await aggregator.getHealth();
    expect(['degraded', 'unhealthy']).toContain(health.status);
    expect(health.checks.running).toBe(false);
    expect(health.checks.collectors).toBe(false);
  });

  it('getHealth 在运行时为 healthy（启用了收集器）', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const withCollector = createLogAggregator(
      makeConfig({
        collectors: [
          {
            id: 'stdout-collector',
            type: 'stdout',
            enabled: true,
            batchSize: 10,
            flushInterval: 1000,
            retryAttempts: 3,
            retryDelay: 100,
            bufferSize: 100,
          },
        ],
      })
    );
    await withCollector.start();
    const health = await withCollector.getHealth();
    expect(health.status).toBe('healthy');
    expect(health.checks.running).toBe(true);
    expect(health.checks.collectors).toBe(true);
    await withCollector.stop();
  });

  it('重复 start 抛错（异常路径）', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await aggregator.start();
    await expect(aggregator.start()).rejects.toThrow('already running');
  });

  it('未运行时 stop 是无操作（边界路径）', async () => {
    await expect(aggregator.stop()).resolves.toBeUndefined();
    expect(aggregator.getStatus().isRunning).toBe(false);
  });
});

describe('LogAggregator — 统一入口（采集→解析→存储→告警）', () => {
  const originalConsole = {
    log: console.log,
    error: console.error,
    warn: console.warn,
    info: console.info,
    debug: console.debug,
  };
  let aggregator: LogAggregator;
  let consoleSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    seq = 0;
    aggregator = createLogAggregator(makeConfig());
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await aggregator.stop();
    // StdoutLogCollector 会永久替换 console.* —— 必须还原，避免污染后续用例
    console.log = originalConsole.log;
    console.error = originalConsole.error;
    console.warn = originalConsole.warn;
    console.info = originalConsole.info;
    console.debug = originalConsole.debug;
    consoleSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('start 会初始化启用的解析器', async () => {
    await aggregator.start();
    expect(aggregator.parsers.size).toBeGreaterThan(0);
    expect(aggregator.parsers.has('json')).toBe(true);
    expect(aggregator.parsers.has('nginx')).toBe(true);
  });

  it('start 触发 started 事件', async () => {
    const onStarted = vi.fn();
    aggregator.on('started', onStarted);
    await aggregator.start();
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it('stop 触发 stopped 事件并清空定时器', async () => {
    const onStopped = vi.fn();
    aggregator.on('stopped', onStopped);
    await aggregator.start();
    await aggregator.stop();
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(aggregator.getStatus().isRunning).toBe(false);
  });

  it('采集的批次会经由统一入口落到存储里（端到端）', async () => {
    // 启用 stdout 收集器：console.log → StdoutLogCollector → 'batch' 事件
    // → LogAggregator.processBatch → processQueue → storage.store
    const cfg = makeConfig({
      collectors: [
        {
          id: 'stdout-collector',
          type: 'stdout',
          enabled: true,
          batchSize: 1,
          flushInterval: 50,
          retryAttempts: 3,
          retryDelay: 100,
          bufferSize: 100,
        },
      ],
      performance: { ...(makeConfig().performance), batchSize: 1 },
    });
    const agg = createLogAggregator(cfg);
    await agg.start();

    console.log('hello aggregator');

    await vi.waitFor(
      () => {
        expect((agg.getStatus().storage as { totalEntries: number }).totalEntries).toBeGreaterThanOrEqual(1);
      },
      { timeout: 5000, interval: 50 }
    );

    const stored = await agg.storage.query({
      timeRange: { start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 60_000) },
    });
    expect(stored.total).toBeGreaterThanOrEqual(1);
    expect(stored.entries.some((e) => e.message.includes('hello aggregator'))).toBe(true);

    await agg.stop();
  });

  it('统一入口在采集后触发告警评估', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'stdout-collector',
          type: 'stdout',
          enabled: true,
          batchSize: 1,
          flushInterval: 50,
          retryAttempts: 3,
          retryDelay: 100,
          bufferSize: 100,
        },
      ],
      performance: { ...(makeConfig().performance), batchSize: 1 },
    });
    const agg = createLogAggregator(cfg);
    const evaluateSpy = vi.spyOn(agg.alertManager, 'evaluate');
    await agg.start();

    console.error('boom');
    await vi.waitFor(() => {
      expect(evaluateSpy).toHaveBeenCalled();
    }, { timeout: 5000, interval: 50 });

    await agg.stop();
  });

  it('addEventListener 收到 log_stored 事件', async () => {
    const cfg = makeConfig({
      collectors: [
        {
          id: 'stdout-collector',
          type: 'stdout',
          enabled: true,
          batchSize: 1,
          flushInterval: 50,
          retryAttempts: 3,
          retryDelay: 100,
          bufferSize: 100,
        },
      ],
      performance: { ...(makeConfig().performance), batchSize: 1 },
    });
    const agg = createLogAggregator(cfg);
    const events: unknown[] = [];
    agg.addEventListener((e) => {
      events.push(e);
    });
    await agg.start();

    console.log('stored event test');
    await vi.waitFor(() => {
      expect(events.some((e) => (e as { type: string }).type === 'log_stored')).toBe(true);
    }, { timeout: 5000, interval: 50 });

    await agg.stop();
  });

  it('事件监听器抛错不会中断处理（异常路径）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    aggregator.addEventListener(() => {
      throw new Error('listener boom');
    });
    await expect(aggregator.start()).resolves.toBeUndefined();
  });

  it('removeEventListener 后不再收到事件', async () => {
    const listener = vi.fn();
    aggregator.addEventListener(listener);
    aggregator.removeEventListener(listener);
    await expect(aggregator.start()).resolves.toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });
});
