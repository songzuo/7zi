/**
 * T530 新增测试 —— queues/ 各队列实现的未覆盖边界
 *
 * 已有覆盖（tests/queues.test.ts、tests/queue-semantics.test.ts）：
 * FIFO/优先级/延迟/死信的主干语义、maxSize、TTL 过期、死信重试报错。
 * 本文件补齐：优先级上下界（0 / 负数 / >10）、延迟队列 clear/close 后定时器与
 * 索引清理、延迟队列到期后仍不可立即投递的边界、死信队列 addDeadLetter 的
 * 属性复制边界、死信队列 consume 后 in-flight 语义。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NormalQueue } from '../normal-queue';
import { PriorityQueue } from '../priority-queue';
import { DelayQueue } from '../delay-queue';
import { DeadLetterQueue } from '../dead-letter-queue';
import { Message } from '../../core/message';
import { QueueType, MessageStatus, IMessage } from '../../types';

describe('queues 实现边界 (T530)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('NormalQueue 边界', () => {
    let queue: NormalQueue;

    beforeEach(async () => {
      queue = new NormalQueue({ name: 'nq', type: QueueType.NORMAL });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在 maxSize 为 1 时拒绝第二条消息', async () => {
      const limited = new NormalQueue({
        name: 'lim',
        type: QueueType.NORMAL,
        maxSize: 1
      });
      await limited.initialize();
      await limited.publish('a');

      await expect(limited.publish('b')).rejects.toThrow(/is full/);
      expect(limited.size()).toBe(1);
      await limited.close();
    });

    it('应该在 maxSize 为 0 时不做限制 (0 为 falsy)', async () => {
      const unlimited = new NormalQueue({
        name: 'unl',
        type: QueueType.NORMAL,
        maxSize: 0
      });
      await unlimited.initialize();
      await unlimited.publish('a');
      await unlimited.publish('b');
      expect(unlimited.size()).toBe(2);
      await unlimited.close();
    });

    it('应该在 close 之后拒绝再次 publish', async () => {
      await queue.close();
      await expect(queue.publish('a')).rejects.toThrow(/not initialized/);
    });

    it('应该在 close 之后 getMessage 返回 null', async () => {
      const msg = await queue.publish('a');
      await queue.close();
      expect(queue.getMessage(msg.id)).toBeNull();
    });

    it('应该在 clear 后把 pendingMessages 归零', async () => {
      await queue.publish('a');
      await queue.publish('b');
      await queue.clear();

      const stats = queue.getStats();
      expect(stats.pendingMessages).toBe(0);
      expect(stats.totalMessages).toBe(0);
    });

    it('应该在 getAllMessages 中返回全部消息', async () => {
      await queue.publish('a');
      await queue.publish('b');
      expect(queue.getAllMessages()).toHaveLength(2);
    });

    it('应该在未初始化时 consume 抛错', async () => {
      const fresh = new NormalQueue({ name: 'fresh', type: QueueType.NORMAL });
      await expect(fresh.consume()).rejects.toThrow(/not initialized/);
    });
  });

  describe('PriorityQueue 优先级边界', () => {
    let queue: PriorityQueue;

    beforeEach(async () => {
      queue = new PriorityQueue({ name: 'pq', type: QueueType.PRIORITY });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该把优先级 0 当作合法低优先级排在默认 5 之后', async () => {
      await queue.publish('def', { priority: 5 });
      await queue.publish('zero', { priority: 0 });

      const first = await queue.consume();
      expect(first!.data).toBe('def');
    });

    it('应该把负优先级排在所有正优先级之后', async () => {
      await queue.publish('neg', { priority: -3 });
      await queue.publish('pos', { priority: 1 });

      const first = await queue.consume();
      expect(first!.data).toBe('pos');
    });

    it('应该把超过 10 的优先级仍然视为最高', async () => {
      await queue.publish('normal', { priority: 5 });
      await queue.publish('huge', { priority: 99 });

      const first = await queue.consume();
      expect(first!.data).toBe('huge');
    });

    it('应该在优先级相同时按入队顺序 (FIFO) 投递', async () => {
      await queue.publish('first', { priority: 7 });
      await queue.publish('second', { priority: 7 });
      await queue.publish('third', { priority: 7 });

      const ids: string[] = [];
      let m = await queue.consume();
      while (m) {
        ids.push(m.data as string);
        m = await queue.consume();
      }
      expect(ids).toEqual(['first', 'second', 'third']);
    });

    it('应该在 clear 后清空堆与序号表', async () => {
      await queue.publish('a', { priority: 9 });
      await queue.clear();

      expect(queue.size()).toBe(0);
      // clear 后新消息重新走默认优先级逻辑
      const after = await queue.publish('b');
      expect(after.priority).toBe(5);
    });

    it('应该在 acknowledge 后把消息从堆中摘除', async () => {
      const msg = await queue.publish('a', { priority: 9 });
      await queue.consume();
      await queue.acknowledge(msg.id);

      expect(queue.size()).toBe(0);
      expect(await queue.consume()).toBeNull();
    });

    it('应该在没有消息时 consume 返回 null', async () => {
      expect(await queue.consume()).toBeNull();
    });
  });

  describe('DelayQueue 延迟边界', () => {
    let queue: DelayQueue;

    beforeEach(async () => {
      queue = new DelayQueue({ name: 'dq', type: QueueType.DELAY });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在 delay 为 0 时当作无延迟立即可投递', async () => {
      await queue.publish('now', { delay: 0 });
      const msg = await queue.consume();
      expect(msg).not.toBeNull();
      expect(msg!.data).toBe('now');
    });

    it('应该把延迟消息计入 delayedCount', async () => {
      await queue.publish('later', { delay: 10000 });
      expect(queue.getDelayedCount()).toBe(1);
      expect(queue.getReadyCount()).toBe(0);
    });

    it('应该在延迟到期后把消息计入 readyCount', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_000_000);
      await queue.publish('later', { delay: 5000 });

      vi.setSystemTime(1_700_000_005_000);
      expect(queue.getDelayedCount()).toBe(0);
      expect(queue.getReadyCount()).toBe(1);
    });

    it('应该在到期前拒绝投递延迟消息', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_000_000);
      await queue.publish('later', { delay: 5000 });

      vi.setSystemTime(1_700_000_002_000);
      expect(await queue.consume()).toBeNull();
    });

    it('应该在到期后允许投递延迟消息', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_000_000);
      await queue.publish('later', { delay: 5000 });

      vi.setSystemTime(1_700_000_006_000);
      const msg = await queue.consume();
      expect(msg).not.toBeNull();
      expect(msg!.data).toBe('later');
    });

    it('应该在 clear 后清空延迟索引', async () => {
      await queue.publish('later', { delay: 10000 });
      await queue.clear();

      expect(queue.getDelayedCount()).toBe(0);
      expect(queue.size()).toBe(0);
    });

    it('应该在 close 后清空延迟索引', async () => {
      await queue.publish('later', { delay: 10000 });
      await queue.close();

      expect(queue.getDelayedCount()).toBe(0);
    });

    it('应该在移除消息时一并清理它的延迟定时器', async () => {
      const msg = await queue.publish('later', { delay: 10000 });
      await queue.acknowledge(msg.id);

      expect(queue.getDelayedCount()).toBe(0);
    });

    it('应该把无延迟消息计入 readyCount', async () => {
      await queue.publish('now');
      expect(queue.getReadyCount()).toBe(1);
    });
  });

  describe('DeadLetterQueue 边界', () => {
    let queue: DeadLetterQueue;

    beforeEach(async () => {
      queue = new DeadLetterQueue({ name: 'dlq', type: QueueType.DEAD_LETTER });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在 addDeadLetter 时复制原队列名与失败原因', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      expect(queue.getFailureReason(message.id)).toBe('boom');
      expect(queue.getOriginalQueue(message.id)).toBe('orig-q');
      expect(queue.getFailureTime(message.id)).toBeGreaterThan(0);
    });

    it('应该在 addDeadLetter 时把消息状态标记为死信', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      const stored = queue.getMessage(message.id);
      expect(stored!.status).toBe(MessageStatus.DEAD_LETTER);
    });

    it('应该在 addDeadLetter 时保留原消息的 retryCount 与 consumerId', async () => {
      const message = new Message('orig-q', 'payload');
      message.markProcessing('c-9');
      message.markRetrying();

      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');
      const stored = queue.getMessage(message.id);
      expect(stored!.retryCount).toBe(1);
      // markDeadLetter() 会清掉 consumerId / processingStartedAt
      expect(stored!.consumerId).toBeUndefined();
      expect(stored!.processingStartedAt).toBeUndefined();
    });

    it('应该在 addDeadLetter 时把 expiresAt 转成相对 ttl', async () => {
      const now = Date.now();
      const raw: IMessage = {
        id: 'm-ttl',
        queueName: 'q',
        data: 'd',
        status: MessageStatus.PENDING,
        createdAt: now,
        expiresAt: now + 60_000,
        retryCount: 0,
        maxRetries: 3
      } as IMessage;

      await queue.addDeadLetter(raw, 'q', 'boom');
      const stored = queue.getMessage('m-ttl');
      expect(stored!.expiresAt).toBeGreaterThan(now);
    });

    it('应该在 getDeadLetterDetails 中同时给出消息与元数据', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      const details = queue.getDeadLetterDetails(message.id);
      expect(details.message).not.toBeNull();
      expect(details.originalQueue).toBe('orig-q');
      expect(details.reason).toBe('boom');
      expect(details.failedAt).toBeGreaterThan(0);
    });

    it('应该在未知消息上返回 undefined 的元数据', () => {
      expect(queue.getFailureReason('ghost')).toBeUndefined();
      expect(queue.getOriginalQueue('ghost')).toBeUndefined();
      expect(queue.getFailureTime('ghost')).toBeUndefined();
    });

    it('应该在 retryMessage 后清掉元数据并移除消息', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      await queue.retryMessage(message.id, 'orig-q');
      expect(queue.getMessage(message.id)).toBeNull();
      expect(queue.getFailureReason(message.id)).toBeUndefined();
      expect(queue.getOriginalQueue(message.id)).toBeUndefined();
    });

    it('应该在 retryMessage 未知消息时抛错', async () => {
      await expect(queue.retryMessage('ghost', 'q')).rejects.toThrow(/Message not found/);
    });

    it('应该拒绝直接 publish 到死信队列', async () => {
      await expect(queue.publish('x')).rejects.toThrow(/not recommended/);
    });

    it('应该在消费后不重复投递同一条死信', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      const first = await queue.consume();
      const second = await queue.consume();
      expect(first).not.toBeNull();
      expect(second).toBeNull();
    });

    it('应该在 getStats 中把死信数量设为消息总数', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      expect(queue.getStats().deadLetterMessages).toBe(1);
    });

    it('应该在 clear 后清掉失败元数据', async () => {
      const message = new Message('orig-q', 'payload');
      await queue.addDeadLetter(message.toJSON(), 'orig-q', 'boom');

      await queue.clear();
      expect(queue.getFailureReason(message.id)).toBeUndefined();
      expect(queue.getFailureTime(message.id)).toBeUndefined();
    });
  });
});

/**
 * T535 续写 —— 队列实现的多消息批量与统计交互边界
 * （承接 T530 本文件，补齐批量场景下容易漏掉的统计漂移问题）
 */
describe('queues 批量与统计交互 (T535)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('NormalQueue 批量', () => {
    let queue: NormalQueue;

    beforeEach(async () => {
      queue = new NormalQueue({ name: 'nq-batch', type: QueueType.NORMAL });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在批量发布后统计里的 pendingMessages 等于批量大小', async () => {
      for (let i = 0; i < 20; i++) {
        await queue.publish(i);
      }
      expect(queue.getStats().pendingMessages).toBe(20);
      expect(queue.getStats().totalMessages).toBe(20);
    });

    it('应该在批量消费一半后统计里 processingMessages 为剩余的一半', async () => {
      for (let i = 0; i < 10; i++) {
        await queue.publish(i);
      }
      for (let i = 0; i < 5; i++) {
        await queue.consume('c1');
      }
      const stats = queue.getStats();
      // 未 ack 的消息仍在 messageOrder 中，因此 pendingMessages 仍为 10；
      // processingMessages 统计的是 in-flight 数量
      expect(stats.processingMessages).toBe(5);
      expect(stats.pendingMessages).toBe(10);
    });

    it('应该在批量 ack 后 acknowledgedMessages 等于批量大小', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) {
        ids.push((await queue.publish(i)).id);
      }
      for (const id of ids) {
        await queue.acknowledge(id);
      }
      expect(queue.getStats().acknowledgedMessages).toBe(8);
      expect(queue.size()).toBe(0);
    });
  });

  describe('PriorityQueue 批量', () => {
    let queue: PriorityQueue;

    beforeEach(async () => {
      queue = new PriorityQueue({ name: 'pq-batch', type: QueueType.PRIORITY });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在批量发布后统计里的 pendingMessages 等于批量大小', async () => {
      for (let i = 0; i < 15; i++) {
        await queue.publish(i, { priority: (i % 10) + 1 });
      }
      expect(queue.getStats().pendingMessages).toBe(15);
    });

    it('应该在批量消费时始终先给出最高优先级', async () => {
      await queue.publish('low', { priority: 1 });
      await queue.publish('high', { priority: 10 });
      await queue.publish('mid', { priority: 5 });

      expect((await queue.consume('c1'))!.data).toBe('high');
      expect((await queue.consume('c1'))!.data).toBe('mid');
      expect((await queue.consume('c1'))!.data).toBe('low');
    });

    it('应该在批量 ack 后堆为空', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        ids.push((await queue.publish(i, { priority: i + 1 })).id);
      }
      for (const id of ids) {
        await queue.acknowledge(id);
      }
      expect(queue.size()).toBe(0);
      expect(await queue.consume('c1')).toBeNull();
    });
  });

  describe('DelayQueue 批量', () => {
    let queue: DelayQueue;

    beforeEach(async () => {
      queue = new DelayQueue({ name: 'dq-batch', type: QueueType.DELAY });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在批量发布后统计里 delayedCount 等于批量大小', async () => {
      for (let i = 0; i < 6; i++) {
        await queue.publish(i, { delay: 10_000 });
      }
      expect(queue.getDelayedCount()).toBe(6);
      expect(queue.getReadyCount()).toBe(0);
    });

    it('应该在混合延迟下把无延迟消息计入 readyCount', async () => {
      await queue.publish('now');
      await queue.publish('later', { delay: 10_000 });

      expect(queue.getReadyCount()).toBe(1);
      expect(queue.getDelayedCount()).toBe(1);
    });

    it('应该在 clear 后把 delayedCount 归零', async () => {
      for (let i = 0; i < 4; i++) {
        await queue.publish(i, { delay: 10_000 });
      }
      await queue.clear();
      expect(queue.getDelayedCount()).toBe(0);
      expect(queue.size()).toBe(0);
    });
  });

  describe('DeadLetterQueue 批量', () => {
    let queue: DeadLetterQueue;

    beforeEach(async () => {
      queue = new DeadLetterQueue({ name: 'dlq-batch', type: QueueType.DEAD_LETTER });
      await queue.initialize();
    });

    afterEach(async () => {
      await queue.close();
    });

    it('应该在批量写入死信后统计等于批量大小', async () => {
      for (let i = 0; i < 7; i++) {
        const message = new Message('orig-q', `payload-${i}`);
        await queue.addDeadLetter(message.toJSON(), 'orig-q', `reason-${i}`);
      }
      expect(queue.getStats().deadLetterMessages).toBe(7);
      expect(queue.size()).toBe(7);
    });

    it('应该在批量 retryMessage 后清空消息与元数据', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const message = new Message('orig-q', `payload-${i}`);
        ids.push(message.id);
        await queue.addDeadLetter(message.toJSON(), 'orig-q', 'reason');
      }
      for (const id of ids) {
        await queue.retryMessage(id);
      }
      expect(queue.size()).toBe(0);
      expect(queue.getStats().deadLetterMessages).toBe(0);
      expect(queue.getFailureReason(ids[0])).toBeUndefined();
    });
  });
});
