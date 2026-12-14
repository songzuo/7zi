/**
 * @fileoverview 真实跨租户隔离逻辑固化 (T649) — src/lib/auth/tenant/cross-tenant.ts
 *
 * 端点单（src/app/api/v1/tenants/{accept,transfer}/__tests__/route.test.ts）只桩
 * `tenantAuthService`，无法证明「转移必须同时是源/目标租户成员且是管理员」、
 * 「接受邀请必须邮箱匹配且邀请未过期」。这些是本文件的职责 —— 直接打真实实现，
 * 只桩外部边界 `@/lib/db` 与 `@/lib/tenant/service`。
 *
 * 真实实现依据（src/lib/auth/tenant/cross-tenant.ts）：
 *   - acceptInvite  L149-227
 *       L155-165 查 pending 邀请（token 精确匹配）
 *       L167-172 找不到 → 'Invalid or expired invite'
 *       L174-184 过期 → 标记 expired + 'Invite has expired'
 *       L186-197 用户邮箱与邀请邮箱不匹配 → 拒绝
 *       L199-204 addMember(invite.tenant_id, userId, invite.role)
 *       L206-210 邀请状态置 accepted
 *   - transferUser  L232-325
 *       L238-246 必须同时是源租户与目标租户成员
 *       L255-260 adminContext.isAdmin 必须为 true
 *       L262-271 源/目标租户都必须存在
 *       L273-284 被转移人必须在源租户
 *       L286-297 被转移人不能在目标租户
 *       L299-307 removeMember(source) + addMember(target)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  dbGet: vi.fn(),
  dbExec: vi.fn(),
  getTenant: vi.fn(),
  getTenantContext: vi.fn(),
  addMember: vi.fn(),
  removeMember: vi.fn(),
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
    addMember: h.addMember,
    removeMember: h.removeMember,
    listUserTenants: vi.fn().mockResolvedValue([]),
  },
}))

import { crossTenantAccessControl } from '../cross-tenant'
import { TenantMemberRole, TenantPlan, TenantStatus } from '@/lib/tenant/types'
import type { TenantUserContext } from '../types'

// 真实类型里 role/tenantRole 是 TenantMemberRole 枚举、tenantPlan 是 TenantPlan 枚举、
// tenantStatus 是 TenantStatus 枚举；字面量字符串与枚举不同型，故用真实枚举值。
const ADMIN: TenantUserContext = {
  userId: 'admin-1',
  email: 'admin@example.com',
  role: TenantMemberRole.OWNER,
  roles: [],
  permissions: [],
  customPermissions: [],
  tenantId: 'tenant-src',
  tenantSlug: 'src',
  tenantPlan: TenantPlan.PROFESSIONAL,
  tenantStatus: TenantStatus.ACTIVE,
  tenantRole: TenantMemberRole.OWNER,
  isOwner: true,
  isAdmin: true,
}

const MEMBER: TenantUserContext = {
  ...ADMIN,
  tenantRole: TenantMemberRole.MEMBER,
  role: TenantMemberRole.MEMBER,
  isOwner: false,
  isAdmin: false,
}

const INVITE = {
  id: 'invite-1',
  tenant_id: 'tenant-dst',
  email: 'invitee@example.com',
  role: 'member',
  status: 'pending',
  expires_at: new Date(Date.now() + 60_000).toISOString(),
}

beforeEach(() => {
  vi.clearAllMocks()
  h.dbGet.mockResolvedValue(null)
  h.dbExec.mockResolvedValue({ changes: 1 })
  h.getTenant.mockResolvedValue({ id: 'tenant-src', status: 'active' })
  h.getTenantContext.mockResolvedValue({ userId: ADMIN.userId, tenantId: 'tenant-src' })
  h.addMember.mockResolvedValue(undefined)
  h.removeMember.mockResolvedValue(undefined)
})

describe('crossTenantAccessControl.acceptInvite — 租户隔离 (T649)', () => {
  it('拒绝：token 找不到 pending 邀请 —— 不写入任何数据', async () => {
    h.dbGet.mockResolvedValue(null)
    const res = await crossTenantAccessControl.acceptInvite('u1', 'bogus-token')
    expect(res.success).toBe(false)
    expect(res.error).toBe('Invalid or expired invite')
    expect(h.addMember).not.toHaveBeenCalled()
    expect(h.dbExec).not.toHaveBeenCalled()
  })

  it('拒绝：邀请已过期 —— 标记 expired，不加成员', async () => {
    h.dbGet.mockResolvedValueOnce({
      ...INVITE,
      expires_at: new Date(Date.now() - 1000).toISOString(),
    })
    const res = await crossTenantAccessControl.acceptInvite('u1', 'tok')
    expect(res.success).toBe(false)
    expect(res.error).toBe('Invite has expired')
    expect(h.addMember).not.toHaveBeenCalled()
    expect(h.dbExec).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE tenant_invites SET status'),
      expect.arrayContaining(['expired', INVITE.id]),
    )
  })

  it('拒绝：调用者邮箱与邀请邮箱不匹配 —— 不加成员（跨用户盗用邀请）', async () => {
    h.dbGet.mockResolvedValueOnce(INVITE)
    h.dbGet.mockResolvedValueOnce({ email: 'someone-else@example.com' })
    const res = await crossTenantAccessControl.acceptInvite('u1', 'tok')
    expect(res.success).toBe(false)
    expect(res.error).toBe('Invite email does not match your email')
    expect(h.addMember).not.toHaveBeenCalled()
    expect(h.dbExec).not.toHaveBeenCalled()
  })

  it('成功：邮箱匹配 —— 加入租户并把邀请置为 accepted', async () => {
    h.dbGet.mockResolvedValueOnce(INVITE)
    h.dbGet.mockResolvedValueOnce({ email: INVITE.email })
    const res = await crossTenantAccessControl.acceptInvite('u1', 'tok')
    expect(res.success).toBe(true)
    expect(h.addMember).toHaveBeenCalledWith('tenant-dst', 'u1', INVITE.role)
    expect(h.dbExec).toHaveBeenCalledWith(
      expect.stringContaining('accepted_at'),
      expect.arrayContaining(['accepted']),
    )
  })
})

describe('crossTenantAccessControl.transferUser — 租户隔离 (T649)', () => {
  const REQ = {
    userId: 'target-user',
    sourceTenantId: 'tenant-src',
    targetTenantId: 'tenant-dst',
    targetRole: TenantMemberRole.MEMBER,
  }

  it('拒绝：调用者不是源租户成员 —— 不改任何成员关系', async () => {
    h.getTenantContext.mockResolvedValueOnce(null).mockResolvedValueOnce({ userId: ADMIN.userId })
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('You must be a member of both source and target tenants')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('拒绝：调用者不是目标租户成员 —— 不改任何成员关系', async () => {
    h.getTenantContext.mockResolvedValueOnce({ userId: ADMIN.userId }).mockResolvedValueOnce(null)
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('You must be a member of both source and target tenants')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('拒绝：非管理员 —— 即便是双租户成员也不允许转移', async () => {
    const res = await crossTenantAccessControl.transferUser(MEMBER, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('Admin privileges required in both tenants')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('拒绝：源/目标租户不存在', async () => {
    h.getTenant.mockResolvedValue(null)
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('Source or target tenant not found')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('拒绝：被转移人不在源租户 —— 不做移出/移入', async () => {
    h.dbGet.mockResolvedValue(null)
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('User is not a member of the source tenant')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('拒绝：被转移人已在目标租户 —— 不做移出/移入', async () => {
    h.dbGet.mockResolvedValueOnce({ id: 'member-x' }).mockResolvedValueOnce({ id: 'member-y' })
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(false)
    expect(res.error).toBe('User is already a member of the target tenant')
    expect(h.removeMember).not.toHaveBeenCalled()
    expect(h.addMember).not.toHaveBeenCalled()
  })

  it('成功：双租户管理员 —— 先移出源租户再加入目标租户', async () => {
    h.dbGet.mockResolvedValueOnce({ id: 'member-src' }).mockResolvedValueOnce(null)
    const res = await crossTenantAccessControl.transferUser(ADMIN, REQ)
    expect(res.success).toBe(true)
    expect(h.removeMember).toHaveBeenCalledWith('tenant-src', 'target-user')
    expect(h.addMember).toHaveBeenCalledWith('tenant-dst', 'target-user', 'member')
    // 顺序：移出先于移入
    expect(h.removeMember.mock.invocationCallOrder[0]).toBeLessThan(
      h.addMember.mock.invocationCallOrder[0],
    )
  })
})
