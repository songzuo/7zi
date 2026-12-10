/**
 * @fileoverview T646 sync/async 导出路由分页上限配置回归测试
 * @description 验证 T646 收口后两条路由的 ExportService 配置口径：
 *              - sync：GET pageSize=100000（旧口径）仍被仓储层截断到 1000（端到端行数）；
 *              - async：POST pageSize=100000 时提交行数受 1000 上限约束、合法小
 *                pageSize 原样生效、缺省受仓储默认 100 约束；
 *              - 两处路由构造的 maxPageSize 均引用 FETCH_TASKS_MAX_PAGE_SIZE
 *                （以源码不再出现 `maxPageSize: 100000` 魔数断言，防回归漂移；
 *                运行时行为上限由仓储层 FETCH_TASKS_MAX_PAGE_SIZE 决定，
 *                路由配置与之同值时口径才一致）。
 *              用真实 better-sqlite3 内存库驱动 SQL，不 mock 路由/仓储。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { getDatabase } from '@/lib/db'
import { GET as syncGET } from '../sync/route'
import { POST as asyncPOST } from '../async/route'
import { FETCH_TASKS_MAX_PAGE_SIZE } from '../lib/task-repository'
import { createTaskDatabase } from './helpers/fake-task-db'

vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(),
  getDatabaseAsync: vi.fn(),
  db: {},
}))

vi.mock('@/middleware/auth.middleware', () => ({
  authMiddleware: vi.fn(async () =>
    NextResponse.json({ userId: 'user-1', email: 'a@b.c' }, { status: 200 })
  ),
}))

function seedDatabase(count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `task-${String(i + 1).padStart(4, '0')}`,
    title: `任务 ${i + 1}`,
    created_by: 'user-1',
  }))
  const created = createTaskDatabase(rows)
  vi.mocked(getDatabase).mockReturnValue(created.connection)
}

async function csvRowCount(response: Response): Promise<number> {
  const text = await response.text()
  const lines = text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .filter(line => line.length > 0)
  return lines.length - 1 // 减表头
}

function asyncPostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/export/async', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

describe('T646 sync/async 路由分页上限', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedDatabase(1050)
  })

  it('sync GET：pageSize=100000（旧口径）被截断到上限 1000', async () => {
    const response = await syncGET(
      new NextRequest('http://localhost/api/export/sync?format=csv&filename=tasks&page=1&pageSize=100000')
    )
    expect(response.status).toBe(200)
    expect(await csvRowCount(response)).toBe(1000)
  })

  it('async POST：pageSize=100000（旧口径）被截断，提交行数 = 1000', async () => {
    const response = await asyncPOST(
      asyncPostRequest({ format: 'csv', filename: 'tasks', page: 1, pageSize: 100000 })
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.success).toBe(true)
    expect(body.rowCount).toBe(1000)
  })

  it('async POST：合法小 pageSize 原样生效（pageSize=3 → 3 行）', async () => {
    const response = await asyncPOST(
      asyncPostRequest({ format: 'csv', filename: 'tasks', page: 1, pageSize: 3 })
    )
    const body = await response.json()
    expect(body.rowCount).toBe(3)
  })

  it('async POST：缺省分页受仓储默认 100 约束（不全量 1050）', async () => {
    const response = await asyncPOST(
      asyncPostRequest({ format: 'csv', filename: 'tasks' })
    )
    const body = await response.json()
    expect(body.rowCount).toBe(100)
  })

  it('sync/async 路由源码不再出现 maxPageSize 100000 魔数，均引用 FETCH_TASKS_MAX_PAGE_SIZE', () => {
    expect(FETCH_TASKS_MAX_PAGE_SIZE).toBe(1000)
    const root = join(__dirname, '..')
    for (const rel of ['sync/route.ts', 'async/route.ts']) {
      const src = readFileSync(join(root, rel), 'utf8')
      expect(src, rel).not.toMatch(/maxPageSize:\s*100000/)
      expect(src, rel).toMatch(/maxPageSize:\s*FETCH_TASKS_MAX_PAGE_SIZE/)
    }
  })
})
