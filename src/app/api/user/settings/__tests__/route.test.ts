/**
 * Tests for /api/user/settings (new user-settings endpoint)
 * Identity = verified token only; body/query user_id must match subject.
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

import { GET, PATCH, POST } from '../route'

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

function req(method: string, opts: { token?: string | null; body?: unknown; query?: string } = {}) {
  const headers = new Headers()
  if (opts.token !== null && opts.token !== undefined) headers.set('authorization', `Bearer ${opts.token}`)
  const init: RequestInit = { method, headers }
  if (opts.body !== undefined) { headers.set('content-type', 'application/json'); init.body = JSON.stringify(opts.body) }
  return new NextRequest(`https://example.test/api/user/settings${opts.query ?? ''}`, init)
}

function validTokenFor(sub: string) {
  mockVerify.mockImplementation(async () => ({ valid: true, payload: { sub, type: 'user', roles: [] } }))
  return 'good'
}

describe('/api/user/settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUser.mockResolvedValue(baseUser)
    mockGetPrefs.mockResolvedValue(basePrefs)
    mockUpdatePrefs.mockResolvedValue({ ...basePrefs, theme: 'dark' })
    mockCreatePrefs.mockResolvedValue(basePrefs)
    mockUpdateUser.mockResolvedValue(baseUser)
  })

  it('GET without token → 401', async () => {
    const res = await GET(req('GET', { token: null }))
    expect(res.status).toBe(401)
  })

  it('GET returns aggregated settings (defaults mapping incl. language/notifications)', async () => {
    validTokenFor('user-1')
    const res = await GET(req('GET', { token: 'good' }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.settings.email).toBe('test@example.com')
    expect(body.settings.theme).toBe('light')
    expect(body.settings.language).toBe('zh')
    expect(body.settings.notifications).toEqual({ enabled: true, sound: true, email: false, push: true })
    expect(body.settings.preferences.compactMode).toBe(false)
  })

  it('GET with mismatched user_id → 403 and no data-layer access', async () => {
    validTokenFor('user-1')
    const res = await GET(req('GET', { token: 'good', query: '?user_id=victim' }))
    expect(res.status).toBe(403)
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it('GET for unknown user → 404', async () => {
    validTokenFor('user-9')
    mockGetUser.mockResolvedValue(null)
    const res = await GET(req('GET', { token: 'good' }))
    expect(res.status).toBe(404)
  })

  it('GET returns defaults when no preference row exists', async () => {
    validTokenFor('user-1')
    mockGetPrefs.mockResolvedValue(null)
    const res = await GET(req('GET', { token: 'good' }))
    const body = await res.json()
    expect(body.settings.theme).toBe('system')
    expect(body.settings.language).toBe('zh')
  })

  it('PATCH theme=dark persists via preference store for token subject', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'dark' } }))
    expect(res.status).toBe(200)
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', expect.objectContaining({ theme: 'dark' }))
  })

  it('PATCH invalid theme → 400 with details', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'invalid-theme' } }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toBe('Invalid settings data')
    expect(body.details.theme).toBeDefined()
    expect(mockUpdatePrefs).not.toHaveBeenCalled()
  })

  it('PATCH invalid language → 400 Invalid language code + validLanguages', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { language: 'xx' } }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toBe('Invalid language code')
    expect(body.validLanguages).toContain('zh')
    expect(body.validLanguages).toContain('en')
  })

  it('PATCH notifications partial merge keeps only sent keys', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { notifications: { email: true } } }))
    expect(res.status).toBe(200)
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', { email_notifications: true })
  })

  it('PATCH extended fields (dateFormat/timeFormat/preferences) go to user metadata, not preference store', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', {
      token: 'good',
      body: { dateFormat: 'DD/MM/YYYY', timeFormat: '12h', preferences: { compactMode: true }, bio: 'hi' },
    }))
    expect(res.status).toBe(200)
    const meta = mockUpdateUser.mock.calls[0][1].metadata
    expect(meta.settings.dateFormat).toBe('DD/MM/YYYY')
    expect(meta.settings.timeFormat).toBe('12h')
    expect(meta.settings.preferences.compactMode).toBe(true)
    expect(meta.bio).toBe('hi')
  })

  it('PATCH invalid email format → 400', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { email: 'invalid-email' } }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toBe('Invalid email format')
  })

  it('PATCH changing email to a different valid address → 400 (immutable)', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { email: 'new@example.com' } }))
    expect(res.status).toBe(400)
    expect(mockUpdateUser).not.toHaveBeenCalled()
  })

  it('PATCH for another user (body user_id mismatch) → 403', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { user_id: 'victim', theme: 'dark' } }))
    expect(res.status).toBe(403)
  })

  it('PATCH cannot escalate role/status (unknown keys dropped)', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { theme: 'dark', role: 'admin', status: 'active', permissions: ['*'] } }))
    expect(res.status).toBe(200)
    const updatedArg = mockUpdateUser.mock.calls[0]?.[1] ?? {}
    expect(JSON.stringify(updatedArg)).not.toContain('admin')
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', { theme: 'dark' })
  })

  it('PATCH invalid timezone → 400', async () => {
    validTokenFor('user-1')
    const res = await PATCH(req('PATCH', { token: 'good', body: { timezone: 'Not/AZone' } }))
    expect(res.status).toBe(400)
  })

  it('POST resets preferences to defaults', async () => {
    validTokenFor('user-1')
    const res = await POST(req('POST', { token: 'good', body: {} }))
    expect(res.status).toBe(200)
    expect(mockUpdatePrefs).toHaveBeenCalledWith('user-1', expect.objectContaining({ theme: 'system', locale: 'zh' }))
  })
})
