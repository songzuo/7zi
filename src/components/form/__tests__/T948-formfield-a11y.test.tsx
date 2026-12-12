/**
 * T948 — FormField 无障碍接线回归
 * 验证 label/htmlFor/id 与 error/hint 的 aria-describedby 关联（R184-C §3.3）。
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FormField } from '../FormField'

describe('T948 FormField a11y wiring', () => {
  it('label htmlFor 指向子控件 id，点击可聚焦', () => {
    render(
      <FormField label="邮箱">
        <input data-testid="email-input" />
      </FormField>
    )
    const input = screen.getByTestId('email-input')
    const label = screen.getByText('邮箱')
    expect(label.tagName).toBe('LABEL')
    expect(input.id).toBeTruthy()
    expect(label).toHaveAttribute('for', input.id)
    // jsdom 不实现 label 点击转焦；htmlFor 关联即证明浏览器内可聚焦
    expect(screen.getByLabelText('邮箱')).toBe(input)
  })

  it('required 星号对读屏隐藏', () => {
    render(
      <FormField label="姓名" required>
        <input />
      </FormField>
    )
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true')
  })

  it('错误文本通过 aria-describedby 关联到控件', () => {
    render(
      <FormField label="邮箱" error="格式错误" touched>
        <input data-testid="email-input" />
      </FormField>
    )
    const input = screen.getByTestId('email-input')
    const describedBy = input.getAttribute('aria-describedby') || ''
    const errorEl = document.getElementById(describedBy)
    expect(errorEl?.textContent).toContain('格式错误')
  })

  it('提示文本通过 aria-describedby 关联到控件', () => {
    render(
      <FormField label="邮箱" hint="我们不会分享您的邮箱" touched={false}>
        <input data-testid="email-input" />
      </FormField>
    )
    const input = screen.getByTestId('email-input')
    const describedBy = input.getAttribute('aria-describedby') || ''
    const hintEl = document.getElementById(describedBy)
    expect(hintEl?.textContent).toContain('不会分享')
  })

  it('子控件已有 id 时保留并与 label 配对', () => {
    render(
      <FormField label="邮箱">
        <input id="preset-email" data-testid="email-input" />
      </FormField>
    )
    expect(screen.getByTestId('email-input')).toHaveAttribute('id', 'preset-email')
    expect(screen.getByText('邮箱')).toHaveAttribute('for', 'preset-email')
  })

  it('无 label 时不注入 htmlFor，但仍渲染子控件', () => {
    const { container } = render(
      <FormField>
        <input data-testid="bare-input" />
      </FormField>
    )
    expect(screen.getByTestId('bare-input')).toBeInTheDocument()
    expect(container.querySelector('label')).toBeNull()
  })
})
