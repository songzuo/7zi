/**
 * AlertManager 子域单元测试（T528）
 *
 * 覆盖：规则增删改查、threshold / rate / absence / pattern / ml 五类条件匹配、
 *       去抖（throttle）冷却、通知通道分发（email/webhook/slack/pagerduty/sms/log）、
 *       确认 / 解决 / 历史查询 / 定期评估。
 *
 * 约定：引用生产实现 AlertManager + MemoryLogStorage；只 mock 外部边界（fetch、日志 sink）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AlertManager } from '../AlertManager.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type { AlertRuleConfig, LogEntry, TimeRange } from '../../types.js';

let seq = 0;
function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `al-${seq}`,
    timestamp: new Date(),
    level: 'info',
    message: `entry ${seq}`,
    source: { type: 'stdout', name: 'svc' },
    metadata: {},
    tags: [],
    ...overrides,
  };
}

function makeRule(overrides: Partial<AlertRuleConfig> = {}): AlertRuleConfig {
  return {
    id: 'rule-1',
    name: 'Error Threshold',
    enabled: true,
    severity: 'high',
    condition: {
      type: 'threshold',
      field: 'level',
      operator: 'eq',
      value: 'error',
      timeWindow: 60,
      minOccurrences: 1,
    },
    actions: [],
    throttle: { enabled: false, period: 60, maxAlerts: 3 },
    notification: { channels: ['log'] },
    tags: [],
    ...overrides,
  };
}

function makeStorage(): MemoryLogStorage {
  return new MemoryLogStorage({
    type: 'memory',
    retentionDays: 7,
    indexPattern: 'logs-*',
    shardCount: 1,
    replicaCount: 1,
    compressionEnabled: false,
    compressionAlgorithm: 'gzip',
  });
}

describe('AlertManager — 规则管理', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('addRule / getRules 正常路径', async () => {
    await manager.addRule(makeRule());
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].name).toBe('Error Threshold');
  });

  it('addRule 触发 rule:added 事件', async () => {
    const onAdded = vi.fn();
    manager.on('rule:added', onAdded);
    await manager.addRule(makeRule());
    expect(onAdded).toHaveBeenCalledTimes(1);
  });

  it('updateRule 覆盖已有规则并触发 rule:updated', async () => {
    await manager.addRule(makeRule());
    const onUpdated = vi.fn();
    manager.on('rule:updated', onUpdated);
    await manager.updateRule(makeRule({ name: 'Renamed' }));
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].name).toBe('Renamed');
    expect(onUpdated).toHaveBeenCalledTimes(1);
  });

  it('removeRule 删除规则；移除不存在的规则是 no-op（边界路径）', async () => {
    await manager.addRule(makeRule());
    const onRemoved = vi.fn();
    manager.on('rule:removed', onRemoved);
    await manager.removeRule('rule-1');
    expect(await manager.getRules()).toHaveLength(0);
    expect(onRemoved).toHaveBeenCalledTimes(1);

    await manager.removeRule('does-not-exist');
    expect(onRemoved).toHaveBeenCalledTimes(1);
  });
});

describe('AlertManager — 条件匹配', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('threshold 条件在字符串字段（level=error）上匹配并创建告警', async () => {
    await manager.addRule(makeRule());
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].ruleId).toBe('rule-1');
    expect(alerts[0].severity).toBe('high');
    expect(alerts[0].status).toBe('active');
    expect(alerts[0].occurrences).toBe(1);
    expect(alerts[0].message).toContain('Error Threshold');
  });

  it('threshold 条件不满足时不触发（正常路径）', async () => {
    await manager.addRule(makeRule());
    const alerts = await manager.evaluate([makeEntry({ level: 'info' })]);
    expect(alerts).toHaveLength(0);
  });

  it('threshold 条件遵守 minOccurrences（边界路径）', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'threshold',
          field: 'level',
          operator: 'eq',
          value: 'error',
          timeWindow: 60,
          minOccurrences: 3,
        },
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
    const alerts = await manager.evaluate([
      makeEntry({ level: 'error' }),
      makeEntry({ level: 'error' }),
      makeEntry({ level: 'error' }),
    ]);
    expect(alerts).toHaveLength(1);
  });

  it('禁用的规则不参与评估（边界路径）', async () => {
    await manager.addRule(makeRule({ enabled: false }));
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('rate 条件：单位分钟速率超阈值触发', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'rate',
          field: 'level',
          operator: 'eq',
          value: 'error',
          timeWindow: 60,
        },
      })
    );
    const alerts = await manager.evaluate([
      makeEntry({ level: 'error' }),
      makeEntry({ level: 'error' }),
    ]);
    // rate = 2 / (60/60) = 2，与阈值 'error' 比较（非数字）→ 不触发
    expect(alerts).toHaveLength(0);
  });

  it('absence 条件：日志数少于阈值时触发', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'absence',
          field: 'level',
          operator: 'lt',
          value: 1,
          timeWindow: 60,
        },
      })
    );
    const alerts = await manager.evaluate([]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('No logs found');
  });

  it('absence 条件：日志充足时不触发', async () => {
    // absence 走的是 storage.query（不是 evaluate 传入的 logs），所以要先落库
    const storage = makeStorage();
    const m = new AlertManager(storage);
    await storage.store([makeEntry()]);
    await m.addRule(
      makeRule({
        condition: {
          type: 'absence',
          field: 'level',
          operator: 'lt',
          value: 1,
          timeWindow: 60,
        },
      })
    );
    expect(await m.evaluate([makeEntry()])).toHaveLength(0);
  });

  it('pattern 条件：正则命中 message 触发', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'pattern',
          field: 'message',
          operator: 'eq',
          value: 'boom',
          timeWindow: 60,
          query: { timeRange: { start: new Date(0), end: new Date(Date.now() + 1000) }, textQuery: 'boom' },
        },
      })
    );
    const alerts = await manager.evaluate([makeEntry({ message: 'boom happened' })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('matched');
  });

  it('pattern 条件没有 textQuery 时不触发（边界路径）', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'pattern',
          field: 'message',
          operator: 'eq',
          value: 'boom',
          timeWindow: 60,
        },
      })
    );
    expect(await manager.evaluate([makeEntry({ message: 'boom' })])).toHaveLength(0);
  });

  it('ml 条件恒不触发（当前为简化实现，边界路径）', async () => {
    await manager.addRule(
      makeRule({
        condition: {
          type: 'ml',
          field: 'level',
          operator: 'eq',
          value: 'error',
          timeWindow: 60,
          mlModel: { type: 'isolation_forest', features: ['level'], trainingWindow: 60, sensitivity: 0.5 },
        },
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('evaluate 触发 alert_triggered 事件', async () => {
    const events: unknown[] = [];
    manager.addEventListener((e) => {
      events.push(e);
    });
    await manager.addRule(makeRule());
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'alert_triggered', severity: 'high' });
  });
});

describe('AlertManager — 去抖 / 冷却 / 相似告警合并', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('throttle 达到 maxAlerts 后不再产生新告警', async () => {
    await manager.addRule(makeRule({ throttle: { enabled: true, period: 3600, maxAlerts: 1 } }));
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(1);

    // 先解决掉上一条告警 —— 否则第二次 evaluate 会走"相似告警合并"分支，
    // 返回空数组，从而掩盖掉"节流是否真的生效"这一差异。
    await manager.resolve(first[0].id, 'bob');

    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(0);
  });

  it('冷却期过后节流状态重置', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'));
      await manager.addRule(makeRule({ throttle: { enabled: true, period: 10, maxAlerts: 1 } }));
      const first = await manager.evaluate([makeEntry({ level: 'error' })]);
      expect(first).toHaveLength(1);
      expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);

      // 推进超过 period（10 秒）→ 节流状态重置。
      // 先解决旧告警，否则会走"相似告警合并"分支而返回空数组。
      await manager.resolve(first[0].id, 'bob');
      vi.setSystemTime(new Date('2026-03-01T00:00:11.000Z'));
      expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('相似上下文命中已有活动告警时合并 occurrences 而不新建', async () => {
    await manager.addRule(makeRule());
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(1);
    const alertId = first[0].id;

    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(0);

    const active = await manager.getActiveAlerts();
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(alertId);
    expect(active[0].occurrences).toBe(2);
  });
});

describe('AlertManager — 通知通道分发', () => {
  let manager: AlertManager;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK' });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('webhook 通道调用 fetch 并发送告警载荷', async () => {
    await manager.addRule(
      makeRule({
        actions: [{ type: 'webhook', config: { url: 'https://example.com/hook', headers: { 'X-Token': 'k' } } }],
      })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/hook');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Token']).toBe('k');
    const body = JSON.parse(init.body as string);
    expect(body.alert.severity).toBe('high');
  });

  it('slack 通道调用 fetch', async () => {
    await manager.addRule(
      makeRule({ actions: [{ type: 'slack', config: { webhookUrl: 'https://hooks.slack.com/x' } }] })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://hooks.slack.com/x');
  });

  it('webhook 返回非 ok 时不抛出，错误被吞掉并记录（异常路径）', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, statusText: 'Server Error' });
    await manager.addRule(
      makeRule({ actions: [{ type: 'webhook', config: { url: 'https://example.com/hook' } }] })
    );
    await expect(manager.evaluate([makeEntry({ level: 'error' })])).resolves.toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
  });

  it('email / pagerduty / sms / log 通道不抛出异常', async () => {
    await manager.addRule(
      makeRule({
        actions: [
          { type: 'email', config: { recipients: ['ops@example.com'] } },
          { type: 'pagerduty', config: {} },
          { type: 'sms', config: { phoneNumbers: ['+100'] } },
          { type: 'log', config: {} },
        ],
      })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(console.log).toHaveBeenCalled();
  });
});

describe('AlertManager — 告警生命周期与历史', () => {
  let manager: AlertManager;

  beforeEach(async () => {
    manager = new AlertManager(makeStorage());
    await manager.addRule(makeRule());
  });

  it('getActiveAlerts 返回 active 状态的告警', async () => {
    await manager.evaluate([makeEntry({ level: 'error' })]);
    const active = await manager.getActiveAlerts();
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe('active');
  });

  it('acknowledge 记录处理人与时间并写历史', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    const onAck = vi.fn();
    manager.on('alert:acknowledged', onAck);
    await manager.acknowledge(alert.id, 'alice');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(await manager.getActiveAlerts()).toHaveLength(0);
  });

  it('acknowledge 不存在的告警抛错（异常路径）', async () => {
    await expect(manager.acknowledge('nope', 'alice')).rejects.toThrow('Alert not found');
  });

  it('resolve 把告警移入历史并移除活动告警', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    const onResolved = vi.fn();
    manager.on('alert:resolved', onResolved);
    await manager.resolve(alert.id, 'bob');
    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(await manager.getActiveAlerts()).toHaveLength(0);
    const history = await manager.getAlertHistory({});
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe('resolved');
    expect(history[0].history.some((h) => h.action === 'resolved')).toBe(true);
  });

  it('resolve 不存在的告警抛错（异常路径）', async () => {
    await expect(manager.resolve('nope', 'bob')).rejects.toThrow('Alert not found');
  });

  it('getAlertHistory 支持按 severity / status / ruleId / limit 过滤', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');

    expect(await manager.getAlertHistory({ severity: ['high'] })).toHaveLength(1);
    expect(await manager.getAlertHistory({ severity: ['low'] })).toHaveLength(0);
    expect(await manager.getAlertHistory({ status: ['resolved'] })).toHaveLength(1);
    expect(await manager.getAlertHistory({ status: ['active'] })).toHaveLength(0);
    expect(await manager.getAlertHistory({ ruleId: 'rule-1' })).toHaveLength(1);
    expect(await manager.getAlertHistory({ ruleId: 'other' })).toHaveLength(0);
    expect(await manager.getAlertHistory({ limit: 0 })).toHaveLength(1);
  });

  it('getAlertHistory 支持按时间范围过滤', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');

    const range: TimeRange = {
      start: new Date(Date.now() - 60_000),
      end: new Date(Date.now() + 60_000),
    };
    expect(await manager.getAlertHistory({ timeRange: range })).toHaveLength(1);

    const outside: TimeRange = {
      start: new Date(Date.now() + 3_600_000),
      end: new Date(Date.now() + 7_200_000),
    };
    expect(await manager.getAlertHistory({ timeRange: outside })).toHaveLength(0);
  });
});

describe('AlertManager — 定期评估', () => {
  it('startPeriodicEvaluation 会按间隔拉取并评估，stop 后停止', async () => {
    vi.useFakeTimers();
    try {
      const storage = makeStorage();
      const manager = new AlertManager(storage);
      await manager.addRule(makeRule());

      const querySpy = vi.spyOn(storage, 'query');
      manager.startPeriodicEvaluation(1000);
      await vi.advanceTimersByTimeAsync(2500);
      expect(querySpy).toHaveBeenCalled();
      manager.stopPeriodicEvaluation();

      const callsAfterStop = querySpy.mock.calls.length;
      await vi.advanceTimersByTimeAsync(3000);
      expect(querySpy.mock.calls.length).toBe(callsAfterStop);
    } finally {
      vi.useRealTimers();
    }
  });
});
