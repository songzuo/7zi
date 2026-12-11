/**
 * T631 回归：ensureTasksTable 进程内只跑一次
 *
 * 通过 GET handler 两次调用 + exec 计数锁定：
 * - 第二次 GET 不再重复执行建表/索引 DDL；
 * - 与既有 route.test.ts 同口径 mock（真实 withAuth → handler 直达）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockDb = vi.hoisted(() => ({
  exec: vi.fn(),
  prepare: vi.fn().mockReturnValue({
    run: vi.fn(),
    get: vi.fn().mockReturnValue({ count: 0 }),
    all: vi.fn().mockReturnValue([]),
  }),
}))

vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(() => mockDb),
}))

vi.mock('@/lib/logger', async (importOriginal) => {
  const actual = await (importOriginal() as Promise<any>)
  return {
    ...actual,
    default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  }
})

vi.mock('@/lib/errors', async (importOriginal) => {
  const actual = await (importOriginal() as Promise<any>)
  return { ...actual, createAppError: vi.fn(), formatErrorMessage: vi.fn((e: any) => e?.message || 'Unknown error') }
})

vi.mock('@/middleware/auth', () => ({
  withAuth: vi.fn((request: any, handler: any) => handler(request, 'user-123')),
}))

describe('ensureTasksTable 一次性守卫 (T631)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockDb.exec.mockImplementation(() => undefined)
    mockDb.prepare.mockReturnValue({
      run: vi.fn(),
      get: vi.fn().mockReturnValue({ count: 0 }),
      all: vi.fn().mockReturnValue([]),
    })
  })

  it('两次 GET 只执行一轮建表 DDL（exec 次数在第二次后不再增加）', async () => {
    const { GET } = await import('../route')

    const req1 = new NextRequest('http://localhost/api/tasks')
    const res1 = await GET(req1)
    expect(res1).toBeDefined()

    const afterFirst = mockDb.exec.mock.calls.length
    expect(afterFirst).toBeGreaterThan(0)

    const req2 = new NextRequest('http://localhost/api/tasks')
    const res2 = await GET(req2)
    expect(res2).toBeDefined()

    // 第二次 GET 不应再执行任何建表 DDL
    expect(mockDb.exec.mock.calls.length).toBe(afterFirst)
  })
})
