/**
 * Priority Queue Tests - 优先级队列测试
 * 覆盖 queues/priority-queue.ts 的优先级排序、同优先级 FIFO、延迟与过期跳过、重入队
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PriorityQueue } from '../queues/priority-queue';
import { QueueType } from '../types';

describe('PriorityQueue', () => {
  let queue: PriorityQueue;

  beforeEach(async () => {
    vi.useFakeTimers();
    queue = new PriorityQueue({ name: 'priority-queue', type: QueueType.PRIORITY });
    await queue.initialize();
  });

  afterEach(async () => {
    await queue.close();
    vi.useRealTimers();
  });

  it('should expose name and type', () => {
    expect(queue.name).toBe('priority-queue');
    expect(queue.type).toBe(QueueType.PRIORITY);
  });

  it('should assign the default priority 5 when none is given', async () => {
    const message = await queue.publish({ id: 1 });

    expect(message.priority).toBe(5);
  });

  it('should deliver the highest priority message first', async () => {
    await queue.publish({ id: 'low' }, { priority: 1 });
    await queue.publish({ id: 'high' }, { priority: 10 });
    await queue.publish({ id: 'mid' }, { priority: 5 });

    const first = await queue.consume('c1');
    expect(first!.data).toEqual({ id: 'high' });
  });

  it('should keep FIFO order for messages with the same priority', async () => {
    await queue.publish({ id: 'a' }, { priority: 7 });
    await queue.publish({ id: 'b' }, { priority: 7 });
    await queue.publish({ id: 'c' }, { priority: 7 });

    const first = await queue.consume('c1');
    const second = await queue.consume('c1');
    const third = await queue.consume('c1');

    expect([first!.data, second!.data, third!.data]).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' }
    ]);
  });

  it('should return null when the queue is empty', async () => {
    const message = await queue.consume('c1');
    expect(message).toBeNull();
  });

  it('should skip messages whose delay has not elapsed', async () => {
    await queue.publish({ id: 'delayed' }, { delay: 5000 });
    await queue.publish({ id: 'ready' }, { priority: 1 });

    const message = await queue.consume('c1');

    expect(message!.data).toEqual({ id: 'ready' });
  });

  it('should drop expired messages during consume', async () => {
    await queue.publish({ id: 'expired' }, { ttl: 1000, priority: 9 });

    vi.advanceTimersByTime(2000);

    const message = await queue.consume('c1');
    expect(message).toBeNull();
    expect(queue.size()).toBe(0);
  });

  it('should not deliver the same message twice while in flight', async () => {
    await queue.publish({ id: 1 });

    const first = await queue.consume('c1');
    const second = await queue.consume('c2');

    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it('should redeliver a requeued message', async () => {
    const message = await queue.publish({ id: 1 });

    await queue.consume('c1');
    await queue.reject(message.id, true);

    const again = await queue.consume('c2');
    expect(again).not.toBeNull();
    expect(again!.id).toBe(message.id);
  });

  it('should remove a rejected message when it is not requeued', async () => {
    const message = await queue.publish({ id: 1 });

    await queue.consume('c1');
    await queue.reject(message.id, false);

    expect(queue.size()).toBe(0);
    expect(await queue.consume('c2')).toBeNull();
  });

  it('should acknowledge and remove a message', async () => {
    const message = await queue.publish({ id: 1 });
    await queue.consume('c1');

    await queue.acknowledge(message.id);

    expect(queue.size()).toBe(0);
    expect(queue.getStats().acknowledgedMessages).toBe(1);
  });

  it('should clear all messages and the heap', async () => {
    await queue.publish({ id: 1 }, { priority: 9 });
    await queue.publish({ id: 2 }, { priority: 8 });

    await queue.clear();

    expect(queue.size()).toBe(0);
    expect(await queue.consume('c1')).toBeNull();
  });

  it('should enforce the maxSize limit', async () => {
    const limited = new PriorityQueue({
      name: 'limited',
      type: QueueType.PRIORITY,
      maxSize: 1
    });
    await limited.initialize();

    await limited.publish({ id: 1 });
    await expect(limited.publish({ id: 2 })).rejects.toThrow('is full');

    await limited.close();
  });
});
