/**
 * T558 — builtin 插件零覆盖补齐（Cache / Auth / Logging / Webhook）
 * 真实引用生产实现；外部边界仅 stub：context.logger/storage、全局 fetch、定时器(fake timers)。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CachePlugin } from '../builtin/plugins/CachePlugin';
import { AuthPlugin } from '../builtin/plugins/AuthPlugin';
import { LoggingPlugin } from '../builtin/plugins/LoggingPlugin';
import { WebhookPlugin } from '../builtin/plugins/WebhookPlugin';

function makeContext() {
  const store = new Map<string, unknown>();
  const storage = {
    get: vi.fn(async (k: string) => store.get(k)),
    set: vi.fn(async (k: string, v: unknown) => { store.set(k, v); }),
    delete: vi.fn(async (k: string) => { store.delete(k); }),
    clear: vi.fn(async () => { store.clear(); }),
    has: vi.fn(async (k: string) => store.has(k)),
    keys: vi.fn(async () => Array.from(store.keys())),
  };
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), log: vi.fn() };
  return { ctx: { logger, storage } as any, store };
}

describe('CachePlugin (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('set/get/has/delete 正常路径 + 未知 action 抛错', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx); await p.start();
    expect(await p.execute('set', { key: 'a', value: 42 })).toEqual({ success: true });
    expect(await p.execute('get', { key: 'a' })).toBe(42);
    expect(await p.execute('has', { key: 'a' })).toBe(true);
    expect(await p.execute('get', { key: 'absent' })).toBeUndefined();
    expect(await p.execute('has', { key: 'absent' })).toBe(false);
    expect(await p.execute('delete', { key: 'a' })).toEqual({ success: true });
    expect(await p.execute('delete', { key: 'a' })).toEqual({ success: false });
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
  });

  it('边界：条目过期后 get/has 返回未命中并回收（fake timers）', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'e', value: 'v', ttl: 5 }); // 5s
    expect(await p.execute('get', { key: 'e' })).toBe('v');
    vi.setSystemTime(Date.now() + 6000);
    expect(await p.execute('get', { key: 'e' })).toBeUndefined();
    expect(await p.execute('has', { key: 'e' })).toBe(false);
    const s: any = await p.execute('stats');
    expect(s.misses).toBeGreaterThanOrEqual(1);
  });

  it('边界：stats 空缓存 hitRate=0、keys/invalidate 通配删除、clear 计数', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin(); await p.init(ctx);
    expect((await p.execute('stats') as any).hitRate).toBe(0);
    await p.execute('set', { key: 'user:1', value: 1 });
    await p.execute('set', { key: 'user:2', value: 2 });
    await p.execute('set', { key: 'other', value: 3 });
    expect(await p.execute('keys')).toEqual(expect.arrayContaining(['user:1', 'user:2', 'other']));
    expect(await p.execute('invalidate', { pattern: 'user:*' })).toEqual({ count: 2 });
    expect(await p.execute('keys')).toEqual(['other']);
    expect(await p.execute('clear')).toEqual({ success: true, count: 1 });
    expect(await p.execute('keys')).toEqual([]);
  });

  it('回归：invalidate 模式中的正则元字符不应被当作正则（防注入/误删）', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin(); await p.init(ctx);
    await p.execute('set', { key: 'a.b', value: 1 });
    await p.execute('set', { key: 'axb', value: 2 });
    // 模式 'a.b' 字面只有一个点；若不转义正则，. 会匹配任意字符误删 axb
    expect(await p.execute('invalidate', { pattern: 'a.b' })).toEqual({ count: 1 });
    expect(await p.execute('keys')).toEqual(['axb']);
  });

  it('健康检查与指标反映命中率', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin(); await p.init(ctx);
    await p.execute('set', { key: 'k', value: 'v' });
    await p.execute('get', { key: 'k' });
    const h = await p.healthCheck();
    expect(h.status).toBe('healthy');
    expect(h.checks?.hitRate?.status).toBe('healthy');
    const m = await p.getMetrics();
    expect(m.successCount).toBeGreaterThanOrEqual(1);
  });
});

describe('AuthPlugin (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('注册→登录→verify→logout 全链路（正常）', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx); await p.start();
    const reg: any = await p.execute('register', { username: 'alice', email: 'a@x.com', password: 'Passw0rd' });
    expect(reg.success).toBe(true); expect(reg.userId).toBeTruthy();
    const login: any = await p.execute('login', { username: 'alice', password: 'Passw0rd' });
    expect(login.success).toBe(true); expect(login.token).toBeTruthy();
    const ver: any = await p.execute('verify', { token: login.token });
    expect(ver).toEqual({ success: true, userId: reg.userId });
    expect(await p.execute('checkRole', { userId: reg.userId, role: 'user' })).toBe(true);
    expect(await p.execute('checkRole', { userId: reg.userId, role: 'admin' })).toBe(false);
    expect(await p.execute('checkPermission', { userId: reg.userId, permission: 'db:read' })).toBe(false);
    expect(await p.execute('logout', { token: login.token })).toEqual({ success: true });
    expect(await p.execute('verify', { token: login.token })).toEqual({ success: false });
  });

  it('异常：弱密码被策略拒绝、重复注册拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx);
    const weak: any = await p.execute('register', { username: 'bob', email: 'b@x.com', password: 'abc' });
    expect(weak.success).toBe(false); expect(weak.error).toMatch(/at least 8/);
    const noUpper: any = await p.execute('register', { username: 'bob', email: 'b@x.com', password: 'passw0rd' });
    expect(noUpper.success).toBe(false); expect(noUpper.error).toMatch(/uppercase/);
    await p.execute('register', { username: 'bob', email: 'b@x.com', password: 'Passw0rd' });
    const dup: any = await p.execute('register', { username: 'bob', email: 'other@x.com', password: 'Passw0rd' });
    expect(dup).toEqual({ success: false, error: 'User already exists' });
  });

  it('异常：错密码累计 lockout 后拒绝正确密码（边界 maxAttempts=5）', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx);
    await p.execute('register', { username: 'carol', email: 'c@x.com', password: 'Passw0rd' });
    for (let i = 0; i < 5; i++) {
      const r: any = await p.execute('login', { username: 'carol', password: 'WrongPass1' });
      expect(r.success).toBe(false);
      expect(r.error).toBe('Invalid credentials');
    }
    const locked: any = await p.execute('login', { username: 'carol', password: 'Passw0rd' });
    expect(locked).toEqual({ success: false, error: 'Account locked' });
  });

  it('refresh 轮换 token：旧 token 失效、新 token 可验；未知 token 返回 false', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx);
    const reg: any = await p.execute('register', { username: 'dan', email: 'd@x.com', password: 'Passw0rd' });
    const login: any = await p.execute('login', { username: 'dan', password: 'Passw0rd' });
    expect(await p.execute('refresh', { token: 'nope' })).toEqual({ success: false });
    const refreshed: any = await p.execute('refresh', { token: login.token });
    expect(refreshed.success).toBe(true); expect(refreshed.token).not.toBe(login.token);
    expect(await p.execute('verify', { token: login.token })).toEqual({ success: false });
    expect(await p.execute('verify', { token: refreshed.token })).toEqual({ success: true, userId: reg.userId });
  });

  it('边界：过期会话 verify 失败；changePassword 校验旧密码与新策略；deleteUser 后登录失败', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx);
    const reg: any = await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const login: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    const badChange: any = await p.execute('changePassword', { userId: reg.userId, oldPassword: 'nope', newPassword: 'NewPass1' });
    expect(badChange.success).toBe(false);
    const weakChange: any = await p.execute('changePassword', { userId: reg.userId, oldPassword: 'Passw0rd', newPassword: 'x' });
    expect(weakChange.success).toBe(false); expect(weakChange.error).toMatch(/at least 8/);
    expect(await p.execute('changePassword', { userId: reg.userId, oldPassword: 'Passw0rd', newPassword: 'NewPass1' })).toEqual({ success: true });
    // 会话过期（sessionTimeout=3600s）：推进时间后 verify 失效
    vi.setSystemTime(Date.now() + (3600 + 10) * 1000);
    expect(await p.execute('verify', { token: login.token })).toEqual({ success: false });
    expect(await p.execute('deleteUser', { userId: reg.userId })).toEqual({ success: true });
    expect(await p.execute('deleteUser', { userId: reg.userId })).toEqual({ success: false });
    const after: any = await p.execute('login', { username: 'eve', password: 'NewPass1' });
    expect(after.success).toBe(false);
  });

  it('未知 action 抛错 + healthCheck/metrics 正常', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin(); await p.init(ctx);
    await expect(p.execute('nope', {})).rejects.toThrow('Unknown action');
    expect((await p.healthCheck()).status).toBe('healthy');
    const m = await p.getMetrics();
    expect(m.timestamp).toBeInstanceOf(Date);
  });
});

describe('LoggingPlugin (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('log/getLogs 按 level 过滤、低于阈值被拒、setLevel 后 debug 放行（正常+边界）', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin(); await p.init(ctx); await p.start();
    expect(await p.execute('log', { level: 'info', pluginId: 'a', message: 'hi' })).toEqual({ success: true });
    expect(await p.execute('log', { level: 'debug', pluginId: 'a', message: 'dbg' })).toEqual({ success: false }); // 默认 info 阈值
    expect(await p.execute('setLevel', 'debug')).toEqual({ success: true });
    expect(await p.execute('log', { level: 'debug', pluginId: 'a', message: 'dbg2' })).toEqual({ success: true });
    const all: any[] = await p.execute('getLogs', {});
    expect(all.map((l) => l.message)).toEqual(['hi', 'dbg2']);
    const onlyDebug: any[] = await p.execute('getLogs', { level: 'debug' });
    expect(onlyDebug).toHaveLength(1); expect(onlyDebug[0].message).toBe('dbg2');
    const limited: any[] = await p.execute('getLogs', { limit: 1 });
    expect(limited).toHaveLength(1); expect(limited[0].message).toBe('dbg2'); // slice(-limit) 取最近
    const stats: any = await p.execute('getStats');
    expect(stats.totalLogs).toBe(2); expect(stats.infoCount).toBe(1); expect(stats.debugCount).toBe(1);
  });

  it('异常：未知 action 抛错；空日志 getLogs 返回 []；clearLogs 计数', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin(); await p.init(ctx);
    expect(await p.execute('getLogs', {})).toEqual([]);
    expect(await p.execute('clearLogs')).toEqual({ success: true, count: 0 });
    await p.execute('log', { level: 'error', message: 'boom' });
    expect(await p.execute('clearLogs')).toEqual({ success: true, count: 1 });
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
    await p.stop(); // flush 空缓冲应安全返回
  });
});

describe('WebhookPlugin (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function okFetch() {
    // 声明真实 fetch 签名：零参实现会让 mock 元组被推断为 []，
    // 访问 mock.calls[0][1] 报 TS2493。
    return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      ({ ok: true, status: 200, text: async () => 'ok' } as any)
    );
  }

  it('createEndpoint→trigger→处理队列投递成功（正常，fetch 外部边界 stub）', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin(); await p.init(ctx); await p.start();
    (globalThis as any).fetch = okFetch();
    const ep: any = await p.execute('createEndpoint', { url: 'https://example.com/hook', events: ['order.created'] });
    expect(ep.id).toBeTruthy(); expect(ep.enabled).toBe(true);
    const trig: any = await p.execute('trigger', { event: 'order.created', payload: { id: 1 } });
    expect(trig.deliveries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1100); // init 的 1000ms 处理间隔
    const d: any = await p.execute('getDelivery', { id: trig.deliveries[0] });
    expect(d.status).toBe('success'); expect(d.attempts).toBe(1);
    const listed: any[] = await p.execute('listDeliveries', { endpointId: ep.id });
    expect(listed).toHaveLength(1);
    await p.stop();
  });

  it('边界：事件不匹配 / endpoint 禁用 时不投递；通配 * 匹配任意事件', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin(); await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    const ep: any = await p.execute('createEndpoint', { url: 'https://example.com/a', events: ['only.this'] });
    expect(await p.execute('trigger', { event: 'other.event', payload: {} })).toEqual({ deliveries: [] });
    await p.execute('updateEndpoint', { id: ep.id, enabled: false });
    expect(await p.execute('trigger', { event: 'only.this', payload: {} })).toEqual({ deliveries: [] });
    await p.execute('updateEndpoint', { id: ep.id, enabled: true, events: ['*'] });
    const t: any = await p.execute('trigger', { event: 'anything', payload: 1 });
    expect(t.deliveries).toHaveLength(1);
    expect(await p.execute('getEndpoint', { id: ep.id })).toMatchObject({ events: ['*'], enabled: true });
    expect(await p.execute('getEndpoint', { id: 'missing' })).toBeUndefined();
    expect(await p.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: true });
    expect(await p.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: false });
  });

  it('异常：HTTP 失败触发重试计数、达 maxRetries 后 status=failed；未知 delivery retry=false', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin(); await p.init(ctx);
    vi.spyOn(globalThis, 'fetch' as any).mockResolvedValue({ ok: false, status: 500, text: async () => 'err' } as any);
    const ep: any = await p.execute('createEndpoint', { url: 'https://example.com/fail', events: ['e1'] });
    const trig: any = await p.execute('trigger', { event: 'e1', payload: {} });
    // 驱动重试：处理间隔 + 退避 setTimeout（1000ms, 2000ms）以 fake timers 推进
    await vi.advanceTimersByTimeAsync(1200);
    await vi.advanceTimersByTimeAsync(1200);
    await vi.advanceTimersByTimeAsync(2200);
    await vi.advanceTimersByTimeAsync(2200);
    const d: any = await p.execute('getDelivery', { id: trig.deliveries[0] });
    expect(d.status).toBe('failed');
    expect(d.attempts).toBeGreaterThanOrEqual(1);
    expect(await p.execute('retryDelivery', { id: 'missing' })).toEqual({ success: false });
    expect(await p.execute('retryDelivery', { id: trig.deliveries[0] })).toEqual({ success: true });
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
    void ep;
  });

  it('签名开启且配置 secretKey 时带 X-Webhook-Signature 头', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    (p.config as any).config.secretKey = 'test-secret';
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', { url: 'https://example.com/s', events: ['s'] });
    await p.execute('trigger', { event: 's', payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = (fetchMock.mock.calls[0][1] as any).headers;
    expect(headers['X-Webhook-Signature']).toMatch(/^[0-9a-f]{64}$/);
  });
});
