/**
 * T844 — src/lib/web-vitals-db.ts 直测
 *
 * 被测对象用 better-sqlite3 写真实文件（路径 = process.cwd()/data/web-vitals.db）。
 * 策略（与仓库既有做法一致：根 setup 不桩 better-sqlite3，只桩 @/lib/logger 等边界）：
 * - 真跑 better-sqlite3 与全部类逻辑，零行为桩；
 * - 每用例 chdir 到 os.tmpdir() 下的临时目录，使 DB 文件落到隔离目录、用后整目录删除；
 * - @/lib/logger 在本文件内 vi.mock 为 vi.fn 集合（与 tests/setup.ts 的全全局桩一致）；
 * - 所有时间戳显式构造，禁止 sleep。
 *
 * 已锁定源码现状 quirks（断言与现状一致，源码不改）见各用例标注。
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

import WebVitalsDatabase, {
  getWebVitalsDB,
  closeWebVitalsDB,
  type WebVitalMetric,
} from '../web-vitals-db'

//_lifecycle: singleton module state must be reset between tests
const ORIGINAL_CWD = process.cwd()
const tempDirs: string[] = []
let liveInstances: WebVitalsDatabase[] = []

function freshDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 't844-wv-'))
  tempDirs.push(dir)
  // quirk: init() 不建 data/ 目录（注释与实现不符），须预建
  mkdirSync(join(dir, 'data'), { recursive: true })
  process.chdir(dir)
  return dir
}

/** 在当前 cwd 下新建并初始化一个独立实例（不走单例） */
function freshDb(): WebVitalsDatabase {
  const db = new WebVitalsDatabase()
  db.init()
  liveInstances.push(db)
  return db
}

const BASE_TS = 1_700_000_000_000

function makeMetric(overrides: Partial<WebVitalMetric> = {}): WebVitalMetric {
  return {
    name: 'LCP',
    value: 100,
    rating: 'good',
    route: '/home',
    deviceType: 'mobile',
    timestamp: new Date(BASE_TS),
    ...overrides,
  }
}

beforeEach(() => {
  closeWebVitalsDB()
  liveInstances = []
  freshDir()
})

afterEach(() => {
  closeWebVitalsDB()
  for (const db of liveInstances) {
    try {
      db.close()
    } catch {
      /* already closed */
    }
  }
  liveInstances = []
})

afterAll(() => {
  closeWebVitalsDB()
  process.chdir(ORIGINAL_CWD)
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ============================================
// 单例与生命周期
// ============================================

describe('singleton lifecycle', () => {
  it('getWebVitalsDB 两次返回同一引用', () => {
    const a = getWebVitalsDB()
    const b = getWebVitalsDB()
    expect(a).toBe(b)
  })

  it('单例默认已 init：可直接 insert/query', () => {
    const db = getWebVitalsDB()
    const id = db.insert(makeMetric({ value: 42 }))
    expect(typeof id).toBe('number')
    expect(db.query({}).length).toBe(1)
  })

  it('closeWebVitalsDB 后再 get 返回新引用且可继续用', () => {
    const first = getWebVitalsDB()
    first.insert(makeMetric({ value: 1 }))
    closeWebVitalsDB()
    const second = getWebVitalsDB()
    expect(second).not.toBe(first)
    // 文件仍在磁盘：旧行可读回，新行可写入
    expect(second.query({}).length).toBe(1)
    second.insert(makeMetric({ value: 2, timestamp: new Date(BASE_TS + 1000) }))
    expect(second.query({}).length).toBe(2)
  })

  it('closeWebVitalsDB 在无实例时调用不抛错', () => {
    expect(() => closeWebVitalsDB()).not.toThrow()
    expect(() => closeWebVitalsDB()).not.toThrow()
  })

  it('实例 close 后再调 close 不抛错；close 后 insert 抛未初始化', () => {
    const db = freshDb()
    db.insert(makeMetric())
    db.close()
    expect(() => db.close()).not.toThrow()
    expect(() => db.insert(makeMetric())).toThrow('Database not initialized')
    liveInstances = liveInstances.filter(d => d !== db)
  })

  it('quirk 锁定：data/ 目录不存在时 init 抛错（源码只打日志不建目录）', () => {
    const bare = mkdtempSync(join(tmpdir(), 't844-nodata-'))
    tempDirs.push(bare)
    process.chdir(bare)
    const db = new WebVitalsDatabase()
    expect(() => db.init()).toThrow()
    process.chdir(ORIGINAL_CWD)
  })

  it('同一实例重复 init 不抛错且仍可读写（旧连接被替换关闭前泄漏，锁定现状）', () => {
    const db = freshDb()
    db.insert(makeMetric({ value: 7 }))
    expect(() => db.init()).not.toThrow()
    expect(db.query({}).map(m => m.value)).toContain(7)
    db.insert(makeMetric({ value: 8, timestamp: new Date(BASE_TS + 5) }))
    expect(db.query({}).length).toBe(2)
  })
})

// ============================================
// 未初始化守卫
// ============================================

describe('uninitialized guards', () => {
  function bareDb(): WebVitalsDatabase {
    const db = new WebVitalsDatabase()
    liveInstances.push(db)
    return db
  }

  it('insert 未 init 时抛 Database not initialized', () => {
    expect(() => bareDb().insert(makeMetric())).toThrow('Database not initialized')
  })

  it('insertMany 未 init 时抛（空数组也不例外：守卫在空检查之前）', () => {
    const db = bareDb()
    expect(() => db.insertMany([makeMetric()])).toThrow('Database not initialized')
    expect(() => db.insertMany([])).toThrow('Database not initialized')
  })

  it('query 未 init 时抛', () => {
    expect(() => bareDb().query({})).toThrow('Database not initialized')
  })

  it('getStats 未 init 时抛', () => {
    expect(() => bareDb().getStats()).toThrow('Database not initialized')
  })

  it('getPercentiles 未 init 时抛', () => {
    expect(() => bareDb().getPercentiles('LCP')).toThrow('Database not initialized')
  })

  it('cleanup 未 init 时抛', () => {
    expect(() => bareDb().cleanup()).toThrow('Database not initialized')
  })
})

// ============================================
// 写入与读回
// ============================================

describe('insert / query roundtrip', () => {
  it('insert 返回自增 id，第二次更大', () => {
    const db = freshDb()
    const id1 = db.insert(makeMetric())
    const id2 = db.insert(makeMetric({ timestamp: new Date(BASE_TS + 1) }))
    expect(id1).toBeGreaterThanOrEqual(1)
    expect(id2).toBe(id1 + 1)
  })

  it('读回逐字段一致；未传 userAgent/sessionId 回来为 null', () => {
    const db = freshDb()
    const id = db.insert(
      makeMetric({
        name: 'CLS',
        value: 0.05,
        rating: 'needs-improvement',
        route: '/pricing',
        deviceType: 'desktop',
        timestamp: new Date(BASE_TS + 123),
      })
    )
    const [row] = db.query({})
    expect(row.id).toBe(id)
    expect(row.name).toBe('CLS')
    expect(row.value).toBeCloseTo(0.05)
    expect(row.rating).toBe('needs-improvement')
    expect(row.route).toBe('/pricing')
    expect(row.deviceType).toBe('desktop')
    expect(row.userAgent).toBeNull()
    expect(row.sessionId).toBeNull()
    expect(row.timestamp).toBeInstanceOf(Date)
    expect(row.timestamp.getTime()).toBe(BASE_TS + 123)
  })

  it('传入 userAgent/sessionId 时原样读回', () => {
    const db = freshDb()
    db.insert(makeMetric({ userAgent: 'UA-X', sessionId: 'sess-1' }))
    const [row] = db.query({})
    expect(row.userAgent).toBe('UA-X')
    expect(row.sessionId).toBe('sess-1')
  })

  it('query 默认按 timestamp 倒序', () => {
    const db = freshDb()
    db.insert(makeMetric({ value: 1, timestamp: new Date(BASE_TS) }))
    db.insert(makeMetric({ value: 3, timestamp: new Date(BASE_TS + 3000) }))
    db.insert(makeMetric({ value: 2, timestamp: new Date(BASE_TS + 2000) }))
    expect(db.query({}).map(m => m.value)).toEqual([3, 2, 1])
  })

  it('insertMany 返回插入条数且全部可读回', () => {
    const db = freshDb()
    const n = db.insertMany([
      makeMetric({ name: 'LCP' }),
      makeMetric({ name: 'FID', timestamp: new Date(BASE_TS + 1) }),
      makeMetric({ name: 'CLS', timestamp: new Date(BASE_TS + 2) }),
    ])
    expect(n).toBe(3)
    expect(db.query({}).length).toBe(3)
  })

  it('insertMany 空数组返回 0 且不写任何行', () => {
    const db = freshDb()
    expect(db.insertMany([])).toBe(0)
    expect(db.query({})).toEqual([])
  })

  it('空表 query 返回空数组', () => {
    const db = freshDb()
    expect(db.query({})).toEqual([])
    expect(db.query()).toEqual([])
  })
})

// ============================================
// query 过滤
// ============================================

describe('query filters', () => {
  function seeded() {
    const db = freshDb()
    db.insertMany([
      makeMetric({ name: 'LCP', value: 10, rating: 'good', route: '/a', deviceType: 'mobile', timestamp: new Date(BASE_TS) }),
      makeMetric({ name: 'LCP', value: 20, rating: 'poor', route: '/b', deviceType: 'desktop', timestamp: new Date(BASE_TS + 1000) }),
      makeMetric({ name: 'FID', value: 30, rating: 'good', route: '/a', deviceType: 'tablet', timestamp: new Date(BASE_TS + 2000) }),
    ])
    return db
  }

  it('按 name 过滤', () => {
    const db = seeded()
    const rows = db.query({ name: 'LCP' })
    expect(rows.length).toBe(2)
    expect(rows.every(r => r.name === 'LCP')).toBe(true)
  })

  it('按 route 过滤', () => {
    const db = seeded()
    const rows = db.query({ route: '/a' })
    expect(rows.length).toBe(2)
    expect(rows.every(r => r.route === '/a')).toBe(true)
  })

  it('按 rating 过滤', () => {
    const db = seeded()
    const rows = db.query({ rating: 'poor' })
    expect(rows.length).toBe(1)
    expect(rows[0]!.value).toBe(20)
  })

  it('按 deviceType 过滤', () => {
    const db = seeded()
    const rows = db.query({ deviceType: 'tablet' })
    expect(rows.length).toBe(1)
    expect(rows[0]!.name).toBe('FID')
  })

  it('按时间范围过滤（闭区间 >= 与 <=）', () => {
    const db = seeded()
    const rows = db.query({
      startTime: new Date(BASE_TS + 1000),
      endTime: new Date(BASE_TS + 2000),
    })
    expect(rows.map(r => r.value).sort()).toEqual([20, 30])
  })

  it('组合过滤 name+route', () => {
    const db = seeded()
    const rows = db.query({ name: 'LCP', route: '/a' })
    expect(rows.length).toBe(1)
    expect(rows[0]!.value).toBe(10)
  })

  it('无匹配返回空数组', () => {
    const db = seeded()
    expect(db.query({ name: 'INP' })).toEqual([])
  })

  it('limit 截断结果条数', () => {
    const db = seeded()
    const rows = db.query({ limit: 2 })
    expect(rows.length).toBe(2)
    // 倒序后前两条为 FID(30)、LCP poor(20)
    expect(rows.map(r => r.value)).toEqual([30, 20])
  })

  it('limit + offset 分页', () => {
    const db = seeded()
    const rows = db.query({ limit: 1, offset: 1 })
    expect(rows.length).toBe(1)
    expect(rows[0]!.value).toBe(20)
  })

  it('quirk 锁定：只传 offset（无 limit）拼出非法 SQL 抛错', () => {
    const db = seeded()
    // 源码 limitClause/offsetClause 独立拼接：无 LIMIT 时 OFFSET 在 SQLite 是语法错误
    expect(() => db.query({ offset: 1 })).toThrow()
  })
})

// ============================================
// getStats
// ============================================

describe('getStats', () => {
  it('空表统计：全零结构', () => {
    const db = freshDb()
    const stats = db.getStats()
    expect(stats.totalRecords).toBe(0)
    expect(stats.avgScore).toBe(0)
    expect(stats.metrics).toEqual({})
    expect(stats.byDevice).toEqual({ mobile: 0, tablet: 0, desktop: 0 })
    expect(stats.byRoute).toEqual({})
  })

  it('单指标多 rating：计数与 avgScore 按源码口径', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ name: 'LCP', rating: 'good', value: 100 }),
      makeMetric({ name: 'LCP', rating: 'good', value: 200, timestamp: new Date(BASE_TS + 1) }),
      makeMetric({ name: 'LCP', rating: 'poor', value: 300, timestamp: new Date(BASE_TS + 2) }),
      makeMetric({ name: 'LCP', rating: 'needs-improvement', value: 150, timestamp: new Date(BASE_TS + 3) }),
    ])
    const stats = db.getStats()
    expect(stats.totalRecords).toBe(4)
    expect(stats.metrics['LCP']).toMatchObject({ good: 2, needsImprovement: 1, poor: 1 })
    // quirk 锁定：avgValue 被 GROUP BY 最后一组（rating 字母序 poor）的 AVG 覆盖
    expect(stats.metrics['LCP']!.avgValue).toBe(300)
    // score = (2*100 + 1*50)/4 = 62.5 → round = 63
    expect(stats.avgScore).toBe(63)
  })

  it('全 good 时 avgScore = 100；单 rating 的 avgValue 为该组均值', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ name: 'FID', rating: 'good', value: 10 }),
      makeMetric({ name: 'FID', rating: 'good', value: 30, timestamp: new Date(BASE_TS + 1) }),
    ])
    const stats = db.getStats()
    expect(stats.avgScore).toBe(100)
    expect(stats.metrics['FID']!.avgValue).toBe(20)
  })

  it('多指标 avgScore 为各指标 score 的均值并 round', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ name: 'LCP', rating: 'good', value: 1 }),
      makeMetric({ name: 'CLS', rating: 'poor', value: 1, timestamp: new Date(BASE_TS + 1) }),
    ])
    const stats = db.getStats()
    // LCP score 100，CLS score 0 → 均值 50
    expect(stats.avgScore).toBe(50)
    expect(Object.keys(stats.metrics).sort()).toEqual(['CLS', 'LCP'])
  })

  it('byDevice 与 byRoute 聚合计数', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ route: '/a', deviceType: 'mobile' }),
      makeMetric({ route: '/a', deviceType: 'mobile', timestamp: new Date(BASE_TS + 1) }),
      makeMetric({ route: '/b', deviceType: 'desktop', timestamp: new Date(BASE_TS + 2) }),
    ])
    const stats = db.getStats()
    expect(stats.byDevice).toEqual({ mobile: 2, tablet: 0, desktop: 1 })
    expect(stats.byRoute).toEqual({ '/a': 2, '/b': 1 })
  })

  it('route 选项只统计该路由', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ route: '/a' }),
      makeMetric({ route: '/b', timestamp: new Date(BASE_TS + 1) }),
    ])
    const stats = db.getStats({ route: '/b' })
    expect(stats.totalRecords).toBe(1)
    expect(stats.byRoute).toEqual({ '/b': 1 })
  })

  it('hours 选项只统计时间窗内的行', () => {
    const db = freshDb()
    const now = Date.now()
    db.insert(makeMetric({ route: '/old', timestamp: new Date(now - 5 * 60 * 60 * 1000) }))
    db.insert(makeMetric({ route: '/new', timestamp: new Date(now) }))
    const stats = db.getStats({ hours: 1 })
    expect(stats.totalRecords).toBe(1)
    expect(stats.byRoute).toEqual({ '/new': 1 })
    // 不传 hours 则全量
    expect(db.getStats().totalRecords).toBe(2)
  })

  it('byRoute 至多返回 10 条（源码 LIMIT 10）', () => {
    const db = freshDb()
    const rows: WebVitalMetric[] = []
    for (let i = 0; i < 12; i++) {
      rows.push(makeMetric({ route: `/r${i}`, timestamp: new Date(BASE_TS + i) }))
    }
    db.insertMany(rows)
    const stats = db.getStats()
    expect(Object.keys(stats.byRoute).length).toBe(10)
    expect(stats.totalRecords).toBe(12)
  })
})

// ============================================
// getPercentiles
// ============================================

describe('getPercentiles', () => {
  it('无数据返回全零', () => {
    const db = freshDb()
    expect(db.getPercentiles('LCP')).toEqual({ p50: 0, p75: 0, p95: 0 })
  })

  it('10 条值 10..100 的分位点按源码 ceil(n*p/100)-1 索引', () => {
    const db = freshDb()
    const rows: WebVitalMetric[] = []
    for (let i = 1; i <= 10; i++) {
      rows.push(makeMetric({ name: 'LCP', value: i * 10, timestamp: new Date(BASE_TS + i) }))
    }
    db.insertMany(rows)
    // n=10: p50 idx=ceil(5)-1=4 → 50; p75 idx=ceil(7.5)-1=7 → 80; p95 idx=ceil(9.5)-1=9 → 100
    expect(db.getPercentiles('LCP')).toEqual({ p50: 50, p75: 80, p95: 100 })
  })

  it('单条数据时三分位均为该值', () => {
    const db = freshDb()
    db.insert(makeMetric({ name: 'TTFB', value: 77 }))
    expect(db.getPercentiles('TTFB')).toEqual({ p50: 77, p75: 77, p95: 77 })
  })

  it('只统计指定 name 与 route', () => {
    const db = freshDb()
    db.insertMany([
      makeMetric({ name: 'LCP', value: 10, route: '/a', timestamp: new Date(BASE_TS) }),
      makeMetric({ name: 'LCP', value: 999, route: '/b', timestamp: new Date(BASE_TS + 1) }),
      makeMetric({ name: 'FID', value: 555, route: '/b', timestamp: new Date(BASE_TS + 2) }),
    ])
    expect(db.getPercentiles('LCP', { route: '/a' })).toEqual({ p50: 10, p75: 10, p95: 10 })
  })

  it('hours 窗外的数据被排除', () => {
    const db = freshDb()
    const now = Date.now()
    db.insert(makeMetric({ name: 'INP', value: 500, timestamp: new Date(now - 10 * 60 * 60 * 1000) }))
    expect(db.getPercentiles('INP', { hours: 1 })).toEqual({ p50: 0, p75: 0, p95: 0 })
    expect(db.getPercentiles('INP')).toEqual({ p50: 500, p75: 500, p95: 500 })
  })
})

// ============================================
// cleanup
// ============================================

describe('cleanup', () => {
  it('删除超期行并返回删除条数，近期行保留', () => {
    const db = freshDb()
    const now = Date.now()
    db.insert(makeMetric({ value: 1, timestamp: new Date(now - 100 * 24 * 60 * 60 * 1000) }))
    db.insert(makeMetric({ value: 2, timestamp: new Date(now) }))
    expect(db.cleanup(90)).toBe(1)
    expect(db.query({}).map(m => m.value)).toEqual([2])
  })

  it('默认 90 天', () => {
    const db = freshDb()
    const now = Date.now()
    db.insert(makeMetric({ value: 1, timestamp: new Date(now - 91 * 24 * 60 * 60 * 1000) }))
    expect(db.cleanup()).toBe(1)
    expect(db.query({})).toEqual([])
  })

  it('无超期行时返回 0', () => {
    const db = freshDb()
    db.insert(makeMetric({ timestamp: new Date(Date.now()) }))
    expect(db.cleanup(365)).toBe(0)
    expect(db.query({}).length).toBe(1)
  })
})

// ============================================
// 畸形输入（锁定现状：无业务校验，靠 DB 约束/类型错误抛错）
// ============================================

describe('malformed input quirks', () => {
  it('value 为 null 触 NOT NULL 约束抛错且不落库', () => {
    const db = freshDb()
    expect(() => db.insert(makeMetric({ value: null as unknown as number }))).toThrow()
    expect(db.query({})).toEqual([])
  })

  it('name 为 undefined 抛错', () => {
    const db = freshDb()
    expect(() => db.insert(makeMetric({ name: undefined as unknown as WebVitalMetric['name'] }))).toThrow()
    expect(db.query({})).toEqual([])
  })

  it('timestamp 非 Date（无 getTime）抛 TypeError', () => {
    const db = freshDb()
    expect(() =>
      db.insert(makeMetric({ timestamp: '2026-01-01' as unknown as Date }))
    ).toThrow(TypeError)
  })

  it('insertMany 中途失败整批回滚（事务语义）', () => {
    const db = freshDb()
    expect(() =>
      db.insertMany([
        makeMetric({ name: 'CLS', value: 1 }),
        makeMetric({ name: 'CLS', value: null as unknown as number, timestamp: new Date(BASE_TS + 1) }),
      ])
    ).toThrow()
    expect(db.query({ name: 'CLS' })).toEqual([])
  })

  it('quirk 锁定：非法 rating 字符串不做校验，原样落库读回', () => {
    const db = freshDb()
    db.insert(makeMetric({ rating: 'bogus' as unknown as WebVitalMetric['rating'], value: 5 }))
    const [row] = db.query({})
    expect(row!.rating).toBe('bogus')
    const stats = db.getStats()
    // ratingKey 直接用原字符串，运行时多出 bogus 键（类型谎言锁定）
    expect((stats.metrics['LCP'] as unknown as Record<string, number>)['bogus']).toBe(1)
  })
})
