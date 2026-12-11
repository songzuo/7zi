/**
 * T535 新增测试 —— api/websocket-api.ts 真实 WebSocket 端到端
 *
 * 已有覆盖：
 *  - __tests__/websocket-api.test.ts：用 mock ws 覆盖协议分支
 *  - api/__tests__/api-boundaries.test.ts：广播/心跳/客户端计数
 *
 * 本文件补齐：真实 ws 客户端连接后的握手、协议往返、广播落地、
 * 多客户端同时收到广播、断开后客户端列表收敛。
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { WebSocket } from 'ws';
import { WebSocketAPI } from '../websocket-api';
import { Monitor } from '../../utils/monitor';
import { Broker } from '../../core/broker';
import { QueueType, MonitorEventType } from '../../types';

const PORT = 39872;

interface Client {
  ws: WebSocket;
  received: Record<string, unknown>[];
}

/**
 * 连接并立即挂上持久的消息收集器 —— 服务端的欢迎消息可能在
 * 'open' 事件之后立刻到达，若等到 open 才挂监听会丢首包。
 */
function connect(): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    const received: Record<string, unknown>[] = [];

    ws.on('message', (raw: WebSocket.RawData) => {
      try {
        received.push(JSON.parse(raw.toString()));
      } catch {
        // 非法 JSON 忽略
      }
    });
    ws.on('error', reject);
    ws.on('open', () => resolve({ ws, received }));
  });
}

/** 等待满足条件的消息（已到达的历史消息也算）。 */
function waitFor(
  client: Client,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  const existing = client.received.find(predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timeout waiting for ws message'));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (predicate(parsed)) {
        cleanup();
        resolve(parsed);
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      client.ws.off('message', onMessage);
    };

    client.ws.on('message', onMessage);
  });
}

describe('WebSocketAPI 端到端 (T535)', () => {
  let broker: Broker;
  let monitor: Monitor;
  let api: WebSocketAPI;

  beforeAll(async () => {
    broker = new Broker('t535-ws');
    await broker.initialize();
    await broker.createQueue({ name: 'ws-q', type: QueueType.NORMAL });
    monitor = new Monitor(broker, 1000);
    api = new WebSocketAPI(broker, monitor, PORT);
    await api.start();
  });

  afterAll(async () => {
    await api.stop();
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  it('应该在连接后收到 connected 欢迎消息', async () => {
    const client = await connect();
    const msg = await waitFor(client, m => m.type === 'connected');
    expect(msg.type).toBe('connected');
    expect(String((msg.data as { message: string }).message)).toContain('Welcome');
    client.ws.close();
  });

  it('应该在连接后把客户端计数增加到 1', async () => {
    const before = api.getClientCount();
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    expect(api.getClientCount()).toBe(before + 1);
    client.ws.close();
  });

  it('应该对 ping 请求回复 pong', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send(JSON.stringify({ type: 'ping' }));

    const msg = await waitFor(client, m => m.type === 'pong');
    expect(msg.type).toBe('pong');
    client.ws.close();
  });

  it('应该对 subscribe 请求回复 subscribed 并回显数据', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send(JSON.stringify({ type: 'subscribe', data: { queue: 'ws-q' } }));

    const msg = await waitFor(client, m => m.type === 'subscribed');
    expect((msg.data as { queue: string }).queue).toBe('ws-q');
    client.ws.close();
  });

  it('应该对 unsubscribe 请求回复 unsubscribed', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send(JSON.stringify({ type: 'unsubscribe', data: { queue: 'ws-q' } }));

    const msg = await waitFor(client, m => m.type === 'unsubscribed');
    expect(msg.type).toBe('unsubscribed');
    client.ws.close();
  });

  it('应该对 get_stats 请求返回 stats 消息', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send(JSON.stringify({ type: 'get_stats' }));

    const msg = await waitFor(client, m => m.type === 'stats');
    expect(msg.type).toBe('stats');
    expect((msg.data as { summary: { totalQueues: number } }).summary.totalQueues).toBeGreaterThan(0);
    client.ws.close();
  });

  it('应该对未知消息类型回复 error', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send(JSON.stringify({ type: 'not-a-real-type' }));

    const msg = await waitFor(client, m => m.type === 'error');
    expect(String((msg.data as { message: string }).message)).toContain('Unknown message type');
    client.ws.close();
  });

  it('应该在收到非法 JSON 时不断开连接', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    client.ws.send('{not json');

    // 连接仍然可用
    client.ws.send(JSON.stringify({ type: 'ping' }));
    const msg = await waitFor(client, m => m.type === 'pong');
    expect(msg.type).toBe('pong');
    client.ws.close();
  });

  it('应该把广播事件投递给已连接的客户端', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');

    api.broadcastEvent({
      type: MonitorEventType.MESSAGE_PUBLISHED,
      data: { messageId: 'm-1', queueName: 'ws-q' },
      timestamp: Date.now()
    });

    const msg = await waitFor(client, m => m.type === MonitorEventType.MESSAGE_PUBLISHED);
    expect((msg.data as { messageId: string }).messageId).toBe('m-1');
    client.ws.close();
  });

  it('应该把同一次广播投递给多个客户端', async () => {
    const a = await connect();
    const b = await connect();
    await waitFor(a, m => m.type === 'connected');
    await waitFor(b, m => m.type === 'connected');

    api.broadcastEvent({
      type: MonitorEventType.QUEUE_CREATED,
      data: { queueName: 'broadcast-q' },
      timestamp: Date.now()
    });

    const [ma, mb] = await Promise.all([
      waitFor(a, m => m.type === MonitorEventType.QUEUE_CREATED),
      waitFor(b, m => m.type === MonitorEventType.QUEUE_CREATED)
    ]);
    expect(ma.data).toEqual(mb.data);
    a.ws.close();
    b.ws.close();
  });

  it('应该在客户端断开后从客户端列表中移除', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    const before = api.getClientCount();

    await new Promise<void>((resolve) => {
      client.ws.on('close', () => resolve());
      client.ws.close();
    });
    await new Promise(r => setTimeout(r, 200));

    expect(api.getClientCount()).toBeLessThan(before);
  });

  it('应该在 clients 列表中暴露已连接客户端', async () => {
    const client = await connect();
    await waitFor(client, m => m.type === 'connected');
    expect(api.getClients().length).toBeGreaterThan(0);
    client.ws.close();
  });
});
