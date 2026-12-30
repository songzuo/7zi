/**
 * HotDataCache 单元测试（R353-B）
 *
 * 覆盖：
 * - generateKey 的键序稳定性
 * - deleteByTenant / deleteByUser / deleteByEndpoint 在真实生成的键上真正生效（原实现为恒失效）
 * - 含正则元字符的 id 不误匹配、不抛错
 * - set/get/统计/TTL/LRU/export-import
 * - destroy() 清理定时器，避免 setInterval 泄漏
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HotDataCache, createHotDataCache, CachePresets } from '../hot-data-cache'

type Cache = HotDataCache<string>

describe('HotDataCache', () => {
  let cache: Cache

  beforeEach(() => {
    cache = new HotDataCache<string>({ ttl: 60_000, maxSize: 100 })
  })

  afterEach(() => {
    cache.destroy()
    vi.useRealTimers()
  })

  describe('generateKey', () => {
    it('params 键序不同 → 生成同一个键', () => {
      cache.set({ endpoint: '/api/x', params: { a: 1, b: 2 } }, 'v')
      cache.set({ endpoint: '/api/x', params: { b: 2, a: 1 } }, 'v2')

      expect(cache.getKeys().length).toBe(1)
      expect(cache.get({ endpoint: '/api/x', params: { b: 2, a: 1 } })).toBe('v2')
    })

    it('tenant/user/endpoint 段前缀正确且顺序稳定', () => {
      cache.set(
        {
          tenantId: 'T1',
          userId: 'U1',
          endpoint: '/api/rooms',
          params: { id: 7 },
          version: '1',
        },
        'value'
      )

      const key = cache.getKeys()[0]
      expect(key.startsWith('tenant:T1|')).toBe(true)
      expect(key).toContain('|user:U1|')
      expect(key).toContain('|endpoint:/api/rooms|')
      expect(key).toContain('|params:')
      expect(key.endsWith('|v:1')).toBe(true)
    })

    it('无 tenant / user 时不产生空段', () => {
      cache.set({ endpoint: '/api/y' }, 'value')
      expect(cache.getKeys()[0]).toBe('endpoint:/api/y')
    })
  })

  describe('按段删除（deleteByTenant / deleteByUser / deleteByEndpoint）', () => {
    const tenantKey = {
      tenantId: 'T1',
      userId: 'U1',
      endpoint: '/api/rooms',
      params: { page: 1 },
    }

    it('deleteByTenant 能删除真实键（删除数 > 0 且 has()===false）', () => {
      cache.set(tenantKey, 'value')
      expect(cache.has(tenantKey)).toBe(true)

      const deleted = cache.deleteByTenant('T1')
      expect(deleted).toBeGreaterThan(0)
      expect(cache.has(tenantKey)).toBe(false)
      expect(cache.getKeys().length).toBe(0)
    })

    it('deleteByUser 能删除真实键（删除数 > 0 且 has()===false）', () => {
      cache.set(tenantKey, 'value')
      expect(cache.has(tenantKey)).toBe(true)

      const deleted = cache.deleteByUser('U1')
      expect(deleted).toBeGreaterThan(0)
      expect(cache.has(tenantKey)).toBe(false)
    })

    it('deleteByEndpoint 能删除真实键（删除数 > 0 且 has()===false）', () => {
      cache.set(tenantKey, 'value')
      expect(cache.has(tenantKey)).toBe(true)

      const deleted = cache.deleteByEndpoint('/api/rooms')
      expect(deleted).toBeGreaterThan(0)
      expect(cache.has(tenantKey)).toBe(false)
    })

    it('deleteByUser 只影响目标用户，其它用户条目保留', () => {
      const other = { tenantId: 'T1', userId: 'U2', endpoint: '/api/rooms' }
      cache.set(tenantKey, 'v1')
      cache.set(other, 'v2')

      const deleted = cache.deleteByUser('U1')
      expect(deleted).toBe(1)
      expect(cache.has(tenantKey)).toBe(false)
      expect(cache.has(other)).toBe(true)
    })

    it('deleteByEndpoint 只影响目标端点，其它端点条目保留', () => {
      const other = { tenantId: 'T1', userId: 'U1', endpoint: '/api/other' }
      cache.set(tenantKey, 'v1')
      cache.set(other, 'v2')

      const deleted = cache.deleteByEndpoint('/api/rooms')
      expect(deleted).toBe(1)
      expect(cache.has(tenantKey)).toBe(false)
      expect(cache.has(other)).toBe(true)
    })

    it('deleteByTenant 只影响目标租户，其它租户条目保留', () => {
      const other = { tenantId: 'T2', userId: 'U1', endpoint: '/api/rooms' }
      cache.set(tenantKey, 'v1')
      cache.set(other, 'v2')

      const deleted = cache.deleteByTenant('T1')
      expect(deleted).toBe(1)
      expect(cache.has(tenantKey)).toBe(false)
      expect(cache.has(other)).toBe(true)
    })

    it('无匹配条目时返回 0（不抛错）', () => {
      cache.set(tenantKey, 'value')
      expect(cache.deleteByUser('nobody')).toBe(0)
      expect(cache.deleteByEndpoint('/nope')).toBe(0)
      expect(cache.deleteByTenant('nope')).toBe(0)
      expect(cache.has(tenantKey)).toBe(true)
    })
  })

  describe('正则元字符安全', () => {
    it('含 . * + ? ( ) | 的 id 不误匹配其它键，也不抛错', () => {
      const tricky = {
        tenantId: 'a.b',
        userId: 'x+y',
        endpoint: 'p(q)',
        params: { 'k|1': 'v' },
      }
      const innocent = {
        tenantId: 'axb',
        userId: 'xxy',
        endpoint: 'pq',
      }

      cache.set(tricky, 'tricky-value')
      cache.set(innocent, 'innocent-value')

      // a.b 只删除 tenant=a.b 的条目，不影响 axb
      expect(() => cache.deleteByTenant('a.b')).not.toThrow()
      expect(cache.has(tricky)).toBe(false)
      expect(cache.has(innocent)).toBe(true)

      // 已删除的条目不会再次命中；元字符不会误伤 innocent
      expect(cache.deleteByTenant('a.b')).toBe(0)
      expect(cache.deleteByUser('x+y')).toBe(0)
      expect(cache.deleteByEndpoint('p(q)')).toBe(0)
      expect(cache.has(innocent)).toBe(true)
    })

    it('含元字符的端点可被精确删除', () => {
      const tricky = { endpoint: 'p(q)' }
      const innocent = { endpoint: 'pq' }
      cache.set(tricky, 'a')
      cache.set(innocent, 'b')

      expect(cache.deleteByEndpoint('p(q)')).toBe(1)
      expect(cache.has(tricky)).toBe(false)
      expect(cache.has(innocent)).toBe(true)
    })
  })

  describe('读写与统计', () => {
    it('set/get/has/delete 正常', () => {
      const keyConfig = { endpoint: '/api/stats' }
      expect(cache.get(keyConfig)).toBeUndefined()
      cache.set(keyConfig, 'payload')
      expect(cache.get(keyConfig)).toBe('payload')
      expect(cache.has(keyConfig)).toBe(true)
      expect(cache.delete(keyConfig)).toBe(true)
      expect(cache.has(keyConfig)).toBe(false)
    })

    it('getStats 统计 hits/misses/hitRate', () => {
      const keyConfig = { endpoint: '/api/stats' }
      cache.set(keyConfig, 'payload')

      cache.get(keyConfig)
      cache.get(keyConfig)
      cache.get({ endpoint: '/api/missing' })

      const stats = cache.getStats()
      expect(stats.hits).toBe(2)
      expect(stats.misses).toBe(1)
      expect(stats.hitRate).toBeCloseTo(2 / 3, 5)
      expect(stats.size).toBe(1)
      expect(stats.keys.length).toBe(1)
      expect(stats.topHitKeys.length).toBeGreaterThan(0)
      expect(stats.topHitKeys[0].hits).toBe(2)
    })

    it('clear() 清空缓存与统计', () => {
      cache.set({ endpoint: '/api/a' }, 'v')
      cache.get({ endpoint: '/api/a' })
      cache.clear()

      const stats = cache.getStats()
      expect(stats.size).toBe(0)
      expect(stats.hits).toBe(0)
      expect(stats.misses).toBe(0)
    })

    it('getMany / setMany / deleteMany / warmup 正常', () => {
      const a = { endpoint: '/api/a' }
      const b = { endpoint: '/api/b' }

      cache.setMany([
        { keyConfig: a, value: 'va' },
        { keyConfig: b, value: 'vb' },
      ])
      expect(cache.getMany([a, b]).size).toBe(2)

      expect(cache.deleteMany([a, b])).toBe(2)
      expect(cache.getKeys().length).toBe(0)

      cache.warmup([{ keyConfig: a, value: 'warm' }])
      expect(cache.get(a)).toBe('warm')
    })
  })

  describe('TTL 过期', () => {
    it('短 TTL 到期后 get 返回 undefined', () => {
      vi.useFakeTimers()
      const shortCache = new HotDataCache<string>({ ttl: 1000 })
      const keyConfig = { endpoint: '/api/ttl' }

      shortCache.set(keyConfig, 'value')
      expect(shortCache.get(keyConfig)).toBe('value')

      vi.advanceTimersByTime(1500)
      expect(shortCache.get(keyConfig)).toBeUndefined()
      expect(shortCache.has(keyConfig)).toBe(false)

      shortCache.destroy()
    })

    it('cleanup() 清理过期条目', () => {
      vi.useFakeTimers()
      const shortCache = new HotDataCache<string>({ ttl: 1000 })
      shortCache.set({ endpoint: '/api/ttl' }, 'value')

      vi.advanceTimersByTime(1500)
      expect(shortCache.cleanup()).toBe(1)
      expect(shortCache.getKeys().length).toBe(0)

      shortCache.destroy()
    })
  })

  describe('maxSize / LRU 淘汰', () => {
    it('超过 maxSize 时淘汰最久未访问的条目', () => {
      vi.useFakeTimers()
      const lruCache = new HotDataCache<string>({ ttl: 60_000, maxSize: 2 })

      lruCache.set({ endpoint: '/api/1' }, 'v1')
      vi.advanceTimersByTime(10)
      lruCache.set({ endpoint: '/api/2' }, 'v2')
      vi.advanceTimersByTime(10)
      // 访问第一个，提升其最近使用时间
      lruCache.get({ endpoint: '/api/1' })
      vi.advanceTimersByTime(10)
      lruCache.set({ endpoint: '/api/3' }, 'v3')

      expect(lruCache.getKeys().length).toBeLessThanOrEqual(2)
      expect(lruCache.has({ endpoint: '/api/2' })).toBe(false)
      expect(lruCache.has({ endpoint: '/api/1' })).toBe(true)

      lruCache.destroy()
    })
  })

  describe('export / import', () => {
    it('export → import 往返保持数据', () => {
      cache.set({ endpoint: '/api/a' }, 'va')
      cache.set({ tenantId: 'T1', endpoint: '/api/b' }, 'vb')

      const snapshot = cache.export()
      expect(Object.keys(snapshot).length).toBe(2)

      const target = new HotDataCache<string>({ ttl: 60_000 })
      target.import(snapshot)

      expect(target.get({ endpoint: '/api/a' })).toBe('va')
      expect(target.get({ tenantId: 'T1', endpoint: '/api/b' })).toBe('vb')
      expect(target.getKeys().length).toBe(2)

      target.destroy()
    })
  })

  describe('定时器生命周期', () => {
    it('destroy() 后定时器被清理', () => {
      vi.useFakeTimers()
      const timerCache = new HotDataCache<string>({ ttl: 60_000 })

      expect(vi.getTimerCount()).toBeGreaterThan(0)

      timerCache.destroy()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('destroy() 可重复调用且不抛错', () => {
      expect(() => {
        cache.destroy()
        cache.destroy()
      }).not.toThrow()
    })
  })

  describe('工厂函数与预设', () => {
    it('createHotDataCache 返回可用实例', () => {
      const instance = createHotDataCache<string>(CachePresets.SHORT)
      instance.set({ endpoint: '/api/x' }, 'v')
      expect(instance.get({ endpoint: '/api/x' })).toBe('v')
      expect(instance.deleteByEndpoint('/api/x')).toBe(1)
      instance.destroy()
    })

    it('CachePresets 提供合理的 ttl/maxSize', () => {
      expect(CachePresets.SHORT.ttl).toBeGreaterThan(0)
      expect(CachePresets.MEDIUM.maxSize).toBeGreaterThan(0)
      expect(CachePresets.LONG.ttl).toBeGreaterThan(CachePresets.MEDIUM.ttl)
    })
  })
})
