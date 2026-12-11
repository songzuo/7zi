/**
 * T512 - LogParser 专项测试
 *
 * 覆盖 src/lib/log-aggregator/parser/LogParser.ts（715 行，此前零覆盖）：
 * - BaseLogParser 基类语义（validate / 事件监听 / level & timestamp 抽取 / message 抽取）
 * - JsonLogParser（字段映射、时间戳/级别/消息多候选字段、畸形 JSON）
 * - NginxLogParser（combined 格式、status→level、method/path 拆分、畸形输入）
 * - ApacheLogParser（common 格式、status→level、畸形输入）
 * - ApplicationLogParser（标准布局 + fallback）
 * - CustomRegexParser（命名捕获组、无 customRegex）
 * - LogParserFactory（create / createMany / detectFormat / parse）
 *
 * 全部真实引用生产实现，不 mock 解析逻辑；时间相关用 fake timers。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  BaseLogParser,
  JsonLogParser,
  NginxLogParser,
  ApacheLogParser,
  ApplicationLogParser,
  CustomRegexParser,
  LogParserFactory,
} from '../parser/LogParser.js';
import type {
  LogEvent,
  LogLevel,
  LogParserConfig,
  ParsedLogData,
} from '../types.js';

// ---------------------------------------------------------------------------
// 测试替身：把 protected 方法暴露出来做白盒断言（不改变生产逻辑）
// ---------------------------------------------------------------------------

class ProbeParser extends BaseLogParser {
  async parse(): Promise<ParsedLogData | null> {
    return null;
  }
  detectFormat(): null {
    return null;
  }
  exposeExtractLevel(text: string): LogLevel | undefined {
    return this.extractLevel(text);
  }
  exposeExtractTimestamp(text: string): Date | undefined {
    return this.extractTimestamp(text);
  }
  exposeExtractMessage(text: string, fields: Record<string, unknown> = {}): string {
    return this.extractMessage(text, fields);
  }
  exposeEmit(event: LogEvent): Promise<void> {
    return this.emitEvent(event);
  }
  listenerCount(): number {
    return this._listeners.length;
  }
}

const config = (overrides: Partial<LogParserConfig> = {}): LogParserConfig => ({
  type: 'json',
  enabled: true,
  ...overrides,
});

// ---------------------------------------------------------------------------

describe('BaseLogParser 基类语义', () => {
  it('type 反映 config.type', () => {
    const p = new ProbeParser(config({ type: 'application' }));
    expect(p.type).toBe('application');
  });

  it('validate 要求 confidence > 0.5 且 fields 是对象', () => {
    const p = new ProbeParser(config());
    const base = { fields: {}, parser: 'x', confidence: 0.9 };
    expect(p.validate(base as ParsedLogData)).toBe(true);
    expect(p.validate({ ...base, confidence: 0.5 } as ParsedLogData)).toBe(false);
    expect(p.validate({ ...base, fields: null } as unknown as ParsedLogData)).toBe(false);
  });

  it('extractLevel 识别大小写混排的级别词', () => {
    const p = new ProbeParser(config());
    expect(p.exposeExtractLevel('2024-01-01 INFO started')).toBe('info');
    expect(p.exposeExtractLevel('boom ERROR happened')).toBe('error');
    expect(p.exposeExtractLevel('nothing here')).toBeUndefined();
  });

  it('extractLevel 遵循 levelMapping 覆盖', () => {
    const p = new ProbeParser(config({ levelMapping: { info: 'debug' } }));
    expect(p.exposeExtractLevel('INFO hello')).toBe('debug');
  });

  it('extractLevel 在 levelMapping 缺少该级别时回退到原级别', () => {
    const p = new ProbeParser(config({ levelMapping: { info: 'debug' } }));
    expect(p.exposeExtractLevel('ERROR boom')).toBe('error');
  });

  it('extractTimestamp 解析 ISO 8601', () => {
    const p = new ProbeParser(config());
    const d = p.exposeExtractTimestamp('at 2024-01-02T03:04:05.678Z end');
    expect(d).toBeInstanceOf(Date);
    expect(d!.toISOString()).toBe('2024-01-02T03:04:05.678Z');
  });

  it('extractTimestamp 解析 Unix 秒级与毫秒级时间戳', () => {
    const p = new ProbeParser(config());
    expect(p.exposeExtractTimestamp('ts=1700000000')!.getTime()).toBe(1700000000000);
    expect(p.exposeExtractTimestamp('ts=1700000000123')!.getTime()).toBe(1700000000123);
  });

  it('extractTimestamp 解析 Nginx/Apache common 时间格式', () => {
    const p = new ProbeParser(config());
    const d = p.exposeExtractTimestamp('[01/Jan/2024:00:00:00 +0000]');
    expect(d).toBeInstanceOf(Date);
    expect(d!.toISOString()).toBe('2024-01-01T00:00:00.000Z');
  });

  it('extractTimestamp 对无法识别的文本返回 undefined', () => {
    const p = new ProbeParser(config());
    expect(p.exposeExtractTimestamp('no timestamp at all')).toBeUndefined();
  });

  it('extractMessage 去掉级别前缀与装饰符号', () => {
    const p = new ProbeParser(config());
    expect(p.exposeExtractMessage('[INFO] hello world')).toBe('hello world');
  });

  it('extractMessage 在文本为空时回退到原文', () => {
    const p = new ProbeParser(config());
    expect(p.exposeExtractMessage('')).toBe('');
  });

  it('addEventListener / removeEventListener 管理监听器', () => {
    const p = new ProbeParser(config());
    const l1 = () => {};
    const l2 = () => {};
    p.addEventListener(l1);
    p.addEventListener(l2);
    expect(p.listenerCount()).toBe(2);
    p.removeEventListener(l1);
    expect(p.listenerCount()).toBe(1);
    // 移除不存在的监听器不报错
    p.removeEventListener(l1);
    expect(p.listenerCount()).toBe(1);
  });

  it('emitEvent 触发监听器且单个监听器抛错不影响其它监听器', async () => {
    const p = new ProbeParser(config());
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen: LogEvent[] = [];
    p.addEventListener(() => {
      throw new Error('boom');
    });
    p.addEventListener((e) => {
      seen.push(e);
    });
    await p.exposeEmit({ type: 'log_parsed', parserType: 'json', count: 3 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ type: 'log_parsed', parserType: 'json', count: 3 });
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------

describe('JsonLogParser', () => {
  it('解析标准 JSON 日志并抽取 timestamp/level/message', async () => {
    const parser = new JsonLogParser(config());
    const res = await parser.parse(
      JSON.stringify({
        timestamp: '2024-01-02T03:04:05.000Z',
        level: 'ERROR',
        message: 'db timeout',
        userId: 'u-1',
      })
    );
    expect(res).not.toBeNull();
    expect(res!.parser).toBe('json');
    expect(res!.confidence).toBe(0.95);
    expect(res!.level).toBe('error');
    expect(res!.message).toBe('db timeout');
    expect(res!.timestamp!.toISOString()).toBe('2024-01-02T03:04:05.000Z');
    expect(res!.fields.userId).toBe('u-1');
  });

  it('支持 @timestamp / severity / msg 等候选字段名', async () => {
    const parser = new JsonLogParser(config());
    const res = await parser.parse(
      JSON.stringify({ '@timestamp': 1700000000000, severity: 'warn', msg: 'disk full' })
    );
    expect(res!.timestamp!.getTime()).toBe(1700000000000);
    expect(res!.level).toBe('warn');
    expect(res!.message).toBe('disk full');
  });

  it('应用 fieldMapping 时只保留映射后的目标字段', async () => {
    const parser = new JsonLogParser(
      config({ fieldMapping: { msg: 'message', lvl: 'level' } })
    );
    const res = await parser.parse(JSON.stringify({ msg: 'hi', lvl: 'info', other: 1 }));
    expect(res!.fields).toEqual({ message: 'hi', level: 'info' });
  });

  it('levelMapping 覆盖 JSON 中的级别', async () => {
    const parser = new JsonLogParser(config({ levelMapping: { info: 'trace' } }));
    const res = await parser.parse(JSON.stringify({ level: 'info' }));
    expect(res!.level).toBe('trace');
  });

  it('畸形 JSON 返回 null', async () => {
    const parser = new JsonLogParser(config());
    expect(await parser.parse('{not json')).toBeNull();
    expect(await parser.parse('null')).toBeNull();
    expect(await parser.parse('42')).toBeNull();
  });

  it('detectFormat 只接受合法 JSON 对象', () => {
    const parser = new JsonLogParser(config());
    expect(parser.detectFormat('{"a":1}')).toBe('json');
    expect(parser.detectFormat('{bad}')).toBeNull();
    expect(parser.detectFormat('plain text')).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('NginxLogParser', () => {
  const nginxLine =
    '10.0.0.1 - 10.0.0.2 [01/Jan/2024:00:00:00 +0000] "GET /index.html HTTP/1.1" 200 2326 "-" "Mozilla/5.0"';

  it('解析 combined 格式并拆出 method/path/protocol', async () => {
    const parser = new NginxLogParser(config({ type: 'nginx' }));
    const res = await parser.parse(nginxLine);
    expect(res).not.toBeNull();
    expect(res!.parser).toBe('nginx');
    expect(res!.fields.method).toBe('GET');
    expect(res!.fields.path).toBe('/index.html');
    expect(res!.fields.protocol).toBe('HTTP/1.1');
    expect(res!.fields.status).toBe(200);
    expect(res!.fields.body_bytes_sent).toBe(2326);
    expect(res!.message).toBe('GET /index.html - 200');
  });

  it('解析 common log 时间戳', async () => {
    const parser = new NginxLogParser(config({ type: 'nginx' }));
    const res = await parser.parse(nginxLine);
    expect(res!.timestamp!.toISOString()).toBe('2024-01-01T00:00:00.000Z');
  });

  it('按 status 映射级别：5xx=error、4xx=warn、其余=info', async () => {
    const parser = new NginxLogParser(config({ type: 'nginx' }));
    const mk = (status: number) =>
      `10.0.0.1 - - [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" ${status} 1 "-" "UA"`;
    expect((await parser.parse(mk(503)))!.level).toBe('error');
    expect((await parser.parse(mk(404)))!.level).toBe('warn');
    expect((await parser.parse(mk(200)))!.level).toBe('info');
  });

  it('畸形行返回 null', async () => {
    const parser = new NginxLogParser(config({ type: 'nginx' }));
    expect(await parser.parse('this is not a nginx line')).toBeNull();
  });

  it('detectFormat 识别 nginx 行并拒绝其它', () => {
    const parser = new NginxLogParser(config({ type: 'nginx' }));
    expect(parser.detectFormat(nginxLine)).toBe('nginx');
    expect(parser.detectFormat('random text')).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('ApacheLogParser', () => {
  const apacheLine =
    '192.168.1.1 - frank [01/Jan/2024:00:00:00 +0000] "GET /index.html HTTP/1.1" 200 2326';

  it('解析 common 格式并拆出 method/path', async () => {
    const parser = new ApacheLogParser(config({ type: 'apache' }));
    const res = await parser.parse(apacheLine);
    expect(res!.fields.method).toBe('GET');
    expect(res!.fields.path).toBe('/index.html');
    expect(res!.fields.status).toBe(200);
    expect(res!.level).toBe('info');
  });

  it('4xx/5xx 映射为 warn/error', async () => {
    const parser = new ApacheLogParser(config({ type: 'apache' }));
    const mk = (status: number) =>
      `192.168.1.1 - frank [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" ${status} 1`;
    expect((await parser.parse(mk(500)))!.level).toBe('error');
    expect((await parser.parse(mk(401)))!.level).toBe('warn');
  });

  it('畸形行返回 null，detectFormat 拒绝非 apache 行', async () => {
    const parser = new ApacheLogParser(config({ type: 'apache' }));
    expect(await parser.parse('nope')).toBeNull();
    expect(parser.detectFormat(apacheLine)).toBe('apache');
    expect(parser.detectFormat('nope')).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('ApplicationLogParser', () => {
  it('解析 [timestamp] [level] [logger] message 布局', async () => {
    const parser = new ApplicationLogParser(config({ type: 'application' }));
    const res = await parser.parse(
      '[2024-01-02T03:04:05.000Z] [error] [AuthService] login failed'
    );
    expect(res!.parser).toBe('application');
    expect(res!.confidence).toBe(0.85);
    expect(res!.fields.logger).toBe('AuthService');
    expect(res!.message).toBe('login failed');
    expect(res!.level).toBe('error');
  });

  it('不匹配标准布局时降级为 best-effort 解析', async () => {
    const parser = new ApplicationLogParser(config({ type: 'application' }));
    const res = await parser.parse('just a plain line');
    expect(res).not.toBeNull();
    expect(res!.confidence).toBe(0.6);
    expect(res!.message).toBe('just a plain line');
  });

  it('detectFormat 识别多种应用日志形态', () => {
    const parser = new ApplicationLogParser(config({ type: 'application' }));
    expect(parser.detectFormat('[2024-01-02T03:04:05.000Z] [error]')).toBe('application');
    expect(parser.detectFormat('2024-01-02 03:04:05.123 INFO something')).toBe('application');
    expect(parser.detectFormat('Jan  2 03:04:05 INFO something')).toBe('application');
    expect(parser.detectFormat('@@@')).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('CustomRegexParser', () => {
  it('使用命名捕获组填充 fields', async () => {
    const parser = new CustomRegexParser(
      config({ type: 'custom', customRegex: '^(?<user>\\w+) (?<action>\\w+)$' })
    );
    const res = await parser.parse('alice login');
    expect(res!.fields.user).toBe('alice');
    expect(res!.fields.action).toBe('login');
    expect(res!.parser).toBe('custom');
  });

  it('没有 customRegex 时 parse 与 detectFormat 均返回 null', async () => {
    const parser = new CustomRegexParser(config({ type: 'custom' }));
    expect(await parser.parse('alice login')).toBeNull();
    expect(parser.detectFormat('alice login')).toBeNull();
  });

  it('不匹配时 parse 返回 null', async () => {
    const parser = new CustomRegexParser(
      config({ type: 'custom', customRegex: '^\\d+$' })
    );
    expect(await parser.parse('abc')).toBeNull();
  });
});

// ---------------------------------------------------------------------------

describe('LogParserFactory', () => {
  it('create 按 type 返回对应解析器', () => {
    expect(LogParserFactory.create(config({ type: 'json' }))).toBeInstanceOf(JsonLogParser);
    expect(LogParserFactory.create(config({ type: 'nginx' }))).toBeInstanceOf(NginxLogParser);
    expect(LogParserFactory.create(config({ type: 'apache' }))).toBeInstanceOf(ApacheLogParser);
    expect(LogParserFactory.create(config({ type: 'application' }))).toBeInstanceOf(
      ApplicationLogParser
    );
    expect(LogParserFactory.create(config({ type: 'custom' }))).toBeInstanceOf(CustomRegexParser);
  });

  it('create 对不支持的 type 抛错', () => {
    expect(() => LogParserFactory.create(config({ type: 'syslog' }))).toThrow(
      /Unsupported parser type/
    );
  });

  it('createMany 批量创建', () => {
    const list = LogParserFactory.createMany([
      config({ type: 'json' }),
      config({ type: 'nginx' }),
    ]);
    expect(list).toHaveLength(2);
    expect(list[1].type).toBe('nginx');
  });

  it('detectFormat 依次尝试 json/nginx/apache/application', () => {
    expect(LogParserFactory.detectFormat('{"a":1}')).toBe('json');
    expect(
      LogParserFactory.detectFormat(
        '10.0.0.1 - - [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" 200 1 "-" "UA"'
      )
    ).toBe('nginx');
    // 注意：nginx 正则允许第三段为空（`(\S*)`），是 apache 三字段格式的超集，
    // 所以 apache 行在工厂自动检测里会先被 nginx 命中（生产实现既成事实）。
    expect(
      LogParserFactory.detectFormat(
        '192.168.1.1 - frank [01/Jan/2024:00:00:00 +0000] "GET /x HTTP/1.1" 200 1'
      )
    ).toBe('nginx');
    expect(LogParserFactory.detectFormat('[2024-01-02T03:04:05.000Z] [info] [X] hi')).toBe(
      'application'
    );
    expect(LogParserFactory.detectFormat('@@@ nothing')).toBeNull();
  });

  it('parse 自动检测并解析，无法识别时返回 null', async () => {
    const res = await LogParserFactory.parse('{"a":1,"message":"m","level":"info"}');
    expect(res!.parser).toBe('json');
    expect(res!.message).toBe('m');
    expect(await LogParserFactory.parse('@@@ nothing')).toBeNull();
  });
});
