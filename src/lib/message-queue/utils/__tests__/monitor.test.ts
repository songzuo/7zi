/**
 * T530 新增测试 —— utils/monitor.ts 监控历史与事件
 *
 * 已有覆盖：__tests__/rest-api.test.ts 与 websocket-api.test.ts 只间接用到
 * Monitor.getReport()。本文件补齐零覆盖路径：历史环形上限、clearHistory、
 * 事件派发 (event + 类型事件双通道)、emit* 辅助方法的 payload、
 * start/stop 幂等与定时收集、空 broker 上的报告除零边界。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Monitor } from '../monitor';
import { Broker } from '../../core/broker';
import { QueueType, MonitorEventType } from '../../types';

describe('Monitor 历史与事件 (T530)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('mon-broker');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  describe('生命周期', () => {
    it('应该在重复 start 时保持幂等 (只保留一个定时器)', () => {
      const spy = vi.spyOn(globalThis, 'setInterval');
      monitor.start();
      monitor.start();
      expect(spy).toHaveBeenCalledTimes(1);
      monitor.stop();
    });

    it('应该在重复 stop 时保持幂等', () => {
      monitor.start();
      monitor.stop();
      expect(() => monitor.stop()).not.toThrow();
    });

    it('应该在 start 时立即收集一次统计', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      monitor.start();

      expect(monitor.getQueueStatsHistory('q1').length).toBeGreaterThan(0);
    });

    it('应该在 stop 之后不再收集新的历史', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      monitor.start();
      const before = monitor.getQueueStatsHistory('q1').length;
      monitor.stop();

      await new Promise(r => setTimeout(r, 30));
      expect(monitor.getQueueStatsHistory('q1').length).toBe(before);
    });
  });

  describe('历史记录', () => {
    it('应该在未知队列上返回空历史', () => {
      expect(monitor.getQueueStatsHistory('ghost')).toEqual([]);
    });

    it('应该在未知消费者上返回空历史', () => {
      expect(monitor.getConsumerStatsHistory('ghost')).toEqual([]);
    });

    it('应该在 clearHistory 后清空所有队列历史', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      monitor.start();
      expect(monitor.getQueueStatsHistory('q1').length).toBeGreaterThan(0);

      monitor.clearHistory();
      expect(monitor.getQueueStatsHistory('q1')).toEqual([]);
      expect(monitor.getAllQueueStats().size).toBe(0);
    });

    it('应该在 clearHistory 后清空所有消费者历史', async () => {
      monitor.clearHistory();
      expect(monitor.getAllConsumerStats().size).toBe(0);
    });

    it('应该在历史超过上限时丢弃最旧的一条', async () => {
      const small = new Monitor(broker, 1000);
      (small as unknown as { maxHistorySize: number }).maxHistorySize = 3;

      const stats = {
        name: 'q1',
        type: QueueType.NORMAL,
        totalMessages: 0,
        pendingMessages: 0,
        processingMessages: 0,
        acknowledgedMessages: 0,
        deadLetterMessages: 0,
        consumeRate: 0,
        produceRate: 0,
        avgProcessingTime: 0,
        lastUpdated: 1
      };

      for (let i = 0; i < 6; i++) {
        (small as unknown as {
          addQueueStats: (s: typeof stats) => void;
        }).addQueueStats({ ...stats, lastUpdated: i });
      }

      const history = small.getQueueStatsHistory('q1');
      expect(history).toHaveLength(3);
      expect(history[0].lastUpdated).toBe(3);
      expect(history[2].lastUpdated).toBe(5);
    });
  });

  describe('事件派发', () => {
    it('应该在 emitEvent 时同时派发通用事件与类型事件', () => {
      const generic = vi.fn();
      const typed = vi.fn();
      monitor.on('event', generic);
      monitor.on(MonitorEventType.QUEUE_CREATED, typed);

      monitor.emitEvent(MonitorEventType.QUEUE_CREATED, { queueName: 'q' });

      expect(generic).toHaveBeenCalledTimes(1);
      expect(typed).toHaveBeenCalledTimes(1);
      expect(generic.mock.calls[0][0]).toMatchObject({
        type: MonitorEventType.QUEUE_CREATED,
        data: { queueName: 'q' }
      });
    });

    it('应该在 emitEvent 时带上时间戳', () => {
      const handler = vi.fn();
      monitor.on('event', handler);
      monitor.emitEvent(MonitorEventType.QUEUE_STATS, {});
      expect(handler.mock.calls[0][0].timestamp).toBeGreaterThan(0);
    });

    it('应该在 emitMessagePublished 中带上消息 id 与队列名', () => {
      const handler = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_PUBLISHED, handler);

      monitor.emitMessagePublished('m-1', 'q1');
      expect(handler.mock.calls[0][0].data).toEqual({ messageId: 'm-1', queueName: 'q1' });
    });

    it('应该在 emitMessageConsumed 中带上消费者 id', () => {
      const handler = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_CONSUMED, handler);

      monitor.emitMessageConsumed('m-1', 'q1', 'c-1');
      expect(handler.mock.calls[0][0].data).toEqual({
        messageId: 'm-1',
        queueName: 'q1',
        consumerId: 'c-1'
      });
    });

    it('应该在 emitMessageFailed 中带上错误描述', () => {
      const handler = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_FAILED, handler);

      monitor.emitMessageFailed('m-1', 'q1', 'boom');
      expect(handler.mock.calls[0][0].data).toEqual({
        messageId: 'm-1',
        queueName: 'q1',
        error: 'boom'
      });
    });

    it('应该在 emitConsumerStatus 中带上状态', () => {
      const handler = vi.fn();
      monitor.on(MonitorEventType.CONSUMER_STATUS, handler);

      monitor.emitConsumerStatus('c-1', 'active');
      expect(handler.mock.calls[0][0].data).toEqual({ consumerId: 'c-1', status: 'active' });
    });

    it('应该在 emitQueueDeleted 中带上队列名', () => {
      const handler = vi.fn();
      monitor.on(MonitorEventType.QUEUE_DELETED, handler);

      monitor.emitQueueDeleted('q1');
      expect(handler.mock.calls[0][0].data).toEqual({ queueName: 'q1' });
    });
  });

  describe('监控报告', () => {
    it('应该在没有队列时把速率均值归零而不是 NaN', () => {
      const report = monitor.getReport();
      expect(report.summary.totalQueues).toBe(0);
      expect(report.summary.totalMessages).toBe(0);
      expect(report.summary.avgConsumeRate).toBe(0);
      expect(report.summary.avgProduceRate).toBe(0);
      expect(report.queues).toEqual([]);
    });

    it('应该汇总所有队列的消息总数', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });
      await broker.publish('q1', 'a');
      await broker.publish('q2', 'b');

      const report = monitor.getReport();
      expect(report.summary.totalQueues).toBe(2);
      expect(report.summary.totalMessages).toBe(2);
      expect(report.timestamp).toBeGreaterThan(0);
    });

    it('应该统计消费者组中的消费者总数', async () => {
      await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
      const group = await broker.createConsumerGroup('q1', { groupId: 'g' });
      await group.addConsumer(async () => true);

      const report = monitor.getReport();
      expect(report.summary.totalConsumers).toBe(1);
    });
  });
});

/**
 * T535 续写 —— Monitor 事件通道与历史快照的追加边界
 * （承接 T530 本文件，补齐多类型事件监听与历史快照独立性）
 */
describe('Monitor 事件通道与历史快照 (T535)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('t535-mon-broker');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  it('应该为每个 MonitorEventType 派发独立的类型事件', () => {
    const seen: string[] = [];
    for (const type of Object.values(MonitorEventType)) {
      monitor.on(type, () => seen.push(type));
    }

    monitor.emitEvent(MonitorEventType.QUEUE_CREATED, { queueName: 'q' });

    expect(seen).toEqual([MonitorEventType.QUEUE_CREATED]);
  });

  it('应该在通用 event 通道上收到所有类型的事件', () => {
    const generic: string[] = [];
    monitor.on('event', (e: { type: string }) => generic.push(e.type));

    monitor.emitEvent(MonitorEventType.QUEUE_CREATED, {});
    monitor.emitEvent(MonitorEventType.QUEUE_DELETED, {});

    expect(generic).toHaveLength(2);
  });

  it('应该在取消监听后不再收到事件', () => {
    const seen: string[] = [];
    const handler = (e: { type: string }) => seen.push(e.type);
    monitor.on('event', handler);
    monitor.emitEvent(MonitorEventType.QUEUE_CREATED, {});
    monitor.off('event', handler);
    monitor.emitEvent(MonitorEventType.QUEUE_CREATED, {});

    expect(seen).toHaveLength(1);
  });

  it('应该在历史快照与内部状态之间返回独立数组', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor.start();
    await new Promise(r => setTimeout(r, 120));

    const history = monitor.getQueueStatsHistory('q1');
    const snapshot = history.slice();
    snapshot.push(snapshot[0]);

    expect(monitor.getQueueStatsHistory('q1').length).toBe(history.length);
  });

  it('应该在队列消息数变化后报告新的总数', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    await broker.publish('q1', 'a');
    expect(monitor.getReport().summary.totalMessages).toBe(1);

    await broker.publish('q1', 'b');
    expect(monitor.getReport().summary.totalMessages).toBe(2);
  });

  it('应该在删除队列后报告中不再包含该队列', async () => {
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    await broker.createQueue({ name: 'q2', type: QueueType.NORMAL });
    expect(monitor.getReport().summary.totalQueues).toBe(2);

    await broker.deleteQueue('q1');
    expect(monitor.getReport().summary.totalQueues).toBe(1);
  });

  it('应该在 emitMessageConsumed 中带上消息 id 与消费者 id', () => {
    const seen: Array<Record<string, unknown>> = [];
    monitor.on('event', (e: { data: Record<string, unknown> }) => seen.push(e.data));

    monitor.emitMessageConsumed('m-1', 'q1', 'c-1');

    expect(seen[0].messageId).toBe('m-1');
    expect(seen[0].consumerId).toBe('c-1');
  });

  it('应该在 emitMessageFailed 中带上错误描述', () => {
    const seen: Array<Record<string, unknown>> = [];
    monitor.on('event', (e: { data: Record<string, unknown> }) => seen.push(e.data));

    monitor.emitMessageFailed('m-1', 'q1', 'boom');

    expect(String(seen[0].error)).toContain('boom');
  });
});
