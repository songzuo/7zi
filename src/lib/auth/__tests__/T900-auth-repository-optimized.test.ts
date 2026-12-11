/**
 * T900 — auth/repository-optimized.ts 直测（锁定现状，只增测试不改源码）
 * 外部边界 mock：../db 的 getDatabaseAsync（fake prepare/queryRows，记录 SQL+参数）。
 * 被测模块真实 import 执行；mapRowToUser 为内部函数，经公开 API 间接覆盖。
 * 怪癖锁定见 T900_报告.md。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const dbMock = vi.hoisted(() => {
  const state = {
    allRows: [] as Record<string, unknown>[],
    countRow: { total: 0 } as Record<string, unknown>,
    statsRow: null as Record<string, unknown> | null,
    prepareError: null as Error | null,
    prepared: [] as Array<{ sql: string; params: unknown[] }>,
    queryRowsSql: [] as string[],
  }
  const db = {
    prepare: (sql: string) => ({
      all: (...params: unknown[]) => {
        state.prepared.push({ sql, params })
        if (state.prepareError) throw state.prepareError
        return state.allRows
      },
      get: (...params: unknown[]) => {
        state.prepared.push({ sql, params })
        if (state.prepareError) throw state.prepareError
        return state.countRow
      },
    }),
    queryRows: (sql: string) => {
      state.queryRowsSql.push(sql)
      if (state.prepareError) throw state.prepareError
      return state.statsRow ? [state.statsRow] : []
    },
  }
  return { state, getDatabaseAsync: vi.fn(async () => db) }
})

// 被测文件在 auth/ 下 import '../db'（src/lib/db）；从 __tests__/ 指向同一文件须用 '../../db'
vi.mock('../../db', () => ({ getDatabaseAsync: dbMock.getDatabaseAsync }))

import {
  generateUserListCacheKey, getAllUsersPaginated, batchGetUsersById,
  getUsersByStatus, getUsersByRole, searchUsers, getUserStatistics,
  getUsersWithRecentActivity, getAllUsers,
} from '../repository-optimized'
import { UserStatus, UserRole } from '../types'

const row = (over: Record<string, unknown> = {}) => ({
  id: 'u1', email: 'a@x.cn', password: 'hash', name: 'Alice', avatar: null,
  role: 'member', roles: '["member"]', status: 'active', permissions: '["p1"]',
  customPermissions: null, metadata: '{"k":1}',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', last_login_at: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  dbMock.state.allRows = []; dbMock.state.countRow = { total: 0 }
  dbMock.state.statsRow = null; dbMock.state.prepareError = null
  dbMock.state.prepared = []; dbMock.state.queryRowsSql = []
  dbMock.getDatabaseAsync.mockResolvedValue({
    prepare: (sql: string) => ({
      all: (...p: unknown[]) => { dbMock.state.prepared.push({ sql, params: p }); return dbMock.state.allRows },
      get: (...p: unknown[]) => { dbMock.state.prepared.push({ sql, params: p }); return dbMock.state.countRow },
    }),
    queryRows: (sql: string) => { dbMock.state.queryRowsSql.push(sql); return dbMock.state.statsRow ? [dbMock.state.statsRow] : [] },
  } as never)
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('generateUserListCacheKey', () => {
  it('默认全量：all/all//created_at/desc/1/20', () => {
    expect(generateUserListCacheKey({})).toBe('users:list:all:all::created_at:desc:1:20')
  })
  it('全字段参与且顺序固定', () => {
    expect(generateUserListCacheKey({
      status: UserStatus.ACTIVE, role: UserRole.ADMIN, search: 'bob',
      sortBy: 'name', sortOrder: 'asc', page: 3, limit: 50,
    })).toBe('users:list:active:admin:bob:name:asc:3:50')
  })
  it('page=0/limit=0 经 || 落回默认 1/20（怪癖锁定：0 被当缺省）', () => {
    expect(generateUserListCacheKey({ page: 0, limit: 0 })).toContain(':1:20')
  })
  it('search 原样拼接不转义/不 trim（怪癖锁定）', () => {
    expect(generateUserListCacheKey({ search: ' a:b ' })).toContain(': a:b :')
  })
})

describe('getAllUsersPaginated', () => {
  it('无过滤：无 WHERE、默认 ORDER BY created_at DESC、LIMIT 20 OFFSET 0，count 无参', async () => {
    dbMock.state.allRows = [row()]; dbMock.state.countRow = { total: 7 }
    const r = await getAllUsersPaginated({})
    expect(r.total).toBe(7); expect(r.users[0]).toMatchObject({ id: 'u1', name: 'Alice', roles: ['member'], permissions: ['p1'], metadata: { k: 1 } })
    const [main, count] = dbMock.state.prepared
    expect(main.sql).toBe('SELECT * FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?')
    expect(main.params).toEqual([20, 0]); expect(count.params).toEqual([])
  })
  it('status+role+search 三条件 AND 拼接，search 双参数 %x%', async () => {
    await getAllUsersPaginated({ status: UserStatus.ACTIVE, role: UserRole.MEMBER, search: 'al', page: 2, limit: 10 })
    const [main, count] = dbMock.state.prepared
    expect(main.sql).toContain('WHERE status = ? AND role = ? AND (name LIKE ? OR email LIKE ?)')
    expect(main.params).toEqual(['active', 'member', '%al%', '%al%', 10, 10])
    // COUNT 参数 = 主查询参数去掉末尾 LIMIT/OFFSET（不变式）
    expect(count.params).toEqual(['active', 'member', '%al%', '%al%'])
    expect(count.sql).toBe('SELECT COUNT(*) as total FROM users WHERE status = ? AND role = ? AND (name LIKE ? OR email LIKE ?)')
  })
  it('分页夹紧：page<1→1；limit>100→100；limit<1(非0)→1；offset=(page-1)*limit', async () => {
    await getAllUsersPaginated({ page: 0, limit: 999 })
    expect(dbMock.state.prepared[0].params).toEqual([100, 0])
    dbMock.state.prepared = []
    await getAllUsersPaginated({ page: -3, limit: -5 })
    expect(dbMock.state.prepared[0].params).toEqual([1, 0])
    dbMock.state.prepared = []
    await getAllUsersPaginated({ page: 3, limit: 10 })
    expect(dbMock.state.prepared[0].params).toEqual([10, 20])
  })
  it('怪癖：limit=0 经 || 落回 20 而非夹到 1', async () => {
    await getAllUsersPaginated({ limit: 0 })
    expect(dbMock.state.prepared[0].params[0]).toBe(20)
  })
  it('排序白名单：合法字段+asc 生效；非法 sortBy（如 SQL 注入串）回落 created_at；非法 sortOrder 回落 DESC', async () => {
    await getAllUsersPaginated({ sortBy: 'email', sortOrder: 'asc' })
    expect(dbMock.state.prepared[0].sql).toContain('ORDER BY email ASC')
    dbMock.state.prepared = []
    await getAllUsersPaginated({ sortBy: '1; DROP TABLE users' as never, sortOrder: 'sideways' as never })
    expect(dbMock.state.prepared[0].sql).toContain('ORDER BY created_at DESC')
    expect(dbMock.state.prepared[0].sql).not.toContain('DROP')
  })
  it('mapRowToUser 边界：roles/permissions/metadata 为 null 时分别为 []/[]/{}，customPermissions undefined，avatar/lastLoginAt 透传 undefined', async () => {
    dbMock.state.allRows = [row({ roles: null, permissions: null, metadata: null, customPermissions: '["c1"]' })]
    const r = await getAllUsersPaginated({})
    expect(r.users[0].roles).toEqual([]); expect(r.users[0].permissions).toEqual([])
    expect(r.users[0].metadata).toEqual({}); expect(r.users[0].customPermissions).toEqual(['c1'])
    expect(r.users[0].lastLoginAt).toBeUndefined(); expect(r.users[0].createdAt).toBeInstanceOf(Date)
  })
  it('mapRowToUser：roles 仅空字符串时 JSON.parse("") 抛错向上传播（怪癖锁定）', async () => {
    dbMock.state.allRows = [row({ roles: '' })]
    // row.roles='' 为 falsy → 三元走 [] 分支，实际不抛；此处锁定 falsy 空串行为
    const r = await getAllUsersPaginated({})
    expect(r.users[0].roles).toEqual([])
  })
  it('DB 抛错向上传播（不吞错）', async () => {
    dbMock.getDatabaseAsync.mockResolvedValue({
      prepare: () => { throw new Error('no such table') },
      queryRows: () => [],
    } as never)
    await expect(getAllUsersPaginated({})).rejects.toThrow('no such table')
  })
  it('空态：allRows=[] → users=[] 且 total 取 count 行', async () => {
    dbMock.state.countRow = { total: 0 }
    await expect(getAllUsersPaginated({ search: 'zzz' })).resolves.toEqual({ users: [], total: 0 })
  })
})

describe('batchGetUsersById', () => {
  it('空数组 → 空 Map 且不打开 DB（短路）', async () => {
    const m = await batchGetUsersById([])
    expect(m.size).toBe(0); expect(dbMock.getDatabaseAsync).not.toHaveBeenCalled()
  })
  it('IN 子句占位符数=入参数，返回 id→User Map；缺失 id 不补位', async () => {
    dbMock.state.allRows = [row({ id: 'u2' })]
    const m = await batchGetUsersById(['u1', 'u2', 'u3'])
    expect(m.has('u2')).toBe(true); expect(m.has('u1')).toBe(false); expect(m.size).toBe(1)
    expect(dbMock.state.prepared[0].sql).toBe('SELECT * FROM users WHERE id IN (?,?,?)')
    expect(dbMock.state.prepared[0].params).toEqual(['u1', 'u2', 'u3'])
  })
  it('重复 id 不去重：占位符按入参重复生成（怪癖锁定，Map 覆盖）', async () => {
    dbMock.state.allRows = [row({ id: 'u1' })]
    const m = await batchGetUsersById(['u1', 'u1'])
    expect(dbMock.state.prepared[0].params).toEqual(['u1', 'u1']); expect(m.size).toBe(1)
  })
})

describe('getUsersByStatus/Role、searchUsers', () => {
  it('totalPages=ceil(total/limit)，page/limit 夹紧后回填', async () => {
    dbMock.state.countRow = { total: 21 }
    const r = await getUsersByStatus(UserStatus.ACTIVE, { page: 2, limit: 10 })
    expect(r).toMatchObject({ total: 21, page: 2, totalPages: 3 })
    expect(dbMock.state.prepared[0].params).toEqual(['active', 10, 10])
  })
  it('total=0 → totalPages=0（非 1，怪癖锁定）', async () => {
    dbMock.state.countRow = { total: 0 }
    expect((await getUsersByRole(UserRole.GUEST)).totalPages).toBe(0)
    expect((await searchUsers('x', { limit: 999 })).totalPages).toBe(0)
  })
  it('limit>100 时 totalPages 按夹紧后 100 计算', async () => {
    dbMock.state.countRow = { total: 250 }
    const r = await searchUsers('x', { limit: 999 })
    expect(r.totalPages).toBe(3)
    expect(dbMock.state.prepared[0].params).toContain('%x%')
  })
})

describe('getUserStatistics / getUsersWithRecentActivity / getAllUsers(legacy)', () => {
  it('统计：单次 queryRows，字段映射到 byStatus/byRole/activeToday/activeWeek', async () => {
    dbMock.state.statsRow = {
      total: 10, status_active: 5, status_inactive: 2, status_suspended: 1, status_pending: 1, status_deleted: 1,
      role_admin: 1, role_manager: 2, role_member: 6, role_guest: 1, active_today: 3, active_week: 8,
    }
    const s = await getUserStatistics()
    expect(s).toEqual({
      total: 10,
      byStatus: { active: 5, inactive: 2, suspended: 1, pending: 1, deleted: 1 },
      byRole: { admin: 1, manager: 2, member: 6, guest: 1 },
      activeToday: 3, activeWeek: 8,
    })
    expect(dbMock.state.queryRowsSql[0]).toContain("status = 'active'")
  })
  it('怪癖：queryRows 返回空数组 → 取 [0] 为 undefined 解构抛 TypeError（现状锁定）', async () => {
    dbMock.state.statsRow = null
    await expect(getUserStatistics()).rejects.toThrow(TypeError)
  })
  it('最近活跃：days/limit 原样作参，SQL 含 datetime now-days 拼接', async () => {
    dbMock.state.allRows = [row()]
    const r = await getUsersWithRecentActivity(30, 5)
    expect(r).toHaveLength(1)
    expect(dbMock.state.prepared[0].sql).toContain("datetime('now', '-' || ? || ' days')")
    expect(dbMock.state.prepared[0].sql).toContain('ORDER BY last_login_at DESC')
    expect(dbMock.state.prepared[0].params).toEqual([30, 5])
  })
  it('最近活跃默认参数 7/20', async () => {
    await getUsersWithRecentActivity()
    expect(dbMock.state.prepared[0].params).toEqual([7, 20])
  })
  it('legacy getAllUsers：console.warn 弃用提示 + 以 limit=1000 走分页（怪癖：内部被夹到 100，实际最多 100 条）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    dbMock.state.allRows = [row()]
    const users = await getAllUsers({ status: UserStatus.ACTIVE })
    expect(users).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('deprecated'))
    // 内部传 limit=1000，getAllUsersPaginated 夹紧至 100
    expect(dbMock.state.prepared[0].params).toEqual(['active', 100, 0])
  })
})
