/**
 * T530 新增测试 —— api/ 层边界
 *
 * 已有覆盖（__tests__/rest-api.test.ts、__tests__/websocket-api.test.ts）：
 * REST 基础路由 + 部分 HTTP 生命周期；WS 连接/协议/广播。
 * 本文件补齐：REST 请求体类型强转边界、非法 JSON → 500、limit 非法值、
 * 未知消息 id 删除、死信配置强转；WS 心跳、broadcastEvent、客户端计数、
 * 未启动就 stop、readyState 非 OPEN 时不发送。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as http from 'http';
import { RestAPI } from '../rest-api';
import { WebSocketAPI } from '../websocket-api';
import { Monitor } from '../../utils/monitor';
import { Broker } from '../../core/broker';
import { QueueType, MonitorEventType, IWSMessage } from '../../types';

class TestableRestAPI extends RestAPI {
  public callRoute(
    method: string,
    path: string,
    req: http.IncomingMessage,
    query: Record<string, string | string[] | undefined>
  ) {
    return this.route(method, path, req, query);
  }

  public async callHandleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    return this.handleRequest(req, res);
  }
}

class TestableWebSocketAPI extends WebSocketAPI {
  public callBroadcastEvent(event: {
    type: MonitorEventType;
    data: unknown;
    timestamp: number;
  }) {
    return this.broadcastEvent(event);
  }

  public callSendToClient(ws: unknown, message: IWSMessage) {
    return this.sendToClient(ws as never, message);
  }
}

function createFakeRequest(body: string = ''): http.IncomingMessage {
  const handlers: Record<string, (arg?: unknown) => void> = {};
  const stream = {
    on(event: string, handler: (arg?: unknown) => void) {
      handlers[event] = handler;
      return stream;
    }
  } as unknown as http.IncomingMessage;

  setTimeout(() => {
    if (body) handlers.data?.(Buffer.from(body));
    handlers.end?.();
  }, 0);

  return stream;
}

describe('API 层边界 (T530)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('api-broker');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('RestAPI 请求体强转', () => {
    let api: TestableRestAPI;

    beforeEach(() => {
      api = new TestableRestAPI(broker, monitor, 0);
    });

    afterEach(async () => {
      await api.stop();
    });

    it('应该把非数字的 maxSize 丢弃为 undefined', async () => {
      const body = JSON.stringify({ name: 'q', type: 'normal', maxSize: 'lots' });
      const result = await api.callRoute('POST', '/api/queues', createFakeRequest(body), {});

      expect(result.success).toBe(true);
      expect(broker.hasQueue('q')).toBe(true);
    });

    it('应该把非对象的 deadLetterQueue 丢弃为 undefined', async () => {
      const body = JSON.stringify({ name: 'q2', type: 'normal', deadLetterQueue: 'nope' });
      const result = await api.callRoute('POST', '/api/queues', createFakeRequest(body), {});

      expect(result.success).toBe(true);
      expect(broker.hasQueue('q2')).toBe(true);
    });

    it('应该在消息体缺少 data 时用 undefined 发布', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      const result = await api.callRoute(
        'POST',
        '/api/queues/q1/messages',
        createFakeRequest('{}'),
        {}
      );

      expect(result.success).toBe(true);
      expect(broker.getQueue('q1')!.size()).toBe(1);
    });

    it('应该把非数字的 priority/delay/ttl/maxRetries 丢弃', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      const body = JSON.stringify({ data: 'x', priority: 'high', delay: 'soon' });
      const result = await api.callRoute(
        'POST',
        '/api/queues/q1/messages',
        createFakeRequest(body),
        {}
      );

      expect(result.success).toBe(true);
      const msg = broker.getQueue('q1')!.getMessage(
        (result.data as { id: string }).id
      );
      expect(msg!.priority).toBeUndefined();
      expect(msg!.delay).toBeUndefined();
    });

    it('应该在 limit 非数字时回退到默认 100', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      for (let i = 0; i < 3; i++) await broker.publish('q1', i);

      const result = await api.callRoute(
        'GET',
        '/api/queues/q1/messages',
        createFakeRequest(),
        { limit: 'abc' }
      );

      expect((result.data as unknown[]).length).toBe(3);
    });

    it('应该在删除不存在的消息时向上抛错 (由 handleRequest 转成 500)', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

      await expect(
        api.callRoute('DELETE', '/api/queues/q1/messages/ghost', createFakeRequest(), {})
      ).rejects.toThrow(/Message not found/);
    });

    it('应该在未知队列的 stats 路由上返回 null 数据', async () => {
      const result = await api.callRoute(
        'GET',
        '/api/queues/ghost/stats',
        createFakeRequest(),
        {}
      );

      expect(result.success).toBe(true);
      expect(result.data).toBeNull();
    });
  });

  describe('RestAPI HTTP 错误处理', () => {
    it('应该在非法 JSON 时返回 500 与 Invalid JSON 描述', async () => {
      const api = new TestableRestAPI(broker, monitor, 0);
      const statusCodes: number[] = [];
      const bodies: string[] = [];

      const res = {
        setHeader: vi.fn(),
        writeHead: (code: number) => statusCodes.push(code),
        end: (body?: string) => bodies.push(body ?? '')
      } as unknown as http.ServerResponse;

      const badReq = {
        ...createFakeRequest('{bad json'),
        method: 'POST',
        url: '/api/queues'
      } as http.IncomingMessage;

      await api.callHandleRequest(badReq, res);

      expect(statusCodes).toEqual([500]);
      expect(JSON.parse(bodies[0]).error).toBe('Invalid JSON');
      expect(JSON.parse(bodies[0]).success).toBe(false);
    });

    it('应该为 OPTIONS 预检返回 200 且不进入路由', async () => {
      const api = new TestableRestAPI(broker, monitor, 0);
      const statusCodes: number[] = [];
      const bodies: string[] = [];

      const res = {
        setHeader: vi.fn(),
        writeHead: (code: number) => statusCodes.push(code),
        end: (body?: string) => bodies.push(body ?? '')
      } as unknown as http.ServerResponse;

      const req = { ...createFakeRequest(), method: 'OPTIONS', url: '/api/queues' };
      await api.callHandleRequest(req as http.IncomingMessage, res);

      expect(statusCodes).toEqual([200]);
      expect(bodies[0]).toBe('');
    });

    it('应该设置 CORS 响应头', async () => {
      const api = new TestableRestAPI(broker, monitor, 0);
      const headers: Record<string, unknown> = {};

      const res = {
        setHeader: (k: string, v: unknown) => { headers[k] = v; },
        writeHead: vi.fn(),
        end: vi.fn()
      } as unknown as http.ServerResponse;

      // 无 Origin 头时不得授予通配 ACAO；白名单内 Origin 才回显
      const req = { ...createFakeRequest(), method: 'GET', url: '/api/queues' };
      await api.callHandleRequest(req as http.IncomingMessage, res);

      expect(headers['Access-Control-Allow-Origin']).toBeUndefined();
      expect(headers['Vary']).toBe('Origin');
      expect(headers['Access-Control-Allow-Methods']).toContain('POST');
    });

    it('应该把未知路由包装成 success:false 的 200 响应', async () => {
      const api = new TestableRestAPI(broker, monitor, 0);
      const bodies: string[] = [];

      const res = {
        setHeader: vi.fn(),
        writeHead: vi.fn(),
        end: (body?: string) => bodies.push(body ?? '')
      } as unknown as http.ServerResponse;

      const req = { ...createFakeRequest(), method: 'GET', url: '/nope' };
      await api.callHandleRequest(req as http.IncomingMessage, res);

      expect(JSON.parse(bodies[0]).error).toBe('Not found');
    });
  });

  describe('WebSocketAPI 边界', () => {
    let api: TestableWebSocketAPI;

    beforeEach(() => {
      api = new TestableWebSocketAPI(broker, monitor, 0);
    });

    afterEach(async () => {
      await api.stop();
    });

    it('应该在未启动时 stop 不抛错', async () => {
      await expect(api.stop()).resolves.toBeUndefined();
    });

    it('应该在没有客户端时报告 0 个客户端', () => {
      expect(api.getClientCount()).toBe(0);
      expect(api.getClients()).toEqual([]);
    });

    it('应该在 broadcastEvent 时把事件包装成 WS 消息广播', () => {
      const sent: string[] = [];
      const fakeClient = {
        readyState: 1, // OPEN
        send: (data: string) => sent.push(data)
      };
      // 直接塞进内部集合
      (api as unknown as { clients: Set<unknown> }).clients.add(fakeClient);

      api.callBroadcastEvent({
        type: MonitorEventType.QUEUE_CREATED,
        data: { queueName: 'q' },
        timestamp: 123
      });

      expect(sent).toHaveLength(1);
      const parsed = JSON.parse(sent[0]);
      expect(parsed.type).toBe(MonitorEventType.QUEUE_CREATED);
      expect(parsed.timestamp).toBe(123);
    });

    it('应该在客户端 readyState 非 OPEN 时跳过发送', () => {
      const sent: string[] = [];
      const fakeClient = {
        readyState: 0, // CONNECTING
        send: (data: string) => sent.push(data)
      };
      (api as unknown as { clients: Set<unknown> }).clients.add(fakeClient);

      api.callBroadcastEvent({
        type: MonitorEventType.QUEUE_CREATED,
        data: {},
        timestamp: 1
      });

      expect(sent).toHaveLength(0);
    });

    it('应该在 sendToClient 遇到非 OPEN 客户端时不发送', () => {
      const sent: string[] = [];
      const fakeClient = {
        readyState: 3, // CLOSED
        send: (data: string) => sent.push(data)
      };

      api.callSendToClient(fakeClient, { type: 'pong', data: {}, timestamp: 1 });
      expect(sent).toHaveLength(0);
    });

    it('应该在 start 之后定时广播心跳', async () => {
      vi.useFakeTimers();
      try {
        await api.start();
        const sent: string[] = [];
        const fakeClient = {
          readyState: 1,
          send: (data: string) => sent.push(data),
          close: vi.fn()
        };
        (api as unknown as { clients: Set<unknown> }).clients.add(fakeClient);

        vi.advanceTimersByTime(30000);
        expect(sent.length).toBeGreaterThan(0);
        expect(JSON.parse(sent[0]).type).toBe('heartbeat');
      } finally {
        vi.useRealTimers();
      }
    });

    it('应该在 stop 时清空客户端集合', async () => {
      await api.start();
      (api as unknown as { clients: Set<unknown> }).clients.add({ readyState: 1, send: vi.fn(), close: vi.fn() });

      await api.stop();
      expect(api.getClientCount()).toBe(0);
    });
  });
});

/**
 * T535 续写 —— RestAPI 路由层的补充边界
 * （承接 T530 本文件，补齐 method 不匹配、path 前缀歧义、body 缺字段等分支）
 */
describe('RestAPI 路由补充边界 (T535)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('t535-api-broker');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  function fakeReq(): http.IncomingMessage {
    return { on: () => undefined } as unknown as http.IncomingMessage;
  }

  it('应该在 PATCH 方法上走到未知路由分支', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('PATCH', '/api/queues', fakeReq(), {});
    expect(result.success).toBe(false);
    await api.stop();
  });

  it('应该在路径缺少前导斜杠时走到未知路由分支', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('GET', 'api/queues', fakeReq(), {});
    expect(result.success).toBe(false);
    await api.stop();
  });

  it('应该在 PUT 到消息路由时走到未知路由分支', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('PUT', '/api/queues/q1/messages', fakeReq(), {});
    expect(result.success).toBe(false);
    await api.stop();
  });

  it('应该在 POST 到 stats 路由时走到未知路由分支', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('POST', '/api/queues/q1/stats', fakeReq(), {});
    expect(result.success).toBe(false);
    await api.stop();
  });

  it('应该在 GET 监控报告路由上返回报告数据', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

    const result = await api.callRoute('GET', '/api/monitor/report', fakeReq(), {});
    expect(result.success).toBe(true);
    expect((result.data as { summary: { totalQueues: number } }).summary.totalQueues).toBe(1);
    await api.stop();
  });

  it('应该在 GET broker stats 路由上返回队列数', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

    const result = await api.callRoute('GET', '/api/broker/stats', fakeReq(), {});
    expect(result.success).toBe(true);
    expect((result.data as { queueCount: number }).queueCount).toBe(1);
    await api.stop();
  });

  it('应该在 GET 消费者列表路由上返回数组', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('GET', '/api/consumers', fakeReq(), {});
    expect(result.success).toBe(true);
    expect(Array.isArray(result.data)).toBe(true);
    await api.stop();
  });

  it('应该在 GET 未知消费者统计时返回 null 数据', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('GET', '/api/consumers/ghost/stats', fakeReq(), {});
    expect(result.success).toBe(true);
    expect(result.data).toBeNull();
    await api.stop();
  });

  it('应该在 DELETE 未知队列时向上抛错', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    await expect(api.callRoute('DELETE', '/api/queues/ghost', fakeReq(), {})).rejects.toThrow(
      /Queue not found/
    );
    await api.stop();
  });

  it('应该在 POST 消费者路由上提示需要 handler', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    const result = await api.callRoute('POST', '/api/consumers', createFakeRequest('{}'), {});
    expect(result.success).toBe(true);
    expect(String((result.data as { message: string }).message)).toContain('handler');
    await api.stop();
  });

  it('应该在重复 start 时保持幂等', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    await api.start();
    await api.start();
    expect((api as unknown as { running: boolean }).running).toBe(true);
    await api.stop();
  });

  it('应该在 stop 后 running 标记为 false', async () => {
    const api = new TestableRestAPI(broker, monitor, 0);
    await api.start();
    await api.stop();
    expect((api as unknown as { running: boolean }).running).toBe(false);
  });
});
