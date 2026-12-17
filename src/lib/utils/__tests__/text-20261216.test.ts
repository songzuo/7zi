/**
 * Boundary + behaviour tests for src/lib/utils/text.ts (2026-12-16, R282-C).
 *
 * Covers: normalizeWhitespace / toTitleCase / stripHtml / truncateWords /
 * highlight — normal paths plus edge cases (empty string, whitespace-only,
 * over-long truncation, HTML tags & entities, unicode / accented / emoji,
 * case-insensitive keyword, keyword containing regexp metacharacters, empty
 * keyword, maxWords = 0 / negative / NaN / Infinity).
 */
import { describe, it, expect } from 'vitest'
import {
  normalizeWhitespace,
  toTitleCase,
  stripHtml,
  truncateWords,
  highlight,
} from '../text'

describe('normalizeWhitespace', () => {
  it('collapses consecutive whitespace into a single space', () => {
    expect(normalizeWhitespace('hello   world')).toBe('hello world')
    expect(normalizeWhitespace('a\n\n\tb')).toBe('a b')
    expect(normalizeWhitespace('a \r\n b')).toBe('a b')
  })

  it('trims leading and trailing whitespace', () => {
    expect(normalizeWhitespace('  hello world  ')).toBe('hello world')
    expect(normalizeWhitespace('\t\nhello\n\t')).toBe('hello')
  })

  it('returns empty string for empty input', () => {
    expect(normalizeWhitespace('')).toBe('')
  })

  it('returns empty string for whitespace-only input', () => {
    expect(normalizeWhitespace('   ')).toBe('')
    expect(normalizeWhitespace('\n\t\r ')).toBe('')
    expect(normalizeWhitespace('　')).toBe('')
  })

  it('handles unicode and emoji without altering them', () => {
    expect(normalizeWhitespace('  café   早   😀  ')).toBe('café 早 😀')
  })
})

describe('toTitleCase', () => {
  it('capitalizes the first letter of each word', () => {
    expect(toTitleCase('hello world')).toBe('Hello World')
    expect(toTitleCase('the quick brown fox')).toBe('The Quick Brown Fox')
  })

  it('lowercases the remaining letters', () => {
    expect(toTitleCase('HELLO WORLD')).toBe('Hello World')
    expect(toTitleCase('hELLO wORLD')).toBe('Hello World')
  })

  it('keeps apostrophes inside words', () => {
    expect(toTitleCase("don't panic")).toBe("Don't Panic")
  })

  it('handles accented and unicode letters', () => {
    expect(toTitleCase('café noir')).toBe('Café Noir')
    expect(toTitleCase('über alles')).toBe('Über Alles')
  })

  it('leaves non-letter characters untouched', () => {
    expect(toTitleCase('123 abc')).toBe('123 Abc')
    expect(toTitleCase('😀 hello')).toBe('😀 Hello')
  })

  it('returns empty string for empty input', () => {
    expect(toTitleCase('')).toBe('')
  })

  it('returns input unchanged when it contains no letters', () => {
    expect(toTitleCase('123 456')).toBe('123 456')
    expect(toTitleCase('😀🎉')).toBe('😀🎉')
  })
})

describe('stripHtml', () => {
  it('removes HTML tags', () => {
    expect(stripHtml('<p>Hello <b>World</b></p>')).toBe('Hello World')
    expect(stripHtml('<div><span>text</span></div>')).toBe('text')
    expect(stripHtml('a<br/>b')).toBe('ab')
  })

  it('removes script and style blocks including their content', () => {
    expect(stripHtml('<script>x()</script>ok')).toBe('ok')
    expect(stripHtml('<style>.a{}</style>ok')).toBe('ok')
  })

  it('decodes common HTML entities exactly once', () => {
    expect(stripHtml('a &amp; b &lt;c&gt;')).toBe('a & b <c>')
    expect(stripHtml('&quot;q&quot;')).toBe('"q"')
    expect(stripHtml('&#39;s&#39;')).toBe("'s'")
    expect(stripHtml('a&nbsp;b')).toBe('a b')
  })

  it('does not double-decode entities', () => {
    expect(stripHtml('&amp;lt;')).toBe('&lt;')
  })

  it('removes HTML comments', () => {
    expect(stripHtml('a<!-- hidden -->b')).toBe('ab')
  })

  it('returns empty string for empty input', () => {
    expect(stripHtml('')).toBe('')
  })

  it('returns input unchanged when there is nothing to strip', () => {
    expect(stripHtml('plain text')).toBe('plain text')
  })
})

describe('truncateWords', () => {
  it('truncates to the given word count and appends the ellipsis', () => {
    expect(truncateWords('the quick brown fox', 3)).toBe('the quick brown…')
    expect(truncateWords('one two three', 2)).toBe('one two…')
  })

  it('returns the input unchanged when the word count is not exceeded', () => {
    expect(truncateWords('the quick brown fox', 10)).toBe('the quick brown fox')
    expect(truncateWords('the quick brown fox', 4)).toBe('the quick brown fox')
  })

  it('supports a custom ellipsis', () => {
    expect(truncateWords('one two', 1, '...')).toBe('one...')
    expect(truncateWords('one two', 1, '')).toBe('one')
  })

  it('counts words separated by any run of whitespace', () => {
    expect(truncateWords('  the   quick \n brown  fox ', 3)).toBe('the quick brown…')
  })

  it('returns empty string for empty input', () => {
    expect(truncateWords('', 3)).toBe('')
  })

  it('returns empty string when maxWords is 0 or negative', () => {
    expect(truncateWords('one two', 0)).toBe('')
    expect(truncateWords('one two', -1)).toBe('')
  })

  it('returns empty string when maxWords is NaN', () => {
    expect(truncateWords('one two', Number.NaN)).toBe('')
  })

  it('returns the input unchanged when maxWords is Infinity', () => {
    expect(truncateWords('one two', Number.POSITIVE_INFINITY)).toBe('one two')
  })
})

describe('highlight', () => {
  it('wraps matched fragments in <mark>', () => {
    expect(highlight('Hello World', 'world')).toBe('Hello <mark>World</mark>')
    expect(highlight('a b a', 'a')).toBe('<mark>a</mark> b <mark>a</mark>')
  })

  it('matches case-insensitively', () => {
    expect(highlight('Hello World', 'WORLD')).toBe('Hello <mark>World</mark>')
    expect(highlight('Hello World', 'hello')).toBe('<mark>Hello</mark> World')
  })

  it('treats regexp metacharacters in the keyword literally', () => {
    expect(highlight('a.b', '.')).toBe('a<mark>.</mark>b')
    expect(highlight('abc', 'a.c')).toBe('abc')
    expect(highlight('a+b', 'a+b')).toBe('<mark>a+b</mark>')
  })

  it('escapes HTML before injecting <mark>', () => {
    expect(highlight('<b>x</b>', 'x')).toBe('&lt;b&gt;<mark>x</mark>&lt;/b&gt;')
    expect(highlight('a & b', 'b')).toBe('a &amp; <mark>b</mark>')
  })

  it('returns the escaped input when the keyword is empty or whitespace', () => {
    expect(highlight('Hello', '')).toBe('Hello')
    expect(highlight('Hello', '   ')).toBe('Hello')
    expect(highlight('<b>Hello</b>', '')).toBe('&lt;b&gt;Hello&lt;/b&gt;')
  })

  it('returns the escaped input when there is no match', () => {
    expect(highlight('Hello World', 'zzz')).toBe('Hello World')
    expect(highlight('<i>x</i>', 'zzz')).toBe('&lt;i&gt;x&lt;/i&gt;')
  })

  it('returns empty string for empty input', () => {
    expect(highlight('', 'a')).toBe('')
  })
})
