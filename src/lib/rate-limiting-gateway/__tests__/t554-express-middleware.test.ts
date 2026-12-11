/**
 * T554 新增覆盖（rate-limiting-gateway 域，express.ts 此前零覆盖）：
 * - createRateLimitMiddleware：放行/限流 429/skip 短路/fail-open/自定义 errorResponse/请求头
 * - createConditionalMiddleware：条件命中、不命中走 default、都不命中放行
 * - createRouteMiddleware：路由正则命中、未命中走 default、未命中默认放行
 * - presets 四档数值契约（strict/moderate/relaxed/apiKeyFocused）
 * 存储用真实 MemoryAdapter（生产实现），req/res/next 用轻量 stub（外部边界）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MemoryAdapter } from '../storage/memory-adapter'
import {
  createRateLimitMiddleware,
  createConditionalMiddleware,
  createRouteMiddleware,
  presets,
  rateLimited,
} from '../middleware/express'
import { DEFAULT_CONFIG } from '../middleware/multi-layer'

function fakeReq(over: Record<string, unknown> = {}) {
  const req: any = {
    ip: '10.0.0.1',
    headers: {},
    path: '/api/items',
    method: 'GET',
    socket: { remoteAddress: '10.0.0.1' },
    ...over,
  }
  return req
}

function fakeRes() {
  const res: any = {
    headers: {} as Record<string, string>,
    statusCode: 200,
    body: undefined as unknown,
    setHeader(k: string, v: string) {
      this.headers[k] = v
      return this
    },
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(body: unknown) {
      this.body = body
      return this
    },
  }
  return res
}

const tinyConfig = (storage: MemoryAdapter) => ({
  storage,
  ip: { enabled: true, algorithm: 'sliding-window' as const, windowMs: 60000, maxRequests: 2 },
  user: { enabled: false, algorithm: 'sliding-window' as const, windowMs: 60000, maxRequests: 100 },
  apiKey: { enabled: false, algorithm: 'token-bucket' as const, defaultTier: 'free', tiers: {} },
  global: { enabled: false, algorithm: 'token-bucket' as const, rate: 1000, burst: 2000 },
})

describe('createRateLimitMiddleware', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('limit=2 时前两次放行(next)且写入限流头，第三次 429 不调 next', async () => {
    const mw = createRateLimitMiddleware(tinyConfig(new MemoryAdapter(0)))
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    await mw(fakeReq(), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(2)

    const res = fakeRes()
    const next3 = vi.fn()
    await mw(fakeReq(), res, next3)
    expect(next3).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(429)
    expect((res.body as any).error.type).toBe('RATE_LIMIT_EXCEEDED')
    expect((res.body as any).error.details.layer).toBe('ip')
    expect((res.body as any).error.details.limit).toBe(2)
    // 响应头里限流头存在（X-RateLimit-Limit 等由 buildHeaders 生成）
    expect(Object.keys(res.headers).some(h => h.toLowerCase().includes('ratelimit'))).toBe(true)
  })

  it('skip 返回 true 时直接 next 且不消耗额度', async () => {
    const storage = new MemoryAdapter(0)
    const mw = createRateLimitMiddleware({ ...tinyConfig(storage), skip: () => true })
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    await mw(fakeReq(), fakeRes(), next)
    await mw(fakeReq(), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(3)
  })

  it('skip 为 async 时同样短路', async () => {
    const mw = createRateLimitMiddleware({
      ...tinyConfig(new MemoryAdapter(0)),
      skip: async () => true,
    })
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('自定义 errorResponse 被调用而非默认 429 body', async () => {
    const onLimit = vi.fn((_req: unknown, res: any) => res.status(418).json({ custom: true }))
    const mw = createRateLimitMiddleware({
      ...tinyConfig(new MemoryAdapter(0)),
      errorResponse: onLimit as never,
    })
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    await mw(fakeReq(), fakeRes(), next)
    const res = fakeRes()
    await mw(fakeReq(), res, next)
    expect(onLimit).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(418)
    expect(next).toHaveBeenCalledTimes(2)
  })

  it('存储抛错时 fail-open 走 next（异常不外抛）', async () => {
    const storage = new MemoryAdapter(0)
    vi.spyOn(storage, 'eval').mockRejectedValue(new Error('backend down'))
    const mw = createRateLimitMiddleware(tinyConfig(storage))
    const next = vi.fn()
    await expect(mw(fakeReq(), fakeRes(), next)).resolves.toBeUndefined()
    expect(next).toHaveBeenCalledTimes(1)
    ;(storage.eval as any).mockRestore?.()
  })

  it('trustProxy=true 时优先取 x-forwarded-for 首个 IP（不同 IP 各自独立配额）', async () => {
    const mw = createRateLimitMiddleware({
      ...tinyConfig(new MemoryAdapter(0)),
      trustProxy: true,
    })
    const next = vi.fn()
    const r1 = fakeReq({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } })
    const r2 = fakeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } })
    await mw(r1, fakeRes(), next)
    await mw(r1, fakeRes(), next)
    const resBlocked = fakeRes()
    await mw(r1, resBlocked, next) // 1.2.3.4 用满 -> 429
    expect(resBlocked.statusCode).toBe(429)
    await mw(r2, fakeRes(), next) // 9.9.9.9 独立配额 -> 放行
    expect(next).toHaveBeenCalledTimes(3)
  })

  it('trustProxy=false 时忽略伪造的 x-forwarded-for（用 socket IP 计配额）', async () => {
    const mw = createRateLimitMiddleware({
      ...tinyConfig(new MemoryAdapter(0)),
      trustProxy: false,
    })
    const next = vi.fn()
    const mk = (xff: string) => fakeReq({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.1' } })
    await mw(mk('1.1.1.1'), fakeRes(), next)
    await mw(mk('2.2.2.2'), fakeRes(), next)
    const res = fakeRes()
    await mw(mk('3.3.3.3'), res, next) // 同一 socket IP 已用满 2 次
    expect(res.statusCode).toBe(429)
  })
})

describe('createConditionalMiddleware', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('条件命中时走对应配置（该档 limit=1 第二次被拒）', async () => {
    const mw = createConditionalMiddleware([
      { test: (req: any) => req.path.startsWith('/strict'), config: { ...tinyConfig(new MemoryAdapter(0)), ip: { enabled: true, algorithm: 'sliding-window', windowMs: 60000, maxRequests: 1 } } },
    ])
    const next = vi.fn()
    await mw(fakeReq({ path: '/strict/a' }), fakeRes(), next)
    const res = fakeRes()
    await mw(fakeReq({ path: '/strict/a' }), res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(429)
  })

  it('条件不命中且无 defaultConfig 时直接放行', async () => {
    const mw = createConditionalMiddleware([
      { test: () => false, config: tinyConfig(new MemoryAdapter(0)) },
    ])
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('条件不命中时走 defaultConfig', async () => {
    const mw = createConditionalMiddleware(
      [{ test: () => false, config: tinyConfig(new MemoryAdapter(0)) }],
      { ...tinyConfig(new MemoryAdapter(0)), ip: { enabled: true, algorithm: 'sliding-window', windowMs: 60000, maxRequests: 1 } },
    )
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    const res = fakeRes()
    await mw(fakeReq(), res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(429)
  })

  it('async test 条件同样生效', async () => {
    const mw = createConditionalMiddleware([
      { test: async () => true, config: tinyConfig(new MemoryAdapter(0)) },
    ])
    const next = vi.fn()
    await mw(fakeReq(), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(1)
  })
})

describe('createRouteMiddleware', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('正则命中走该路由配置，未命中走 default', async () => {
    const mw = createRouteMiddleware(
      { '^/login': { ...tinyConfig(new MemoryAdapter(0)), ip: { enabled: true, algorithm: 'sliding-window', windowMs: 60000, maxRequests: 1 } } },
      tinyConfig(new MemoryAdapter(0)),
    )
    const next = vi.fn()
    await mw(fakeReq({ path: '/login' }), fakeRes(), next) // 命中 limit=1
    const res = fakeRes()
    await mw(fakeReq({ path: '/login' }), res, next)
    expect(res.statusCode).toBe(429)
    // 未命中走 default (limit=2)：连放两次
    await mw(fakeReq({ path: '/other' }), fakeRes(), next)
    await mw(fakeReq({ path: '/other' }), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(3)
  })

  it('未命中且无 default 时放行', async () => {
    const mw = createRouteMiddleware({ '^/login': tinyConfig(new MemoryAdapter(0)) })
    const next = vi.fn()
    await mw(fakeReq({ path: '/public' }), fakeRes(), next)
    expect(next).toHaveBeenCalledTimes(1)
  })
})

describe('presets 数值契约', () => {
  it('strict 比 moderate 严格、relaxed 比 moderate 宽松（IP 上限单调）', () => {
    const s = presets.strict()
    const m = presets.moderate()
    const r = presets.relaxed()
    expect(s.ip?.maxRequests).toBeLessThan(m.ip!.maxRequests!)
    expect(m.ip?.maxRequests).toBeLessThan(r.ip!.maxRequests!)
    expect(s.global?.burst).toBeLessThan(m.global!.burst!)
    expect(m.global?.burst).toBeLessThan(r.global!.burst!)
  })

  it('apiKeyFocused 启用 apiKey 层且 free 档 existed', () => {
    const cfg = presets.apiKeyFocused()
    expect(cfg.apiKey?.enabled).toBe(true)
    expect(cfg.apiKey?.tiers.free).toMatchObject({ rate: 2, burst: 10, dailyLimit: 1000 })
    expect(cfg.apiKey?.tiers.enterprise.rate).toBeGreaterThan(cfg.apiKey.tiers.publicfree ?? cfg.apiKey.tiers.free.rate)
  })

  it('presets 接受外部 storage 注入', () => {
    const storage = new MemoryAdapter(0)
    expect(presets.strict(storage).storage).toBe(storage)
    expect(presets.moderate(storage).storage).toBe(storage)
  })

  it('DEFAULT_CONFIG：apiKey 默认禁用、global burst 大于 rate', () => {
    expect(DEFAULT_CONFIG.apiKey.enabled).toBe(false)
    expect(DEFAULT_CONFIG.global.enabled).toBe(true)
    expect((DEFAULT_CONFIG.global as any).burst).toBeGreaterThan((DEFAULT_CONFIG.global as any).rate)
    expect(DEFAULT_CONFIG.failOpen).toBe(true)
  })
})

describe('rateLimited 装饰器', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('放行时调用原方法（装饰器透传 req/res/next 且等待原方法完成）', async () => {
    const original = vi.fn(async (_req: unknown, _res: unknown, _next: unknown) => 'ok')
    const descriptor: PropertyDescriptor = {
      value: original,
      writable: true,
      configurable: true,
    }
    const decorated = rateLimited(tinyConfig(new MemoryAdapter(0)))(
      {},
      'handler',
      descriptor as TypedPropertyDescriptor<any>,
    )
    expect(decorated).toBe(descriptor as never)
    const wrapped = descriptor.value as any
    const next = vi.fn()
    await wrapped.call({}, fakeReq(), fakeRes(), next)
    await wrapped.call({}, fakeReq(), fakeRes(), next)
    expect(original).toHaveBeenCalledTimes(2)
    // 注：超限时中间件直接写 429 且不调用 next，装饰器返回的 Promise 不会 settle，
    // 因此不在此处 await 第三次调用（会挂起并被测试超时中断）；该行为记入报告遗留项。
  })
})
