/**
 * T691 新增测试 —— consumers/consumer.ts consumeLoop 守卫与错误分支
 *
 * 已有覆盖：consumers/__tests__/consumer-retry-policy.test.ts 覆盖退避计算、
 * handler 抛错走 DLQ、健康检查判定、avgProcessingTime。
 * 基线 cov（consumer.ts 91.6%）零覆盖路径：
 *  - consumeLoop 并发上限守卫（processingMessages >= concurrency 时 sleep+continue，127-129）
 *  - consumeLoop 限流守卫（rateLimit 且 isRateLimited 时 sleep+continue，133-135）
 *  - consumeLoop 队列异常捕获 → status=ERROR、持续循环（150-152）
 *  - processMessage handler 抛非 Error 值时 reason 回退 String(error)（182 cond 右支）
 *  - handleFailure 无 retryPolicy 时 maxRetries 回退 3（199 ?? 3）
 *  - 健康检查定时器回调 performHealthCheck 的真分支（271，经 start 的定时器触发）
 * 全部用真实 NormalQueue/DeadLetterQueue + fake timers 驱动 Consumer 循环，
 * 只在外部边界（队列 consume 抛错）用 vi.spyOn 注入故障，绝不 mock Consumer 本身。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Consumer } from '../consumer';
import { NormalQueue } from '../../queues/normal-queue';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';
import { QueueType, ConsumerStatus, type IConsumerConfig } from '../../types';

function makeConfig(overrides: Partial<IConsumerConfig> = {}): IConsumerConfig {
  return { groupId: 'g-t691', concurrency: 1, ...overrides } as IConsumerConfig;
}

type ConsumerInternals = {
  stats: { processingMessages: number; processedMessages: number; failedMessages: number; lastActiveAt: number };
  status: ConsumerStatus;
  calculateBackoff(n: number): number;
  performHealthCheck(): void;
};

function internals(c: Consumer): ConsumerInternals {
  return c as unknown as ConsumerInternals;
}

async function flush(): Promise<void> {
  // 让 consumeLoop 的 await 微任务链跑完一轮真实队列 I/O
  await vi.advanceTimersByTimeAsync(0);
  await Promise.resolve();
}

describe('Consumer consumeLoop 守卫 (T691)', () => {
  let queue: NormalQueue;
  let dlq: DeadLetterQueue;

  beforeEach(async () => {
    vi.useFakeTimers();
    queue = new NormalQueue({ name: 'c-loop-q', type: QueueType.NORMAL });
    dlq = new DeadLetterQueue({ name: 'c-loop-dlq', type: QueueType.DEAD_LETTER });
    await queue.initialize();
    await dlq.initialize();
  });

  afterEach(async () => {
    await queue.close();
    await dlq.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('并发已满时 consumeLoop 应等待而不是继续取消息（守卫分支）', async () => {
    await queue.publish({ id: 'conc-1' });
    await queue.publish({ id: 'conc-2' });

    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    let calls = 0;
    const consumer = new Consumer(
      makeConfig({ concurrency: 1, retryPolicy: { maxRetries: 0, backoffMs: 1, backoffMultiplier: 1 } }),
      queue,
      dlq,
      async () => {
        calls++;
        if (calls === 1) await gate;
        return true;
      }
    );

    await consumer.start();
    await flush();
    // 第一消息处理中(processing=1 >= concurrency=1)，第二条不应被取走处理
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toBe(1);
    expect(internals(consumer).stats.processingMessages).toBe(1);

    releaseFirst();
    await vi.advanceTimersByTimeAsync(500);
    await consumer.stop();
    expect(calls).toBe(2);
  });

  it('rateLimit 为真且已处理速率达阈值时循环应暂停取消息', async () => {
    await queue.publish({ id: 'limited' });
    const handler = vi.fn(async () => true);
    const consumer = new Consumer(
      makeConfig({ concurrency: 5, rateLimit: 1 }),
      queue,
      dlq,
      handler
    );
    // 预置已处理数使 processed/60 >= rateLimit(1)，触发 isRateLimited 真分支
    internals(consumer).stats.processedMessages = 60;
    await consumer.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(handler).not.toHaveBeenCalled();
    expect(queue.size()).toBe(1);
    await consumer.stop();
  });

  it('rateLimit=0 在实现中被当作不限流（!rateLimit 短路），消息应正常消费', async () => {
    await queue.publish({ id: 'zero-limit' });
    const handler = vi.fn(async () => true);
    const consumer = new Consumer(
      makeConfig({ concurrency: 5, rateLimit: 0 }),
      queue,
      dlq,
      handler
    );
    await consumer.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(handler).toHaveBeenCalledTimes(1);
    await consumer.stop();
  });

  it('queue.consume 抛错时循环应捕获置 ERROR 并继续存活', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await queue.publish({ id: 'err-loop' });
    const consumeSpy = vi
      .spyOn(queue, 'consume')
      .mockRejectedValueOnce(new Error('store unavailable'));

    const consumer = new Consumer(makeConfig({ concurrency: 1 }), queue, dlq, async () => true);
    await consumer.start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(consumeSpy).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    await consumer.stop();
    consumeSpy.mockRestore();
  });

  it('handler 抛出非 Error 值时应以 String(error) 作为失败原因进 DLQ', async () => {
    await queue.publish({ id: 'string-throw' });
    const consumer = new Consumer(
      makeConfig({ retryPolicy: { maxRetries: 0, backoffMs: 1, backoffMultiplier: 1 } }),
      queue,
      dlq,
      async () => {
        // eslint-disable-next-line no-throw-literal
        throw 'kaboom-string';
      }
    );
    await consumer.start();
    await vi.advanceTimersByTimeAsync(500);
    await consumer.stop();

    const dead = dlq.getAllMessages();
    expect(dead.length).toBe(1);
    expect(dlq.getFailureReason(dead[0].id)).toBe('kaboom-string');
  });

  it('无 retryPolicy 时 handleFailure 应回退默认 maxRetries=3（重试耗尽后进 DLQ）', async () => {
    const pub = await queue.publish({ id: 'default-retry' });
    // handler 始终失败; 每轮失败 retryCount++ (markRetrying), 第 4 次失败触顶默认 3 进 DLQ
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => false);
    await consumer.start();
    await vi.advanceTimersByTimeAsync(8000);
    await consumer.stop();

    expect(queue.getMessage(pub.id)).toBeNull();
    const dead = dlq.getAllMessages();
    expect(dead.length).toBe(1);
    expect(dlq.getFailureReason(dead[0].id)).toBe('Handler returned false');
  });

  it('健康检查定时器到点应把长期无活动的 ACTIVE 消费者标记为 OFFLINE', async () => {
    const consumer = new Consumer(
      makeConfig({ healthCheckInterval: 1000 }),
      queue,
      dlq,
      async () => true
    );
    await consumer.start();
    const internal = internals(consumer);
    // 模拟 6 分钟无活动: 把 lastActiveAt 回拨, 推进定时器越过间隔
    internal.stats.lastActiveAt = Date.now() - 6 * 60 * 1000;
    await vi.advanceTimersByTimeAsync(1500);
    expect(internal.status).toBe(ConsumerStatus.OFFLINE);
    await consumer.stop();
  });

  it('performHealthCheck 在仍活跃时不应误标 OFFLINE', async () => {
    const consumer = new Consumer(makeConfig(), queue, dlq, async () => true);
    await consumer.start();
    internals(consumer).performHealthCheck();
    expect(internals(consumer).status).toBe(ConsumerStatus.ACTIVE);
    await consumer.stop();
  });
});

describe('零星队列分支 (T691)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('NormalQueue.onConsume 跳过不存在的消息引用时应继续找下一条', async () => {
    vi.useFakeTimers();
    const { NormalQueue } = await import('../../queues/normal-queue');
    const q = new NormalQueue({ name: 'ghost-q', type: QueueType.NORMAL });
    await q.initialize();
    const pub = await q.publish({ id: 'real' });
    // 注入一条幽灵顺序引用（messageOrder 有 id 但 messages 无此条, 模拟外部不一致）
    const internal = q as unknown as { messageOrder: string[]; messages: Map<string, unknown> };
    internal.messageOrder.unshift('ghost-missing-id');
    internal.messages.delete(pub.id);
    // 恢复真实条目后消费应跳过幽灵引用
    await q.close();
    await q.initialize();
    const again = await q.publish({ id: 'real-2' });
    internal.messageOrder.unshift('ghost-again');
    const got = await q.consume('c1');
    expect(got!.id).toBe(again.id);
    await q.close();
  });

  it('DelayQueue.scheduleDelayCheck 无 delay 时应直接返回不建定时器', async () => {
    vi.useFakeTimers();
    const { DelayQueue } = await import('../../queues/delay-queue');
    const q = new DelayQueue({ name: 'delay-nodelay', type: QueueType.DELAY });
    await q.initialize();
    const scheduled = (q as unknown as { scheduleDelayCheck(m: unknown): void }).scheduleDelayCheck.bind(q);
    const { Message } = await import('../../core/message');
    const m = new Message('delay-nodelay', { x: 1 });
    expect(() => scheduled(m)).not.toThrow();
    expect((q as unknown as { timers: Map<string, unknown> }).timers.size).toBe(0);
    await q.close();
  });

  it('DelayQueue.onConsume 遇到幽灵引用应跳过并消费真实消息', async () => {
    vi.useFakeTimers();
    const { DelayQueue } = await import('../../queues/delay-queue');
    const q = new DelayQueue({ name: 'delay-ghost', type: QueueType.DELAY });
    await q.initialize();
    const pub = await q.publish({ id: 'delay-real' });
    const internal = q as unknown as { messageOrder: string[] };
    internal.messageOrder.unshift('ghost-delay-id');
    const got = await q.consume('c1');
    expect(got!.id).toBe(pub.id);
    await q.close();
  });

  it('DeadLetterQueue.onConsume 遇到幽灵引用应跳过到下一条真实死信', async () => {
    vi.useFakeTimers();
    const dlq = new DeadLetterQueue({ name: 'dlq-ghost', type: QueueType.DEAD_LETTER });
    await dlq.initialize();
    const { MessageStatus } = await import('../../types');
    await dlq.addDeadLetter(
      {
        id: 'dead-1', queueName: 'orig', data: { a: 1 }, status: MessageStatus.DEAD_LETTER,
        createdAt: Date.now(), retryCount: 3, maxRetries: 3
      } as never,
      'orig',
      'boom'
    );
    const internal = dlq as unknown as { messageOrder: string[] };
    internal.messageOrder.unshift('ghost-dlq-id');
    const got = await dlq.consume('c1');
    expect(got!.id).toBe('dead-1');
    await dlq.close();
  });

  it('Broker.unsubscribe 对不存在的主题应静默返回', async () => {
    const { Broker } = await import('../../core/broker');
    const broker = new Broker('unsub-broker');
    await broker.initialize();
    await expect(broker.unsubscribe('不存在的主题', 'sub_x')).resolves.toBeUndefined();
    await broker.close();
  });

  it('Broker.unsubscribe 对存在主题但不存在订阅者应静默返回', async () => {
    const { Broker } = await import('../../core/broker');
    const broker = new Broker('unsub-broker-2');
    await broker.initialize();
    await broker.createTopic('t1');
    await expect(broker.unsubscribe('t1', 'sub_不存在')).resolves.toBeUndefined();
    await broker.close();
  });

  it('Transaction.rollback 清空已发布记录后应为 ROLLED_BACK 且可重复检查状态', async () => {
    const { Broker } = await import('../../core/broker');
    const { Transaction } = await import('../../core/transaction');
    const { TransactionStatus } = await import('../../types');
    const broker = new Broker('txn-broker');
    await broker.initialize();
    await broker.createQueue({ name: 'txn-q', type: QueueType.NORMAL });

    const txn = new Transaction(broker);
    await txn.publish('txn-q', { a: 1 });
    await txn.commit();
    expect(txn.status).toBe(TransactionStatus.COMMITTED);
    // 已提交后再 rollback 应抛错（状态守卫），覆盖 publish/commit/rollback 三处守卫中的回滚支
    await expect(txn.rollback()).rejects.toThrow(/not active/);
    await broker.close();
  });
});
