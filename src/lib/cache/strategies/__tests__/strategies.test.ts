/**
 * @fileoverview 缓存淘汰策略单元测试
 * @description 覆盖：LRU / LFU / FIFO / TTL 四种策略的选取、计数、衰减、清理与工厂
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  LRUStrategy,
  LFUStrategy,
  FIFOStrategy,
  TTLStrategy,
  createStrategy,
} from '../index'
import type { CacheEntry, StrategyConfig } from '../../types'

const CONFIG: StrategyConfig = {
  type: 'lru',
  maxSize: 100,
  defaultTTL: 60000,
  enableStats: true,
}

function entry(key: string, over: Partial<CacheEntry> = {}): CacheEntry {
  return {
    key,
    value: key,
    createdAt: 1000,
    expiresAt: 2000,
    lastAccessedAt: 1000,
    accessCount: 1,
    status: 'active',
    level: 'L1',
    size: 10,
    ...over,
  }
}

function entries(...list: CacheEntry[]): Map<string, CacheEntry> {
  return new Map(list.map(e => [e.key, e]))
}

describe('cache/strategies', () => {
  describe('LRUStrategy', () => {
    let strategy: LRUStrategy

    beforeEach(() => {
      strategy = new LRUStrategy()
      strategy.init(CONFIG)
    })

    it('name 应为 lru', () => {
      expect(strategy.name).toBe('lru')
    })

    it('应淘汰最久未被访问的条目', () => {
      const map = entries(
        entry('old', { lastAccessedAt: 1 }),
        entry('mid', { lastAccessedAt: 50 }),
        entry('new', { lastAccessedAt: 99 })
      )
      expect(strategy.selectForEviction(map, 1)).toEqual(['old'])
    })

    it('count=2 应淘汰两个最旧的条目', () => {
      const map = entries(
        entry('a', { lastAccessedAt: 1 }),
        entry('b', { lastAccessedAt: 2 }),
        entry('c', { lastAccessedAt: 3 })
      )
      expect(strategy.selectForEviction(map, 2)).toEqual(['a', 'b'])
    })

    it('count 超过条目数时应只返回存在的条目', () => {
      const map = entries(entry('a', { lastAccessedAt: 1 }))
      expect(strategy.selectForEviction(map, 5)).toEqual(['a'])
    })

    it('count=0 应返回空数组', () => {
      const map = entries(entry('a'))
      expect(strategy.selectForEviction(map, 0)).toEqual([])
    })

    it('onAccess 应把键移到访问顺序末尾并去重', () => {
      strategy.onAdd(entry('k'))
      strategy.onAdd(entry('k'))
      expect(strategy.getStats().accessOrderLength).toBe(1)
      strategy.onAccess(entry('k'))
      expect(strategy.getStats().accessOrderLength).toBe(1)
    })

    it('onRemove 应从访问顺序中删除键', () => {
      strategy.onAdd(entry('k'))
      strategy.onRemove('k')
      expect(strategy.getStats().accessOrderLength).toBe(0)
    })

    it('init 应重置访问顺序', () => {
      strategy.onAdd(entry('k'))
      strategy.init(CONFIG)
      expect(strategy.getStats().accessOrderLength).toBe(0)
    })
  })

  describe('LFUStrategy', () => {
    let strategy: LFUStrategy

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      strategy = new LFUStrategy()
      strategy.init(CONFIG)
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('name 应为 lfu', () => {
      expect(strategy.name).toBe('lfu')
    })

    it('应淘汰访问次数最少的条目', () => {
      const map = entries(
        entry('rare', { accessCount: 1 }),
        entry('common', { accessCount: 9 })
      )
      expect(strategy.selectForEviction(map, 1)).toEqual(['rare'])
    })

    it('onAccess 应累加访问次数', () => {
      const e = entry('k', { accessCount: 0 })
      strategy.onAccess(e)
      strategy.onAccess(e)
      expect(e.accessCount).toBe(2)
    })

    it('onAdd 应把访问计数重置为 0', () => {
      const e = entry('k', { accessCount: 7 })
      strategy.onAdd(e)
      expect(e.accessCount).toBe(0)
    })

    it('onRemove 应清除计数', () => {
      strategy.onAdd(entry('k'))
      strategy.onRemove('k')
      expect(strategy.getStats().totalEntries).toBe(0)
    })

    it('超过衰减周期后计数应被衰减', () => {
      const e = entry('k', { accessCount: 10 })
      strategy.onAccess(e)
      vi.setSystemTime(new Date('2026-01-01T00:02:00Z'))
      strategy.selectForEviction(entries(e), 1)
      expect(strategy.getStats().lastDecay).toBe(Date.now())
    })

    it('未超过衰减周期时不应衰减', () => {
      const e = entry('k', { accessCount: 10 })
      strategy.onAccess(e)
      const before = strategy.getStats().lastDecay
      vi.setSystemTime(new Date('2026-01-01T00:00:30Z'))
      strategy.selectForEviction(entries(e), 1)
      expect(strategy.getStats().lastDecay).toBe(before)
    })
  })

  describe('FIFOStrategy', () => {
    let strategy: FIFOStrategy

    beforeEach(() => {
      strategy = new FIFOStrategy()
      strategy.init(CONFIG)
    })

    it('name 应为 fifo', () => {
      expect(strategy.name).toBe('fifo')
    })

    it('应按插入顺序淘汰最早的条目', () => {
      strategy.onAdd(entry('first'))
      strategy.onAdd(entry('second'))
      strategy.onAdd(entry('third'))
      expect(strategy.selectForEviction(entries(), 2)).toEqual(['first', 'second'])
    })

    it('FIFO 不实现 onAccess（访问不影响插入顺序）', () => {
      strategy.onAdd(entry('first'))
      strategy.onAdd(entry('second'))
      expect((strategy as unknown as { onAccess?: unknown }).onAccess).toBeUndefined()
      expect(strategy.selectForEviction(entries(), 1)).toEqual(['first'])
    })

    it('onAdd 不应重复插入同一键', () => {
      strategy.onAdd(entry('k'))
      strategy.onAdd(entry('k'))
      expect(strategy.getStats().insertionOrderLength).toBe(1)
    })

    it('onRemove 应从插入顺序中删除键', () => {
      strategy.onAdd(entry('k'))
      strategy.onRemove('k')
      expect(strategy.getStats().insertionOrderLength).toBe(0)
    })

    it('init 应重置插入顺序', () => {
      strategy.onAdd(entry('k'))
      strategy.init(CONFIG)
      expect(strategy.getStats().insertionOrderLength).toBe(0)
    })
  })

  describe('TTLStrategy', () => {
    let strategy: TTLStrategy

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      strategy = new TTLStrategy()
    })

    afterEach(() => {
      strategy.stopCleanup()
      vi.useRealTimers()
    })

    it('name 应为 ttl', () => {
      expect(strategy.name).toBe('ttl')
    })

    it('init 后应启动清理定时器', () => {
      strategy.init({ ...CONFIG, type: 'ttl', cleanupInterval: 1000 })
      expect(vi.getTimerCount()).toBeGreaterThan(0)
    })

    it('stopCleanup 应停止定时器', () => {
      strategy.init({ ...CONFIG, type: 'ttl', cleanupInterval: 1000 })
      strategy.stopCleanup()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('应选出已过期的条目', () => {
      strategy.init({ ...CONFIG, type: 'ttl' })
      const map = entries(
        entry('expired', { expiresAt: Date.now() - 1 }),
        entry('alive', { expiresAt: Date.now() + 100000 })
      )
      expect(strategy.selectForEviction(map, 5)).toEqual(['expired'])
    })

    it('没有过期条目时应返回空数组', () => {
      strategy.init({ ...CONFIG, type: 'ttl' })
      const map = entries(entry('alive', { expiresAt: Date.now() + 100000 }))
      expect(strategy.selectForEviction(map, 5)).toEqual([])
    })

    it('count 限制过期条目数量', () => {
      strategy.init({ ...CONFIG, type: 'ttl' })
      const map = entries(
        entry('e1', { expiresAt: Date.now() - 10 }),
        entry('e2', { expiresAt: Date.now() - 5 })
      )
      expect(strategy.selectForEviction(map, 1)).toHaveLength(1)
    })
  })

  describe('createStrategy 工厂', () => {
    it('lru 应返回 LRUStrategy 实例', () => {
      expect(createStrategy('lru')).toBeInstanceOf(LRUStrategy)
    })

    it('lfu 应返回 LFUStrategy 实例', () => {
      expect(createStrategy('lfu')).toBeInstanceOf(LFUStrategy)
    })

    it('fifo 应返回 FIFOStrategy 实例', () => {
      expect(createStrategy('fifo')).toBeInstanceOf(FIFOStrategy)
    })

    it('ttl 应返回 TTLStrategy 实例', () => {
      const s = createStrategy('ttl')
      expect(s).toBeInstanceOf(TTLStrategy)
      ;(s as TTLStrategy).stopCleanup()
    })

    it('未知策略应抛出异常', () => {
      expect(() => createStrategy('unknown' as never)).toThrow(/Unknown eviction strategy/)
    })
  })
})
