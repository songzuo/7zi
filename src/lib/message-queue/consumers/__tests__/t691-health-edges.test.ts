/**
 * T691 —— ConsumerHealthChecker 边界补齐
 *
 * 既有 __tests__/health-check.test.ts 已覆盖 happy-path 与单消费者三态。
 * 本文件补：PAUSED 单查 (健康但非 ACTIVE)、inactive 恰等於/略超边界、
 * 多组聚合 summary、getUnhealthyConsumers 的 PAUSED 与 inactive 纳入、
 * 回调在每次 checkConsumerGroups 调用时触发、start 定时器真实推进、
 * checkConsumer 对 IDLE 的处理、details 的 inactiveTime 数值。
 * 时间用假时钟需注意：Consumer.getStats 会刷新 lastUpdated 但非 lastActiveAt。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConsumerHealthChecker } from '../health-check';
import { ConsumerGroup } from '../consumer-group';
import { Consumer } from '../consumer';
import { NormalQueue } from '../../queues/normal-queue';
import { DeadLetterQueue } from '../../queues/dead-letter-queue';
import { ConsumerStatus, QueueType } from '../../types';

function setState(c: Consumer, status: ConsumerStatus, lastActiveAt: number): void {
  const a = c as unknown as { status: ConsumerStatus; stats: { lastActiveAt: number } };
  a.status = status;
  a.stats.lastActiveAt = lastActiveAt;
}

describe('T691 ConsumerHealthChecker 边界', () => {
  let checker: ConsumerHealthChecker;
  let queue: NormalQueue;
  let dlq: DeadLetterQueue;
  let group: ConsumerGroup;

  beforeEach(async () => {
    checker = new ConsumerHealthChecker(1000, 5000);
    queue = new NormalQueue({ name: 't691-hq', type: QueueType.NORMAL });
    await queue.initialize();
    dlq = new DeadLetterQueue({ name: 't691-hdlq', type: QueueType.DEAD_LETTER });
    await dlq.initialize();
    group = new ConsumerGroup({ groupId: 't691-hg' }, queue, dlq);
  });

  afterEach(async () => {
    checker.stop();
    await queue.close();
    await dlq.close();
    vi.useRealTimers();
  });

  describe('checkConsumer 单查边界', () => {
    it('PAUSED 消费者单查判健康（非 error/offline/过期）', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;
      setState(c, ConsumerStatus.PAUSED, Date.now());
      const r = checker.checkConsumer(c);
      expect(r.healthy).toBe(true);
      expect(r.status).toBe(ConsumerStatus.PAUSED);
      expect(r.message).toBe('Consumer is healthy');
    });

    it('IDLE 消费者单查判健康（构造缺省状态）', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;
      setState(c, ConsumerStatus.IDLE, Date.now());
      const r = checker.checkConsumer(c);
      expect(r.healthy).toBe(true);
      expect(r.status).toBe(ConsumerStatus.IDLE);
    });

    it('inactive 恰在 timeout 内判健康、略超判不健康', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;

      setState(c, ConsumerStatus.ACTIVE, Date.now() - 4999);
      expect(checker.checkConsumer(c).healthy).toBe(true);

      setState(c, ConsumerStatus.ACTIVE, Date.now() - 5001);
      const over = checker.checkConsumer(c);
      expect(over.healthy).toBe(false);
      expect(over.inactiveTime).toBeGreaterThan(5000);
      expect(over.message).toContain('inactive for');
    });

    it('ERROR 状态优先于 inactive 文案', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;
      setState(c, ConsumerStatus.ERROR, Date.now() - 999_999);
      const r = checker.checkConsumer(c);
      expect(r.healthy).toBe(false);
      expect(r.message).toBe('Consumer is in error state');
    });

    it('OFFLINE 状态优先于 inactive 文案', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;
      setState(c, ConsumerStatus.OFFLINE, Date.now() - 999_999);
      const r = checker.checkConsumer(c);
      expect(r.healthy).toBe(false);
      expect(r.message).toBe('Consumer is offline');
    });

    it('返回的 inactiveTime 为非负数值且 healthy 时文案固定', async () => {
      const id = await group.addConsumer(async () => true);
      const c = group.getConsumer(id)!;
      setState(c, ConsumerStatus.ACTIVE, Date.now() - 100);
      const r = checker.checkConsumer(c);
      expect(r.inactiveTime).toBeGreaterThanOrEqual(0);
      expect(r.lastActiveAt).toBeLessThanOrEqual(Date.now());
      expect(r.message).toBe('Consumer is healthy');
    });
  });

  describe('checkConsumerGroups 多组聚合', () => {
    it('多个组时 summary 跨组累加', async () => {
      const g2 = new ConsumerGroup({ groupId: 't691-hg2' }, queue, dlq);
      const a = await group.addConsumer(async () => true);
      const b = await g2.addConsumer(async () => true);
      setState(group.getConsumer(a)!, ConsumerStatus.ACTIVE, Date.now());
      setState(g2.getConsumer(b)!, ConsumerStatus.PAUSED, Date.now());

      const r = checker.checkConsumerGroups([group, g2]);
      expect(r.summary.total).toBe(2);
      expect(r.summary.active).toBe(1);
      expect(r.summary.paused).toBe(1);
      expect(r.details).toHaveLength(2);
      // 只要有 active 且无 error，组健康即 true（PAUSED 不拉低组健康）
      expect(r.healthy).toBe(true);
    });

    it('全部 PAUSED 时组判不健康（无 active）', async () => {
      const a = await group.addConsumer(async () => true);
      setState(group.getConsumer(a)!, ConsumerStatus.PAUSED, Date.now());
      const r = checker.checkConsumerGroups([group]);
      expect(r.summary.active).toBe(0);
      expect(r.healthy).toBe(false);
      expect(r.details[0].message).toBe('Consumer is healthy');
    });

    it('active 与 error 并存时组判不健康', async () => {
      const a = await group.addConsumer(async () => true);
      const b = await group.addConsumer(async () => true);
      setState(group.getConsumer(a)!, ConsumerStatus.ACTIVE, Date.now());
      setState(group.getConsumer(b)!, ConsumerStatus.ERROR, Date.now());
      const r = checker.checkConsumerGroups([group]);
      expect(r.summary.active).toBe(1);
      expect(r.summary.error).toBe(1);
      expect(r.healthy).toBe(false);
    });

    it('空组（无消费者）时 total 为 0 且判不健康', async () => {
      const r = checker.checkConsumerGroups([group]);
      expect(r.summary.total).toBe(0);
      expect(r.healthy).toBe(false);
      expect(r.details).toEqual([]);
    });

    it('回调在每次 checkConsumerGroups 时都被调用', async () => {
      const spy = vi.fn();
      checker.setOnHealthCheck(spy);
      checker.checkConsumerGroups([]);
      checker.checkConsumerGroups([group]);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[1][0].summary.total).toBe(0);
    });

    it('未设置回调时 checkConsumerGroups 不抛错', async () => {
      const fresh = new ConsumerHealthChecker(1000, 5000);
      expect(() => fresh.checkConsumerGroups([group])).not.toThrow();
    });

    it('details 保留 consumerId/status/lastActiveAt/inactiveTime', async () => {
      const id = await group.addConsumer(async () => true);
      const base = Date.now() - 2000;
      setState(group.getConsumer(id)!, ConsumerStatus.ACTIVE, base);
      const r = checker.checkConsumerGroups([group]);
      expect(r.details[0].consumerId).toBe(id);
      expect(r.details[0].lastActiveAt).toBe(base);
      expect(r.details[0].inactiveTime).toBeGreaterThanOrEqual(2000);
      expect(r.timestamp).toBeGreaterThanOrEqual(base);
    });
  });

  describe('getUnhealthyConsumers 纳入规则', () => {
    it('纳入 PAUSED 消费者（非 ACTIVE 即不健康）', async () => {
      const id = await group.addConsumer(async () => true);
      setState(group.getConsumer(id)!, ConsumerStatus.PAUSED, Date.now());
      const bad = checker.getUnhealthyConsumers([group]);
      expect(bad.map((b) => b.consumerId)).toEqual([id]);
      expect(bad[0].status).toBe(ConsumerStatus.PAUSED);
    });

    it('纳入虽 ACTIVE 但 inactive 超时的消费者', async () => {
      const id = await group.addConsumer(async () => true);
      setState(group.getConsumer(id)!, ConsumerStatus.ACTIVE, Date.now() - 60_000);
      const bad = checker.getUnhealthyConsumers([group]);
      expect(bad).toHaveLength(1);
      expect(bad[0].message).toContain('inactive for');
    });

    it('排除 ACTIVE 且活跃的消费者', async () => {
      const a = await group.addConsumer(async () => true);
      const b = await group.addConsumer(async () => true);
      setState(group.getConsumer(a)!, ConsumerStatus.ACTIVE, Date.now());
      setState(group.getConsumer(b)!, ConsumerStatus.OFFLINE, Date.now());
      const bad = checker.getUnhealthyConsumers([group]);
      expect(bad.map((x) => x.consumerId)).toEqual([b]);
    });
  });

  describe('定时器生命周期', () => {
    it('start 后推进假时钟不抛错且 stop 可终止', () => {
      vi.useFakeTimers();
      const spy = vi.fn();
      checker.setOnHealthCheck(spy);
      checker.start();
      vi.advanceTimersByTime(3500);
      // performCheck 为空实现，不应触发回调（回调只在 checkConsumerGroups）
      expect(spy).not.toHaveBeenCalled();
      checker.stop();
      expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
      expect(spy).not.toHaveBeenCalled();
    });

    it('使用缺省参数构造亦可正常检查', async () => {
      const dflt = new ConsumerHealthChecker();
      const id = await group.addConsumer(async () => true);
      setState(group.getConsumer(id)!, ConsumerStatus.ACTIVE, Date.now());
      const r = dflt.checkConsumerGroups([group]);
      expect(r.healthy).toBe(true);
      expect(r.summary.active).toBe(1);
    });
  });
});
