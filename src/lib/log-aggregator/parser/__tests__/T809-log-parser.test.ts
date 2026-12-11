/**
 * T809 - LogParser 专测
 * 被测: src/lib/log-aggregator/parser/LogParser.ts
 * 基类契约 (BaseLogParser, 同文件): parse(raw:string)->Promise<ParsedLogData|null>
 *   失败表达以各 parser 为准 (Json/Nginx/Apache/Custom 失败=>null; Application 永不 null, fallback confidence 0.6)
 *   detectFormat(raw)->LogFormatType|null; validate: confidence>0.5 && fields 为对象
 */
import { describe, it, expect, vi } from 'vitest';
import {
  JsonLogParser, NginxLogParser, ApacheLogParser, ApplicationLogParser,
  CustomRegexParser, LogParserFactory,
} from '../LogParser.js';
import type { LogParserConfig } from '../../types.js';

const cfg = (o: Partial<LogParserConfig> = {}): LogParserConfig => ({ type: 'json', enabled: true, ...o });

const JSON_LINE = '{"timestamp":"2024-01-15T10:30:00.000Z","level":"info","message":"Server started","service":"api","port":3000}';
// nginx combined: remote_addr remote_user http_x_forwarded_for [time_local] "request" status bytes "referer" "ua"
const NGINX_200 = '192.168.1.1 - 203.0.113.5 [15/Jan/2024:10:30:45 +0000] "GET /api/users HTTP/1.1" 200 1234 "https://example.com/" "Mozilla/5.0"';
const NGINX_500 = '10.0.0.2 alice - [16/Jan/2024:11:00:00 +0000] "POST /api/orders HTTP/2.0" 500 512 "-" "curl/8.0"';
const NGINX_404 = '10.0.0.3 - - [16/Jan/2024:11:05:00 +0000] "GET /missing HTTP/1.1" 404 153 "-" "Mozilla/5.0"';
const APACHE_200 = '127.0.0.1 - frank [15/Jan/2024:10:25:00 +0000] "GET /index.html HTTP/1.1" 200 2326';
const APACHE_403 = '127.0.0.2 - - [15/Jan/2024:10:26:00 +0000] "GET /admin HTTP/1.1" 403 199';
const APP_LINE = '[2024-01-15T10:30:00.000Z] [ERROR] [auth-service] Login failed for user bob';

describe('JsonLogParser', () => {
  const p = new JsonLogParser(cfg({ type: 'json' }));

  it('parses realistic JSON line: fields/timestamp/level/message/confidence', async () => {
    const r = await p.parse(JSON_LINE);
    expect(r).not.toBeNull();
    expect(r!.parser).toBe('json'); expect(r!.confidence).toBe(0.95);
    expect(r!.level).toBe('info'); expect(r!.message).toBe('Server started');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:00.000Z');
    expect(r!.fields).toMatchObject({ service: 'api', port: 3000, level: 'info' });
  });

  it('alternate field names msg/severity/@timestamp + numeric timestamp', async () => {
    const r = await p.parse('{"@timestamp":1705314600000,"severity":"WARN","msg":"low disk"}');
    // QUIRK: levelMapping 未配置时, severity="WARN"->lowercase "warn" 命中白名单返回 warn
    expect(r!.level).toBe('warn'); expect(r!.message).toBe('low disk');
    expect(r!.timestamp!.getTime()).toBe(1705314600000);
  });

  it('missing level/message/timestamp fields => undefined, still returns object', async () => {
    const r = await p.parse('{"foo":"bar"}');
    expect(r).not.toBeNull(); expect(r!.level).toBeUndefined();
    expect(r!.message).toBeUndefined(); expect(r!.timestamp).toBeUndefined();
    expect(r!.fields).toEqual({ foo: 'bar' });
  });

  it('fieldMapping restricts/copies only mapped fields', async () => {
    const mp = new JsonLogParser(cfg({ type: 'json', fieldMapping: { lvl: 'level', txt: 'message' } }));
    const r = await mp.parse('{"lvl":"error","txt":"boom","extra":1}');
    expect(r!.fields).toEqual({ level: 'error', message: 'boom' });
    // QUIRK: extractLevelFromJson looks for level/severity/... not mapped 'lvl', so level stays undefined
    expect(r!.level).toBeUndefined();
  });

  it('levelMapping config remaps JSON level', async () => {
    const mp = new JsonLogParser(cfg({ type: 'json', levelMapping: { warn: 'warning' as never } }));
    // QUIRK: with levelMapping set, unknown levels return mapping lookup (undefined for unmapped)
    const r = await mp.parse('{"level":"info","message":"x"}');
    expect(r!.level).toBeUndefined();
  });

  it('malformed: truncated JSON / garbage / empty / non-object => null', async () => {
    expect(await p.parse('{"timestamp":"2024-01-15T10:30:00.000Z","level":"in')).toBeNull();
    expect(await p.parse('not json at all')).toBeNull();
    expect(await p.parse('')).toBeNull();
    expect(await p.parse('123')).toBeNull();
    expect(await p.parse('null')).toBeNull();
    expect(await p.parse('"just a string"')).toBeNull();
  });

  it('detectFormat: valid object => json, truncated/garbage/array => null', () => {
    expect(p.detectFormat(' {"a":1} ')).toBe('json');
    expect(p.detectFormat('{"a":1')).toBeNull();
    expect(p.detectFormat('plain text')).toBeNull();
    expect(p.detectFormat('[1,2]')).toBeNull(); // QUIRK: array rejected (must start with {)
  });
});

describe('NginxLogParser', () => {
  const p = new NginxLogParser(cfg({ type: 'nginx' }));

  it('combined 200: all fields, numeric status/bytes, method/path, level info, timestamp', async () => {
    const r = await p.parse(NGINX_200);
    expect(r).not.toBeNull(); expect(r!.parser).toBe('nginx'); expect(r!.confidence).toBe(0.9);
    expect(r!.fields).toMatchObject({
      remote_addr: '192.168.1.1', remote_user: '-', http_x_forwarded_for: '203.0.113.5',
      request: 'GET /api/users HTTP/1.1', status: 200, body_bytes_sent: 1234,
      http_referer: 'https://example.com/', http_user_agent: 'Mozilla/5.0',
      method: 'GET', path: '/api/users', protocol: 'HTTP/1.1',
    });
    expect(r!.level).toBe('info'); expect(r!.message).toBe('GET /api/users - 200');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:45.000Z');
  });

  it('500 => level error, "-" forwarded-for preserved', async () => {
    const r = await p.parse(NGINX_500);
    expect(r!.level).toBe('error'); expect(r!.fields.status).toBe(500);
    expect(r!.fields.http_x_forwarded_for).toBe('-'); expect(r!.fields.remote_user).toBe('alice');
    expect(r!.message).toBe('POST /api/orders - 500');
  });

  it('404 => level warn', async () => {
    const r = await p.parse(NGINX_404);
    expect(r!.level).toBe('warn'); expect(r!.fields.method).toBe('GET'); expect(r!.fields.path).toBe('/missing');
  });

  it('malformed/garbage/empty => null; detectFormat matches only combined shape', async () => {
    expect(await p.parse('')).toBeNull();
    expect(await p.parse('total garbage line')).toBeNull();
    expect(await p.parse('192.168.1.1 - [15/Jan/2024:10:30:45 +0000] "GET / HTTP/1.1" 200')).toBeNull();
    expect(p.detectFormat(NGINX_200)).toBe('nginx');
    expect(p.detectFormat('garbage')).toBeNull();
    // QUIRK (locked): Apache common line "ip - frank [..]" also matches nginx detect
    // pattern (3 \S tokens before bracket), so Nginx detectFormat returns 'nginx' for it.
    expect(p.detectFormat(APACHE_200)).toBe('nginx');
  });
});

describe('ApacheLogParser', () => {
  const p = new ApacheLogParser(cfg({ type: 'apache' }));

  it('common 200: fields/method/path/numeric status & bytes/timestamp', async () => {
    const r = await p.parse(APACHE_200);
    expect(r!.parser).toBe('apache'); expect(r!.confidence).toBe(0.9);
    expect(r!.fields).toMatchObject({
      remote_addr: '127.0.0.1', remote_logname: '-', remote_user: 'frank',
      request: 'GET /index.html HTTP/1.1', status: 200, body_bytes_sent: 2326,
      method: 'GET', path: '/index.html', protocol: 'HTTP/1.1',
    });
    expect(r!.level).toBe('info'); expect(r!.message).toBe('GET /index.html - 200');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:25:00.000Z');
  });

  it('403 => warn', async () => {
    const r = await p.parse(APACHE_403);
    expect(r!.level).toBe('warn'); expect(r!.fields.status).toBe(403);
  });

  it('malformed/empty => null; detectFormat', async () => {
    expect(await p.parse('')).toBeNull();
    expect(await p.parse('random text here')).toBeNull();
    expect(p.detectFormat(APACHE_200)).toBe('apache');
    expect(p.detectFormat(JSON_LINE)).toBeNull();
  });
});

describe('ApplicationLogParser', () => {
  const p = new ApplicationLogParser(cfg({ type: 'application' }));

  it('bracketed [ts][level][logger] msg: fields + level + confidence 0.85', async () => {
    const r = await p.parse(APP_LINE);
    expect(r!.parser).toBe('application'); expect(r!.confidence).toBe(0.85);
    expect(r!.fields).toMatchObject({ level: 'ERROR', logger: 'auth-service', message: 'Login failed for user bob' });
    expect(r!.level).toBe('error'); expect(r!.message).toBe('Login failed for user bob');
    expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:00.000Z');
  });

  it('second sample: INFO bracketed line', async () => {
    const r = await p.parse('[2024-01-15T09:00:00Z] [INFO] [scheduler] Job completed');
    expect(r!.level).toBe('info'); expect(r!.fields.logger).toBe('scheduler'); expect(r!.message).toBe('Job completed');
  });

  it('fallback (no brackets): never null, confidence 0.6, extracted level/message-stripped', async () => {
    const r = await p.parse('2024-01-15T10:30:00.000Z ERROR something broke badly');
    expect(r).not.toBeNull(); expect(r!.confidence).toBe(0.6);
    expect(r!.level).toBe('error');
    expect(r!.message).not.toContain('ERROR');
    expect(r!.timestamp).toBeDefined();
  });

  it('empty/garbage fallback: still returns object (QUIRK), message falls back to raw text branch', async () => {
    const r = await p.parse('');
    expect(r).not.toBeNull(); expect(r!.confidence).toBe(0.6); expect(r!.fields).toEqual({});
    const g = await p.parse('!!! random noise !!!');
    expect(g).not.toBeNull(); expect(g!.confidence).toBe(0.6);
  });

  it('detectFormat: bracketed => application, timestamp-level => application, garbage => null', () => {
    expect(p.detectFormat(APP_LINE)).toBe('application');
    expect(p.detectFormat('2024-01-15 10:30:00.123 INFO hello')).toBe('application');
    expect(p.detectFormat('@@@ nonsense')).toBeNull();
  });
});

describe('CustomRegexParser', () => {
  const named = new CustomRegexParser(cfg({
    type: 'custom',
    customRegex: String.raw`(?<ts>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(?<lvl>ERROR|INFO|WARN)\s+(?<msg>.*)`,
  }));

  it('named groups populate fields; timestamp/level extracted', async () => {
    const r = await named.parse('2024-01-15T10:30:00.000Z ERROR database down');
    expect(r!.parser).toBe('custom'); expect(r!.confidence).toBe(0.8);
    expect(r!.fields).toMatchObject({ lvl: 'ERROR', msg: 'database down' });
    expect(r!.level).toBe('error'); expect(r!.timestamp!.toISOString()).toBe('2024-01-15T10:30:00.000Z');
  });

  it('positional-only pattern: fields stays empty (QUIRK: no named groups => {})', async () => {
    const pp = new CustomRegexParser(cfg({ type: 'custom', customRegex: String.raw`(\w+) (\d+)` }));
    const r = await pp.parse('hello 42');
    expect(r!.fields).toEqual({});
    expect(r!.confidence).toBe(0.8);
  });

  it('no customRegex configured => parse null, detectFormat null', async () => {
    const np = new CustomRegexParser(cfg({ type: 'custom' }));
    expect(await np.parse('anything')).toBeNull();
    expect(np.detectFormat('anything')).toBeNull();
  });

  it('non-matching input => null; detectFormat true/false', async () => {
    expect(await named.parse('completely different line')).toBeNull();
    expect(named.detectFormat('2024-01-15T10:30:00Z INFO ok')).toBe('custom');
    expect(named.detectFormat('nope')).toBeNull();
  });
});

describe('BaseLogParser common (via concrete parsers)', () => {
  it('type getter reflects config.type', () => {
    expect(new JsonLogParser(cfg()).type).toBe('json');
    expect(new NginxLogParser(cfg({ type: 'nginx' })).type).toBe('nginx');
  });

  it('validate: confidence>0.5 && fields object', () => {
    const p = new JsonLogParser(cfg());
    expect(p.validate({ fields: {}, parser: 'json', confidence: 0.95 })).toBe(true);
    expect(p.validate({ fields: {}, parser: 'x', confidence: 0.5 })).toBe(false);
    expect(p.validate({ fields: null as never, parser: 'x', confidence: 1 })).toBe(false);
  });

  it('emitEvent: listener invoked on successful parse (json)', async () => {
    const p = new JsonLogParser(cfg()); const fn = vi.fn();
    p.addEventListener(fn);
    await p.parse('{"level":"info","message":"hi"}');
    expect(fn).toHaveBeenCalledWith(expect.objectContaining({ type: 'log_parsed', parserType: 'json', count: 1 }));
  });

  it('removeEventListener stops notification; throwing listener is swallowed', async () => {
    const p = new JsonLogParser(cfg()); const fn = vi.fn();
    p.addEventListener(fn); p.removeEventListener(fn);
    await p.parse('{"level":"info","message":"hi"}');
    expect(fn).not.toHaveBeenCalled();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p2 = new JsonLogParser(cfg());
    p2.addEventListener(() => { throw new Error('listener boom'); });
    const r = await p2.parse('{"level":"info","message":"hi"}');
    expect(r).not.toBeNull(); expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe('LogParserFactory', () => {
  it('create returns correct classes for all 5 types', () => {
    expect(LogParserFactory.create(cfg({ type: 'json' }))).toBeInstanceOf(JsonLogParser);
    expect(LogParserFactory.create(cfg({ type: 'nginx' }))).toBeInstanceOf(NginxLogParser);
    expect(LogParserFactory.create(cfg({ type: 'apache' }))).toBeInstanceOf(ApacheLogParser);
    expect(LogParserFactory.create(cfg({ type: 'application' }))).toBeInstanceOf(ApplicationLogParser);
    expect(LogParserFactory.create(cfg({ type: 'custom' }))).toBeInstanceOf(CustomRegexParser);
  });

  it('unknown type throws Unsupported parser type (incl syslog)', () => {
    expect(() => LogParserFactory.create(cfg({ type: 'syslog' as never }))).toThrowError(/Unsupported parser type: syslog/);
    expect(() => LogParserFactory.create(cfg({ type: 'bogus' as never }))).toThrowError(/Unsupported parser type: bogus/);
  });

  it('createMany maps each config', () => {
    const list = LogParserFactory.createMany([cfg({ type: 'json' }), cfg({ type: 'nginx' })]);
    expect(list).toHaveLength(2);
    expect(list[0]).toBeInstanceOf(JsonLogParser); expect(list[1]).toBeInstanceOf(NginxLogParser);
  });

  it('detectFormat static: json/nginx/apache/application/garbage=>null', () => {
    expect(LogParserFactory.detectFormat(JSON_LINE)).toBe('json');
    expect(LogParserFactory.detectFormat(NGINX_200)).toBe('nginx');
    // QUIRK (locked): factory tries nginx before apache; apache-common line matches nginx detect too => 'nginx'
    expect(LogParserFactory.detectFormat(APACHE_200)).toBe('nginx');
    expect(LogParserFactory.detectFormat(APP_LINE)).toBe('application');
    expect(LogParserFactory.detectFormat('zzz garbage')).toBeNull();
  });

  it('static parse auto-detects and parses; garbage => null', async () => {
    const r = await LogParserFactory.parse(NGINX_500);
    expect(r!.parser).toBe('nginx'); expect(r!.level).toBe('error');
    const j = await LogParserFactory.parse(JSON_LINE);
    expect(j!.parser).toBe('json');
    expect(await LogParserFactory.parse('zzz garbage')).toBeNull();
    expect(await LogParserFactory.parse('')).toBeNull();
  });
});
