/**
 * T691 —— Transaction 边界补齐
 *
 * 既有 __tests__/transaction.test.ts 已覆盖 happy-path 与单点失败。
 * 本文件补：多条中途失败时的部分发布保留语义（实现逐条 publish，失败即
 * 停、已发计数保留）、失败后 pending 不清零、commit 后 rollback 拒绝、
 * rollback 后 commit 拒绝、经队列验证选项透传（priority/ttl/maxRetries/
 * metadata 原样落到消息）、startedAt 单调性、getInfo 在各状态下的计数。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Transaction } from '../transaction';
import { Broker } from '../broker';
import { TransactionStatus, QueueType, MessageStatus } from '../../types';

describe('T691 Transaction 边界', () => {
  let broker: Broker;
  let txn: Transaction;

  beforeEach(async () => {
    broker = new Broker('t691-txn-broker', 'T691 Txn Broker');
    await broker.initialize();
    await broker.createQueue({ name: 'orders', type: QueueType.NORMAL });
    await broker.createQueue({ name: 'audit', type: QueueType.NORMAL });
    txn = new Transaction(broker);
  });

  afterEach(async () => {
    await broker.close();
  });

  describe('多队列与跨队列暂存', () => {
    it('同一事务向两个队列暂存并在提交后分别落盘', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.publish('audit', { id: 2 });
      await txn.commit();

      expect(broker.getQueue('orders')!.size()).toBe(1);
      expect(broker.getQueue('audit')!.size()).toBe(1);
      expect(broker.getQueue('orders')!.getAllMessages()[0].data).toEqual({ id: 1 });
      expect(broker.getQueue('audit')!.getAllMessages()[0].data).toEqual({ id: 2 });
    });

    it('暂存后在 commit 前两个队列均为零', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.publish('audit', { id: 2 });
      expect(broker.getQueue('orders')!.size()).toBe(0);
      expect(broker.getQueue('audit')!.size()).toBe(0);
      expect(txn.getInfo().pendingMessages).toBe(2);
    });
  });

  describe('选项透传到队列消息', () => {
    it('提交时透传 priority 与 maxRetries', async () => {
      await txn.publish('orders', 'x', { priority: 9, maxRetries: 5 });
      await txn.commit();
      const m = broker.getQueue('orders')!.getAllMessages()[0];
      expect(m.priority).toBe(9);
      expect(m.maxRetries).toBe(5);
    });

    it('提交时透传 ttl 生成 expiresAt 且晚于 createdAt', async () => {
      await txn.publish('orders', 'x', { ttl: 60_000 });
      await txn.commit();
      const m = broker.getQueue('orders')!.getAllMessages()[0];
      expect(m.expiresAt).toBeDefined();
      expect(m.expiresAt!).toBeGreaterThan(m.createdAt);
    });

    it('未传选项时消息使用缺省 maxRetries=3 且状态 PENDING', async () => {
      await txn.publish('orders', 'x');
      await txn.commit();
      const m = broker.getQueue('orders')!.getAllMessages()[0];
      expect(m.maxRetries).toBe(3);
      expect(m.status).toBe(MessageStatus.PENDING);
    });

    it('透传 metadata 到落盘消息', async () => {
      await txn.publish('orders', 'x', { metadata: { traceId: 't-1' } });
      await txn.commit();
      const m = broker.getQueue('orders')!.getAllMessages()[0];
      expect(m.metadata).toEqual({ traceId: 't-1' });
    });
  });

  describe('提交中途失败的部分发布语义', () => {
    it('第一条成功第二条失败时已发布计数保留且状态 ROLLED_BACK', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.publish('missing-q', { id: 2 });

      await expect(txn.commit()).rejects.toThrow('Queue not found: missing-q');

      expect(txn.status).toBe(TransactionStatus.ROLLED_BACK);
      // 实现逐条 await publish：第一条已真实落盘，不回滚已发消息
      expect(broker.getQueue('orders')!.size()).toBe(1);
      expect(txn.getInfo().publishedMessages).toBe(1);
      // 失败路径不清空 pendingMessages（仅成功路径清空）
      expect(txn.getInfo().pendingMessages).toBe(2);
    });

    it('失败的 commit 之后不能再 rollback', async () => {
      await txn.publish('missing-q', 1);
      await expect(txn.commit()).rejects.toThrow();
      await expect(txn.rollback()).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`,
      );
    });

    it('失败的 commit 之后不能再 publish', async () => {
      await txn.publish('missing-q', 1);
      await expect(txn.commit()).rejects.toThrow();
      await expect(txn.publish('orders', 2)).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`,
      );
    });
  });

  describe('状态机终态互斥', () => {
    it('commit 成功后 rollback 被拒绝', async () => {
      await txn.publish('orders', 1);
      await txn.commit();
      await expect(txn.rollback()).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.COMMITTED}`,
      );
    });

    it('rollback 后 commit 被拒绝', async () => {
      await txn.publish('orders', 1);
      await txn.rollback();
      await expect(txn.commit()).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`,
      );
    });

    it('rollback 后 publish 被拒绝', async () => {
      await txn.rollback();
      await expect(txn.publish('orders', 1)).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`,
      );
    });

    it('空事务 rollback 合法置为 ROLLED_BACK 且无副作用', async () => {
      await txn.rollback();
      expect(txn.status).toBe(TransactionStatus.ROLLED_BACK);
      expect(broker.getQueue('orders')!.size()).toBe(0);
      tieInfo(txn);
    });

    it('空事务 commit 合法置为 COMMITTED', async () => {
      await txn.commit();
      expect(txn.status).toBe(TransactionStatus.COMMITTED);
      expect(txn.getInfo()).toMatchObject({
        pendingMessages: 0,
        publishedMessages: 0,
      });
    });
  });

  describe('getInfo 与标识', () => {
    it('连续构造的事务 startedAt 单调不减', () => {
      const a = new Transaction(broker);
      const b = new Transaction(broker);
      expect(b.startedAt).toBeGreaterThanOrEqual(a.startedAt);
      expect(a.startedAt).toBeLessThanOrEqual(Date.now());
    });

    it('事务 id 含 txn_ 前缀且不含空格', () => {
      expect(txn.id).toMatch(/^txn_/);
      expect(txn.id).not.toContain(' ');
    });

    it('暂存后 getInfo 计数随暂存增加', async () => {
      expect(txn.getInfo().pendingMessages).toBe(0);
      await txn.publish('orders', 1);
      await txn.publish('orders', 2);
      await txn.publish('audit', 3);
      expect(txn.getInfo().pendingMessages).toBe(3);
      expect(txn.getInfo().publishedMessages).toBe(0);
      expect(txn.getInfo().status).toBe(TransactionStatus.ACTIVE);
    });

    it('rollback 后 pending 与 published 计数均为零', async () => {
      await txn.publish('orders', 1);
      await txn.publish('orders', 2);
      await txn.rollback();
      expect(txn.getInfo().pendingMessages).toBe(0);
      expect(txn.getInfo().publishedMessages).toBe(0);
    });
  });
});

function tieInfo(t: Transaction): void {
  // 帮助函数仅为可读性：断言空回滚的 getInfo 形状
  expect(t.getInfo().pendingMessages).toBe(0);
  expect(t.getInfo().publishedMessages).toBe(0);
}
