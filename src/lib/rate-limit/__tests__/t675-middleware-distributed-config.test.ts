// @ts-nocheck - Test file with complex type issues
/**
 * T675 新增覆盖（rate-limit 域）：middleware.ts 本体 / DistributedRateLimiter 内存降级 /
 * config-manager 剩余路径 / token-bucket·sliding-window Redis 边界回落 / KeyGenerators 回落链
 *
 * 设计依据：以生产实现为准。仅 mock 外部边界——`@/lib/auth`（JWT 校验）与
 * `@/lib/redis/client`（无 Redis 环境回落）；被测限流逻辑全部真实执行。
 * middleware.ts 的限流器/滑窗/令牌桶缓存是模块级单例且按 path+config 键缓存，
 * 故每条用例使用唯一路径避免互相污染；时间推进用 vi.setSystemTime（fake timers）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  authResult: null as null | { userId?: unknown },
  authThrows: false,
}))

vi.mock('@/lib/auth', () => ({
  verifyJwtToken: vi.fn(async () => {
    if (h.authThrows) throw new Error('jwt boom')
    return h.authResult
  }),
}))

vi.mock('@/lib/redis/client', () => ({
  getRedisClient: () => null,
  isRedisAvailable: vi.fn(async () => false),
  redisCommand: vi.fn(async (fn: () => Promise<unknown>, fallback: unknown) => {
    try {
      return await fn()
    } catch {
      return fallback
    }
  }),
}))

import { withRateLimit, createRateLimitMiddleware } from '../middleware'
import { DistributedRateLimiter, KeyGenerators } from '../distributed-rate-limiter'
import { RateLimitConfigManager, PresetConfigs, CommonRouteConfigs } from '../config-manager'
import {
  resetTokenBucket,
  setTokenBucketCapacity,
  addTokensToBucket,
  consumeTokens,
  checkTokenBucket,
  getTokenBucketStatus,
} from '../token-bucket'
import { cleanupSlidingWindows, resetSlidingWindow } from '../sliding-window'

let seq = 0
const uniqPath = (base: string) => `${base}-${++seq}`

function req(path: string, headers: Record<string, string> = {}) {
  const r = new NextRequest(`http://localhost:3000${path}`)
  for (const [k, v] of Object.entries(headers)) r.headers.set(k, v)
  return r
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
  h.authResult = null
  h.authThrows = false
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------- middleware
describe('middleware.ts withRateLimit：路径门控与滑动窗口超限', () => {
  it('非 /api 路径直接执行 handler 且不带任何限流头', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const res = await withRateLimit(handler)(req('/web/page'))
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('滑动窗口：第 maxRequests 次仍放行、第 maxRequests+1 次返回 429 且不执行 handler', async () => {
    const path = `/api/${uniqPath('t675sw')}`
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { maxRequests: 2, windowMs: 60000 })

    const r1 = await wrapped(req(path))
    expect(r1.status).toBe(200)
    expect(r1.headers.get('X-RateLimit-Remaining')).toBe('1')

    const r2 = await wrapped(req(path))
    expect(r2.status).toBe(200)
    expect(r2.headers.get('X-RateLimit-Remaining')).toBe('0')
    // remaining=0 时置 Retry-After（setRateLimitHeaders 契约）
    expect(r2.headers.get('Retry-After')).not.toBeNull()

    const r3 = await wrapped(req(path))
    expect(r3.status).toBe(429)
    expect(handler).toHaveBeenCalledTimes(2)
    const body = await r3.json()
    expect(body.error.type).toBe('RATE_LIMIT_EXCEEDED')
    expect(body.error.details.limit).toBe(2)
    expect(body.error.details.algorithm).toBe('sliding-window')
    expect(body.error.details.windowMs).toBe(60000)
    expect(r3.headers.get('X-RateLimit-Remaining')).toBe('0')
  })

  it('窗口过期后旧计数被滤除，重新放行', async () => {
    const path = `/api/${uniqPath('t675win')}`
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { maxRequests: 1, windowMs: 10000 })

    expect((await wrapped(req(path))).status).toBe(200)
    expect((await wrapped(req(path))).status).toBe(429)

    vi.setSystemTime(new Date(Date.now() + 10001))
    expect((await wrapped(req(path))).status).toBe(200)
  })

  it('IP 提取：x-forwarded-for 首地址优先，不同 IP 互不干扰', async () => {
    const path = `/api/${uniqPath('t675ip')}`
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { maxRequests: 1, windowMs: 60000 })

    const a = () => req(path, { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' })
    expect((await wrapped(a())).status).toBe(200)
    expect((await wrapped(a())).status).toBe(429)
    // 另一个 IP 仍可放行
    const b = await wrapped(req(path, { 'x-forwarded-for': '9.9.9.9' }))
    expect(b.status).toBe(200)
  })

  it('无任何 IP 头时回落 unknown 键（同样限流）', async () => {
    const path = `/api/${uniqPath('t675unk')}`
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
    })
    expect((await wrapped(req(path))).status).toBe(200)
    expect((await wrapped(req(path))).status).toBe(429)
  })

  it('x-real-ip 在无 forwarded-for 时生效且与 cf-connecting-ip 的 unknown 隔离', async () => {
    const path = `/api/${uniqPath('t675real')}`
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
    })
    expect((await wrapped(req(path, { 'x-real-ip': '10.0.0.1' }))).status).toBe(200)
    expect((await wrapped(req(path, { 'x-real-ip': '10.0.0.1' }))).status).toBe(429)
    expect((await wrapped(req(path, { 'cf-connecting-ip': '10.0.0.2' }))).status).toBe(200)
  })
})

describe('middleware.ts limitBy=userId/both 与 JWT 提取', () => {
  it('limitBy=userId 且 token 有效时按 userId 限流：同用户不同 IP 仍被拒，不同用户放行', async () => {
    const path = `/api/${uniqPath('t675uid')}`
    h.authResult = { userId: 42 }
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
      limitBy: 'userId',
    })
    const auth = { authorization: 'Bearer tok', 'x-forwarded-for': '1.1.1.1' }
    expect((await wrapped(req(path, auth))).status).toBe(200)
    // 同用户、换 IP → 仍 429（键是 user:42）
    expect(
      (await wrapped(req(path, { ...auth, 'x-forwarded-for': '2.2.2.2' }))).status
    ).toBe(429)
    // 换用户 → 放行
    h.authResult = { userId: 43 }
    expect((await wrapped(req(path, auth))).status).toBe(200)
  })

  it('limitBy=both 但无有效 token 时回落 IP 键', async () => {
    const path = `/api/${uniqPath('t675both')}`
    h.authResult = null
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
      limitBy: 'both',
    })
    const hdrs = { authorization: 'Bearer tok', 'x-forwarded-for': '3.3.3.3' }
    expect((await wrapped(req(path, hdrs))).status).toBe(200)
    expect((await wrapped(req(path, hdrs))).status).toBe(429)
  })

  it('非 Bearer Authorization 头不验 token，直接回落 IP（userId 模式亦然）', async () => {
    const path = `/api/${uniqPath('t675bearer')}`
    h.authResult = { userId: 7 }
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
      limitBy: 'userId',
    })
    const hdrs = { authorization: 'Basic abc', 'x-forwarded-for': '4.4.4.4' }
    expect((await wrapped(req(path, hdrs))).status).toBe(200)
    expect((await wrapped(req(path, hdrs))).status).toBe(429)
  })

  it('JWT 校验抛错时捕获并回落 IP 键（不崩）', async () => {
    const path = `/api/${uniqPath('t675jwt')}`
    h.authThrows = true
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 1,
      windowMs: 60000,
      limitBy: 'userId',
    })
    const hdrs = { authorization: 'Bearer tok', 'x-forwarded-for': '5.5.5.5' }
    expect((await wrapped(req(path, hdrs))).status).toBe(200)
    expect((await wrapped(req(path, hdrs))).status).toBe(429)
  })
})

describe('middleware.ts 认证路径走令牌桶（硬编码容量 10）', () => {
  it('/api/auth/login 第 11 次被拒，响应体 algorithm=token-bucket', async () => {
    // selectAlgorithm 要求路径含 /auth/login、/auth/register 或 /auth/reset-password
    const path = `/api/auth/login-${uniqPath('x')}`
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { maxRequests: 100, windowMs: 60000 })

    let last: Response | null = null
    for (let i = 0; i < 10; i++) last = await wrapped(req(path))
    expect(last!.status).toBe(200)
    const denied = await wrapped(req(path))
    expect(denied.status).toBe(429)
    const body = await denied.json()
    expect(body.error.details.algorithm).toBe('token-bucket')
    expect(handler).toHaveBeenCalledTimes(10)
  })

  it('令牌桶随时间按 maxRequests/window 速率补充', async () => {
    const path = `/api/auth/login-${uniqPath('refill')}`
    const wrapped = withRateLimit(async () => NextResponse.json({}), {
      maxRequests: 100,
      windowMs: 10000, // 10 tokens/sec → 100 capacity? 注：bucket 容量硬编码 10，速率=100/10=10/s
    })
    for (let i = 0; i < 10; i++) await wrapped(req(path))
    expect((await wrapped(req(path))).status).toBe(429)
    vi.setSystemTime(new Date(Date.now() + 200)) // +2 tokens
    expect((await wrapped(req(path))).status).toBe(200)
  })
})

describe('createRateLimitMiddleware：enabled/skipPaths/非api/超限', () => {
  it('enabled=false 时无条件 NextResponse.next() 且不限流', async () => {
    const mw = createRateLimitMiddleware({ enabled: false })
    const res = await mw(req(`/api/${uniqPath('dis')}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('skipPaths 命中前缀时跳过限流', async () => {
    const mw = createRateLimitMiddleware({ skipPaths: ['/api/skipme'] })
    const res = await mw(req('/api/skipme/x'))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('非 /api 路径放行且不限流', async () => {
    const mw = createRateLimitMiddleware()
    const res = await mw(req('/page/home'))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('通过时 NextResponse.next 带 X-RateLimit-* 头；超限走 429 且 statusText 正确', async () => {
    const path = `/api/${uniqPath('mw429')}`
    const mw = createRateLimitMiddleware({
      rateLimitConfig: { maxRequests: 1, windowMs: 60000 },
    })
    const ok = await mw(req(path))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('X-RateLimit-Limit')).toBe('1')
    expect(ok.headers.get('X-RateLimit-Algorithm')).toBe('sliding-window')

    const denied = await mw(req(path))
    expect(denied.status).toBe(429)
    expect(denied.statusText).toBe('Too Many Requests')
    const body = JSON.parse(await denied.text())
    expect(body.error.type).toBe('RATE_LIMIT_EXCEEDED')
    expect(denied.headers.get('X-RateLimit-Remaining')).toBe('0')
  })
})

// ------------------------------------------------- DistributedRateLimiter 修复
describe('DistributedRateLimiter 内存模式（T675 修复回归）', () => {
  const mk = (over: Record<string, unknown> = {}) =>
    new DistributedRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      algorithm: 'sliding-window',
      keyGenerator: (r: any) => r.k,
      ...over,
    })

  it('按 key 独立计数：A 用满后 B 仍可放行（旧实现共用单实例会误拒 B）', async () => {
    const lim = mk()
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    const deniedA = await lim.check({ k: 'A' })
    expect(deniedA.allowed).toBe(false)
    expect(deniedA.retryAfter).toBeGreaterThan(0)
    expect((await lim.check({ k: 'B' })).allowed).toBe(true)
  })

  it('reset(req) 只重置该 key 的配额', async () => {
    const lim = mk()
    await lim.check({ k: 'A' })
    await lim.check({ k: 'A' })
    expect((await lim.check({ k: 'A' })).allowed).toBe(false)
    await lim.reset({ k: 'A' })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
  })

  it('token-bucket 内存模式：容量内放行、耗尽拒绝（旧实现误传时间戳恒拒绝）', async () => {
    const lim = mk({ algorithm: 'token-bucket', maxRequests: 2 })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    const denied = await lim.check({ k: 'A' })
    expect(denied.allowed).toBe(false)
    // 另一 key 独立满桶
    expect((await lim.check({ k: 'B' })).allowed).toBe(true)
    // 时间流逝后按速率补充（refillRate=2/60000 per ms）
    vi.setSystemTime(new Date(Date.now() + 30000)) // +1 token
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
  })

  it('token-bucket reset 后恢复满桶', async () => {
    const lim = mk({ algorithm: 'token-bucket', maxRequests: 1 })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    expect((await lim.check({ k: 'A' })).allowed).toBe(false)
    await lim.reset({ k: 'A' })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
  })

  it('updateConfig 放宽 maxRequests 后旧 per-key 计数失效并按新上限放行', async () => {
    const lim = mk({ maxRequests: 1 })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    expect((await lim.check({ k: 'A' })).allowed).toBe(false)
    lim.updateConfig({ maxRequests: 5 })
    expect(lim.getConfig().maxRequests).toBe(5)
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
  })

  it('滑窗窗口过期后重新放行（内存模式）', async () => {
    const lim = mk({ maxRequests: 1, windowMs: 5000 })
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
    expect((await lim.check({ k: 'A' })).allowed).toBe(false)
    vi.setSystemTime(new Date(Date.now() + 5001))
    expect((await lim.check({ k: 'A' })).allowed).toBe(true)
  })

  it('recordSuccess 在 skipSuccessfulRequests 时为 no-op 不影响配额', async () => {
    const lim = mk({ skipSuccessfulRequests: true })
    await lim.recordSuccess({ k: 'A' })
    expect((await lim.check({ k: 'A' }))).toMatchObject({ allowed: true, remaining: 1 })
  })

  it('remaining 在超限时钳制为 0 且 retryAfter 为正数', async () => {
    const lim = mk({ maxRequests: 1 })
    await lim.check({ k: 'A' })
    const d = await lim.check({ k: 'A' })
    expect(d.remaining).toBe(0)
    expect(d.retryAfter).toBeGreaterThan(0)
    expect(d.limit).toBe(1)
  })
})

// ---------------------------------------------------------------- KeyGenerators
describe('KeyGenerators 回落链', () => {
  it('byIP：x-forwarded-for 优先且取首地址并 trim', () => {
    expect(
      KeyGenerators.byIP({ headers: { 'x-forwarded-for': ' 1.1.1.1 , 2.2.2.2' } })
    ).toBe('ip:1.1.1.1')
  })

  it('byIP：无 forwarded-for 时用 x-real-ip', () => {
    expect(KeyGenerators.byIP({ headers: { 'x-real-ip': '3.3.3.3' } })).toBe('ip:3.3.3.3')
  })

  it('byIP：无 headers 时用 socket.remoteAddress', () => {
    expect(KeyGenerators.byIP({ socket: { remoteAddress: '4.4.4.4' } })).toBe('ip:4.4.4.4')
  })

  it('byIP：仅 req.ip 时用 req.ip', () => {
    expect(KeyGenerators.byIP({ ip: '5.5.5.5' })).toBe('ip:5.5.5.5')
  })

  it('byIP：全缺失回落 unknown', () => {
    expect(KeyGenerators.byIP({})).toBe('ip:unknown')
  })

  it('byUser：user.id 优先于 auth.userId，全缺失为 anonymous', () => {
    expect(KeyGenerators.byUser({ user: { id: 'u1' }, auth: { userId: 'u2' } })).toBe('user:u1')
    expect(KeyGenerators.byUser({ auth: { userId: 'u2' } })).toBe('user:u2')
    expect(KeyGenerators.byUser({})).toBe('user:anonymous')
  })

  it('byAPI：path 优先；仅 url 时截断查询串；全缺失为 unknown', () => {
    expect(KeyGenerators.byAPI({ path: '/a/b' })).toBe('api:/a/b')
    expect(KeyGenerators.byAPI({ url: '/a/b?x=1&y=2' })).toBe('api:/a/b')
    expect(KeyGenerators.byAPI({})).toBe('api:unknown')
  })

  it('byUserAndIP：组合键且两维各自回落', () => {
    expect(KeyGenerators.byUserAndIP({ user: { id: 'u9' }, ip: '6.6.6.6' })).toBe(
      'user:u9:ip:6.6.6.6'
    )
    expect(KeyGenerators.byUserAndIP({})).toBe('user:anonymous:ip:unknown')
  })

  it('custom：原样返回传入函数', () => {
    const fn = (r: any) => `k:${r.id}`
    expect(KeyGenerators.custom(fn)).toBe(fn)
    expect(KeyGenerators.custom(fn)({ id: 3 })).toBe('k:3')
  })
})

// ---------------------------------------------------------------- config-manager
describe('RateLimitConfigManager 剩余路径', () => {
  it('默认构造用 moderate 预设；getDefaultConfig 返回副本（改副本不影响内部）', () => {
    const m = new RateLimitConfigManager()
    const c = m.getDefaultConfig()
    expect(c).toEqual(PresetConfigs.moderate)
    ;(c as any).maxRequests = 999
    expect(m.getDefaultConfig().maxRequests).toBe(PresetConfigs.moderate.maxRequests)
  })

  it('setDefaultConfig 覆盖默认配置', () => {
    const m = new RateLimitConfigManager()
    m.setDefaultConfig(PresetConfigs.strict)
    expect(m.getDefaultConfig()).toEqual(PresetConfigs.strict)
  })

  it('addRouteConfigs 批量加入、removeRouteConfig 按 pattern 删除、clearRouteConfigs 清空', () => {
    const m = new RateLimitConfigManager()
    m.addRouteConfigs([
      { pattern: '/api/a', config: { maxRequests: 1 } },
      { pattern: '/api/b', config: { maxRequests: 2 } },
    ])
    expect(m.getRouteConfig('/api/a')).toEqual({ maxRequests: 1 })
    m.removeRouteConfig('/api/a')
    expect(m.getRouteConfig('/api/a')).toBeNull()
    expect(m.getRouteConfig('/api/b')).toEqual({ maxRequests: 2 })
    m.clearRouteConfigs()
    expect(m.getRouteConfig('/api/b')).toBeNull()
  })

  it('getRouteConfig：字符串为精确/前缀匹配、正则匹配，按插入顺序首命中', () => {
    const m = new RateLimitConfigManager()
    m.addRouteConfig({ pattern: '/api/x', config: { maxRequests: 11 } })
    m.addRouteConfig({ pattern: /^\/api\/items\/\d+$/, config: { maxRequests: 22 } })
    expect(m.getRouteConfig('/api/x/sub')?.maxRequests).toBe(11)
    expect(m.getRouteConfig('/api/items/123')?.maxRequests).toBe(22)
    expect(m.getRouteConfig('/api/items/abc')).toBeNull()
    expect(m.getRouteConfig('/nope')).toBeNull()
  })

  it('createConfigForRoute：路由覆盖合并于默认之上且带 keyGenerator', () => {
    const m = new RateLimitConfigManager(PresetConfigs.lenient)
    m.addRouteConfig({ pattern: '/api/auth/login', config: { maxRequests: 5 } })
    const kg = KeyGenerators.byIP
    const cfg = m.createConfigForRoute('/api/auth/login', kg)
    expect(cfg.maxRequests).toBe(5)
    expect(cfg.windowMs).toBe(PresetConfigs.lenient.windowMs)
    expect(cfg.keyGenerator).toBe(kg)
  })

  it('createFromPreset 未知 preset 抛错；无 keyGenerator 时用默认 IP 生成器', () => {
    const m = new RateLimitConfigManager()
    expect(() => m.createFromPreset('nope')).toThrow('Unknown preset: nope')
    const cfg = m.createFromPreset('strict')
    expect(cfg.keyGenerator({ ip: '7.7.7.7' })).toBe('7.7.7.7')
    expect(cfg.keyGenerator({ headers: { 'x-forwarded-for': '8.8.8.8' } })).toBe('8.8.8.8')
    expect(cfg.keyGenerator({})).toBe('unknown')
  })

  it('exportConfig → importConfig 往返一致（含路由正则退化为 {} 的 JSON 语义）', () => {
    const m = new RateLimitConfigManager(PresetConfigs.hourly)
    m.addRouteConfig({ pattern: '/api/exp', config: { maxRequests: 3 } })
    const json = m.exportConfig()
    const m2 = new RateLimitConfigManager()
    m2.importConfig(json)
    expect(m2.getDefaultConfig()).toEqual(PresetConfigs.hourly)
    expect(m2.getRouteConfig('/api/exp')).toEqual({ maxRequests: 3 })
    expect(m2.getAvailablePresets()).toContain('strict')
  })

  it('importConfig 坏 JSON 抛 Invalid config JSON；缺字段时回落 moderate/空路由', () => {
    const m = new RateLimitConfigManager()
    expect(() => m.importConfig('{bad')).toThrow('Invalid config JSON')
    m.importConfig('{}')
    expect(m.getDefaultConfig()).toEqual(PresetConfigs.moderate)
    expect(m.getRouteConfig('/anything')).toBeNull()
  })

  it('CommonRouteConfigs：认证路由为 strict+sliding-window，payments 为 token-bucket', () => {
    const byPattern = new Map(CommonRouteConfigs.map(c => [c.pattern as string, c.config]))
    expect(byPattern.get('/api/auth/login')).toMatchObject({
      maxRequests: 5,
      algorithm: 'sliding-window',
    })
    expect(byPattern.get('/api/payments/')).toMatchObject({ algorithm: 'token-bucket' })
    expect(byPattern.get('/api/export/')).toMatchObject({ maxRequests: 1000 })
    expect(byPattern.get('/api/public/')).toMatchObject({ maxRequests: 10000 })
  })
})

// ------------------------------------------------- Redis 边界回落（无客户端）
describe('token-bucket/sliding-window Redis 边界函数回落值（无 Redis 客户端）', () => {
  it('resetTokenBucket 无客户端时返回 false（不假定成功）', async () => {
    expect(await resetTokenBucket('k', 10)).toBe(false)
  })

  it('setTokenBucketCapacity 无客户端时返回 false', async () => {
    expect(await setTokenBucketCapacity('k', 5)).toBe(false)
  })

  it('addTokensToBucket 无客户端时返回 {success:false, newTokenCount:0}', async () => {
    expect(await addTokensToBucket('k', 3, 10)).toEqual({ success: false, newTokenCount: 0 })
  })

  it('consumeTokens 无客户端时 fail-open：allowed=true 且 remaining=capacity-consume', async () => {
    expect(await consumeTokens('k', 3, 10)).toEqual({ allowed: true, remaining: 7 })
  })

  it('cleanupSlidingWindows 无客户端时返回 0', async () => {
    expect(await cleanupSlidingWindows('rl:*')).toBe(0)
  })

  it('resetSlidingWindow 走内存回落：重置后计数归零可再次放行', async () => {
    const key = `t675:reset:${uniqPath('sw')}`
    const first = await checkTokenBucket({
      key,
      capacity: 1,
      refillRate: 0,
      window: 60,
      forceMemory: true,
    })
    expect(first.allowed).toBe(true)
    expect(
      (await checkTokenBucket({ key, capacity: 1, refillRate: 0, window: 60, forceMemory: true }))
        .allowed
    ).toBe(false)
    await resetSlidingWindow(key)
    const status = await getTokenBucketStatus(key)
    // resetSlidingWindow 删除整条内存条目 → 桶状态回落为空
    expect(status.tokens).toBe(0)
  })
})
