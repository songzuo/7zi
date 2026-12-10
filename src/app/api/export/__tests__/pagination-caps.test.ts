/**
 * @fileoverview T638 导出仓储分页上限边界测试
 * @description 用真实 better-sqlite3 内存库驱动 fetchTasks 的 SQL，
 *              验证 T633 引入的分页上限（默认 100 / 上限 1000）在边界值下的行为：
 *              - 缺省请求始终分页（LIMIT 100）；
 *              - pageSize=1000 取满上限、1001 与旧口径 100000 都被截断到 1000；
 *              - pageSize <= 0 / 非有限 / 小数 都被规整到合法区间；
 *              - page <= 0 / 非有限回落到第一页；
 *              - 第 2 页确实读到下一页数据（OFFSET 生效）。
 *              行数断言之外还回读 SQL 绑定的 LIMIT/OFFSET 参数，避免行数不足时假过。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatabaseConnection } from '@/lib/db'
import { getDatabase } from '@/lib/db'
import {
  fetchTasks,
  FETCH_TASKS_DEFAULT_PAGE_SIZE,
  FETCH_TASKS_MAX_PAGE_SIZE,
} from '../lib/task-repository'
import { createTaskDatabase, TaskSeedRow } from './helpers/fake-task-db'

vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(),
  getDatabaseAsync: vi.fn(),
  db: {},
}))

const SORT_BY_ID = [{ field: 'id', order: 'asc' as const }]

function makeRows(count: number): TaskSeedRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `task-${String(i + 1).padStart(4, '0')}`,
    title: `任务 ${i + 1}`,
    created_by: 'user-1',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  }))
}

describe('T638 fetchTasks 分页上限边界', () => {
  let connection: DatabaseConnection
  let seenParams: unknown[][]

  beforeEach(() => {
    vi.clearAllMocks()
    seenParams = []
    const created = createTaskDatabase(makeRows(1050))
    connection = created.connection
    // 包装 prepare，记录每次绑定的 [LIMIT, OFFSET] 参数
    const originalPrepare = connection.prepare.bind(connection)
    connection.prepare = (sql: string) => {
      const stmt = originalPrepare(sql)
      return {
        ...stmt,
        all: (...params: unknown[]) => {
          seenParams.push(params)
          return stmt.all(...params)
        },
      }
    }
    vi.mocked(getDatabase).mockReturnValue(connection)
  })

  it('常量口径：默认 100 / 上限 1000', () => {
    expect(FETCH_TASKS_DEFAULT_PAGE_SIZE).toBe(100)
    expect(FETCH_TASKS_MAX_PAGE_SIZE).toBe(1000)
  })

  it('缺省请求（无 page/pageSize）始终分页：返回 100 行且 LIMIT 绑定为 100', async () => {
    const result = await fetchTasks({ sort: SORT_BY_ID })
    expect(result.degraded).toBe(false)
    expect(result.rows).toHaveLength(100)
    expect(seenParams[seenParams.length - 1]).toEqual(
      expect.arrayContaining([FETCH_TASKS_DEFAULT_PAGE_SIZE, 0])
    )
  })

  it('pageSize=1000（上限值本身）取满 1000 行', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 1000, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(1000)
    expect(seenParams[seenParams.length - 1]).toEqual(expect.arrayContaining([1000, 0]))
  })

  it('pageSize=1001（刚超上限）被截断到 1000', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 1001, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(1000)
  })

  it('pageSize=100000（旧口径上限）被截断到 1000，不再全量读回', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 100000, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(1000)
    expect(seenParams[seenParams.length - 1]).toEqual(expect.arrayContaining([1000, 0]))
  })

  it('pageSize=1 是合法边界：只返回 1 行', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 1, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(1)
  })

  it('pageSize=0 / 负数被规整到至少 1 行', async () => {
    expect((await fetchTasks({ page: 1, pageSize: 0, sort: SORT_BY_ID })).rows).toHaveLength(1)
    expect((await fetchTasks({ page: 1, pageSize: -5, sort: SORT_BY_ID })).rows).toHaveLength(1)
  })

  it('pageSize=NaN / Infinity 回落默认 100', async () => {
    const nan = await fetchTasks({ page: 1, pageSize: Number.NaN, sort: SORT_BY_ID })
    expect(nan.rows).toHaveLength(100)
    const inf = await fetchTasks({ page: 1, pageSize: Number.POSITIVE_INFINITY, sort: SORT_BY_ID })
    expect(inf.rows).toHaveLength(100)
  })

  it('pageSize 小数被向下取整（2.9 → 2 行）', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 2.9, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(2)
  })

  it('只传 pageSize 不传 page：第 1 页，OFFSET=0', async () => {
    const result = await fetchTasks({ pageSize: 5, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(5)
    expect(seenParams[seenParams.length - 1]).toEqual(expect.arrayContaining([5, 0]))
  })

  it('只传 page 不传 pageSize：默认页大小 100，读第 2 页', async () => {
    const result = await fetchTasks({ page: 2, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(100)
    expect(result.rows[0].id).toBe('task-0101')
    expect(seenParams[seenParams.length - 1]).toEqual(expect.arrayContaining([100, 100]))
  })

  it('page 第 2 页读到第 101.. 行（OFFSET 生效且不与第 1 页重叠）', async () => {
    const page2 = await fetchTasks({ page: 2, pageSize: 100, sort: SORT_BY_ID })
    expect(page2.rows).toHaveLength(100)
    expect(page2.rows[0].id).toBe('task-0101')
    expect(page2.rows[99].id).toBe('task-0200')
  })

  it('最后一页不足整页时返回余下行数（1050 行取第 11 页 @100 → 50 行）', async () => {
    const result = await fetchTasks({ page: 11, pageSize: 100, sort: SORT_BY_ID })
    expect(result.rows).toHaveLength(50)
    expect(result.rows[0].id).toBe('task-1001')
  })

  it('越界页（远超总页数）返回空数组且不降级', async () => {
    const result = await fetchTasks({ page: 9999, pageSize: 100, sort: SORT_BY_ID })
    expect(result.degraded).toBe(false)
    expect(result.rows).toHaveLength(0)
  })

  it('page <= 0 回落到第 1 页', async () => {
    const zero = await fetchTasks({ page: 0, pageSize: 3, sort: SORT_BY_ID })
    expect(zero.rows).toHaveLength(3)
    expect(zero.rows[0].id).toBe('task-0001')
    const neg = await fetchTasks({ page: -2, pageSize: 3, sort: SORT_BY_ID })
    expect(neg.rows[0].id).toBe('task-0001')
  })

  it('page=NaN / Infinity 回落到第 1 页且不降级（不把 NaN 传给 OFFSET）', async () => {
    const nan = await fetchTasks({ page: Number.NaN, pageSize: 3, sort: SORT_BY_ID })
    expect(nan.degraded).toBe(false)
    expect(nan.rows).toHaveLength(3)
    expect(nan.rows[0].id).toBe('task-0001')
    const inf = await fetchTasks({ page: Number.POSITIVE_INFINITY, pageSize: 3, sort: SORT_BY_ID })
    expect(inf.degraded).toBe(false)
    expect(inf.rows[0].id).toBe('task-0001')
  })
})
