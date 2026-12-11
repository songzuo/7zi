/**
 * T691 —— Monitor collect 路径补齐
 *
 * 既有 monitor 测试覆盖 emit 辅助方法与 getReport，但 broker 存在消费者组时的
 * collect() 消费者分支（getAllConsumerGroups → group.getStats →
 * CONSUMER_STATS 事件 + 消费者历史）未被触发。本文件用真实
 * Broker + ConsumerGroup 触发该分支，并校验事件负载与历史上限对消费者侧同样生效。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Monitor } from '../monitor';
import { Broker } from '../../core/broker';
import { QueueType, MonitorEventType } from '../../types';

describe('T691 Monitor collect 消费者分支', () => {
  let broker: Broker;
  let monitor: Monitor;

  beforeEach(async () => {
    broker = new Broker('t691-mon-broker');
    await broker.initialize();
    await broker.createQueue({ name: 'jobs', type: QueueType.NORMAL });
    monitor = new Monitor(broker, 60_000);
  });

  afterEach(async () => {
    monitor.stop();
    await broker.close();
    vi.restoreAllMocks();
  });

  async function withConsumer() {
    const group = await broker.createConsumerGroup('jobs', {
      groupId: 't691-workers',
      concurrency: 1,
      autoAck: false,
    } as never);
    const consumerId = await group.addConsumer(async () => true);
    return { group, consumerId };
  }

  it('start 立即 collect 时产生 CONSUMER_STATS 事件', async () => {
    const { consumerId } = await withConsumer();
    const seen: Array<{ id: string }> = [];
    monitor.on(MonitorEventType.CONSUMER_STATS, (e: { data: { id: string } }) =>
      seen.push(e.data),
    );

    monitor.start();

    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen[0].id).toBe(consumerId);
  });

  it('collect 把消费者统计写入历史，getConsumerStatsHistory 可取回', async () => {
    const { consumerId } = await withConsumer();
    monitor.start();

    const history = monitor.getConsumerStatsHistory(consumerId);
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(history[0].id).toBe(consumerId);
  });

  it('collect 同时产生 QUEUE_STATS 与 CONSUMER_STATS 两类事件', async () => {
    await withConsumer();
    const types: string[] = [];
    monitor.on('event', (e: { type: string }) => types.push(e.type));

    monitor.start();

    expect(types).toContain(MonitorEventType.QUEUE_STATS);
    expect(types).toContain(MonitorEventType.CONSUMER_STATS);
  });

  it('无消费者组时 collect 不产生 CONSUMER_STATS 事件', async () => {
    const seen: string[] = [];
    monitor.on(MonitorEventType.CONSUMER_STATS, () => seen.push('c'));

    monitor.start();

    expect(seen).toEqual([]);
    expect(monitor.getAllConsumerStats().size).toBe(0);
  });

  it('多个消费者时每个消费者各有一条历史', async () => {
    const group = await broker.createConsumerGroup('jobs', {
      groupId: 't691-multi',
      concurrency: 1,
      autoAck: false,
    } as never);
    const a = await group.addConsumer(async () => true);
    const b = await group.addConsumer(async () => true);

    monitor.start();

    expect(monitor.getConsumerStatsHistory(a).length).toBeGreaterThanOrEqual(1);
    expect(monitor.getConsumerStatsHistory(b).length).toBeGreaterThanOrEqual(1);
    expect(monitor.getAllConsumerStats().size).toBe(2);
  });

  it('消费者历史同样受 maxHistorySize 上限约束', async () => {
    const { consumerId } = await withConsumer();
    (monitor as unknown as { maxHistorySize: number }).maxHistorySize = 2;

    // 直接驱动 collect 多次（protected，经类型断言调用真实实现）
    const collect = (monitor as unknown as { collect: () => Promise<void> }).collect.bind(monitor);
    await collect();
    await collect();
    await collect();
    await collect();

    expect(monitor.getConsumerStatsHistory(consumerId).length).toBe(2);
  });

  it('队列历史在 collect 中随队列统计上限裁剪', async () => {
    (monitor as unknown as { maxHistorySize: number }).maxHistorySize = 2;
    const collect = (monitor as unknown as { collect: () => Promise<void> }).collect.bind(monitor);
    await collect();
    await collect();
    await collect();

    expect(monitor.getQueueStatsHistory('jobs').length).toBe(2);
  });

  it('getReport 在存在消费者组时统计 totalConsumers', async () => {
    await withConsumer();
    const report = monitor.getReport();
    expect(report.summary.totalConsumers).toBe(1);
    expect(report.summary.totalQueues).toBe(1);
  });

  it('删除消费者组后 collect 不再上报该组消费者', async () => {
    const { consumerId } = await withConsumer();
    monitor.start();
    expect(monitor.getConsumerStatsHistory(consumerId).length).toBeGreaterThanOrEqual(1);

    await broker.deleteConsumerGroup('jobs', 't691-workers');
    monitor.clearHistory();

    const collect = (monitor as unknown as { collect: () => Promise<void> }).collect.bind(monitor);
    await collect();
    expect(monitor.getConsumerStatsHistory(consumerId)).toEqual([]);
  });

  it('collect 事件负载带 timestamp 且 data 为统计对象', async () => {
    await withConsumer();
    const payloads: Array<{ timestamp: number; data: Record<string, unknown> }> = [];
    monitor.on('event', (e: never) => payloads.push(e));

    monitor.start();

    const q = payloads.find((p) => 'name' in p.data);
    expect(q).toBeDefined();
    expect(q!.timestamp).toBeGreaterThan(0);
    expect(q!.data.name).toBe('jobs');
  });
});
