/**
 * T558 — PluginSDK 各 Impl 零覆盖补齐
 * 真实引用生产实现；外部边界：全局 fetch（stub）、db.query（stub 边界）、console.log（spy 仅断言 logger 输出）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PluginLoggerImpl, PluginStorageImpl, PluginHTTPClientImpl, PluginDatabaseClientImpl,
  PluginCacheClientImpl, PluginQueueClientImpl, PluginUtilsImpl, PluginSDK, PluginBuilder,
} from '../PluginSDK';

describe('PluginStorageImpl (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('set/get/has/delete/clear/keys 正常路径 + 未命中返回 undefined', async () => {
    const s = new PluginStorageImpl('p1');
    expect(await s.get('nope')).toBeUndefined();
    expect(await s.has('nope')).toBe(false);
    await s.set('k1', { v: 1 });
    await s.set('k2', 'two');
    expect(await s.get('k1')).toEqual({ v: 1 });
    expect(await s.keys()).toEqual(expect.arrayContaining(['k1', 'k2']));
    await s.delete('k1');
    expect(await s.has('k1')).toBe(false);
    await s.clear();
    expect(await s.keys()).toEqual([]);
  });

  it('边界：TTL 过期后 get/has 返回未命中并回收条目', async () => {
    const s = new PluginStorageImpl('p1');
    await s.set('ttl', 'x', 2); // 2s
    expect(await s.get('ttl')).toBe('x');
    vi.setSystemTime(Date.now() + 3000);
    expect(await s.get('ttl')).toBeUndefined();
    expect(await s.has('ttl')).toBe(false);
  });
});

describe('PluginCacheClientImpl (T558)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('set/get/has/delete/clear + TTL 过期', async () => {
    const c = new PluginCacheClientImpl('p1');
    expect(await c.get('nope')).toBeUndefined();
    await c.set('a', 123, 5);
    expect(await c.get('a')).toBe(123);
    expect(await c.has('a')).toBe(true);
    vi.setSystemTime(Date.now() + 6000);
    expect(await c.get('a')).toBeUndefined();
    await c.set('b', 1); await c.delete('b');
    expect(await c.has('b')).toBe(false);
    await c.set('c', 2); await c.clear();
    expect(await c.has('c')).toBe(false);
  });
});

describe('PluginQueueClientImpl (T558)', () => {
  it('publish 分发给订阅者、未订阅队列静默、unsubscribe 后不再分发', async () => {
    const q = new PluginQueueClientImpl('p1');
    const results: unknown[] = [];
    await q.subscribe('jobs', async (m) => { results.push(m); });
    await q.publish('jobs', { id: 1 });
    await q.publish('no-such-queue', { id: 2 }); // 无订阅者不应抛错
    expect(results).toEqual([{ id: 1 }]);
    await q.unsubscribe('jobs');
    await q.publish('jobs', { id: 3 });
    expect(results).toEqual([{ id: 1 }]);
  });
});

describe('PluginLoggerImpl (T558)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('各级别输出含级别、插件前缀与 meta JSON', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new PluginLoggerImpl('my-plugin');
    log.info('hello', { a: 1 });
    log.error('boom');
    log.debug('d'); log.warn('w'); log.fatal('f');
    const out = spy.mock.calls.map((c) => String(c[0]));
    expect(out[0]).toContain('[INFO]'); expect(out[0]).toContain('[my-plugin]'); expect(out[0]).toContain('hello'); expect(out[0]).toContain('"a":1');
    expect(out[1]).toContain('[ERROR]'); expect(out[1]).toContain('boom');
    expect(out).toHaveLength(5);
  });
});

describe('PluginHTTPClientImpl (T558)', () => {
  afterEach(() => vi.restoreAllMocks());

  function stubFetch() {
    // 声明真实 fetch 签名：零参实现会让 mock 元组被推断为 []，
    // 访问 mock.calls[0][1] 报 TS2493。
    const fn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      ({ ok: true, status: 200 }) as any
    );
    (globalThis as any).fetch = fn;
    return fn;
  }

  it('相对路径拼 baseUrl、注入 X-Plugin-ID，post JSON 序列化 body', async () => {
    const fetchMock = stubFetch();
    const http = new PluginHTTPClientImpl('plug-9', 'https://api.example.com');
    await http.get('/things');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/things');
    expect((fetchMock.mock.calls[0][1] as any).headers['X-Plugin-ID']).toBe('plug-9');
    await http.post('/things', { x: 1 });
    const opts = fetchMock.mock.calls[1][1] as any;
    expect(opts.method).toBe('POST');
    expect(opts.body).toBe(JSON.stringify({ x: 1 }));
    expect(opts.headers['Content-Type']).toBe('application/json');
  });

  it('绝对 URL 不拼 baseUrl；put/delete 设置对应 method', async () => {
    const fetchMock = stubFetch();
    const http = new PluginHTTPClientImpl('p', 'https://api.example.com');
    await http.put('https://other.example.com/x', { y: 2 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://other.example.com/x');
    expect((fetchMock.mock.calls[0][1] as any).method).toBe('PUT');
    await http.delete('/things/1');
    expect((fetchMock.mock.calls[1][1] as any).method).toBe('DELETE');
  });
});

describe('PluginDatabaseClientImpl (T558)', () => {
  it('insert/update/delete/find 拼参数化 SQL（$n 占位符）且参数分离', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const stubDb = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.startsWith('DELETE')) return { rowCount: 3 };
        if (sql.startsWith('SELECT')) return { rows: [{ id: 1 }] };
        return {};
      }),
    };
    const db = new PluginDatabaseClientImpl('p', stubDb);
    await db.insert('users', { name: 'a', age: 3 });
    expect(queries[0].sql).toBe('INSERT INTO users (name, age) VALUES ($1, $2)');
    expect(queries[0].params).toEqual(['a', 3]);
    await db.update('users', { name: 'b' }, { id: 7 });
    expect(queries[1].sql).toBe('UPDATE users SET name = $1 WHERE id = $2');
    expect(queries[1].params).toEqual(['b', 7]);
    const rows = await db.find('users', { active: true });
    expect(rows).toEqual([{ id: 1 }]);
    expect(queries[2].sql).toContain('SELECT * FROM users WHERE active = $1');
    expect(await db.findOne('users', { id: 1 })).toEqual({ id: 1 });
    expect(await db.delete('users', { id: 1 })).toBe(3);
  });
});

describe('PluginUtilsImpl (T558)', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: false }));
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('debounce：连续快速调用只执行最后一次（fake timers）', async () => {
    const u = new PluginUtilsImpl();
    const fn = vi.fn();
    const debounced = u.debounce(fn as any, 100);
    debounced('a'); debounced('b'); debounced('c');
    await vi.advanceTimersByTimeAsync(99);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1); expect(fn).toHaveBeenCalledWith('c');
  });

  it('throttle：间隔内调用被吞、间隔后放行（fake timers）', async () => {
    const u = new PluginUtilsImpl();
    const fn = vi.fn((x: unknown) => x);
    const throttled = u.throttle(fn as any, 1000);
    throttled(1); throttled(2); throttled(3);
    expect(fn).toHaveBeenCalledTimes(1); expect(fn).toHaveBeenCalledWith(1);
    await vi.advanceTimersByTimeAsync(1000);
    throttled(4);
    expect(fn).toHaveBeenCalledTimes(2); expect(fn).toHaveBeenCalledWith(4);
  });

  it('retry 成功返回、耗尽 attempts 抛出最后错误；timeout 超时拒绝', async () => {
    const u = new PluginUtilsImpl();
    let n = 0;
    const flaky = vi.fn(async () => { n++; if (n < 3) throw new Error('boom'); return 'ok'; });
    const p = u.retry(flaky, 3, 10);
    await vi.advanceTimersByTimeAsync(50);
    await expect(p).resolves.toBe('ok');
    const down = vi.fn(async () => { throw new Error('down'); });
    const p2 = u.retry(down, 2, 10);
    const assertion = expect(p2).rejects.toThrow('down');
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    const slow = new Promise<string>(() => {});
    const timed = u.timeout(slow, 100);
    const tAssert = expect(timed).rejects.toThrow('Timeout');
    await vi.advanceTimersByTimeAsync(100);
    await tAssert;
  });

  it('generateId 唯一、deepClone 深拷贝隔离、merge 浅合并、sleep 在推进时间后 resolve', async () => {
    const u = new PluginUtilsImpl();
    expect(u.generateId()).not.toBe(u.generateId());
    expect(u.generateId()).toMatch(/^[0-9a-f]{32}$/);
    const src = { a: { b: 1 }, list: [1, 2] };
    const clone = u.deepClone(src);
    clone.a.b = 99; clone.list.push(3);
    expect(src).toEqual({ a: { b: 1 }, list: [1, 2] });
    expect(u.merge({ a: 1, b: 2 }, { b: 3 } as any)).toEqual({ a: 1, b: 3 });
    let slept = false;
    const sp = u.sleep(50).then(() => { slept = true; });
    await vi.advanceTimersByTimeAsync(50);
    await sp;
    expect(slept).toBe(true);
  });
});

describe('PluginSDK / PluginBuilder (T558)', () => {
  it('PluginSDK 组装各子系统且 config 按 pluginConfig.config 读取', async () => {
    const stubDb = { query: vi.fn(async () => ({ rows: [] })) };
    const sdk = new PluginSDK('plug-x', { id: 'plug-x', enabled: true, config: { apiBaseUrl: 'https://x.example.com', feature: true } } as any, stubDb);
    expect(sdk.logger).toBeInstanceOf(PluginLoggerImpl);
    expect(sdk.storage).toBeInstanceOf(PluginStorageImpl);
    expect(sdk.config.get('feature')).toBe(true);
    await sdk.storage.set('k', 'v');
    expect(await sdk.storage.get('k')).toBe('v');
    expect(sdk.utils.generateId()).toBeTruthy();
  });

  it('PluginBuilder 链式构建 metadata/config 并实例化 pluginClass', () => {
    class Dummy {
      metadata = { id: 'orig', name: 'orig', version: '0', description: '' };
      config = { id: 'orig', enabled: false };
      async init() {}
      async start() {}
      async stop() {}
      async destroy() {}
    }
    const built: any = new PluginBuilder<Dummy>()
      .setId('built-1').setName('Built').setVersion('2.0.0').setDescription('d')
      .setPluginClass(Dummy as any).setConfig({ enabled: false } as any).build();
    expect(built.metadata).toMatchObject({ id: 'built-1', name: 'Built', version: '2.0.0', description: 'd' });
    expect(built.config).toMatchObject({ id: 'built-1', enabled: false });
    expect(typeof built.init).toBe('function');
  });
});
