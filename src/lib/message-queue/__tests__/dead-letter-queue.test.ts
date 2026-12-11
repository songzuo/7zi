/**
 * Dead Letter Queue Tests - 死信队列测试
 * 覆盖 queues/dead-letter-queue.ts 的死信写入、元数据、重试与清理
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DeadLetterQueue } from '../queues/dead-letter-queue';
import { MessageStatus, QueueType, type IMessage } from '../types';

function makeMessage(overrides: Partial<IMessage> = {}): IMessage {
  return {
    id: 'msg_dlq_1',
    queueName: 'orders',
    data: { id: 1 },
    status: MessageStatus.PROCESSING,
    createdAt: Date.now(),
    retryCount: 1,
    maxRetries: 3,
    consumerId: 'consumer-1',
    ...overrides
  };
}

describe('DeadLetterQueue', () => {
  let dlq: DeadLetterQueue;

  beforeEach(async () => {
    dlq = new DeadLetterQueue({ name: 'dlq', type: QueueType.DEAD_LETTER });
    await dlq.initialize();
  });

  afterEach(async () => {
    await dlq.close();
  });

  it('should expose name and type', () => {
    expect(dlq.name).toBe('dlq');
    expect(dlq.type).toBe(QueueType.DEAD_LETTER);
  });

  it('should reject direct publishing', async () => {
    await expect(dlq.publish({ id: 1 })).rejects.toThrow(
      'Direct publishing to dead letter queue is not recommended'
    );
  });

  it('should store a dead letter message with dead-letter status', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    const stored = dlq.getMessage('msg_dlq_1');
    expect(stored).not.toBeNull();
    expect(stored!.status).toBe(MessageStatus.DEAD_LETTER);
    expect(stored!.data).toEqual({ id: 1 });
  });

  it('should record the failure reason, time and original queue', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    expect(dlq.getFailureReason('msg_dlq_1')).toBe('Message rejected');
    expect(dlq.getOriginalQueue('msg_dlq_1')).toBe('orders');
    expect(dlq.getFailureTime('msg_dlq_1')).toBeGreaterThan(0);
  });

  it('should return undefined metadata for unknown message ids', () => {
    expect(dlq.getFailureReason('nope')).toBeUndefined();
    expect(dlq.getFailureTime('nope')).toBeUndefined();
    expect(dlq.getOriginalQueue('nope')).toBeUndefined();
  });

  it('should return the full dead letter details', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    const details = dlq.getDeadLetterDetails('msg_dlq_1');

    expect(details.message!.id).toBe('msg_dlq_1');
    expect(details.originalQueue).toBe('orders');
    expect(details.reason).toBe('Message rejected');
    expect(details.failedAt).toBeGreaterThan(0);
  });

  it('should deliver a dead letter message on consume', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    const message = await dlq.consume('c1');

    expect(message).not.toBeNull();
    expect(message!.id).toBe('msg_dlq_1');
  });

  it('should not deliver the same dead letter twice while in flight', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    const first = await dlq.consume('c1');
    const second = await dlq.consume('c2');

    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it('should remove the message and its metadata on retryMessage', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    await dlq.retryMessage('msg_dlq_1', 'orders');

    expect(dlq.getMessage('msg_dlq_1')).toBeNull();
    expect(dlq.getFailureReason('msg_dlq_1')).toBeUndefined();
    expect(dlq.getOriginalQueue('msg_dlq_1')).toBeUndefined();
  });

  it('should throw when retrying an unknown message', async () => {
    await expect(dlq.retryMessage('missing', 'orders')).rejects.toThrow(
      'Message not found: missing'
    );
  });

  it('should count dead letter messages in the stats', async () => {
    await dlq.addDeadLetter(makeMessage({ id: 'a' }), 'orders', 'reason');
    await dlq.addDeadLetter(makeMessage({ id: 'b' }), 'orders', 'reason');

    const stats = dlq.getStats();

    expect(stats.deadLetterMessages).toBe(2);
    expect(stats.totalMessages).toBe(2);
  });

  it('should clear messages and metadata on clear', async () => {
    await dlq.addDeadLetter(makeMessage(), 'orders', 'Message rejected');

    await dlq.clear();

    expect(dlq.size()).toBe(0);
    expect(dlq.getFailureReason('msg_dlq_1')).toBeUndefined();
    expect(dlq.getOriginalQueue('msg_dlq_1')).toBeUndefined();
  });
});
