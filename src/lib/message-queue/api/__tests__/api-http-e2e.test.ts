/**
 * T535 新增测试 —— api/rest-api.ts 端到端 HTTP 路由
 *
 * 已有覆盖：
 *  - __tests__/rest-api.test.ts：路由单测（受保护方法直接调用）
 *  - api/__tests__/api-boundaries.test.ts：请求体强转/非法 JSON/CORS
 *
 * 本文件补齐：通过真实 HTTP 客户端打服务端，验证路由匹配、状态码、
 * 响应体结构、未知路由、跨路由一致性。
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as http from 'http';
import { RestAPI } from '../rest-api';
import { Monitor } from '../../utils/monitor';
import { Broker } from '../../core/broker';
import { QueueType } from '../../types';

const PORT = 39871;
const BASE = `http://127.0.0.1:${PORT}`;

describe('RestAPI 端到端 HTTP 路由 (T535)', () => {
  let broker: Broker;
  let monitor: Monitor;
  let api: RestAPI;

  beforeAll(async () => {
    broker = new Broker('t535-api');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
    api = new RestAPI(broker, monitor, PORT);
    await api.start();
    await broker.createQueue({ name: 'e2e', type: QueueType.NORMAL });
  });

  afterAll(async () => {
    await api.stop();
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  async function req(
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const r = http.request(
        `${BASE}${path}`,
        {
          method,
          headers: payload ? { 'Content-Type': 'application/json' } : undefined
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => {
            raw += c.toString();
          });
          res.on('end', () => {
            try {
              resolve({ status: res.statusCode ?? 0, json: JSON.parse(raw) });
            } catch (e) {
              reject(e);
            }
          });
        }
      );
      r.on('error', reject);
      if (payload) r.write(payload);
      r.end();
    });
  }

  it('应该在 GET /api/queues 列出队列', async () => {
    const { status, json } = await req('GET', '/api/queues');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data)).toBe(true);
  });

  it('应该在 POST /api/queues 创建队列并返回队列名', async () => {
    const { status, json } = await req('POST', '/api/queues', {
      name: 'created-e2e',
      type: QueueType.PRIORITY
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect((json.data as { queueName: string }).queueName).toBe('created-e2e');
  });

  it('应该在 POST /api/queues 后能在 GET /api/queues 里看到该队列', async () => {
    await req('POST', '/api/queues', { name: 'listed-e2e', type: QueueType.NORMAL });
    const { json } = await req('GET', '/api/queues');
    const names = (json.data as Array<{ name: string }>).map(q => q.name);
    expect(names).toContain('listed-e2e');
  });

  it('应该在 POST /api/queues 时忽略非法 type 回退为 normal', async () => {
    const { json } = await req('POST', '/api/queues', { name: 'fallback-e2e', type: 'weird' });
    expect(json.success).toBe(true);
    const stats = await req('GET', '/api/queues/fallback-e2e/stats');
    expect((stats.json.data as { type: string }).type).toBe(QueueType.NORMAL);
  });

  it('应该在 GET /api/queues/:name/stats 返回该队列统计', async () => {
    const { status, json } = await req('GET', '/api/queues/e2e/stats');
    expect(status).toBe(200);
    expect((json.data as { name: string }).name).toBe('e2e');
  });

  it('应该在 GET /api/queues/:name/stats 对未知队列返回 null 数据', async () => {
    const { status, json } = await req('GET', '/api/queues/ghost-e2e/stats');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toBeNull();
  });

  it('应该在 POST /api/queues/:name/messages 发布消息并返回消息体', async () => {
    const { status, json } = await req('POST', '/api/queues/e2e/messages', {
      data: { hello: 'e2e' },
      priority: 7
    });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    const data = json.data as { data: unknown; priority: number };
    expect(data.data).toEqual({ hello: 'e2e' });
    expect(data.priority).toBe(7);
  });

  it('应该在发布后用 GET /api/queues/:name/messages 读到该消息', async () => {
    await req('POST', '/api/queues/e2e/messages', { data: 'listed-msg' });
    const { json } = await req('GET', '/api/queues/e2e/messages');
    const items = json.data as Array<{ data: unknown }>;
    expect(items.some(i => i.data === 'listed-msg')).toBe(true);
  });

  it('应该在 GET 消息路由上支持 limit 查询参数', async () => {
    await req('POST', '/api/queues/e2e/messages', { data: 'limit-1' });
    await req('POST', '/api/queues/e2e/messages', { data: 'limit-2' });
    const { json } = await req('GET', '/api/queues/e2e/messages?limit=1');
    expect((json.data as unknown[]).length).toBe(1);
  });

  it('应该在 GET 消息路由上对未知队列返回 success:false', async () => {
    const { status, json } = await req('GET', '/api/queues/ghost-e2e/messages');
    expect(status).toBe(200);
    expect(json.success).toBe(false);
    expect(String(json.error)).toContain('Queue not found');
  });

  it('应该在 DELETE 消息路由上删除指定消息', async () => {
    const published = await req('POST', '/api/queues/e2e/messages', { data: 'to-delete' });
    const id = (published.json.data as { id: string }).id;

    const { status, json } = await req('DELETE', `/api/queues/e2e/messages/${id}`);
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect((json.data as { messageId: string }).messageId).toBe(id);
  });

  it('应该在 DELETE 未知消息时返回 500', async () => {
    const { status, json } = await req('DELETE', '/api/queues/e2e/messages/no-such-id');
    expect(status).toBe(500);
    expect(json.success).toBe(false);
    expect(String(json.error)).toContain('Message not found');
  });

  it('应该在 DELETE 队列路由上删除队列', async () => {
    await req('POST', '/api/queues', { name: 'delete-me-e2e', type: QueueType.NORMAL });
    const { status, json } = await req('DELETE', '/api/queues/delete-me-e2e');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect((json.data as { queueName: string }).queueName).toBe('delete-me-e2e');
  });

  it('应该在 GET /api/consumers 返回消费者数组', async () => {
    const { status, json } = await req('GET', '/api/consumers');
    expect(status).toBe(200);
    expect(Array.isArray(json.data)).toBe(true);
  });

  it('应该在 POST /api/consumers 返回需要 handler 的提示', async () => {
    const { status, json } = await req('POST', '/api/consumers', {});
    expect(status).toBe(200);
    expect(String((json.data as { message: string }).message)).toContain('handler');
  });

  it('应该在 GET /api/consumers/:id/stats 对未知消费者返回 null', async () => {
    const { status, json } = await req('GET', '/api/consumers/nobody/stats');
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toBeNull();
  });

  it('应该在 GET /api/monitor/report 返回监控报告', async () => {
    const { status, json } = await req('GET', '/api/monitor/report');
    expect(status).toBe(200);
    const data = json.data as { summary: { totalQueues: number } };
    expect(data.summary.totalQueues).toBeGreaterThan(0);
  });

  it('应该在 GET /api/broker/stats 返回 broker 统计', async () => {
    const { status, json } = await req('GET', '/api/broker/stats');
    expect(status).toBe(200);
    expect((json.data as { queueCount: number }).queueCount).toBeGreaterThan(0);
  });

  it('应该在未知路由上返回 success:false 且 error 为 Not found', async () => {
    const { status, json } = await req('GET', '/api/nothing-here');
    expect(status).toBe(200);
    expect(json.success).toBe(false);
    expect(json.error).toBe('Not found');
  });

  it('应该在响应体中带上 timestamp 字段', async () => {
    const { json } = await req('GET', '/api/broker/stats');
    expect(typeof json.timestamp).toBe('number');
    expect((json.timestamp as number) > 0).toBe(true);
  });

  it('应该在非法 JSON 请求体上返回 500 与 Invalid JSON', async () => {
    const result = await new Promise<{ status: number; json: Record<string, unknown> }>(
      (resolve, reject) => {
        const r = http.request(
          `${BASE}/api/queues/e2e/messages`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' } },
          (res) => {
            let raw = '';
            res.on('data', (c) => {
              raw += c.toString();
            });
            res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(raw) }));
          }
        );
        r.on('error', reject);
        r.write('{bad json');
        r.end();
      }
    );

    expect(result.status).toBe(500);
    expect(result.json.success).toBe(false);
    expect(String(result.json.error)).toContain('Invalid JSON');
  });

  it('应该在响应头中带上 JSON Content-Type，且不无授权放行通配来源', async () => {
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      http.get(`${BASE}/api/queues`, (res) => {
        resolve(res.headers);
        res.resume();
      }).on('error', reject);
    });

    // 无 Origin 头的请求不得获得任何 Access-Control-Allow-Origin（不再无条件 `*`）
    expect(headers['access-control-allow-origin']).toBeUndefined();
    expect(String(headers['content-type'])).toContain('application/json');
  });

  it('应该在 Origin 命中白名单时回显该来源，而不是通配符', async () => {
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      http.get(
        `${BASE}/api/queues`,
        { headers: { Origin: 'http://localhost:3000' } },
        (res) => {
          resolve(res.headers);
          res.resume();
        }
      ).on('error', reject);
    });

    expect(headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(headers['access-control-allow-origin']).not.toBe('*');
    expect(headers.vary).toContain('Origin');
  });
});
