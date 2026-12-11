import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  fetchUserSettings,
  patchUserSettings,
  resetUserSettings,
  changePassword,
  SettingsUnavailableError,
  SettingsApiError,
} from '../user-settings-api'

interface FetchCall {
  url: string
  init?: RequestInit
}

function jsonResponse(status: number, body: unknown, okOverride?: boolean): Response {
  return {
    status,
    ok: okOverride ?? (status >= 200 && status < 300),
    json: () => Promise.resolve(body),
  } as Response
}

function brokenJsonResponse(status: number): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: () => Promise.reject(new Error('invalid json')),
  } as Response
}

const calls: FetchCall[] = []

function mockFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return handler(url, init)
    }),
  )
}

function lastInit(): RequestInit {
  const call = calls[calls.length - 1]
  if (!call?.init) throw new Error('expected a fetch call with init')
  return call.init
}

describe('error classes', () => {
  it('SettingsUnavailableError carries name, message, optional status', () => {
    const err = new SettingsUnavailableError('down', 503)
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('SettingsUnavailableError')
    expect(err.message).toBe('down')
    expect(err.status).toBe(503)
  })

  it('SettingsUnavailableError status is optional', () => {
    const err = new SettingsUnavailableError('network unavailable')
    expect(err.status).toBeUndefined()
  })

  it('SettingsApiError carries status and details', () => {
    const err = new SettingsApiError('bad', 400, { bio: 'too long' })
    expect(err.name).toBe('SettingsApiError')
    expect(err.status).toBe(400)
    expect(err.details).toEqual({ bio: 'too long' })
  })

  it('SettingsApiError details optional', () => {
    const err = new SettingsApiError('nope', 403)
    expect(err.details).toBeUndefined()
  })

  it('the two error types are distinguishable via instanceof', () => {
    const a = new SettingsUnavailableError('x')
    const b = new SettingsApiError('x', 400)
    expect(a).not.toBeInstanceOf(SettingsApiError)
    expect(b).not.toBeInstanceOf(SettingsUnavailableError)
  })
})

describe('fetchUserSettings', () => {
  beforeEach(() => {
    calls.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it('GETs /api/user/settings same-origin and returns settings', async () => {
    mockFetch(async () => jsonResponse(200, { settings: { username: 'ada', theme: 'dark' } }))
    await expect(fetchUserSettings()).resolves.toEqual({ username: 'ada', theme: 'dark' })
    expect(calls[0]?.url).toBe('/api/user/settings')
    expect(lastInit().method).toBe('GET')
    expect(lastInit().credentials).toBe('same-origin')
    expect(lastInit().body).toBeUndefined()
  })

  it('401 throws SettingsUnavailableError with status', async () => {
    mockFetch(async () => jsonResponse(401, { error: 'unauthorized' }))
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).status).toBe(401)
    expect((err as SettingsUnavailableError).message).toBe('unauthorized')
  })

  it('404 without error body falls back to generated message', async () => {
    mockFetch(async () => jsonResponse(404, {}))
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).message).toBe('settings unavailable (404)')
  })

  it('500 throws SettingsUnavailableError', async () => {
    mockFetch(async () => jsonResponse(500, { error: 'boom' }))
    await expect(fetchUserSettings()).rejects.toBeInstanceOf(SettingsUnavailableError)
  })

  it('400 throws SettingsApiError with details', async () => {
    mockFetch(async () =>
      jsonResponse(400, { error: 'invalid', details: { theme: 'bad value' } }),
    )
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsApiError)
    expect((err as SettingsApiError).details).toEqual({ theme: 'bad value' })
  })

  it('403 throws SettingsApiError', async () => {
    mockFetch(async () => jsonResponse(403, { error: 'forbidden' }))
    await expect(fetchUserSettings()).rejects.toBeInstanceOf(SettingsApiError)
  })

  it('network failure throws SettingsUnavailableError network unavailable', async () => {
    mockFetch(async () => {
      throw new TypeError('Failed to fetch')
    })
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).message).toBe('network unavailable')
    expect((err as SettingsUnavailableError).status).toBeUndefined()
  })

  it('200 with missing settings throws SettingsUnavailableError empty response', async () => {
    mockFetch(async () => jsonResponse(200, {}))
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).message).toBe('empty settings response')
    expect((err as SettingsUnavailableError).status).toBe(200)
  })

  it('200 with broken JSON body is treated as empty payload', async () => {
    mockFetch(async () => brokenJsonResponse(200))
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).message).toBe('empty settings response')
  })

  it('error status with broken JSON still classifies by status', async () => {
    mockFetch(async () => brokenJsonResponse(401))
    const err = await fetchUserSettings().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SettingsUnavailableError)
    expect((err as SettingsUnavailableError).message).toBe('settings unavailable (401)')
  })
})

describe('patchUserSettings / resetUserSettings', () => {
  beforeEach(() => {
    calls.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it('PATCH sends JSON body with content-type and returns server settings', async () => {
    mockFetch(async () => jsonResponse(200, { settings: { bio: 'new bio' } }))
    await expect(patchUserSettings({ bio: 'new bio' })).resolves.toEqual({ bio: 'new bio' })
    expect(lastInit().method).toBe('PATCH')
    expect(lastInit().headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(lastInit().body))).toEqual({ bio: 'new bio' })
  })

  it('PATCH with empty patch still sends {} body (truthy object)', async () => {
    mockFetch(async () => jsonResponse(200, { settings: { username: 'u' } }))
    await patchUserSettings({})
    expect(lastInit().body).toBe('{}')
  })

  it('PATCH 400 surfaces details and does not fall back', async () => {
    mockFetch(async () => jsonResponse(400, { error: 'bad', details: { nickname: 'short' } }))
    await expect(patchUserSettings({ nickname: 'x' })).rejects.toBeInstanceOf(SettingsApiError)
  })

  it('reset POSTs empty object to settings endpoint', async () => {
    mockFetch(async () => jsonResponse(200, { settings: { theme: 'light' } }))
    await expect(resetUserSettings()).resolves.toEqual({ theme: 'light' })
    expect(calls[0]?.url).toBe('/api/user/settings')
    expect(lastInit().method).toBe('POST')
    expect(lastInit().body).toBe('{}')
    expect(lastInit().headers).toEqual({ 'Content-Type': 'application/json' })
  })

  it('reset network failure throws SettingsUnavailableError', async () => {
    mockFetch(async () => {
      throw new Error('offline')
    })
    await expect(resetUserSettings()).rejects.toBeInstanceOf(SettingsUnavailableError)
  })
})

describe('changePassword', () => {
  beforeEach(() => {
    calls.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it('POSTs to change-password endpoint and resolves void on 200', async () => {
    mockFetch(async () => jsonResponse(200, {}))
    await expect(
      changePassword({ currentPassword: 'old', newPassword: 'newpass123' }),
    ).resolves.toBeUndefined()
    expect(calls[0]?.url).toBe('/api/auth/change-password')
    expect(lastInit().method).toBe('POST')
    expect(JSON.parse(String(lastInit().body))).toEqual({
      currentPassword: 'old',
      newPassword: 'newpass123',
    })
  })

  it('400 throws SettingsApiError with details', async () => {
    mockFetch(async () =>
      jsonResponse(400, { error: 'weak', details: { newPassword: 'too short' } }),
    )
    const err = await changePassword({ currentPassword: 'a', newPassword: 'b' }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(SettingsApiError)
    expect((err as SettingsApiError).details).toEqual({ newPassword: 'too short' })
  })

  it('401 throws SettingsUnavailableError', async () => {
    mockFetch(async () => jsonResponse(401, { error: 'nope' }))
    await expect(changePassword({ currentPassword: 'a', newPassword: 'b' })).rejects.toBeInstanceOf(
      SettingsUnavailableError,
    )
  })

  it('network failure throws SettingsUnavailableError', async () => {
    mockFetch(async () => {
      throw new Error('down')
    })
    const err = await changePassword({ currentPassword: 'a', newPassword: 'b' }).catch(
      (e: unknown) => e,
    )
    expect((err as SettingsUnavailableError).message).toBe('network unavailable')
  })

  it('no user_id is ever sent in settings requests', async () => {
    mockFetch(async () => jsonResponse(200, { settings: {} }))
    await fetchUserSettings()
    await patchUserSettings({ bio: 'x' })
    for (const call of calls) {
      const body = call.init?.body
      if (typeof body === 'string') expect(body).not.toContain('user_id')
      expect(call.url).not.toContain('user_id')
    }
  })
})
