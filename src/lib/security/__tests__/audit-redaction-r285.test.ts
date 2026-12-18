/**
 * Tests for src/lib/security/audit-redaction.ts (R285-C)
 *
 * 覆盖：敏感字段白名单命中、大小写不敏感、子串匹配、非字符串值、
 * 嵌套对象/数组、深度截断、循环引用、不修改源对象、AuditService 接入
 * （默认关闭零行为变更 / 开启后 metadata 带 `__redacted` 标记）。
 */

import { describe, it, expect } from 'vitest'
import {
  redactAuditValue,
  isSensitiveKey,
  maskSensitiveString,
  REDACTED_MARKER,
  TRUNCATED_MARKER,
  CIRCULAR_MARKER,
  SENSITIVE_FIELD_NAMES,
} from '../audit-redaction'
import { AuditService } from '../audit'

describe('audit-redaction / 敏感字段白名单', () => {
  it('覆盖任务书要求的全部敏感字段名', () => {
    const required = [
      'password',
      'passwd',
      'pwd',
      'secret',
      'token',
      'apiKey',
      'api_key',
      'authorization',
      'phone',
      'mobile',
      'tel',
      'email',
      'idCard',
      'id_card',
      'idcard',
      'bankCard',
      'bank_card',
      'creditCard',
      'ssn',
      'address',
    ]
    for (const name of required) {
      expect(SENSITIVE_FIELD_NAMES).toContain(name.toLowerCase())
    }
  })

  it('isSensitiveKey 对每个敏感字段名返回 true', () => {
    for (const name of [
      'password',
      'passwd',
      'pwd',
      'secret',
      'token',
      'apiKey',
      'api_key',
      'authorization',
      'phone',
      'mobile',
      'tel',
      'email',
      'idCard',
      'id_card',
      'idcard',
      'bankCard',
      'bank_card',
      'creditCard',
      'ssn',
      'address',
    ]) {
      expect(isSensitiveKey(name)).toBe(true)
    }
  })

  it('非敏感字段返回 false', () => {
    expect(isSensitiveKey('name')).toBe(false)
    expect(isSensitiveKey('title')).toBe(false)
    expect(isSensitiveKey('createdAt')).toBe(false)
    expect(isSensitiveKey('')).toBe(false)
  })

  it('大小写不敏感匹配', () => {
    expect(isSensitiveKey('PASSWORD')).toBe(true)
    expect(isSensitiveKey('Password')).toBe(true)
    expect(isSensitiveKey('EMAIL')).toBe(true)
    expect(isSensitiveKey('ApiKey')).toBe(true)
  })

  it('子串匹配命中', () => {
    expect(isSensitiveKey('userMobile')).toBe(true)
    expect(isSensitiveKey('customer_phone_number')).toBe(true)
    expect(isSensitiveKey('refreshToken')).toBe(true)
    expect(isSensitiveKey('userEmailAddress')).toBe(true)
  })
})

describe('audit-redaction / 字符串值遮蔽口径', () => {
  it('保留首字符 + 掩码', () => {
    const r = redactAuditValue({ phone: '13812345678' })
    expect(r.value).toEqual({ phone: '1**********' })
    expect(r.redacted).toBe(true)
    expect(r.redactedKeys).toEqual(['phone'])
  })

  it('长度 ≤ 1 时整体掩码', () => {
    const r = redactAuditValue({ tel: '1' })
    expect(r.value).toEqual({ tel: '*' })
    const r2 = redactAuditValue({ tel: '' })
    expect(r2.value).toEqual({ tel: '*' })
  })

  it('maskSensitiveString 保留首字符、长度 1 全掩码', () => {
    expect(maskSensitiveString('abcdef')).toBe('a*****')
    expect(maskSensitiveString('a')).toBe('*')
    expect(maskSensitiveString('')).toBe('*')
  })

  it('支持自定义 maskChar', () => {
    const r = redactAuditValue({ password: 'secret' }, { maskChar: '#' })
    expect(r.value).toEqual({ password: 's#####' })
  })

  it('明文原文不出现在脱敏结果中', () => {
    const r = redactAuditValue({ email: 'user@example.com' })
    expect(JSON.stringify(r.value)).not.toContain('user@example.com')
    expect(JSON.stringify(r.value)).not.toContain('example.com')
  })
})

describe('audit-redaction / 非字符串值', () => {
  it('number / boolean 值替换为 REDACTED 标记', () => {
    const r = redactAuditValue({ ssn: 123456789, token: true })
    expect(r.value).toEqual({ ssn: REDACTED_MARKER, token: REDACTED_MARKER })
    expect(JSON.stringify(r.value)).not.toContain('123456789')
  })

  it('null 值也替换为 REDACTED 标记', () => {
    const r = redactAuditValue({ password: null })
    expect(r.value).toEqual({ password: REDACTED_MARKER })
  })

  it('对象 / 数组值整体替换为 REDACTED 标记', () => {
    const r = redactAuditValue({
      idCard: { front: 'img', back: 'img' },
      bankCard: ['4111111111111111'],
    })
    expect(r.value).toEqual({ idCard: REDACTED_MARKER, bankCard: REDACTED_MARKER })
    expect(JSON.stringify(r.value)).not.toContain('4111111111111111')
  })
})

describe('audit-redaction / 递归与结构', () => {
  it('递归处理嵌套对象并记录路径', () => {
    const r = redactAuditValue({ user: { profile: { phone: '13800001111' } } })
    expect(r.value).toEqual({ user: { profile: { phone: '1**********' } } })
    expect(r.redactedKeys).toEqual(['user.profile.phone'])
  })

  it('递归处理数组元素', () => {
    const r = redactAuditValue({ items: [{ email: 'a@b.com' }, { name: 'x' }] })
    expect(r.value).toEqual({ items: [{ email: 'a******' }, { name: 'x' }] })
    expect(r.redactedKeys).toEqual(['items.0.email'])
  })

  it('顶层数组同样被处理', () => {
    const r = redactAuditValue([{ token: 'abc' }])
    expect(r.value).toEqual([{ token: 'a**' }])
    expect(r.redactedKeys).toEqual(['0.token'])
  })

  it('无敏感字段时 redacted 为 false 且原样返回', () => {
    const r = redactAuditValue({ name: 'x', n: 1, ok: true })
    expect(r.redacted).toBe(false)
    expect(r.redactedKeys).toEqual([])
    expect(r.value).toEqual({ name: 'x', n: 1, ok: true })
  })

  it('非对象输入原样返回', () => {
    expect(redactAuditValue('plain').value).toBe('plain')
    expect(redactAuditValue(42).value).toBe(42)
    expect(redactAuditValue(null).value).toBe(null)
    expect(redactAuditValue(undefined).value).toBe(undefined)
  })
})

describe('audit-redaction / 深度上限与截断', () => {
  it('默认 maxDepth=6 之外的值被截断', () => {
    let deep: any = { secret: 'leaf' }
    for (let i = 0; i < 10; i++) deep = { level: deep }
    const r = redactAuditValue(deep)
    expect(JSON.stringify(r.value)).toContain(TRUNCATED_MARKER)
  })

  it('可自定义 maxDepth', () => {
    const r = redactAuditValue({ a: { b: { c: { d: 'deep' } } } }, { maxDepth: 2 })
    expect(JSON.stringify(r.value)).toContain(TRUNCATED_MARKER)
  })

  it('maxDepth=0 时顶层对象直接截断', () => {
    const r = redactAuditValue({ a: 1 }, { maxDepth: 0 })
    expect(r.value).toEqual({ a: TRUNCATED_MARKER })
  })

  it('深层但仍在上限内的敏感字段仍被脱敏', () => {
    const r = redactAuditValue({ a: { b: { phone: '13800001111' } } }, { maxDepth: 6 })
    expect(r.value).toEqual({ a: { b: { phone: '1**********' } } })
  })
})

describe('audit-redaction / 循环引用与健壮性', () => {
  it('循环引用标记为 CIRCULAR 且不抛异常', () => {
    const obj: any = { name: 'x' }
    obj.self = obj
    const r = redactAuditValue(obj)
    expect(JSON.stringify(r.value)).toContain(CIRCULAR_MARKER)
    expect(r.value).toEqual({ name: 'x', self: CIRCULAR_MARKER })
  })

  it('数组自引用也不抛异常', () => {
    const arr: any[] = [1]
    arr.push(arr)
    expect(() => redactAuditValue(arr)).not.toThrow()
  })

  it('共享引用（非循环）不会被误判为循环', () => {
    const shared = { name: 'x' }
    const r = redactAuditValue({ a: shared, b: shared })
    expect(r.value).toEqual({ a: { name: 'x' }, b: { name: 'x' } })
  })

  it('Date 值不抛异常', () => {
    const d = new Date('2026-01-01T00:00:00.000Z')
    const r = redactAuditValue({ at: d })
    expect(r.value).toEqual({ at: d })
  })
})

describe('audit-redaction / 不修改输入对象', () => {
  it('源对象不被 mutate', () => {
    const source = {
      user: { phone: '13812345678', name: '张三' },
      list: [{ email: 'a@b.com' }],
      password: 'p@ssw0rd',
    }
    const snapshot = JSON.parse(JSON.stringify(source))
    redactAuditValue(source)
    expect(source).toEqual(snapshot)
    expect(source.user.phone).toBe('13812345678')
    expect(source.password).toBe('p@ssw0rd')
  })

  it('源数组不被 mutate', () => {
    const source = [{ token: 'abcdef' }]
    redactAuditValue(source)
    expect(source[0].token).toBe('abcdef')
  })

  it('返回的是新对象（引用不同）', () => {
    const source = { phone: '13812345678' }
    const r = redactAuditValue(source)
    expect(r.value).not.toBe(source)
  })
})

describe('audit-redaction / AuditService 接入', () => {
  it('默认关闭时落库内容与接入前完全一致', async () => {
    const svc = new AuditService()
    await svc.log({
      tenantId: 't1',
      action: 'update',
      resourceType: 'user',
      oldValue: { phone: '13812345678' },
      newValue: { phone: '13900001111' },
      metadata: { email: 'a@b.com', via: 'test' },
    })
    const rows = await svc.query({ tenantId: 't1' })
    expect(rows[0].oldValue).toEqual({ phone: '13812345678' })
    expect(rows[0].newValue).toEqual({ phone: '13900001111' })
    expect(rows[0].metadata).toEqual({ email: 'a@b.com', via: 'test' })
    expect((rows[0].metadata as any).__redacted).toBeUndefined()
  })

  it('显式 enabled:false 同样零行为变更', async () => {
    const svc = new AuditService({ enabled: false })
    await svc.log({
      tenantId: 't1',
      action: 'update',
      resourceType: 'user',
      metadata: { phone: '13812345678' },
    })
    const rows = await svc.query({ tenantId: 't1' })
    expect(rows[0].metadata).toEqual({ phone: '13812345678' })
  })

  it('开启后 oldValue / newValue / metadata 被脱敏', async () => {
    const svc = new AuditService({ enabled: true })
    await svc.log({
      tenantId: 't1',
      action: 'update',
      resourceType: 'user',
      oldValue: { phone: '13812345678' },
      newValue: { password: 'p@ssw0rd' },
      metadata: { email: 'a@b.com', via: 'test' },
    })
    const rows = await svc.query({ tenantId: 't1' })
    expect(rows[0].oldValue).toEqual({ phone: '1**********' })
    expect(rows[0].newValue).toEqual({ password: 'p*******' })
    const meta = rows[0].metadata as Record<string, unknown>
    expect(meta.email).toBe('a******')
    expect(meta.via).toBe('test')
    expect(meta.__redacted).toBe(true)
  })

  it('开启后 metadata 无敏感字段也带 __redacted 标记', async () => {
    const svc = new AuditService({ enabled: true })
    await svc.log({ tenantId: 't1', action: 'x', resourceType: 'r', metadata: { via: 'test' } })
    const rows = await svc.query({ tenantId: 't1' })
    expect(rows[0].metadata).toEqual({ via: 'test', __redacted: true })
  })

  it('开启时 log() 返回值结构不变', async () => {
    const svc = new AuditService({ enabled: true })
    const entry = await svc.log({
      tenantId: 't1',
      action: 'x',
      resourceType: 'r',
      oldValue: { phone: '13812345678' },
      metadata: { a: 1 },
    })
    expect(Object.keys(entry).sort()).toEqual([
      'action',
      'createdAt',
      'id',
      'ipAddress',
      'metadata',
      'newValue',
      'oldValue',
      'resourceId',
      'resourceType',
      'tenantId',
      'userAgent',
      'userId',
    ])
    expect(entry.id).toMatch(/^audit_/)
  })

  it('开启时 falsy 的 oldValue 行为不变（仍写 null）', async () => {
    const svc = new AuditService({ enabled: true })
    await svc.log({ tenantId: 't1', action: 'x', resourceType: 'r', oldValue: 0 })
    const rows = await svc.query({ tenantId: 't1' })
    expect(rows[0].oldValue).toBeUndefined()
  })
})
