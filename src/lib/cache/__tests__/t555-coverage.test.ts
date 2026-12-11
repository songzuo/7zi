// @ts-nocheck
/**
 * T555 新增覆盖 + 真实 bug 回归：
 * 1) LRUCache maxSize=0/负数 写入不落地（bug 修复）
 * 2) HashRing virtualNodes=0 空环不崩溃（bug 修复）
 * 3) DistributedCacheManager 无连接时 set 返回 false（bug 修复）
 * 4) CacheManager undefined 按未命中处理（bug 修复）
 * TTL 相关用 fake timers；redis 边界用桩（仅边界，不 mock 被测逻辑）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LRUCache } from '../lru-cache'
import { CacheManager } from '../CacheManager'
import { HashRing } from '../distributed/HashRing'
import { DistributedCacheManager } from '../distributed/DistributedCacheManager'

describe('T555 LRUCache 容量边界回归', () => {
  it('maxSize=0 时任何写入都不落地', () => {
    const c = new LRUCache<string>(0)
    c.set('a', '1')
    c.set('b', '2')
    expect(c.size).toBe(0)
    expect(c.get('a')).toBeNull()
    expect(c.has('a')).toBe(false)
  })

  it('负 maxSize 同样禁用写入', () => {
    const c = new LRUCache<string>(-5)
    c.set('a', '1')
    expect(c.size).toBe(0)
    expect(c.get('a')).toBeNull()
  })

  it('maxSize=1 时只保留最新一条', () => {
    const c = new LRUCache<string>(1)
    c.set('a', '1')
    c.set('b', '2')
    expect(c.size).toBe(1)
    expect(c.get('a')).toBeNull()
    expect(c.get('b')).toBe('2')
  })

  it('更新已有 key 不触发淘汰，size 不变且值刷新', () => {
    const c = new LRUCache<string>(2)
    c.set('a', '1')
    c.set('b', '2')
    c.set('a', '1-new')
    expect(c.size).toBe(2)
    expect(c.get('a')).toBe('1-new')
    expect(c.get('b')).toBe('2')
  })

  it('get 刷新 LRU 顺序，被访问的 key 不会被优先淘汰', () => {
    const c = new LRUCache<string>(2)
    c.set('a', '1')
    c.set('b', '2')
    expect(c.get('a')).toBe('1') // a 变为最近使用
    c.set('c', '3') // 应淘汰 b（最久未用）
    expect(c.get('b')).toBeNull()
    expect(c.get('a')).toBe('1')
    expect(c.get('c')).toBe('3')
  })

  it('has() 探活同样刷新 LRU 顺序', () => {
    const c = new LRUCache<string>(2)
    c.set('a', '1')
    c.set('b', '2')
    expect(c.has('a')).toBe(true)
    c.set('c', '3')
    expect(c.get('b')).toBeNull()
    expect(c.get('a')).toBe('1')
  })

  it('空键串是合法 key', () => {
    const c = new LRUCache<string>(4)
    c.set('', 'empty')
    expect(c.get('')).toBe('empty')
    expect(c.has('')).toBe(true)
  })

  it('delete 不存在的 key 不抛错且 size 不变', () => {
    const c = new LRUCache<string>(4)
    c.set('a', '1')
    expect(() => c.delete('nope')).not.toThrow()
    expect(c.size).toBe(1)
  })

  it('clear 后 size=0 且可重新写入', () => {
    const c = new LRUCache<string>(4)
    c.set('a', '1'); c.set('b', '2')
    c.clear()
    expect(c.size).toBe(0)
    c.set('c', '3')
    expect(c.get('c')).toBe('3')
  })
})

describe('T555 LRUCache TTL（fake timers）', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('恰在过期时刻仍可读，越过后返回 null', () => {
    vi.setSystemTime(1000)
    const c = new LRUCache<string>(4)
    c.set('k', 'v', 1000) // expiresAt = 2000
    vi.setSystemTime(2000)
    expect(c.get('k')).toBe('v') // now > expiresAt 才算过期
    vi.setSystemTime(2001)
    expect(c.get('k')).toBeNull()
    expect(c.has('k')).toBe(false)
  })

  it('ttl=0 的条目在下一毫秒即过期', () => {
    vi.setSystemTime(5000)
    const c = new LRUCache<string>(4)
    c.set('k', 'v', 0)
    vi.setSystemTime(5001)
    expect(c.get('k')).toBeNull()
  })

  it('负 ttl 写入即过期', () => {
    vi.setSystemTime(5000)
    const c = new LRUCache<string>(4)
    c.set('k', 'v', -100)
    expect(c.get('k')).toBeNull()
  })

  it('过期条目在淘汰清扫时先于有效 LRU 条目被清掉', () => {
    vi.setSystemTime(0)
    const c = new LRUCache<string>(2)
    c.set('stale', 'x', 100) // 100ms 后过期
    c.set('fresh', 'y', 100000)
    vi.setSystemTime(200) // stale 已过期，但仍占名额
    c.set('new', 'z', 100000) // 触发淘汰：应先清 stale，保留 fresh
    expect(c.get('fresh')).toBe('y')
    expect(c.get('new')).toBe('z')
    expect(c.get('stale')).toBeNull()
  })
})

describe('T555 CacheManager 边界', () => {
  let m: CacheManager
  beforeEach(() => { m = new CacheManager() })
  afterEach(() => m.stopCleanup())

  it('undefined 值按未命中：get 返回 null、计 miss 不计 hit、条目被清', () => {
    m.set('u', undefined, 10000)
    expect(m.get('u')).toBeNull()
    const s = m.getStats()
    expect(s.hits).toBe(0)
    expect(s.misses).toBe(1)
    expect(s.size).toBe(0)
  })

  it('null 值往返为 null（未命中哨兵），但不泄漏 undefined', () => {
    m.set('n', null, 10000)
    const v = m.get('n')
    expect(v).toBeNull()
  })

  it('嵌套对象完整往返（引用同一对象）', () => {
    const complex = { nested: { array: [1, 2, 3], obj: { deep: 'value' } } }
    m.set('complex', complex)
    expect(m.get('complex')).toEqual(complex)
  })

  it('空串 key 可正常存取', () => {
    m.set('', 'blank')
    expect(m.get('')).toBe('blank')
  })

  it('同 key 重复 set 覆盖值且 size 不增长', () => {
    m.set('k', 'v1')
    m.set('k', 'v2')
    expect(m.getStats().size).toBe(1)
    expect(m.get('k')).toBe('v2')
  })

  it('getOrSet 命中时不执行 fn', async () => {
    m.set('k', 'cached')
    const fn = vi.fn(async () => 'fresh')
    expect(await m.getOrSet('k', fn)).toBe('cached')
    expect(fn).not.toHaveBeenCalled()
  })

  it('getOrSet fn 抛错时向上抛且不写缓存', async () => {
    const fn = vi.fn(async () => { throw new Error('boom') })
    await expect(m.getOrSet('k', fn)).rejects.toThrow('boom')
    expect(m.get('k')).toBeNull()
  })

  it('generateKey 拼接前缀与参数', () => {
    expect(CacheManager.generateKey('user', 1, 'profile')).toBe('user:1:profile')
    expect(CacheManager.generateKey('p')).toBe('p:')
    expect(CacheManager.generateKey('p', true, 0)).toBe('p:true:0')
  })
})

describe('T555 CacheManager TTL（fake timers）', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('ttl 到期后 get 返回 null 并计 miss', () => {
    vi.setSystemTime(0)
    const m = new CacheManager()
    m.set('k', 'v', 1000)
    expect(m.get('k')).toBe('v')
    vi.setSystemTime(1001)
    expect(m.get('k')).toBeNull()
    expect(m.getStats().misses).toBe(1)
    m.stopCleanup()
  })

  it('getHitRate 在无访问时为 0，有访问后按比例', () => {
    vi.setSystemTime(0)
    const m = new CacheManager()
    expect(m.getHitRate()).toBe(0)
    m.set('k', 'v', 60000)
    m.get('k') // hit
    m.get('nope') // miss
    expect(m.getHitRate()).toBe(0.5)
    m.stopCleanup()
  })
})

describe('T555 HashRing 边界回归', () => {
  const node = (id: string) => ({ id, address: '127.0.0.1', port: 6379, status: 'healthy' as const })

  it('virtualNodes=0 时 getNodeForKey 返回 null 不崩溃', () => {
    const ring = new HashRing({ virtualNodes: 0, hashFunction: 'murmur' } as never)
    ring.addNode(node('n1') as never)
    expect(ring.getNodeForKey('any-key')).toBeNull()
  })

  it('virtualNodes=0 时 getNodesForKey 返回空数组', () => {
    const ring = new HashRing({ virtualNodes: 0, hashFunction: 'murmur' } as never)
    ring.addNode(node('n1') as never)
    expect(ring.getNodesForKey('k', 3)).toEqual([])
  })

  it('空环 getNodeForKey 返回 null、getNodesForKey 返回 []', () => {
    const ring = new HashRing({ virtualNodes: 150, hashFunction: 'murmur' } as never)
    expect(ring.getNodeForKey('k')).toBeNull()
    expect(ring.getNodesForKey('k', 2)).toEqual([])
    expect(ring.getStats().nodeCount).toBe(0)
  })

  it('单节点环任意 key 都指向该节点', () => {
    const ring = new HashRing({ virtualNodes: 150, hashFunction: 'murmur' } as never)
    ring.addNode(node('only') as never)
    for (const k of ['a', 'bb', 'ccc', '', 'long-key-' + 'x'.repeat(100)]) {
      expect(ring.getNodeForKey(k)?.id).toBe('only')
    }
  })

  it('重复 addNode 同 id 不重复建虚拟节点', () => {
    const ring = new HashRing({ virtualNodes: 10, hashFunction: 'murmur' } as never)
    ring.addNode(node('n1') as never)
    const before = ring.getStats().virtualNodeCount
    ring.addNode(node('n1') as never)
    expect(ring.getStats().virtualNodeCount).toBe(before)
    expect(ring.getStats().nodeCount).toBe(1)
  })

  it('removeNode 后 key 不再指向被删节点，删不存在的节点不抛错', () => {
    const ring = new HashRing({ virtualNodes: 150, hashFunction: 'murmur' } as never)
    ring.addNode(node('n1') as never)
    ring.addNode(node('n2') as never)
    ring.removeNode('n1')
    expect(ring.getNode('n1')).toBeNull()
    expect(ring.getAllNodes().map(n => n.id)).toEqual(['n2'])
    expect(() => ring.removeNode('ghost')).not.toThrow()
  })

  it('未知 hashFunction 名回退 murmur 且结果稳定', () => {
    const r1 = new HashRing({ virtualNodes: 50, hashFunction: 'bogus' } as never)
    const r2 = new HashRing({ virtualNodes: 50, hashFunction: 'murmur' } as never)
    r1.addNode(node('n1') as never); r1.addNode(node('n2') as never)
    r2.addNode(node('n1') as never); r2.addNode(node('n2') as never)
    expect(r1.getNodeForKey('stable-key')?.id).toBe(r2.getNodeForKey('stable-key')?.id)
  })

  it('getNodesForKey 不超过物理节点数且不重复', () => {
    const ring = new HashRing({ virtualNodes: 150, hashFunction: 'crc32' } as never)
    ring.addNode(node('n1') as never)
    ring.addNode(node('n2') as never)
    const nodes = ring.getNodesForKey('some-key', 5)
    expect(nodes.length).toBe(2)
    expect(new Set(nodes.map(n => n.id)).size).toBe(2)
  })
})

describe('T555 DistributedCacheManager 无连接回归', () => {
  it('无任何节点时 set 返回 false（不谎报成功）', async () => {
    const manager = new DistributedCacheManager({
      clusterName: 'empty',
      nodes: [],
      replication: false,
    } as never)
    expect(await manager.set('k', 'v')).toBe(false)
  })

  it('无任何节点时 get 返回 null', async () => {
    const manager = new DistributedCacheManager({
      clusterName: 'empty2',
      nodes: [],
      replication: false,
    } as never)
    expect(await manager.get('missing')).toBeNull()
  })
})
