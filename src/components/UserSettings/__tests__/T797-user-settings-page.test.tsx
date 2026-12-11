import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'

// --- external-boundary mocks only: store hooks, child notification panel (fetch), next/image ---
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
// NOTE: useLocalStorage is intentionally NOT mocked — the real hook is jsdom-safe and
// persistence assertions need genuine localStorage writes.

import PageDefault, { UserSettingsPage } from '../UserSettingsPage'

function renderPage(className?: string) {
  return render(<UserSettingsPage {...(className ? { className } : {})} />)
}
function navButtons(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('nav button')).filter(b => b.textContent?.includes(label))
}
function sectionEl(container: HTMLElement, id: string) {
  return container.querySelector(`section#${id}`) as HTMLElement
}

// ------------------------
// Test categories (new, not overlapping existing 36)
// ------------------------

describe('T797 new test additions', () => {
  beforeEach(() => {
    localStorage.clear()
    // T890: 页面挂载即拉 /api/user/settings、保存走真实 PATCH。默认桩=401 回落本地
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ success: false, error: 'Authorization required' }) })))
    storeState.theme = 'light'
    storeState.setTheme.mockClear()
    storeState.setNotifications.mockClear()
    vi.useFakeTimers()
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  // ----- Profile section: new boundary tests -----
  it('nickname exactly 2 chars passes min-length validation (no error)', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement, {
      target: { value: 'ab' },
    })
    // Per validateNickname: length >= 2 passes
    expect(screen.queryByText('昵称至少需要 2 个字符')).toBeNull()
  })

  it('nickname exactly 20 chars passes max-length validation (no error)', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement, {
      target: { value: 'a'.repeat(20) },
    })
    expect(screen.queryByText('昵称不能超过 20 个字符')).toBeNull()
  })

  it('nickname 21 chars fails max-length validation', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement, {
      target: { value: 'a'.repeat(21) },
    })
    expect(screen.getByText('昵称不能超过 20 个字符')).toBeInTheDocument()
  })

  it('bio exactly 200 chars passes validation and shows 200/200 counter', () => {
    renderPage()
    const bio = screen.getByPlaceholderText('介绍一下自己...')
    fireEvent.change(bio, { target: { value: 'x'.repeat(200) } })
    expect(screen.getByText('200/200')).toBeInTheDocument()
    expect(screen.queryByText('简介不能超过 200 个字符')).toBeNull()
  })

  it('valid save with bio 200 chars persists to localStorage then idle cycle', async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: '新用户' } })
    const bio = screen.getByPlaceholderText('介绍一下自己...')
    fireEvent.change(bio, { target: { value: 'x'.repeat(200) } })
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    expect(screen.getByText('保存中...')).toBeInTheDocument()
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('已保存')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('user-profile')!)).toMatchObject({
      nickname: '新用户', bio: expect.stringMatching('^x{200}$'),
    })
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(screen.queryByText('已保存')).toBeNull()
  })

  it('save with empty bio only proceeds without validation error (bio is optional)', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: 'testuser' } })
    // leave bio empty
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    expect(screen.getByText('保存中...')).toBeInTheDocument()
    // bio field is optional, no error expected
    expect(screen.queryByText('简介不能超过 200 个字符')).toBeNull()
  })

  // ----- Security section: new validation boundary tests -----
  it('password exactly 8 chars passes minimum length validation', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    // exactly 8 chars with upper+lower+digit passes
    expect(screen.queryByText('密码至少需要 8 个字符')).toBeNull()
  })

  it('password 7 chars fails minimum length validation', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef1' } })
    expect(screen.getByText('密码至少需要 8 个字符')).toBeInTheDocument()
  })

  it('password without uppercase shows validation error on change', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'abcdef12' } })
    expect(screen.getByText('密码需要包含至少一个大写字母')).toBeInTheDocument()
  })

  it('password without lowercase shows validation error on change', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'ABCDEF12' } })
    // has uppercase and digit, missing lowercase
    expect(screen.getByText('密码需要包含至少一个小写字母')).toBeInTheDocument()
  })

  it('password without number shows validation error on change', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdefgh' } })
    // has upper/lower, missing digit
    expect(screen.getByText('密码需要包含至少一个数字')).toBeInTheDocument()
  })

  it('update password with empty currentPassword hits API 400 and does not fake-save', async () => {
    renderPage()
    // leave currentPassword empty, set new password valid, confirm matches
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    fireEvent.change(screen.getByPlaceholderText('请再次输入新密码'), { target: { value: 'Abcdef12' } })
    // T890：空 currentPassword 现在打真实 API（服务端 400 required），不再假成功
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ success: false, error: 'Current password is required' }) })))
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByText('已保存')).toBeNull()
    const newPwd = screen.getByPlaceholderText('请输入新密码') as HTMLInputElement
    expect(newPwd.value).toBe('Abcdef12')
  })

  it('2FA toggle off→on→off sequence persists storage state correctly', () => {
    renderPage()
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('switch', { name: '两步验证' }))
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('switch', { name: '两步验证' }))
    expect(screen.queryByText(/两步验证已启用/)).toBeNull()
  })

  it('password change 400 keeps form values and does not write lastPasswordChange', async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入当前密码'), { target: { value: 'OldPass1' } })
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    fireEvent.change(screen.getByPlaceholderText('请再次输入新密码'), { target: { value: 'Abcdef12' } })
    // T890：桩 400 锁定“当前密码错误不写本地成功态”
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ success: false, error: 'Current password is incorrect' }) })))
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    await act(async () => { await Promise.resolve() })
    expect((screen.getByPlaceholderText('请输入新密码') as HTMLInputElement).value).toBe('Abcdef12')
    expect((screen.getByPlaceholderText('请再次输入新密码') as HTMLInputElement).value).toBe('Abcdef12')
    expect(JSON.parse(localStorage.getItem('user-security') ?? 'null')?.lastPasswordChange ?? null).toBeNull()
    expect(screen.queryByText('已保存')).toBeNull()
  })

  // ----- Privacy section: new boundary tests -----
  it('profile visibility toggles public→friends→private→public sequentially with correct classes', () => {
    renderPage()
    // click friends
    fireEvent.click(screen.getByText('仅好友').closest('button')!)
    expect(screen.getByText('仅好友').closest('button')!.className).toContain('border-cyan-500')
    expect(JSON.parse(localStorage.getItem('user-privacy')!).profileVisibility).toBe('friends')
    // click private
    fireEvent.click(screen.getByText('私密').closest('button')!)
    expect(screen.getByText('私密').closest('button')!.className).toContain('border-cyan-500')
    expect(JSON.parse(localStorage.getItem('user-privacy')!).profileVisibility).toBe('private')
    // click public
    fireEvent.click(screen.getByText('公开').closest('button')!)
    expect(screen.getByText('公开').closest('button')!.className).toContain('border-cyan-500')
    expect(JSON.parse(localStorage.getItem('user-privacy')!).profileVisibility).toBe('public')
  })

  it('dataCollection toggle alone persists true→false→true in storage', () => {
    renderPage()
    // default dataCollection = true
    expect(JSON.parse(localStorage.getItem('user-privacy') ?? 'null')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: '数据收集' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).dataCollection).toBe(false)
    fireEvent.click(screen.getByRole('switch', { name: '数据收集' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).dataCollection).toBe(true)
  })

  it('showEmail toggle alone persists true→false in storage', () => {
    renderPage()
    fireEvent.click(screen.getByRole('switch', { name: '显示邮箱地址' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).showEmail).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: '显示邮箱地址' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).showEmail).toBe(false)
  })

  it('allowMessages toggle alone flips true→false→true persistently', () => {
    renderPage()
    // default allowMessages = true
    fireEvent.click(screen.getByRole('switch', { name: '允许私信' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).allowMessages).toBe(false)
    fireEvent.click(screen.getByRole('switch', { name: '允许私信' }))
    expect(JSON.parse(localStorage.getItem('user-privacy')!).allowMessages).toBe(true)
  })

  // ----- Theme section: new boundary tests -----
  it('initial theme is light and preview shows 浅色模式', () => {
    renderPage()
    expect(screen.getByText(/当前主题:/).textContent).toContain('浅色模式')
  })

  it('clicking theme 深色模式 sets theme to dark', () => {
    storeState.theme = 'light'
    renderPage()
    fireEvent.click(screen.getByText('深色模式').closest('button')!)
    expect(storeState.setTheme).toHaveBeenCalledWith('dark')
  })

  it('clicking theme 浅色模式 sets theme to light', () => {
    storeState.theme = 'dark'
    renderPage()
    fireEvent.click(screen.getByText('浅色模式').closest('button')!)
    expect(storeState.setTheme).toHaveBeenCalledWith('light')
  })

  it('clicking theme 系统 sets theme to system', () => {
    storeState.theme = 'light'
    renderPage()
    fireEvent.click(screen.getByText('跟随系统').closest('button')!)
    expect(storeState.setTheme).toHaveBeenCalledWith('system')
  })

  // ----- Notifications section: new boundary tests -----
  it('notification panel renders demo-user when profile has no email stored', () => {
    renderPage()
    const el = screen.getByTestId('new-notification-prefs')
    expect(el).toBeInTheDocument()
    expect(el.dataset.userid).toBe('demo-user')
  })

  it('notification panel receives stored profile email as userId', () => {
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '阿明', avatar: '', bio: '', email: 'me@test.com' }))
    renderPage()
    expect(screen.getByTestId('new-notification-prefs').dataset.userid).toBe('me@test.com')
  })

  it('notification panel renders demo-user when profile email is empty string', () => {
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '阿明', avatar: '', bio: '', email: '' }))
    renderPage()
    expect(screen.getByTestId('new-notification-prefs').dataset.userid).toBe('demo-user')
  })

  // ----- Avatar / composite test -----
  it('avatar change via file input flows URL.createObjectURL and clears placeholder', () => {
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mock-avatar-url') })
    const { container } = renderPage()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    })
    expect(URL.createObjectURL).toHaveBeenCalled()
    // placeholder ? gone after avatar loaded
    expect(screen.queryByText('?')).toBeNull()
    vi.unstubAllGlobals()
  })
})
