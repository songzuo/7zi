/**
 * File Storage Tests - 文件存储测试
 * 覆盖 storage/file-storage.ts 的持久化、索引、加载与统计
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { FileStorage } from '../storage/file-storage';
import { MessageStatus, QueueType, type IMessage } from '../types';

/** 等待异步写入队列落盘 (flushWriteQueue 为 protected) */
async function flush(storage: FileStorage): Promise<void> {
  await (storage as unknown as { flushWriteQueue(): Promise<void> }).flushWriteQueue();
}

function makeMessage(id: string, queueName: string, status = MessageStatus.PENDING): IMessage {
  return {
    id,
    queueName,
    data: { id },
    status,
    createdAt: Date.now(),
    retryCount: 0,
    maxRetries: 3
  };
}

describe('FileStorage', () => {
  let storage: FileStorage;
  let storagePath: string;

  beforeEach(async () => {
    storagePath = await fs.mkdtemp(path.join(os.tmpdir(), 'mq-file-storage-'));
    storage = new FileStorage(storagePath);
    await storage.initialize();
  });

  afterEach(async () => {
    await storage.close();
    await fs.rm(storagePath, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe('initialize', () => {
    it('should create the queues and messages directories', async () => {
      const queuesDir = path.join(storagePath, 'queues');
      const messagesDir = path.join(storagePath, 'messages');

      expect((await fs.stat(queuesDir)).isDirectory()).toBe(true);
      expect((await fs.stat(messagesDir)).isDirectory()).toBe(true);
    });

    it('should be idempotent', async () => {
      await expect(storage.initialize()).resolves.toBeUndefined();
    });

    it('should log and continue when existing data is corrupted', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      await fs.writeFile(path.join(storagePath, 'queues', 'broken.json'), '{not json', 'utf-8');

      const fresh = new FileStorage(storagePath);
      await expect(fresh.initialize()).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();

      await fresh.close();
    });
  });

  describe('saveMessage / getMessage', () => {
    it('should store a message and return it', async () => {
      const message = makeMessage('m1', 'orders');

      await storage.saveMessage(message);

      expect(await storage.getMessage('m1')).toEqual(message);
    });

    it('should return null for an unknown message id', async () => {
      expect(await storage.getMessage('nope')).toBeNull();
    });

    it('should persist the message to disk', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.close();

      const filePath = path.join(storagePath, 'messages', 'm1.json');
      const content = JSON.parse(await fs.readFile(filePath, 'utf-8'));
      expect(content.id).toBe('m1');
    });
  });

  describe('getQueueMessages', () => {
    it('should return the messages of a queue', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.saveMessage(makeMessage('m2', 'orders'));
      await storage.saveMessage(makeMessage('m3', 'other'));

      const messages = await storage.getQueueMessages('orders');

      expect(messages).toHaveLength(2);
      expect(messages.map(m => m.id)).toEqual(['m1', 'm2']);
    });

    it('should respect the limit parameter', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.saveMessage(makeMessage('m2', 'orders'));

      const messages = await storage.getQueueMessages('orders', 1);

      expect(messages).toHaveLength(1);
    });

    it('should return an empty array for an unknown queue', async () => {
      expect(await storage.getQueueMessages('nope')).toEqual([]);
    });
  });

  describe('updateMessage', () => {
    it('should update an existing message', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));

      await storage.updateMessage(makeMessage('m1', 'orders', MessageStatus.ACKNOWLEDGED));

      const stored = await storage.getMessage('m1');
      expect(stored!.status).toBe(MessageStatus.ACKNOWLEDGED);
    });

    it('should ignore updates for unknown messages', async () => {
      await storage.updateMessage(makeMessage('ghost', 'orders'));

      expect(await storage.getMessage('ghost')).toBeNull();
    });
  });

  describe('deleteMessage', () => {
    it('should remove the message from memory and disk', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));

      await storage.deleteMessage('m1');
      await flush(storage);

      expect(await storage.getMessage('m1')).toBeNull();
      const filePath = path.join(storagePath, 'messages', 'm1.json');
      await expect(fs.stat(filePath)).rejects.toThrow();
    });

    it('should remove the message id from the queue index', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));

      await storage.deleteMessage('m1');

      expect(await storage.getQueueMessages('orders')).toEqual([]);
    });

    it('should ignore deletion of an unknown message', async () => {
      await expect(storage.deleteMessage('nope')).resolves.toBeUndefined();
    });
  });

  describe('clearQueue', () => {
    it('should remove all messages of the queue', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.saveMessage(makeMessage('m2', 'orders'));
      await storage.saveMessage(makeMessage('m3', 'other'));

      await storage.clearQueue('orders');

      expect(await storage.getQueueMessages('orders')).toEqual([]);
      expect(await storage.getQueueMessages('other')).toHaveLength(1);
    });

    it('should ignore clearing an unknown queue', async () => {
      await expect(storage.clearQueue('nope')).resolves.toBeUndefined();
    });
  });

  describe('stats', () => {
    it('should report queue statistics by status', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders', MessageStatus.PENDING));
      await storage.saveMessage(makeMessage('m2', 'orders', MessageStatus.PROCESSING));
      await storage.saveMessage(makeMessage('m3', 'orders', MessageStatus.ACKNOWLEDGED));

      const stats = await storage.getQueueStats('orders');

      expect(stats.name).toBe('orders');
      expect(stats.type).toBe(QueueType.NORMAL);
      expect(stats.totalMessages).toBe(3);
      expect(stats.pendingMessages).toBe(1);
      expect(stats.processingMessages).toBe(1);
      expect(stats.acknowledgedMessages).toBe(1);
    });

    it('should report storage statistics', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.saveMessage(makeMessage('m2', 'other'));

      const stats = storage.getStorageStats();

      expect(stats.totalMessages).toBe(2);
      expect(stats.totalQueues).toBe(2);
      expect(stats.diskUsage).toBeGreaterThan(0);
    });
  });

  describe('persistence', () => {
    it('should reload previously stored messages on initialize', async () => {
      await storage.saveMessage(makeMessage('m1', 'orders'));
      await storage.close();

      const reloaded = new FileStorage(storagePath);
      await reloaded.initialize();

      expect(await reloaded.getMessage('m1')).not.toBeNull();
      expect(await reloaded.getQueueMessages('orders')).toHaveLength(1);

      await reloaded.close();
    });
  });
});
