/**
 * T870 — AlertManager 单元测试
 *
 * 被测源码：src/lib/log-aggregator/alerting/AlertManager.ts（805 行，extends EventEmitter）
 *
 * 测试约定：
 *  - 只桩外部边界：通知发送通道（global fetch）与时间源（vi.useFakeTimers）。
 *  - EventEmitter 本身不桩：事件一律用 manager.on('rule:added', ...) 真订阅；
 *    日志事件（LogEvent）走 addEventListener/removeEventListener 注册表。
 *  - 定时器一律 fake timers，禁止固定 sleep 断言正向结果。
 *  - 被测源码零修改；源码缺陷用「锁定当前实际行为」的方式断言，并在报告标注。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AlertManager } from '../AlertManager.js';
import { MemoryLogStorage } from '../../storage/LogStorage.js';
import type {
  AlertRuleConfig,
  LogEntry,
  LogQuery,
  LogEvent,
  LogStorageConfig,
} from '../../types.js';

/* ------------------------------------------------------------------ */
/* 工厂                                                                  */
/* ------------------------------------------------------------------ */

let seq = 0;

function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seq += 1;
  return {
    id: `t870-${seq}`,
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

const STORAGE_CONFIG: LogStorageConfig = {
  type: 'memory',
  retentionDays: 7,
  indexPattern: 'logs-*',
  shardCount: 1,
  replicaCount: 1,
  compressionEnabled: false,
  compressionAlgorithm: 'gzip',
};

function makeStorage(): MemoryLogStorage {
  return new MemoryLogStorage(STORAGE_CONFIG);
}

/** 直接构造一个完全自定义的 condition，避免工厂覆盖整块时的类型噪音 */
function ruleWithCondition(
  id: string,
  condition: AlertRuleConfig['condition'],
  extra: Partial<AlertRuleConfig> = {}
): AlertRuleConfig {
  return makeRule({ id, condition, ...extra });
}

/* ------------------------------------------------------------------ */
/* 通用桩                                                              */
/* ------------------------------------------------------------------ */

let fetchMock: ReturnType<typeof vi.fn>;
let consoleLogSpy: ReturnType<typeof vi.spyOn>;
let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK' });
  vi.stubGlobal('fetch', fetchMock);
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ================================================================== */
/* 1. 规则管理                                                         */
/* ================================================================== */

describe('T870 AlertManager — 规则新增 / 更新 / 删除 / 枚举', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('addRule：规则被存储，getRules 可枚举出该规则', async () => {
    await manager.addRule(makeRule());
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ id: 'rule-1', name: 'Error Threshold', enabled: true });
  });

  it('addRule：触发 rule:added 事件并携带完整规则对象', async () => {
    const onAdded = vi.fn();
    manager.on('rule:added', onAdded);
    const rule = makeRule();
    await manager.addRule(rule);
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(onAdded.mock.calls[0][0]).toBe(rule);
  });

  it('addRule：同 id 重复添加会覆盖而非产生两条（Map 语义）', async () => {
    await manager.addRule(makeRule({ name: 'first' }));
    await manager.addRule(makeRule({ name: 'second' }));
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].name).toBe('second');
  });

  it('getRules：初始为空，多条规则按插入顺序返回', async () => {
    expect(await manager.getRules()).toHaveLength(0);
    await manager.addRule(makeRule({ id: 'a' }));
    await manager.addRule(makeRule({ id: 'b' }));
    await manager.addRule(makeRule({ id: 'c' }));
    const rules = await manager.getRules();
    expect(rules.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('updateRule：覆盖已存在规则的字段并触发 rule:updated', async () => {
    await manager.addRule(makeRule());
    const onUpdated = vi.fn();
    manager.on('rule:updated', onUpdated);
    await manager.updateRule(makeRule({ name: 'Renamed', severity: 'critical' }));
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].name).toBe('Renamed');
    expect(rules[0].severity).toBe('critical');
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onUpdated.mock.calls[0][0]).toMatchObject({ id: 'rule-1', name: 'Renamed' });
  });

  it('updateRule：对不存在的 id 调用等同于新增（源码 upsert 语义，锁定现状）', async () => {
    const onUpdated = vi.fn();
    manager.on('rule:updated', onUpdated);
    await manager.updateRule(makeRule({ id: 'ghost' }));
    const rules = await manager.getRules();
    expect(rules).toHaveLength(1);
    expect(rules[0].id).toBe('ghost');
    expect(onUpdated).toHaveBeenCalledTimes(1);
  });

  it('removeRule：删除规则并触发 rule:removed（携带被删规则对象）', async () => {
    await manager.addRule(makeRule());
    const onRemoved = vi.fn();
    manager.on('rule:removed', onRemoved);
    await manager.removeRule('rule-1');
    expect(await manager.getRules()).toHaveLength(0);
    expect(onRemoved).toHaveBeenCalledTimes(1);
    expect(onRemoved.mock.calls[0][0]).toMatchObject({ id: 'rule-1' });
  });

  it('removeRule：删除不存在的规则是 no-op，且不发事件', async () => {
    await manager.addRule(makeRule());
    const onRemoved = vi.fn();
    manager.on('rule:removed', onRemoved);
    await manager.removeRule('nope');
    expect(await manager.getRules()).toHaveLength(1);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('removeRule：只移除指定规则，其余规则不受影响', async () => {
    await manager.addRule(makeRule({ id: 'keep' }));
    await manager.addRule(makeRule({ id: 'drop' }));
    await manager.removeRule('drop');
    const rules = await manager.getRules();
    expect(rules.map((r) => r.id)).toEqual(['keep']);
  });
});

/* ================================================================== */
/* 2. 条件判定                                                         */
/* ================================================================== */

describe('T870 AlertManager — threshold 条件', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('threshold：字符串字段 level=error 命中并触发告警', async () => {
    await manager.addRule(makeRule());
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ ruleId: 'rule-1', status: 'active', occurrences: 1 });
    expect(alerts[0].severity).toBe('high');
  });

  it('threshold：数值字段 gt 比较命中嵌套字段 metadata.duration', async () => {
    await manager.addRule(
      ruleWithCondition('rule-dur', {
        type: 'threshold',
        field: 'metadata.duration',
        operator: 'gt',
        value: 100,
        timeWindow: 60,
        minOccurrences: 1,
      })
    );
    const alerts = await manager.evaluate([
      makeEntry({ metadata: { duration: 250 } }),
      makeEntry({ metadata: { duration: 10 } }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].context.matchingCount).toBe(1);
  });

  it('threshold：匹配数少于 minOccurrences 时不触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-3', {
        type: 'threshold',
        field: 'level',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
        minOccurrences: 3,
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
    expect(
      await manager.evaluate([
        makeEntry({ level: 'error' }),
        makeEntry({ level: 'error' }),
        makeEntry({ level: 'error' }),
      ])
    ).toHaveLength(1);
  });

  it('threshold：匹配数恰好等于 minOccurrences 时触发（边界）', async () => {
    await manager.addRule(
      ruleWithCondition('rule-2', {
        type: 'threshold',
        field: 'level',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
        minOccurrences: 2,
      })
    );
    expect(
      await manager.evaluate([makeEntry({ level: 'error' }), makeEntry({ level: 'error' })])
    ).toHaveLength(1);
  });

  it('threshold：minOccurrences 缺省时按 1 处理', async () => {
    await manager.addRule(
      ruleWithCondition('rule-def', {
        type: 'threshold',
        field: 'level',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(1);
  });

  it('threshold：完全没有匹配项时不触发', async () => {
    await manager.addRule(makeRule());
    expect(await manager.evaluate([makeEntry({ level: 'info' })])).toHaveLength(0);
  });

  it('threshold：字段不存在（undefined）时不参与匹配', async () => {
    await manager.addRule(
      ruleWithCondition('rule-missing', {
        type: 'threshold',
        field: 'metadata.notExist',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
        minOccurrences: 1,
      })
    );
    const alerts = await manager.evaluate([makeEntry()]);
    expect(alerts).toHaveLength(0);
  });

  it('threshold：非数字 target 搭配 gt/gte/lt/lte 永远不匹配（compareValue 现状，锁定）', async () => {
    await manager.addRule(
      ruleWithCondition('rule-badop', {
        type: 'threshold',
        field: 'level',
        operator: 'gt',
        value: 'error',
        timeWindow: 60,
        minOccurrences: 1,
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('threshold：neq 操作符在字符串字段上按 !== 语义匹配', async () => {
    await manager.addRule(
      ruleWithCondition('rule-neq', {
        type: 'threshold',
        field: 'level',
        operator: 'neq',
        value: 'error',
        timeWindow: 60,
        minOccurrences: 1,
      })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'warn' })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].context.matchingCount).toBe(1);
  });

  it('disabled 的规则在 evaluate 中被跳过', async () => {
    await manager.addRule(makeRule({ enabled: false }));
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('threshold：告警消息按 condition 模板生成', async () => {
    await manager.addRule(makeRule());
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alert.message).toContain('Alert "Error Threshold" triggered');
    expect(alert.message).toContain('level eq error');
  });
});

describe('T870 AlertManager — rate 条件', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('rate：窗口内速率超过阈值触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-rate', {
        type: 'rate',
        field: 'metadata.duration',
        operator: 'gt',
        value: 2,
        timeWindow: 60,
      })
    );
    const alerts = await manager.evaluate([
      makeEntry({ metadata: { duration: 100 } }),
      makeEntry({ metadata: { duration: 100 } }),
      makeEntry({ metadata: { duration: 100 } }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].context.rate).toBe(3);
    expect(alerts[0].context.matchingCount).toBe(3);
    expect(alerts[0].context.timeWindow).toBe(60);
  });

  it('rate：速率未达阈值不触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-rate-low', {
        type: 'rate',
        field: 'metadata.duration',
        operator: 'gt',
        value: 10,
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([makeEntry({ metadata: { duration: 100 } })])).toHaveLength(0);
  });

  it('rate：窗口之外的日志不计入速率', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    await manager.addRule(
      ruleWithCondition('rule-rate-win', {
        type: 'rate',
        field: 'metadata.duration',
        operator: 'gt',
        value: 0,
        timeWindow: 60,
      })
    );
    const alerts = await manager.evaluate([
      makeEntry({ metadata: { duration: 100 }, timestamp: new Date('2026-12-10T00:00:30.000Z') }),
      makeEntry({ metadata: { duration: 100 }, timestamp: new Date('2026-12-09T23:00:00.000Z') }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].context.matchingCount).toBe(1);
  });

  it('rate：字符串字段 + 比较型 operator 导致字段过滤恒不匹配（源码现状，锁定）', async () => {
    // 源码把同一个 operator/condition.value 既用于「字段过滤」又用于「速率阈值比较」，
    // 而 compareValue 对「非数字 value + 非 eq/neq」直接返回 false，
    // 于是 level='error' 这类字符串字段在 rate 条件下永远匹配不到任何日志。
    await manager.addRule(
      ruleWithCondition('rule-rate-str', {
        type: 'rate',
        field: 'level',
        operator: 'gt',
        value: 'error',
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('rate：非数字阈值导致速率比较恒 false（源码现状，锁定）', async () => {
    await manager.addRule(
      ruleWithCondition('rule-rate-nonnum', {
        type: 'rate',
        field: 'metadata.duration',
        operator: 'gt',
        value: 'error',
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([makeEntry({ metadata: { duration: 100 } })])).toHaveLength(0);
  });
});

describe('T870 AlertManager — absence 条件', () => {
  it('absence：存储为空时触发告警', async () => {
    const manager = new AlertManager(makeStorage());
    await manager.addRule(
      ruleWithCondition('rule-abs', {
        type: 'absence',
        field: 'level',
        operator: 'lt',
        value: 1,
        timeWindow: 60,
      })
    );
    const alerts = await manager.evaluate([]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('No logs found');
    expect(alerts[0].context.logCount).toBe(0);
  });

  it('absence：存储中有日志时不触发', async () => {
    const storage = makeStorage();
    const manager = new AlertManager(storage);
    await storage.store([makeEntry({ timestamp: new Date() })]);
    await manager.addRule(
      ruleWithCondition('rule-abs2', {
        type: 'absence',
        field: 'level',
        operator: 'lt',
        value: 1,
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([])).toHaveLength(0);
  });

  it('absence：使用 condition.query 覆盖默认时间范围查询', async () => {
    const storage = makeStorage();
    const manager = new AlertManager(storage);
    const querySpy = vi.spyOn(storage, 'query');
    const custom: LogQuery = {
      timeRange: { start: new Date('2026-12-01T00:00:00.000Z'), end: new Date('2026-12-02T00:00:00.000Z') },
    };
    await manager.addRule(
      ruleWithCondition('rule-abs3', {
        type: 'absence',
        field: 'level',
        operator: 'lt',
        value: 1,
        timeWindow: 60,
        query: custom,
      })
    );
    await manager.evaluate([]);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(querySpy.mock.calls[0][0]).toBe(custom);
  });

  it('absence：非数字 value 会被兜底为 0，从而永不触发（源码现状，锁定）', async () => {
    const manager = new AlertManager(makeStorage());
    await manager.addRule(
      ruleWithCondition('rule-abs4', {
        type: 'absence',
        field: 'level',
        operator: 'lt',
        value: 'none',
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([])).toHaveLength(0);
  });
});

describe('T870 AlertManager — pattern / ml / 未知条件', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('pattern：textQuery 正则命中 message 时触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-pat', {
        type: 'pattern',
        field: 'message',
        operator: 'eq',
        value: 'boom',
        timeWindow: 60,
        minOccurrences: 1,
        query: {
          timeRange: { start: new Date(0), end: new Date(Date.now() + 1000) },
          textQuery: 'boom',
        },
      })
    );
    const alerts = await manager.evaluate([makeEntry({ message: 'boom happened' })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('matched');
  });

  it('pattern：缺少 textQuery 时不触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-pat2', {
        type: 'pattern',
        field: 'message',
        operator: 'eq',
        value: 'boom',
        timeWindow: 60,
        minOccurrences: 1,
      })
    );
    expect(await manager.evaluate([makeEntry({ message: 'boom' })])).toHaveLength(0);
  });

  it('pattern：非字符串字段值不参与正则匹配', async () => {
    await manager.addRule(
      ruleWithCondition('rule-pat3', {
        type: 'pattern',
        field: 'metadata.statusCode',
        operator: 'eq',
        value: '500',
        timeWindow: 60,
        minOccurrences: 1,
        query: {
          timeRange: { start: new Date(0), end: new Date(Date.now() + 1000) },
          textQuery: '5',
        },
      })
    );
    expect(
      await manager.evaluate([makeEntry({ metadata: { statusCode: 500 } })])
    ).toHaveLength(0);
  });

  it('pattern：正则带 g 标志导致 lastIndex 残留，重复命中被漏计（源码缺陷，锁定当前行为）', async () => {
    await manager.addRule(
      ruleWithCondition('rule-pat4', {
        type: 'pattern',
        field: 'message',
        operator: 'eq',
        value: 'boom',
        timeWindow: 60,
        minOccurrences: 1,
        query: {
          timeRange: { start: new Date(0), end: new Date(Date.now() + 1000) },
          textQuery: 'boom',
        },
      })
    );
    const alerts = await manager.evaluate([
      makeEntry({ message: 'boom one' }),
      makeEntry({ message: 'boom two' }),
    ]);
    expect(alerts).toHaveLength(1);
    // 正确实现应统计到 2 条，实际因 lastIndex 残留只统计到 1 条。
    expect(alerts[0].context.matchingCount).toBe(1);
  });

  it('ml 条件：当前为简化实现，恒不触发', async () => {
    await manager.addRule(
      ruleWithCondition('rule-ml', {
        type: 'ml',
        field: 'level',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
        mlModel: {
          type: 'isolation_forest',
          features: ['level'],
          trainingWindow: 60,
          sensitivity: 0.5,
        },
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });

  it('未知条件类型：走 default 分支不触发（源码现状，锁定）', async () => {
    await manager.addRule(
      ruleWithCondition('rule-unknown', {
        type: 'unknown-type' as AlertRuleConfig['condition']['type'],
        field: 'level',
        operator: 'eq',
        value: 'error',
        timeWindow: 60,
      })
    );
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });
});

/* ================================================================== */
/* 3. 告警实例、事件派发                                               */
/* ================================================================== */

describe('T870 AlertManager — 告警实例创建与事件派发', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('alert:created 事件被触发，携带完整告警实例', async () => {
    const onCreated = vi.fn();
    manager.on('alert:created', onCreated);
    await manager.addRule(makeRule());
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated.mock.calls[0][0]).toBe(alerts[0]);
    expect(onCreated.mock.calls[0][0]).toMatchObject({ status: 'active', severity: 'high' });
  });

  it('告警 id 为 16 位十六进制串（sha256(ruleId-时间戳) 截断）', async () => {
    await manager.addRule(makeRule());
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alert.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('告警 id 在同一毫秒内对同一规则会重复（哈希不含随机量，锁定现状）', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    await manager.addRule(makeRule());
    const [first] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(first.id, 'bob');
    const [second] = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second.id).toBe(first.id);
  });

  it('relatedLogs 最多保留 10 条日志 id', async () => {
    await manager.addRule(makeRule());
    const logs = Array.from({ length: 15 }, () => makeEntry({ level: 'error' }));
    const [alert] = await manager.evaluate(logs);
    expect(alert.relatedLogs).toHaveLength(10);
  });

  it('告警 history 初始包含一条 created 记录', async () => {
    await manager.addRule(makeRule());
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alert.history).toHaveLength(1);
    expect(alert.history[0]).toMatchObject({ action: 'created', details: 'Alert triggered' });
    expect(alert.history[0].user).toBeUndefined();
  });

  it('LogEvent 监听器收到 alert_triggered 事件', async () => {
    const events: LogEvent[] = [];
    manager.addEventListener((e) => {
      events.push(e);
    });
    await manager.addRule(makeRule());
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'alert_triggered',
      alertId: alert.id,
      severity: 'high',
    });
  });

  it('removeEventListener 后不再收到事件', async () => {
    const events: LogEvent[] = [];
    const listener = (e: LogEvent) => {
      events.push(e);
    };
    manager.addEventListener(listener);
    manager.removeEventListener(listener);
    await manager.addRule(makeRule());
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(events).toHaveLength(0);
  });

  it('监听器抛错被吞掉并记录 console.error，不影响其他监听器与 evaluate 结果', async () => {
    const good: LogEvent[] = [];
    manager.addEventListener(() => {
      throw new Error('listener boom');
    });
    manager.addEventListener((e) => {
      good.push(e);
    });
    await manager.addRule(makeRule());
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(good).toHaveLength(1);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('多规则同时命中时按规则遍历顺序逐个触发', async () => {
    await manager.addRule(makeRule({ id: 'r-a' }));
    await manager.addRule(makeRule({ id: 'r-b' }));
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.ruleId)).toEqual(['r-a', 'r-b']);
  });
});

/* ================================================================== */
/* 4. 生命周期：确认 / 解决 / 历史                                     */
/* ================================================================== */

describe('T870 AlertManager — 确认 / 解决 / 历史查询', () => {
  let manager: AlertManager;

  beforeEach(async () => {
    manager = new AlertManager(makeStorage());
    await manager.addRule(makeRule());
  });

  it('getActiveAlerts 只返回 status=active 的告警', async () => {
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(await manager.getActiveAlerts()).toHaveLength(1);
  });

  it('acknowledge：置为 acknowledged、记录处理人并追加历史，触发 alert:acknowledged', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    const onAck = vi.fn();
    manager.on('alert:acknowledged', onAck);
    await manager.acknowledge(alert.id, 'alice');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(onAck.mock.calls[0][0]).toMatchObject({
      status: 'acknowledged',
      acknowledgedBy: 'alice',
    });
    expect(alert.acknowledgedAt).toBeInstanceOf(Date);
    expect(alert.history.some((h) => h.action === 'acknowledged' && h.user === 'alice')).toBe(true);
    expect(await manager.getActiveAlerts()).toHaveLength(0);
  });

  it('acknowledge：不存在的告警抛 Alert not found', async () => {
    await expect(manager.acknowledge('nope', 'alice')).rejects.toThrow('Alert not found');
  });

  it('resolve：置为 resolved、写入 endTime、移入历史并移出活动列表', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    const onResolved = vi.fn();
    manager.on('alert:resolved', onResolved);
    await manager.resolve(alert.id, 'bob');
    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(alert.status).toBe('resolved');
    expect(alert.endTime).toBeInstanceOf(Date);
    expect(await manager.getActiveAlerts()).toHaveLength(0);
    const history = await manager.getAlertHistory({});
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe(alert.id);
  });

  it('resolve：不存在的告警抛 Alert not found', async () => {
    await expect(manager.resolve('nope', 'bob')).rejects.toThrow('Alert not found');
  });

  it('getAlertHistory：按 severity 过滤', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');
    expect(await manager.getAlertHistory({ severity: ['high'] })).toHaveLength(1);
    expect(await manager.getAlertHistory({ severity: ['low'] })).toHaveLength(0);
  });

  it('getAlertHistory：按 status 过滤', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');
    expect(await manager.getAlertHistory({ status: ['resolved'] })).toHaveLength(1);
    expect(await manager.getAlertHistory({ status: ['active'] })).toHaveLength(0);
  });

  it('getAlertHistory：按 ruleId 过滤', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');
    expect(await manager.getAlertHistory({ ruleId: 'rule-1' })).toHaveLength(1);
    expect(await manager.getAlertHistory({ ruleId: 'other' })).toHaveLength(0);
  });

  it('getAlertHistory：按时间范围过滤（区间内命中、区间外落空）', async () => {
    const [alert] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(alert.id, 'bob');
    const inside = await manager.getAlertHistory({
      timeRange: { start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 60_000) },
    });
    expect(inside).toHaveLength(1);
    const outside = await manager.getAlertHistory({
      timeRange: { start: new Date(Date.now() + 3_600_000), end: new Date(Date.now() + 7_200_000) },
    });
    expect(outside).toHaveLength(0);
  });

  it('getAlertHistory：limit 生效时截断到前 N 条', async () => {
    const [a] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(a.id, 'bob');
    const [b] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(b.id, 'bob');
    expect(await manager.getAlertHistory({})).toHaveLength(2);
    expect(await manager.getAlertHistory({ limit: 1 })).toHaveLength(1);
  });

  it('getAlertHistory：limit=0 被当作 falsy 而忽略（源码现状，锁定）', async () => {
    const [a] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(a.id, 'bob');
    expect(await manager.getAlertHistory({ limit: 0 })).toHaveLength(1);
  });

  it('getAlertHistory：按 startTime 倒序（最近的在前）', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    const [a] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(a.id, 'bob');
    vi.setSystemTime(new Date('2026-12-10T01:00:00.000Z'));
    const [b] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.resolve(b.id, 'bob');
    const history = await manager.getAlertHistory({});
    expect(history.map((h) => h.id)).toEqual([b.id, a.id]);
  });
});

/* ================================================================== */
/* 5. 相似告警合并 / 节流                                              */
/* ================================================================== */

describe('T870 AlertManager — 相似告警合并', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('上下文完全相同的重复命中：合并到同一告警并累加 occurrences', async () => {
    await manager.addRule(makeRule());
    const [first] = await manager.evaluate([makeEntry({ level: 'error' })]);
    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(0);
    const active = await manager.getActiveAlerts();
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(first.id);
    expect(active[0].occurrences).toBe(2);
  });

  it('合并时 relatedLogs 继续追加，且不受 10 条上限约束（源码缺陷，锁定当前行为）', async () => {
    await manager.addRule(makeRule());
    await manager.evaluate(Array.from({ length: 8 }, () => makeEntry({ level: 'error' })));
    await manager.evaluate(Array.from({ length: 8 }, () => makeEntry({ level: 'error' })));
    const [active] = await manager.getActiveAlerts();
    // 首次创建时截断到 10 条，合并分支是 push 追加且不再截断 → 实际 16 条。
    expect(active.relatedLogs).toHaveLength(16);
    expect(active.occurrences).toBe(2);
  });

  it('上下文差异过大（matchingCount 不同）时不合并，产生新告警实例', async () => {
    // 固定时间：告警 id = sha256(ruleId + Date.now()) 截断，同一毫秒内必然相同。
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    await manager.addRule(makeRule());
    await manager.evaluate([makeEntry({ level: 'error' })]);
    const second = await manager.evaluate([
      makeEntry({ level: 'error' }),
      makeEntry({ level: 'error' }),
    ]);
    expect(second).toHaveLength(1);
    expect(second[0].occurrences).toBe(1);
    // 缺陷：告警 id = sha256(ruleId-Date.now()) 截断 16 位，同一毫秒内同一规则
    // 生成完全相同的 id，后写入的实例覆盖前一个 → 活动告警只剩 1 条。
    expect(await manager.getActiveAlerts()).toHaveLength(1);
  });

  it('合并发生在告警已 acknowledge 之后：非 active 状态不参与相似匹配', async () => {
    // 固定时间：保证两次创建落在同一毫秒，id 相同。
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    await manager.addRule(makeRule());
    const [first] = await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.acknowledge(first.id, 'alice');
    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(1);
    expect(second[0].status).toBe('active');
    expect(second[0].occurrences).toBe(1);
    // 缺陷：同一毫秒内 id 相同（sha256 只含 ruleId + Date.now()），新实例覆盖旧实例。
    expect(second[0].id).toBe(first.id);
  });

  it('合并分支不会再次执行通知动作（webhook 只被调用一次）', async () => {
    await manager.addRule(
      makeRule({
        actions: [{ type: 'webhook', config: { url: 'https://example.com/hook' } }],
      })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('T870 AlertManager — 节流（throttle）', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('throttle 达到 maxAlerts 后不再产生新告警', async () => {
    await manager.addRule(makeRule({ throttle: { enabled: true, period: 3600, maxAlerts: 1 } }));
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(1);
    await manager.resolve(first[0].id, 'bob');
    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(0);
  });

  it('throttle 关闭时不限制触发次数', async () => {
    await manager.addRule(makeRule({ throttle: { enabled: false, period: 3600, maxAlerts: 1 } }));
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(1);
    await manager.resolve(first[0].id, 'bob');
    const second = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(second).toHaveLength(1);
  });

  it('冷却期（period）过后节流状态重置，允许再次触发', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    await manager.addRule(makeRule({ throttle: { enabled: true, period: 10, maxAlerts: 1 } }));
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(1);
    await manager.resolve(first[0].id, 'bob');
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
    vi.setSystemTime(new Date('2026-12-10T00:00:11.000Z'));
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(1);
  });

  it('throttle 计数按规则 id 隔离，规则 A 的节流不影响规则 B', async () => {
    await manager.addRule(
      makeRule({ id: 'r-a', throttle: { enabled: true, period: 3600, maxAlerts: 1 } })
    );
    await manager.addRule(
      makeRule({ id: 'r-b', throttle: { enabled: true, period: 3600, maxAlerts: 1 } })
    );
    const first = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(first).toHaveLength(2);
    await manager.resolve(first[0].id, 'bob');
    await manager.resolve(first[1].id, 'bob');
    expect(await manager.evaluate([makeEntry({ level: 'error' })])).toHaveLength(0);
  });
});

/* ================================================================== */
/* 6. 通知动作                                                         */
/* ================================================================== */

describe('T870 AlertManager — 通知动作分发', () => {
  let manager: AlertManager;

  beforeEach(() => {
    manager = new AlertManager(makeStorage());
  });

  it('webhook：调用 fetch(POST)，携带自定义 header 与告警载荷', async () => {
    await manager.addRule(
      makeRule({
        actions: [
          { type: 'webhook', config: { url: 'https://example.com/hook', headers: { 'X-Token': 'k' } } },
        ],
      })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/hook');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect((init.headers as Record<string, string>)['X-Token']).toBe('k');
    const body = JSON.parse(init.body as string);
    expect(body.alert).toMatchObject({ severity: 'high', status: 'active', title: 'Error Threshold' });
    expect(body.alert.context).toBeDefined();
  });

  it('webhook：响应非 ok 时错误被吞掉并记录 console.error，evaluate 仍正常返回', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, statusText: 'Server Error' });
    await manager.addRule(
      makeRule({ actions: [{ type: 'webhook', config: { url: 'https://example.com/hook' } }] })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('slack：调用 fetch 且 critical 级别用 danger 颜色', async () => {
    await manager.addRule(
      makeRule({
        severity: 'critical',
        actions: [{ type: 'slack', config: { webhookUrl: 'https://hooks.slack.com/x' } }],
      })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://hooks.slack.com/x');
    const body = JSON.parse(init.body as string);
    expect(body.text).toContain('Error Threshold');
    expect(body.attachments[0].color).toBe('danger');
  });

  it('slack：非 critical 级别使用 warning 颜色', async () => {
    await manager.addRule(
      makeRule({
        severity: 'medium',
        actions: [{ type: 'slack', config: { webhookUrl: 'https://hooks.slack.com/y' } }],
      })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.attachments[0].color).toBe('warning');
  });

  it('slack：响应非 ok 时被 executeActions 捕获并记录', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' });
    await manager.addRule(
      makeRule({ actions: [{ type: 'slack', config: { webhookUrl: 'https://hooks.slack.com/x' } }] })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('email 动作：记录一次包含收件人的日志输出', async () => {
    await manager.addRule(
      makeRule({ actions: [{ type: 'email', config: { recipients: ['ops@example.com'] } }] })
    );
    await manager.evaluate([makeEntry({ level: 'error' })]);
    const emailLogs = consoleLogSpy.mock.calls.filter((c: unknown[]) =>
      String(c[0]).includes('Sending email alert')
    );
    expect(emailLogs).toHaveLength(1);
    expect(String(emailLogs[0][0])).toContain('ops@example.com');
  });

  it('pagerduty / sms / log 动作：均输出日志且不抛错', async () => {
    await manager.addRule(
      makeRule({
        actions: [
          { type: 'pagerduty', config: {} },
          { type: 'sms', config: { phoneNumbers: ['+100'] } },
          { type: 'log', config: {} },
        ],
      })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    const texts = consoleLogSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(texts.some((t: string) => t.includes('Triggering PagerDuty alert'))).toBe(true);
    expect(texts.some((t: string) => t.includes('Sending SMS alert'))).toBe(true);
    expect(texts.some((t: string) => t.startsWith('ALERT:'))).toBe(true);
  });

  it('多个动作按顺序全部执行，单个动作失败不影响后续动作', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await manager.addRule(
      makeRule({
        actions: [
          { type: 'webhook', config: { url: 'https://example.com/hook' } },
          { type: 'log', config: {} },
        ],
      })
    );
    const alerts = await manager.evaluate([makeEntry({ level: 'error' })]);
    expect(alerts).toHaveLength(1);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(consoleLogSpy.mock.calls.some((c: unknown[]) => String(c[0]).startsWith('ALERT:'))).toBe(true);
  });
});

/* ================================================================== */
/* 7. 定期评估生命周期                                                 */
/* ================================================================== */

describe('T870 AlertManager — startPeriodicEvaluation / stopPeriodicEvaluation', () => {
  it('startPeriodicEvaluation：按间隔查询存储并评估，stop 后停止', async () => {
    vi.useFakeTimers();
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
  });

  it('startPeriodicEvaluation：定时回调使用存储结果驱动 evaluate 并产生告警', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    const storage = makeStorage();
    const manager = new AlertManager(storage);
    await manager.addRule(makeRule());
    await storage.store([makeEntry({ level: 'error', timestamp: new Date() })]);
    manager.startPeriodicEvaluation(1000);
    await vi.advanceTimersByTimeAsync(1500);
    const active = await manager.getActiveAlerts();
    expect(active).toHaveLength(1);
    manager.stopPeriodicEvaluation();
  });

  it('stopPeriodicEvaluation：未启动时调用是 no-op，不抛错', () => {
    const manager = new AlertManager(makeStorage());
    expect(() => manager.stopPeriodicEvaluation()).not.toThrow();
  });

  it('startPeriodicEvaluation：存储查询抛错时被捕获并记录 console.error', async () => {
    vi.useFakeTimers();
    const storage = makeStorage();
    const manager = new AlertManager(storage);
    vi.spyOn(storage, 'query').mockRejectedValue(new Error('query boom'));
    manager.startPeriodicEvaluation(1000);
    await vi.advanceTimersByTimeAsync(1500);
    expect(consoleErrorSpy).toHaveBeenCalled();
    manager.stopPeriodicEvaluation();
  });

  it('startPeriodicEvaluation：重复调用会残留旧的 interval（源码仅保存最后一个句柄，锁定现状）', async () => {
    vi.useFakeTimers();
    const storage = makeStorage();
    const manager = new AlertManager(storage);
    const querySpy = vi.spyOn(storage, 'query');
    manager.startPeriodicEvaluation(1000);
    manager.startPeriodicEvaluation(1000);
    await vi.advanceTimersByTimeAsync(1100);
    // 两个 interval 都在跑 → 1000ms 内触发 2 次
    expect(querySpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    manager.stopPeriodicEvaluation();
  });
});
