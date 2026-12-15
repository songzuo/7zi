// T896 — src/lib/utils/validation.ts 直测（R169-B）。只锁现状。
import { describe,it,expect } from 'vitest'
import {
  isEmpty,isValidEmail,isValidUrl,validateEmail,validateUrl,validateString,validateNumber,
  validateChinaMobile,validateChinaIdCard,validateChinaPostalCode,validateChinaBankCard,
  validateChineseName,validateChinaSocialCreditCode,validateIPv4,validateIPv6,
  validateUsername,validatePassword,validateBatch,createValidationRule,
} from '../validation'

describe('isEmpty',()=>{
  it('null/undefined/blank/[]/{} true',()=>{
    const trues:[unknown,string][]=[[null,'null'],[undefined,'u'],['',''],['   ','sp'],[[],'[]'],[{},'{}']]
    for(const [v] of trues) expect(isEmpty(v)).toBe(true)
  })
  it('0/false/NaN/非空为 false',()=>{
    // 怪癖点锁定: 数字0和false走兜底分支返回false, 不是空
    expect(isEmpty(0)).toBe(false); expect(isEmpty(false)).toBe(false)
    expect(isEmpty('a')).toBe(false); expect(isEmpty([0])).toBe(false); expect(isEmpty({a:1})).toBe(false)
  })
})
describe('isValidEmail/isValidUrl',()=>{
  it('valid email true, trim 先行',()=>{ expect(isValidEmail('  user@example.com ')).toBe(true) })
  it('invalid/空/nullish false',()=>{
    expect(isValidEmail('not-an-email')).toBe(false); expect(isValidEmail('')).toBe(false)
    expect(isValidEmail(undefined as unknown as string)).toBe(false)
    expect(isValidUrl('ftp://x.com')).toBe(false)
  })
  it('url http/https true',()=>{ expect(isValidUrl('http://a.bc')).toBe(true); expect(isValidUrl('HTTPS://A.BC')).toBe(true) })
})
describe('validateEmail',()=>{
  it('空 REQUIRED, allowEmpty 放行',()=>{
    expect(validateEmail('')).toMatchObject({valid:false,code:'REQUIRED'})
    expect(validateEmail('',{allowEmpty:true})).toEqual({valid:true})
  })
  it('格式错 INVALID_FORMAT, 自定义message优先',()=>{
    expect(validateEmail('bad')).toMatchObject({valid:false,code:'INVALID_FORMAT'})
    expect(validateEmail('bad',{message:'自定义'})).toMatchObject({message:'自定义'})
  })
  it('minLength/maxLength',()=>{
    expect(validateEmail('a@b.co',{minLength:20})).toMatchObject({code:'TOO_SHORT'})
    expect(validateEmail('a@b.co',{maxLength:3})).toMatchObject({code:'TOO_LONG'})
  })
  it('custom 失败 CUSTOM',()=>{ expect(validateEmail('a@b.co',{custom:()=>false})).toMatchObject({code:'CUSTOM'}) })
  it('正常通过仅valid字段(无message/code键)',()=>{
    const r=validateEmail('a@b.co'); expect(r).toEqual({valid:true}); expect('message' in r).toBe(false)
  })
})
describe('validateUrl',()=>{
  it('空/格式错',()=>{ expect(validateUrl('')).toMatchObject({code:'REQUIRED'}); expect(validateUrl('x')).toMatchObject({code:'INVALID_FORMAT'}) })
  it('strict 更严: ftp与无域名点失败(锁现状)',()=>{
    // URL_REGEX=/^https?:\/\/.+/i loose; strict 需 TLD。'https://example' 无点 → 宽松过/严格失败
    expect(validateUrl('https://example').valid).toBe(true)
    expect(validateUrl('https://example',{strict:true}).valid).toBe(false)
    expect(validateUrl('https://example.com/x?a=1',{strict:true}).valid).toBe(true)
  })
})
describe('validateString',()=>{
  it('空 REQUIRED, allowEmpty',()=>{ expect(validateString('  ')).toMatchObject({code:'REQUIRED'}); expect(validateString('',{allowEmpty:true}).valid).toBe(true) })
  it('长度与pattern与custom',()=>{
    expect(validateString('ab',{minLength:3}).code).toBe('TOO_SHORT')
    expect(validateString('abcd',{maxLength:3}).code).toBe('TOO_LONG')
    expect(validateString('abc',{pattern:/^\d+$/}).code).toBe('INVALID_FORMAT')
    expect(validateString('abc',{custom:()=>false}).code).toBe('CUSTOM')
  })
  it('trim后长度计算',()=>{ expect(validateString('  hi  ',{minLength:2}).valid).toBe(true) })
})
describe('validateNumber',()=>{
  it('非数字 INVALID_TYPE',()=>{ expect(validateNumber('abc')).toMatchObject({valid:false,code:'INVALID_TYPE'}); expect(validateNumber(NaN).valid).toBe(false) })
  it('integer/positive/min/max',()=>{
    expect(validateNumber(1.5,{integer:true}).code).toBe('INVALID_FORMAT')
    expect(validateNumber(0,{positive:true}).code).toBe('INVALID_RANGE')
    expect(validateNumber(5,{min:10}).code).toBe('INVALID_RANGE')
    expect(validateNumber(5,{max:3}).code).toBe('INVALID_RANGE')
    expect(validateNumber('42',{min:0,max:100,integer:true}).valid).toBe(true)
  })
  it('边界含端点: min/max相等通过',()=>{ expect(validateNumber(10,{min:10,max:10}).valid).toBe(true) })
})
describe('validateChinaMobile',()=>{
  it('正常+formatted去区号',()=>{
    expect(validateChinaMobile('13800138000')).toMatchObject({valid:true,formatted:'13800138000'})
    // 怪癖: 先 strip +86 再测正则(正则本身也含86可选), formatted 为无86号
    expect(validateChinaMobile('+8613800138000').formatted).toBe('13800138000')
    expect(validateChinaMobile('138 0013 8000').formatted).toBe('13800138000')
  })
  it('空 REQUIRED, 短号 INVALID_FORMAT',()=>{
    expect(validateChinaMobile('').code).toBe('REQUIRED'); expect(validateChinaMobile('12345').code).toBe('INVALID_FORMAT')
  })
  it('strict 号段: 139 通过, 168/142 等无效段拒绝',()=>{
    expect(validateChinaMobile('13900138000',{strict:true}).valid).toBe(true)
    expect(validateChinaMobile('16800138000',{strict:true}).valid).toBe(false)
    expect(validateChinaMobile('19900138000',{strict:true}).valid).toBe(true)
  })
})
describe('validateChinaIdCard',()=>{
  it('合法身份证(校验码按GB11643权重计算为6)',()=>{
    // 11010519900307293X 公开例在本实现校验码算法下为假(应为6)——锁定现状见报告
    expect(validateChinaIdCard('110105199003072936')).toMatchObject({valid:true,formatted:'110105199003072936'})
    expect(validateChinaIdCard('11010519900307293X').valid).toBe(false) // 怪癖锁定
  })
  it('校验码错(文档例X)/格式错/空',()=>{
    expect(validateChinaIdCard('11010519900307293X').valid).toBe(false)
    expect(validateChinaIdCard('110105199003072930').valid).toBe(false)
    expect(validateChinaIdCard('abc').valid).toBe(false)
    expect(validateChinaIdCard('').code).toBe('REQUIRED')
  })
  it('strict 出生日期月13由正则先挡',()=>{
    expect(validateChinaIdCard('11010519901307293X',{strict:true}).valid).toBe(false)
  })
})
describe('postal/bank/name/credit',()=>{
  it('postal 6位',()=>{ expect(validateChinaPostalCode('100000').valid).toBe(true); expect(validateChinaPostalCode('10000').valid).toBe(false); expect(validateChinaPostalCode('').code).toBe('REQUIRED') })
  it('bank Luhn: 4242424242424242 通过, 尾位改错失败',()=>{
    expect(validateChinaBankCard('4242424242424242')).toMatchObject({valid:true})
    expect(validateChinaBankCard('4242424242424241').valid).toBe(false)
  })
  it('bank 去空格后格式化',()=>{ expect(validateChinaBankCard('4242 4242 4242 4242').formatted).toBe('4242424242424242') })
  it('chinese name 2-20中文',()=>{
    expect(validateChineseName('张三').valid).toBe(true)
    expect(validateChineseName('张').code).toBe('INVALID_LENGTH')
    expect(validateChineseName('John').valid).toBe(false)
    expect(validateChineseName('张 三').valid).toBe(false) // 内部空格不符正则, 且不trim内部
  })
  it('social credit 18位: 构造正确校验码需实测, 长度不足必失败',()=>{
    // 用文档示例以外: 仅断言过短/空失败, 避免自造错误期望
    expect(validateChinaSocialCreditCode('123').valid).toBe(false)
    expect(validateChinaSocialCreditCode('').code).toBe('REQUIRED')
  })
})
describe('ip/username/password',()=>{
  it('ipv4 范围',()=>{
    expect(validateIPv4('192.168.1.1').valid).toBe(true); expect(validateIPv4('256.0.0.1').valid).toBe(false)
    expect(validateIPv4('1.2.3').valid).toBe(false); expect(validateIPv4('').code).toBe('REQUIRED')
  })
  it('ipv6 :: 与全形',()=>{
    expect(validateIPv6('::').valid).toBe(true)
    expect(validateIPv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334').valid).toBe(true)
    expect(validateIPv6('2001:db8::1').valid).toBe(true)
    expect(validateIPv6('gggg::1').valid).toBe(false)
  })
  it('username 首字母+4-20, 保留名大小写不敏感下划线',()=>{
    expect(validateUsername('abc1').valid).toBe(true)
    expect(validateUsername('1abc').valid).toBe(false)
    expect(validateUsername('ab').valid).toBe(false) // 需至少4
    expect(validateUsername('Admin',{reservedNames:['admin']}).code).toBe('CUSTOM')
  })
  it('password: <6 TOO_SHORT, >128 TOO_LONG, weak/medium/strong 并经 formatted.strength 返回',()=>{
    // validatePassword 成功时通过 formatted.strength 返回已计算强度
    expect(validatePassword('abc').code).toBe('TOO_SHORT')
    expect(validatePassword('a'.repeat(129)).code).toBe('TOO_LONG')
    expect(validatePassword('abcdef')) .toEqual({valid:true, formatted:{strength:'weak'}})
    expect(validatePassword('Abcdef1').valid).toBe(true)
    expect(validatePassword('Abcdef1!',{requireStrong:true})).toEqual({valid:true, formatted:{strength:'strong'}})
    expect(validatePassword('Abcdef1',{requireStrong:true}).valid).toBe(false) // medium 不达 strong
  })
})
describe('validateBatch/createValidationRule',()=>{
  it('聚合 errors 与 fields, message 回退 rule.message',()=>{
    const rule=createValidationRule('email',v=>validateEmail(String(v)),'邮箱无效')
    const r=validateBatch({email:'bad',ok:'x'},{email:rule,ok:createValidationRule('ok',()=>({valid:true}),'ok')})
    expect(r.valid).toBe(false); expect(r.errors).toHaveLength(1); expect(r.errors[0]).toMatchObject({field:'email',code:'INVALID_FORMAT'})
    expect(r.fields['email'].valid).toBe(false)
  })
  it('全对 valid true errors空',()=>{
    const r=validateBatch({e:'a@b.co'},{e:createValidationRule('e',v=>validateEmail(String(v)),'m')})
    expect(r.valid).toBe(true); expect(r.errors).toEqual([])
  })
  it('createValidationRule 原样返回三字段',()=>{
    const fn=(v:unknown)=>({valid:true}); const r=createValidationRule('n',fn,'msg')
    expect(r).toMatchObject({name:'n',message:'msg'}); expect(r.validate).toBe(fn)
  })
})
