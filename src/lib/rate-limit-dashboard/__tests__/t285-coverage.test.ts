/**
 * 限流与安全仪表板 —— T285 补充覆盖
 *
 * 这一组用例补的是前三份测试文件都没走到的路径：
 *
 *   1. **聚合路径** —— schema.sql 里的四个视图
 *      （v_path_statistics / v_identifier_statistics / v_active_rules / v_expired_blacklist）。
 *      视图是仪表板统计页的数据来源，之前一条用例都没有。
 *   2. **排序路径** —— 各 findAll 的 ORDER BY 语义。
 *   3. **分页路径** —— offset 计算、limit 上限截断、页码越界。
 *   4. **T285 修掉的缺陷的回归锁** —— LIKE 转义、limit 夹下限、
 *      `repositories` 单例在 closeDatabase() 之后仍然可用。
 *
 * 同样使用真实的 better-sqlite3（临时目录），不 mock 任何一层。
 */

import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let TEST_DB_DIR = ''

let dbModule: typeof import('../database')

describe('rate-limit-dashboard 补充覆盖（T285）', () => {
  beforeAll(async () => {
    TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'rldash4-'))
    process.env.RATE_LIMIT_DB_DIR = TEST_DB_DIR
    process.env.RATE_LIMIT_DB_PATH = join(TEST_DB_DIR, 'test.db')

    dbModule = await import('../database')
    await dbModule.initializeDatabase()
  })

  afterAll(() => {
    dbModule.closeDatabase()
    if (existsSync(TEST_DB_DIR)) rmSync(TEST_DB_DIR, { recursive: true, force: true })
  })

  beforeEach(() => {
    const db = dbModule.getDatabase()
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
    for (const t of tables) {
      db.exec(`DELETE FROM ${t.name}`)
    }
  })

  const ruleDto = (over: Partial<import('../types').CreateRateLimitRuleDTO> = {}) => ({
    name: '原始名称',
    description: '原始描述',
    pattern: '^/api/original',
    algorithm: 'sliding-window' as const,
    windowMs: 60_000,
    maxRequests: 100,
    keyType: 'ip' as const,
    ...over,
  })

  const eventDto = (over: Partial<import('../types').RateLimitEvent> = {}) => ({
    identifier: 'id-1',
    path: '/api/x',
    allowed: true,
    remaining: 9,
    limit: 10,
    algorithm: 'sliding-window' as const,
    timestamp: Date.now(),
    ...over,
  })

  // ==========================================================================
  // 聚合路径：schema.sql 的四个视图
  // ==========================================================================
  describe('聚合视图（统计页的数据来源）', () => {
    it('v_path_statistics 应按 path 聚合出请求数 / 被拦截数 / 拦截率', async () => {
      const repo = new dbModule.RateLimitEventsRepository()
      const base = Date.now()

      await repo.create(eventDto({ path: '/api/a', allowed: true, timestamp: base }))
      await repo.create(eventDto({ path: '/api/a', allowed: false, timestamp: base }))
      await repo.create(eventDto({ path: '/api/b', allowed: false, timestamp: base }))

      const rows = dbModule
        .getDatabase()
        .prepare('SELECT * FROM v_path_statistics ORDER BY path')
        .all() as Array<{
        path: string
        total_requests: number
        blocked_requests: number
        block_rate: number
      }>

      expect(rows).toHaveLength(2)

      const a = rows.find(r => r.path === '/api/a')!
      expect(a.total_requests).toBe(2)
      expect(a.blocked_requests).toBe(1)
      expect(a.block_rate).toBeCloseTo(0.5)

      const b = rows.find(r => r.path === '/api/b')!
      expect(b.total_requests).toBe(1)
      expect(b.blocked_requests).toBe(1)
      expect(b.block_rate).toBeCloseTo(1)
    })

    it('v_identifier_statistics 应聚合出每个标识符的活动与拦截率', async () => {
      const repo = new dbModule.RateLimitEventsRepository()
      const base = Date.now()

      await repo.create(eventDto({ identifier: 'ip-1', allowed: false, timestamp: base }))
      await repo.create(eventDto({ identifier: 'ip-1', allowed: true, timestamp: base + 1000 }))
      await repo.create(eventDto({ identifier: 'ip-2', allowed: true, timestamp: base }))

      const rows = dbModule
        .getDatabase()
        .prepare('SELECT * FROM v_identifier_statistics ORDER BY identifier')
        .all() as Array<{
        identifier: string
        total_requests: number
        blocked_requests: number
        block_rate: number
        last_activity: number
      }>

      expect(rows).toHaveLength(2)

      const one = rows.find(r => r.identifier === 'ip-1')!
      expect(one.total_requests).toBe(2)
      expect(one.blocked_requests).toBe(1)
      expect(one.block_rate).toBeCloseTo(0.5)
      // last_activity 是 MAX(timestamp)
      expect(one.last_activity).toBe(base + 1000)
    })

    it('v_active_rules 只应包含 enabled 的规则', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'on', enabled: true }))
      await repo.create(ruleDto({ name: 'off', enabled: false }))

      const rows = dbModule
        .getDatabase()
        .prepare('SELECT name FROM v_active_rules ORDER BY name')
        .all() as Array<{ name: string }>

      expect(rows.map(r => r.name)).toEqual(['on'])
    })

    it('v_expired_blacklist 只应包含已过期且非 NULL 的条目', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: 'expired', expiresAt: Date.now() - 10_000 })
      await repo.create({ type: 'ip', value: 'alive', expiresAt: Date.now() + 60_000 })
      await repo.create({ type: 'ip', value: 'forever' })

      const rows = dbModule
        .getDatabase()
        .prepare('SELECT value FROM v_expired_blacklist')
        .all() as Array<{ value: string }>

      expect(rows.map(r => r.value)).toEqual(['expired'])
    })

    it('v_path_statistics 在没有事件时应返回空集而不是报错', () => {
      const rows = dbModule.getDatabase().prepare('SELECT * FROM v_path_statistics').all()
      expect(rows).toEqual([])
    })
  })

  // ==========================================================================
  // 排序路径
  // ==========================================================================
  describe('排序语义（各 findAll 的 ORDER BY）', () => {
    it('限流规则应按 priority DESC 再 created_at DESC 排序', async () => {
      const repo = new dbModule.RateLimitRulesRepository()

      await repo.create(ruleDto({ name: 'low', priority: 1 }))
      await repo.create(ruleDto({ name: 'high', priority: 10 }))
      await repo.create(ruleDto({ name: 'mid', priority: 5 }))

      const res = await repo.findAll()
      expect(res.items.map(r => r.name)).toEqual(['high', 'mid', 'low'])
    })

    it('黑名单应按 created_at DESC 排序', async () => {
      const repo = new dbModule.BlacklistRepository()
      const base = Date.now()

      await repo.create({ type: 'ip', value: 'old', expiresAt: base + 100_000 })
      await repo.create({ type: 'ip', value: 'new', expiresAt: base + 100_000 })

      // 显式写 created_at，确保顺序可预期（create 用的是 Date.now()，同毫秒会并列）
      const db = dbModule.getDatabase()
      db.prepare('UPDATE blacklist SET created_at = ? WHERE value = ?').run(base, 'old')
      db.prepare('UPDATE blacklist SET created_at = ? WHERE value = ?').run(base + 1000, 'new')

      const res = await repo.findAll()
      expect(res.items.map(i => i.value)).toEqual(['new', 'old'])
    })

    it('白名单应按 created_at DESC 排序', async () => {
      const repo = new dbModule.WhitelistRepository()
      const base = Date.now()

      await repo.create({ type: 'ip', value: 'old' })
      await repo.create({ type: 'ip', value: 'new' })

      const db = dbModule.getDatabase()
      db.prepare('UPDATE whitelist SET created_at = ? WHERE value = ?').run(base, 'old')
      db.prepare('UPDATE whitelist SET created_at = ? WHERE value = ?').run(base + 1000, 'new')

      const res = await repo.findAll()
      expect(res.items.map(i => i.value)).toEqual(['new', 'old'])
    })

    it('created_at 完全相同的记录应按"后建的在前"排序（需兜底排序键）', async () => {
      const repo = new dbModule.BlacklistRepository()
      const db = dbModule.getDatabase()

      // 直接写库，**显式**给三行完全相同的 created_at ——
      // 连续 create 只是"大概率"同毫秒，构造出来的前提是 flaky 的。
      // 只按 `created_at DESC` 排序时这三行互相打平，
      // SQLite 会退回插入顺序返回 —— 也就是**最早建的排在最前**，
      // 与"created_at DESC = 最新的在前"的语义直接相反。
      // 必须补一个确定性兜底排序键（rowid DESC）才能得到正确顺序。
      const sameStamp = 1_700_000_000_000
      const ins = db.prepare(
        'INSERT INTO blacklist (id, type, value, reason, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      ins.run('tie-0', 'ip', 'v-0', null, null, null, sameStamp)
      ins.run('tie-1', 'ip', 'v-1', null, null, null, sameStamp)
      ins.run('tie-2', 'ip', 'v-2', null, null, null, sameStamp)

      const stamps = db.prepare('SELECT created_at FROM blacklist').all() as { created_at: number }[]
      // 前置条件确认：这三行的时间戳确实打平
      expect(new Set(stamps.map(s => s.created_at)).size).toBe(1)

      const res = await repo.findAll()
      expect(res.items.map(i => i.value)).toEqual(['v-2', 'v-1', 'v-0'])
    })

    it('安全告警应按 created_at DESC 排序', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      const base = Date.now()

      await repo.create({
        type: 'attack-detected',
        severity: 'info',
        title: 'old',
        dismissed: false,
        createdAt: base,
      })
      await repo.create({
        type: 'attack-detected',
        severity: 'info',
        title: 'new',
        dismissed: false,
        createdAt: base + 1000,
      })

      const res = await repo.findAll()
      expect(res.items.map(i => i.title)).toEqual(['new', 'old'])
    })

    it('攻击事件应按 detected_at DESC 排序', async () => {
      const repo = new dbModule.AttackEventsRepository()
      const base = Date.now()

      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'low',
        detectedAt: base,
        resolved: false,
      })
      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'low',
        detectedAt: base + 1000,
        resolved: false,
      })

      const res = await repo.findAll()
      expect(res.items.map(i => i.detectedAt)).toEqual([base + 1000, base])
    })

    it('限流事件按 identifier 查询应按 timestamp DESC 排序', async () => {
      const repo = new dbModule.RateLimitEventsRepository()
      const base = Date.now()

      await repo.create(eventDto({ identifier: 'ip-1', timestamp: base }))
      await repo.create(eventDto({ identifier: 'ip-1', timestamp: base + 1000 }))

      const found = await repo.findByIdentifier('ip-1', 10)
      expect(found.map(e => e.timestamp)).toEqual([base + 1000, base])
    })
  })

  // ==========================================================================
  // 分页路径
  // ==========================================================================
  describe('分页边界（offset / 上限 / 越界）', () => {
    it('第 2 页的 offset 应按 (page-1)*perPage 计算', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      for (let i = 0; i < 10; i++) {
        await repo.create(ruleDto({ name: `rule-${i}`, priority: 10 }))
      }

      const p1 = await repo.findAll({}, { page: 1, limit: 4 })
      const p2 = await repo.findAll({}, { page: 2, limit: 4 })
      const p3 = await repo.findAll({}, { page: 3, limit: 4 })

      expect(p1.items).toHaveLength(4)
      expect(p2.items).toHaveLength(4)
      expect(p3.items).toHaveLength(2)

      // 三页合起来正好 10 条，且互不重复
      const all = [...p1.items, ...p2.items, ...p3.items].map(r => r.name)
      expect(new Set(all).size).toBe(10)
      expect(all).toHaveLength(10)
    })

    it('limit 超过上限 100 时应被截断到 100', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const res = await repo.findAll({}, { page: 1, limit: 5000 })
      expect(res.meta.perPage).toBe(100)
    })

    it('limit 为小数时应向下取整', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      for (let i = 0; i < 5; i++) {
        await repo.create(ruleDto({ name: `r-${i}` }))
      }

      const res = await repo.findAll({}, { page: 1, limit: 2.9 })
      expect(res.meta.perPage).toBe(2)
      expect(res.items).toHaveLength(2)
    })

    it('页码超出范围时应返回空数组且 hasNext 为 false', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const res = await repo.findAll({}, { page: 99, limit: 10 })
      expect(res.items).toHaveLength(0)
      expect(res.meta.total).toBe(1)
      expect(res.meta.hasNext).toBe(false)
      expect(res.meta.hasPrevious).toBe(true)
    })

    it('count 应与 findAll 在过滤条件下的 total 一致', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'alpha', enabled: true }))
      await repo.create(ruleDto({ name: 'beta', enabled: false }))
      await repo.create(ruleDto({ name: 'gamma', enabled: true }))

      // enabled=true 的有 alpha / gamma；beta 是 disabled，被 enabled 过滤掉。
      // search 'a' 三条都命中（name 或 pattern），所以最终是 2 条。
      const filters = { enabled: true, search: 'a' }
      const res = await repo.findAll(filters)
      expect(await repo.count(filters)).toBe(res.meta.total)
      expect(res.meta.total).toBe(2)
    })

    it('created_at 相同的记录跨页分页应不重不漏（排序必须是全序）', async () => {
      const repo = new dbModule.RateLimitRulesRepository()

      // 这 6 条记录的 created_at 大概率**完全相同**（同一毫秒内连续 create）。
      // 只按 created_at DESC 排序时它们互相"打平"，彼此先后顺序由 SQLite 决定，
      // 不保证在两次分页查询之间一致 —— 于是第 1 页和第 2 页可能包含同一条，
      // 另一条则两页都看不到（漏行）。必须补一个确定性的兜底排序键（rowid）。
      for (let i = 0; i < 6; i++) {
        await repo.create(ruleDto({ name: `tie-${i}` }))
      }

      const seen: string[] = []
      for (let page = 1; page <= 3; page++) {
        const res = await repo.findAll({}, { page, limit: 2 })
        expect(res.items).toHaveLength(2)
        seen.push(...res.items.map(i => i.name))
      }

      expect(seen).toHaveLength(6)
      expect(new Set(seen).size).toBe(6)
    })

    it('黑名单 / 白名单 created_at 相同时跨页也不应重行漏行', async () => {
      const blacklist = new dbModule.BlacklistRepository()
      const whitelist = new dbModule.WhitelistRepository()
      for (let i = 0; i < 4; i++) {
        await blacklist.create({ type: 'ip', value: `10.0.0.${i}` })
        await whitelist.create({ type: 'ip', value: `10.1.0.${i}` })
      }

      for (const repo of [blacklist, whitelist]) {
        const seen: string[] = []
        for (let page = 1; page <= 2; page++) {
          const res = await repo.findAll({ page, limit: 2 })
          seen.push(...res.items.map(i => i.value))
        }
        expect(seen).toHaveLength(4)
        expect(new Set(seen).size).toBe(4)
      }
    })

    it('所有 findAll 的分页元信息在 limit 上限截断后仍应自洽', async () => {
      const rules = new dbModule.RateLimitRulesRepository()
      const blacklist = new dbModule.BlacklistRepository()
      const whitelist = new dbModule.WhitelistRepository()
      const attacks = new dbModule.AttackEventsRepository()
      const alerts = new dbModule.SecurityAlertsRepository()

      await rules.create(ruleDto({ name: 'r' }))
      await blacklist.create({ type: 'ip', value: '1.2.3.4' })
      await whitelist.create({ type: 'ip', value: '5.6.7.8' })
      await attacks.create({
        type: 'ddos',
        identifier: '1.2.3.4',
        severity: 'low',
        detectedAt: Date.now(),
        resolved: false,
      })
      await alerts.create({
        type: 'attack-detected',
        severity: 'critical',
        title: 't',
        dismissed: false,
        createdAt: Date.now(),
      })

      const results = [
        await rules.findAll({}, { page: 1, limit: 5000 }),
        await blacklist.findAll({ page: 1, limit: 5000 }),
        await whitelist.findAll({ page: 1, limit: 5000 }),
        await attacks.findAll(undefined, { page: 1, limit: 5000 }),
        await alerts.findAll(undefined, { page: 1, limit: 5000 }),
      ]

      for (const res of results) {
        expect(res.meta.perPage).toBe(100)
        expect(res.meta.total).toBe(1)
        expect(res.meta.totalPages).toBe(1)
        expect(res.meta.hasNext).toBe(false)
        expect(res.meta.hasPrevious).toBe(false)
      }
    })
  })

  // ==========================================================================
  // T285 缺陷回归锁：LIKE 转义
  // ==========================================================================
  describe('LIKE 转义的回归锁（T285）', () => {
    it('转义后 % 与 _ 同时出现时也应按字面量匹配', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: '50%_off' }))
      await repo.create(ruleDto({ name: '50X off' }))

      const res = await repo.findAll({ search: '50%_off' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('50%_off')
    })

    it('转义应同时作用于 description 列', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'r1', description: 'covers 100% traffic' }))
      await repo.create(ruleDto({ name: 'r2', description: 'covers ALL traffic' }))

      const res = await repo.findAll({ search: '100%' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('r1')
    })

    it('转义应同时作用于 pattern 列', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'r1', pattern: '^/api/v1/user_profile' }))
      await repo.create(ruleDto({ name: 'r2', pattern: '^/api/v1/userXprofile' }))

      const res = await repo.findAll({ search: 'user_profile' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('r1')
    })

    it('搜 "%" 在 pattern 列上也不应变成全表匹配', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a', pattern: '/api/one' }))
      await repo.create(ruleDto({ name: 'b', pattern: '/api/two' }))

      const res = await repo.findAll({ search: '%' })
      expect(res.items).toHaveLength(0)
    })

    it('转义不应影响空搜索（空串不应被当成通配）', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))
      await repo.create(ruleDto({ name: 'b' }))

      const res = await repo.findAll({ search: '' })
      // 空串是假值，不进入 search 分支 → 不过滤
      expect(res.items).toHaveLength(2)
    })

    it('搜索特殊字符不应触发 SQL 注入式报错', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'safe' }))

      // 经典注入串：里的引号会让 SQL 语法错误；参数化 + 转义后必须安全返回
      const res = await repo.findAll({ search: "'; DROP TABLE rate_limit_rules; --" })
      expect(res.items).toHaveLength(0)

      // 表还在
      const after = await repo.findAll()
      expect(after.items).toHaveLength(1)
    })
  })

  // ==========================================================================
  // T285 缺陷回归锁：limit 夹下限（LIMIT -1 == 不限制）
  // ==========================================================================
  describe('limit 夹下限的回归锁（T285）', () => {
    it('findByIdentifier 的 limit 为负数时不应变成"不限制"', async () => {
      const repo = new dbModule.RateLimitEventsRepository()
      // 造 120 条 —— 超过回退上限 100，这样"回退到默认值"和"完全不限制"就能区分开。
      for (let i = 0; i < 120; i++) {
        await repo.create(eventDto({ identifier: 'ip-1' }))
      }

      const found = await repo.findByIdentifier('ip-1', -1)
      // 回退到默认 100 条，而不是 SQLite 的 LIMIT -1（= 不限制 = 120 条）
      expect(found).toHaveLength(100)
    })

    it('findByTimeRange 的 limit 为负数时不应变成"不限制"', async () => {
      const repo = new dbModule.RateLimitEventsRepository()
      const base = Date.now()
      // 造 1100 条 —— 超过回退上限 1000
      for (let i = 0; i < 1100; i++) {
        await repo.create(eventDto({ identifier: 'ip-1', timestamp: base + i }))
      }

      const found = await repo.findByTimeRange(base - 1000, base + 5000, -5)
      expect(found).toHaveLength(1000)
    })

    it('findByUser 的 limit 为负数时不应变成"不限制"', async () => {
      const repo = new dbModule.AuditLogRepository()
      // 造 60 条 —— 超过回退上限 50
      for (let i = 0; i < 60; i++) {
        await repo.create({ action: 'a', userId: 'u1', resource: 'r' })
      }

      const found = await repo.findByUser('u1', -1)
      expect(found).toHaveLength(50)
    })

    it('findByIdentifier / findByUser 的 limit 为 0 时应回退到默认值', async () => {
      const events = new dbModule.RateLimitEventsRepository()
      await events.create(eventDto({ identifier: 'ip-1' }))
      expect(await events.findByIdentifier('ip-1', 0)).toHaveLength(1)

      const audit = new dbModule.AuditLogRepository()
      await audit.create({ action: 'a', userId: 'u1', resource: 'r' })
      expect(await audit.findByUser('u1', 0)).toHaveLength(1)
    })
  })

  // ==========================================================================
  // T285 缺陷回归锁：repositories 单例在连接关闭后仍可用
  // ==========================================================================
  describe('repositories 单例的连接生命周期（T285）', () => {
    it('closeDatabase 之后单例 Repository 应能自动重连而不是抛异常', async () => {
      dbModule.closeDatabase()

      const res = await dbModule.repositories.rateLimitRules.findAll()
      expect(res.items).toEqual([])
      expect(res.meta.total).toBe(0)
    })

    it('closeDatabase 之后单例 Repository 应能正常写入', async () => {
      dbModule.closeDatabase()

      const created = await dbModule.repositories.rateLimitRules.create(ruleDto({ name: 'after-close' }))
      expect(created.name).toBe('after-close')
      expect(created.windowMs).toBe(60_000)
    })

    it('closeDatabase 之后 getDatabase 应返回一个新的连接实例', () => {
      const before = dbModule.getDatabase()
      dbModule.closeDatabase()
      const after = dbModule.getDatabase()

      expect(after).not.toBe(before)
      expect(after.open).toBe(true)
    })
  })

  // ==========================================================================
  // 安全告警过滤的完整组合（type / severity / dismissed / timeRange）
  // ==========================================================================
  describe('安全告警过滤的完整组合', () => {
    it('dismissed 与 timeRange 组合过滤应同时生效', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      const base = Date.now()

      await repo.create({
        type: 'attack-detected',
        severity: 'critical',
        title: 'hit',
        dismissed: true,
        createdAt: base,
      })
      await repo.create({
        type: 'attack-detected',
        severity: 'critical',
        title: 'miss',
        dismissed: false,
        createdAt: base,
      })
      await repo.create({
        type: 'attack-detected',
        severity: 'critical',
        title: 'old',
        dismissed: true,
        createdAt: base - 10_000,
      })

      const res = await repo.findAll({
        dismissed: true,
        timeRange: { start: base - 1000, end: base + 1000 },
      })

      expect(res.items).toHaveLength(1)
      expect(res.items[0].title).toBe('hit')
      expect(await repo.count({ dismissed: true, timeRange: { start: base - 1000, end: base + 1000 } })).toBe(1)
    })

    it('type 与 dismissed 组合过滤应同时生效', async () => {
      const repo = new dbModule.SecurityAlertsRepository()

      await repo.create({ type: 'a', severity: 'info', title: 'x', dismissed: true })
      await repo.create({ type: 'a', severity: 'info', title: 'y', dismissed: false })
      await repo.create({ type: 'b', severity: 'info', title: 'z', dismissed: true })

      const res = await repo.findAll({ type: 'a', dismissed: true })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].title).toBe('x')
    })
  })

  // ==========================================================================
  // 攻击事件过滤的完整组合
  // ==========================================================================
  describe('攻击事件过滤的完整组合', () => {
    it('type + severity + resolved + timeRange 四条件组合应同时生效', async () => {
      const repo = new dbModule.AttackEventsRepository()
      const base = Date.now()

      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'critical',
        detectedAt: base,
        resolved: false,
      })
      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'critical',
        detectedAt: base,
        resolved: true,
      })
      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'low',
        detectedAt: base,
        resolved: false,
      })
      await repo.create({
        type: 'xss',
        identifier: '1.1.1.1',
        severity: 'critical',
        detectedAt: base,
        resolved: false,
      })
      await repo.create({
        type: 'ddos',
        identifier: '1.1.1.1',
        severity: 'critical',
        detectedAt: base - 100_000,
        resolved: false,
      })

      const res = await repo.findAll({
        type: 'ddos',
        severity: 'critical',
        resolved: false,
        timeRange: { start: base - 1000, end: base + 1000 },
      })

      expect(res.items).toHaveLength(1)
      expect(res.items[0].identifier).toBe('1.1.1.1')
      expect(res.meta.total).toBe(1)
    })
  })

  // ==========================================================================
  // 黑名单 / 白名单的查询语义
  // ==========================================================================
  describe('黑名单 / 白名单的查询语义', () => {
    it('check 应忽略已过期条目但命中未过期条目', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: 'expired', expiresAt: Date.now() - 1000 })
      await repo.create({ type: 'ip', value: 'alive', expiresAt: Date.now() + 60_000 })

      expect(await repo.check('ip', 'expired')).toBeNull()
      expect(await repo.check('ip', 'alive')).not.toBeNull()
    })

    it('白名单 check 不应受 type 之外的字段影响', async () => {
      const repo = new dbModule.WhitelistRepository()
      await repo.create({ type: 'ip', value: '1.2.3.4', description: 'd' })

      expect(await repo.check('ip', '1.2.3.4')).not.toBeNull()
      expect(await repo.check('user-id', '1.2.3.4')).toBeNull()
    })

    it('cleanupExpired 应只删已过期条目，保留未过期与永不过期条目', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: 'expired', expiresAt: Date.now() - 1000 })
      await repo.create({ type: 'ip', value: 'alive', expiresAt: Date.now() + 60_000 })
      await repo.create({ type: 'ip', value: 'forever' })

      expect(await repo.cleanupExpired()).toBe(1)

      const res = await repo.findAll()
      expect(res.items.map(i => i.value).sort()).toEqual(['alive', 'forever'])
    })
  })
})
