/**
 * Supplemental boundary tests for src/lib/utils/array.ts (2026-12-15).
 *
 * Complements array.test.ts / pure-utils.test.ts / tests/lib/utils/array-uniqueBy.test.ts.
 * Pins CURRENT behaviour for paths those suites do not touch, so a future
 * semantic change (e.g. fixing the batch(NaN) quirk) fails loudly here first
 * instead of silently changing callers.
 *
 * Update 2026-12-15 (R279-A): the omit(Symbol) expectation was intentionally
 * flipped — omit now uses Reflect.ownKeys and retains Symbol keys (aligned
 * with deepClone/pick), so the old "drops symbol keys" pin is gone.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { batch, shuffle, randomItem, uniqueBy, groupBy, pick, omit } from '../array'

afterEach(() => vi.restoreAllMocks())

describe('array.batch non-finite sizes', () => {
  it('Infinity size yields a single chunk containing the whole array', () => {
    expect(batch([1, 2, 3], Infinity)).toEqual([[1, 2, 3]])
  })

  it('NaN size yields one empty chunk (pinned quirk: Math.max(1, NaN) is NaN)', () => {
    // chunkSize = Math.max(1, Math.floor(NaN)) = NaN;
    // first slice(i, i + NaN) is slice(0, NaN) = [], then i becomes NaN and loop ends.
    expect(batch([1, 2, 3], NaN)).toEqual([[]])
  })

  it('NaN size on empty input yields no chunks', () => {
    expect(batch([], NaN)).toEqual([])
  })

  it('returned chunks are copies, mutating them does not affect the input', () => {
    const arr = [1, 2, 3]
    const chunks = batch(arr, 2)
    chunks[0].push(99)
    expect(arr).toEqual([1, 2, 3])
  })
})

describe('array.shuffle / randomItem with mocked Math.random', () => {
  it('shuffle with random()=0 rotates deterministically and does not mutate input', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const arr = [1, 2, 3, 4]
    // i=3,j=0 -> [4,2,3,1]; i=2,j=0 -> [3,2,4,1]; i=1,j=0 -> [2,3,4,1]
    expect(shuffle(arr)).toEqual([2, 3, 4, 1])
    expect(arr).toEqual([1, 2, 3, 4])
  })

  it('shuffle with random()=0.9999 is the identity permutation', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    expect(shuffle([1, 2, 3])).toEqual([1, 2, 3])
  })

  it('randomItem maps random()=0 to first and just-below-1 to last element', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(randomItem(['a', 'b', 'c'])).toBe('a')
    vi.spyOn(Math, 'random').mockReturnValue(0.999999)
    expect(randomItem(['a', 'b', 'c'])).toBe('c')
  })
})

describe('array.uniqueBy key semantics', () => {
  it('undefined keys coalesce: only the first undefined-keyed item survives', () => {
    const items = [
      { id: 1, v: 'first-undef' },
      { id: 2, v: 'second-undef' },
      { id: 3, v: 'third-undef' },
    ]
    const out = uniqueBy(items, () => undefined as unknown as number)
    expect(out).toEqual([{ id: 1, v: 'first-undef' }])
  })

  it('-0 and +0 are the same Set key; the first occurrence (-0) is kept', () => {
    const out = uniqueBy([-0, 0, 1], (n) => n)
    expect(out).toHaveLength(2)
    expect(Object.is(out[0], -0)).toBe(true)
  })

  it('object keys dedupe by reference, not by shape', () => {
    const shared = { k: 1 }
    const items = [
      { key: shared, v: 'a' },
      { key: shared, v: 'b' },
      { key: { k: 1 }, v: 'c' },
    ]
    expect(uniqueBy(items, (i) => i.key).map((i) => i.v)).toEqual(['a', 'c'])
  })

  it('keyFn is invoked exactly once per item', () => {
    const keyFn = vi.fn((n: number) => n % 2)
    uniqueBy([1, 2, 3, 4], keyFn)
    expect(keyFn).toHaveBeenCalledTimes(4)
  })
})

describe('array.groupBy key semantics', () => {
  it('supports symbol keys and preserves first-encounter key order', () => {
    const s1 = Symbol('s1')
    const items = [
      { g: s1, v: 1 },
      { g: 'plain', v: 2 },
      { g: s1, v: 3 },
    ]
    const groups = groupBy(items, (i) => i.g)
    expect([...groups.keys()]).toEqual([s1, 'plain'])
    expect(groups.get(s1)?.map((i) => i.v)).toEqual([1, 3])
  })

  it('does not mutate the input array', () => {
    const items = [{ t: 'a' }, { t: 'b' }]
    groupBy(items, (i) => i.t)
    expect(items).toEqual([{ t: 'a' }, { t: 'b' }])
  })
})

describe('array.pick inherited / duplicate keys', () => {
  it('duplicate requested keys are idempotent', () => {
    expect(pick({ a: 1, b: 2 }, ['a', 'a'])).toEqual({ a: 1 })
  })

  it('inherited properties pass the `in` guard (pinned quirk: toString is picked)', () => {
    const out = pick({} as Record<string, unknown>, ['toString'])
    expect(Object.prototype.hasOwnProperty.call(out, 'toString')).toBe(true)
    expect(typeof out.toString).toBe('function')
  })
})

describe('array.omit symbol keys', () => {
  const sym = Symbol('mark')

  it('empty omit list returns a spread copy that retains symbol keys', () => {
    const obj = { a: 1, [sym]: 2 }
    const out = omit(obj, [])
    expect(out).toEqual(obj)
    expect((out as Record<symbol, unknown>)[sym]).toBe(2)
    expect(out).not.toBe(obj)
  })

  it('non-empty omit retains symbol keys (R279-A: Reflect.ownKeys, aligned with deepClone/pick)', () => {
    const obj = { a: 1, b: 2, [sym]: 3 }
    const out = omit(obj, ['a']) as Record<string | symbol, unknown>
    expect(out).toEqual({ b: 2, [sym]: 3 })
    expect((out as Record<symbol, unknown>)[sym]).toBe(3)
    expect(Object.getOwnPropertySymbols(out)).toEqual([sym])
  })

  it('omit can drop a symbol key when it is explicitly excluded', () => {
    const obj = { a: 1, [sym]: 3 }
    const out = omit(obj, [sym as unknown as 'a']) as Record<string | symbol, unknown>
    expect(Object.getOwnPropertySymbols(out)).toEqual([])
    expect((out as Record<string, unknown>).a).toBe(1)
  })

  it('does not mutate the source object', () => {
    const obj = { a: 1, b: 2 }
    omit(obj, ['a'])
    expect(obj).toEqual({ a: 1, b: 2 })
  })
})
