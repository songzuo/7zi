/**
 * Consumer Group Tests - 消费者组测试
 * 覆盖 consumers/consumer-group.ts 的成员管理、生命周期、统计与负载均衡
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConsumerGroup } from '../consumers/consumer-group';
import { Consumer } from '../consumers/consumer';
import { NormalQueue } from '../queues/normal-queue';
import { DeadLetterQueue } from '../queues/dead-letter-queue';
import { ConsumerStatus, QueueType, type IMessage } from '../types';

describe('ConsumerGroup', () => {
  let queue: NormalQueue;
  let deadLetterQueue: DeadLetterQueue;
  let group: ConsumerGroup;
  const noopHandler = async (_message: IMessage): Promise<boolean> => true;

  beforeEach(async () => {
    vi.useFakeTimers();
    queue = new NormalQueue({ name: 'group-queue', type: QueueType.NORMAL });
    await queue.initialize();
    deadLetterQueue = new DeadLetterQueue({ name: 'group-dlq', type: QueueType.DEAD_LETTER });
    await deadLetterQueue.initialize();
    group = new ConsumerGroup({ groupId: 'grp-1' }, queue, deadLetterQueue);
  });

  afterEach(async () => {
    await group.stop();
    await queue.close();
    await deadLetterQueue.close();
    vi.useRealTimers();
  });

  describe('addConsumer / removeConsumer', () => {
    it('should add a consumer and expose its id', async () => {
      const id = await group.addConsumer(noopHandler);

      expect(id).toMatch(/^consumer_/);
      expect(group.getConsumerCount()).toBe(1);
      expect(group.getConsumer(id)).toBeInstanceOf(Consumer);
    });

    it('should add multiple consumers', async () => {
      await group.addConsumer(noopHandler);
      await group.addConsumer(noopHandler);
      await group.addConsumer(noopHandler);

      expect(group.getConsumerCount()).toBe(3);
      expect(group.getAllConsumers()).toHaveLength(3);
    });

    it('should remove a consumer and stop it', async () => {
      const id = await group.addConsumer(noopHandler);
      await group.removeConsumer(id);

      expect(group.getConsumerCount()).toBe(0);
      expect(group.getConsumer(id)).toBeUndefined();
    });

    it('should ignore removal of an unknown consumer id', async () => {
      await group.addConsumer(noopHandler);

      await expect(group.removeConsumer('consumer_does_not_exist')).resolves.toBeUndefined();
      expect(group.getConsumerCount()).toBe(1);
    });
  });

  describe('lifecycle', () => {
    it('should mark consumers ACTIVE on start', async () => {
      const id = await group.addConsumer(noopHandler);

      await group.start();

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.ACTIVE);
    });

    it('should mark consumers OFFLINE on stop', async () => {
      const id = await group.addConsumer(noopHandler);
      await group.start();

      await group.stop();

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.OFFLINE);
    });

    it('should start consumers added after the group started', async () => {
      await group.start();

      const id = await group.addConsumer(noopHandler);

      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.ACTIVE);
    });

    it('should be idempotent when started or stopped repeatedly', async () => {
      await group.start();
      await group.start();
      await group.stop();
      await group.stop();

      expect(group.getConsumerCount()).toBe(0);
    });

    it('should pause and resume consumers', async () => {
      const id = await group.addConsumer(noopHandler);
      await group.start();

      await group.pause();
      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.PAUSED);

      await group.resume();
      expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.ACTIVE);
    });
  });

  describe('getStats', () => {
    it('should return zeroed stats for a group without consumers', () => {
      const stats = group.getStats();

      expect(stats.groupId).toBe('grp-1');
      expect(stats.queueName).toBe('group-queue');
      expect(stats.consumerCount).toBe(0);
      expect(stats.activeConsumers).toBe(0);
      expect(stats.totalProcessed).toBe(0);
      expect(stats.totalFailed).toBe(0);
      expect(stats.avgProcessingTime).toBe(0);
    });

    it('should aggregate consumer statistics', async () => {
      await group.addConsumer(noopHandler);
      await group.addConsumer(noopHandler);
      await group.start();

      const stats = group.getStats();

      expect(stats.consumerCount).toBe(2);
      expect(stats.activeConsumers).toBe(2);
      expect(stats.consumers).toHaveLength(2);
      expect(stats.consumers.every(c => c.groupId === 'grp-1')).toBe(true);
    });
  });

  describe('selectConsumer', () => {
    it('should return null when the group has no consumers', () => {
      expect(group.selectConsumer()).toBeNull();
    });

    it('should select a consumer when at least one exists', async () => {
      const id = await group.addConsumer(noopHandler);

      const selected = group.selectConsumer();

      expect(selected).not.toBeNull();
      expect(selected!.id).toBe(id);
    });

    it('should prefer the consumer with the fewest in-flight messages', async () => {
      const first = await group.addConsumer(noopHandler);
      const second = await group.addConsumer(noopHandler);

      const firstConsumer = group.getConsumer(first)!;
      const secondConsumer = group.getConsumer(second)!;
      (firstConsumer as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 3;
      (secondConsumer as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 1;

      expect(group.selectConsumer()!.id).toBe(second);
    });
  });

  describe('healthCheck', () => {
    it('should report unhealthy when there are no active consumers', async () => {
      await group.addConsumer(noopHandler);

      const result = await group.healthCheck();

      expect(result.healthy).toBe(false);
      expect(result.details).toHaveLength(1);
    });

    it('should report healthy when at least one consumer is active', async () => {
      await group.addConsumer(noopHandler);
      await group.start();

      const result = await group.healthCheck();

      expect(result.healthy).toBe(true);
      expect(result.details[0].status).toBe(ConsumerStatus.ACTIVE);
    });
  });
});
