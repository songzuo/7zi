/**
 * T686 — 内置插件（Logging / Cache / Auth / Webhook）覆盖补齐
 *
 * 真实引用生产实现：src/lib/plugins/builtin/plugins/*.ts
 * 外部边界仅 stub：context.logger / context.storage、全局 fetch、fs.promises.appendFile、定时器(fake timers)。
 * 不 mock 任何被测逻辑本身。
 *
 * 本文件同时是 T686 发现的真实缺陷的回归用例（见文件末尾 describe('T686 回归')）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fsModule from 'fs';
import { CachePlugin } from '../plugins/CachePlugin';
import { AuthPlugin } from '../plugins/AuthPlugin';
import { LoggingPlugin } from '../plugins/LoggingPlugin';
import { WebhookPlugin } from '../plugins/WebhookPlugin';

/* ------------------------------------------------------------------ */
/* 共用工具                                                            */
/* ------------------------------------------------------------------ */

function makeContext() {
  const store = new Map<string, unknown>();
  const storage = {
    get: vi.fn(async (k: string) => store.get(k)),
    set: vi.fn(async (k: string, v: unknown) => {
      store.set(k, v);
    }),
    delete: vi.fn(async (k: string) => {
      store.delete(k);
    }),
    clear: vi.fn(async () => {
      store.clear();
    }),
    has: vi.fn(async (k: string) => store.has(k)),
    keys: vi.fn(async () => Array.from(store.keys())),
  };
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    log: vi.fn(),
  };
  return { ctx: { logger, storage } as any, store, storage, logger };
}

function makeHookRegistry() {
  const registered: Array<{ hook: string; handler: any; config?: any }> = [];
  return {
    registered,
    register: vi.fn((hook: string, handler: any, config?: any) => {
      registered.push({ hook, handler, config });
    }),
    unregister: vi.fn(),
    getHandlers: vi.fn(() => []),
    execute: vi.fn(),
  } as any;
}

function okFetch() {
  return vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, text: async () => 'ok' } as any));
}

/* ================================================================== */
/* CachePlugin                                                        */
/* ================================================================== */

describe('CachePlugin (T686)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('set/get 往返写入与读取，key 原样作为缓存键', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    expect(await p.execute('set', { key: 'user:1', value: { n: 1 } })).toEqual({ success: true });
    expect(await p.execute('get', { key: 'user:1' })).toEqual({ n: 1 });
  });

  it('未命中返回 undefined 且 misses 计数 +1', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    expect(await p.execute('get', { key: 'nope' })).toBeUndefined();
    const s: any = await p.execute('stats');
    expect(s.misses).toBe(1);
    expect(s.hits).toBe(0);
  });

  it('命中后 hits 计数 +1 且 hitRate 正确', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'k', value: 1 });
    await p.execute('get', { key: 'k' });
    await p.execute('get', { key: 'absent' });
    const s: any = await p.execute('stats');
    expect(s.hits).toBe(1);
    expect(s.misses).toBe(1);
    expect(s.hitRate).toBeCloseTo(0.5);
  });

  it('ttl 覆盖默认配置：set 传入 ttl 生效', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'k', value: 'v', ttl: 10 });
    vi.setSystemTime(Date.now() + 11_000);
    expect(await p.execute('get', { key: 'k' })).toBeUndefined();
  });

  it('ttl=0 表示永不过期', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'forever', value: 'v', ttl: 0 });
    vi.setSystemTime(Date.now() + 10_000_000);
    expect(await p.execute('get', { key: 'forever' })).toBe('v');
  });

  it('过期条目 has() 返回 false 并从缓存移除', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'e', value: 1, ttl: 5 });
    vi.setSystemTime(Date.now() + 6000);
    expect(await p.execute('has', { key: 'e' })).toBe(false);
    expect(await p.execute('keys')).toEqual([]);
  });

  it('delete 已存在/不存在键分别返回 true/false', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'k', value: 1 });
    expect(await p.execute('delete', { key: 'k' })).toEqual({ success: true });
    expect(await p.execute('delete', { key: 'k' })).toEqual({ success: false });
  });

  it('clear 返回清空前条目数并清空', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    await p.execute('set', { key: 'b', value: 2 });
    expect(await p.execute('clear')).toEqual({ success: true, count: 2 });
    expect(await p.execute('keys')).toEqual([]);
  });

  it('keys 返回全部键', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    await p.execute('set', { key: 'b', value: 2 });
    expect((await p.execute('keys')) as string[]).toEqual(['a', 'b']);
  });

  it('invalidate 通配符批量删除并返回删除数', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'user:1', value: 1 });
    await p.execute('set', { key: 'user:2', value: 2 });
    await p.execute('set', { key: 'order:1', value: 3 });
    expect(await p.execute('invalidate', { pattern: 'user:*' })).toEqual({ count: 2 });
    expect(await p.execute('keys')).toEqual(['order:1']);
  });

  it('invalidate 模式中的正则元字符按字面处理（不误删）', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'a.b', value: 1 });
    await p.execute('set', { key: 'axb', value: 2 });
    expect(await p.execute('invalidate', { pattern: 'a.b' })).toEqual({ count: 1 });
    expect(await p.execute('keys')).toEqual(['axb']);
  });

  it('invalidate 无匹配返回 count 0', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    expect(await p.execute('invalidate', { pattern: 'zzz*' })).toEqual({ count: 0 });
    expect(await p.execute('keys')).toEqual(['a']);
  });

  it('LRU 策略：淘汰最久未访问的条目', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    (p.config as any).config.maxSize = 2;
    (p.config as any).config.strategy = 'lru';
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    await vi.advanceTimersByTimeAsync(10);
    await p.execute('set', { key: 'b', value: 2 });
    await vi.advanceTimersByTimeAsync(10);
    await p.execute('get', { key: 'a' }); // a 变为最近访问
    await vi.advanceTimersByTimeAsync(10);
    await p.execute('set', { key: 'c', value: 3 }); // 触发淘汰
    const keys = (await p.execute('keys')) as string[];
    expect(keys).toContain('a');
    expect(keys).toContain('c');
    expect(keys).not.toContain('b');
  });

  it('LFU 策略：淘汰命中次数最少的条目', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    (p.config as any).config.maxSize = 2;
    (p.config as any).config.strategy = 'lfu';
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    await p.execute('get', { key: 'a' });
    await p.execute('get', { key: 'a' });
    await p.execute('set', { key: 'b', value: 2 });
    await p.execute('get', { key: 'b' });
    await p.execute('set', { key: 'c', value: 3 }); // 触发淘汰
    const keys = (await p.execute('keys')) as string[];
    expect(keys).toContain('a');
    expect(keys).not.toContain('b');
  });

  it('FIFO 策略：淘汰最早写入的条目', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    (p.config as any).config.maxSize = 2;
    (p.config as any).config.strategy = 'fifo';
    await p.init(ctx);
    await p.execute('set', { key: 'a', value: 1 });
    await vi.advanceTimersByTimeAsync(10);
    await p.execute('set', { key: 'b', value: 2 });
    await vi.advanceTimersByTimeAsync(10);
    await p.execute('set', { key: 'c', value: 3 }); // 触发淘汰
    const keys = (await p.execute('keys')) as string[];
    expect(keys).not.toContain('a');
    expect(keys).toContain('b');
  });

  it('cleanup 定时器回收过期条目并累加 evictions', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'short', value: 1, ttl: 1 });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(60_000); // 触发 cleanup 间隔
    const s: any = await p.execute('stats');
    expect(s.evictions).toBeGreaterThanOrEqual(1);
    expect(await p.execute('keys')).toEqual([]);
  });

  it('registerHooks 注册 onCacheHit / onCacheMiss', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    const names = registry.registered.map((r: any) => r.hook);
    expect(names).toEqual(expect.arrayContaining(['onCacheHit', 'onCacheMiss']));
  });

  it('onCacheHit / onCacheMiss 钩子影响统计计数', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    const hit = registry.registered.find((r: any) => r.hook === 'onCacheHit')!;
    const miss = registry.registered.find((r: any) => r.hook === 'onCacheMiss')!;
    hit.handler({}, {});
    miss.handler({}, {});
    const s: any = await p.execute('stats');
    expect(s.hits).toBe(1);
    expect(s.misses).toBe(1);
  });

  it('healthCheck 反映缓存规模与命中率', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    const h = await p.healthCheck();
    expect(h.status).toBe('healthy');
    expect(h.checks?.memory?.message).toContain('Cache size: 0');
    expect(h.checks?.hitRate?.status).toBe('degraded'); // 无流量 hitRate=0
    await p.execute('set', { key: 'k', value: 1 });
    await p.execute('get', { key: 'k' });
    await p.execute('get', { key: 'k' });
    const h2 = await p.healthCheck();
    expect(h2.checks?.hitRate?.status).toBe('healthy');
  });

  it('getMetrics 汇总 hits/misses 为 executionCount', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.execute('set', { key: 'k', value: 1 });
    await p.execute('get', { key: 'k' });
    await p.execute('get', { key: 'x' });
    const m = await p.getMetrics();
    expect(m.executionCount).toBe(2);
    expect(m.successCount).toBe(1);
    expect(m.failureCount).toBe(1);
    expect(m.timestamp).toBeInstanceOf(Date);
  });

  it('stop / destroy 清空缓存内容', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await p.start();
    await p.execute('set', { key: 'k', value: 1 });
    await p.stop();
    expect(await p.execute('keys')).toEqual([]);
    await p.execute('set', { key: 'k2', value: 1 });
    await p.destroy();
    expect(await p.execute('keys')).toEqual([]);
  });

  it('未知 action 抛 Unknown action 错误', async () => {
    const { ctx } = makeContext();
    const p = new CachePlugin();
    await p.init(ctx);
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
  });
});

/* ================================================================== */
/* AuthPlugin                                                         */
/* ================================================================== */

describe('AuthPlugin (T686)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('register 成功后写入 password:<userId> 哈希（不存明文）', async () => {
    const { ctx, storage, store } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'alice',
      email: 'a@x.com',
      password: 'Passw0rd',
    });
    expect(r.success).toBe(true);
    expect(storage.set).toHaveBeenCalled();
    const stored = store.get(`password:${r.userId}`);
    expect(stored).toBeTruthy();
    expect(stored).not.toBe('Passw0rd');
    expect(String(stored)).toHaveLength(64); // sha256 hex
  });

  it('register 用户名重复被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'bob', email: 'b@x.com', password: 'Passw0rd' });
    const dup: any = await p.execute('register', {
      username: 'bob',
      email: 'other@x.com',
      password: 'Passw0rd',
    });
    expect(dup).toEqual({ success: false, error: 'User already exists' });
  });

  it('register 邮箱重复被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'u1', email: 'same@x.com', password: 'Passw0rd' });
    const dup: any = await p.execute('register', {
      username: 'u2',
      email: 'same@x.com',
      password: 'Passw0rd',
    });
    expect(dup).toEqual({ success: false, error: 'User already exists' });
  });

  it('密码策略：长度不足被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', { username: 'x', email: 'x@x.com', password: 'Ab1' });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/at least 8/);
  });

  it('密码策略：缺大写/小写/数字分别被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const noUpper: any = await p.execute('register', {
      username: 'a',
      email: 'a@x.com',
      password: 'passw0rd',
    });
    expect(noUpper.error).toMatch(/uppercase/);
    const noLower: any = await p.execute('register', {
      username: 'b',
      email: 'b@x.com',
      password: 'PASSW0RD',
    });
    expect(noLower.error).toMatch(/lowercase/);
    const noNum: any = await p.execute('register', {
      username: 'c',
      email: 'c@x.com',
      password: 'Password',
    });
    expect(noNum.error).toMatch(/numbers/);
  });

  it('密码策略：requireSpecialChars 开启时特殊字符必填', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    (p.config as any).config.passwordPolicy.requireSpecialChars = true;
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'd',
      email: 'd@x.com',
      password: 'Passw0rd',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/special characters/);
    const ok: any = await p.execute('register', {
      username: 'd',
      email: 'd@x.com',
      password: 'Passw0rd!',
    });
    expect(ok.success).toBe(true);
  });

  it('login 成功返回 token 且 logins 计数 +1', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const r: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    expect(r.success).toBe(true);
    expect(r.token).toBeTruthy();
    const s: any = await p.execute('stats');
    expect(s.logins).toBe(1);
    expect(s.sessionsCreated).toBe(1);
  });

  it('login 用户不存在返回 Invalid credentials', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('login', { username: 'ghost', password: 'Passw0rd' });
    expect(r).toEqual({ success: false, error: 'Invalid credentials' });
  });

  it('login 密码错误计入 failedAttempts', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const r: any = await p.execute('login', { username: 'eve', password: 'WrongPass1' });
    expect(r.success).toBe(false);
    const s: any = await p.execute('stats');
    expect(s.failedAttempts).toBe(1);
  });

  it('连续失败达到 maxAttempts 后账号锁定，正确密码也被拒', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    for (let i = 0; i < 5; i++) {
      const r: any = await p.execute('login', { username: 'eve', password: 'WrongPass1' });
      expect(r.error).toBe('Invalid credentials');
    }
    const locked: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    expect(locked).toEqual({ success: false, error: 'Account locked' });
  });

  it('锁定到期后可以重新登录成功', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    for (let i = 0; i < 5; i++) {
      await p.execute('login', { username: 'eve', password: 'WrongPass1' });
    }
    await vi.setSystemTime(Date.now() + 900_000 + 1000); // lockoutDuration=900s
    const r: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    expect(r.success).toBe(true);
  });

  it('logout 后 token 失效，logouts 计数 +1', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    expect(await p.execute('logout', { token: l.token })).toEqual({ success: true });
    expect(await p.execute('verify', { token: l.token })).toEqual({ success: false });
    const s: any = await p.execute('stats');
    expect(s.logouts).toBe(1);
  });

  it('logout 未知 token 也返回 success（幂等）', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    expect(await p.execute('logout', { token: 'nope' })).toEqual({ success: true });
    const s: any = await p.execute('stats');
    expect(s.logouts).toBe(0);
  });

  it('verify 未知 token 返回 success=false', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    expect(await p.execute('verify', { token: 'nope' })).toEqual({ success: false });
  });

  it('verify 过期会话失败并累加 sessionsExpired', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    await vi.setSystemTime(Date.now() + 3601_000); // sessionTimeout=3600s
    expect(await p.execute('verify', { token: l.token })).toEqual({ success: false });
    const s: any = await p.execute('stats');
    expect(s.sessionsExpired).toBe(1);
  });

  it('cleanup 定时器回收过期会话', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    await vi.setSystemTime(Date.now() + 3601_000);
    await vi.advanceTimersByTimeAsync(60_000); // cleanup 间隔
    expect(await p.execute('verify', { token: l.token })).toEqual({ success: false });
    const s: any = await p.execute('stats');
    expect(s.sessionsExpired).toBeGreaterThanOrEqual(1);
  });

  it('refresh 生成新 token 且旧 token 立即失效', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    const r: any = await p.execute('refresh', { token: l.token });
    expect(r.success).toBe(true);
    expect(r.token).not.toBe(l.token);
    expect(await p.execute('verify', { token: l.token })).toEqual({ success: false });
    expect((await p.execute('verify', { token: r.token })) as any).toMatchObject({ success: true });
  });

  it('refresh 未知 token 返回 success=false', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    expect(await p.execute('refresh', { token: 'nope' })).toEqual({ success: false });
  });

  it('getUser 按 userId 返回用户对象', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
      roles: ['admin'],
    });
    const u: any = await p.execute('getUser', { userId: r.userId });
    expect(u.username).toBe('eve');
    expect(u.roles).toEqual(['admin']);
    expect(u.permissions).toEqual([]);
  });

  it('getUser 未知 userId 返回 undefined', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    expect(await p.execute('getUser', { userId: 'nope' })).toBeUndefined();
  });

  it('updateUser 未知用户返回 success=false', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    expect(await p.execute('updateUser', { userId: 'nope', username: 'x' })).toEqual({
      success: false,
    });
  });

  it('changePassword 旧密码错误被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    const bad: any = await p.execute('changePassword', {
      userId: r.userId,
      oldPassword: 'WrongPass1',
      newPassword: 'NewPass1',
    });
    expect(bad).toEqual({ success: false, error: 'Invalid old password' });
  });

  it('changePassword 新密码不满足策略被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    const weak: any = await p.execute('changePassword', {
      userId: r.userId,
      oldPassword: 'Passw0rd',
      newPassword: 'weak',
    });
    expect(weak.success).toBe(false);
    expect(weak.error).toMatch(/at least 8/);
  });

  it('changePassword 成功后可用新密码登录、旧密码失效', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    expect(
      await p.execute('changePassword', {
        userId: r.userId,
        oldPassword: 'Passw0rd',
        newPassword: 'NewPass1',
      }),
    ).toEqual({ success: true });
    const ok: any = await p.execute('login', { username: 'eve', password: 'NewPass1' });
    expect(ok.success).toBe(true);
    const old: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    expect(old.success).toBe(false);
  });

  it('deleteUser 同时清理密码存储', async () => {
    const { ctx, storage, store } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    expect(await p.execute('deleteUser', { userId: r.userId })).toEqual({ success: true });
    expect(store.has(`password:${r.userId}`)).toBe(false);
    expect(storage.delete).toHaveBeenCalledWith(`password:${r.userId}`);
    expect(await p.execute('deleteUser', { userId: r.userId })).toEqual({ success: false });
  });

  it('checkRole / checkPermission 依据用户数据判定', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
      roles: ['admin'],
    });
    expect(await p.execute('checkRole', { userId: r.userId, role: 'admin' })).toBe(true);
    expect(await p.execute('checkRole', { userId: r.userId, role: 'guest' })).toBe(false);
    expect(await p.execute('checkRole', { userId: 'nope', role: 'admin' })).toBe(false);
    expect(await p.execute('checkPermission', { userId: r.userId, permission: 'x' })).toBe(false);
    expect(await p.execute('checkPermission', { userId: 'nope', permission: 'x' })).toBe(false);
  });

  it('registerHooks 注册三个认证钩子', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    expect(registry.registered.map((r: any) => r.hook)).toEqual(
      expect.arrayContaining(['onAuthAttempt', 'onAuthSuccess', 'onAuthFailure']),
    );
  });

  it('onAuthSuccess / onAuthFailure 钩子更新统计', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onAuthSuccess')!.handler({}, {});
    registry.registered.find((r: any) => r.hook === 'onAuthFailure')!.handler({}, {});
    const s: any = await p.execute('stats');
    expect(s.logins).toBe(1);
    expect(s.failedAttempts).toBe(1);
  });

  it('healthCheck 汇报会话与用户数', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const h = await p.healthCheck();
    expect(h.status).toBe('healthy');
    expect(h.checks?.users?.message).toContain('Registered users: 1');
  });

  it('getMetrics 汇总登录/登出/失败计数', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    await p.execute('logout', { token: l.token });
    const m = await p.getMetrics();
    expect(m.executionCount).toBe(2);
    expect(m.successCount).toBe(1);
    expect(m.timestamp).toBeInstanceOf(Date);
  });

  it('stop 清空会话、destroy 清空全部状态', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await p.execute('register', { username: 'eve', email: 'e@x.com', password: 'Passw0rd' });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    await p.stop();
    expect(await p.execute('verify', { token: l.token })).toEqual({ success: false });
    await p.destroy();
    expect(await p.execute('getUser', { userId: 'x' })).toBeUndefined();
  });

  it('未知 action 抛 Unknown action 错误', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
  });
});

/* ================================================================== */
/* LoggingPlugin                                                      */
/* ================================================================== */

describe('LoggingPlugin (T686)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('默认 level=info，debug 日志被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    expect(await p.execute('log', { level: 'debug', message: 'd' })).toEqual({ success: false });
    expect(await p.execute('log', { level: 'info', message: 'i' })).toEqual({ success: true });
  });

  it('setLevel 提升阈值后 debug 被接受', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('setLevel', 'debug');
    expect(await p.execute('log', { level: 'debug', message: 'd' })).toEqual({ success: true });
  });

  it('setLevel 提升到 error 后 info/warn 被拒绝', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('setLevel', 'error');
    expect(await p.execute('log', { level: 'warn', message: 'w' })).toEqual({ success: false });
    expect(await p.execute('log', { level: 'error', message: 'e' })).toEqual({ success: true });
  });

  it('未传 level 默认按 info 记录', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { message: 'hello' });
    const logs: any[] = await p.execute('getLogs', {});
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe('info');
    expect(logs[0].pluginId).toBe('system');
    expect(logs[0].message).toBe('hello');
  });

  it('getLogs 按 pluginId 过滤', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { pluginId: 'a', message: '1' });
    await p.execute('log', { pluginId: 'b', message: '2' });
    const logs: any[] = await p.execute('getLogs', { pluginId: 'b' });
    expect(logs).toHaveLength(1);
    expect(logs[0].message).toBe('2');
  });

  it('getLogs 按时间区间过滤', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { message: 'early' });
    await vi.advanceTimersByTimeAsync(1000);
    const mid = new Date();
    await vi.advanceTimersByTimeAsync(1000);
    await p.execute('log', { message: 'late' });
    const logs: any[] = await p.execute('getLogs', { startDate: mid });
    expect(logs).toHaveLength(1);
    expect(logs[0].message).toBe('late');
    const before: any[] = await p.execute('getLogs', { endDate: mid });
    expect(before).toHaveLength(1);
    expect(before[0].message).toBe('early');
  });

  it('getLogs limit 返回最近 N 条', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    for (const m of ['1', '2', '3']) {
      await p.execute('log', { message: m });
    }
    const logs: any[] = await p.execute('getLogs', { limit: 2 });
    expect(logs.map((l) => l.message)).toEqual(['2', '3']);
  });

  it('getStats 分类计数各日志级别', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('setLevel', 'debug');
    await p.execute('log', { level: 'debug', message: 'd' });
    await p.execute('log', { level: 'info', message: 'i' });
    await p.execute('log', { level: 'warn', message: 'w' });
    await p.execute('log', { level: 'error', message: 'e' });
    const s: any = await p.execute('getStats');
    expect(s.totalLogs).toBe(4);
    expect(s.debugCount).toBe(1);
    expect(s.infoCount).toBe(1);
    expect(s.warnCount).toBe(1);
    expect(s.errorCount).toBe(1);
  });

  it('clearLogs 返回清空条数', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { message: 'x' });
    expect(await p.execute('clearLogs')).toEqual({ success: true, count: 1 });
    expect(await p.execute('getLogs', {})).toEqual([]);
  });

  it('registerHooks 注册 onLog / onError（priority=100）', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    const names = registry.registered.map((r: any) => r.hook);
    expect(names).toEqual(expect.arrayContaining(['onLog', 'onError']));
    expect(registry.registered[0].config).toEqual({ priority: 100 });
  });

  it('onLog 钩子写入缓冲与统计', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onLog')!.handler({}, {
      level: 'info',
      pluginId: 'hook',
      message: 'from-hook',
    });
    const logs: any[] = await p.execute('getLogs', {});
    expect(logs).toHaveLength(1);
    expect(logs[0].pluginId).toBe('hook');
  });

  it('onError 钩子记录 error 级别与错误栈', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onError')!.handler({}, {
      pluginId: 'hook',
      error: { message: 'boom', stack: 'STACK' },
    });
    const logs: any[] = await p.execute('getLogs', { level: 'error' });
    expect(logs).toHaveLength(1);
    expect(logs[0].message).toBe('boom');
    expect(logs[0].meta.error).toBe('STACK');
  });

  it('onError 钩子缺 error 时使用兜底消息', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onError')!.handler({}, {});
    const logs: any[] = await p.execute('getLogs', {});
    expect(logs[0].message).toBe('Unknown error');
  });

  it('缓冲写满触发 flush 并输出到 console transport', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.bufferSize = 2;
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await p.init(ctx);
    await p.execute('log', { message: 'a' });
    await p.execute('log', { message: 'b' });
    await vi.advanceTimersByTimeAsync(1);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(String(spy.mock.calls[0][0])).toContain('"message":"a"');
  });

  it('file transport 通过 fs.appendFile 落盘', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.transports = [
      { type: 'file', enabled: true, config: { path: '/tmp/t686-plugin.log' } },
    ];
    const append = vi
      .spyOn(fsModule.promises, 'appendFile')
      .mockResolvedValue(undefined as any);
    await p.init(ctx);
    await p.execute('log', { message: 'to-file' });
    await p.stop(); // stop 触发 flush
    expect(append).toHaveBeenCalledTimes(1);
    const [pathArg, contentArg] = append.mock.calls[0] as any[];
    expect(pathArg).toBe('/tmp/t686-plugin.log');
    expect(String(contentArg)).toContain('to-file');
  });

  it('http transport 通过 fetch POST 发送原始日志数组', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.transports = [
      { type: 'http', enabled: true, config: { url: 'https://log.example.com/ingest' } },
    ];
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.init(ctx);
    await p.execute('log', { message: 'to-http' });
    await p.stop();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [urlArg, initArg] = fetchMock.mock.calls[0] as any[];
    expect(urlArg).toBe('https://log.example.com/ingest');
    expect(initArg.method).toBe('POST');
    expect(JSON.parse(initArg.body)).toHaveLength(1);
  });

  it('禁用（enabled=false）的 transport 不投递', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.transports = [
      { type: 'http', enabled: false, config: { url: 'https://log.example.com/ingest' } },
    ];
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.init(ctx);
    await p.execute('log', { message: 'x' });
    await p.stop();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('format=text 输出 [时间] [级别] [插件] 消息', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.format = 'text';
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await p.init(ctx);
    await p.execute('log', { pluginId: 'p1', message: 'hello' });
    await p.stop();
    const out = String(spy.mock.calls[0][0]);
    expect(out).toMatch(/\[INFO\] \[p1\] hello/);
  });

  it('format=pretty 输出带 ANSI 颜色码', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.format = 'pretty';
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await p.init(ctx);
    await p.execute('log', { level: 'error', pluginId: 'p1', message: 'oops' });
    await p.stop();
    const out = String(spy.mock.calls[0][0]);
    expect(out).toContain('\x1b[31m');
    expect(out).toContain('oops');
  });

  it('format=json 输出可反序列化的 JSON', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    (p.config as any).config.format = 'json';
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await p.init(ctx);
    await p.execute('log', { pluginId: 'p1', message: 'json-msg' });
    await p.stop();
    const parsed = JSON.parse(String(spy.mock.calls[0][0]));
    expect(parsed.message).toBe('json-msg');
    expect(parsed.level).toBe('info');
  });

  it('healthCheck 汇报缓冲大小', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    const h = await p.healthCheck();
    expect(h.status).toBe('healthy');
    expect(h.checks?.buffer?.message).toContain('Buffer size: 0');
  });

  it('getMetrics 以 totalLogs 作为 executionCount', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { message: 'x' });
    const m = await p.getMetrics();
    expect(m.executionCount).toBe(1);
    expect(m.successCount).toBe(1);
    expect(m.failureCount).toBe(0);
  });

  it('destroy 清空日志缓冲', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await p.execute('log', { message: 'x' });
    await p.destroy();
    expect(await p.execute('getLogs', {})).toEqual([]);
  });

  it('未知 action 抛 Unknown action 错误', async () => {
    const { ctx } = makeContext();
    const p = new LoggingPlugin();
    await p.init(ctx);
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
  });
});

/* ================================================================== */
/* WebhookPlugin                                                      */
/* ================================================================== */

describe('WebhookPlugin (T686)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('createEndpoint 返回唯一 id 且默认 enabled', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const ep: any = await p.execute('createEndpoint', {
      url: 'https://example.com/h',
      events: ['a.b'],
    });
    expect(ep.id).toMatch(/^[0-9a-f]{32}$/);
    expect(ep.enabled).toBe(true);
    const ep2: any = await p.execute('createEndpoint', {
      url: 'https://example.com/h2',
      events: ['a.b'],
    });
    expect(ep2.id).not.toBe(ep.id);
  });

  it('listEndpoints 返回全部端点', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('createEndpoint', { url: 'https://b', events: ['e'] });
    expect((await p.execute('listEndpoints')) as any[]).toHaveLength(2);
  });

  it('updateEndpoint 只更新给定字段', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const ep: any = await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const upd: any = await p.execute('updateEndpoint', { id: ep.id, url: 'https://b' });
    expect(upd.url).toBe('https://b');
    expect(upd.events).toEqual(['e']);
    expect(upd.updatedAt.getTime()).toBeGreaterThanOrEqual(ep.createdAt.getTime());
  });

  it('updateEndpoint 未知 id 返回 undefined', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    expect(await p.execute('updateEndpoint', { id: 'nope', url: 'https://x' })).toBeUndefined();
  });

  it('deleteEndpoint 返回删除结果并更新 endpoints 统计', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const ep: any = await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    expect(await p.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: true });
    expect(await p.execute('deleteEndpoint', { id: ep.id })).toEqual({ success: false });
    const s: any = await p.execute('stats');
    expect(s.endpoints).toBe(0);
  });

  it('trigger 只投递到事件匹配的端点', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['order.created'] });
    await p.execute('createEndpoint', { url: 'https://b', events: ['order.paid'] });
    const t: any = await p.execute('trigger', { event: 'order.created', payload: { x: 1 } });
    expect(t.deliveries).toHaveLength(1);
  });

  it('trigger 忽略已禁用端点', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    const ep: any = await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('updateEndpoint', { id: ep.id, enabled: false });
    expect(await p.execute('trigger', { event: 'e', payload: {} })).toEqual({ deliveries: [] });
  });

  it('trigger 通配符 * 匹配任意事件', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['*'] });
    const t: any = await p.execute('trigger', { event: 'whatever', payload: {} });
    expect(t.deliveries).toHaveLength(1);
  });

  it('投递成功后 delivery 状态为 success 且 sent 计数 +1', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1100);
    const d: any = await p.execute('getDelivery', { id: t.deliveries[0] });
    expect(d.status).toBe('success');
    expect(d.attempts).toBe(1);
    expect(d.response).toEqual({ status: 200, body: 'ok' });
    const s: any = await p.execute('stats');
    expect(s.sent).toBe(1);
  });

  it('投递请求带标准 Webhook 头', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1100);
    const headers = (fetchMock.mock.calls[0][1] as any).headers;
    expect(headers['X-Webhook-Event']).toBe('e');
    expect(headers['X-Webhook-ID']).toBe(t.deliveries[0]);
    expect(typeof headers['X-Webhook-Timestamp']).toBe('string');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('端点自定义 headers 会覆盖/追加默认头', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', {
      url: 'https://a',
      events: ['e'],
      headers: { 'X-Custom': 'v', 'X-Webhook-Event': 'override' },
    });
    await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const headers = (fetchMock.mock.calls[0][1] as any).headers;
    expect(headers['X-Custom']).toBe('v');
    expect(headers['X-Webhook-Event']).toBe('override');
  });

  it('未配置 secretKey 时不产生签名头', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const headers = (fetchMock.mock.calls[0][1] as any).headers;
    expect(headers['X-Webhook-Signature']).toBeUndefined();
  });

  it('enableSignature=false 时即使有 secretKey 也不签名', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    (p.config as any).config.secretKey = 'sec';
    (p.config as any).config.enableSignature = false;
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const headers = (fetchMock.mock.calls[0][1] as any).headers;
    expect(headers['X-Webhook-Signature']).toBeUndefined();
  });

  it('HTTP 失败进入 retrying 并按指数退避重排队列', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    vi.spyOn(globalThis, 'fetch' as any).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'err',
    } as any);
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const d: any = await p.execute('getDelivery', { id: t.deliveries[0] });
    expect(d.status).toBe('retrying');
    expect(d.error).toBe('HTTP 500');
    expect(d.attempts).toBe(1);
    const s: any = await p.execute('stats');
    expect(s.retried).toBe(1);
  });

  it('重试次数达到 maxRetries 后状态为 failed', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    vi.spyOn(globalThis, 'fetch' as any).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'err',
    } as any);
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: {} });
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(2500);
    }
    const d: any = await p.execute('getDelivery', { id: t.deliveries[0] });
    expect(d.status).toBe('failed');
    const s: any = await p.execute('stats');
    expect(s.failed).toBe(1);
  });

  it('端点在投递前被删除 → 投递失败且记录 Endpoint not found', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const fetchMock = okFetch();
    (globalThis as any).fetch = fetchMock;
    const ep: any = await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: {} });
    await p.execute('deleteEndpoint', { id: ep.id });
    await vi.advanceTimersByTimeAsync(1100);
    const d: any = await p.execute('getDelivery', { id: t.deliveries[0] });
    expect(d.status).toBe('failed');
    expect(d.error).toBe('Endpoint not found');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('listDeliveries 按 endpointId / status 过滤', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    const ep1: any = await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('createEndpoint', { url: 'https://b', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const byEp: any[] = await p.execute('listDeliveries', { endpointId: ep1.id });
    expect(byEp).toHaveLength(1);
    const byStatus: any[] = await p.execute('listDeliveries', { status: 'success' });
    expect(byStatus).toHaveLength(2);
    const pending: any[] = await p.execute('listDeliveries', { status: 'pending' });
    expect(pending).toHaveLength(0);
  });

  it('listDeliveries limit 截断结果', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await p.execute('trigger', { event: 'e', payload: {} });
    const listed: any[] = await p.execute('listDeliveries', { limit: 1 });
    expect(listed).toHaveLength(1);
  });

  it('getDelivery 未知 id 返回 undefined', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    expect(await p.execute('getDelivery', { id: 'nope' })).toBeUndefined();
  });

  it('retryDelivery 未知 id 返回 success=false', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    expect(await p.execute('retryDelivery', { id: 'nope' })).toEqual({ success: false });
  });

  it('retryDelivery 将失败投递重新排入队列并可再次成功', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'err' } as any)
      .mockResolvedValue({ ok: true, status: 200, text: async () => 'ok' } as any);
    (globalThis as any).fetch = fetchMock;
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const t: any = await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const r: any = await p.execute('retryDelivery', { id: t.deliveries[0] });
    expect(r.success).toBe(true);
    await vi.advanceTimersByTimeAsync(1100);
    const d: any = await p.execute('getDelivery', { id: t.deliveries[0] });
    expect(d.status).toBe('success');
  });

  it('registerHooks 注册 onWebhookReceived / onEvent', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    expect(registry.registered.map((r: any) => r.hook)).toEqual(
      expect.arrayContaining(['onWebhookReceived', 'onEvent']),
    );
  });

  it('onEvent 钩子触发投递', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onEvent')!.handler({}, {
      event: 'e',
      payload: {},
    });
    await vi.advanceTimersByTimeAsync(1100);
    const listed: any[] = await p.execute('listDeliveries', {});
    expect(listed).toHaveLength(1);
  });

  it('onEvent 钩子缺少 event 时不产生投递', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['*'] });
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onEvent')!.handler({}, { payload: {} });
    expect((await p.execute('listDeliveries', {})) as any[]).toHaveLength(0);
  });

  it('onWebhookReceived 钩子默认事件名为 webhook.received', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['*'] });
    const registry = makeHookRegistry();
    p.registerHooks(registry);
    registry.registered.find((r: any) => r.hook === 'onWebhookReceived')!.handler({}, {
      payload: {},
    });
    const listed: any[] = await p.execute('listDeliveries', {});
    expect(listed).toHaveLength(1);
    expect(listed[0].event).toBe('webhook.received');
  });

  it('healthCheck 汇报队列与端点数量', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    const h = await p.healthCheck();
    expect(h.status).toBe('healthy');
    expect(h.checks?.endpoints?.message).toContain('Active endpoints: 1');
  });

  it('getMetrics 汇总 sent / failed', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await vi.advanceTimersByTimeAsync(1100);
    const m = await p.getMetrics();
    expect(m.successCount).toBe(1);
    expect(m.executionCount).toBe(1);
  });

  it('destroy 清空端点、投递与队列', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    (globalThis as any).fetch = okFetch();
    await p.execute('createEndpoint', { url: 'https://a', events: ['e'] });
    await p.execute('trigger', { event: 'e', payload: {} });
    await p.destroy();
    expect((await p.execute('listEndpoints')) as any[]).toHaveLength(0);
    expect((await p.execute('listDeliveries', {})) as any[]).toHaveLength(0);
  });

  it('未知 action 抛 Unknown action 错误', async () => {
    const { ctx } = makeContext();
    const p = new WebhookPlugin();
    await p.init(ctx);
    await expect(p.execute('bogus', {})).rejects.toThrow('Unknown action');
  });
});

/* ================================================================== */
/* T686 发现的真实缺陷回归（修复前必须变红）                          */
/* ================================================================== */

describe('T686 回归：AuthPlugin updateUser 平铺字段被忽略', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('execute("updateUser", { userId, username, roles }) 真正写回用户字段', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    expect(await p.execute('updateUser', { userId: r.userId, username: 'eve2', roles: ['admin'] })).toEqual({
      success: true,
    });
    const u: any = await p.execute('getUser', { userId: r.userId });
    expect(u.username).toBe('eve2');
    expect(u.roles).toEqual(['admin']);
  });

  it('execute("updateUser", { userId, password }) 同步更新密码哈希并可用新密码登录', async () => {
    const { ctx, store } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    expect(
      await p.execute('updateUser', { userId: r.userId, password: 'NewPass1' }),
    ).toEqual({ success: true });
    expect(store.get(`password:${r.userId}`)).not.toBe('Passw0rd');
    const l: any = await p.execute('login', { username: 'eve', password: 'NewPass1' });
    expect(l.success).toBe(true);
  });

  it('execute("updateUser", { userId, password }) 弱密码被拒绝且不产生半更新', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    const res: any = await p.execute('updateUser', {
      userId: r.userId,
      password: 'weak',
      username: 'eve2',
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/at least 8/);
    const u: any = await p.execute('getUser', { userId: r.userId });
    expect(u.username).toBe('eve');
  });

  it('execute("getUser", { token }) 可按会话令牌解析用户', async () => {
    const { ctx } = makeContext();
    const p = new AuthPlugin();
    await p.init(ctx);
    const r: any = await p.execute('register', {
      username: 'eve',
      email: 'e@x.com',
      password: 'Passw0rd',
    });
    const l: any = await p.execute('login', { username: 'eve', password: 'Passw0rd' });
    const u: any = await p.execute('getUser', { token: l.token });
    expect(u.username).toBe('eve');
    expect(u.id).toBe(r.userId);
    expect(await p.execute('getUser', { token: 'nope' })).toBeUndefined();
  });
});
