/**
 * T691 新增测试 —— queues/priority-queue.ts 堆内部与移除分支
 *
 * 已有覆盖：__tests__/priority-queue.test.ts 覆盖优先级排序、同优先级 FIFO、
 * 延迟/过期跳过、重入队（整域 cov: priority-queue 83.6%，最低分支面）。
 * 本文件补齐零覆盖路径（行号以基线 cov 为准）：
 *  - heapExtractMax 空堆返回 null / 单元素 / 多元素下沉调整（101-111）
 *  - heapifyDown 左/右孩子较大的两种下沉分支（141-152，经 removeMessage 与
 *    heapExtractMax 的替补元素触发）
 *  - comparePriority 中 priority === undefined 的 ?? 5 回退（162-163）
 *  - isHigherPriority 同优先级且 sequence 缺失的 ?? 0 回退（86）
 *  - removeMessage 移除不存在 id 不抛错（189 的否分支）
 * 全部经公共 publish/consume/acknowledge 路径或同文件 protected 方法真实调用，
 * 不 mock 被测逻辑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PriorityQueue } from '../priority-queue';
import { Message } from '../../core/message';
import { QueueType } from '../../types';

type HeapInternals = {
  heap: Message[];
  heapExtractMax(): Message | null;
  heapInsert(m: Message): void;
  heapifyDown(i: number): void;
  heapifyUp(i: number): void;
  comparePriority(i: number, j: number): number;
  isHigherPriority(a: Message, b: Message): boolean;
  removeMessage(id: string): void;
};

function internals(q: PriorityQueue): HeapInternals {
  return q as unknown as HeapInternals;
}

function rawMessage(priority?: number): Message {
  const m = new Message('heap-q', { p: priority });
  if (priority !== undefined) m.priority = priority;
  else delete (m as { priority?: number }).priority;
  return m;
}

describe('PriorityQueue 堆内部 (T691)', () => {
  let queue: PriorityQueue;

  beforeEach(async () => {
    vi.useFakeTimers();
    queue = new PriorityQueue({ name: 'heap-q', type: QueueType.PRIORITY });
    await queue.initialize();
  });

  afterEach(async () => {
    await queue.close();
    vi.useRealTimers();
  });

  it('heapExtractMax 在空堆时应返回 null', () => {
    expect(internals(queue).heapExtractMax()).toBeNull();
  });

  it('heapExtractMax 在单元素堆时应返回该元素且堆变空', () => {
    const heap = internals(queue);
    const only = rawMessage(7);
    heap.heapInsert(only);
    expect(heap.heapExtractMax()).toBe(only);
    expect(heap.heap.length).toBe(0);
    expect(heap.heapExtractMax()).toBeNull();
  });

  it('heapExtractMax 应逐次返回最大值并维持堆序（下沉右孩子较大分支）', async () => {
    await queue.publish({ id: 'low-left' }, { priority: 3 });
    await queue.publish({ id: 'mid-right' }, { priority: 6 });
    await queue.publish({ id: 'top' }, { priority: 9 });
    await queue.publish({ id: 'second' }, { priority: 8 });
    await queue.publish({ id: 'tiny' }, { priority: 1 });

    const heap = internals(queue);
    const out: number[] = [];
    let current: Message | null;
    while ((current = heap.heapExtractMax()) !== null) {
      out.push(current.priority ?? -1);
    }
    expect(out).toEqual([9, 8, 6, 3, 1]);
  });

  it('heapifyDown 应把右孩子较大的情形上提到根', () => {
    const heap = internals(queue);
    const root = rawMessage(1);
    const left = rawMessage(2);
    const right = rawMessage(10);
    heap.heap = [root, left, right];
    heap.heapifyDown(0);
    expect(heap.heap[0]).toBe(right);
    expect(heap.heap[2]).toBe(root);
  });

  it('heapifyDown 应在左孩子最大时选左孩子下沉', () => {
    const heap = internals(queue);
    const root = rawMessage(1);
    const left = rawMessage(10);
    const right = rawMessage(2);
    heap.heap = [root, left, right];
    heap.heapifyDown(0);
    expect(heap.heap[0]).toBe(left);
    expect(heap.heap[1]).toBe(root);
  });

  it('heapifyDown 对已满足堆序的根应原地不动', () => {
    const heap = internals(queue);
    const root = rawMessage(10);
    const left = rawMessage(2);
    const right = rawMessage(3);
    heap.heap = [root, left, right];
    heap.heapifyDown(0);
    expect(heap.heap).toEqual([root, left, right]);
  });

  it('comparePriority 在两条消息都无优先级时应按默认 5 返回 0', () => {
    const heap = internals(queue);
    heap.heap = [rawMessage(), rawMessage()];
    expect(heap.comparePriority(0, 1)).toBe(0);
  });

  it('comparePriority 应以差值形式返回优先级差（高优先为正）', () => {
    const heap = internals(queue);
    heap.heap = [rawMessage(9), rawMessage(4)];
    expect(heap.comparePriority(0, 1)).toBe(5);
    expect(heap.comparePriority(1, 0)).toBe(-5);
  });

  it('isHigherPriority 同优先级且 sequence 缺失时应回退到 0 比较（互不高于对方）', () => {
    const heap = internals(queue);
    const a = rawMessage(5);
    const b = rawMessage(5);
    // 两条都未走 onPublish, sequence 表中均无记录 -> 都回退 0
    expect(heap.isHigherPriority(a, b)).toBe(false);
    expect(heap.isHigherPriority(b, a)).toBe(false);
  });

  it('isHigherPriority 应覆盖一侧无优先级回退默认 5 的分支', () => {
    const heap = internals(queue);
    const withP = rawMessage(8);
    const withoutP = rawMessage();
    expect(heap.isHigherPriority(withP, withoutP)).toBe(true);
    expect(heap.isHigherPriority(withoutP, withP)).toBe(false);
  });

  it('removeMessage 移除非头部的中间元素后剩余消息仍按优先级投递', async () => {
    const p1 = await queue.publish({ id: 'a' }, { priority: 9 });
    const p2 = await queue.publish({ id: 'b' }, { priority: 5 });
    await queue.publish({ id: 'c' }, { priority: 7 });
    await queue.publish({ id: 'd' }, { priority: 1 });

    // ack 中间的一条附近元素, 触发堆替补 + heapifyDown/Up
    const first = await queue.consume('c1');
    expect(first!.id).toBe(p1.id);
    await queue.acknowledge(p1.id);
    internals(queue).removeMessage(p2.id);

    const second = await queue.consume('c1');
    expect(second!.data).toEqual({ id: 'c' });
    const third = await queue.consume('c1');
    expect(third!.data).toEqual({ id: 'd' });
    expect(await queue.consume('c1')).toBeNull();
  });

  it('removeMessage 移除不存在的 id 应静默不抛错且队列不变', async () => {
    await queue.publish({ id: 'keep' }, { priority: 5 });
    expect(() => internals(queue).removeMessage('不存在的id')).not.toThrow();
    expect(queue.size()).toBe(1);
    const msg = await queue.consume('c1');
    expect(msg!.data).toEqual({ id: 'keep' });
  });
});
