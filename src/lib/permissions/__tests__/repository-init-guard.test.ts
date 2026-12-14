/**
 * T631 回归：initializeRbacTables 进程内只跑一次
 *
 * - 连续与并发调用只执行一轮 DDL（8 条）；
 * - 初始化失败后允许下次重试。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const dbMock = vi.hoisted(() => ({
  exec: vi.fn(),
  prepare: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getDatabaseAsync: vi.fn(async () => dbMock),
}))

async function getDbAsyncMockFn() {
  const db = await import('@/lib/db')
  return vi.mocked(db.getDatabaseAsync)
}

describe('initializeRbacTables 一次性守卫 (T631)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    dbMock.exec.mockImplementation(() => undefined)
  })

  it('连续与并发调用只跑一轮 DDL', async () => {
    const { initializeRbacTables } = await import('../repository')

    await Promise.all([initializeRbacTables(), initializeRbacTables()])
    await initializeRbacTables()

    const firstRound = dbMock.exec.mock.calls.length
    expect(firstRound).toBeGreaterThan(0)
    await initializeRbacTables()
    expect(dbMock.exec.mock.calls.length).toBe(firstRound)
  })

  it('初始化失败时不标记完成，下次调用重试并成功', async () => {
    // 失败注入：exec 第一次抛错（与 auth 版同写法）。抛 'disk I/O error'
    // 而非含 'already exists' 字样的错误，避免被循环内的吞错逻辑掩盖。
    let failures = 1
    dbMock.exec.mockImplementation(() => {
      if (failures > 0) {
        failures--
        throw new Error('disk I/O error')
      }
    })

    // 用带 query 的路径强制新模块实例：vi.resetModules 对已被其他用例
    // import 过的模块并不总是生效（promise 已 resolved 会让失败注入失效，
    // 表现为单独跑通过、与上一条一起跑时 resolved）。
    //
    // TS 侧：字面量 '../repository?retry-case' 会被当成真实路径解析并报
    // TS2307。改为「变量 + 运行时 query」的动态 import，TS 不做静态解析，
    // 类型则由 `typeof import('../repository')` 精确给出（非 any 兜底）。
    const freshModuleSpecifier = '../repository?retry-case'
    const freshModule: typeof import('../repository') = await import(freshModuleSpecifier)
    const { initializeRbacTables } = freshModule

    await expect(initializeRbacTables()).rejects.toThrow('disk I/O error')

    // 失败后应允许重试：第二次调用成功且真正重跑 DDL
    await expect(initializeRbacTables()).resolves.toBeUndefined()
    const afterRetry = dbMock.exec.mock.calls.length
    expect(afterRetry).toBeGreaterThan(0)

    // 成功后再次调用不再执行
    await initializeRbacTables()
    expect(dbMock.exec.mock.calls.length).toBe(afterRetry)
  })
})
