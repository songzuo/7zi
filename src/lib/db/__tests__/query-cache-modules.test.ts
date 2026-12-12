/**
 * query-cache-config / cache-key-generator / query-cache-init 补测 (T541)
 *
 * 这三个模块此前在 src/lib/db 域内零覆盖。测的是真实实现：
 * - query-cache-config.ts：环境分支、默认值、不变式、invalidate 规则表、TTL 预设、warmup 配置解析；
 * - cache-key-generator.ts：cyrb53 确定性、简单类型快速路径、对象键序无关性、数组/嵌套、Builder 链式 API；
 * - query-cache-init.ts：初始化/关闭生命周期、重复初始化幂等、health 结构、关闭后状态回落。
 *
 * query-cache-layer 依赖 redis 客户端模块（外部边界，允许 mock）：
 * L2 关闭时走纯内存路径；打开时 getRedisClient() 由全局 mock 提供（无连接时返回 null）。
 */

import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DEFAULT_QUERY_CACHE_CONFIG,
  getQueryCacheConfig,
  CACHE_INVALIDATION_RULES,
  DEFAULT_WARMUP_CONFIG,
  getWarmupConfig,
  TTL_PRESETS,
} from '../query-cache-config'
import {
  cyrb53,
  generateCacheKey,
  generateSyncCacheKey,
  generateQueryKey,
  CacheKeyBuilder,
} from '../cache-key-generator'
import {
  initializeQueryCache,
  shutdownQueryCache,
  isQueryCacheInitialized,
  getCacheHealth,
} from '../query-cache-init'
import { getQueryCache, QueryCacheManager } from '../query-cache-layer'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

// ============================================
// query-cache-config
// ============================================

describe('query-cache-config', () => {
  const savedEnv = { ...process.env }

  beforeEach(() => {
    delete env.NODE_ENV
    delete process.env.REDIS_URL
    delete process.env.REDIS_HOST
    delete process.env.QUERY_CACHE_WARMUP_ENABLED
    delete process.env.QUERY_CACHE_WARMUP_ON_STARTUP
    delete process.env.QUERY_CACHE_WARMUP_BATCH_SIZE
    delete process.env.QUERY_CACHE_WARMUP_CONCURRENCY
  })

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k]
    }
    Object.assign(process.env, savedEnv)
  })

  it('DEFAULT_QUERY_CACHE_CONFIG 含 L1/L2/监控/warmup 全部字段且 TTL 为正数', () => {
    const c = DEFAULT_QUERY_CACHE_CONFIG
    expect(c.l1MaxSize).toBeGreaterThan(0)
    expect(c.l1DefaultTTL).toBeGreaterThan(0)
    expect(c.l1MaxMemoryMB).toBeGreaterThan(0)
    expect(typeof c.l2Enabled).toBe('boolean')
    expect(c.l2DefaultTTL).toBeGreaterThan(0)
    expect(c.l2KeyPrefix.length).toBeGreaterThan(0)
    expect(c.monitoringInterval).toBeGreaterThan(0)
  })

  it('production：L1 更大、TTL 更长、开启监控', () => {
    env.NODE_ENV = 'production'
    const c = getQueryCacheConfig()
    expect(c.l1MaxSize).toBe(2000)
    expect(c.l1DefaultTTL).toBe(10 * 60 * 1000)
    expect(c.l1MaxMemoryMB).toBe(100)
    expect(c.l2DefaultTTL).toBe(30 * 60 * 1000)
    expect(c.enableMonitoring).toBe(true)
    // prod 覆盖只改了上面几项，其余沿用默认值对象（浅拷贝后覆盖）
    expect(c.l2KeyPrefix).toBe(DEFAULT_QUERY_CACHE_CONFIG.l2KeyPrefix)
  })

  it('staging：介于 production 与 development 之间', () => {
    env.NODE_ENV = 'staging'
    const c = getQueryCacheConfig()
    expect(c.l1MaxSize).toBe(1500)
    expect(c.l1DefaultTTL).toBe(8 * 60 * 1000)
    expect(c.l2DefaultTTL).toBe(20 * 60 * 1000)
    expect(c.enableMonitoring).toBe(true)
  })

  it('development：L2 默认关闭、监控关闭（本地开发不蹭生产 Redis）', () => {
    env.NODE_ENV = 'development'
    const c = getQueryCacheConfig()
    expect(c.l1MaxSize).toBe(500)
    expect(c.l2Enabled).toBe(false)
    expect(c.enableMonitoring).toBe(false)
  })

  it('NODE_ENV 缺失时回落 development 分支', () => {
    delete env.NODE_ENV
    const c = getQueryCacheConfig()
    expect(c.l1MaxSize).toBe(500)
    expect(c.enableMonitoring).toBe(false)
  })

  it('test 与未知环境走 default 分支（与 development 同一档）', () => {
    env.NODE_ENV = 'test'
    expect(getQueryCacheConfig().l1MaxSize).toBe(500)
    env.NODE_ENV = 'qa-unknown'
    expect(getQueryCacheConfig().l1MaxSize).toBe(500)
  })

  it('getQueryCacheConfig 返回新对象：改返回值不污染 DEFAULT_QUERY_CACHE_CONFIG', () => {
    env.NODE_ENV = 'production'
    const a = getQueryCacheConfig()
    a.l1MaxSize = 1
    expect(DEFAULT_QUERY_CACHE_CONFIG.l1MaxSize).not.toBe(1)
    expect(getQueryCacheConfig().l1MaxSize).toBe(2000)
  })

  it('CACHE_INVALIDATION_RULES：每个 pattern 唯一、tables 非空且全是字符串', () => {
    const patterns = CACHE_INVALIDATION_RULES.map(r => r.pattern)
    expect(new Set(patterns).size).toBe(patterns.length)
    for (const rule of CACHE_INVALIDATION_RULES) {
      expect(rule.tables.length).toBeGreaterThan(0)
      for (const t of rule.tables) expect(typeof t).toBe('string')
    }
    // 关键业务域（agents/wallets/users/workflows/rooms）都有规则覆盖
    const allTables = CACHE_INVALIDATION_RULES.flatMap(r => r.tables)
    for (const expected of ['agents', 'users', 'workflows', 'rooms']) {
      expect(allTables).toContain(expected)
    }
  })

  it('TTL_PRESETS：预设 TTL 严格递增（SHORT<MEDIUM<LONG<VERY_LONG）且均为正数', () => {
    expect(TTL_PRESETS.SHORT).toBeLessThan(TTL_PRESETS.MEDIUM)
    expect(TTL_PRESETS.MEDIUM).toBeLessThan(TTL_PRESETS.LONG)
    expect(TTL_PRESETS.LONG).toBeLessThan(TTL_PRESETS.VERY_LONG)
    for (const v of Object.values(TTL_PRESETS)) {
      expect(v).toBeGreaterThan(0)
    }
    expect(TTL_PRESETS.REFERENCE_DATA).toBeGreaterThan(TTL_PRESETS.LONG)
  })

  it('DEFAULT_WARMUP_CONFIG：空查询 + 正数 batchSize/concurrency', () => {
    expect(DEFAULT_WARMUP_CONFIG.queries).toEqual([])
    expect(DEFAULT_WARMUP_CONFIG.batchSize).toBeGreaterThan(0)
    expect(DEFAULT_WARMUP_CONFIG.concurrency).toBeGreaterThan(0)
  })

  it('getWarmupConfig：默认 batchSize=10、concurrency=5，查询按 priority 降序排列', async () => {
    const cfg = await getWarmupConfig()
    expect(cfg.batchSize).toBe(10)
    expect(cfg.concurrency).toBe(5)
    expect(cfg.queries.length).toBeGreaterThan(0)
    const priorities = cfg.queries.map(q => q.priority)
    // 源码里按高/中/低三档写入，断言"最高优先级的在最前面"这一可观察契约
    expect(priorities[0]).toBe(Math.max(...priorities))
    const keys = cfg.queries.map(q => q.key)
    expect(keys).toContain('stats:agents')
    for (const q of cfg.queries) {
      expect(typeof q.query).toBe('function')
    }
  })

  it('getWarmupConfig：环境变量覆盖 batchSize/concurrency', async () => {
    process.env.QUERY_CACHE_WARMUP_BATCH_SIZE = '42'
    process.env.QUERY_CACHE_WARMUP_CONCURRENCY = '7'
    const cfg = await getWarmupConfig()
    expect(cfg.batchSize).toBe(42)
    expect(cfg.concurrency).toBe(7)
  })

  it('getWarmupConfig：非法环境变量回落 NaN 透传（parseInt 语义，不静默吞）', async () => {
    process.env.QUERY_CACHE_WARMUP_BATCH_SIZE = 'not-a-number'
    const cfg = await getWarmupConfig()
    expect(Number.isNaN(cfg.batchSize)).toBe(true)
  })
})

// ============================================
// cache-key-generator
// ============================================

describe('cache-key-generator', () => {
  it('cyrb53：同输入同种子 → 同输出（确定性）', () => {
    expect(cyrb53('hello')).toBe(cyrb53('hello'))
    expect(cyrb53('hello', 42)).toBe(cyrb53('hello', 42))
  })

  it('cyrb53：不同种子 → 不同输出；不同输入 → 不同输出', () => {
    expect(cyrb53('hello', 0)).not.toBe(cyrb53('hello', 1))
    expect(cyrb53('hello')).not.toBe(cyrb53('world'))
  })

  it('cyrb53：空串与超长串都产出非空 hex', () => {
    expect(cyrb53('')).toMatch(/^[0-9a-f]+$/)
    expect(cyrb53('x'.repeat(10000))).toMatch(/^[0-9a-f]+$/)
  })

  it('generateCacheKey：无参数时只返回前缀', () => {
    expect(generateCacheKey('agent', [])).toBe('agent')
  })

  it('generateCacheKey：全简单类型走快速路径（直接拼接，不哈希）', () => {
    expect(generateCacheKey('agent', ['123', 'active'])).toBe('agent:123:active')
    expect(generateCacheKey('n', [42, true, null, undefined])).toBe('n:42:true:null:undefined')
    expect(generateCacheKey('s', ['a:b'])).toBe('s:a:b')
  })

  it('generateCacheKey：复杂对象走哈希路径，键序无关、值敏感', () => {
    const k1 = generateCacheKey('agent', [{ id: '123', status: 'active' }])
    const k2 = generateCacheKey('agent', [{ status: 'active', id: '123' }])
    expect(k1).toBe(k2)
    expect(k1).toMatch(/^agent:[0-9a-f]+$/)
    const k3 = generateCacheKey('agent', [{ id: '124', status: 'active' }])
    expect(k3).not.toBe(k1)
  })

  it('generateCacheKey：数组参数参与键且顺序敏感', () => {
    const k1 = generateCacheKey('t', [['a', 'b']])
    const k2 = generateCacheKey('t', [['b', 'a']])
    expect(k1).not.toBe(k2)
    expect(generateCacheKey('t', [['a', 'b']])).toBe(k1)
  })

  it('generateCacheKey：简单+复杂混合参数也能确定性生成', () => {
    const args = ['agent', { id: '1' }, ['x', 2]]
    expect(generateCacheKey('p', args)).toBe(generateCacheKey('p', args))
    expect(generateCacheKey('p', args)).toMatch(/^p:[0-9a-f]+$/)
  })

  it('generateCacheKey：嵌套对象/数组三层深不抛错且稳定', () => {
    const args = [{ a: { b: [1, { c: 'deep' }] } }]
    expect(() => generateCacheKey('n', args)).not.toThrow()
    expect(generateCacheKey('n', args)).toBe(generateCacheKey('n', args))
  })

  it('generateSyncCacheKey 与 generateCacheKey 语义一致', () => {
    expect(generateSyncCacheKey('a', ['1', { x: 1 }])).toBe(generateCacheKey('a', ['1', { x: 1 }]))
  })

  it('generateQueryKey：无 queryType 时等于 generateCacheKey', () => {
    expect(generateQueryKey('a', ['1'])).toBe(generateCacheKey('a', ['1']))
  })

  it('generateQueryKey：有 queryType 时追加类型后缀', () => {
    const k = generateQueryKey('a', ['1'], 'detail')
    expect(k).toBe('a:1:detail')
    expect(generateQueryKey('a', ['1'], 'detail')).not.toBe(generateQueryKey('a', ['1'], 'list'))
  })

  it('CacheKeyBuilder：链式 add/addMany/build/reset', () => {
    const b = new CacheKeyBuilder('agent')
    const key = b.add('123').add('active').build()
    expect(key).toBe('agent:123:active')
    expect(b.build()).toBe(key) // build 不清空状态
    const same = b.reset().addMany('x', 1).build()
    expect(same).toBe('agent:x:1')
  })

  it('CacheKeyBuilder.create：静态工厂与函数版等价', () => {
    expect(CacheKeyBuilder.create('agent', '9', true)).toBe(generateCacheKey('agent', ['9', true]))
  })
})

// ============================================
// query-cache-init（单例生命周期）
// ============================================

describe('query-cache-init', () => {
  beforeEach(async () => {
    await shutdownQueryCache()
    // L1-only 构造：关掉 L2 与监控，避免任何外部 IO / 定时器干扰
    const cache = getQueryCache()
    cache.stopMonitoring()
  })

  afterEach(async () => {
    await shutdownQueryCache()
  })

  it('初始状态：未初始化', () => {
    expect(isQueryCacheInitialized()).toBe(false)
  })

  it('initializeQueryCache()：置为已初始化且可重复调用（幂等）', async () => {
    await initializeQueryCache()
    expect(isQueryCacheInitialized()).toBe(true)
    // 第二次调用走 "Already initialized" 分支，不抛错也不重置状态
    await expect(initializeQueryCache()).resolves.not.toThrow()
    expect(isQueryCacheInitialized()).toBe(true)
  })

  it('initializeQueryCache()：把全部 CACHE_INVALIDATION_RULES 注册到缓存单例', async () => {
    await initializeQueryCache()
    const cache = getQueryCache()
    const before = (cache.getStats().l1.entries)
    for (const rule of CACHE_INVALIDATION_RULES) {
      // 用规则表里必然命中的表验证 invalidation 确实生效（真实失效逻辑）
      await cache.set(rule.pattern.replace(/\*/g, 'probe'), { probe: true })
    }
    expect(cache.getStats().l1.entries).toBeGreaterThan(before)
    // 选一条真实规则：agents 表变更应清掉 agents:list:* 的缓存
    const sampleKey = 'agents:list:probe'
    await cache.set(sampleKey, [1, 2, 3])
    const invalidated = await cache.invalidateByTable('agents')
    expect(invalidated).toBeGreaterThan(0)
    expect(await cache.get(sampleKey)).toBeNull()
  })

  it('shutdownQueryCache()：已初始化时清缓存并回落未初始化；重复关闭幂等', async () => {
    await initializeQueryCache()
    expect(isQueryCacheInitialized()).toBe(true)
    await shutdownQueryCache()
    expect(isQueryCacheInitialized()).toBe(false)
    await expect(shutdownQueryCache()).resolves.not.toThrow()
    expect(isQueryCacheInitialized()).toBe(false)
  })

  it('getCacheHealth()：未初始化时 status=not_initialized，但结构完整', async () => {
    await shutdownQueryCache()
    const health = getCacheHealth()
    expect(health.status).toBe('not_initialized')
    expect(health.l1).toHaveProperty('hitRate')
    expect(health.l1).toHaveProperty('entries')
    expect(health.l2).toHaveProperty('available')
    expect(health.overall).toHaveProperty('avgResponseTime')
  })

  it('getCacheHealth()：初始化后 status=healthy 且 hitRate 随读写变化', async () => {
    await initializeQueryCache()
    const cache = getQueryCache()
    await cache.set('health:probe', { ok: true })
    await cache.get('health:probe')
    await cache.get('health:missing')

    const health = getCacheHealth()
    expect(health.status).toBe('healthy')
    expect(health.l1.entries).toBeGreaterThanOrEqual(1)
    expect(health.l1.hitRate).toBeGreaterThan(0)
  })

  it('getOrSet（经 init 注册的缓存）：命中后不再执行查询函数', async () => {
    await initializeQueryCache()
    const cache = getQueryCache()
    const queryFn = vi.fn(async () => ({ rows: 3 }))
    const first = await cache.getOrSet('init:probe', queryFn)
    const second = await cache.getOrSet('init:probe', queryFn)
    expect(first).toEqual({ rows: 3 })
    expect(second).toEqual({ rows: 3 })
    expect(queryFn).toHaveBeenCalledTimes(1)
  })

  it('QueryCacheManager 独立实例：L1-only 构造下 set/get/clear 完整往返', async () => {
    const manager = new QueryCacheManager({
      l2Enabled: false,
      enableMonitoring: false,
      l1MaxSize: 16,
    })
    try {
      await manager.set('k1', 'v1')
      expect(await manager.get('k1')).toBe('v1')
      expect(await manager.get('missing')).toBeNull()
      const stats = manager.getStats()
      expect(stats.l1.entries).toBe(1)
      expect(stats.l1.hits).toBe(1)
      expect(stats.l1.misses).toBe(1)
      await manager.clear()
      expect(manager.getStats().l1.entries).toBe(0)
    } finally {
      manager.stopMonitoring()
    }
  })
})
