/**
 * Vendor copy regression tests for admin route authentication.
 *
 * 这些路由曾使用 stub `checkAuth()`：只检查 Bearer token 非空就把
 * `userId` 硬编码为 'admin' 放行。如今统一改用 vendor 本地的
 * `@/lib/api/admin-auth` `checkAdminAuth()`（语义与 canonical
 * `src/lib/api/admin-auth.ts` 一致）：真实 JWT 验签 + admin 角色判定。
 *
 * 覆盖：rules/[id] GET、statistics GET、security/blacklist GET/POST。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const mockFindAll = vi.fn()
const mockFindById = vi.fn()
const mockUpdate = vi.fn()
const mockDelete = vi.fn()
const mockGetStats = vi.fn()
const mockBlacklistFindAll = vi.fn()
const mockBlacklistCreate = vi.fn()
const mockAuditCreate = vi.fn()

vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitRules: {
      findAll: (...args: unknown[]) => mockFindAll(...args),
      findById: (...args: unknown[]) => mockFindById(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
      delete: (...args: unknown[]) => mockDelete(...args),
      getStatistics: (...args: unknown[]) => mockGetStats(...args),
    },
    blacklist: {
      findAll: (...args: unknown[]) => mockBlacklistFindAll(...args),
      create: (...args: unknown[]) => mockBlacklistCreate(...args),
    },
    rateLimitEvents: {
      db: {
        prepare: () => ({
          get: () => ({ total: 0, allowed: 0, blocked: 0, violations: 0, last_violation: null }),
          all: () => [],
        }),
      },
    },
    auditLog: {
      create: (...args: unknown[]) => mockAuditCreate(...args),
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

import { GET as rulesIdGET } from '@/app/api/admin/rate-limit/rules/[id]/route'
import { GET as statisticsGET } from '@/app/api/admin/rate-limit/statistics/route'
import { GET as blacklistGET, POST as blacklistPOST } from '@/app/api/admin/security/blacklist/route'
import { verify } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>

function requestWithAuth(url: string, authHeader?: string, init?: NextRequestInit): NextRequest {
  const headers = new Headers(init?.headers as HeadersInit | undefined)
  if (authHeader !== undefined) {
    headers.set('authorization', authHeader)
  }
  return new NextRequest(url, { ...init, headers: headers as HeadersInit })
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function adminPayload(overrides: Record<string, unknown> = {}) {
  return {
    sub: 'admin-user-1',
    email: 'admin@example.com',
    role: 'admin',
    type: 'user',
    ...overrides,
  }
}

function validResult(overrides: Partial<TokenVerifyResult> = {}): TokenVerifyResult {
  return { valid: true, payload: adminPayload() as TokenVerifyResult['payload'], ...overrides }
}

const RULE_ID = '1793173885649-abc123def'
const URL_RULE_ID = `http://localhost/api/admin/rate-limit/rules/${RULE_ID}`
const URL_STATS = 'http://localhost/api/admin/rate-limit/statistics'
const URL_BLACKLIST = 'http://localhost/api/admin/security/blacklist'

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('vendor admin routes auth (shared checkAdminAuth)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue(validResult())
    mockFindById.mockResolvedValue({
      id: RULE_ID,
      name: 'rule',
      pattern: 'x',
      algorithm: 'token-bucket',
      windowMs: 1000,
      maxRequests: 10,
      keyType: 'ip',
      enabled: true,
    })
    mockFindAll.mockResolvedValue([])
    mockGetStats.mockResolvedValue({ totalRules: 0, activeRules: 0 })
    mockBlacklistFindAll.mockResolvedValue([])
    mockBlacklistCreate.mockResolvedValue({ id: 'bl-1', type: 'ip', value: '1.2.3.4' })
    mockAuditCreate.mockResolvedValue({ id: 'audit-1' })
  })

  it('missing Authorization header -> 401 (all covered routes)', async () => {
    expect((await rulesIdGET(requestWithAuth(URL_RULE_ID), { params: { id: RULE_ID } })).status).toBe(401)
    expect((await statisticsGET(requestWithAuth(URL_STATS))).status).toBe(401)
    expect((await blacklistGET(requestWithAuth(URL_BLACKLIST))).status).toBe(401)
    expect(
      (
        await blacklistPOST(
          requestWithAuth(URL_BLACKLIST, undefined, {
            method: 'POST',
            body: JSON.stringify({ type: 'ip', value: '1.2.3.4', reason: 'test' }),
          })
        )
      ).status
    ).toBe(401)
    expect(mockedVerify).not.toHaveBeenCalled()
  })

  it('any non-empty Bearer string is no longer accepted as admin', async () => {
    mockedVerify.mockResolvedValue({ valid: false, error: 'Invalid token' })
    const res = await rulesIdGET(requestWithAuth(URL_RULE_ID, 'Bearer literally-anything'), {
      params: { id: RULE_ID },
    })
    expect(res.status).toBe(401)
    expect(mockFindById).not.toHaveBeenCalled()
  })

  it('valid JWT but non-admin role -> 403', async () => {
    mockedVerify.mockResolvedValue(
      validResult({ payload: adminPayload({ role: 'user' }) as TokenVerifyResult['payload'] })
    )
    expect(
      (await rulesIdGET(requestWithAuth(URL_RULE_ID, 'Bearer user-token'), { params: { id: RULE_ID } })).status
    ).toBe(403)
    expect((await statisticsGET(requestWithAuth(URL_STATS, 'Bearer user-token'))).status).toBe(403)
    expect((await blacklistGET(requestWithAuth(URL_BLACKLIST, 'Bearer user-token'))).status).toBe(403)
    expect(mockFindById).not.toHaveBeenCalled()
  })

  it('roles array containing admin is accepted', async () => {
    mockedVerify.mockResolvedValue(
      validResult({
        payload: adminPayload({ role: 'user', roles: ['admin'] }) as TokenVerifyResult['payload'],
      })
    )
    expect((await statisticsGET(requestWithAuth(URL_STATS, 'Bearer user-token'))).status).toBe(200)
  })

  it('valid admin JWT -> allowed; audit records the real payload.sub, not hardcoded admin', async () => {
    mockedVerify.mockResolvedValue(
      validResult({
        payload: adminPayload({ sub: 'real-user-42' }) as TokenVerifyResult['payload'],
      })
    )

    expect(
      (await rulesIdGET(requestWithAuth(URL_RULE_ID, 'Bearer admin-token'), { params: { id: RULE_ID } })).status
    ).toBe(200)

    await blacklistPOST(
      requestWithAuth(URL_BLACKLIST, 'Bearer admin-token', {
        method: 'POST',
        body: JSON.stringify({ type: 'ip', value: '1.2.3.4', reason: 'test' }),
      })
    )

    expect(mockBlacklistCreate).toHaveBeenCalled()
    expect(mockBlacklistCreate).toHaveBeenCalledWith(expect.anything(), 'real-user-42')
    expect(mockAuditCreate).toHaveBeenCalled()
    expect(JSON.stringify(mockAuditCreate.mock.calls[0])).toContain('real-user-42')
  })
})
