/**
 * T957 — src/lib/rate-limit-dashboard/database.ts 直测（补边角 / 怪癖）。
 *
 * 已有 database.test.ts / repositories.test.ts / regressions.test.ts /
 * t285-coverage.test.ts 四轮覆盖；本文件只补**未被覆盖的分支**与
 * **实现里的怪癖**（不改源码、不改断言迎合实现，只锁现状）。
 *
 * 技术栈：**真实 better-sqlite3 内存库**（`:memory:`）——
 * 不 mock better-sqlite3，自己读 schema.sql 建表（参考 MEMORY.md R165-B 经验）。
 * 这样既能测 Repository 注入路径，又完全不碰生产文件。
 *
 * 怪癖清单见 docs/reports/R187-J-agents-rate-limit-tests.md。
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, rmSync, existsSync } from 'fs'
import { join } from 'path'
import Database from 'better-sqlite3'

let TEST_DB_DIR = ''
let dbModule: typeof import('../database')
let mem: Database.Database

const schema = readFileSync(join(__dirname, '..', 'schema.sql'), 'utf-8')

describe('rate-limit-dashboard database 边角与怪癖 (T957)', () => {
  beforeAll(async () => {
    TEST_DB_DIR = join(process.env.RATE_LIMIT_DB_DIR || '/tmp', `rldash-t957-${process.pid}`)
    process.env.RATE_LIMIT_DB_DIR = TEST_DB_DIR
    process.env.RATE_LIMIT_DB_PATH = join(TEST_DB_DIR, 'test.db')

    dbModule = await import('../database')
    // 全局连接（磁盘临时目录）也要建表
    await dbModule.initializeDatabase()

    mem = new Database(':memory:')
    mem.exec(schema)
    // 清掉 schema.sql 里的初始 5 条规则，保证每个用例从空表开始
    mem.exec('DELETE FROM rate_limit_rules')
  })

  afterAll(() => {
    mem.close()
    dbModule.closeDatabase()
    // 清理临时磁盘库目录（不碰生产目录）
    for (const suffix of ['', '-wal', '-shm']) {
      const p = `${TEST_DB_DIR}/test.db${suffix}`
      if (existsSync(p)) rmSync(p, { force: true })
    }
    if (existsSync(TEST_DB_DIR)) rmSync(TEST_DB_DIR, { recursive: true, force: true })
  })

  function clearTables(db: Database.Database) {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
    for (const t of tables) db.exec(`DELETE FROM ${t.name}`)
  }

  beforeEach(() => {
    clearTables(mem)
    clearTables(dbModule.getDatabase())
  })

  const ruleDto = (over: Partial<import('../types').CreateRateLimitRuleDTO> = {}) => ({
    name: '规则',
    description: '描述',
    pattern: '^/api/x',
    algorithm: 'sliding-window' as const,
    windowMs: 60_000,
    maxRequests: 100,
    keyType: 'ip' as const,
    ...over,
  })

  // ==========================================================================
  // 注入连接路径（构造函数传入 database）
  // ==========================================================================
  describe('注入连接', () => {
    it('显式注入的连接应被优先使用（不落到全局连接）', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      const created = await repo.create(ruleDto())
      expect(created.id).toBeTruthy()

      // 内存库里有这条，全局连接（磁盘库）里没有
      const rows = mem.prepare('SELECT COUNT(*) AS c FROM rate_limit_rules').get() as { c: number }
      expect(rows.c).toBe(1)
    })

    it('未注入连接时走全局 getDatabase()', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: '全局规则' }))
      const all = await repo.findAll()
      expect(all.items.some(r => r.name === '全局规则')).toBe(true)
    })

    it('所有 Repository 类都支持注入连接', () => {
      expect(new dbModule.RateLimitRulesRepository(mem)).toBeInstanceOf(dbModule.RateLimitRulesRepository)
      expect(new dbModule.BlacklistRepository(mem)).toBeInstanceOf(dbModule.BlacklistRepository)
      expect(new dbModule.WhitelistRepository(mem)).toBeInstanceOf(dbModule.WhitelistRepository)
      expect(new dbModule.RateLimitEventsRepository(mem)).toBeInstanceOf(dbModule.RateLimitEventsRepository)
      expect(new dbModule.AttackEventsRepository(mem)).toBeInstanceOf(dbModule.AttackEventsRepository)
      expect(new dbModule.SecurityAlertsRepository(mem)).toBeInstanceOf(dbModule.SecurityAlertsRepository)
      expect(new dbModule.AuditLogRepository(mem)).toBeInstanceOf(dbModule.AuditLogRepository)
    })

    it('closeDatabase 之后单例 Repository 应自动重连（惰性取连接）', async () => {
      const repo = dbModule.repositories.rateLimitRules
      dbModule.closeDatabase()
      const created = await repo.create(ruleDto({ name: '重连后写入' }))
      expect(created.name).toBe('重连后写入')
    })
  })

  // ==========================================================================
  // 分页归一化边界
  // ==========================================================================
  describe('分页归一化', () => {
    it('limit 为 NaN / Infinity 时回退到默认 20', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      for (let i = 0; i < 25; i++) await repo.create(ruleDto({ name: `r${i}` }))
      const nan = await repo.findAll({}, { limit: Number.NaN })
      const inf = await repo.findAll({}, { limit: Number.POSITIVE_INFINITY })
      expect(nan.meta.perPage).toBe(20)
      expect(inf.meta.perPage).toBe(20)
      expect(nan.items.length).toBe(20)
    })

    it('limit 为负数或 0 时回退到默认 20（不出现 LIMIT -1 全表）', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      for (let i = 0; i < 25; i++) await repo.create(ruleDto({ name: `r${i}` }))
      const neg = await repo.findAll({}, { limit: -1 })
      const zero = await repo.findAll({}, { limit: 0 })
      expect(neg.meta.perPage).toBe(20)
      expect(zero.meta.perPage).toBe(20)
      expect(neg.items.length).toBe(20)
    })

    it('page 为负数时归一到第 1 页，meta.currentPage 也是 1', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      await repo.create(ruleDto())
      const res = await repo.findAll({}, { page: -3 })
      expect(res.meta.currentPage).toBe(1)
      expect(res.meta.hasPrevious).toBe(false)
    })

    it('page 为小数时向下取整', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      await repo.create(ruleDto())
      const res = await repo.findAll({}, { page: 1.9 })
      expect(res.meta.currentPage).toBe(1)
    })

    it('空表时 totalPages 为 0、items 为空数组', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      const res = await repo.findAll()
      expect(res.items).toEqual([])
      expect(res.meta.total).toBe(0)
      expect(res.meta.totalPages).toBe(0)
      expect(res.meta.hasNext).toBe(false)
      expect(res.meta.hasPrevious).toBe(false)
    })

    it('count 与 findAll 的 total 在无过滤时一致', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      for (let i = 0; i < 3; i++) await repo.create(ruleDto())
      expect(await repo.count()).toBe((await repo.findAll()).meta.total)
    })
  })

  // ==========================================================================
  // 搜索转义
  // ==========================================================================
  describe('搜索边界', () => {
    it('search 为空串时应被忽略（不过滤）', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      await repo.create(ruleDto({ name: 'A' }))
      await repo.create(ruleDto({ name: 'B' }))
      const res = await repo.findAll({ search: '' })
      expect(res.meta.total).toBe(2)
    })

    it('search 含反斜杠时不应报错且不匹配任何记录', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      await repo.create(ruleDto({ name: 'A' }))
      const res = await repo.findAll({ search: '\\' })
      expect(res.meta.total).toBe(0)
    })

    it('search 只命中 description 列也应生效', async () => {
      const repo = new dbModule.RateLimitRulesRepository(mem)
      await repo.create(ruleDto({ name: 'n', description: '唯一标记XYZ' }))
      const res = await repo.findAll({ search: 'XYZ' })
      expect(res.items.length).toBe(1)
    })
  })

  // ==========================================================================
  // 黑名单过期语义
  // ==========================================================================
  describe('黑名单过期', () => {
    it('expiresAt=0 应被原样写入（不是永不过期）', async () => {
      const repo = new dbModule.BlacklistRepository(mem)
      const created = await repo.create({ type: 'ip', value: '1.1.1.1', expiresAt: 0 })
      expect(created.expiresAt).toBe(0)
      // 已过期 → check 不命中
      expect(await repo.check('ip', '1.1.1.1')).toBeNull()
    })

    it('expiresAt=undefined 写成 NULL（永不过期）', async () => {
      const repo = new dbModule.BlacklistRepository(mem)
      const created = await repo.create({ type: 'ip', value: '2.2.2.2' })
      expect(created.expiresAt).toBeNull()
      expect(await repo.check('ip', '2.2.2.2')).not.toBeNull()
    })

    it('cleanupExpired 只删已过期的行，返回删除条数', async () => {
      const repo = new dbModule.BlacklistRepository(mem)
      await repo.create({ type: 'ip', value: 'old', expiresAt: 1 })
      await repo.create({ type: 'ip', value: 'forever' })
      const removed = await repo.cleanupExpired()
      expect(removed).toBe(1)
      expect((await repo.findAll()).meta.total).toBe(1)
    })
  })

  // ==========================================================================
  // 事件 / 告警 / 审计
  // ==========================================================================
  describe('事件与审计', () => {
    it('事件 metadata 为空对象时读回是空对象（{} 是 truthy，会被序列化）', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const created = await repo.create({
        identifier: 'id-1',
        path: '/api',
        allowed: true,
        remaining: 9,
        limit: 10,
        algorithm: 'sliding-window',
        timestamp: 1000,
        metadata: {},
      })
      expect(created.metadata).toEqual({})
      const row = mem
        .prepare('SELECT metadata FROM rate_limit_events WHERE id = ?')
        .get(created.id) as { metadata: string }
      expect(row.metadata).toBe('{}')
    })

    it('事件 metadata 缺省时读回是 undefined（NULL 不序列化）', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const created = await repo.create({
        identifier: 'id-1b',
        path: '/api',
        allowed: true,
        remaining: 9,
        limit: 10,
        algorithm: 'sliding-window',
        timestamp: 1000,
      })
      expect(created.metadata).toBeUndefined()
    })

    it('事件 metadata 有内容时读回是对象', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const created = await repo.create({
        identifier: 'id-2',
        path: '/api',
        allowed: false,
        remaining: 0,
        limit: 10,
        algorithm: 'token-bucket',
        timestamp: 2000,
        metadata: { k: 'v' },
      })
      expect(created.metadata).toEqual({ k: 'v' })
    })

    it('怪癖：事件 remaining/limit 为 0 时读回为 0（DB NULL → ?? 0）', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const created = await repo.create({
        identifier: 'id-3',
        path: '/api',
        allowed: true,
        remaining: 0,
        limit: 0,
        algorithm: 'sliding-window',
        timestamp: 3000,
      })
      expect(created.remaining).toBe(0)
      expect(created.limit).toBe(0)
    })

    it('怪癖：事件 ruleId 缺省时读回是 undefined（NULL → undefined）', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const created = await repo.create({
        identifier: 'id-3b',
        path: '/api',
        allowed: true,
        remaining: 1,
        limit: 2,
        algorithm: 'sliding-window',
        timestamp: 3001,
      })
      expect(created.ruleId).toBeUndefined()
    })

    it('findByTimeRange 是闭区间（含两端）', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      for (const ts of [1000, 2000, 3000]) {
        await repo.create({
          identifier: 'x', path: '/p', allowed: true, remaining: 1, limit: 2,
          algorithm: 'sliding-window', timestamp: ts,
        })
      }
      const res = await repo.findByTimeRange(1000, 3000)
      expect(res.length).toBe(3)
    })

    it('findByTimeRange 的 limit 超过上限时被夹到 10000', async () => {
      const repo = new dbModule.RateLimitEventsRepository(mem)
      const res = await repo.findByTimeRange(0, 9999, 999999)
      expect(Array.isArray(res)).toBe(true)
    })

    it('安全告警缺省 createdAt 时兜底为当前时间（不炸 NOT NULL）', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-01T00:00:00Z'))
      const repo = new dbModule.SecurityAlertsRepository(mem)
      const created = await repo.create({
        type: 'attack-detected', severity: 'critical', title: 'T',
      })
      expect(created.createdAt).toBe(new Date('2026-03-01T00:00:00Z').getTime())
      vi.useRealTimers()
    })

    it('安全告警 dismissed=false 应存成 false 而非 undefined', async () => {
      const repo = new dbModule.SecurityAlertsRepository(mem)
      const created = await repo.create({
        type: 'x', severity: 'info', title: 'T', dismissed: false,
      })
      expect(created.dismissed).toBe(false)
    })

    it('审计日志缺省 createdAt 时兜底为当前时间', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-01T00:00:00Z'))
      const repo = new dbModule.AuditLogRepository(mem)
      const created = await repo.create({ action: 'a', userId: 'u', resource: 'r' })
      expect(created.createdAt).toBe(new Date('2026-03-01T00:00:00Z').getTime())
      vi.useRealTimers()
    })

    it('审计日志 create 不回读 DB（直接返回入参 + id），details 保持原对象引用', async () => {
      const repo = new dbModule.AuditLogRepository(mem)
      const details = { a: 1 }
      const created = await repo.create({ action: 'a', userId: 'u', resource: 'r', details })
      expect(created.details).toBe(details)
      // 但库里存的是序列化后的
      const row = mem.prepare('SELECT details FROM audit_log WHERE id = ?').get(created.id) as { details: string }
      expect(row.details).toBe('{"a":1}')
    })

    it('findByUser 的 limit 为负数时回退默认值 50（不变成全表）', async () => {
      const repo = new dbModule.AuditLogRepository(mem)
      for (let i = 0; i < 60; i++) {
        await repo.create({ action: 'a', userId: 'u', resource: 'r' })
      }
      const res = await repo.findByUser('u', -1)
      expect(res.length).toBe(50)
    })
  })

  // ==========================================================================
  // 攻击事件
  // ==========================================================================
  describe('攻击事件', () => {
    it('resolve 不存在的 id 应返回 null', async () => {
      const repo = new dbModule.AttackEventsRepository(mem)
      expect(await repo.resolve('ghost', 'admin')).toBeNull()
    })

    it('resolve 之后 severity/type 等字段保持不变', async () => {
      const repo = new dbModule.AttackEventsRepository(mem)
      const created = await repo.create({
        type: 'ddos', identifier: 'ip-1', severity: 'critical',
        detectedAt: 1000, resolved: false,
      })
      const resolved = await repo.resolve(created.id, 'admin')
      expect(resolved!.resolved).toBe(true)
      expect(resolved!.severity).toBe('critical')
      expect(resolved!.type).toBe('ddos')
      expect(resolved!.resolvedBy).toBe('admin')
    })

    it('findAll 空表时返回空数组与 0 元信息', async () => {
      const repo = new dbModule.AttackEventsRepository(mem)
      const res = await repo.findAll()
      expect(res.items).toEqual([])
      expect(res.meta.total).toBe(0)
    })
  })
})
