/**
 * T844 — src/lib/backup/encryption.ts（备份 AES-256-GCM/CBC + 密码哈希）
 *
 * 密文布局（源码契约）：base64( salt(16) || iv(16) || ciphertext [|| tag(16)] )，
 * GCM 密文中 authTag 在尾部。篡改点据此定位到密文体。
 *
 * CBC 为无认证模式：错口令/篡改尾字节后多抛 padding 错、偶有解出垃圾，
 * 故 CBC 分支用「抛错 或 不等于原文」断言；GCM 用严格抛错断言。
 * scrypt 真跑（不桩），约 30 次往返。
 */

import { describe, it, expect, vi } from 'vitest'
import {
  encryptBackup,
  decryptBackup,
  generateEncryptionKey,
  validateEncryptionKey,
  hashPassword,
  verifyPassword,
} from '../encryption'
import { EncryptionAlgorithm } from '../types'

const PW = 't844-backup-password'
const WRONG = 't844-wrong-password'

describe('T844 backup-encryption / NONE', () => {
  it('encryptBackup NONE 原样返回明文', async () => {
    const data = '{"backup":true}'
    await expect(encryptBackup(data, EncryptionAlgorithm.NONE, PW)).resolves.toBe(data)
  })

  it('decryptBackup NONE 原样返回（含空串）', async () => {
    await expect(decryptBackup('plain-text', EncryptionAlgorithm.NONE, PW)).resolves.toBe('plain-text')
    await expect(decryptBackup('', EncryptionAlgorithm.NONE, PW)).resolves.toBe('')
  })

  it('NONE 即便密码为空也不报错', async () => {
    await expect(encryptBackup('data', EncryptionAlgorithm.NONE, '')).resolves.toBe('data')
  })
})

describe('T844 backup-encryption / AES256GCM', () => {
  it('往返：JSON / 中文 / 空串 / 长文本', async () => {
    const cases = ['{"a":1}', '备份数据中文内容', '', 'x'.repeat(5000)]
    for (const data of cases) {
      const enc = await encryptBackup(data, EncryptionAlgorithm.AES256GCM, PW)
      await expect(decryptBackup(enc, EncryptionAlgorithm.AES256GCM, PW)).resolves.toBe(data)
    }
  })

  it('密文为 salt(16)+iv(16)+cipher+tag(16) 布局', async () => {
    const enc = await encryptBackup('0123456789', EncryptionAlgorithm.AES256GCM, PW)
    const combined = Buffer.from(enc, 'base64')
    expect(combined.length).toBe(16 + 16 + 10 + 16)
  })

  it('同明文两次加密结果不同（随机 salt/iv）', async () => {
    const a = await encryptBackup('same', EncryptionAlgorithm.AES256GCM, PW)
    const b = await encryptBackup('same', EncryptionAlgorithm.AES256GCM, PW)
    expect(a).not.toBe(b)
  })

  it('错口令解密必抛 Decryption failed（GCM authTag）', async () => {
    const enc = await encryptBackup('secret-backup', EncryptionAlgorithm.AES256GCM, PW)
    await expect(decryptBackup(enc, EncryptionAlgorithm.AES256GCM, WRONG)).rejects.toThrow(
      /Decryption failed/
    )
  })

  it('篡改密文体首字节必抛错', async () => {
    const enc = await encryptBackup('tamper-body-payload', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[32] ^= 0xff
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow()
  })

  it('篡改 authTag 必抛错', async () => {
    const enc = await encryptBackup('tamper-tag-payload', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[buf.length - 1] ^= 0xff
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow()
  })

  it('截断密文必抛错', async () => {
    const enc = await encryptBackup('truncate-payload-data', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64').subarray(0, 40)
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow()
  })

  it('空字符串密文（非 NONE 解密）必抛错', async () => {
    await expect(decryptBackup('', EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow()
  })

  it('非法 base64 内容必抛错', async () => {
    await expect(decryptBackup('@@@not-base64@@@', EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow()
  })
})

describe('T844 backup-encryption / AES256CBC', () => {
  it('往返：JSON / 中文 / 16 字节边界 / 长文本', async () => {
    const cases = ['{"a":1}', '中文备份', 'a'.repeat(16), 'z'.repeat(4096)]
    for (const data of cases) {
      const enc = await encryptBackup(data, EncryptionAlgorithm.AES256CBC, PW)
      await expect(decryptBackup(enc, EncryptionAlgorithm.AES256CBC, PW)).resolves.toBe(data)
    }
  })

  it('空串往返（全 padding 块）', async () => {
    const enc = await encryptBackup('', EncryptionAlgorithm.AES256CBC, PW)
    await expect(decryptBackup(enc, EncryptionAlgorithm.AES256CBC, PW)).resolves.toBe('')
  })

  it('同明文两次加密结果不同', async () => {
    const a = await encryptBackup('same', EncryptionAlgorithm.AES256CBC, PW)
    const b = await encryptBackup('same', EncryptionAlgorithm.AES256CBC, PW)
    expect(a).not.toBe(b)
  })

  it('错口令要么抛错要么解出垃圾（绝不等于原文）', async () => {
    const enc = await encryptBackup('cbc-secret-payload', EncryptionAlgorithm.AES256CBC, PW)
    let result: string | undefined
    try {
      result = await decryptBackup(enc, EncryptionAlgorithm.AES256CBC, WRONG)
    } catch {
      result = undefined
    }
    expect(result).not.toBe('cbc-secret-payload')
  })

  it('篡改末字节要么抛错要么不等于原文', async () => {
    const enc = await encryptBackup('cbc-tamper-tail', EncryptionAlgorithm.AES256CBC, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[buf.length - 1] ^= 0xff
    let result: string | undefined
    try {
      result = await decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256CBC, PW)
    } catch {
      result = undefined
    }
    expect(result).not.toBe('cbc-tamper-tail')
  })

  it('GCM 密文用 CBC 算法解必不等于原文（错算法穿越）', async () => {
    const enc = await encryptBackup('cross-algo', EncryptionAlgorithm.AES256GCM, PW)
    let result: string | undefined
    try {
      result = await decryptBackup(enc, EncryptionAlgorithm.AES256CBC, PW)
    } catch {
      result = undefined
    }
    expect(result).not.toBe('cross-algo')
  })
})

describe('T844 backup-encryption / 非法算法 / 异常', () => {
  it('未知算法 encryptBackup 抛 Encryption failed: Unsupported', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      encryptBackup('data', 'aes-128-xyz' as EncryptionAlgorithm, PW)
    ).rejects.toThrow(/Encryption failed: Unsupported encryption algorithm/)
    spy.mockRestore()
  })

  it('未知算法 decryptBackup 抛 Decryption failed: Unsupported', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const enc = await encryptBackup('data', EncryptionAlgorithm.AES256GCM, PW)
    await expect(decryptBackup(enc, 'rot13' as EncryptionAlgorithm, PW)).rejects.toThrow(
      /Decryption failed: Unsupported encryption algorithm/
    )
    spy.mockRestore()
  })

  it('密码变更后原口令解不出新密文（口令绑定）', async () => {
    const enc = await encryptBackup('bound', EncryptionAlgorithm.AES256GCM, PW)
    await expect(decryptBackup(enc, EncryptionAlgorithm.AES256GCM, PW + '!')).rejects.toThrow()
  })
})

describe('T844 backup-encryption / generateEncryptionKey & validateEncryptionKey', () => {
  it('generateEncryptionKey 为 64 位小写 hex', () => {
    expect(generateEncryptionKey()).toMatch(/^[0-9a-f]{64}$/)
  })

  it('generateEncryptionKey 两次不相同', () => {
    expect(generateEncryptionKey()).not.toBe(generateEncryptionKey())
  })

  it('generateEncryptionKey 可直接用作 validateEncryptionKey 的合法输入', () => {
    expect(validateEncryptionKey(generateEncryptionKey())).toBe(true)
  })

  it.each([
    ['63 位 hex', 'a'.repeat(63), false],
    ['65 位 hex', 'a'.repeat(65), false],
    ['合法 64 位小写', 'a'.repeat(64), true],
    ['合法 64 位大写', 'A'.repeat(64), true],
    ['含非 hex 字符', 'g'.repeat(64), false],
    ['空串', '', false],
    ['含空格', ' '.repeat(64), false],
  ])('validateEncryptionKey: %s', (_label, key, expected) => {
    expect(validateEncryptionKey(key as string)).toBe(expected)
  })
})

describe('T844 backup-encryption / hashPassword & verifyPassword', () => {
  it('hashPassword 返回 64 hex hash + 32 hex salt', async () => {
    const { hash, salt } = await hashPassword('correct horse battery staple')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
  })

  it('同密码两次 hash 的 salt 不同（随机盐）', async () => {
    const a = await hashPassword('dup-password')
    const b = await hashPassword('dup-password')
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('verifyPassword：正确密码 true、错误密码 false', async () => {
    const { hash, salt } = await hashPassword('right-password')
    await expect(verifyPassword('right-password', hash, salt)).resolves.toBe(true)
    await expect(verifyPassword('wrong-password', hash, salt)).resolves.toBe(false)
  })

  it('verifyPassword：换盐验证 false', async () => {
    const { hash, salt } = await hashPassword('pw-one')
    const other = await hashPassword('pw-one')
    await expect(verifyPassword('pw-one', hash, other.salt)).resolves.toBe(false)
    await expect(verifyPassword('pw-one', hash, salt)).resolves.toBe(true)
  })

  it('verifyPassword：伪造全零 hash 为 false', async () => {
    const { salt } = await hashPassword('pw')
    await expect(verifyPassword('pw', '0'.repeat(64), salt)).resolves.toBe(false)
  })

  it('空密码可哈希且可验证（无长度策略校验，quirk 锁定）', async () => {
    const { hash, salt } = await hashPassword('')
    await expect(verifyPassword('', hash, salt)).resolves.toBe(true)
    await expect(verifyPassword('nonempty', hash, salt)).resolves.toBe(false)
  })

  it('Unicode 密码往返验证', async () => {
    const { hash, salt } = await hashPassword('密码🔑')
    await expect(verifyPassword('密码🔑', hash, salt)).resolves.toBe(true)
  })
})
