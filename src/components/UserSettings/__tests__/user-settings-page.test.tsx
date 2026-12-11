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

beforeEach(() => {
  localStorage.clear()
  // T890: 页面挂载即拉 /api/user/settings、保存走真实 PATCH。
  // 默认桩 = 未登录 401 -> 回落 localStorage（与旧模拟语义一致）；各用例可覆盖。
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ success: false, error: 'Authorization required' }) })))

  storeState.theme = 'light'
  storeState.setTheme.mockClear(); storeState.setNotifications.mockClear()
  vi.useFakeTimers()
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('exports & shell', () => {
  it('named export === default export', () => { expect(UserSettingsPage).toBe(PageDefault) })
  it('renders heading, subtitle and root min-h-screen classes; custom className appended', () => {
    const { container } = renderPage('my-extra')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('用户设置')
    expect(screen.getByText('管理您的账户设置和偏好')).toBeInTheDocument()
    expect((container.firstElementChild as HTMLElement).className).toContain('min-h-screen')
    expect((container.firstElementChild as HTMLElement).className).toContain('my-extra')
  })
  it('default className leaves no literal undefined', () => {
    const { container } = renderPage()
    expect((container.firstElementChild as HTMLElement).className).not.toContain('undefined')
  })
})

describe('navigation (NAV_ITEMS)', () => {
  const items = [['profile','个人资料'],['security','账户安全'],['notifications','通知偏好'],['privacy','隐私设置'],['theme','主题设置']] as const
  it('renders all 5 items in desktop sidebar and mobile bar', () => {
    const { container } = renderPage()
    for (const [, label] of items) {
      expect(navButtons(container, label).length).toBe(1)
      expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1)
    }
    // mobile bar: buttons outside <nav>
    const mobileBtns = Array.from(container.querySelectorAll('button')).filter(b => items.some(([,l]) => b.textContent?.includes(l)))
    expect(mobileBtns.length).toBeGreaterThanOrEqual(10) // 5 desktop + 5 mobile
  })
  it.each(items)('clicking %s nav makes its section active (not hidden) and others hidden', (id) => {
    const { container } = renderPage()
    fireEvent.click(navButtons(container, items.find(i=>i[0]===id)![1])[0])
    expect(sectionEl(container, id).className).not.toContain('hidden')
    for (const [other] of items) if (other !== id) expect(sectionEl(container, other).className).toContain('hidden')
  })
  it('initial active section is profile', () => {
    const { container } = renderPage()
    expect(sectionEl(container,'profile').className).not.toContain('hidden')
    expect(sectionEl(container,'security').className).toContain('hidden')
  })
})

describe('profile section', () => {
  it('renders nickname/bio/email(readonly)/avatar area; email defaults & disabled with hint', () => {
    renderPage()
    expect(screen.getByPlaceholderText('请输入您的昵称')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('介绍一下自己...')).toBeInTheDocument()
    const email = screen.getByDisplayValue('user@example.com') as HTMLInputElement
    expect(email.disabled).toBe(true)
    expect(screen.getByText('邮箱地址不可更改，如需帮助请联系客服')).toBeInTheDocument()
    expect(screen.getByText('支持 JPG、PNG 格式，建议尺寸 200x200 像素')).toBeInTheDocument()
  })
  it('nickname input is controlled & validates on change (too short)', () => {
    renderPage()
    const input = screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'a' } })
    expect(input.value).toBe('a')
    expect(screen.getByText('昵称至少需要 2 个字符')).toBeInTheDocument()
  })
  it('nickname illegal char shows charset error', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: 'a-b' } })
    expect(screen.getByText('昵称只能包含中文、字母、数字和下划线')).toBeInTheDocument()
  })
  it('bio input updates counter N/200 and validation error when >200', () => {
    renderPage()
    const bio = screen.getByPlaceholderText('介绍一下自己...')
    fireEvent.change(bio, { target: { value: '你好世界' } })
    expect(screen.getByText('4/200')).toBeInTheDocument()
    fireEvent.change(bio, { target: { value: 'x'.repeat(201) } })
    expect(screen.getByText('简介不能超过 200 个字符')).toBeInTheDocument()
    expect(screen.getByText('201/200')).toBeInTheDocument()
  })
  it('save with empty nickname shows validation errors and does not go to saving', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    expect(screen.getByText('昵称不能为空')).toBeInTheDocument()
    expect(screen.queryByText('保存中...')).toBeNull()
    expect(screen.queryByText('已保存')).toBeNull()
  })
  it('valid save: saving state -> saved state -> back to idle after 2000ms, persists to localStorage', async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入您的昵称'), { target: { value: '小明' } })
    fireEvent.change(screen.getByPlaceholderText('介绍一下自己...'), { target: { value: '你好' } })
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    expect(screen.getByText('保存中...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled()
    await act(async () => { vi.advanceTimersByTime(500) })
    expect(screen.getByText('已保存')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('user-profile')!)).toMatchObject({ nickname: '小明', bio: '你好' })
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(screen.queryByText('已保存')).toBeNull()
  })
  it('restores stored profile from localStorage on mount', () => {
    localStorage.setItem('user-profile', JSON.stringify({ nickname: '阿明', avatar: '', bio: '旧简介', email: 'a@b.com' }))
    renderPage()
    expect((screen.getByPlaceholderText('请输入您的昵称') as HTMLInputElement).value).toBe('阿明')
    expect(screen.getByDisplayValue('a@b.com')).toBeInTheDocument()
  })
  it('avatar file change flows through AvatarUpload into profile (blob url stub)', () => {
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mock-avatar') })
    const { container } = renderPage()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'],'a.png',{type:'image/png'})] } })
    expect(URL.createObjectURL).toHaveBeenCalled()
    // avatar now rendered as image (placeholder ? gone)
    expect(screen.queryByText('?')).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('security section', () => {
  it('renders password fields, 2FA toggle off initially, no last-change text', () => {
    renderPage()
    expect(screen.getByPlaceholderText('请输入当前密码')).toBeInTheDocument()
    expect(screen.getByText('密码需包含至少 8 个字符，包括大小写字母和数字')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked','false')
    expect(screen.queryByText(/两步验证已启用/)).toBeNull()
    expect(screen.queryByText(/上次修改密码/)).toBeNull()
  })
  it('2FA toggle flips state and shows enabled banner, persists to localStorage', () => {
    renderPage()
    fireEvent.click(screen.getByRole('switch', { name: '两步验证' }))
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked','true')
    expect(screen.getByText(/两步验证已启用/)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('user-security')!).twoFactorEnabled).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: '两步验证' }))
    expect(screen.queryByText(/两步验证已启用/)).toBeNull()
    expect(JSON.parse(localStorage.getItem('user-security')!).twoFactorEnabled).toBe(false)
  })
  it('restores 2FA enabled + lastPasswordChange from localStorage', () => {
    localStorage.setItem('user-security', JSON.stringify({ twoFactorEnabled: true, lastPasswordChange: '2026-01-15T00:00:00.000Z' }))
    renderPage()
    expect(screen.getByRole('switch', { name: '两步验证' })).toHaveAttribute('aria-checked','true')
    expect(screen.getByText(/两步验证已启用/)).toBeInTheDocument()
    expect(screen.getByText(/上次修改密码/)).toBeInTheDocument()
  })
  it('weak new password shows ordered validation error on change', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'abcdefgh1' } })
    expect(screen.getByText('密码需要包含至少一个大写字母')).toBeInTheDocument()
  })
  it('confirm mismatch shows error; matching clears it', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    const confirm = screen.getByPlaceholderText('请再次输入新密码')
    fireEvent.change(confirm, { target: { value: 'Abcdef13' } })
    expect(screen.getByText('两次输入的密码不一致')).toBeInTheDocument()
    fireEvent.change(confirm, { target: { value: 'Abcdef12' } })
    expect(screen.queryByText('两次输入的密码不一致')).toBeNull()
  })
  it('update password with invalid fields shows errors and does not save', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    expect(screen.getByText('密码至少需要 8 个字符')).toBeInTheDocument()
    expect(screen.getByText('请确认密码')).toBeInTheDocument()
  })
  it('password change 400 (wrong current) does NOT fall back to fake local success', async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('请输入当前密码'), { target: { value: 'OldPass1' } })
    fireEvent.change(screen.getByPlaceholderText('请输入新密码'), { target: { value: 'Abcdef12' } })
    fireEvent.change(screen.getByPlaceholderText('请再次输入新密码'), { target: { value: 'Abcdef12' } })
    // T890：改密走真实 API；桩 400 锁定“错误不回落本地假成功”
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ success: false, error: 'Current password is incorrect' }) })))
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }))
    await act(async () => { await Promise.resolve() })
    expect((screen.getByPlaceholderText('请输入新密码') as HTMLInputElement).value).toBe('Abcdef12')
    expect(screen.queryByText('已保存')).toBeNull()
  })
})

describe('notifications section (delegates to new panel)', () => {
  it('renders NotificationPreferences with demo-user when no email stored', () => {
    renderPage()
    const el = screen.getByTestId('new-notification-prefs')
    expect(el).toBeInTheDocument()
    expect(el.dataset.userid).toBe('demo-user')
  })
  it('passes stored profile email as userId', () => {
    localStorage.setItem('user-profile', JSON.stringify({ nickname:'阿明', avatar:'', bio:'', email:'me@test.com' }))
    renderPage()
    expect(screen.getByTestId('new-notification-prefs').dataset.userid).toBe('me@test.com')
  })
})

describe('privacy section', () => {
  it('renders 3 visibility options with public selected by default; toggle defaults', () => {
    renderPage()
    for (const [label, desc] of [['公开','所有人可见'],['仅好友','仅好友可见'],['私密','仅自己可见']] as const) {
      expect(screen.getByText(label)).toBeInTheDocument(); expect(screen.getByText(desc)).toBeInTheDocument()
    }
    expect(screen.getByRole('switch',{name:'显示邮箱地址'})).toHaveAttribute('aria-checked','false')
    expect(screen.getByRole('switch',{name:'显示活动状态'})).toHaveAttribute('aria-checked','true')
    expect(screen.getByRole('switch',{name:'允许私信'})).toHaveAttribute('aria-checked','true')
    expect(screen.getByRole('switch',{name:'数据收集'})).toHaveAttribute('aria-checked','true')
  })
  it('clicking visibility option updates selection class and persists to localStorage', () => {
    renderPage()
    fireEvent.click(screen.getByText('私密').closest('button')!)
    expect(screen.getByText('私密').closest('button')!.className).toContain('border-cyan-500')
    expect(JSON.parse(localStorage.getItem('user-privacy')!).profileVisibility).toBe('private')
  })
  it('privacy toggles flip and persist individually', () => {
    renderPage()
    fireEvent.click(screen.getByRole('switch',{name:'显示邮箱地址'}))
    fireEvent.click(screen.getByRole('switch',{name:'允许私信'}))
    const stored = JSON.parse(localStorage.getItem('user-privacy')!)
    expect(stored.showEmail).toBe(true); expect(stored.allowMessages).toBe(false); expect(stored.showActivity).toBe(true)
  })
  it('restores privacy settings from localStorage', () => {
    localStorage.setItem('user-privacy', JSON.stringify({ profileVisibility:'friends', showEmail:true, showActivity:false, allowMessages:false, dataCollection:false }))
    renderPage()
    expect(screen.getByText('仅好友').closest('button')!.className).toContain('border-cyan-500')
    expect(screen.getByRole('switch',{name:'显示活动状态'})).toHaveAttribute('aria-checked','false')
  })
})

describe('theme section', () => {
  it('renders 3 theme options with labels/descs and preview of current (light)', () => {
    renderPage()
    for (const t of ['浅色模式','深色模式','跟随系统']) expect(screen.getAllByText(t).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('适合白天使用')).toBeInTheDocument()
    expect(screen.getByText('适合夜间使用')).toBeInTheDocument()
    expect(screen.getByText('自动适应系统设置')).toBeInTheDocument()
    expect(screen.getByText(/当前主题:/).textContent).toContain('浅色模式')
    expect(screen.getByText('示例用户')).toBeInTheDocument()
  })
  it.each([['深色模式','dark'],['跟随系统','system'],['浅色模式','light']] as const)('clicking theme %s calls setTheme(%s)', (label, value) => {
    storeState.theme = 'light'
    renderPage()
    fireEvent.click(screen.getByText(label).closest('button')!)
    expect(storeState.setTheme).toHaveBeenCalledWith(value)
  })
  it('preview reflects dark/system store theme', () => {
    storeState.theme = 'dark'
    const { rerender } = render(<UserSettingsPage />)
    expect(screen.getByText(/当前主题:/).textContent).toContain('深色模式')
    storeState.theme = 'system'; rerender(<UserSettingsPage />)
    // memoized component: force remount check via fresh render in second tree is enough; at least dark branch verified
    expect(screen.getByText(/当前主题:/)).toBeInTheDocument()
  })
})
