/**
 * T1139 — validation.ts 直测
 *
 * 目标：`src/lib/utils/validation.ts`（1001 行，20 个导出：表单校验 + 中国特有规则）。
 * 本文件**只锁当前真实行为**（含怪癖），不改生产源码。
 *
 * 选它的理由：validation.ts 行数是 retry.ts（437 行）的 2.3 倍、导出数 20 vs 4，
 * 而仓内既有直测只有 `validation.test.ts`(18 例) + `T896-validation.test.ts`(36 例)，
 * 且**没有一条**覆盖中国规则（手机号/身份证/银行卡/统一社会信用代码）与
 * IPv4/IPv6/批量校验这些分支。
 *
 * 覆盖重点（均为实测结论，非推测）：
 *  - validateNumber 用 parseFloat → '12abc' 被当成 12 且**判定通过**
 *  - validateNumber 的 integer/positive/min/max 分支**不读 config.message**，
 *    只有 INVALID_TYPE 分支读 → 自定义文案在多数分支被忽略
 *  - validateUrl **不读** minLength/maxLength/pattern/custom，strict 才生效
 *  - validatePassword 算出了 strength 却**从不返回**（返回值里没有 strength 字段），
 *    requireSpecial 也**完全没实现**
 *  - validateChinaIdCard 的 strict 分支还校验「今天往前 0~150 岁」
 *  - validateChinaBankCard 只做 Luhn，格式正则不校验真实卡号段
 *  - isEmpty 对 Date 等类对象因 Object.keys 为空而返回 true
 *  - validateBatch 的 errors[].code 来自被调 validate 的 code，缺失时为 undefined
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

describe('T1139 validation', () => {
  describe('isEmpty', () => {
    it('isEmpty 对 null/undefined/空串/空数组/空对象返回 true', async () => {
      // 锁定：五种「空」的判定口径
      expect(isEmpty(null)).toBe(true)
      expect(isEmpty(undefined)).toBe(true)
      expect(isEmpty('')).toBe(true)
      expect(isEmpty('   ')).toBe(true)
      expect(isEmpty([])).toBe(true)
      expect(isEmpty({})).toBe(true)
    })

    it('isEmpty 对 0 / false / NaN 返回 false（不做「假值即空」的判断）', async () => {
      // 锁定：只判 null/undefined/空容器，数值 0 与布尔 false 都算「有值」
      expect(isEmpty(0)).toBe(false)
      expect(isEmpty(false)).toBe(false)
      expect(isEmpty(NaN)).toBe(false)
      expect(isEmpty({ a: 1 })).toBe(false)
      expect(isEmpty([1])).toBe(false)
    })

    it('isEmpty 对 Date 这类「无可枚举自有键」的对象返回 true（怪癖）', async () => {
      // 锁定：怪癖 —— object 分支用 Object.keys(value).length === 0 判断，
      //       new Date() 没有自有可枚举属性 → 被判成「空」
      expect(isEmpty(new Date())).toBe(true)
    })
  })

  describe('isValidEmail / isValidUrl', () => {
    it('isValidEmail 判定标准邮箱为 true，且会先 trim', async () => {
      // 锁定：宽松版只做正则匹配，trim 后再测
      expect(isValidEmail('user@example.com')).toBe(true)
      expect(isValidEmail('  user@example.com  ')).toBe(true)
      expect(isValidEmail('invalid-email')).toBe(false)
      expect(isValidEmail('a@b.c')).toBe(true)
    })

    it('isValidUrl 只接受 http/https 且大小写不敏感', async () => {
      // 锁定：URL_REGEX = /^https?:\/\/.+/i，ftp 之类一律 false
      expect(isValidUrl('https://example.com')).toBe(true)
      expect(isValidUrl('http://a.bc')).toBe(true)
      expect(isValidUrl('HTTPS://A.BC')).toBe(true)
      expect(isValidUrl('ftp://a.bc')).toBe(false)
      expect(isValidUrl('not-a-url')).toBe(false)
    })

    it('isValidEmail / isValidUrl 对非字符串入参返回 false', async () => {
      // 锁定：宽松版内部做了 typeof 检查，null 不会炸
      expect(isValidEmail(null as unknown as string)).toBe(false)
      expect(isValidUrl(null as unknown as string)).toBe(false)
      expect(isValidEmail(undefined as unknown as string)).toBe(false)
    })
  })

  describe('validateEmail', () => {
    it('validateEmail 空值返回 REQUIRED，自定义 message 可覆盖', async () => {
      // 锁定：空值分支的文案可被 config.message 覆盖
      expect(validateEmail('')).toMatchObject({
        valid: false,
        message: '邮箱不能为空',
        code: 'REQUIRED',
      })
      expect(validateEmail('   ')).toMatchObject({ code: 'REQUIRED' })
      expect(validateEmail('', { message: '请填写邮箱' })).toMatchObject({
        message: '请填写邮箱',
        code: 'REQUIRED',
      })
    })

    it('validateEmail 的 allowEmpty 让空值直接通过（且不返回 message/code）', async () => {
      // 锁定：allowEmpty 命中后直接 return createResult(true)，结果对象只有 valid 键
      const result = validateEmail('', { allowEmpty: true })
      expect(result.valid).toBe(true)
      expect(Object.keys(result)).toEqual(['valid'])
    })

    it('validateEmail 的 minLength/maxLength 分支**不读** config.message（怪癖）', async () => {
      // 锁定：长度分支用的是硬编码中文文案，config.message 被忽略
      expect(validateEmail('a@b.co', { minLength: 100, message: '我的文案' })).toMatchObject({
        message: '邮箱长度不能少于 100 个字符',
        code: 'TOO_SHORT',
      })
      expect(validateEmail('a@b.co', { maxLength: 3, message: '我的文案' })).toMatchObject({
        message: '邮箱长度不能超过 3 个字符',
        code: 'TOO_LONG',
      })
    })

    it('validateEmail 格式错误返回 INVALID_FORMAT 且 config.message 生效', async () => {
      // 锁定：格式分支读 config.message
      expect(validateEmail('invalid')).toMatchObject({
        message: '邮箱格式不正确',
        code: 'INVALID_FORMAT',
      })
      expect(validateEmail('invalid', { message: '邮箱不对' })).toMatchObject({
        message: '邮箱不对',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateEmail 的 custom 回调收到的是**去空格后**的值', async () => {
      // 锁定：custom(value) 传的是 trim 后的字符串
      const seen: string[] = []
      validateEmail('  a@b.co  ', {
        custom: value => {
          seen.push(value)
          return true
        },
      })
      expect(seen).toEqual(['a@b.co'])
    })

    it('validateEmail 的 custom 失败返回 CUSTOM，默认文案为「自定义验证失败」', async () => {
      // 锁定：custom 分支的默认文案
      expect(validateEmail('a@b.co', { custom: () => false })).toMatchObject({
        message: '自定义验证失败',
        code: 'CUSTOM',
      })
      expect(validateEmail('a@b.co', { custom: () => false, message: '自定义' })).toMatchObject({
        message: '自定义',
        code: 'CUSTOM',
      })
    })
  })

  describe('validateUrl', () => {
    it('validateUrl 空值返回 REQUIRED，非 http(s) 返回 INVALID_FORMAT', async () => {
      // 锁定：基础分支
      expect(validateUrl('')).toMatchObject({
        message: 'URL 不能为空',
        code: 'REQUIRED',
      })
      expect(validateUrl('ftp://a.com')).toMatchObject({
        message: 'URL 格式不正确',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateUrl 的 strict 模式要求「带点的域名」，宽松模式不要求', async () => {
      // 锁定：URL_STRICT_REGEX 要求 host 含点；宽松版只要 http(s):// 后面有东西
      expect(validateUrl('https://localhost').valid).toBe(true)
      expect(validateUrl('https://localhost', { strict: true })).toMatchObject({
        valid: false,
        code: 'INVALID_FORMAT',
      })
      expect(validateUrl('https://example.com', { strict: true }).valid).toBe(true)
      expect(validateUrl('https://www.example.com', { strict: true }).valid).toBe(true)
    })

    it('validateUrl **不读** minLength/maxLength/pattern（怪癖：配置被静默忽略）', async () => {
      // 锁定：URL 分支只用了 strict 与 message，其余 ValidationRuleConfig 字段无效
      expect(validateUrl('https://a.com', { minLength: 100 })).toEqual({ valid: true })
      expect(validateUrl('https://a.com', { maxLength: 1 })).toEqual({ valid: true })
      expect(validateUrl('https://a.com', { pattern: /^zzz$/ })).toEqual({ valid: true })
    })

    it('validateUrl 的 allowEmpty 让空值通过', async () => {
      // 锁定：与 validateEmail 同构
      expect(validateUrl('', { allowEmpty: true })).toEqual({ valid: true })
    })
  })

  describe('validateString', () => {
    it('validateString 空值返回 REQUIRED，allowEmpty 可放行', async () => {
      // 锁定：基础分支
      expect(validateString('  ')).toMatchObject({
        message: '值不能为空',
        code: 'REQUIRED',
      })
      expect(validateString('', { allowEmpty: true })).toEqual({ valid: true })
    })

    it('validateString 的长度按 **trim 后**的字符串计算', async () => {
      // 锁定：先 trim 再判长度，所以 '  ab  ' 满足 minLength 2
      expect(validateString('  ab  ', { minLength: 2 }).valid).toBe(true)
      expect(validateString('  a  ', { minLength: 2 })).toMatchObject({
        message: '长度不能少于 2 个字符',
        code: 'TOO_SHORT',
      })
      expect(validateString('  abcd  ', { maxLength: 3 })).toMatchObject({
        message: '长度不能超过 3 个字符',
        code: 'TOO_LONG',
      })
    })

    it('validateString 的 pattern 作用在 trim 后的值上', async () => {
      // 锁定：pattern.test(trimmed)
      expect(validateString('  abc  ', { pattern: /^abc$/ }).valid).toBe(true)
      expect(validateString('  abc  ', { pattern: /^zzz$/ })).toMatchObject({
        message: '格式不正确',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateString 的 custom 失败返回 CUSTOM 且默认文案为「验证失败」', async () => {
      // 锁定：与 validateEmail 的默认文案不同（这里是「验证失败」）
      expect(validateString('abc', { custom: () => false })).toMatchObject({
        message: '验证失败',
        code: 'CUSTOM',
      })
      expect(validateString('abc', { custom: () => false, message: '我的文案' })).toMatchObject({
        message: '我的文案',
        code: 'CUSTOM',
      })
    })

    it('validateString 的 custom 回调收到的是 trim 后的值', async () => {
      // 锁定：custom(trimmed)
      const seen: string[] = []
      validateString(' abc ', {
        custom: value => {
          seen.push(value)
          return true
        },
      })
      expect(seen).toEqual(['abc'])
    })
  })

  describe('validateNumber', () => {
    it('validateNumber 用 parseFloat 解析字符串：\'12abc\' 被当成 12 且判定通过（怪癖）', async () => {
      // 锁定：怪癖 —— parseFloat('12abc') === 12，isNaN 为 false → 通过
      expect(validateNumber('12abc')).toEqual({ valid: true })
      expect(validateNumber('12abc', { min: 13 })).toMatchObject({
        message: '不能小于 13',
        code: 'INVALID_RANGE',
      })
    })

    it('validateNumber 的 parseFloat 也接受前后空格与科学计数法', async () => {
      // 锁定：parseFloat 会跳过前导空白、认识 1e3
      expect(validateNumber('  7  ')).toEqual({ valid: true })
      expect(validateNumber('1e3')).toEqual({ valid: true })
      expect(validateNumber('0x10')).toEqual({ valid: true })
    })

    it('validateNumber 非数字返回 INVALID_TYPE，且这是唯一读 config.message 的分支', async () => {
      // 锁定：message 只在 INVALID_TYPE 分支被使用
      expect(validateNumber('abc')).toMatchObject({
        message: '必须是有效的数字',
        code: 'INVALID_TYPE',
      })
      expect(validateNumber('abc', { message: '我的文案' })).toMatchObject({
        message: '我的文案',
        code: 'INVALID_TYPE',
      })
      expect(validateNumber(NaN)).toMatchObject({ code: 'INVALID_TYPE' })
      expect(validateNumber('')).toMatchObject({ code: 'INVALID_TYPE' })
    })

    it('validateNumber 的 integer/positive/min/max 分支忽略 config.message（怪癖）', async () => {
      // 锁定：这四个分支的文案是硬编码的，config.message 一律不生效
      expect(validateNumber(12.5, { integer: true, message: '我的文案' })).toMatchObject({
        message: '必须是整数',
        code: 'INVALID_FORMAT',
      })
      expect(validateNumber(0, { positive: true, message: '我的文案' })).toMatchObject({
        message: '必须是正数',
        code: 'INVALID_RANGE',
      })
      expect(validateNumber(1, { min: 5, message: '我的文案' })).toMatchObject({
        message: '不能小于 5',
        code: 'INVALID_RANGE',
      })
      expect(validateNumber(9, { max: 5, message: '我的文案' })).toMatchObject({
        message: '不能大于 5',
        code: 'INVALID_RANGE',
      })
    })

    it('validateNumber 的边界值含端点（min/max 相等时通过）', async () => {
      // 锁定：比较用的是 < 和 >，不是 <=
      expect(validateNumber(10, { min: 10, max: 10 }).valid).toBe(true)
      expect(validateNumber(Infinity).valid).toBe(true)
      expect(validateNumber('3.14', { integer: true })).toMatchObject({ code: 'INVALID_FORMAT' })
    })
  })

  describe('validateChinaMobile', () => {
    it('validateChinaMobile 会去掉空格/连字符并剥离 +86 前缀，formatted 是清洗后的号', async () => {
      // 锁定：先 replace(/[\s-]/g,'')，再 replace(/^(?:\+?86)/,'')
      expect(validateChinaMobile('138 0013 8000')).toMatchObject({
        valid: true,
        formatted: '13800138000',
      })
      expect(validateChinaMobile('138-0013-8000')).toMatchObject({
        valid: true,
        formatted: '13800138000',
      })
      expect(validateChinaMobile('+86 138-0013-8000')).toMatchObject({
        valid: true,
        formatted: '13800138000',
      })
      expect(validateChinaMobile('8613800138000')).toMatchObject({
        valid: true,
        formatted: '13800138000',
      })
    })

    it('validateChinaMobile 空值返回 REQUIRED，长度不对返回 INVALID_FORMAT', async () => {
      // 锁定：基础分支
      expect(validateChinaMobile('')).toMatchObject({
        message: '手机号不能为空',
        code: 'REQUIRED',
      })
      expect(validateChinaMobile('12345')).toMatchObject({
        message: '手机号格式不正确，请输入11位有效手机号',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaMobile('138001380001')).toMatchObject({
        code: 'INVALID_FORMAT',
      })
    })

    it('validateChinaMobile 的 strict 模式按 3 位号段白名单判定', async () => {
      // 锁定：validPrefixes 是 2024 年号段白名单
      expect(validateChinaMobile('13900138000', { strict: true }).valid).toBe(true)
      expect(validateChinaMobile('19900138000', { strict: true }).valid).toBe(true)
      expect(validateChinaMobile('16600138000', { strict: true }).valid).toBe(true)
      expect(validateChinaMobile('17000138000', { strict: true }).valid).toBe(true)
      expect(validateChinaMobile('16000138000', { strict: true })).toMatchObject({
        message: '无效的手机号段',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaMobile('16500138000', { strict: true })).toMatchObject({
        message: '无效的手机号段',
      })
    })

    it('validateChinaMobile 的 strict 分支忽略 config.message（硬编码「无效的手机号段」）', async () => {
      // 锁定：号段失败分支不读 config.message
      expect(validateChinaMobile('16000138000', { strict: true, message: '我的文案' })).toMatchObject(
        { message: '无效的手机号段' }
      )
    })
  })

  describe('validateChinaIdCard', () => {
    it('validateChinaIdCard 校验 GB11643 加权校验码', async () => {
      // 锁定：末位校验码按权重 [7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2] 校验
      expect(validateChinaIdCard('110105199003072936')).toMatchObject({
        valid: true,
        formatted: '110105199003072936',
      })
      expect(validateChinaIdCard('11010519900307293X')).toMatchObject({
        message: '身份证号校验码不正确',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateChinaIdCard 会把末位小写 x 提升为大写再校验', async () => {
      // 锁定：value = idCard?.trim().toUpperCase()
      expect(validateChinaIdCard('11010519900307293x')).toMatchObject({
        message: '身份证号校验码不正确',
      })
    })

    it('validateChinaIdCard 空值/长度不对返回对应错误码', async () => {
      // 锁定：基础分支
      expect(validateChinaIdCard('')).toMatchObject({
        message: '身份证号不能为空',
        code: 'REQUIRED',
      })
      expect(validateChinaIdCard('1101051990030729')).toMatchObject({
        message: '身份证号格式不正确，请输入18位有效身份证号',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateChinaIdCard 的 strict 模式额外校验出生日期是否真实存在', async () => {
      // 锁定：1990-02-30 在 Date 里会滚到 3-02 → 严格模式判「出生日期无效」
      expect(validateChinaIdCard('110105199002301231', { strict: true })).toMatchObject({
        message: '身份证号中的出生日期无效',
        code: 'INVALID_FORMAT',
      })
      // 非严格模式不查日期，校验码对就放行
      expect(validateChinaIdCard('110105199002301231').valid).toBe(true)
    })

    it('validateChinaIdCard 的 strict 模式还校验年龄在 0~150 岁之间', async () => {
      // 锁定：age = 当前年份 - 出生年，<0 或 >150 都判「不合理」
      expect(validateChinaIdCard('110105203012301234', { strict: true })).toMatchObject({
        message: '身份证号中的出生日期不合理',
        code: 'INVALID_FORMAT',
      })
      // 1800 年出生在**正则**阶段就被挡（只接受 19xx/20xx），报的是格式错
      expect(validateChinaIdCard('110105180012301231', { strict: true })).toMatchObject({
        message: '身份证号格式不正确，请输入18位有效身份证号',
      })
    })
  })

  describe('validateChinaPostalCode', () => {
    it('validateChinaPostalCode 要求 6 位数字且首位非 0', async () => {
      // 锁定：正则 /^[1-9]\d{5}$/
      expect(validateChinaPostalCode('100000')).toEqual({ valid: true })
      expect(validateChinaPostalCode('012345')).toMatchObject({
        message: '邮政编码格式不正确，请输入6位数字',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaPostalCode('10000')).toMatchObject({ code: 'INVALID_FORMAT' })
      expect(validateChinaPostalCode('')).toMatchObject({
        message: '邮政编码不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateChinaBankCard', () => {
    it('validateChinaBankCard 通过 Luhn 校验并返回去空格后的卡号', async () => {
      // 锁定：只去空格（不处理连字符），Luhn 通过后 formatted 是清洗结果
      expect(validateChinaBankCard('4242424242424242')).toMatchObject({
        valid: true,
        formatted: '4242424242424242',
      })
      expect(validateChinaBankCard(' 4242 4242 4242 4242 ')).toMatchObject({
        valid: true,
        formatted: '4242424242424242',
      })
    })

    it('validateChinaBankCard 的格式错误与 Luhn 失败是两条不同文案', async () => {
      // 锁定：格式正则挂 → 「格式不正确」；Luhn 挂 → 「校验失败」
      expect(validateChinaBankCard('424242424242424')).toMatchObject({
        message: '银行卡号格式不正确，请输入16-19位数字',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaBankCard('4242424242424243')).toMatchObject({
        message: '银行卡号校验失败',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaBankCard('6222020200000000')).toMatchObject({
        message: '银行卡号校验失败',
      })
      expect(validateChinaBankCard('')).toMatchObject({
        message: '银行卡号不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateChineseName', () => {
    it('validateChineseName 要求 2~20 个中文字符（可含间隔号）', async () => {
      // 锁定：默认长度区间 2-20；正则为 /^[一-龥·]{2,20}$/
      expect(validateChineseName('张三')).toEqual({ valid: true })
      expect(validateChineseName('张·三')).toEqual({ valid: true })
      expect(validateChineseName('张')).toMatchObject({
        message: '姓名长度应为 2-20 个字符',
        code: 'INVALID_LENGTH',
      })
      expect(validateChineseName('张'.repeat(21))).toMatchObject({ code: 'INVALID_LENGTH' })
      expect(validateChineseName('Zhang')).toMatchObject({
        message: '姓名只能包含中文和间隔号（·）',
        code: 'INVALID_FORMAT',
      })
    })

    it('validateChineseName 的 minLength/maxLength 可自定义，文案里回显区间', async () => {
      // 锁定：文案是 `姓名长度应为 ${min}-${max} 个字符`
      expect(validateChineseName('张三', { minLength: 5 })).toMatchObject({
        message: '姓名长度应为 5-20 个字符',
        code: 'INVALID_LENGTH',
      })
      expect(validateChineseName('张三', { maxLength: 1 })).toMatchObject({
        message: '姓名长度应为 2-1 个字符',
        code: 'INVALID_LENGTH',
      })
      expect(validateChineseName('')).toMatchObject({
        message: '姓名不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateChinaSocialCreditCode', () => {
    it('validateChinaSocialCreditCode 校验 31 进制校验码并返回大写结果', async () => {
      // 锁定：weights [1,3,9,27,19,26,16,17,20,29,25,13,8,24,10,30,28]，
      //       checkCode = chars[(31 - sum%31) % 31]
      expect(validateChinaSocialCreditCode('91310000MA1FL7DQ35')).toMatchObject({
        valid: true,
        formatted: '91310000MA1FL7DQ35',
      })
      expect(validateChinaSocialCreditCode('91310000ma1fl7dq35')).toMatchObject({
        valid: true,
        formatted: '91310000MA1FL7DQ35',
      })
    })

    it('validateChinaSocialCreditCode 对错误校验码与非法字符分别报错', async () => {
      // 锁定：格式正则先挡（含 I/O/S/V 等易混字符不在字符集里），再校验校验码
      expect(validateChinaSocialCreditCode('91310000MA1FL7DQ3X')).toMatchObject({
        message: '统一社会信用代码校验码不正确',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaSocialCreditCode('91310000MA1FL7DQ3I')).toMatchObject({
        message: '统一社会信用代码格式不正确',
        code: 'INVALID_FORMAT',
      })
      expect(validateChinaSocialCreditCode('91310000')).toMatchObject({
        message: '统一社会信用代码格式不正确',
      })
      expect(validateChinaSocialCreditCode('')).toMatchObject({
        message: '统一社会信用代码不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateIPv4 / validateIPv6', () => {
    it('validateIPv4 校验 0~255 四段且允许前导零（怪癖）', async () => {
      // 锁定：正则里 [01]?\d\d? 允许 '001' 这种前导零
      expect(validateIPv4('192.168.1.1')).toEqual({ valid: true })
      expect(validateIPv4('0.0.0.0')).toEqual({ valid: true })
      expect(validateIPv4('255.255.255.255')).toEqual({ valid: true })
      expect(validateIPv4('192.168.001.001')).toEqual({ valid: true })
      expect(validateIPv4('256.1.1.1')).toMatchObject({
        message: 'IPv4 地址格式不正确',
        code: 'INVALID_FORMAT',
      })
      expect(validateIPv4('1.2.3')).toMatchObject({ code: 'INVALID_FORMAT' })
      expect(validateIPv4('')).toMatchObject({
        message: 'IP 地址不能为空',
        code: 'REQUIRED',
      })
    })

    it('validateIPv6 支持 :: 缩写与完整 8 组写法', async () => {
      // 锁定：正则含多种 :: 组合形式
      expect(validateIPv6('::')).toEqual({ valid: true })
      expect(validateIPv6('::1')).toEqual({ valid: true })
      expect(validateIPv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toEqual({ valid: true })
      expect(validateIPv6('gggg::1')).toMatchObject({
        message: 'IPv6 地址格式不正确',
        code: 'INVALID_FORMAT',
      })
      expect(validateIPv6('')).toMatchObject({
        message: 'IP 地址不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateUsername', () => {
    it('validateUsername 要求字母开头、4~20 位字母数字下划线', async () => {
      // 锁定：正则 /^[a-zA-Z][a-zA-Z0-9_]{3,19}$/
      expect(validateUsername('john_doe')).toEqual({ valid: true })
      expect(validateUsername('a'.repeat(20))).toEqual({ valid: true })
      expect(validateUsername('abc')).toMatchObject({
        message: '用户名必须以字母开头，只能包含字母、数字和下划线，长度4-20位',
        code: 'INVALID_FORMAT',
      })
      expect(validateUsername('1abc')).toMatchObject({ code: 'INVALID_FORMAT' })
      expect(validateUsername('ab-cd')).toMatchObject({ code: 'INVALID_FORMAT' })
      expect(validateUsername('')).toMatchObject({
        message: '用户名不能为空',
        code: 'REQUIRED',
      })
    })

    it('validateUsername 对 null/undefined/非字符串输入返回 REQUIRED 而不抛错', async () => {
      // Bugfix: defensive null-safety — JS callers bypassing TS types must not crash on .trim()
      expect(validateUsername(null)).toMatchObject({ message: '用户名不能为空', code: 'REQUIRED' })
      expect(validateUsername(undefined)).toMatchObject({ code: 'REQUIRED' })
      expect(validateUsername(123 as unknown as string)).toMatchObject({ code: 'REQUIRED' })
      expect(validateUsername('   ')).toMatchObject({ code: 'REQUIRED' })
      expect(validateUsername(null, null)).toMatchObject({ code: 'REQUIRED' })
      expect(() => validateUsername(null)).not.toThrow()
    })

    it('validateUsername 的保留名比较会先 toLowerCase（怪癖：只对值转小写）', async () => {
      // 锁定：config.reservedNames?.includes(value.toLowerCase())
      //       → 保留名列表里写 'admin' 能拦下 'Admin'；
      //       但列表里写 'Admin' 则拦不住 'Admin'（列表项没转小写）
      expect(validateUsername('Admin', { reservedNames: ['admin'] })).toMatchObject({
        message: '该用户名已被保留',
        code: 'CUSTOM',
      })
      expect(validateUsername('Admin', { reservedNames: ['Admin'] }).valid).toBe(true)
    })
  })

  describe('validatePassword', () => {
    it('validatePassword 的长度门槛是写死的 6~128（config.minLength/maxLength 被忽略）', async () => {
      // 锁定：怪癖 —— 只有 message/requireStrong/requireSpecial 被读，
      //       ValidationRuleConfig 的 minLength/maxLength 在密码分支完全不生效
      expect(validatePassword('abcde')).toMatchObject({
        message: '密码长度不能少于6位',
        code: 'TOO_SHORT',
      })
      expect(validatePassword('abcdef', { minLength: 20 }).valid).toBe(true)
      expect(validatePassword('a'.repeat(128)).valid).toBe(true)
      expect(validatePassword('a'.repeat(129))).toMatchObject({
        message: '密码长度不能超过128位',
        code: 'TOO_LONG',
      })
    })

    it('validatePassword 算出了 strength 却**不返回**（返回值里没有 strength 字段）', async () => {
      // 锁定：怪癖 —— 内部用 PASSWORD_STRONG/MEDIUM 正则算 strength，
      //       但成功分支走 createSuccessResult()，结果里只有 { valid: true }，
      //       formatted/strength 从未暴露给调用方
      const strong = validatePassword('Abc12345!')
      expect(strong).toEqual({ valid: true })
      expect(Object.keys(strong)).toEqual(['valid'])
      expect((strong as { strength?: string }).strength).toBeUndefined()
    })

    it('validatePassword 的 requireStrong 对弱/中密码返回 INVALID_FORMAT', async () => {
      // 锁定：requireStrong 只认 strong（大小写+数字+特殊字符且 ≥8 位）
      expect(validatePassword('Abc12345!', { requireStrong: true }).valid).toBe(true)
      expect(validatePassword('Abc12345', { requireStrong: true })).toMatchObject({
        message: '密码强度不足：至少8位，包含大小写字母、数字和特殊字符',
        code: 'INVALID_FORMAT',
      })
      expect(validatePassword('abcdefgh', { requireStrong: true })).toMatchObject({
        code: 'INVALID_FORMAT',
      })
    })

    it('validatePassword 的 requireSpecial **完全没有实现**（怪癖：纯空格密码即被判空）', async () => {
      // 锁定：源码里 requireSpecial 出现在类型定义中，但函数体从未引用它；
      //       另外 isEmpty 会把纯空白密码判成空 → 返回 REQUIRED
      expect(validatePassword('abcdefgh', { requireSpecial: true }).valid).toBe(true)
      expect(validatePassword('      ')).toMatchObject({
        message: '密码不能为空',
        code: 'REQUIRED',
      })
      expect(validatePassword('')).toMatchObject({
        message: '密码不能为空',
        code: 'REQUIRED',
      })
    })
  })

  describe('validateBatch / createValidationRule', () => {
    it('validateBatch 汇总 fields 与 errors，错误码沿用单条校验的 code', async () => {
      // 锁定：errors[].message 优先取单条结果的 message，缺失时回退 rule.message
      const result = validateBatch(
        { email: 'bad', phone: '13800138000' },
        {
          email: {
            name: 'email',
            message: '邮箱无效',
            validate: (value: unknown) => validateEmail(value as string),
          },
          phone: {
            name: 'phone',
            message: '手机号无效',
            validate: (value: unknown) => validateChinaMobile(value as string),
          },
        }
      )

      expect(result.valid).toBe(false)
      expect(result.errors).toEqual([
        { field: 'email', message: '邮箱格式不正确', code: 'INVALID_FORMAT' },
      ])
      expect(result.fields.email).toMatchObject({ valid: false })
      expect(result.fields.phone).toMatchObject({ valid: true })
    })

    it('validateBatch 在单条结果没有 message 时回退到 rule.message，且 code 为 undefined', async () => {
      // 锁定：`result.message ?? rule.message` 与 `code: result.code`
      const result = validateBatch(
        { x: 'v' },
        {
          x: {
            name: 'x',
            message: '兜底文案',
            validate: () => ({ valid: false }),
          },
        }
      )

      expect(result.valid).toBe(false)
      expect(result.errors[0].message).toBe('兜底文案')
      expect(result.errors[0].code).toBeUndefined()
    })

    it('validateBatch 全部通过时 valid 为 true 且 errors 为空数组', async () => {
      // 锁定：valid 由 errors.length === 0 决定
      const result = validateBatch(
        { email: 'a@b.com' },
        {
          email: {
            name: 'email',
            message: '邮箱无效',
            validate: (value: unknown) => validateEmail(value as string),
          },
        }
      )
      expect(result.valid).toBe(true)
      expect(result.errors).toEqual([])
      expect(result.fields.email).toEqual({ valid: true })
    })

    it('createValidationRule 原样封装 name/validate/message 三个字段', async () => {
      // 锁定：不注入 required 等额外字段
      const validate = (): { valid: boolean } => ({ valid: true })
      const rule = createValidationRule('my-rule', validate, '我的消息')
      expect(rule).toEqual({ name: 'my-rule', validate, message: '我的消息' })
      expect(Object.keys(rule)).toEqual(['name', 'validate', 'message'])
    })
  })
})
