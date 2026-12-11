/**
 * T691 新增测试 —— index.ts MessageQueue 门面类
 *
 * 已有覆盖：tests/message-queue.test.ts 覆盖基础队列/发布消费/主题/事务/监控报告，
 * 但以下路径零覆盖（语句级 cov: index.ts 39/53）：
 *  - 构造时 api.restEnabled / wsEnabled 为真 → 创建 RestAPI/WebSocketAPI 实例
 *  - initialize() 的幂等早返回、monitoring.enabled 时启动 monitor、
 *    restAPI/wsAPI 存在时 start
 *  - close() 停止 wsAPI/restAPI 的分支
 *  - unsubscribe / getConsumerGroup / deleteConsumerGroup / getMonitor /
 *    getRestAPI / getWebSocketAPI 的门面委托
 * 本文件只用真实实现（端口 0 由 OS 分配空闲端口），不 mock 生产逻辑。
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { MessageQueue } from '../index';
import { QueueType } from '../types';
import { RestAPI } from '../api/rest-api';
import { WebSocketAPI } from '../api/websocket-api';

describe('MessageQueue 门面 (T691)', () => {
  let mq: MessageQueue | undefined;

  afterEach(async () => {
    if (mq) {
      await mq.close();
      mq = undefined;
    }
  });

  function makeMq(api?: { restEnabled?: boolean; wsEnabled?: boolean }) {
    mq = new MessageQueue({
      storage: 'memory',
      monitoring: { enabled: false, intervalMs: 60000 },
      ...(api
        ? {
            api: {
              restEnabled: api.restEnabled ?? false,
              restPort: 0,
              wsEnabled: api.wsEnabled ?? false,
              wsPort: 0
            }
          }
        : {})
    });
    return mq;
  }

  it('构造时 restEnabled 为真应创建 RestAPI 实例', () => {
    const facade = makeMq({ restEnabled: true });
    expect(facade.getRestAPI()).toBeInstanceOf(RestAPI);
    expect(facade.getWebSocketAPI()).toBeUndefined();
  });

  it('构造时 wsEnabled 为真应创建 WebSocketAPI 实例', () => {
    const facade = makeMq({ wsEnabled: true });
    expect(facade.getWebSocketAPI()).toBeInstanceOf(WebSocketAPI);
    expect(facade.getRestAPI()).toBeUndefined();
  });

  it('双 API 均启用时两个 getter 都应返回真实实例', () => {
    const facade = makeMq({ restEnabled: true, wsEnabled: true });
    expect(facade.getRestAPI()).toBeInstanceOf(RestAPI);
    expect(facade.getWebSocketAPI()).toBeInstanceOf(WebSocketAPI);
  });

  it('未启用任何 API 时两个 getter 都应返回 undefined', () => {
    const facade = makeMq();
    expect(facade.getRestAPI()).toBeUndefined();
    expect(facade.getWebSocketAPI()).toBeUndefined();
  });

  it('getMonitor 应返回构造时创建的同一个 Monitor 并可订阅事件', () => {
    const facade = makeMq();
    const monitor = facade.getMonitor();
    expect(monitor).toBe(facade.getMonitor());

    const seen: string[] = [];
    monitor.on('event', (e: { type: string }) => seen.push(e.type));
    monitor.emitMessagePublished('m-1', 'q1');
    expect(seen).toEqual(['message:published']);
  });

  it('initialize 带 REST API 应真实启动且幂等方法第二次不重复启动', async () => {
    const facade = makeMq({ restEnabled: true });
    await facade.initialize();
    const rest = facade.getRestAPI()!;
    const startSpy = vi.spyOn(rest, 'start');
    await facade.initialize();
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('initialize 带 WebSocket API 应真实启动 WS 服务且 close 可重复调用不报错', async () => {
    const facade = makeMq({ wsEnabled: true });
    await facade.initialize();
    expect(facade.getWebSocketAPI()).toBeInstanceOf(WebSocketAPI);
    await facade.close();
    // 第二次 close: wsAPI.stop 内部 running=false 直接返回, 不应抛错
    await expect(facade.close()).resolves.toBeUndefined();
    mq = undefined;
  });

  it('monitoring.enabled 为真时 initialize 应启动 monitor 定时收集', async () => {
    mq = new MessageQueue({
      storage: 'memory',
      monitoring: { enabled: true, intervalMs: 60000 }
    });
    await mq.createQueue('mon-q', QueueType.NORMAL).catch(() => undefined);
    // broker 尚未 initialize 时 createQueue 仍可建队 (队列自身 initialize)
    await mq.initialize();
    const report = mq.getMonitorReport();
    expect(report.summary.totalQueues).toBeGreaterThanOrEqual(1);
    expect(mq.getMonitor().getQueueStatsHistory('mon-q').length).toBeGreaterThan(0);
  });

  it('unsubscribe 应真实取消主题订阅, 后续发布不再投递', async () => {
    const facade = makeMq();
    await facade.initialize();
    await facade.createTopic('t-unsub');
    const handler = vi.fn(async () => true);
    const subId = await facade.subscribe('t-unsub', 's1', handler);
    await facade.unsubscribe('t-unsub', subId);
    await facade.publishToTopic('t-unsub', { v: 1 });
    expect(handler).not.toHaveBeenCalled();
  });

  it('getConsumerGroup 应按 queueName+groupId 取回 createConsumer 建的组', async () => {
    const facade = makeMq();
    await facade.initialize();
    await facade.createQueue('cg-q', QueueType.NORMAL);
    const group = await facade.createConsumer(
      'cg-q',
      async () => true,
      { groupId: 'g-facade' }
    );
    expect(group.groupId).toBe('g-facade');
    expect(facade.getConsumerGroup('cg-q', 'g-facade')).toBe(group);
    expect(facade.getConsumerGroup('cg-q', '不存在')).toBeUndefined();
  });

  it('deleteConsumerGroup 应删除组且重复删除不存在的组不抛错', async () => {
    const facade = makeMq();
    await facade.initialize();
    await facade.createQueue('cg-q2', QueueType.NORMAL);
    await facade.createConsumer('cg-q2', async () => true, { groupId: 'g-del' });
    await facade.deleteConsumerGroup('cg-q2', 'g-del');
    expect(facade.getConsumerGroup('cg-q2', 'g-del')).toBeUndefined();
    await expect(facade.deleteConsumerGroup('cg-q2', 'g-del')).resolves.toBeUndefined();
  });
});
