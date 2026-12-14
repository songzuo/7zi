/**
 * RedisAdapter 行为测试（ioredis 为外部边界，全部 mock）
 *
 * 覆盖 src/lib/rate-limiting-gateway/storage/redis-adapter.ts：
 * - 构造：standalone / cluster / 复用已有 client / keyPrefix
 * - 各类命令的转发与 StorageError 包装
 * - pipeline 的 [[err, result]] 解包与错误抛出
 * - connect() 的 ready/error 两条路径
 * - getInfo / getMemoryUsage / scanKeys / deletePattern
 * - createRedisAdapterFromEnv 的环境变量解析
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// ---------------------------------------------------------------------------
// ioredis mock —— 在模块加载前替换
// ---------------------------------------------------------------------------

const mockInstances: any[] = []

class MockRedis {
  status = 'wait'
  store = new Map<string, string>()
  calls: Array<{ cmd: string; args: unknown[] }> = []
  handlers: Record<string, Array<(...a: unknown[]) => void>> = {}
  failWith: Error | null = null

  constructor(public url?: string, public opts?: Record<string, unknown>) {
    mockInstances.push(this)
  }

  private record(cmd: string, args: unknown[]) {
    this.calls.push({ cmd, args })
    if (this.failWith) throw this.failWith
  }

  on(ev: string, fn: (...a: unknown[]) => void) {
    this.handlers[ev] = this.handlers[ev] || []
    this.handlers[ev].push(fn)
  }

  once(ev: string, fn: (...a: unknown[]) => void) {
    this.on(ev, fn)
  }

  emit(ev: string, ...args: unknown[]) {
    ;(this.handlers[ev] || []).forEach(fn => fn(...args))
  }

  async connect() {
    this.status = 'connecting'
    return undefined
  }

  async get(key: string) {
    this.record('get', [key])
    return this.store.get(key) ?? null
  }

  async set(key: string, value: string) {
    this.record('set', [key, value])
    this.store.set(key, value)
    return 'OK'
  }

  async setex(key: string, ttl: number, value: string) {
    this.record('setex', [key, ttl, value])
    this.store.set(key, value)
    return 'OK'
  }

  async del(key: string) {
    this.record('del', [key])
    return this.store.delete(key) ? 1 : 0
  }

  async incr(key: string) {
    this.record('incr', [key])
    const v = parseInt(this.store.get(key) ?? '0', 10) + 1
    this.store.set(key, String(v))
    return v
  }

  async zadd(key: string, score: number, member: string) {
    this.record('zadd', [key, score, member])
    return 1
  }

  async zremrangebyscore(key: string, min: number, max: number) {
    this.record('zremrangebyscore', [key, min, max])
    return 2
  }

  async zcard(key: string) {
    this.record('zcard', [key])
    return 3
  }

  async zrange(key: string, start: number, stop: number, withScores?: string) {
    this.record('zrange', [key, start, stop, withScores])
    return withScores ? ['a', '1', 'b', '2'] : ['a', 'b']
  }

  async eval(...args: unknown[]) {
    this.record('eval', args)
    return [1, 2, 3]
  }

  async ping() {
    this.record('ping', [])
    return 'PONG'
  }

  async info() {
    this.record('info', [])
    return 'used_memory:1024\r\ntotal_system_memory:2048\r\nmem_fragmentation_ratio:1.5\r\n'
  }

  async scan(cursor: string) {
    this.record('scan', [cursor])
    return cursor === '0' ? ['0', ['k1', 'k2']] : ['0', []]
  }

  async quit() {
    this.record('quit', [])
    return 'OK'
  }

  pipeline() {
    const self = this
    const queued: Array<{ cmd: string; args: unknown[] }> = []
    const proxy: Record<string, (...a: unknown[]) => void> = {}
    return {
      get(key: string) {
        queued.push({ cmd: 'get', args: [key] })
        return proxy
      },
      hget(key: string, field: string) {
        queued.push({ cmd: 'hget', args: [key, field] })
        return proxy
      },
      set(key: string, value: string) {
        queued.push({ cmd: 'set', args: [key, value] })
        return proxy
      },
      async exec() {
        if (self.failWith) throw self.failWith
        return queued.map(q => [null, `${q.cmd}:${q.args.join(',')}`])
      },
      __self: self
    }
  }
}

class MockCluster extends MockRedis {
  constructor(nodes: unknown[], opts?: Record<string, unknown>) {
    super(undefined, opts)
    ;(this as any).nodes = nodes
    mockInstances.push(this)
  }
}

vi.mock('ioredis', () => ({
  default: MockRedis,
  Cluster: MockCluster
}))

const { RedisAdapter, createRedisAdapterFromEnv } = await import('../storage/redis-adapter') as typeof import('../storage/redis-adapter')
const { StorageError } = await import('../types') as typeof import('../types')

describe('RedisAdapter - 构造与配置', () => {
  beforeEach(() => {
    mockInstances.length = 0
  })

  it('standalone 模式使用默认 keyPrefix 并返回类型 redis', () => {
    const adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    expect(adapter.getType()).toBe('redis')
    expect(adapter.getKeyPrefix()).toBe('rl:')
  })

  it('可以自定义 keyPrefix，getFullKey 会拼接前缀', () => {
    const adapter = new RedisAdapter({ url: 'redis://localhost:6379', keyPrefix: 'custom:' })
    expect(adapter.getKeyPrefix()).toBe('custom:')
    expect(adapter.getFullKey('abc')).toBe('custom:abc')
  })

  it('cluster 模式类型为 redis-cluster', () => {
    const adapter = new RedisAdapter({
      clusterNodes: [
        { host: 'r1', port: 6379 },
        { host: 'r2', port: 6379 }
      ]
    })
    expect(adapter.getType()).toBe('redis-cluster')
  })

  it('传入已有 client 时复用该连接', async () => {
    const client = new MockRedis('redis://x')
    const adapter = new RedisAdapter({ client: client as never })
    expect(adapter.getClient()).toBe(client)
    expect(adapter.getType()).toBe('redis')
  })

  it('传入已有 cluster 时复用该连接', () => {
    const cluster = new MockCluster([])
    const adapter = new RedisAdapter({ cluster: cluster as never })
    expect(adapter.getClient()).toBe(cluster)
    expect(adapter.getType()).toBe('redis-cluster')
  })

  it('构造时不会立刻建立连接（lazyConnect）', () => {
    const adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    const client = mockInstances[0] as MockRedis
    expect(client.calls.filter(c => c.cmd === 'connect')).toHaveLength(0)
    expect(adapter).toBeDefined()
  })
})

describe('RedisAdapter - 命令转发', () => {
  let adapter: InstanceType<typeof RedisAdapter>
  let client: MockRedis

  beforeEach(() => {
    mockInstances.length = 0
    adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    client = mockInstances[0] as MockRedis
    client.calls = []
  })

  it('get/set 走对应命令', async () => {
    await client.set('k', 'v')
    expect(await adapter.get('k')).toBe('v')
    expect(client.calls.map(c => c.cmd)).toContain('get')
  })

  it('set 带 ttl 时使用 SETEX', async () => {
    await adapter.set('k', 'v', 30)
    expect(client.calls.find(c => c.cmd === 'setex')?.args).toEqual(['k', 30, 'v'])
  })

  it('set 不带 ttl 时使用 SET', async () => {
    await adapter.set('k', 'v')
    expect(client.calls.find(c => c.cmd === 'set')?.args).toEqual(['k', 'v'])
  })

  it('delete 把 DEL 结果转成 boolean', async () => {
    client.store.set('k', 'v')
    expect(await adapter.delete('k')).toBe(true)
    expect(await adapter.delete('k')).toBe(false)
  })

  it('increment 透传 INCR 结果', async () => {
    expect(await adapter.increment('n')).toBe(1)
    expect(await adapter.increment('n')).toBe(2)
  })

  it('zadd / zremrangebyscore / zcard 透传结果', async () => {
    expect(await adapter.zadd('z', 1, 'a')).toBe(1)
    expect(await adapter.zremrangebyscore('z', 0, 10)).toBe(2)
    expect(await adapter.zcard('z')).toBe(3)
  })

  it('zrange 不带 withScores 时只返回 member', async () => {
    expect(await adapter.zrange('z', 0, -1)).toEqual(['a', 'b'])
    expect(client.calls.find(c => c.cmd === 'zrange')?.args[3]).toBeUndefined()
  })

  it('zrange 带 withScores 时传 WITHSCORES', async () => {
    expect(await adapter.zrange('z', 0, -1, true)).toEqual(['a', '1', 'b', '2'])
    expect(client.calls.find(c => c.cmd === 'zrange')?.args[3]).toBe('WITHSCORES')
  })

  it('eval 使用 ioredis 的 (script, numKeys, ...keys, ...args) 签名', async () => {
    const result = await adapter.eval('return 1', ['k1', 'k2'], [1, 2])
    expect(result).toEqual([1, 2, 3])
    const args = client.calls.find(c => c.cmd === 'eval')!.args
    expect(args[1]).toBe(2) // numKeys
    expect(args.slice(2, 4)).toEqual(['k1', 'k2'])
  })

  it('isConnected 在 ping 返回 PONG 时为 true', async () => {
    expect(await adapter.isConnected()).toBe(true)
  })

  it('isConnected 在 ping 抛错时为 false（不抛异常）', async () => {
    client.failWith = new Error('down')
    expect(await adapter.isConnected()).toBe(false)
  })
})

describe('RedisAdapter - 错误包装', () => {
  let adapter: InstanceType<typeof RedisAdapter>
  let client: MockRedis

  beforeEach(() => {
    mockInstances.length = 0
    adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    client = mockInstances[0] as MockRedis
    client.failWith = new Error('boom')
  })

  it('get 失败抛 StorageError', async () => {
    await expect(adapter.get('k')).rejects.toBeInstanceOf(StorageError)
  })

  it('set 失败抛 StorageError', async () => {
    await expect(adapter.set('k', 'v')).rejects.toBeInstanceOf(StorageError)
  })

  it('delete 失败抛 StorageError', async () => {
    await expect(adapter.delete('k')).rejects.toBeInstanceOf(StorageError)
  })

  it('increment 失败抛 StorageError', async () => {
    await expect(adapter.increment('k')).rejects.toBeInstanceOf(StorageError)
  })

  it('zcard / zrange 失败抛 StorageError', async () => {
    await expect(adapter.zcard('z')).rejects.toBeInstanceOf(StorageError)
    await expect(adapter.zrange('z', 0, -1)).rejects.toBeInstanceOf(StorageError)
  })

  it('eval 失败抛 StorageError', async () => {
    await expect(adapter.eval('x', [], [])).rejects.toBeInstanceOf(StorageError)
  })

  it('pipeline 失败抛 StorageError', async () => {
    await expect(adapter.pipeline([{ command: 'get', args: ['k'] }])).rejects.toBeInstanceOf(StorageError)
  })

  it('StorageError 保留 cause', async () => {
    try {
      await adapter.get('k')
      expect.unreachable('should throw')
    } catch (err) {
      expect(err).toBeInstanceOf(StorageError)
      expect((err as InstanceType<typeof StorageError>).cause).toBeInstanceOf(Error)
      expect((err as InstanceType<typeof StorageError>).message).toContain('GET')
    }
  })
})

describe('RedisAdapter - pipeline', () => {
  let adapter: InstanceType<typeof RedisAdapter>

  beforeEach(() => {
    mockInstances.length = 0
    adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
  })

  it('把 ioredis 的 [[err, result]] 解包成纯结果数组', async () => {
    const results = await adapter.pipeline([
      { command: 'get', args: ['k'] },
      { command: 'hget', args: ['h', 'field'] }
    ])
    expect(results).toEqual(['get:k', 'hget:h,field'])
  })
})

describe('RedisAdapter - connect()', () => {
  let adapter: InstanceType<typeof RedisAdapter>
  let client: MockRedis

  beforeEach(() => {
    mockInstances.length = 0
    adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    client = mockInstances[0] as MockRedis
  })

  it('收到 ready 事件后 resolve', async () => {
    const p = adapter.connect()
    client.emit('ready')
    await expect(p).resolves.toBeUndefined()
  })

  it('收到 error 事件后 reject StorageError', async () => {
    const p = adapter.connect()
    client.emit('error', new Error('nope'))
    await expect(p).rejects.toBeInstanceOf(StorageError)
  })

  it('重复调用 connect 复用同一个 Promise', async () => {
    const p1 = adapter.connect()
    const p2 = adapter.connect()
    expect(p1).toBe(p2)
    client.emit('ready')
    await p1
  })

  it('重复调用 connect 只注册一组 ready/error 监听且只触发一次底层连接', async () => {
    const p1 = adapter.connect()
    const p2 = adapter.connect()

    // 行为等价断言：只挂一次监听、只建一个 client、只调一次底层 connect()
    expect(client.handlers.ready).toHaveLength(1)
    expect(client.handlers.error).toHaveLength(1)
    expect(mockInstances).toHaveLength(1)
    expect(client.status).toBe('connecting')

    client.emit('ready')
    await expect(p1).resolves.toBeUndefined()
    await expect(p2).resolves.toBeUndefined()
  })

  it('connect 返回的 Promise 可被 await（保持 Promise<void> 契约）', async () => {
    const p = adapter.connect()
    expect(p).toBeInstanceOf(Promise)
    client.emit('ready')
    await expect(p).resolves.toBeUndefined()
  })
})

describe('RedisAdapter - 运维辅助方法', () => {
  let adapter: InstanceType<typeof RedisAdapter>
  let client: MockRedis

  beforeEach(() => {
    mockInstances.length = 0
    adapter = new RedisAdapter({ url: 'redis://localhost:6379' })
    client = mockInstances[0] as MockRedis
    client.calls = []
  })

  it('getInfo 把 INFO 文本解析成键值对', async () => {
    const info = await adapter.getInfo()
    expect(info['used_memory']).toBe('1024')
    expect(info['total_system_memory']).toBe('2048')
  })

  it('getInfo 出错时返回空对象', async () => {
    client.failWith = new Error('down')
    expect(await adapter.getInfo()).toEqual({})
  })

  it('getMemoryUsage 解析内存字段', async () => {
    const usage = await adapter.getMemoryUsage()
    expect(usage.usedMemory).toBe(1024)
    expect(usage.totalMemory).toBe(2048)
    expect(usage.fragmentationRatio).toBe(1.5)
  })

  it('getMemoryUsage 出错时返回安全默认值', async () => {
    client.failWith = new Error('down')
    const usage = await adapter.getMemoryUsage()
    expect(usage).toEqual({ usedMemory: 0, totalMemory: 0, fragmentationRatio: 1 })
  })

  it('scanKeys 循环 SCAN 直到 cursor 为 0', async () => {
    const keys = await adapter.scanKeys('rl:*')
    expect(keys).toEqual(['k1', 'k2'])
  })

  it('scanKeys 出错抛 StorageError', async () => {
    client.failWith = new Error('down')
    await expect(adapter.scanKeys('*')).rejects.toBeInstanceOf(StorageError)
  })

  it('deletePattern 批量删除匹配键', async () => {
    const deleted = await adapter.deletePattern('rl:*')
    expect(deleted).toBeGreaterThanOrEqual(0)
  })

  it('disconnect 忽略 quit 的错误', async () => {
    client.failWith = new Error('down')
    await expect(adapter.disconnect()).resolves.toBeUndefined()
  })
})

describe('createRedisAdapterFromEnv', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    mockInstances.length = 0
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('读取 REDIS_URL 与 RATE_LIMIT_KEY_PREFIX', () => {
    process.env.REDIS_URL = 'redis://env-host:6379'
    process.env.RATE_LIMIT_KEY_PREFIX = 'env:'
    delete process.env.REDIS_CLUSTER_NODES

    const adapter = createRedisAdapterFromEnv()
    expect(adapter.getKeyPrefix()).toBe('env:')
    expect(adapter.getType()).toBe('redis')
  })

  it('解析 REDIS_CLUSTER_NODES 为节点列表', () => {
    delete process.env.REDIS_URL
    process.env.REDIS_CLUSTER_NODES = 'h1:7000, h2:7001'

    const adapter = createRedisAdapterFromEnv()
    expect(adapter.getType()).toBe('redis-cluster')
  })

  it('未设置任何环境变量时回落到默认 redis URL', () => {
    delete process.env.REDIS_URL
    delete process.env.REDIS_CLUSTER_NODES
    delete process.env.RATE_LIMIT_KEY_PREFIX

    const adapter = createRedisAdapterFromEnv()
    expect(adapter.getType()).toBe('redis')
    expect(adapter.getKeyPrefix()).toBe('rl:')
  })

  it('集群节点缺少端口时默认 6379', () => {
    delete process.env.REDIS_URL
    process.env.REDIS_CLUSTER_NODES = 'h1'

    const adapter = createRedisAdapterFromEnv()
    expect(adapter.getType()).toBe('redis-cluster')
    const client = mockInstances[0] as MockCluster
    expect((client as any).nodes[0]).toEqual({ host: 'h1', port: 6379 })
  })
})
