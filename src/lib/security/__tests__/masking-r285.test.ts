/**
 * R285-A 回归测试 —— src/lib/security/masking.ts 四处脱敏失效/信息泄露修复
 *
 * 覆盖：
 *  - 缺陷 1 maskIdCard 位数错 + 泄露出生日期
 *  - 缺陷 2 maskPhone 非 11 位放行
 *  - 缺陷 3 maskAddress 只匹配第一个市区县
 *  - 缺陷 4 maskEmail 单字符用户名无掩码
 *  - 其余 mask* 行为不变 + autoMask / maskObject / deepMask 回归
 */

import { describe, it, expect } from 'vitest'
import { DataMaskingService } from '../masking'

describe('R285-A masking 缺陷修复回归', () => {
  const svc = new DataMaskingService()

  // ---------------------------------------------------------------- 缺陷 1
  describe('缺陷 1 —— maskIdCard 输出长度错误且泄露出生日期', () => {
    it('18 位身份证：前 3 + 11 个掩码 + 后 4，总长 18', () => {
      const masked = svc.maskIdCard('110101199001011234')
      expect(masked).toBe('110***********1234')
      expect(masked.length).toBe(18)
      expect(masked.slice(0, 3)).toBe('110')
      expect(masked.slice(-4)).toBe('1234')
      expect(masked.slice(3, 14)).toBe('***********')
    })

    it('18 位身份证：输出中不含输入中间 14 位原文片段', () => {
      const source = '110101199001011234'
      const masked = svc.maskIdCard(source)
      expect(masked).not.toContain(source.slice(3, 17))
      expect(masked).not.toContain('19900101')
      expect(masked).not.toContain('110101')
    })

    it('15 位身份证：前 3 + 8 个掩码 + 后 4，总长 15', () => {
      const masked = svc.maskIdCard('110101199001011')
      expect(masked).toBe('110********1011')
      expect(masked.length).toBe(15)
      expect(masked.slice(3, 11)).toBe('********')
      expect(masked).not.toContain('19900101')
    })

    it('非 18/15 位长度按兜底原样返回', () => {
      expect(svc.maskIdCard('1234567890123456')).toBe('1234567890123456')
      expect(svc.maskIdCard('12345678901234567')).toBe('12345678901234567')
      expect(svc.maskIdCard('12345678')).toBe('12345678')
    })

    it('过短 / 空值原样返回', () => {
      expect(svc.maskIdCard('')).toBe('')
      expect(svc.maskIdCard('1234567')).toBe('1234567')
    })
  })

  // ---------------------------------------------------------------- 缺陷 2
  describe('缺陷 2 —— maskPhone 对非 11 位号码完全放行', () => {
    it('13 位手机号被脱敏且中间 6 位不泄露', () => {
      const masked = svc.maskPhone('1381234567890')
      expect(masked).toBe('138******7890')
      expect(masked.length).toBe(13)
      expect(masked).not.toContain('123456')
    })

    it('14 位手机号被脱敏且总长不变', () => {
      const masked = svc.maskPhone('13812345678901')
      expect(masked).toBe('138*******8901')
      expect(masked.length).toBe(14)
      expect(masked).not.toContain('123456')
    })

    it('10 位号码被脱敏而非原样返回', () => {
      const masked = svc.maskPhone('1381234567')
      expect(masked).toBe('138***4567')
      expect(masked.length).toBe(10)
      expect(masked).toContain('*')
    })

    it('7 位号码按边界规则脱敏（掩码位数为 0）', () => {
      const masked = svc.maskPhone('1381234')
      expect(masked).toBe('1381234')
      expect(masked.length).toBe(7)
    })

    it('标准 11 位手机号行为不变', () => {
      expect(svc.maskPhone('13812345678')).toBe('138****5678')
    })

    it('含非数字字符的号码放行', () => {
      expect(svc.maskPhone('13812345678a')).toBe('13812345678a')
      expect(svc.maskPhone('138-1234-5678')).toBe('138-1234-5678')
    })

    it('长度 < 7 放行', () => {
      expect(svc.maskPhone('123456')).toBe('123456')
      expect(svc.maskPhone('')).toBe('')
    })
  })

  // ---------------------------------------------------------------- 缺陷 3
  describe('缺陷 3 —— maskAddress 只匹配第一个市区县', () => {
    it('三级地址保留省市区', () => {
      expect(svc.maskAddress('北京市朝阳区望京街道')).toBe('北京市朝阳区***')
    })

    it('四级地址最多保留 3 级标记', () => {
      const masked = svc.maskAddress('浙江省杭州市西湖区文一西路')
      expect(masked.startsWith('浙江省杭州市西湖区')).toBe(true)
      expect(masked).not.toContain('文一西路')
      expect(masked.endsWith('***')).toBe(true)
    })

    it('只有一级标记时按实际级数保留', () => {
      expect(svc.maskAddress('浙江省')).toBe('浙江省***')
    })

    it('无行政标记时保留前 6 字符兜底', () => {
      expect(svc.maskAddress('某某某某某某某某某某某某')).toBe('某某某某某某***')
    })

    it('过短地址原样返回', () => {
      expect(svc.maskAddress('abc')).toBe('abc')
      expect(svc.maskAddress('')).toBe('')
    })
  })

  // ---------------------------------------------------------------- 缺陷 4
  describe('缺陷 4 —— maskEmail 单字符用户名无掩码', () => {
    it('单字符用户名整段掩码', () => {
      expect(svc.maskEmail('a@b.com')).toBe('*@b.com')
    })

    it('双字符用户名保留首字符 + 1 掩码', () => {
      expect(svc.maskEmail('ab@b.com')).toBe('a*@b.com')
    })

    it('长用户名保留首字符 + 3 掩码（与既有行为一致）', () => {
      expect(svc.maskEmail('example@domain.com')).toBe('e***@domain.com')
      expect(svc.maskEmail('abcd@b.com')).toBe('a***@b.com')
    })

    it('域名不脱敏', () => {
      expect(svc.maskEmail('a@b.com')).toContain('@b.com')
    })

    it('无 @ 的值原样返回', () => {
      expect(svc.maskEmail('notanemail')).toBe('notanemail')
      expect(svc.maskEmail('')).toBe('')
    })

    it('用户名部分为空时原样返回', () => {
      expect(svc.maskEmail('@b.com')).toBe('@b.com')
    })
  })

  // ------------------------------------------------------- 其他行为保持不变
  describe('其他脱敏行为保持不变', () => {
    it('maskBankCard 保留后 4 位', () => {
      const masked = svc.maskBankCard('6222021234567890123')
      expect(masked.endsWith('0123')).toBe(true)
      expect(masked.replace(/\*/g, '')).toBe('0123')
      expect(masked.length).toBe(19)
    })

    it('maskCreditCard 与 maskBankCard 一致', () => {
      expect(svc.maskCreditCard('4111111111111111')).toBe(svc.maskBankCard('4111111111111111'))
    })

    it('maskName 行为不变', () => {
      expect(svc.maskName('张三')).toBe('张*')
      expect(svc.maskName('王小明')).toBe('王*明')
      expect(svc.maskName('A')).toBe('A')
      expect(svc.maskName('')).toBe('')
    })

    it('maskPassword 行为不变', () => {
      expect(svc.maskPassword('MyP@ssw0rd')).toBe('********')
    })

    it('maskApiKey 行为不变', () => {
      const masked = svc.maskApiKey('sk-1234567890abcdef')
      expect(masked.startsWith('sk-123')).toBe(true)
      expect(masked.endsWith('cdef')).toBe(true)
      expect(masked).toContain('****')
      expect(svc.maskApiKey('short')).toBe('********')
    })
  })

  // -------------------------------------------------------------- 分派/回归
  describe('autoMask / maskObject / deepMask / 规则回归', () => {
    it('autoMask 自动识别分派不变', () => {
      expect(svc.autoMask('13812345678')).toBe('138****5678')
      expect(svc.autoMask('someone@example.com')).toBe('s***@example.com')
      expect(svc.autoMask('110101199001011234')).toBe('110***********1234')
      expect(svc.autoMask('6222021234567890123')).toContain('*')
      expect(svc.autoMask('hello')).toBe('hello')
      expect(svc.autoMask('')).toBe('')
    })

    it('autoMask 显式指定类型时走对应分支', () => {
      expect(svc.autoMask('13812345678', 'phone')).toBe('138****5678')
      expect(svc.autoMask('110101199001011234', 'idCard')).toBe('110***********1234')
      expect(svc.autoMask('北京市朝阳区望京街道', 'address')).toBe('北京市朝阳区***')
    })

    it('maskByType 未知类型返回原值', () => {
      expect(svc.maskByType('abc' as never, 'unknown' as never)).toBe('abc')
    })

    it('maskObject 对非字符串字段不脱敏', () => {
      const masked = svc.maskObject(
        { phone: '13812345678', age: 30, nothing: null, obj: { a: 1 } },
        { phone: 'phone', age: 'phone', nothing: 'phone', obj: 'phone' }
      )
      expect(masked.phone).toBe('138****5678')
      expect(masked.age).toBe(30)
      expect(masked.nothing).toBeNull()
      expect(masked.obj).toEqual({ a: 1 })
    })

    it('deepMask 递归嵌套并透传原始值', () => {
      const result = svc.deepMask(
        { user: { phone: '13812345678' }, list: [{ email: 'x@y.com' }], n: 42, nil: null },
        { phone: 'phone', email: 'email' }
      ) as any
      expect(result.user.phone).toBe('138****5678')
      expect(result.list[0].email).toBe('*@y.com')
      expect(result.n).toBe(42)
      expect(result.nil).toBeNull()
    })

    it('getMaskingRules 的示例与新行为一致', () => {
      const rules = svc.getMaskingRules()
      expect(rules.phone.example).toBe(svc.maskPhone('13812345678'))
      expect(rules.email.example).toBe(svc.maskEmail('example@domain.com'))
      expect(rules.idCard.example).toBe(svc.maskIdCard('110101199001011234'))
      expect(rules.address.example).toBe(svc.maskAddress('北京市朝阳区望京街道'))
      // 规则表里的 bankCard 示例是 16 位卡号口径（R285-A 未改动该行为）
      expect(rules.bankCard.example).toBe(svc.maskBankCard('6222021234561234'))
      expect(rules.password.example).toBe(svc.maskPassword('x'))
    })

    it('isMasked 判定不变', () => {
      expect(svc.isMasked('138****5678')).toBe(true)
      expect(svc.isMasked('13812345678')).toBe(false)
    })
  })
})
