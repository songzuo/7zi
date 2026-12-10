/**
 * T844 — src/lib/security/signature.ts（HMAC 签名 / 时间戳防重放 / Next 请求）
 *
 * 桩面：process.env（SIGNALATURE_SECRET 回落链）、Date.now（vi.setSystemTime）。
 * HMAC / timingSafeEqual 全部真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateSignature,
  generateSignatureWithTimestamp,
  validateSignature,
  validateSignatureWithTimestamp,
  signHTTPRequest,
  validateHTTPRequestSignature,
  addSignatureToHeaders,
  extractSignatureData,
  validateNextRequest,
  getSignatureSecret,
  signWithEnvSecret,
  validateWithEnvSecret,
  requiresSignatureValidation,
} from '../signature'

const SECRET = 't844-signature-secret'
const CFG = { secret: SECRET, maxAge: 60_000 }
const T0 = Date.parse('2026-01-15T00:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('T844 signature / getSignatureSecret', () => {
  it('SIGNATURE_SECRET 优先返回', () => {
    vi.stubEnv('SIGNATURE_SECRET', 'sig-secret')
    vi.stubEnv('JWT_SECRET', 'jwt-secret')
    expect(getSignatureSecret()).toBe('sig-secret')
  })

  it('SIGNATURE_SECRET 为空串时回落 JWT_SECRET', () => {
    vi.stubEnv('SIGNATURE_SECRET', '')
    vi.stubEnv('JWT_SECRET', 'jwt-fallback')
    expect(getSignatureSecret()).toBe('jwt-fallback')
  })

  it('两者皆空时抛错', () => {
    vi.stubEnv('SIGNATURE_SECRET', '')
    vi.stubEnv('JWT_SECRET', '')
    expect(() => getSignatureSecret()).toThrow(
      'SIGNATURE_SECRET or JWT_SECRET environment variable is required'
    )
  })

  it('signWithEnvSecret / validateWithEnvSecret 闭环', () => {
    vi.stubEnv('SIGNATURE_SECRET', SECRET)
    vi.stubEnv('JWT_SECRET', '')
    const { signature, timestamp } = signWithEnvSecret('POST', '/api/t844', { x: 1 })
    expect(signature).toMatch(/^[0-9a-f]{64}$/)
    const headers: Record<string, string> = {
      'x-signature': signature,
      'x-timestamp': String(timestamp),
    }
    expect(validateWithEnvSecret('POST', '/api/t844', { x: 1 }, headers)).toEqual({ valid: true })
  })
})

describe('T844 signature / generateSignature', () => {
  it('确定性：相同输入相同签名（64 hex）', () => {
    const a = generateSignature({ method: 'post', path: '/api/x', body: 'a=1' }, SECRET)
    const b = generateSignature({ method: 'POST', path: '/api/x', body: 'a=1' }, SECRET)
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('method 大小写等价（内部 toUpperCase），path/body 敏感', () => {
    const base = generateSignature({ method: 'put', path: '/a', body: 'b' }, SECRET)
    expect(generateSignature({ method: 'PUT', path: '/a', body: 'b' }, SECRET)).toBe(base)
    expect(generateSignature({ method: 'PUT', path: '/b', body: 'b' }, SECRET)).not.toBe(base)
    expect(generateSignature({ method: 'PUT', path: '/a', body: 'c' }, SECRET)).not.toBe(base)
  })

  it('不同密钥签名不同', () => {
    const d = { method: 'GET', path: '/a' }
    expect(generateSignature(d, SECRET)).not.toBe(generateSignature(d, 'other-secret'))
  })

  it('sha384/sha512 输出长度分别为 96/128 hex', () => {
    const d = { method: 'GET', path: '/a' }
    expect(generateSignature(d, SECRET, 'sha384')).toHaveLength(96)
    expect(generateSignature(d, SECRET, 'sha512')).toHaveLength(128)
  })

  it('timestamp 进入签名载荷（不同时间戳必不同签名）', () => {
    const d = { method: 'GET', path: '/a' }
    expect(generateSignature({ ...d, timestamp: 1 }, SECRET)).not.toBe(
      generateSignature({ ...d, timestamp: 2 }, SECRET)
    )
  })

  it('无 body/timestamp 时仅 method|path 参与签名', () => {
    expect(generateSignature({ method: 'GET', path: '/p' }, SECRET)).toBe(
      generateSignature({ method: 'GET', path: '/p', body: undefined, timestamp: undefined }, SECRET)
    )
  })
})

describe('T844 signature / validateSignature', () => {
  it('正确签名通过', () => {
    const d = { method: 'POST', path: '/api/pay', body: '{}' }
    expect(validateSignature(d, generateSignature(d, SECRET), SECRET)).toBe(true)
  })

  it('篡改 body 签名失败', () => {
    const d = { method: 'POST', path: '/api/pay', body: '{"amount":10}' }
    const sig = generateSignature(d, SECRET)
    expect(validateSignature({ ...d, body: '{"amount":100}' }, sig, SECRET)).toBe(false)
  })

  it('错误密钥签名失败', () => {
    const d = { method: 'GET', path: '/api/x' }
    expect(validateSignature(d, generateSignature(d, 'wrong-secret'), SECRET)).toBe(false)
  })

  it('非 hex / 空串 / 截断签名均返回 false 不抛错', () => {
    const d = { method: 'GET', path: '/api/x' }
    expect(validateSignature(d, 'not-hex!!', SECRET)).toBe(false)
    expect(validateSignature(d, '', SECRET)).toBe(false)
    expect(validateSignature(d, generateSignature(d, SECRET).slice(0, 20), SECRET)).toBe(false)
  })

  it('sha512 闭环通过、sha256 签名换算法验证失败', () => {
    const d = { method: 'GET', path: '/a' }
    const sig512 = generateSignature(d, SECRET, 'sha512')
    expect(validateSignature(d, sig512, SECRET, 'sha512')).toBe(true)
    expect(validateSignature(d, sig512, SECRET, 'sha256')).toBe(false)
  })
})

describe('T844 signature / 时间戳（防过期重放）', () => {
  it('generateSignatureWithTimestamp 返回当前时间戳与签名', () => {
    const { signature, timestamp } = generateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      CFG
    )
    expect(timestamp).toBe(T0)
    expect(signature).toMatch(/^[0-9a-f]{64}$/)
  })

  it('fresh 时间戳验证通过', () => {
    const { signature, timestamp } = generateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      CFG
    )
    expect(
      validateSignatureWithTimestamp({ method: 'POST', path: '/x' }, signature, timestamp, CFG)
    ).toEqual({ valid: true })
  })

  it('超过 maxAge 返回 Request too old', () => {
    const { signature, timestamp } = generateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      CFG
    )
    vi.setSystemTime(T0 + 60_001)
    const res = validateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      signature,
      timestamp,
      CFG
    )
    expect(res.valid).toBe(false)
    expect(res.reason).toContain('Request too old')
  })

  it('未来时间戳返回 Timestamp is in the future', () => {
    const future = T0 + 1000
    const sig = generateSignature({ method: 'POST', path: '/x', timestamp: future }, SECRET)
    const res = validateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      sig,
      future,
      CFG
    )
    expect(res).toEqual({ valid: false, reason: 'Timestamp is in the future' })
  })

  it('签名不匹配返回 Invalid signature', () => {
    const { signature, timestamp } = generateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      CFG
    )
    const res = validateSignatureWithTimestamp(
      { method: 'POST', path: '/x-TAMPERED' },
      signature,
      timestamp,
      CFG
    )
    expect(res).toEqual({ valid: false, reason: 'Invalid signature' })
  })

  it('maxAge 配置为 0 时跳过过期检查（quirk 锁定）', () => {
    const ts = T0 - 3_600_000
    const sig = generateSignature({ method: 'POST', path: '/x', timestamp: ts }, SECRET)
    const res = validateSignatureWithTimestamp(
      { method: 'POST', path: '/x' },
      sig,
      ts,
      { secret: SECRET, maxAge: 0 }
    )
    expect(res).toEqual({ valid: true })
  })
})

describe('T844 signature / HTTP 请求级闭环', () => {
  const headersFrom = (sig: string, ts: number) => ({ 'x-signature': sig, 'x-timestamp': String(ts) })

  it('signHTTPRequest → validateHTTPRequestSignature 通过', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/t844', { ok: true }, CFG)
    expect(
      validateHTTPRequestSignature('POST', '/api/t844', { ok: true }, headersFrom(signature, timestamp), CFG)
    ).toEqual({ valid: true })
  })

  it('GET 无 body 闭环通过', () => {
    const { signature, timestamp } = signHTTPRequest('GET', '/api/list', undefined, CFG)
    expect(
      validateHTTPRequestSignature('GET', '/api/list', undefined, headersFrom(signature, timestamp), CFG).valid
    ).toBe(true)
  })

  it('篡改请求体验证失败', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/pay', { amount: 1 }, CFG)
    const res = validateHTTPRequestSignature(
      'POST',
      '/api/pay',
      { amount: 999 },
      headersFrom(signature, timestamp),
      CFG
    )
    expect(res.valid).toBe(false)
    expect(res.reason).toBe('Invalid signature')
  })

  it('缺签名头返回 Missing header 原因', () => {
    const res = validateHTTPRequestSignature('POST', '/x', {}, { 'x-timestamp': '123' }, CFG)
    expect(res).toEqual({ valid: false, reason: 'Missing X-Signature header' })
  })

  it('缺时间戳头返回 Missing header 原因', () => {
    const res = validateHTTPRequestSignature('POST', '/x', {}, { 'x-signature': 'abc' }, CFG)
    expect(res).toEqual({ valid: false, reason: 'Missing X-Timestamp header' })
  })

  it('时间戳非数字返回 Invalid header 原因', () => {
    const res = validateHTTPRequestSignature(
      'POST',
      '/x',
      {},
      { 'x-signature': 'abc', 'x-timestamp': 'not-a-number' },
      CFG
    )
    expect(res).toEqual({ valid: false, reason: 'Invalid X-Timestamp header' })
  })

  it('Headers 实例与普通对象均可验证', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/h', { v: 1 }, CFG)
    const h = new Headers(headersFrom(signature, timestamp))
    expect(validateHTTPRequestSignature('POST', '/api/h', { v: 1 }, h, CFG).valid).toBe(true)
  })

  it('过期时间戳的 HTTP 请求被拒绝', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/t844', {}, CFG)
    vi.setSystemTime(T0 + 5 * 60 * 1000 + 1) // 默认 maxAge 5min；CFG 覆盖为 60s 更早过期
    const res = validateHTTPRequestSignature(
      'POST',
      '/api/t844',
      {},
      headersFrom(signature, timestamp),
      CFG
    )
    expect(res.valid).toBe(false)
    expect(res.reason).toContain('Request too old')
  })

  it('addSignatureToHeaders 以原始大小写写入 X-Signature / X-Timestamp；读侧须小写键（大小写不对齐 quirk 锁定）', () => {
    const headers: Record<string, string> = {}
    addSignatureToHeaders(headers, 'PUT', '/api/t844', { n: 2 }, CFG)
    expect(headers['X-Signature']).toMatch(/^[0-9a-f]{64}$/)
    expect(headers['X-Timestamp']).toBe(String(T0))
    // 写侧大写键 ≠ 读侧小写键：直接用该对象校验必失败（真实行为）
    const direct = validateHTTPRequestSignature('PUT', '/api/t844', { n: 2 }, headers, CFG)
    expect(direct.valid).toBe(false)
    expect(direct.reason).toBe('Missing X-Signature header')
    // 小写化后（模拟真实 HTTP 头规范化）再校验则通过
    const lowered: Record<string, string> = {
      'x-signature': headers['X-Signature'],
      'x-timestamp': headers['X-Timestamp'],
    }
    expect(validateHTTPRequestSignature('PUT', '/api/t844', { n: 2 }, lowered, CFG).valid).toBe(true)
  })

  it('自定义 headerName 时错误信息用自定义名', () => {
    const res = validateHTTPRequestSignature('POST', '/x', {}, {}, { secret: SECRET, headerName: 'X-Custom-Sig' })
    expect(res.reason).toBe('Missing X-Custom-Sig header')
  })
})

describe('T844 signature / Next.js Request', () => {
  it('extractSignatureData 读出签名与时间戳，缺省为 undefined', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/t844', { a: 1 }, CFG)
    const h = new Headers({ 'X-Signature': signature, 'X-Timestamp': String(timestamp) })
    const data = extractSignatureData(h)
    expect(data.signature).toBe(signature)
    expect(data.timestamp).toBe(timestamp)
    const empty = extractSignatureData(new Headers())
    expect(empty.signature).toBeUndefined()
    expect(empty.timestamp).toBeUndefined()
  })

  it('extractSignatureData 的 config 带默认值（sha256 / X-Signature / 5min）', () => {
    const { config } = extractSignatureData(new Headers())
    expect(config.algorithm).toBe('sha256')
    expect(config.headerName).toBe('X-Signature')
    expect(config.timestampHeader).toBe('X-Timestamp')
    expect(config.maxAge).toBe(5 * 60 * 1000)
  })

  it('validateNextRequest 对 GET 请求闭环通过', async () => {
    const { signature, timestamp } = signHTTPRequest('GET', '/api/next?q=1', undefined, CFG)
    const req = new Request('http://localhost/api/next?q=1', {
      method: 'GET',
      headers: { 'X-Signature': signature, 'X-Timestamp': String(timestamp) },
    })
    expect((await validateNextRequest(req, SECRET)).valid).toBe(true)
  })

  it('validateNextRequest 对带 JSON body 的 POST 闭环；body 不符则失败', async () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/next', { k: 'v' }, CFG)
    const make = (body: unknown) =>
      new Request('http://localhost/api/next', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
          'X-Timestamp': String(timestamp),
        },
        body: JSON.stringify(body),
      })
    // T853 已修复：validateNextRequest 改为 async 并 await request.json()，
    // 真实 body 参与签名计算 → 正确 body 闭环通过、篡改 body 失败。
    const ok = await validateNextRequest(make({ k: 'v' }), SECRET)
    const bad = await validateNextRequest(make({ k: 'TAMPERED' }), SECRET)
    expect(ok.valid).toBe(true)
    expect(bad.valid).toBe(false)
  })

  it('validateNextRequest 对损坏 JSON body：json() 同步抛错走 catch 分支、body=undefined 与无 body 签名一致', async () => {
    // 真实 Request 的 json() 是异步的；为覆盖同步 throw 分支，
    // 用最小伪 Request（同步实现 json()）驱动同一逻辑：method/url/headers 同形。
    const { signature, timestamp } = signHTTPRequest('POST', '/api/next', undefined, CFG)
    const fakeReq = {
      method: 'POST',
      url: 'http://localhost/api/next',
      headers: new Headers({ 'X-Signature': signature, 'X-Timestamp': String(timestamp) }),
      json: () => {
        throw new SyntaxError('Unexpected token in JSON')
      },
    } as unknown as Request
    const result = await validateNextRequest(fakeReq, SECRET)
    expect(result.valid).toBe(true)
  })
})

describe('T844 signature / requiresSignatureValidation', () => {
  it.each([
    ['GET', undefined, false],
    ['HEAD', undefined, false],
    ['POST', undefined, true],
    ['put', undefined, true],
    ['DELETE', undefined, true],
    ['PATCH', undefined, true],
  ])('method=%s 受保护=%s', (method, _o, expected) => {
    expect(requiresSignatureValidation(method as string, '/api/x', _o as never)).toBe(expected)
  })

  it('excludePaths 命中前缀则免签（且先于 protectedPaths 判断）', () => {
    expect(
      requiresSignatureValidation('POST', '/api/public/health', { excludePaths: ['/api/public'] })
    ).toBe(false)
    expect(
      requiresSignatureValidation('POST', '/api/public/health', {
        excludePaths: ['/api/public'],
        protectedPaths: ['/api'],
      })
    ).toBe(false)
  })

  it('protectedPaths 非空时仅受保护前缀需签名', () => {
    const opts = { protectedPaths: ['/api/secure'] }
    expect(requiresSignatureValidation('POST', '/api/secure/x', opts)).toBe(true)
    expect(requiresSignatureValidation('POST', '/api/open/x', opts)).toBe(false)
  })

  it('自定义 protectedMethods 覆盖默认写方法集合', () => {
    const opts = { protectedMethods: ['CUSTOM'] }
    expect(requiresSignatureValidation('CUSTOM', '/x', opts)).toBe(true)
    expect(requiresSignatureValidation('POST', '/x', opts)).toBe(false)
  })
})
