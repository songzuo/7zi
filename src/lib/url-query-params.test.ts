import { describe, it, expect } from 'vitest'
import {
  parseQueryParams,
  buildQueryParams,
  DEFAULT_QUERY_LIMITS,
} from './url-query-params'

describe('parseQueryParams', () => {
  it('parses plain, ?-prefixed, full URL and fragment', () => {
    expect({ ...parseQueryParams('a=1&b=2') }).toEqual({ a: '1', b: '2' })
    expect({ ...parseQueryParams('?a=1') }).toEqual({ a: '1' })
    expect({ ...parseQueryParams('https://x.test/p?a=1#frag') }).toEqual({ a: '1' })
    expect({ ...parseQueryParams(new URL('https://x.test/?a=1')) }).toEqual({ a: '1' })
    expect({ ...parseQueryParams(new URLSearchParams('a=1')) }).toEqual({ a: '1' })
  })

  it('decodes + and percent-encoding, tolerates malformed encoding', () => {
    expect(parseQueryParams('q=a+b%20c').q).toBe('a b c')
    expect(parseQueryParams('q=%E0%A4%A').q).toBe('%E0%A4%A')
    expect(parseQueryParams('flag').flag).toBe('')
  })

  it('duplicate policies: array (default), first, last', () => {
    expect(parseQueryParams('a=1&a=2&a=3').a).toEqual(['1', '2', '3'])
    expect(parseQueryParams('a=1&a=2', { duplicate: 'first' }).a).toBe('1')
    expect(parseQueryParams('a=1&a=2', { duplicate: 'last' }).a).toBe('2')
  })

  it('drops dangerous keys and returns null-prototype object (no pollution)', () => {
    const r = parseQueryParams('__proto__=x&constructor=y&prototype=z&a=1')
    expect([...Object.keys(r)]).toEqual(['a'])
    expect(Object.getPrototypeOf(r)).toBeNull()
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('enforces limits with RangeError and validates options', () => {
    expect(() => parseQueryParams('a=1&b=2', { maxParams: 1 })).toThrow(RangeError)
    expect(() => parseQueryParams('a=' + 'x'.repeat(10), { maxValueLength: 5 })).toThrow(RangeError)
    expect(() => parseQueryParams('k'.repeat(10) + '=1', { maxKeyLength: 5 })).toThrow(RangeError)
    expect(() => parseQueryParams('a=1', { maxInputLength: 2 })).toThrow(RangeError)
    expect(() => parseQueryParams('a=1', { maxParams: -1 })).toThrow(TypeError)
    expect(DEFAULT_QUERY_LIMITS.maxParams).toBe(100)
  })

  it('strips control chars from keys', () => {
    const r = parseQueryParams('a%00b=1')
    expect(Object.keys(r)).toEqual(['ab'])
  })
})

describe('buildQueryParams', () => {
  it('builds from object/Map/URLSearchParams, repeated keys for arrays', () => {
    expect(buildQueryParams({ a: 1, b: 'x y' })).toBe('a=1&b=x+y')
    expect(buildQueryParams({ a: ['1', '2'] })).toBe('a=1&a=2')
    expect(buildQueryParams(new Map([['a', '1']]))).toBe('a=1')
    expect(buildQueryParams(new URLSearchParams('a=1'))).toBe('a=1')
  })

  it('round-trips with parse (arrays stay arrays)', () => {
    const s = buildQueryParams({ tag: ['x', 'y'], q: 'hi there' })
    const p = parseQueryParams(s)
    expect(p.tag).toEqual(['x', 'y'])
    expect(p.q).toBe('hi there')
  })

  it('skips nullish by default, keeps empty string; options flip both', () => {
    expect(buildQueryParams({ a: null, b: undefined, c: '' })).toBe('c=')
    expect(buildQueryParams({ a: null }, { skipNullish: false })).toBe('a=')
    expect(buildQueryParams({ c: '' }, { emptyString: 'skip' })).toBe('')
  })

  it('drops dangerous keys, supports sortKeys, rejects nested objects', () => {
    expect(buildQueryParams({ __proto__: 'x', a: '1' })).toBe('a=1')
    expect(buildQueryParams({ b: '2', a: '1' }, { sortKeys: true })).toBe('a=1&b=2')
    expect(() => buildQueryParams({ a: {} as never })).toThrow(TypeError)
    expect(() => buildQueryParams(null as never)).toThrow(TypeError)
  })
})
