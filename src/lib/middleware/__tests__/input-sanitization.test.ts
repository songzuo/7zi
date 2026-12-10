/**
 * 输入清洗安全回归测试（T613）
 *
 * 覆盖 src/lib/middleware/input-sanitization.ts 中 security.test.ts 未触及的分支：
 * - 数值强制转换（字符串 "25" → number）与边界
 * - 布尔/数组/对象清洗与未知键处理
 * - validateAndSanitize 抛错语义
 * - 查询参数缺省值语义
 * - XSS/SQL/NoSQL/路径穿越/命令注入检测与清洗
 * - HTML 白名单保留与标签剥离
 */

import { describe, it, expect } from 'vitest'

import {
  sanitizeString,
  sanitizeNumber,
  sanitizeBoolean,
  sanitizeArray,
  sanitizeObject,
  sanitizeValue,
  sanitizeRequestBody,
  sanitizeQueryParams,
  validateAndSanitize,
  detectSQLInjection,
  detectNoSQLInjection,
  detectXSS,
  detectPathTraversal,
  detectCommandInjection,
  securityCheck,
} from '../input-sanitization'

describe('sanitizeString — XSS / 注入清洗', () => {
  it('默认模式剥离所有标签并去掉脚本内容', () => {
    const result = sanitizeString('<script>alert(1)</script>hello')
    expect(result.sanitized).toBe('hello')
    expect(result.valid).toBe(true)
    expect(result.sanitized).not.toContain('<script')
  })

  it('剥离事件处理属性（onclick）', () => {
    const result = sanitizeString('<a href="#" onclick="evil()">click</a>')
    expect(result.sanitized).not.toContain('onclick')
    expect(result.sanitized).not.toContain('<a')
  })

  it('去掉 javascript: 伪协议', () => {
    const result = sanitizeString("javascript:alert('xss')")
    expect(result.sanitized.toLowerCase()).not.toContain('javascript:')
  })

  it('SQL 注入关键词被移除', () => {
    const result = sanitizeString("x'; DROP TABLE users --")
    expect(result.sanitized).not.toMatch(/DROP/i)
    expect(result.sanitized).not.toContain('--')
  })

  it('路径穿越序列被移除', () => {
    const result = sanitizeString('../../etc/passwd')
    expect(result.sanitized).not.toContain('..')
  })

  it('命令注入被移除', () => {
    const result = sanitizeString('ok; rm -rf /')
    expect(result.sanitized).not.toContain('rm -rf /')
  })

  it('stripTags:true 时仅剥离标签不清洗内容', () => {
    const result = sanitizeString('<b>bold</b> text', { stripTags: true })
    expect(result.sanitized).toBe('bold text')
  })

  it('allowHTML:true 时保留白名单标签', () => {
    const result = sanitizeString('<b>bold</b> <script>x</script>', { allowHTML: true })
    expect(result.sanitized).toContain('<b>bold</b>')
    expect(result.sanitized).not.toContain('<script')
  })

  it('trim:false 时保留首尾空白', () => {
    const result = sanitizeString('  hi  ', { trim: false })
    expect(result.sanitized).toContain('  ')
  })

  it('maxLength 超限 → 截断并 valid:false', () => {
    const result = sanitizeString('1234567890', { maxLength: 4 })
    expect(result.sanitized).toBe('1234')
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/maximum length/)
  })

  it('minLength 不满足 → valid:false 且不截断', () => {
    const result = sanitizeString('ab', { minLength: 5 })
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/minimum length/)
    expect(result.sanitized).toBe('ab')
  })

  it('UUID 格式校验', () => {
    expect(sanitizeString('550e8400-e29b-41d4-a716-446655440000', { isUUID: true }).valid).toBe(
      true
    )
    expect(sanitizeString('not-a-uuid', { isUUID: true }).valid).toBe(false)
  })

  it('URL 格式校验', () => {
    expect(sanitizeString('https://example.com/path', { isURL: true }).valid).toBe(true)
    expect(sanitizeString(':://bad', { isURL: true }).valid).toBe(false)
  })

  it('自定义 validator 拒绝 → valid:false', () => {
    const result = sanitizeString('hello', { customValidator: v => v === 'nope' })
    expect(result.valid).toBe(false)
    expect(result.error).toBe('Custom validation failed')
  })

  it('blockPattern 命中 → valid:false', () => {
    const result = sanitizeString('abc123', { blockPattern: /\d/ })
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/blocked/)
  })

  it('allowPattern 不匹配 → valid:false', () => {
    const result = sanitizeString('abc!', { allowPattern: /^[a-z]+$/ })
    expect(result.valid).toBe(false)
  })
})

describe('sanitizeNumber', () => {
  it('正常数值 valid:true', () => {
    const r = sanitizeNumber(42)
    expect(r.valid).toBe(true)
    expect(r.sanitized).toBe(42)
  })

  it('NaN → valid:false 且返回 0', () => {
    const r = sanitizeNumber(NaN)
    expect(r.valid).toBe(false)
    expect(r.sanitized).toBe(0)
  })

  it('isInteger 时小数被四舍五入并 valid:false', () => {
    const r = sanitizeNumber(3.7, { isInteger: true })
    expect(r.valid).toBe(false)
    expect(r.sanitized).toBe(4)
  })

  it('低于 min → 钳制到 min 并 valid:false', () => {
    const r = sanitizeNumber(3, { min: 10 })
    expect(r.sanitized).toBe(10)
    expect(r.valid).toBe(false)
  })

  it('高于 max → 钳制到 max 并 valid:false', () => {
    const r = sanitizeNumber(99, { max: 50 })
    expect(r.sanitized).toBe(50)
    expect(r.valid).toBe(false)
  })
})

describe('sanitizeBoolean', () => {
  it('布尔原样通过', () => {
    expect(sanitizeBoolean(true)).toEqual({ sanitized: true, valid: true })
    expect(sanitizeBoolean(false)).toEqual({ sanitized: false, valid: true })
  })

  it("字符串 'true'/'1'/'FALSE'/'0' 映射", () => {
    expect(sanitizeBoolean('true').sanitized).toBe(true)
    expect(sanitizeBoolean('1').sanitized).toBe(true)
    expect(sanitizeBoolean('FALSE').sanitized).toBe(false)
    expect(sanitizeBoolean('0').sanitized).toBe(false)
  })

  it('数字 0 → false，非 0 → true', () => {
    expect(sanitizeBoolean(0).sanitized).toBe(false)
    expect(sanitizeBoolean(2).sanitized).toBe(true)
  })

  it('其他类型 → valid:false', () => {
    expect(sanitizeBoolean(null).valid).toBe(false)
    expect(sanitizeBoolean(undefined).valid).toBe(false)
    expect(sanitizeBoolean('yes').valid).toBe(false)
  })
})

describe('sanitizeValue 类型分发', () => {
  it('null/undefined → sanitized:null 且 valid:true', () => {
    expect(sanitizeValue(null)).toEqual({ sanitized: null, valid: true })
    expect(sanitizeValue(undefined)).toEqual({ sanitized: null, valid: true })
  })

  it("isNumber 时字符串 '25' 强制转 number", () => {
    const r = sanitizeValue<string>('25', { isNumber: true }) as unknown as {
      sanitized: unknown
      valid: boolean
    }
    expect(r.sanitized).toBe(25)
    expect(r.valid).toBe(true)
  })

  it("isNumber 时字符串 'abc' → valid:false", () => {
    const r = sanitizeValue('abc', { isNumber: true })
    expect(r.valid).toBe(false)
    expect(r.error).toMatch(/not a valid number/)
  })

  it('isNumber 时字符串越界被钳制', () => {
    const r = sanitizeValue('999', { isNumber: true, max: 100 }) as unknown as {
      sanitized: unknown
      valid: boolean
    }
    expect(r.sanitized).toBe(100)
    expect(r.valid).toBe(false)
  })

  it('isNumber 时空字符串 → valid:false', () => {
    const r = sanitizeValue('', { isNumber: true })
    expect(r.valid).toBe(false)
  })

  it('布尔值原样 valid:true', () => {
    expect(sanitizeValue(true)).toEqual({ sanitized: true, valid: true })
  })

  it('数组走 sanitizeArray', () => {
    const r = sanitizeValue(['a', 'b'])
    expect(r.sanitized).toEqual(['a', 'b'])
    expect(r.valid).toBe(true)
  })

  it('对象走 sanitizeObject', () => {
    const r = sanitizeValue({ name: '<i>x</i>' })
    expect((r.sanitized as Record<string, unknown>).name).toBe('x')
  })
})

describe('sanitizeArray / sanitizeObject', () => {
  it('sanitizeArray 非数组 → valid:false', () => {
    const r = sanitizeArray('not-array' as unknown as unknown[])
    expect(r.valid).toBe(false)
    expect(r.errors[0].error).toMatch(/not an array/)
  })

  it('sanitizeArray 带 arrayItemSchema 时报告错误下标', () => {
    const r = sanitizeArray(['1', 'bad'], {
      arrayItemSchema: { isNumber: true },
    }) as { sanitized: unknown[]; valid: boolean; errors: Array<{ index: number }> }
    expect(r.valid).toBe(false)
    expect(r.errors[0].index).toBe(1)
  })

  it('sanitizeObject 非对象 → _global 错误', () => {
    const r = sanitizeObject(42 as unknown as Record<string, unknown>)
    expect(r.valid).toBe(false)
    expect(r.errors._global).toMatch(/not an object/)
  })

  it('sanitizeObject 带 schema 时未知键原样保留', () => {
    const r = sanitizeObject({ known: 'ok', extra: 'kept' }, {
      objectSchema: { known: {} },
    })
    expect(r.sanitized).toEqual({ known: 'ok', extra: 'kept' })
    expect(r.valid).toBe(true)
  })

  it('sanitizeObject 无 schema 时清洗字符串值', () => {
    const r = sanitizeObject({ a: '<b>x</b>', b: 1 })
    expect(r.sanitized.a).toBe('x')
    expect(r.sanitized.b).toBe(1)
  })

  it('sanitizeRequestBody 透传schema 校验', () => {
    const r = sanitizeRequestBody({ email: 'not-an-email', age: '25' }, {
      email: { isEmail: true },
      age: { isNumber: true, min: 0, max: 150 },
    })
    expect(r.valid).toBe(false)
    expect(r.errors.email).toMatch(/Invalid email/)
    expect((r.sanitized as Record<string, unknown>).age).toBe(25)
  })
})

describe('sanitizeQueryParams', () => {
  it('数字参数强制转换且边界钳制', () => {
    const params = new URLSearchParams('page=3&limit=500')
    const r = sanitizeQueryParams(params, {
      page: { isNumber: true, min: 1 },
      limit: { isNumber: true, min: 1, max: 100 },
    })
    expect(r.sanitized.page).toBe(3)
    expect(r.sanitized.limit).toBe(100)
    expect(r.valid).toBe(false)
  })

  it('缺省参数 → sanitized null（当前实现中 null 视为 valid，见下方说明）', () => {
    const params = new URLSearchParams('')
    const r = sanitizeQueryParams(params, { q: { minLength: 3 } })
    expect(r.sanitized.q).toBeNull()
    // 设计备注：sanitizeValue 对 null/undefined 直接返回 valid:true，
    // 因此「参数缺失」不会产生校验错误 —— 已在 T613 报告中列为行为观察项。
    expect(r.valid).toBe(true)
  })
})

describe('validateAndSanitize', () => {
  it('合法值返回清洗结果', () => {
    expect(validateAndSanitize('123', { isNumber: true })).toBe(123)
  })

  it('非法值抛错', () => {
    expect(() => validateAndSanitize('bad', { isEmail: true })).toThrow(/Invalid email/)
  })
})

describe('检测函数', () => {
  it('detectSQLInjection 命中 UNION/SELECT', () => {
    expect(detectSQLInjection('1 UNION SELECT password FROM users')).toBe(true)
  })

  it('detectSQLInjection 对普通文本为 false', () => {
    expect(detectSQLInjection('hello world')).toBe(false)
  })

  it('detectNoSQLInjection 命中 $where/$gt', () => {
    expect(detectNoSQLInjection('{"$gt":""}')).toBe(true)
    expect(detectNoSQLInjection('$where: 1')).toBe(true)
  })

  it('detectXSS 命中 script 与 javascript:', () => {
    expect(detectXSS('<script>alert(1)</script>')).toBe(true)
    expect(detectXSS('javascript:alert(1)')).toBe(true)
  })

  it('detectPathTraversal 命中 ../ 与编码形式', () => {
    expect(detectPathTraversal('../../etc/passwd')).toBe(true)
    expect(detectPathTraversal('%2e%2e%2fetc')).toBe(true)
  })

  it('detectCommandInjection 命中 rm / cat / $()', () => {
    expect(detectCommandInjection('a; rm -rf /')).toBe(true)
    expect(detectCommandInjection('a && cat /etc/passwd')).toBe(true)
    expect(detectCommandInjection('$(id)')).toBe(true)
  })

  it('detectCommandInjection 对普通分号文本为 false', () => {
    expect(detectCommandInjection('hello; world')).toBe(false)
    expect(detectCommandInjection('plain text')).toBe(false)
  })

  it('securityCheck 汇总全部告警且 isSafe:false', () => {
    const r = securityCheck('<script>x</script> ../../; rm -rf /')
    expect(r.isSafe).toBe(false)
    expect(r.hasXSS || r.hasCommandInjection).toBe(true)
  })

  it('securityCheck 对干净输入 isSafe:true', () => {
    const r = securityCheck('hello world')
    expect(r).toEqual({
      hasSQLInjection: false,
      hasNoSQLInjection: false,
      hasXSS: false,
      hasPathTraversal: false,
      hasCommandInjection: false,
      isSafe: true,
    })
  })
})
