/**
 * R284-B — src/lib/backup/encryption.ts + compression.ts 分支覆盖补齐
 *
 * 目标（任务书 B）：
 *   - encryption.ts 分支覆盖 ≥97%（基线 85.71%）
 *   - compression.ts 分支覆盖 ≥97%（基线 88.88%）
 *
 * 基线未覆盖的两个分支点（两个文件各一处）都是 catch 里的
 * `error instanceof Error ? error.message : String(error)` 条件表达式的
 * **非 Error 分支**。生产代码只抛 Error 实例，测试走不到那一侧。
 *
 * 覆盖手法（不 mock node 内建模块 —— vitest 下 `vi.mock('zlib'/'crypto')`
 * 拦不住被测模块里的内建导入，改用**被测代码自身抛出的非 Error 值**）：
 *   传入一个 `toString()` 会抛字符串的对象作为「未知算法」。
 *   encryption.ts 的 `throw new Error(\`... ${algorithm}\`)` 会在模板字符串
 *   求值阶段先抛出该字符串；compression.ts 的 `String(algorithm)` 同理。
 *   两者最终都让 catch 收到一个非 Error 值 → 走 `String(error)` 那一侧。
 *
 * 覆盖的任务书分支点：
 *   - 算法分支：aes-256-gcm / aes-256-cbc / none / 未知算法（错误消息含算法名）
 *   - 密钥生成 / 密钥格式校验 / 密码哈希与校验（含空密码、Unicode 密码）
 *   - 错密钥 / 数据篡改 / 截断 / 非法 base64
 *   - 压缩算法分支：gzip / brotli / deflate / none / 未知算法
 *   - 往返一致性：空串、超长文本、中文 + emoji
 *   - 压缩比与预估大小的边界值
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  encryptBackup,
  decryptBackup,
  generateEncryptionKey,
  validateEncryptionKey,
  hashPassword,
  verifyPassword,
} from '../encryption'
import {
  compressBackup,
  decompressBackup,
  calculateCompressionRatio,
  estimateCompressedSize,
} from '../compression'
import { EncryptionAlgorithm, CompressionAlgorithm } from '../types'

const PW = 'r284-backup-password'
const WRONG = 'r284-wrong-password'

/**
 * 构造一个「未知算法」值：它不是枚举成员，且在字符串化时抛出**非 Error**。
 * 用于覆盖 catch 里 `error instanceof Error ? ... : String(error)` 的 else 侧。
 */
function throwingAlgorithm(payload: string): EncryptionAlgorithm & CompressionAlgorithm {
  return {
    toString() {
      throw payload
    },
  } as unknown as EncryptionAlgorithm & CompressionAlgorithm
}

/** 抑制生产代码 console.error 噪音（失败分支会打印完整堆栈）。 */
function silenceConsole(): () => void {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => spy.mockRestore()
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ===========================================================================
// encryption.ts
// ===========================================================================
describe('R284-B encryption / NONE 算法分支', () => {
  it('encryptBackup NONE 原样返回明文', async () => {
    await expect(encryptBackup('{"a":1}', EncryptionAlgorithm.NONE, PW)).resolves.toBe('{"a":1}')
  })

  it('decryptBackup NONE 原样返回（含空串）', async () => {
    await expect(decryptBackup('plain', EncryptionAlgorithm.NONE, PW)).resolves.toBe('plain')
    await expect(decryptBackup('', EncryptionAlgorithm.NONE, PW)).resolves.toBe('')
  })

  it('NONE 分支即使密码为空也不报错', async () => {
    await expect(encryptBackup('data', EncryptionAlgorithm.NONE, '')).resolves.toBe('data')
  })
})

describe('R284-B encryption / AES256GCM 分支', () => {
  it('往返：普通文本 / 中文 / emoji / 空串 / 超长文本', async () => {
    const cases = [
      '{"backup":true}',
      '备份数据中文内容',
      'emoji 🚀🔐 测试',
      '',
      'x'.repeat(20000),
    ]
    for (const data of cases) {
      const enc = await encryptBackup(data, EncryptionAlgorithm.AES256GCM, PW)
      await expect(decryptBackup(enc, EncryptionAlgorithm.AES256GCM, PW)).resolves.toBe(data)
    }
  })

  it('密文布局为 salt(16)+iv(16)+ciphertext+tag(16)', async () => {
    const enc = await encryptBackup('0123456789', EncryptionAlgorithm.AES256GCM, PW)
    const combined = Buffer.from(enc, 'base64')
    expect(combined.length).toBe(16 + 16 + 10 + 16)
  })

  it('同明文两次加密结果不同（随机 salt/iv）', async () => {
    const a = await encryptBackup('same', EncryptionAlgorithm.AES256GCM, PW)
    const b = await encryptBackup('same', EncryptionAlgorithm.AES256GCM, PW)
    expect(a).not.toBe(b)
  })

  it('错口令解密抛 Decryption failed（GCM 认证失败）', async () => {
    const restore = silenceConsole()
    const enc = await encryptBackup('secret', EncryptionAlgorithm.AES256GCM, PW)
    await expect(decryptBackup(enc, EncryptionAlgorithm.AES256GCM, WRONG)).rejects.toThrow(
      /Decryption failed/
    )
    restore()
  })

  it('篡改密文体首字节必抛错', async () => {
    const restore = silenceConsole()
    const enc = await encryptBackup('tamper-body', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[32] ^= 0xff
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow(
      /Decryption failed/
    )
    restore()
  })

  it('篡改 authTag 必抛错', async () => {
    const restore = silenceConsole()
    const enc = await encryptBackup('tamper-tag', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[buf.length - 1] ^= 0xff
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow(
      /Decryption failed/
    )
    restore()
  })

  it('截断密文必抛错', async () => {
    const restore = silenceConsole()
    const enc = await encryptBackup('truncate-payload', EncryptionAlgorithm.AES256GCM, PW)
    const buf = Buffer.from(enc, 'base64').subarray(0, 40)
    await expect(decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow(
      /Decryption failed/
    )
    restore()
  })

  it('空串 / 非法 base64 密文必抛错', async () => {
    const restore = silenceConsole()
    await expect(decryptBackup('', EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow(
      /Decryption failed/
    )
    await expect(decryptBackup('@@@not-base64@@@', EncryptionAlgorithm.AES256GCM, PW)).rejects.toThrow(
      /Decryption failed/
    )
    restore()
  })

  it('GCM 密文换 CBC 解必不等于原文（跨算法不静默成功）', async () => {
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

describe('R284-B encryption / AES256CBC 分支', () => {
  it('往返：普通文本 / 中文 / 16 字节边界 / 超长文本', async () => {
    const cases = ['{"a":1}', '中文备份', 'a'.repeat(16), 'z'.repeat(10000)]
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
    const restore = silenceConsole()
    const enc = await encryptBackup('cbc-secret', EncryptionAlgorithm.AES256CBC, PW)
    let result: string | undefined
    try {
      result = await decryptBackup(enc, EncryptionAlgorithm.AES256CBC, WRONG)
    } catch {
      result = undefined
    }
    expect(result).not.toBe('cbc-secret')
    restore()
  })

  it('篡改末字节要么抛错要么不等于原文', async () => {
    const restore = silenceConsole()
    const enc = await encryptBackup('cbc-tail', EncryptionAlgorithm.AES256CBC, PW)
    const buf = Buffer.from(enc, 'base64')
    buf[buf.length - 1] ^= 0xff
    let result: string | undefined
    try {
      result = await decryptBackup(buf.toString('base64'), EncryptionAlgorithm.AES256CBC, PW)
    } catch {
      result = undefined
    }
    expect(result).not.toBe('cbc-tail')
    restore()
  })
})

describe('R284-B encryption / 未知算法分支', () => {
  it('encryptBackup 未知算法抛错且消息含算法名', async () => {
    const restore = silenceConsole()
    await expect(
      encryptBackup('data', 'aes-128-xyz' as EncryptionAlgorithm, PW)
    ).rejects.toThrow(/Encryption failed: Unsupported encryption algorithm: aes-128-xyz/)
    restore()
  })

  it('decryptBackup 未知算法抛错且消息含算法名', async () => {
    const restore = silenceConsole()
    await expect(
      decryptBackup('data', 'rot13' as EncryptionAlgorithm, PW)
    ).rejects.toThrow(/Decryption failed: Unsupported encryption algorithm: rot13/)
    restore()
  })

  it('未知算法不会静默返回明文', async () => {
    const restore = silenceConsole()
    await expect(
      encryptBackup('plaintext-leak', 'unknown' as EncryptionAlgorithm, PW)
    ).rejects.toThrow()
    restore()
  })
})

describe('R284-B encryption / 非 Error 抛出值分支（String(error) 侧）', () => {
  it('encryptBackup 收到非 Error 抛出值时按 String(error) 拼进消息', async () => {
    const restore = silenceConsole()
    const alg = throwingAlgorithm('r284-encryption-non-error')
    await expect(encryptBackup('data', alg, PW)).rejects.toThrow(
      /Encryption failed: r284-encryption-non-error/
    )
    restore()
  })

  it('decryptBackup 收到非 Error 抛出值时按 String(error) 拼进消息', async () => {
    const restore = silenceConsole()
    const alg = throwingAlgorithm('r284-decryption-non-error')
    await expect(decryptBackup('data', alg, PW)).rejects.toThrow(
      /Decryption failed: r284-decryption-non-error/
    )
    restore()
  })
})

describe('R284-B encryption / 密钥生成与校验', () => {
  it('generateEncryptionKey 返回 64 位小写 hex（32 字节）', () => {
    const key = generateEncryptionKey()
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(Buffer.from(key, 'hex')).toHaveLength(32)
  })

  it('generateEncryptionKey 两次调用结果不同', () => {
    expect(generateEncryptionKey()).not.toBe(generateEncryptionKey())
  })

  it('generateEncryptionKey 的输出可直接通过 validateEncryptionKey', () => {
    expect(validateEncryptionKey(generateEncryptionKey())).toBe(true)
  })

  it.each([
    ['64 位小写 hex', 'a'.repeat(64), true],
    ['64 位大写 hex', 'A'.repeat(64), true],
    ['混合大小写 hex', 'aB'.repeat(32), true],
    ['63 位（奇数长度）', 'a'.repeat(63), false],
    ['65 位（奇数长度）', 'a'.repeat(65), false],
    ['32 位（过短）', 'a'.repeat(32), false],
    ['含非 hex 字符', 'g'.repeat(64), false],
    ['含短横线', '-'.repeat(64), false],
    ['含空格', ' '.repeat(64), false],
    ['空串', '', false],
  ])('validateEncryptionKey：%s -> %s', (_label, key, expected) => {
    expect(validateEncryptionKey(key)).toBe(expected)
  })
})

describe('R284-B encryption / 密码哈希与校验', () => {
  it('hashPassword 返回 64 位 hash 与 32 位 salt', async () => {
    const { hash, salt } = await hashPassword('correct horse battery staple')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
  })

  it('同密码两次 hash 的 salt 与 hash 均不同', async () => {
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

  it('verifyPassword：换一个盐验证为 false', async () => {
    const { hash, salt } = await hashPassword('pw-one')
    const other = await hashPassword('pw-one')
    await expect(verifyPassword('pw-one', hash, other.salt)).resolves.toBe(false)
    await expect(verifyPassword('pw-one', hash, salt)).resolves.toBe(true)
  })

  it('verifyPassword：伪造的全零 hash 为 false', async () => {
    const { salt } = await hashPassword('pw')
    await expect(verifyPassword('pw', '0'.repeat(64), salt)).resolves.toBe(false)
  })

  it('空密码可哈希且可验证（与源码行为一致：无长度策略）', async () => {
    const { hash, salt } = await hashPassword('')
    await expect(verifyPassword('', hash, salt)).resolves.toBe(true)
    await expect(verifyPassword('nonempty', hash, salt)).resolves.toBe(false)
  })

  it('Unicode 密码（中文 + emoji）往返验证', async () => {
    const { hash, salt } = await hashPassword('密码🔑')
    await expect(verifyPassword('密码🔑', hash, salt)).resolves.toBe(true)
    await expect(verifyPassword('密码🔐', hash, salt)).resolves.toBe(false)
  })
})

// ===========================================================================
// compression.ts
// ===========================================================================
describe('R284-B compression / NONE 算法分支', () => {
  it('compressBackup NONE 原样返回明文', async () => {
    await expect(compressBackup('data', CompressionAlgorithm.NONE)).resolves.toBe('data')
  })

  it('decompressBackup NONE 原样返回（含空串）', async () => {
    await expect(decompressBackup('data', CompressionAlgorithm.NONE)).resolves.toBe('data')
    await expect(decompressBackup('', CompressionAlgorithm.NONE)).resolves.toBe('')
  })
})

describe('R284-B compression / GZIP 分支', () => {
  it('往返：普通文本 / 中文 / emoji / 空串 / 超长文本', async () => {
    const cases = ['{"a":1}', '备份压缩中文', 'emoji 🚀🗜️', '', 'y'.repeat(50000)]
    for (const data of cases) {
      const compressed = await compressBackup(data, CompressionAlgorithm.GZIP)
      await expect(decompressBackup(compressed, CompressionAlgorithm.GZIP)).resolves.toBe(data)
    }
  })

  it('压缩结果为 base64 且对重复内容显著变小', async () => {
    const original = 'A'.repeat(5000)
    const compressed = await compressBackup(original, CompressionAlgorithm.GZIP)
    expect(compressed).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(Buffer.from(compressed, 'base64').length).toBeLessThan(original.length)
  })

  it('对非 gzip 数据解压必抛 Decompression failed', async () => {
    const restore = silenceConsole()
    await expect(decompressBackup('not-gzip-data', CompressionAlgorithm.GZIP)).rejects.toThrow(
      /Decompression failed/
    )
    restore()
  })
})

describe('R284-B compression / BROTLI 分支', () => {
  it('往返：普通文本 / 中文 / emoji / 空串 / 超长文本', async () => {
    const cases = ['{"a":1}', '备份压缩中文', 'emoji 🚀🗜️', '', 'q'.repeat(50000)]
    for (const data of cases) {
      const compressed = await compressBackup(data, CompressionAlgorithm.BROTLI)
      await expect(decompressBackup(compressed, CompressionAlgorithm.BROTLI)).resolves.toBe(data)
    }
  })

  it('压缩结果为 base64 且对重复内容显著变小', async () => {
    const original = 'B'.repeat(5000)
    const compressed = await compressBackup(original, CompressionAlgorithm.BROTLI)
    expect(compressed).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(Buffer.from(compressed, 'base64').length).toBeLessThan(original.length)
  })
})

describe('R284-B compression / DEFLATE 分支', () => {
  it('往返：普通文本 / 中文 / emoji / 空串 / 超长文本', async () => {
    const cases = ['{"a":1}', '备份压缩中文', 'emoji 🚀🗜️', '', 'w'.repeat(50000)]
    for (const data of cases) {
      const compressed = await compressBackup(data, CompressionAlgorithm.DEFLATE)
      await expect(decompressBackup(compressed, CompressionAlgorithm.DEFLATE)).resolves.toBe(data)
    }
  })

  it('压缩结果为 base64 且对重复内容显著变小', async () => {
    const original = 'C'.repeat(5000)
    const compressed = await compressBackup(original, CompressionAlgorithm.DEFLATE)
    expect(compressed).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(Buffer.from(compressed, 'base64').length).toBeLessThan(original.length)
  })

  it('gzip 密文用 deflate 解必失败（跨算法不静默成功）', async () => {
    const restore = silenceConsole()
    const gz = await compressBackup('cross-algo', CompressionAlgorithm.GZIP)
    await expect(decompressBackup(gz, CompressionAlgorithm.DEFLATE)).rejects.toThrow(
      /Decompression failed/
    )
    restore()
  })
})

describe('R284-B compression / 未知算法分支', () => {
  it('compressBackup 未知算法抛错且消息含算法名', async () => {
    const restore = silenceConsole()
    await expect(
      compressBackup('data', 'lzma' as CompressionAlgorithm)
    ).rejects.toThrow(/Compression failed: Unsupported compression algorithm: lzma/)
    restore()
  })

  it('decompressBackup 未知算法抛错且消息含算法名', async () => {
    const restore = silenceConsole()
    await expect(
      decompressBackup('data', 'lzma' as CompressionAlgorithm)
    ).rejects.toThrow(/Decompression failed: Unsupported compression algorithm: lzma/)
    restore()
  })

  it('未知算法不会静默返回明文', async () => {
    const restore = silenceConsole()
    await expect(compressBackup('plaintext-leak', 'x' as CompressionAlgorithm)).rejects.toThrow()
    await expect(decompressBackup('plaintext-leak', 'x' as CompressionAlgorithm)).rejects.toThrow()
    restore()
  })
})

describe('R284-B compression / 非 Error 抛出值分支（String(error) 侧）', () => {
  it('compressBackup 收到非 Error 抛出值时按 String(error) 拼进消息', async () => {
    const restore = silenceConsole()
    const alg = throwingAlgorithm('r284-compression-non-error')
    await expect(compressBackup('data', alg)).rejects.toThrow(
      /Compression failed: r284-compression-non-error/
    )
    restore()
  })

  it('decompressBackup 收到非 Error 抛出值时按 String(error) 拼进消息', async () => {
    const restore = silenceConsole()
    const alg = throwingAlgorithm('r284-decompression-non-error')
    await expect(decompressBackup('data', alg)).rejects.toThrow(
      /Decompression failed: r284-decompression-non-error/
    )
    restore()
  })
})

describe('R284-B compression / calculateCompressionRatio 边界', () => {
  it('originalSize 为 0 时返回 0', () => {
    expect(calculateCompressionRatio(0, 0)).toBe(0)
    expect(calculateCompressionRatio(0, 100)).toBe(0)
  })

  it('compressedSize 为 0 时返回 100（完全压缩）', () => {
    expect(calculateCompressionRatio(1000, 0)).toBe(100)
  })

  it('压缩后更大时返回负值', () => {
    expect(calculateCompressionRatio(100, 150)).toBe(-50)
  })

  it('压缩后与原大小相等时返回 0', () => {
    expect(calculateCompressionRatio(100, 100)).toBe(0)
  })

  it('压缩一半时返回 50', () => {
    expect(calculateCompressionRatio(1000, 500)).toBe(50)
  })
})

describe('R284-B compression / estimateCompressedSize 边界', () => {
  it('size 为 0 时返回 0', () => {
    expect(estimateCompressedSize(0, CompressionAlgorithm.GZIP)).toBe(0)
    expect(estimateCompressedSize(0, CompressionAlgorithm.NONE)).toBe(0)
  })

  it('size 为负数时返回负值（向上取整）', () => {
    expect(estimateCompressedSize(-100, CompressionAlgorithm.GZIP)).toBe(-30)
    expect(estimateCompressedSize(-100, CompressionAlgorithm.NONE)).toBe(-100)
  })

  it('NONE 保持原始大小', () => {
    expect(estimateCompressedSize(1000, CompressionAlgorithm.NONE)).toBe(1000)
  })

  it('GZIP / BROTLI / DEFLATE 按各自比例估算并向上取整', () => {
    expect(estimateCompressedSize(1000, CompressionAlgorithm.GZIP)).toBe(300)
    expect(estimateCompressedSize(1000, CompressionAlgorithm.BROTLI)).toBe(250)
    expect(estimateCompressedSize(1000, CompressionAlgorithm.DEFLATE)).toBe(350)
    expect(estimateCompressedSize(101, CompressionAlgorithm.GZIP)).toBe(31)
  })

  it('估算值恒不大于原始大小（压缩算法）', () => {
    for (const algo of [
      CompressionAlgorithm.GZIP,
      CompressionAlgorithm.BROTLI,
      CompressionAlgorithm.DEFLATE,
    ]) {
      expect(estimateCompressedSize(12345, algo)).toBeLessThan(12345)
    }
  })
})
