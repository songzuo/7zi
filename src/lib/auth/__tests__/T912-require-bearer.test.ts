import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'
import { requireBearerAuth } from '../require-bearer'
import { authenticateToken } from '../service'
import type { UserContext } from '../types'

vi.mock('../service', () => ({ authenticateToken: vi.fn() }))

const mockAuth = vi.mocked(authenticateToken)
const ctx: UserContext = {
  userId: 'u-1', email: 'a@b.c', role: 'admin', roles: [], permissions: ['read'],
} as unknown as UserContext

function req(auth: string | null): NextRequest {
  return { headers: { get: (n: string) => (n === 'authorization' ? auth : null) } } as unknown as NextRequest
}

describe('T912 requireBearerAuth', () => {
  beforeEach(() => vi.clearAllMocks())

  it('missing header -> 401 Missing, authenticate not called', async () => {
    const r = await requireBearerAuth(req(null))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.response.status).toBe(401)
      await expect(r.response.json()).resolves.toEqual({ success: false, error: 'Missing or invalid Authorization header' })
    }
    expect(mockAuth).not.toHaveBeenCalled()
  })
  it('non-Bearer scheme -> 401', async () => {
    const r = await requireBearerAuth(req('Basic abc'))
    expect(r.ok).toBe(false); if (!r.ok) expect(r.response.status).toBe(401)
    expect(mockAuth).not.toHaveBeenCalled()
  })
  it('lowercase bearer -> 401 (case-sensitive startsWith quirk)', async () => {
    const r = await requireBearerAuth(req('bearer tok'))
    expect(r.ok).toBe(false); expect(mockAuth).not.toHaveBeenCalled()
  })
  it('Bearer with empty token -> 401 Missing', async () => {
    const r = await requireBearerAuth(req('Bearer '))
    expect(r.ok).toBe(false)
    if (!r.ok) await expect(r.response.json()).resolves.toMatchObject({ error: 'Missing or invalid Authorization header' })
    expect(mockAuth).not.toHaveBeenCalled()
  })
  it('Bearer whitespace-only token -> 401 Missing (trim quirk)', async () => {
    const r = await requireBearerAuth(req('Bearer    '))
    expect(r.ok).toBe(false); expect(mockAuth).not.toHaveBeenCalled()
  })
  it('Bearer alone without space -> 401', async () => {
    const r = await requireBearerAuth(req('Bearer'))
    expect(r.ok).toBe(false); expect(mockAuth).not.toHaveBeenCalled()
  })
  it('valid token -> ok with context identity', async () => {
    mockAuth.mockResolvedValue({ user: {} as never, context: ctx })
    const r = await requireBearerAuth(req('Bearer good'))
    expect(r.ok).toBe(true); if (r.ok) expect(r.user).toBe(ctx)
    expect(mockAuth).toHaveBeenCalledWith('good')
  })
  it('token is trimmed before authenticate', async () => {
    mockAuth.mockResolvedValue({ user: {} as never, context: ctx })
    await requireBearerAuth(req('Bearer   spaced-token   '))
    expect(mockAuth).toHaveBeenCalledWith('spaced-token')
  })
  it('authenticate null -> 401 Invalid or expired', async () => {
    mockAuth.mockResolvedValue(null)
    const r = await requireBearerAuth(req('Bearer bad'))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.response.status).toBe(401)
      await expect(r.response.json()).resolves.toEqual({ success: false, error: 'Invalid or expired token' })
    }
  })
  it('error bodies differ: missing vs invalid', async () => {
    mockAuth.mockResolvedValue(null)
    const a = await requireBearerAuth(req(null)); const b = await requireBearerAuth(req('Bearer x'))
    if (!a.ok && !b.ok) {
      const aj = await a.response.json() as { error: string }; const bj = await b.response.json() as { error: string }
      expect(aj.error).not.toBe(bj.error)
    }
  })
  it('response content-type is json', async () => {
    const r = await requireBearerAuth(req(null))
    if (!r.ok) expect(r.response.headers.get('content-type')).toContain('application/json')
  })
  it('authenticate rejection propagates (no catch quirk)', async () => {
    mockAuth.mockRejectedValue(new Error('db down'))
    await expect(requireBearerAuth(req('Bearer t'))).rejects.toThrow('db down')
  })
  it('headers undefined-safe via optional chain -> 401', async () => {
    const r = await requireBearerAuth({} as unknown as NextRequest)
    expect(r.ok).toBe(false)
  })
  it('token with inner spaces kept after trim ends only', async () => {
    mockAuth.mockResolvedValue({ user: {} as never, context: ctx })
    await requireBearerAuth(req('Bearer a b'))
    expect(mockAuth).toHaveBeenCalledWith('a b')
  })
  it('success result has no response field', async () => {
    mockAuth.mockResolvedValue({ user: {} as never, context: ctx })
    const r = await requireBearerAuth(req('Bearer t'))
    expect(r).not.toHaveProperty('response')
  })
  it('failure result has no user field', async () => {
    const r = await requireBearerAuth(req(null))
    expect(r).not.toHaveProperty('user')
  })
})
