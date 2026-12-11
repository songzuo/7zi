/**
 * T691 新增测试 —— utils/monitor.ts 消费者历史与上限分支
 *
 * 已有覆盖：utils/__tests__/monitor.test.ts 覆盖队列历史、事件双通道、
 * emit* 辅助方法、clearHistory、空 broker 报告边界，但以下路径零覆盖
 * （整域 cov 基线：monitor.ts 87.5%）：
 *  - collect() 遍历消费者组统计并写入消费者历史（97-98）
 *  - addConsumerStats 首次见该 consumer 时新建历史数组（124-125）
 *  - 消费者历史超过 maxHistorySize(100) 时 shift 丢弃最旧（132-133）
 *  - addQueueStats 同样超过上限时的 shift 分支（属于同一环形逻辑对照面）
 * 全部经真实 Broker/ConsumerGroup 驱动，不 mock Monitor 本身；
 * 定时与 Date.now 走 fake timers 的 advanceTimersByTime。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Monitor } from '../monitor';
import { Broker } from '../../core/broker';
import { QueueType, MonitorEventType } from '../../types';

describe('Monitor 消费者历史 (T691)', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    vi.useFakeTimers();
    broker = new Broker('mon-t691');
    await broker.initialize();
    monitor = new Monitor(broker, 1000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function setupQueueWithConsumer() {
    await broker.createQueue({ name: 'hist-q', type: QueueType.NORMAL });
    const group = await broker.createConsumerGroup('hist-q', {
      groupId: 'g-hist',
      concurrency: 1
    });
    await group.addConsumer(async () => true);
    await group.start();
    return group;
  }

  it('collect 应把消费者统计写入消费者历史并发出 CONSUMER_STATS 事件', async () => {
    const group = await setupQueueWithConsumer();
    const consumerStats = group.getStats().consumers;
    expect(consumerStats.length).toBeGreaterThan(0);
    const consumerId = consumerStats[0].id;

    const events: Array<{ type: string; data: unknown }> = [];
    monitor.on('event', (e: { type: string; data: unknown }) => events.push(e));

    monitor.start();
    expect(monitor.getConsumerStatsHistory(consumerId).length).toBeGreaterThan(0);

    const consumerEvents = events.filter(e => e.type === MonitorEventType.CONSUMER_STATS);
    expect(consumerEvents.length).toBeGreaterThan(0);
    expect((consumerEvents[0].data as { id: string }).id).toBe(consumerId);
  });

  it('定时 collect 应持续追加消费者历史新样本', async () => {
    const group = await setupQueueWithConsumer();
    const consumerId = group.getStats().consumers[0].id;

    monitor.start();
    const first = monitor.getConsumerStatsHistory(consumerId).length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(monitor.getConsumerStatsHistory(consumerId).length).toBe(first + 3);
  });

  it('addConsumerStats 超过 100 条时应丢弃最旧样本只保留最近 100 条', async () => {
    await setupQueueWithConsumer();
    const probe = (monitor as unknown as {
      addConsumerStats(s: { id: string; groupId: string }): void;
    }).addConsumerStats.bind(monitor);

    for (let i = 0; i < 105; i++) {
      probe({ id: 'c-cap', groupId: 'g-hist' } as never);
    }
    const history = monitor.getConsumerStatsHistory('c-cap');
    expect(history.length).toBe(100);
  });

  it('队列历史超过 100 条时也应只保留最近 100 条', async () => {
    await broker.createQueue({ name: 'cap-q', type: QueueType.NORMAL });
    const probe = (monitor as unknown as {
      addQueueStats(q: { name: string }): void;
    }).addQueueStats.bind(monitor);
    const base = broker.getQueueStats('cap-q')!;

    for (let i = 0; i < 103; i++) {
      probe({ ...base, totalMessages: i });
    }
    const history = monitor.getQueueStatsHistory('cap-q');
    expect(history.length).toBe(100);
    // 最旧的 3 条被 shift 掉, 首样本应是第 4 次写入 (totalMessages=3)
    expect(history[0].totalMessages).toBe(3);
    expect(history[history.length - 1].totalMessages).toBe(102);
  });

  it('getAllConsumerStats 应返回与 getConsumerStatsHistory 同源的 Map', async () => {
    const group = await setupQueueWithConsumer();
    const consumerId = group.getStats().consumers[0].id;
    monitor.start();
    const all = monitor.getAllConsumerStats();
    expect(all.get(consumerId)?.length).toBe(
      monitor.getConsumerStatsHistory(consumerId).length
    );
  });

  it('clearHistory 应同时清空队列与消费者两类历史', async () => {
    const group = await setupQueueWithConsumer();
    const consumerId = group.getStats().consumers[0].id;
    monitor.start();
    expect(monitor.getConsumerStatsHistory(consumerId).length).toBeGreaterThan(0);
    monitor.clearHistory();
    expect(monitor.getConsumerStatsHistory(consumerId)).toEqual([]);
    expect(monitor.getQueueStatsHistory('hist-q')).toEqual([]);
    expect(monitor.getAllConsumerStats().size).toBe(0);
  });

  it('stop 未启动时直接调用应幂等不抛错且不残留定时器', () => {
    const spy = vi.spyOn(globalThis, 'clearInterval');
    expect(() => monitor.stop()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
});
