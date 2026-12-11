/**
 * @fileoverview Unit tests for optimizeImageUrl() in ../perf.
 * Pure function: no dedicated test file existed (only incidental coverage
 * in t555-coverage.test.ts), so encoding/defaults/boundary cases are pinned here.
 */
import { describe, it, expect } from 'vitest'
import { optimizeImageUrl } from '../perf'

describe('optimizeImageUrl (lib/utils/perf)', () => {
  it('uses default width=800 and quality=75', () => {
    expect(optimizeImageUrl('https://example.com/a.jpg')).toBe(
      '/api/image?url=https%3A%2F%2Fexample.com%2Fa.jpg&w=800&q=75'
    )
  })

  it('applies explicit width and quality', () => {
    expect(optimizeImageUrl('/img/a.png', 1200, 85)).toBe(
      '/api/image?url=%2Fimg%2Fa.png&w=1200&q=85'
    )
  })

  it('percent-encodes spaces, query strings and special characters in the url', () => {
    expect(optimizeImageUrl('https://x.com/a b.jpg')).toBe(
      '/api/image?url=https%3A%2F%2Fx.com%2Fa%20b.jpg&w=800&q=75'
    )
    expect(optimizeImageUrl('https://x.com/a?x=1&y=2', 400, 60)).toBe(
      '/api/image?url=https%3A%2F%2Fx.com%2Fa%3Fx%3D1%26y%3D2&w=400&q=60'
    )
  })

  it('handles an empty url without throwing', () => {
    expect(optimizeImageUrl('', 100, 50)).toBe('/api/image?url=&w=100&q=50')
  })

  it('passes through numeric boundary values verbatim (no clamping in impl)', () => {
    expect(optimizeImageUrl('/a.jpg', 0, 0)).toBe('/api/image?url=%2Fa.jpg&w=0&q=0')
    expect(optimizeImageUrl('/a.jpg', 4000, 100)).toBe('/api/image?url=%2Fa.jpg&w=4000&q=100')
  })

  it('only overrides quality when width is given explicitly as undefined passes default', () => {
    // default parameters kick in when undefined is passed
    expect(optimizeImageUrl('/a.jpg', undefined, 90)).toBe('/api/image?url=%2Fa.jpg&w=800&q=90')
  })

  it('produces a parseable URL whose params round-trip', () => {
    const out = optimizeImageUrl('https://cdn.example.com/path/to img.jpg?v=2', 640, 80)
    const parsed = new URL(out, 'https://placeholder.local')
    expect(parsed.pathname).toBe('/api/image')
    expect(parsed.searchParams.get('url')).toBe('https://cdn.example.com/path/to img.jpg?v=2')
    expect(parsed.searchParams.get('w')).toBe('640')
    expect(parsed.searchParams.get('q')).toBe('80')
  })
})
