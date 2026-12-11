/**
 * Observable Store Tests
 *
 * 覆盖 src/lib/prefetch/observable-store.ts（基线零覆盖）
 */

import { describe, it, expect, vi } from 'vitest'
import { createObservableStore, type StoreListener } from '../observable-store'

describe('createObservableStore', () => {
  describe('初始状态', () => {
    it('get 返回初始值', () => {
      const store = createObservableStore(42)
      expect(store.get()).toBe(42)
    })

    it('get 在未 set 时保持引用稳定', () => {
      const store = createObservableStore({ a: 1 })
      const first = store.get()
      const second = store.get()
      expect(first).toBe(second)
    })

    it('支持 falsy 初始值', () => {
      expect(createObservableStore(0).get()).toBe(0)
      expect(createObservableStore('').get()).toBe('')
      expect(createObservableStore(null).get()).toBe(null)
      expect(createObservableStore(false).get()).toBe(false)
    })
  })

  describe('set', () => {
    it('set 后 get 返回新值', () => {
      const store = createObservableStore(1)
      store.set(2)
      expect(store.get()).toBe(2)
    })

    it('set 为相同值时不触发监听器', () => {
      const store = createObservableStore('a')
      const listener = vi.fn()
      store.subscribe(listener)

      store.set('a')
      expect(listener).not.toHaveBeenCalled()
    })

    it('set 为不同值时触发监听器一次', () => {
      const store = createObservableStore('a')
      const listener = vi.fn()
      store.subscribe(listener)

      store.set('b')
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('Object.is 相等（NaN）不触发监听器', () => {
      const store = createObservableStore(NaN)
      const listener = vi.fn()
      store.subscribe(listener)

      store.set(NaN)
      expect(listener).not.toHaveBeenCalled()
    })

    it('支持对象值的替换', () => {
      const store = createObservableStore<{ n: number }>({ n: 1 })
      store.set({ n: 2 })
      expect(store.get().n).toBe(2)
    })
  })

  describe('subscribe', () => {
    it('返回取消订阅函数', () => {
      const store = createObservableStore(0)
      const listener = vi.fn()
      const unsubscribe = store.subscribe(listener)

      expect(typeof unsubscribe).toBe('function')

      unsubscribe()
      store.set(1)
      expect(listener).not.toHaveBeenCalled()
    })

    it('多个监听器全部被通知', () => {
      const store = createObservableStore(0)
      const a = vi.fn()
      const b = vi.fn()
      store.subscribe(a)
      store.subscribe(b)

      store.set(1)
      expect(a).toHaveBeenCalledTimes(1)
      expect(b).toHaveBeenCalledTimes(1)
    })

    it('取消订阅一个监听器不影响其他监听器', () => {
      const store = createObservableStore(0)
      const a = vi.fn()
      const b = vi.fn()
      const unsubA = store.subscribe(a)
      store.subscribe(b)

      unsubA()
      store.set(1)

      expect(a).not.toHaveBeenCalled()
      expect(b).toHaveBeenCalledTimes(1)
    })

    it('同一个监听器重复订阅只会被通知一次', () => {
      const store = createObservableStore(0)
      const listener = vi.fn()
      store.subscribe(listener)
      store.subscribe(listener)

      store.set(1)
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('监听器类型为无参回调', () => {
      const store = createObservableStore(0)
      const listener: StoreListener = vi.fn()
      store.subscribe(listener)
      store.set(5)
      expect(listener).toHaveBeenCalled()
    })
  })
})
