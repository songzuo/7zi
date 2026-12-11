/**
 * CSRF double-submit 比对回归测试
 *
 * 历史 bug：validateCsrfToken 按 hex 解码后比较。Buffer.from(str,'hex')
 * 对非 hex 字符在首个非法字符处截断 —— 'zzz' 与 'yyy' 都解成空 buffer，
 * 导致任意两个不同 token（尤其 JWT）被判「相等」。本测试锁定修复：
 * 非 hex token 也必须按原始字符串严格相等才算通过。
 */

import { describe, it, expect } from 'vitest'
import { validateCsrfToken } from '@/lib/csrf'

describe('validateCsrfToken — 非 hex token 严格比对（T613 发现的 bug 回归）', () => {
  it('两个不同 JWT（非 hex）必须判不等', () => {
    const a = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.signatureA'
    const b = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyIn0.signatureB'
    expect(validateCsrfToken(a, b)).toBe(false)
  })

  it('任意非 hex 字符串互不相等（zzz vs yyy）', () => {
    expect(validateCsrfToken('zzz', 'yyy')).toBe(false)
  })

  it('相同非 hex 字符串判等', () => {
    expect(validateCsrfToken('zzz-token-value', 'zzz-token-value')).toBe(true)
  })

  it('hex token 相同判等、不同判不等', () => {
    expect(validateCsrfToken('a1b2c3d4e5f6', 'a1b2c3d4e5f6')).toBe(true)
    expect(validateCsrfToken('a1b2c3d4e5f6', 'a1b2c3d4e5f7')).toBe(false)
  })

  it('大小写敏感：ABC ≠ abc', () => {
    expect(validateCsrfToken('ABC123', 'abc123')).toBe(false)
  })

  it('前缀相同但长度不同判不等', () => {
    expect(validateCsrfToken('token123', 'token1234')).toBe(false)
  })

  it('空 / null 任一侧判不等', () => {
    expect(validateCsrfToken('', '')).toBe(false)
    expect(validateCsrfToken(null, 'x')).toBe(false)
    expect(validateCsrfToken('x', null)).toBe(false)
    expect(validateCsrfToken(null, null)).toBe(false)
  })
})
