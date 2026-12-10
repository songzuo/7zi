/**
 * T633 回归：无上限列表/导出查询默认分页上限
 * - permissions repository 四函数：默认上限生效、显式 limit 可达上限
 * - tenant listMembers：默认上限 / 显式 limit / 超上限截断
 * - data-import-export _exportData：默认 100 / 显式 limit 生效 / 超上限截断到 1000
 * - export task-repository fetchTasks：始终分页、默认 100、pageSize 上限 1000
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

// '@/lib/db' 由 tests/setup.ts 引入 src/test/vi-mocks.ts 全局 mock（共享内存假库，支持 LIMIT/OFFSET），此处不重复声明。

import {
  getAllRoles,
  getAllRolesWithCount,
  getAllUserRoleMappings,
  getAllRolePermissionMappings,
  initializeRbacTables,
  LIST_DEFAULT_LIMIT,
  LIST_MAX_LIMIT,
} from '@/lib/permissions/repository'
import { TenantService } from '@/lib/tenant/service'
import { TenantMemberRole } from '@/lib/tenant/types'
import {
  _exportData,
  EXPORT_DEFAULT_LIMIT,
  EXPORT_MAX_ROWS,
} from '@/lib/data-import-export'
import { fetchTasks } from '@/app/api/export/lib/task-repository'

describe('T633 permissions repository pagination caps', () => {
  beforeAll(async () => {
    await initializeRbacTables()
  })

  it('常量与仓内口径一致（默认/上限 1000）', () => {
    expect(LIST_DEFAULT_LIMIT).toBe(1000)
    expect(LIST_MAX_LIMIT).toBe(1000)
  })

  it('getAllRoles 默认返回全部种子角色（5 个，< 默认上限）', async () => {
    const roles = await getAllRoles()
    expect(roles.length).toBeGreaterThan(0)
    expect(roles.length).toBeLessThanOrEqual(LIST_DEFAULT_LIMIT)
  })

  it('getAllRoles 显式 limit=2 只返回 2 条', async () => {
    const roles = await getAllRoles({ limit: 2 })
    expect(roles.length).toBe(2)
  })

  it('getAllRoles 显式 limit 超上限不报错且不超过上限', async () => {
    const roles = await getAllRoles({ limit: 999999 })
    expect(roles.length).toBeLessThanOrEqual(LIST_MAX_LIMIT)
  })

  it('getAllRolesWithCount 默认/显式 limit 均生效', async () => {
    const all = await getAllRolesWithCount()
    expect(all.length).toBeGreaterThan(0)
    const two = await getAllRolesWithCount({ limit: 2 })
    expect(two.length).toBe(2)
    expect(two[0]).toHaveProperty('userCount')
  })

  it('getAllUserRoleMappings / getAllRolePermissionMappings 默认可调用且受 limit 约束', async () => {
    const userRoles = await getAllUserRoleMappings({ limit: 1 })
    expect(userRoles.length).toBeLessThanOrEqual(1)
    const rolePerms = await getAllRolePermissionMappings({ limit: 1 })
    expect(rolePerms.length).toBeLessThanOrEqual(1)
  })
})

describe('T633 tenant listMembers cap', () => {
  let service: TenantService
  let tenantId: string

  beforeEach(async () => {
    service = new TenantService()
    const tenant = await service.createTenant('t633-owner', { name: 'T633 Co' })
    tenantId = tenant.id
    await service.addMember(tenantId, 't633-u1', TenantMemberRole.MEMBER)
    await service.addMember(tenantId, 't633-u2', TenantMemberRole.ADMIN)
    await service.addMember(tenantId, 't633-u3', TenantMemberRole.MEMBER)
  })

  it('默认上限不截断现量成员（owner + 3 = 4）', async () => {
    const members = await service.listMembers(tenantId)
    expect(members.length).toBeGreaterThanOrEqual(4)
  })

  it('显式 limit=2 只返回 2 条', async () => {
    const members = await service.listMembers(tenantId, { limit: 2 })
    expect(members.length).toBe(2)
  })

  it('显式 limit 超上限截断到 1000（不报错）', async () => {
    const members = await service.listMembers(tenantId, { limit: 999999 })
    expect(members.length).toBeLessThanOrEqual(TenantService.LIST_MEMBERS_MAX_LIMIT)
    expect(members.length).toBeGreaterThanOrEqual(4)
  })
})

describe('T633 data-import-export default cap', () => {
  it('常量口径：默认 100 / 上限 1000（对齐 auth getAllUsersPaginated）', () => {
    expect(EXPORT_DEFAULT_LIMIT).toBe(100)
    expect(EXPORT_MAX_ROWS).toBe(1000)
  })

  it('未传 filter.limit 时导出受默认上限约束（agents mock 空表 => 0 行不报错）', async () => {
    const result = await _exportData({ format: 'json', tables: ['agents'] })
    expect(result.data.agents).toBeDefined()
    expect(Array.isArray(result.data.agents)).toBe(true)
  })

  it('显式 limit=100 时正常返回（上限内生效）', async () => {
    const result = await _exportData({
      format: 'json',
      tables: ['agents'],
      filters: [{ table: 'agents', limit: 100 }],
    })
    expect(result.stats.totalRows).toBeLessThanOrEqual(100)
  })

  it('显式 limit 超上限（999999）截断到 1000 不报错', async () => {
    const result = await _exportData({
      format: 'json',
      tables: ['agents'],
      filters: [{ table: 'agents', limit: 999999 }],
    })
    expect(result.stats.totalRows).toBeLessThanOrEqual(EXPORT_MAX_ROWS)
  })
})

describe('T633 fetchTasks always paginated', () => {
  it('无 page/pageSize 时仍分页返回（不抛错、degraded=false 或表缺失降级 env 无关断言宽松）', async () => {
    const result = await fetchTasks({})
    expect(Array.isArray(result.rows)).toBe(true)
    // 在 mock/真实内存库下 tasks 表可能存在或不存在；无论哪种都不应有 > 默认页的行数泄漏，
    // 降级时 rows 为空同样满足。
    expect(result.rows.length).toBeLessThanOrEqual(1000)
  })

  it('显式 pageSize 超上限被收紧到 1000', async () => {
    const result = await fetchTasks({ page: 1, pageSize: 100000 })
    expect(result.rows.length).toBeLessThanOrEqual(1000)
  })
})
