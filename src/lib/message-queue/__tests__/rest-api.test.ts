/**
 * REST API Tests - REST 管理接口测试
 * 覆盖 api/rest-api.ts 的路由分发、请求体解析、错误处理与 CORS
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as http from 'http';
import { RestAPI } from '../api/rest-api';
import { Monitor } from '../utils/monitor';
import { Broker } from '../core/broker';
import { QueueType } from '../types';

/** 暴露受保护成员, 直接驱动路由与响应逻辑 */
class TestableRestAPI extends RestAPI {
  public callRoute(
    method: string,
    path: string,
    req: http.IncomingMessage,
    query: Record<string, string | string[] | undefined>
  ) {
    return this.route(method, path, req, query);
  }

  public callParseBody(req: http.IncomingMessage) {
    return this.parseBody(req);
  }
}

/** 构造一个可读流的假请求对象 */
function createFakeRequest(body: string = ''): http.IncomingMessage {
  const handlers: Record<string, (arg?: unknown) => void> = {};
  const stream = {
    on(event: string, handler: (arg?: unknown) => void) {
      handlers[event] = handler;
      return stream;
    }
  } as unknown as http.IncomingMessage;

  // 异步派发 data/end, 模拟真实请求流
  setTimeout(() => {
    if (body) handlers.data?.(Buffer.from(body));
    handlers.end?.();
  }, 0);

  return stream;
}

describe('RestAPI', () => {
  let broker: Broker;
  let monitor: Monitor;
  let api: TestableRestAPI;

  beforeEach(async () => {
    broker = new Broker('rest-broker', 'REST Broker');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
    api = new TestableRestAPI(broker, monitor, 0);
  });

  afterEach(async () => {
    await api.stop();
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('queue routes', () => {
    it('should list all queues', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

      const result = await api.callRoute('GET', '/api/queues', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect((result.data as unknown[]).length).toBe(1);
    });

    it('should create a queue from the request body', async () => {
      const body = JSON.stringify({ name: 'created', type: QueueType.PRIORITY });
      const result = await api.callRoute('POST', '/api/queues', createFakeRequest(body), {});

      expect(result.success).toBe(true);
      expect(result.data).toEqual({ queueName: 'created' });
      expect(broker.hasQueue('created')).toBe(true);
    });

    it('should fall back to a normal queue for an unknown type', async () => {
      const body = JSON.stringify({ name: 'fallback', type: 'bogus' });
      await api.callRoute('POST', '/api/queues', createFakeRequest(body), {});

      expect(broker.getQueue('fallback')!.type).toBe(QueueType.NORMAL);
    });

    it('should delete a queue', async () => {
      await broker.createQueue({ name: 'doomed', type: QueueType.NORMAL });

      const result = await api.callRoute('DELETE', '/api/queues/doomed', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect(broker.hasQueue('doomed')).toBe(false);
    });

    it('should return the stats of a queue', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

      const result = await api.callRoute('GET', '/api/queues/q1/stats', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect((result.data as { name: string }).name).toBe('q1');
    });
  });

  describe('message routes', () => {
    beforeEach(async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    });

    it('should publish a message', async () => {
      const body = JSON.stringify({ data: { id: 1 }, priority: 5 });

      const result = await api.callRoute(
        'POST',
        '/api/queues/q1/messages',
        createFakeRequest(body),
        {}
      );

      expect(result.success).toBe(true);
      expect((result.data as { data: unknown }).data).toEqual({ id: 1 });
      expect(broker.getQueue('q1')!.size()).toBe(1);
    });

    it('should list queue messages honouring the limit query', async () => {
      await broker.publish('q1', { id: 1 });
      await broker.publish('q1', { id: 2 });

      const result = await api.callRoute(
        'GET',
        '/api/queues/q1/messages',
        createFakeRequest(),
        { limit: '1' }
      );

      expect((result.data as unknown[]).length).toBe(1);
    });

    it('should report a missing queue when listing messages', async () => {
      const result = await api.callRoute(
        'GET',
        '/api/queues/ghost/messages',
        createFakeRequest(),
        {}
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Queue not found: ghost');
    });

    it('should reject a message', async () => {
      const message = await broker.publish('q1', { id: 1 });

      const result = await api.callRoute(
        'DELETE',
        `/api/queues/q1/messages/${message.id}`,
        createFakeRequest(),
        {}
      );

      expect(result.success).toBe(true);
      expect(broker.getQueue('q1')!.size()).toBe(0);
    });

    it('should report a missing queue when rejecting a message', async () => {
      const result = await api.callRoute(
        'DELETE',
        '/api/queues/ghost/messages/m1',
        createFakeRequest(),
        {}
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Queue not found: ghost');
    });
  });

  describe('consumer routes', () => {
    it('should list consumers of all groups', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      const group = await broker.createConsumerGroup('q1', { groupId: 'grp' });
      await group.addConsumer(async () => true);

      const result = await api.callRoute('GET', '/api/consumers', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect((result.data as unknown[]).length).toBe(1);
    });

    it('should acknowledge that consumer creation needs a handler', async () => {
      const result = await api.callRoute('POST', '/api/consumers', createFakeRequest('{}'), {});

      expect(result.success).toBe(true);
      expect((result.data as { message: string }).message).toContain('handler function');
    });

    it('should return the latest consumer stats snapshot or null', async () => {
      const result = await api.callRoute(
        'GET',
        '/api/consumers/unknown/stats',
        createFakeRequest(),
        {}
      );

      expect(result.success).toBe(true);
      expect(result.data).toBeNull();
    });
  });

  describe('monitoring routes', () => {
    it('should return the monitor report', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });

      const result = await api.callRoute('GET', '/api/monitor/report', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect((result.data as { summary: { totalQueues: number } }).summary.totalQueues).toBe(1);
    });

    it('should return the broker stats', async () => {
      const result = await api.callRoute('GET', '/api/broker/stats', createFakeRequest(), {});

      expect(result.success).toBe(true);
      expect((result.data as { queueCount: number }).queueCount).toBe(0);
    });

    it('should return Not found for unknown routes', async () => {
      const result = await api.callRoute('GET', '/api/unknown', createFakeRequest(), {});

      expect(result.success).toBe(false);
      expect(result.error).toBe('Not found');
    });
  });

  describe('parseBody', () => {
    it('should parse a JSON body', async () => {
      const body = await api.callParseBody(createFakeRequest('{"a":1}'));

      expect(body).toEqual({ a: 1 });
    });

    it('should resolve to an empty object for an empty body', async () => {
      const body = await api.callParseBody(createFakeRequest());

      expect(body).toEqual({});
    });

    it('should reject invalid JSON', async () => {
      await expect(api.callParseBody(createFakeRequest('{not json'))).rejects.toThrow('Invalid JSON');
    });
  });

  describe('http server lifecycle', () => {
    it('should start and stop the http server', async () => {
      await api.start();
      await api.stop();
    });

    it('should answer OPTIONS requests with a CORS preflight', async () => {
      await api.start();

      const port = (api as unknown as { server: http.Server }).server.address() as { port: number };
      const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = http.request(
          { port: port.port, method: 'OPTIONS', path: '/api/queues' },
          res => resolve(res)
        );
        req.on('error', reject);
        req.end();
      });

      expect(response.statusCode).toBe(200);
      // 无 Origin 头时不得授予通配 ACAO（白名单收窄后 fail-closed）
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('should answer GET /api/queues with a JSON payload', async () => {
      await api.start();

      const port = (api as unknown as { server: http.Server }).server.address() as { port: number };
      const body = await new Promise<string>((resolve, reject) => {
        http
          .get({ port: port.port, method: 'GET', path: '/api/queues' }, res => {
            let data = '';
            res.on('data', chunk => (data += chunk));
            res.on('end', () => resolve(data));
          })
          .on('error', reject);
      });

      const parsed = JSON.parse(body);
      expect(parsed.success).toBe(true);
      expect(parsed.timestamp).toBeGreaterThan(0);
    });
  });
});
