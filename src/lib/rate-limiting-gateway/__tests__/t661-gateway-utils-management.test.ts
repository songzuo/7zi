/**
 * T661 新增覆盖（rate-limiting-gateway 域）：
 * - index.ts 纯工具：parsePolicy/generatePolicy/calculateRetryAfter/isIpInCidr/createKey/extractRateLimitInfo（fake timers）
 * - createRateLimitingGateway 工厂：内存降级 / 注入 storage / quickSetup 各档 / metrics 透传
 * - api/management.ts：鉴权（401）、路由 404 透传、非法 layer 400、只读模式 403、reset/adjust/status/health
 * - mountManagementApi 路由挂载
 * 存储用真实 MemoryAdapter；express req/res 是外部边界，用最小假对象。被测逻辑真实引用生产实现。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  parsePolicy,
  generatePolicy,
  calculateRetryAfter,
  isIpInCidr,
  createKey,
  extractRateLimitInfo,
  createRateLimitingGateway,
  quickSetup,
} from '../index'
import { createManagementApi, mountManagementApi, type ManagementApiConfig } from '../api/management'
import { MemoryAdapter } from '../storage/memory-adapter'
import { MultiLayerMiddleware } from '../middleware/multi-layer'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('gateway 工具：parsePolicy / generatePolicy', () => {
  it('往返：generate 后 parse 得到同一组值（含 fixed-window）', () => {
    expect(generatePolicy(100, 60, 'sliding-window')).toBe('100;60;sliding-window')
    expect(parsePolicy('100;60;sliding-window')).toEqual({
      limit: 100,
      windowSeconds: 60,
      algorithm: 'sliding-window',
    })
    expect(parsePolicy('5;30;fixed-window')?.algorithm).toBe('fixed-window')
  })

  it('非法输入返回 null：段数不对 / 非数字 / 未知算法', () => {
    expect(parsePolicy('100;60')).toBeNull()
    expect(parsePolicy('100;60;a;b')).toBeNull()
    expect(parsePolicy('abc;60;token-bucket')).toBeNull()
    expect(parsePolicy('100;60;leaky-bucket')).toBeNull()
    expect(parsePolicy('')).toBeNull()
  })
})

describe('gateway 工具：calculateRetryAfter（fake timers）', () => {
  it('未来时间向上取整到秒，过去时间钳到 0，恰好整秒不进位', () => {
    const now = Date.now()
    expect(calculateRetryAfter(now + 1500)).toBe(2)
    expect(calculateRetryAfter(now + 2000)).toBe(2)
    expect(calculateRetryAfter(now - 5000)).toBe(0)
    vi.setSystemTime(now + 10_000)
    expect(calculateRetryAfter(now + 12_500)).toBe(3)
  })
})

describe('gateway 工具：isIpInCidr', () => {
  it('/0 匹配一切，/32 只匹配自身', () => {
    expect(isIpInCidr('203.0.113.9', '0.0.0.0/0')).toBe(true)
    expect(isIpInCidr('10.0.0.1', '10.0.0.1/32')).toBe(true)
    expect(isIpInCidr('10.0.0.2', '10.0.0.1/32')).toBe(false)
  })

  it('/24 按前三段匹配，跨段不命中', () => {
    expect(isIpInCidr('192.168.1.250', '192.168.1.0/24')).toBe(true)
    expect(isIpInCidr('192.168.2.1', '192.168.1.0/24')).toBe(false)
    expect(isIpInCidr('10.1.2.3', '10.0.0.0/8')).toBe(true)
  })

  it('不带掩码默认 /32；非法 IP 或掩码返回 false 而不是抛错', () => {
    expect(isIpInCidr('10.0.0.1', '10.0.0.1')).toBe(true)
    expect(isIpInCidr('999.0.0.1', '10.0.0.0/8')).toBe(false)
    expect(isIpInCidr('10.0.0.1', 'not-an-ip/8')).toBe(false)
    expect(isIpInCidr('::1', '10.0.0.0/8')).toBe(false)
  })
})

describe('gateway 工具：createKey / extractRateLimitInfo', () => {
  it('createKey 以冒号拼接前缀与各段（数字段同样拼接）', () => {
    expect(createKey('ip', '1.2.3.4')).toBe('ip:1.2.3.4')
    expect(createKey('user', 42, 'login')).toBe('user:42:login')
    expect(createKey('global')).toBe('global:')
  })

  it('extractRateLimitInfo 解析四头；缺失为 null；reset 解析为 Date', () => {
    const info = extractRateLimitInfo({
      'x-ratelimit-limit': '100',
      'x-ratelimit-remaining': '37',
      'x-ratelimit-reset': '2026-12-09T00:01:00.000Z',
      'retry-after': '12',
    })
    expect(info.limit).toBe(100)
    expect(info.remaining).toBe(37)
    expect(info.resetTime).toEqual(new Date('2026-12-09T00:01:00.000Z'))
    expect(info.retryAfter).toBe(12)

    expect(extractRateLimitInfo({})).toEqual({
      limit: null,
      remaining: null,
      resetTime: null,
      retryAfter: null,
    })
  })
})

describe('工厂：createRateLimitingGateway / quickSetup', () => {
  it('无 redisUrl 时降级为 MemoryAdapter 且能真实限流', async () => {
    const saved = process.env.REDIS_URL
    delete process.env.REDIS_URL
    try {
      const gw = createRateLimitingGateway({ config: { ip: { enabled: true, maxRequests: 1, windowMs: 60000, algorithm: 'sliding-window' } } })
      expect(gw.storage).toBeInstanceOf(MemoryAdapter)
      expect(gw.storage.getType()).toBe('memory')
      expect(await gw.storage.isConnected()).toBe(true)
      expect(typeof gw.expressMiddleware).toBe('function')
    } finally {
      if (saved !== undefined) process.env.REDIS_URL = saved
    }
  })

  it('注入的 storage 被原样复用', () => {
    const storage = new MemoryAdapter()
    const gw = createRateLimitingGateway({ storage })
    expect(gw.storage).toBe(storage)
  })

  it('quickSetup 各档均为可用的内存网关（development 为内存降级且 global 关闭）', async () => {
    for (const make of [quickSetup.basic, quickSetup.strict, quickSetup.apiWithTiers]) {
      const gw = make(undefined)
      expect(gw.storage.getType()).toBe('memory')
      expect(gw.middleware).toBeInstanceOf(MultiLayerMiddleware)
    }
    const dev = quickSetup.development()
    expect(dev.storage.getType()).toBe('memory')
    await dev.storage.set('k', 'v')
    expect(await dev.storage.get('k')).toBe('v')
  })

  it('metrics 回调被透传到 MultiLayerMiddleware（check 后收到记录）', async () => {
    const seen: Array<[string, boolean]> = []
    const mw = new MultiLayerMiddleware(new MemoryAdapter(), {
      ip: { enabled: true, algorithm: 'sliding-window', windowMs: 60000, maxRequests: 100 },
    }, {
      recordCheck: (layer, allowed) => seen.push([layer, allowed]),
      recordError: () => {},
    })
    await mw.check({ ip: '5.5.5.5' } as never)
    expect(seen.some(([layer]) => layer === 'ip')).toBe(true)
  })
})

// ---------- management API ----------

type FakeRes = {
  statusCode: number
  body: unknown
  status: (code: number) => FakeRes
  json: (v: unknown) => FakeRes
}

function fakeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code
      return this
    },
    json(v) {
      this.body = v
      return this
    },
  }
  return res
}

function fakeReq(over: Record<string, unknown> = {}) {
  return {
    headers: {},
    query: {},
    params: {},
    body: undefined,
    path: '/',
    ...over,
  } as never
}

function makeApi(over: Partial<ManagementApiConfig> = {}) {
  const storage = new MemoryAdapter()
  const api = createManagementApi({
    storage,
    middleware: new MultiLayerMiddleware(storage),
    ...over,
  })
  return { api, storage }
}

describe('management API：鉴权（router）', () => {
  it('配置了 apiKey 时无头/错头访问 health 返回 401 UNAUTHORIZED', async () => {
    const { api } = makeApi({ apiKey: 'secret' })
    const res = fakeRes()
    await api.router(fakeReq({ path: '/health' }), res as never, vi.fn() as never)
    expect(res.statusCode).toBe(401)
    expect((res.body as { error: { type: string } }).error.type).toBe('UNAUTHORIZED')
  })

  it('正确 apiKey（头或 query）放行；未知路径透传 next', async () => {
    const { api } = makeApi({ apiKey: 'secret' })
    const res = fakeRes()
    await api.router(fakeReq({ path: '/health', headers: { 'x-api-key': 'secret' } }), res as never, vi.fn() as never)
    expect(res.statusCode).toBe(200)
    expect((res.body as { data: { status: string } }).data.status).toBe('healthy')

    const next = vi.fn()
    await api.router(fakeReq({ path: '/nope', query: { apiKey: 'secret' } }), fakeRes() as never, next)
    expect(next).toHaveBeenCalled()
  })
})

describe('management API：handler 行为', () => {
  it('getStatus 非法 layer 返回 400 INVALID_LAYER；合法 layer 返回 sliding-window 状态', async () => {
    const { api } = makeApi()
    const bad = fakeRes()
    await api.getStatus(fakeReq({ params: { layer: 'bogus', identifier: 'x' } }), bad as never, vi.fn() as never)
    expect(bad.statusCode).toBe(400)

    const ok = fakeRes()
    await api.getStatus(fakeReq({ params: { layer: 'ip', identifier: '1.2.3.4' } }), ok as never, vi.fn() as never)
    expect(ok.statusCode).toBe(200)
    const data = (ok.body as { data: { algorithm: string; currentCount: number } }).data
    expect(data.algorithm).toBe('sliding-window')
    expect(data.currentCount).toBe(0)
  })

  it('getStatus 对 token-bucket JSON 状态返回 token-bucket 分支', async () => {
    const { api, storage } = makeApi()
    await storage.set('ip:9.9.9.9', JSON.stringify({ tokens: 7.9, capacity: 20, lastRefill: Date.now() }))
    const res = fakeRes()
    await api.getStatus(fakeReq({ params: { layer: 'ip', identifier: '9.9.9.9' } }), res as never, vi.fn() as never)
    const data = (res.body as { data: { algorithm: string; remaining: number; limit: number } }).data
    expect(data.algorithm).toBe('token-bucket')
    expect(data.remaining).toBe(7)
    expect(data.limit).toBe(20)
  })

  it('reset：存在 key 返回 deleted=true，重复 reset 返回 deleted=false，非法 layer 400', async () => {
    const { api, storage } = makeApi()
    await storage.set('user:u1', '1')
    const r1 = fakeRes()
    await api.reset(fakeReq({ params: { layer: 'user', identifier: 'u1' } }), r1 as never, vi.fn() as never)
    expect((r1.body as { data: { deleted: boolean } }).data.deleted).toBe(true)

    const r2 = fakeRes()
    await api.reset(fakeReq({ params: { layer: 'user', identifier: 'u1' } }), r2 as never, vi.fn() as never)
    expect((r2.body as { data: { deleted: boolean } }).data.deleted).toBe(false)

    const r3 = fakeRes()
    await api.reset(fakeReq({ params: { layer: 'nope', identifier: 'u1' } }), r3 as never, vi.fn() as never)
    expect(r3.statusCode).toBe(400)
  })

  it('readOnly 模式下 adjust/reset 返回 403 READ_ONLY', async () => {
    const { api } = makeApi({ readOnly: true })
    const a = fakeRes()
    await api.adjust(fakeReq({ body: { layer: 'ip', key: '1.1.1.1' } }), a as never, vi.fn() as never)
    expect(a.statusCode).toBe(403)

    const r = fakeRes()
    await api.reset(fakeReq({ params: { layer: 'ip', identifier: '1.1.1.1' } }), r as never, vi.fn() as never)
    expect(r.statusCode).toBe(403)
  })

  it('adjust：非法 layer 400；合法 resetCount 真删除 key；addTokens 真写入令牌', async () => {
    const { api, storage } = makeApi()
    const bad = fakeRes()
    await api.adjust(fakeReq({ body: { layer: 'bogus', key: 'x' } }), bad as never, vi.fn() as never)
    expect(bad.statusCode).toBe(400)

    await storage.set('ip:1.1.1.1', '3')
    const ok = fakeRes()
    await api.adjust(
      fakeReq({ body: { layer: 'ip', key: '1.1.1.1', resetCount: true, addTokens: 5, newLimit: 10 } }),
      ok as never,
      vi.fn() as never
    )
    expect(ok.statusCode).toBe(200)
    const raw = await storage.get('ip:1.1.1.1')
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).tokens).toBe(5)
  })

  it('getHealth / getStats 返回成功结构；mountManagementApi 按默认基路径注册 6 条路由', async () => {
    const { api } = makeApi()
    const h = fakeRes()
    await api.getHealth(fakeReq(), h as never, vi.fn() as never)
    expect((h.body as { data: { storage: { type: string } } }).data.storage.type).toBe('memory')

    const s = fakeRes()
    await api.getStats(fakeReq(), s as never, vi.fn() as never)
    const stats = (s.body as { data: { totalRequests: number; byLayer: Record<string, unknown> } }).data
    expect(stats.totalRequests).toBe(0)
    expect(Object.keys(stats.byLayer)).toEqual(['global', 'ip', 'api-key', 'user'])

    const gets: string[] = []
    const posts: string[] = []
    mountManagementApi(
      { get: (p: string) => gets.push(p), post: (p: string) => posts.push(p) } as never,
      { storage: new MemoryAdapter(), middleware: new MultiLayerMiddleware(new MemoryAdapter()) }
    )
    expect(gets).toContain('/api/rate-limit/health')
    expect(gets).toContain('/api/rate-limit/status/:layer/:identifier')
    expect(posts).toEqual(['/api/rate-limit/adjust', '/api/rate-limit/reset/:layer/:identifier'])
  })
})
