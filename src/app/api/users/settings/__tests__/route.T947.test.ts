/**
 * T947: Direct route-level tests for src/app/api/users/settings/route.ts.
 * This file is the sole genuinely zero-direct-test route by import analysis:
 * it is a one-line re-export alias (`export { GET, PATCH, PUT, POST } from
 * '@/app/api/user/settings/route'`). Implementation is covered via
 * user/settings, but this alias path itself had no direct import in any test.
 * These tests import the alias module itself and pin its forwarding parity.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({ verify: (...a: unknown[]) => mockVerify(...a) }))

const mockInit = vi.fn(), mockGetPrefs = vi.fn(), mockCreatePrefs = vi.fn(), mockUpdatePrefs = vi.fn()
vi.mock('@/lib/db/user-preferences', () => ({
  initializeUserPreferencesTable: (...a: unknown[]) => mockInit(...a),
  getUserPreferences: (...a: unknown[]) => mockGetPrefs(...a),
  createUserPreferences: (...a: unknown[]) => mockCreatePrefs(...a),
  updateUserPreferences: (...a: unknown[]) => mockUpdatePrefs(...a),
  deleteUserPreferences: vi.fn(),
}))

const mockGetUser = vi.fn(), mockUpdateUser = vi.fn()
vi.mock('@/lib/auth/repository', () => ({
  getUserById: (...a: unknown[]) => mockGetUser(...a),
  updateUser: (...a: unknown[]) => mockUpdateUser(...a),
}))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))

import { GET, PATCH, PUT, POST } from '../route'
import * as canonical from '@/app/api/user/settings/route'

const baseUser = {
  id: 'user-1', email: 'test@example.com', name: 'testuser', avatar: undefined,
  status: 'active', metadata: {},
  createdAt: new Date('2024-01-01T00:00:00Z'), updatedAt: new Date('2024-01-02T00:00:00Z'),
}
const basePrefs = {
  user_id: 'user-1', locale: 'zh', theme: 'light', timezone: 'Europe/Berlin',
  notifications_enabled: true, email_notifications: false, sound_enabled: true,
  created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z',
}
const LEAK = 'T947_SECRET_DB_PATH_/var/lib/7zi/prod.db password=hunter2'

function req(method: string, opts: { token?: string | null; body?: unknown; rawBody?: string } = {}) {
  const headers = new Headers()
  if (opts.token !== null && opts.token !== undefined) headers.set('authorization', `Bearer ${opts.token}`)
  const init: RequestInit = { method, headers }
  if (opts.rawBody !== undefined) { headers.set('content-type', 'application/json'); init.body = opts.rawBody }
  else if (opts.body !== undefined) { headers.set('content-type', 'application/json'); init.body = JSON.stringify(opts.body) }
  return new NextRequest('https://example.test/api/users/settings', init)
}
function validTokenFor(sub: string) {
  mockVerify.mockImplementation(async () => ({ valid: true, payload: { sub, type: 'user', roles: [] } }))
  return 'good'
}

describe('T947 /api/users/settings alias route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUser.mockResolvedValue(baseUser)
    mockGetPrefs.mockResolvedValue(basePrefs)
    mockUpdatePrefs.mockResolvedValue({ ...basePrefs, theme: 'dark' })
    mockCreatePrefs.mockResolvedValue(basePrefs)
    mockUpdateUser.mockResolvedValue(baseUser)
  })

  it('exposes exactly the canonical handlers (alias parity, same references)', () => {
    expect(GET).toBe(canonical.GET)
    expect(PATCH).toBe(canonical.PATCH)
    expect(PUT).toBe(canonical.PUT)
    expect(POST).toBe(canonical.POST)
  })

  it('GET success → 200 aggregated settings via alias', async () => {
    validTokenFor('user-1')
    const res = await GET(req('GET', { token: 'good' }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.settings.email).toBe('test@example.com')
    expect(body.settings.theme).toBe('light')
  })

  it('GET without token → 401 (unauthorized)', async () => {
    const res = await GET(req('GET', { token: null }))
    expect(res.status).toBe(401)
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it('GET with invalid token → 401', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(req('GET', { token: 'bogus' }))
    expect(res.status).toBe(401)
  })

  it('PATCH param error (invalid theme) → 400, no persistence', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'nope' } }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.details.theme).toBeDefined()
    expect(mockUpdatePrefs).not.toHaveBeenCalled()
  })

  it('PATCH malformed JSON body → 400', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', rawBody: '{bad json' }))
    expect(res.status).toBe(400)
  })

  it('PATCH success (valid theme) → 200 via alias incl. PUT', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'dark' } }))
    expect(res.status).toBe(200)
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', { theme: 'dark' })
    mockClear()
    const res2 = await PUT(req('PUT', { token: 'good', body: { theme: 'dark' } }))
    expect(res2.status).toBe(200)
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', { theme: 'dark' })
  })

  function mockClear() { mockUpdatePrefs.mockClear(); mockUpdateUser.mockClear() }

  it('GET downstream exception → 500 without leaking internals', async () => {
    validTokenFor('user-1')
    mockGetUser.mockRejectedValue(new Error(LEAK))
    const res = await GET(req('GET', { token: 'good' }))
    const text = await res.text()
    expect(res.status).toBe(500)
    expect(text).not.toContain(LEAK)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('/var/lib')
    expect(JSON.parse(text).error).toBe('Internal server error')
  })

  it('PATCH downstream exception → 500 without leaking internals', async () => {
    validTokenFor('user-1')
    mockGetUser.mockRejectedValue(new Error(LEAK))
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'dark' } }))
    const text = await res.text()
    expect(res.status).toBe(500)
    expect(text).not.toContain(LEAK)
    expect(text).not.toContain('hunter2')
  })

  it('POST downstream exception → 500 without leaking internals', async () => {
    validTokenFor('user-1')
    mockGetUser.mockRejectedValue(new Error(LEAK))
    const res = await POST(req('POST', { token: 'good', body: {} }))
    const text = await res.text()
    expect(res.status).toBe(500)
    expect(text).not.toContain(LEAK)
  })
})
