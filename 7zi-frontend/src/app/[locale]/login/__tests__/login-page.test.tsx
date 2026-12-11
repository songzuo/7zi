/**
 * LoginPage 测试
 *
 * 覆盖登录表单的实时验证与密码可见性切换（对应 e2e login-flow 中
 * 「应该验证密码强度」「应该显示密码可见性切换」「应该显示加载状态」用例）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import LoginPage from '../page'
import { useAuthStore } from '@/stores/auth-store'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/lib/analytics/ga4', () => ({
  trackLogin: vi.fn(),
  identifyUser: vi.fn(),
  clearUser: vi.fn(),
}))

function renderPage() {
  render(<LoginPage />)
  return {
    email: screen.getByLabelText(/用户名或邮箱/),
    password: screen.getByLabelText('密码'),
  }
}

describe('LoginPage', () => {
  beforeEach(() => {
    useAuthStore.getState().reset()
    vi.restoreAllMocks()
  })

  it('纯数字弱密码键入时实时标记 aria-invalid，强密码恢复有效', () => {
    const { password } = renderPage()

    fireEvent.change(password, { target: { value: '123456' } })
    expect(password.getAttribute('aria-invalid')).toBe('true')

    fireEvent.change(password, { target: { value: 'Test123456!' } })
    expect(password.getAttribute('aria-invalid')).toBe('false')
  })

  it('不足 6 位密码被实时标记无效', () => {
    const { password } = renderPage()
    fireEvent.change(password, { target: { value: '12345' } })
    expect(password.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(/至少6位/)).toBeTruthy()
  })

  it('密码可见性切换：带 aria-label 且类型正确切换', () => {
    const { password } = renderPage()
    const toggle = screen.getByRole('button', { name: '显示密码' })

    expect(password.getAttribute('type')).toBe('password')
    fireEvent.click(toggle)
    expect(password.getAttribute('type')).toBe('text')
    expect(screen.getByRole('button', { name: '隐藏密码' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '隐藏密码' }))
    expect(password.getAttribute('type')).toBe('password')
  })

  it('网络失败时显示可读的网络错误提示（非 Failed to fetch）', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    const { email, password } = renderPage()

    fireEvent.change(email, { target: { value: 'test@example.com' } })
    fireEvent.change(password, { target: { value: 'Test123456!' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('网络连接失败')
    )
    expect(useAuthStore.getState().error).toContain('网络连接失败')
    expect(useAuthStore.getState().error).not.toContain('Failed to fetch')
  })
})
