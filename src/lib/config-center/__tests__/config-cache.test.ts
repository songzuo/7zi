/**
 * ConfigCache 单元测试
 * 覆盖：TTL 过期、LRU 淘汰、统计、批量操作、按环境/前缀清除、导入导出。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConfigCache } from '../config-cache';
import type { ConfigCacheItem, ConfigEnvironment } from '../types';

const ENV: ConfigEnvironment = 'development';

describe('ConfigCache', () => {
  let cache: ConfigCache;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    cache = new ConfigCache(300);
  });

  afterEach(() => {
    cache.destroy();
    vi.useRealTimers();
  });

  describe('get / set 基础行为', () => {
    it('set 后 get 能取回值', () => {
      cache.set('app.name', 'MyApp', ENV, 1);
      const item = cache.get('app.name', ENV);
      expect(item).toBeDefined();
      expect(item!.value).toBe('MyApp');
      expect(item!.version).toBe(1);
    });

    it('不同环境的同名键互相隔离', () => {
      cache.set('app.name', 'dev', 'development', 1);
      cache.set('app.name', 'prod', 'production', 1);
      expect(cache.get('app.name', 'development')!.value).toBe('dev');
      expect(cache.get('app.name', 'production')!.value).toBe('prod');
    });

    it('未设置的键返回 undefined', () => {
      expect(cache.get('missing.key', ENV)).toBeUndefined();
    });

    it('set 时自定义 ttl 覆盖默认 ttl', () => {
      cache.set('k', 'v', ENV, 1, 10);
      const item = cache.get('k', ENV)!;
      expect(item.expiresAt.getTime() - item.cachedAt.getTime()).toBe(10 * 1000);
    });

    it('默认 ttl 为构造函数传入值', () => {
      const c = new ConfigCache(60);
      c.set('k', 'v', ENV, 1);
      const item = c.get('k', ENV)!;
      expect(item.expiresAt.getTime() - item.cachedAt.getTime()).toBe(60 * 1000);
      c.destroy();
    });

    it('重复 set 同一键会覆盖旧值且保留 hitCount', () => {
      cache.set('k', 'v1', ENV, 1);
      cache.get('k', ENV);
      cache.get('k', ENV);
      cache.set('k', 'v2', ENV, 2);
      const item = cache.get('k', ENV)!;
      expect(item.value).toBe('v2');
      expect(item.version).toBe(2);
      expect(item.hitCount).toBeGreaterThanOrEqual(2);
    });
  });

  describe('TTL 过期与失效', () => {
    it('超过 TTL 后 get 视为未命中并删除条目', () => {
      cache.set('k', 'v', ENV, 1, 10);
      vi.advanceTimersByTime(11_000);
      expect(cache.get('k', ENV)).toBeUndefined();
      expect(cache.size()).toBe(0);
    });

    it('过期条目 has() 返回 false 并被移除', () => {
      cache.set('k', 'v', ENV, 1, 5);
      expect(cache.has('k', ENV)).toBe(true);
      vi.advanceTimersByTime(6_000);
      expect(cache.has('k', ENV)).toBe(false);
      expect(cache.size()).toBe(0);
    });

    it('refresh 可延长未过期条目的 TTL', () => {
      cache.set('k', 'v', ENV, 1, 10);
      vi.advanceTimersByTime(5_000);
      expect(cache.refresh('k', ENV, 100)).toBe(true);
      vi.advanceTimersByTime(20_000);
      expect(cache.get('k', ENV)).toBeDefined();
    });

    it('refresh 对不存在的键返回 false', () => {
      expect(cache.refresh('nope', ENV)).toBe(false);
    });

    it('refresh 对已过期条目返回 false', () => {
      cache.set('k', 'v', ENV, 1, 5);
      vi.advanceTimersByTime(6_000);
      expect(cache.refresh('k', ENV, 100)).toBe(false);
    });

    it('定时清理会移除过期条目', () => {
      const c = new ConfigCache(300, { cleanupInterval: 1000 });
      c.set('k', 'v', ENV, 1, 1);
      vi.advanceTimersByTime(2000);
      expect(c.size()).toBe(0);
      c.destroy();
    });

    it('cleanup 返回被清理的条目数量', () => {
      cache.set('a', 1, ENV, 1, 1);
      cache.set('b', 2, ENV, 1, 1);
      cache.set('c', 3, ENV, 1, 1000);
      vi.advanceTimersByTime(2000);
      expect(cache.cleanup()).toBe(2);
      expect(cache.size()).toBe(1);
    });
  });

  describe('delete / clear', () => {
    it('delete 存在的键返回 true', () => {
      cache.set('k', 'v', ENV, 1);
      expect(cache.delete('k', ENV)).toBe(true);
      expect(cache.size()).toBe(0);
    });

    it('delete 不存在的键返回 false', () => {
      expect(cache.delete('nope', ENV)).toBe(false);
    });

    it('clear 清空所有条目', () => {
      cache.set('a', 1, ENV, 1);
      cache.set('b', 2, 'production', 1);
      cache.clear();
      expect(cache.size()).toBe(0);
    });
  });

  describe('统计信息', () => {
    it('get 命中与未命中分别计数', () => {
      cache.set('k', 'v', ENV, 1);
      cache.get('k', ENV);
      cache.get('absent', ENV);
      const stats = cache.getStats();
      expect(stats.hits).toBe(1);
      expect(stats.misses).toBe(1);
      expect(stats.hitRate).toBeCloseTo(0.5);
    });

    it('无请求时 hitRate 为 0', () => {
      expect(cache.getStats().hitRate).toBe(0);
    });

    it('set / delete 会累加对应计数', () => {
      cache.set('k', 'v', ENV, 1);
      cache.delete('k', ENV);
      const stats = cache.getStats();
      expect(stats.sets).toBe(1);
      expect(stats.deletes).toBe(1);
    });

    it('enableStats=false 时统计不增长', () => {
      const c = new ConfigCache(300, { enableStats: false });
      c.set('k', 'v', ENV, 1);
      c.get('k', ENV);
      const stats = c.getStats();
      expect(stats.hits).toBe(0);
      expect(stats.sets).toBe(0);
      c.destroy();
    });

    it('resetStats 重置所有计数', () => {
      cache.set('k', 'v', ENV, 1);
      cache.get('k', ENV);
      cache.resetStats();
      const stats = cache.getStats();
      expect(stats.hits).toBe(0);
      expect(stats.misses).toBe(0);
      expect(stats.sets).toBe(0);
    });

    it('getStats 暴露 size 与 maxSize', () => {
      const c = new ConfigCache(300, { maxSize: 5 });
      c.set('k', 'v', ENV, 1);
      const stats = c.getStats();
      expect(stats.size).toBe(1);
      expect(stats.maxSize).toBe(5);
      c.destroy();
    });
  });

  describe('LRU 淘汰', () => {
    it('超出 maxSize 时淘汰最久未访问的项', () => {
      const c = new ConfigCache(300, { maxSize: 2 });
      c.set('a', 1, ENV, 1);
      vi.advanceTimersByTime(1000);
      c.set('b', 2, ENV, 1);
      vi.advanceTimersByTime(1000);
      // 访问 a，使其成为最近使用
      c.get('a', ENV);
      vi.advanceTimersByTime(1000);
      c.set('c', 3, ENV, 1);
      expect(c.size()).toBe(2);
      expect(c.get('b', ENV)).toBeUndefined();
      expect(c.get('a', ENV)).toBeDefined();
      c.destroy();
    });

    it('淘汰会累加 evictions 计数', () => {
      const c = new ConfigCache(300, { maxSize: 1 });
      c.set('a', 1, ENV, 1);
      c.set('b', 2, ENV, 1);
      expect(c.getStats().evictions).toBe(1);
      c.destroy();
    });

    it('更新已存在的键不触发淘汰', () => {
      const c = new ConfigCache(300, { maxSize: 1 });
      c.set('a', 1, ENV, 1);
      c.set('a', 2, ENV, 2);
      expect(c.size()).toBe(1);
      expect(c.getStats().evictions).toBe(0);
      c.destroy();
    });
  });

  describe('批量操作', () => {
    it('getMultiple 只返回命中的键', () => {
      cache.set('a', 1, ENV, 1);
      cache.set('b', 2, ENV, 1);
      const map = cache.getMultiple(['a', 'b', 'c'], ENV);
      expect(map.size).toBe(2);
      expect(map.get('a')!.value).toBe(1);
      expect(map.has('c')).toBe(false);
    });

    it('setMultiple 批量写入', () => {
      cache.setMultiple([
        { key: 'a', value: 1, environment: ENV, version: 1 },
        { key: 'b', value: 2, environment: 'production', version: 1, ttl: 60 },
      ]);
      expect(cache.size()).toBe(2);
      expect(cache.get('a', ENV)!.value).toBe(1);
    });
  });

  describe('按环境 / 前缀清除', () => {
    it('clearByEnvironment 只清除指定环境', () => {
      cache.set('a', 1, 'development', 1);
      cache.set('b', 2, 'production', 1);
      expect(cache.clearByEnvironment('development')).toBe(1);
      expect(cache.size()).toBe(1);
      expect(cache.get('b', 'production')).toBeDefined();
    });

    it('clearByPrefix 按前缀清除', () => {
      cache.set('app.name', 1, ENV, 1);
      cache.set('app.version', 2, ENV, 1);
      cache.set('db.host', 3, ENV, 1);
      expect(cache.clearByPrefix('app.', ENV)).toBe(2);
      expect(cache.size()).toBe(1);
    });

    it('clearByPrefix 不影响其他环境同名键', () => {
      cache.set('app.name', 1, ENV, 1);
      cache.set('app.name', 2, 'production', 1);
      expect(cache.clearByPrefix('app.', ENV)).toBe(1);
      expect(cache.size()).toBe(1);
    });
  });

  describe('keys / export / import', () => {
    it('keys 不带环境参数时返回去掉环境前缀的键', () => {
      cache.set('app.name', 1, ENV, 1);
      cache.set('db.host', 2, 'production', 1);
      expect(cache.keys().sort()).toEqual(['app.name', 'db.host']);
    });

    it('keys 带环境参数时只返回该环境的键', () => {
      cache.set('app.name', 1, ENV, 1);
      cache.set('app.name', 2, 'production', 1);
      expect(cache.keys(ENV)).toEqual(['app.name']);
    });

    it('export 返回全部缓存项', () => {
      cache.set('a', 1, ENV, 1);
      cache.set('b', 2, ENV, 1);
      expect(cache.export()).toHaveLength(2);
    });

    it('import 能恢复缓存项', () => {
      const items: ConfigCacheItem[] = [
        {
          key: 'a',
          value: 1,
          environment: ENV,
          cachedAt: new Date('2026-01-01T00:00:00Z'),
          expiresAt: new Date('2026-01-01T01:00:00Z'),
          version: 1,
          hitCount: 0,
        },
      ];
      cache.import(items);
      expect(cache.size()).toBe(1);
      expect(cache.get('a', ENV)!.value).toBe(1);
    });
  });

  describe('destroy', () => {
    it('destroy 清空缓存并停止定时器', () => {
      cache.set('a', 1, ENV, 1);
      cache.destroy();
      expect(cache.size()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
