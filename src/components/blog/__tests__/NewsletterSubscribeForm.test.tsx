/**
 * T632: 博客订阅表单 a11y 测试
 * - label 与输入框关联（htmlFor/id）
 * - 错误文本与字段关联（aria-describedby + aria-invalid）
 * - 提交拦截默认重载，不伪造成功（无端点，如实提示未配置）
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NewsletterSubscribeForm } from '@/components/blog/NewsletterSubscribeForm'

describe('NewsletterSubscribeForm（T632）', () => {
  it('label 可通过 getByLabelText 找到邮箱输入框', () => {
    render(<NewsletterSubscribeForm />)
    const input = screen.getByLabelText(/邮箱/)
    expect(input).toBeInTheDocument()
    expect(input).toHaveAttribute('type', 'email')
    expect(input).toBeRequired()
  })

  it('空提交显示关联错误文本（aria-describedby / aria-invalid）', async () => {
    const user = userEvent.setup()
    render(<NewsletterSubscribeForm />)
    const input = screen.getByLabelText(/邮箱/)

    await user.click(screen.getByRole('button', { name: '订阅' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('请输入您的邮箱')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', alert.id || 'blog-newsletter-error')
  })

  it('合法邮箱不显示错误，但明确提示订阅服务未配置（不伪造成功）', async () => {
    const user = userEvent.setup()
    render(<NewsletterSubscribeForm />)
    const input = screen.getByLabelText(/邮箱/)

    await user.type(input, 'user@example.com')
    await user.click(screen.getByRole('button', { name: '订阅' }))

    expect(await screen.findByText(/暂未配置/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
