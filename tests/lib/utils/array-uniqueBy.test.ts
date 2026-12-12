/**
 * Minimal unit tests for gaps in src/lib/utils/array.ts:
 *  - uniqueBy (not covered by src/lib/utils/__tests__/array.test.ts)
 *  - batch() guards for size <= 0 / fractional sizes
 * Run: npx vitest run tests/lib/utils/array-uniqueBy.test.ts
 */
import { describe, it, expect } from 'vitest'
import { batch, uniqueBy } from '@/lib/utils/array'

describe('array.uniqueBy', () => {
  it('keeps first occurrence per key, preserves order', () => {
    const items = [{ id: 1, v: 'a' }, { id: 1, v: 'b' }, { id: 2, v: 'c' }]
    expect(uniqueBy(items, (i) => i.id)).toEqual([
      { id: 1, v: 'a' },
      { id: 2, v: 'c' },
    ])
  })

  it('works with string keys and empty array', () => {
    expect(uniqueBy(['a', 'A', 'a', 'b'], (s) => s.toLowerCase())).toEqual(['a', 'b'])
    expect(uniqueBy([] as number[], (n) => n)).toEqual([])
  })

  it('does not mutate input', () => {
    const items = [{ id: 1 }, { id: 1 }]
    uniqueBy(items, (i) => i.id)
    expect(items).toHaveLength(2)
  })

  it('handles object/NaN keys via Set semantics', () => {
    expect(uniqueBy([NaN, NaN, 1], (n) => n)).toEqual([NaN, 1])
  })
})

describe('array.batch guards', () => {
  it('size 0 / negative treated as 1 (no infinite loop)', () => {
    expect(batch([1, 2, 3], 0)).toEqual([[1], [2], [3]])
    expect(batch([1, 2], -5)).toEqual([[1], [2]])
  })

  it('fractional size is floored', () => {
    expect(batch([1, 2, 3, 4, 5], 2.9)).toEqual([[1, 2], [3, 4], [5]])
    expect(batch([1, 2], 0.5)).toEqual([[1], [2]])
  })
})
