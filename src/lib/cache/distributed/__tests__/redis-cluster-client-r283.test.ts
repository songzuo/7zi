/**
 * R283-B — RedisClusterClient 直测补齐（distributed 侧）
 *
 * 被测（生产代码只读）：
 *   - src/lib/cache/distributed/RedisClusterClient.ts
 *   - src/lib/cache/distributed/HashRing.ts（节点路由 / 哈希槽归属）
 *   - src/lib/cache/distributed/index.ts（barrel 导出）
 *
 * 手法：沿用既有 `T948-ioredis-load-shape.test.ts` / `T878-RedisClusterClient.test.ts`
 * 的 ioredis mock 手法 —— 生产代码用 `await import('ioredis')` 动态加载，
 * 因此用 vi.doMock + vi.resetModules 动态 import 生产模块来控制 ioredis 模块形状：
 *   - 'default'   → default 构造器（单节点/URL/默认 localhost 路由）
 *   - 'cluster'   → Cluster 构造器（多节点路由）
 *   - 'named'     → 仅具名 Redis 导出
 *   - 'no-ctor'   → 无可用构造器（connect 失败降级）
 *   - 'missing'   → ioredis 加载失败 → 落到模块内私有 MockRedisClient
 *
 * 私有 MockRedisClient 只能通过公开 API 触发：connect() 后由 getClient() 取出，
 * 再通过它的公开方法（get/set/del/exists/expire/ttl/keys/mget/mset/incr/decr/
 * ping/quit）验证行为 —— 不修改生产代码来暴露内部类。
 *
 * 所有断言均基于对生产代码的实测（探针先行），不凭想象编写。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---------------------------------------------------------------------------
// hoisted mocks
// ---------------------------------------------------------------------------

type Handler = (...args: unknown[]) => unknown

interface FakeEntry {
  value: string
  expiresAt?: number
}

interface FakeClient {
  on: ReturnType<typeof vi.fn>
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  del: ReturnType<typeof vi.fn>
  exists: ReturnType<typeof vi.fn>
  expire: ReturnType<typeof vi.fn>
  ttl: ReturnType<typeof vi.fn>
  keys: ReturnType<typeof vi.fn>
  mget: ReturnType<typeof vi.fn>
  mset: ReturnType<typeof vi.fn>
  incr: ReturnType<typeof vi.fn>
  decr: ReturnType<typeof vi.fn>
  ping: ReturnType<typeof vi.fn>
  quit: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  handlers: Record<string, Handler>
  store: Map<string, FakeEntry>
}

const h = vi.hoisted(() => {
  const state = {
    /** ioredis 模块形状 */
    shape: 'default' as 'default' | 'cluster' | 'named' | 'no-ctor' | 'missing',
    /** Redis 构造器入参 */
    constructorArgs: [] as unknown[][],
    /** Cluster 构造器入参 */
    clusterArgs: [] as unknown[][],
    /** 产出的假客户端 */
    instances: [] as unknown[],
    /** 强制某个命令抛错：方法名 → Error */
    failures: {} as Record<string, Error>,
  }
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  }
  return { state, logger }
})

vi.mock('../../logger', () => ({ logger: h.logger, default: h.logger }))
vi.mock('@/lib/logger', () => ({ logger: h.logger, default: h.logger }))

// ---------------------------------------------------------------------------
// 假客户端（ioredis 形状）
// ---------------------------------------------------------------------------

function buildFakeClient(keyPrefix = ''): FakeClient {
  const store = new Map<string, FakeEntry>()
  const handlers: Record<string, Handler> = {}
  const fail = (name: string) => {
    const err = h.state.failures[name]
    if (err) throw err
  }
  const client: FakeClient = {
    handlers,
    store,
    on: vi.fn((event: string, cb: Handler) => {
      handlers[event] = cb
      return client
    }),
    get: vi.fn(async (key: string) => {
      fail('get')
      const e = store.get(keyPrefix + key)
      if (!e) return null
      if (e.expiresAt && Date.now() > e.expiresAt) {
        store.delete(keyPrefix + key)
        return null
      }
      return e.value
    }),
    set: vi.fn(async (key: string, value: string, mode?: string, duration?: number) => {
      fail('set')
      const entry: FakeEntry = { value }
      if (mode === 'EX' && duration) entry.expiresAt = Date.now() + duration * 1000
      else if (mode === 'PX' && duration) entry.expiresAt = Date.now() + duration
      store.set(keyPrefix + key, entry)
      return 'OK'
    }),
    del: vi.fn(async (key: string) => {
      fail('del')
      return store.delete(keyPrefix + key) ? 1 : 0
    }),
    exists: vi.fn(async (key: string) => {
      fail('exists')
      const e = store.get(keyPrefix + key)
      if (!e) return 0
      if (e.expiresAt && Date.now() > e.expiresAt) {
        store.delete(keyPrefix + key)
        return 0
      }
      return 1
    }),
    expire: vi.fn(async (key: string, seconds: number) => {
      fail('expire')
      const e = store.get(keyPrefix + key)
      if (!e) return 0
      e.expiresAt = Date.now() + seconds * 1000
      return 1
    }),
    ttl: vi.fn(async (key: string) => {
      fail('ttl')
      const e = store.get(keyPrefix + key)
      if (!e) return -2
      if (!e.expiresAt) return -1
      const t = Math.floor((e.expiresAt - Date.now()) / 1000)
      return t > 0 ? t : -2
    }),
    keys: vi.fn(async (pattern: string) => {
      fail('keys')
      const regex = new RegExp('^' + (keyPrefix + pattern).replace(/\*/g, '.*') + '$')
      return Array.from(store.keys()).filter((k) => regex.test(k))
    }),
    mget: vi.fn(async (keys: string[]) => {
      fail('mget')
      return Promise.all(keys.map((k) => client.get(k)))
    }),
    mset: vi.fn(async (values: Record<string, string>) => {
      fail('mset')
      for (const [k, v] of Object.entries(values)) await client.set(k, v)
      return 'OK'
    }),
    incr: vi.fn(async (key: string) => {
      fail('incr')
      const v = parseInt((await client.get(key)) || '0', 10) + 1
      await client.set(key, String(v))
      return v
    }),
    decr: vi.fn(async (key: string) => {
      fail('decr')
      const v = parseInt((await client.get(key)) || '0', 10) - 1
      await client.set(key, String(v))
      return v
    }),
    ping: vi.fn(async () => {
      fail('ping')
      return 'PONG'
    }),
    quit: vi.fn(async () => {
      fail('quit')
      return 'OK'
    }),
    disconnect: vi.fn(() => store.clear()),
  }
  return client
}

function ioredisFactory() {
  const RedisCtor = vi.fn(function RedisFake(...args: unknown[]) {
    h.state.constructorArgs.push(args)
    const opts = (args.find((a) => a && typeof a === 'object') as { keyPrefix?: string } | undefined) ?? {}
    const client = buildFakeClient(opts.keyPrefix ?? '')
    h.state.instances.push(client)
    return client
  })
  const ClusterCtor = vi.fn(function ClusterFake(...args: unknown[]) {
    h.state.clusterArgs.push(args)
    const opts = ((args[1] as { redisOptions?: { keyPrefix?: string } } | undefined)?.redisOptions) ?? {}
    const client = buildFakeClient(opts.keyPrefix ?? '')
    h.state.instances.push(client)
    return client
  })

  const mod: Record<string, unknown> = {}
  const expose = (key: string, value: unknown, when: string[]) => {
    Object.defineProperty(mod, key, {
      enumerable: true,
      configurable: true,
      get() {
        return when.includes(h.state.shape) ? value : undefined
      },
    })
  }
  expose('default', RedisCtor, ['default', 'cluster', 'named'])
  expose('Redis', RedisCtor, ['named'])
  expose('Cluster', ClusterCtor, ['cluster'])
  return mod
}

// ---------------------------------------------------------------------------
// 动态加载生产模块（控制 ioredis 形状）
// ---------------------------------------------------------------------------

type RedisClusterClientCtor = new (config: unknown) => {
  connect(): Promise<boolean>
  disconnect(): Promise<void>
  get<T>(key: string): Promise<T | null>
  set<T>(key: string, value: T, ttl?: number): Promise<boolean>
  delete(key: string): Promise<boolean>
  has(key: string): Promise<boolean>
  mget<T>(keys: string[]): Promise<Map<string, T>>
  mset<T>(entries: Record<string, T>, ttl?: number): Promise<boolean>
  clear(): Promise<void>
  getStats(): Record<string, number>
  isConnected(): boolean
  getClient(): FakeClient | null
}

async function loadModule(): Promise<RedisClusterClientCtor> {
  vi.resetModules()
  vi.doMock('ioredis', () => {
    if (h.state.shape === 'missing') {
      throw new Error('ioredis module not found')
    }
    return ioredisFactory()
  })
  const mod = await import('../RedisClusterClient')
  return mod.RedisClusterClient as unknown as RedisClusterClientCtor
}

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    keyPrefix: 'r283:',
    defaultTTL: 60_000,
    connectionTimeout: 5000,
    password: 'pw',
    ...overrides,
  }
}

const lastInstance = () => h.state.instances[h.state.instances.length - 1] as FakeClient

beforeEach(() => {
  h.state.shape = 'default'
  h.state.constructorArgs = []
  h.state.clusterArgs = []
  h.state.instances = []
  h.state.failures = {}
  vi.clearAllMocks()
})

afterEach(() => {
  vi.doUnmock('ioredis')
  vi.resetModules()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 节点路由 / 哈希槽
// ---------------------------------------------------------------------------

describe('节点路由与哈希槽', () => {
  it('配置 nodes + Cluster 可用 → 走 Cluster 构造器，节点列表与 redisOptions 映射正确', async () => {
    h.state.shape = 'cluster'
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({
      nodes: [{ host: 'n1', port: 7001 }, { host: 'n2', port: 7002 }],
    }))

    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.clusterArgs).toHaveLength(1)
    expect(h.state.constructorArgs).toHaveLength(0)
    const [nodes, opts] = h.state.clusterArgs[0] as [
      Array<{ host: string; port: number }>,
      { redisOptions: Record<string, unknown> },
    ]
    expect(nodes).toEqual([{ host: 'n1', port: 7001 }, { host: 'n2', port: 7002 }])
    expect(opts.redisOptions).toMatchObject({
      password: 'pw',
      keyPrefix: 'r283:',
      connectTimeout: 5000,
      enableReadyCheck: true,
    })
    await c.disconnect()
  })

  it('配置 nodes 但无 Cluster 导出 → 回退单节点（取第一个节点）', async () => {
    h.state.shape = 'default'
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({
      nodes: [{ host: 'first', port: 6380 }, { host: 'second', port: 6381 }],
    }))

    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.clusterArgs).toHaveLength(0)
    expect(h.state.constructorArgs).toHaveLength(1)
    expect(h.state.constructorArgs[0][0]).toMatchObject({
      host: 'first',
      port: 6380,
      password: 'pw',
      keyPrefix: 'r283:',
      connectTimeout: 5000,
    })
    await c.disconnect()
  })

  it('url 模式 → Redis(url, options)', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({ url: 'redis://example:6379/0' }))

    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.constructorArgs[0][0]).toBe('redis://example:6379/0')
    expect(h.state.constructorArgs[0][1]).toMatchObject({
      password: 'pw',
      keyPrefix: 'r283:',
      connectTimeout: 5000,
    })
    await c.disconnect()
  })

  it('无 nodes 且无 url → 默认 localhost:6379', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())

    await expect(c.connect()).resolves.toBe(true)
    expect(h.state.constructorArgs[0][0]).toMatchObject({ host: 'localhost', port: 6379 })
    await c.disconnect()
  })

  it('HashRing：同一 key 恒定落到同一节点（槽位稳定），多 key 分散到多节点', async () => {
    const { HashRing } = await import('../HashRing')
    const ring = new HashRing({ virtualNodes: 64, hashFunction: 'murmur', replicaStrategy: 'uniform' })
    ring.addNode({ id: 'a', address: '10.0.0.1', port: 6379, status: 'online' })
    ring.addNode({ id: 'b', address: '10.0.0.2', port: 6379, status: 'online' })

    const first = ring.getNodeForKey('user:42')
    const second = ring.getNodeForKey('user:42')
    expect(first).not.toBeNull()
    expect(second?.id).toBe(first?.id)

    const owners = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const n = ring.getNodeForKey(`key:${i}`)
      if (n) owners.add(n.id)
    }
    expect(owners.size).toBeGreaterThan(1)
    expect(ring.getStats().nodeCount).toBe(2)
    expect(ring.getStats().virtualNodeCount).toBe(128)
  })

  it('HashRing：复制因子决定返回的节点数，空环返回 null/[]', async () => {
    const { HashRing } = await import('../HashRing')
    const empty = new HashRing({ virtualNodes: 16, hashFunction: 'murmur', replicaStrategy: 'uniform' })
    expect(empty.getNodeForKey('k')).toBeNull()
    expect(empty.getNodesForKey('k', 2)).toEqual([])

    const ring = new HashRing({ virtualNodes: 16, hashFunction: 'murmur', replicaStrategy: 'uniform' })
    ring.addNode({ id: 'n1', address: '10.0.0.1', port: 6379, status: 'online' })
    ring.addNode({ id: 'n2', address: '10.0.0.2', port: 6379, status: 'online' })
    expect(ring.getNodesForKey('k', 2)).toHaveLength(2)
    expect(ring.getAllNodes()).toHaveLength(2)
    expect(ring.getNode('n1')?.id).toBe('n1')
  })
})

// ---------------------------------------------------------------------------
// 基础命令（公开 API）
// ---------------------------------------------------------------------------

describe('get/set/delete/has', () => {
  it('set 序列化 JSON 且以 EX + floor(ttl/1000) 写入', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({ defaultTTL: 65_500 }))
    await c.connect()

    await expect(c.set('k', { a: [1, 2] })).resolves.toBe(true)
    expect(lastInstance().set).toHaveBeenCalledWith('k', '{"a":[1,2]}', 'EX', 65)
    await c.disconnect()
  })

  it('set 显式 ttl 覆盖 defaultTTL', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.set('k', 'v', 2000)
    expect(lastInstance().set).toHaveBeenCalledWith('k', '"v"', 'EX', 2)
    await c.disconnect()
  })

  it('set → get 往返：命中计数 + 值还原', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.set('obj', { nested: { n: 42 } })
    await expect(c.get('obj')).resolves.toEqual({ nested: { n: 42 } })
    expect(c.getStats()).toMatchObject({ hits: 1, misses: 0, hitRate: 1 })
    await c.disconnect()
  })

  it('get 未命中 → null，misses++', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await expect(c.get('absent')).resolves.toBeNull()
    expect(c.getStats()).toMatchObject({ hits: 0, misses: 1 })
    await c.disconnect()
  })

  it('delete 存在 → true，不存在 → false；has 随之翻转', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.set('k', 'v')
    await expect(c.has('k')).resolves.toBe(true)
    await expect(c.delete('k')).resolves.toBe(true)
    await expect(c.has('k')).resolves.toBe(false)
    await expect(c.delete('k')).resolves.toBe(false)
    await c.disconnect()
  })

  it('底层命令异常 → 中性返回并累加 errors（get 记日志，has 不计 errors）', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    h.state.failures.get = new Error('WRONGTYPE')
    await expect(c.get('bad')).resolves.toBeNull()
    expect(c.getStats().errors).toBe(1)
    expect(h.logger.error).toHaveBeenCalledWith(
      '[RedisCluster] Get error',
      expect.objectContaining({ category: 'cache' }),
    )

    h.state.failures.exists = new Error('boom')
    await expect(c.has('bad')).resolves.toBe(false)
    // has() 的 catch 不累加 errors（源码如此，锁定现状）
    expect(c.getStats().errors).toBe(1)
    await c.disconnect()
  })
})

describe('mget/mset', () => {
  it('mset 序列化所有条目并可被 get 读回', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await expect(c.mset({ x: [1], y: { z: 2 } })).resolves.toBe(true)
    expect(lastInstance().mset).toHaveBeenCalledWith({ x: '[1]', y: '{"z":2}' })
    await expect(c.get('x')).resolves.toEqual([1])
    await expect(c.get('y')).resolves.toEqual({ z: 2 })
    await c.disconnect()
  })

  it('mget 只返回存在的 key（值为 null 的跳过）', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.mset({ a: 1, b: 'two' })
    const res = await c.mget(['a', 'missing', 'b'])
    expect(res).toEqual(new Map<string, string | number>([['a', 1], ['b', 'two']]))
    await c.disconnect()
  })

  it('mget 空数组 → 空 Map 且不调用底层', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await expect(c.mget([])).resolves.toEqual(new Map())
    expect(lastInstance().mget).not.toHaveBeenCalled()
    await c.disconnect()
  })

  it('mset 带 ttl → 每个 key 调 expire(floor(ttl/1000))', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.mset({ a: 1, b: 2 }, 5000)
    expect(lastInstance().expire).toHaveBeenCalledWith('a', 5)
    expect(lastInstance().expire).toHaveBeenCalledWith('b', 5)
    expect(lastInstance().expire).toHaveBeenCalledTimes(2)
    await c.disconnect()
  })

  it('mget 底层异常 → 空 Map 且 errors++', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    h.state.failures.mget = new Error('x')
    await expect(c.mget(['a'])).resolves.toEqual(new Map())
    expect(c.getStats().errors).toBe(1)
    await c.disconnect()
  })

  it('mset 底层异常 → false 且 errors++', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    h.state.failures.mset = new Error('x')
    await expect(c.mset({ a: 1 })).resolves.toBe(false)
    expect(c.getStats().errors).toBe(1)
    await c.disconnect()
  })
})

describe('clear / disconnect / stats', () => {
  it('clear → keys("*") 后按批删除（batch=100）', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.mset({ a: 1, b: 2, c: 3 })
    await c.clear()
    expect(lastInstance().keys).toHaveBeenCalledWith('*')
    expect(lastInstance().del).toHaveBeenCalledTimes(3)
    await c.disconnect()
  })

  it('clear 无 key → 不调用 del', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.clear()
    expect(lastInstance().del).not.toHaveBeenCalled()
    await c.disconnect()
  })

  it('disconnect → quit 调用一次、client 置空、connected=false；再次调用无副作用', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()
    const inst = lastInstance()

    await c.disconnect()
    expect(inst.quit).toHaveBeenCalledTimes(1)
    expect(c.isConnected()).toBe(false)
    expect(c.getClient()).toBeNull()

    await c.disconnect()
    expect(inst.quit).toHaveBeenCalledTimes(1)
  })

  it('getStats 返回副本，外部修改不影响内部统计', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    await c.set('k', 'v')
    await c.get('k')
    const snap = c.getStats()
    snap.hits = 999
    expect(c.getStats().hits).toBe(1)
    await c.disconnect()
  })
})

describe('连接失败降级', () => {
  it('无构造器可用 → connect=false，不建 client，未连接时所有操作中性返回', async () => {
    h.state.shape = 'no-ctor'
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())

    await expect(c.connect()).resolves.toBe(false)
    expect(c.isConnected()).toBe(false)
    expect(c.getClient()).toBeNull()
    expect(h.state.instances).toHaveLength(0)

    await expect(c.get('k')).resolves.toBeNull()
    await expect(c.set('k', 1)).resolves.toBe(false)
    await expect(c.delete('k')).resolves.toBe(false)
    await expect(c.has('k')).resolves.toBe(false)
    await expect(c.mset({ k: 1 })).resolves.toBe(false)
    await expect(c.mget(['k'])).resolves.toEqual(new Map())
    await expect(c.clear()).resolves.toBeUndefined()
    expect(c.getStats().errors).toBe(0)
  })

  it('ping 抛错 → connect=false 且记录错误日志', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    // 让构造出的客户端 ping 失败
    h.state.failures.ping = new Error('ECONNREFUSED')
    await expect(c.connect()).resolves.toBe(false)
    expect(c.isConnected()).toBe(false)
    expect(h.logger.error).toHaveBeenCalledWith(
      '[RedisCluster] Failed to connect',
      expect.objectContaining({ category: 'cache' }),
    )
  })

  it('ioredis 加载失败 → 落到模块内 MockRedisClient，功能完整可用', async () => {
    h.state.shape = 'missing'
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({ keyPrefix: '' }))

    await expect(c.connect()).resolves.toBe(true)
    expect(c.isConnected()).toBe(true)
    // 私有类通过公开 API（getClient）观察：构造名即 MockRedisClient
    expect(c.getClient()?.constructor?.name).toBe('MockRedisClient')

    await expect(c.set('a', { x: 1 })).resolves.toBe(true)
    await expect(c.get('a')).resolves.toEqual({ x: 1 })
    await expect(c.has('a')).resolves.toBe(true)
    await expect(c.delete('a')).resolves.toBe(true)
    await expect(c.get('a')).resolves.toBeNull()

    expect(h.logger.info).toHaveBeenCalledWith(
      '[RedisCluster] Using mock Redis client (development mode)',
      { category: 'cache' },
    )
    await c.disconnect()
  })
})

describe('事件回调', () => {
  it('connect 时注册 error/connect/close 三个处理器', async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    expect(Object.keys(lastInstance().handlers).sort()).toEqual(['close', 'connect', 'error'])
    expect(lastInstance().on).toHaveBeenCalledTimes(3)
    await c.disconnect()
  })

  it("'error' 事件 → connected=false、errors++ 并记 error 日志", async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    lastInstance().handlers.error(new Error('boom'))
    expect(c.isConnected()).toBe(false)
    expect(c.getStats().errors).toBe(1)
    expect(h.logger.error).toHaveBeenCalledWith(
      '[RedisCluster] Connection error',
      { category: 'cache', data: { error: 'boom' } },
    )
    await c.disconnect()
  })

  it("'error' 事件传入非 Error → 用 String(err) 包装", async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    lastInstance().handlers.error('raw-string-error')
    expect(c.getStats().errors).toBe(1)
    expect(h.logger.error).toHaveBeenCalledWith(
      '[RedisCluster] Connection error',
      { category: 'cache', data: { error: 'raw-string-error' } },
    )
    await c.disconnect()
  })

  it("'connect' 事件 → connected=true 并记 info 日志", async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    lastInstance().handlers.connect()
    expect(c.isConnected()).toBe(true)
    expect(h.logger.info).toHaveBeenCalledWith(
      '[RedisCluster] Connected to Redis',
      { category: 'cache' },
    )
    await c.disconnect()
  })

  it("'close' 事件 → connected=false 并记 warn 日志", async () => {
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig())
    await c.connect()

    lastInstance().handlers.close()
    expect(c.isConnected()).toBe(false)
    expect(h.logger.warn).toHaveBeenCalledWith(
      '[RedisCluster] Connection closed',
      { category: 'cache' },
    )
    await c.disconnect()
  })
})

// ---------------------------------------------------------------------------
// MockRedisClient 能力（私有类 → 通过 getClient() 公开方法触发）
// ---------------------------------------------------------------------------

describe('MockRedisClient 能力（通过 getClient() 公开 API）', () => {
  async function mockClient() {
    h.state.shape = 'missing'
    const Ctor = await loadModule()
    const c = new Ctor(makeConfig({ keyPrefix: 'm:' }))
    await c.connect()
    return { c, client: c.getClient() as unknown as FakeClient }
  }

  it('get/set/del/exists 直通', async () => {
    const { c, client } = await mockClient()
    await client.set('k', 'v')
    expect(await client.get('k')).toBe('v')
    expect(await client.exists('k')).toBe(1)
    expect(await client.del('k')).toBe(1)
    expect(await client.get('k')).toBeNull()
    expect(await client.exists('k')).toBe(0)
    expect(await client.del('k')).toBe(0)
    await c.disconnect()
  })

  it('set 带 EX → ttl 递减；过期条目 get/exists 返回 null', async () => {
    const { c, client } = await mockClient()
    await client.set('k', 'v', 'EX', 60)
    const ttl = await client.ttl('k')
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(60)

    await client.set('short', 'v', 'EX', 1)
    await new Promise((r) => setTimeout(r, 1100))
    expect(await client.get('short')).toBeNull()
    expect(await client.exists('short')).toBe(0)
    await c.disconnect()
  })

  it('ttl：无 TTL → -1；不存在 → -2', async () => {
    const { c, client } = await mockClient()
    expect(await client.ttl('nope')).toBe(-2)
    await client.set('k', 'v')
    expect(await client.ttl('k')).toBe(-1)
    await c.disconnect()
  })

  it('expire 设置过期时间并刷新 ttl', async () => {
    const { c, client } = await mockClient()
    await client.set('k', 'v')
    expect(await client.expire('k', 30)).toBe(1)
    expect(await client.ttl('k')).toBeGreaterThan(0)
    expect(await client.expire('missing', 30)).toBe(0)
    await c.disconnect()
  })

  it('keys 按 * 通配模式匹配（带前缀）', async () => {
    const { c, client } = await mockClient()
    await client.set('a:1', '1')
    await client.set('a:2', '2')
    await client.set('b:1', '3')

    const all = await client.keys('*')
    expect(all.sort()).toEqual(['m:a:1', 'm:a:2', 'm:b:1'])
    const onlyA = await client.keys('a:*')
    expect(onlyA.sort()).toEqual(['m:a:1', 'm:a:2'])
    await c.disconnect()
  })

  it('mget/mset 批量读写', async () => {
    const { c, client } = await mockClient()
    expect(await client.mset({ x: '1', y: '2' })).toBe('OK')
    expect(await client.mget(['x', 'y', 'z'])).toEqual(['1', '2', null])
    await c.disconnect()
  })

  it('incr/decr 数值增减', async () => {
    const { c, client } = await mockClient()
    expect(await client.incr('n')).toBe(1)
    expect(await client.incr('n')).toBe(2)
    expect(await client.decr('n')).toBe(1)
    expect(await client.get('n')).toBe('1')
    await c.disconnect()
  })

  it('ping 返回 PONG，quit 返回 OK', async () => {
    const { c, client } = await mockClient()
    expect(await client.ping()).toBe('PONG')
    expect(await client.quit()).toBe('OK')
    await c.disconnect()
  })

  it('set 带 PX（毫秒）→ expiresAt 按毫秒计算', async () => {
    const { c, client } = await mockClient()
    await client.set('px', 'v', 'PX', 60_000)
    // 60s 后过期 → ttl 应在 (0, 60] 区间
    const ttl = await client.ttl('px')
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(60)
    expect(await client.get('px')).toBe('v')
    await c.disconnect()
  })

  it('exists 命中已过期条目 → 清理并返回 0', async () => {
    const { c, client } = await mockClient()
    await client.set('gone', 'v', 'EX', 1)
    await new Promise((r) => setTimeout(r, 1100))
    expect(await client.exists('gone')).toBe(0)
    expect(await client.get('gone')).toBeNull()
    await c.disconnect()
  })

  it('disconnect() 清空内部存储', async () => {
    const { c, client } = await mockClient()
    await client.set('k', 'v')
    expect(await client.get('k')).toBe('v')
    ;(client as unknown as { disconnect: () => void }).disconnect()
    expect(await client.get('k')).toBeNull()
    await c.disconnect()
  })

  it('on() 注册事件回调并返回自身（链式）', async () => {
    const { c, client } = await mockClient()
    const cb = vi.fn()
    const ret = client.on('custom', cb)
    expect(ret).toBe(client)
    await c.disconnect()
  })
})

// ---------------------------------------------------------------------------
// distributed barrel
// ---------------------------------------------------------------------------

describe('distributed barrel 导出', () => {
  it('index.ts 导出 HashRing / RedisClusterClient / DistributedCacheManager', async () => {
    const mod = await import('../index')
    expect(typeof mod.HashRing).toBe('function')
    expect(typeof mod.RedisClusterClient).toBe('function')
    expect(typeof mod.DistributedCacheManager).toBe('function')
    expect(typeof mod.getDistributedCache).toBe('function')
  })
})
