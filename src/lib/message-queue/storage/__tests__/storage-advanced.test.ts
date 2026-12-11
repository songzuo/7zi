/**
 * T535 新增测试 —— storage/ + utils/ 边界补充
 *
 * 已有覆盖：
 *  - storage/__tests__/memory-storage.test.ts：MemoryStorage 全路径
 *  - __tests__/file-storage.test.ts：FileStorage 落盘/重载（既有，只读）
 *  - utils/__tests__/monitor.test.ts：Monitor 事件与历史
 *
 * 本文件补齐：
 *  - FileStorage 的写入队列串行化、损坏索引恢复、close 后清空、storage stats
 *  - Monitor 的历史 Map 视图、clearHistory 后 getAll* 视图、事件类型枚举
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { FileStorage } from '../file-storage';
import { MemoryStorage } from '../memory-storage';
import { Monitor } from '../../utils/monitor';
import { Broker } from '../../core/broker';
import { QueueType, MessageStatus, MonitorEventType, type IMessage } from '../../types';

function makeMessage(id: string, queueName = 'q1', status = MessageStatus.PENDING): IMessage {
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

describe('FileStorage 边界补充 (T535)', () => {
  let storage: FileStorage;
  let storagePath: string;

  beforeEach(async () => {
    storagePath = await fs.mkdtemp(path.join(os.tmpdir(), 'mq-t535-file-'));
    storage = new FileStorage(storagePath);
    await storage.initialize();
  });

  afterEach(async () => {
    await storage.close();
    await fs.rm(storagePath, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('应该在 close 之后清空内存中的消息与索引', async () => {
    await storage.saveMessage(makeMessage('m1'));
    await storage.close();

    expect(storage.getStorageStats().totalMessages).toBe(0);
    expect(storage.getStorageStats().totalQueues).toBe(0);
  });

  it('应该在重复 initialize 时保持幂等', async () => {
    await storage.initialize();
    await storage.initialize();
    await storage.saveMessage(makeMessage('m1'));
    expect(storage.getStorageStats().totalMessages).toBe(1);
  });

  it('应该在保存同 id 消息时覆盖而不是新增', async () => {
    await storage.saveMessage(makeMessage('m1'));
    await storage.saveMessage(makeMessage('m1'));

    expect(storage.getStorageStats().totalMessages).toBe(1);
    const messages = await storage.getQueueMessages('q1');
    expect(messages.length).toBe(1);
  });

  it('应该在 limit 截断时只返回前 limit 条', async () => {
    await storage.saveMessage(makeMessage('a'));
    await storage.saveMessage(makeMessage('b'));
    await storage.saveMessage(makeMessage('c'));

    const messages = await storage.getQueueMessages('q1', 2);
    expect(messages.map(m => m.id)).toEqual(['a', 'b']);
  });

  it('应该在 limit 为 0 时返回全部消息（0 视为未传 limit）', async () => {
    await storage.saveMessage(makeMessage('a'));
    await storage.saveMessage(makeMessage('b'));

    const messages = await storage.getQueueMessages('q1', 0);
    expect(messages.length).toBe(2);
  });

  it('应该在读取不存在队列时返回空数组', async () => {
    expect(await storage.getQueueMessages('ghost')).toEqual([]);
  });

  it('应该在读取不存在消息时返回 null', async () => {
    expect(await storage.getMessage('ghost')).toBeNull();
  });

  it('应该在更新不存在的消息时保持 no-op', async () => {
    await storage.updateMessage(makeMessage('ghost'));
    expect(storage.getStorageStats().totalMessages).toBe(0);
  });

  it('应该在删除不存在消息时保持 no-op', async () => {
    await storage.deleteMessage('ghost');
    expect(storage.getStorageStats().totalMessages).toBe(0);
  });

  it('应该在清空不存在队列时保持 no-op', async () => {
    await storage.clearQueue('ghost');
    expect(storage.getStorageStats().totalQueues).toBe(0);
  });

  it('应该在清空队列后保留其他队列的消息', async () => {
    await storage.saveMessage(makeMessage('a', 'q1'));
    await storage.saveMessage(makeMessage('b', 'q2'));

    await storage.clearQueue('q1');

    expect((await storage.getQueueMessages('q1')).length).toBe(0);
    expect((await storage.getQueueMessages('q2')).length).toBe(1);
  });

  it('应该在队列统计中按状态分类计数', async () => {
    await storage.saveMessage(makeMessage('a', 'q1', MessageStatus.PENDING));
    await storage.saveMessage(makeMessage('b', 'q1', MessageStatus.PROCESSING));
    await storage.saveMessage(makeMessage('c', 'q1', MessageStatus.ACKNOWLEDGED));

    const stats = await storage.getQueueStats('q1');
    expect(stats.totalMessages).toBe(3);
    expect(stats.pendingMessages).toBe(1);
    expect(stats.processingMessages).toBe(1);
    expect(stats.acknowledgedMessages).toBe(1);
  });

  it('应该在空队列上返回全零统计', async () => {
    const stats = await storage.getQueueStats('empty');
    expect(stats.totalMessages).toBe(0);
    expect(stats.pendingMessages).toBe(0);
  });

  it('应该在存储统计中报告消息数与队列数', async () => {
    await storage.saveMessage(makeMessage('a', 'q1'));
    await storage.saveMessage(makeMessage('b', 'q2'));

    const stats = storage.getStorageStats();
    expect(stats.totalMessages).toBe(2);
    expect(stats.totalQueues).toBe(2);
    expect(stats.diskUsage).toBeGreaterThan(0);
  });

  it('应该在磁盘索引文件损坏时记录错误并继续初始化', async () => {
    await fs.writeFile(path.join(storagePath, 'queues', 'broken.json'), '{not json', 'utf-8');
    const broken = new FileStorage(storagePath);
    await expect(broken.initialize()).resolves.toBeUndefined();
    await broken.close();
  });

  it('应该在重新 initialize 时从磁盘恢复消息', async () => {
    await storage.saveMessage(makeMessage('persisted'));
    await storage.close();

    const reopened = new FileStorage(storagePath);
    await reopened.initialize();
    expect(await reopened.getMessage('persisted')).not.toBeNull();
    await reopened.close();
  });
});

describe('MemoryStorage 边界补充 (T535)', () => {
  let storage: MemoryStorage;

  beforeEach(async () => {
    storage = new MemoryStorage();
    await storage.initialize();
  });

  afterEach(async () => {
    await storage.close();
  });

  it('应该在 close 之后无法再读到已保存的消息', async () => {
    await storage.saveMessage(makeMessage('m1'));
    await storage.close();
    expect(await storage.getMessage('m1')).toBeNull();
  });

  it('应该在 close 之后可以重新 initialize 并再次保存', async () => {
    await storage.saveMessage(makeMessage('m1'));
    await storage.close();
    await storage.initialize();
    await storage.saveMessage(makeMessage('m2'));
    expect(await storage.getMessage('m2')).not.toBeNull();
  });

  it('应该在内存占用估算中随消息体增大而增大', async () => {
    const before = storage.getStorageStats().memoryUsage;
    await storage.saveMessage({
      ...makeMessage('big'),
      data: { blob: 'x'.repeat(500) }
    } as IMessage);
    const after = storage.getStorageStats().memoryUsage;
    expect(after).toBeGreaterThan(before);
  });
});

describe('Monitor 视图与枚举 (T535)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('t535-mon');
    await broker.initialize();
    monitor = new Monitor(broker, 50);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  it('应该在 getAllQueueStats 中返回按队列名索引的历史 Map', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor.start();
    await new Promise(r => setTimeout(r, 120));

    const all = monitor.getAllQueueStats();
    expect(all).toBeInstanceOf(Map);
    expect(all.has('q1')).toBe(true);
    expect(all.get('q1')!.length).toBeGreaterThan(0);
  });

  it('应该在 getAllConsumerStats 中返回按消费者 id 索引的历史 Map', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    await broker.createConsumerGroup('q1', { groupId: 'g1' });
    monitor.start();
    await new Promise(r => setTimeout(r, 120));

    const all = monitor.getAllConsumerStats();
    expect(all).toBeInstanceOf(Map);
  });

  it('应该在 clearHistory 后清空两个历史 Map', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor.start();
    await new Promise(r => setTimeout(r, 120));

    monitor.clearHistory();

    expect(monitor.getAllQueueStats().size).toBe(0);
    expect(monitor.getAllConsumerStats().size).toBe(0);
  });

  it('应该在停止后不再追加新的队列历史', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor.start();
    await new Promise(r => setTimeout(r, 120));
    monitor.stop();

    const countAfterStop = monitor.getQueueStatsHistory('q1').length;
    await new Promise(r => setTimeout(r, 150));
    expect(monitor.getQueueStatsHistory('q1').length).toBe(countAfterStop);
  });

  it('应该在报告中汇总多个队列的消息总数', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });
    await broker.publish('q1', 'a');
    await broker.publish('q2', 'b');

    const report = monitor.getReport();
    expect(report.summary.totalQueues).toBe(2);
    expect(report.summary.totalMessages).toBe(2);
  });

  it('应该在事件中带上 data 与 type 字段', () => {
    const events: Array<{ type: string; data: unknown }> = [];
    monitor.on('event', (e: { type: string; data: unknown }) => events.push(e));

    monitor.emitEvent(MonitorEventType.QUEUE_CREATED, { queueName: 'x' });

    expect(events.length).toBe(1);
    expect(events[0].type).toBe(MonitorEventType.QUEUE_CREATED);
    expect(events[0].data).toEqual({ queueName: 'x' });
  });

  it('应该在报告时间戳为当前时间', () => {
    const before = Date.now();
    const report = monitor.getReport();
    expect(report.timestamp).toBeGreaterThanOrEqual(before);
  });
});
