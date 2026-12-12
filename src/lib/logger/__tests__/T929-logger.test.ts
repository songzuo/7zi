/**
 * T929-logger 定向测试
 *
 * 覆盖：
 *  - 级别 → console sink 映射（info→console.log / warn→console.warn / error→console.error / debug→console.debug）
 *  - 环境变量开关（COLLAB_LOG_LEVEL）按级别过滤
 *  - 'off' 完全静默
 *  - 非法环境变量取值回落默认（不抛错）
 *  - 运行时 setGlobalMinLevel 覆盖
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createLeveledLogger,
  parseLogLevel,
  setGlobalMinLevel,
} from '../T929-logger';

const ENV_VAR = 'COLLAB_LOG_LEVEL';

describe('T929-logger', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let debugSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    delete process.env[ENV_VAR];
    setGlobalMinLevel(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setGlobalMinLevel(undefined);
    delete process.env[ENV_VAR];
  });

  it('parseLogLevel 解析合法级别', () => {
    expect(parseLogLevel('debug')).toBe('debug');
    expect(parseLogLevel('INFO')).toBe('info');
    expect(parseLogLevel(' error ')).toBe('error');
    expect(parseLogLevel('off')).toBe('off');
    expect(parseLogLevel('silent')).toBe('off');
  });

  it('parseLogLevel 对非法/空值返回 undefined', () => {
    expect(parseLogLevel(undefined)).toBeUndefined();
    expect(parseLogLevel('')).toBeUndefined();
    expect(parseLogLevel('verbose')).toBeUndefined();
  });

  it('默认级别为 debug，四级各自落到对应 console sink', () => {
    const log = createLeveledLogger({ envVar: ENV_VAR });
    expect(log.currentLevel()).toBe('debug');

    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');

    expect(debugSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('info 走 console.log（与迁移前裸 console.log 的落点一致）', () => {
    const log = createLeveledLogger({ envVar: ENV_VAR });
    log.info('hello');
    expect(logSpy).toHaveBeenCalledWith('hello');
  });

  it('error 携带错误对象与附加数据', () => {
    const log = createLeveledLogger({ envVar: ENV_VAR });
    const err = new Error('boom');
    log.error('failed', err, { a: 1 });
    expect(errorSpy).toHaveBeenCalledWith('failed', err, { a: 1 });
  });

  it('环境变量设为 warn 时，debug/info 被过滤，warn/error 保留', () => {
    process.env[ENV_VAR] = 'warn';
    const log = createLeveledLogger({ envVar: ENV_VAR });
    expect(log.currentLevel()).toBe('warn');

    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');

    expect(debugSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("环境变量设为 'off' 时完全静默", () => {
    process.env[ENV_VAR] = 'off';
    const log = createLeveledLogger({ envVar: ENV_VAR });
    expect(log.currentLevel()).toBe('off');
    expect(log.isEnabled('error')).toBe(false);

    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');

    expect(debugSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('非法环境变量取值回落到构造参数默认级别，不抛错', () => {
    process.env[ENV_VAR] = 'nonsense';
    const log = createLeveledLogger({ envVar: ENV_VAR, minLevel: 'info' });
    expect(log.currentLevel()).toBe('info');
    log.info('i');
    expect(logSpy).toHaveBeenCalledTimes(1);
  });

  it('运行时 setGlobalMinLevel 优先级最高', () => {
    process.env[ENV_VAR] = 'error';
    const log = createLeveledLogger({ envVar: ENV_VAR });
    setGlobalMinLevel('debug');
    expect(log.currentLevel()).toBe('debug');
    log.info('i');
    expect(logSpy).toHaveBeenCalledTimes(1);

    setGlobalMinLevel(undefined);
    expect(log.currentLevel()).toBe('error');
  });

  it('prefix 会加在消息前面', () => {
    const log = createLeveledLogger({ envVar: ENV_VAR, prefix: '[X] ' });
    log.info('msg');
    expect(logSpy).toHaveBeenCalledWith('[X] msg');
  });
});
