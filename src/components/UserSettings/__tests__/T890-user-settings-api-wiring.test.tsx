/**
 * T890 — UserSettingsPage 真实 API 接线直测
 *
 * 覆盖：
 * 1. 挂载 GET /api/user/settings 成功 -> 服务端 profile/privacy/2FA 覆盖本地
 * 2. GET 401（未登录后端 501/token 不存在）-> 回落 localStorage 现状，不报错、不覆盖
 * 3. 保存资料 PATCH 成功载荷与 credentials
 * 4. PATCH 400 details -> 显示错误、不写本地成功态
 * 5. PATCH 401 -> 回落本地保存（离线可用）
 * 6. 隐私/2FA 切换经防抖 PATCH 同步
 * 7. 改密成功 -> 调 change-password 且跳转 /login（强制重登），不本地冒充已保存后继续会话
 */
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

const storeState = { theme: 'light' as string, setTheme: vi.fn(), setNotifications: vi.fn() }
vi.mock('@/stores/preferencesStore', () => ({
  useTheme: () => ({ theme: storeState.theme, setTheme: storeState.setTheme, toggleTheme: vi.fn(), isDark: false }),
  useNotificationPreferences: () => ({ notifications: {}, setNotifications: storeState.setNotifications }),
}))
vi.mock('@/components/settings/NotificationPreferences', () => ({
  NotificationPreferences: ({ userId }: { userId?: string }) => (
    <div data-testid="new-notification-prefs" data-userid={userId}>通知偏好(新面板)</div>
  ),
}))
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => <img src={props.src as string} alt={props.alt as string} />,
}))

import { UserSettingsPage } from '../UserSettingsPage'

function resp(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

const SERVER_SETTINGS = {
  username: '服务端昵称',
  email: 'srv@example.com',
  avatar: '',
  bio: '服务端简介',
  theme: 'dark',
  privacy: { profileVisibility: 'friends', showEmail: true, showActivity: false, allowMessages: false, dataCollection: false },
  security: { twoFactorEnabled: true },
}

beforeEach(() => {
  localStorage.clear()
  storeState.theme = 'light'
  storeState.setTheme.mockClear()
  storeState.setNotifications.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function flush() {
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

describe('T890 UserSettingsPage API wiring', () => {
  it('mount GET success overrides profile/privacy/2FA/theme from server', async () => {
    const fetchMock = vi.fn(async () => resp(200, { success: true, settings: SERVER_SETTINGS }))
    vi.stubGlobal('fetch', fetchMock)
    // 本地旧值应被服务端覆盖
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '本地旧昵称', avatar: '', bio: '本地', email: 'old@local' }))
    localStorage.setItem('user-privacy', JSON.stringify({ profileVisibility: 'public', showEmail: false, showActivity: true, allowMessages: true, dataCollection: true }))
    render(<UserSettingsPage />)
    await flush()
    expect((screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement).value).toBe('服务端昵称')
    expect((screen.getByDisplayValue('srv@example.com') as HTMLInputElement)).toBeInTheDocument()
    expect(storeState.setTheme).toHaveBeenCalledWith('dark')
    expect(JSON.parse(localStorage.getItem('user-profile')!)).toMatchObject({ nickname: '服务端昵称', email: 'srv@example.com' })
    expect(JSON.parse(localStorage.getItem('user-privacy')!)).toMatchObject({ profileVisibility: 'friends', showEmail: true })
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked', 'true')
    expect(fetchMock).toHaveBeenCalledWith('/api/user/settings', expect.objectContaining({ method: 'GET', credentials: 'same-origin' }))
  })

  it('mount GET 401 falls back to localStorage without error/crash', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resp(401, { success: false, error: 'Authorization required' })))
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '本地昵称', avatar: '', bio: '', email: 'me@local' }))
    render(<UserSettingsPage />)
    await flush()
    expect((screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement).value).toBe('本地昵称')
    expect(screen.getByText('用户设置')).toBeInTheDocument()
  })

  it('mount fetch rejects (network) falls back to localStorage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '离线昵称', avatar: '', bio: '', email: 'me@local' }))
    render(<UserSettingsPage />)
    await flush()
    expect((screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement).value).toBe('离线昵称')
  })

  it('save profile sends PATCH with nickname/bio/avatar and credentials, then reflects server settings', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return resp(200, { success: true, settings: { ...SERVER_SETTINGS, username: '新昵称', bio: '新简介' } })
      return resp(200, { success: true, settings: SERVER_SETTINGS })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await flush()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: '新昵称' } })
    fireEvent.change(screen.getByPlaceholderText('介绍一下自己...'), { target: { value: '新简介' } })
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    await flush()
    const patchCall = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeTruthy()
    expect(patchCall![0]).toBe('/api/user/settings')
    expect(patchCall![1]).toMatchObject({ credentials: 'same-origin' })
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toMatchObject({ nickname: '新昵称', bio: '新简介' })
    expect(screen.getByText('已保存')).toBeInTheDocument()
  })

  it('save PATCH 400 with details shows field error and does not write local success', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return resp(400, { success: false, error: 'Invalid settings data', details: { nickname: 'Nickname must be 2-20 characters' } })
      return resp(200, { success: true, settings: SERVER_SETTINGS })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await flush()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: 'ab' } })
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    await flush()
    expect(screen.getByText('Nickname must be 2-20 characters')).toBeInTheDocument()
    expect(screen.queryByText('已保存')).toBeNull()
    // 服务端值仍在（未被本地 'ab' 冒充写入本地存储成功态）
    expect(JSON.parse(localStorage.getItem('user-profile')!).nickname).toBe('服务端昵称')
  })

  it('save PATCH 401 falls back to local persistence (offline usable)', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return resp(401, { success: false, error: 'Authorization required' })
      return resp(401, { success: false, error: 'Authorization required' })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await flush()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: '本地保存' } })
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    await flush()
    expect(screen.getByText('已保存')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('user-profile')!).nickname).toBe('本地保存')
  })

  it('privacy toggle debounces a PATCH with the full privacy object', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse((init.body as string) || '{}')
        return resp(200, { success: true, settings: { ...SERVER_SETTINGS, privacy: body.privacy } })
      }
      return resp(200, { success: true, settings: SERVER_SETTINGS })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    // SERVER_SETTINGS privacy.showEmail=true -> 点开后应为 false，并防抖 PATCH
    fireEvent.click(screen.getByRole('switch', { name: '显示邮箱地址' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).showEmail).toBe(false)
    await act(async () => { vi.advanceTimersByTime(300) })
    await act(async () => { await Promise.resolve() })
    const patchCall = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeTruthy()
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toMatchObject({
      privacy: expect.objectContaining({ showEmail: false }),
    })
  })

  it('2FA toggle debounces a PATCH with security.twoFactorEnabled', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse((init.body as string) || '{}')
        return resp(200, { success: true, settings: { ...SERVER_SETTINGS, security: body.security } })
      }
      return resp(200, { success: true, settings: { ...SERVER_SETTINGS, security: { twoFactorEnabled: false } } })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('switch', { name: '两步验证' }))
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked', 'true')
    await act(async () => { vi.advanceTimersByTime(300) })
    await act(async () => { await Promise.resolve() })
    const patchCall = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeTruthy()
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toMatchObject({
      security: { twoFactorEnabled: true },
    })
  })

  it('change password success calls API, clears form, records time, redirects to /login', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/change-password') return resp(200, { success: true, requireReLogin: true })
      return resp(401, { success: false, error: 'Authorization required' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const hrefDesc = Object.getOwnPropertyDescriptor(window, 'location')
    let assigned = ''
    const fakeLocation: Record<string, unknown> = { assign: (u: string) => { assigned = u } }
    Object.defineProperty(fakeLocation, 'href', {
      configurable: true,
      get: () => assigned,
      set: (v: string) => { assigned = v },
    })
    Object.defineProperty(window, 'location', { configurable: true, get: () => fakeLocation })
    try {
      render(<UserSettingsPage />)
      await flush()
      fireEvent.change(screen.getByPlaceholderText('请输入当前密码'), { target: { value: 'OldPass1' } })
      fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
      fireEvent.change(screen.getByPlaceholderText('请再次输入新密码'), { target: { value: 'Abcdef12' } })
      fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
      await flush()
      const cpCall = fetchMock.mock.calls.find(call => call[0] === '/api/auth/change-password')
      expect(cpCall).toBeTruthy()
      const cpInit = cpCall?.[1]
      expect(cpInit).toMatchObject({ method: 'POST', credentials: 'same-origin' })
      expect(JSON.parse((cpInit as RequestInit).body as string)).toEqual({ currentPassword: 'OldPass1', newPassword: 'Abcdef12' })
      expect((screen.getByPlaceholderText('请输入新密码') as HTMLInputElement).value).toBe('')
      expect(JSON.parse(localStorage.getItem('user-security')!).lastPasswordChange).toBeTruthy()
      expect(assigned).toBe('/login')
    } finally {
      if (hrefDesc) Object.defineProperty(window, 'location', hrefDesc)
    }
  })

  it('change password 400 shows server error on current password and keeps form', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/auth/change-password') return resp(400, { success: false, error: 'Current password is incorrect' })
      return resp(401, { success: false, error: 'Authorization required' })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<UserSettingsPage />)
    await flush()
    fireEvent.change(screen.getByPlaceholderText('请输入当前密码'), { target: { value: 'WrongOld1' } })
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    fireEvent.change(screen.getByPlaceholderText('请再次输入新密码'), { target: { value: 'Abcdef12' } })
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    await flush()
    expect(screen.getByText('Current password is incorrect')).toBeInTheDocument()
    expect((screen.getByPlaceholderText('请输入新密码') as HTMLInputElement).value).toBe('Abcdef12')
    expect(JSON.parse(localStorage.getItem('user-security') ?? 'null')?.lastPasswordChange ?? null).toBeNull()
  })
})
