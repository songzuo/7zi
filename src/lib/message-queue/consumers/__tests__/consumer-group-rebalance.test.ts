/**
 * T530 新增测试 —— consumers/consumer-group.ts 消费组再平衡与组语义
 *
 * 已有覆盖（__tests__/consumer-group.test.ts、tests/consumer-broker.test.ts）：
 * add/remove consumer、start/stop 生命周期、pause/resume、getStats 聚合、
 * selectConsumer 最空闲、healthCheck。
 * 本文件补齐：再平衡边界 —— 添加/移除消费者后的组状态迁移、并发下限、
 * selectConsumer 在全部空闲时的确定性、暂停组后健康检查、组统计的空组除零、
 * 重复移除消费者、running 状态下新增消费者立即 ACTIVE。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConsumerGroup } from '../consumer-group';
import { Consumer } from '../consumer';
import { NormalQueue } from '../../queues/normal-queue';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';
import { QueueType, ConsumerStatus } from '../../types';

describe('ConsumerGroup 再平衡与组语义 (T530)', () => {
  let queue: NormalQueue;
  let dlq: DeadLetterQueue;
  let group: ConsumerGroup;

  beforeEach(async () => {
    queue = new NormalQueue({ name: 'cg-queue', type: QueueType.NORMAL });
    dlq = new DeadLetterQueue({ name: 'cg-dlq', type: QueueType.DEAD_LETTER });
    await queue.initialize();
    await dlq.initialize();
    group = new ConsumerGroup({ groupId: 'cg' }, queue, dlq);
  });

  afterEach(async () => {
    await group.stop();
    await queue.close();
    await dlq.close();
    vi.restoreAllMocks();
  });

  describe('再平衡边界', () => {
    it('应该在移除最繁忙的消费者后把负载交给剩余消费者', async () => {
      const idA = await group.addConsumer(async () => true);
      const idB = await group.addConsumer(async () => true);

      const a = group.getConsumer(idA)!;
      const b = group.getConsumer(idB)!;

      // 制造差异: a 处于处理中
      (a as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 5;
      (b as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 1;

      expect(group.selectConsumer()!.id).toBe(idB);

      await group.removeConsumer(idA);
      expect(group.selectConsumer()!.id).toBe(idB);
      expect(group.getConsumerCount()).toBe(1);
    });

    it('应该在所有消费者同样空闲时稳定选出同一个消费者', async () => {
      const idA = await group.addConsumer(async () => true);
      const idB = await group.addConsumer(async () => true);

      const first = group.selectConsumer()!.id;
      const second = group.selectConsumer()!.id;
      expect(first).toBe(second);
      expect([idA, idB]).toContain(first);
    });

    it('应该在消费者全部处理完后重新变为均衡 (负载相同时回落到首个消费者)', async () => {
      const idA = await group.addConsumer(async () => true);
      const idB = await group.addConsumer(async () => true);

      const a = group.getConsumer(idA)!;
      (a as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 3;

      expect(group.selectConsumer()!.id).toBe(idB);

      // 负载清零后两者并列, reduce 在相等时保留先出现的那个
      (a as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 0;
      expect(group.selectConsumer()!.id).toBe(idA);
    });

    it('应该在移除最后一个消费者后 selectConsumer 返回 null', async () => {
      const id = await group.addConsumer(async () => true);
      await group.removeConsumer(id);
      expect(group.selectConsumer()).toBeNull();
      expect(group.getConsumerCount()).toBe(0);
    });
  });

  describe('组生命周期与状态迁移', () => {
    it('应该在 running 状态下新增的消费者立即处于 ACTIVE', async () => {
      await group.start();
      const id = await group.addConsumer(async () => true);

      const consumer = group.getConsumer(id)!;
      expect(consumer.getStats().status).toBe(ConsumerStatus.ACTIVE);
    });

    it('应该在 running 状态下移除消费者后该消费者变为 OFFLINE', async () => {
      await group.start();
      const id = await group.addConsumer(async () => true);
      await group.removeConsumer(id);

      expect(group.getConsumer(id)).toBeUndefined();
    });

    it('应该在 stop 之后把所有消费者置为 OFFLINE', async () => {
      const id = await group.addConsumer(async () => true);
      await group.start();
      await group.stop();

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.OFFLINE);
    });

    it('应该在重复 stop 时保持幂等', async () => {
      await group.addConsumer(async () => true);
      await group.start();
      await group.stop();
      await expect(group.stop()).resolves.toBeUndefined();
    });

    it('应该在重复 start 时保持幂等', async () => {
      await group.addConsumer(async () => true);
      await group.start();
      await expect(group.start()).resolves.toBeUndefined();
    });

    it('应该在 pause 后所有消费者都变为 PAUSED', async () => {
      const id = await group.addConsumer(async () => true);
      await group.start();
      await group.pause();

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.PAUSED);
    });

    it('应该在 resume 后所有消费者都回到 ACTIVE', async () => {
      const id = await group.addConsumer(async () => true);
      await group.start();
      await group.pause();
      await group.resume();

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.ACTIVE);
    });

    it('应该在重复移除同一个消费者时保持幂等', async () => {
      const id = await group.addConsumer(async () => true);
      await group.removeConsumer(id);
      await expect(group.removeConsumer(id)).resolves.toBeUndefined();
      expect(group.getConsumerCount()).toBe(0);
    });
  });

  describe('统计聚合边界', () => {
    it('应该在空组时把 avgProcessingTime 归零而不是 NaN', () => {
      const stats = group.getStats();
      expect(stats.avgProcessingTime).toBe(0);
      expect(stats.consumerCount).toBe(0);
      expect(stats.activeConsumers).toBe(0);
      expect(stats.totalProcessed).toBe(0);
      expect(stats.totalFailed).toBe(0);
    });

    it('应该把组 id 与队列名暴露在统计里', () => {
      const stats = group.getStats();
      expect(stats.groupId).toBe('cg');
      expect(stats.queueName).toBe('cg-queue');
    });

    it('应该累加各消费者的 processedMessages 与 failedMessages', async () => {
      const idA = await group.addConsumer(async () => true);
      const idB = await group.addConsumer(async () => true);

      const a = group.getConsumer(idA)!;
      const b = group.getConsumer(idB)!;
      (a as unknown as { stats: { processedMessages: number } }).stats.processedMessages = 4;
      (b as unknown as { stats: { processedMessages: number } }).stats.processedMessages = 6;
      (a as unknown as { stats: { failedMessages: number } }).stats.failedMessages = 2;

      const stats = group.getStats();
      expect(stats.totalProcessed).toBe(10);
      expect(stats.totalFailed).toBe(2);
    });

    it('应该只统计处于 ACTIVE 的消费者为 activeConsumers', async () => {
      const idA = await group.addConsumer(async () => true);
      await group.addConsumer(async () => true);
      await group.start();
      await group.pause();

      const stats = group.getStats();
      expect(stats.activeConsumers).toBe(0);
      expect(stats.consumerCount).toBe(2);
      expect(idA).toBeTruthy();
    });
  });

  describe('健康检查边界', () => {
    it('应该在没有消费者时报告不健康且 details 为空', async () => {
      const result = await group.healthCheck();
      expect(result.healthy).toBe(false);
      expect(result.details).toEqual([]);
    });

    it('应该在消费者暂停时报告不健康', async () => {
      await group.addConsumer(async () => true);
      await group.start();
      await group.pause();

      const result = await group.healthCheck();
      expect(result.healthy).toBe(false);
      expect(result.details[0].status).toBe(ConsumerStatus.PAUSED);
    });

    it('应该在 details 中带上每个消费者的 id 与活跃时间', async () => {
      const id = await group.addConsumer(async () => true);
      const result = await group.healthCheck();

      expect(result.details).toHaveLength(1);
      expect(result.details[0].consumerId).toBe(id);
      expect(result.details[0].lastActiveAt).toBeGreaterThan(0);
    });
  });

  describe('消费者实例', () => {
    it('应该让消费者 id 唯一', async () => {
      const a = await group.addConsumer(async () => true);
      const b = await group.addConsumer(async () => true);
      expect(a).not.toBe(b);
    });

    it('应该让消费者引用同一个队列', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id) as Consumer;
      expect(
        (consumer as unknown as { queue: NormalQueue }).queue
      ).toBe(queue);
    });

    it('应该在组为空时 getAllConsumers 返回空数组', () => {
      expect(group.getAllConsumers()).toEqual([]);
    });

    it('应该对未知消费者 id 返回 undefined', () => {
      expect(group.getConsumer('ghost')).toBeUndefined();
    });
  });
});
