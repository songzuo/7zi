/**
 * T1137 定向补测 —— `src/lib/collab/utils/id.ts`
 *
 * 桩点边界：被测模块内部逻辑全真跑。仅对外部可观测行为（返回值、哈希结果、计时器）进行断言。
 */
import { describe, it, expect, vi } from 'vitest'
import {
  generateId,
  stringToColor,
  debounce,
  throttle,
  deepClone,
  mergeVectorClocks,
  compareVectorClocks,
  positionFromLineColumn,
  lineColumnFromPosition,
  formatTimestamp,
  timeDifference,
} from '../id'

describe('T1137 generateId', () => {
  it('格式为 <时间戳>-<随机base36串>，同一毫秒下两次调用不同', () => {
    const baseTime = 1700000000000
    vi.useFakeTimers()
    vi.setSystemTime(new Date(baseTime))
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0.123456789)
      .mockReturnValueOnce(0.987654321)

    const id1 = generateId()
    const id2 = generateId()

    expect(id1).toMatch(/^1700000000000-[0-9a-z]+$/)
    expect(id2).toMatch(/^1700000000000-[0-9a-z]+$/)
    expect(id1.split('-')[1]).not.toBe(id2.split('-')[1])
    vi.useRealTimers()
  })

  it('随机部分最多 9 位 base36 字符（slice(2,11)）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(1000))
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const id = generateId()
    const randomPart = id.split('-')[1]
    expect(randomPart.length).toBeLessThanOrEqual(9)
    expect(randomPart.length).toBeGreaterThan(0)
    vi.useRealTimers()
  })
})

describe('T1137 stringToColor', () => {
  it('空串 → hash 0 → 调色板第一色 #FF6B6B', () => {
    expect(stringToColor('')).toBe('#FF6B6B')
  })

  it('同一字符串恒定同色', () => {
    const str = 'hello world'
    expect(stringToColor(str)).toBe(stringToColor(str))
  })

  it('哈希算法为 charCode 求和 % 15（实现细节）', () => {
    // 'a' charCode 97 → 97 % 15 = 7 → colors[7] = '#F7DC6F'
    expect(stringToColor('a')).toBe('#F7DC6F')
    // 'A' charCode 65 → 65 % 15 = 5 → colors[5] = '#DDA0DD'
    expect(stringToColor('A')).toBe('#DDA0DD')
  })

  it('中文字符的 charCode 也参与哈希计算', () => {
    const color = stringToColor('中文')
    expect(color).toBeDefined()
    expect(['#FF6B6B','#4ECDC4','#45B7D1','#96CEB4','#FFEAA7','#DDA0DD','#98D8C8','#F7DC6F','#BB8FCE','#85C1E9','#F8B500','#FF6F61','#6B5B95','#88B04B','#F7CAC9']).toContain(color)
  })
})

describe('T1137 debounce', () => {
  it('只在最后一次调用后触发一次，且参数为最后一次调用', () => {
    vi.useFakeTimers()
    const calls: unknown[][] = []
    const func = (...args: unknown[]) => { calls.push(args) }
    const debounced = debounce(func as (...a: unknown[]) => void, 50)

    debounced(1, 2)
    debounced(3, 4)
    debounced(5, 6)
    expect(calls.length).toBe(0)
    vi.advanceTimersByTime(50)
    expect(calls.length).toBe(1)
    expect(calls[0][0]).toBe(5)
    expect(calls[0][1]).toBe(6)
    vi.useRealTimers()
  })

  it('连续调用会重置计时器（参数最终为最新一次）', () => {
    vi.useFakeTimers()
    const calls: unknown[][] = []
    const func = (...args: unknown[]) => { calls.push(args) }
    const debounced = debounce(func as (...a: unknown[]) => void, 100)

    debounced(1)
    debounced(2)
    debounced(3)
    expect(calls.length).toBe(0)
    vi.advanceTimersByTime(50)
    expect(calls.length).toBe(0)
    vi.advanceTimersByTime(60)
    expect(calls.length).toBe(1)
    expect(calls[0][0]).toBe(3)
    vi.useRealTimers()
  })

  it('返回值恒为 undefined', () => {
    const result = debounce(() => 'hello', 0)()
    expect(result).toBeUndefined()
  })
})

describe('T1137 throttle', () => {
  it('首次立即执行，窗口内后续调用被丢弃；窗口结束后需要再次调用才触发', () => {
    vi.useFakeTimers()
    const calls: unknown[][] = []
    const func = (...args: unknown[]) => { calls.push(args) }
    const throttled = throttle(func as (...a: unknown[]) => void, 100)

    throttled(1)
    throttled(2)
    throttled(3)
    expect(calls.length).toBe(1)
    expect(calls[0][0]).toBe(1)

    vi.advanceTimersByTime(50)
    expect(calls.length).toBe(1)

    vi.advanceTimersByTime(60)
    throttled(4)
    expect(calls.length).toBe(2)
    expect(calls[1][0]).toBe(4)
    vi.useRealTimers()
  })

  it('返回值恒为 undefined', () => {
    const result = throttle(() => 'hello', 100)()
    expect(result).toBeUndefined()
  })

  it('limit <= 0 时：第一次立即执行，同一 tick 内后续被丢弃；setTimeout(0) 后恢复', () => {
    vi.useFakeTimers()
    const calls: unknown[][] = []
    const func = (...args: unknown[]) => { calls.push(args) }
    const throttled = throttle(func as (...a: unknown[]) => void, 0)

    throttled(1)
    throttled(2)
    expect(calls.length).toBe(1)

    vi.advanceTimersByTime(0)
    throttled(3)
    expect(calls.length).toBe(2)
    expect(calls[1][0]).toBe(3)
    vi.useRealTimers()
  })
})

describe('T1137 deepClone', () => {
  it('preserves Date object', () => {
    const original = new Date('2024-01-15T10:30:00Z')
    const cloned = deepClone(original)
    expect(cloned).toBeInstanceOf(Date)
    expect(cloned.getTime()).toBe(original.getTime())
  })

  it('preserves RegExp', () => {
    const original = /abc/gi
    const cloned = deepClone(original)
    expect(cloned).toBeInstanceOf(RegExp)
    expect(cloned.source).toBe(original.source)
    expect(cloned.flags).toBe(original.flags)
  })

  it('preserves Map', () => {
    const original = new Map([['a', 1], ['b', 2]])
    const cloned = deepClone(original)
    expect(cloned).toBeInstanceOf(Map)
    expect(cloned.get('a')).toBe(1)
    expect(cloned.get('b')).toBe(2)
  })

  it('preserves Set', () => {
    const original = new Set([1, 2, 3])
    const cloned = deepClone(original)
    expect(cloned).toBeInstanceOf(Set)
    expect(cloned.has(1)).toBe(true)
    expect(cloned.has(2)).toBe(true)
    expect(cloned.has(3)).toBe(true)
  })

  it('preserves undefined values in plain objects', () => {
    const original = { a: 1, b: undefined, c: 'hi' }
    const cloned = deepClone(original)
    expect(cloned).toEqual({ a: 1, b: undefined, c: 'hi' })
  })

  it('does not crash on circular reference', () => {
    const circular: { name: string; self: unknown } = { name: 'test', self: null }
    circular.self = circular
    const cloned = deepClone(circular)
    expect(cloned.name).toBe('test')
    expect((cloned as { self: unknown }).self).toBe(cloned)
  })

  it('deep clone does not mutate the input object', () => {
    const original = { a: { b: 1 } }
    const cloned = deepClone(original)
    cloned.a.b = 2
    expect(original.a.b).toBe(1)
  })
})

describe('T1137 mergeVectorClocks', () => {
  it('merge takes max per key', () => {
    const clock1 = new Map([['a', 3], ['b', 1]])
    const clock2 = new Map([['b', 5], ['c', 2]])
    const merged = mergeVectorClocks(clock1, clock2)
    expect(merged.get('a')).toBe(3)
    expect(merged.get('b')).toBe(5)
    expect(merged.get('c')).toBe(2)
    expect(clock1.get('b')).toBe(1)
    expect(clock2.get('c')).toBe(2)
  })

  it('key only in clock1 keeps clock1 value (even 0)', () => {
    const clock1 = new Map([['a', 0]])
    const clock2 = new Map()
    const merged = mergeVectorClocks(clock1, clock2)
    expect(merged.get('a')).toBe(0)
  })

  it('empty clocks', () => {
    expect(mergeVectorClocks(new Map(), new Map()).size).toBe(0)
  })
})

describe('T1137 compareVectorClocks', () => {
  it('clock1 > clock2 → 1', () => {
    const clock1 = new Map([['a', 5], ['b', 1]])
    const clock2 = new Map([['a', 3], ['b', 0]])
    expect(compareVectorClocks(clock1, clock2)).toBe(1)
  })

  it('clock1 < clock2 → -1', () => {
    expect(compareVectorClocks(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(-1)
  })

  it('equal clocks → 0', () => {
    expect(compareVectorClocks(new Map([['a', 3]]), new Map([['a', 3]]))).toBe(0)
  })

  it('incomparable clocks (disjoint keys) → 0 (quirk)', () => {
    expect(compareVectorClocks(new Map([['a', 5]]), new Map([['b', 5]]))).toBe(0)
  })

  it('both empty → 0', () => {
    expect(compareVectorClocks(new Map(), new Map())).toBe(0)
  })
})

describe('T1137 positionFromLineColumn', () => {
  it('base: line 0 col 0 → 0', () => {
    expect(positionFromLineColumn('abc\ndef', 0, 0)).toBe(0)
  })

  it('line 1 col 0 → 4', () => {
    expect(positionFromLineColumn('abc\ndef', 1, 0)).toBe(4)
  })

  it('line 1 col 2 → 6', () => {
    expect(positionFromLineColumn('abc\ndef', 1, 2)).toBe(6)
  })

  it('out-of-range line clamped to text.length (7)', () => {
    expect(positionFromLineColumn('abc\ndef', 10, 0)).toBe(7)
  })

  it('out-of-range column clamped to text.length (3)', () => {
    expect(positionFromLineColumn('abc', 0, 100)).toBe(3)
  })
})

describe('T1137 lineColumnFromPosition', () => {
  it('position 0 → {line: 0, column: 0}', () => {
    expect(lineColumnFromPosition('abc\ndef', 0)).toEqual({ line: 0, column: 0 })
  })

  it('position 2 → line 0 col 2', () => {
    expect(lineColumnFromPosition('abc\ndef', 2)).toEqual({ line: 0, column: 2 })
  })

  it('position 4 → line 1 col 0', () => {
    expect(lineColumnFromPosition('abc\ndef', 4)).toEqual({ line: 1, column: 0 })
  })

  it('position beyond text length → last line, end column', () => {
    expect(lineColumnFromPosition('abc\ndef', 100)).toEqual({ line: 1, column: 3 })
  })

  it('position == text.length (7) → last line, end column', () => {
    expect(lineColumnFromPosition('abc\ndef', 7)).toEqual({ line: 1, column: 3 })
  })
})

describe('T1137 formatTimestamp', () => {
  it('returns a non-empty string', () => {
    expect(typeof formatTimestamp(Date.now())).toBe('string')
  })

  it('result equals new Date(ts).toLocaleTimeString()', () => {
    const ts = Date.now()
    expect(formatTimestamp(ts)).toBe(new Date(ts).toLocaleTimeString())
  })
})

describe('T1137 timeDifference', () => {
  it('recent past: "5s ago", "1m ago", "1h ago", "1d ago"', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0))
    expect(timeDifference(Date.now() - 5000)).toBe('5s ago')
    expect(timeDifference(Date.now() - 60000)).toBe('1m ago')
    expect(timeDifference(Date.now() - 3600000)).toBe('1h ago')
    expect(timeDifference(Date.now() - 86400000)).toBe('1d ago')
    vi.useRealTimers()
  })

  it('future timestamp → negative " ago" string (quirk)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0))
    expect(timeDifference(Date.now() + 5000)).toBe('-5s ago')
    vi.useRealTimers()
  })

  it('0 difference → "0s ago"', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0))
    expect(timeDifference(Date.now())).toBe('0s ago')
    vi.useRealTimers()
  })

  it('2m ago for 120000ms difference', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0))
    expect(timeDifference(Date.now() - 120000)).toBe('2m ago')
    vi.useRealTimers()
  })
})