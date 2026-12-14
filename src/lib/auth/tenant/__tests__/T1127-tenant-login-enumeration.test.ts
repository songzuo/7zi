/**
 * @fileoverview 租户登录账号枚举回归测试 — T1127。
 *
 * 被测对象：`src/lib/auth/tenant/service.ts` 的 `TenantAuthService.login`
 *
 * 缺陷（修复前）：登录分支顺序为
 *   查用户 → 用户不存在（dummy verify）→ **用户非 ACTIVE 直接返回 USER_INACTIVE** → 才校验密码
 * 攻击者用**任意密码**登录一个**已停用**账号，会拿到与「账号不存在 / 密码错」
 * 不同的错误码（USER_INACTIVE vs INVALID_CREDENTIALS），
 * 从而枚举出哪些邮箱已注册 —— 与同文件已有的 dummy-hash 时序防护自相矛盾。
 *
 * 修复方向：
 *   1. 「用户状态非 ACTIVE」判定移到**密码校验之后**；
 *   2. 「用户不存在」路径**保持**调用 `verifyPasswordWithDummyHash`（时序防护不变量）；
 *   3. 「用户不存在」与「密码错误」两条路径的 `error` 文案与 `errorCode` **完全一致**；
 *   4. 密码正确但账号非 ACTIVE → 仍返回 `USER_INACTIVE`。
 *
 * 桩点边界（全部为外部边界，被测模块内部逻辑全真跑）：
 *   - `../../repository` → getUserByEmail / createUserToken / updateLastLogin / verifyPassword（DB + KDF 边界）
 *   - `../../password`   → verifyPasswordWithDummyHash（KDF 边界）
 *   - `../../../tenant/service` → tenantService（DB 边界）
 *   - `../../../logger`  → logger（副作用输出边界）
 *   - `../cross-tenant`  → crossTenantAccessControl（纯委托）
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

import type { User } from '../../types'
import type {
  Tenant,
  TenantContext,
  TenantMemberRole as TenantMemberRoleType,
} from '../../../tenant/types'
import type { TenantLoginResponse } from '../types'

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
    (userId: string, request: { targetTenantId: string }) => Promise<unknown>
  >(),
  mockInviteToTenant: vi.fn<
    (inviterContext: unknown, request: unknown) => Promise<unknown>
  >(),
  mockAcceptInvite: vi.fn<
    (userId: string, token: string) => Promise<{ success: boolean; error?: string }>
  >(),
  mockTransferUser: vi.fn<
    (adminContext: unknown, request: unknown) => Promise<unknown>
  >(),
  mockGetPendingInvites: vi.fn<(userId: string) => Promise<unknown>>(),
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

// ---- 跨租户协调器（service.ts 只做转发）----
vi.mock('../cross-tenant', () => ({
  crossTenantAccessControl: {
    switchTenant: mockSwitchTenant,
    inviteToTenant: mockInviteToTenant,
    acceptInvite: mockAcceptInvite,
    transferUser: mockTransferUser,
    getPendingInvites: mockGetPendingInvites,
  },
}))

import { TenantAuthService } from '../service'
import { UserStatus, UserRole } from '../../types'
import {
  TenantStatus,
  TenantPlan,
  TenantMemberRole,
  TenantIsolationMode,
} from '../../../tenant/types'

// ---------------------------------------------------------------------------
// 夹具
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
// A. 「用户不存在」路径 —— 时序防护不变量 + 统一文案
// ---------------------------------------------------------------------------
describe('T1127 · 账号不存在路径（时序防护 + 统一文案）', () => {
  it('用户不存在 → INVALID_CREDENTIALS', async () => {
    // 锁定：账号不存在与密码错共用同一错误码
    mockGetUserByEmail.mockResolvedValue(null)

    const res = expectFailure(await service.login({
      email: 'nobody@example.com',
      password: 'whatever',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
    expect(res.error).toBe('Invalid email or password')
  })

  it('用户不存在 → 必须调用 verifyPasswordWithDummyHash（时序防护不变量，修复后仍成立）', async () => {
    // 锁定：修复不得破坏 dummy-hash 调用
    mockGetUserByEmail.mockResolvedValue(null)

    await service.login({ email: 'nobody@example.com', password: 'secret-pw' })

    expect(mockVerifyPasswordWithDummyHash).toHaveBeenCalledTimes(1)
    expect(mockVerifyPasswordWithDummyHash).toHaveBeenCalledWith('secret-pw')
  })

  it('用户不存在 → 不调用 verifyPassword（没有真实哈希可校验）', async () => {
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

  it('用户不存在 → 返回对象结构与「密码错误」路径完全一致（除 errorCode 同值外无差异）', async () => {
    // 锁定：两条路径的失败响应形状一致，攻击者无法通过响应结构区分
    mockGetUserByEmail.mockResolvedValue(null)
    const notFound = expectFailure(await service.login({
      email: 'nobody@example.com',
      password: 'wrong-pw',
    }))

    mockGetUserByEmail.mockResolvedValue(makeUser())
    mockVerifyPassword.mockReturnValue(false)
    const wrongPw = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(Object.keys(notFound).sort()).toEqual(Object.keys(wrongPw).sort())
    expect(notFound.error).toBe(wrongPw.error)
    expect(notFound.errorCode).toBe(wrongPw.errorCode)
  })
})

// ---------------------------------------------------------------------------
// B. 「非 ACTIVE + 密码错误」→ 必须与「不存在」完全同码（核心回归）
// ---------------------------------------------------------------------------
describe('T1127 · 非 ACTIVE 账号 + 密码错误（账号枚举防线）', () => {
  it('INACTIVE + 密码错误 → INVALID_CREDENTIALS（修复前是 USER_INACTIVE）', async () => {
    // 核心回归：修复前该用例为红（返回 USER_INACTIVE）
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
  })

  it('INACTIVE + 密码错误 → error 文案为 "Invalid email or password"（不再泄露账号状态）', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.error).toBe('Invalid email or password')
  })

  it('SUSPENDED + 密码错误 → INVALID_CREDENTIALS', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
  })

  it('PENDING + 密码错误 → INVALID_CREDENTIALS', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.PENDING }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
  })

  it('DELETED + 密码错误 → INVALID_CREDENTIALS', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.DELETED }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
  })

  it('非 ACTIVE + 密码错误 → 确实执行了 verifyPassword（状态判定在密码校验之后）', async () => {
    // 锁定分支顺序：先校验密码，再判定状态
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockVerifyPassword).toHaveBeenCalledTimes(1)
    expect(mockVerifyPassword).toHaveBeenCalledWith('wrong-pw', 'hashed-password')
  })

  it('非 ACTIVE + 密码错误 → 不调用 verifyPasswordWithDummyHash（用户存在，走真哈希校验）', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockVerifyPasswordWithDummyHash).not.toHaveBeenCalled()
  })

  it('非 ACTIVE + 密码错误 → 不创建 token、不更新最后登录时间', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockCreateUserToken).not.toHaveBeenCalled()
    expect(mockUpdateLastLogin).not.toHaveBeenCalled()
  })

  it('非 ACTIVE + 密码错误 → 记录 logger.info("Login failed: invalid password")', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    await service.login({ email: 'alice@example.com', password: 'wrong-pw' })

    expect(mockLoggerInfo).toHaveBeenCalledWith(
      'Login failed: invalid password',
      { userId: 'user_1' }
    )
  })

  it('非 ACTIVE + 密码错误 → 不抛异常、不泄露状态信息（error 不含 "not active"）', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.error).not.toContain('not active')
  })
})

// ---------------------------------------------------------------------------
// C. 「非 ACTIVE + 密码正确」→ 保留 USER_INACTIVE 语义
// ---------------------------------------------------------------------------
describe('T1127 · 非 ACTIVE 账号 + 密码正确（保留 USER_INACTIVE）', () => {
  it('INACTIVE + 密码正确 → USER_INACTIVE', async () => {
    // 锁定：账号确实存在且使用者知道密码 → 告知状态不构成枚举
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(true)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
    expect(res.error).toBe('Account is not active')
  })

  it('SUSPENDED + 密码正确 → USER_INACTIVE（只认 ACTIVE）', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }))
    mockVerifyPassword.mockReturnValue(true)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
  })

  it('PENDING + 密码正确 → USER_INACTIVE', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.PENDING }))
    mockVerifyPassword.mockReturnValue(true)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
  })

  it('DELETED + 密码正确 → USER_INACTIVE', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.DELETED }))
    mockVerifyPassword.mockReturnValue(true)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(res.errorCode).toBe('USER_INACTIVE')
  })

  it('非 ACTIVE + 密码正确 → 执行了 verifyPassword 后才判定状态', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(true)

    await service.login({ email: 'alice@example.com', password: 'secret-pw' })

    expect(mockVerifyPassword).toHaveBeenCalledTimes(1)
  })

  it('非 ACTIVE + 密码正确 → 不创建 token、不更新最后登录时间', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(true)

    await service.login({ email: 'alice@example.com', password: 'secret-pw' })

    expect(mockCreateUserToken).not.toHaveBeenCalled()
    expect(mockUpdateLastLogin).not.toHaveBeenCalled()
  })

  it('非 ACTIVE + 密码正确 → 不调用 verifyPasswordWithDummyHash', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(true)

    await service.login({ email: 'alice@example.com', password: 'secret-pw' })

    expect(mockVerifyPasswordWithDummyHash).not.toHaveBeenCalled()
  })

  it('非 ACTIVE + 密码正确 → 不查租户上下文（状态失败发生在租户解析之前）', async () => {
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))
    mockVerifyPassword.mockReturnValue(true)

    await service.login({ email: 'alice@example.com', password: 'secret-pw' })

    expect(mockGetTenantContext).not.toHaveBeenCalled()
    expect(mockListUserTenants).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// D. ACTIVE 用户路径不受影响
// ---------------------------------------------------------------------------
describe('T1127 · ACTIVE 用户路径不受影响', () => {
  it('ACTIVE + 密码错误 → INVALID_CREDENTIALS', async () => {
    mockVerifyPassword.mockReturnValue(false)

    const res = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    expect(res.errorCode).toBe('INVALID_CREDENTIALS')
    expect(res.error).toBe('Invalid email or password')
  })

  it('ACTIVE + 密码正确 → 登录成功并签发 token', async () => {
    const res = expectSuccess(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    }))

    expect(res.success).toBe(true)
    expect(typeof res.token).toBe('string')
    expect(res.token.length).toBeGreaterThan(0)
  })

  it('ACTIVE + 密码正确 → 更新最后登录时间', async () => {
    await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
      tenantId: 'tenant_1',
    })

    expect(mockUpdateLastLogin).toHaveBeenCalledWith('user_1')
  })
})

// ---------------------------------------------------------------------------
// E. 枚举探测模拟：用任意密码扫一批邮箱，停用账号不得被单独标记出来
// ---------------------------------------------------------------------------
describe('T1127 · 账号枚举探测模拟', () => {
  it('用任意密码扫 3 个邮箱（1 个不存在 / 1 个 ACTIVE / 1 个 INACTIVE）→ 三者错误码与文案完全一致', async () => {
    // 模拟攻击者：只用一个错误密码，对一批邮箱探测
    const registered = new Map<string, User>([
      ['active@example.com', makeUser({ id: 'u_active', email: 'active@example.com' })],
      ['inactive@example.com', makeUser({
        id: 'u_inactive',
        email: 'inactive@example.com',
        status: UserStatus.INACTIVE,
      })],
    ])

    mockGetUserByEmail.mockImplementation(async (email: string) => registered.get(email) ?? null)
    mockVerifyPassword.mockReturnValue(false)

    const probes = ['nobody@example.com', 'active@example.com', 'inactive@example.com']
    const results = []
    for (const email of probes) {
      results.push(expectFailure(await service.login({ email, password: 'wrong-pw' })))
    }

    // 三条路径的 errorCode / error 必须完全一致 → 无法据此判断邮箱是否注册
    expect(new Set(results.map(r => r.errorCode)).size).toBe(1)
    expect(new Set(results.map(r => r.error)).size).toBe(1)
    expect(results.every(r => r.errorCode === 'INVALID_CREDENTIALS')).toBe(true)
  })

  it('扫描过程中「不存在」的邮箱仍会触发 dummy-hash（每次探测都做等量 KDF 工作）', async () => {
    // 锁定：修复不得为了枚举防护而跳过 dummy verify
    mockGetUserByEmail.mockResolvedValue(null)

    await service.login({ email: 'nobody@example.com', password: 'wrong-pw' })
    await service.login({ email: 'nobody2@example.com', password: 'wrong-pw' })

    expect(mockVerifyPasswordWithDummyHash).toHaveBeenCalledTimes(2)
  })

  it('只有「密码正确 + 非 ACTIVE」这一条才会返回 USER_INACTIVE（枚举需先知道密码）', async () => {
    // 锁定：USER_INACTIVE 不再是「任意密码即可触达」的信号
    mockGetUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.INACTIVE }))

    mockVerifyPassword.mockReturnValue(false)
    const wrongPw = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'wrong-pw',
    }))

    mockVerifyPassword.mockReturnValue(true)
    const rightPw = expectFailure(await service.login({
      email: 'alice@example.com',
      password: 'secret-pw',
    }))

    expect(wrongPw.errorCode).toBe('INVALID_CREDENTIALS')
    expect(rightPw.errorCode).toBe('USER_INACTIVE')
  })
})
