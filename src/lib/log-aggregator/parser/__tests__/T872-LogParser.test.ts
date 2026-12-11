/**
 * T872 - src/lib/log-aggregator/parser/LogParser.ts 专测
 *
 * 被测导出：BaseLogParser / JsonLogParser / NginxLogParser / ApacheLogParser /
 *          ApplicationLogParser / CustomRegexParser / LogParserFactory
 *
 * 说明：
 * - 被测模块是纯解析逻辑（无 I/O、无 Date.now、无定时器），
 *   因此 **不需要桩时钟**：时间戳全部来自输入字符串自身的 ISO / Unix / common 格式。
 * - 所有断言均以源码现状为准；源码与“直觉”不一致处用 QUIRK 注释锁定，不改源码。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  BaseLogParser,
  JsonLogParser,
  NginxLogParser,
  ApacheLogParser,
  ApplicationLogParser,
  CustomRegexParser,
  LogParserFactory,
} from '../LogParser.js';
import type {
  LogParserConfig,
  ParsedLogData,
  LogEvent,
} from '../../types.js';

const cfg = (o: Partial<LogParserConfig> = {}): LogParserConfig => ({
  type: 'json',
  enabled: true,
  ...o,
});

/** 暴露 protected 工具方法的测试用具体子类 */
class ProbeParser extends BaseLogParser {
  async parse(): Promise<ParsedLogData | null> {
    return null;
  }
  detectFormat(): null {
    return null;
  }
  public level(text: string) {
    return this.extractLevel(text);
  }
  public ts(text: string) {
    return this.extractTimestamp(text);
  }
  public msg(text: string, fields: Record<string, unknown> = {}) {
    return this.extractMessage(text, fields);
  }
  public async fire(event: LogEvent) {
    return this.emitEvent(event);
  }
}

// ---------------- 样例日志 ----------------
const JSON_LINE =
  '{"timestamp":"2024-01-15T10:30:00.000Z","level":"info","message":"Server started","service":"api","port":3000}';
const NGINX_200 =
  '192.168.1.1 - 203.0.113.5 [15/Jan/2024:10:30:45 +0000] "GET /api/users HTTP/1.1" 200 1234 "https://example.com/" "Mozilla/5.0"';
const NGINX_404 =
  '10.0.0.3 - - [16/Jan/2024:11:05:00 +0000] "GET /missing HTTP/1.1" 404 153 "-" "Mozilla/5.0"';
const NGINX_500 =
  '10.0.0.2 alice - [16/Jan/2024:11:00:00 +0000] "POST /api/orders HTTP/2.0" 500 512 "-" "curl/8.0"';
const APACHE_200 =
  '127.0.0.1 - frank [15/Jan/2024:10:25:00 +0000] "GET /index.html HTTP/1.1" 200 2326';
const APACHE_403 =
  '127.0.0.2 - - [15/Jan/2024:10:26:00 +0000] "GET /admin HTTP/1.1" 403 199';
const APP_LINE =
  '[2024-01-15T10:30:00.000Z] [ERROR] [auth-service] Login failed for user bob';

afterEach(() => {
  vi.restoreAllMocks();
});

// =========================================================
describe('BaseLogParser — 公共能力', () => {
  it('type getter 返回 config.type', () => {
    const p = new ProbeParser(cfg({ type: 'application' }));
    expect(p.type).toBe('application');
  });

  it('config 只读暴露构造入参', () => {
    const c = cfg({ type: 'nginx', pattern: 'x' });
    const p = new ProbeParser(c);
    expect(p.config).toBe(c);
    expect(p.config.pattern).toBe('x');
  });

  it('validate: confidence>0.5 且 fields 为对象 => true', () => {
    const p = new ProbeParser(cfg());
    expect(
      p.validate({ fields: { a: 1 }, parser: 'x', confidence: 0.51 })
    ).toBe(true);
  });

  it('validate: confidence 恰好 0.5 => false（严格大于）', () => {
    const p = new ProbeParser(cfg());
    expect(p.validate({ fields: {}, parser: 'x', confidence: 0.5 })).toBe(false);
  });

  it('validate: fields 为 null => false', () => {
    const p = new ProbeParser(cfg());
    expect(
      p.validate({ fields: null as unknown as Record<string, unknown>, parser: 'x', confidence: 0.9 })
    ).toBe(false);
  });

  it('validate: fields 非对象（数组/字符串）=> 按源码 typeof 判定', () => {
    const p = new ProbeParser(cfg());
    // QUIRK: 源码只判 typeof === 'object'，数组也通过
    expect(p.validate({ fields: [] as unknown as Record<string, unknown>, parser: 'x', confidence: 0.9 })).toBe(true);
    expect(
      p.validate({ fields: 'str' as unknown as Record<string, unknown>, parser: 'x', confidence: 0.9 })
    ).toBe(false);
  });

  it('addEventListener / removeEventListener 管理监听器列表', async () => {
    const p = new ProbeParser(cfg());
    const seen: LogEvent[] = [];
    const l = (e: LogEvent) => {
      seen.push(e);
    };
    p.addEventListener(l);
    await p.fire({ type: 'log_parsed', parserType: 'json', count: 1 });
    expect(seen).toHaveLength(1);

    p.removeEventListener(l);
    await p.fire({ type: 'log_parsed', parserType: 'json', count: 2 });
    expect(seen).toHaveLength(1);
  });

  it('removeEventListener 移除不存在的监听器不抛错', () => {
    const p = new ProbeParser(cfg());
    expect(() => p.removeEventListener(() => {})).not.toThrow();
  });

  it('emitEvent: 监听器抛错时被捕获并 console.error，事件循环不中断', async () => {
    const p = new ProbeParser(cfg());
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ok = vi.fn();
    p.addEventListener(() => {
      throw new Error('boom');
    });
    p.addEventListener(ok);
    await expect(
      p.fire({ type: 'log_parsed', parserType: 'json', count: 1 })
    ).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('extractLevel: 识别 trace/debug/info/warn/error/fatal（大小写不敏感）', () => {
    const p = new ProbeParser(cfg());
    for (const lv of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) {
      expect(p.level(`x ${lv.toUpperCase()} y`)).toBe(lv);
    }
  });

  it('extractLevel: 无级别词 => undefined', () => {
    const p = new ProbeParser(cfg());
    expect(p.level('nothing here')).toBeUndefined();
  });

  it('extractLevel: levelMapping 生效；未映射项回退原级别（|| 语义）', () => {
    const p = new ProbeParser(cfg({ levelMapping: { error: 'fatal' } }));
    expect(p.level('an error happened')).toBe('fatal');
    // QUIRK: 源码 `mapping[level] || level` —— 未映射键回退原级别
    expect(p.level('just info')).toBe('info');
  });

  it('extractTimestamp: ISO 8601（带 Z）', () => {
    const p = new ProbeParser(cfg());
    expect(p.ts('at 2024-01-15T10:30:00.000Z done')!.toISOString()).toBe(
      '2024-01-15T10:30:00.000Z'
    );
  });

  it('extractTimestamp: ISO 8601 空格分隔形式', () => {
    const p = new ProbeParser(cfg());
    const d = p.ts('2024-01-15 10:30:00 something');
    expect(d).toBeInstanceOf(Date);
    expect(d!.getFullYear()).toBe(2024);
    expect(d!.getHours()).toBe(10);
  });

  it('extractTimestamp: Unix 10 位按秒、13 位按毫秒', () => {
    const p = new ProbeParser(cfg());
    expect(p.ts('id 1705314600 x')!.getTime()).toBe(1705314600 * 1000);
    expect(p.ts('id 1705314600000 x')!.getTime()).toBe(1705314600000);
  });

  it('extractTimestamp: common log 格式 01/Jan/2024:00:00:00 +0000 可解析（源码已修复分支）', () => {
    const p = new ProbeParser(cfg());
    const d = p.ts('15/Jan/2024:10:30:45 +0000');
    expect(d).toBeInstanceOf(Date);
    expect(d!.toISOString()).toBe('2024-01-15T10:30:45.000Z');
  });

  it('extractTimestamp: common log 带冒号时区偏移 +08:00', () => {
    const p = new ProbeParser(cfg());
    const d = p.ts('15/Jan/2024:10:30:45 +08:00');
    expect(d!.toISOString()).toBe('2024-01-15T02:30:45.000Z');
  });

  it('extractTimestamp: 未知月份 => undefined；无时间戳 => undefined', () => {
    const p = new ProbeParser(cfg());
    expect(p.ts('15/Xyz/2024:10:30:45 +0000')).toBeUndefined();
    expect(p.ts('plain text')).toBeUndefined();
  });

  it('extractMessage: 去掉级别词与方括号前缀后 trim', () => {
    const p = new ProbeParser(cfg());
    expect(p.msg('[INFO] hello world')).toBe('hello world');
    expect(p.msg('  (ERROR)  boom ')).toBe('boom');
  });

  it('extractMessage: 结果为空时回退原文本', () => {
    const p = new ProbeParser(cfg());
    expect(p.msg('')).toBe('');
    expect(p.msg('   ')).toBe('   ');
  });
});

// =========================================================
describe('JsonLogParser', () => {
  const p = new JsonLogParser(cfg({ type: 'json' }));

  it('解析标准 JSON 行：fields/timestamp/level/message/parser/confidence', async () => {
    const r = await p.parse(JSON_LINE);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('json');
    expect(r!.confidence).toBe(0.95);
    expect(r!.level).toBe('info');
    expect(r!.message).toBe('Server started');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:00.000Z');
    expect(r!.fields).toMatchObject({ service: 'api', port: 3000, level: 'info' });
  });

  it('支持备选字段名 @timestamp/severity/msg', async () => {
    const r = await p.parse('{"@timestamp":1705314600000,"severity":"WARN","msg":"low disk"}');
    expect(r!.level).toBe('warn');
    expect(r!.message).toBe('low disk');
    expect(r!.timestamp!.getTime()).toBe(1705314600000);
  });

  it('缺少 level/message/timestamp 时对应字段 undefined，但仍返回对象', async () => {
    const r = await p.parse('{"foo":"bar"}');
    expect(r).not.toBeNull();
    expect(r!.level).toBeUndefined();
    expect(r!.message).toBeUndefined();
    expect(r!.timestamp).toBeUndefined();
    expect(r!.fields).toEqual({ foo: 'bar' });
  });

  it('fieldMapping 只拷贝被映射的源字段', async () => {
    const mp = new JsonLogParser(cfg({ type: 'json', fieldMapping: { lvl: 'level', txt: 'message' } }));
    const r = await mp.parse('{"lvl":"error","txt":"boom","extra":1}');
    expect(r!.fields).toEqual({ level: 'error', message: 'boom' });
    // QUIRK: 级别提取按 level/severity/priority/log_level 原始键找，不看 fieldMapping
    expect(r!.level).toBeUndefined();
  });

  it('levelMapping 重映射 JSON 级别', async () => {
    const mp = new JsonLogParser(cfg({ type: 'json', levelMapping: { error: 'fatal' } }));
    const r = await mp.parse('{"level":"error"}');
    expect(r!.level).toBe('fatal');
  });

  it('levelMapping 未覆盖的级别 => undefined（源码无 || 回退，与 extractLevel 不同）', async () => {
    const mp = new JsonLogParser(cfg({ type: 'json', levelMapping: { error: 'fatal' } }));
    const r = await mp.parse('{"level":"warn"}');
    // QUIRK: extractLevelFromJson 直接 return mapping[level]，未映射即 undefined
    expect(r!.level).toBeUndefined();
  });

  it('非法 JSON => null', async () => {
    expect(await p.parse('{not json')).toBeNull();
  });

  it('非对象 JSON（数字/字符串/null/数组）=> null 或异常字段', async () => {
    expect(await p.parse('123')).toBeNull();
    expect(await p.parse('"hello"')).toBeNull();
    expect(await p.parse('null')).toBeNull();
    const arr = await p.parse('[1,2]');
    // QUIRK: 数组 typeof === 'object' 且非 null，源码会接受并把下标当字段
    expect(arr).not.toBeNull();
    expect(arr!.fields).toEqual({ 0: 1, 1: 2 });
  });

  it('空行 / 空白行 => null', async () => {
    expect(await p.parse('')).toBeNull();
    expect(await p.parse('   ')).toBeNull();
  });

  it('非字符串入参 null => null（JSON.parse(null) → null）', async () => {
    expect(await p.parse(null as unknown as string)).toBeNull();
    expect(await p.parse(undefined as unknown as string)).toBeNull();
  });

  it('超长 JSON 行仍可解析', async () => {
    const big = JSON.stringify({ level: 'info', message: 'x'.repeat(100_000) });
    const r = await p.parse(big);
    expect(r!.message).toHaveLength(100_000);
  });

  it('detectFormat: 合法 JSON 对象 => json', () => {
    expect(p.detectFormat(JSON_LINE)).toBe('json');
    expect(p.detectFormat('  {"a":1}  ')).toBe('json');
  });

  it('detectFormat: 非 JSON / 非法 JSON => null', () => {
    expect(p.detectFormat('plain text')).toBeNull();
    expect(p.detectFormat('{broken')).toBeNull();
    expect(p.detectFormat('[1,2]')).toBeNull();
  });

  it('parse 成功后派发 log_parsed 事件（parserType=json, count=1）', async () => {
    const listener = vi.fn();
    p.addEventListener(listener);
    await p.parse(JSON_LINE);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({
      type: 'log_parsed',
      parserType: 'json',
      count: 1,
    });
  });
});

// =========================================================
describe('NginxLogParser', () => {
  const p = new NginxLogParser(cfg({ type: 'nginx' }));

  it('解析 combined 日志：字段逐项正确', async () => {
    const r = await p.parse(NGINX_200);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('nginx');
    expect(r!.confidence).toBe(0.9);
    expect(r!.fields).toMatchObject({
      remote_addr: '192.168.1.1',
      remote_user: '-',
      http_x_forwarded_for: '203.0.113.5',
      time_local: '15/Jan/2024:10:30:45 +0000',
      request: 'GET /api/users HTTP/1.1',
      status: 200,
      body_bytes_sent: 1234,
      http_referer: 'https://example.com/',
      http_user_agent: 'Mozilla/5.0',
    });
  });

  it('解析 request 派生 method/path/protocol', async () => {
    const r = await p.parse(NGINX_200);
    expect(r!.fields.method).toBe('GET');
    expect(r!.fields.path).toBe('/api/users');
    expect(r!.fields.protocol).toBe('HTTP/1.1');
  });

  it('从 time_local 解析出 timestamp', async () => {
    const r = await p.parse(NGINX_200);
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:45.000Z');
  });

  it('message 由 method/path/status 拼装', async () => {
    const r = await p.parse(NGINX_200);
    expect(r!.message).toBe('GET /api/users - 200');
  });

  it.each([
    [NGINX_200, 'info', 200],
    [NGINX_404, 'warn', 404],
    [NGINX_500, 'error', 500],
  ])('状态码派生 level：%s => %s', async (line, level, status) => {
    const r = await p.parse(line);
    expect(r!.level).toBe(level);
    expect(r!.fields.status).toBe(status);
  });

  it('非 combined 行 => null', async () => {
    expect(await p.parse('hello world')).toBeNull();
    expect(await p.parse('')).toBeNull();
  });

  it('自定义 pattern 覆盖默认正则（字段仍按下标固定映射）', async () => {
    const cp = new NginxLogParser(cfg({ type: 'nginx', pattern: '^(\\S+) STATUS (\\d+)$' }));
    const r = await cp.parse('abc STATUS 200');
    expect(r).not.toBeNull();
    // QUIRK: 字段名固定绑定 match[1]..match[9]，自定义 pattern 的第 2 组落到 remote_user，
    //         status 取 match[6] => undefined
    expect(r!.fields.remote_addr).toBe('abc');
    expect(r!.fields.remote_user).toBe('200');
    expect(r!.fields.status).toBeUndefined();
    expect(r!.level).toBe('info');
    expect(r!.message).toBe('undefined undefined - undefined');
  });

  it('自定义 pattern 组数足够 7 组时 status/body_bytes_sent 正常', async () => {
    const cp = new NginxLogParser(
      cfg({
        type: 'nginx',
        pattern:
          '^(\\S+)\\s+(\\S+)\\s+(\\S*)\\s+\\[([^\\]]+)\\]\\s+"(\\S+ \\S+ \\S+)"\\s+(\\d+)\\s+(\\d+)',
      })
    );
    const r = await cp.parse(
      '1.2.3.4 - - [15/Jan/2024:10:30:45 +0000] "GET /x HTTP/1.1" 503 12'
    );
    expect(r!.fields.status).toBe(503);
    expect(r!.fields.body_bytes_sent).toBe(12);
    expect(r!.level).toBe('error');
  });

  it('非字符串入参 => 抛 TypeError（raw.match 失败）', async () => {
    await expect(p.parse(null as unknown as string)).rejects.toThrow(TypeError);
  });

  it('detectFormat: combined 日志 => nginx', () => {
    expect(p.detectFormat(NGINX_200)).toBe('nginx');
  });

  it('detectFormat: 非 nginx 行 => null', () => {
    expect(p.detectFormat('hello')).toBeNull();
    expect(p.detectFormat(JSON_LINE)).toBeNull();
  });

  it('parse 成功后派发 log_parsed 事件（parserType=nginx）', async () => {
    const listener = vi.fn();
    p.addEventListener(listener);
    await p.parse(NGINX_200);
    expect(listener.mock.calls[0][0]).toMatchObject({ parserType: 'nginx', count: 1 });
  });
});

// =========================================================
describe('ApacheLogParser', () => {
  const p = new ApacheLogParser(cfg({ type: 'apache' }));

  it('解析 common 日志：字段逐项正确', async () => {
    const r = await p.parse(APACHE_200);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('apache');
    expect(r!.confidence).toBe(0.9);
    expect(r!.fields).toMatchObject({
      remote_addr: '127.0.0.1',
      remote_logname: '-',
      remote_user: 'frank',
      time_local: '15/Jan/2024:10:25:00 +0000',
      request: 'GET /index.html HTTP/1.1',
      status: 200,
      body_bytes_sent: 2326,
    });
  });

  it('解析 request 派生 method/path/protocol 并拼装 message', async () => {
    const r = await p.parse(APACHE_200);
    expect(r!.fields.method).toBe('GET');
    expect(r!.fields.path).toBe('/index.html');
    expect(r!.fields.protocol).toBe('HTTP/1.1');
    expect(r!.message).toBe('GET /index.html - 200');
  });

  it('timestamp 从 time_local 解析', async () => {
    const r = await p.parse(APACHE_200);
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:25:00.000Z');
  });

  it.each([
    [APACHE_200, 'info'],
    [APACHE_403, 'warn'],
  ])('状态码派生 level：%s => %s', async (line, level) => {
    const r = await p.parse(line);
    expect(r!.level).toBe(level);
  });

  it('非 apache 行 => null', async () => {
    expect(await p.parse('hello world')).toBeNull();
    expect(await p.parse('')).toBeNull();
  });

  it('自定义 pattern 生效（字段按下标固定映射）', async () => {
    const cp = new ApacheLogParser(cfg({ type: 'apache', pattern: '^(\\S+) (\\d+)$' }));
    const r = await cp.parse('abc 404');
    // QUIRK: 第 2 组落到 remote_logname，status 取 match[6] => undefined
    expect(r!.fields.remote_addr).toBe('abc');
    expect(r!.fields.remote_logname).toBe('404');
    expect(r!.fields.status).toBeUndefined();
    expect(r!.level).toBe('info');
  });

  it('非字符串入参 => 抛 TypeError', async () => {
    await expect(p.parse(undefined as unknown as string)).rejects.toThrow(TypeError);
  });

  it('detectFormat: apache 行 => apache', () => {
    expect(p.detectFormat(APACHE_200)).toBe('apache');
  });

  it('detectFormat: 非 apache 行 => null', () => {
    expect(p.detectFormat('hello')).toBeNull();
  });

  it('QUIRK: nginx combined 行同样满足 apache 的三段式启发式 => detectFormat 返回 apache', () => {
    expect(p.detectFormat(NGINX_200)).toBe('apache');
  });

  it('parse 成功后派发 log_parsed 事件（parserType=apache）', async () => {
    const listener = vi.fn();
    p.addEventListener(listener);
    await p.parse(APACHE_200);
    expect(listener.mock.calls[0][0]).toMatchObject({ parserType: 'apache', count: 1 });
  });
});

// =========================================================
describe('ApplicationLogParser', () => {
  const p = new ApplicationLogParser(cfg({ type: 'application' }));

  it('解析 [ts] [level] [logger] message 格式', async () => {
    const r = await p.parse(APP_LINE);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('application');
    expect(r!.confidence).toBe(0.85);
    expect(r!.fields).toMatchObject({
      timestamp: '2024-01-15T10:30:00.000Z',
      level: 'ERROR',
      logger: 'auth-service',
      message: 'Login failed for user bob',
    });
    expect(r!.message).toBe('Login failed for user bob');
  });

  it('级别/时间戳从原始行提取', async () => {
    const r = await p.parse(APP_LINE);
    expect(r!.level).toBe('error');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:00.000Z');
  });

  it('不匹配默认正则时走兜底：confidence 0.6、fields 为空、永不返回 null', async () => {
    const r = await p.parse('2024-01-15 10:30:00 INFO something happened');
    expect(r).not.toBeNull();
    expect(r!.confidence).toBe(0.6);
    expect(r!.fields).toEqual({});
    expect(r!.level).toBe('info');
    expect(r!.timestamp).toBeInstanceOf(Date);
  });

  it('QUIRK: 兜底路径的 message 仍保留时间戳（extractMessage 只替换 ISO 字符串原文）', async () => {
    const r = await p.parse('2024-01-15 10:30:00 INFO something happened');
    expect(r!.message).toContain('2024-01-15 10:30:00');
    expect(r!.message).toContain('something happened');
    expect(r!.message).not.toContain('INFO');
  });

  it('空行 => 兜底对象（message 为空串），不返回 null', async () => {
    const r = await p.parse('');
    expect(r).not.toBeNull();
    expect(r!.confidence).toBe(0.6);
    expect(r!.level).toBeUndefined();
    expect(r!.timestamp).toBeUndefined();
  });

  it('空白行 => 兜底对象，message 为原始空白串', async () => {
    const r = await p.parse('   ');
    expect(r).not.toBeNull();
    expect(r!.confidence).toBe(0.6);
  });

  it('非字符串入参 => 抛 TypeError', async () => {
    await expect(p.parse(null as unknown as string)).rejects.toThrow(TypeError);
  });

  it.each([
    ['[2024-01-15T10:30:00.000Z] [ERROR] [svc] msg', 'application'],
    ['2024-01-15 10:30:00.123 INFO msg', 'application'],
    ['Dec 15 10:30:00 INFO msg', 'application'],
  ])('detectFormat: %s => %s', (line, fmt) => {
    expect(p.detectFormat(line)).toBe(fmt);
  });

  it('detectFormat: 不匹配任何应用格式 => null', () => {
    expect(p.detectFormat('hello world')).toBeNull();
    expect(p.detectFormat('2024-01-15 10:30:00 INFO msg')).toBeNull();
  });

  it('自定义 pattern 生效（覆盖默认正则）', async () => {
    const cp = new ApplicationLogParser(
      cfg({ type: 'application', pattern: '^(\\w+)\\|(\\w+)\\|(.*)$' })
    );
    const r = await cp.parse('WARN|db|connection reset');
    // QUIRK: 字段按下标固定映射 —— timestamp=match[1], level=match[2], logger=match[3], message=match[4]
    expect(r!.fields.timestamp).toBe('WARN');
    expect(r!.fields.level).toBe('db');
    expect(r!.fields.logger).toBe('connection reset');
    expect(r!.fields.message).toBeUndefined();
    expect(r!.message).toBeUndefined();
  });

  it('parse 成功后派发 log_parsed 事件（parserType=application）', async () => {
    const listener = vi.fn();
    p.addEventListener(listener);
    await p.parse(APP_LINE);
    expect(listener.mock.calls[0][0]).toMatchObject({ parserType: 'application', count: 1 });
  });
});

// =========================================================
describe('CustomRegexParser', () => {
  it('命名捕获组映射到 fields', async () => {
    const p = new CustomRegexParser(
      cfg({ type: 'custom', customRegex: '^(?<level>\\w+)\\s+(?<msg>.*)$' })
    );
    const r = await p.parse('ERROR disk full');
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('custom');
    expect(r!.confidence).toBe(0.8);
    expect(r!.fields).toEqual({ level: 'ERROR', msg: 'disk full' });
    expect(r!.level).toBe('error');
  });

  it.each([
    ['^(?<level>\\w+)\\s+(?<msg>.*)$', 'ERROR disk full', 'ERROR'],
    ['^\\[(?<level>[A-Z]+)\\]\\s+(?<msg>.+)$', '[WARN] low memory', 'WARN'],
    ['^(?<ip>\\d+\\.\\d+\\.\\d+\\.\\d+)\\s+(?<msg>.*)$', '10.0.0.1 timeout', '10.0.0.1'],
  ])('参数化正则 %s', async (re, line, expected) => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: re }));
    const r = await p.parse(line);
    expect(r).not.toBeNull();
    expect(Object.values(r!.fields)).toContain(expected);
  });

  it('无捕获组时 fields 为空对象', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '^\\d+$' }));
    const r = await p.parse('12345');
    expect(r!.fields).toEqual({});
    expect(r!.confidence).toBe(0.8);
  });

  it('正则不匹配 => null', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '^\\d+$' }));
    expect(await p.parse('abc')).toBeNull();
  });

  it('未配置 customRegex => parse 返回 null', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom' }));
    expect(await p.parse('anything')).toBeNull();
  });

  it('未配置 customRegex => detectFormat 返回 null', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom' }));
    expect(p.detectFormat('anything')).toBeNull();
  });

  it('detectFormat: 匹配 => custom；不匹配 => null', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '^\\d+$' }));
    expect(p.detectFormat('12345')).toBe('custom');
    expect(p.detectFormat('abc')).toBeNull();
  });

  it('非法正则 => 构造期不报错，但 parse 时抛 SyntaxError', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '[unclosed' }));
    expect(() => new CustomRegexParser(cfg({ type: 'custom', customRegex: '[unclosed' }))).not.toThrow();
    await expect(p.parse('x')).rejects.toThrow(SyntaxError);
  });

  it('非法正则 => detectFormat 抛 SyntaxError（源码未捕获）', () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '[unclosed' }));
    expect(() => p.detectFormat('x')).toThrow(SyntaxError);
  });

  it('非字符串入参 => 抛 TypeError', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '.*' }));
    await expect(p.parse(null as unknown as string)).rejects.toThrow(TypeError);
  });

  it('parse 成功后派发 log_parsed 事件（parserType=custom）', async () => {
    const p = new CustomRegexParser(cfg({ type: 'custom', customRegex: '^(?<msg>.*)$' }));
    const listener = vi.fn();
    p.addEventListener(listener);
    await p.parse('hello');
    expect(listener.mock.calls[0][0]).toMatchObject({ parserType: 'custom', count: 1 });
  });
});

// =========================================================
describe('LogParserFactory', () => {
  it.each([
    ['json', JsonLogParser],
    ['nginx', NginxLogParser],
    ['apache', ApacheLogParser],
    ['application', ApplicationLogParser],
    ['custom', CustomRegexParser],
  ])('create(%s) 返回对应子类', (type, cls) => {
    const parser = LogParserFactory.create(cfg({ type: type as LogParserConfig['type'] }));
    expect(parser).toBeInstanceOf(cls);
    expect(parser.type).toBe(type);
  });

  it('create: 未支持的类型 => 抛 Error', () => {
    expect(() => LogParserFactory.create(cfg({ type: 'syslog' }))).toThrow(
      'Unsupported parser type: syslog'
    );
  });

  it('createMany: 批量创建并保持顺序', () => {
    const list = LogParserFactory.createMany([
      cfg({ type: 'json' }),
      cfg({ type: 'nginx' }),
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toBeInstanceOf(JsonLogParser);
    expect(list[1]).toBeInstanceOf(NginxLogParser);
  });

  it('detectFormat: JSON => json', () => {
    expect(LogParserFactory.detectFormat(JSON_LINE)).toBe('json');
  });

  it('detectFormat: nginx combined => nginx', () => {
    expect(LogParserFactory.detectFormat(NGINX_200)).toBe('nginx');
  });

  it('QUIRK: apache 行也被 nginx 启发式先命中（工厂顺序 json→nginx→apache→application）', () => {
    expect(LogParserFactory.detectFormat(APACHE_200)).toBe('nginx');
  });

  it('detectFormat: 应用格式 => application', () => {
    expect(LogParserFactory.detectFormat(APP_LINE)).toBe('application');
  });

  it('detectFormat: 无法识别 => null', () => {
    expect(LogParserFactory.detectFormat('hello world')).toBeNull();
  });

  it('parse: 自动识别并解析 JSON 行', async () => {
    const r = await LogParserFactory.parse(JSON_LINE);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('json');
  });

  it('parse: 自动识别并解析 nginx 行', async () => {
    const r = await LogParserFactory.parse(NGINX_200);
    expect(r!.parser).toBe('nginx');
    expect(r!.level).toBe('info');
  });

  it('parse: 无法识别 => null', async () => {
    expect(await LogParserFactory.parse('hello world')).toBeNull();
  });

  it('QUIRK: 工厂 parse(APACHE_200) 走 nginx 解析器但 combined 缺少 referer/UA => null', async () => {
    expect(await LogParserFactory.parse(APACHE_200)).toBeNull();
  });
});
