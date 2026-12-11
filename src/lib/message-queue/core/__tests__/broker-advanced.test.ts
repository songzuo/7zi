/**
 * T535 新增测试 —— core/broker.ts 高级语义 + core/transaction.ts 原子性
 *
 * 已有覆盖：
 *  - core/__tests__/broker-routing.test.ts：队列/主题/消费者组路由与错误分支
 *  - __tests__/transaction.test.ts（既有，只读）：事务基本状态机
 *
 * 本文件补齐零覆盖路径：
 *  - Broker.close 的资源释放与重复 close、close 后队列不可用
 *  - Broker 主题发布的并发广播、订阅者 handler 返回 false 的语义
 *  - Broker 内置死信队列在 reject 后的可消费性
 *  - Transaction 的原子性：提交失败时状态为 ROLLED_BACK、部分发布不残留
 *  - Transaction 的 getInfo 计数器随状态迁移
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Broker } from '../broker';
import { Transaction } from '../transaction';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';
import { QueueType, MessageStatus, TransactionStatus } from '../../types';

describe('Broker 高级语义 (T535)', () => {
  let broker: Broker;

  beforeEach(async () => {
    broker = new Broker('t535-broker', 'T535 Broker');
    await broker.initialize();
  });

  afterEach(async () => {
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('关闭与资源释放', () => {
    it('应该在 close 之后释放所有队列的消息', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      await broker.publish('q1', 'x');
      expect(broker.getQueueStats('q1')!.totalMessages).toBe(1);

      await broker.close();

      // 队列实例仍登记在 broker 中，但其消息已全部释放
      expect(broker.getQueue('q1')!.size()).toBe(0);
      expect(broker.getQueue('q1')!.getAllMessages()).toEqual([]);
    });

    it('应该在 close 之后停止消费者组的运行', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      const group = await broker.createConsumerGroup('q1', { groupId: 'g1' });
      await group.addConsumer(async () => true);
      await group.start();
      expect(group.getStats().activeConsumers).toBe(1);

      await broker.close();

      // 组被 stop 后消费者状态应为 OFFLINE
      const stats = group.getStats();
      expect(stats.activeConsumers).toBe(0);
      expect(stats.consumers[0].status).toBe('offline');
    });

    it('应该在重复 close 时保持幂等不抛错', async () => {
      await broker.close();
      await expect(broker.close()).resolves.toBeUndefined();
    });

    it('应该在 close 之后可以重新 initialize 并继续使用', async () => {
      await broker.close();
      await broker.initialize();
      await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });
      await broker.publish('q2', 'again');
      expect(broker.getQueue('q2')!.size()).toBe(1);
    });
  });

  describe('主题广播', () => {
    it('应该把同一条消息投递给全部订阅者', async () => {
      await broker.createTopic('news');
      const received: string[] = [];

      await broker.subscribe('news', 's1', async (m) => {
        received.push(`s1:${m.data}`);
        return true;
      });
      await broker.subscribe('news', 's2', async (m) => {
        received.push(`s2:${m.data}`);
        return true;
      });

      await broker.publishToTopic('news', 'breaking');

      expect(received.sort()).toEqual(['s1:breaking', 's2:breaking']);
    });

    it('应该在订阅者 handler 返回 false 时不影响广播完成', async () => {
      await broker.createTopic('news');
      const seen: string[] = [];
      await broker.subscribe('news', 'nack', async () => false);
      await broker.subscribe('news', 'ack', async (m) => {
        seen.push(String(m.data));
        return true;
      });

      await expect(broker.publishToTopic('news', 'v')).resolves.toBeUndefined();
      expect(seen).toEqual(['v']);
    });

    it('应该在 topic 消息上使用 pending 状态与零重试', async () => {
      await broker.createTopic('news');
      let captured: { status: string; retryCount: number } | null = null;
      await broker.subscribe('news', 's', async (m) => {
        captured = { status: m.status, retryCount: m.retryCount };
        return true;
      });

      await broker.publishToTopic('news', 'x');

      expect(captured).not.toBeNull();
      expect(captured!.status).toBe(MessageStatus.PENDING);
      expect(captured!.retryCount).toBe(0);
    });

    it('应该在 topic 消息上把 queueName 设为主题名', async () => {
      await broker.createTopic('news');
      let qn = '';
      await broker.subscribe('news', 's', async (m) => {
        qn = m.queueName;
        return true;
      });

      await broker.publishToTopic('news', 'x');
      expect(qn).toBe('news');
    });

    it('应该在取消订阅后不再向该订阅者投递', async () => {
      await broker.createTopic('news');
      const calls: string[] = [];
      const id = await broker.subscribe('news', 's', async () => {
        calls.push('hit');
        return true;
      });

      await broker.unsubscribe('news', id);
      await broker.publishToTopic('news', 'x');

      expect(calls).toEqual([]);
    });
  });

  describe('内置死信队列', () => {
    it('应该在 reject(false) 后让死信消息仍可被消费', async () => {
      await broker.createQueue({ name: 'src', type: QueueType.NORMAL });
      const msg = await broker.publish('src', 'bad');

      await broker.reject('src', msg.id, false);

      const dlq = (broker as unknown as { deadLetterQueue: DeadLetterQueue }).deadLetterQueue;
      expect(dlq.size()).toBe(1);
      expect(dlq.getStats().deadLetterMessages).toBe(1);

      const consumed = await dlq.consume('manual-handler');
      expect(consumed).not.toBeNull();
      expect(consumed!.id).toBe(msg.id);
    });

    it('应该在 reject(true) 时不产生死信', async () => {
      await broker.createQueue({ name: 'src2', type: QueueType.NORMAL });
      const msg = await broker.publish('src2', 'bad');

      await broker.reject('src2', msg.id, true);

      const dlq = (broker as unknown as { deadLetterQueue: DeadLetterQueue }).deadLetterQueue;
      expect(dlq.size()).toBe(0);
      expect(broker.getQueue('src2')!.size()).toBe(1);
    });
  });
});

describe('Transaction 原子性 (T535)', () => {
  let broker: Broker;

  beforeEach(async () => {
    broker = new Broker('t535-txn', 'T535 Txn Broker');
    await broker.initialize();
    await broker.createQueue({ name: 'orders', type: QueueType.NORMAL });
  });

  afterEach(async () => {
    await broker.close();
    vi.restoreAllMocks();
  });

  it('应该在提交失败时把状态置为 ROLLED_BACK', async () => {
    const txn = new Transaction(broker);
    await txn.publish('missing-queue', { id: 1 });

    await expect(txn.commit()).rejects.toThrow('Queue not found: missing-queue');
    expect(txn.status).toBe(TransactionStatus.ROLLED_BACK);
  });

  it('应该在提交失败后拒绝继续 publish', async () => {
    const txn = new Transaction(broker);
    await txn.publish('missing', { id: 1 });
    await expect(txn.commit()).rejects.toThrow();

    await expect(txn.publish('orders', { id: 2 })).rejects.toThrow(
      `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`
    );
  });

  it('应该在回滚后拒绝再次 commit', async () => {
    const txn = new Transaction(broker);
    await txn.publish('orders', { id: 1 });
    await txn.rollback();

    await expect(txn.commit()).rejects.toThrow(
      `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`
    );
  });

  it('应该在回滚后不向队列写入任何消息', async () => {
    const txn = new Transaction(broker);
    await txn.publish('orders', { id: 1 });
    await txn.publish('orders', { id: 2 });
    await txn.rollback();

    expect(broker.getQueue('orders')!.size()).toBe(0);
    expect(txn.getInfo().pendingMessages).toBe(0);
    expect(txn.getInfo().publishedMessages).toBe(0);
  });

  it('应该在提交成功后清空待发布计数并记录已发布计数', async () => {
    const txn = new Transaction(broker);
    await txn.publish('orders', { id: 1 });
    await txn.publish('orders', { id: 2 });
    await txn.commit();

    const info = txn.getInfo();
    expect(info.status).toBe(TransactionStatus.COMMITTED);
    expect(info.pendingMessages).toBe(0);
    expect(info.publishedMessages).toBe(2);
  });

  it('应该在提交后保持消息顺序与写入顺序一致', async () => {
    const txn = new Transaction(broker);
    await txn.publish('orders', { n: 1 });
    await txn.publish('orders', { n: 2 });
    await txn.publish('orders', { n: 3 });
    await txn.commit();

    const queue = broker.getQueue('orders')!;
    expect(queue.getAllMessages().map(m => (m.data as { n: number }).n)).toEqual([1, 2, 3]);
  });

  it('应该在提交时透传消息选项（priority）', async () => {
    const txn = new Transaction(broker);
    await txn.publish('orders', { n: 1 }, { priority: 9, metadata: { src: 'txn' } });
    await txn.commit();

    const stored = broker.getQueue('orders')!.getAllMessages()[0];
    expect(stored.priority).toBe(9);
    expect(stored.metadata).toEqual({ src: 'txn' });
  });

  it('应该为两个事务生成不同的 id', () => {
    const t1 = new Transaction(broker);
    const t2 = new Transaction(broker);
    expect(t1.id).not.toBe(t2.id);
    expect(t1.id).toMatch(/^txn_/);
  });

  it('应该在 startedAt 上记录事务开始时间', () => {
    const txn = new Transaction(broker);
    expect(txn.startedAt).toBeGreaterThan(0);
    expect(txn.getInfo().startedAt).toBe(txn.startedAt);
  });
});
