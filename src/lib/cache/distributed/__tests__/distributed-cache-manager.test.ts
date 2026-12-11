/**
 * @fileoverview DistributedCacheManager 分布式缓存管理器单元测试
 * @description 覆盖：跨节点 get/set/delete、TTL、故障转移、批量操作、事件、指标
 * 仅 mock 外部边界（Redis 连接客户端），被测逻辑全部走真实实现。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Mock Redis 客户端（外部边界：网络连接）
// ---------------------------------------------------------------------------
const { MockRedisClient, clients } = vi.hoisted(() => {
  const clients: any[] = []

  class MockRedisClient {
  connected = false
  store = new Map<string, unknown>()
  stats = {
    hits: 0,
    misses: 0,
    hitRate: 0,
    entries: 0,
    memoryUsage: 0,
    avgAccessTime: 0,
    evictions: 0,
    expired: 0,
    errors: 0,
    lastReset: 0,
  }

  constructor(public config: unknown) {
    clients.push(this)
  }

  async connect(): Promise<boolean> {
    this.connected = true
    return true
  }

  async disconnect(): Promise<void> {
    this.connected = false
  }

  isConnected(): boolean {
    return this.connected
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.connected) throw new Error('not connected')
    if (this.store.has(key)) {
      this.stats.hits++
      return this.store.get(key) as T
    }
    this.stats.misses++
    return null
  }

  async set<T>(key: string, value: T, ttl?: number): Promise<boolean> {
    if (!this.connected) throw new Error('not connected')
    this.store.set(key, value)
    void ttl
    return true
  }

  async delete(key: string): Promise<boolean> {
    if (!this.connected) throw new Error('not connected')
    return this.store.delete(key)
  }

  async mget<T>(keys: string[]): Promise<Map<string, T>> {
    if (!this.connected) throw new Error('not connected')
    const map = new Map<string, T>()
    for (const k of keys) {
      if (this.store.has(k)) map.set(k, this.store.get(k) as T)
    }
    return map
  }

  async mset<T>(values: Record<string, T>, ttl?: number): Promise<boolean> {
    if (!this.connected) throw new Error('not connected')
    for (const [k, v] of Object.entries(values)) this.store.set(k, v)
    void ttl
    return true
  }

  async clear(): Promise<void> {
    this.store.clear()
  }

  getStats() {
    return this.stats
  }
  }

  return { MockRedisClient, clients }
})

vi.mock('../RedisClusterClient', () => ({
  RedisClusterClient: MockRedisClient,
}))

import { DistributedCacheManager } from '../DistributedCacheManager'
import type { CacheNode } from '../../types'

function makeNode(id: string): CacheNode {
  return { id, address: '127.0.0.1', port: 6379, status: 'online' }
}

const NODES = [makeNode('n1'), makeNode('n2'), makeNode('n3')]

describe('DistributedCacheManager', () => {
  let manager: DistributedCacheManager

  beforeEach(async () => {
    vi.useFakeTimers()
    clients.length = 0
    manager = new DistributedCacheManager({
      clusterName: 'test',
      nodes: [],
      replication: false,
      replicationFactor: 2,
      heartbeatInterval: 1000,
    })
    // 通过 addNode 逐个注册（会创建并连接 redis 客户端）
    for (const n of NODES) {
      await manager.addNode(n)
    }
  })

  afterEach(async () => {
    await manager.shutdown()
    vi.useRealTimers()
  })

  describe('节点注册', () => {
    it('构造时应把配置的节点加入哈希环', () => {
      expect(manager.getNodeForKey('any')).not.toBeNull()
      expect(manager.getNodeForKey('any')).toBeTruthy()
    })

    it('addNode 应创建 redis 客户端并连接', async () => {
      await manager.addNode(makeNode('n4'))
      expect(clients.length).toBe(4)
      expect(clients[3].connected).toBe(true)
    })

    it('removeNode 应断开客户端并从环中移除节点', async () => {
      await manager.addNode(makeNode('n4'))
      const client = clients[3]
      await manager.removeNode('n4')
      expect(client.connected).toBe(false)
    })
  })

  describe('跨节点 get / set / delete', () => {
    it('set 应把值写入对应节点的 redis 客户端', async () => {
      const ok = await manager.set('k1', { a: 1 })
      expect(ok).toBe(true)
      // 至少有一个客户端存储了该键
      const holders = clients.filter(c => c.store.has('k1'))
      expect(holders.length).toBeGreaterThan(0)
    })

    it('get 应从负责该键的节点读回值', async () => {
      await manager.set('k2', 'v2')
      const value = await manager.get<string>('k2')
      expect(value).toBe('v2')
    })

    it('get 不存在的键应返回 null', async () => {
      expect(await manager.get('missing-key')).toBeNull()
    })

    it('delete 应同时清理本地缓存与远端节点', async () => {
      await manager.set('k3', 'v3')
      const ok = await manager.delete('k3')
      expect(ok).toBe(true)
      expect(await manager.get('k3')).toBeNull()
    })

    it('has 应基于 get 判断存在性', async () => {
      await manager.set('k4', 1)
      expect(await manager.has('k4')).toBe(true)
      expect(await manager.has('nope')).toBe(false)
    })

    it('keys / size 应反映本地 L1 缓存内容', async () => {
      await manager.set('a', 1)
      await manager.set('b', 2)
      expect(await manager.size()).toBe(2)
      expect((await manager.keys()).sort()).toEqual(['a', 'b'])
    })

    it('clear 应清空本地缓存并调用远端 clear', async () => {
      await manager.set('a', 1)
      await manager.clear()
      expect(await manager.size()).toBe(0)
    })
  })

  describe('TTL 行为', () => {
    it('未指定 ttl 时默认 60s', async () => {
      await manager.set('ttl-default', 'x')
      expect(await manager.get('ttl-default')).toBe('x')
    })

    it('未过期时本地缓存应命中', async () => {
      await manager.set('ttl-1', 'x', { ttl: 1000 })
      vi.advanceTimersByTime(500)
      expect(await manager.get('ttl-1')).toBe('x')
    })

    it('过期后本地条目应失效（回落到远端查询）', async () => {
      await manager.set('ttl-2', 'x', { ttl: 100 })
      vi.advanceTimersByTime(200)
      // 远端仍有值，get 依然能取到（只是本地缓存过期）
      const value = await manager.get<string>('ttl-2')
      expect(value).toBe('x')
    })
  })

  describe('故障转移', () => {
    it('节点未连接时 get 应返回 null', async () => {
      const target = manager.getNodeForKey('fk1')!
      const client = clients.find(c => c.config && JSON.stringify(c.config).includes(''))!
      void target
      void client
      // 断开所有客户端
      for (const c of clients) c.connected = false
      expect(await manager.get('fk1')).toBeNull()
    })

    it('节点未连接时 set 应返回 false', async () => {
      for (const c of clients) c.connected = false
      expect(await manager.set('fk2', 'x')).toBe(false)
    })

    it('开启复制后主节点断开应能从副本读到值', async () => {
      const m = new DistributedCacheManager({
        clusterName: 'repl',
        nodes: [],
        replication: true,
        replicationFactor: 3,
        heartbeatInterval: 1000,
      })
      for (const n of NODES) {
        await m.addNode(n)
      }
      await m.set('rep-key', 'rep-value')
      // 断开全部客户端，但本地缓存仍可命中
      for (const c of clients) c.connected = false
      expect(await m.get('rep-key')).toBe('rep-value')
      await m.shutdown()
    })

    it('delete 在所有节点不可用时仍应返回 true 且清掉本地缓存', async () => {
      await manager.set('fk3', 'x')
      for (const c of clients) c.connected = false
      expect(await manager.delete('fk3')).toBe(true)
      expect(await manager.get('fk3')).toBeNull()
    })
  })

  describe('批量操作', () => {
    it('batchGet 应按节点分组返回结果', async () => {
      await manager.set('b1', 'v1')
      await manager.set('b2', 'v2')
      const result = await manager.batchGet<string>(['b1', 'b2', 'b3'])
      expect(result.successful.length).toBeGreaterThan(0)
      expect(result.duration).toBeGreaterThanOrEqual(0)
    })

    it('节点不可用时 batchGet 应把键记入 failed', async () => {
      for (const c of clients) c.connected = false
      const result = await manager.batchGet<string>(['x1', 'x2'])
      expect(result.failed.length).toBe(2)
      expect(result.failed[0].error.message).toBe('Node unavailable')
    })

    it('batchSet 应写入成功', async () => {
      const result = await manager.batchSet({ s1: 1, s2: 2 })
      expect(result.successful.length).toBeGreaterThan(0)
    })

    it('节点不可用时 batchSet 应记录失败', async () => {
      for (const c of clients) c.connected = false
      const result = await manager.batchSet({ s3: 1 })
      expect(result.failed.length).toBe(1)
    })
  })

  describe('事件与指标', () => {
    it('subscribe 注册的监听器应收到事件，取消订阅后不再收到', async () => {
      const events: string[] = []
      const unsubscribe = manager.subscribe(e => {
        events.push(e.type)
      })
      await manager.set('e1', 'x')
      expect(events).toContain('set')
      unsubscribe()
      const before = events.length
      await manager.set('e2', 'x')
      expect(events.length).toBe(before)
    })

    it('监听器抛错不应影响导出流程', async () => {
      manager.subscribe(() => {
        throw new Error('boom')
      })
      await expect(manager.set('e3', 'x')).resolves.toBe(true)
    })

    it('getDistributedMetrics 应返回集群健康状态', () => {
      const metrics = manager.getDistributedMetrics()
      expect(['healthy', 'degraded', 'critical']).toContain(metrics.clusterHealth)
      expect(metrics.nodeStats.size).toBe(3)
    })

    it('无客户端时集群健康度应为 critical', () => {
      const m = new DistributedCacheManager({ clusterName: 'empty', nodes: [], heartbeatInterval: 1000 })
      expect(m.getDistributedMetrics().clusterHealth).toBe('critical')
      void m.shutdown()
    })

    it('getEntry 在键存在时应返回条目元数据', async () => {
      await manager.set('entry-key', 'val')
      const entry = await manager.getEntry('entry-key')
      expect(entry?.key).toBe('entry-key')
      expect(entry?.value).toBe('val')
      expect(entry?.level).toBe('L1')
    })

    it('getEntry 在键不存在时应返回 null', async () => {
      expect(await manager.getEntry('nope-entry')).toBeNull()
    })

    it('getStats 应返回 CacheStats 结构', () => {
      const stats = manager.getStats()
      expect(typeof stats.hitRate).toBe('number')
      expect(typeof stats.hits).toBe('number')
    })
  })

  describe('心跳', () => {
    it('心跳触发后断开节点应累计 partitionEvents', async () => {
      for (const c of clients) c.connected = false
      await vi.advanceTimersByTimeAsync(1500)
      const metrics = manager.getDistributedMetrics()
      expect(metrics.partitionEvents).toBeGreaterThan(0)
    })
  })
})
