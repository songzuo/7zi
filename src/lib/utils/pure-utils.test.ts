/**
 * Tests for pure utility modules: utils/math.ts, utils/array.ts, utils/object.ts
 * (previously lacked dedicated tests; utils-core.test.ts does not cover them)
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { clamp, mapRange, lerp } from './math'
import { batch, shuffle, randomItem, unique, groupBy, uniqueBy, pick, omit } from './array'
import { deepMerge } from './object'

afterEach(() => vi.restoreAllMocks())

describe('math.clamp', () => {
  it('returns value inside range unchanged', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(0, 0, 10)).toBe(0)
    expect(clamp(10, 0, 10)).toBe(10)
  })
  it('clamps below min and above max', () => {
    expect(clamp(-5, 0, 10)).toBe(0)
    expect(clamp(15, 0, 10)).toBe(10)
  })
  it('supports negative range and floats', () => {
    expect(clamp(-15, -10, -1)).toBe(-10)
    expect(clamp(2.5, 0, 2)).toBe(2)
  })
  it('inverted bounds: Math.min(max) wins (documents current behavior)', () => {
    expect(clamp(5, 10, 0)).toBe(0)
  })
  it('propagates NaN', () => {
    expect(Number.isNaN(clamp(NaN, 0, 10))).toBe(true)
  })
})

describe('math.mapRange', () => {
  it('maps endpoints and midpoints', () => {
    expect(mapRange(0, 0, 10, 0, 100)).toBe(0)
    expect(mapRange(10, 0, 10, 0, 100)).toBe(100)
    expect(mapRange(5, 0, 10, 0, 100)).toBe(50)
    expect(mapRange(0.5, 0, 1, 0, 360)).toBe(180)
  })
  it('extrapolates outside input range (no clamping)', () => {
    expect(mapRange(20, 0, 10, 0, 100)).toBe(200)
    expect(mapRange(-5, 0, 10, 0, 100)).toBe(-50)
  })
  it('supports descending/reversed output range', () => {
    expect(mapRange(0, 0, 10, 100, 0)).toBe(100)
    expect(mapRange(10, 0, 10, 100, 0)).toBe(0)
  })
  it('degenerate input range returns outMin instead of Infinity/NaN', () => {
    expect(mapRange(5, 5, 5, 0, 100)).toBe(0)
    expect(mapRange(0, 3, 3, 7, 9)).toBe(7)
  })
})

describe('math.lerp', () => {
  it('interpolates at 0, 0.5, 1', () => {
    expect(lerp(0, 100, 0)).toBe(0)
    expect(lerp(0, 100, 0.5)).toBe(50)
    expect(lerp(0, 100, 1)).toBe(100)
  })
  it('extrapolates for t outside [0,1]', () => {
    expect(lerp(0, 100, 2)).toBe(200)
    expect(lerp(0, 100, -0.5)).toBe(-50)
  })
  it('works descending and with equal endpoints', () => {
    expect(lerp(100, 0, 0.25)).toBe(75)
    expect(lerp(7, 7, 0.3)).toBe(7)
  })
})

describe('array.batch', () => {
  it('chunks into groups, last partial', () => {
    expect(batch([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(batch([1, 2, 3], 1)).toEqual([[1], [2], [3]])
    expect(batch([1, 2, 3], 10)).toEqual([[1, 2, 3]])
  })
  it('empty array -> empty result', () => {
    expect(batch([], 3)).toEqual([])
  })
  it('guards size <= 0 and fractional size (no infinite loop)', () => {
    expect(batch([1, 2, 3], 0)).toEqual([[1], [2], [3]])
    expect(batch([1, 2, 3], -2)).toEqual([[1], [2], [3]])
    expect(batch([1, 2, 3, 4], 1.9)).toEqual([[1], [2], [3], [4]])
  })
  it('does not mutate input', () => {
    const arr = [1, 2, 3]
    batch(arr, 2)
    expect(arr).toEqual([1, 2, 3])
  })
})

describe('array.shuffle / randomItem', () => {
  it('shuffle returns a permutation and does not mutate input', () => {
    const arr = [1, 2, 3, 4, 5]
    const out = shuffle(arr)
    expect([...out].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
    expect(arr).toEqual([1, 2, 3, 4, 5])
    expect(out).not.toBe(arr)
  })
  it('shuffle of empty/one-element arrays', () => {
    expect(shuffle([])).toEqual([])
    expect(shuffle([1])).toEqual([1])
  })
  it('randomItem honors Math.random boundaries', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(randomItem(['a', 'b', 'c'])).toBe('a')
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    expect(randomItem(['a', 'b', 'c'])).toBe('c')
  })
  it('randomItem of empty array is undefined (documents current behavior)', () => {
    expect(randomItem([])).toBeUndefined()
  })
})

describe('array.unique / uniqueBy', () => {
  it('dedupes primitives preserving first-occurrence order', () => {
    expect(unique([1, 2, 2, 3, 3, 3])).toEqual([1, 2, 3])
    expect(unique([])).toEqual([])
    expect(unique(['a', 'a'])).toEqual(['a'])
  })
  it('unique uses SameValueZero: NaN dedupes, distinct objects kept', () => {
    expect(unique([NaN, NaN])).toEqual([NaN])
    const o = {}
    expect(unique([o, o, {}])).toHaveLength(2)
  })
  it('uniqueBy keeps first occurrence per key', () => {
    const items = [{ id: 1, v: 'first' }, { id: 1, v: 'second' }, { id: 2, v: 'x' }]
    expect(uniqueBy(items, (i) => i.id)).toEqual([{ id: 1, v: 'first' }, { id: 2, v: 'x' }])
    expect(uniqueBy([], (i: number) => i)).toEqual([])
  })
})

describe('array.groupBy', () => {
  it('groups by string/number keys', () => {
    const items = [{ id: 1, type: 'a' }, { id: 2, type: 'b' }, { id: 3, type: 'a' }]
    const g = groupBy(items, (i) => i.type)
    expect(g.get('a')).toEqual([{ id: 1, type: 'a' }, { id: 3, type: 'a' }])
    expect(g.get('b')).toEqual([{ id: 2, type: 'b' }])
    expect(groupBy([1, 2, 3, 4], (n) => n % 2).get(0)).toEqual([2, 4])
  })
  it('empty input -> empty Map', () => {
    expect(groupBy([], (x: number) => x).size).toBe(0)
  })
})

describe('array.pick / omit', () => {
  it('pick selects existing keys only, skips missing', () => {
    expect(pick({ a: 1, b: 2, c: 3 }, ['a', 'c'])).toEqual({ a: 1, c: 3 })
    // @ts-expect-error runtime missing-key guard
    expect(pick({ a: 1 }, ['a', 'x'])).toEqual({ a: 1 })
    expect(pick({ a: 1 }, [])).toEqual({})
  })
  it('omit removes keys; empty keys returns a shallow copy', () => {
    const obj = { a: 1, b: 2, c: 3 }
    expect(omit(obj, ['b'])).toEqual({ a: 1, c: 3 })
    const copy = omit(obj, [])
    expect(copy).toEqual(obj)
    expect(copy).not.toBe(obj)
    expect(omit(obj, ['a', 'b', 'c'])).toEqual({})
  })
})

describe('object.deepMerge', () => {
  it('merges shallow keys, source wins', () => {
    // 用 Record<string, number> 泛型放宽 source 的键限制（生产签名 source: Partial<T>）
    expect(deepMerge<Record<string, number>>({ a: 1, b: 2 }, { b: 99, c: 3 })).toEqual({
      a: 1,
      b: 99,
      c: 3,
    })
  })
  it('recursively merges nested plain objects without mutating target', () => {
    const target = { n: { x: 1, y: 2 } }
    expect(deepMerge<{ n: Record<string, number> }>(target, { n: { y: 20, z: 3 } })).toEqual({
      n: { x: 1, y: 20, z: 3 },
    })
    expect(target).toEqual({ n: { x: 1, y: 2 } })
  })
  it('arrays and null are replaced, not merged', () => {
    expect(deepMerge({ a: [1, 2] }, { a: [3] })).toEqual({ a: [3] })
    expect(deepMerge({ a: { x: 1 } }, { a: null } as never)).toEqual({ a: null })
    expect(deepMerge({ a: null }, { a: { x: 1 } } as never)).toEqual({ a: { x: 1 } })
  })
  it('undefined in source overwrites (documented semantics of this variant)', () => {
    expect(deepMerge({ a: 1 }, { a: undefined })).toEqual({ a: undefined })
  })
  it('empty source returns shallow copy equal to target', () => {
    const t = { a: 1 }
    const out = deepMerge(t, {})
    expect(out).toEqual(t)
    expect(out).not.toBe(t)
  })
})
