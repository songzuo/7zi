/**
 * T844 — src/lib/security/encryption.ts（租户加密服务 / 密钥轮换 / 字段加解密）
 *
 * 双树实现分叉（已在报告中记录）：
 *  - 工作副本（keyring 版）：`tenant_keys.encrypted_key` 为多版本 keyring blob，
 *    轮换只追加新版本 → 旧数据可解；字段密文带 keyId（4段）；decryptField
 *    失败默认抛 EncryptionDecryptionError；空明文往返成立；非字符串字段抛 TypeError。
 *  - 部署树（单密钥版）：轮换直接覆盖旧密钥 → 旧字段密文不可解（静默跳过）；
 *    decryptField 失败仅打日志、保留密文（不抛）；空明文密文因正文为空被
 *    parse 判为格式非法；非字符串字段被静默跳过。
 *
 * 本文件以能力探测（`EncryptionDecryptionError` 是否导出）分流断言，
 * 其余共有契约（往返、篡改、错密钥、租户隔离、标记生命周期、批处理）两版统一。
 *
 * 桩面：仅边界 `db`（语义化内存 fake，维护 tenant_keys 表）与 env。
 * AES-GCM / scrypt / 随机数全部真跑。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as encryptionModule from '../encryption'

type TenantKeyRowExisting = { id: string; tenant_id: string; encrypted_key: string }

const { dbState } = vi.hoisted(() => {
  process.env.ENCRYPTION_MASTER_KEY = 'a'.repeat(64)
  return { dbState: { rows: [] as TenantKeyRowExisting[] } }
})

vi.mock('@/lib/db', () => {
  const rows = dbState.rows

  const fakeDb = {
    async get(sql: string, params?: unknown[]): Promise<Record<string, unknown> | null> {
      if (!/from\s+tenant_keys/i.test(sql)) {
        throw new Error(`fake db: unsupported SELECT: ${sql}`)
      }
      const tenantId = params?.[0]
      const row = rows.find(r => r.tenant_id === tenantId)
      if (!row) return null
      return { encrypted_key: row.encrypted_key }
    },

    async exec(
      sql: string,
      params?: unknown[]
    ): Promise<{ changes: number; lastInsertRowid?: number }> {
      if (/insert\s+into\s+tenant_keys/i.test(sql)) {
        const [id, tenantId, encryptedKey] = params ?? []
        rows.push({
          id: String(id),
          tenant_id: String(tenantId),
          encrypted_key: String(encryptedKey),
        })
        return { changes: 1, lastInsertRowid: rows.length }
      }

      if (/update\s+tenant_keys/i.test(sql)) {
        const [encryptedKey, _updatedAt, tenantId] = params ?? []
        let changes = 0
        for (const row of rows) {
          if (row.tenant_id === tenantId) {
            row.encrypted_key = String(encryptedKey)
            changes++
          }
        }
        return { changes }
      }

      throw new Error(`fake db: unsupported statement: ${sql}`)
    },
  }

  return { db: fakeDb }
})

import { EncryptionService } from '../encryption'

const mod = encryptionModule as unknown as Record<string, unknown>
/** true = keyring 版（工作副本）；false = 单密钥版（部署树） */
const IS_KEYRING = 'EncryptionDecryptionError' in mod

const TENANT_A = 't844-tenant-a'
const TENANT_B = 't844-tenant-b'

beforeEach(() => {
  dbState.rows.length = 0
})

function tamperLastByte(ciphertext: string): string {
  const last = ciphertext.slice(-1)
  return ciphertext.slice(0, -1) + (last === '0' ? '1' : '0')
}

describe('T844 encryption / 版本探测', () => {
  it('导出 EncryptionDecryptionError ⇔ keyring 版', () => {
    if (IS_KEYRING) {
      expect(typeof mod.EncryptionDecryptionError).toBe('function')
      const err = new (mod.EncryptionDecryptionError as never)( 'f', 't', new Error('cause'))
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).name).toBe('EncryptionDecryptionError')
    } else {
      expect(mod.EncryptionDecryptionError).toBeUndefined()
    }
  })

  it('单例 encryptionService 存在（两版共有）', () => {
    expect(mod.encryptionService).toBeDefined()
  })
})

describe('T844 encryption / 基础 encrypt·decrypt（主密钥）', () => {
  let service: EncryptionService
  beforeEach(() => {
    service = new EncryptionService()
  })

  it('往返：普通 / 中文 / 长文本', () => {
    const cases = ['hello', '敏感数据-字段值', 'x'.repeat(5000)]
    for (const plaintext of cases) {
      expect(service.decrypt(service.encrypt(plaintext))).toBe(plaintext)
    }
  })

  it('同明文两次密文不同（随机 IV）且均可解', () => {
    const a = service.encrypt('same-input')
    const b = service.encrypt('same-input')
    expect(a).not.toBe(b)
    expect(service.decrypt(a)).toBe('same-input')
    expect(service.decrypt(b)).toBe('same-input')
  })

  it('密文为 iv:tag:cipher 三段且各段为 hex', () => {
    const parts = service.encrypt('structure').split(':')
    expect(parts).toHaveLength(3)
    for (const p of parts) expect(p).toMatch(/^[0-9a-f]+$/)
  })

  it('错密钥（显式 tenantKey）解密抛错', () => {
    const keyA = 'a'.repeat(64)
    const keyB = 'b'.repeat(64)
    const enc = service.encrypt('with-key', keyA)
    expect(service.decrypt(enc, keyA)).toBe('with-key')
    expect(() => service.decrypt(enc, keyB)).toThrow()
  })

  it('篡改密文体必抛错（GCM authTag）', () => {
    const enc = service.encrypt('tamper-target')
    expect(() => service.decrypt(tamperLastByte(enc))).toThrow()
  })

  it('篡改 authTag 必抛错', () => {
    const parts = service.encrypt('tamper-tag').split(':')
    parts[1] = (parts[1][0] === '0' ? '1' : '0') + parts[1].slice(1)
    expect(() => service.decrypt(parts.join(':'))).toThrow()
  })

  it.each(['', 'garbage', 'a:b', 'a:b:c:d:e', '::'])(
    '非法格式密文必抛错（文案两版不同，仅断言抛错）: %p',
    (bad) => {
      // keyring 版多段校验抛 'Invalid ciphertext format'；
      // 单密钥版对 a:b:c:d:e 只解构前三段、落到 IV 长度错
      // 'Invalid initialization vector'。两版均抛错。
      expect(() => service.decrypt(bad)).toThrow()
    }
  )

  it('空明文往返（keyring 版成立；单密钥版解析期即拒绝空正文）', () => {
    const enc = service.encrypt('')
    if (IS_KEYRING) {
      expect(enc.split(':')).toHaveLength(3)
      expect(service.decrypt(enc)).toBe('')
    } else {
      // 单密钥版 parse 要求 encrypted 非空 → 空明文密文不可解
      expect(() => service.decrypt(enc)).toThrow('Invalid ciphertext format')
    }
  })

  it('带 keyId 的密文（4段）在 keyring 版可解；单密钥版格式错位必抛', () => {
    const key = 'c'.repeat(64)
    const enc4 = service.encrypt('key-id-data', key, 'v9')
    if (IS_KEYRING) {
      expect(enc4.split(':')).toHaveLength(4)
      expect(enc4.startsWith('v9:')).toBe(true)
      expect(service.decrypt(enc4, key)).toBe('key-id-data')
    } else {
      // 单密钥版 encrypt 忽略第三参，输出 3 段
      expect(enc4.split(':')).toHaveLength(3)
      expect(service.decrypt(enc4, key)).toBe('key-id-data')
    }
  })
})

describe('T844 encryption / 主密钥来源', () => {
  it('无 ENCRYPTION_MASTER_KEY 时自动生成（64 hex）', () => {
    const saved = process.env.ENCRYPTION_MASTER_KEY
    delete process.env.ENCRYPTION_MASTER_KEY
    try {
      const s1 = new EncryptionService()
      const enc = s1.encrypt('auto-master')
      // 同实例能解（自动生成的主密钥在实例内稳定）
      expect(s1.decrypt(enc)).toBe('auto-master')
      // 跨实例主密钥随机 → 解不开（除非恰好出冲突，概率可忽略）
      const s2 = new EncryptionService()
      expect(() => s2.decrypt(enc)).toThrow()
    } finally {
      if (saved !== undefined) process.env.ENCRYPTION_MASTER_KEY = saved
    }
  })

  it('固定 ENCRYPTION_MASTER_KEY 的两实例可互解', () => {
    const a = new EncryptionService()
    const b = new EncryptionService()
    expect(b.decrypt(a.encrypt('shared-master'))).toBe('shared-master')
  })
})

describe('T844 encryption / 租户密钥获取与隔离', () => {
  let service: EncryptionService
  beforeEach(() => {
    service = new EncryptionService()
  })

  it('首次调用为该租户创建密钥（64 hex）', async () => {
    const key = await service.getTenantEncryptionKey(TENANT_A)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(dbState.rows).toHaveLength(1)
  })

  it('重复调用幂等：同一把 key，只落一行', async () => {
    const k1 = await service.getTenantEncryptionKey(TENANT_A)
    const k2 = await service.getTenantEncryptionKey(TENANT_A)
    const k3 = await new EncryptionService().getTenantEncryptionKey(TENANT_A)
    expect(k2).toBe(k1)
    expect(k3).toBe(k1)
    expect(dbState.rows).toHaveLength(1)
  })

  it('租户隔离：不同租户密钥不同', async () => {
    const ka = await service.getTenantEncryptionKey(TENANT_A)
    const kb = await service.getTenantEncryptionKey(TENANT_B)
    expect(ka).not.toBe(kb)
    expect(dbState.rows).toHaveLength(2)
  })

  it('用 A 租户密钥加密的数据不能以 B 租户密钥解密', async () => {
    const ka = await service.getTenantEncryptionKey(TENANT_A)
    const kb = await service.getTenantEncryptionKey(TENANT_B)
    const enc = service.encrypt('tenant-secret', ka)
    expect(() => service.decrypt(enc, kb)).toThrow()
  })

  it('落库的 encrypted_key 不是明文密钥材料（keyring/三段密文）', async () => {
    const key = await service.getTenantEncryptionKey(TENANT_A)
    expect(dbState.rows[0].encrypted_key).not.toContain(key)
    expect(dbState.rows[0].encrypted_key.length).toBeGreaterThan(64)
  })

  it('空串 tenantId 亦可建键（不做非空校验，quirk 锁定）', async () => {
    const key = await service.getTenantEncryptionKey('')
    expect(key).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('T844 encryption / 字段级 encryptField·decryptField', () => {
  let service: EncryptionService
  beforeEach(() => {
    service = new EncryptionService()
  })

  it('字段往返并打 _encrypted 标记，解密后标记删除', async () => {
    const data = { name: '张三', secret: 's3cr3t', plain: 'visible' }
    const enc = await service.encryptField(data, ['secret'], TENANT_A)
    expect(enc.secret).not.toBe('s3cr3t')
    expect(enc.name).toBe('张三')
    expect(enc.secret_encrypted).toBe(true)
    // 原对象不被原地修改
    expect(data.secret).toBe('s3cr3t')

    const dec = await service.decryptField(enc, ['secret'], TENANT_A)
    expect(dec.secret).toBe('s3cr3t')
    expect('secret_encrypted' in dec).toBe(false)
  })

  it('字段密文段数：keyring 版 4 段（首段 v1）；单版 3 段', async () => {
    const enc = await service.encryptField({ v: 'data' }, ['v'], TENANT_A)
    const parts = String(enc.v).split(':')
    if (IS_KEYRING) {
      expect(parts).toHaveLength(4)
      expect(parts[0]).toBe('v1')
    } else {
      expect(parts).toHaveLength(3)
    }
  })

  it('多字段批量加密解密', async () => {
    const data = { a: 'one', b: 'two', c: 'three' }
    const enc = await service.encryptField(data, ['a', 'b', 'c'], TENANT_A)
    expect(enc.a_encrypted).toBe(true)
    expect(enc.b_encrypted).toBe(true)
    expect(enc.c_encrypted).toBe(true)
    const dec = await service.decryptField(enc, ['a', 'b', 'c'], TENANT_A)
    expect(dec).toEqual(data)
  })

  it('无 _encrypted 标记的字段不解密（即便原样出现在请求里）', async () => {
    const fake = { secret: 'not-ciphertext', secret_encrypted: false }
    const dec = await service.decryptField(fake, ['secret'], TENANT_A)
    expect(dec.secret).toBe('not-ciphertext')
  })

  it('null/undefined 字段跳过且不写标记（两版一致）', async () => {
    const enc = await service.encryptField({ a: null, b: undefined, c: 'x' }, ['a', 'b', 'c'], TENANT_A)
    expect(enc.a).toBeNull()
    expect('a_encrypted' in enc).toBe(false)
    expect('b_encrypted' in enc).toBe(false)
    expect(enc.c_encrypted).toBe(true)
  })

  it('非 string 字段：keyring 版抛 TypeError；单密钥版静默跳过', async () => {
    const p = service.encryptField({ n: 42 } as Record<string, unknown>, ['n'], TENANT_A)
    if (IS_KEYRING) {
      await expect(p).rejects.toThrow(/expected a string/)
    } else {
      const enc = await p
      expect(enc.n).toBe(42)
      expect('n_encrypted' in enc).toBe(false)
    }
  })

  it('空串字段：keyring 版加密+标记；单密钥版因 falsy 跳过', async () => {
    const enc = await service.encryptField({ v: '' }, ['v'], TENANT_A)
    if (IS_KEYRING) {
      expect(enc.v_encrypted).toBe(true)
      const dec = await service.decryptField(enc, ['v'], TENANT_A)
      expect(dec.v).toBe('')
    } else {
      expect('v_encrypted' in enc).toBe(false)
      expect(enc.v).toBe('')
    }
  })

  it('decryptField 篡改密文：keyring 版抛 EncryptionDecryptionError；单密钥版保留密文不抛', async () => {
    const enc = await service.encryptField({ v: 'orig' }, ['v'], TENANT_A)
    const tampered = { ...enc, v: tamperLastByte(String(enc.v)) }
    if (IS_KEYRING) {
      await expect(service.decryptField(tampered, ['v'], TENANT_A)).rejects.toThrow(
        /Failed to decrypt field "v"/
      )
    } else {
      const dec = await service.decryptField(tampered, ['v'], TENANT_A)
      expect(dec.v).toBe(tampered.v)
      expect(dec.v_encrypted).toBe(true)
    }
  })

  it('跨租户字段解密：keyring 版抛错；单密钥版原样保留密文', async () => {
    const enc = await service.encryptField({ v: 'alice-only' }, ['v'], TENANT_A)
    if (IS_KEYRING) {
      await expect(service.decryptField(enc, ['v'], TENANT_B)).rejects.toThrow()
    } else {
      const dec = await service.decryptField(enc, ['v'], TENANT_B)
      expect(dec.v).toBe(enc.v)
      expect(dec.v_encrypted).toBe(true)
    }
  })

  it('decryptField 容错模式（throwOnError:false）仅 keyring 版存在该语义', async () => {
    const enc = await service.encryptField({ v: 'orig' }, ['v'], TENANT_A)
    const tampered = { ...enc, v: tamperLastByte(String(enc.v)) }
    if (IS_KEYRING) {
      const dec = await service.decryptField(tampered, ['v'], TENANT_A, { throwOnError: false })
      expect(dec.v).toBe(tampered.v)
      expect(dec.v_decrypt_error).toBe(true)
      expect(dec.v_encrypted).toBe(true)
    } else {
      // 第 4 参数在单密钥版签名中不存在，被忽略
      const dec = await service.decryptField(tampered, ['v'], TENANT_A)
      expect(dec.v).toBe(tampered.v)
    }
  })
})

describe('T844 encryption / 密钥轮换（key rotation 前后）', () => {
  let service: EncryptionService
  beforeEach(() => {
    service = new EncryptionService()
  })

  it('轮换后 getTenantEncryptionKey 返回新密钥（两版一致）', async () => {
    const before = await service.getTenantEncryptionKey(TENANT_A)
    await service.rotateTenantKey(TENANT_A)
    const after = await service.getTenantEncryptionKey(TENANT_A)
    expect(after).not.toBe(before)
    expect(after).toMatch(/^[0-9a-f]{64}$/)
  })

  it('未建键租户直接轮换也能完成（先创建再追加/覆盖）', async () => {
    await service.rotateTenantKey(TENANT_A)
    const key = await service.getTenantEncryptionKey(TENANT_A)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
  })

  it('轮换前密文：keyring 版仍可解密；单密钥版不可解（覆盖语义）', async () => {
    const enc = await service.encryptField({ v: 'pre-rotation' }, ['v'], TENANT_A)
    await service.rotateTenantKey(TENANT_A)

    if (IS_KEYRING) {
      const dec = await service.decryptField(enc, ['v'], TENANT_A)
      expect(dec.v).toBe('pre-rotation')
      expect('v_encrypted' in dec).toBe(false)
    } else {
      const dec = await service.decryptField(enc, ['v'], TENANT_A)
      expect(dec.v).toBe(enc.v) // 密文原样保留（不可解）
      expect(dec.v_encrypted).toBe(true)
    }
  })

  it('轮换后新写入的数据用新密钥加密并可解密（两版一致）', async () => {
    await service.getTenantEncryptionKey(TENANT_A)
    await service.rotateTenantKey(TENANT_A)
    const enc = await service.encryptField({ v: 'post-rotation' }, ['v'], TENANT_A)
    if (IS_KEYRING) {
      expect(String(enc.v).startsWith('v2:')).toBe(true)
    }
    const dec = await service.decryptField(enc, ['v'], TENANT_A)
    expect(dec.v).toBe('post-rotation')
  })

  it('连续两次轮换：keyring 版 keyring 增长至 3 版（1+2）', async () => {
    await service.getTenantEncryptionKey(TENANT_A)
    await service.rotateTenantKey(TENANT_A)
    await service.rotateTenantKey(TENANT_A)
    const key = await service.getTenantEncryptionKey(TENANT_A)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    if (IS_KEYRING) {
      const ring = await (service as unknown as { getTenantKeyring(t: string): Promise<unknown[]> }).getTenantKeyring(TENANT_A)
      expect(ring).toHaveLength(3)
    }
    expect(dbState.rows).toHaveLength(1)
  })

  it('轮换不影响其它租户的密钥', async () => {
    const kb = await service.getTenantEncryptionKey(TENANT_B)
    await service.getTenantEncryptionKey(TENANT_A)
    await service.rotateTenantKey(TENANT_A)
    const kbAfter = await service.getTenantEncryptionKey(TENANT_B)
    expect(kbAfter).toBe(kb)
  })

  it('轮换后 B 租户解密 A 轮换前数据仍失败（隔离不因轮换失效）', async () => {
    const enc = await service.encryptField({ v: 'a-data' }, ['v'], TENANT_A)
    await service.getTenantEncryptionKey(TENANT_B)
    await service.rotateTenantKey(TENANT_A)
    if (IS_KEYRING) {
      await expect(service.decryptField(enc, ['v'], TENANT_B)).rejects.toThrow()
    } else {
      const dec = await service.decryptField(enc, ['v'], TENANT_B)
      expect(dec.v).toBe(enc.v)
    }
  })
})

describe('T844 encryption / encryptBatch·decryptBatch', () => {
  let service: EncryptionService
  beforeEach(() => {
    service = new EncryptionService()
  })

  it('batch 往返（多条记录）', async () => {
    // 预建租户密钥：避免并发双插竞态（单密钥版 getTenantEncryptionKey
    // 在空表时按行取首行，并发两次插入会产生两个密钥行、读侧只认第一个，
    // 第二条记录用第二个密钥加密 → 解不开。这是单密钥版真实竞态，quirk 锁定；
    // keyring 版 getTenantKeyring 同为并发取空→双插，但其读取走 find 首行、
    // 后插行密钥材料不同，同样偶发——预建后两版均稳定。）
    await service.getTenantEncryptionKey(TENANT_A)
    const items = [{ id: 1, v: 'one' }, { id: 2, v: 'two' }]
    const enc = await service.encryptBatch(items, ['v'], TENANT_A)
    expect(enc).toHaveLength(2)
    expect(enc[0].v_encrypted).toBe(true)
    const dec = await service.decryptBatch(enc, ['v'], TENANT_A)
    expect(dec).toEqual(items)
  })

  it('encryptBatch 空数组返回空数组；decryptBatch 同', async () => {
    await expect(service.encryptBatch([], ['v'], TENANT_A)).resolves.toEqual([])
    await expect(service.decryptBatch([], ['v'], TENANT_A)).resolves.toEqual([])
  })

  it('decryptBatch 单条损坏不炸整批（两版容错）', async () => {
    const items = [{ v: 'good' }, { v: 'bad' }]
    const enc = await service.encryptBatch(items, ['v'], TENANT_A)
    enc[1] = { ...enc[1], v: tamperLastByte(String(enc[1].v)) }
    const dec = await service.decryptBatch(enc, ['v'], TENANT_A)
    expect(dec[0].v).toBe('good')
    if (IS_KEYRING) {
      expect(dec[1].v_decrypt_error).toBe(true)
      expect(dec[1].v).toBe(enc[1].v)
    } else {
      expect(dec[1].v).toBe(enc[1].v)
      expect(dec[1].v_encrypted).toBe(true)
    }
  })
})
