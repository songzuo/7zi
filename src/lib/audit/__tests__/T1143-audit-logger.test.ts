/**
 * T1143 — AuditLogger 真实直测
 * 真实 import 被测对象 AuditLogger，不 mock 它；仅注入 MemoryAuditStorage 或自建 IAuditLogStorage。
 * 只测不改生产码。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuditLogger, getAuditLogger, resetAuditLogger } from '../audit-logger.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import type { AuditLogEntry, IAuditLogStorage } from '../types.js';

const ENV_KEYS = [
  'AUDIT_LOG_ENABLED',
  'AUDIT_LOG_RETENTION_DAYS',
  'AUDIT_LOG_ASYNC_WRITE',
  'AUDIT_LOG_BATCH_SIZE',
  'AUDIT_LOG_BATCH_INTERVAL',
  'AUDIT_LOG_MAX_LOGS',
] as const;
let savedEnv: Record<string, string | undefined> = {};
const loggers: AuditLogger[] = [];

function makeLogger(storage: IAuditLogStorage, env: Record<string, string> = {}): AuditLogger {
  for (const k of ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  const logger = new AuditLogger(storage);
  loggers.push(logger);
  return logger;
}

/** 同步模式（asyncWrite=false），log 立即落库 */
function syncLogger(storage = new MemoryAuditStorage(1000)) {
  return { storage, logger: makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'false' }) };
}

function entry(over: Partial<AuditLogEntry> = {}): Omit<AuditLogEntry, 'id' | 'timestamp'> {
  return { userId: 'u1', action: 'CREATE', resource: 'doc', status: 'success', ...over };
}

/** 可控失败存储：addBatch 可切换抛错/成功，记录每次调用 */
class FlakyStorage implements IAuditLogStorage {
  logs: AuditLogEntry[] = [];
  failNext = 0; // 还剩几次 addBatch 抛错
  batchCalls: AuditLogEntry[][] = [];
  async add(log: AuditLogEntry) { this.logs.push(log); }
  async addBatch(logs: AuditLogEntry[]) {
    this.batchCalls.push([...logs]);
    if (this.failNext > 0) { this.failNext--; throw new Error('storage unavailable'); }
    this.logs.push(...logs);
  }
  async query(options: any) {
    let logs = [...this.logs];
    if (options.userId) logs = logs.filter(l => l.userId === options.userId);
    return { logs, total: logs.length, offset: options.offset ?? 0, limit: options.limit ?? logs.length };
  }
  async getById(id: string) { return this.logs.find(l => l.id === id) ?? null; }
  async deleteExpired(_d: number) { return 0; }
  async getStats() {
    return { totalLogs: this.logs.length, byAction: {} as any, byStatus: {} as any, topUsers: [], byResource: {} };
  }
  async clear() { this.logs = []; }
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  resetAuditLogger();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const l of loggers.splice(0)) { try { await l.shutdown(); } catch { /* 已失败刷写等 */ } }
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
  }
  resetAuditLogger();
});

describe('T1143 AuditLogger.log', () => {
  it('log 返回 audit_ 前缀 id 且落库（同步模式）', async () => {
    const { logger } = syncLogger();
    const id = await logger.log(entry({ resourceId: 'r1', ipAddress: '1.2.3.4' }));
    expect(id).toMatch(/^audit_[0-9a-z]+_[0-9a-z]+$/);
    const got = await logger.getById(id);
    expect(got?.id).toBe(id);
    expect(got?.userId).toBe('u1');
    expect(got?.timestamp).toBeInstanceOf(Date);
  });

  it('连续 log 生成唯一 id', async () => {
    const { logger } = syncLogger();
    const ids = await Promise.all([logger.log(entry()), logger.log(entry()), logger.log(entry())]);
    expect(new Set(ids).size).toBe(3);
  });

  it('AUDIT_LOG_ENABLED=false 时返回空串且不落库', async () => {
    const storage = new MemoryAuditStorage(100);
    const logger = makeLogger(storage, { AUDIT_LOG_ENABLED: 'false', AUDIT_LOG_ASYNC_WRITE: 'false' });
    expect(await logger.log(entry())).toBe('');
    expect(await logger.logCreate('u1', 'doc')).toBe('');
    expect((await logger.query({})).total).toBe(0);
  });

  it('便捷方法 logLogin/logAdmin 映射字段', async () => {
    const { logger } = syncLogger();
    const loginId = await logger.logLogin('u9', 'bob', '10.0.0.1', 'UA');
    const login = await logger.getById(loginId);
    expect(login).toMatchObject({ action: 'LOGIN', resource: 'session', username: 'bob', ipAddress: '10.0.0.1' });
    const admin = await logger.getById(await logger.logAdmin('root', 'purge', 'user', 'x1', { reason: 'r' }));
    expect(admin?.action).toBe('ADMIN');
    expect(admin?.metadata).toEqual({ reason: 'r', adminAction: 'purge' });
  });
});

describe('T1143 批量刷写（fake timers）', () => {
  it('batchInterval 到时定时刷写，刷写前不可见、刷写后清空缓冲', async () => {
    vi.useFakeTimers();
    const storage = new MemoryAuditStorage(1000);
    const logger = makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'true', AUDIT_LOG_BATCH_SIZE: '50', AUDIT_LOG_BATCH_INTERVAL: '3000' });

    await logger.log(entry());
    await logger.log(entry());
    expect((logger as any).buffer).toHaveLength(2);
    expect((await logger.query({})).total).toBe(0); // 尚未刷写

    await vi.advanceTimersByTimeAsync(2999);
    expect((await logger.query({})).total).toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    expect((await logger.query({})).total).toBe(2);
    expect((logger as any).buffer).toHaveLength(0);
  });

  it('达到 batchSize 立即触发刷写（无需等定时器）', async () => {
    vi.useFakeTimers();
    const storage = new MemoryAuditStorage(1000);
    const logger = makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'true', AUDIT_LOG_BATCH_SIZE: '2', AUDIT_LOG_BATCH_INTERVAL: '60000' });

    await logger.log(entry());
    expect((await logger.query({})).total).toBe(0);
    await logger.log(entry()); // 达到 2 → addToBuffer 触发 flushBuffer
    await vi.waitFor(() => expect((logger as any).buffer).toHaveLength(0));
    // flush 是 fire-and-forget 微任务链
    await Promise.resolve(); await Promise.resolve();
    expect((await logger.query({})).total).toBe(2);
  });

  it('flush 失败回滚：日志放回缓冲区开头，存储不留残片，恢复后可再刷出', async () => {
    vi.useFakeTimers();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = new FlakyStorage();
    storage.failNext = 1;
    const logger = makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'true', AUDIT_LOG_BATCH_SIZE: '2', AUDIT_LOG_BATCH_INTERVAL: '3000' });

    await logger.log(entry({ userId: 'a' }));
    await logger.log(entry({ userId: 'b' })); // 触发刷写并失败
    await vi.waitFor(() => expect(errSpy).toHaveBeenCalled());
    expect(storage.logs).toHaveLength(0);
    const buf = (logger as any).buffer as AuditLogEntry[];
    expect(buf).toHaveLength(2);
    expect(buf.map(l => l.userId)).toEqual(['a', 'b']); // unshift 保持原顺序在队首

    // 已回滚的日志不应丢失：成功后定时刷写应能落库
    await vi.advanceTimersByTimeAsync(3000);
    expect(storage.logs.map(l => l.userId).sort()).toEqual(['a', 'b']);
    expect((logger as any).buffer).toHaveLength(0);
  });
});

describe('T1143 export', () => {
  it('json 格式返回合法 JSON 数组', async () => {
    const { logger } = syncLogger();
    await logger.log(entry());
    const out = await logger.export({ format: 'json', startTime: new Date(0), endTime: new Date(Date.now() + 1000) });
    const parsed = JSON.parse(out);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].userId).toBe('u1');
  });

  it('csv 含表头且引号已转义为双引号', async () => {
    const { logger } = syncLogger();
    await logger.log(entry({ username: 'a"b,c', userAgent: 'x"y' }));
    const out = await logger.export({ format: 'csv', startTime: new Date(0), endTime: new Date(Date.now() + 1000) });
    const lines = out.split('\n');
    expect(lines[0]).toBe('"id","userId","username","action","resource","resourceId","status","ipAddress","userAgent","timestamp"');
    expect(lines).toHaveLength(2);
    expect(out).toContain('"a""b,c"'); // " → ""
    expect(out).not.toContain('"a"b,c"');
  });

  it('csv 空结果只有表头', async () => {
    const { logger } = syncLogger();
    const out = await logger.export({ format: 'csv', startTime: new Date(0), endTime: new Date(Date.now() + 1000) });
    expect(out.split('\n')).toHaveLength(1);
  });

  it('非法格式抛错', async () => {
    const { logger } = syncLogger();
    await expect(logger.export({
      format: 'xml' as any, startTime: new Date(0), endTime: new Date(),
    })).rejects.toThrow('Unsupported export format: xml');
  });
});

describe('T1143 query/getById/getStats/deleteExpired/clear', () => {
  it('query 过滤+分页，getById 不存在返回 null', async () => {
    const { logger } = syncLogger();
    await logger.logCreate('u1', 'doc', 'd1');
    await logger.logRead('u1', 'doc', 'd1');
    await logger.logCreate('u2', 'doc', 'd2');
    const filtered = await logger.query({ userId: 'u1' });
    expect(filtered.total).toBe(2);
    expect(filtered.logs.every(l => l.userId === 'u1')).toBe(true);
    const page = await logger.query({ offset: 1, limit: 1 });
    expect(page.logs).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(await logger.getById('nope')).toBeNull();
  });

  it('getStats 聚合', async () => {
    const { logger } = syncLogger();
    await logger.logCreate('u1', 'doc');
    await logger.logCreate('u1', 'img');
    await logger.log(entry({ userId: 'u2', status: 'failure' }));
    const s = await logger.getStats();
    expect(s.totalLogs).toBe(3);
    expect(s.byAction.CREATE).toBe(3);
    expect(s.byStatus).toEqual({ success: 2, failure: 1 });
    expect(s.byResource).toEqual({ doc: 2, img: 1 });
    expect(s.topUsers[0]).toMatchObject({ userId: 'u1', count: 2 });
    expect((await logger.getStats({ userId: 'u2' })).totalLogs).toBe(1);
  });

  it('deleteExpired 只删超过 retentionDays 的', async () => {
    const storage = new MemoryAuditStorage(1000);
    const logger = makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'false', AUDIT_LOG_RETENTION_DAYS: '90' });
    await storage.add({ id: 'old1', userId: 'u1', action: 'CREATE', resource: 'doc', status: 'success', timestamp: new Date(Date.now() - 100 * 864e5) });
    const freshId = await logger.log(entry());
    expect(await logger.deleteExpired()).toBe(1);
    expect(await logger.getById('old1')).toBeNull();
    expect(await logger.getById(freshId)).not.toBeNull();
    expect(await logger.deleteExpired()).toBe(0);
  });

  it('clear 清空', async () => {
    const { logger } = syncLogger();
    await logger.log(entry());
    await logger.log(entry());
    await logger.clear();
    expect((await logger.query({})).total).toBe(0);
    expect((await logger.getStats()).totalLogs).toBe(0);
  });
});

describe('T1143 shutdown', () => {
  it('shutdown 清定时器并刷出残留缓冲', async () => {
    vi.useFakeTimers();
    const storage = new MemoryAuditStorage(1000);
    const logger = makeLogger(storage, { AUDIT_LOG_ASYNC_WRITE: 'true', AUDIT_LOG_BATCH_SIZE: '50', AUDIT_LOG_BATCH_INTERVAL: '3000' });
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);
    await logger.log(entry());
    await logger.log(entry());
    await logger.shutdown();
    expect((logger as any).batchTimer).toBeNull();
    expect((logger as any).buffer).toHaveLength(0);
    expect((await logger.query({})).total).toBe(2);
    // shutdown 后再推进时间不应有额外写入/报错
    await vi.advanceTimersByTimeAsync(10000);
    expect((await logger.query({})).total).toBe(2);
  });

  it('重复 shutdown 不抛错', async () => {
    vi.useFakeTimers();
    const { logger } = syncLogger(new MemoryAuditStorage(10));
    await logger.shutdown();
    await expect(logger.shutdown()).resolves.toBeUndefined();
  });
});

describe('T1143 单例', () => {
  it('getAuditLogger 单例 + resetAuditLogger 重建', async () => {
    const a = makeLogger(new MemoryAuditStorage(10), { AUDIT_LOG_ASYNC_WRITE: 'false' });
    // getAuditLogger 内部新建实例（无注入），用后需 shutdown 防挂起
    const g1 = getAuditLogger();
    loggers.push(g1);
    expect(getAuditLogger()).toBe(g1);
    resetAuditLogger();
    const g2 = getAuditLogger();
    loggers.push(g2);
    expect(g2).not.toBe(g1);
    expect(a).toBeInstanceOf(AuditLogger);
  });
});
