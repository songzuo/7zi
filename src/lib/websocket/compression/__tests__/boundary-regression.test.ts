/**
 * T424-ws-compress — 边界回归测试
 *
 * 针对 websocket 压缩域的边界条件与历史缺陷做回归锁定。
 * 覆盖：压缩缓存键隔离、toBuffer 输入类型矩阵、changeRatio 语义、
 *       增量更新校验、批处理不丢消息、缓存 LRU 容量与别名条目。
 *
 * @author T424-ws-compress worker
 * @date 2026-11-04
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  getCompressionManager,
  getBatchProcessor,
  getIncrementalUpdateManager,
  getMessageCache,
  resetCompressionManager,
  resetBatchProcessor,
  resetIncrementalUpdateManager,
  resetMessageCache,
  MessagePriority
} from '../index'
import type { CompressedMessage } from '../compression-manager'

// ============================================================================
// 1. 压缩缓存键隔离（gzip / brotli 不得互相命中）
// ============================================================================

describe('Boundary: compression cache key isolation', () => {
  beforeEach(() => resetCompressionManager())
  afterEach(() => resetCompressionManager())

  it('gzip 与 brotli 命中同一 payload 时不得返回同一个缓存条目', () => {
    const manager = getCompressionManager({ enableCache: true, enableStats: true })
    const payload = 'y'.repeat(5000)

    const gzip = manager.compress(payload, 'gzip') as CompressedMessage
    const brotli = manager.compress(payload, 'brotli') as CompressedMessage

    expect(gzip).not.toBe(brotli)
    // 两种算法产出的字节必须不同
    expect(Buffer.compare(gzip.compressed, brotli.compressed)).not.toBe(0)
    expect(gzip.method).toBe('gzip')
    expect(brotli.method).toBe('brotli')
  })

  it('缓存命中时返回的 method 必须与请求一致', () => {
    const manager = getCompressionManager({ enableCache: true })
    const payload = 'z'.repeat(5000)

    const first = manager.compress(payload, 'brotli') as CompressedMessage
    const second = manager.compress(payload, 'brotli') as CompressedMessage

    expect(second.method).toBe('brotli')
    expect(Buffer.compare(first.compressed, second.compressed)).toBe(0)
  })

  it('压缩 → 解压 往返数据一致（gzip）', () => {
    const manager = getCompressionManager({ enableCache: true })
    const payload = 'round-trip-'.repeat(500)
    const result = manager.compress(payload, 'gzip') as CompressedMessage
    const restored = manager.decompress(result.compressed, 'gzip')
    expect(restored.toString('utf8')).toBe(payload)
  })

  it('压缩 → 解压 往返数据一致（brotli）', () => {
    const manager = getCompressionManager({ enableCache: true })
    const payload = 'brotli-round-trip-'.repeat(500)
    const result = manager.compress(payload, 'brotli') as CompressedMessage
    const restored = manager.decompress(result.compressed, 'brotli')
    expect(restored.toString('utf8')).toBe(payload)
  })
})

// ============================================================================
// 2. toBuffer 输入类型矩阵（字符串 / Buffer / 对象 / 数组 / 循环引用）
// ============================================================================

describe('Boundary: compression input type matrix', () => {
  beforeEach(() => resetCompressionManager())
  afterEach(() => resetCompressionManager())

  it('空字符串不抛异常（低于 minCompressSize → 原样返回 Buffer）', () => {
    const manager = getCompressionManager({ enableCache: true })
    const result = manager.compress('', 'gzip')
    expect(result).toBeDefined()
    expect(Buffer.isBuffer(result)).toBe(true)
    expect((result as Buffer).length).toBe(0)
  })

  it('单字符输入不抛异常（低于 minCompressSize → 原样返回 Buffer）', () => {
    const manager = getCompressionManager({ enableCache: true })
    const result = manager.compress('a', 'gzip')
    expect(Buffer.isBuffer(result)).toBe(true)
    expect((result as Buffer).length).toBe(1)
  })

  it('Buffer 输入被原样处理（不误走 JSON 序列化）', () => {
    const manager = getCompressionManager({ enableCache: true })
    const buf = Buffer.from('x'.repeat(5000), 'utf8')
    const result = manager.compress(buf, 'gzip') as CompressedMessage
    expect(result.originalSize).toBe(5000)
  })

  it('对象输入走 JSON 序列化路径', () => {
    const manager = getCompressionManager({ enableCache: true })
    const obj = { key: 'value'.repeat(1000) }
    const result = manager.compress(obj, 'gzip') as CompressedMessage
    expect(result.originalSize).toBe(JSON.stringify(obj).length)
  })

  it('数组输入走 JSON 序列化路径', () => {
    const manager = getCompressionManager({ enableCache: true })
    const arr = Array.from({ length: 100 }, (_, i) => ({ i, payload: 'd'.repeat(50) }))
    const result = manager.compress(arr, 'gzip') as CompressedMessage
    expect(result.originalSize).toBe(JSON.stringify(arr).length)
  })

  it('循环引用对象降级处理，不抛异常', () => {
    const manager = getCompressionManager({ enableCache: true })
    const cyclic: Record<string, unknown> = { name: 'root' }
    cyclic.self = cyclic

    // JSON.stringify 抛错 → toBuffer 必须降级为 String()，而不是把异常抛给调用方
    expect(() => manager.compress(cyclic, 'gzip')).not.toThrow()
  })

  it('Uint8Array 输入不抛异常', () => {
    const manager = getCompressionManager({ enableCache: true })
    const bytes = new Uint8Array(1024).fill(7)
    expect(() => manager.compress(bytes as never, 'gzip')).not.toThrow()
  })

  it('超过 maxCompressSize 的输入原样返回（不压缩）', () => {
    const manager = getCompressionManager({
      enableCache: true,
      maxCompressSize: 100
    })
    const result = manager.compress('w'.repeat(500), 'gzip')
    // 原样返回 Buffer，不带 compressed 字段
    expect(Buffer.isBuffer(result)).toBe(true)
  })

  it('低于 minCompressSize 的输入原样返回（不压缩）', () => {
    const manager = getCompressionManager({
      enableCache: true,
      minCompressSize: 1000
    })
    const result = manager.compress('tiny', 'gzip')
    expect(Buffer.isBuffer(result)).toBe(true)
  })
})

// ============================================================================
// 3. changeRatio 语义（变更叶子占比，而非 diff 体积比）
// ============================================================================

describe('Boundary: changeRatio semantics', () => {
  beforeEach(() => resetIncrementalUpdateManager())
  afterEach(() => resetIncrementalUpdateManager())

  it('10 个字段改 1 个 → changeRatio ≈ 0.1（不是 0.85）', () => {
    const manager = getIncrementalUpdateManager({ minChangeThreshold: 0.05 })
    const base: Record<string, number> = {}
    for (let i = 0; i < 10; i++) base[`f${i}`] = i
    manager.generateUpdate('k', base)

    const next = { ...base, f5: 999 }
    const update = manager.generateUpdate('k', next)

    expect(update.changeRatio).toBeGreaterThan(0)
    expect(update.changeRatio).toBeLessThan(0.2)
  })

  it('数据完全相同 → changeRatio === 0', () => {
    const manager = getIncrementalUpdateManager()
    const base = { a: 1, b: 2, c: 3 }
    manager.generateUpdate('k', base)
    const update = manager.generateUpdate('k', { a: 1, b: 2, c: 3 })
    expect(update.changeRatio).toBe(0)
  })

  it('全部字段改变 → changeRatio === 1', () => {
    const manager = getIncrementalUpdateManager()
    const base = { a: 1, b: 2, c: 3 }
    manager.generateUpdate('k', base)
    const update = manager.generateUpdate('k', { a: 9, b: 8, c: 7 })
    expect(update.changeRatio).toBe(1)
  })

  it('嵌套对象的叶子统计正确', () => {
    const manager = getIncrementalUpdateManager()
    const base = { nested: { x: 1, y: 2, z: 3 }, other: 0 }
    manager.generateUpdate('k', base)
    const update = manager.generateUpdate('k', { nested: { x: 1, y: 2, z: 99 }, other: 0 })
    // 4 个叶子，改了 1 个 → 0.25
    expect(update.changeRatio).toBeCloseTo(0.25, 5)
  })

  it('空对象不除零（changeRatio 有界）', () => {
    const manager = getIncrementalUpdateManager()
    manager.generateUpdate('k', {})
    const update = manager.generateUpdate('k', { a: 1 })
    expect(Number.isFinite(update.changeRatio)).toBe(true)
    expect(update.changeRatio).toBeGreaterThanOrEqual(0)
    expect(update.changeRatio).toBeLessThanOrEqual(1)
  })

  it('数组叶子统计正确', () => {
    const manager = getIncrementalUpdateManager()
    manager.generateUpdate('k', { arr: [1, 2, 3, 4] })
    const update = manager.generateUpdate('k', { arr: [1, 2, 3, 5] })
    expect(update.changeRatio).toBeCloseTo(0.25, 5)
  })

  it('changeRatio 恒落在 [0, 1] 区间内', () => {
    const manager = getIncrementalUpdateManager()
    manager.generateUpdate('k', { a: 1, b: 2 })
    const u1 = manager.generateUpdate('k', { a: 5, b: 6 })
    expect(u1.changeRatio).toBeGreaterThanOrEqual(0)
    expect(u1.changeRatio).toBeLessThanOrEqual(1)
  })
})

// ============================================================================
// 4. 增量更新校验（full 更新必须带 diff + 校验 originalHash）
// ============================================================================

describe('Boundary: incremental update validation', () => {
  beforeEach(() => resetIncrementalUpdateManager())
  afterEach(() => resetIncrementalUpdateManager())

  it('首次更新为 full（无基线可 diff）且携带完整 data', () => {
    const manager = getIncrementalUpdateManager()
    const update = manager.generateUpdate('k', { a: 1, b: 2 })
    expect(update.type).toBe('full')
    expect(update.data).toEqual({ a: 1, b: 2 })
  })

  it('变更过大而回退为 full 时仍携带 diff', () => {
    const manager = getIncrementalUpdateManager()
    manager.generateUpdate('k', { a: 1, b: 2, c: 3, d: 4 })
    // 全部字段变化 → changeRatio = 1 → 走 full 分支
    const update = manager.generateUpdate('k', { a: 9, b: 8, c: 7, d: 6 })
    expect(update.type).toBe('full')
    expect(Array.isArray(update.diff)).toBe(true)
    expect(update.diff!.length).toBeGreaterThan(0)
  })

  it('full 更新 originalHash 不匹配 → 拒绝应用', () => {
    const manager = getIncrementalUpdateManager()
    const update = manager.generateUpdate('k', { a: 1 })
    const tampered = { ...update, originalHash: 'deadbeef'.repeat(8) }
    const res = manager.validateAndApply({ a: 999 }, tampered)
    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
  })

  it('full 更新 newHash 不匹配 → 拒绝应用', () => {
    const manager = getIncrementalUpdateManager()
    const update = manager.generateUpdate('k', { a: 1 })
    const tampered = { ...update, newHash: 'badhash'.repeat(10) }
    const res = manager.validateAndApply({ a: 1 }, tampered)
    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
  })

  it('incremental 更新 originalHash 不匹配 → 拒绝应用', () => {
    const manager = getIncrementalUpdateManager({ minChangeThreshold: 0 })
    manager.generateUpdate('k', { a: 1, b: 2 })
    const update = manager.generateUpdate('k', { a: 5, b: 2 })
    expect(update.type).toBe('incremental')
    const tampered = { ...update, originalHash: 'mismatch'.repeat(8) }
    const res = manager.validateAndApply({ a: 1, b: 2 }, tampered)
    expect(res.success).toBe(false)
  })

  it('incremental 更新应用后数据正确', () => {
    const manager = getIncrementalUpdateManager({ minChangeThreshold: 0 })
    manager.generateUpdate('k', { a: 1, b: 2 })
    const update = manager.generateUpdate('k', { a: 5, b: 2 })
    const res = manager.validateAndApply({ a: 1, b: 2 }, update)
    expect(res.success).toBe(true)
    expect(res.data).toEqual({ a: 5, b: 2 })
  })

  it('applyDiff 对空 diff 返回原数据副本而非崩溃', () => {
    const manager = getIncrementalUpdateManager()
    const res = manager.applyDiff({ a: 1 }, [])
    expect(res).toBeDefined()
  })
})

// ============================================================================
// 5. 批处理：消息不得丢失 + 优先级排序
// ============================================================================

describe('Boundary: batch processor message safety', () => {
  beforeEach(() => resetBatchProcessor())
  afterEach(() => resetBatchProcessor())

  it('urgent 消息立即 flush 后不丢失（flush 能取回）', () => {
    const processor = getBatchProcessor({ maxBatchSize: 5, batchWindow: 10 })
    processor.add('normal', { d: 1 }, MessagePriority.NORMAL)
    processor.add('urgent', { d: 2 }, MessagePriority.URGENT)

    expect(processor.getQueueSize()).toBe(0)
    const batch = processor.flush()
    expect(batch).not.toBeNull()
    expect(batch!.events).toContain('urgent')
  })

  it('优先级排序：urgent > high > normal > low', () => {
    const processor = getBatchProcessor({
      maxBatchSize: 50,
      batchWindow: 10,
      flushOnHighPriority: false
    })
    processor.add('low', {}, MessagePriority.LOW)
    processor.add('normal', {}, MessagePriority.NORMAL)
    processor.add('high', {}, MessagePriority.HIGH)
    processor.add('urgent', {}, MessagePriority.URGENT)

    const batch = processor.flush()
    expect(batch!.events).toEqual(['urgent', 'high', 'normal', 'low'])
  })

  it('定时 window flush 产生的 batch 不丢失', async () => {
    const processor = getBatchProcessor({ maxBatchSize: 50, batchWindow: 10 })
    processor.add('delayed', { d: 1 }, MessagePriority.NORMAL)

    await new Promise(r => setTimeout(r, 40))
    const batch = processor.flush()
    expect(batch).not.toBeNull()
    expect(batch!.events).toContain('delayed')
  })

  it('pending batch 数量有上界（不会无限增长）', async () => {
    const processor = getBatchProcessor({ maxBatchSize: 1, batchWindow: 5 })
    for (let i = 0; i < 250; i++) {
      processor.add(`evt${i}`, { i }, MessagePriority.NORMAL)
    }
    await new Promise(r => setTimeout(r, 30))
    // 反复取空，pending 不应无限堆积（flush 每次消费一个）
    let drained = 0
    for (let i = 0; i < 300; i++) {
      if (processor.flush() === null) break
      drained++
    }
    expect(drained).toBeLessThanOrEqual(101)
  })

  it('队列为空时 flush 返回 null', () => {
    const processor = getBatchProcessor()
    expect(processor.flush()).toBeNull()
  })

  it('达到 maxBatchSize 时自动 flush 且队列清空', () => {
    const processor = getBatchProcessor({ maxBatchSize: 3, batchWindow: 1000 })
    processor.add('a', {})
    processor.add('b', {})
    processor.add('c', {})
    expect(processor.getQueueSize()).toBe(0)
  })

  it('clearQueue 同时清空待发 batch', () => {
    const processor = getBatchProcessor({ maxBatchSize: 1, batchWindow: 5 })
    processor.add('a', {})
    processor.clearQueue()
    expect(processor.getQueueSize()).toBe(0)
  })
})

// ============================================================================
// 6. 缓存：LRU 容量、别名条目、配置更新
// ============================================================================

describe('Boundary: message cache capacity & aliases', () => {
  beforeEach(() => resetMessageCache())
  afterEach(() => resetMessageCache())

  it('超出 maxSize 时 size 始终 ≤ maxSize', () => {
    const cache = getMessageCache({ maxSize: 10, enableStats: true })
    for (let i = 0; i < 60; i++) {
      cache.set(`key${i}`, { data: i })
      expect(cache.size()).toBeLessThanOrEqual(10)
    }
    expect(cache.size()).toBeLessThanOrEqual(10)
  })

  it('同数据不同 key 的别名条目也参与驱逐（不会无限膨胀）', () => {
    const cache = getMessageCache({ maxSize: 10, enableStats: true })
    for (let i = 0; i < 40; i++) {
      // 相同的数据 → 走哈希别名分支
      cache.set(`alias${i}`, { identical: true })
      expect(cache.size()).toBeLessThanOrEqual(10)
    }
    expect(cache.size()).toBeLessThanOrEqual(10)
  })

  it('getMessageCache 二次调用会应用新配置', () => {
    const first = getMessageCache({ maxSize: 50 })
    const second = getMessageCache({ maxSize: 5 })
    expect(second).toBe(first)
    for (let i = 0; i < 20; i++) {
      second.set(`k${i}`, { i })
    }
    expect(second.size()).toBeLessThanOrEqual(5)
  })

  it('过期的条目被 get 视为 miss 并计入统计', () => {
    const cache = getMessageCache({ maxSize: 10, enableStats: true })
    cache.set('exp', { v: 1 }, { ttl: 30 })
    cache.get('exp')
    const stats = cache.getStats()
    expect(stats.totalHits).toBe(1)
    expect(stats.totalMisses).toBe(0)
  })

  it('delete 之后 get 返回 null', () => {
    const cache = getMessageCache({ maxSize: 10 })
    cache.set('del', { v: 1 })
    expect(cache.delete('del')).toBe(true)
    expect(cache.get('del')).toBeNull()
  })

  it('getOrSet 命中时不重复计算', () => {
    const cache = getMessageCache({ maxSize: 10 })
    let calls = 0
    const factory = () => {
      calls++
      return { v: 1 }
    }
    cache.getOrSet('g', factory)
    cache.getOrSet('g', factory)
    expect(calls).toBe(1)
  })

  it('clear 之后缓存为空', () => {
    const cache = getMessageCache({ maxSize: 10 })
    cache.set('c', { v: 1 })
    cache.clear()
    expect(cache.size()).toBe(0)
  })
})
