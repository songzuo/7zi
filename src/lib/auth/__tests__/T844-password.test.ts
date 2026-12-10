/**
 * T844 — src/lib/backup/encryption.ts 是模块 A；本文件测 auth/password.ts
 * （PBKDF2 口令哈希 + 常量时间比较）。
 *
 * 桩面：仅 env。pbkdf2 真跑（iter=10000，约毫秒级）。
 * 本模块无 mock db/logger 依赖。
 */

import { describe, it, expect } from 'vitest'
import {
  hashPassword,
  verifyPassword,
  verifyPasswordWithDummyHash,
  timingSafeCompareHex,
  PBKDF2_ITERATIONS,
  PBKDF2_KEY_LENGTH,
  PBKDF2_DIGEST,
  DUMMY_PASSWORD_SALT,
  DUMMY_PASSWORD_HASH,
} from '../password'

describe('T844 auth-password / 常量与格式', () => {
  it('PBKDF2 参数常量（与已落盘 hash 绑定）', () => {
    expect(PBKDF2_ITERATIONS).toBe(10000)
    expect(PBKDF2_KEY_LENGTH).toBe(64)
    expect(PBKDF2_DIGEST).toBe('sha512')
  })

  it('hashPassword 输出 `salt:hash` 格式（32 hex + 128 hex）', () => {
    const stored = hashPassword('correct horse battery staple')
    const [salt, hash, extra] = stored.split(':')
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
    expect(hash).toMatch(/^[0-9a-f]{128}$/)
    expect(extra).toBeUndefined()
    expect(stored).not.toContain('correct horse')
  })

  it('同密码两次 hash 的 salt 不同、hash 不同', () => {
    const a = hashPassword('dup-password')
    const b = hashPassword('dup-password')
    expect(a.split(':')[0]).not.toBe(b.split(':')[0])
    expect(a).not.toBe(b)
  })
})

describe('T844 auth-password / verifyPassword', () => {
  it('正确密码通过、错误密码失败', () => {
    const stored = hashPassword('right-password')
    expect(verifyPassword('right-password', stored)).toBe(true)
    expect(verifyPassword('wrong-password', stored)).toBe(false)
    expect(verifyPassword('right-passwor', stored)).toBe(false)
    expect(verifyPassword('right-password ', stored)).toBe(false)
  })

  it('空口令参与哈希并可验证（无策略拦截，quirk 锁定）', () => {
    const stored = hashPassword('')
    expect(verifyPassword('', stored)).toBe(true)
    expect(verifyPassword('x', stored)).toBe(false)
  })

  it('Unicode 口令验证', () => {
    const stored = hashPassword('密码🔑')
    expect(verifyPassword('密码🔑', stored)).toBe(true)
    expect(verifyPassword('密码', stored)).toBe(false)
  })

  it('长口令（10k）验证', () => {
    const pw = 'p'.repeat(10_000)
    const stored = hashPassword(pw)
    expect(verifyPassword(pw, stored)).toBe(true)
    expect(verifyPassword(pw + 'x', stored)).toBe(false)
  })

  it.each([
    ['空 hash'],
    ['无冒号的纯 hex'],
    ['只有 salt 无 hash'],
    ['只有冒号'],
    ['含额外冒号段'],
  ])('畸形存储格式恒 false: %s', (label) => {
    const cases: Record<string, string> = {
      空: '',
      无冒号: 'a'.repeat(128),
      只有盐: 'a'.repeat(32) + ':',
      只有冒号: ':',
      额外段: 'a'.repeat(32) + ':' + 'b'.repeat(128) + ':extra',
    }
    expect(verifyPassword('any', cases[label] ?? '')).toBe(false)
  })

  it('hash 篡改一位即失败', () => {
    const stored = hashPassword('tamper-check')
    const [salt, hash] = stored.split(':')
    const flipped = `${salt}:${hash[0] === '0' ? '1' : '0'}${hash.slice(1)}`
    expect(verifyPassword('tamper-check', flipped)).toBe(false)
  })

  it('salt 篡改即失败', () => {
    const stored = hashPassword('salt-check')
    const [salt, hash] = stored.split(':')
    const flipped = `${salt[0] === '0' ? '1' : '0'}${salt.slice(1)}:${hash}`
    expect(verifyPassword('salt-check', flipped)).toBe(false)
  })

  it('verifyPassword 对 null/undefined 入参以空串兜底不抛（防御口：hashedPassword || ""）', () => {
    const stored = hashPassword('pw')
    expect(() => verifyPassword('pw', stored)).not.toThrow()
    // 运行时 JS 调用方误传 null：模块以 (hashedPassword || '') 兜底
    expect(verifyPassword('pw', null as unknown as string)).toBe(false)
    expect(verifyPassword('pw', undefined as unknown as string)).toBe(false)
  })
})

describe('T844 auth-password / timingSafeCompareHex', () => {
  it('相同 hex 为 true；不同内容为 false', () => {
    expect(timingSafeCompareHex('abcd', 'abcd')).toBe(true)
    expect(timingSafeCompareHex('abcd', 'abce')).toBe(false)
  })

  it('长度不等返回 false（不抛错）', () => {
    expect(timingSafeCompareHex('ab', 'abcd')).toBe(false)
    expect(timingSafeCompareHex('abcd', 'ab')).toBe(false)
  })

  it('空串一侧返回 false', () => {
    expect(timingSafeCompareHex('', '')).toBe(false)
    expect(timingSafeCompareHex('', 'ab')).toBe(false)
    expect(timingSafeCompareHex('ab', '')).toBe(false)
  })

  it('非 hex 输入返回 false（Buffer.from 得到空缓冲）', () => {
    expect(timingSafeCompareHex('zz', 'zz')).toBe(false)
    expect(timingSafeCompareHex('gh', 'gh')).toBe(false)
  })

  it('64 字节 digest 全等 true / 末位不同 false', () => {
    const h = 'a'.repeat(128)
    expect(timingSafeCompareHex(h, h)).toBe(true)
    expect(timingSafeCompareHex(h, h.slice(0, -1) + 'b')).toBe(false)
  })
})

describe('T844 auth-password / verifyPasswordWithDummyHash（防枚举）', () => {
  it('DUMMY 常量为已落盘的 salt:hash 形状', () => {
    expect(DUMMY_PASSWORD_SALT).toMatch(/^[0-9a-f]{32}$/)
    expect(DUMMY_PASSWORD_HASH.split(':')).toHaveLength(2)
    expect(DUMMY_PASSWORD_HASH.split(':')[0]).toBe(DUMMY_PASSWORD_SALT)
    expect(DUMMY_PASSWORD_HASH.split(':')[1]).toMatch(/^[0-9a-f]{128}$/)
  })

  it('任意口令（含空串/长口令）对 dummy hash 恒 false', () => {
    expect(verifyPasswordWithDummyHash('whatever')).toBe(false)
    expect(verifyPasswordWithDummyHash('')).toBe(false)
    expect(verifyPasswordWithDummyHash('p'.repeat(1000))).toBe(false)
  })

  it('verifyPassword：大写 hash 亦可通过（Buffer.from 按字节比较，大小写无区分 — quirk 锁定）', () => {
    const stored = hashPassword('case-check')
    const [salt, hash] = stored.split(':')
    expect(verifyPassword('case-check', `${salt}:${hash.toUpperCase()}`)).toBe(true)
  })

  it('verifyPassword：截断一位失败；尾加一位奇数 hex 因 Buffer 丢弃末 nibble 亦通过（quirk 锁定）', () => {
    const stored = hashPassword('len-check')
    const [salt, hash] = stored.split(':')
    expect(verifyPassword('len-check', `${salt}:${hash.slice(0, -1)}`)).toBe(false)
    // 129 位：尾 nibble 被 Buffer.from('hex') 丢弃后字节与原 hash 相同
    expect(verifyPassword('len-check', `${salt}:${hash}0`)).toBe(true)
  })

  it('salt 全局唯一：连发 3 次 hash 的 salt 互不相同', () => {
    const salts = new Set<string>()
    for (let i = 0; i < 3; i++) salts.add(hashPassword('same-pw').split(':')[0])
    expect(salts.size).toBe(3)
  })

  it('timingSafeCompareHex 奇数长度：末 nibble 被 Buffer.from 丢弃，abc/abd 视为相等（quirk 锁定）', () => {
    expect(timingSafeCompareHex('abc', 'abc')).toBe(true)
    expect(timingSafeCompareHex('abc', 'abd')).toBe(true)
    expect(timingSafeCompareHex('abc', 'ab')).toBe(true)
  })

  it('DUMMY_PASSWORD_HASH 本身不是任一明文口令的合法验证结果（与真实 hash 结构同形）', () => {
    const [dsalt, dhash] = DUMMY_PASSWORD_HASH.split(':')
    expect(dsalt).toBe(DUMMY_PASSWORD_SALT)
    expect(dhash).toHaveLength(128)
    expect(verifyPassword('guess', DUMMY_PASSWORD_HASH)).toBe(false)
  })
})

