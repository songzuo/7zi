/**
 * Boundary + behaviour tests for src/lib/utils/string.ts (2026-12-15, R279-C).
 *
 * Covers: escapeRegExp / truncate / slugify / capitalize — normal paths plus
 * edge cases (empty string, whitespace-only, over-long truncation, regexp
 * metacharacters, unicode / CJK, accented characters, custom ellipsis, slug
 * leading/trailing hyphens, capitalize on non-letter first char).
 */
import { describe, it, expect } from 'vitest'
import { escapeRegExp, truncate, slugify, capitalize } from '../string'

describe('escapeRegExp', () => {
  it('escapes regexp metacharacters', () => {
    expect(escapeRegExp('a.b')).toBe('a\\.b')
    expect(escapeRegExp('a*b')).toBe('a\\*b')
    expect(escapeRegExp('a+b')).toBe('a\\+b')
    expect(escapeRegExp('a?b')).toBe('a\\?b')
    expect(escapeRegExp('a^b')).toBe('a\\^b')
    expect(escapeRegExp('a$b')).toBe('a\\$b')
    expect(escapeRegExp('a{1,2}')).toBe('a\\{1,2\\}')
    expect(escapeRegExp('(a|b)')).toBe('\\(a\\|b\\)')
    expect(escapeRegExp('[a-z]')).toBe('\\[a-z\\]')
    expect(escapeRegExp('a\\b')).toBe('a\\\\b')
    expect(escapeRegExp('a/b')).toBe('a\\/b')
  })

  it('returns empty string for empty input', () => {
    expect(escapeRegExp('')).toBe('')
  })

  it('leaves plain alphanumerics untouched', () => {
    expect(escapeRegExp('abcXYZ019')).toBe('abcXYZ019')
    expect(escapeRegExp('hello world')).toBe('hello world')
  })

  it('produces a regex that matches the literal input', () => {
    const literal = 'c++ (foo)[bar].*'
    const re = new RegExp(escapeRegExp(literal))
    expect(re.test(literal)).toBe(true)
    expect(re.test('cxx foo')).toBe(false)
  })

  it('handles unicode and CJK without crashing', () => {
    expect(escapeRegExp('中文.测试')).toBe('中文\\.测试')
    expect(escapeRegExp('😀+')).toBe('😀\\+')
  })

  it('does not throw on accented characters', () => {
    expect(escapeRegExp('café.')).toBe('café\\.')
  })
})

describe('truncate', () => {
  it('truncates and keeps total length <= maxLength (default ellipsis)', () => {
    const out = truncate('Hello World', 8)
    expect(out).toBe('Hello W…')
    expect(out.length).toBeLessThanOrEqual(8)
  })

  it('returns input unchanged when it already fits', () => {
    expect(truncate('Hello', 8)).toBe('Hello')
    expect(truncate('Hello', 5)).toBe('Hello')
  })

  it('returns empty string for empty input', () => {
    expect(truncate('', 10)).toBe('')
  })

  it('returns empty string when maxLength <= 0', () => {
    expect(truncate('Hello', 0)).toBe('')
    expect(truncate('Hello', -5)).toBe('')
  })

  it('respects maxLength at exact boundary', () => {
    const out = truncate('abcdefghij', 5)
    expect(out.length).toBeLessThanOrEqual(5)
    expect(out).toBe('abcd…')
  })

  it('supports a custom ellipsis', () => {
    const out = truncate('Hello World', 8, '...')
    expect(out).toBe('Hello...')
    expect(out.length).toBeLessThanOrEqual(8)
  })

  it('supports an empty custom ellipsis', () => {
    const out = truncate('Hello World', 5, '')
    expect(out).toBe('Hello')
    expect(out.length).toBeLessThanOrEqual(5)
  })

  it('truncates the ellipsis itself when it is longer than maxLength', () => {
    const out = truncate('Hello World', 2, '...')
    expect(out).toBe('..')
    expect(out.length).toBeLessThanOrEqual(2)
  })

  it('returns empty string when maxLength is NaN', () => {
    expect(truncate('Hello', Number.NaN)).toBe('')
  })

  it('returns the input when maxLength is Infinity', () => {
    expect(truncate('Hello', Number.POSITIVE_INFINITY)).toBe('Hello')
  })

  it('handles whitespace-only input', () => {
    expect(truncate('   ', 2)).toBe(' …')
    expect(truncate('   ', 10)).toBe('   ')
  })

  it('handles unicode without crashing', () => {
    // maxLength 3 - ellipsis 1 => keeps 2 code units + '…' => total length 3
    const out = truncate('中文测试内容', 3)
    expect(out.length).toBeLessThanOrEqual(3)
    expect(out).toBe('中文…')
  })

  it('handles accented characters without crashing', () => {
    const out = truncate('café au lait', 6)
    expect(out.length).toBeLessThanOrEqual(6)
  })
})

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Hello World')).toBe('hello-world')
    expect(slugify('Hello World!')).toBe('hello-world')
  })

  it('collapses consecutive separators into one hyphen', () => {
    expect(slugify('a   b')).toBe('a-b')
    expect(slugify('a---b')).toBe('a-b')
  })

  it('removes leading and trailing hyphens', () => {
    expect(slugify('  --Hello--  ')).toBe('hello')
    expect(slugify('-abc-')).toBe('abc')
  })

  it('returns empty string for empty / whitespace-only input', () => {
    expect(slugify('')).toBe('')
    expect(slugify('   ')).toBe('')
    expect(slugify('---')).toBe('')
  })

  it('keeps digits', () => {
    expect(slugify('2024 Report')).toBe('2024-report')
  })

  it('replaces non-ascii (CJK) characters with hyphens and trims them', () => {
    expect(slugify('中文标题')).toBe('')
    expect(slugify('Hello 中文 World')).toBe('hello-world')
  })

  it('does not crash on accented characters', () => {
    expect(slugify('Café')).toBe('caf')
    expect(slugify('École')).toBe('cole')
  })

  it('is idempotent for an already-valid slug', () => {
    const slug = slugify('Hello World')
    expect(slugify(slug)).toBe(slug)
  })
})

describe('capitalize', () => {
  it('uppercases the first letter', () => {
    expect(capitalize('hello')).toBe('Hello')
    expect(capitalize('h')).toBe('H')
  })

  it('keeps the rest of the string unchanged', () => {
    expect(capitalize('hello WORLD')).toBe('Hello WORLD')
    expect(capitalize('hELLO')).toBe('HELLO')
  })

  it('returns empty string for empty input', () => {
    expect(capitalize('')).toBe('')
  })

  it('leaves strings starting with a non-letter unchanged', () => {
    expect(capitalize('7zi')).toBe('7zi')
    expect(capitalize(' hello')).toBe(' hello')
    expect(capitalize('-abc')).toBe('-abc')
  })

  it('handles unicode / CJK / accented characters without crashing', () => {
    expect(capitalize('中文标题')).toBe('中文标题')
    expect(capitalize('école')).toBe('École')
    expect(capitalize('😀abc')).toBe('😀abc')
  })
})
