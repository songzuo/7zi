/**
 * T869 — log-aggregator/utils/helpers 专项测试
 * 被测: src/lib/log-aggregator/utils/helpers.ts (485 行, 27 个导出)
 * 约定: 不改源码; 源码怪癖只锁定断言 + 报告标注。
 *
 * 怪癖速览 (以源码为准, 全部以断言锁定):
 *  Q1 formatBytes: 负数 → Math.log(负)=NaN → 下标 NaN → "NaN undefined";
 *      1024^6 (PB 以上) → sizes[6] 不存在 → "1 undefined"; 换算基数是 1024。
 *  Q2 formatDuration: 边界为"左闭右开"但用四舍五入 →
 *      59999ms → "60.00s" (不是 1m 0s); 3599999ms → "59m 60s" (秒进位溢出);
 *      3660000ms → "1h 1m"; 负数/NaN → "-5ms" / "NaNms"。
 *  Q3 formatNumber: 不做千分位; Infinity → "InfinityB"(Infinity/1e9.toFixed(1));
 *      -Infinity → "-Infinity"; NaN → "NaN"; 负数原样输出 (如 -1500000)。
 *  Q4 parseTimeRange: 单日期按"本地时区"取整日 (start=本地 00:00:00.000,
 *      end=本地 23:59:59.999), 与 ISO(UTC) 口径不一致;
 *      相对时间用 setMonth/setHours 等本地时间算子, 月份回退有溢出坑
 *      (3-31 last 1 month → 3-02)。
 *  Q5 parseLogLevel: 只 lowercase 不 trim, ' WARN' → 'info'(兜底)。
 *  Q6 getLogLevelWeight: 非法级别返回 undefined (不是数字)。
 *  Q7 createAggregation: options 展开在最后 → 可覆盖 type/field/name。
 *  Q8 calculatePercentile: 索引 = ceil(p/100*n)-1 (上偏百分位),
 *      p=0 → 最小值, p>100 → 被夹到最大值; n=3,p=50 → 2 (上中位数)。
 *  Q9 retry: attempts=0 时 lastError 为 undefined → throw undefined;
 *      退避为 delay*(i+1) 线性递增; 成功即返回不再重试。
 * Q10 throttle: 只做"前导节流", 且**丢弃返回值**(恒 undefined);
 *      debounce: 只做"后沿", 取消前一次定时器。
 * Q11 truncate: maxLength < suffix.length 时 substring(0, 负数) → ''，
 *      结果长度反而超过 maxLength。
 * Q12 deepMerge: 数组整体覆盖不合并; null/undefined 直接覆盖;
 *      不修改入参 (浅拷贝 + 递归新对象)。
 * Q13 sortBy: 字符串用 localeCompare (受 locale 影响); 不修改原数组。
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  formatTimeRange,
  parseTimeRange,
  formatBytes,
  formatDuration,
  formatNumber,
  parseLogLevel,
  getLogLevelWeight,
  compareLogLevels,
  meetsLogLevelThreshold,
  createFilter,
  mergeFilters,
  createAggregation,
  calculatePercentile,
  calculateStats,
  processBatch,
  throttle,
  debounce,
  retry,
  deepMerge,
  generateId,
  isValidJson,
  safeJsonParse,
  escapeRegex,
  truncate,
  groupBy,
  sortBy,
  uniqueBy,
} from '../helpers.js';
import type { LogLevel, TimeRange } from '../../types.js';

// ---------------------------------------------------------------------------
// 固定时间：相对时间解析依赖 `new Date()`
// ---------------------------------------------------------------------------
const FIXED_NOW = new Date('2024-06-15T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
describe('T869 helpers — formatTimeRange / parseTimeRange', () => {
  const utcRange = (start: string, end: string): TimeRange => ({
    start: new Date(start),
    end: new Date(end),
  });

  it('formatTimeRange: ISO 区间 → "YYYY-MM-DD HH:mm:ss - ..." (UTC 口径)', () => {
    expect(formatTimeRange(utcRange('2024-01-01T00:00:00Z', '2024-01-02T23:59:59Z'))).toBe(
      '2024-01-01 00:00:00 - 2024-01-02 23:59:59'
    );
  });

  it('formatTimeRange: 毫秒被截断到秒', () => {
    expect(
      formatTimeRange({
        start: new Date('2024-03-04T05:06:07.891Z'),
        end: new Date('2024-03-04T05:06:08.123Z'),
      })
    ).toBe('2024-03-04 05:06:07 - 2024-03-04 05:06:08');
  });

  it('formatTimeRange: 往返一致 parse→format', () => {
    const parsed = parseTimeRange('2024-01-01T00:00:00Z/2024-01-02T12:34:56Z');
    expect(formatTimeRange(parsed)).toBe('2024-01-01 00:00:00 - 2024-01-02 12:34:56');
  });

  it('parseTimeRange: 相对时间 last N minute/hour/day/week/month', () => {
    // 固定 now = 2024-06-15T12:00:00Z
    const minutes = parseTimeRange('last 30 minutes');
    expect(minutes.end.toISOString()).toBe(FIXED_NOW.toISOString());
    expect(minutes.start.toISOString()).toBe(
      new Date(FIXED_NOW.getTime() - 30 * 60_000).toISOString()
    );

    const hours = parseTimeRange('last 2 hours');
    expect(hours.start.toISOString()).toBe(
      new Date(FIXED_NOW.getTime() - 2 * 3_600_000).toISOString()
    );

    const days = parseTimeRange('last 7 days');
    expect(days.start.toISOString()).toBe(
      new Date(FIXED_NOW.getTime() - 7 * 86_400_000).toISOString()
    );

    const weeks = parseTimeRange('last 2 weeks');
    expect(weeks.start.toISOString()).toBe(
      new Date(FIXED_NOW.getTime() - 14 * 86_400_000).toISOString()
    );

    const months = parseTimeRange('last 3 months');
    // setMonth 本地算子: 6 月减 3 个月 = 3 月
    expect(months.start.getMonth()).toBe(2);
    expect(months.start.getDate()).toBe(15);
  });

  it('parseTimeRange: "last" 相对时间各单位均返回 end=now', () => {
    for (const input of [
      'last 45 seconds',
      'last 5 minutes',
      'last 3 hours',
      'last 4 days',
      'last 1 week',
      'last 2 months',
    ]) {
      const r = parseTimeRange(input);
      expect(r.end.toISOString()).toBe(FIXED_NOW.toISOString());
      expect(r.start.getTime()).toBeLessThan(r.end.getTime());
    }
  });

  it('parseTimeRange: 单复数单位均支持 ("last 1 day" / "last 2 days")', () => {
    const one = parseTimeRange('last 1 day');
    const two = parseTimeRange('last 2 days');
    expect(one.start.getTime()).toBe(FIXED_NOW.getTime() - 86_400_000);
    expect(two.start.getTime()).toBe(FIXED_NOW.getTime() - 2 * 86_400_000);
  });

  it('parseTimeRange: 相对时间前缀大小写敏感 — "LAST 1 HOUR" 抛错 (源码缺陷)', () => {
    // 正则是 /i 但入口判断 input.startsWith('last') 大小写敏感 → 大写前缀走不到相对分支
    expect(() => parseTimeRange('LAST 1 HOUR')).toThrow(/Invalid time range/);
    // 单位部分大小写不敏感 (前缀仍需小写)
    const r = parseTimeRange('last 1 HOUR');
    expect(r.start.getTime()).toBe(FIXED_NOW.getTime() - 3_600_000);
  });

  it('parseTimeRange: 非法输入抛错', () => {
    expect(() => parseTimeRange('not-a-date')).toThrow(/Invalid time range/);
    expect(() => parseTimeRange('')).toThrow(/Invalid time range/);
    expect(() => parseTimeRange('last banana')).toThrow(/Invalid time range/);
  });

  it('parseTimeRange: ISO 区间 (含 "/") 优先于单日期分支', () => {
    const r = parseTimeRange('2024-01-01T00:00:00Z/2024-01-02T00:00:00Z');
    expect(r.start.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect(r.end.toISOString()).toBe('2024-01-02T00:00:00.000Z');
  });

  it('parseTimeRange: 单日期 → 本地整日 (start 本地 00:00, end 本地 23:59:59.999)', () => {
    const r = parseTimeRange('2024-01-15');
    const expectedStart = new Date(2024, 0, 15, 0, 0, 0, 0);
    const expectedEnd = new Date(2024, 0, 15, 23, 59, 59, 999);
    expect(r.start.getTime()).toBe(expectedStart.getTime());
    expect(r.end.getTime()).toBe(expectedEnd.getTime());
    expect(r.end.getTime() - r.start.getTime()).toBe(86_399_999);
  });

  it('parseTimeRange: 相对时间不被 ISO 字符串误判 ("last 1 hour" 非合法日期)', () => {
    // new Date('last 1 hour') 是 Invalid Date → 必须走相对分支
    const r = parseTimeRange('last 1 hour');
    expect(Number.isNaN(r.start.getTime())).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — formatBytes', () => {
  it('formatBytes: 0 → "0 Bytes"', () => {
    expect(formatBytes(0)).toBe('0 Bytes');
  });

  it('formatBytes: Bytes 档 (小于 1024)', () => {
    expect(formatBytes(1)).toBe('1 Bytes');
    expect(formatBytes(512)).toBe('512 Bytes');
    expect(formatBytes(1023)).toBe('1023 Bytes');
  });

  it('formatBytes: 换算基数是 1024 (非 1000)', () => {
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 ** 2)).toBe('1 MB');
    expect(formatBytes(1024 ** 3)).toBe('1 GB');
    expect(formatBytes(1024 ** 4)).toBe('1 TB');
    expect(formatBytes(1024 ** 5)).toBe('1 PB');
  });

  it('formatBytes: 默认保留 2 位小数并去掉尾随 0', () => {
    expect(formatBytes(1500)).toBe('1.46 KB');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1234567)).toBe('1.18 MB');
  });

  it('formatBytes: decimals 参数生效 (1 位 / 0 位)', () => {
    expect(formatBytes(1536, 1)).toBe('1.5 KB');
    expect(formatBytes(1536, 0)).toBe('2 KB');
    expect(formatBytes(1024, 3)).toBe('1 KB');
  });

  it('formatBytes: 负数 → "NaN undefined" (Math.log 负数 = NaN, 源码缺陷)', () => {
    expect(formatBytes(-1)).toBe('NaN undefined');
    expect(formatBytes(-1024)).toBe('NaN undefined');
  });

  it('formatBytes: 超出 sizes 数组 (1024^6) → "1 undefined" (源码缺陷)', () => {
    expect(formatBytes(1024 ** 6)).toBe('1 undefined');
  });

  it('formatBytes: decimals 为负 → 按 0 处理', () => {
    expect(formatBytes(1536, -1)).toBe('2 KB');
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — formatDuration', () => {
  it('formatDuration: < 1000ms 直接输出毫秒', () => {
    expect(formatDuration(0)).toBe('0ms');
    expect(formatDuration(1)).toBe('1ms');
    expect(formatDuration(999)).toBe('999ms');
  });

  it('formatDuration: 负数 → "-5ms" (源码不校验负值)', () => {
    expect(formatDuration(-5)).toBe('-5ms');
    expect(formatDuration(-100000)).toBe('-100000ms');
  });

  it('formatDuration: 1000ms~60s → 秒，两位小数', () => {
    expect(formatDuration(1000)).toBe('1.00s');
    expect(formatDuration(1500)).toBe('1.50s');
    expect(formatDuration(59000)).toBe('59.00s');
  });

  it('formatDuration: 60000ms → "1m 0s"', () => {
    expect(formatDuration(60000)).toBe('1m 0s');
    expect(formatDuration(90000)).toBe('1m 30s');
    expect(formatDuration(3599999)).toBe('59m 60s'); // Q2: 秒四舍五入进位溢出
  });

  it('formatDuration: 3600000ms → "1h 0m"', () => {
    expect(formatDuration(3600000)).toBe('1h 0m');
    expect(formatDuration(3660000)).toBe('1h 1m');
    expect(formatDuration(86400000)).toBe('24h 0m');
  });

  it('formatDuration: 59999ms → "60.00s" (与 1m 0s 不连续, 源码缺陷)', () => {
    expect(formatDuration(59999)).toBe('60.00s');
  });

  it('formatDuration: NaN → "NaNh NaNm" (NaN 比较全 false 落到小时分支, 源码缺陷)', () => {
    expect(formatDuration(NaN)).toBe('NaNh NaNm');
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — formatNumber', () => {
  it('formatNumber: < 1000 原样字符串', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(42)).toBe('42');
  });

  it('formatNumber: 千/百万/十亿阈值 (1000 / 1e6 / 1e9)', () => {
    expect(formatNumber(1000)).toBe('1.0K');
    expect(formatNumber(1500)).toBe('1.5K');
    expect(formatNumber(999999)).toBe('1000.0K');
    expect(formatNumber(1000000)).toBe('1.0M');
    expect(formatNumber(2500000)).toBe('2.5M');
    expect(formatNumber(1000000000)).toBe('1.0B');
    expect(formatNumber(12300000000)).toBe('12.3B');
  });

  it('formatNumber: 无千分位分隔符 (源码未实现)', () => {
    expect(formatNumber(1234567)).toBe('1.2M');
    expect(formatNumber(123456)).toBe('123.5K');
  });

  it('formatNumber: 负数原样输出 (不带负号单位)', () => {
    expect(formatNumber(-500)).toBe('-500');
    expect(formatNumber(-1500000)).toBe('-1500000');
  });

  it('formatNumber: NaN → "NaN"', () => {
    expect(formatNumber(NaN)).toBe('NaN');
  });

  it('formatNumber: Infinity → "InfinityB" / -Infinity → "-Infinity" (源码缺陷)', () => {
    expect(formatNumber(Infinity)).toBe('InfinityB');
    expect(formatNumber(-Infinity)).toBe('-Infinity');
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — parseLogLevel / getLogLevelWeight / compareLogLevels / meetsLogLevelThreshold', () => {
  it('parseLogLevel: 6 个合法级别原样返回', () => {
    const levels: LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
    for (const l of levels) expect(parseLogLevel(l)).toBe(l);
  });

  it('parseLogLevel: 别名 warning→warn, critical→fatal', () => {
    expect(parseLogLevel('warning')).toBe('warn');
    expect(parseLogLevel('critical')).toBe('fatal');
  });

  it('parseLogLevel: 大小写不敏感', () => {
    expect(parseLogLevel('ERROR')).toBe('error');
    expect(parseLogLevel('WaRn')).toBe('warn');
    expect(parseLogLevel('FATAL')).toBe('fatal');
  });

  it('parseLogLevel: 空串/非法值兜底为 info', () => {
    expect(parseLogLevel('')).toBe('info');
    expect(parseLogLevel('verbose')).toBe('info');
    expect(parseLogLevel('ERROR!')).toBe('info');
  });

  it('parseLogLevel: 不做 trim, 带空格走兜底 (源码缺陷)', () => {
    expect(parseLogLevel(' warn ')).toBe('info');
  });

  it('getLogLevelWeight: 各级别权重 0..5', () => {
    expect(getLogLevelWeight('trace')).toBe(0);
    expect(getLogLevelWeight('debug')).toBe(1);
    expect(getLogLevelWeight('info')).toBe(2);
    expect(getLogLevelWeight('warn')).toBe(3);
    expect(getLogLevelWeight('error')).toBe(4);
    expect(getLogLevelWeight('fatal')).toBe(5);
  });

  it('getLogLevelWeight: 非法级别返回 undefined (源码缺陷)', () => {
    expect(getLogLevelWeight('nope' as LogLevel)).toBeUndefined();
  });

  it('compareLogLevels: 负/0/正 三种符号', () => {
    expect(compareLogLevels('debug', 'error')).toBeLessThan(0);
    expect(compareLogLevels('error', 'error')).toBe(0);
    expect(compareLogLevels('fatal', 'trace')).toBeGreaterThan(0);
    expect(compareLogLevels('info', 'warn')).toBe(-1);
    expect(compareLogLevels('warn', 'info')).toBe(1);
  });

  it('meetsLogLevelThreshold: 大于等于阈值返回 true', () => {
    expect(meetsLogLevelThreshold('error', 'warn')).toBe(true);
    expect(meetsLogLevelThreshold('warn', 'warn')).toBe(true);
    expect(meetsLogLevelThreshold('info', 'warn')).toBe(false);
    expect(meetsLogLevelThreshold('trace', 'fatal')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — createFilter / mergeFilters / createAggregation', () => {
  it('createFilter: 默认 negate=false', () => {
    expect(createFilter('level', 'eq', 'error')).toEqual({
      field: 'level',
      operator: 'eq',
      value: 'error',
      negate: false,
    });
  });

  it('createFilter: 显式 negate=true 与对象值', () => {
    expect(createFilter('status', 'in', [200, 500], true)).toEqual({
      field: 'status',
      operator: 'in',
      value: [200, 500],
      negate: true,
    });
  });

  it('mergeFilters: 多组过滤器扁平合并', () => {
    const a = [createFilter('a', 'eq', 1)];
    const b = [createFilter('b', 'eq', 2), createFilter('c', 'exists', null)];
    const merged = mergeFilters(a, b);
    expect(merged).toHaveLength(3);
    expect(merged.map((f) => f.field)).toEqual(['a', 'b', 'c']);
  });

  it('mergeFilters: 无参数/空数组 → 空数组', () => {
    expect(mergeFilters()).toEqual([]);
    expect(mergeFilters([], [])).toEqual([]);
  });

  it('createAggregation: 基本字段', () => {
    expect(createAggregation('count', 'service', 'svc_count')).toEqual({
      type: 'count',
      field: 'service',
      name: 'svc_count',
    });
  });

  it('createAggregation: options 展开 (percentile)', () => {
    expect(createAggregation('percentile', 'latency', 'p95', { percentile: 95 })).toEqual({
      type: 'percentile',
      field: 'latency',
      name: 'p95',
      percentile: 95,
    });
  });

  it('createAggregation: options 在最后展开, 可覆盖 name (源码缺陷)', () => {
    const agg = createAggregation('count', 'service', 'orig', { name: 'override' } as never);
    expect(agg.name).toBe('override');
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — calculatePercentile / calculateStats', () => {
  it('calculatePercentile: 空数组 → 0', () => {
    expect(calculatePercentile([], 50)).toBe(0);
  });

  it('calculatePercentile: 上偏索引语义 (ceil(p/100*n)-1)', () => {
    const v = [1, 2, 3, 4];
    expect(calculatePercentile(v, 50)).toBe(2);
    expect(calculatePercentile(v, 25)).toBe(1);
    expect(calculatePercentile(v, 75)).toBe(3);
    expect(calculatePercentile(v, 100)).toBe(4);
  });

  it('calculatePercentile: p=0 → 最小值; p>100 → 被夹到最大值', () => {
    const v = [10, 20, 30];
    expect(calculatePercentile(v, 0)).toBe(10);
    expect(calculatePercentile(v, 150)).toBe(30);
  });

  it('calculatePercentile: 奇数长度取上中位数 (n=3,p=50 → 2)', () => {
    expect(calculatePercentile([1, 2, 3], 50)).toBe(2);
  });

  it('calculatePercentile: 不修改入参顺序', () => {
    const v = [3, 1, 2];
    calculatePercentile(v, 50);
    expect(v).toEqual([3, 1, 2]);
  });

  it('calculateStats: 空数组 → 全 0', () => {
    expect(calculateStats([])).toEqual({
      min: 0,
      max: 0,
      avg: 0,
      sum: 0,
      count: 0,
      median: 0,
      p95: 0,
      p99: 0,
    });
  });

  it('calculateStats: 单元素', () => {
    const s = calculateStats([7]);
    expect(s.min).toBe(7);
    expect(s.max).toBe(7);
    expect(s.avg).toBe(7);
    expect(s.sum).toBe(7);
    expect(s.count).toBe(1);
    expect(s.median).toBe(7);
  });

  it('calculateStats: 多元素 min/max/avg/sum/count', () => {
    const s = calculateStats([1, 2, 3, 4, 5]);
    expect(s.min).toBe(1);
    expect(s.max).toBe(5);
    expect(s.sum).toBe(15);
    expect(s.count).toBe(5);
    expect(s.avg).toBe(3);
    expect(s.median).toBe(3);
    expect(s.p95).toBe(5);
    expect(s.p99).toBe(5);
  });

  it('calculateStats: 负数与小数', () => {
    const s = calculateStats([-4, 0, 2.5]);
    expect(s.min).toBe(-4);
    expect(s.max).toBe(2.5);
    expect(s.sum).toBe(-1.5);
    expect(s.avg).toBeCloseTo(-0.5, 10);
  });

  it('calculateStats: 不修改入参', () => {
    const v = [5, 1, 3];
    calculateStats(v);
    expect(v).toEqual([5, 1, 3]);
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — processBatch / throttle / debounce / retry', () => {
  it('processBatch: 按 batchSize 分批并按序汇总', async () => {
    const seen: number[][] = [];
    const res = await processBatch([1, 2, 3, 4, 5], 2, async (batch) => {
      seen.push(batch);
      return batch.map((x) => x * 10);
    });
    expect(seen).toEqual([[1, 2], [3, 4], [5]]);
    expect(res).toEqual([10, 20, 30, 40, 50]);
  });

  it('processBatch: 空数组 → 空结果', async () => {
    expect(await processBatch([], 3, async () => ['x'])).toEqual([]);
  });

  it('processBatch: batchSize 大于总数 → 单批', async () => {
    let calls = 0;
    const res = await processBatch([1, 2], 10, async (b) => {
      calls += 1;
      return b;
    });
    expect(calls).toBe(1);
    expect(res).toEqual([1, 2]);
  });

  it('processBatch: processor 抛错时向上抛出', async () => {
    await expect(
      processBatch([1], 1, async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
  });

  it('throttle: 窗口内只执行首次 (前导节流)', () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 1000);
    throttled('a');
    throttled('b');
    throttled('c');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('a');
  });

  it('throttle: 窗口过后可再次触发, 且丢弃返回值 (源码缺陷)', () => {
    const fn = vi.fn(() => 'result');
    const throttled = throttle(fn, 1000);
    expect(throttled()).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(throttled()).toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('debounce: 只执行最后一次调用 (后沿)', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 500);
    debounced('a');
    debounced('b');
    debounced('c');
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('c');
  });

  it('debounce: 连续触发会重置定时器', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 500);
    debounced('a');
    vi.advanceTimersByTime(400);
    debounced('b');
    vi.advanceTimersByTime(400);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('b');
  });

  it('retry: 首次成功不重试', async () => {
    const fn = vi.fn(async () => 'ok');
    const r = await retry(fn, 3, 10);
    expect(r).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retry: 失败后重试直到成功', async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n += 1;
      if (n < 3) throw new Error('fail');
      return 'recovered';
    });
    const p = retry(fn, 5, 10);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('retry: 全部失败抛出最后一次错误', async () => {
    const fn = vi.fn(async () => {
      throw new Error('always');
    });
    const p = retry(fn, 2, 10);
    const assertion = expect(p).rejects.toThrow('always');
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retry: attempts=0 时 throw undefined (源码缺陷)', async () => {
    await expect(retry(async () => 'x', 0, 10)).rejects.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — deepMerge / generateId / isValidJson / safeJsonParse', () => {
  it('deepMerge: 顶层覆盖 + 嵌套深合并', () => {
    const target = { a: 1, b: { c: 2, d: 3 } };
    const source = { b: { c: 20, e: 5 } };
    const merged = deepMerge(target, source as Partial<typeof target>);
    expect(merged).toEqual({ a: 1, b: { c: 20, d: 3, e: 5 } });
  });

  it('deepMerge: 数组整体覆盖不合并', () => {
    const merged = deepMerge({ list: [1, 2, 3] }, { list: [9] } as never);
    expect(merged.list).toEqual([9]);
  });

  it('deepMerge: null 直接覆盖', () => {
    const merged = deepMerge({ a: { b: 1 } }, { a: null } as never);
    expect(merged.a).toBeNull();
  });

  it('deepMerge: 不修改入参', () => {
    const target = { a: { b: 1 } };
    deepMerge(target, { a: { b: 2 } } as never);
    expect(target).toEqual({ a: { b: 1 } });
  });

  it('deepMerge: source 为空 → 返回 target 副本', () => {
    const target = { a: 1 };
    const merged = deepMerge(target, {});
    expect(merged).toEqual(target);
    expect(merged).not.toBe(target);
  });

  it('generateId: 格式为 base36 时间戳-7位随机串', () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-z]+-[0-9a-z]{7}$/);
    expect(id.split('-')[0]).toBe(FIXED_NOW.getTime().toString(36));
  });

  it('generateId: 连续调用不重复', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateId()));
    expect(ids.size).toBe(50);
  });

  it('isValidJson: 合法 JSON 对象/数组/数字/字符串', () => {
    expect(isValidJson('{"a":1}')).toBe(true);
    expect(isValidJson('[1,2]')).toBe(true);
    expect(isValidJson('123')).toBe(true);
    expect(isValidJson('"str"')).toBe(true);
    expect(isValidJson('null')).toBe(true);
  });

  it('isValidJson: 非法 JSON → false', () => {
    expect(isValidJson('{a:1}')).toBe(false);
    expect(isValidJson('')).toBe(false);
    expect(isValidJson('{')).toBe(false);
  });

  it('safeJsonParse: 合法时返回解析结果', () => {
    expect(safeJsonParse('{"a":1}', {})).toEqual({ a: 1 });
    expect(safeJsonParse('[1,2]', [])).toEqual([1, 2]);
  });

  it('safeJsonParse: 非法时返回 fallback', () => {
    expect(safeJsonParse('nope', { fallback: true })).toEqual({ fallback: true });
    expect(safeJsonParse('', null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — escapeRegex / truncate', () => {
  it('escapeRegex: 转义所有正则元字符', () => {
    expect(escapeRegex('a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o')).toBe(
      'a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\|l\\[m\\]n\\\\o'
    );
  });

  it('escapeRegex: 普通字符保持不变; 转义结果可用作安全正则', () => {
    expect(escapeRegex('abc-123')).toBe('abc-123');
    expect(new RegExp(escapeRegex('a.b')).test('a.b')).toBe(true);
    expect(new RegExp(escapeRegex('a.b')).test('axb')).toBe(false);
  });

  it('truncate: 长度不足时原样返回', () => {
    expect(truncate('abc', 5)).toBe('abc');
    expect(truncate('abc', 3)).toBe('abc');
    expect(truncate('', 10)).toBe('');
  });

  it('truncate: 超长时截断并加后缀 "..."', () => {
    expect(truncate('abcdefghij', 5)).toBe('ab...');
    expect(truncate('abcdefghijkl', 10)).toBe('abcdefg...');
  });

  it('truncate: 自定义后缀', () => {
    expect(truncate('abcdefghij', 5, '~')).toBe('abcd~');
    expect(truncate('abcdefghij', 5, '')).toBe('abcde');
  });

  it('truncate: maxLength < 后缀长度 → 结果反而超长 (源码缺陷)', () => {
    expect(truncate('abcdef', 2)).toBe('...');
    expect(truncate('abcdef', 0)).toBe('...');
  });
});

// ---------------------------------------------------------------------------
describe('T869 helpers — groupBy / sortBy / uniqueBy', () => {
  it('groupBy: 按 key 分组返回 Map', () => {
    const g = groupBy(
      [{ t: 'a', v: 1 }, { t: 'b', v: 2 }, { t: 'a', v: 3 }],
      (i) => i.t
    );
    expect(g instanceof Map).toBe(true);
    expect(g.get('a')).toHaveLength(2);
    expect(g.get('b')).toEqual([{ t: 'b', v: 2 }]);
  });

  it('groupBy: 空数组 → 空 Map', () => {
    expect(groupBy([], (i: { t: string }) => i.t).size).toBe(0);
  });

  it('groupBy: 数值/符号 key', () => {
    const g = groupBy([1, 2, 3, 4], (i) => i % 2);
    expect(g.get(1)).toEqual([1, 3]);
    expect(g.get(0)).toEqual([2, 4]);
  });

  it('sortBy: 数字升序 / 降序', () => {
    const items = [{ n: 3 }, { n: 1 }, { n: 2 }];
    expect(sortBy(items, (i) => i.n).map((i) => i.n)).toEqual([1, 2, 3]);
    expect(sortBy(items, (i) => i.n, 'desc').map((i) => i.n)).toEqual([3, 2, 1]);
  });

  it('sortBy: 字符串排序 (localeCompare)', () => {
    const items = [{ s: 'banana' }, { s: 'apple' }, { s: 'cherry' }];
    expect(sortBy(items, (i) => i.s).map((i) => i.s)).toEqual(['apple', 'banana', 'cherry']);
  });

  it('sortBy: 默认升序, 不修改原数组', () => {
    const items = [{ n: 2 }, { n: 1 }];
    const out = sortBy(items, (i) => i.n);
    expect(items.map((i) => i.n)).toEqual([2, 1]);
    expect(out).not.toBe(items);
  });

  it('sortBy: 空数组 → 空数组', () => {
    expect(sortBy([], (i: { n: number }) => i.n)).toEqual([]);
  });

  it('uniqueBy: 按 key 去重保留首次出现', () => {
    const out = uniqueBy(
      [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'a', v: 3 }],
      (i) => i.id
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ id: 'a', v: 1 });
  });

  it('uniqueBy: 空数组 → 空数组; 无重复时原样', () => {
    expect(uniqueBy([], (i: { id: string }) => i.id)).toEqual([]);
    expect(uniqueBy([{ id: 1 }, { id: 2 }], (i) => i.id)).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

// ---------------------------------------------------------------------------
// T869 参数化展开（it.each）—— 逐档位覆盖各导出函数的关键参数面
// ---------------------------------------------------------------------------
describe('T869 helpers — 参数化展开覆盖', () => {
  it.each([
    ['last 45 seconds', 45_000],
    ['last 5 minutes', 5 * 60_000],
    ['last 3 hours', 3 * 3_600_000],
    ['last 4 days', 4 * 86_400_000],
    ['last 1 week', 7 * 86_400_000],
    ['last 2 months', 61 * 86_400_000], // 2024-06-15 → 2024-04-15（本地 setMonth，4 月 30 天 + 5 月 31 天）
  ])('parseTimeRange: "%s" → start 比 end 早 %i ms', (input, delta) => {
    const r = parseTimeRange(input as string);
    expect(r.end.getTime()).toBe(FIXED_NOW.getTime());
    expect(r.end.getTime() - r.start.getTime()).toBe(delta);
  });

  it.each([
    [0, '0 Bytes'],
    [1, '1 Bytes'],
    [512, '512 Bytes'],
    [1023, '1023 Bytes'],
    [1024, '1 KB'],
    [1536, '1.5 KB'],
    [1048576, '1 MB'],
    [1073741824, '1 GB'],
    [1099511627776, '1 TB'],
    [1125899906842624, '1 PB'],
  ])('formatBytes: %i → "%s"', (bytes, expected) => {
    expect(formatBytes(bytes as number)).toBe(expected);
  });

  it.each([
    [0, '0ms'],
    [1, '1ms'],
    [999, '999ms'],
    [1000, '1.00s'],
    [1500, '1.50s'],
    [59999, '60.00s'],
    [60000, '1m 0s'],
    [3599999, '59m 60s'],
    [3600000, '1h 0m'],
    [3660000, '1h 1m'],
    [86400000, '24h 0m'],
  ])('formatDuration: %i ms → "%s"', (ms, expected) => {
    expect(formatDuration(ms as number)).toBe(expected);
  });

  it.each([
    [0, '0'],
    [42, '42'],
    [999, '999'],
    [1000, '1.0K'],
    [1500, '1.5K'],
    [999999, '1000.0K'],
    [1000000, '1.0M'],
    [2500000, '2.5M'],
    [1000000000, '1.0B'],
    [12300000000, '12.3B'],
  ])('formatNumber: %i → "%s"', (num, expected) => {
    expect(formatNumber(num as number)).toBe(expected);
  });

  it.each([
    ['trace', 'trace'],
    ['debug', 'debug'],
    ['info', 'info'],
    ['warn', 'warn'],
    ['warning', 'warn'],
    ['error', 'error'],
    ['fatal', 'fatal'],
    ['critical', 'fatal'],
    ['TRACE', 'trace'],
    ['WARN', 'warn'],
    ['Error', 'error'],
    ['', 'info'],
    ['verbose', 'info'],
  ])('parseLogLevel: "%s" → "%s"', (input, expected) => {
    expect(parseLogLevel(input as string)).toBe(expected);
  });

  it.each([
    ['trace', 0],
    ['debug', 1],
    ['info', 2],
    ['warn', 3],
    ['error', 4],
    ['fatal', 5],
  ])('getLogLevelWeight: "%s" → %i', (level, weight) => {
    expect(getLogLevelWeight(level as LogLevel)).toBe(weight);
  });

  it.each([
    ['trace', 'trace', 0],
    ['error', 'error', 0],
    ['warn', 'info', 1],
    ['fatal', 'trace', 5],
    ['debug', 'warn', -2],
  ])('compareLogLevels: "%s" vs "%s" → %i', (a, b, expected) => {
    expect(compareLogLevels(a as LogLevel, b as LogLevel)).toBe(expected);
  });

  it.each([
    ['trace', 'trace', true],
    ['fatal', 'warn', true],
    ['error', 'error', true],
    ['info', 'warn', false],
    ['trace', 'debug', false],
  ])('meetsLogLevelThreshold: "%s" vs "%s" → %s', (level, threshold, expected) => {
    expect(meetsLogLevelThreshold(level as LogLevel, threshold as LogLevel)).toBe(expected);
  });

  it.each([
    [[], 0],
    [[1], 1],
    [[1, 2, 3], 2],
    [[1, 2, 3, 4], 2],
    [[1, 2, 3, 4, 5], 3],
    [[10, 20, 30], 20],
  ])('calculatePercentile: %j 的 p50 → %i', (values, expected) => {
    expect(calculatePercentile(values as number[], 50)).toBe(expected);
  });

  it.each([
    [[], 0],
    [[5], 5],
    [[1, 2, 3], 3],
    [[1, 2, 3, 4, 5], 5],
  ])('calculatePercentile: %j 的 p95 → 夹取到最大值或 0', (values, expected) => {
    expect(calculatePercentile(values as number[], 95)).toBe(expected);
  });

  it.each([
    ['abc', 'eq', 'x', false],
    ['abc', 'neq', 'x', true],
    ['tags', 'in', ['a', 'b'], false],
    ['n', 'gt', 0, true],
  ])('createFilter: "%s" %s %j negate=%s', (field, operator, value, negate) => {
    expect(createFilter(field as string, operator as never, value, negate as boolean)).toEqual({
      field,
      operator,
      value,
      negate,
    });
  });

  it.each([
    ['a.b', 'a\\.b'],
    ['a*b', 'a\\*b'],
    ['a+b', 'a\\+b'],
    ['a?b', 'a\\?b'],
    ['a^b', 'a\\^b'],
    ['a$b', 'a\\$b'],
    ['a{b}', 'a\\{b\\}'],
    ['a(b)', 'a\\(b\\)'],
    ['a|b', 'a\\|b'],
    ['a[b]', 'a\\[b\\]'],
    ['a\\b', 'a\\\\b'],
    ['plain', 'plain'],
  ])('escapeRegex: "%s" → "%s"', (input, expected) => {
    expect(escapeRegex(input as string)).toBe(expected);
  });

  it.each([
    ['hello', 10, '...', 'hello'],
    ['hello', 5, '...', 'hello'],
    ['hello world', 8, '...', 'hello...'],
    ['hello world', 8, '~', 'hello w~'],
    ['hello', 2, '...', '...'],
  ])('truncate: "%s" max=%i suffix=%s → "%s"', (str, max, suffix, expected) => {
    expect(truncate(str as string, max as number, suffix as string)).toBe(expected);
  });

  it.each([
    ['{"a":1}', true],
    ['[1,2,3]', true],
    ['"str"', true],
    ['123', true],
    ['null', true],
    ['{"a":1', false],
    ['', false],
    ['undefined', false],
    ['{oops', false],
  ])('isValidJson: "%s" → %s', (input, expected) => {
    expect(isValidJson(input as string)).toBe(expected);
  });
});
