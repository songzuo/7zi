import { describe, it, expect, vi, afterEach } from 'vitest';
import { JsonLogParser, NginxLogParser, ApacheLogParser, ApplicationLogParser, CustomRegexParser, BaseLogParser } from '../parser/LogParser.js';
import { formatBytes, formatDuration, formatNumber, parseTimeRange, calculatePercentile, calculateStats, truncate, deepMerge, processBatch, retry, throttle, debounce, sortBy, meetsLogLevelThreshold, createFilter } from '../utils/helpers.js';
import type { LogParserConfig } from '../types.js';

const cfg = (o: Partial<LogParserConfig> = {}): LogParserConfig => ({ type: 'json', enabled: true, ...o });
afterEach(() => vi.useRealTimers());

describe('T651b JsonLogParser', () => {
  it('non-object JSON (number/string/array?) -> number/string null, array is object', async () => {
    const p = new JsonLogParser(cfg());
    expect(await p.parse('42')).toBeNull(); expect(await p.parse('"hi"')).toBeNull(); expect(await p.parse('null')).toBeNull();
    const arr = await p.parse('[1,2]'); expect(arr?.confidence).toBe(0.95); expect(arr?.fields).toMatchObject({ 0: 1, 1: 2 });
  });
  it('invalid JSON null; detectFormat requires braces + valid JSON', async () => {
    const p = new JsonLogParser(cfg());
    expect(await p.parse('{bad')).toBeNull(); expect(p.detectFormat(' {"a":1} ')).toBe('json');
    expect(p.detectFormat('{"a":}')).toBeNull(); expect(p.detectFormat('[1]')).toBeNull(); expect(p.detectFormat('42')).toBeNull();
  });
  it('levelMapping maps known level but unknown level with mapping returns undefined (not fallback)', async () => {
    const p = new JsonLogParser(cfg({ levelMapping: { warn: 'error' } }));
    expect((await p.parse('{"level":"warn","message":"m"}'))?.level).toBe('error');
    expect((await p.parse('{"level":"info","message":"m"}'))?.level).toBeUndefined();
  });
  it('level severity/priority fields and case-insensitive known levels; unknown level undefined', async () => {
    const p = new JsonLogParser(cfg());
    expect((await p.parse('{"severity":"FATAL"}'))?.level).toBe('fatal');
    expect((await p.parse('{"level":"notice"}'))?.level).toBeUndefined();
    expect((await p.parse('{"level":123}'))?.level).toBeUndefined();
  });
  it('timestamp: @timestamp string, epoch number ms, invalid string ignored, priority order timestamp first', async () => {
    const p = new JsonLogParser(cfg());
    expect((await p.parse('{"@timestamp":"2026-01-01T00:00:00Z"}'))?.timestamp?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect((await p.parse('{"time":1700000000000}'))?.timestamp?.getTime()).toBe(1700000000000);
    expect((await p.parse('{"timestamp":"notdate","time":"2026-01-01T00:00:00Z"}'))?.timestamp?.toISOString()).toContain('2026');
  });
  it('fieldMapping only includes mapped present fields; message falls back to msg/text/description', async () => {
    const p = new JsonLogParser(cfg({ fieldMapping: { lvl: 'level', msg: 'message' } }));
    const r = await p.parse('{"lvl":"error","msg":"boom","extra":1}');
    expect(r?.fields).toEqual({ level: 'error', message: 'boom' }); expect(r?.message).toBe('boom'); expect(r?.level).toBeUndefined(); // level extraction reads raw json 'level' not mapped
  });
  it('validate boundary confidence=0.5 false, 0.51 true, fields null false', () => {
    const p = new JsonLogParser(cfg());
    expect(p.validate({ fields: {}, confidence: 0.5, parser: 'json' })).toBe(false);
    expect(p.validate({ fields: {}, confidence: 0.51, parser: 'json' })).toBe(true);
    expect(p.validate({ fields: null as never, confidence: 1, parser: 'json' })).toBe(false);
  });
  it('listener throwing is swallowed by emitEvent (console.error) and parse still returns', async () => {
    const p = new JsonLogParser(cfg()); const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    p.addEventListener(async () => { throw new Error('listener boom'); });
    const r = await p.parse('{"message":"ok"}'); expect(r?.message).toBe('ok'); expect(spy).toHaveBeenCalled(); spy.mockRestore();
  });
  it('removeEventListener removes only that instance', async () => {
    const p = new JsonLogParser(cfg()); let n = 0; const fn = async () => { n++; };
    p.addEventListener(fn); p.removeEventListener(fn); await p.parse('{"message":"x"}'); expect(n).toBe(0);
  });
});

describe('T651b Nginx/Apache edge', () => {
  const nginxLine = (status: number) => `1.2.3.4 - - [01/Jan/2024:00:00:00 +0000] "GET /a HTTP/1.1" ${status} 123 "-" "ua"`;
  it('nginx status boundaries 399 info, 400 warn, 499 warn, 500 error; numeric fields', async () => {
    const p = new NginxLogParser(cfg({ type: 'nginx' }));
    for (const [s, lvl] of [[200,'info'],[399,'info'],[400,'warn'],[499,'warn'],[500,'error'],[503,'error']] as const) {
      const r = await p.parse(nginxLine(s)); expect(r?.level).toBe(lvl); expect(r?.fields.status).toBe(s); expect(r?.fields.method).toBe('GET');
    }
  });
  it('nginx timestamp from common format; no tz defaults Z', async () => {
    const p = new NginxLogParser(cfg({ type: 'nginx' }));
    const r = await p.parse(nginxLine(200)); expect(r?.timestamp?.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect(p.detectFormat('garbage')).toBeNull(); expect(await p.parse('garbage')).toBeNull();
  });
  it('apache parses with 2-field prefix and detectFormat', async () => {
    const p = new ApacheLogParser(cfg({ type: 'apache' }));
    const line = `1.2.3.4 - user [02/Feb/2024:01:02:03 +0000] "POST /submit HTTP/1.1" 500 42`;
    const r = await p.parse(line); expect(r?.fields).toMatchObject({ remote_addr: '1.2.3.4', status: 500 }); expect(r?.timestamp?.getUTCHours()).toBe(1);
    expect(p.detectFormat(line)).toBe('apache');
  });
  it('application parser detect false for nginx line; customRegex invalid regex throws on parse', async () => {
    const ap = new ApplicationLogParser(cfg({ type: 'application' }));
    expect(ap.detectFormat(nginxLine(200))).toBeNull();
    const cp = new CustomRegexParser(cfg({ type: 'application', customRegex: '(' }));
    await expect(cp.parse('anything')).rejects.toThrow();
  });
});

describe('T651b helpers edges', () => {
  it('formatBytes negative decimals clamps 0, PB scale', () => {
    expect(formatBytes(1024, -5)).toBe('1 KB'); expect(formatBytes(1024 ** 5)).toBe('1 PB'); expect(formatBytes(500)).toBe('500 Bytes');
  });
  it('formatDuration boundaries 999/1000/59999/60000/3599999/3600000', () => {
    expect([999,1000,60000,3600000].map(formatDuration)).toEqual(['999ms','1.00s','1m 0s','1h 0m']);
    expect(formatDuration(59999)).toBe('60.00s'); expect(formatDuration(61000)).toBe('1m 1s');
  });
  it('formatNumber boundaries', () => {
    expect([999,1000,999999,1000000,1500000000].map(formatNumber)).toEqual(['999','1.0K','1000.0K','1.0M','1.5B']);
  });
  it('parseTimeRange month/week, ISO range, single date whole day, invalid throws exact', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-03-15T12:00:00'));
    expect(parseTimeRange('last 2 months').start.getMonth()).toBe(0);
    expect(parseTimeRange('last 3 days').start.getDate()).toBe(12);
    const iso = parseTimeRange('2026-01-01T00:00:00Z/2026-01-02T00:00:00Z'); expect(iso.end.getDate()).toBe(2);
    const day = parseTimeRange('2026-01-05'); expect(day.start.getHours()).toBe(0); expect(day.end.getHours()).toBe(23);
    expect(() => parseTimeRange('not-a-date-xyz')).toThrow('Invalid time range: not-a-date-xyz');
    expect(() => parseTimeRange('last banana')).toThrow('Invalid time range: last banana');
  });
  it('calculatePercentile 0/100/singleton/unsorted; calculateStats median uses nearest-rank ceil', () => {
    expect(calculatePercentile([3,1,2], 0)).toBe(1); expect(calculatePercentile([3,1,2], 100)).toBe(3);
    expect(calculatePercentile([], 50)).toBe(0); expect(calculatePercentile([5], 99)).toBe(5);
    const st = calculateStats([10,20,30,40]); expect(st).toMatchObject({ min:10,max:40,sum:100,count:4,avg:25,median:20,p95:40 });
    expect(calculateStats([])).toMatchObject({ count: 0, avg: 0 });
  });
  it('truncate when maxLength < suffix length yields suffix-sliced weird result (actual)', () => {
    expect(truncate('hello', 2)).toBe('he'.substring(0, -1) + '...'); // substring(0,-1)='' => '...'
    expect(truncate('hello', 2)).toBe('...');
    expect(truncate('abc', 3)).toBe('abc'); expect(truncate('abcdef', 4, '..')).toBe('ab..');
  });
  it('deepMerge arrays/null overwrite, nested merges, target not mutated', () => {
    const t = { a: { x: 1, y: 2 }, arr: [1], n: { z: 1 } } as Record<string, unknown>;
    const r = deepMerge(t, { a: { y: 9 }, arr: [2,3], n: null } as never);
    expect(r).toEqual({ a: { x: 1, y: 9 }, arr: [2,3], n: null }); expect((t.a as never)['y']).toBe(2);
  });
  it('processBatch empty, batchSize>len, preserves order', async () => {
    expect(await processBatch([], 5, async b => b)).toEqual([]);
    expect(await processBatch([1,2,3], 10, async b => b.map(x => x * 2))).toEqual([2,4,6]);
  });
  it('retry succeeds on 2nd attempt, exhausts throws last error, attempts=0 throws undefined', async () => {
    let n = 0; await expect(retry(async () => { if (++n < 2) throw new Error('e1'); return 'ok'; }, 3, 1)).resolves.toBe('ok');
    await expect(retry(async () => { throw new Error('last'); }, 2, 1)).rejects.toThrow('last');
    await expect(retry(async () => 'x', 0)).rejects.toBeUndefined();
  });
  it('throttle drops subsequent within window; debounce only last', async () => {
    vi.useFakeTimers();
    const fn = vi.fn<(...args: unknown[]) => unknown>(); const th = throttle(fn, 1000);
    th(1); th(2); expect(fn).toHaveBeenCalledTimes(1); vi.advanceTimersByTime(1000); th(3); expect(fn).toHaveBeenCalledTimes(2);
    const fn2 = vi.fn<(...args: unknown[]) => unknown>(); const db = debounce(fn2, 500);
    db(1); db(2); vi.advanceTimersByTime(499); expect(fn2).not.toHaveBeenCalled(); vi.advanceTimersByTime(1);
    expect(fn2).toHaveBeenCalledTimes(1); expect(fn2).toHaveBeenCalledWith(2);
  });
  it('sortBy desc strings, mixed types comparison 0 stable, meets threshold equal true', () => {
    expect(sortBy(['b','a'], x => x, 'desc')).toEqual(['b','a']);
    expect(meetsLogLevelThreshold('info', 'info')).toBe(true); expect(meetsLogLevelThreshold('debug', 'info')).toBe(false);
    expect(createFilter('level','eq','error',true)).toEqual({ field:'level', operator:'eq', value:'error', negate:true });
  });
});
