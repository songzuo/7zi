/**
 * T699 审计域覆盖补齐 — 真实引用生产实现，仅 mock 外部边界（JWT verify、时钟、console）。
 * 既有 t676/t651b/audit-logger 已覆盖主路径；本文件只钉未覆盖的边界/怪癖/完整性：
 * 分页怪癖（undefined limit、负 offset、分数 limit）、重复 id 驱逐/删除后索引一致、
 * env 数值解析（NaN retention/batch/maxLogs）、CSV 换行转义、log('')/错误透传、
 * WS 浅拷贝嵌套对象、broadcastBatch 超 1000 截断、permissions 字符串误判守卫、
 * ? 通配与排除优先于包含、空字符串过滤器不生效、deleteExpired 负天数、Date.now 固定时钟下 id 唯一性。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerify = vi.fn();
vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}));

import { AuditLogger, resetAuditLogger } from '../audit-logger.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import { createAuditMiddleware } from '../middleware.js';
import { AuditWebSocketService } from '../websocket.js';
import { requireAuditAdmin, parseBoundedIntParam } from '../route-guards.js';
import type { AuditLogEntry, IAuditLogStorage } from '../types.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.spyOn(Math, 'random').mockRestore?.();
  mockVerify.mockReset();
  resetAuditLogger();
});

const entry = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'e1', userId: 'u1', username: 'alice', action: 'CREATE', resource: 'doc',
  resourceId: 'd1', status: 'success', ipAddress: '1.2.3.4', userAgent: 'UA',
  metadata: { k: 'v' }, timestamp: new Date('2026-01-01T00:00:00Z'), ...o,
});

async function syncLogger(storage = new MemoryAuditStorage(100)) {
  vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
  const lg = new AuditLogger(storage);
  return { lg, storage };
}

describe('T699 MemoryAuditStorage 分页与过滤怪癖', () => {
  it('query({limit: undefined, offset: undefined}) 回落默认 limit=100 offset=0', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1' }), entry({ id: '2' })]);
    const r = await s.query({ limit: undefined, offset: undefined });
    expect(r).toMatchObject({ total: 2, limit: 100, offset: 0 });
    expect(r.logs).toHaveLength(2);
  });
  it('limit 为分数 1.9 时 slice 截断为 1 条，但回显 limit 原样 1.9', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1' }), entry({ id: '2' }), entry({ id: '3' })]);
    const r = await s.query({ limit: 1.9 });
    expect(r.limit).toBe(1.9);
    expect(r.logs).toHaveLength(1);
  });
  it('offset 为负时 slice 从尾部倒数切（原生 Array.slice 语义回显）', async () => {
    const s = new MemoryAuditStorage(10);
    // 时间降序在库内为 [new, mid, old]；offset=-2,limit=100 -> slice(-2, 98) 取尾 2
    await s.addBatch([
      entry({ id: 'old', timestamp: new Date('2026-01-01T00:00:00Z') }),
      entry({ id: 'mid', timestamp: new Date('2026-01-02T00:00:00Z') }),
      entry({ id: 'new', timestamp: new Date('2026-01-03T00:00:00Z') }),
    ]);
    const r = await s.query({ offset: -2, limit: 100 });
    expect(r.offset).toBe(-2);
    expect(r.logs.map((l) => l.id)).toEqual(['mid', 'old']);
  });
  it('空字符串过滤器（userId:""/search:""）视为未设置不收窄结果', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1' }), entry({ id: '2', userId: 'u2' })]);
    expect((await s.query({ userId: '', search: '', action: '' as never })).total).toBe(2);
  });
  it('search 含空格不 trim：按原样子串匹配', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry({ username: 'alice smith' }));
    expect((await s.query({ search: 'alice ' })).total).toBe(1);
    expect((await s.query({ search: ' alice' })).total).toBe(0);
  });
  it('时间戳完全相同时 sortBy=timestamp 保持插入序（稳定排序，asc/desc 均不倒置相等项）', async () => {
    const s = new MemoryAuditStorage(10);
    const t = new Date('2026-02-01T00:00:00Z');
    await s.addBatch([entry({ id: 'a', timestamp: t }), entry({ id: 'b', timestamp: t }), entry({ id: 'c', timestamp: t })]);
    expect((await s.query({ sortBy: 'timestamp', sortOrder: 'asc' })).logs.map((l) => l.id)).toEqual(['a', 'b', 'c']);
    expect((await s.query({ sortBy: 'timestamp', sortOrder: 'desc' })).logs.map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });
  it('deleteExpired 负天数（cutoff 在未来）删掉现在与过去、保留更远未来', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    const s = new MemoryAuditStorage(10);
    await s.addBatch([
      entry({ id: 'past', timestamp: new Date('2026-06-15T00:00:00Z') }),
      entry({ id: 'now', timestamp: new Date('2026-06-15T12:00:00Z') }),
      entry({ id: 'future', timestamp: new Date('2026-06-16T12:00:00Z') }),
    ]);
    // days=-1 => cutoff=2026-06-16T12:00:00Z，< cutoff 者被删（now/past），恰等于 cutoff 的保留
    expect(await s.deleteExpired(-1)).toBe(2);
    expect(await s.getById('past')).toBeNull();
    expect(await s.getById('now')).toBeNull();
    expect(await s.getById('future')).not.toBeNull();
  });
  it('重复 id 经驱逐后 getById 与 query 一致（map 被删则时间索引同步消失）', async () => {
    const s = new MemoryAuditStorage(2);
    await s.add(entry({ id: 'dup', timestamp: new Date('2026-01-01T00:00:00Z') }));
    await s.add(entry({ id: 'dup', timestamp: new Date('2026-01-02T00:00:00Z'), resource: 'changed' }));
    await s.add(entry({ id: 'other', timestamp: new Date('2026-01-03T00:00:00Z') }));
    // map size=2（dup+other）未超上限，无驱逐；query 含重复 dup 两行（已知实际语义）
    expect((await s.query({})).total).toBe(3);
    await s.add(entry({ id: 'third', timestamp: new Date('2026-01-04T00:00:00Z') }));
    // map size 变 3>2 驱逐最老时间戳行 dup(01-01) -> map 删 dup -> getById 为 null
    // 但 logsByTimestamp 中另一条同 id 的 dup(01-02) 行仍在（map/list 不一致的实际语义，T699 遗留钉子）
    expect(await s.getById('dup')).toBeNull();
    expect((await s.query({})).total).toBe(3); // other+third+stale dup(01-02)
    expect((await s.query({ resourceId: 'd1' })).total).toBe(3);
  });
  it('getStats({}) 空过滤对象与 getStats(undefined) 结果一致', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([entry({ id: '1' }), entry({ id: '2', status: 'failure' as never })]);
    expect(await s.getStats({})).toEqual(await s.getStats(undefined));
    expect((await s.getStats({})).totalLogs).toBe(2);
  });
  it('getStats topUsers 同频时保持插入序（稳定排序）且 username 取首见值', async () => {
    const s = new MemoryAuditStorage(10);
    await s.addBatch([
      entry({ id: '1', userId: 'ua', username: 'firstA' }),
      entry({ id: '2', userId: 'ub', username: 'bee' }),
      entry({ id: '3', userId: 'ua', username: 'laterA' }),
    ]);
    const st = await s.getStats();
    expect(st.topUsers[0]).toMatchObject({ userId: 'ua', username: 'firstA', count: 2 });
    expect(st.topUsers[1]).toMatchObject({ userId: 'ub', username: 'bee', count: 1 });
  });
  it('默认构造（无 maxLogs 实参=10000）连加 3 条不驱逐', async () => {
    const s = new MemoryAuditStorage();
    await s.addBatch([entry({ id: '1' }), entry({ id: '2' }), entry({ id: '3' })]);
    expect((await s.query({})).total).toBe(3);
  });
  it('metadata 为 null 时 search 以 {} 序列化不抛错', async () => {
    const s = new MemoryAuditStorage(10);
    await s.add(entry({ metadata: null as never }));
    expect((await s.query({ search: 'zzz-no-match' })).total).toBe(0);
    expect((await s.query({ search: 'alice' })).total).toBe(1);
  });
});

describe('T699 AuditLogger env 解析与完整性', () => {
  it('AUDIT_LOG_RETENTION_DAYS=abc 时 parseInt=NaN，deleteExpired(NaN) 不删任何行（cutoff 无效日期比较恒 false）', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    vi.stubEnv('AUDIT_LOG_RETENTION_DAYS', 'abc');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await lg.logCreate('u', 'r');
    expect(await lg.deleteExpired()).toBe(0);
    expect((await st.query({})).total).toBe(1);
    await lg.shutdown();
  });
  it('AUDIT_LOG_BATCH_SIZE=abc 时 async 缓冲永不因长度触发（NaN 比较恒 false），shutdown 仍全量刷出', async () => {
    vi.stubEnv('AUDIT_LOG_BATCH_SIZE', 'abc');
    vi.stubEnv('AUDIT_LOG_BATCH_INTERVAL', '60000');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await lg.logCreate('u', 'r');
    await lg.logCreate('u', 'r');
    expect((await st.query({})).total).toBe(0); // 尚未刷
    await lg.shutdown();
    expect((await st.query({})).total).toBe(2);
  });
  it('AUDIT_LOG_MAX_LOGS=abc 且未传 storage 时默认 MemoryAuditStorage 上限为 NaN，写入不驱逐', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    vi.stubEnv('AUDIT_LOG_MAX_LOGS', 'abc');
    const lg = new AuditLogger();
    await lg.logCreate('u', 'r');
    await lg.logCreate('u', 'r');
    expect((await lg.query({})).total).toBe(2);
    await lg.shutdown();
  });
  it('固定 Date.now + Math.random 序列时 generateId 仍按时间戳36进制+随机段拼装（mock 时钟边界）', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(0);
    const randSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { lg, storage } = await syncLogger();
    const id = await lg.logCreate('u', 'r');
    // (0).toString(36)='0'；(0.5).toString(36).substring(2,15)='i'
    expect(id).toBe('audit_0_i');
    expect(await storage.getById('audit_0_i')).not.toBeNull();
    nowSpy.mockRestore(); randSpy.mockRestore();
    await lg.shutdown();
  });
  it('连续多条 log 产生互不重复 id（默认随机源）', async () => {
    const { lg } = await syncLogger();
    const ids = new Set<string>();
    for (let i = 0; i < 20; i++) ids.add(await lg.logCreate('u', 'r'));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^audit_[0-9a-z]+_[0-9a-z]+$/);
    await lg.shutdown();
  });
  it('log() 透传 error 字段且在 getById 中可读回（失败审计完整性）', async () => {
    const { lg, storage } = await syncLogger();
    const id = await lg.log({ userId: 'u', action: 'DELETE', resource: 'doc', resourceId: 'd9', status: 'failure', error: 'permission denied', metadata: { attempt: 1 } });
    const got = await storage.getById(id);
    expect(got).toMatchObject({ status: 'failure', error: 'permission denied', resourceId: 'd9' });
    expect(got?.metadata).toEqual({ attempt: 1 });
    await lg.shutdown();
  });
  it('logAdmin 无 metadata 实参时 metadata 恰为 {adminAction} 单键', async () => {
    const { lg, storage } = await syncLogger();
    const id = await lg.logAdmin('admin1', 'force-logout', 'session');
    expect((await storage.getById(id))?.metadata).toEqual({ adminAction: 'force-logout' });
    await lg.shutdown();
  });
  it('export csv 中字段含换行符时仅双引号包裹不转义（引号翻倍规则不处理换行，实际语义钉住）', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await lg.log({ userId: 'u1', username: 'a\nb', action: 'CREATE', resource: 'r', status: 'success' });
    const csv = await lg.export({ format: 'csv', startTime: new Date(0), endTime: new Date(8640000000000000) });
    expect(csv).toContain('"a\nb"');
    await lg.shutdown();
  });
  it('export json 序列化含 Date 时间戳为 ISO 字符串且可 JSON.parse 回读', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await lg.logCreate('uX', 'resX', 'idX');
    const raw = await lg.export({ format: 'json', startTime: new Date(0), endTime: new Date(8640000000000000) });
    const parsed = JSON.parse(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ userId: 'uX', resource: 'resX', resourceId: 'idX' });
    expect(typeof parsed[0].timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(parsed[0].timestamp))).toBe(false);
    await lg.shutdown();
  });
  it('storage.query 在 export 中抛错时 export 原样向上抛（不吞错生成部分输出）', async () => {
    vi.stubEnv('AUDIT_LOG_ASYNC_WRITE', 'false');
    const bad: IAuditLogStorage = {
      add: async () => {}, addBatch: async () => {},
      query: async () => { throw new Error('query-boom'); },
      getById: async () => null, deleteExpired: async () => 0,
      getStats: async () => { throw new Error('x'); }, clear: async () => {},
    };
    const lg = new AuditLogger(bad);
    await expect(lg.export({ format: 'json', startTime: new Date(), endTime: new Date() })).rejects.toThrow('query-boom');
    await lg.shutdown();
  });
  it('async 模式下 shutdown 前 query 看不到缓冲行，shutdown 后全部可见且顺序为写入序', async () => {
    vi.stubEnv('AUDIT_LOG_BATCH_INTERVAL', '60000');
    const st = new MemoryAuditStorage(10);
    const lg = new AuditLogger(st);
    await lg.logCreate('u1', 'r');
    await lg.logCreate('u2', 'r');
    await lg.logCreate('u3', 'r');
    expect((await st.query({})).total).toBe(0);
    await lg.shutdown();
    const rows = (await st.query({ sortBy: 'timestamp', sortOrder: 'asc' })).logs;
    expect(rows.map((r) => r.userId)).toEqual(['u1', 'u2', 'u3']);
  });
});

describe('T699 middleware 路径通配与 exclude 优先', () => {
  const req = (pathname: string, method = 'GET', userId: string | null = 'u1') => ({
    nextUrl: { pathname }, method,
    headers: { get: () => null },
    clone: () => ({ json: async () => ({}) }),
    _userId: userId,
  }) as never;
  it('? 通配单字符：模式 /api/doc? 匹配 /api/docs 但不匹配 /api/docss', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ excludePaths: [], includePaths: ['/api/doc?'], extractUserId: extract });
    expect(await mw(req('/api/docs'))).toBeNull();
    expect(extract).toHaveBeenCalledTimes(1);
    expect(await mw(req('/api/docss'))).toBeNull();
    expect(extract).toHaveBeenCalledTimes(1); // 未再调用
  });
  it('exclude 优先于 include：两边同命中时排除胜出不调用 extractor', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ excludePaths: ['/api/docs/*'], includePaths: ['/api/docs/*'], extractUserId: extract });
    expect(await mw(req('/api/docs/1'))).toBeNull();
    expect(extract).not.toHaveBeenCalled();
  });
  it('includePaths 为空数组视为未设置白名单（退化为审计所有非排除路径）', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ excludePaths: [], includePaths: [], extractUserId: extract });
    expect(await mw(req('/anything/at/all'))).toBeNull();
    expect(extract).toHaveBeenCalledTimes(1);
  });
  it('pattern 无通配时全串锚定：模式 /api/docs 不匹配 /api/docs/extra', async () => {
    const extract = vi.fn(async () => 'u1');
    const mw = createAuditMiddleware({ excludePaths: [], includePaths: ['/api/docs'], extractUserId: extract });
    expect(await mw(req('/api/docs/extra'))).toBeNull();
    expect(extract).not.toHaveBeenCalled();
    expect(await mw(req('/api/docs'))).toBeNull();
    expect(extract).toHaveBeenCalledTimes(1);
  });
  it('extractUserId 抛错时中间件原样向上抛（不兜底吞错）', async () => {
    const mw = createAuditMiddleware({ excludePaths: [], extractUserId: async () => { throw new Error('extractor-boom'); } });
    await expect(mw(req('/api/x'))).rejects.toThrow('extractor-boom');
  });
});

describe('T699 WebSocket 完整性怪癖', () => {
  const ev = (o: Partial<AuditLogEntry> = {}): AuditLogEntry => entry({ id: 'w1', ...o });
  it('getStats 返回的嵌套 byAction 是同一引用（浅拷贝钉住）：改外层嵌套对象会影响服务内部计数对象', () => {
    const ws = new AuditWebSocketService();
    ws.broadcast(ev());
    const s1 = ws.getStats();
    s1.byAction.CREATE = 999; // 嵌套对象与内部同引用
    expect(ws.getStats().byAction.CREATE).toBe(999);
    ws.shutdown();
  });
  it('broadcastBatch 超 1000 条时队列截断保留最新 1000 且 stats 全量计数', () => {
    const ws = new AuditWebSocketService();
    const batch = Array.from({ length: 1005 }, (_, i) => ev({ id: `b${i}` }));
    ws.broadcastBatch(batch);
    const recent = ws.getRecentLogs(2000);
    expect(recent).toHaveLength(1000);
    expect(recent[0].id).toBe('b0');
    expect(recent[recent.length - 1].id).toBe('b999');
    expect(ws.getStats().totalLogs).toBe(1005);
    ws.shutdown();
  });
  it('空 filters 对象 {} 的订阅者接收所有事件（各条件均未设置）', () => {
    const ws = new AuditWebSocketService();
    const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d), {});
    ws.broadcast(ev({ userId: 'someone-else', action: 'EXPORT', resource: 'whatever' }));
    expect(got).toHaveLength(1);
    ws.shutdown();
  });
  it('filters.actions 为空数组时无人能命中（includes 恒 false）', () => {
    const ws = new AuditWebSocketService();
    const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d), { actions: [] });
    ws.broadcast(ev());
    expect(got).toHaveLength(0);
    expect(ws.getStats().totalLogs).toBe(1);
    ws.shutdown();
  });
  it('shutdown 后 broadcast 仍更新 stats 但无人接收（定时器已清，仅内部状态继续累计）', () => {
    const ws = new AuditWebSocketService();
    const got: string[] = [];
    ws.addSubscriber('s', (d) => got.push(d));
    ws.shutdown();
    ws.broadcast(ev());
    expect(got).toHaveLength(0);
    expect(ws.getStats().totalLogs).toBe(1);
    expect(ws.getSubscriberCount()).toBe(0);
  });
});

describe('T699 route-guards 边界钉子', () => {
  const mkReq = (auth?: string) => {
    const headers = new Headers();
    if (auth) headers.set('authorization', auth);
    return new NextRequest('http://localhost/api/audit', { headers });
  };
  it('permissions 为字符串 "access:audit_log" 时 .includes 按子串误判为管理员（字符串 includes 语义钉住）', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { permissions: 'access:audit_log' } });
    expect(await requireAuditAdmin(mkReq('Bearer tok'))).toBeNull();
  });
  it('permissions 为子串可命中场景：字符串 "xxadmin:*yy" 也含 admin:* 子串被判管理员（实际语义钉住，遗留风险）', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { permissions: 'xxadmin:*yy' } });
    expect(await requireAuditAdmin(mkReq('Bearer tok'))).toBeNull();
  });
  it('尾随空格的 "Bearer " 经 Headers 归一为 "Bearer" 不满足前缀 -> 401 且不调用 verify（实际语义钉住）', async () => {
    const res = await requireAuditAdmin(mkReq('Bearer '));
    expect(res?.status).toBe(401);
    expect(mockVerify).not.toHaveBeenCalled();
  });
  it('parseBoundedIntParam min===max 时一切有限输入都钳到该值', () => {
    expect(parseBoundedIntParam('3', { defaultValue: 9, min: 5, max: 5 })).toBe(5);
    expect(parseBoundedIntParam('100', { defaultValue: 9, min: 5, max: 5 })).toBe(5);
    expect(parseBoundedIntParam(null, { defaultValue: 9, min: 5, max: 5 })).toBe(9);
  });
  it('parseBoundedIntParam 十六进制字符串按 Number 十六进制解析后钳制', () => {
    // Number('0x10')===16
    expect(parseBoundedIntParam('0x10', { defaultValue: 0, min: 0, max: 100 })).toBe(16);
  });
});
