/**
 * T640 回归：两处残留上限收口
 * 1. permissions/repository.ts getAllPermissions()：可选 {limit, offset}、
 *    默认/上限 1000、NaN 回落默认（与同文件四函数 T633 口径一致）
 * 2. export/utils/filter-parser.ts paginate()：pageSize 上限 100000 → 1000、
 *    NaN/Infinity/page 非有限值守卫
 *
 * '@/lib/db' 由 tests/setup.ts 引入 src/test/vi-mocks.ts 全局 mock
 * （共享内存假库，支持参数化 LIMIT/OFFSET），此处不重复声明。
 */
import { describe, it, expect, beforeEach } from 'vitest'

import {
  getAllPermissions,
  initializeRbacTables,
  LIST_DEFAULT_LIMIT,
  LIST_MAX_LIMIT,
} from '@/lib/permissions/repository'
import { FilterParser } from '@/lib/export/utils/filter-parser'

describe('T640 getAllPermissions pagination cap', () => {
  beforeEach(async () => {
    await initializeRbacTables()
    // 数据灌入（须放 beforeEach，不能放 beforeAll）：
    // src/test/vi-mocks.ts 的全局 beforeEach 在每个用例前 clearAllTables 并只补回
    // roles 种子（seedRbacRoles），role_permissions 被清为 []；全局 hook 先注册，
    // 本地 beforeEach 后执行，正好在清表之后补行（探针已实测锁定此机制）。
    // 假库 executeAll 不实现通用 ORDER BY，按升序直插，被测查询仍走真实
    // repository SQL（DISTINCT + 参数化 LIMIT/OFFSET）。
    const { insertTestRow } = await import('@/test/vi-mocks')
    const permissions = [
      'system:manage',
      'task:create',
      'task:read',
      'user:create',
      'user:read',
    ]
    permissions.forEach((permission, i) => {
      insertTestRow('role_permissions', {
        id: `rp_t640_${i}`,
        role: 'admin',
        permission,
        created_at: '2026-01-01T00:00:00.000Z',
        created_by: 't640-test',
      })
    })
  })

  it('默认调用：返回去重排序后的权限枚举（量级 < 默认上限，行为与改前一致）', async () => {
    const permissions = await getAllPermissions()
    expect(permissions.length).toBeGreaterThan(0)
    expect(permissions.length).toBeLessThanOrEqual(LIST_DEFAULT_LIMIT)
    expect(permissions).toEqual([...permissions].sort())
    expect(new Set(permissions).size).toBe(permissions.length)
  })

  it('显式 limit=2 只返回 2 条，且与默认结果的前两项一致（上限内可达）', async () => {
    const all = await getAllPermissions()
    const two = await getAllPermissions({ limit: 2 })
    expect(two).toHaveLength(2)
    expect(two).toEqual(all.slice(0, 2))
  })

  it('显式 offset 可翻页读到默认结果后续项', async () => {
    const all = await getAllPermissions()
    if (all.length < 3) {
      // 种子权限不足 3 条时翻页断言无意义，跳过（假库种子量由 vi-mocks 决定）
      expect(all.length).toBeGreaterThan(0)
      return
    }
    const secondPage = await getAllPermissions({ limit: 2, offset: 2 })
    expect(secondPage).toEqual(all.slice(2, 4))
  })

  it('显式 limit 超上限截断到上限且不报错', async () => {
    const permissions = await getAllPermissions({ limit: 999999 })
    expect(permissions.length).toBeLessThanOrEqual(LIST_MAX_LIMIT)
  })

  it('limit 为 NaN 时回落默认上限（与合法默认结果等价）', async () => {
    const fallback = await getAllPermissions({ limit: NaN })
    const all = await getAllPermissions()
    expect(fallback).toEqual(all)
    expect(fallback.length).toBeLessThanOrEqual(LIST_DEFAULT_LIMIT)
  })

  it('offset 为 Infinity 时回落 0（与默认结果等价）', async () => {
    const fallback = await getAllPermissions({ offset: Infinity })
    const all = await getAllPermissions()
    expect(fallback).toEqual(all)
  })
})

describe('T640 FilterParser.paginate pageSize cap', () => {
  const parser = new FilterParser()
  const rows = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1 }))

  it('pageSize 超上限时截断到 1000（原口径 100000）', () => {
    const res = parser.paginate(rows, { page: 1, pageSize: 100000 })
    expect(res.pageSize).toBe(1000)
    expect(res.data).toHaveLength(1000)
    expect(res.totalPages).toBe(2)
  })

  it('显式 pageSize 在上限内可达（1000 边界值）', () => {
    const res = parser.paginate(rows, { page: 2, pageSize: 1000 })
    expect(res.pageSize).toBe(1000)
    expect(res.data).toHaveLength(500)
    expect(res.data[0].id).toBe(1001)
  })

  it('pageSize 为 NaN 时回落默认 20 且数据切片一致', () => {
    const res = parser.paginate(rows, { page: 1, pageSize: NaN })
    expect(res.pageSize).toBe(20)
    expect(res.data).toHaveLength(20)
  })

  it('pageSize 为 Infinity 时回落默认 20', () => {
    const res = parser.paginate(rows, { page: 1, pageSize: Infinity })
    expect(res.pageSize).toBe(20)
    expect(res.data).toHaveLength(20)
  })

  it('page 为 NaN/Infinity 时回落第 1 页', () => {
    expect(parser.paginate(rows, { page: NaN, pageSize: 5 }).page).toBe(1)
    expect(parser.paginate(rows, { page: Infinity, pageSize: 5 }).page).toBe(1)
  })

  it('既有行为不变：pageSize=0 规范为 1、page<1 规范为 1', () => {
    expect(parser.paginate(rows, { page: 1, pageSize: 0 }).pageSize).toBe(1)
    const res = parser.paginate(rows, { page: 0, pageSize: 2 })
    expect(res.page).toBe(1)
    expect(res.data.map(r => r.id)).toEqual([1, 2])
  })
})
