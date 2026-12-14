/**
 * @fileoverview R197-A — cross-tenant.ts inviteToTenant 成员校验直测
 *
 * 旧实现用 inviterContext.userId（邀请者本人）查 tenant_members 判断成员资格：
 * 由于上文 inviterInTarget 已确认邀请者是目标租户成员，该查询恒命中 →
 * 所有跨租户邀请必然失败。修复后按 request.email 查被邀请用户再判断成员资格。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  dbGet: vi.fn(),
  dbExec: vi.fn(),
  getTenant: vi.fn(),
  getTenantContext: vi.fn(),
  emailInit: vi.fn(),
  emailSend: vi.fn(),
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

vi.mock('@/lib/services/email', () => ({
  emailService: { initialize: h.emailInit, sendNotificationEmail: h.emailSend },
}))

import { crossTenantAccessControl } from '../cross-tenant'
import { TenantMemberRole } from '@/lib/tenant/types'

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

const ORIG_RESEND = process.env.RESEND_API_KEY

beforeEach(() => {
  vi.clearAllMocks()
  h.getTenant.mockResolvedValue({ id: 'tenant-dst', name: '目标租户', status: 'active' })
  h.getTenantContext.mockResolvedValue({ userId: 'admin-1', tenantId: 'tenant-dst' })
  h.dbExec.mockResolvedValue(undefined)
  process.env.RESEND_API_KEY = 're_test_key'
  h.emailSend.mockResolvedValue({ success: true, messageId: 'msg-1' })
})

afterEach(() => {
  if (ORIG_RESEND === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = ORIG_RESEND
})

function inviteeNotMember() {
  h.dbGet.mockImplementation((sql: string) => {
    if (sql.includes('FROM users')) return Promise.resolve({ id: 'invitee-1' })
    if (sql.includes('FROM tenant_members')) return Promise.resolve(null)
    return Promise.resolve(null)
  })
}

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
      role: TenantMemberRole.MEMBER,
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
      role: TenantMemberRole.MEMBER,
    })

    expect(res).toMatchObject({ success: false, error: 'User is already a member of this tenant' })
    expect(h.dbExec).not.toHaveBeenCalled()
    expect(h.emailSend).not.toHaveBeenCalled()
  })
})

describe('R197-D: inviteToTenant 邀请邮件（best-effort）', () => {
  const REQ = { targetTenantId: 'tenant-dst', email: 'invitee@example.com', role: TenantMemberRole.MEMBER }

  it('邀请落库后调用邮件服务，参数含收件人/租户名/租户ID与已落库的同一 token', async () => {
    inviteeNotMember()

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, REQ)

    expect(res.success).toBe(true)
    expect(h.emailInit).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 're_test_key' }))
    expect(h.emailSend).toHaveBeenCalledTimes(1)
    const arg = h.emailSend.mock.calls[0][0]
    const storedToken = (h.dbExec.mock.calls[0][1] as unknown[])[5] as string

    expect(arg.to).toEqual({ email: 'invitee@example.com' })
    expect(arg.title).toContain('目标租户')
    expect(arg.message).toContain('目标租户')
    expect(arg.message).toContain('tenant-dst')
    // token 一致性断言（不写出明文）：邮件中的 token === DB 落库 token
    expect(arg.message).toContain(storedToken)
    // 响应不得泄露 token
    expect(JSON.stringify(res)).not.toContain(storedToken)
  })

  it('邮件发送失败时仍返回成功（含 inviteId），不回滚已落库邀请', async () => {
    inviteeNotMember()
    h.emailSend.mockResolvedValue({ success: false, error: 'boom' })

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, REQ)

    expect(res.success).toBe(true)
    expect((res as { inviteId?: string }).inviteId).toBeTruthy()
    expect(h.dbExec).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO tenant_invites'),
      expect.anything()
    )
  })

  it('邮件服务抛异常时仍返回成功', async () => {
    inviteeNotMember()
    h.emailSend.mockRejectedValue(new Error('network down'))

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, REQ)

    expect(res.success).toBe(true)
    expect((res as { inviteId?: string }).inviteId).toBeTruthy()
  })

  it('未配置 RESEND_API_KEY 时跳过发送但邀请仍成功', async () => {
    inviteeNotMember()
    delete process.env.RESEND_API_KEY

    const res = await crossTenantAccessControl.inviteToTenant(ADMIN as never, REQ)

    expect(res.success).toBe(true)
    expect(h.emailSend).not.toHaveBeenCalled()
  })
})
