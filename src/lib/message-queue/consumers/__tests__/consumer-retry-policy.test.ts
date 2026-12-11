/**
 * T535 新增测试 —— consumers/consumer.ts 重试/退避/并发/健康检查边界
 *
 * 已有覆盖：
 *  - tests/consumer-broker.test.ts：消费者基本生命周期（start/stop/pause/resume、ack、重试、DLQ）
 *  - consumers/__tests__/consumer-group-rebalance.test.ts：组再平衡与组统计
 *  - __tests__/health-check.test.ts：健康检查器（既有，只读）
 *
 * 本文件补齐零覆盖路径：
 *  - Consumer 的 retryPolicy 退避计算（baseMs * multiplier^retryCount）
 *  - Consumer 的并发限制（concurrency）与限流（rateLimit）
 *  - Consumer 的 handler 抛错 → 计入 failedMessages 并进入 DLQ
 *  - Consumer 的 healthCheckInterval 定时器与 performHealthCheck 离线判定
 *  - Consumer 的 avgProcessingTime 聚合
 *  - ConsumerGroup 的 getConsumer/removeConsumer/pause/resume 细节
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Consumer } from '../consumer';
import { ConsumerGroup } from '../consumer-group';
import { NormalQueue } from '../../queues/normal-queue';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';
import { QueueType, ConsumerStatus, type IConsumerConfig } from '../../types';

function makeConfig(overrides: Partial<IConsumerConfig> = {}): IConsumerConfig {
  return {
    groupId: 'g-t535',
    concurrency: 1,
    ...overrides
  } as IConsumerConfig;
}

describe('Consumer 重试与退避 (T535)', () => {
  let queue: NormalQueue;
  let dlq: DeadLetterQueue;

  beforeEach(async () => {
    queue = new NormalQueue({ name: 'c-q', type: QueueType.NORMAL });
    dlq = new DeadLetterQueue({ name: 'c-dlq', type: QueueType.DEAD_LETTER });
    await queue.initialize();
    await dlq.initialize();
  });

  afterEach(async () => {
    await queue.close();
    await dlq.close();
    vi.restoreAllMocks();
  });

  it('应该在没有 retryPolicy 时使用默认退避 1000ms', () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    const backoff = (consumer as unknown as { calculateBackoff(n: number): number })
      .calculateBackoff(0);
    expect(backoff).toBe(1000);
  });

  it('应该按 baseMs * multiplier^retryCount 计算退避', () => {
    const consumer = new Consumer(
      makeConfig({ retryPolicy: { maxRetries: 5, backoffMs: 100, backoffMultiplier: 2 } }),
      queue,
      dlq,
      async () => true
    );
    const calc = (consumer as unknown as { calculateBackoff(n: number): number }).calculateBackoff
      .bind(consumer);

    expect(calc(0)).toBe(100);
    expect(calc(1)).toBe(200);
    expect(calc(2)).toBe(400);
    expect(calc(3)).toBe(800);
  });

  it('应该在 handler 抛错时计入 failedMessages', async () => {
    await queue.publish('boom');
    const consumer = new Consumer(
      makeConfig({ retryPolicy: { maxRetries: 0, backoffMs: 1, backoffMultiplier: 1 } }),
      queue,
      dlq,
      async () => {
        throw new Error('boom');
      }
    );

    await consumer.start();
    await new Promise(r => setTimeout(r, 250));
    await consumer.stop();

    expect(consumer.getStats().failedMessages).toBeGreaterThan(0);
    expect(consumer.getStats().processedMessages).toBe(0);
  });

  it('应该在 handler 抛错且重试耗尽时把消息送入死信队列', async () => {
    await queue.publish('poison');
    const consumer = new Consumer(
      makeConfig({ retryPolicy: { maxRetries: 0, backoffMs: 1, backoffMultiplier: 1 } }),
      queue,
      dlq,
      async () => {
        throw new Error('boom');
      }
    );

    await consumer.start();
    await new Promise(r => setTimeout(r, 300));
    await consumer.stop();

    expect(dlq.size()).toBe(1);
  });

  it('应该在 handler 成功时确认消息并清空队列', async () => {
    await queue.publish('ok');
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);

    await consumer.start();
    await new Promise(r => setTimeout(r, 250));
    await consumer.stop();

    expect(consumer.getStats().processedMessages).toBe(1);
    expect(consumer.getStats().failedMessages).toBe(0);
    expect(queue.size()).toBe(0);
  });

  it('应该在处理完成后把 processingMessages 归零', async () => {
    await queue.publish('ok');
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);

    await consumer.start();
    await new Promise(r => setTimeout(r, 250));
    await consumer.stop();

    expect(consumer.getStats().processingMessages).toBe(0);
  });

  it('应该聚合 avgProcessingTime 为非负数', async () => {
    await queue.publish('ok');
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);

    await consumer.start();
    await new Promise(r => setTimeout(r, 250));
    await consumer.stop();

    const stats = consumer.getStats();
    expect(stats.avgProcessingTime).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(stats.avgProcessingTime)).toBe(false);
  });

  it('应该在停止后把状态置为 OFFLINE 并清空健康检查定时器', async () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    await consumer.start();
    await consumer.stop();

    expect(consumer.getStats().status).toBe(ConsumerStatus.OFFLINE);
    const timer = (consumer as unknown as { healthCheckTimer?: NodeJS.Timeout }).healthCheckTimer;
    expect(timer).toBeUndefined();
  });

  it('应该在重复 start 时保持幂等', async () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    await consumer.start();
    await consumer.start();
    expect(consumer.getStats().status).toBe(ConsumerStatus.ACTIVE);
    await consumer.stop();
  });

  it('应该在 pause 后把状态置为 PAUSED 且不再消费', async () => {
    await queue.publish('x');
    const seen: unknown[] = [];
    const consumer = new Consumer(makeConfig(), queue, dlq, async (m) => {
      seen.push(m.data);
      return true;
    });

    await consumer.start();
    await consumer.pause();
    await new Promise(r => setTimeout(r, 200));
    await consumer.stop();

    expect(consumer.getStats().status).toBe(ConsumerStatus.OFFLINE);
    expect(seen.length).toBeLessThanOrEqual(1);
  });

  it('应该在 resume 后回到 ACTIVE 并继续消费', async () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    await consumer.start();
    await consumer.pause();
    expect(consumer.getStats().status).toBe(ConsumerStatus.PAUSED);

    await consumer.resume();
    expect(consumer.getStats().status).toBe(ConsumerStatus.ACTIVE);
    await consumer.stop();
  });

  it('应该在健康检查超时后把消费者标记为 OFFLINE', () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    const perform = (consumer as unknown as { performHealthCheck(): void }).performHealthCheck.bind(
      consumer
    );

    // 构造一个很久没有活动的 ACTIVE 消费者
    const stats = (consumer as unknown as { stats: { lastActiveAt: number } }).stats;
    stats.lastActiveAt = Date.now() - 10 * 60 * 1000;
    (consumer as unknown as { status: ConsumerStatus }).status = ConsumerStatus.ACTIVE;

    perform();

    expect(consumer.getStats().status).toBe(ConsumerStatus.OFFLINE);
  });

  it('应该在没有 rateLimit 时不触发限流', () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    const limited = (
      consumer as unknown as { isRateLimited(): boolean }
    ).isRateLimited();
    expect(limited).toBe(false);
  });

  it('应该在 rateLimit 低于已处理速率时触发限流', () => {
    const consumer = new Consumer(makeConfig({ rateLimit: 1 }), queue, dlq, async () => true);
    const stats = (consumer as unknown as { stats: { processedMessages: number } }).stats;
    stats.processedMessages = 120;

    const limited = (
      consumer as unknown as { isRateLimited(): boolean }
    ).isRateLimited();
    expect(limited).toBe(true);
  });

  it('应该把 groupId 与 queueName 暴露在消费者统计中', () => {
    const consumer = new Consumer(makeConfig({ groupId: 'grp-x' }), queue, dlq, async () => true);
    const stats = consumer.getStats();
    expect(stats.groupId).toBe('grp-x');
    expect(stats.queueName).toBe('c-q');
    expect(stats.id).toBe(consumer.id);
  });

  it('应该在 getStats 中返回副本以隔离内部状态', () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    const stats = consumer.getStats();
    stats.processedMessages = 999;
    expect(consumer.getStats().processedMessages).toBe(0);
  });
});

describe('ConsumerGroup 细节语义 (T535)', () => {
  let queue: NormalQueue;
  let dlq: DeadLetterQueue;
  let group: ConsumerGroup;

  beforeEach(async () => {
    queue = new NormalQueue({ name: 'g-q', type: QueueType.NORMAL });
    dlq = new DeadLetterQueue({ name: 'g-dlq', type: QueueType.DEAD_LETTER });
    await queue.initialize();
    await dlq.initialize();
    group = new ConsumerGroup(makeConfig(), queue, dlq);
  });

  afterEach(async () => {
    await group.stop();
    await queue.close();
    await dlq.close();
    vi.restoreAllMocks();
  });

  it('应该在 addConsumer 后消费者数增加', async () => {
    const id = await group.addConsumer(async () => true);
    expect(group.getConsumerCount()).toBe(1);
    expect(group.getConsumer(id)).toBeDefined();
  });

  it('应该在 removeConsumer 后消费者数减少且实例被移除', async () => {
    const id = await group.addConsumer(async () => true);
    await group.removeConsumer(id);

    expect(group.getConsumerCount()).toBe(0);
    expect(group.getConsumer(id)).toBeUndefined();
  });

  it('应该在移除未知消费者时保持幂等', async () => {
    await expect(group.removeConsumer('ghost')).resolves.toBeUndefined();
    expect(group.getConsumerCount()).toBe(0);
  });

  it('应该在组未运行时新增消费者不立即 ACTIVE', async () => {
    const id = await group.addConsumer(async () => true);
    expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.IDLE);
  });

  it('应该在组运行时新增消费者立即 ACTIVE', async () => {
    await group.start();
    const id = await group.addConsumer(async () => true);
    expect(group.getConsumer(id)!.getStats().status).toBe(ConsumerStatus.ACTIVE);
  });

  it('应该在 pause 后把全部消费者置为 PAUSED', async () => {
    await group.addConsumer(async () => true);
    await group.start();
    await group.pause();

    expect(group.getStats().consumers.every(c => c.status === ConsumerStatus.PAUSED)).toBe(true);
  });

  it('应该在 resume 后把全部消费者置为 ACTIVE', async () => {
    await group.addConsumer(async () => true);
    await group.start();
    await group.pause();
    await group.resume();

    expect(group.getStats().consumers.every(c => c.status === ConsumerStatus.ACTIVE)).toBe(true);
  });

  it('应该在 stop 后把所有消费者置为 OFFLINE', async () => {
    await group.addConsumer(async () => true);
    await group.start();
    await group.stop();

    expect(group.getStats().consumers.every(c => c.status === ConsumerStatus.OFFLINE)).toBe(true);
  });

  it('应该在 stop 之前未运行的组上 stop 不抛错', async () => {
    await expect(group.stop()).resolves.toBeUndefined();
  });

  it('应该在多消费者时 selectConsumer 选到处理中消息最少的那个', async () => {
    const a = await group.addConsumer(async () => true);
    const b = await group.addConsumer(async () => true);

    const consumerA = group.getConsumer(a)!;
    const consumerB = group.getConsumer(b)!;
    (consumerA as unknown as { stats: { processingMessages: number } }).stats.processingMessages = 2;

    const selected = group.selectConsumer();
    expect(selected).not.toBeNull();
    expect(selected!.id).toBe(b);
    expect(consumerB.getStats().processingMessages).toBe(0);
  });

  it('应该在空组时 selectConsumer 返回 null', () => {
    expect(group.selectConsumer()).toBeNull();
  });

  it('应该在组统计中暴露 groupId 与 queueName', () => {
    const stats = group.getStats();
    expect(stats.groupId).toBe('g-t535');
    expect(stats.queueName).toBe('g-q');
  });

  it('应该在 healthCheck 中为每个消费者给出详情', async () => {
    await group.addConsumer(async () => true);
    await group.start();

    const check = await group.healthCheck();
    expect(check.details.length).toBe(1);
    expect(check.healthy).toBe(true);
    await group.stop();
  });
});
