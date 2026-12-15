/**
 * @fileoverview R279-B — validation.ts 覆盖缺口补齐
 *
 * 既有直测：`validation.test.ts`(18 例) / `T896-validation.test.ts`(36 例) /
 * `T1139-validation.test.ts`(~40 例) / `r197b-boundaries.test.ts`。
 * 它们已覆盖：中文规则、IPv4/6、批量校验、密码强度、保留名等**主干**行为。
 *
 * 本文件补的是**主干之外的边界/契约缺口**（全部为实测结论，非推测）：
 *   1. `validateEmail` / `validateUrl` / `validateString` 传入**非字符串**（number/object）
 *      时抛 TypeError（内部直接调 `value.trim()`，只有 null/undefined 被可选链兜住）
 *   2. `validateEmail` 的 minLength/maxLength **为 0 时不生效**（`if (config.minLength && ...)`）
 *   3. `validateString` 的 `pattern` 若带 `g` 标志，`lastIndex` 会被复用 → **同值第二次判定结果翻转**
 *   4. `validateNumber` 用 parseFloat → '12abc'/'0x10'/'Infinity' 全部判定通过；
 *      `null` 走 `Number(null)===0` → 通过；`undefined` → INVALID_TYPE
 *   5. `isEmpty` 对 Map/Set 按 size、Symbol 键对象按自有键判定（已修复）。
 *      但对普通函数判为「非空」
 *   6. `validateBatch` 的 rule 抛错时**异常向上冒泡**（无 try/catch）；
 *      rule 对应的数据键缺失时，validate 收到 undefined
 *   7. `validateChinaBankCard` 不接受连字符；19 位数字过格式但可能过不了 Luhn
 *   8. `validateChineseName` 要求至少一个汉字，纯间隔号被拒绝（已修复）。
 *   9. `validateIPv4` 允许前导零（'01.02.03.04' 合法）；`validateIPv6` 大写十六进制合法
 *  10. `validateUsername` 传 `null` config 不抛错；`reservedNames: []` 不影响判定
 *
 * 策略：**修复后契约**（R279 后续修复）——本文件断言已与生产实现同步；
 */
import { describe, it, expect } from 'vitest'
import {
  isEmpty,
  isValidEmail,
  isValidUrl,
  validateEmail,
  validateUrl,
  validateString,
  validateNumber,
  validateChinaMobile,
  validateChinaIdCard,
  validateChinaPostalCode,
  validateChinaBankCard,
  validateChineseName,
  validateChinaSocialCreditCode,
  validateIPv4,
  validateIPv6,
  validateUsername,
  validatePassword,
  validateBatch,
  createValidationRule,
} from '../validation'

describe('R279-B validation 非字符串入参', () => {
  it('validateEmail 传数字/对象时返回 REQUIRED，不抛错', () => {
    expect(validateEmail(123 as unknown as string)).toMatchObject({ code: 'REQUIRED' })
    expect(validateEmail({} as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('validateUrl 传数字时返回 REQUIRED，不抛错', () => {
    expect(validateUrl(123 as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('validateString 传数字时返回 REQUIRED，不抛错', () => {
    expect(validateString(123 as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('validateEmail / validateUrl 传 null、undefined 时返回 REQUIRED（可选链兜住）', () => {
    expect(validateEmail(null as unknown as string)).toMatchObject({ code: 'REQUIRED' })
    expect(validateEmail(undefined as unknown as string)).toMatchObject({ code: 'REQUIRED' })
    expect(validateUrl(null as unknown as string)).toMatchObject({ code: 'REQUIRED' })
    expect(validateUrl(undefined as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('宽松版 isValidEmail / isValidUrl 对非字符串返回 false（内部有 typeof 检查）', () => {
    expect(isValidEmail(123 as unknown as string)).toBe(false)
    expect(isValidEmail({} as unknown as string)).toBe(false)
    expect(isValidUrl(123 as unknown as string)).toBe(false)
    expect(isValidUrl({} as unknown as string)).toBe(false)
  })
})

describe('R279-B validation 长度配置边界', () => {
  it('validateEmail 的 minLength 为 0 时不限制（空值已先被 REQUIRED/allowEmpty 处理）', () => {
    expect(validateEmail('a@b.co', { minLength: 0 })).toEqual({ valid: true })
  })

  it('validateEmail 的 maxLength 为 0 时字符串一律超限', () => {
    expect(validateEmail('a@b.co', { maxLength: 0 })).toMatchObject({ code: 'TOO_LONG' })
  })

  it('validateString 的 minLength/maxLength 为 0 边界', () => {
    expect(validateString('abc', { minLength: 0 }).valid).toBe(true)
    expect(validateString('abc', { maxLength: 0 })).toMatchObject({ code: 'TOO_LONG' })
  })

  it('validateEmail 的 allowEmpty 与空值判定组合：先 trim 再判空，空白串同样被放行', () => {
    expect(validateEmail('', { allowEmpty: true })).toEqual({ valid: true })
    // value 先 trim → '   ' 变成 '' → isEmpty 命中 → allowEmpty 放行
    expect(validateEmail('   ', { allowEmpty: true })).toEqual({ valid: true })
    // 不带 allowEmpty 时空白串走 REQUIRED
    expect(validateEmail('   ')).toMatchObject({ code: 'REQUIRED' })
  })
})

describe('R279-B validateString 带 g 标志的 pattern', () => {
  it('带 g 标志的 pattern 在每次调用前重置 lastIndex，结果稳定', () => {
    const pattern = /abc/g
    expect(validateString('abc', { pattern }).valid).toBe(true)
    expect(validateString('abc', { pattern }).valid).toBe(true)
    expect(pattern.lastIndex).toBe(0)
  })

  it('带 g 标志且匹配失败的 pattern 每次都失败（失败时 lastIndex 被重置为 0）', () => {
    const pattern = /zzz/g
    expect(validateString('abc', { pattern })).toMatchObject({ code: 'INVALID_FORMAT' })
    expect(validateString('abc', { pattern })).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('不带 g 标志的 pattern 判定稳定', () => {
    const pattern = /abc/
    expect(validateString('abc', { pattern }).valid).toBe(true)
    expect(validateString('abc', { pattern }).valid).toBe(true)
  })
})

describe('R279-B validateNumber 解析语义', () => {
  it('parseFloat 容忍尾随垃圾字符，判定通过', () => {
    expect(validateNumber('12abc')).toEqual({ valid: true })
    expect(validateNumber('abc12')).toMatchObject({ code: 'INVALID_TYPE' })
  })

  it('parseFloat 接受十六进制前缀与 Infinity 字符串', () => {
    expect(validateNumber('0x10')).toEqual({ valid: true })
    expect(validateNumber('Infinity')).toEqual({ valid: true })
  })

  it('null / undefined 返回 INVALID_TYPE，不再被转成数字', () => {
    expect(validateNumber(null as unknown as number)).toMatchObject({ code: 'INVALID_TYPE' })
    expect(validateNumber(undefined as unknown as number)).toMatchObject({ code: 'INVALID_TYPE' })
    expect(validateNumber({} as unknown as number)).toMatchObject({ code: 'INVALID_TYPE' })
  })

  it('布尔值返回 INVALID_TYPE，不再被当成 0/1', () => {
    expect(validateNumber(false as unknown as number)).toMatchObject({ code: 'INVALID_TYPE' })
    expect(validateNumber(true as unknown as number)).toMatchObject({ code: 'INVALID_TYPE' })
  })

  it('空串与 NaN 字符串判 INVALID_TYPE', () => {
    expect(validateNumber('')).toMatchObject({ code: 'INVALID_TYPE' })
    expect(validateNumber('NaN')).toMatchObject({ code: 'INVALID_TYPE' })
  })

  it('Infinity 通过且不触发 min/max 范围判定', () => {
    expect(validateNumber(Infinity).valid).toBe(true)
    expect(validateNumber(-Infinity).valid).toBe(true)
  })
})

describe('R279-B isEmpty 口径', () => {
  it('Map / Set 按 size 判定，仅含 Symbol 键的对象非空', () => {
    expect(isEmpty(new Map())).toBe(true)
    expect(isEmpty(new Map([['a', 1]]))).toBe(false)
    expect(isEmpty(new Set())).toBe(true)
    expect(isEmpty(new Set([1]))).toBe(false)
    expect(isEmpty({ [Symbol('a')]: 1 })).toBe(false)
    expect(isEmpty(new Date())).toBe(false)
  })

  it('普通函数被判为「非空」（函数分支直接返回 false）', () => {
    expect(isEmpty(() => 1)).toBe(false)
  })

  it('带自有可枚举属性的类实例被判为「非空」', () => {
    class WithField {
      x = 1
    }
    expect(isEmpty(new WithField())).toBe(false)
  })
})

describe('R279-B 中国规则边界', () => {
  it('validateChinaMobile 传 null 时返回 REQUIRED（不抛错）', () => {
    expect(validateChinaMobile(null as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('validateChinaMobile 只剥离一次 86 前缀；纯 "86" 判格式错', () => {
    expect(validateChinaMobile('+8613800138000')).toMatchObject({
      valid: true,
      formatted: '13800138000',
    })
    expect(validateChinaMobile('86')).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('validateChinaMobile 的 strict 模式对 86 前缀号同样放行', () => {
    expect(validateChinaMobile('8613800138000', { strict: true })).toMatchObject({
      valid: true,
      formatted: '13800138000',
    })
  })

  it('validateChinaIdCard / validateChinaPostalCode 传 null 时返回 REQUIRED', () => {
    expect(validateChinaIdCard(null as unknown as string)).toMatchObject({ code: 'REQUIRED' })
    expect(validateChinaPostalCode(null as unknown as string)).toMatchObject({ code: 'REQUIRED' })
  })

  it('validateChinaBankCard 不接受连字符（只去空格）', () => {
    expect(validateChinaBankCard('4242-4242-4242-4242')).toMatchObject({ code: 'INVALID_FORMAT' })
    expect(validateChinaBankCard('4242 4242 4242 4242')).toMatchObject({ valid: true })
  })

  it('validateChinaBankCard 19 位数字过格式但可能过不了 Luhn', () => {
    expect(validateChinaBankCard('4242424242424242424')).toMatchObject({
      valid: false,
      message: '银行卡号校验失败',
      code: 'INVALID_FORMAT',
    })
  })

  it('validateChineseName 拒绝纯间隔号（必须至少包含一个汉字）', () => {
    expect(validateChineseName('··')).toMatchObject({ code: 'INVALID_FORMAT' })
    expect(validateChineseName('张·三')).toEqual({ valid: true })
    expect(validateChineseName('张 三')).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('validateChinaSocialCreditCode 对非法字符与校验码错误分别报错', () => {
    expect(validateChinaSocialCreditCode('91310000MA1FL7DQ3I')).toMatchObject({
      message: '统一社会信用代码格式不正确',
      code: 'INVALID_FORMAT',
    })
    expect(validateChinaSocialCreditCode('91310000MA1FL7DQ3X')).toMatchObject({
      message: '统一社会信用代码校验码不正确',
      code: 'INVALID_FORMAT',
    })
  })
})

describe('R279-B IP 与用户名边界', () => {
  it('validateIPv4 允许前导零', () => {
    expect(validateIPv4('01.02.03.04')).toEqual({ valid: true })
    expect(validateIPv4('256.0.0.1')).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('validateIPv6 接受大写十六进制，拒绝单段', () => {
    expect(validateIPv6('2001:DB8::1')).toEqual({ valid: true })
    expect(validateIPv6('1')).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('validateUsername 传 null config 不抛错', () => {
    expect(() => validateUsername('abc', null)).not.toThrow()
    expect(validateUsername('abc', null)).toMatchObject({ code: 'INVALID_FORMAT' })
  })

  it('validateUsername 的空保留名列表不影响判定', () => {
    expect(validateUsername('abc', { reservedNames: [] })).toMatchObject({ code: 'INVALID_FORMAT' })
  })
})

describe('R279-B validatePassword 边界', () => {
  it('纯空白密码被判为「不能为空」（REQUIRED）而非强度不足', () => {
    expect(validatePassword('      ')).toMatchObject({
      message: '密码不能为空',
      code: 'REQUIRED',
    })
  })

  it('7 位密码不满足 strong 长度门槛，但默认仍可通过并返回 strength', () => {
    // STRONG 正则要求 ≥8：'Abc123!' 仅 7 位，实际强度为 weak；
    // requireStrong=false 时仍通过，formatted.strength 暴露实际等级。
    expect(validatePassword('Abc123!')).toEqual({ valid: true, formatted: { strength: 'weak' } })
    expect(validatePassword('Abc123!', { requireStrong: true })).toMatchObject({
      code: 'INVALID_FORMAT',
    })
  })

  it('128 位密码通过，129 位报 TOO_LONG', () => {
    expect(validatePassword('a'.repeat(128)).valid).toBe(true)
    expect(validatePassword('a'.repeat(129))).toMatchObject({ code: 'TOO_LONG' })
  })
})

describe('R279-B validateBatch 异常路径', () => {
  it('rule 内部抛错时隔离为单字段 CUSTOM 失败，其余字段继续校验', () => {
    const result = validateBatch(
      { a: 1, b: 2 } as Record<string, unknown>,
      {
        a: {
          name: 'a',
          message: '规则 a 异常',
          validate: () => {
            throw new Error('boom')
          },
        },
        b: {
          name: 'b',
          message: 'b 失败',
          validate: () => ({ valid: true }),
        },
      }
    )
    expect(result.valid).toBe(false)
    expect(result.fields.a).toMatchObject({ valid: false, code: 'CUSTOM', message: '规则 a 异常' })
    expect(result.fields.b).toEqual({ valid: true })
    expect(result.errors).toEqual([{ field: 'a', message: '规则 a 异常', code: 'CUSTOM' }])
  })

  it('数据键缺失时 rule 收到的值是 undefined', () => {
    const seen: unknown[] = []
    const result = validateBatch(
      { a: 1 } as Record<string, unknown>,
      {
        b: {
          name: 'b',
          message: '兜底',
          validate: (value: unknown) => {
            seen.push(value)
            return { valid: false }
          },
        },
      }
    )
    expect(seen).toEqual([undefined])
    expect(result.errors[0]).toMatchObject({ field: 'b', message: '兜底' })
  })

  it('errors 数组按 rule 定义顺序而非数据键顺序输出', () => {
    const result = validateBatch(
      { z: 1, a: 2 },
      {
        z: { name: 'z', message: 'z', validate: () => ({ valid: false }) },
        a: { name: 'a', message: 'a', validate: () => ({ valid: false }) },
      }
    )
    expect(result.errors.map(e => e.field)).toEqual(['z', 'a'])
  })

  it('createValidationRule 不注入 required 等额外字段', () => {
    const validate = (): { valid: boolean } => ({ valid: true })
    const rule = createValidationRule('r', validate, 'msg')
    expect(Object.keys(rule)).toEqual(['name', 'validate', 'message'])
    expect(rule).toEqual({ name: 'r', validate, message: 'msg' })
  })
})
