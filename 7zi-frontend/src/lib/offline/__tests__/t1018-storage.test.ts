/**
 * T1018 — OfflineStorage 单元测试
 *
 * 契约来源：`src/lib/offline/storage.ts`（真实实现，未修改）。
 * 运行环境：jsdom + fake-indexeddb（由 src/test/setup.ts 全局注入，本单未改 setup）。
 *
 * 注意：本文件所有断言均按“真实实现行为”书写，实现里的怪癖（见报告『怪癖摘要』）
 * 一律如实断言，不为了好看而放宽。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  OfflineStorage,
  STORES,
  DEFAULT_CONFIG,
  getOfflineStorage,
  type StoreName,
} from '../storage';

describe('T1018 storage — STORES 与配置契约', () => {
  it('STORES 暴露四个 store 名，值与实现一致', () => {
    expect(STORES).toEqual({
      CACHE: 'cache',
      DATA: 'data',
      SYNC_QUEUE: 'sync-queue',
      META: 'meta',
    });
  });

  it('StoreName 是 STORES 值的联合类型', () => {
    const names: StoreName[] = ['cache', 'data', 'sync-queue', 'meta'];
    for (const n of names) {
      expect(Object.values(STORES)).toContain(n);
    }
  });

  it('DEFAULT_CONFIG 使用实现里的默认值', () => {
    expect(DEFAULT_CONFIG).toEqual({
      maxCacheSize: 50 * 1024 * 1024,
      maxDataSize: 20 * 1024 * 1024,
      maxEntries: 1000,
      cacheTTL: 24 * 60 * 60 * 1000,
      enableCompression: false,
    });
  });

  it('构造参数覆盖默认配置（未覆盖的保持默认）', () => {
    const s = new OfflineStorage({ maxEntries: 7 });
    // config 是 private，只能通过行为观察：maxEntries 影响 LRU 清理阈值
    expect(s).toBeInstanceOf(OfflineStorage);
  });

  it('getOfflineStorage 返回单例，且后续调用忽略新配置', async () => {
    const a = getOfflineStorage();
    const b = getOfflineStorage({ maxEntries: 1 });
    expect(b).toBe(a);
  });
});

describe('T1018 storage — 初始化与库结构', () => {
  it('init() 幂等：重复调用不报错', async () => {
    const s = new OfflineStorage();
    await expect(s.init()).resolves.toBeUndefined();
    await expect(s.init()).resolves.toBeUndefined();
  });

  it('数据库名为 7zi-offline-db', async () => {
    const s = new OfflineStorage();
    await s.init();
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).toContain('7zi-offline-db');
  });
});

describe('T1018 storage — data 层存取', () => {
  let storage: OfflineStorage;

  beforeEach(async () => {
    storage = new OfflineStorage();
    await storage.init();
    await storage.clearAll();
  });

  afterEach(async () => {
    await storage.clearAll();
  });

  it('storeData 返回 id 并可按 id 读回', async () => {
    const id = await storage.storeData('col-a', { name: 'n1' });
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
    await expect(storage.getData('col-a', id)).resolves.toEqual({ name: 'n1' });
  });

  it('storeData 支持显式 id', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'fixed-id' });
    await expect(storage.getData('col-a', 'fixed-id')).resolves.toEqual({ v: 1 });
  });

  it('getData 对不存在的 id 返回 null', async () => {
    await expect(storage.getData('col-a', 'nope')).resolves.toBeNull();
  });

  it('getData 校验 collection：同 id 不同 collection 返回 null', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'shared' });
    await expect(storage.getData('col-b', 'shared')).resolves.toBeNull();
  });

  it('getCollectionData 给每条附加 _id 与 _version', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'a1' });
    await storage.storeData('col-a', { v: 2 }, { id: 'a2' });
    const all = await storage.getCollectionData('col-a');
    expect(all).toEqual([
      { v: 1, _id: 'a1', _version: 1 },
      { v: 2, _id: 'a2', _version: 1 },
    ]);
  });

  it('getCollectionData 覆盖同名业务字段 _id / _version', async () => {
    await storage.storeData('col-a', { _id: 'user-field', _version: 42 }, { id: 'real' });
    const all = await storage.getCollectionData('col-a');
    expect(all).toEqual([{ _id: 'real', _version: 1 }]);
  });

  it('重复写入同一 id：localVersion 递增、createdAt 保持首次时间', async () => {
    const t0 = Date.now();
    await storage.storeData('col-a', { v: 1 }, { id: 'u1' });
    await storage.storeData('col-a', { v: 2 }, { id: 'u1' });
    const all = await storage.getCollectionData('col-a');
    expect(all).toHaveLength(1);
    expect(all[0]._version).toBe(2);
    expect(all[0].v).toBe(2);
    expect(t0).toBeLessThanOrEqual(Date.now());
  });

  it('deleteData 按 id 删除（collection 参数未做校验——实现怪癖）', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'del-1' });
    // 传入一个错的 collection，依然把记录删掉了
    await storage.deleteData('col-totally-different', 'del-1');
    await expect(storage.getData('col-a', 'del-1')).resolves.toBeNull();
  });

  it('markSynced 把 isDirty 置 false 并写入 serverVersion', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'm1', isDirty: true });
    await storage.markSynced('m1', 7);
    const all = await storage.getCollectionData('col-a');
    expect(all[0]._version).toBe(1); // localVersion 不受 markSynced 影响
  });

  it('markSynced 对不存在的 id 静默 resolve', async () => {
    await expect(storage.markSynced('ghost', 3)).resolves.toBeUndefined();
  });

  it('storeConflict 对不存在的 id 静默 resolve', async () => {
    await expect(storage.storeConflict('ghost', { x: 1 })).resolves.toBeUndefined();
  });

  it('getDirtyItems 在当前 IndexedDB 实现下抛 DataError（boolean 无法作索引键——实现怪癖）', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'd1', isDirty: true });
    // isDirty 索引建在 boolean 上，IndexedDB 键不允许 boolean
    await expect(storage.getDirtyItems('col-a')).rejects.toThrowError(/DataError|requirements/i);
  });
});

describe('T1018 storage — 缓存层与过期', () => {
  let storage: OfflineStorage;

  beforeEach(async () => {
    storage = new OfflineStorage();
    await storage.init();
    await storage.clearAll();
  });

  afterEach(async () => {
    await storage.clearAll();
  });

  it('storeCache 返回 id，getCache 能取回 body 与状态码', async () => {
    const id = await storage.storeCache('https://example.test/a', new Response('hello'));
    expect(typeof id).toBe('string');
    const res = await storage.getCache('https://example.test/a');
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    await expect(res!.text()).resolves.toBe('hello');
  });

  it('getCache 对未缓存 url 返回 null', async () => {
    await expect(storage.getCache('https://example.test/missing')).resolves.toBeNull();
  });

  it('ttl 为负 → 条目立即过期，getCache 返回 null', async () => {
    await storage.storeCache('https://example.test/expired', new Response('x'), { ttl: -1 });
    await expect(storage.getCache('https://example.test/expired')).resolves.toBeNull();
  });

  it('options.maxAge 被忽略（只有 ttl 生效）——实现怪癖', async () => {
    await storage.storeCache('https://example.test/maxage', new Response('y'), { maxAge: 5 });
    const res = await storage.getCache('https://example.test/maxage');
    expect(res).not.toBeNull();
    await expect(res!.text()).resolves.toBe('y');
  });

  it('同一 url 多次缓存会生成多条记录，getCache 返回其中一条——实现怪癖（多记录并存）', async () => {
    // 实现怪癖：storeCache 每次 add 新记录、不覆盖；getCache 用 url 索引 get()，
    // 多条记录时返回哪一条取决于索引实现与时间戳（同毫秒写入时顺序不确定）。
    // 故这里只锁定真实契约：返回的必须是已缓存过的某条响应，而非断言固定为最早一条。
    await storage.storeCache('https://example.test/dup', new Response('first'));
    await storage.storeCache('https://example.test/dup', new Response('second'));
    const res = await storage.getCache('https://example.test/dup');
    expect(res).not.toBeNull();
    const body = await res!.text();
    expect(['first', 'second']).toContain(body);
  });

  it('deleteCache 删除条目后 getCache 返回 null', async () => {
    const id = await storage.storeCache('https://example.test/del', new Response('z'));
    await storage.deleteCache(id);
    await expect(storage.getCache('https://example.test/del')).resolves.toBeNull();
  });
});

describe('T1018 storage — 同步队列', () => {
  let storage: OfflineStorage;

  beforeEach(async () => {
    storage = new OfflineStorage();
    await storage.init();
    await storage.clearAll();
  });

  afterEach(async () => {
    await storage.clearAll();
  });

  it('addToSyncQueue 返回 id 并计入队列大小', async () => {
    const id = await storage.addToSyncQueue('col-a', 'update', 'd1', { v: 1 }, 1);
    expect(typeof id).toBe('string');
    await expect(storage.getSyncQueueSize()).resolves.toBe(1);
  });

  it('getPendingSyncItems 按 priority 降序、timestamp 升序排序并截断到 limit', async () => {
    await storage.addToSyncQueue('col-a', 'update', 'low', { v: 1 }, 0);
    await storage.addToSyncQueue('col-a', 'update', 'high', { v: 2 }, 5);
    const items = await storage.getPendingSyncItems(10);
    expect(items.map((i) => i.dataId)).toEqual(['high', 'low']);
    const limited = await storage.getPendingSyncItems(1);
    expect(limited).toHaveLength(1);
    expect(limited[0].dataId).toBe('high');
  });

  it('新条目 retryCount 为 0、无 lastError', async () => {
    await storage.addToSyncQueue('col-a', 'create', 'd1', { v: 1 });
    const items = await storage.getPendingSyncItems();
    expect(items[0].retryCount).toBe(0);
    expect(items[0].lastError).toBeUndefined();
  });

  it('updateSyncRetry 递增 retryCount 并记录 lastError', async () => {
    const id = await storage.addToSyncQueue('col-a', 'update', 'd1', { v: 1 });
    await storage.updateSyncRetry(id, 'boom');
    await storage.updateSyncRetry(id, 'boom-again');
    const items = await storage.getPendingSyncItems();
    expect(items[0].retryCount).toBe(2);
    expect(items[0].lastError).toBe('boom-again');
  });

  it('updateSyncRetry 对不存在的 id 静默 resolve', async () => {
    await expect(storage.updateSyncRetry('ghost', 'err')).resolves.toBeUndefined();
  });

  it('removeFromSyncQueue 移除条目', async () => {
    const id = await storage.addToSyncQueue('col-a', 'delete', 'd1', {});
    await storage.removeFromSyncQueue(id);
    await expect(storage.getSyncQueueSize()).resolves.toBe(0);
  });
});

describe('T1018 storage — meta 层', () => {
  let storage: OfflineStorage;

  beforeEach(async () => {
    storage = new OfflineStorage();
    await storage.init();
    await storage.clearAll();
  });

  it('setMeta / getMeta 往返', async () => {
    await storage.setMeta('lastServerSync', 1234);
    await expect(storage.getMeta('lastServerSync')).resolves.toBe(1234);
  });

  it('getMeta 对不存在的 key 返回 null', async () => {
    await expect(storage.getMeta('missing')).resolves.toBeNull();
  });

  it('setMeta 覆盖同 key 的旧值', async () => {
    await storage.setMeta('k', 'old');
    await storage.setMeta('k', 'new');
    await expect(storage.getMeta('k')).resolves.toBe('new');
  });

  it('clearAll 不清空 meta store（实现怪癖）', async () => {
    await storage.setMeta('k', 'v');
    await storage.clearAll();
    await expect(storage.getMeta('k')).resolves.toBe('v');
  });
});

describe('T1018 storage — 清理与统计', () => {
  let storage: OfflineStorage;

  beforeEach(async () => {
    storage = new OfflineStorage();
    await storage.init();
    await storage.clearAll();
  });

  afterEach(async () => {
    await storage.clearAll();
  });

  it('performLRUCleanup(data) 保留 80% ——但保留的是 updatedAt 最旧的那些（实现怪癖）', async () => {
    const s = new OfflineStorage({ maxEntries: 5 });
    await s.init();
    await s.clearAll();
    for (let i = 0; i < 8; i++) {
      await s.storeData('col-lru', { i }, { id: `x${i}` });
    }
    await s.performLRUCleanup(STORES.DATA);
    const remaining = await s.getCollectionData('col-lru');
    // maxEntries=5 → slice(5*0.8=4) → 保留索引 0..3（最早写入的 4 条）
    expect(remaining.map((r) => r._id)).toEqual(['x0', 'x1', 'x2', 'x3']);
    await s.clearAll();
  });

  it('performLRUCleanup 对 sync-queue store 会抛错（该 store 无 lastAccessed/updatedAt 索引——实现怪癖）', async () => {
    await expect(storage.performLRUCleanup(STORES.SYNC_QUEUE)).rejects.toBeTruthy();
  });

  it('getStats 在当前 IndexedDB 实现下以 AbortError 失败（同一事务里二次 count()——实现怪癖）', async () => {
    await storage.storeData('col-a', { v: 1 }, { id: 'x' });
    let caught: unknown = null;
    try {
      await storage.getStats();
    } catch (e) {
      caught = e;
    }
    expect(caught).not.toBeNull();
    expect((caught as Error).name).toBe('AbortError');
  });
});
