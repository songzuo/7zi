/**
 * Monitor Tests - 监控系统测试
 * 覆盖 utils/monitor.ts 的事件发射、统计采集、历史记录与报告
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Monitor } from '../utils/monitor';
import { Broker } from '../core/broker';
import { MonitorEventType, QueueType } from '../types';

describe('Monitor', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('monitor-broker', 'Monitor Broker');
    await broker.initialize();
    await broker.createQueue({ name: 'q1', type: QueueType.NORMAL });
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.useRealTimers();
  });

  describe('emitEvent', () => {
    it('should emit a generic "event" with type, timestamp and data', () => {
      const spy = vi.fn();
      monitor.on('event', spy);

      monitor.emitEvent(MonitorEventType.QUEUE_CREATED, { name: 'q1' });

      expect(spy).toHaveBeenCalledTimes(1);
      const event = spy.mock.calls[0][0];
      expect(event.type).toBe(MonitorEventType.QUEUE_CREATED);
      expect(event.data).toEqual({ name: 'q1' });
      expect(event.timestamp).toBeGreaterThan(0);
    });

    it('should emit a type specific event as well', () => {
      const spy = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_PUBLISHED, spy);

      monitor.emitEvent(MonitorEventType.MESSAGE_PUBLISHED, { messageId: 'm1' });

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0].data).toEqual({ messageId: 'm1' });
    });
  });

  describe('domain event helpers', () => {
    it('should emit message published event with messageId and queueName', () => {
      const spy = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_PUBLISHED, spy);

      monitor.emitMessagePublished('msg-1', 'q1');

      expect(spy.mock.calls[0][0].data).toEqual({ messageId: 'msg-1', queueName: 'q1' });
    });

    it('should emit message consumed event with consumerId', () => {
      const spy = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_CONSUMED, spy);

      monitor.emitMessageConsumed('msg-1', 'q1', 'consumer-1');

      expect(spy.mock.calls[0][0].data).toEqual({
        messageId: 'msg-1',
        queueName: 'q1',
        consumerId: 'consumer-1'
      });
    });

    it('should emit message failed event with the error', () => {
      const spy = vi.fn();
      monitor.on(MonitorEventType.MESSAGE_FAILED, spy);

      monitor.emitMessageFailed('msg-1', 'q1', 'boom');

      expect(spy.mock.calls[0][0].data).toEqual({
        messageId: 'msg-1',
        queueName: 'q1',
        error: 'boom'
      });
    });

    it('should emit consumer status event', () => {
      const spy = vi.fn();
      monitor.on(MonitorEventType.CONSUMER_STATUS, spy);

      monitor.emitConsumerStatus('consumer-1', 'active');

      expect(spy.mock.calls[0][0].data).toEqual({
        consumerId: 'consumer-1',
        status: 'active'
      });
    });

    it('should emit queue created and deleted events', () => {
      const created = vi.fn();
      const deleted = vi.fn();
      monitor.on(MonitorEventType.QUEUE_CREATED, created);
      monitor.on(MonitorEventType.QUEUE_DELETED, deleted);

      monitor.emitQueueCreated('q2', QueueType.PRIORITY);
      monitor.emitQueueDeleted('q2');

      expect(created.mock.calls[0][0].data).toEqual({
        queueName: 'q2',
        queueType: QueueType.PRIORITY
      });
      expect(deleted.mock.calls[0][0].data).toEqual({ queueName: 'q2' });
    });
  });

  describe('collect and history', () => {
    it('should collect queue stats history immediately on start', () => {
      monitor.start();

      const history = monitor.getQueueStatsHistory('q1');
      expect(history.length).toBeGreaterThanOrEqual(1);
      expect(history[0].name).toBe('q1');
    });

    it('should append history on every interval tick', () => {
      vi.useFakeTimers();
      monitor.start();
      const before = monitor.getQueueStatsHistory('q1').length;

      vi.advanceTimersByTime(3000);

      expect(monitor.getQueueStatsHistory('q1').length).toBeGreaterThan(before);
    });

    it('should stop collecting after stop()', () => {
      vi.useFakeTimers();
      monitor.start();
      monitor.stop();
      const after = monitor.getQueueStatsHistory('q1').length;

      vi.advanceTimersByTime(5000);

      expect(monitor.getQueueStatsHistory('q1').length).toBe(after);
    });

    it('should return an empty array for unknown queues', () => {
      expect(monitor.getQueueStatsHistory('nope')).toEqual([]);
      expect(monitor.getConsumerStatsHistory('nope')).toEqual([]);
    });

    it('should cap history size to the configured maximum', () => {
      vi.useFakeTimers();
      (monitor as unknown as { maxHistorySize: number }).maxHistorySize = 3;
      monitor.start();

      vi.advanceTimersByTime(10_000);

      expect(monitor.getQueueStatsHistory('q1').length).toBeLessThanOrEqual(3);
    });

    it('should clear all history', () => {
      monitor.start();
      monitor.clearHistory();

      expect(monitor.getAllQueueStats().size).toBe(0);
      expect(monitor.getAllConsumerStats().size).toBe(0);
    });
  });

  describe('getReport', () => {
    it('should summarize queue and consumer totals', async () => {
      await broker.publish('q1', { hello: 'world' });
      const group = await broker.createConsumerGroup('q1', { groupId: 'grp' });
      await group.addConsumer(async () => true);

      const report = monitor.getReport();

      expect(report.summary.totalQueues).toBe(1);
      expect(report.summary.totalMessages).toBe(1);
      expect(report.summary.totalConsumers).toBe(1);
      expect(report.queues[0].name).toBe('q1');
      expect(report.timestamp).toBeGreaterThan(0);
    });

    it('should report zero averages for an empty broker', async () => {
      const emptyBroker = new Broker('empty', 'Empty');
      await emptyBroker.initialize();
      const emptyMonitor = new Monitor(emptyBroker);

      const report = emptyMonitor.getReport();

      expect(report.summary.totalQueues).toBe(0);
      expect(report.summary.totalMessages).toBe(0);
      expect(report.summary.avgConsumeRate).toBe(0);
      expect(report.summary.avgProduceRate).toBe(0);

      await emptyBroker.close();
    });
  });
});
