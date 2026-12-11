/**
 * 限流与安全仪表板 —— 回归测试（第二轮）
 *
 * 这一组用例锁死 T272R 修掉的 6 个实现缺陷。
 *
 * 背景：上一轮（T272，commit 5a370af523）修的是"读回来全是 undefined"
 * 和"审计日志 NOT NULL 崩溃"。这一轮继续往下挖，
 * 找到的都是**上一轮漏掉**的同类问题：
 *
 *   1. 分页 limit 为负数 → SQLite 把 `LIMIT -1` 当成"不限制"，
 *      一次查询把整张表吐出来，meta 也全是负数。
 *   2. 分页 page 为负数 → 取数按第 1 页，但 meta.currentPage 报 -3，
 *      元信息与实际数据自相矛盾。
 *   3. SecurityFilters.type / timeRange 声明了但 where 从不拼 → 过滤静默失效。
 *   4. 黑名单 expiresAt=0 被 `|| null` 吞成 NULL → 本该立刻过期变成永不过期。
 *   5. 黑名单 findAll 的 count 与 items 用了两次 Date.now() → 跨过期边界时总数对不上。
 *   6. 搜索词没转义 LIKE 通配符 → 搜 "%" 等于全表匹配。
 *
 * 同样使用真实的 better-sqlite3（临时目录），不 mock 任何一层。
 */

import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let TEST_DB_DIR = ''

let dbModule: typeof import('../database')

describe('rate-limit-dashboard 回归测试（T272R 修复的缺陷）', () => {
  beforeAll(async () => {
    TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'rldash3-'))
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

  // ==========================================================================
  // 缺陷 1：分页 limit 为负数 → LIMIT -1 == 不限制
  // ==========================================================================
  describe('分页 limit 的下限（负数 LIMIT 等于不限制）', () => {
    it('limit 为负数时不应返回全部记录', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      for (let i = 0; i < 25; i++) {
        await repo.create(ruleDto({ name: `rule-${i}` }))
      }

      // 缺陷现场：`Math.min(params.limit || 20, 100)` 只夹上限不夹下限，
      // limit=-1 是 truthy，直接进了 SQL：`LIMIT -1 OFFSET 0`。
      // SQLite 对负数 LIMIT 的解释是"不限制"，于是 25 条全吐出来。
      const res = await repo.findAll({}, { page: 1, limit: -1 })

      expect(res.items).toHaveLength(20) // 回退到默认每页 20 条
      expect(res.items.length).toBeLessThan(25)
    })

    it('limit 为负数时 perPage / totalPages 不应是负数', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      for (let i = 0; i < 25; i++) {
        await repo.create(ruleDto({ name: `rule-${i}` }))
      }

      const res = await repo.findAll({}, { page: 1, limit: -1 })

      expect(res.meta.perPage).toBeGreaterThan(0)
      expect(res.meta.totalPages).toBeGreaterThan(0)
      expect(res.meta.hasNext).toBe(true)
    })

    it('limit 为 0 时应回退到默认值而不是返回空', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      // limit=0 是假值，旧实现 `params.limit || 20` 会回退到 20 —— 这条本来是对的，
      // 保留下来防止回归。
      const res = await repo.findAll({}, { page: 1, limit: 0 })
      expect(res.items).toHaveLength(1)
      expect(res.meta.perPage).toBe(20)
    })

    it('limit 为 NaN / Infinity 时应回退到默认值', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const nan = await repo.findAll({}, { page: 1, limit: Number.NaN })
      expect(nan.meta.perPage).toBe(20)
      expect(nan.items).toHaveLength(1)

      const inf = await repo.findAll({}, { page: 1, limit: Number.POSITIVE_INFINITY })
      expect(inf.meta.perPage).toBe(20)
      expect(inf.items).toHaveLength(1)
    })

    it('所有 findAll 的 limit 都应夹住下限', async () => {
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
        await rules.findAll({}, { page: 1, limit: -5 }),
        await blacklist.findAll({ page: 1, limit: -5 }),
        await whitelist.findAll({ page: 1, limit: -5 }),
        await attacks.findAll(undefined, { page: 1, limit: -5 }),
        await alerts.findAll(undefined, { page: 1, limit: -5 }),
      ]

      for (const res of results) {
        expect(res.meta.perPage).toBe(20)
        expect(res.meta.totalPages).toBeGreaterThanOrEqual(1)
      }
    })
  })

  // ==========================================================================
  // 缺陷 2：分页 page 为负数 → 取数与元信息口径不一致
  // ==========================================================================
  describe('分页 page 的下限（元信息与实际取数必须同口径）', () => {
    it('page 为负数时 currentPage 应是 1', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      // 缺陷现场：取数用 `Math.max(page || 1, 1)` → 归一到第 1 页；
      // 但 meta 用 `pagination?.page || 1` → 拿到原始的 -3。
      // 于是返回的是第 1 页的数据，元信息却说 currentPage=-3。
      const res = await repo.findAll({}, { page: -3, limit: 10 })

      expect(res.meta.currentPage).toBe(1)
      expect(res.items).toHaveLength(1)
    })

    it('page 为 0 时 currentPage 应是 1', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const res = await repo.findAll({}, { page: 0, limit: 10 })
      expect(res.meta.currentPage).toBe(1)
    })

    it('page 为负数时 hasPrevious 应为 false', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const res = await repo.findAll({}, { page: -3, limit: 10 })
      expect(res.meta.hasPrevious).toBe(false)
    })

    it('page 为小数时应截断为整数', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a' }))

      const res = await repo.findAll({}, { page: 1.7, limit: 10 })
      expect(res.meta.currentPage).toBe(1)
      expect(res.items).toHaveLength(1)
    })

    it('page 为负数时所有 findAll 的 currentPage 都应是 1', async () => {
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
        await rules.findAll({}, { page: -3, limit: 10 }),
        await blacklist.findAll({ page: -3, limit: 10 }),
        await whitelist.findAll({ page: -3, limit: 10 }),
        await attacks.findAll(undefined, { page: -3, limit: 10 }),
        await alerts.findAll(undefined, { page: -3, limit: 10 }),
      ]

      for (const res of results) {
        expect(res.meta.currentPage).toBe(1)
        expect(res.meta.hasPrevious).toBe(false)
      }
    })
  })

  // ==========================================================================
  // 缺陷 3：SecurityFilters 的 type / timeRange 声明了但没实现
  // ==========================================================================
  describe('安全告警的 type / timeRange 过滤（声明了但被静默忽略）', () => {
    // 告警的 type 是自由文本（表里是 TEXT），severity 有 CHECK 约束。
    // 这里显式声明可覆盖字段，避免用 `never` 之类的伪类型把 TS 骗过去。
    type AlertOverrides = {
      type?: string
      severity?: 'info' | 'warning' | 'error' | 'critical'
      title?: string
      dismissed?: boolean
      createdAt?: number
    }

    const alertDto = (over: AlertOverrides = {}) => ({
      type: 'attack-detected',
      severity: 'critical' as const,
      title: 't',
      dismissed: false,
      createdAt: Date.now(),
      ...over,
    })

    it('按 type 过滤应只返回该类型的告警', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      await repo.create(alertDto({ type: 'attack-detected', title: 'a' }))
      await repo.create(alertDto({ type: 'other-kind', title: 'b' }))
      await repo.create(alertDto({ type: 'other-kind', title: 'c' }))

      // 缺陷现场：buildSecurityAlertWhere 只拼 severity / dismissed，
      // type 传进来被完全忽略 → 返回全部 3 条。
      const res = await repo.findAll({ type: 'attack-detected' })

      expect(res.items).toHaveLength(1)
      expect(res.items[0].type).toBe('attack-detected')
      expect(res.meta.total).toBe(1)
    })

    it('count 应与 findAll 的 type 过滤结果一致', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      await repo.create(alertDto({ type: 'attack-detected', title: 'a' }))
      await repo.create(alertDto({ type: 'other-kind', title: 'b' }))

      const res = await repo.findAll({ type: 'attack-detected' })
      expect(await repo.count({ type: 'attack-detected' })).toBe(res.meta.total)
    })

    it('按 timeRange 过滤应只返回区间内的告警', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      const base = Date.now()

      await repo.create(alertDto({ title: 'old', createdAt: base - 10_000 }))
      await repo.create(alertDto({ title: 'mid', createdAt: base }))
      await repo.create(alertDto({ title: 'new', createdAt: base + 10_000 }))

      const res = await repo.findAll({ timeRange: { start: base - 1000, end: base + 1000 } })

      expect(res.items).toHaveLength(1)
      expect(res.items[0].title).toBe('mid')
      expect(res.meta.total).toBe(1)
    })

    it('timeRange 边界应是闭区间', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      const base = Date.now()
      await repo.create(alertDto({ title: 'at-start', createdAt: base }))
      await repo.create(alertDto({ title: 'at-end', createdAt: base + 100 }))

      const res = await repo.findAll({ timeRange: { start: base, end: base + 100 } })

      expect(res.items).toHaveLength(2)
      expect(res.items.map(i => i.title).sort()).toEqual(['at-end', 'at-start'])
    })

    it('type 与 severity 组合过滤应同时生效（AND 语义）', async () => {
      const repo = new dbModule.SecurityAlertsRepository()
      await repo.create(alertDto({ type: 'attack-detected', severity: 'critical', title: 'a' }))
      await repo.create(alertDto({ type: 'attack-detected', severity: 'info', title: 'b' }))
      await repo.create(alertDto({ type: 'other-kind', severity: 'critical', title: 'c' }))

      const res = await repo.findAll({ type: 'attack-detected', severity: 'critical' })

      expect(res.items).toHaveLength(1)
      expect(res.items[0].title).toBe('a')
      expect(res.meta.total).toBe(1)
    })
  })

  // ==========================================================================
  // 缺陷 4：黑名单 expiresAt=0 被吞成 NULL（方向完全反了）
  // ==========================================================================
  describe('黑名单 expiresAt 的 0 值语义', () => {
    it('expiresAt=0 应被原样写入（不是当成永不过期）', async () => {
      const repo = new dbModule.BlacklistRepository()
      const created = await repo.create({ type: 'ip', value: '1.2.3.4', expiresAt: 0 })

      // 缺陷现场：`dto.expiresAt || null` —— 0 是假值，被写成 NULL。
      // 而 NULL 在查询里表示"永不过期"，于是这条早就该失效的黑名单
      // 变成了永久有效 —— 过期方向完全反了，是安全问题的反向。
      expect(created.expiresAt).toBe(0)

      const db = dbModule.getDatabase()
      const row = db.prepare('SELECT expires_at FROM blacklist WHERE id = ?').get(created.id) as {
        expires_at: number | null
      }
      expect(row.expires_at).toBe(0)
    })

    it('expiresAt=0 的条目不应被 check 命中', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: '1.2.3.4', expiresAt: 0 })

      expect(await repo.check('ip', '1.2.3.4')).toBeNull()
    })

    it('expiresAt=0 的条目不应出现在 findAll 结果里', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: '1.2.3.4', expiresAt: 0 })
      await repo.create({ type: 'ip', value: '5.6.7.8' })

      const res = await repo.findAll()
      expect(res.items).toHaveLength(1)
      expect(res.items[0].value).toBe('5.6.7.8')
      expect(res.meta.total).toBe(1)
    })

    it('expiresAt=0 的条目应被 cleanupExpired 清掉', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: '1.2.3.4', expiresAt: 0 })

      expect(await repo.cleanupExpired()).toBe(1)
    })

    it('不传 expiresAt 仍应表示永不过期（NULL）', async () => {
      const repo = new dbModule.BlacklistRepository()
      const created = await repo.create({ type: 'ip', value: '9.9.9.9' })

      expect(created.expiresAt).toBeNull()
      expect(await repo.check('ip', '9.9.9.9')).not.toBeNull()
      expect(await repo.cleanupExpired()).toBe(0)
    })
  })

  // ==========================================================================
  // 缺陷 5：黑名单 findAll 的 count / items 用了两次 Date.now()
  // ==========================================================================
  describe('黑名单 findAll 的 count 与 items 必须同口径', () => {
    it('total 应等于 items 的长度', async () => {
      const repo = new dbModule.BlacklistRepository()

      // 造一批"刚好在这次查询前后过期"的条目：
      // expiresAt 落在 Date.now() 附近，count 和 items 两次取 now 只要有一毫秒差，
      // 就会分处过期边界两侧。
      const now = Date.now()
      for (let i = 0; i < 10; i++) {
        await repo.create({
          type: 'ip',
          value: `10.0.0.${i}`,
          expiresAt: now + i,
        })
      }
      await repo.create({ type: 'ip', value: '10.0.1.1' }) // 永不过期

      const res = await repo.findAll()
      expect(res.meta.total).toBe(res.items.length)
    })

    it('过期条目不应计入 total', async () => {
      const repo = new dbModule.BlacklistRepository()
      await repo.create({ type: 'ip', value: 'expired', expiresAt: Date.now() - 1000 })
      await repo.create({ type: 'ip', value: 'alive' })

      const res = await repo.findAll()
      expect(res.meta.total).toBe(1)
      expect(res.items).toHaveLength(1)
    })
  })

  // ==========================================================================
  // 缺陷 6：搜索词没转义 LIKE 通配符
  // ==========================================================================
  describe('搜索的 LIKE 通配符转义', () => {
    it('搜索 "%" 不应匹配全部记录', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'alpha' }))
      await repo.create(ruleDto({ name: 'beta' }))
      await repo.create(ruleDto({ name: 'gamma' }))

      // 缺陷现场：搜索词直接拼进 `%${search}%`，
      // 搜 "%" 等于模式 `%%%` → 匹配任意非空名字 → 全表命中。
      const res = await repo.findAll({ search: '%' })

      expect(res.items).toHaveLength(0)
      expect(res.meta.total).toBe(0)
    })

    it('搜索 "_" 不应匹配任意单字符', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'abc' }))
      await repo.create(ruleDto({ name: 'axc' }))

      // "_" 在 LIKE 里匹配任意单个字符，旧实现下 "a_c" 会命中 'abc' 和 'axc'。
      const res = await repo.findAll({ search: '_' })
      expect(res.items).toHaveLength(0)
    })

    it('名字里真含 % 的记录应能被字面量搜到', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: '100% coverage' }))
      await repo.create(ruleDto({ name: 'plain' }))

      const res = await repo.findAll({ search: '100%' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('100% coverage')
    })

    it('名字里真含 _ 的记录应能被字面量搜到', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'a_b rule' }))
      await repo.create(ruleDto({ name: 'axb rule' }))

      const res = await repo.findAll({ search: 'a_b' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('a_b rule')
    })

    it('正常搜索仍应生效（转义没有误伤）', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'alpha' }))
      await repo.create(ruleDto({ name: 'beta' }))

      const res = await repo.findAll({ search: 'alph' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('alpha')
    })

    it('搜索词里的反斜杠不应破坏查询', async () => {
      const repo = new dbModule.RateLimitRulesRepository()
      await repo.create(ruleDto({ name: 'back\\slash' }))
      await repo.create(ruleDto({ name: 'other' }))

      const res = await repo.findAll({ search: 'back\\' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0].name).toBe('back\\slash')
    })
  })
})
