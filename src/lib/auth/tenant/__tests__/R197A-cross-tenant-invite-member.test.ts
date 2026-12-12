/**
 * @fileoverview R197-A — cross-tenant.ts inviteToTenant 成员校验直测
 *
 * 旧实现用 inviterContext.userId（邀请者本人）查 tenant_members 判断成员资格：
 * 由于上文 inviterInTarget 已确认邀请者是目标租户成员，该查询恒命中 →
 * 所有跨租户邀请必然失败。修复后按 request.email 查被邀请用户再判断成员资格。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  dbGet: vi.fn(),
  dbExec: vi.fn(),
  getTenant: vi.fn(),
  getTenantContext: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  db: {
    get: h.dbGet,
    exec: h.dbExec,
    queryRows: vi.fn().mockResolvedValue([]),
    query: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    getTenant: h.getTenant,
    getTenantContext: h.getTenantContext,
    addMember: vi.fn(),
    removeMember: vi.fn(),
    listUserTenants: vi.fn().mockResolvedValue([]),
  },
}))

import { crossTenantAccessControl } from '../cross-tenant'

const ADMIN = {
  userId: 'admin-1',
  email: 'admin@example.com',
  role: 'owner',
  roles: [],
  permissions: [],
  customPermissions: [],
  tenantId: 'tenant-src',
  tenantSlug: 'src',
  tenantPlan: 'professional',
  tenantStatus: 'active',
  tenantRole: 'owner',
  isOwner: true,
  isAdmin: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getTenant.mockResolvedValue({ id: 'tenant-dst', name: '目标租户', status: 'active' })
  h.getTenantContext.mockResolvedValue({ userId: 'admin-1', tenantId: 'tenant-dst' })
  h.dbExec.mockResolvedValue(undefined)
})

describe('R197A: inviteToTenant 成员校验对象', () => {
  it('被邀请人已在 users 表但非目标租户成员 → 邀请成功', async () => {
    h.dbGet.mockImplementation((sql: string) => {
      if (sql.includes('FROM users')) return Promise.resolve({ id: 'invitee-1' })
      if (sql.includes('FROM tenant_members')) return Promise.resolve(null)
      return Promise.resolve(null)
    })

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, {
      targetTenantId: 'tenant-dst',
      email: 'invitee@example.com',
      role: 'member',
    })

    expect(res.success).toBe(true)
    expect(h.dbExec).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO tenant_invites'),
      expect.anything()
    )
  })

  it('被邀请人已是目标租户成员 → 拒绝邀请', async () => {
    h.dbGet.mockImplementation((sql: string) => {
      if (sql.includes('FROM users')) return Promise.resolve({ id: 'invitee-1' })
      if (sql.includes('FROM tenant_members')) return Promise.resolve({ id: 'member-1' })
      return Promise.resolve(null)
    })

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, {
      targetTenantId: 'tenant-dst',
      email: 'invitee@example.com',
      role: 'member',
    })

    expect(res).toMatchObject({ success: false, error: 'User is already a member of this tenant' })
    expect(h.dbExec).not.toHaveBeenCalled()
  })
})
