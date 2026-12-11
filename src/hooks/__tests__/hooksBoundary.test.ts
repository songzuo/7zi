/**
 * hooks 边界回归测试（T433）
 *
 * 覆盖本轮修过的 hook 在**异常/边界输入**下的行为：
 *   - useLocalStorage：JSON 损坏、写入配额异常、函数式更新、key 隔离、自定义序列化
 *   - useNotifications：localStorage 读取抛异常、损坏 JSON、已读计数、持久化写回、上限裁剪
 *
 * 依据：
 *   - src/hooks/useLocalStorage.ts 的读/写路径都包了 try/catch，失败必须回落而不是抛错；
 *   - src/hooks/useNotifications.ts 本轮补上了 localStorage.getItem 的 try/catch
 *     （隐私模式/存储被禁用时 localStorage 会直接抛异常，原来会白屏）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useLocalStorage } from '@/hooks/useLocalStorage'
import { useNotifications } from '@/hooks/useNotifications'

describe('useLocalStorage 边界回归', () => {
  let getItemSpy: ReturnType<typeof vi.spyOn>
  let setItemSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    getItemSpy = vi.spyOn(window.localStorage, 'getItem')
    setItemSpy = vi.spyOn(window.localStorage, 'setItem')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('存储内容是损坏的 JSON 时应回落到初始值而不是抛错', () => {
    getItemSpy.mockReturnValue('{ this is not json')

    const { result } = renderHook(() => useLocalStorage<string>('broken-key', 'fallback'))

    expect(result.current[0]).toBe('fallback')
  })

  it('setItem 抛异常（配额满）时应保留内存值且不抛错', () => {
    getItemSpy.mockReturnValue(null)
    setItemSpy.mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    const { result } = renderHook(() => useLocalStorage<string>('quota-key', 'init'))

    expect(() => {
      act(() => {
        result.current[1]('updated')
      })
    }).not.toThrow()

    // 内存值仍然更新（只是没写进 localStorage）
    expect(result.current[0]).toBe('updated')
  })

  it('getItem 抛异常时应回落到初始值而不是抛错', () => {
    getItemSpy.mockImplementation(() => {
      throw new Error('SecurityError: storage disabled')
    })

    const { result } = renderHook(() => useLocalStorage<number>('denied-key', 42))

    expect(result.current[0]).toBe(42)
  })

  it('函数式更新应基于上一次的最新值', () => {
    getItemSpy.mockReturnValue(null)

    const { result } = renderHook(() => useLocalStorage<number>('counter-key', 0))

    act(() => {
      result.current[1](prev => prev + 1)
    })
    act(() => {
      result.current[1](prev => prev + 1)
    })

    expect(result.current[0]).toBe(2)
  })

  it('不同 key 之间应互相隔离', () => {
    getItemSpy.mockImplementation((key: string) => (key === 'a-key' ? '"A"' : '"B"'))

    const a = renderHook(() => useLocalStorage<string>('a-key', 'x'))
    const b = renderHook(() => useLocalStorage<string>('b-key', 'x'))

    expect(a.result.current[0]).toBe('A')
    expect(b.result.current[0]).toBe('B')
  })

  it('应支持自定义 serialize / deserialize', () => {
    getItemSpy.mockReturnValue('custom-encoded')

    const { result } = renderHook(() =>
      useLocalStorage<string>('custom-key', 'init', {
        serialize: value => `custom:${value}`,
        deserialize: raw => raw.replace('custom:', ''),
      })
    )

    expect(result.current[0]).toBe('custom-encoded')

    act(() => {
      result.current[1]('next')
    })

    expect(setItemSpy).toHaveBeenCalledWith('custom-key', 'custom:next')
  })
})

describe('useNotifications 边界回归', () => {
  let getItemSpy: ReturnType<typeof vi.spyOn>
  let setItemSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    getItemSpy = vi.spyOn(window.localStorage, 'getItem')
    setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockReturnValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('localStorage.getItem 抛异常时不应崩溃，且仍能标记加载完成', async () => {
    getItemSpy.mockImplementation(() => {
      throw new Error('SecurityError: storage disabled')
    })

    const { result } = renderHook(() => useNotifications())

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    expect(result.current.notifications).toEqual([])
  })

  it('存储内容是损坏的 JSON 时应回落到空数组', async () => {
    getItemSpy.mockReturnValue('not-json-at-all')

    const { result } = renderHook(() => useNotifications())

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    expect(result.current.notifications).toEqual([])
    expect(result.current.unreadCount).toBe(0)
  })

  it('已存储的通知应被还原，createdAt 仍是 Date 对象', async () => {
    const stored = JSON.stringify([
      {
        id: 'n-1',
        title: '标题',
        message: '内容',
        type: 'info',
        priority: 'high',
        read: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    getItemSpy.mockReturnValue(stored)

    const { result } = renderHook(() => useNotifications())

    await waitFor(() => {
      expect(result.current.notifications).toHaveLength(1)
    })

    expect(result.current.notifications[0].createdAt).toBeInstanceOf(Date)
    expect(result.current.unreadCount).toBe(1)
  })

  it('标记已读后 unreadCount 应递减', async () => {
    getItemSpy.mockReturnValue(null)

    const { result } = renderHook(() => useNotifications({ persist: false }))

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    act(() => {
      result.current.addNotification({ title: 'T', message: 'M' })
    })

    expect(result.current.unreadCount).toBe(1)

    act(() => {
      result.current.markAsRead(result.current.notifications[0].id)
    })

    expect(result.current.unreadCount).toBe(0)
  })

  it('persist 为 true 时应把通知写回 localStorage', async () => {
    getItemSpy.mockReturnValue(null)

    const { result } = renderHook(() => useNotifications({ persist: true }))

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    act(() => {
      result.current.addNotification({ title: 'T', message: 'M' })
    })

    await waitFor(() => {
      expect(setItemSpy).toHaveBeenCalled()
    })

    const lastPayload = setItemSpy.mock.calls.at(-1)?.[1] as string
    expect(JSON.parse(lastPayload)).toHaveLength(1)
  })

  it('超过 maxNotifications 时应裁剪掉旧通知', async () => {
    getItemSpy.mockReturnValue(null)

    const { result } = renderHook(() => useNotifications({ persist: false, maxNotifications: 2 }))

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    act(() => {
      result.current.addNotification({ title: '1', message: 'm' })
    })
    act(() => {
      result.current.addNotification({ title: '2', message: 'm' })
    })
    act(() => {
      result.current.addNotification({ title: '3', message: 'm' })
    })

    expect(result.current.notifications).toHaveLength(2)
    // 最新的通知排在最前面
    expect(result.current.notifications[0].title).toBe('3')
  })

  it('清空全部通知后 unreadCount 应为 0', async () => {
    getItemSpy.mockReturnValue(null)

    const { result } = renderHook(() => useNotifications({ persist: false }))

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true)
    })

    act(() => {
      result.current.addNotification({ title: 'T', message: 'M' })
    })
    act(() => {
      result.current.clearAll()
    })

    expect(result.current.notifications).toEqual([])
    expect(result.current.unreadCount).toBe(0)
  })
})
