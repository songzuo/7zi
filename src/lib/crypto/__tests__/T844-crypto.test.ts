/**
 * T844 — src/lib/crypto/index.ts（API Key 加解密 / 敏感数据 / 令牌 / UUID）
 *
 * 被测模块两版并存于两个副本树：
 *  - v2（部署树 /root/7zi-project）：AES-256-GCM + scrypt，每密钥独立盐，
 *    密文 5 段 `v2:salt:iv:tag:cipher`，输入校验严格（空值抛错），
 *    且模块额外导出 CRYPTO_ERRORS。
 *  - v1（本工作副本）：AES-256-CBC + 固定盐 'salt'（历史格式），
 *    密文 2 段 `iv:cipher`，无输入校验，并导出 decryptLegacyApiKey。
 *
 * 本文件以运行时能力探测（`'CRYPTO_ERRORS' in mod`）区分两版，
 * 分支断言各版的真实契约，其余与版本无关的契约（往返、篡改、错密钥、
 * 格式非法、密钥环境变量、令牌/UUID）两版统一断言。
 * 因此同一份文件可双树一致地跑绿（已在报告中记录）。
 *
 * 桩面：仅桩 process.env（vi.stubEnv）；加解密/scrypt/随机数全部真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as cryptoModule from '../index'
import {
  encryptApiKey,
  decryptApiKey,
  getEncryptionSecret,
  generateSecureToken,
  generateUUID,
  encryptSensitiveData,
  decryptSensitiveData,
} from '../index'

const mod = cryptoModule as unknown as Record<string, unknown>
/** true = v2（GCM+独立盐+严格校验）；false = v1（CBC+固定盐 legacy） */
const IS_V2 = 'CRYPTO_ERRORS' in mod
const SECRET_A = 't844-secret-a-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const SECRET_B = 't844-secret-b-bbbbbbbbbbbbbbbbbbbbbbbbbbbb'

beforeEach(() => {
  vi.stubEnv('AGENT_ENCRYPTION_SECRET', SECRET_A)
  vi.stubEnv('JWT_SECRET', SECRET_B)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('T844 crypto / 版本探测', () => {
  it.skipIf(IS_V2)('工作副本（v1）不导出 CRYPTO_ERRORS，也不导出 decryptLegacyApiKey（仅部署树 v2 内部有 decryptLegacy）', () => {
    expect(mod.CRYPTO_ERRORS).toBeUndefined()
    expect(mod.decryptLegacyApiKey).toBeUndefined()
  })

  it('同一明文的密文必为随机形态（两次加密结果不同）', () => {
    const e1 = encryptApiKey('hello-world', SECRET_A)
    const e2 = encryptApiKey('hello-world', SECRET_A)
    expect(e1).not.toBe(e2)
    // 随机段位置：v1 为首段(iv)，v2 为第二段(salt)（首段恒 'v2'）
    const segIdx = IS_V2 ? 1 : 0
    expect(e1.split(':')[segIdx]).not.toBe(e2.split(':')[segIdx])
  })

  it('encryptApiKey/decryptApiKey 往返（两版统一契约）', () => {
    const cases = ['hello-world', 'sk-live-1234567890abcdef', '含中文与空格的敏感数据 🌍']
    for (const plaintext of cases) {
      expect(decryptApiKey(encryptApiKey(plaintext, SECRET_A), SECRET_A)).toBe(plaintext)
    }
  })

  it('用错密钥解密必抛错（两版统一契约）', () => {
    const encrypted = encryptApiKey('top-secret', SECRET_A)
    expect(() => decryptApiKey(encrypted, SECRET_B)).toThrow()
  })

  it('篡改密文末字节必抛错（两版统一契约）', () => {
    const encrypted = encryptApiKey('tamper-me', SECRET_A)
    const last = encrypted.slice(-1)
    const tampered = encrypted.slice(0, -1) + (last === '0' ? '1' : '0')
    expect(() => decryptApiKey(tampered, SECRET_A)).toThrow()
  })

  it('篡改 IV 首字节：v2(GCM) 抛错；v1(CBC 无 MAC) 解出垃圾且不等于原文（quirk 锁定）', () => {
    const encrypted = encryptApiKey('iv-tamper-check-payload', SECRET_A)
    const parts = encrypted.split(':')
    // v1: [iv, cipher]，v2: [v2, salt, iv, tag, cipher]
    const ivIdx = IS_V2 ? 2 : 0
    const first = parts[ivIdx][0]
    parts[ivIdx] = (first === '0' ? '1' : '0') + parts[ivIdx].slice(1)
    const tampered = parts.join(':')
    if (IS_V2) {
      expect(() => decryptApiKey(tampered, SECRET_A)).toThrow()
    } else {
      let out: string | undefined
      try {
        out = decryptApiKey(tampered, SECRET_A)
      } catch {
        out = undefined
      }
      expect(out).not.toBe('iv-tamper-check-payload')
    }
  })

  it.each(['', 'not-a-ciphertext', 'abc:def', 'a:b:c', 'zzzz:yyyy'])(
    '非法格式密文必抛错: %p',
    (bad) => {
      expect(() => decryptApiKey(bad, SECRET_A)).toThrow()
    }
  )
})

describe('T844 crypto / v2 驱动格式', () => {
  it.skipIf(!IS_V2)('v2 密文格式为 5 段且以 v2: 开头', () => {
    const enc = encryptApiKey('format-check', SECRET_A)
    expect(enc.startsWith('v2:')).toBe(true)
    expect(enc.split(':')).toHaveLength(5)
  })

  it.skipIf(IS_V2)('v1 密文格式为 2 段且 IV 段为 32 位 hex', () => {
    const enc = encryptApiKey('format-check', SECRET_A)
    const parts = enc.split(':')
    expect(parts).toHaveLength(2)
    expect(parts[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(parts[1]).toMatch(/^[0-9a-f]+$/)
  })

  it.skipIf(IS_V2)('v1 decryptLegacyApiKey 在工作副本不存在（部署树 v2 才有）', () => {
    // 工作副本导出的是 decryptApiKey/decryptSensitiveData；
    // decryptLegacyApiKey 仅部署树 v2 存在 —— 分支断言只锁存在性，
    // 不冒充其在 v1 中可达（skipIf 已隔离到部署树运行）。
    expect(mod.decryptLegacyApiKey).toBeUndefined()
  })

  it.skipIf(!IS_V2)('v2 空明文 / 空密钥均抛 CRYPTO_ERRORS 对应错误', () => {
    const errs = mod.CRYPTO_ERRORS as Record<string, string>
    expect(() => encryptApiKey('', SECRET_A)).toThrow(errs.EMPTY_API_KEY)
    expect(() => encryptApiKey('x', '')).toThrow(errs.EMPTY_SECRET)
    expect(() => decryptApiKey('', SECRET_A)).toThrow(errs.EMPTY_ENCRYPTED_KEY)
    expect(() => decryptApiKey(encryptApiKey('x', SECRET_A), '')).toThrow(errs.EMPTY_SECRET)
  })

  it.skipIf(IS_V2)('v1 空明文不抛错、往返为空串（quirk 锁定）', () => {
    const enc = encryptApiKey('', SECRET_A)
    expect(decryptApiKey(enc, SECRET_A)).toBe('')
  })

  it.skipIf(!IS_V2)('v2 篡改 ATUH TAG 必失败（翻转 tag 首字节）', () => {
    const enc = encryptApiKey('tag-check', SECRET_A)
    const parts = enc.split(':')
    const first = parts[3][0]
    parts[3] = (first === '0' ? '1' : '0') + parts[3].slice(1)
    expect(() => decryptApiKey(parts.join(':'), SECRET_A)).toThrow()
  })

  it.skipIf(!IS_V2)('v2 篡改盐必失败', () => {
    const enc = encryptApiKey('salt-check', SECRET_A)
    const parts = enc.split(':')
    const first = parts[1][0]
    parts[1] = (first === '0' ? '1' : '0') + parts[1].slice(1)
    expect(() => decryptApiKey(parts.join(':'), SECRET_A)).toThrow()
  })

  it.skipIf(IS_V2)('v1 固定盐结构：同 IV+key 的密文尾与明文长度一致（无 GCM tag 段）', () => {
    // 2 段结构已在格式用例锁死；这里补充：密文体长度为明文长度向上取整到 16 的倍数
    const enc = encryptApiKey('a'.repeat(17), SECRET_A)
    const body = enc.split(':')[1]
    expect(body.length).toBe(64) // (17→32字节 padding) * 2 hex
  })
})

describe('T844 crypto / getEncryptionSecret', () => {
  it('AGENT_ENCRYPTION_SECRET 优先于 JWT_SECRET', () => {
    expect(getEncryptionSecret()).toBe(SECRET_A)
  })

  it('AGENT_ENCRYPTION_SECRET 为空串时回退到 JWT_SECRET（两版同源逻辑）', () => {
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', '')
    expect(getEncryptionSecret()).toBe(SECRET_B)
  })

  it('两者皆缺省时抛错', () => {
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', '')
    vi.stubEnv('JWT_SECRET', '')
    expect(() => getEncryptionSecret()).toThrow(
      'AGENT_ENCRYPTION_SECRET or JWT_SECRET environment variable is required'
    )
  })

  it('短于 32 位补 0 垫齐；等于/长于 32 位原样返回', () => {
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', 'short')
    vi.stubEnv('JWT_SECRET', SECRET_B)
    expect(getEncryptionSecret()).toBe('short' + '0'.repeat(27))
    expect(getEncryptionSecret()).toHaveLength(32)

    const exact32 = 'x'.repeat(32)
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', exact32)
    expect(getEncryptionSecret()).toBe(exact32)

    const long56 = 'y'.repeat(56)
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', long56)
    expect(getEncryptionSecret()).toBe(long56)
  })
})

describe('T844 crypto / encryptSensitiveData · decryptSensitiveData', () => {
  it('显式 secret 往返', () => {
    const data = 'password=hunter2'
    expect(decryptSensitiveData(encryptSensitiveData(data, SECRET_B), SECRET_B)).toBe(data)
  })

  it('不给 secret 时自动取环境变量密钥往返', () => {
    const data = 'env-resolved-data'
    const enc = encryptSensitiveData(data)
    expect(decryptSensitiveData(enc)).toBe(data)
  })

  it('空串 secret 与环境密钥互通（v1/v2 共通：空串走环境）', () => {
    // v1: `secret || getEncryptionSecret()` — 空串为 falsy，走环境。
    // v2 分支：显式 secret='' 抛 EMPTY_SECRET（见上方版本用例）。
    if (IS_V2) {
      expect(() => encryptSensitiveData('x', '')).toThrow()
    } else {
      const enc = encryptSensitiveData('empty-secret-data', '')
      expect(decryptSensitiveData(enc)).toBe('empty-secret-data')
    }
  })

  it('错误密钥解密必抛错', () => {
    const enc = encryptSensitiveData('sensitive', SECRET_A)
    expect(() => decryptSensitiveData(enc, SECRET_B)).toThrow()
  })

  it('密文含冒号的明文往返（结构边界）', () => {
    const data = 'a:b:c:d:e'
    expect(decryptSensitiveData(encryptSensitiveData(data, SECRET_A), SECRET_A)).toBe(data)
  })

  it('长文本（10KB）往返', () => {
    const data = '长文本'.repeat(2000)
    expect(decryptSensitiveData(encryptSensitiveData(data, SECRET_A), SECRET_A)).toBe(data)
  })

  it('解密非法密文抛错', () => {
    expect(() => decryptSensitiveData('garbage-only', SECRET_A)).toThrow()
  })
})

describe('T844 crypto / generateSecureToken & generateUUID', () => {
  it('generateSecureToken 长度 64 且为小写 hex', () => {
    const t = generateSecureToken()
    expect(t).toHaveLength(64)
    expect(t).toMatch(/^[0-9a-f]{64}$/)
  })

  it('generateSecureToken 两次不相同', () => {
    expect(generateSecureToken()).not.toBe(generateSecureToken())
  })

  it('generateUUID 为合法 UUID v4', () => {
    expect(generateUUID()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
  })

  it('generateUUID 两次不相同', () => {
    expect(generateUUID()).not.toBe(generateUUID())
  })
})

describe('T844 crypto / 边界', () => {
  it('明文精确等于 16 字节时 CBC 需额外 padding 块也能往返（v1）/ GCM 往返（v2）', () => {
    const data = 'a'.repeat(16)
    expect(decryptApiKey(encryptApiKey(data, SECRET_A), SECRET_A)).toBe(data)
  })

  it('明文为 1 字节往返', () => {
    expect(decryptApiKey(encryptApiKey('x', SECRET_A), SECRET_A)).toBe('x')
  })

  it('明文为纯冒号往返', () => {
    expect(decryptApiKey(encryptApiKey('::::', SECRET_A), SECRET_A)).toBe('::::')
  })

  it('密文不包含明文子串', () => {
    const plaintext = 'plaintext-should-not-appear'
    expect(encryptApiKey(plaintext, SECRET_A)).not.toContain(plaintext)
  })

  it('跨密钥加密结果互不通用（用 B 加密、用 A 解必失败）', () => {
    const enc = encryptApiKey('cross-check', SECRET_B)
    expect(() => decryptApiKey(enc, SECRET_A)).toThrow()
  })

  it('截断密文必抛错（砍掉尾部 hex）', () => {
    const enc = encryptApiKey('truncate-me-now', SECRET_A)
    expect(() => decryptApiKey(enc.slice(0, -2), SECRET_A)).toThrow()
  })

  it('空串解密必抛错（两版统一）', () => {
    expect(() => decryptApiKey('', SECRET_A)).toThrow()
  })

  it('多余冒号段：v2 格式校验拒绝；v1 只取首两段、尾段忽略（quirk 锁定）', () => {
    const enc = encryptApiKey('extra-segments', SECRET_A)
    if (IS_V2) {
      expect(() => decryptApiKey(`${enc}:extra`, SECRET_A)).toThrow()
    } else {
      // v1 解构仅取 [ivHex, encrypted]，尾段 :extra 在 encrypted 之外被忽略
      expect(decryptApiKey(`${enc}:extra`, SECRET_A)).toBe('extra-segments')
    }
  })
})
