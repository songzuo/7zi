// @ts-nocheck
/**
 * 搜索高亮 XSS 回归测试：
 * - highlightSearchTerm 的返回值作为 HTML 渲染时，用户/外部文本必须实体转义，
 *   仅其自身生成的 <mark> 标记是有效 HTML。
 * - SearchResults 的 highlight.text 渲染不得把索引内容当 HTML 注入；
 *   恶意标签应以纯文本呈现（React 自动转义），<mark> 仍高亮。
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { highlightSearchTerm } from '@/lib/search-filter'
import { SearchResults } from '@/components/search/SearchResults'

describe('highlightSearchTerm escapes untrusted text', () => {
  it('escapes HTML in exact match surrounding text', () => {
    const out = highlightSearchTerm('<img src=x onerror=alert(1)> fix', 'fix')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
    expect(out).toContain('<mark')
    expect(out).toContain('fix</mark>')
  })

  it('escapes HTML when no query (early exit path)', () => {
    const out = highlightSearchTerm('<script>alert(1)</script>', '')
    expect(out).not.toContain('<script>')
    expect(out).toContain('&lt;script&gt;')
  })

  it('escapes HTML when query does not match (no-match fallback path)', () => {
    const out = highlightSearchTerm('<b>bold</b> & "quoted"', 'nomatch')
    expect(out).not.toContain('<b>')
    expect(out).toContain('&lt;b&gt;')
    expect(out).toContain('&amp;')
    expect(out).toContain('&quot;quoted&quot;')
  })

  it('keeps legit highlight for plain text (existing behavior)', () => {
    const out = highlightSearchTerm('Hello World', 'World')
    expect(out).toContain('<mark')
    expect(out).toContain('World</mark>')
    expect(highlightSearchTerm('abc', '')).toBe('abc')
  })
})

describe('SearchResults renders highlights without HTML injection', () => {
  const mk = (item: any, extra: any = {}) => ({ item, matchedFields: [], highlights: [], score: 0.9, ...extra })

  it('renders malicious highlight text as literal text, only <mark> becomes an element', () => {
    const r = mk(
      { id: 'x1', type: 'task', name: 'HL', status: 'open', priority: 'medium' },
      {
        highlights: [
          {
            field: 'name',
            text: 'a <img src=x onerror=alert(1)> b <mark>hit</mark>',
            start: 0,
            end: 1,
          },
        ],
      }
    )
    const { container } = render(<SearchResults results={[r]} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelectorAll('mark').length).toBe(1)
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument()
  })
})
