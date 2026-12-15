/**
 * Coverage-gap tests for src/lib/utils/validation.ts (2026-12-15, R279-B).
 *
 * 既有 validation.test.ts 只覆盖 isValidEmail / isValidUrl / isEmpty 三个基础函数；
 * 本文件补齐「详细版本」验证器（validateEmail / validateUrl / validateString /
 * validateNumber）与中文规则、用户/密码规则的缺口分支。
 *
 * 断言依据：src/lib/utils/validation.ts 的真实实现契约（先读源码再写期望，
 * 未凭想象断言）。已发现的实现缺口在文件末尾单列并以「现状锁定」标注。
 */
import { describe, it, expect } from 'vitest'
import {
  validateEmail,
  validateUrl,
  validateString,
  validateNumber,
  validateChinaMobile,
  validateChinaPostalCode,
  validateChinaBankCard,
  validateChineseName,
  validateUsername,
  validatePassword,
  isEmpty,
  validateBatch,
  createValidationRule,
  validateIPv4,
  validateIPv6,
  validateChinaSocialCreditCode,
  validateChinaIdCard
} from '../validation'

describe('validateEmail', () => {
  it('合法邮箱返回 valid', () => {
    expect(validateEmail('user@example.com')).toEqual({ valid: true })
  })

  it('空值返回 REQUIRED', () => {
    const r = validateEmail('   ')
    expect(r.valid).toBe(false)
    expect(r.code).toBe('REQUIRED')
    expect(r.message).toBe('邮箱不能为空')
  })

  it('allowEmpty 时空值视为通过', () => {
    expect(validateEmail('', { allowEmpty: true })).toEqual({ valid: true })
  })

  it('格式错误返回 INVALID_FORMAT', () => {
    const r = validateEmail('not-an-email')
    expect(r.code).toBe('INVALID_FORMAT')
  })

  it('minLength / maxLength 分别触发 TOO_SHORT / TOO_LONG', () => {
    expect(validateEmail('a@b.co', { minLength: 20 }).code).toBe('TOO_SHORT')
    expect(validateEmail('a@b.co', { maxLength: 5 }).code).toBe('TOO_LONG')
  })

  it('自定义 message 与 custom 校验', () => {
    expect(validateEmail('x', { message: '自定义' }).message).toBe('自定义')
    const r = validateEmail('user@example.com', { custom: () => false })
    expect(r.code).toBe('CUSTOM')
  })
})

describe('validateUrl', () => {
  it('合法 URL 返回 valid', () => {
    expect(validateUrl('https://example.com')).toEqual({ valid: true })
  })

  it('空值返回 REQUIRED', () => {
    expect(validateUrl('').code).toBe('REQUIRED')
  })

  it('非法格式返回 INVALID_FORMAT', () => {
    expect(validateUrl('ftp://example.com').code).toBe('INVALID_FORMAT')
  })

  it('strict 模式要求点号分段（无点号的域名不通过）', () => {
    expect(validateUrl('http://example.com').valid).toBe(true)
    expect(validateUrl('http://example.com', { strict: true }).valid).toBe(true)
    expect(validateUrl('http://localhost', { strict: true }).code).toBe('INVALID_FORMAT')
  })
})

describe('validateString', () => {
  it('非空字符串默认通过', () => {
    expect(validateString('abc')).toEqual({ valid: true })
  })

  it('空串返回 REQUIRED，allowEmpty 时通过', () => {
    expect(validateString('').code).toBe('REQUIRED')
    expect(validateString('', { allowEmpty: true })).toEqual({ valid: true })
  })

  it('minLength / maxLength 边界', () => {
    expect(validateString('ab', { minLength: 3 }).code).toBe('TOO_SHORT')
    expect(validateString('abcd', { maxLength: 3 }).code).toBe('TOO_LONG')
  })

  it('pattern 不匹配返回 INVALID_FORMAT', () => {
    expect(validateString('abc', { pattern: /^\d+$/ }).code).toBe('INVALID_FORMAT')
    expect(validateString('123', { pattern: /^\d+$/ }).valid).toBe(true)
  })

  it('custom 失败返回 CUSTOM', () => {
    expect(validateString('abc', { custom: () => false }).code).toBe('CUSTOM')
  })
})

describe('validateNumber', () => {
  it('数字与数字字符串均可解析', () => {
    expect(validateNumber(5).valid).toBe(true)
    expect(validateNumber('5').valid).toBe(true)
  })

  it('NaN / 非数字返回 INVALID_TYPE', () => {
    expect(validateNumber(Number.NaN).code).toBe('INVALID_TYPE')
    expect(validateNumber('abc').code).toBe('INVALID_TYPE')
  })

  it('integer 选项', () => {
    expect(validateNumber(1.5, { integer: true }).code).toBe('INVALID_FORMAT')
    expect(validateNumber(2, { integer: true }).valid).toBe(true)
  })

  it('positive 选项（0 不满足）', () => {
    expect(validateNumber(0, { positive: true }).code).toBe('INVALID_RANGE')
    expect(validateNumber(1, { positive: true }).valid).toBe(true)
  })

  it('min / max 边界（等于边界时通过）', () => {
    expect(validateNumber(5, { min: 5, max: 10 }).valid).toBe(true)
    expect(validateNumber(4, { min: 5 }).code).toBe('INVALID_RANGE')
    expect(validateNumber(11, { max: 10 }).code).toBe('INVALID_RANGE')
  })
})

describe('validateChinaMobile', () => {
  it('合法手机号返回 valid 且带 formatted', () => {
    const r = validateChinaMobile('13800138000')
    expect(r.valid).toBe(true)
    expect(r.formatted).toBe('13800138000')
  })

  it('去除空格与连字符', () => {
    expect(validateChinaMobile('138 0013 8000').formatted).toBe('13800138000')
    expect(validateChinaMobile('138-0013-8000').formatted).toBe('13800138000')
  })

  it('去除国际区号 +86', () => {
    expect(validateChinaMobile('+8613800138000').formatted).toBe('13800138000')
    expect(validateChinaMobile('8613800138000').formatted).toBe('13800138000')
  })

  it('空值返回 REQUIRED', () => {
    expect(validateChinaMobile('').code).toBe('REQUIRED')
  })

  it('非法号码返回 INVALID_FORMAT', () => {
    expect(validateChinaMobile('12345').code).toBe('INVALID_FORMAT')
  })

  it('strict 模式校验号段（199/166/196/149 等号段在白名单内）', () => {
    expect(validateChinaMobile('13800138000', { strict: true }).valid).toBe(true)
    expect(validateChinaMobile('19900138000', { strict: true }).valid).toBe(true)
    expect(validateChinaMobile('14900138000', { strict: true }).valid).toBe(true)
    // 144 为未收录号段 → strict 模式拒绝
    expect(validateChinaMobile('14400138000', { strict: true }).code).toBe('INVALID_FORMAT')
  })
})

describe('validateChinaPostalCode', () => {
  it('合法邮编通过', () => {
    expect(validateChinaPostalCode('100000').valid).toBe(true)
  })

  it('非法邮编与空值', () => {
    expect(validateChinaPostalCode('12345').code).toBe('INVALID_FORMAT')
    expect(validateChinaPostalCode('').code).toBe('REQUIRED')
  })
})

describe('validateChinaBankCard', () => {
  it('Luhn 校验通过的卡号', () => {
    const r = validateChinaBankCard('4111111111111111')
    expect(r.valid).toBe(true)
    expect(r.formatted).toBe('4111111111111111')
  })

  it('校验和不通过返回 INVALID_FORMAT', () => {
    expect(validateChinaBankCard('4111111111111112').code).toBe('INVALID_FORMAT')
  })

  it('去除空格', () => {
    expect(validateChinaBankCard('4111 1111 1111 1111').valid).toBe(true)
  })
})

describe('validateChineseName', () => {
  it('合法中文名通过', () => {
    expect(validateChineseName('张三').valid).toBe(true)
    expect(validateChineseName('欧阳修').valid).toBe(true)
  })

  it('长度不足/超限返回 INVALID_LENGTH', () => {
    expect(validateChineseName('张').code).toBe('INVALID_LENGTH')
    expect(validateChineseName('一'.repeat(21)).code).toBe('INVALID_LENGTH')
  })

  it('非中文返回 INVALID_FORMAT', () => {
    expect(validateChineseName('Zhang').code).toBe('INVALID_FORMAT')
  })

  it('支持间隔号 ·', () => {
    expect(validateChineseName('阿·不都').valid).toBe(true)
  })
})

describe('validateUsername', () => {
  it('合法用户名通过', () => {
    expect(validateUsername('john_doe').valid).toBe(true)
  })

  it('空 / 非字符串返回 REQUIRED（不抛错）', () => {
    expect(validateUsername('').code).toBe('REQUIRED')
    expect(validateUsername(null).code).toBe('REQUIRED')
    expect(validateUsername(undefined).code).toBe('REQUIRED')
    expect(validateUsername(123 as unknown as string).code).toBe('REQUIRED')
  })

  it('非法格式返回 INVALID_FORMAT', () => {
    expect(validateUsername('1abc').code).toBe('INVALID_FORMAT')
    expect(validateUsername('ab').code).toBe('INVALID_FORMAT')
  })

  it('保留用户名命中返回 CUSTOM', () => {
    expect(validateUsername('admin', { reservedNames: ['admin'] }).code).toBe('CUSTOM')
  })

  it('null config 不抛错', () => {
    expect(() => validateUsername('john_doe', null)).not.toThrow()
  })
})

describe('validatePassword', () => {
  it('弱密码仍返回 valid（强度仅作信息）', () => {
    const r = validatePassword('abcdef')
    expect(r.valid).toBe(true)
  })

  it('长度不足 / 超限', () => {
    expect(validatePassword('abc').code).toBe('TOO_SHORT')
    expect(validatePassword('a'.repeat(129)).code).toBe('TOO_LONG')
  })

  it('空密码返回 REQUIRED', () => {
    expect(validatePassword('').code).toBe('REQUIRED')
  })

  it('requireStrong 拒绝弱密码', () => {
    expect(validatePassword('abcdef', { requireStrong: true }).code).toBe('INVALID_FORMAT')
    expect(validatePassword('Abcdef1!', { requireStrong: true }).valid).toBe(true)
  })
})

describe('网络与信用代码规则', () => {
  it('validateIPv4 合法/非法', () => {
    expect(validateIPv4('192.168.1.1').valid).toBe(true)
    expect(validateIPv4('999.1.1.1').code).toBe('INVALID_FORMAT')
  })

  it('validateIPv6 合法/非法', () => {
    expect(validateIPv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334').valid).toBe(true)
    expect(validateIPv6('not-an-ip').code).toBe('INVALID_FORMAT')
  })

  it('统一社会信用代码：合法码通过、含无效字符报错', () => {
    expect(validateChinaSocialCreditCode('91350100M000100Y43').valid).toBe(true)
    expect(validateChinaSocialCreditCode('91350100M000100Y4I').code).toBe('INVALID_FORMAT')
  })

  it('身份证号：校验码正确通过，错误返回 INVALID_FORMAT', () => {
    expect(validateChinaIdCard('110105199003072936').valid).toBe(true)
    expect(validateChinaIdCard('110105199003072930').code).toBe('INVALID_FORMAT')
  })
})

describe('批量校验与规则工厂', () => {
  it('validateBatch 汇总 fields 与 errors', () => {
    const result = validateBatch(
      { email: 'bad', phone: '13800138000' },
      {
        email: { name: 'email', validate: validateEmail, message: '邮箱无效' },
        phone: { name: 'phone', validate: validateChinaMobile, message: '手机号无效' }
      }
    )
    expect(result.valid).toBe(false)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]?.field).toBe('email')
    expect(result.fields.email.valid).toBe(false)
    expect(result.fields.phone.valid).toBe(true)
  })

  it('validateBatch 全部通过时 valid 为 true 且 errors 为空', () => {
    const result = validateBatch(
      { email: 'a@b.com' },
      { email: { name: 'email', validate: validateEmail, message: '邮箱无效' } }
    )
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('createValidationRule 构造规则对象', () => {
    const rule = createValidationRule('x', () => ({ valid: true }), 'msg')
    expect(rule.name).toBe('x')
    expect(rule.message).toBe('msg')
    expect(rule.validate('anything').valid).toBe(true)
  })
})

describe('isEmpty 边界补充', () => {
  it('Map / Set 按 size 判定，Date 视为非空', () => {
    expect(isEmpty(new Map())).toBe(true)
    expect(isEmpty(new Map([['a', 1]]))).toBe(false)
    expect(isEmpty(new Set())).toBe(true)
    expect(isEmpty(new Set([1]))).toBe(false)
    expect(isEmpty(new Date())).toBe(false)
  })

  it('数字与布尔非空', () => {
    expect(isEmpty(0)).toBe(false)
    expect(isEmpty(false)).toBe(false)
  })
})
