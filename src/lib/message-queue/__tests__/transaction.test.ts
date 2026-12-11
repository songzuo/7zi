/**
 * Transaction Tests - 事务类测试
 * 覆盖 core/transaction.ts 的暂存、提交、回滚与状态机
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Transaction } from '../core/transaction';
import { Broker } from '../core/broker';
import { TransactionStatus, QueueType, type IMessage } from '../types';

function makeMessage(id: string, queueName: string, data: unknown): IMessage {
  return {
    id,
    queueName,
    data,
    status: 'pending' as IMessage['status'],
    createdAt: Date.now(),
    retryCount: 0,
    maxRetries: 3
  };
}

describe('Transaction', () => {
  let broker: Broker;
  let txn: Transaction;

  beforeEach(async () => {
    broker = new Broker('txn-broker', 'Txn Broker');
    await broker.initialize();
    await broker.createQueue({ name: 'orders', type: QueueType.NORMAL });
    txn = new Transaction(broker);
  });

  describe('constructor', () => {
    it('should generate a unique transaction id', () => {
      expect(txn.id).toMatch(/^txn_/);
      const other = new Transaction(broker);
      expect(other.id).not.toBe(txn.id);
    });

    it('should start in ACTIVE status with a start timestamp', () => {
      expect(txn.status).toBe(TransactionStatus.ACTIVE);
      expect(txn.startedAt).toBeGreaterThan(0);
    });
  });

  describe('publish', () => {
    it('should stage messages without publishing them immediately', async () => {
      await txn.publish('orders', { id: 1 });

      expect(txn.getInfo().pendingMessages).toBe(1);
      expect(broker.getQueue('orders')!.size()).toBe(0);
    });

    it('should stage multiple messages in order', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.publish('orders', { id: 2 }, { priority: 8 });

      expect(txn.getInfo().pendingMessages).toBe(2);
    });

    it('should reject publishing when the transaction is not active', async () => {
      await txn.commit();

      await expect(txn.publish('orders', { id: 3 })).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.COMMITTED}`
      );
    });
  });

  describe('commit', () => {
    it('should publish all staged messages to the broker', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.publish('orders', { id: 2 });

      await txn.commit();

      const queue = broker.getQueue('orders')!;
      expect(queue.size()).toBe(2);
      expect(queue.getAllMessages().map(m => m.data)).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it('should transition to COMMITTED and clear pending messages', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.commit();

      expect(txn.status).toBe(TransactionStatus.COMMITTED);
      expect(txn.getInfo().pendingMessages).toBe(0);
      expect(txn.getInfo().publishedMessages).toBe(1);
    });

    it('should be a no-op when there is nothing staged', async () => {
      await txn.commit();

      expect(txn.status).toBe(TransactionStatus.COMMITTED);
      expect(txn.getInfo().publishedMessages).toBe(0);
    });

    it('should roll back and rethrow when publishing fails', async () => {
      await txn.publish('missing-queue', { id: 1 });

      await expect(txn.commit()).rejects.toThrow('Queue not found: missing-queue');
      expect(txn.status).toBe(TransactionStatus.ROLLED_BACK);
    });

    it('should reject committing an already committed transaction', async () => {
      await txn.commit();

      await expect(txn.commit()).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.COMMITTED}`
      );
    });
  });

  describe('rollback', () => {
    it('should discard staged messages', async () => {
      await txn.publish('orders', { id: 1 });
      await txn.rollback();

      expect(txn.status).toBe(TransactionStatus.ROLLED_BACK);
      expect(txn.getInfo().pendingMessages).toBe(0);
      expect(broker.getQueue('orders')!.size()).toBe(0);
    });

    it('should reject rolling back a non active transaction', async () => {
      await txn.rollback();

      await expect(txn.rollback()).rejects.toThrow(
        `Transaction is not active: ${TransactionStatus.ROLLED_BACK}`
      );
    });
  });

  describe('getInfo', () => {
    it('should expose id, status, counters and start time', async () => {
      await txn.publish('orders', { id: 1 });

      const info = txn.getInfo();
      expect(info.id).toBe(txn.id);
      expect(info.status).toBe(TransactionStatus.ACTIVE);
      expect(info.startedAt).toBe(txn.startedAt);
      expect(info.pendingMessages).toBe(1);
      expect(info.publishedMessages).toBe(0);
    });
  });
});
