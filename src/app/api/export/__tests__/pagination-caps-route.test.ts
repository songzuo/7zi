/**
 * @fileoverview T638 导出同步路由分页参数边界测试（GET /api/export/sync）
 * @description 路由层对 page/pageSize 的清洗（>0 才透传）+ 仓储层上限（默认 100 / 上限 1000）
 *              的端到端行为：缺省受默认上限约束、显式 pageSize 超上限被截断、
 *              非法参数（0 / 负数 / 非数字）落回缺省语义，均不报错不降级。
 *              用真实 better-sqlite3 内存库驱动 SQL，数 CSV 行数断言。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { getDatabase } from '@/lib/db'
import { GET } from '../sync/route'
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

function makeCsvRequest(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/export/sync?format=csv&filename=tasks&${query}`)
}

async function csvRowCount(response: Response): Promise<number> {
  const text = await response.text()
  const lines = text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .filter(line => line.length > 0)
  return lines.length - 1 // 减表头
}

describe('T638 GET /api/export/sync 分页上限（路由层）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const rows = Array.from({ length: 1050 }, (_, i) => ({
      id: `task-${String(i + 1).padStart(4, '0')}`,
      title: `任务 ${i + 1}`,
      created_by: 'user-1',
    }))
    const created = createTaskDatabase(rows)
    vi.mocked(getDatabase).mockReturnValue(created.connection)
  })

  it('无 page/pageSize：受默认上限 100 约束（不再全量 1050 行）', async () => {
    const response = await GET(makeCsvRequest(''))
    expect(response.status).toBe(200)
    expect(await csvRowCount(response)).toBe(100)
  })

  it('pageSize=100000（旧口径上限）被截断到上限 1000', async () => {
    const response = await GET(makeCsvRequest('page=1&pageSize=100000'))
    expect(response.status).toBe(200)
    expect(await csvRowCount(response)).toBe(1000)
  })

  it('pageSize=1000 取满上限；page=2 读到余下 50 行', async () => {
    const first = await GET(makeCsvRequest('page=1&pageSize=1000'))
    expect(await csvRowCount(first)).toBe(1000)
    const second = await GET(makeCsvRequest('page=2&pageSize=1000'))
    expect(await csvRowCount(second)).toBe(50)
  })

  it('page/pageSize 为 0 或负数时落回缺省语义（第 1 页默认 100 行）', async () => {
    const zero = await GET(makeCsvRequest('page=0&pageSize=0'))
    expect(zero.status).toBe(200)
    expect(await csvRowCount(zero)).toBe(100)
    const neg = await GET(makeCsvRequest('page=-3&pageSize=-5'))
    expect(neg.status).toBe(200)
    expect(await csvRowCount(neg)).toBe(100)
  })

  it('page/pageSize 为非数字字符串时落回缺省语义且不报错', async () => {
    const response = await GET(makeCsvRequest('page=abc&pageSize=xyz'))
    expect(response.status).toBe(200)
    expect(await csvRowCount(response)).toBe(100)
  })

  it('越界页返回仅表头的空导出（200，不报错）', async () => {
    const response = await GET(makeCsvRequest('page=99999&pageSize=100'))
    expect(response.status).toBe(200)
    expect(await csvRowCount(response)).toBe(0)
  })
})
