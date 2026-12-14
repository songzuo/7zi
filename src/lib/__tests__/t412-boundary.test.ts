/**
 * T412 边界回归测试
 *
 * 覆盖：本轮修复的 throttle 尾沿语义 / LRU 忠实存储语义 / 搜索缓存键隔离 /
 *       createAppError statusCode 推导 / formatFileSize 负数处理。
 *
 * 这些都是「实现语义容易漂移、断言容易过期」的地方，用显式断言钉死。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { throttle, debounce, memoize, sleep } from '@/lib/utils/async'
import { LRUCache } from '@/lib/cache/lru-cache'
import { formatFileSize } from '@/lib/utils/format'
import { createAppError } from '@/lib/errors'
import { searchItems, highlightSearchTerm, applySort, toggleSortDirection } from '@/lib/search-filter'

describe('T412 边界回归', () => {
  describe('throttle 尾沿语义', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('窗口内连续调用只执行一次', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('a')
      throttled('b')
      throttled('c')

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('a')
    })

    it('窗口结束执行尾沿调用，参数是缓冲中的最后一个', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('first')
      throttled('second')
      throttled('third')
      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(2)
      expect(fn).toHaveBeenNthCalledWith(2, 'third')
    })

    it('尾沿调用后开启新窗口，新窗口参数不会被丢弃', () => {
      // 回归：修复前，尾沿执行后排的定时器只置 inThrottle=false，
      // 新窗口里缓冲的参数被静默丢弃 —— 调用方永远等不到那次回调。
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('a')
      throttled('b') // 窗口 1 尾沿
      vi.advanceTimersByTime(100)
      expect(fn).toHaveBeenCalledTimes(2)

      throttled('c') // 窗口 2 缓冲
      vi.advanceTimersByTime(100)
      expect(fn).toHaveBeenCalledTimes(3)
      expect(fn).toHaveBeenNthCalledWith(3, 'c')
    })

    it('连续三个窗口的尾沿参数都会送达', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled(1)
      throttled(2)
      vi.advanceTimersByTime(100)
      throttled(3)
      vi.advanceTimersByTime(100)
      throttled(4)
      vi.advanceTimersByTime(100)

      expect(fn.mock.calls.map(c => c[0])).toEqual([1, 2, 3, 4])
    })

    it('limit <= 0 时直接透传，不节流', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 0)

      throttled('a')
      throttled('b')
      throttled('c')

      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('cancel 会清除待执行的尾沿调用', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('a')
      throttled('b')
      throttled.cancel()
      vi.advanceTimersByTime(200)

      expect(fn).toHaveBeenCalledTimes(1)
    })

    it('pending 在窗口内为 true，窗口结束后为 false', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      expect(throttled.pending()).toBe(false)
      throttled('a')
      expect(throttled.pending()).toBe(true)

      vi.advanceTimersByTime(100)
      // 若窗口内无缓冲参数，窗口结束后应回到 false
      expect(throttled.pending()).toBe(false)
    })

    it('cancel 后 pending 为 false', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled('a')
      throttled.cancel()
      expect(throttled.pending()).toBe(false)
    })

    it('两个 throttle 实例互不影响', () => {
      const fn1 = vi.fn()
      const fn2 = vi.fn()
      const t1 = throttle(fn1, 100)
      const t2 = throttle(fn2, 200)

      t1('a')
      t2('b')
      vi.advanceTimersByTime(100)

      expect(fn1).toHaveBeenCalledTimes(1)
      expect(fn2).toHaveBeenCalledTimes(1)
    })

    it('长参数列表也能正确传递', () => {
      const fn = vi.fn()
      const throttled = throttle(fn, 100)

      throttled(1, 'two', { three: 3 })
      throttled(4, 'five', { six: 6 })
      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenNthCalledWith(2, 4, 'five', { six: 6 })
    })
  })

  describe('debounce 边界', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('连续调用只执行最后一次', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('a')
      debounced('b')
      debounced('c')
      vi.advanceTimersByTime(100)

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('c')
    })

    it('flush 立即执行待执行的调用', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('a')
      debounced.flush()

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith('a')
    })

    it('cancel 后不再执行', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      debounced('a')
      debounced.cancel()
      vi.advanceTimersByTime(200)

      expect(fn).not.toHaveBeenCalled()
    })

    it('pending 反映是否有待执行调用', () => {
      const fn = vi.fn()
      const debounced = debounce(fn, 100)

      expect(debounced.pending()).toBe(false)
      debounced('a')
      expect(debounced.pending()).toBe(true)
      vi.advanceTimersByTime(100)
      expect(debounced.pending()).toBe(false)
    })
  })

  describe('memoize 边界', () => {
    it('不同参数分别缓存', () => {
      const fn = vi.fn((x: number) => x * 2)
      const memoized = memoize(fn as (...args: unknown[]) => number)

      expect(memoized(5)).toBe(10)
      expect(memoized(10)).toBe(20)
      expect(memoized(5)).toBe(10)
      expect(fn).toHaveBeenCalledTimes(2)
    })

    it('clear 清空缓存', () => {
      const fn = vi.fn((x: number) => x * 2)
      const memoized = memoize(fn as (...args: unknown[]) => number)

      memoized(5)
      memoized.clear()
      memoized(5)

      expect(fn).toHaveBeenCalledTimes(2)
    })

    it('has 判断是否命中缓存', () => {
      const fn = vi.fn((x: number) => x * 2)
      const memoized = memoize(fn as (...args: unknown[]) => number)

      memoized(5)
      expect(memoized.has(5)).toBe(true)
      expect(memoized.has(6)).toBe(false)
    })

    it('delete 删除指定缓存', () => {
      const fn = vi.fn((x: number) => x * 2)
      const memoized = memoize(fn as (...args: unknown[]) => number)

      memoized(5)
      memoized.delete(5)
      memoized(5)

      expect(fn).toHaveBeenCalledTimes(2)
    })
  })

  describe('LRU 忠实存储语义', () => {
    it('存 undefined 取出 undefined（不是 null）', () => {
      const cache = new LRUCache<string | undefined>(10)
      cache.set('k', undefined)

      expect(cache.get('k')).toBeUndefined()
    })

    it('未命中返回 null', () => {
      const cache = new LRUCache<string>(10)

      expect(cache.get('nope')).toBeNull()
    })

    it('存 null 取出 null', () => {
      const cache = new LRUCache<string | null>(10)
      cache.set('k', null)

      expect(cache.get('k')).toBeNull()
    })

    it('TTL <= 0 立即过期', () => {
      const cache = new LRUCache<string>(10)
      cache.set('k', 'v', 0)

      expect(cache.get('k')).toBeNull()
    })

    it('maxSize <= 0 时不存任何东西', () => {
      const cache = new LRUCache<string>(0)
      cache.set('k', 'v')

      expect(cache.get('k')).toBeNull()
    })

    it('超出容量时淘汰最久未用的项', () => {
      const cache = new LRUCache<string>(2)
      cache.set('a', '1')
      cache.set('b', '2')
      cache.get('a') // a 变成最近使用
      cache.set('c', '3') // 淘汰 b

      expect(cache.get('b')).toBeNull()
      expect(cache.get('a')).toBe('1')
      expect(cache.get('c')).toBe('3')
    })

    it('has 命中也会刷新 LRU 顺序', () => {
      const cache = new LRUCache<string>(2)
      cache.set('a', '1')
      cache.set('b', '2')
      cache.has('a')
      cache.set('c', '3')

      expect(cache.get('a')).toBe('1')
      expect(cache.get('b')).toBeNull()
    })
  })

  describe('formatFileSize 边界', () => {
    it('负数保留负号', () => {
      expect(formatFileSize(-1024)).toBe('-1.0 KB')
      expect(formatFileSize(-512)).toBe('-512.0 B')
    })

    it('0 返回 0.0 B', () => {
      expect(formatFileSize(0)).toBe('0.0 B')
    })

    it('NaN 返回 NaN B', () => {
      expect(formatFileSize(NaN)).toBe('NaN B')
    })

    it('Infinity 返回 Infinity B', () => {
      expect(formatFileSize(Infinity)).toBe('Infinity B')
    })

    it('自定义小数位', () => {
      expect(formatFileSize(1536, 0)).toBe('2 KB')
      expect(formatFileSize(1536, 2)).toBe('1.50 KB')
    })
  })

  describe('createAppError statusCode 推导', () => {
    it('未指定 code 时 statusCode 推导为 500，永远不是 undefined', () => {
      const error = createAppError('boom')

      expect(error.statusCode).toBe(500)
      expect(error.statusCode).not.toBeUndefined()
    })

    it('显式指定 statusCode 时被尊重', () => {
      const error = createAppError('boom', undefined, 404)

      expect(error.statusCode).toBe(404)
    })
  })

  describe('搜索缓存键隔离', () => {
    interface Item {
      title: string
      description: string
    }

    const items: Item[] = [
      { title: '搜索功能优化', description: '描述一' },
      { title: '其它条目', description: '搜索描述' },
    ]

    it('includeHighlights=false 不会命中 true 的缓存', () => {
      // 回归：缓存键漏了 includeHighlights，导致 false 配置拿到带高亮的缓存结果
      const withHl = searchItems(items, '搜索', { target: 'all', includeHighlights: true })
      const withoutHl = searchItems(items, '搜索', { target: 'all', includeHighlights: false })

      expect(withHl.some(r => r.highlights.length > 0)).toBe(true)
      expect(withoutHl.every(r => r.highlights.length === 0)).toBe(true)
    })

    it('minScore 不同不会互相串味', () => {
      const loose = searchItems(items, '搜索', { target: 'all', minScore: 0 })
      const strict = searchItems(items, '搜索', { target: 'all', minScore: 0.99 })

      expect(strict.length).toBeLessThanOrEqual(loose.length)
    })

    it('空查询返回全部条目', () => {
      const results = searchItems(items, '', { target: 'all' })

      expect(results).toHaveLength(items.length)
    })
  })

  describe('highlightSearchTerm 边界', () => {
    it('空查询原样返回', () => {
      expect(highlightSearchTerm('abc', '')).toBe('abc')
    })

    it('空白查询原样返回', () => {
      expect(highlightSearchTerm('abc', '   ')).toBe('abc')
    })

    it('无匹配原样返回', () => {
      expect(highlightSearchTerm('abc', 'zzz')).toBe('abc')
    })

    it('精确匹配产出 mark 且保留前后文', () => {
      const result = highlightSearchTerm('前缀abc后缀', 'abc')

      expect(result).toContain('<mark')
      expect(result).toContain('前缀')
      expect(result).toContain('后缀')
    })
  })

  describe('排序边界', () => {
    interface Item {
      id: number
      name: string
    }

    const rows: Item[] = [
      { id: 3, name: 'c' },
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ]

    it('升序排序', () => {
      const sorted = applySort(rows, { field: 'id', direction: 'asc' })

      expect(sorted.map(r => r.id)).toEqual([1, 2, 3])
    })

    it('降序排序', () => {
      const sorted = applySort(rows, { field: 'id', direction: 'desc' })

      expect(sorted.map(r => r.id)).toEqual([3, 2, 1])
    })

    it('toggleSortDirection 在 asc/desc 间切换', () => {
      expect(toggleSortDirection('asc')).toBe('desc')
      expect(toggleSortDirection('desc')).toBe('asc')
    })
  })

  describe('sleep 边界', () => {
    it('resolve 后确实等待了对应时长', async () => {
      const start = Date.now()
      await sleep(30)

      // 允许一定误差，避免 CI 负载导致 flake
      expect(Date.now() - start).toBeGreaterThanOrEqual(25)
    })
  })
})
