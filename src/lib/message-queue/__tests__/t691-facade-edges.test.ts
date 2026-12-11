/**
 * T691 —— MessageQueue 门面 (index.ts) 边界补齐
 *
 * 既有 tests/message-queue.test.ts 只覆盖冒烟 happy-path。本文件补：
 * 生命周期幂等、缺省队列类型、publish 的监控事件、错误透传、
 * topic 错误路径、消费者组缺省配置 (concurrency/autoAck/retryPolicy 透传)、
 * 删除消费者组、关闭顺序、未启用 API 时的 getter、导出面冒烟。
 * 只用真实实现，不启动 REST/WS 端口 (api 全 false)。
 */
import { describe, it, expect } from 'vitest';
import * as MQModule from '../index';
import {
  MessageQueue,
  QueueType,
  MessageStatus,
  MonitorEventType,
  type IMessageHandler,
} from '../index';

const RETRY = { maxRetries: 7, backoffMs: 50, backoffMultiplier: 3 };

function makeMq(overrides: Partial<ConstructorParameters<typeof MessageQueue>[0]> = {}) {
  return new MessageQueue({
    storage: 'memory',
    retryPolicy: RETRY,
    monitoring: { enabled: false, intervalMs: 5000 },
    api: { restEnabled: false, restPort: 0, wsEnabled: false, wsPort: 0 },
    ...overrides,
  });
}

describe('T691 MessageQueue 门面边界', () => {
  describe('生命周期幂等', () => {
    it('重複 initialize 不抛错且队列仍可用', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.initialize();
      await mq.createQueue('q');
      const m = await mq.publish('q', 'hi');
      expect(m.data).toBe('hi');
      await mq.close();
    });

    it('重複 close 不抛错', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await mq.close();
      await expect(mq.close()).resolves.toBeUndefined();
    });

    it('close 後再 initialize 可恢復发布', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.close();
      await mq.initialize();
      await mq.createQueue('q2');
      const m = await mq.publish('q2', 42);
      expect(m.queueName).toBe('q2');
      await mq.close();
    });

    it('monitoring.enabled=true 時 initialize 啟動 monitor 收齊統計', async () => {
      const mq = makeMq({ monitoring: { enabled: true, intervalMs: 60000 } });
      await mq.initialize();
      await mq.createQueue('mq-q');
      await mq.publish('mq-q', 'x');

      // monitor.start() 立即 collect 一次，之後 report 來自 broker 現值
      const report = mq.getMonitorReport();
      expect(report.summary.totalQueues).toBe(1);
      expect(report.summary.totalMessages).toBe(1);
      await mq.close();
    });
  });

  describe('創建隊列缺省與錯誤', () => {
    it('未傳 type 時缺省 NORMAL', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('plain');
      expect(mq.getQueueStats('plain')!.type).toBe(QueueType.NORMAL);
      await mq.close();
    });

    it('重複創建同名隊列透傳 broker 錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('dup');
      await expect(mq.createQueue('dup')).rejects.toThrow('Queue already exists: dup');
      await mq.close();
    });

    it('刪除不存在隊列透傳錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await expect(mq.deleteQueue('ghost')).rejects.toThrow('Queue not found: ghost');
      await mq.close();
    });

    it('getQueueStats 對未知隊列返回 null', async () => {
      const mq = makeMq();
      await mq.initialize();
      expect(mq.getQueueStats('ghost')).toBeNull();
      await mq.close();
    });

    it('getAllQueueStats 隨創建/刪除增減', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('a');
      await mq.createQueue('b');
      expect(mq.getAllQueueStats().map((s) => s.name).sort()).toEqual(['a', 'b']);
      await mq.deleteQueue('a');
      expect(mq.getAllQueueStats().map((s) => s.name)).toEqual(['b']);
      await mq.close();
    });
  });

  describe('publish/consume/ack/reject 透傳', () => {
    it('publish 向 monitor 派發 MESSAGE_PUBLISHED 事件', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      const seen: Array<{ messageId: string; queueName: string }> = [];
      mq.getMonitor().on(MonitorEventType.MESSAGE_PUBLISHED, (e: { data: never }) =>
        seen.push(e.data),
      );
      const msg = await mq.publish('q', { v: 1 });
      expect(seen).toEqual([{ messageId: msg.id, queueName: 'q' }]);
      await mq.close();
    });

    it('向不存在隊列 publish 透傳錯誤且不派發成功事件', async () => {
      const mq = makeMq();
      await mq.initialize();
      let fired = 0;
      mq.getMonitor().on(MonitorEventType.MESSAGE_PUBLISHED, () => fired++);
      await expect(mq.publish('ghost', 1)).rejects.toThrow('Queue not found: ghost');
      expect(fired).toBe(0);
      await mq.close();
    });

    it('consume 未傳 consumerId 亦可消費且狀態 PROCESSING', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await mq.publish('q', 'job');
      const m = await mq.consume('q');
      expect(m!.data).toBe('job');
      expect(m!.status).toBe(MessageStatus.PROCESSING);
      await mq.close();
    });

    it('空隊列 consume 返回 null', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      expect(await mq.consume('q')).toBeNull();
      await mq.close();
    });

    it('reject 缺省 requeue=false 時消息離開原隊列', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      const pub = await mq.publish('q', 'poison');
      const got = await mq.consume('q', 'c1');
      await mq.reject('q', got!.id);
      expect(mq.getQueueStats('q')!.pendingMessages).toBe(0);
      expect(await mq.consume('q')).toBeNull();
      expect(pub.id).toBe(got!.id);
      await mq.close();
    });

    it('acknowledge 未知消息透傳錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await expect(mq.acknowledge('q', 'nope')).rejects.toThrow();
      await mq.close();
    });
  });

  describe('Pub/Sub 錯誤路徑', () => {
    it('重複 createTopic 透傳錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createTopic('t');
      await expect(mq.createTopic('t')).rejects.toThrow('Topic already exists: t');
      await mq.close();
    });

    it('subscribe 不存在 topic 透傳錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await expect(
        mq.subscribe('ghost', 's', async () => true),
      ).rejects.toThrow('Topic not found: ghost');
      await mq.close();
    });

    it('publishToTopic 不存在 topic 透傳錯誤', async () => {
      const mq = makeMq();
      await mq.initialize();
      await expect(mq.publishToTopic('ghost', 1)).rejects.toThrow('Topic not found: ghost');
      await mq.close();
    });

    it('unsubscribe 不存在 topic 時靜默返回', async () => {
      const mq = makeMq();
      await mq.initialize();
      await expect(mq.unsubscribe('ghost', 'sub_x')).resolves.toBeUndefined();
      await mq.close();
    });

    it('訂閱者收到消息數據與主題名作為 queueName', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createTopic('news');
      const received: unknown[] = [];
      const queues: string[] = [];
      await mq.subscribe('news', 'reader', (async (m: { data: unknown; queueName: string }) => {
        received.push(m.data);
        queues.push(m.queueName);
        return true;
      }) as IMessageHandler);
      await mq.publishToTopic('news', { headline: 'hi' });
      expect(received).toEqual([{ headline: 'hi' }]);
      expect(queues).toEqual(['news']);
      await mq.close();
    });
  });

  describe('消費者管理', () => {
    it('createConsumer 缺省 groupId=default', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      const group = await mq.createConsumer('q', async () => true);
      expect(group.groupId).toBe('default');
      expect(mq.getConsumerGroup('q', 'default')).toBe(group);
      await mq.close();
    });

    it('createConsumer 指定 groupId/concurrency 時正確登記', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      const group = await mq.createConsumer('q', async () => true, {
        groupId: 'workers',
        concurrency: 3,
      });
      expect(group.groupId).toBe('workers');
      expect(group.getConsumerCount()).toBe(1);
      expect(mq.getBrokerStats().consumerCount).toBe(1);
      await mq.close();
    });

    it('getConsumerGroup 對未知組合返回 undefined', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      expect(mq.getConsumerGroup('q', 'ghost')).toBeUndefined();
      await mq.close();
    });

    it('deleteConsumerGroup 後不可再取到且 broker 計數歸零', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await mq.createConsumer('q', async () => true, { groupId: 'g1' });
      await mq.deleteConsumerGroup('q', 'g1');
      expect(mq.getConsumerGroup('q', 'g1')).toBeUndefined();
      expect(mq.getBrokerStats().consumerCount).toBe(0);
      await mq.close();
    });

    it('deleteConsumerGroup 對未知組靜默返回', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await expect(mq.deleteConsumerGroup('q', 'ghost')).resolves.toBeUndefined();
      await mq.close();
    });
  });

  describe('事務與統計 getter', () => {
    it('beginTransaction 返回的事務可經門面完成提交', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      const txn = await mq.beginTransaction();
      await txn.publish('q', 'committed-job');
      await txn.commit();
      expect(mq.getQueueStats('q')!.totalMessages).toBe(1);
      await mq.close();
    });

    it('getBrokerStats 匯總 id/name/隊列數/主題數', async () => {
      const mq = makeMq();
      await mq.initialize();
      await mq.createQueue('q');
      await mq.createTopic('t');
      await mq.publish('q', 'x');
      const stats = mq.getBrokerStats();
      expect(stats.queueCount).toBe(1);
      expect(stats.topicCount).toBe(1);
      expect(stats.totalMessages).toBe(1);
      expect(typeof stats.id).toBe('string');
      await mq.close();
    });

    it('未啟用 API 時 getRestAPI/getWebSocketAPI 均為 undefined', async () => {
      const mq = makeMq();
      await mq.initialize();
      expect(mq.getRestAPI()).toBeUndefined();
      expect(mq.getWebSocketAPI()).toBeUndefined();
      await mq.close();
    });

    it('getMonitor 返回同一 monitor 實例', async () => {
      const mq = makeMq();
      await mq.initialize();
      expect(mq.getMonitor()).toBe(mq.getMonitor());
      await mq.close();
    });
  });

  describe('導出面', () => {
    it('index 導出核心類齊全', () => {
      for (const name of [
        'MessageQueue',
        'Broker',
        'Transaction',
        'Monitor',
        'RestAPI',
        'WebSocketAPI',
        'MemoryStorage',
        'FileStorage',
        'ConsumerGroup',
        'Queue',
        'Message',
        'NormalQueue',
        'PriorityQueue',
        'DelayQueue',
        'DeadLetterQueue',
        'Consumer',
      ] as const) {
        expect(MQModule[name], name).toBeTypeOf('function');
      }
      expect(MQModule.default).toBe(MessageQueue);
    });

    it('導出枚舉值穩定', () => {
      expect(MQModule.QueueType.NORMAL).toBe('normal');
      expect(MQModule.QueueType.PRIORITY).toBe('priority');
      expect(MQModule.QueueType.DELAY).toBe('delay');
      expect(MQModule.QueueType.DEAD_LETTER).toBe('dead-letter');
      expect(MQModule.MessageStatus.PENDING).toBe('pending');
      expect(MQModule.ConsumerStatus.ACTIVE).toBe('active');
    });
  });
});
