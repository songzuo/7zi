/**
 * @fileoverview tenant/service.ts 直测 — T1121。
 *
 * 被测对象：`src/lib/auth/tenant/service.ts` 的 `TenantAuthService`
 * （此前全仓零直接测试，只有同目录 tenant-auth.test.ts / cross-tenant.test.ts
 *  测了 `../context` 与 `../middleware`）。
 *
 * 桩点边界（全部为外部边界）：
 *   - `../../repository`（src/lib/auth/repository.ts）→ getUserByEmail / getUserById /
 *     createUserToken / updateLastLogin（DB 边界）
 *   - `../../password`（src/lib/auth/password.ts）→ verifyPasswordWithDummyHash（KDF 边界）
 *   - `../../../tenant/service` → tenantService（DB 边界）
 *   - `../../../logger` → logger（副作用输出边界）
 *   - `../cross-tenant` → crossTenantAccessControl（跨租户协调器，纯委托）
 *
 * 被测模块内部逻辑全真跑：
 *   - `../context`（TenantContextManager，AsyncLocalStorage）**不桩**，真实上下文语义生效
 *   - `../middleware`（generateTenantToken / verifyTenantToken / checkUserPermission）**不桩**，
 *     真实 JWT 签发与权限判定生效
 *   - TenantAuthService 本体逻辑全部真实执行
 *
 * 断言一律针对**当前真实行为**；实现上可疑之处写进 T1121_报告.md 的怪癖清单，
 * 不为了迎合测试改生产源码。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

import type {
  User,
} from '../../types'
import type {
  Tenant,
  TenantContext,
  TenantMemberRole as TenantMemberRoleType,
} from '../../../tenant/types'
import type {
  TenantUserContext,
  TenantLoginResponse,
  CrossTenantInviteRequest,
  CrossTenantInviteResponse,
  CrossTenantTransferRequest,
  CrossTenantTransferResponse,
  SwitchTenantResponse,
  TenantInvite,
} from '../types'

const {
  mockGetUserByEmail,
  mockGetUserById,
  mockCreateUserToken,
  mockUpdateLastLogin,
  mockVerifyPassword,
  mockVerifyPasswordWithDummyHash,
  mockGetTenant,
  mockGetTenantBySlug,
  mockGetTenantContext,
  mockListUserTenants,
  mockLoggerInfo,
  mockLoggerWarn,
  mockLoggerError,
  mockLoggerDebug,
  mockSwitchTenant,
  mockInviteToTenant,
  mockAcceptInvite,
  mockTransferUser,
  mockGetPendingInvites,
} = vi.hoisted(() => ({
  mockGetUserByEmail: vi.fn<(email: string) => Promise<User | null>>(),
  mockGetUserById: vi.fn<(id: string) => Promise<User | null>>(),
  mockCreateUserToken: vi.fn<(userId: string, expiresInHours: number) => Promise<unknown>>(),
  mockUpdateLastLogin: vi.fn<(userId: string) => Promise<void>>(),
  mockVerifyPassword: vi.fn<(password: string, hashedPassword: string) => boolean>(),
  mockVerifyPasswordWithDummyHash: vi.fn<(password: string) => boolean>(),
  mockGetTenant: vi.fn<(tenantId: string) => Promise<Tenant | null>>(),
  mockGetTenantBySlug: vi.fn<(slug: string) => Promise<Tenant | null>>(),
  mockGetTenantContext: vi.fn<
    (userId: string, tenantId: string) => Promise<TenantContext | null>
  >(),
  mockListUserTenants: vi.fn<
    (userId: string) => Promise<(Tenant & { role: TenantMemberRoleType })[]>
  >(),
  mockLoggerInfo: vi.fn<(message: string, meta?: Record<string, unknown>) => void>(),
  mockLoggerWarn: vi.fn<(message: string, meta?: Record<string, unknown>) => void>(),
  mockLoggerError: vi.fn<(message: string, meta?: Record<string, unknown>) => void>(),
  mockLoggerDebug: vi.fn<(message: string, meta?: Record<string, unknown>) => void>(),
  mockSwitchTenant: vi.fn<
    (userId: string, request: { targetTenantId: string }) => Promise<SwitchTenantResponse>
  >(),
  mockInviteToTenant: vi.fn<
    (
      inviterContext: TenantUserContext,
      request: CrossTenantInviteRequest
    ) => Promise<CrossTenantInviteResponse>
  >(),
  mockAcceptInvite: vi.fn<
    (userId: string, token: string) => Promise<{ success: boolean; error?: string }>
  >(),
  mockTransferUser: vi.fn<
    (
      adminContext: TenantUserContext,
      request: CrossTenantTransferRequest
    ) => Promise<CrossTenantTransferResponse>
  >(),
  mockGetPendingInvites: vi.fn<(userId: string) => Promise<TenantInvite[]>>(),
}))

// ---- DB 边界：src/lib/auth/repository.ts ----
vi.mock('../../repository', () => ({
  getUserByEmail: mockGetUserByEmail,
  getUserById: mockGetUserById,
  createUserToken: mockCreateUserToken,
  updateLastLogin: mockUpdateLastLogin,
  verifyPassword: mockVerifyPassword,
}))

// ---- KDF 边界：src/lib/auth/password.ts ----
vi.mock('../../password', () => ({
  verifyPasswordWithDummyHash: mockVerifyPasswordWithDummyHash,
}))

// ---- DB 边界：src/lib/tenant/service.ts ----
vi.mock('../../../tenant/service', () => ({
  tenantService: {
    getTenant: mockGetTenant,
    getTenantBySlug: mockGetTenantBySlug,
    getTenantContext: mockGetTenantContext,
    listUserTenants: mockListUserTenants,
  },
}))

// ---- 日志边界：src/lib/logger ----
vi.mock('../../../logger', () => ({
  logger: {
    info: mockLoggerInfo,
    warn: mockLoggerWarn,
    error: mockLoggerError,
    debug: mockLoggerDebug,
  },
}))

// ---- 跨租户协调器（纯委托对象，service.ts 只做转发）----
vi.mock('../cross-tenant', () => ({
  crossTenantAccessControl: {
    switchTenant: mockSwitchTenant,
    inviteToTenant: mockInviteToTenant,
    acceptInvite: mockAcceptInvite,
    transferUser: mockTransferUser,
    getPendingInvites: mockGetPendingInvites,
  },
}))

import {
  TenantAuthService,
  tenantAuthService,
  default as defaultExport,
} from '../service'
import { TenantContextManager } from '../context'
import { generateTenantToken } from '../middleware'
import { UserStatus, UserRole } from '../../types'
import {
  TenantStatus,
  TenantPlan,
  TenantMemberRole,
  TenantIsolationMode,
} from '../../../tenant/types'

// ---------------------------------------------------------------------------
// 测试夹具
// ---------------------------------------------------------------------------

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user_1',
    email: 'alice@example.com',
    password: 'hashed-password',
    name: 'Alice',
    role: UserRole.MEMBER,
    roles: [],
    status: UserStatus.ACTIVE,
    permissions: [],
    metadata: {},
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function makeTenant(overrides: Partial<Tenant> = {}): Tenant {
  return {
    id: 'tenant_1',
    name: 'Acme',
    slug: 'acme',
    plan: TenantPlan.PROFESSIONAL,
    status: TenantStatus.ACTIVE,
    isolationMode: TenantIsolationMode.SHARED,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function makeTenantContext(overrides: Partial<TenantContext> = {}): TenantContext {
  return {
    tenantId: 'tenant_1',
    tenantSlug: 'acme',
    tenantPlan: TenantPlan.PROFESSIONAL,
    tenantStatus: TenantStatus.ACTIVE,
    userId: 'user_1',
    userRole: TenantMemberRole.MEMBER,
    permissions: ['perm_users_read'],
    ...overrides,
  }
}

function makeUserContext(overrides: Partial<TenantUserContext> = {}): TenantUserContext {
  return {
    userId: 'user_1',
    email: 'alice@example.com',
    role: TenantMemberRole.MEMBER,
    roles: [],
    permissions: ['perm_users_read'],
    customPermissions: [],
    tenantId: 'tenant_1',
    tenantSlug: 'acme',
    tenantPlan: TenantPlan.PROFESSIONAL,
    tenantStatus: TenantStatus.ACTIVE,
    tenantRole: TenantMemberRole.MEMBER,
    isOwner: false,
    isAdmin: false,
    ...overrides,
  }
}

/** 断言登录结果是失败分支并收窄类型（不用 any 断言） */
function expectFailure(res: TenantLoginResponse) {
  if (res.success) {
    throw new Error(`期望登录失败，实际成功：${JSON.stringify(res.user)}`)
  }
  return res
}

/** 断言登录结果是成功分支并收窄类型 */
function expectSuccess(res: TenantLoginResponse) {
  if (!res.success) {
    throw new Error(`期望登录成功，实际失败：${res.errorCode ?? ''} ${res.error ?? ''}`)
  }
  return res
}

let service: TenantAuthService

beforeEach(() => {
  vi.clearAllMocks()

  service = new TenantAuthService()

  // 默认：用户存在 / ACTIVE / 密码正确 / 属于 tenant_1
  mockGetUserByEmail.mockResolvedValue(makeUser())
  mockVerifyPassword.mockReturnValue(true)
  mockVerifyPasswordWithDummyHash.mockReturnValue(false)
  mockGetTenantContext.mockResolvedValue(makeTenantContext())
  mockListUserTenants.mockResolvedValue([])
  mockGetTenant.mockResolvedValue(makeTenant())
  mockGetTenantBySlug.mockResolvedValue(null)
  mockCreateUserToken.mockResolvedValue(undefined)
  mockUpdateLastLogin.mockResolvedValue(undefined)
  mockGetUserById.mockResolvedValue(makeUser())
})

// ---------------------------------------------------------------------------
// login —— 主线：逐分支
// ---------------------------------------------------------------------------
describe('TenantAuthService.login', () => {
  it('用户不存在 → INVALID_CREDENTIALS，且错误文案不区分"邮箱不存在"与"密码错"', async () => {
    // 锁定的真实行为：两种失败共用同一句英文文案，避免账号枚举
    mockGetUserByEmail.mockResolvedValue(null)

    const res = expectFailure(await service.login({
      email: 'nobody@example.com',
      password: 'whatever',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
    expect(res.error).toBe('Invalid email or password')
    expect(res.success).toBe(false)
  })

  it('用户不存在 → 必须调用 verifyPasswordWithDummyHash（防时序侧信道的不变量）', async () => {
    // 真实行为：不存在的用户也要走一次假哈希校验，让两条路径耗时一致
    mockGetUserByEmail.mockResolvedValue(null)

    await service.login({ email: 'nobody@example.com', password: 'secret-pw' })

    expect(mockVerifyPasswordWithDummyHash).toHaveBeenCalledTimes(1)
    expect(mockVerifyPasswordWithDummyHash).toHaveBeenCalledWith('secret-pw')
  })

  it('用户不存在 → 不调用 verifyPassword（不存在用户没有真实哈希可校验）', async () => {
    mockGetUserByEmail.mockResolvedValue(null)

    await service.login({ email: 'nobody@example.com', password: 'secret-pw' })

    expect(mockVerifyPassword).not.toHaveBeenCalled()
  })

  it('用户不存在 → 不创建 token、不更新最后登录时间', async () => {
    mockGetUserByEmail.mockResolvedValue(null)

    await service.login({ email: 'nobody@example.com', password: 'secret-pw' })

    expect(mockCreateUserToken).not.toHaveBeenCalled()
    expect(mockUpdateLastLogin).not.toHaveBeenCalled()
  })

  it('用户状态为 INACTIVE → USER_INACTIVE', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
    expect(res.error).toBe('Account is not active')
  })

  it('用户状态为 SUSPENDED → 同样归入 USER_INACTIVE（只认 ACTIVE）', async () => {
    // 真实行为：判断是 `status !== ACTIVE`，任何非 ACTIVE 状态共用一个错误码
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }))

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
  })

  it('用户非 ACTIVE + 密码错误 → INVALID_CREDENTIALS（状态判定在密码校验之后）', async () => {
    // T1127 修复后语义：状态判定移到密码校验之后，
    // 非 ACTIVE 账号用错误密码登录返回 INVALID_CREDENTIALS，
    // 与「账号不存在」路径的错误码/文案完全一致 → 不可枚举已注册邮箱。
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.PENDING }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
    expect(res.error).toBe('Invalid email or password')
    expect(mockVerifyPassword).toHaveBeenCalledTimes(1)
  })

  it('用户非 ACTIVE + 密码正确 → USER_INACTIVE（账号确实存在且知道密码，不构成枚举）', async () => {
    // T1127 修复后语义：密码正确但账号非 ACTIVE 仍保留 USER_INACTIVE
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.PENDING }))
    mockVerifyPassword.mockReturnValue(true)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
    expect(res.error).toBe('Account is not active')
    expect(mockVerifyPassword).toHaveBeenCalledTimes(1)
  })

  it('密码错误 → INVALID_CREDENTIALS，并记录 logger.info', async () => {
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
    expect(res.error).toBe('Invalid email or password')
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Login failed: invalid password',
      { userId: 'user_1' }
    )
  })

  it('密码错误 → 不调用 verifyPasswordWithDummyHash（只有"用户不存在"才补假校验）', async () => {
    // 真实行为：假校验只发生在用户不存在分支，密码错分支本来就有真哈希校验开销
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockVerifyPasswordWithDummyHash).not.toHaveBeenCalled()
  })

  it('密码错误 → 不创建 token、不更新最后登录时间', async () => {
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockCreateUserToken).not.toHaveBeenCalled()
    expect(mockUpdateLastLogin).not.toHaveBeenCalled()
  })

  it('显式 tenantId → 直接用该租户做成员校验，不查 listUserTenants', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    })

    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_1')
    expect(mockListUserTenants).not.toHaveBeenCalled()
    expect(mockGetTenantBySlug).not.toHaveBeenCalled()
  })

  it('显式 tenantId 与 tenantSlug 同时给出 → tenantId 优先，slug 完全被忽略', async () => {
    // 真实行为（怪癖）：slug 分支只在 `!tenantId` 时才进入，tenantId 存在时 slug 不参与解析
    mockGetTenantBySlug.mockResolvedValue(makeTenant({ id: 'tenant_slug', slug: 'acme' }))

    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
      tenantSlug: 'acme',
    })

    expect(mockGetTenantBySlug).not.toHaveBeenCalled()
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_1')
  })

  it('仅 tenantSlug → 通过 getTenantBySlug 解析出租户 id', async () => {
    mockGetTenantBySlug.mockResolvedValue(makeTenant({ id: 'tenant_from_slug', slug: 'acme' }))

    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantSlug: 'acme',
    }))

    expect(mockGetTenantBySlug).toHaveBeenCalledWith('acme')
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_from_slug')
    expect(res.user.tenantId).toBe('tenant_1') // context 字段取自 tenantContext
  })

  it('仅 tenantSlug 但 slug 查不到 → 回退到用户第一个租户（不报错，怪癖）', async () => {
    // 真实行为：slug 解析失败会静默降级到 listUserTenants[0]，而不是返回"租户不存在"
    mockGetTenantBySlug.mockResolvedValue(null)
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_first' }), role: TenantMemberRole.MEMBER },
    ])

    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantSlug: 'unknown-slug',
    }))

    expect(mockGetTenantBySlug).toHaveBeenCalledWith('unknown-slug')
    expect(mockListUserTenants).toHaveBeenCalledWith('user_1')
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_first')
  })

  it('二者都无 → 用 listUserTenants[0] 作为租户', async () => {
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_first' }), role: TenantMemberRole.MEMBER },
      { ...makeTenant({ id: 'tenant_second' }), role: TenantMemberRole.ADMIN },
    ])

    await service.login({ email: 'alice@example.com', password: 'secret-pw' })

    expect(mockListUserTenants).toHaveBeenCalledWith('user_1')
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_first')
  })

  it('二者都无且用户不属于任何租户 → NO_TENANT', async () => {
    mockListUserTenants.mockResolvedValue([])

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('NO_TENANT')
    expect(res.error).toBe('User does not belong to any tenant')
    expect(mockGetTenantContext).not.toHaveBeenCalled()
  })

  it('不属于目标租户 → NOT_TENANT_MEMBER', async () => {
    mockGetTenantContext.mockResolvedValue(null)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.errorCode).toBe('NOT_TENANT_MEMBER')
    expect(res.error).toBe('User is not a member of this tenant')
  })

  it('租户状态非 active → TENANT_INACTIVE', async () => {
    // 真实行为：判定读的是 tenantContext.tenantStatus（成员上下文里的快照），而不是再查一次租户表
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ tenantStatus: TenantStatus.SUSPENDED })
    )

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.errorCode).toBe('TENANT_INACTIVE')
    expect(res.error).toBe('Tenant is not active')
  })

  it('租户状态为 INACTIVE → 同样是 TENANT_INACTIVE', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ tenantStatus: TenantStatus.INACTIVE })
    )

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.errorCode).toBe('TENANT_INACTIVE')
  })

  it('成功路径 → success:true + token + user 上下文', async () => {
    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.success).toBe(true)
    expect(typeof res.token).toBe('string')
    expect(res.token.length).toBeGreaterThan(0)
    expect(res.user.userId).toBe('user_1')
    expect(res.user.email).toBe('alice@example.com')
    expect(res.user.tenantId).toBe('tenant_1')
  })

  it('成功路径 → refreshToken 恒为空串（简化处理，怪癖）', async () => {
    // 真实行为：refreshToken 写死为 ''，没有真实刷新令牌
    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.refreshToken).toBe('')
  })

  it('成功路径 → 调用 createUserToken(userId, 1)（默认 1 小时）', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    })

    expect(mockCreateUserToken).toHaveBeenCalledWith('user_1', 1)
  })

  it('成功路径 → 调用 updateLastLogin(userId)', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    })

    expect(mockUpdateLastLogin).toHaveBeenCalledWith('user_1')
  })

  it('rememberMe → createUserToken 的有效期为 168 小时（7 天）', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
      rememberMe: true,
    })

    expect(mockCreateUserToken).toHaveBeenCalledWith('user_1', 168)
  })

  it('rememberMe → expiresAt 约为 7 天后', async () => {
    const before = Date.now()
    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
      rememberMe: true,
    }))
    const after = Date.now()

    const delta = res.expiresAt.getTime() - before
    expect(delta).toBeGreaterThanOrEqual(86400 * 7 * 1000 - 5000)
    expect(delta).toBeLessThanOrEqual(86400 * 7 * 1000 + (after - before) + 5000)
  })

  it('不带 rememberMe → expiresAt 约为 1 小时后', async () => {
    const before = Date.now()
    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))
    const after = Date.now()

    const delta = res.expiresAt.getTime() - before
    expect(delta).toBeGreaterThanOrEqual(3600 * 1000 - 5000)
    expect(delta).toBeLessThanOrEqual(3600 * 1000 + (after - before) + 5000)
  })

  it('成功路径 → logger.info 记录 userId / tenantId / email', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    })

    expect(mockLoggerInfo).toHaveBeenCalledWith('Tenant login successful', {
      userId: 'user_1',
      tenantId: 'tenant_1',
      email: 'alice@example.com',
    })
  })

  it('成功路径 → owner 角色的成员上下文 isOwner/isAdmin 均为 true', async () => {
    // 真实行为：TenantContextManager.createTenantUserContext 按 userRole 推导 admin/owner
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ userRole: TenantMemberRole.OWNER })
    )

    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.user.tenantRole).toBe(TenantMemberRole.OWNER)
    expect(res.user.isOwner).toBe(true)
    expect(res.user.isAdmin).toBe(true)
  })

  it('成功路径 → admin 角色 isAdmin=true、isOwner=false', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ userRole: TenantMemberRole.ADMIN })
    )

    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.user.isAdmin).toBe(true)
    expect(res.user.isOwner).toBe(false)
  })

  it('成功路径 → 上下文权限取自 tenantContext.permissions', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ permissions: ['perm_a_read', 'perm_b_write'] })
    )

    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.user.permissions).toEqual(['perm_a_read', 'perm_b_write'])
  })

  it('内部抛异常 → LOGIN_ERROR，且 logger.error 被记录', async () => {
    // 真实行为：login 整体包在 try/catch 里，任何底层异常都被收敛成统一错误码
    mockGetTenantContext.mockRejectedValue(new Error('db down'))

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.errorCode).toBe('LOGIN_ERROR')
    expect(res.error).toBe('Login failed')
    expect(mockLoggerError).toHaveBeenCalledWith(
      'Tenant login failed',
      expect.objectContaining({ email: 'alice@example.com' })
    )
  })

  it('内部抛异常 → 不泄露底层错误信息给调用方', async () => {
    mockGetTenantContext.mockRejectedValue(new Error('secret internal detail'))

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.error).not.toContain('secret internal detail')
  })
})

// ---------------------------------------------------------------------------
// verifyAndGetContext
// ---------------------------------------------------------------------------
describe('TenantAuthService.verifyAndGetContext', () => {
  it('token 有效 + 租户 active + 仍是成员 → 返回上下文并刷新权限', async () => {
    const token = await generateTenantToken(makeUserContext({ permissions: ['old'] }), 3600)
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ permissions: ['fresh_perm'] })
    )

    const ctx = await service.verifyAndGetContext(token)

    expect(ctx).not.toBeNull()
    expect(ctx?.userId).toBe('user_1')
    expect(ctx?.tenantId).toBe('tenant_1')
    // 权限被最新值覆盖
    expect(ctx?.permissions).toEqual(['fresh_perm'])
  })

  it('token 非法 → 返回 null', async () => {
    const ctx = await service.verifyAndGetContext('not-a-jwt')

    expect(ctx).toBeNull()
  })

  it('租户不存在 → 返回 null', async () => {
    const token = await generateTenantToken(makeUserContext(), 3600)
    mockGetTenant.mockResolvedValue(null)

    const ctx = await service.verifyAndGetContext(token)

    expect(ctx).toBeNull()
  })

  it('租户非 active → 返回 null', async () => {
    const token = await generateTenantToken(makeUserContext(), 3600)
    mockGetTenant.mockResolvedValue(makeTenant({ status: TenantStatus.SUSPENDED }))

    const ctx = await service.verifyAndGetContext(token)

    expect(ctx).toBeNull()
  })

  it('成员已被移出租户 → 返回 null', async () => {
    const token = await generateTenantToken(makeUserContext(), 3600)
    mockGetTenantContext.mockResolvedValue(null)

    const ctx = await service.verifyAndGetContext(token)

    expect(ctx).toBeNull()
  })

  it('校验时会查租户与成员关系（两次 DB 边界调用）', async () => {
    const token = await generateTenantToken(makeUserContext(), 3600)

    await service.verifyAndGetContext(token)

    expect(mockGetTenant).toHaveBeenCalledWith('tenant_1')
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_1', 'tenant_1')
  })
})

// ---------------------------------------------------------------------------
// 跨租户委托
// ---------------------------------------------------------------------------
describe('TenantAuthService 跨租户委托方法', () => {
  it('switchTenant → 原样转发给 crossTenantAccessControl', async () => {
    mockSwitchTenant.mockResolvedValue({ success: true, token: 'tok' })

    const res = await service.switchTenant('user_1', 'tenant_2')

    expect(mockSwitchTenant).toHaveBeenCalledWith('user_1', { targetTenantId: 'tenant_2' })
    expect(res.success).toBe(true)
    expect(res.token).toBe('tok')
  })

  it('switchTenant → 失败结果原样透传', async () => {
    mockSwitchTenant.mockResolvedValue({ success: false, error: 'not a member' })

    const res = await service.switchTenant('user_1', 'tenant_2')

    expect(res.success).toBe(false)
    expect(res.error).toBe('not a member')
  })

  it('inviteToTenant → 原样转发邀请请求', async () => {
    mockInviteToTenant.mockResolvedValue({ success: true, inviteId: 'invite_1' })

    const res = await service.inviteToTenant(makeUserContext({ isAdmin: true }), {
      targetTenantId: 'tenant_2',
      email: 'bob@example.com',
      role: TenantMemberRole.MEMBER,
    })

    expect(mockInviteToTenant).toHaveBeenCalledTimes(1)
    expect(res.success).toBe(true)
    expect(res.inviteId).toBe('invite_1')
  })

  it('inviteToTenant → 失败结果原样透传（含 error 文案）', async () => {
    mockInviteToTenant.mockResolvedValue({ success: false, error: 'Only admins can invite users' })

    const res = await service.inviteToTenant(makeUserContext(), {
      targetTenantId: 'tenant_2',
      email: 'bob@example.com',
      role: TenantMemberRole.MEMBER,
    })

    expect(res.success).toBe(false)
    expect(res.error).toBe('Only admins can invite users')
  })

  it('acceptInvite → 原样转发 (userId, token)', async () => {
    mockAcceptInvite.mockResolvedValue({ success: true })

    const res = await service.acceptInvite('user_1', 'invite-token')

    expect(mockAcceptInvite).toHaveBeenCalledWith('user_1', 'invite-token')
    expect(res.success).toBe(true)
  })

  it('acceptInvite → 失败结果原样透传', async () => {
    mockAcceptInvite.mockResolvedValue({ success: false, error: 'Invite not found' })

    const res = await service.acceptInvite('user_1', 'bad-token')

    expect(res.success).toBe(false)
    expect(res.error).toBe('Invite not found')
  })

  it('transferUser → 原样转发管理员上下文与转移请求', async () => {
    mockTransferUser.mockResolvedValue({ success: true })

    const res = await service.transferUser(makeUserContext({ isAdmin: true }), {
      userId: 'user_2',
      sourceTenantId: 'tenant_1',
      targetTenantId: 'tenant_2',
      targetRole: TenantMemberRole.MEMBER,
    })

    expect(mockTransferUser).toHaveBeenCalledTimes(1)
    expect(res.success).toBe(true)
  })

  it('getPendingInvites → 原样转发并返回数组', async () => {
    mockGetPendingInvites.mockResolvedValue([])

    const res = await service.getPendingInvites('user_1')

    expect(mockGetPendingInvites).toHaveBeenCalledWith('user_1')
    expect(res).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// getUserTenants
// ---------------------------------------------------------------------------
describe('TenantAuthService.getUserTenants', () => {
  it('用户没有任何租户 → 返回空数组', async () => {
    mockListUserTenants.mockResolvedValue([])

    const res = await service.getUserTenants('user_1')

    expect(res).toEqual([])
    expect(mockGetTenantContext).not.toHaveBeenCalled()
  })

  it('正常返回 → 每个租户生成一份上下文，email 取自 getUserById', async () => {
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_1' }), role: TenantMemberRole.MEMBER },
      { ...makeTenant({ id: 'tenant_2', slug: 'beta' }), role: TenantMemberRole.ADMIN },
    ])
    mockGetTenantContext.mockImplementation(
      async (userId: string, tenantId: string) =>
        makeTenantContext({
          tenantId,
          tenantSlug: tenantId === 'tenant_1' ? 'acme' : 'beta',
          userRole: tenantId === 'tenant_1' ? TenantMemberRole.MEMBER : TenantMemberRole.ADMIN,
        })
    )

    const res = await service.getUserTenants('user_1')

    expect(res).toHaveLength(2)
    expect(res[0].tenantId).toBe('tenant_1')
    expect(res[0].email).toBe('alice@example.com')
    expect(res[1].tenantId).toBe('tenant_2')
    expect(res[1].isAdmin).toBe(true)
  })

  it('某个租户已失去成员身份 → 该项被跳过，其余保留', async () => {
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_1' }), role: TenantMemberRole.MEMBER },
      { ...makeTenant({ id: 'tenant_2' }), role: TenantMemberRole.MEMBER },
    ])
    mockGetTenantContext.mockImplementation(
      async (userId: string, tenantId: string) =>
        tenantId === 'tenant_2' ? null : makeTenantContext({ tenantId })
    )

    const res = await service.getUserTenants('user_1')

    expect(res).toHaveLength(1)
    expect(res[0].tenantId).toBe('tenant_1')
  })

  it('getUserById 返回 null → 该项被跳过（怪癖：会白跑一次 DB 查询）', async () => {
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_1' }), role: TenantMemberRole.MEMBER },
    ])
    mockGetTenantContext.mockResolvedValue(makeTenantContext())
    mockGetUserById.mockResolvedValue(null)

    const res = await service.getUserTenants('user_1')

    expect(res).toEqual([])
    expect(mockGetUserById).toHaveBeenCalledWith('user_1')
  })

  it('getUserById 在循环内被逐次调用（每个租户一次，怪癖：可提到循环外）', async () => {
    mockListUserTenants.mockResolvedValue([
      { ...makeTenant({ id: 'tenant_1' }), role: TenantMemberRole.MEMBER },
      { ...makeTenant({ id: 'tenant_2' }), role: TenantMemberRole.MEMBER },
    ])
    mockGetTenantContext.mockImplementation(
      async (userId: string, tenantId: string) => makeTenantContext({ tenantId })
    )

    await service.getUserTenants('user_1')

    expect(mockGetUserById).toHaveBeenCalledTimes(2)
  })
})

// ---------------------------------------------------------------------------
// hasPermission
// ---------------------------------------------------------------------------
describe('TenantAuthService.hasPermission', () => {
  it('权限匹配 → 返回 true', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ permissions: ['perm_users_read'] })
    )

    const allowed = await service.hasPermission('user_1', 'tenant_1', 'users', 'read')

    expect(allowed).toBe(true)
  })

  it('权限不匹配 → 返回 false', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ permissions: ['perm_users_read'] })
    )

    const allowed = await service.hasPermission('user_1', 'tenant_1', 'users', 'delete')

    expect(allowed).toBe(false)
  })

  it('用户不是该租户成员（上下文为 null）→ 返回 false', async () => {
    mockGetTenantContext.mockResolvedValue(null)

    const allowed = await service.hasPermission('user_1', 'tenant_1', 'users', 'read')

    expect(allowed).toBe(false)
  })

  it('底层异常 → 返回 false 并记录 logger.error（不向上抛）', async () => {
    mockGetTenantContext.mockRejectedValue(new Error('db down'))

    const allowed = await service.hasPermission('user_1', 'tenant_1', 'users', 'read')

    expect(allowed).toBe(false)
    expect(mockLoggerError).toHaveBeenCalledWith(
      'Permission check failed',
      expect.objectContaining({ userId: 'user_1', tenantId: 'tenant_1' })
    )
  })

  it('通配权限 perm_*_* → 任意资源动作都放行', async () => {
    mockGetTenantContext.mockResolvedValue(
      makeTenantContext({ permissions: ['perm_*_*'] })
    )

    const allowed = await service.hasPermission('user_1', 'tenant_1', 'billing', 'execute')

    expect(allowed).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// runInTenantContext
// ---------------------------------------------------------------------------
describe('TenantAuthService.runInTenantContext', () => {
  it('回调在租户上下文中执行，可读到上下文', async () => {
    const context = makeUserContext({ tenantId: 'tenant_9' })

    const seen = await service.runInTenantContext(context, async () => {
      return TenantContextManager.getTenantId()
    })

    expect(seen).toBe('tenant_9')
  })

  it('回调的返回值原样透传', async () => {
    const res = await service.runInTenantContext(makeUserContext(), async () => 42)

    expect(res).toBe(42)
  })

  it('回调抛错 → 异常向外传播', async () => {
    await expect(
      service.runInTenantContext(makeUserContext(), async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
  })

  it('上下文外的 getCurrentContext 为 undefined（AsyncLocalStorage 隔离生效）', async () => {
    await service.runInTenantContext(makeUserContext(), async () => undefined)

    expect(service.getCurrentContext()).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// 上下文 getter
// ---------------------------------------------------------------------------
describe('TenantAuthService 上下文 getter', () => {
  it('无上下文 → getCurrentContext 返回 undefined', () => {
    expect(service.getCurrentContext()).toBeUndefined()
  })

  it('有上下文 → getCurrentContext 返回同一对象引用', () => {
    const context = makeUserContext()

    const got = TenantContextManager.run(context, () => service.getCurrentContext())

    expect(got).toBe(context)
  })

  it('无上下文 → getCurrentTenantId 返回 undefined', () => {
    expect(service.getCurrentTenantId()).toBeUndefined()
  })

  it('有上下文 → getCurrentTenantId 返回租户 id', () => {
    const got = TenantContextManager.run(makeUserContext({ tenantId: 'tenant_7' }), () =>
      service.getCurrentTenantId()
    )

    expect(got).toBe('tenant_7')
  })

  it('无上下文 → getCurrentUserId 返回 undefined', () => {
    expect(service.getCurrentUserId()).toBeUndefined()
  })

  it('有上下文 → getCurrentUserId 返回用户 id', () => {
    const got = TenantContextManager.run(makeUserContext({ userId: 'user_42' }), () =>
      service.getCurrentUserId()
    )

    expect(got).toBe('user_42')
  })

  it('无上下文 → currentUserHasPermission 返回 false', () => {
    expect(service.currentUserHasPermission('perm_users_read')).toBe(false)
  })

  it('有上下文且持有权限 → currentUserHasPermission 返回 true', () => {
    const got = TenantContextManager.run(
      makeUserContext({ permissions: ['perm_users_read'] }),
      () => service.currentUserHasPermission('perm_users_read')
    )

    expect(got).toBe(true)
  })

  it('有上下文但未持有该权限 → currentUserHasPermission 返回 false', () => {
    const got = TenantContextManager.run(
      makeUserContext({ permissions: ['perm_users_read'] }),
      () => service.currentUserHasPermission('perm_users_delete')
    )

    expect(got).toBe(false)
  })

  it('无上下文 → currentUserIsAdmin 返回 false', () => {
    expect(service.currentUserIsAdmin()).toBe(false)
  })

  it('有上下文且 isAdmin=true → currentUserIsAdmin 返回 true', () => {
    const got = TenantContextManager.run(makeUserContext({ isAdmin: true }), () =>
      service.currentUserIsAdmin()
    )

    expect(got).toBe(true)
  })

  it('无上下文 → currentUserIsOwner 返回 false', () => {
    expect(service.currentUserIsOwner()).toBe(false)
  })

  it('有上下文且 isOwner=true → currentUserIsOwner 返回 true', () => {
    const got = TenantContextManager.run(makeUserContext({ isOwner: true }), () =>
      service.currentUserIsOwner()
    )

    expect(got).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 导出面
// ---------------------------------------------------------------------------
describe('TenantAuthService 导出面', () => {
  it('默认导出就是 TenantAuthService 类本身', () => {
    expect(defaultExport).toBe(TenantAuthService)
  })

  it('单例 tenantAuthService 是 TenantAuthService 实例', () => {
    expect(tenantAuthService).toBeInstanceOf(TenantAuthService)
  })

  it('单例与 new 出来的实例行为一致（共享同一套实现）', () => {
    expect(typeof tenantAuthService.login).toBe('function')
    expect(typeof tenantAuthService.verifyAndGetContext).toBe('function')
    expect(typeof tenantAuthService.hasPermission).toBe('function')
  })
})
