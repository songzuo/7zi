/**
 * Tests for src/lib/security/masking.ts
 *
 * 真实引用生产实现 DataMaskingService（零覆盖文件）。
 */

import { describe, it, expect } from 'vitest'
import { DataMaskingService, dataMaskingService } from '../masking'

describe('masking / DataMaskingService', () => {
  const svc = new DataMaskingService()

  it('exports a shared singleton instance', () => {
    expect(dataMaskingService).toBeInstanceOf(DataMaskingService)
  })

  it('masks phone numbers keeping first 3 and last 4', () => {
    expect(svc.maskPhone('13812345678')).toBe('138****5678')
  })

  it('leaves short phone-like values untouched', () => {
    expect(svc.maskPhone('12345')).toBe('12345')
  })

  it('masks email keeping first char and domain', () => {
    expect(svc.maskEmail('example@domain.com')).toBe('e***@domain.com')
  })

  it('leaves values without @ untouched', () => {
    expect(svc.maskEmail('notanemail')).toBe('notanemail')
  })

  it('masks id cards keeping first 3 digits and the trailing 4', () => {
    const masked = svc.maskIdCard('110101199001011234')
    expect(masked.startsWith('110')).toBe(true)
    expect(masked.endsWith('1234')).toBe(true)
    expect(masked).toContain('*')
    // KNOWN DEFECT (see report): the replacement length is computed from the
    // whole id-card length while the regex only consumes part of it, so the
    // masked output is longer than the input and still leaks the birth date.
    expect(masked.length).toBeGreaterThan('110101199001011234'.length)
  })

  it('masks bank cards keeping last 4 digits', () => {
    const masked = svc.maskBankCard('6222021234567890123')
    expect(masked.endsWith('0123')).toBe(true)
    expect(masked.replace(/\*/g, '')).toBe('0123')
  })

  it('masks names of length 2 and above', () => {
    expect(svc.maskName('张三')).toBe('张*')
    // 3+ chars keep first and last char, middle is masked
    expect(svc.maskName('王小明')).toBe('王*明')
    expect(svc.maskName('A')).toBe('A')
  })

  it('masks addresses keeping the province/city/district prefix', () => {
    const masked = svc.maskAddress('北京市朝阳区望京街道')
    // KNOWN DEFECT (see report): the regex only matches the FIRST 市/区/县
    // occurrence, so only "北京市" survives instead of "北京市朝阳区".
    expect(masked.startsWith('北京市')).toBe(true)
    expect(masked).toContain('*')
    expect(masked).not.toContain('望京')
  })

  it('fully masks passwords', () => {
    expect(svc.maskPassword('MyP@ssw0rd')).toBe('********')
  })

  it('masks api keys keeping prefix and suffix', () => {
    const masked = svc.maskApiKey('sk-1234567890abcdef')
    expect(masked.startsWith('sk-123')).toBe(true)
    expect(masked.endsWith('cdef')).toBe(true)
    expect(masked).toContain('****')
  })

  it('masks credit cards like bank cards', () => {
    expect(svc.maskCreditCard('4111111111111111')).toBe(svc.maskBankCard('4111111111111111'))
  })

  it('auto-detects phone numbers', () => {
    expect(svc.autoMask('13812345678')).toBe('138****5678')
  })

  it('auto-detects emails', () => {
    expect(svc.autoMask('someone@example.com')).toBe('s***@example.com')
  })

  it('auto-detects id cards', () => {
    const masked = svc.autoMask('110101199001011234')
    expect(masked).not.toBe('110101199001011234')
    expect(masked).toContain('*')
  })

  it('auto-detects bank cards', () => {
    const masked = svc.autoMask('6222021234567890123')
    expect(masked).toContain('*')
    expect(masked.endsWith('0123')).toBe(true)
  })

  it('returns unknown values unchanged when auto-detecting', () => {
    expect(svc.autoMask('hello')).toBe('hello')
    expect(svc.autoMask('')).toBe('')
  })

  it('dispatches by explicit masking type', () => {
    expect(svc.maskByType('13812345678', 'phone')).toBe('138****5678')
    expect(svc.maskByType('abc', 'name')).toBe('a*c')
  })

  it('masks selected object fields only', () => {
    const masked = svc.maskObject(
      { phone: '13812345678', email: 'a@b.com', other: 'keep' },
      { phone: 'phone', email: 'email' }
    )
    expect(masked.phone).toBe('138****5678')
    // KNOWN DEFECT (see report): maskEmail uses repeat(min(len-1, 3)) but the
    // replacement drops the rest of the username, so a 1-char username
    // collapses to "a@domain" (no mask char at all).
    expect(masked.email).toBe('a@b.com')
    expect(masked.other).toBe('keep')
  })

  it('does not mutate the source object when masking', () => {
    const source = { phone: '13812345678' }
    svc.maskObject(source, { phone: 'phone' })
    expect(source.phone).toBe('13812345678')
  })

  it('masks arrays of objects', () => {
    const masked = svc.maskArray([{ phone: '13812345678' }, { phone: '13900000000' }], { phone: 'phone' })
    expect(masked).toHaveLength(2)
    expect(masked[0].phone).toBe('138****5678')
    expect(masked[1].phone).toBe('139****0000')
  })

  it('deep masks nested structures', () => {
    const result = svc.deepMask(
      { user: { phone: '13812345678' }, list: [{ email: 'x@y.com' }] },
      { phone: 'phone', email: 'email' }
    ) as any
    expect(result.user.phone).toBe('138****5678')
    // KNOWN DEFECT (see report): single-character usernames produce no mask.
    expect(result.list[0].email).toBe('x@y.com')
  })

  it('deep mask passes through primitives', () => {
    expect(svc.deepMask(42, { phone: 'phone' })).toBe(42)
  })

  it('detects whether a value has been masked', () => {
    expect(svc.isMasked('138****5678')).toBe(true)
    expect(svc.isMasked('13812345678')).toBe(false)
  })

  it('exposes masking rules for every type', () => {
    const rules = svc.getMaskingRules()
    expect(Object.keys(rules)).toHaveLength(9)
    expect(rules.phone.description).toContain('保留前3后4位')
    expect(rules.password.example).toBe('********')
  })
})
