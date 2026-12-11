/**
 * T535 新增测试 —— core/queue.ts 基类语义 + core/message.ts 状态机补充
 *
 * 已有覆盖：
 *  - tests/queues.test.ts / tests/queue-semantics.test.ts：基础 FIFO、ack/reject、容量、clear
 *  - core/__tests__/message-lifecycle.test.ts：构造/过期/延迟/重试/序列化边界
 *  - core/__tests__/broker-routing.test.ts：Broker 层路由
 *
 * 本文件补齐零覆盖路径：
 *  - Queue 基类快照语义（getMessage/getAllMessages 返回副本、stats 副本）
 *  - 未初始化守卫、close 后再操作、initialize 幂等
 *  - 可见性超时（in-flight）与重投递的窗口边界
 *  - maxSize 缺省 / 0 / 1 的边界组合
 *  - Message 状态机剩余迁移（markProcessing→getProcessingDuration、fromJSON 缺省值）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NormalQueue } from '../../queues/normal-queue';
import { Queue } from '../queue';
import { Message } from '../message';
import { QueueType, MessageStatus } from '../../types';

describe('Queue 基类快照与生命周期语义 (T535)', () => {
  let queue: NormalQueue;

  beforeEach(async () => {
    queue = new NormalQueue({ name: 'q-base', type: QueueType.NORMAL });
    await queue.initialize();
  });

  afterEach(async () => {
    await queue.close();
    vi.restoreAllMocks();
  });

  describe('快照语义', () => {
    it('应该在 getMessage 中返回消息快照而不是内部实例', async () => {
      const published = await queue.publish('payload');
      const snapshot = queue.getMessage(published.id)!;

      expect(snapshot).not.toBeNull();
      expect(snapshot.id).toBe(published.id);
      // 修改快照不得影响队列内部状态
      (snapshot.data as unknown as string) = 'mutated';
      expect(queue.getMessage(published.id)!.data).toBe('payload');
    });

    it('应该在 getMessage 中对未知 id 返回 null', () => {
      expect(queue.getMessage('nope')).toBeNull();
    });

    it('应该在 getAllMessages 中按入队顺序返回全部消息', async () => {
      await queue.publish('a');
      await queue.publish('b');
      await queue.publish('c');

      expect(queue.getAllMessages().map(m => m.data)).toEqual(['a', 'b', 'c']);
    });

    it('应该在 getStats 中返回副本而不是内部统计对象', async () => {
      await queue.publish('x');
      const stats = queue.getStats();
      stats.totalMessages = 999;
      stats.pendingMessages = 999;

      const fresh = queue.getStats();
      expect(fresh.totalMessages).toBe(1);
      expect(fresh.pendingMessages).toBe(1);
    });
  });

  describe('初始化守卫', () => {
    it('应该在未 initialize 时拒绝 publish', async () => {
      const fresh = new NormalQueue({ name: 'q-uninit', type: QueueType.NORMAL });
      await expect(fresh.publish('x')).rejects.toThrow('is not initialized');
    });

    it('应该在未 initialize 时拒绝 consume', async () => {
      const fresh = new NormalQueue({ name: 'q-uninit2', type: QueueType.NORMAL });
      await expect(fresh.consume()).rejects.toThrow('is not initialized');
    });

    it('应该在未 initialize 时拒绝 acknowledge', async () => {
      const fresh = new NormalQueue({ name: 'q-uninit3', type: QueueType.NORMAL });
      await expect(fresh.acknowledge('mid')).rejects.toThrow('is not initialized');
    });

    it('应该在未 initialize 时拒绝 reject', async () => {
      const fresh = new NormalQueue({ name: 'q-uninit4', type: QueueType.NORMAL });
      await expect(fresh.reject('mid', false)).rejects.toThrow('is not initialized');
    });

    it('应该在重复 initialize 时保持幂等', async () => {
      await queue.initialize();
      await queue.publish('still-works');
      expect(queue.size()).toBe(1);
    });

    it('应该在 close 之后拒绝再次 publish', async () => {
      await queue.close();
      await expect(queue.publish('x')).rejects.toThrow('is not initialized');
    });

    it('应该在 close 之后清空全部消息', async () => {
      await queue.publish('a');
      await queue.close();
      expect(queue.size()).toBe(0);
    });
  });

  describe('容量与统计', () => {
    it('应该在 maxSize 缺省时不限制入队数量', async () => {
      for (let i = 0; i < 50; i++) {
        await queue.publish(i);
      }
      expect(queue.size()).toBe(50);
    });

    it('应该在 maxSize 为 0 时不限制入队数量', async () => {
      const zeroQueue = new NormalQueue({ name: 'q-zero', type: QueueType.NORMAL, maxSize: 0 });
      await zeroQueue.initialize();
      await zeroQueue.publish('a');
      await zeroQueue.publish('b');
      expect(zeroQueue.size()).toBe(2);
      await zeroQueue.close();
    });

    it('应该在 publish 后累加 totalMessages 与 pendingMessages', async () => {
      await queue.publish('a');
      await queue.publish('b');
      const stats = queue.getStats();
      expect(stats.totalMessages).toBe(2);
      expect(stats.pendingMessages).toBe(2);
      expect(stats.processingMessages).toBe(0);
    });

    it('应该在 acknowledge 后累加 acknowledgedMessages 并清空 pending', async () => {
      const msg = await queue.publish('a');
      await queue.acknowledge(msg.id);
      const stats = queue.getStats();
      expect(stats.acknowledgedMessages).toBe(1);
      expect(stats.pendingMessages).toBe(0);
      expect(stats.processingMessages).toBe(0);
    });

    it('应该在 clear 后把 pending 与 processing 归零', async () => {
      const msg = await queue.publish('a');
      await queue.consume('c1');
      await queue.clear();

      const stats = queue.getStats();
      expect(stats.pendingMessages).toBe(0);
      expect(stats.processingMessages).toBe(0);
      expect(queue.size()).toBe(0);
      expect(queue.getMessage(msg.id)).toBeNull();
    });
  });

  describe('可见性超时与重投递', () => {
    it('应该在可见性超时窗口内不重复投递同一条消息', async () => {
      const visQueue = new NormalQueue({
        name: 'q-vis',
        type: QueueType.NORMAL,
        visibilityTimeout: 5000
      });
      await visQueue.initialize();
      await visQueue.publish('a');

      const first = await visQueue.consume('c1');
      const second = await visQueue.consume('c2');

      expect(first).not.toBeNull();
      expect(second).toBeNull();
      await visQueue.close();
    });

    it('应该在可见性超时到期后允许重新投递同一条消息', async () => {
      const visQueue = new NormalQueue({
        name: 'q-vis2',
        type: QueueType.NORMAL,
        visibilityTimeout: 1000
      });
      await visQueue.initialize();
      await visQueue.publish('a');

      const first = await visQueue.consume('c1');
      expect(first).not.toBeNull();

      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000);
      const second = await visQueue.consume('c2');
      expect(second).not.toBeNull();
      expect(second!.id).toBe(first!.id);
      vi.restoreAllMocks();
      await visQueue.close();
    });

    it('应该在 reject(requeue) 后立刻允许再次投递', async () => {
      const msg = await queue.publish('a');
      await queue.consume('c1');
      await queue.reject(msg.id, true);

      const again = await queue.consume('c2');
      expect(again).not.toBeNull();
      expect(again!.id).toBe(msg.id);
    });

    it('应该在 reject(requeue) 后累加 retryCount 并保留消息', async () => {
      const msg = await queue.publish('a');
      await queue.consume('c1');
      await queue.reject(msg.id, true);

      const stored = queue.getMessage(msg.id)!;
      expect(stored.retryCount).toBe(1);
      expect(stored.status).toBe(MessageStatus.RETRYING);
      expect(queue.size()).toBe(1);
    });
  });

  describe('未知消息操作', () => {
    it('应该在 acknowledge 未知消息时抛错', async () => {
      await expect(queue.acknowledge('missing')).rejects.toThrow('Message not found: missing');
    });

    it('应该在 reject 未知消息时抛错', async () => {
      await expect(queue.reject('missing', false)).rejects.toThrow('Message not found: missing');
    });

    it('应该在 consume 空队列时返回 null', async () => {
      expect(await queue.consume()).toBeNull();
    });
  });
});

describe('Message 状态机补充 (T535)', () => {
  it('应该在 markProcessing 后记录消费者与开始时间', () => {
    const msg = new Message('q', 'data');
    msg.markProcessing('consumer-1');

    expect(msg.status).toBe(MessageStatus.PROCESSING);
    expect(msg.consumerId).toBe('consumer-1');
    expect(msg.processingStartedAt).toBeGreaterThan(0);
  });

  it('应该在未处理时把 getProcessingDuration 返回 null', () => {
    const msg = new Message('q', 'data');
    expect(msg.getProcessingDuration()).toBeNull();
  });

  it('应该在处理中报告处理时长', () => {
    const msg = new Message('q', 'data');
    msg.markProcessing('c1');
    expect(msg.getProcessingDuration()).toBeGreaterThanOrEqual(0);
  });

  it('应该在 markAcknowledged 后清空消费者与处理时间', () => {
    const msg = new Message('q', 'data');
    msg.markProcessing('c1');
    msg.markAcknowledged();

    expect(msg.consumerId).toBeUndefined();
    expect(msg.processingStartedAt).toBeUndefined();
    expect(msg.getProcessingDuration()).toBeNull();
  });

  it('应该在 markRejected 后清空消费者与处理时间', () => {
    const msg = new Message('q', 'data');
    msg.markProcessing('c1');
    msg.markRejected();

    expect(msg.status).toBe(MessageStatus.REJECTED);
    expect(msg.consumerId).toBeUndefined();
    expect(msg.processingStartedAt).toBeUndefined();
  });

  it('应该在 maxRetries 为 0 时拒绝任何重试', () => {
    const msg = new Message('q', 'data', { maxRetries: 0 });
    expect(msg.canRetry()).toBe(false);
  });

  it('应该在 fromJSON 缺少 maxRetries 时回退到默认值 3', () => {
    const json = {
      id: 'm1',
      queueName: 'q',
      data: 'd',
      status: MessageStatus.PENDING,
      createdAt: 1000,
      retryCount: 0
    } as never;
    const msg = Message.fromJSON(json);
    expect(msg.maxRetries).toBe(3);
  });

  it('应该在 fromJSON 保留 metadata 与 priority', () => {
    const json = {
      id: 'm2',
      queueName: 'q',
      data: 'd',
      status: MessageStatus.PENDING,
      createdAt: 1000,
      retryCount: 0,
      maxRetries: 3,
      priority: 9,
      metadata: { trace: 'abc' }
    } as never;
    const msg = Message.fromJSON(json);
    expect(msg.priority).toBe(9);
    expect(msg.metadata).toEqual({ trace: 'abc' });
  });

  it('应该在 toJSON 中原样输出 metadata', () => {
    const msg = new Message('q', 'd', { metadata: { a: 1 } });
    expect(msg.toJSON().metadata).toEqual({ a: 1 });
  });

  it('应该在未设置 ttl 时不设置 expiresAt', () => {
    const msg = new Message('q', 'd');
    expect(msg.expiresAt).toBeUndefined();
    expect(msg.isExpired()).toBe(false);
  });

  it('应该在 delay 为 0 时视为无需延迟', () => {
    const msg = new Message('q', 'd', { delay: 0 });
    expect(msg.needsDelay()).toBe(false);
    expect(msg.getDelayRemaining()).toBe(0);
  });
});

describe('Queue 类型与构造参数 (T535)', () => {
  it('应该在构造时暴露 name 与 type', () => {
    const q: Queue = new NormalQueue({ name: 'typed', type: QueueType.NORMAL });
    expect(q.name).toBe('typed');
    expect(q.type).toBe(QueueType.NORMAL);
  });
});
