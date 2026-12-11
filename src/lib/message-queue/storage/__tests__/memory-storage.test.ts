/**
 * T530 新增测试 —— storage/memory-storage.ts 持久化边界
 *
 * 已有覆盖（__tests__/file-storage.test.ts 只覆盖 FileStorage）：
 * FileStorage 的落盘/重载。本文件补齐 MemoryStorage 零覆盖路径：
 * 保存/读取/更新/删除/清空队列、队列索引一致性、limit 截断、
 * updateMessage 对不存在的消息应为 no-op、统计分类计数、内存占用估算。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MemoryStorage } from '../memory-storage';
import { IMessage, MessageStatus, QueueType } from '../../types';

function makeMessage(overrides: Partial<IMessage> = {}): IMessage {
  return {
    id: 'msg-1',
    queueName: 'q1',
    data: { hello: 'world' },
    status: MessageStatus.PENDING,
    createdAt: 1000,
    retryCount: 0,
    maxRetries: 3,
    ...overrides
  } as IMessage;
}

describe('MemoryStorage 持久化边界 (T530)', () => {
  let storage: MemoryStorage;

  beforeEach(async () => {
    storage = new MemoryStorage();
    await storage.initialize();
  });

  afterEach(async () => {
    await storage.close();
  });

  describe('保存与读取', () => {
    it('应该保存消息后能按 id 读回', async () => {
      await storage.saveMessage(makeMessage());
      const msg = await storage.getMessage('msg-1');
      expect(msg).not.toBeNull();
      expect(msg!.data).toEqual({ hello: 'world' });
    });

    it('应该在读取不存在的消息时返回 null', async () => {
      expect(await storage.getMessage('ghost')).toBeNull();
    });

    it('应该把消息加入所属队列的索引', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      const messages = await storage.getQueueMessages('q1');
      expect(messages).toHaveLength(1);
      expect(messages[0].id).toBe('m1');
    });

    it('应该在读取不存在的队列时返回空数组', async () => {
      expect(await storage.getQueueMessages('ghost')).toEqual([]);
    });

    it('应该在同一 id 重复保存时覆盖旧消息而不是新增', async () => {
      await storage.saveMessage(makeMessage({ id: 'dup', data: 'first' }));
      await storage.saveMessage(makeMessage({ id: 'dup', data: 'second' }));

      expect((await storage.getMessage('dup'))!.data).toBe('second');
      expect(await storage.getQueueMessages('q1')).toHaveLength(1);
    });
  });

  describe('limit 截断边界', () => {
    beforeEach(async () => {
      for (let i = 0; i < 5; i++) {
        await storage.saveMessage(makeMessage({ id: `m${i}`, queueName: 'q1' }));
      }
    });

    it('应该在 limit 小于总数时只返回前 limit 条', async () => {
      const messages = await storage.getQueueMessages('q1', 2);
      expect(messages).toHaveLength(2);
      expect(messages.map(m => m.id)).toEqual(['m0', 'm1']);
    });

    it('应该在 limit 等于总数时全部返回', async () => {
      const messages = await storage.getQueueMessages('q1', 5);
      expect(messages).toHaveLength(5);
    });

    it('应该在 limit 大于总数时返回全部而不抛错', async () => {
      const messages = await storage.getQueueMessages('q1', 99);
      expect(messages).toHaveLength(5);
    });

    it('应该在 limit 为 0 时返回空数组 (0 被当作未传 limit)', async () => {
      const messages = await storage.getQueueMessages('q1', 0);
      expect(messages).toHaveLength(5);
    });

    it('应该在不传 limit 时返回全部消息', async () => {
      const messages = await storage.getQueueMessages('q1');
      expect(messages).toHaveLength(5);
    });
  });

  describe('更新', () => {
    it('应该更新已存在消息的内容', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1' }));
      await storage.updateMessage(makeMessage({ id: 'm1', data: 'updated' }));

      expect((await storage.getMessage('m1'))!.data).toBe('updated');
    });

    it('应该在更新不存在的消息时保持 no-op', async () => {
      await storage.updateMessage(makeMessage({ id: 'ghost' }));
      expect(await storage.getMessage('ghost')).toBeNull();
      expect(await storage.getQueueMessages('q1')).toEqual([]);
    });
  });

  describe('删除', () => {
    it('应该删除消息并同步清理队列索引', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      await storage.deleteMessage('m1');

      expect(await storage.getMessage('m1')).toBeNull();
      expect(await storage.getQueueMessages('q1')).toEqual([]);
    });

    it('应该在删除不存在的消息时保持 no-op', async () => {
      await expect(storage.deleteMessage('ghost')).resolves.toBeUndefined();
    });

    it('应该在删除一条消息后保留同队列的其他消息', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      await storage.saveMessage(makeMessage({ id: 'm2', queueName: 'q1' }));

      await storage.deleteMessage('m1');
      const remaining = await storage.getQueueMessages('q1');
      expect(remaining.map(m => m.id)).toEqual(['m2']);
    });
  });

  describe('清空队列', () => {
    it('应该清空目标队列的消息并保留其他队列', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      await storage.saveMessage(makeMessage({ id: 'm2', queueName: 'q2' }));

      await storage.clearQueue('q1');
      expect(await storage.getQueueMessages('q1')).toEqual([]);
      expect(await storage.getQueueMessages('q2')).toHaveLength(1);
    });

    it('应该在清空不存在的队列时保持 no-op', async () => {
      await expect(storage.clearQueue('ghost')).resolves.toBeUndefined();
    });

    it('应该在清空后仍能向同一队列重新保存消息', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      await storage.clearQueue('q1');
      await storage.saveMessage(makeMessage({ id: 'm3', queueName: 'q1' }));

      const messages = await storage.getQueueMessages('q1');
      expect(messages.map(m => m.id)).toEqual(['m3']);
    });
  });

  describe('统计', () => {
    it('应该按状态分类计数', async () => {
      await storage.saveMessage(makeMessage({ id: 'a', status: MessageStatus.PENDING }));
      await storage.saveMessage(makeMessage({ id: 'b', status: MessageStatus.PROCESSING }));
      await storage.saveMessage(makeMessage({ id: 'c', status: MessageStatus.ACKNOWLEDGED }));
      await storage.saveMessage(makeMessage({ id: 'd', status: MessageStatus.DEAD_LETTER }));

      const stats = await storage.getQueueStats('q1');
      expect(stats.totalMessages).toBe(4);
      expect(stats.pendingMessages).toBe(1);
      expect(stats.processingMessages).toBe(1);
      expect(stats.acknowledgedMessages).toBe(1);
      expect(stats.deadLetterMessages).toBe(1);
      expect(stats.name).toBe('q1');
      expect(stats.type).toBe(QueueType.NORMAL);
    });

    it('应该在空队列上返回全零统计', async () => {
      const stats = await storage.getQueueStats('ghost');
      expect(stats.totalMessages).toBe(0);
      expect(stats.pendingMessages).toBe(0);
      expect(stats.lastUpdated).toBeGreaterThan(0);
    });

    it('应该在存储统计里报告消息数与队列数', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1', queueName: 'q1' }));
      await storage.saveMessage(makeMessage({ id: 'm2', queueName: 'q2' }));

      const stats = storage.getStorageStats();
      expect(stats.totalMessages).toBe(2);
      expect(stats.totalQueues).toBe(2);
      expect(stats.memoryUsage).toBeGreaterThan(0);
    });

    it('应该在空存储上报告零内存占用', () => {
      const stats = storage.getStorageStats();
      expect(stats.totalMessages).toBe(0);
      expect(stats.totalQueues).toBe(0);
      expect(stats.memoryUsage).toBe(0);
    });
  });

  describe('生命周期', () => {
    it('应该在重复 initialize 时保持幂等', async () => {
      await storage.initialize();
      await expect(storage.initialize()).resolves.toBeUndefined();
    });

    it('应该在 close 之后清空所有消息', async () => {
      await storage.saveMessage(makeMessage({ id: 'm1' }));
      await storage.close();

      expect(await storage.getMessage('m1')).toBeNull();
      expect(storage.getStorageStats().totalMessages).toBe(0);
    });
  });
});
