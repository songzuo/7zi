/**
 * Delay Queue Tests - 延迟队列测试
 * 覆盖 queues/delay-queue.ts 的延迟生效、过期清理、就绪计数与定时器清理
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DelayQueue } from '../queues/delay-queue';
import { QueueType } from '../types';

describe('DelayQueue', () => {
  let queue: DelayQueue;

  beforeEach(async () => {
    vi.useFakeTimers();
    queue = new DelayQueue({ name: 'delay-queue', type: QueueType.DELAY });
    await queue.initialize();
  });

  afterEach(async () => {
    await queue.close();
    vi.useRealTimers();
  });

  it('should expose name and type', () => {
    expect(queue.name).toBe('delay-queue');
    expect(queue.type).toBe(QueueType.DELAY);
  });

  it('should not deliver a message before its delay elapsed', async () => {
    await queue.publish({ id: 1 }, { delay: 5000 });

    const message = await queue.consume('c1');

    expect(message).toBeNull();
    expect(queue.size()).toBe(1);
  });

  it('should deliver the message once the delay elapsed', async () => {
    await queue.publish({ id: 1 }, { delay: 5000 });

    vi.advanceTimersByTime(5000);

    const message = await queue.consume('c1');
    expect(message).not.toBeNull();
    expect(message!.data).toEqual({ id: 1 });
  });

  it('should deliver a message without delay immediately', async () => {
    await queue.publish({ id: 'now' });

    const message = await queue.consume('c1');
    expect(message).not.toBeNull();
    expect(queue.getReadyCount()).toBe(1);
  });

  it('should count delayed and ready messages separately', async () => {
    await queue.publish({ id: 'delayed' }, { delay: 10000 });
    await queue.publish({ id: 'ready' });

    expect(queue.getDelayedCount()).toBe(1);
    expect(queue.getReadyCount()).toBe(1);
  });

  it('should stop counting a message as delayed after the timer fires', async () => {
    await queue.publish({ id: 1 }, { delay: 2000 });

    vi.advanceTimersByTime(2000);

    expect(queue.getDelayedCount()).toBe(0);
  });

  it('should drop expired messages when consuming', async () => {
    await queue.publish({ id: 'expired' }, { ttl: 1000 });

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

  it('should clear pending timers when the queue is closed', async () => {
    await queue.publish({ id: 1 }, { delay: 10000 });

    await queue.close();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('should clear pending timers and messages when cleared', async () => {
    await queue.publish({ id: 1 }, { delay: 10000 });

    await queue.clear();

    expect(queue.size()).toBe(0);
    expect(queue.getDelayedCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('should reject publish before initialization', async () => {
    const fresh = new DelayQueue({ name: 'uninit-delay', type: QueueType.DELAY });

    await expect(fresh.publish({ id: 1 })).rejects.toThrow('is not initialized');
  });
});
