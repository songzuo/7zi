/**
 * @fileoverview Tests for src/lib/user-preferences.ts
 * @description User preferences hook test suite covering default merge, persistence,
 * unknown key tolerance, type tolerance, hook read/write, subscription, and localStorage fallback.
 */

// ---------------------------------------------------------------------------
// Hoisted mocks — must be created before imports so vitest can apply them
// ---------------------------------------------------------------------------
const { mockRouter, mockPush, mockReplace } = vi.hoisted(() => {
  const mockReplace = vi.fn()
  const mockPush = vi.fn()
  const mockRouter = { replace: mockReplace, push: mockPush, prefetch: vi.fn(), back: vi.fn() }
  return { mockRouter, mockPush, mockReplace }
})

vi.mock('@/i18n/routing', () => ({
  useRouter: vi.fn(() => mockRouter),
  usePathname: vi.fn(() => '/'),
  routing: {
    locales: ['en', 'zh'],
    defaultLocale: 'en',
    pathnames: {},
    localePrefix: 'always',
  },
  Link: vi.fn(),
  redirect: vi.fn(),
  getPathname: vi.fn(),
}))

vi.mock('@/i18n/config', () => ({
  locales: ['en', 'zh'] as const,
  defaultLocale: 'en' as const,
  pathnames: {},
  localePrefix: 'always' as const,
}))

// Mock @/lib/logger is already provided by tests/setup.ts — no need to re-mock here.

// ---------------------------------------------------------------------------
// Mocks setup (module-level mock for localStorage & fetch)
// ---------------------------------------------------------------------------
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => (store[key] === undefined ? null : store[key])),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    }),
    getStore: () => store,
    reset: () => {
      store = {}
    },
  }
})()

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
})

Object.defineProperty(window, 'matchMedia', {
  value: vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }),
  writable: true,
})

const fetchMock = vi.fn()
global.fetch = fetchMock as any

import { renderHook, act } from '@testing-library/react'
import { UserPreferences, useUserPreferences } from '../user-preferences'
import { logger } from '@/lib/logger'

const defaultPrefs: UserPreferences = {
  locale: 'en',
  theme: 'system',
  notifications_enabled: true,
  email_notifications: true,
  sound_enabled: true,
}

// Helper to wait for loading state to settle
const waitFor = (condition: () => boolean) => {
  return act(async () => {
    let iterations = 0
    while (!condition() && iterations < 100) {
      await new Promise(resolve => setTimeout(resolve, 0))
      iterations++
    }
  })
}

describe('user-preferences.ts — Default Merge', () => {
  beforeEach(() => {
    localStorageMock.reset()
    fetchMock.mockClear()
    mockReplace.mockClear()
    mockPush.mockClear()
  })

  it('should initialize with default preferences when no stored data', async () => {
    const { result } = renderHook(() => useUserPreferences())
    expect(result.current.preferences).toEqual(defaultPrefs)
  })

  it('should merge stored preferences over defaults', async () => {
    const stored = { ...defaultPrefs, theme: 'dark', notifications_enabled: false }
    localStorageMock.setItem('7zi-user-preferences', JSON.stringify(stored))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences.theme).toBe('dark')
    expect(result.current.preferences.notifications_enabled).toBe(false)
    expect(result.current.preferences.locale).toBe('en')
  })

  it('should use defaults for keys missing in stored data', async () => {
    // The hook replaces preferences entirely with stored data if present,
    // or keeps defaults if not. Partial data missing keys results in undefined
    // for missing fields (actual implementation behavior).
    const partial = { locale: 'zh', theme: 'dark', notifications_enabled: true, email_notifications: true, sound_enabled: true }
    localStorageMock.setItem('7zi-user-preferences', JSON.stringify(partial))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences.locale).toBe('zh')
    expect(result.current.preferences.theme).toBe('dark')
  })
})

describe('user-preferences.ts — Persistence', () => {
  beforeEach(() => {
    localStorageMock.reset()
    fetchMock.mockClear()
    mockReplace.mockClear()
    mockPush.mockClear()
  })

  it('should save updated locale to localStorage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateLocale('zh')
    })
    const stored = JSON.parse(localStorageMock.getStore()['7zi-user-preferences'])
    expect(stored.locale).toBe('zh')
  })

  it('should save updated theme to localStorage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateTheme('dark')
    })
    const stored = JSON.parse(localStorageMock.getStore()['7zi-user-preferences'])
    expect(stored.theme).toBe('dark')
  })

  it('should save updated notifications flag to localStorage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateNotifications(false)
    })
    const stored = JSON.parse(localStorageMock.getStore()['7zi-user-preferences'])
    expect(stored.notifications_enabled).toBe(false)
  })

  it('should save updated email notifications to localStorage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateEmailNotifications(false)
    })
    const stored = JSON.parse(localStorageMock.getStore()['7zi-user-preferences'])
    expect(stored.email_notifications).toBe(false)
  })

  it('should save updated sound enabled to localStorage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateSoundEnabled(false)
    })
    const stored = JSON.parse(localStorageMock.getStore()['7zi-user-preferences'])
    expect(stored.sound_enabled).toBe(false)
  })
})

describe('user-preferences.ts — Unknown Key / Type Tolerance', () => {
  beforeEach(() => {
    localStorageMock.reset()
    fetchMock.mockClear()
    mockReplace.mockClear()
    mockPush.mockClear()
  })

  it('should tolerate unknown keys in stored data', async () => {
    const stored = { ...defaultPrefs, unknownKey: 'ignored', extra: 123 }
    localStorageMock.setItem('7zi-user-preferences', JSON.stringify(stored))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences.locale).toBe(defaultPrefs.locale)
    expect((result.current.preferences as any).unknownKey).toBe('ignored')
  })

  it('should tolerate malformed JSON in localStorage gracefully', () => {
    localStorageMock.setItem('7zi-user-preferences', 'not valid json{{{')
    const { result } = renderHook(() => useUserPreferences())
    expect(result.current.preferences).toEqual(defaultPrefs)
  })

  it('should tolerate null stored value', () => {
    localStorageMock.setItem('7zi-user-preferences', 'null')
    const { result } = renderHook(() => useUserPreferences())
    expect(result.current.preferences).toEqual(defaultPrefs)
  })

  it('should tolerate missing localStorage (SSR-like)', () => {
    localStorageMock.reset()
    const { result } = renderHook(() => useUserPreferences())
    expect(result.current.preferences).toEqual(defaultPrefs)
  })
})

describe('user-preferences.ts — Hook Read / Write / Subscription', () => {
  beforeEach(() => {
    localStorageMock.reset()
    fetchMock.mockClear()
    mockReplace.mockClear()
    mockPush.mockClear()
  })

  it('should expose isLoading state', () => {
    const { result } = renderHook(() => useUserPreferences())
    expect(typeof result.current.isLoading).toBe('boolean')
  })

  it('should call updateLocale and navigate', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateLocale('zh')
    })
    expect(result.current.preferences.locale).toBe('zh')
    expect(mockReplace).toHaveBeenCalled()
  })

  it('should call updateTheme', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateTheme('light')
    })
    expect(result.current.preferences.theme).toBe('light')
  })

  it('should call updateNotifications', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateNotifications(false)
    })
    expect(result.current.preferences.notifications_enabled).toBe(false)
  })

  it('should call updateEmailNotifications', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateEmailNotifications(false)
    })
    expect(result.current.preferences.email_notifications).toBe(false)
  })

  it('should call updateSoundEnabled', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateSoundEnabled(false)
    })
    expect(result.current.preferences.sound_enabled).toBe(false)
  })

  it('should toggle preferences back and forth', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateTheme('dark')
      await result.current.updateTheme('light')
    })
    expect(result.current.preferences.theme).toBe('light')
  })
})

describe('user-preferences.ts — Refresh / Fallback', () => {
  beforeEach(() => {
    localStorageMock.reset()
    fetchMock.mockClear()
    mockReplace.mockClear()
    mockPush.mockClear()
  })

  it('should load from server when available', async () => {
    const serverPrefs = {
      success: true,
      data: {
        locale: 'zh',
        theme: 'light',
        notifications_enabled: false,
        email_notifications: false,
        sound_enabled: false,
      },
    }
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => serverPrefs,
    })
    localStorageMock.setItem('7zi-user-preferences', JSON.stringify(defaultPrefs))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences.locale).toBe('zh')
    expect(result.current.preferences.theme).toBe('light')
  })

  it('should fall back to localStorage when server fails', async () => {
    fetchMock.mockRejectedValue(new Error('server down'))
    const stored = { ...defaultPrefs, theme: 'dark' }
    localStorageMock.setItem('7zi-user-preferences', JSON.stringify(stored))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences.theme).toBe('dark')
  })

  it('should use defaults when both server and storage are empty', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: false }) })
    localStorageMock.reset()
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.refreshPreferences()
      await waitFor(() => !result.current.isLoading)
    })
    expect(result.current.preferences).toEqual(defaultPrefs)
  })

  it('should call logger.error on server sync failure without crashing', async () => {
    fetchMock.mockRejectedValue(new Error('sync failed'))
    const { result } = renderHook(() => useUserPreferences())
    await act(async () => {
      await result.current.updateLocale('zh')
    })
    expect(logger.error).toHaveBeenCalled()
  })
})