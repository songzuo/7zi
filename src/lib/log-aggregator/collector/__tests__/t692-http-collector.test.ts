/**
 * T692 — HttpLogCollector 正式测试
 *
 * 缺口依据：覆盖率实测 LogCollector.ts 未覆盖行集中在 HttpLogCollector
 * （409-524 几乎全段：HTTP 服务启停、请求体读取/解析、任意路径回 404、
 * 异常回 500、collect() 生成器），既有 LogCollector.test.ts 只测了
 * LogCollectorFactory.create 返回实例，从不真正起服务。
 *
 * 约定：全部引用生产实现 HttpLogCollector；不 mock 被测逻辑。
 * 外部边界：真实回环 HTTP（localhost:3000，生产实现硬编码端口），
 * 用真实 fetch 打自己的服务验证 round-trip；端口被占用时整文件跳过，
 * 避免 CI 并行假红。flushInterval 设大值避免定时器噪音，
 * 批量阈值用 batchSize 触发同步 flush。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HttpLogCollector } from '../LogCollector.js';
import type { LogCollectorConfig, LogEntry } from '../../types.js';

function makeConfig(overrides: Partial<LogCollectorConfig> = {}): LogCollectorConfig {
  return {
    id: 't692-http',
    type: 'http',
    enabled: true,
    batchSize: 100,
    flushInterval: 3_600_000, // 大到不会在测试期间触发
    retryAttempts: 3,
    retryDelay: 100,
    bufferSize: 100,
    ...overrides,
  };
}

/** 探测 3000 端口是否空闲（HttpLogCollector 硬编码 listen 3000）。 */
async function port3000Free(): Promise<boolean> {
  const { createServer } = await import('http');
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(3000, () => probe.close(() => resolve(true)));
  });
}

const PORT_FREE = await port3000Free();

/** 原生 http 请求：agent:false 禁 keep-alive 复用已关闭 server 的连接。 */
async function postLog(
  body: string,
  path = '/logs',
  method = 'POST',
): Promise<{ status: number; text: string }> {
  const { request } = await import('http');
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: 3000, path, method, agent: false, headers: { 'Content-Type': 'application/json' } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString() }));
      },
    );
    req.on('error', reject);
    req.end(method === 'POST' ? body : undefined);
  });
}


describe.skipIf(!PORT_FREE)('T692 HttpLogCollector（真实回环 HTTP）', () => {
  let collector: HttpLogCollector;
  const batches: LogEntry[][] = [];

  beforeEach(() => {
    batches.length = 0;
    collector = new HttpLogCollector(makeConfig());
    collector.on('batch', (entries: LogEntry[]) => batches.push(entries));
  });

  afterEach(async () => {
    await collector.stop();
  });

  it('start 后监听 3000 并接受单条 JSON 对象 POST，返回 success 与 received=1', async () => {
    const started = vi.fn();
    collector.on('started', started);
    await collector.start();
    expect(collector.getStatus().isRunning).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);

    const res = await postLog(JSON.stringify({ message: 'hello http', level: 'warn', host: 'h1' }));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.text) as { success: boolean; received: number };
    expect(body.success).toBe(true);
    expect(body.received).toBe(1);

    expect(collector.getStats().totalCollected).toBe(1);
    expect(collector.getStats().bufferSize).toBe(1);
  });

  it('POST JSON 数组时每条都生成 entry（receive=数组长度）', async () => {
    await collector.start();
    const res = await postLog(JSON.stringify([
      { message: 'a1', level: 'error' },
      { message: 'a2', level: 'info' },
      { level: 'debug' }, // 缺 message 时回退为 JSON.stringify(item)
    ]));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.text) as { received: number };
    expect(body.received).toBe(3);
    expect(collector.getStats().totalCollected).toBe(3);
  });

  it('POST 非 JSON 纯文本时按 info 级别生成一条 entry', async () => {
    await collector.start();
    const res = await postLog('plain http line');
    expect(res.status).toBe(200);
    expect((JSON.parse(res.text) as { received: number }).received).toBe(1);

    await collector.stop();
    expect(batches).toHaveLength(1);
    const entry = batches[0][0];
    expect(entry.message).toBe('plain http line');
    expect(entry.level).toBe('info');
    expect(entry.raw).toBe('plain http line');
  });

  it('非 POST /logs 路径返回 404 Not Found', async () => {
    await collector.start();
    const getRes = await postLog('', '/logs', 'GET');
    expect(getRes.status).toBe(404);
    expect(getRes.text).toBe('Not Found');

    const otherRes = await postLog('{"message":"x"}', '/other');
    expect(otherRes.status).toBe(404);
    expect(collector.getStats().totalCollected).toBe(0);
  });

  it('stop 后 flush 残留缓冲并触发 stopped，端口随即释放', async () => {
    const stopped = vi.fn();
    collector.on('stopped', stopped);
    await collector.start();
    await postLog(JSON.stringify({ message: 'flush me', level: 'info', service: 'svc-a' }));
    expect(batches).toHaveLength(0); // batchSize=100，未达阈值仍在缓冲

    await collector.stop();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    expect(batches[0][0].source.service).toBe('svc-a');
    expect(batches[0][0].source.name).toBe('t692-http');

    // 端口已释放：再次 start 应能成功（证明 doStop 真的 close 了 server）
    await collector.start();
    expect(collector.getStatus().isRunning).toBe(true);
  });

  it('collect() 生成器在运行中产出缓冲批次，stop 后迭代结束', async () => {
    await collector.start();
    await postLog(JSON.stringify({ message: 'via collect()', level: 'info' }));

    const gen = collector.collect();
    // collect() 内部每轮 sleep 1000ms；用真实等待推进到首个 yield。
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value).toHaveLength(1);
    expect(first.value[0].message).toBe('via collect()');

    await collector.stop();
    const end = await gen.next();
    expect(end.done).toBe(true);
  });

  it('达到 batchSize 时立即 flush 并发出 batch 事件', async () => {
    const small = new HttpLogCollector(makeConfig({ id: 't692-http-small', batchSize: 2 }));
    small.on('batch', (entries: LogEntry[]) => batches.push(entries));
    await small.start();
    try {
      for (const msg of ['b1', 'b2']) {
        const res = await postLog(JSON.stringify({ message: msg, level: 'info' }));
        expect(res.status).toBe(200);
      }
      expect(batches).toHaveLength(1);
      expect(batches[0].map((e) => e.message)).toEqual(['b1', 'b2']);
      expect(small.getStats().bufferSize).toBe(0);
    } finally {
      await small.stop();
    }
  });
});
