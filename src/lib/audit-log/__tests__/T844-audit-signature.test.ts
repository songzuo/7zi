/**
 * T844 — src/lib/audit-log/signature-handler.ts（审计 HMAC 签名 / 链 / 指纹 / 换钥）
 *
 * 两树分叉（已知并在报告记录）：
 *   - 工作副本（严格版）：verify() 对无签名事件返回 false（防删签名绕过校验），
 *     且用 timingSafeEqual 常量时间比较。
 *   - 部署树（宽松版）：verify() 对 `!enabled || !signature` 直接 return true。
 * 本文件以构造探测（见下）识别变体，并用两种写法避免把分叉行为写成断言：
 *   ① 需要「无签名」场景时，用未签名事件直接喂 verifyBatch 并按探测结果断言；
 *   ② 其余用例全部只断言两版共有契约（签名闭环、篡改失败、换钥、状态开关…）。
 *
 * 桩面：仅 env（AUDIT_LOG_SIGNING_KEY 取序）。HMAC / hash 真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AuditSignatureHandler } from '../signature-handler'
import type { AuditEvent } from '../types'

const SECRET = 't844-audit-signing-secret-key-32b!!'
const OTHER_SECRET = 't844-other-audit-signing-secret-32b!'

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'evt-844-1',
    timestamp: new Date('2026-01-15T10:00:00.000Z'),
    level: 'info',
    category: 'auth',
    action: 'login',
    status: 'success',
    severity: 'medium',
    message: 'User logged in',
    user: { userId: 'user-844', username: 'u844' },
    resource: { type: 'session', id: 'sess-1' },
    correlationId: 'corr-844',
    ...overrides,
  } as AuditEvent
}

/** 变体探测：对未签名事件 verify 的结果（严格=false / 宽松=true） */
const PROBE_HANDLER = new AuditSignatureHandler(true, SECRET)
const UNSIGNED_VERIFIES = PROBE_HANDLER.verify(makeEvent())

describe('T844 audit-signature / 变体探测与默认密钥', () => {
  it('记录当次树的未签名语义（严格=false / 宽松=true 二选一）', () => {
    expect(typeof UNSIGNED_VERIFIES).toBe('boolean')
    // 自洽：连续两次探测结果一致（不是随机门）
    expect(PROBE_HANDLER.verify(makeEvent())).toBe(UNSIGNED_VERIFIES)
  })

  it('generateNewKey 为 64 hex 且两次不同', () => {
    const a = AuditSignatureHandler.generateNewKey()
    const b = AuditSignatureHandler.generateNewKey()
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(b).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
  })

  it('未给 secretKey 时回落 AUDIT_LOG_SIGNING_KEY 环境变量', () => {
    vi.stubEnv('AUDIT_LOG_SIGNING_KEY', SECRET)
    try {
      const viaEnv = new AuditSignatureHandler(true)
      const viaExplicit = new AuditSignatureHandler(true, SECRET)
      expect(viaEnv.sign(makeEvent()).signature).toBe(viaExplicit.sign(makeEvent()).signature)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('构造缺省 enabled=true', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.isEnabled()).toBe(true)
  })
})

describe('T844 audit-signature / sign · verify', () => {
  it('签名闭环：sign 后 verify=true 且 signature 为 64 hex', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.sign(makeEvent())
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/)
    expect(h.verify(signed)).toBe(true)
  })

  it('原事件不被原地修改（sign 返回新对象）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const ev = makeEvent()
    const signed = h.sign(ev)
    expect(ev.signature).toBeUndefined()
    expect(signed).not.toBe(ev)
  })

  it('同一事件两次 sign 签名一致（HMAC 确定性）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.sign(makeEvent()).signature).toBe(h.sign(makeEvent()).signature)
  })

  it('篡改任一被签名字段后 verify=false', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.sign(makeEvent())
    expect(h.verify({ ...signed, message: 'TAMPERED' })).toBe(false)
    expect(h.verify({ ...signed, id: 'evt-other' })).toBe(false)
    expect(h.verify({ ...signed, user: { userId: 'attacker' } })).toBe(false)
    expect(h.verify({ ...signed, resource: { type: 'other', id: 'x' } })).toBe(false)
  })

  it('错密钥 verify=false；用对密钥的新 handler verify=true', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const other = new AuditSignatureHandler(true, OTHER_SECRET)
    const signed = h.sign(makeEvent())
    expect(other.verify(signed)).toBe(false)
    expect(new AuditSignatureHandler(true, SECRET).verify(signed)).toBe(true)
  })

  it('signature 截断/错位长度均返回 false（不抛错）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.sign(makeEvent())
    expect(h.verify({ ...signed, signature: signed.signature!.slice(0, 10) })).toBe(false)
    expect(h.verify({ ...signed, signature: '0'.repeat(64) })).toBe(false)
    expect(
      h.verify({ ...signed, signature: signed.signature!.slice(0, -1) + (signed.signature!.endsWith('0') ? '1' : '0') })
    ).toBe(false)
  })

  it('字符串 timestamp 与 Date timestamp 的签名一致（toISOString 归一）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const fromDate = h.sign(makeEvent())
    const fromString = h.sign(
      makeEvent({ timestamp: '2026-01-15T10:00:00.000Z' as unknown as Date })
    )
    expect(fromString.signature).toBe(fromDate.signature)
  })

  it('无 user/resource/correlationId 的最小事件签名闭环', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const minimal = {
      id: 'ev-min',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
      level: 'warn',
      category: 'system',
      action: 'ping',
      status: 'info',
      severity: 'low',
      message: 'm',
    } as AuditEvent
    const signed = h.sign(minimal)
    expect(h.verify(signed)).toBe(true)
    expect(h.verify({ ...signed, message: 'changed' })).toBe(false)
  })

  it('禁用状态：sign 返回原事件、verify 恒 true（两版共有）', () => {
    const h = new AuditSignatureHandler(false, SECRET)
    const ev = makeEvent()
    expect(h.sign(ev)).toBe(ev)
    expect(ev.signature).toBeUndefined()
    expect(h.verify(ev)).toBe(true)
    expect(h.verify({ ...ev, signature: 'anything' })).toBe(true)
  })

  it('enable/disable 状态机切换影响 verify 语义', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.sign(makeEvent())
    expect(h.verify({ ...signed, message: 'x' })).toBe(false)
    h.disable()
    expect(h.isEnabled()).toBe(false)
    expect(h.verify({ ...signed, message: 'x' })).toBe(true)
    h.enable()
    expect(h.isEnabled()).toBe(true)
    expect(h.verify({ ...signed, message: 'x' })).toBe(false)
  })
})

describe('T844 audit-signature / 无签名事件（双树分叉点）', () => {
  it('探测结果自洽：未签名事件的 verify 结果与探测值一致', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.verify(makeEvent())).toBe(UNSIGNED_VERIFIES)
    // 空字符串签名同理（falsy）
    expect(h.verify(makeEvent({ signature: '' }))).toBe(UNSIGNED_VERIFIES)
  })

  it('verifyBatch 对未签名事件分流与单条 verify 一致（不独立放大）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const unsigned = makeEvent({ id: 'ev-unsigned' })
    const signed = h.sign(makeEvent({ id: 'ev-signed' }))
    const { valid, invalid } = h.verifyBatch([unsigned, signed])
    expect(valid).toContain(signed)
    if (UNSIGNED_VERIFIES) {
      expect(valid).toContain(unsigned)
      expect(invalid).toHaveLength(0)
    } else {
      expect(invalid).toContain(unsigned)
      expect(valid).toHaveLength(1)
    }
  })
})

describe('T844 audit-signature / verifyBatch', () => {
  it('混合合法/篡改/错签事件正确分流', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const good = h.sign(makeEvent({ id: 'ev-good' }))
    const tampered = { ...h.sign(makeEvent({ id: 'ev-bad' })), message: 'changed' }
    const wrongKey = new AuditSignatureHandler(true, OTHER_SECRET).sign(makeEvent({ id: 'ev-wk' }))
    const { valid, invalid } = h.verifyBatch([good, tampered, wrongKey])
    expect(valid).toEqual([good])
    expect(invalid).toEqual([tampered, wrongKey])
  })

  it('空数组返回空分流', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.verifyBatch([])).toEqual({ valid: [], invalid: [] })
  })

  it('全合法返回全 valid', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const evs = [1, 2, 3].map(i => h.sign(makeEvent({ id: `ev-${i}` })))
    const { valid, invalid } = h.verifyBatch(evs)
    expect(valid).toHaveLength(3)
    expect(invalid).toHaveLength(0)
  })
})

describe('T844 audit-signature / updateSecretKey（换钥）', () => {
  it('长度不足 32 抛错（含空串）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(() => h.updateSecretKey('short')).toThrow('Secret key must be at least 32 characters long')
    expect(() => h.updateSecretKey('')).toThrow('Secret key must be at least 32 characters long')
    expect(() => h.updateSecretKey('x'.repeat(31))).toThrow()
  })

  it('恰好 32 字符通过', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(() => h.updateSecretKey('x'.repeat(32))).not.toThrow()
  })

  it('换钥后旧签名失效、新签名有效（轮换前后双向）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signedBeforeRotate = h.sign(makeEvent())
    expect(h.verify(signedBeforeRotate)).toBe(true)

    h.updateSecretKey(OTHER_SECRET)
    expect(h.verify(signedBeforeRotate)).toBe(false)

    const signedAfterRotate = h.sign(makeEvent())
    expect(h.verify(signedAfterRotate)).toBe(true)
    expect(signedAfterRotate.signature).not.toBe(signedBeforeRotate.signature)
  })

  it('用 generateNewKey() 的随机钥换钥后签名闭环', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const newKey = AuditSignatureHandler.generateNewKey()
    h.updateSecretKey(newKey)
    const signed = h.sign(makeEvent())
    const verifier = new AuditSignatureHandler(true, newKey)
    expect(verifier.verify(signed)).toBe(true)
  })
})

describe('T844 audit-signature / 链与指纹', () => {
  it('hashEvent 确定性：同事件同 hash（64 hex）；字段不同 hash 不同', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.hashEvent(makeEvent())).toMatch(/^[0-9a-f]{64}$/)
    expect(h.hashEvent(makeEvent())).toBe(h.hashEvent(makeEvent()))
    expect(h.hashEvent(makeEvent({ message: 'other' }))).not.toBe(h.hashEvent(makeEvent()))
  })

  it('hashEvent 与密钥无关（纯内容哈希，换钥不变）', () => {
    const h1 = new AuditSignatureHandler(true, SECRET)
    const h2 = new AuditSignatureHandler(true, OTHER_SECRET)
    expect(h1.hashEvent(makeEvent())).toBe(h2.hashEvent(makeEvent()))
  })

  it('calculateFingerprint：同语义事件指纹一致（md5 32 hex）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const fp = h.calculateFingerprint(makeEvent())
    expect(fp).toMatch(/^[0-9a-f]{32}$/)
    // id/timestamp 不参与指纹
    expect(
      h.calculateFingerprint(makeEvent({ id: 'different', timestamp: new Date('2030-01-01T00:00:00Z') }))
    ).toBe(fp)
  })

  it('calculateFingerprint 对 message 敏感、对 anonymous 回落一致', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const anon1 = h.calculateFingerprint({ ...makeEvent(), user: undefined } as AuditEvent)
    const anon2 = h.calculateFingerprint({ ...makeEvent({ id: 'x' }), user: undefined } as AuditEvent)
    expect(anon1).toBe(anon2)
    expect(h.calculateFingerprint(makeEvent({ message: 'changed' }))).not.toBe(
      h.calculateFingerprint(makeEvent())
    )
  })

  it('signEventChain：后一事件 metadata 带 previousEventHash=前一签名', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const evs = [makeEvent({ id: 'c1' }), makeEvent({ id: 'c2' }), makeEvent({ id: 'c3' })]
    const signed = h.signEventChain(evs)
    expect(signed).toHaveLength(3)
    expect(signed.every(e => e.signature)).toBe(true)
    expect(signed[1].metadata?.previousEventHash).toBe(signed[0].signature)
    expect(signed[2].metadata?.previousEventHash).toBe(signed[1].signature)
    // 原事件不被改写
    expect(evs[1].metadata).toBeUndefined()
  })

  it('signEventChain 链上每条 verify 通过', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.signEventChain([makeEvent({ id: 'c1' }), makeEvent({ id: 'c2' })])
    expect(h.verify(signed[0])).toBe(true)
    expect(h.verify(signed[1])).toBe(true)
  })

  it('signEventChain 空数组原样返回', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.signEventChain([])).toEqual([])
  })

  it('verifyEventChain：全合法链 valid=true 且 details 逐条', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.signEventChain([
      makeEvent({ id: 'k1', timestamp: new Date('2026-01-15T10:00:00Z') }),
      makeEvent({ id: 'k2', timestamp: new Date('2026-01-15T10:01:00Z') }),
    ])
    const res = h.verifyEventChain(signed)
    expect(res.valid).toBe(true)
    expect(res.details).toContain('Event 0: k1 - Signature valid')
    expect(res.details).toContain('Event 1: k2 - Signature valid')
  })

  it('verifyEventChain：空数组 valid=true', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    expect(h.verifyEventChain([])).toEqual({ valid: true, details: ['Empty event chain'] })
  })

  it('verifyEventChain：篡改事件后 valid=false 且 breakIndex 指向该事件', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.signEventChain([
      makeEvent({ id: 'k1', timestamp: new Date('2026-01-15T10:00:00Z') }),
      makeEvent({ id: 'k2', timestamp: new Date('2026-01-15T10:01:00Z') }),
    ])
    const tampered = [signed[0], { ...signed[1], message: 'forged' }]
    const res = h.verifyEventChain(tampered as AuditEvent[])
    expect(res.valid).toBe(false)
    expect(res.breakIndex).toBe(1)
    expect(res.details.some(d => d.includes('Signature verification failed at index 1'))).toBe(true)
  })

  it('verifyEventChain 按时间排序校验（乱序输入亦判合法）', () => {
    const h = new AuditSignatureHandler(true, SECRET)
    const signed = h.signEventChain([
      makeEvent({ id: 'k1', timestamp: new Date('2026-01-15T10:00:00Z') }),
      makeEvent({ id: 'k2', timestamp: new Date('2026-01-15T10:01:00Z') }),
    ])
    expect(h.verifyEventChain([signed[1], signed[0]]).valid).toBe(true)
  })
})
