import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useLocalStorage, useSessionStorage } from './useLocalStorage'
import { logger } from '@/lib/logger'

// 实现在存储异常时走 logger.warn（非 console.warn）；mock 后断言真实日志通道。
vi.mock('@/lib/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    auth: vi.fn(),
    setContext: vi.fn(),
    clearContext: vi.fn(),
    child: vi.fn(() => ({
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    })),
  },
}))

describe('useLocalStorage', () => {
  let localStorageMock: { [key: string]: string }

  beforeEach(() => {
    localStorageMock = {}

    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: vi.fn((key: string) => localStorageMock[key] || null),
        setItem: vi.fn((key: string, value: string) => {
          localStorageMock[key] = value
        }),
        removeItem: vi.fn((key: string) => {
          delete localStorageMock[key]
        }),
        clear: vi.fn(() => {
          localStorageMock = {}
        }),
        length: 0,
        key: vi.fn(),
      },
      writable: true,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('初始化', () => {
    it('应该使用初始值当 localStorage 为空时', () => {
      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      expect(result.current[0]).toBe('initial')
    })

    it('应该从 localStorage 读取已存在的值', () => {
      localStorageMock['test-key'] = JSON.stringify('stored-value')

      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      expect(result.current[0]).toBe('stored-value')
    })

    it('应该正确处理对象类型的初始值', () => {
      const initialValue = { name: 'test', count: 0 }
      const { result } = renderHook(() => useLocalStorage('test-key', initialValue))

      expect(result.current[0]).toEqual(initialValue)
    })

    it('应该正确处理数组类型的初始值', () => {
      const initialValue = [1, 2, 3]
      const { result } = renderHook(() => useLocalStorage('test-key', initialValue))

      expect(result.current[0]).toEqual(initialValue)
    })

    it('应该正确处理数字类型的初始值', () => {
      const { result } = renderHook(() => useLocalStorage('count', 42))

      expect(result.current[0]).toBe(42)
    })

    it('应该正确处理布尔类型的初始值', () => {
      const { result } = renderHook(() => useLocalStorage('flag', true))

      expect(result.current[0]).toBe(true)
    })
  })

  describe('setValue', () => {
    it('应该更新状态值', () => {
      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      act(() => {
        result.current[1]('new-value')
      })

      expect(result.current[0]).toBe('new-value')
    })

    it('应该将值存储到 localStorage', () => {
      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      act(() => {
        result.current[1]('new-value')
      })

      expect(window.localStorage.setItem).toHaveBeenCalledWith(
        'test-key',
        JSON.stringify('new-value')
      )
    })

    it('应该支持函数式更新', () => {
      const { result } = renderHook(() => useLocalStorage('count', 0))

      act(() => {
        result.current[1](prev => prev + 1)
      })

      expect(result.current[0]).toBe(1)
    })

    it('应该支持对象更新', () => {
      const { result } = renderHook(() => useLocalStorage('user', { name: 'John', age: 20 }))

      act(() => {
        result.current[1]({ name: 'Jane', age: 25 })
      })

      expect(result.current[0]).toEqual({ name: 'Jane', age: 25 })
    })

    it('应该支持部分对象更新（使用函数）', () => {
      const { result } = renderHook(() => useLocalStorage('user', { name: 'John', age: 20 }))

      act(() => {
        result.current[1](prev => ({ ...prev, age: 21 }))
      })

      expect(result.current[0]).toEqual({ name: 'John', age: 21 })
    })

    it('应该支持数组更新', () => {
      const { result } = renderHook(() => useLocalStorage('items', [1, 2]))

      act(() => {
        result.current[1]([1, 2, 3])
      })

      expect(result.current[0]).toEqual([1, 2, 3])
    })

    it('应该支持数组 push 操作（使用函数）', () => {
      const { result } = renderHook(() => useLocalStorage('items', [1, 2]))

      act(() => {
        result.current[1](prev => [...prev, 3])
      })

      expect(result.current[0]).toEqual([1, 2, 3])
    })
  })

  describe('自定义序列化', () => {
    it('应该支持自定义 serialize 函数', () => {
      const customSerialize = (value: Date) => value.toISOString()
      const customDeserialize = (value: string) => new Date(value)

      const date = new Date('2024-01-01')
      const { result } = renderHook(() =>
        useLocalStorage('date', date, {
          serialize: customSerialize,
          deserialize: customDeserialize,
        })
      )

      expect(result.current[0].toISOString()).toBe(date.toISOString())
    })

    it('应该使用自定义序列化存储值', () => {
      const customSerialize = vi.fn((value: string) => value.toUpperCase())
      const customDeserialize = vi.fn((value: string) => value.toLowerCase())

      const { result } = renderHook(() =>
        useLocalStorage('test-key', 'hello', {
          serialize: customSerialize,
          deserialize: customDeserialize,
        })
      )

      act(() => {
        result.current[1]('world')
      })

      expect(customSerialize).toHaveBeenCalledWith('world')
    })
  })

  describe('错误处理', () => {
    it('当 localStorage.getItem 抛出错误时应该返回初始值', () => {
      const warnSpy = vi.spyOn(logger, 'warn')

      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn(() => {
            throw new Error('Storage error')
          }),
          setItem: vi.fn(),
          removeItem: vi.fn(),
          clear: vi.fn(),
          length: 0,
          key: vi.fn(),
        },
        writable: true,
      })

      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      expect(result.current[0]).toBe('initial')
      expect(warnSpy).toHaveBeenCalled()

    })

    it('当 localStorage.setItem 抛出错误时不应该崩溃', () => {
      const warnSpy = vi.spyOn(logger, 'warn')

      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn(() => null),
          setItem: vi.fn(() => {
            throw new Error('Storage full')
          }),
          removeItem: vi.fn(),
          clear: vi.fn(),
          length: 0,
          key: vi.fn(),
        },
        writable: true,
      })

      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      act(() => {
        result.current[1]('new-value')
      })

      expect(result.current[0]).toBe('new-value') // 状态仍然更新
      expect(warnSpy).toHaveBeenCalled()

    })

    it('当 JSON.parse 失败时应该返回初始值', () => {
      const warnSpy = vi.spyOn(logger, 'warn')

      localStorageMock['test-key'] = 'invalid-json{{{'

      const { result } = renderHook(() => useLocalStorage('test-key', 'initial'))

      expect(result.current[0]).toBe('initial')
      expect(warnSpy).toHaveBeenCalled()

    })
  })

  // SSR 兼容性的用例原来在这里，是个零断言的 it.skip 空壳。
  // 现在移到 src/hooks/useLocalStorage.ssr.test.ts —— 那里有 4 个真实断言，
  // 因为它需要 mock isBrowser()，而同文件的其它用例依赖真实浏览器环境，
  // 放在一个文件里会互相干扰。
})

describe('useSessionStorage', () => {
  it('应该使用 useLocalStorage 实现', () => {
    const { result } = renderHook(() => useSessionStorage('test-key', 'initial'))

    expect(result.current[0]).toBe('initial')
  })

  it('应该支持更新值', () => {
    const { result } = renderHook(() => useSessionStorage('test-key', 'initial'))

    act(() => {
      result.current[1]('updated')
    })

    expect(result.current[0]).toBe('updated')
  })

  it('应该支持函数式更新', () => {
    const { result } = renderHook(() => useSessionStorage('count', 0))

    act(() => {
      result.current[1](prev => prev + 10)
    })

    expect(result.current[0]).toBe(10)
  })
})
