/**
 * Tests for src/lib/security/xss.ts
 *
 * 真实引用生产实现（零覆盖文件）。
 */

import { describe, it, expect } from 'vitest'
import {
  escapeHtml,
  sanitizeInput,
  stripDangerousTags,
  stripDangerousAttributes,
  isSafeUrl,
  sanitizeForInnerHTML,
} from '../xss'

describe('xss / escapeHtml', () => {
  it('escapes all HTML significant characters', () => {
    expect(escapeHtml('<a href="x">')).toBe('&lt;a href&#x3D;&quot;x&quot;&gt;')
  })

  it('escapes ampersand exactly once', () => {
    expect(escapeHtml('&')).toBe('&amp;')
  })

  it('escapes backtick and equals', () => {
    expect(escapeHtml('`=`')).toBe('&#x60;&#x3D;&#x60;')
  })

  it('leaves plain text untouched', () => {
    expect(escapeHtml('hello world')).toBe('hello world')
  })
})

describe('xss / sanitizeInput', () => {
  it('returns empty string for empty input', () => {
    expect(sanitizeInput('')).toBe('')
  })

  it('escapes HTML entities', () => {
    expect(sanitizeInput('<script>')).toBe('&lt;script&gt;')
  })

  it('neutralizes template interpolation syntax', () => {
    expect(sanitizeInput('${evil}')).toContain('&#x24;&#x7B;')
    expect(sanitizeInput('{{evil}}')).toContain('&#x7B;&#x7B;')
  })

  it('does not leave a raw ${ in the output', () => {
    expect(sanitizeInput('${x}')).not.toContain('${')
  })
})

describe('xss / stripDangerousTags', () => {
  it('removes script blocks including content', () => {
    const result = stripDangerousTags('<script>alert(1)</script>keep')
    expect(result).not.toContain('alert')
    expect(result).toContain('keep')
  })

  it('removes iframe / object / embed / form', () => {
    expect(stripDangerousTags('<iframe src="x"></iframe>')).not.toContain('iframe')
    expect(stripDangerousTags('<object data="x"></object>')).not.toContain('object')
    expect(stripDangerousTags('<embed src="x">')).not.toContain('embed')
    expect(stripDangerousTags('<form action="x"></form>')).not.toContain('form')
  })

  it('keeps harmless markup', () => {
    expect(stripDangerousTags('<p>hello</p>')).toBe('<p>hello</p>')
  })
})

describe('xss / stripDangerousAttributes', () => {
  it('removes quoted event handlers', () => {
    expect(stripDangerousAttributes('<img src=x onerror="alert(1)">')).not.toContain('onerror')
  })

  it('removes unquoted event handlers', () => {
    expect(stripDangerousAttributes('<img src=x onerror=alert(1)>')).not.toContain('onerror')
  })

  it('removes script protocols', () => {
    expect(stripDangerousAttributes('javascript:alert(1)')).toBe('alert(1)')
    expect(stripDangerousAttributes('data:text/html,x')).toBe('text/html,x')
    expect(stripDangerousAttributes('vbscript:msgbox')).toBe('msgbox')
  })

  it('keeps ordinary attributes', () => {
    expect(stripDangerousAttributes('<a href="/page">x</a>')).toContain('href')
  })
})

describe('xss / isSafeUrl', () => {
  it('accepts http and https URLs', () => {
    expect(isSafeUrl('https://example.com')).toBe(true)
    expect(isSafeUrl('/relative/path')).toBe(true)
  })

  it('rejects dangerous protocols', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeUrl('data:text/html,x')).toBe(false)
    expect(isSafeUrl('vbscript:x')).toBe(false)
    expect(isSafeUrl('file:///etc/passwd')).toBe(false)
  })

  it('rejects protocols obfuscated with control characters', () => {
    expect(isSafeUrl('java\tscript:alert(1)')).toBe(false)
    expect(isSafeUrl('java script:alert(1)')).toBe(false)
    expect(isSafeUrl('java\u0000script:alert(1)')).toBe(false)
  })

  it('rejects empty url', () => {
    expect(isSafeUrl('')).toBe(false)
  })
})

describe('xss / sanitizeForInnerHTML', () => {
  it('returns empty string for empty input', () => {
    expect(sanitizeForInnerHTML('')).toBe('')
  })

  it('removes script tags and escapes the rest', () => {
    const result = sanitizeForInnerHTML('<script>alert(1)</script><b>hi</b>')
    expect(result).not.toContain('<script')
    expect(result).not.toContain('<b>')
    expect(result).toContain('&lt;b&gt;')
  })

  it('neutralizes inline event handlers', () => {
    const result = sanitizeForInnerHTML('<img src=x onerror=alert(1)>')
    expect(result).not.toContain('onerror')
  })

  it('neutralizes javascript: urls', () => {
    const result = sanitizeForInnerHTML('<a href="javascript:alert(1)">x</a>')
    expect(result).not.toContain('javascript:')
  })
})
