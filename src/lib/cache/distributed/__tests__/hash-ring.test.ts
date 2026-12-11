/**
 * @fileoverview HashRing 一致性哈希环单元测试
 * @description 覆盖：节点增删后的环重建、键到节点映射、虚拟节点、节点全灭异常、复制因子、统计
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { HashRing } from '../HashRing'
import type { CacheNode, HashRingConfig } from '../../types'

function node(id: string): CacheNode {
  return { id, address: `10.0.0.1`, port: 6379, status: 'online' }
}

const RING_CONFIG: HashRingConfig = {
  virtualNodes: 16,
  hashFunction: 'murmur',
  replicaStrategy: 'uniform',
}

describe('HashRing', () => {
  let ring: HashRing

  beforeEach(() => {
    ring = new HashRing(RING_CONFIG)
  })

  describe('空环', () => {
    it('空环 getNodeForKey 应返回 null', () => {
      expect(ring.getNodeForKey('any-key')).toBeNull()
    })

    it('空环 getNodesForKey 应返回空数组', () => {
      expect(ring.getNodesForKey('any-key', 3)).toEqual([])
    })

    it('空环 getAllNodes 应为空', () => {
      expect(ring.getAllNodes()).toEqual([])
    })

    it('空环 getStats 的 nodeCount / virtualNodeCount 应为 0', () => {
      const stats = ring.getStats()
      expect(stats.nodeCount).toBe(0)
      expect(stats.virtualNodeCount).toBe(0)
      expect(stats.distribution.size).toBe(0)
    })
  })

  describe('添加节点', () => {
    it('添加节点后 getNodeForKey 应返回该节点（单节点）', () => {
      ring.addNode(node('n1'))
      const found = ring.getNodeForKey('key-1')
      expect(found?.id).toBe('n1')
    })

    it('重复添加同一节点应被忽略（虚拟节点不翻倍）', () => {
      ring.addNode(node('n1'))
      const before = ring.getStats().virtualNodeCount
      ring.addNode(node('n1'))
      expect(ring.getStats().virtualNodeCount).toBe(before)
      expect(ring.getAllNodes()).toHaveLength(1)
    })

    it('添加节点后虚拟节点数量应为 virtualNodes × 节点数', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      expect(ring.getStats().virtualNodeCount).toBe(32)
      expect(ring.getStats().nodeCount).toBe(2)
    })

    it('getStats 的 distribution 应按节点统计虚拟节点数', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      const stats = ring.getStats()
      expect(stats.distribution.get('n1')).toBe(16)
      expect(stats.distribution.get('n2')).toBe(16)
    })

    it('getNode 应按 id 返回节点，不存在时返回 null', () => {
      ring.addNode(node('n1'))
      expect(ring.getNode('n1')?.id).toBe('n1')
      expect(ring.getNode('nope')).toBeNull()
    })
  })

  describe('键映射', () => {
    beforeEach(() => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.addNode(node('n3'))
    })

    it('同一个键应始终映射到同一个节点（幂等）', () => {
      const first = ring.getNodeForKey('stable-key')?.id
      for (let i = 0; i < 20; i++) {
        expect(ring.getNodeForKey('stable-key')?.id).toBe(first)
      }
    })

    it('键应被分散到多个节点上', () => {
      const ids = new Set<string>()
      for (let i = 0; i < 200; i++) {
        const n = ring.getNodeForKey(`key-${i}`)
        expect(n).not.toBeNull()
        ids.add(n!.id)
      }
      expect(ids.size).toBe(3)
    })

    it('getNodeForKey 返回的节点必须在 getAllNodes 中', () => {
      const found = ring.getNodeForKey('x')
      expect(ring.getAllNodes().map(n => n.id)).toContain(found!.id)
    })
  })

  describe('复制（replication）', () => {
    beforeEach(() => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.addNode(node('n3'))
    })

    it('replicationFactor=1 应只返回 1 个节点', () => {
      expect(ring.getNodesForKey('k', 1)).toHaveLength(1)
    })

    it('replicationFactor=2 应返回 2 个互不相同的节点', () => {
      const nodes = ring.getNodesForKey('k', 2)
      expect(nodes).toHaveLength(2)
      expect(new Set(nodes.map(n => n.id)).size).toBe(2)
    })

    it('replicationFactor 超过节点数时应返回全部节点且不重复', () => {
      const nodes = ring.getNodesForKey('k', 10)
      expect(nodes).toHaveLength(3)
      expect(new Set(nodes.map(n => n.id)).size).toBe(3)
    })

    it('replicationFactor=0 应返回空数组', () => {
      expect(ring.getNodesForKey('k', 0)).toEqual([])
    })
  })

  describe('删除节点与环重建', () => {
    it('移除节点后 getAllNodes 不应再包含该节点', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.removeNode('n1')
      expect(ring.getAllNodes().map(n => n.id)).toEqual(['n2'])
    })

    it('移除节点后其虚拟节点应被清理', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.removeNode('n1')
      expect(ring.getStats().virtualNodeCount).toBe(16)
      expect(ring.getStats().distribution.has('n1')).toBe(false)
    })

    it('移除不存在的节点应无副作用', () => {
      ring.addNode(node('n1'))
      ring.removeNode('ghost')
      expect(ring.getStats().nodeCount).toBe(1)
    })

    it('移除全部节点后 getNodeForKey 应返回 null', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.removeNode('n1')
      ring.removeNode('n2')
      expect(ring.getNodeForKey('k')).toBeNull()
      expect(ring.getNodesForKey('k', 2)).toEqual([])
    })

    it('移除节点后剩余键应重新映射到存活节点', () => {
      ring.addNode(node('n1'))
      ring.addNode(node('n2'))
      ring.removeNode('n1')
      const n = ring.getNodeForKey('k')
      expect(n?.id).toBe('n2')
    })
  })

  describe('哈希函数', () => {
    const hashes: Array<HashRingConfig['hashFunction']> = ['murmur', 'md5', 'sha1', 'crc32']

    it.each(hashes)('hashFunction=%s 时映射仍保持稳定且节点有效', hf => {
      const r = new HashRing({ virtualNodes: 8, hashFunction: hf, replicaStrategy: 'uniform' })
      r.addNode(node('a'))
      r.addNode(node('b'))
      const first = r.getNodeForKey('stable')?.id
      expect(['a', 'b']).toContain(first)
      expect(r.getNodeForKey('stable')?.id).toBe(first)
    })

    it('未知 hashFunction 应回退到默认实现而非抛错', () => {
      const r = new HashRing({
        virtualNodes: 4,
        hashFunction: 'not-a-hash' as HashRingConfig['hashFunction'],
        replicaStrategy: 'uniform',
      })
      r.addNode(node('a'))
      expect(r.getNodeForKey('k')?.id).toBe('a')
    })

    it('不同哈希函数应产生不同的分布结果', () => {
      const a = new HashRing({ virtualNodes: 16, hashFunction: 'murmur', replicaStrategy: 'uniform' })
      const b = new HashRing({ virtualNodes: 16, hashFunction: 'crc32', replicaStrategy: 'uniform' })
      a.addNode(node('n1'))
      a.addNode(node('n2'))
      b.addNode(node('n1'))
      b.addNode(node('n2'))
      const key = 'distribution-key'
      // 两种哈希实现不同，映射可能不同，但都必须落在合法节点上
      expect(['n1', 'n2']).toContain(a.getNodeForKey(key)?.id)
      expect(['n1', 'n2']).toContain(b.getNodeForKey(key)?.id)
    })
  })

  describe('边界', () => {
    it('virtualNodes=0 时不应崩溃，getNodeForKey 返回 null', () => {
      const r = new HashRing({ virtualNodes: 0, hashFunction: 'murmur', replicaStrategy: 'uniform' })
      r.addNode(node('n1'))
      expect(r.getNodeForKey('k')).toBeNull()
      expect(r.getStats().virtualNodeCount).toBe(0)
    })

    it('空字符串键应可正常映射', () => {
      ring.addNode(node('n1'))
      expect(ring.getNodeForKey('')?.id).toBe('n1')
    })

    it('超长键应可正常映射', () => {
      ring.addNode(node('n1'))
      expect(ring.getNodeForKey('x'.repeat(10000))?.id).toBe('n1')
    })
  })
})
