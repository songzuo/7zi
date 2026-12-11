/**
 * T863 — AuditWebSocketService（src/lib/audit/websocket.ts）单元测试
 *
 * 被测对象为纯内存服务，无外部边界需要桩：
 * - 时间源：`vi.useFakeTimers()` + `vi.setSystemTime()`，禁止固定 sleep 断言；
 * - 计时器：`setInterval` 由 fake timers 接管，`vi.advanceTimersByTime()` 推进；
 * - console.error：仅用 spy 观察被测源码的错误吞吐路径，不改变其行为。
 *
 * 铁律：只桩外部边界，被测逻辑真跑；断言与源码现状一致（源码缺陷只锁定断言 + 报告标注）。
 * 注意：全局单例带 setInterval 泄漏风险，每个用例后必须 shutdownAuditWebSocketService()。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  AuditWebSocketService,
  getAuditWebSocketService,
  shutdownAuditWebSocketService,
  resetAuditWebSocketService,
} from '../websocket.js';
import type { AuditLogEntry, AuditAction, AuditStatus } from '../types.js';

const BASE_TIME = new Date('2026-12-10T08:00:00.000Z').getTime();

const entry = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'e1',
  userId: 'u1',
  username: 'alice',
  action: 'CREATE',
  resource: 'doc',
  resourceId: 'd1',
  status: 'success',
  ipAddress: '1.2.3.4',
  userAgent: 'UA',
  metadata: { k: 'v' },
  timestamp: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

/** 解析订阅者收到的原始 JSON 字符串 */
const parse = (raw: string) => JSON.parse(raw) as {
  type: string;
  timestamp: number;
  data: unknown;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  // 必须清掉全局单例的 interval，否则 vitest 进程挂起
  shutdownAuditWebSocketService();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 订阅者管理
// ---------------------------------------------------------------------------
describe('T863 addSubscriber / removeSubscriber / getSubscriberCount', () => {
  it('新增订阅者后订阅者数量为 1', () => {
    const svc = new AuditWebSocketService();
    expect(svc.getSubscriberCount()).toBe(0);
    svc.addSubscriber('s1', vi.fn());
    expect(svc.getSubscriberCount()).toBe(1);
    svc.shutdown();
  });

  it('新增多个订阅者后数量累加', () => {
    const svc = new AuditWebSocketService();
    svc.addSubscriber('s1', vi.fn());
    svc.addSubscriber('s2', vi.fn());
    svc.addSubscriber('s3', vi.fn());
    expect(svc.getSubscriberCount()).toBe(3);
    svc.shutdown();
  });

  it('移除订阅者后数量减少', () => {
    const svc = new AuditWebSocketService();
    svc.addSubscriber('s1', vi.fn());
    svc.addSubscriber('s2', vi.fn());
    svc.removeSubscriber('s1');
    expect(svc.getSubscriberCount()).toBe(1);
    svc.shutdown();
  });

  it('移除不存在的订阅者是 no-op（数量不变，不抛错）', () => {
    const svc = new AuditWebSocketService();
    svc.addSubscriber('s1', vi.fn());
    expect(() => svc.removeSubscriber('ghost')).not.toThrow();
    expect(svc.getSubscriberCount()).toBe(1);
    svc.shutdown();
  });

  it('相同 id 重复 addSubscriber 覆盖旧订阅者（数量不增加）', () => {
    const svc = new AuditWebSocketService();
    const first = vi.fn();
    const second = vi.fn();
    svc.addSubscriber('same', first);
    svc.addSubscriber('same', second);
    expect(svc.getSubscriberCount()).toBe(1);
    svc.broadcast(entry());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('removeSubscriber 后该订阅者不再收到广播', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.removeSubscriber('s1');
    svc.broadcast(entry());
    expect(send).not.toHaveBeenCalled();
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// broadcast 单事件
// ---------------------------------------------------------------------------
describe('T863 broadcast 单事件广播', () => {
  it('消息 type 为 audit_event 且 data 为原事件对象', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    const ev = entry({ id: 'evt-42' });
    svc.broadcast(ev);
    expect(send).toHaveBeenCalledTimes(1);
    const msg = parse(send.mock.calls[0][0] as string);
    expect(msg.type).toBe('audit_event');
    expect(msg.data).toEqual(JSON.parse(JSON.stringify(ev)));
    expect((msg.data as AuditLogEntry).id).toBe('evt-42');
    svc.shutdown();
  });

  it('timestamp 为数字且等于广播时刻', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    vi.setSystemTime(BASE_TIME + 1234);
    svc.broadcast(entry());
    const msg = parse(send.mock.calls[0][0] as string);
    expect(typeof msg.timestamp).toBe('number');
    expect(msg.timestamp).toBe(BASE_TIME + 1234);
    svc.shutdown();
  });

  it('send 参数是 JSON 字符串（可被 JSON.parse 还原）', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.broadcast(entry());
    const raw = send.mock.calls[0][0] as string;
    expect(typeof raw).toBe('string');
    expect(() => JSON.parse(raw)).not.toThrow();
    expect(raw).toContain('"type":"audit_event"');
    svc.shutdown();
  });

  it('广播事件会累计统计（totalLogs / byAction / byStatus）', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry({ action: 'UPDATE', status: 'failure' }));
    const s = svc.getStats();
    expect(s.totalLogs).toBe(1);
    expect(s.recentLogs).toBe(1);
    expect(s.byAction.UPDATE).toBe(1);
    expect(s.byStatus.failure).toBe(1);
    svc.shutdown();
  });

  it('多订阅者时全部收到同一份消息', () => {
    const svc = new AuditWebSocketService();
    const a = vi.fn();
    const b = vi.fn();
    svc.addSubscriber('a', a);
    svc.addSubscriber('b', b);
    svc.broadcast(entry());
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(a.mock.calls[0][0]).toBe(b.mock.calls[0][0]);
    svc.shutdown();
  });

  it('广播会写入最近日志队列（最新在前）', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry({ id: 'old' }));
    svc.broadcast(entry({ id: 'new' }));
    const recent = svc.getRecentLogs();
    expect(recent.map((e) => e.id)).toEqual(['new', 'old']);
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// broadcastBatch
// ---------------------------------------------------------------------------
describe('T863 broadcastBatch 批量广播', () => {
  it('消息 type 为 audit_batch 且 data 为数组', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    const events = [entry({ id: 'b1' }), entry({ id: 'b2' })];
    svc.broadcastBatch(events);
    const msg = parse(send.mock.calls[0][0] as string);
    expect(msg.type).toBe('audit_batch');
    expect(Array.isArray(msg.data)).toBe(true);
    expect((msg.data as AuditLogEntry[]).map((e) => e.id)).toEqual(['b1', 'b2']);
    svc.shutdown();
  });

  it('批量广播逐条累计统计', () => {
    const svc = new AuditWebSocketService();
    svc.broadcastBatch([
      entry({ action: 'READ', status: 'success' }),
      entry({ action: 'READ', status: 'failure' }),
      entry({ action: 'LOGIN', status: 'success' }),
    ]);
    const s = svc.getStats();
    expect(s.totalLogs).toBe(3);
    expect(s.recentLogs).toBe(3);
    expect(s.byAction.READ).toBe(2);
    expect(s.byAction.LOGIN).toBe(1);
    expect(s.byStatus.success).toBe(2);
    expect(s.byStatus.failure).toBe(1);
    svc.shutdown();
  });

  it('批量广播把事件整体前置到最近日志队列最前（保持批内顺序）', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry({ id: 'older' }));
    svc.broadcastBatch([entry({ id: 'x' }), entry({ id: 'y' })]);
    expect(svc.getRecentLogs().map((e) => e.id)).toEqual(['x', 'y', 'older']);
    svc.shutdown();
  });

  it('空数组广播仍发送一条 audit_batch 消息（锁定现状）', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.broadcastBatch([]);
    expect(send).toHaveBeenCalledTimes(1);
    const msg = parse(send.mock.calls[0][0] as string);
    expect(msg.type).toBe('audit_batch');
    expect(msg.data).toEqual([]);
    svc.shutdown();
  });

  it('批量广播不做 filters 过滤（订阅者按 filters 收不到）—— 锁定现状', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { userId: 'other-user' });
    svc.broadcastBatch([entry({ userId: 'u1' })]);
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 订阅者过滤条件
// ---------------------------------------------------------------------------
describe('T863 订阅者 filters 过滤', () => {
  it('无 filters 的订阅者必收', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.broadcast(entry());
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('filters.userId 不匹配时被过滤', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { userId: 'u-other' });
    svc.broadcast(entry({ userId: 'u1' }));
    expect(send).not.toHaveBeenCalled();
    svc.shutdown();
  });

  it('filters.userId 匹配时收到', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { userId: 'u1' });
    svc.broadcast(entry({ userId: 'u1' }));
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('filters.actions 不包含事件 action 时被过滤', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { actions: ['READ', 'LOGOUT'] });
    svc.broadcast(entry({ action: 'CREATE' }));
    expect(send).not.toHaveBeenCalled();
    svc.shutdown();
  });

  it('filters.actions 包含事件 action 时收到', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { actions: ['READ', 'LOGOUT'] });
    svc.broadcast(entry({ action: 'LOGOUT' }));
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('filters.resources 不包含事件 resource 时被过滤', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { resources: ['invoice'] });
    svc.broadcast(entry({ resource: 'doc' }));
    expect(send).not.toHaveBeenCalled();
    svc.shutdown();
  });

  it('filters.resources 包含事件 resource 时收到', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, { resources: ['invoice', 'doc'] });
    svc.broadcast(entry({ resource: 'doc' }));
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('三项 filters 全部匹配时才收到', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send, {
      userId: 'u1',
      actions: ['CREATE'],
      resources: ['doc'],
    });
    svc.broadcast(entry({ userId: 'u1', action: 'CREATE', resource: 'doc' }));
    expect(send).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('任一 filters 不匹配即被过滤（组合用例）', () => {
    const svc = new AuditWebSocketService();
    const cases: Array<[string, AuditLogEntry]> = [
      ['userId 不匹配', entry({ userId: 'u-other', action: 'CREATE', resource: 'doc' })],
      ['action 不匹配', entry({ userId: 'u1', action: 'DELETE', resource: 'doc' })],
      ['resource 不匹配', entry({ userId: 'u1', action: 'CREATE', resource: 'invoice' })],
    ];
    for (const [, ev] of cases) {
      const send = vi.fn();
      svc.addSubscriber('s1', send, { userId: 'u1', actions: ['CREATE'], resources: ['doc'] });
      svc.broadcast(ev);
      expect(send).not.toHaveBeenCalled();
      svc.removeSubscriber('s1');
    }
    svc.shutdown();
  });

  it('filters 只影响自身订阅者，不影响其它订阅者', () => {
    const svc = new AuditWebSocketService();
    const filtered = vi.fn();
    const plain = vi.fn();
    svc.addSubscriber('f', filtered, { userId: 'nope' });
    svc.addSubscriber('p', plain);
    svc.broadcast(entry());
    expect(filtered).not.toHaveBeenCalled();
    expect(plain).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 错误隔离
// ---------------------------------------------------------------------------
describe('T863 订阅者 send 抛错的隔离行为', () => {
  it('某订阅者 send 抛错时不影响其它订阅者收到消息', () => {
    const svc = new AuditWebSocketService();
    const boom = vi.fn(() => {
      throw new Error('socket closed');
    });
    const good = vi.fn();
    svc.addSubscriber('bad', boom);
    svc.addSubscriber('good', good);
    expect(() => svc.broadcast(entry())).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('send 抛错时调用 console.error 并带上订阅者 id', () => {
    const svc = new AuditWebSocketService();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    svc.addSubscriber('bad-id', () => {
      throw new Error('socket closed');
    });
    svc.broadcast(entry());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('Failed to send audit message to subscriber:');
    expect(spy.mock.calls[0][1]).toBe('bad-id');
    svc.shutdown();
  });

  it('被过滤掉的订阅者 send 抛错不会触发 console.error', () => {
    const svc = new AuditWebSocketService();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    svc.addSubscriber('bad', () => {
      throw new Error('should not be called');
    }, { userId: 'other' });
    svc.broadcast(entry());
    expect(spy).not.toHaveBeenCalled();
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 统计与最近日志
// ---------------------------------------------------------------------------
describe('T863 getStats / getRecentLogs', () => {
  it('getStats 返回完整 8 键 byAction 与 2 键 byStatus（全零初始值）', () => {
    const svc = new AuditWebSocketService();
    const s = svc.getStats();
    expect(Object.keys(s.byAction).sort()).toEqual(
      ['ADMIN', 'CREATE', 'DELETE', 'EXPORT', 'LOGIN', 'LOGOUT', 'READ', 'UPDATE'].sort(),
    );
    expect(Object.keys(s.byStatus).sort()).toEqual(['failure', 'success']);
    expect(s.totalLogs).toBe(0);
    expect(s.recentLogs).toBe(0);
    expect(s.byAction.CREATE).toBe(0);
    expect(s.byStatus.success).toBe(0);
    svc.shutdown();
  });

  it('byAction 逐类累计正确', () => {
    const svc = new AuditWebSocketService();
    const actions: AuditAction[] = ['CREATE', 'CREATE', 'READ', 'ADMIN', 'EXPORT'];
    actions.forEach((action, i) => svc.broadcast(entry({ action, id: `e${i}` })));
    const s = svc.getStats();
    expect(s.byAction.CREATE).toBe(2);
    expect(s.byAction.READ).toBe(1);
    expect(s.byAction.ADMIN).toBe(1);
    expect(s.byAction.EXPORT).toBe(1);
    expect(s.byAction.UPDATE).toBe(0);
    svc.shutdown();
  });

  it('byStatus 累计正确', () => {
    const svc = new AuditWebSocketService();
    const statuses: AuditStatus[] = ['success', 'failure', 'success'];
    statuses.forEach((status, i) => svc.broadcast(entry({ status, id: `e${i}` })));
    const s = svc.getStats();
    expect(s.byStatus.success).toBe(2);
    expect(s.byStatus.failure).toBe(1);
    svc.shutdown();
  });

  it('getStats 返回的是浅拷贝（顶层字段改写不影响内部）', () => {
    const svc = new AuditWebSocketService();
    const s = svc.getStats();
    s.totalLogs = 999;
    expect(svc.getStats().totalLogs).toBe(0);
    svc.shutdown();
  });

  it('getStats 的嵌套 byAction 与内部共享引用（锁定现状：浅拷贝不深拷贝）', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry({ action: 'CREATE' }));
    const s = svc.getStats();
    expect(s.byAction).toBe(svc.getStats().byAction);
    svc.shutdown();
  });

  it('getRecentLogs 默认返回 100 条上限', () => {
    const svc = new AuditWebSocketService();
    for (let i = 0; i < 150; i++) svc.broadcast(entry({ id: `e${i}` }));
    expect(svc.getRecentLogs().length).toBe(100);
    svc.shutdown();
  });

  it('getRecentLogs(limit) 按 limit 截断', () => {
    const svc = new AuditWebSocketService();
    for (let i = 0; i < 5; i++) svc.broadcast(entry({ id: `e${i}` }));
    expect(svc.getRecentLogs(2).map((e) => e.id)).toEqual(['e4', 'e3']);
    expect(svc.getRecentLogs(0)).toEqual([]);
    svc.shutdown();
  });

  it('getRecentLogs 返回最新在前（unshift 语义）', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry({ id: 'first' }));
    svc.broadcast(entry({ id: 'second' }));
    svc.broadcast(entry({ id: 'third' }));
    expect(svc.getRecentLogs().map((e) => e.id)).toEqual(['third', 'second', 'first']);
    svc.shutdown();
  });

  it('最近日志队列上限 1000 条，超出时丢弃最旧', () => {
    const svc = new AuditWebSocketService();
    for (let i = 0; i < 1005; i++) svc.broadcast(entry({ id: `e${i}` }));
    const all = svc.getRecentLogs(1000);
    expect(all.length).toBe(1000);
    expect(all[0].id).toBe('e1004');
    expect(all[999].id).toBe('e5');
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 定时器行为（fake timers）
// ---------------------------------------------------------------------------
describe('T863 定时器行为（vi.useFakeTimers）', () => {
  it('推进 60s 后 recentLogs 归零但 totalLogs 不变', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry());
    svc.broadcast(entry());
    expect(svc.getStats().recentLogs).toBe(2);
    vi.advanceTimersByTime(60000);
    const s = svc.getStats();
    expect(s.recentLogs).toBe(0);
    expect(s.totalLogs).toBe(2);
    svc.shutdown();
  });

  it('推进不足 60s 时 recentLogs 不归零', () => {
    const svc = new AuditWebSocketService();
    svc.broadcast(entry());
    vi.advanceTimersByTime(59000);
    expect(svc.getStats().recentLogs).toBe(1);
    svc.shutdown();
  });

  it('推进 10s 后订阅者收到 stats_update 消息', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    vi.advanceTimersByTime(10000);
    expect(send).toHaveBeenCalledTimes(1);
    const msg = parse(send.mock.calls[0][0] as string);
    expect(msg.type).toBe('stats_update');
    svc.shutdown();
  });

  it('stats_update 的 data 形状与 getStats() 一致', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.broadcast(entry({ action: 'LOGIN', status: 'success' }));
    vi.advanceTimersByTime(10000);
    // 第 1 条是 audit_event，第 2 条才是 10s 触发的 stats_update
    const msg = parse(send.mock.calls[1][0] as string);
    expect(msg.type).toBe('stats_update');
    expect(msg.data).toEqual(JSON.parse(JSON.stringify(svc.getStats())));
    expect(msg.data).toMatchObject({
      totalLogs: 1,
      recentLogs: 1,
      byAction: expect.objectContaining({ LOGIN: 1 }),
      byStatus: expect.objectContaining({ success: 1 }),
    });
    svc.shutdown();
  });

  it('stats_update 消息同样发给所有订阅者（含被过滤的过滤器不适用）', () => {
    const svc = new AuditWebSocketService();
    const a = vi.fn();
    const b = vi.fn();
    svc.addSubscriber('a', a);
    svc.addSubscriber('b', b);
    vi.advanceTimersByTime(10000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    svc.shutdown();
  });

  it('每 10s 广播一次 stats_update（推进 30s 得 3 条）', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    vi.advanceTimersByTime(30000);
    expect(send).toHaveBeenCalledTimes(3);
    svc.shutdown();
  });

  it('stats_update 的 timestamp 为数字', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    vi.setSystemTime(BASE_TIME + 5000);
    vi.advanceTimersByTime(10000);
    const msg = parse(send.mock.calls[0][0] as string);
    expect(typeof msg.timestamp).toBe('number');
    expect(msg.timestamp).toBe(BASE_TIME + 15000);
    svc.shutdown();
  });
});

// ---------------------------------------------------------------------------
// shutdown 与全局单例
// ---------------------------------------------------------------------------
describe('T863 shutdown 与全局单例', () => {
  it('shutdown 清空订阅者', () => {
    const svc = new AuditWebSocketService();
    svc.addSubscriber('s1', vi.fn());
    svc.shutdown();
    expect(svc.getSubscriberCount()).toBe(0);
  });

  it('shutdown 后不再推送 stats_update（interval 已清理）', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.shutdown();
    vi.advanceTimersByTime(60000);
    expect(send).not.toHaveBeenCalled();
  });

  it('shutdown 后广播不再触达已清空订阅者', () => {
    const svc = new AuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    svc.shutdown();
    svc.broadcast(entry());
    expect(send).not.toHaveBeenCalled();
    svc.shutdown();
  });

  it('getAuditWebSocketService 两次调用返回同一单例', () => {
    const a = getAuditWebSocketService();
    const b = getAuditWebSocketService();
    expect(a).toBe(b);
    expect(a).toBeInstanceOf(AuditWebSocketService);
  });

  it('shutdownAuditWebSocketService 后再取得到新实例', () => {
    const a = getAuditWebSocketService();
    shutdownAuditWebSocketService();
    const b = getAuditWebSocketService();
    expect(b).not.toBe(a);
    expect(b).toBeInstanceOf(AuditWebSocketService);
  });

  it('shutdownAuditWebSocketService 在无实例时是 no-op 不抛错', () => {
    expect(() => shutdownAuditWebSocketService()).not.toThrow();
    expect(() => shutdownAuditWebSocketService()).not.toThrow();
  });

  it('resetAuditWebSocketService 等价于 shutdown + 置空（后续取到新实例）', () => {
    const a = getAuditWebSocketService();
    resetAuditWebSocketService();
    const b = getAuditWebSocketService();
    expect(b).not.toBe(a);
  });

  it('resetAuditWebSocketService 同样清空订阅者并停掉定时器', () => {
    const svc = getAuditWebSocketService();
    const send = vi.fn();
    svc.addSubscriber('s1', send);
    resetAuditWebSocketService();
    vi.advanceTimersByTime(60000);
    expect(send).not.toHaveBeenCalled();
  });

  it('单例状态在重新获取后是干净的（统计归零）', () => {
    const a = getAuditWebSocketService();
    a.broadcast(entry());
    expect(a.getStats().totalLogs).toBe(1);
    shutdownAuditWebSocketService();
    const b = getAuditWebSocketService();
    expect(b.getStats().totalLogs).toBe(0);
    expect(b.getSubscriberCount()).toBe(0);
  });
});
