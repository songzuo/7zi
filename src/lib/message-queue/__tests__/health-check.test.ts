/**
 * Consumer Health Check Tests - 消费者健康检查测试
 * 覆盖 consumers/health-check.ts 的健康判定、摘要统计与定时器生命周期
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConsumerHealthChecker, type HealthCheckResult } from '../consumers/health-check';
import { ConsumerGroup } from '../consumers/consumer-group';
import { Consumer } from '../consumers/consumer';
import { NormalQueue } from '../queues/normal-queue';
import { DeadLetterQueue } from '../queues/dead-letter-queue';
import { ConsumerStatus, QueueType } from '../types';

/** 通过受保护字段构造受控的消费者状态 (避免启动真实消费循环) */
function setConsumerState(
  consumer: Consumer,
  status: ConsumerStatus,
  lastActiveAt: number
): void {
  const anyConsumer = consumer as unknown as {
    status: ConsumerStatus;
    stats: { lastActiveAt: number };
  };
  anyConsumer.status = status;
  anyConsumer.stats.lastActiveAt = lastActiveAt;
}

describe('ConsumerHealthChecker', () => {
  let checker: ConsumerHealthChecker;
  let queue: NormalQueue;
  let deadLetterQueue: DeadLetterQueue;
  let group: ConsumerGroup;

  beforeEach(async () => {
    checker = new ConsumerHealthChecker(1000, 5000);
    queue = new NormalQueue({ name: 'health-queue', type: QueueType.NORMAL });
    await queue.initialize();
    deadLetterQueue = new DeadLetterQueue({ name: 'health-dlq', type: QueueType.DEAD_LETTER });
    await deadLetterQueue.initialize();
    group = new ConsumerGroup({ groupId: 'health-group' }, queue, deadLetterQueue);
  });

  afterEach(async () => {
    checker.stop();
    await queue.close();
    await deadLetterQueue.close();
    vi.useRealTimers();
  });

  describe('checkConsumerGroups', () => {
    it('should report unhealthy for an empty group list', () => {
      const result = checker.checkConsumerGroups([]);

      expect(result.healthy).toBe(false);
      expect(result.summary.total).toBe(0);
      expect(result.details).toEqual([]);
      expect(result.timestamp).toBeGreaterThan(0);
    });

    it('should report healthy when at least one consumer is active and none failed', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ACTIVE, Date.now());

      const result = checker.checkConsumerGroups([group]);

      expect(result.healthy).toBe(true);
      expect(result.summary.active).toBe(1);
      expect(result.summary.total).toBe(1);
    });

    it('should report unhealthy when any consumer is in error state', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ERROR, Date.now());

      const result = checker.checkConsumerGroups([group]);

      expect(result.healthy).toBe(false);
      expect(result.summary.error).toBe(1);
      expect(result.details[0].message).toBe('Consumer is in error state');
    });

    it('should count paused and offline consumers in the summary', async () => {
      const a = await group.addConsumer(async () => true);
      const b = await group.addConsumer(async () => true);
      setConsumerState(group.getConsumer(a)!, ConsumerStatus.PAUSED, Date.now());
      setConsumerState(group.getConsumer(b)!, ConsumerStatus.OFFLINE, Date.now());

      const result = checker.checkConsumerGroups([group]);

      expect(result.summary.paused).toBe(1);
      expect(result.summary.offline).toBe(1);
      expect(result.summary.total).toBe(2);
    });

    it('should flag consumers inactive beyond the timeout', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ACTIVE, Date.now() - 12_000);

      const result = checker.checkConsumerGroups([group]);

      expect(result.details[0].inactiveTime).toBeGreaterThan(5000);
      expect(result.details[0].message).toContain('inactive for');
    });

    it('should invoke the registered health check callback', async () => {
      const spy = vi.fn();
      checker.setOnHealthCheck(spy);

      checker.checkConsumerGroups([group]);

      expect(spy).toHaveBeenCalledTimes(1);
      const payload = spy.mock.calls[0][0] as HealthCheckResult;
      expect(payload.summary.total).toBe(0);
    });
  });

  describe('checkConsumer', () => {
    it('should report an active consumer as healthy', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ACTIVE, Date.now());

      const result = checker.checkConsumer(consumer);

      expect(result.healthy).toBe(true);
      expect(result.message).toBe('Consumer is healthy');
      expect(result.status).toBe(ConsumerStatus.ACTIVE);
    });

    it('should report an error consumer as unhealthy', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ERROR, Date.now());

      const result = checker.checkConsumer(consumer);

      expect(result.healthy).toBe(false);
      expect(result.message).toBe('Consumer is in error state');
    });

    it('should report an offline consumer as unhealthy', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.OFFLINE, Date.now());

      const result = checker.checkConsumer(consumer);

      expect(result.healthy).toBe(false);
      expect(result.message).toBe('Consumer is offline');
    });

    it('should report a long inactive consumer as unhealthy', async () => {
      const id = await group.addConsumer(async () => true);
      const consumer = group.getConsumer(id)!;
      setConsumerState(consumer, ConsumerStatus.ACTIVE, Date.now() - 30_000);

      const result = checker.checkConsumer(consumer);

      expect(result.healthy).toBe(false);
      expect(result.inactiveTime).toBeGreaterThan(5000);
      expect(result.message).toMatch(/inactive for \d+ seconds/);
    });
  });

  describe('getUnhealthyConsumers', () => {
    it('should exclude healthy active consumers', async () => {
      const id = await group.addConsumer(async () => true);
      setConsumerState(group.getConsumer(id)!, ConsumerStatus.ACTIVE, Date.now());

      expect(checker.getUnhealthyConsumers([group])).toEqual([]);
    });

    it('should include error and offline consumers', async () => {
      const a = await group.addConsumer(async () => true);
      const b = await group.addConsumer(async () => true);
      setConsumerState(group.getConsumer(a)!, ConsumerStatus.ERROR, Date.now());
      setConsumerState(group.getConsumer(b)!, ConsumerStatus.OFFLINE, Date.now());

      const unhealthy = checker.getUnhealthyConsumers([group]);

      expect(unhealthy).toHaveLength(2);
      expect(unhealthy.map(u => u.status)).toEqual([
        ConsumerStatus.ERROR,
        ConsumerStatus.OFFLINE
      ]);
    });
  });

  describe('lifecycle', () => {
    it('should start and stop the periodic check without throwing', () => {
      vi.useFakeTimers();

      expect(() => checker.start()).not.toThrow();
      expect(() => vi.advanceTimersByTime(3000)).not.toThrow();
      expect(() => checker.stop()).not.toThrow();
    });

    it('should be idempotent when started twice and stopped twice', () => {
      vi.useFakeTimers();

      checker.start();
      checker.start();
      expect(() => vi.advanceTimersByTime(3000)).not.toThrow();

      checker.stop();
      expect(() => checker.stop()).not.toThrow();
    });
  });
});
