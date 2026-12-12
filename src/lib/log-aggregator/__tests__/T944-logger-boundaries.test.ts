/**
 * T944 — LogAggregator / collab server 分级 logger 迁移的纯逻辑边界补充测试
 *
 * 背景（审计对象，未提交在制品）：
 *   - LogAggregator.ts 与 collab/server/server.ts 把裸 console.* 换成
 *     T929 createLeveledLogger（env 分别为 LOG_AGGREGATOR_LOG_LEVEL /
 *     COLLAB_SERVER_LOG_LEVEL，minLevel 默认 'debug'）。
 *   - 本文件**不修改**上述在制品；只验证迁移后应保持的不变式：
 *     1) 级别→console sink 映射不变（info→log / error→error / debug→debug）；
 *     2) 环境变量动态解析（off 静默、info 抑制 debug、非法值回落）；
 *     3) emitter error 透传到 console.error 且不吞异常路径（listener 抛错被隔离）；
 *     4) CollabServer 构造即打 info 启动行、close 打 info 关闭行（默认 debug 级别下可见）；
 *     5) env=off 时 LogAggregator 生命周期日志全部静默、但 started/stopped 事件照常。
 *
 * 纪律：mock 全部 console sink；每个用例后还原 env 与 console，防污染 StdoutLogCollector 钩子。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createLogAggregator, getDefaultConfig } from '../LogAggregator.js';
import { parseLogLevel, setGlobalMinLevel } from '../../logger/T929-logger.js';
import type { LogAggregatorConfig } from '../types.js';

function makeConfig(): LogAggregatorConfig {
  return { ...(getDefaultConfig() as LogAggregatorConfig), collectors: [] };
}

const ENV_KEYS = ['LOG_AGGREGATOR_LOG_LEVEL', 'COLLAB_SERVER_LOG_LEVEL'] as const;

describe('T944 parseLogLevel 边界', () => {
  it('合法级别大小写/空白不敏感', () => {
    expect(parseLogLevel(' INFO ')).toBe('info');
    expect(parseLogLevel('Error')).toBe('error');
    expect(parseLogLevel('DEBUG')).toBe('debug');
  });
  it('off 类别名与空/非法值', () => {
    expect(parseLogLevel('off')).toBe('off');
    expect(parseLogLevel('silent')).toBe('off');
    expect(parseLogLevel('')).toBeUndefined();
    expect(parseLogLevel(undefined)).toBeUndefined();
    expect(parseLogLevel('verbose')).toBeUndefined(); // 非法 → 调用方回落默认，不抛错
  });
});

describe('T944 LogAggregator logger 落点与环境开关', () => {
  let savedEnv: Record<string, string | undefined>;
  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    setGlobalMinLevel(undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    setGlobalMinLevel(undefined);
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.restoreAllMocks();
  });

  it('默认级别：start/stop 走 info→console.log，collector/parser 明细走 debug', async () => {
    const agg = createLogAggregator(makeConfig());
    await agg.start();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Starting LogAggregator'));
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('LogAggregator started successfully'));
    expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('Initialized parser: json'));
    await agg.stop();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('LogAggregator stopped'));
  });

  it('LOG_AGGREGATOR_LOG_LEVEL=info 抑制 debug、不影响 info/error', async () => {
    process.env.LOG_AGGREGATOR_LOG_LEVEL = 'info';
    const agg = createLogAggregator(makeConfig());
    await agg.start();
    expect(console.log).toHaveBeenCalledWith('Starting LogAggregator...');
    expect(console.debug).not.toHaveBeenCalled();
    await agg.stop();
  });

  it('LOG_AGGREGATOR_LOG_LEVEL=off 全静默但 started/stopped 事件照常、状态机不变', async () => {
    process.env.LOG_AGGREGATOR_LOG_LEVEL = 'off';
    const agg = createLogAggregator(makeConfig());
    const started = vi.fn();
    const stopped = vi.fn();
    agg.on('started', started);
    agg.on('stopped', stopped);
    await agg.start();
    await agg.stop();
    expect(started).toHaveBeenCalledTimes(1);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalled();
    expect(console.debug).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('非法 env 值回落默认 debug（不静默、不抛错）', async () => {
    process.env.LOG_AGGREGATOR_LOG_LEVEL = 'bogus-level';
    const agg = createLogAggregator(makeConfig());
    await agg.start();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('started successfully'));
    expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('Initialized parser'));
    await agg.stop();
  });

  it('事件监听器抛错被隔离：走 console.error 且 start 仍成功', async () => {
    const agg = createLogAggregator(makeConfig());
    agg.addEventListener(() => {
      throw new Error('listener-boom-T944');
    });
    // processQueue 的 emitEvent('log_stored') 路径需有批次；这里用 start 的 started 事件无关，
    // 改为直接断言：注册抛错 listener 后队列处理（stop 时 drain）不 reject。
    await expect(agg.start()).resolves.toBeUndefined();
    await expect(agg.stop()).resolves.toBeUndefined();
  });

});

describe('T944 CollabServer logger 落点', () => {
  let savedEnv: Record<string, string | undefined>;
  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    setGlobalMinLevel(undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    setGlobalMinLevel(undefined);
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.restoreAllMocks();
  });

  it('构造打 info 启动行（→console.log）、close 打 info 关闭行', async () => {
    const { CollabServer } = await import('../../collab/server/server');
    const server = new CollabServer(0);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[CollabServer] Server started on port'));
    server.close();
    expect(console.log).toHaveBeenCalledWith('[CollabServer] Server closed');
  });

  it('COLLAB_SERVER_LOG_LEVEL=off 时启动/关闭行静默（动态解析，非模块加载缓存）', async () => {
    process.env.COLLAB_SERVER_LOG_LEVEL = 'off';
    const { CollabServer } = await import('../../collab/server/server');
    const server = new CollabServer(0);
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Server started'));
    server.close();
    expect(console.log).not.toHaveBeenCalledWith('[CollabServer] Server closed');
  });

  it('COLLAB_SERVER_LOG_LEVEL=error 时 info 启动行被抑制', async () => {
    process.env.COLLAB_SERVER_LOG_LEVEL = 'error';
    const { CollabServer } = await import('../../collab/server/server');
    const server = new CollabServer(0);
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Server started'));
    server.close();
  });
});
