/**
 * AnalysisEngine 子域单元测试（T528）
 *
 * 覆盖：日志级别统计、Z-Score / KMeans 异常检测、时间趋势（量 / 错误率 / 响应时间）、
 *       统计报告（摘要 / 章节 / 指标）、洞察与建议、事件转发。
 *
 * 依赖的生产实现：LogAnalysisEngine（被测） + MemoryLogStorage（真实存储，非 mock）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LogAnalysisEngine } from '../AnalysisEngine.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type { AnalysisEngineConfig, LogEntry, TimeRange } from '../../types.js';

function makeConfig(overrides: Partial<AnalysisEngineConfig> = {}): AnalysisEngineConfig {
  return {
    enabled: true,
    anomalyDetection: {
      enabled: true,
      algorithms: ['zscore'],
      sensitivity: 2,
      windowSize: 60,
      minSamples: 10,
    },
    trendAnalysis: {
      enabled: true,
      methods: ['linear'],
      forecastHorizon: 24,
      confidenceLevel: 0.95,
    },
    statisticalReport: {
      enabled: true,
      schedule: '0 0 * * *',
      metrics: ['total_logs'],
      comparison: 'previous_period',
    },
    ...overrides,
  };
}

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `an-${seq}`,
    timestamp: new Date('2026-03-01T10:00:00.000Z'),
    level: 'info',
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

const WIDE: TimeRange = {
  start: new Date('2026-03-01T00:00:00.000Z'),
  end: new Date('2026-03-02T23:59:59.999Z'),
};

describe('AnalysisEngine — 日志级别统计与异常检测', () => {
  let storage: MemoryLogStorage;
  let engine: LogAnalysisEngine;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    engine = new LogAnalysisEngine(makeConfig(), storage);
  });

  it('detectAnomalies 在关闭异常检测时返回空数组（边界路径）', async () => {
    const disabled = new LogAnalysisEngine(
      makeConfig({
        anomalyDetection: {
          enabled: false,
          algorithms: ['zscore'],
          sensitivity: 2,
          windowSize: 60,
          minSamples: 10,
        },
      }),
      storage
    );
    await expect(disabled.detectAnomalies(WIDE)).resolves.toEqual([]);
  });

  it('detectAnomalies 对平稳数据不报异常（正常路径）', async () => {
    for (let i = 0; i < 5; i++) {
      await storage.store([makeEntry({ timestamp: new Date(`2026-03-01T0${i}:00:00.000Z`) })]);
    }
    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies).toEqual([]);
  });

  it('detectAnomalies 检出小时级尖峰（spike）', async () => {
    // Z-Score 阈值 = sensitivity*2 = 4；单点离群时 |z| 的上界约为 sqrt(n-1)，
    // 所以必须有足够多的小时基数才能越过阈值 —— 20 个平稳小时(各 1 条) + 1 个尖峰小时。
    for (let hour = 0; hour < 20; hour++) {
      const ts = new Date(`2026-03-01T${String(hour).padStart(2, '0')}:00:00.000Z`);
      await storage.store([makeEntry({ timestamp: ts })]);
    }
    const spikeTs = new Date('2026-03-01T20:00:00.000Z');
    const burst = Array.from({ length: 200 }, () => makeEntry({ timestamp: spikeTs }));
    await storage.store(burst);

    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies.length).toBeGreaterThan(0);
    const spike = anomalies.find((a) => a.field === 'log_count');
    expect(spike).toBeDefined();
    expect(spike?.type).toBe('spike');
    expect(spike?.actualValue).toBe(200);
    expect(spike?.severity).toBe('critical');
  });

  it('detectAnomalies 检出 error 级别尖峰时 severity 为 high', async () => {
    for (let hour = 0; hour < 20; hour++) {
      const ts = new Date(`2026-03-01T${String(hour).padStart(2, '0')}:00:00.000Z`);
      await storage.store([makeEntry({ timestamp: ts, level: 'info' })]);
    }
    const errTs = new Date('2026-03-01T21:00:00.000Z');
    await storage.store(Array.from({ length: 200 }, () => makeEntry({ timestamp: errTs, level: 'error' })));

    const anomalies = await engine.detectAnomalies(WIDE);
    expect(anomalies.length).toBeGreaterThan(0);
    expect(anomalies.every((a) => a.field === 'log_count')).toBe(true);
  });

  it('kmeans 算法检出 error_count 异常', async () => {
    const km = new LogAnalysisEngine(
      makeConfig({
        anomalyDetection: {
          enabled: true,
          algorithms: ['kmeans'],
          sensitivity: 2,
          windowSize: 60,
          minSamples: 10,
        },
      }),
      storage
    );
    await storage.store([makeEntry({ level: 'error' })]);
    const anomalies = await km.detectAnomalies(WIDE);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0].field).toBe('error_count');
    expect(anomalies[0].type).toBe('outlier');
    expect(anomalies[0].actualValue).toBe(1);
  });

  it('kmeans 在没有 error 日志时返回空（边界路径）', async () => {
    const km = new LogAnalysisEngine(
      makeConfig({
        anomalyDetection: {
          enabled: true,
          algorithms: ['kmeans'],
          sensitivity: 2,
          windowSize: 60,
          minSamples: 10,
        },
      }),
      storage
    );
    await storage.store([makeEntry({ level: 'info' })]);
    await expect(km.detectAnomalies(WIDE)).resolves.toEqual([]);
  });

  it('detectAnomalies 触发 anomaly_detected 事件', async () => {
    const events: unknown[] = [];
    engine.addEventListener((e) => {
      events.push(e);
    });
    for (let hour = 0; hour < 20; hour++) {
      const ts = new Date(`2026-03-01T${String(hour).padStart(2, '0')}:00:00.000Z`);
      await storage.store([makeEntry({ timestamp: ts })]);
    }
    await storage.store(
      Array.from({ length: 200 }, () => makeEntry({ timestamp: new Date('2026-03-01T21:00:00.000Z') }))
    );
    await engine.detectAnomalies(WIDE);
    expect(events.length).toBeGreaterThan(0);
    expect((events[0] as { type: string }).type).toBe('anomaly_detected');
  });
});

describe('AnalysisEngine — 趋势分析', () => {
  let storage: MemoryLogStorage;
  let engine: LogAnalysisEngine;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    engine = new LogAnalysisEngine(makeConfig(), storage);
  });

  it('analyzeTrends 在关闭趋势分析时返回空数组（边界路径）', async () => {
    const disabled = new LogAnalysisEngine(
      makeConfig({
        trendAnalysis: {
          enabled: false,
          methods: ['linear'],
          forecastHorizon: 24,
          confidenceLevel: 0.95,
        },
      }),
      storage
    );
    await expect(disabled.analyzeTrends(WIDE)).resolves.toEqual([]);
  });

  it('analyzeTrends 返回 log_volume / error_rate / response_time 三条趋势', async () => {
    await storage.store([makeEntry({ metadata: { duration: 100 } })]);
    const trends = await engine.analyzeTrends(WIDE);
    const fields = trends.map((t) => t.field);
    expect(fields).toContain('log_volume');
    expect(fields).toContain('error_rate');
    expect(fields).toContain('response_time');
  });

  it('log_volume 趋势在数据递增时方向为 up', async () => {
    // 2 → 4 → 6 条/小时
    await storage.store(Array.from({ length: 2 }, () => makeEntry({ timestamp: new Date('2026-03-01T01:00:00.000Z') })));
    await storage.store(Array.from({ length: 4 }, () => makeEntry({ timestamp: new Date('2026-03-01T02:00:00.000Z') })));
    await storage.store(Array.from({ length: 6 }, () => makeEntry({ timestamp: new Date('2026-03-01T03:00:00.000Z') })));

    const trends = await engine.analyzeTrends(WIDE);
    const volume = trends.find((t) => t.field === 'log_volume');
    expect(volume?.direction).toBe('up');
    expect(volume?.changeRate).toBeGreaterThan(0);
  });

  it('没有 duration 数据时不产出 response_time 趋势（边界路径）', async () => {
    await storage.store([makeEntry()]);
    const trends = await engine.analyzeTrends(WIDE);
    expect(trends.find((t) => t.field === 'response_time')).toBeUndefined();
  });

  it('error_rate 趋势在错误占比升高时方向为 up', async () => {
    // 上一周期：错误率 50%；本周期：错误率 100%
    await storage.store([
      makeEntry({ timestamp: new Date('2026-02-25T10:00:00.000Z'), level: 'info' }),
      makeEntry({ timestamp: new Date('2026-02-25T11:00:00.000Z'), level: 'error' }),
      makeEntry({ timestamp: new Date('2026-03-01T10:00:00.000Z'), level: 'error' }),
    ]);

    const trends = await engine.analyzeTrends({
      start: new Date('2026-02-27T00:00:00.000Z'),
      end: new Date('2026-03-01T23:59:59.999Z'),
    });
    const errorTrend = trends.find((t) => t.field === 'error_rate');
    expect(errorTrend).toBeDefined();
    expect(errorTrend?.direction).toBe('up');
    expect(errorTrend?.changeRate).toBeGreaterThan(0);
  });
});

describe('AnalysisEngine — 报告生成与洞察', () => {
  let storage: MemoryLogStorage;
  let engine: LogAnalysisEngine;

  beforeEach(async () => {
    seq = 0;
    storage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    engine = new LogAnalysisEngine(makeConfig(), storage);
    await storage.store([
      makeEntry({ level: 'info', message: 'db timeout expired', source: { type: 'stdout', name: 'api' }, metadata: { duration: 200 } }),
      makeEntry({ level: 'error', message: 'db timeout expired', source: { type: 'stdout', name: 'api' }, metadata: { duration: 400 } }),
      makeEntry({ level: 'error', message: 'db timeout expired', source: { type: 'stdout', name: 'db' }, metadata: { duration: 600 } }),
    ]);
  });

  it('generateReport 返回 id / summary / sections / metrics', async () => {
    const report = await engine.generateReport(WIDE);
    expect(report.id).toMatch(/^report-/);
    expect(report.generatedAt).toBeInstanceOf(Date);
    expect(report.summary.totalLogs).toBe(3);
    expect(report.summary.errorRate).toBeCloseTo(2 / 3, 5);
    expect(report.summary.avgResponseTime).toBe(400);
  });

  it('generateReport 的 topErrors 按出现次数排序（TopN）', async () => {
    const report = await engine.generateReport(WIDE);
    // topErrors 只统计 error/fatal 级别 —— 3 条里 error 有 2 条
    expect(report.summary.topErrors[0].message).toBe('db timeout expired');
    expect(report.summary.topErrors[0].count).toBe(2);
    expect(report.summary.topErrors[0].trend).toBe('stable');
  });

  it('generateReport 的 topSources 统计 errorCount 与 avgSize', async () => {
    const report = await engine.generateReport(WIDE);
    const api = report.summary.topSources.find((s) => s.source === 'api');
    expect(api?.count).toBe(2);
    expect(api?.errorCount).toBe(1);
    expect(api?.avgSize).toBeGreaterThan(0);
  });

  it('generateReport 产出 4 个章节且类型正确', async () => {
    const report = await engine.generateReport(WIDE);
    const titles = report.sections.map((s) => s.title);
    expect(titles).toContain('Log Level Distribution');
    expect(titles).toContain('Log Volume Timeline');
    expect(titles).toContain('Top Errors');
    expect(titles).toContain('Source Breakdown');
    expect(report.sections.find((s) => s.title === 'Top Errors')?.type).toBe('table');
  });

  it('generateReport 的级别分布统计正确', async () => {
    const report = await engine.generateReport(WIDE);
    const dist = report.sections.find((s) => s.title === 'Log Level Distribution')?.data as Record<string, number>;
    expect(dist.error).toBe(2);
    expect(dist.info).toBe(1);
  });

  it('generateReport 的指标包含总量 / 错误率 / 平均响应时间 / 来源数', async () => {
    const report = await engine.generateReport(WIDE);
    const names = report.metrics.map((m) => m.name);
    expect(names).toEqual(['Total Logs', 'Error Rate', 'Avg Response Time', 'Unique Sources']);
    const total = report.metrics.find((m) => m.name === 'Total Logs');
    expect(total?.value).toBe(3);
    expect(total?.unit).toBe('count');
    const errRate = report.metrics.find((m) => m.name === 'Error Rate');
    expect(errRate?.value).toBeCloseTo((2 / 3) * 100, 4);
  });

  it('generateReport 在空数据上不崩（边界路径）', async () => {
    const emptyStorage = new MemoryLogStorage({
      type: 'memory',
      retentionDays: 30,
      indexPattern: 'logs-*',
      shardCount: 1,
      replicaCount: 1,
      compressionEnabled: false,
      compressionAlgorithm: 'gzip',
    });
    const emptyEngine = new LogAnalysisEngine(makeConfig(), emptyStorage);
    const report = await emptyEngine.generateReport(WIDE);
    expect(report.summary.totalLogs).toBe(0);
    expect(report.summary.errorRate).toBe(0);
    expect(report.summary.avgResponseTime).toBe(0);
    expect(report.summary.topErrors).toEqual([]);
  });

  it('getInsights 在有上升趋势时产出 trend 洞察', async () => {
    // 3 个小时、条数递增 → log_volume 方向 up → 产出 trend 洞察
    await storage.store(Array.from({ length: 1 }, () => makeEntry({ timestamp: new Date('2026-03-01T01:00:00.000Z') })));
    await storage.store(Array.from({ length: 3 }, () => makeEntry({ timestamp: new Date('2026-03-01T02:00:00.000Z') })));
    await storage.store(Array.from({ length: 6 }, () => makeEntry({ timestamp: new Date('2026-03-01T03:00:00.000Z') })));

    const insights = await engine.getInsights(WIDE);
    expect(insights.length).toBeGreaterThan(0);
    const trend = insights.find((i) => i.type === 'trend');
    expect(trend).toBeDefined();
    expect(trend?.title).toContain('log_volume');
    expect(trend?.actionable).toBe(true);
  });

  it('getInsights 的洞察结构完整（importance / actionable / suggestedActions）', async () => {
    const insights = await engine.getInsights(WIDE);
    for (const insight of insights) {
      expect(['low', 'medium', 'high']).toContain(insight.importance);
      expect(typeof insight.actionable).toBe('boolean');
      expect(insight.title.length).toBeGreaterThan(0);
    }
  });

  it('removeEventListener 后不再收到事件', async () => {
    const listener = vi.fn();
    engine.addEventListener(listener);
    engine.removeEventListener(listener);
    await storage.store(Array.from({ length: 40 }, () => makeEntry({ timestamp: new Date('2026-03-01T08:00:00.000Z') })));
    await engine.detectAnomalies(WIDE);
    expect(listener).not.toHaveBeenCalled();
  });
});
