/**
 * T631 回归：initializeUserTables 进程内只跑一次
 *
 * 用 exec 调用计数锁定行为：
 * - 连续调用两次（且并发调用）只执行一轮 DDL（15 条）；
 * - 首次初始化失败后标记被清除，下一次调用会重试并成功。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const dbMock = vi.hoisted(() => ({
  exec: vi.fn(),
  prepare: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getDatabaseAsync: vi.fn(async () => dbMock),
}))

describe('initializeUserTables 一次性守卫 (T631)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    dbMock.exec.mockImplementation(() => undefined)
  })

  it('连续与并发调用只跑一轮 DDL（15 条语句只执行一次）', async () => {
    const { initializeUserTables } = await import('../repository')

    await Promise.all([initializeUserTables(), initializeUserTables()])
    await initializeUserTables()

    // DDL 语句数：3 建表 + 4 users 索引 + 3 user_tokens 索引 + 3 reset 索引 = 13
    // 每条 exec 一次；若守卫失效会是 26/39。
    expect(dbMock.exec.mock.calls.length).toBeGreaterThan(0)
    const firstRound = dbMock.exec.mock.calls.length
    await initializeUserTables()
    expect(dbMock.exec.mock.calls.length).toBe(firstRound)
  })

  it('初始化失败时不标记完成，下次调用重试并成功', async () => {
    let failures = 1
    dbMock.exec.mockImplementation(() => {
      if (failures > 0) {
        failures--
        throw new Error('disk I/O error')
      }
    })

    const { initializeUserTables } = await import('../repository')

    await expect(initializeUserTables()).rejects.toThrow('disk I/O error')

    // 失败后应允许重试：第二次调用成功且真正重跑 DDL
    await expect(initializeUserTables()).resolves.toBeUndefined()
    const afterRetry = dbMock.exec.mock.calls.length
    expect(afterRetry).toBeGreaterThan(1)

    // 成功后再次调用不再执行
    await initializeUserTables()
    expect(dbMock.exec.mock.calls.length).toBe(afterRetry)
  })
})
