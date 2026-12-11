/**
 * redaction 单元测试（零覆盖补测）
 *
 * 覆盖：敏感字段名识别 / 按值形态脱敏 / 嵌套对象与 Error / 深度保护 / 标签脱敏。
 */

import { describe, it, expect } from 'vitest'
import {
  REDACTED,
  isSensitiveKey,
  redactString,
  redactValue,
  redactObject,
  redactTags,
} from '@/lib/observability/logging/redaction'

describe('isSensitiveKey —— 敏感字段名', () => {
  it('识别口令类字段名', () => {
    expect(isSensitiveKey('password')).toBe(true)
    expect(isSensitiveKey('passwd')).toBe(true)
    expect(isSensitiveKey('pwd')).toBe(true)
    expect(isSensitiveKey('passphrase')).toBe(true)
  })

  it('识别 token 类字段名', () => {
    expect(isSensitiveKey('token')).toBe(true)
    expect(isSensitiveKey('accessToken')).toBe(true)
    expect(isSensitiveKey('refresh_token')).toBe(true)
    expect(isSensitiveKey('authorization')).toBe(true)
    expect(isSensitiveKey('Bearer')).toBe(true)
  })

  it('识别 apiKey / secret 类字段名', () => {
    expect(isSensitiveKey('apiKey')).toBe(true)
    expect(isSensitiveKey('api_key')).toBe(true)
    expect(isSensitiveKey('accessKey')).toBe(true)
    expect(isSensitiveKey('clientSecret')).toBe(true)
    expect(isSensitiveKey('privateKey')).toBe(true)
  })

  it('识别手机号类字段名', () => {
    expect(isSensitiveKey('phone')).toBe(true)
    expect(isSensitiveKey('mobile')).toBe(true)
    expect(isSensitiveKey('telephone')).toBe(true)
  })

  it('普通字段名不算敏感', () => {
    expect(isSensitiveKey('username')).toBe(false)
    expect(isSensitiveKey('requestId')).toBe(false)
    expect(isSensitiveKey('userId')).toBe(false)
  })
})

describe('redactString —— 按值形态脱敏', () => {
  it('替换 key=value 形式的凭据但保留键名', () => {
    const out = redactString('password=hunter2')
    expect(out).toBe(`password=${REDACTED}`)
    expect(out).not.toContain('hunter2')
  })

  it('替换 key: value 形式', () => {
    const out = redactString('apiKey: sk-abcdefghijklmnop1234')
    expect(out).not.toContain('sk-abcdefghijklmnop1234')
  })

  it('替换 GitHub PAT', () => {
    const out = redactString('token ghp_abcdefghijklmnopqrst')
    expect(out).toContain(REDACTED)
    expect(out).not.toContain('ghp_abcdefghijklmnopqrst')
  })

  it('替换 JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIs.eyJzdWIiOiIxMjM0NTY.SflKxwRJSMeKKF2QT4'
    expect(redactString(`bearer ${jwt}`)).not.toContain('SflKxwRJSMeKKF2QT4')
  })

  it('替换 OpenAI 风格 sk- key', () => {
    expect(redactString('sk-abcdefghijklmnopqrstuvwxyz')).toBe(REDACTED)
  })

  it('替换 AWS Access Key ID', () => {
    expect(redactString('AKIAIOSFODNN7EXAMPLE')).toBe(REDACTED)
  })

  it('替换 Bearer 头', () => {
    expect(redactString('Bearer abcdefgh12345678')).toBe(REDACTED)
  })

  it('替换中国大陆手机号', () => {
    expect(redactString('联系 13800138000 吧')).not.toContain('13800138000')
  })

  it('替换带国际区号的手机号', () => {
    expect(redactString('+8613800138000')).not.toContain('13800138000')
  })

  it('普通文本保持不变', () => {
    expect(redactString('hello world 123')).toBe('hello world 123')
  })
})

describe('redactValue —— 任意值深度脱敏', () => {
  it('null / undefined 原样返回', () => {
    expect(redactValue(null)).toBeNull()
    expect(redactValue(undefined)).toBeUndefined()
  })

  it('字符串走形态脱敏', () => {
    expect(redactValue('password=abc')).toBe(`password=${REDACTED}`)
  })

  it('数字 / 布尔保持不变', () => {
    expect(redactValue(42)).toBe(42)
    expect(redactValue(false)).toBe(false)
  })

  it('bigint 转成字符串', () => {
    expect(redactValue(10n)).toBe('10')
  })

  it('数组逐项脱敏', () => {
    const out = redactValue([{ password: 'x' }, 'token=abc']) as unknown[]
    expect((out[0] as Record<string, unknown>).password).toBe(REDACTED)
    expect(out[1]).toBe(`token=${REDACTED}`)
  })

  it('Error 转成 name/message/stack 并脱敏', () => {
    const err = new Error('failed with token=abcd1234')
    const out = redactValue(err) as Record<string, unknown>
    expect(out.name).toBe('Error')
    expect(out.message).not.toContain('abcd1234')
    expect(typeof out.stack).toBe('string')
  })

  it('超过最大深度的对象被整体替换', () => {
    let deep: Record<string, unknown> = { leaf: 'x' }
    for (let i = 0; i < 12; i++) {
      deep = { nested: deep }
    }
    expect(JSON.stringify(redactValue(deep))).toContain('MAX_DEPTH_EXCEEDED')
  })

  it('函数 / symbol 返回 undefined', () => {
    expect(redactValue(() => 1)).toBeUndefined()
    expect(redactValue(Symbol('x'))).toBeUndefined()
  })
})

describe('redactObject —— 嵌套对象脱敏', () => {
  it('敏感键的值整体替换', () => {
    const out = redactObject({
      username: 'bob',
      password: 'hunter2',
      apiKey: 'k-123',
      accessToken: 't-123',
    })
    expect(out.username).toBe('bob')
    expect(out.password).toBe(REDACTED)
    expect(out.apiKey).toBe(REDACTED)
    expect(out.accessToken).toBe(REDACTED)
  })

  it('嵌套对象中的敏感键同样被脱敏', () => {
    const out = redactObject({
      user: { name: 'bob', password: 'hunter2' },
    })
    expect((out.user as Record<string, unknown>).password).toBe(REDACTED)
    expect((out.user as Record<string, unknown>).name).toBe('bob')
  })

  it('非敏感字符串值做形态脱敏', () => {
    const out = redactObject({ note: 'password=abc' })
    expect(out.note).toBe(`password=${REDACTED}`)
  })

  it('不修改原对象', () => {
    const src = { password: 'x' }
    redactObject(src)
    expect(src.password).toBe('x')
  })

  it('非对象输入原样返回', () => {
    expect(redactObject(null as unknown as Record<string, unknown>)).toBeNull()
  })
})

describe('redactTags', () => {
  it('脱敏标签对象', () => {
    expect(redactTags({ route: '/a', token: 'x' })).toEqual({
      route: '/a',
      token: REDACTED,
    })
  })

  it('undefined 返回 undefined', () => {
    expect(redactTags(undefined)).toBeUndefined()
  })
})
