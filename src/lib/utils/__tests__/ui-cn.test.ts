/**
 * @fileoverview Unit tests for cn() in ../ui — className merge + dedupe.
 * Pure function: no dedicated test file existed (only incidental coverage
 * in t555-coverage.test.ts), so boundary/edge cases are pinned here.
 */
import { describe, it, expect } from 'vitest'
import { cn } from '../ui'

describe('cn (lib/utils/ui)', () => {
  it('returns empty string for no arguments', () => {
    expect(cn()).toBe('')
  })

  it('passes through a single class', () => {
    expect(cn('foo')).toBe('foo')
  })

  it('joins multiple strings with single spaces', () => {
    expect(cn('foo', 'bar')).toBe('foo bar')
  })

  it('collapses runs of whitespace inside a string', () => {
    expect(cn('foo   bar')).toBe('foo bar')
    expect(cn('  foo  bar  ')).toBe('foo bar')
  })

  it('deduplicates repeated classes keeping first-seen order', () => {
    expect(cn('foo bar', 'foo', 'baz bar')).toBe('foo bar baz')
    expect(cn('a b a c b')).toBe('a b c')
  })

  it('ignores falsy values (undefined, null, false, empty string)', () => {
    expect(cn('a', undefined, null, false, '', 'b')).toBe('a b')
    expect(cn(undefined, null, false)).toBe('')
  })

  it('supports the conditional-expression idiom', () => {
    const active = false
    expect(cn('base', active && 'active', 'other')).toBe('base other')
    const on = true
    expect(cn('base', on && 'active')).toBe('base active')
  })

  it('includes object keys whose value is truthy, excludes falsy ones', () => {
    expect(cn({ active: true, hidden: false })).toBe('active')
    expect(cn({ a: true, b: false, c: true })).toBe('a c')
  })

  it('deduplicates across strings and objects', () => {
    expect(cn('px-2', { 'px-2': true, 'py-1': true })).toBe('px-2 py-1')
    expect(cn({ foo: true }, 'foo bar', { bar: true, baz: true })).toBe('foo bar baz')
  })

  it('ignores empty objects and objects with all-falsy values', () => {
    expect(cn('a', {}, { b: false })).toBe('a')
  })

  it('handles Tailwind-style variant classes as opaque tokens', () => {
    expect(cn('hover:bg-red-500', 'sm:text-sm', 'hover:bg-red-500')).toBe(
      'hover:bg-red-500 sm:text-sm'
    )
  })
})
