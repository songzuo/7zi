/**
 * WebSocket API Tests - WebSocket 实时监控接口测试
 * 覆盖 api/websocket-api.ts 的连接处理、消息协议、广播与心跳
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WebSocket as WSWebSocket } from 'ws';
import { WebSocketAPI } from '../api/websocket-api';
import { Monitor } from '../utils/monitor';
import { Broker } from '../core/broker';
import { MonitorEventType, QueueType } from '../types';

/** 暴露受保护成员, 便于在不启动真实服务器的情况下驱动协议分支 */
class TestableWebSocketAPI extends WebSocketAPI {
  public callHandleConnection(ws: WSWebSocket): void {
    this.handleConnection(ws);
  }

  public callHandleMessage(ws: WSWebSocket, data: string): void {
    this.handleMessage(ws, data);
  }

  public callBroadcast(message: { type: string; data: unknown; timestamp: number }): void {
    this.broadcast(message);
  }
}

/** 构造一个最小可用的假 WebSocket 客户端 */
function createFakeClient(readyState: number = WSWebSocket.OPEN) {
  const sent: string[] = [];
  const handlers: Record<string, (arg?: unknown) => void> = {};

  const client = {
    readyState,
    sent,
    handlers,
    send: vi.fn((payload: string) => {
      sent.push(payload);
    }),
    close: vi.fn(),
    on: vi.fn((event: string, handler: (arg?: unknown) => void) => {
      handlers[event] = handler;
    })
  };

  return client as unknown as WSWebSocket & typeof client;
}

describe('WebSocketAPI', () => {
  let broker: Broker;
  let monitor: Monitor;
  let api: TestableWebSocketAPI;

  beforeEach(async () => {
    broker = new Broker('ws-broker', 'WS Broker');
    await broker.initialize();
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor = new Monitor(broker, 1000);
    api = new TestableWebSocketAPI(broker, monitor, 0);
  });

  afterEach(async () => {
    await api.stop();
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('connection handling', () => {
    it('should register the client and send a welcome message', () => {
      const client = createFakeClient();

      api.callHandleConnection(client);

      expect(api.getClientCount()).toBe(1);
      expect(client.sent).toHaveLength(1);
      const welcome = JSON.parse(client.sent[0]);
      expect(welcome.type).toBe('connected');
      expect(welcome.data.message).toContain('Welcome');
    });

    it('should remove the client on close', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      client.handlers.close?.();

      expect(api.getClientCount()).toBe(0);
    });

    it('should remove the client on error', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      client.handlers.error?.(new Error('boom'));

      expect(api.getClientCount()).toBe(0);
    });

    it('should expose the connected clients', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      expect(api.getClients()).toHaveLength(1);
    });
  });

  describe('message protocol', () => {
    it('should answer ping with pong', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      api.callHandleMessage(client, JSON.stringify({ type: 'ping' }));

      const response = JSON.parse(client.sent[client.sent.length - 1]);
      expect(response.type).toBe('pong');
      expect(response.data.timestamp).toBeGreaterThan(0);
    });

    it('should confirm subscriptions', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      api.callHandleMessage(client, JSON.stringify({ type: 'subscribe', data: { queue: 'q1' } }));

      const response = JSON.parse(client.sent[client.sent.length - 1]);
      expect(response.type).toBe('subscribed');
      expect(response.data).toEqual({ queue: 'q1' });
    });

    it('should confirm unsubscriptions', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      api.callHandleMessage(client, JSON.stringify({ type: 'unsubscribe', data: { queue: 'q1' } }));

      const response = JSON.parse(client.sent[client.sent.length - 1]);
      expect(response.type).toBe('unsubscribed');
    });

    it('should return the monitor report for get_stats', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      api.callHandleMessage(client, JSON.stringify({ type: 'get_stats' }));

      const response = JSON.parse(client.sent[client.sent.length - 1]);
      expect(response.type).toBe('stats');
      expect(response.data.summary.totalQueues).toBe(1);
    });

    it('should return an error for an unknown message type', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);

      api.callHandleMessage(client, JSON.stringify({ type: 'nope' }));

      const response = JSON.parse(client.sent[client.sent.length - 1]);
      expect(response.type).toBe('error');
      expect(response.data.message).toContain('Unknown message type: nope');
    });

    it('should log and swallow malformed JSON payloads', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const client = createFakeClient();
      api.callHandleConnection(client);

      expect(() => api.callHandleMessage(client, '{not json')).not.toThrow();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe('broadcasting', () => {
    it('should broadcast a monitor event to all open clients', () => {
      const client = createFakeClient();
      api.callHandleConnection(client);
      client.sent.length = 0;

      api.broadcastEvent({
        type: MonitorEventType.MESSAGE_PUBLISHED,
        timestamp: 123,
        data: { messageId: 'm1' }
      });

      const payload = JSON.parse(client.sent[0]);
      expect(payload.type).toBe(MonitorEventType.MESSAGE_PUBLISHED);
      expect(payload.timestamp).toBe(123);
      expect(payload.data).toEqual({ messageId: 'm1' });
    });

    it('should skip clients that are not open', () => {
      const client = createFakeClient(WSWebSocket.CLOSED);
      api.callHandleConnection(client);
      client.sent.length = 0;

      api.callBroadcast({ type: 'heartbeat', data: {}, timestamp: 1 });

      expect(client.sent).toHaveLength(0);
    });
  });

  describe('lifecycle', () => {
    it('should start and stop the server', async () => {
      await api.start();
      expect(api.getClientCount()).toBe(0);

      await api.stop();
    });

    it('should be safe to stop when never started', async () => {
      await expect(api.stop()).resolves.toBeUndefined();
    });
  });
});
