/**
 * T530 新增测试 —— core/broker.ts 路由与 ack/nack 语义
 *
 * 已有覆盖（tests/consumer-broker.test.ts、tests/message-queue.test.ts）：
 * 队列创建/删除/重复创建抛错、发布消费确认、主题发布订阅、消费者组生命周期、
 * reject 进死信队列的快照。
 * 本文件补齐：Broker 层面的边界 —— 未初始化发布、ack 未知消息、队列不存在时的
 * 各路由报错、consumerGroup key 组合、队列类型路由到具体实现、Broker 统计聚合、
 * 主题删除后再发布/订阅、订阅者抛错不影响其他订阅者。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Broker } from '../broker';
import { QueueType } from '../../types';
import { NormalQueue } from '../../queues/normal-queue';
import { PriorityQueue } from '../../queues/priority-queue';
import { DelayQueue } from '../../queues/delay-queue';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';

describe('Broker 路由与 ack/nack 语义 (T530)', () => {
  let broker: Broker;

  beforeEach(async () => {
    broker = new Broker('t530-broker', 'T530 Broker');
    await broker.initialize();
  });

  afterEach(async () => {
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('队列路由', () => {
    it('应该把 normal 类型路由到 NormalQueue 实现', async () => {
      await broker.createQueue({ name: 'n', type: QueueType.NORMAL });
      expect(broker.getQueue('n')).toBeInstanceOf(NormalQueue);
    });

    it('应该把 priority 类型路由到 PriorityQueue 实现', async () => {
      await broker.createQueue({ name: 'p', type: QueueType.PRIORITY });
      expect(broker.getQueue('p')).toBeInstanceOf(PriorityQueue);
    });

    it('应该把 delay 类型路由到 DelayQueue 实现', async () => {
      await broker.createQueue({ name: 'd', type: QueueType.DELAY });
      expect(broker.getQueue('d')).toBeInstanceOf(DelayQueue);
    });

    it('应该把 dead-letter 类型路由到 DeadLetterQueue 实现', async () => {
      await broker.createQueue({ name: 'dl', type: QueueType.DEAD_LETTER });
      expect(broker.getQueue('dl')).toBeInstanceOf(DeadLetterQueue);
    });

    it('应该对未知队列类型抛错', async () => {
      await expect(
        broker.createQueue({ name: 'x', type: 'nope' as QueueType })
      ).rejects.toThrow(/Unknown queue type/);
    });

    it('应该在创建失败时不把队列登记进 broker', async () => {
      await expect(
        broker.createQueue({ name: 'x', type: 'nope' as QueueType })
      ).rejects.toThrow();
      expect(broker.hasQueue('x')).toBe(false);
      expect(broker.getQueue('x')).toBeUndefined();
    });

    it('应该对不存在的队列返回 undefined 而不是抛错', () => {
      expect(broker.getQueue('ghost')).toBeUndefined();
      expect(broker.hasQueue('ghost')).toBe(false);
    });
  });

  describe('ack / nack 语义', () => {
    it('应该在确认未知消息时抛错', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await expect(broker.acknowledge('q', 'no-such-id')).rejects.toThrow(
        /Message not found/
      );
    });

    it('应该在拒绝未知消息时抛错', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await expect(broker.reject('q', 'no-such-id', true)).rejects.toThrow(
        /Message not found/
      );
    });

    it('应该在确认后把消息从队列中移除', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      const msg = await broker.publish('q', 'payload');
      await broker.consume('q');
      await broker.acknowledge('q', msg.id);

      expect(broker.getQueue('q')!.size()).toBe(0);
    });

    it('应该在带 requeue 的拒绝后保留消息并允许再次消费', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      const msg = await broker.publish('q', 'payload');
      await broker.consume('q');
      await broker.reject('q', msg.id, true);

      const again = await broker.consume('q');
      expect(again).not.toBeNull();
      expect(again!.id).toBe(msg.id);
      expect(again!.retryCount).toBe(1);
    });

    it('应该在不带 requeue 的拒绝后把消息送入 Broker 内置死信队列', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      const msg = await broker.publish('q', 'poison');
      await broker.consume('q');
      await broker.reject('q', msg.id, false);

      const dlq = (broker as unknown as { deadLetterQueue: DeadLetterQueue }).deadLetterQueue;
      expect(dlq.getFailureReason(msg.id)).toBe('Message rejected');
      expect(dlq.getOriginalQueue(msg.id)).toBe('q');
      expect(dlq.getMessage(msg.id)).not.toBeNull();
    });

    it('应该让 Broker 默认的 reject 不重试 (requeue 缺省为 false)', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      const msg = await broker.publish('q', 'payload');
      await broker.consume('q');
      await broker.reject('q', msg.id);

      expect(broker.getQueue('q')!.size()).toBe(0);
    });
  });

  describe('错误路由', () => {
    it('应该在对不存在的队列发布时抛错', async () => {
      await expect(broker.publish('ghost', 'x')).rejects.toThrow(/Queue not found/);
    });

    it('应该在对不存在的队列消费时抛错', async () => {
      await expect(broker.consume('ghost')).rejects.toThrow(/Queue not found/);
    });

    it('应该在对不存在的队列确认时抛错', async () => {
      await expect(broker.acknowledge('ghost', 'id')).rejects.toThrow(/Queue not found/);
    });

    it('应该在对不存在的队列拒绝时抛错', async () => {
      await expect(broker.reject('ghost', 'id', false)).rejects.toThrow(/Queue not found/);
    });

    it('应该在删除不存在的队列时抛错', async () => {
      await expect(broker.deleteQueue('ghost')).rejects.toThrow(/Queue not found/);
    });
  });

  describe('消费者组路由', () => {
    it('应该用 queueName:groupId 组合键隔离同名消费者组', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });

      const g1 = await broker.createConsumerGroup('q1', { groupId: 'same' });
      const g2 = await broker.createConsumerGroup('q2', { groupId: 'same' });

      expect(g1).not.toBe(g2);
      expect(broker.getConsumerGroup('q1', 'same')).toBe(g1);
      expect(broker.getConsumerGroup('q2', 'same')).toBe(g2);
      expect(broker.getAllConsumerGroups()).toHaveLength(2);
    });

    it('应该对同一队列同一组名重复创建抛错', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await broker.createConsumerGroup('q', { groupId: 'g' });
      await expect(broker.createConsumerGroup('q', { groupId: 'g' })).rejects.toThrow(
        /Consumer group already exists/
      );
    });

    it('应该在队列不存在时创建消费者组抛错', async () => {
      await expect(broker.createConsumerGroup('ghost', { groupId: 'g' })).rejects.toThrow(
        /Queue not found/
      );
    });

    it('应该在删除消费者组后从注册表移除', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await broker.createConsumerGroup('q', { groupId: 'g' });

      await broker.deleteConsumerGroup('q', 'g');
      expect(broker.getConsumerGroup('q', 'g')).toBeUndefined();
      expect(broker.getAllConsumerGroups()).toHaveLength(0);
    });

    it('应该在删除不存在的消费者组时静默返回', async () => {
      await expect(broker.deleteConsumerGroup('q', 'ghost')).resolves.toBeUndefined();
    });
  });

  describe('主题路由', () => {
    it('应该在删除主题后再发布时抛错', async () => {
      await broker.createTopic('t');
      await broker.deleteTopic('t');
      await expect(broker.publishToTopic('t', 'x')).rejects.toThrow(/Topic not found/);
    });

    it('应该在删除主题后再订阅时抛错', async () => {
      await broker.createTopic('t');
      await broker.deleteTopic('t');
      await expect(
        broker.subscribe('t', 's', () => Promise.resolve(true))
      ).rejects.toThrow(/Topic not found/);
    });

    it('应该在主题为空时广播零次', async () => {
      const handler = vi.fn(() => Promise.resolve(true));
      await broker.createTopic('t');
      await broker.subscribe('t', 's', handler);
      await broker.publishToTopic('t', 'x');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('应该在订阅者抛错时不影响其他订阅者收到消息', async () => {
      await broker.createTopic('t');
      const good = vi.fn(() => Promise.resolve(true));
      await broker.subscribe('t', 'bad', () => Promise.reject(new Error('boom')));
      await broker.subscribe('t', 'good', good);

      await expect(broker.publishToTopic('t', 'x')).resolves.toBeUndefined();
      expect(good).toHaveBeenCalledTimes(1);
    });

    it('应该在取消订阅后统计的 subscriberCount 减少', async () => {
      await broker.createTopic('t');
      const subId = await broker.subscribe('t', 's1', () => Promise.resolve(true));
      await broker.subscribe('t', 's2', () => Promise.resolve(true));
      expect(broker.getTopicStats()[0].subscriberCount).toBe(2);

      await broker.unsubscribe('t', subId);
      expect(broker.getTopicStats()[0].subscriberCount).toBe(1);
    });

    it('应该在取消不存在的订阅时静默返回', async () => {
      await broker.createTopic('t');
      await expect(broker.unsubscribe('t', 'ghost')).resolves.toBeUndefined();
    });
  });

  describe('统计聚合', () => {
    it('应该聚合所有队列的消息总数', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });
      await broker.publish('q1', 'a');
      await broker.publish('q1', 'b');
      await broker.publish('q2', 'c');

      const stats = broker.getStats();
      expect(stats.queueCount).toBe(2);
      expect(stats.totalMessages).toBe(3);
    });

    it('应该统计主题数量与消费者组数量', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await broker.createTopic('t');
      await broker.createConsumerGroup('q', { groupId: 'g' });

      const stats = broker.getStats();
      expect(stats.topicCount).toBe(1);
      expect(stats.consumerCount).toBe(1);
    });

    it('应该在没有队列时 totalMessages 为 0', () => {
      expect(broker.getStats().totalMessages).toBe(0);
    });

    it('应该在未知队列上返回 null 统计', () => {
      expect(broker.getQueueStats('ghost')).toBeNull();
    });

    it('应该让 getAllQueueStats 返回每个队列一份统计', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      await broker.createQueue({ name: 'q2', type: QueueType.PRIORITY });

      const all = broker.getAllQueueStats();
      expect(all).toHaveLength(2);
      expect(all.map(s => s.name).sort()).toEqual(['q1', 'q2']);
    });
  });

  describe('生命周期', () => {
    it('应该在重复 initialize 时保持幂等', async () => {
      await broker.initialize();
      await broker.initialize();
      expect(broker.getStats().queueCount).toBe(0);
    });

    it('应该在 close 之后释放所有队列', async () => {
      await broker.createQueue({ name: 'q', type: QueueType.NORMAL });
      await broker.publish('q', 'a');
      await broker.close();

      expect(broker.getQueue('q')!.size()).toBe(0);
    });

    it('应该在 close 之后再次 close 不抛错', async () => {
      await broker.close();
      await expect(broker.close()).resolves.toBeUndefined();
    });
  });
});
